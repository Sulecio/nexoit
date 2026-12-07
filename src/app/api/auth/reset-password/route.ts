// Nexo TI — Restablecer contraseña con token · POST /api/auth/reset-password
// (v4.4.4, RF-106) Consume el enlace "olvidé mi clave" (?reset=<token>): valida
// vigencia (1 h), aplica la política de contraseñas y limpia el token (un solo
// uso). Público: se invoca desde la pantalla /?reset=… sin sesión.
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { rateAllow, rateRetryMinutes, clientIpFromReq } from "@/lib/nexoti/register-guard";

export const dynamic = "force-dynamic";

const resetSchema = z.object({
  token: z.string().min(20, "Enlace de recuperación inválido").max(128),
  password: z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .max(72, "La contraseña no puede superar 72 caracteres"),
});

export async function POST(req: Request) {
  try {
    // ---- Rate-limit por IP (5/hora): adivinar tokens es inviable ----
    const ip = clientIpFromReq(req);
    if (!rateAllow(ip, "forgot")) {
      return NextResponse.json(
        { error: `Demasiados intentos. Espera ${rateRetryMinutes(ip, "forgot")} minuto(s) e inténtalo de nuevo.` },
        { status: 429 }
      );
    }

    const parsed = resetSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
    }

    const user = await db.user.findUnique({
      where: { resetToken: parsed.data.token },
      select: { id: true, name: true, email: true, resetTokenExpires: true },
    });
    if (!user || !user.resetTokenExpires || user.resetTokenExpires.getTime() < Date.now()) {
      return NextResponse.json(
        {
          error:
            "El enlace de recuperación es inválido o ya expiró (dura 1 hora). Solicita uno nuevo con «¿Olvidaste tu contraseña?».",
        },
        { status: 400 }
      );
    }

    await db.user.update({
      where: { id: user.id },
      data: {
        password: hashPassword(parsed.data.password),
        resetToken: null,
        resetTokenExpires: null,
        // El usuario acaba de elegir su clave: no se le fuerza a cambiarla otra vez.
        mustChangePassword: false,
      },
    });

    logAudit({
      user: user.name,
      role: "recuperación",
      action: "reset_password",
      entity: "usuario",
      entityId: user.id,
      details: `${user.email} restableció su contraseña con el enlace`,
    });

    return NextResponse.json({
      ok: true,
      message: "Contraseña actualizada. Ya puedes iniciar sesión con tu nueva clave.",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudo restablecer la contraseña" },
      { status: 500 }
    );
  }
}
