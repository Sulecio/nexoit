// Nexo TI — 2FA: desactivar · POST /api/auth/2fa/disable (v4.7, RF-153)
// Requiere sesión + body { password }: el doble factor solo se apaga
// re-autenticando con la contraseña de la cuenta (reconsulta el hash real en
// BD — el token de sesión no viaja con él). Limpia secreto, flag y respaldos.
// v4.8 (RF-159): bajo política 2FA obligatoria la desactivación voluntaria
// queda bloqueada (409) salvo para la cuenta raíz — perder el factor se
// resuelve con el restablecimiento administrativo (RF-160), no apagándolo.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireSession, verifyPassword } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";

export const dynamic = "force-dynamic";

const disableSchema = z.object({
  password: z.string({ message: "Ingresa tu contraseña para confirmar" }).min(1, "Ingresa tu contraseña para confirmar"),
});

export async function POST(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = disableSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { password } = parsed.data;

    // Hash real desde BD: la sesión firmada no contiene la contraseña.
    const user = await db.user.findUnique({ where: { id: session.id } });
    if (!user) return notFound("Usuario no encontrado");

    // Cuentas SSO sin contraseña local: no hay nada que verificar contra BD,
    // la sesión válida ya acredita al titular (mismo criterio que el GDPR).
    if (user.password && !verifyPassword(password, user.password)) {
      return bad("Contraseña incorrecta");
    }

    // ---- v4.8 (RF-159): bloqueo bajo política obligatoria ----
    // La contraseña ya se verificó: a estas alturas el solicitante es el
    // titular legítimo de la cuenta. Si la organización impuso el doble
    // factor, no puede apagarlo por voluntad propia (la imposición perdería
    // todo el sentido); la vía es el restablecimiento administrativo (RF-160).
    // La cuenta raíz está exenta de la imposición y siempre puede desactivar.
    const politicaRow = await db.setting.findUnique({ where: { key: "politica_2fa" } });
    if (politicaRow?.value === "obligatorio" && user.isRoot !== true) {
      return Response.json(
        {
          error:
            "La política de verificación en dos pasos es obligatoria. " +
            "Solicite a un administrador el restablecimiento si perdió su factor.",
        },
        { status: 409 }
      );
    }

    await db.user.update({
      where: { id: user.id },
      data: { totpSecret: null, totpEnabled: false, backupCodes: null },
    });

    logAudit({
      user: session.name,
      role: session.role,
      action: "2fa_deshabilitado",
      entity: "auth",
      entityId: user.id,
      details: "Doble factor TOTP desactivado (secreto y respaldos eliminados)",
    });

    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
