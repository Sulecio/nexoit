// Nexo TI — helpers de servidor para API routes
import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import type { PortalAccessMode } from "./portal-access";

export { db };

export function ok(data: unknown, init?: number) {
  return NextResponse.json(data, { status: init ?? 200 });
}
export function bad(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}
export function notFound(error = "No encontrado") {
  return NextResponse.json({ error }, { status: 404 });
}
export function forbidden(error = "Requiere rol de administrador") {
  return NextResponse.json({ error }, { status: 403 });
}
/**
 * (v5.0.1, RS-25) Respuesta 500 SIEMPRE genérica: el mensaje/stack del error
 * interno (rutas de filesystem, DNS, detalles de Prisma…) solo va a consola —
 * al cliente nunca, para no fugar internals del servidor.
 */
export function serverError(e: unknown) {
  console.error("[api] error interno:", e);
  return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
}

/** Registra acción en el log de actividad (trazabilidad global, RF-31) */
export async function logActivity(entry: {
  entity: string; entityId: string; entityLabel?: string | null;
  action: string; details?: unknown; byUserId?: string | null;
}) {
  try {
    await db.activityLog.create({
      data: {
        entity: entry.entity,
        entityId: entry.entityId,
        entityLabel: entry.entityLabel ?? null,
        action: entry.action,
        details: entry.details ? JSON.stringify(entry.details) : null,
        byUserId: entry.byUserId ?? null,
      },
    });
  } catch {
    // el log nunca debe romper la operación principal
  }
}

/**
 * Genera el siguiente código legible (TKT-0001, AST-0001...).
 *
 * v5.1.5 (RF-214, contraejemplos de props/folio.test.ts): antes usaba
 * count()+1, con DOS defectos REALES:
 *  1. CARRERA bajo concurrencia: N creaciones simultáneas leen el mismo
 *     count, calculan el MISMO folio y el índice único de `code` rechazaba
 *     a los perdedores con 500 (reproducido: 3/8 y hasta 10/16 en 500).
 *  2. FRAGILIDAD ante borrados: al borrar un ticket intermedio el count baja
 *     y el siguiente folio chocaba con uno EXISTENTE — un 500 persistente
 *     (el reintento recalculaba el mismo número). Reproducido en I-2.
 * Ahora: MÁXIMO código existente + 1 — nunca reutiliza folios aunque se
 * borren filas, y las lagunas en la numeración son el costo documentado
 * (aceptable en un ITSM: el folio es identidad, no contador).
 * La carrera residual de creaciones SIMULTÁNEAS la cierra la ruta que crea
 * (reintento con jitter ante P2002, ver POST /api/tickets).
 */
export async function nextCode(prefix: string, model: "ticket" | "asset" | "project") {
  // Los 20 códigos más altos (orden lexicográfico descendente sobre el índice
  // único) y el máximo NUMÉRICO real entre ellos: robusto ante huecos y ante
  // el cruce de 4→5 dígitos (TKT-9999 ⇄ TKT-10000), donde el orden
  // lexicográfico deja de coincidir con el numérico.
  const ultimos =
    model === "ticket"
      ? await db.ticket.findMany({ orderBy: { code: "desc" }, take: 20, select: { code: true } })
      : model === "asset"
        ? await db.asset.findMany({ orderBy: { code: "desc" }, take: 20, select: { code: true } })
        : await db.project.findMany({ orderBy: { code: "desc" }, take: 20, select: { code: true } });
  const max = ultimos.reduce(
    (m, fila) => Math.max(m, Number(fila.code.replace(/^[A-Za-z]+-/, "")) || 0),
    0
  );
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}

/** Parsea fecha ISO o null de un body JSON */
export function parseDate(v: unknown): Date | null | undefined {
  if (v === null) return null;
  if (v === undefined || v === "") return undefined;
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? undefined : d;
}

/**
 * (v4.4.6, RF-116) Origen absoluto de la petición (proxy-aware) para construir
 * enlaces de correo (enlace privado del portal, resets, verificaciones).
 *
 * v5.0.1 (RS-16, M-4): prioriza la variable de entorno `PUBLIC_BASE_URL` sobre
 * el Host/X-Forwarded-Host de la petición. El origen derivado de las cabeceras
 * es envenenable por el cliente (host-header poisoning): un atacante que
 * provoque un forgot-password con `Host: atacante.com` hacía que el correo
 * legítimo llevase el enlace de reset APUNTANDO al dominio del atacante (el
 * token viajaba al servidor del atacante → robo de cuenta). Con
 * `PUBLIC_BASE_URL` definida (documentada en deploy/env.ejemplo), los enlaces
 * SIEMPRE apuntan al origen canónico del servicio, digan lo que digan las
 * cabeceras. Sin ella se conserva el comportamiento proxy-aware original
 * (despliegues locales/directos, donde el gateway fija el Host y no aplica el
 * envenenamiento). El valor se normaliza sin barra final.
 */
export function originFromReq(req: Request): string {
  // Origen canónico configurado (RS-16): trim + quitar barras finales.
  const canonical = process.env.PUBLIC_BASE_URL?.trim();
  if (canonical) return canonical.replace(/\/+$/, "");
  const fwdHost = req.headers.get("x-forwarded-host");
  const host = fwdHost ?? req.headers.get("host") ?? "localhost:3000";
  const fwdProto = req.headers.get("x-forwarded-proto");
  const proto = fwdProto ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * (v4.4.6, RF-115) Modalidad de acceso del portal desde la tabla Setting.
 * Defecto "both" (autenticados y públicos). Nunca revienta: valor corrupto
 * en BD cae en el defecto.
 */
export async function readPortalAccessMode(): Promise<PortalAccessMode> {
  const { isPortalAccessMode, PORTAL_ACCESS_DEFAULT } = await import("./portal-access");
  const row = await db.setting.findUnique({ where: { key: "portal_access_mode" } });
  return isPortalAccessMode(row?.value) ? row.value : PORTAL_ACCESS_DEFAULT;
}

/**
 * (v4.0) Validación de moneda contra el CATÁLOGO DINÁMICO (Administración →
 * Monedas) en lugar de un enum hardcodeado MXN/USD/EUR: la organización puede
 * operar en GTQ u otras monedas y las APIs de inventario/contratos/licencias
 * deben aceptarlas mientras estén activas.
 */
export async function currencyError(code: string | null | undefined): Promise<string | null> {
  if (code == null || code === "") return null; // null/undefined = no validar (PATCH parcial)
  const rows = await db.currency.findMany({ select: { code: true, active: true } });
  const codes = rows.filter((r) => r.active).map((r) => r.code);
  if (codes.length === 0) return null; // catálogo vacío: no bloquear la operación
  return codes.includes(code)
    ? null
    : `Moneda «${code}» no está activa en el catálogo. Monedas activas: ${codes.join(", ")}`;
}

/** Filtros de búsqueda comunes (q sobre campos de texto) */
export const contains = (s: string): Prisma.StringFilter => ({ contains: s });
