// Nexo TI — 2FA: restablecimiento administrativo · POST /api/auth/2fa/admin-reset (v4.8, RF-160)
// Vía de rescate para un usuario que perdió su segundo factor (o cuya gracia de
// la política obligatoria venció): un administrador re-autenticado con SU PROPIA
// contraseña limpia el TOTP del objetivo y estampa twoFaResetAt, lo que abre un
// periodo de gracia individual renovado para esa cuenta (RF-159).
// - requireAdmin SIN allowTwoFaPending: un admin con su propia sesión marcada
//   debe completar su configuración antes de rescatar a otros.
// - La contraseña del body es la del ADMIN actuante (re-autenticación para la
//   acción sensible), nunca la del objetivo.
// - El objetivo recibe una notificación de seguridad (pasa sin filtro de prefs)
//   y el evento queda en la bitácora de auditoría con el detalle reforzado.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, forbidden, serverError } from "@/lib/nexoti/server";
import { requireAdmin, unauthorized, verifyPassword } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { notifyUsers } from "@/lib/nexoti/notify";

export const dynamic = "force-dynamic";

const resetSchema = z.object({
  userId: z
    .string({ message: "Falta el usuario a restablecer" })
    .min(1, "Falta el usuario a restablecer"),
  password: z
    .string({ message: "Ingresa tu contraseña para confirmar" })
    .min(1, "Ingresa tu contraseña para confirmar"),
});

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = resetSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { userId, password } = parsed.data;

    // Registro completo del admin actuante (hash + isRoot reales desde BD: el
    // token firmado no transporta ninguno de los dos) y del objetivo.
    const [target, admin] = await Promise.all([
      db.user.findUnique({ where: { id: userId } }),
      db.user.findUnique({ where: { id: session.id } }),
    ]);

    // ---- Validaciones (en orden) ----
    if (!target) return notFound("Usuario no encontrado");
    if (userId === session.id) {
      return bad("Use la desactivación normal para su propia cuenta");
    }
    if (!admin) return unauthorized();
    // La cuenta raíz solo puede ser restablecida por otra cuenta raíz.
    if (target.isRoot && admin.isRoot !== true) {
      return forbidden("Solo un administrador raíz puede restablecer el segundo factor de la cuenta raíz");
    }
    // Re-autenticación del admin: mismo patrón de verificación scrypt que usa
    // el login (verifyPassword contra el hash real de BD). Si el admin no tiene
    // contraseña local (aprovisionado por SSO), se permite: su identidad ya fue
    // acreditada por el IdP al emitir/validar la sesión — igual criterio que
    // /api/auth/2fa/disable con cuentas SSO.
    if (admin.password && !verifyPassword(password, admin.password)) {
      return Response.json({ error: "Contraseña incorrecta" }, { status: 401 });
    }

    // ---- Acción: limpiar el segundo factor y abrir la gracia individual ----
    await db.user.update({
      where: { id: target.id },
      data: { totpSecret: null, totpEnabled: false, backupCodes: null, twoFaResetAt: new Date() },
    });

    // Auditoría reforzada: quién restableció, a quién y el contacto del afectado.
    logAudit({
      user: session.name,
      role: session.role,
      action: "2fa_admin_reset",
      entity: "usuario",
      entityId: target.id,
      details: `Restablecido el segundo factor de ${target.name} <${target.email}> por solicitud administrativa`,
    });

    // Notificación al afectado (tipo "seguridad": pasa sin filtro de prefs).
    await notifyUsers([target.id], {
      type: "seguridad",
      title: "Verificación en dos pasos restablecida",
      body: "Un administrador restableció su segundo factor. Deberá configurarlo de nuevo la próxima vez que inicie sesión.",
    });

    return ok({ ok: true, user: { id: target.id, name: target.name, email: target.email } });
  } catch (e) {
    return serverError(e);
  }
}
