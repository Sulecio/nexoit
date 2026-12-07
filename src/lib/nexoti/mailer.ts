/**
 * Nexo TI — Correo saliente SMTP (v2.2, RF-57)
 *
 * Soporte completo: sin cifrado, SSL/TLS implícito (puerto 465) y STARTTLS
 * (587). Presets para Gmail y Microsoft 365 en la UI de administración.
 *
 * Comportamiento:
 * - Si SMTP está desactivado o falla la configuración, el correo NO se pierde:
 *   se registra en EmailLog con estado "simulado"/"error" (modo bandeja demo).
 * - Si está activo, envía con nodemailer y registra el resultado.
 * - Las contraseñas viven en Setting (nunca se exponen por GET público).
 */
import nodemailer, { type Transporter } from "nodemailer";
import { db } from "@/lib/db";

export interface SmtpSettings {
  smtp_enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_security: "none" | "ssl" | "starttls";
  smtp_user: string;
  smtp_password: string;
  smtp_from_name: string;
  smtp_from_email: string;
}

export const SMTP_PRESETS: Record<string, { label: string; host: string; port: number; security: SmtpSettings["smtp_security"]; hint: string }> = {
  gmail: {
    label: "Gmail / Google Workspace",
    host: "smtp.gmail.com",
    port: 587,
    security: "starttls",
    hint: "Activa la verificación en 2 pasos y crea una contraseña de aplicación en myaccount.google.com/apppasswords.",
  },
  m365: {
    label: "Microsoft 365 / Outlook",
    host: "smtp.office365.com",
    port: 587,
    security: "starttls",
    hint: "Requiere autenticación moderna. Si tu tenant usa SMTP AUTH deshabilitado, actívalo o usa un conector SMTP.",
  },
  generic: {
    label: "Servidor propio",
    host: "",
    port: 587,
    security: "starttls",
    hint: "Puerto 465 suele ser SSL/TLS implícito; 587 usa STARTTLS.",
  },
};

const DEFAULTS: SmtpSettings = {
  smtp_enabled: false,
  smtp_host: "",
  smtp_port: 587,
  smtp_security: "starttls",
  smtp_user: "",
  smtp_password: "",
  smtp_from_name: "Nexo TI",
  smtp_from_email: "",
};

/** Lee la configuración SMTP de Setting (con valores por defecto). */
export async function getSmtpSettings(): Promise<SmtpSettings> {
  const rows = await db.setting.findMany({ where: { key: { startsWith: "smtp_" } } });
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const num = Number(map["smtp_port"]);
  const sec = map["smtp_security"];
  return {
    smtp_enabled: map["smtp_enabled"] === "true",
    smtp_host: map["smtp_host"] ?? DEFAULTS.smtp_host,
    smtp_port: Number.isFinite(num) && num > 0 && num < 65536 ? num : DEFAULTS.smtp_port,
    smtp_security: sec === "none" || sec === "ssl" || sec === "starttls" ? sec : DEFAULTS.smtp_security,
    smtp_user: map["smtp_user"] ?? DEFAULTS.smtp_user,
    smtp_password: map["smtp_password"] ?? DEFAULTS.smtp_password,
    smtp_from_name: map["smtp_from_name"] || DEFAULTS.smtp_from_name,
    smtp_from_email: map["smtp_from_email"] ?? DEFAULTS.smtp_from_email,
  };
}

let cachedTransport: { transporter: Transporter; stamp: string } | null = null;

/** Transporte nodemailer con caché por firma de configuración. */
function buildTransport(s: SmtpSettings): Transporter {
  const stamp = JSON.stringify([s.smtp_host, s.smtp_port, s.smtp_security, s.smtp_user, s.smtp_password]);
  if (cachedTransport && cachedTransport.stamp === stamp) return cachedTransport.transporter;
  const transporter = nodemailer.createTransport({
    host: s.smtp_host,
    port: s.smtp_port,
    secure: s.smtp_security === "ssl", // 465: TLS implícito
    requireTLS: s.smtp_security === "starttls",
    auth: s.smtp_user ? { user: s.smtp_user, pass: s.smtp_password } : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  cachedTransport = { transporter, stamp };
  return transporter;
}

export interface SendResult {
  ok: boolean;
  simulated: boolean;
  error?: string;
}

/**
 * Envía un correo (o lo simula si SMTP no está activo) y SIEMPRE lo registra
 * en EmailLog para trazabilidad.
 */
export async function sendMail(opts: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  ticketId?: string | null;
}): Promise<SendResult> {
  const s = await getSmtpSettings();

  // ---- Modo simulación (SMTP desactivado o incompleto) ----
  if (!s.smtp_enabled || !s.smtp_host || !s.smtp_from_email) {
    await db.notificationLog.create({
      data: {
        type: "smtp_simulado",
        toEmail: opts.to,
        subject: opts.subject,
        body: opts.text,
        ticketId: opts.ticketId ?? null,
      },
    }).catch(() => undefined);
    return { ok: true, simulated: true };
  }

  // ---- Envío real ----
  try {
    const transporter = buildTransport(s);
    await transporter.sendMail({
      from: `"${s.smtp_from_name}" <${s.smtp_from_email}>`,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      html: opts.html,
    });
    await db.notificationLog.create({
      data: {
        type: "smtp_enviado",
        toEmail: opts.to,
        subject: opts.subject,
        body: opts.text,
        ticketId: opts.ticketId ?? null,
      },
    }).catch(() => undefined);
    return { ok: true, simulated: false };
  } catch (e) {
    const error = e instanceof Error ? e.message : "Error desconocido de SMTP";
    await db.notificationLog.create({
      data: {
        type: "smtp_error",
        toEmail: opts.to,
        subject: opts.subject,
        body: `${opts.text}\n\n[ERROR SMTP] ${error.slice(0, 400)}`,
        ticketId: opts.ticketId ?? null,
      },
    }).catch(() => undefined);
    return { ok: false, simulated: false, error };
  }
}
