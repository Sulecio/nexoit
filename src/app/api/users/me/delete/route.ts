// Nexo TI — GDPR: eliminación/anonimización de la cuenta · POST /api/users/me/delete (v4.7)
// Requiere sesión + body { password }. La cuenta raíz es indeleble (403).
// Verifica la contraseña contra BD (las cuentas SSO sin contraseña local se
// omiten: la sesión válida ya acredita al titular) y ANONIMIZA en una sola
// transacción: nombre/correo genéricos, credenciales y tokens a null,
// perfil y contactos borrados. Los tickets se PRESERVAN: sus FK siguen
// apuntando al usuario anonimizado (trazabilidad del historial).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, forbidden, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized, verifyPassword } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";

export const dynamic = "force-dynamic";

const deleteSchema = z.object({
  password: z.string({ message: "Ingresa tu contraseña para confirmar" }),
});

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();

    const parsed = deleteSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const user = await db.user.findUnique({ where: { id: session.id } });
    if (!user) return notFound("Usuario no encontrado");
    if (user.isRoot) return forbidden("La cuenta raíz no puede eliminarse");

    // Contraseña contra el hash REAL de BD. Cuentas SSO (password null): no
    // hay secreto local que presentar, la sesión válida basta.
    if (user.password && !verifyPassword(parsed.data.password, user.password)) {
      return bad("Contraseña incorrecta");
    }

    const emailOriginal = user.email;
    await db.$transaction([
      db.user.update({
        where: { id: user.id },
        data: {
          name: "Usuario eliminado",
          email: `anon-${user.id}@eliminado.nexoti.local`,
          username: null,
          phone: null,
          position: null,
          password: null,
          active: false,
          // secretos y tokens fuera
          totpSecret: null,
          totpEnabled: false,
          backupCodes: null,
          verifyToken: null,
          verifyTokenExpires: null,
          resetToken: null,
          resetTokenExpires: null,
        },
      }),
      db.userProfile.deleteMany({ where: { userId: user.id } }),
      db.userContact.deleteMany({ where: { userId: user.id } }),
    ]);

    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar_cuenta",
      entity: "usuario",
      entityId: user.id,
      details: `Cuenta anonimizada a petición del titular (email original: ${emailOriginal}); tickets preservados`,
    });

    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
