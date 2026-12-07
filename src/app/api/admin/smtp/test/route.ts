/**
 * Nexo TI — Prueba de SMTP (v2.2) · POST /api/admin/smtp/test
 * Envía un correo de prueba a la dirección indicada usando la configuración
 * guardada. Devuelve si fue real o simulado (SMTP desactivado) + error si falló.
 */
import { NextRequest } from "next/server";
import { forbidden, getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";
import { sendMail } from "@/lib/nexoti/mailer";
import { logAudit } from "@/lib/nexoti/audit";

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) return forbidden();

  let to = "";
  try {
    const body = (await req.json()) as { to?: string };
    to = typeof body.to === "string" ? body.to.trim() : "";
  } catch {
    to = "";
  }
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return Response.json({ error: "Indica un correo de destino válido" }, { status: 400 });
  }

  const result = await sendMail({
    to,
    subject: "Nexo TI — Correo de prueba",
    text:
      `Este es un correo de prueba enviado desde Nexo TI por ${session.name}.\n\n` +
      `Si lo estás leyendo, la configuración SMTP funciona correctamente.`,
  });

  logAudit({
    user: session.name,
    role: session.role,
    action: "probar_smtp",
    entity: "smtp",
    details: result.ok
      ? result.simulated
        ? `Prueba SIMULADA a ${to} (SMTP desactivado)`
        : `Prueba enviada a ${to}`
      : `Prueba FALLIDA a ${to}`,
  });

  if (!result.ok) {
    return Response.json({ error: result.error ?? "El envío falló", simulated: false }, { status: 502 });
  }
  return Response.json({
    ok: true,
    simulated: result.simulated,
    message: result.simulated
      ? "SMTP está desactivado: el correo quedó registrado en el log (modo simulado). Activa el servidor para envíos reales."
      : "Correo de prueba enviado correctamente.",
  });
}
