/**
 * Nexo TI — Configuración SMTP (v2.2, RF-57) · GET/PUT /api/admin/smtp
 * Solo administradores. La contraseña NUNCA se devuelve: GET expone
 * has_password para que la UI muestre "••••••" y solo se sobrescribe si se
 * envía una nueva. GET además entrega los presets (Gmail / Microsoft 365).
 */
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { forbidden, getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { getSmtpSettings, SMTP_PRESETS } from "@/lib/nexoti/mailer";

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) return forbidden();
  const s = await getSmtpSettings();
  return Response.json({
    smtp: {
      smtp_enabled: s.smtp_enabled,
      smtp_host: s.smtp_host,
      smtp_port: s.smtp_port,
      smtp_security: s.smtp_security,
      smtp_user: s.smtp_user,
      smtp_from_name: s.smtp_from_name,
      smtp_from_email: s.smtp_from_email,
      has_password: !!s.smtp_password,
    },
    presets: SMTP_PRESETS,
  });
}

export async function PUT(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) return forbidden();

  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return Response.json({ error: "Body inválido" }, { status: 400 });
    }

    const current = await getSmtpSettings();
    const str = (k: string, max: number): string | undefined => {
      const v = body[k];
      if (v === undefined) return undefined;
      if (typeof v !== "string") return null as unknown as string; // marcador de error
      return v.length <= max ? v : null as unknown as string;
    };

    const enabled = body["smtp_enabled"];
    if (enabled !== undefined && typeof enabled !== "boolean") {
      return Response.json({ error: "smtp_enabled debe ser booleano" }, { status: 400 });
    }
    const security = body["smtp_security"];
    if (security !== undefined && security !== "none" && security !== "ssl" && security !== "starttls") {
      return Response.json({ error: "smtp_security debe ser none | ssl | starttls" }, { status: 400 });
    }
    const port = body["smtp_port"];
    if (port !== undefined && (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535)) {
      return Response.json({ error: "smtp_port debe ser un puerto válido (1-65535)" }, { status: 400 });
    }

    const next = {
      smtp_enabled: (enabled as boolean | undefined) ?? current.smtp_enabled,
      smtp_host: str("smtp_host", 200) ?? current.smtp_host,
      smtp_port: (port as number | undefined) ?? current.smtp_port,
      smtp_security: (security as "none" | "ssl" | "starttls" | undefined) ?? current.smtp_security,
      smtp_user: str("smtp_user", 200) ?? current.smtp_user,
      // Contraseña: solo se cambia si viene una no vacía ("" no borra)
      smtp_password:
        typeof body["smtp_password"] === "string" && (body["smtp_password"] as string).length > 0
          ? (body["smtp_password"] as string).slice(0, 200)
          : current.smtp_password,
      smtp_from_name: str("smtp_from_name", 120) ?? current.smtp_from_name,
      smtp_from_email: str("smtp_from_email", 200) ?? current.smtp_from_email,
    };

    // Validación de coherencia si se activa
    if (next.smtp_enabled && (!next.smtp_host || !next.smtp_from_email)) {
      return Response.json(
        { error: "Para activar SMTP necesitas el servidor (host) y el correo remitente (from)" },
        { status: 400 }
      );
    }

    await db.$transaction(
      Object.entries(next).map(([key, value]) =>
        db.setting.upsert({
          where: { key },
          update: { value: String(value) },
          create: { key, value: String(value) },
        })
      )
    );

    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "smtp",
      details: `SMTP ${next.smtp_enabled ? "activado" : "desactivado"} · ${next.smtp_host}:${next.smtp_port} (${next.smtp_security})`,
    });

    return Response.json({
      ok: true,
      smtp: {
        smtp_enabled: next.smtp_enabled,
        smtp_host: next.smtp_host,
        smtp_port: next.smtp_port,
        smtp_security: next.smtp_security,
        smtp_user: next.smtp_user,
        smtp_from_name: next.smtp_from_name,
        smtp_from_email: next.smtp_from_email,
        has_password: !!next.smtp_password,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/admin/smtp]", msg);
    return Response.json({ error: "No se pudo guardar la configuración SMTP" }, { status: 500 });
  }
}
