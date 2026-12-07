// Nexo TI — Gestión de tokens personales de API (RF-136 / RF-156) · GET/POST /api/tokens
// GET  → tokens DEL usuario (?todos=1 para admins: de toda la organización)
// POST → crea un token (el raw se muestra UNA sola vez en la respuesta)
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { requireStaff, isAdmin } from "@/lib/nexoti/auth";
import { generateApiToken, API_SCOPES, type ApiScope } from "@/lib/nexoti/api-auth";

const scopeEnum = z.enum(API_SCOPES.map((s) => s.scope) as [ApiScope, ...ApiScope[]]);

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener entre 3 y 60 caracteres").max(60),
  scopes: z
    .array(scopeEnum)
    .min(1, "Selecciona al menos un alcance")
    .max(8, "Máximo 8 alcances por token"),
  expiresAt: z
    .string()
    .optional()
    .refine(
      (v) => {
        if (!v) return true;
        const d = new Date(v);
        return !isNaN(d.getTime()) && d.getTime() > Date.now();
      },
      { message: "La fecha de expiración debe ser una fecha futura válida" }
    ),
  // v4.7 (RF-156): límites de uso opcionales — null = límite global / sin cuota.
  rateLimitPerMin: z
    .number({ message: "El límite por minuto debe ser un número" })
    .int("El límite por minuto debe ser un número entero")
    .min(1, "El límite por minuto debe estar entre 1 y 600")
    .max(600, "El límite por minuto debe estar entre 1 y 600")
    .optional()
    .nullable(),
  quotaMonthly: z
    .number({ message: "La cuota mensual debe ser un número" })
    .int("La cuota mensual debe ser un número entero")
    .min(1, "La cuota mensual debe ser de al menos 1 llamada")
    .optional()
    .nullable(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;

    // Por defecto: solo los del usuario. ?todos=1 + admin: toda la organización.
    const all = isAdmin(guard) && req.nextUrl.searchParams.get("todos") === "1";
    const data = await db.apiToken.findMany({
      where: all ? {} : { userId: guard.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
        // v4.7 (RF-156): consumo y límites para el panel de uso.
        rateLimitPerMin: true,
        quotaMonthly: true,
        usageCount: true,
        usageWindowStart: true,
        user: { select: { name: true } },
      },
    });
    return ok({ data });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
    const { raw, hash, prefix } = generateApiToken();
    const token = await db.apiToken.create({
      data: {
        name: parsed.data.name,
        prefix,
        tokenHash: hash,
        scopes: parsed.data.scopes,
        userId: guard.id,
        expiresAt,
        // v4.7 (RF-156): límites propios (null = global/ilimitada) y apertura
        // de la ventana mensual de consumo desde la creación.
        rateLimitPerMin: parsed.data.rateLimitPerMin ?? null,
        quotaMonthly: parsed.data.quotaMonthly ?? null,
        usageWindowStart: new Date(),
      },
      select: {
        id: true, name: true, prefix: true, scopes: true, expiresAt: true,
        rateLimitPerMin: true, quotaMonthly: true,
      },
    });
    logAudit({
      user: guard.name,
      role: guard.role,
      action: "crear",
      entity: "apiToken",
      entityId: prefix,
      details: parsed.data.name,
    });
    // El token en claro (raw) se devuelve UNA sola vez: no hay recuperación.
    return ok({
      token: { ...token, raw },
      aviso: "Cópialo ahora: no volverá a mostrarse",
    });
  } catch (e) {
    return serverError(e);
  }
}
