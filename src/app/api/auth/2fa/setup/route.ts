// Nexo TI — 2FA paso 1: generar secreto TOTP · POST /api/auth/2fa/setup (v4.7, RF-153)
// Requiere sesión. Genera un secreto base32 nuevo y lo guarda con
// totpEnabled=false (NO activo todavía): hasta que /api/auth/2fa/enable
// verifique el primer código, el login sigue funcionando con solo contraseña
// y un setup posterior puede sobreescribir este secreto.
// v4.8 (RF-159): admite sesiones twoFaPending — es precisamente el flujo que
// un usuario bajo política obligatoria debe poder completar durante su gracia.
import { NextRequest } from "next/server";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { generateTotpSecret, otpauthUri } from "@/lib/nexoti/totp";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    // v4.8 (RF-159): allowTwoFaPending — la sesión marcada puede (debe) poder
    // iniciar la configuración de su segundo factor.
    const guard = requireSession(req, { allowTwoFaPending: true });
    if (guard instanceof Response) return guard;
    const session = guard;

    const user = await db.user.findUnique({
      where: { id: session.id },
      select: { id: true, email: true, totpEnabled: true },
    });
    if (!user) return notFound("Usuario no encontrado");
    if (user.totpEnabled) return bad("El doble factor ya está activado");

    // Secreto nuevo: un setup abandonado (o repetido) simplemente se reemplaza.
    const secret = generateTotpSecret();
    await db.user.update({
      where: { id: user.id },
      data: { totpSecret: secret, totpEnabled: false },
    });

    logAudit({
      user: session.name,
      role: session.role,
      action: "2fa_setup",
      entity: "auth",
      entityId: session.id,
      details: "Secreto TOTP generado (pendiente de confirmación con un código)",
    });

    // otpauth:// para que la UI pinte el QR con cualquier app autenticadora.
    return ok({ secret, otpauth: otpauthUri(secret, user.email) });
  } catch (e) {
    return serverError(e);
  }
}
