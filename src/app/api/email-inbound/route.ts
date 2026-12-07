// Nexo TI — Webhook de correo entrante · POST /api/email-inbound
// Recibe correos del email-gateway (SMTP local o webhook de proveedores como
// SendGrid/Mailgun/Postmark) y ejecuta el pipeline completo de mesa de servicio:
// dedupe → filtros → tema de ayuda → ticket → auto-respuesta.
// Soporta payloads de proveedores: { from, fromName, to, subject, text, html, messageId }
// y el formato SendGrid inbound parse ({ from: "Nombre <correo>", subject, text }).
//
// (v5.0.1, RS-19) Autenticación por secreto compartido: el token esperado es
// process.env.INBOUND_TOKEN o el archivo db/security/inbound-token (el mismo
// que lee el email-gateway); se presenta en el header `x-inbound-token` o en
// `?token=` y se compara timing-safe. Sin secreto configurado → 503
// (fail-closed: mejor «no configurado» que un endpoint abierto); con secreto
// pero token ausente/distinto → 401. Además, rate-limit en memoria de 60
// req/min por IP (ventana deslizante).
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dbPath } from "@/lib/nexoti/paths";
import { ok, bad, serverError } from "@/lib/nexoti/server";
import { processInboundEmail } from "@/lib/nexoti/helpdesk";
import { ensureSeed } from "@/lib/nexoti/seed";

// ---------- (v5.0.1, RS-19) Secreto compartido ----------

/** Token esperado: env INBOUND_TOKEN con prioridad, o db/security/inbound-token.
 *  Si no hay ninguno configurado se devuelve "" → el endpoint queda cerrado
 *  (fail-closed: ninguna petición pasa sin token válido). */
function leerTokenEsperado(): string {
  const env = process.env.INBOUND_TOKEN?.trim();
  if (env) return env;
  try {
    const archivo = dbPath("security", "inbound-token");
    if (existsSync(archivo)) return readFileSync(archivo, "utf8").trim();
  } catch {
    // archivo ilegible → sin token configurado
  }
  return "";
}

/** Comparación timing-safe con guarda de longitud (buffers de distinta
 *  longitud → false sin llegar al timingSafeEqual, que exige igual tamaño). */
function tokenValido(presentado: string | null, esperado: string): boolean {
  if (!presentado || !esperado) return false;
  const a = Buffer.from(presentado);
  const b = Buffer.from(esperado);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// ---------- (v5.0.1, RS-19) Rate-limit en memoria por IP ----------

/** IP de la petición: primera IP de x-forwarded-for (cadena del proxy) o "local". */
function getKeyIp(req: NextRequest): string {
  const primera = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return primera || "local";
}

const RL_VENTANA_MS = 60_000;
const RL_MAX = 60;
const rlBuckets = new Map<string, number[]>();

/** Ventana deslizante: true si la IP ya gastó sus 60 req/min. */
function rateLimitHit(ip: string): boolean {
  const ahora = Date.now();
  const corte = ahora - RL_VENTANA_MS;
  const frescos = (rlBuckets.get(ip) ?? []).filter((t) => t > corte);
  if (frescos.length >= RL_MAX) {
    rlBuckets.set(ip, frescos);
    return true;
  }
  frescos.push(ahora);
  rlBuckets.set(ip, frescos);
  // Limpieza oportunista cuando el mapa crece (mismo patrón que api-auth.ts).
  if (rlBuckets.size > 512) {
    for (const [k, stamps] of rlBuckets) {
      if (!stamps.some((t) => t > corte)) rlBuckets.delete(k);
    }
  }
  return false;
}

/** Extrae nombre y correo de formatos tipo "Nombre <correo@x.com>" */
function parseAddress(v: unknown): { email: string; name: string | null } {
  if (typeof v !== "string" || !v.trim()) return { email: "", name: null };
  const m = v.match(/^\s*"?([^"<]*)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || null, email: m[2].trim() };
  return { email: v.trim(), name: null };
}

export async function POST(req: NextRequest) {
  try {
    // (RS-19) Rate-limit primero (protege el intento de fuerza bruta del token).
    if (rateLimitHit(getKeyIp(req))) {
      return NextResponse.json({ error: "Demasiadas peticiones" }, { status: 429 });
    }
    // (RS-19) Token compartido: header x-inbound-token o query ?token=.
    const esperado = leerTokenEsperado();
    if (!esperado) {
      // Sin secreto configurado no se acepta NADA (503, fail-closed): el
      // operador debe ver la mala configuración en vez de un endpoint abierto.
      return NextResponse.json({ error: "Webhook entrante no configurado" }, { status: 503 });
    }
    const presentado =
      req.headers.get("x-inbound-token") ?? req.nextUrl.searchParams.get("token");
    if (!tokenValido(presentado, esperado)) {
      return NextResponse.json({ error: "Token de webhook entrante inválido" }, { status: 401 });
    }

    await ensureSeed();
    let payload: Record<string, unknown>;
    try {
      payload = (await req.json()) as Record<string, unknown>;
    } catch {
      return bad("Cuerpo JSON inválido");
    }

    const fromParsed = parseAddress(payload.from ?? payload.sender ?? payload.envelope_from);
    const toParsed = parseAddress(payload.to ?? payload.recipient);
    const subject = String(payload.subject ?? (payload.headers as Record<string, unknown> | undefined)?.Subject ?? "").trim();
    if (!fromParsed.email) return bad("Falta el remitente (from)");
    if (!subject) return bad("Falta el asunto (subject)");

    const text =
      (typeof payload.text === "string" && payload.text.trim()) ||
      (typeof payload["body-plain"] === "string" && (payload["body-plain"] as string).trim()) ||
      null;
    const html =
      (typeof payload.html === "string" && payload.html.trim()) ||
      (typeof payload["body-html"] === "string" && (payload["body-html"] as string).trim()) ||
      null;
    const messageId =
      (typeof payload.messageId === "string" && payload.messageId) ||
      (typeof payload["Message-Id"] === "string" && payload["Message-Id"]) ||
      null;

    const result = await processInboundEmail({
      from: fromParsed.email,
      fromName: fromParsed.name ?? (typeof payload.fromName === "string" ? payload.fromName : null),
      to: toParsed.email || null,
      subject,
      text,
      html,
      messageId,
      source: "webhook",
    });
    return ok(result, result.status === "error" ? 400 : 201);
  } catch (e) {
    return serverError(e);
  }
}
