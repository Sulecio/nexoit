// Nexo TI — Auto-registro del portal · POST /api/auth/register (v4.4.2, RF-100)
// El cliente se da de alta por sí mismo y entra a "Mis tickets" sin recordar
// códigos. Anti-spam de 3 capas (ver register-guard.ts):
//   captcha HMAC de un solo uso + rate-limit 5/hora por IP + honeypot.
// Verificación de correo: si SMTP está ACTIVO se envía un enlace y la cuenta
// queda bloqueada hasta confirmarlo; si SMTP NO está configurado (sandbox,
// instalaciones sin correo) la cuenta se crea YA VERIFICADA y el hecho queda
// en la bitácora — el operador puede activar SMTP después sin bloquear a los
// usuarios ya registrados.
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { sendMail, getSmtpSettings } from "@/lib/nexoti/mailer";
import { verifyCaptcha, rateAllow, rateRetryMinutes, clientIpFromReq } from "@/lib/nexoti/register-guard";

export const dynamic = "force-dynamic";

const registerSchema = z.object({
  name: z.string().trim().min(2, "Tu nombre debe tener al menos 2 caracteres").max(80),
  email: z.string().trim().email("Correo electrónico inválido").max(160)
    .transform((v) => v.toLowerCase()),
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(128),
  captchaToken: z.string().min(10),
  captchaAnswer: z.number({ message: "Resuelve la verificación humana" }).int(),
  // Honeypot: campo oculto que solo los bots rellenan.
  website: z.string().max(0, "Solicitud rechazada").optional().or(z.literal("")),
});

/** Origen público del enlace de verificación (detrás de proxies/gateways). */
function originFromReq(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim()
    ?? new URL(req.url).protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim()
    ?? req.headers.get("host")
    ?? new URL(req.url).host;
  return `${proto}://${host}`;
}

export async function POST(req: NextRequest) {
  try {
    // ---- Capa 2: rate-limit por IP (5/hora) ----
    const ip = clientIpFromReq(req);
    if (!rateAllow(ip, "register")) {
      return NextResponse.json(
        { error: `Demasiadas cuentas creadas desde esta red. Inténtalo de nuevo en ${rateRetryMinutes(ip, "register")} min.` },
        { status: 429 }
      );
    }

    const parsed = registerSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
    }
    const { name, email, phone, password, captchaToken, captchaAnswer, website } = parsed.data;

    // ---- Capa 3: honeypot ----
    if (website) {
      // Bot detectado: respuesta genérica (no revelamos por qué se rechazó).
      return NextResponse.json({ error: "No se pudo procesar el registro" }, { status: 400 });
    }

    // ---- Capa 1: captcha firmado de un solo uso ----
    const captchaError = verifyCaptcha(captchaToken, captchaAnswer);
    if (captchaError) {
      return NextResponse.json({ error: captchaError }, { status: 400 });
    }

    // ---- Duplicados ----
    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: "Ya existe una cuenta con este correo. Inicia sesión o solicita ayuda al soporte." },
        { status: 409 }
      );
    }

    // ---- ¿SMTP activo? (decide verificación por enlace vs auto-verificación) ----
    // Sin SMTP configurado, el enlace de verificación JAMÁS llegaría: la cuenta
    // nace verificada y el hecho queda en la bitácora (el operador puede activar
    // SMTP después; los usuarios ya registrados no quedan bloqueados).
    const smtp = await getSmtpSettings();
    const smtpActive = smtp.smtp_enabled && !!smtp.smtp_host && !!smtp.smtp_from_email;

    // ---- Creación de la cuenta ----
    const token = randomBytes(24).toString("hex");
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const user = await db.user.create({
      data: {
        name,
        email,
        phone: phone || null,
        password: hashPassword(password),
        role: "solicitante",
        active: true,
        // Sin SMTP el enlace jamás llegaría: la cuenta nace verificada (auditado).
        emailVerified: !smtpActive,
        verifyToken: smtpActive ? token : null,
        verifyTokenExpires: smtpActive ? expires : null,
      },
      select: { id: true, name: true, email: true },
    });

    // ---- Envío del enlace de verificación (solo con SMTP real) ----
    if (smtpActive) {
      const origin = originFromReq(req);
      const link = `${origin}/?portal=1&verify=${token}`;
      await sendMail({
        to: email,
        subject: "Verifica tu cuenta de Nexo TI",
        text:
          `Hola ${name},\n\n` +
          `Alguien (esperamos que tú) creó una cuenta en el portal de Nexo TI con este correo.\n` +
          `Confírmala para poder iniciar sesión:\n\n${link}\n\n` +
          `El enlace expira en 24 horas. Si no fuiste tú, ignora este mensaje y la cuenta se eliminará sola al expirar.\n`,
        html:
          `<p>Hola <b>${name}</b>,</p>` +
          `<p>Alguien (esperamos que tú) creó una cuenta en el portal de <b>Nexo TI</b> con este correo.</p>` +
          `<p><a href="${link}">Confirmar mi cuenta</a></p>` +
          `<p style="color:#6b7280;font-size:12px">El enlace expira en 24 horas. Si no fuiste tú, ignora este mensaje.</p>`,
      });
    }

    logAudit({
      user: name,
      role: "solicitante (auto-registro)",
      action: "crear",
      entity: "usuario",
      entityId: user.id,
      details: smtpActive
        ? `${email} — verificación de correo pendiente (SMTP activo)`
        : `${email} — auto-verificado (SMTP no configurado)`,
    });

    return NextResponse.json(
      {
        ok: true,
        needsVerification: smtpActive,
        message: smtpActive
          ? "Cuenta creada. Te enviamos un enlace de verificación a tu correo (revisa spam)."
          : "Cuenta creada y verificada. Ya puedes iniciar sesión.",
      },
      { status: 201 }
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudo completar el registro" },
      { status: 500 }
    );
  }
}
