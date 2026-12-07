// Nexo TI — Recuperación de contraseña · POST /api/auth/forgot-password
// (v4.4.4, RF-106) "Olvidé mi clave" profesional con doble vía:
//
//   · SMTP ACTIVO     → correo con enlace de un solo uso (1 h) que lleva a
//                       /?reset=<token> para que el propio usuario se ponga
//                       una clave nueva (flujo estándar de la industria).
//   · SMTP NO activo  → notificación in-app a TODOS los administradores y al
//                       root para que cambien la clave manualmente (desde
//                       Acceso → Usuarios) y la hagan llegar al usuario por
//                       el canal habitual — sin correo configurado un enlace
//                       jamás llegaría y el usuario quedaría bloqueado.
//
// Anti-abuso y anti-sondeo:
//   · Rate-limit 5/hora por IP (register-guard, misma disciplina que el
//     auto-registro) — nadie bombardea correos ni notificaciones.
//   · La respuesta NO revela si la cuenta existe (mismo cuerpo siempre):
//     enumerar usuarios con esta vía es inviable.
//   · El token es un secreto aleatorio de 24 bytes guardado con @unique:
//     pedir uno nuevo reemplaza al anterior (un solo enlace vivo por usuario).
import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { sendMail, getSmtpSettings } from "@/lib/nexoti/mailer";
import { logAudit } from "@/lib/nexoti/audit";
import { rateAllow, rateRetryMinutes, clientIpFromReq } from "@/lib/nexoti/register-guard";

export const dynamic = "force-dynamic";

const forgotSchema = z.object({
  identifier: z.string().trim().min(3, "Escribe tu usuario o correo").max(120),
});

/** Origen público del enlace (detrás de proxies/gateways, como el registro). */
function originFromReq(req: Request): string {
  const fwdHost = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const fwdProto = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim();
  const host = fwdHost || new URL(req.url).host;
  const proto = fwdProto || (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function POST(req: Request) {
  try {
    // ---- Rate-limit por IP (5/hora) ----
    const ip = clientIpFromReq(req);
    if (!rateAllow(ip, "forgot")) {
      return NextResponse.json(
        { error: `Demasiadas solicitudes. Espera ${rateRetryMinutes(ip, "forgot")} minuto(s) e inténtalo de nuevo.` },
        { status: 429 }
      );
    }

    const parsed = forgotSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
    }
    const idNorm = parsed.data.identifier.toLowerCase();

    // ---- Estado del correo (global, no secreto: la UI lo anuncia) ----
    const smtp = await getSmtpSettings();
    const smtpActive = smtp.smtp_enabled && !!smtp.smtp_host && !!smtp.smtp_from_email;

    // ---- Búsqueda por usuario O correo (paridad con el login) ----
    const user = await db.user.findFirst({
      where: { OR: [{ username: idNorm }, { email: idNorm }] },
      select: { id: true, name: true, email: true, username: true, active: true },
    });

    // Cuerpo de respuesta SIEMPRE idéntico exista o no la cuenta (anti-sondeo).
    const admins = await db.user.count({
      where: { active: true, OR: [{ role: "admin" }, { isRoot: true }] },
    });

    if (user && user.active) {
      let notifiedStaff = 0;
      let mailFallo = false;
      if (smtpActive) {
        // ---- Vía correo: enlace de un solo uso, 1 h ----
        const token = randomBytes(24).toString("hex");
        await db.user.update({
          where: { id: user.id },
          data: {
            resetToken: token,
            resetTokenExpires: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
        const link = `${originFromReq(req)}/?reset=${token}`;
        const envio = await sendMail({
          to: user.email,
          subject: "Restablece tu contraseña de Nexo TI",
          text:
            `Hola ${user.name},\n\n` +
            `Recibimos una solicitud para restablecer la contraseña de tu cuenta (${user.username ?? user.email}).\n` +
            `Pon una nueva aquí (el enlace es de un solo uso y expira en 1 hora):\n\n${link}\n\n` +
            `Si no fuiste tú, ignora este mensaje: tu contraseña actual sigue vigente.\n`,
          html:
            `<p>Hola <b>${user.name}</b>,</p>` +
            `<p>Recibimos una solicitud para restablecer la contraseña de tu cuenta (<b>${user.username ?? user.email}</b>).</p>` +
            `<p><a href="${link}">Poner una contraseña nueva</a></p>` +
            `<p style="color:#6b7280;font-size:12px">El enlace es de un solo uso y expira en 1 hora. Si no fuiste tú, ignora este mensaje: tu contraseña actual sigue vigente.</p>`,
        });
        // Respaldo (v4.4.4): si el servidor SMTP está configurado pero FALLA,
        // el usuario no queda varado esperando un correo que no llegará —
        // se notifica a los administradores igual que en la vía sin SMTP.
        mailFallo = envio.ok === false;
      }

      if (!smtpActive || mailFallo) {
        // ---- Vía administradores: notificación in-app para cambio manual ----
        const staff = await db.user.findMany({
          where: { active: true, OR: [{ role: "admin" }, { isRoot: true }] },
          select: { id: true },
        });
        if (staff.length > 0) {
          await db.notification.createMany({
            data: staff.map((a) => ({
              userId: a.id,
              type: "seguridad",
              title: "Solicitud de recuperación de contraseña",
              body:
                `El usuario ${user.name} (${user.username ?? "sin usuario"} · ${user.email}) olvidó su contraseña. ` +
                (mailFallo
                  ? `El envío del correo FALLÓ (revisa el registro de correos): cámbiala manualmente desde Acceso → Usuarios `
                  : `El módulo de correo NO está configurado: cámbiala manualmente desde Acceso → Usuarios `) +
                `y comunícasela por tu canal habitual.`,
              link: "acceso",
            })),
          });
          notifiedStaff = staff.length;
        }
      }

      logAudit({
        user: user.name,
        role: "recuperación",
        action: "solicitar_reset",
        entity: "usuario",
        entityId: user.id,
        details: smtpActive
          ? mailFallo
            ? `${user.email} — correo FALLÓ, notificados ${notifiedStaff} administrador(es) como respaldo`
            : `${user.email} — enlace de 1 h enviado por correo`
          : `${user.email} — notificados ${notifiedStaff} administrador(es) (SMTP no configurado)`,
      });
    } else if (user && !user.active) {
      // Cuenta inactiva: no filtramos nada, pero sí dejamos rastro del intento.
      logAudit({
        user: user.name,
        role: "recuperación",
        action: "solicitar_reset",
        entity: "usuario",
        entityId: user.id,
        details: "cuenta inactiva — solicitud ignorada (respuesta genérica)",
      });
    }

    // Respuesta genérica (idéntica exista o no la cuenta).
    return NextResponse.json({
      ok: true,
      smtp: smtpActive,
      adminCount: admins,
      message: smtpActive
        ? "Si la cuenta existe, enviamos un enlace a su correo para poner una contraseña nueva (expira en 1 hora). Revisa la carpeta de spam."
        : `Este servidor no tiene configurado el envío de correo. ${admins} administrador(es) recibieron una notificación para cambiar la clave manualmente y hacérsela llegar.`,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudo procesar la solicitud" },
      { status: 500 }
    );
  }
}
