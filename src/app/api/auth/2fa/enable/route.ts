// Nexo TI — 2FA paso 2: activar con el primer código · POST /api/auth/2fa/enable (v4.7, RF-153)
// Requiere sesión + body { code }: verifica el código TOTP contra el secreto
// PENDIENTE (generado en /setup). Si es correcto activa totpEnabled=true,
// genera 8 códigos de respaldo y devuelve SUS HASHES jamás: los códigos en
// claro UNA sola vez en esta respuesta (patrón de los apiToken). Si se pierde
// la respuesta no hay forma de recuperarlos: habrá que deshabilitar el 2FA
// con la contraseña y reactivarlo.
// v4.8 (RF-159): admite sesiones twoFaPending y, al completar la activación,
// emite un token NUEVO sin el claim (mismo cuerpo/cookie que el login) para
// que el cliente reemplace el token pendiente. Además limpia twoFaResetAt:
// con el factor activo, la gracia individual ya no aplica.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { SESSION_COOKIE, requireSession, signSession } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { generateBackupCodes, hashBackupCode, verifyTotpCode } from "@/lib/nexoti/totp";

export const dynamic = "force-dynamic";

const enableSchema = z.object({
  code: z
    .string({ message: "Ingresa el código de 6 dígitos de tu app autenticadora" })
    .trim()
    .regex(/^\d{6}$/, "El código debe ser de 6 dígitos"),
});

export async function POST(req: NextRequest) {
  try {
    // v4.8 (RF-159): allowTwoFaPending — completar la activación es justo lo
    // que una sesión marcada debe poder hacer durante su periodo de gracia.
    const guard = requireSession(req, { allowTwoFaPending: true });
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = enableSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { code } = parsed.data;

    const user = await db.user.findUnique({
      where: { id: session.id },
      // v4.8: name/email/role se necesitan para firmar la sesión refrescada.
      select: { id: true, name: true, email: true, role: true, totpSecret: true, totpEnabled: true },
    });
    if (!user) return notFound("Usuario no encontrado");
    if (user.totpEnabled) return bad("El doble factor ya está activado");
    if (!user.totpSecret) {
      return bad("Primero genera el secreto desde el paso anterior");
    }

    if (!verifyTotpCode(user.totpSecret, code)) {
      return bad("Código incorrecto");
    }

    // Activación: quedan los 8 respaldos (hashes) y el secreto confirmado.
    // v4.8 (RF-159/160): twoFaResetAt se limpia — con el factor activo, la
    // gracia individual del rescate administrativo deja de aplicar.
    const backupCodes = generateBackupCodes(8);
    await db.user.update({
      where: { id: user.id },
      data: {
        totpEnabled: true,
        backupCodes: JSON.stringify(backupCodes.map((c) => hashBackupCode(c))),
        twoFaResetAt: null,
      },
    });

    logAudit({
      user: session.name,
      role: session.role,
      action: "2fa_habilitado",
      entity: "auth",
      entityId: session.id,
      details: `Doble factor TOTP activado con 8 códigos de respaldo${
        session.twoFaPending === true ? " (sesión pendiente refrescada: política obligatoria)" : ""
      }`,
    });

    // v4.8 (RF-159): si la sesión actuante era pendiente (política obligatoria),
    // se emite un token NUEVO SIN el claim — mismo patrón de cookie HttpOnly
    // que el login — para que el cliente reemplace el token marcado y la
    // sesión quede desbloqueada para el resto de la API.
    if (session.twoFaPending === true) {
      const { token, maxAgeSeconds } = signSession({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      });
      // v5.0.1 (RS-09, H-2): SIEMPRE SameSite=Lax (el canal Bearer cubre el
      // iframe del live preview — ver comentario de /api/auth/login).
      const viaHttps = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
      const cookieAttrs = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${viaHttps ? "; Secure" : ""}; Max-Age=${maxAgeSeconds}`;
      const res = new Response(
        JSON.stringify({ backupCodes, token }),
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
      );
      res.headers.append("set-cookie", cookieAttrs);
      return res;
    }

    // Única ocasión en que los respaldos viajan en claro.
    return ok({ backupCodes });
  } catch (e) {
    return serverError(e);
  }
}
