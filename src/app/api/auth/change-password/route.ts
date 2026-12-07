/**
 * Nexo TI — Cambio de contraseña propia (v2.2) · POST /api/auth/change-password
 * Cualquier usuario autenticado (cookie o Bearer). Exige la contraseña actual
 * correcta; la nueva debe tener ≥8 caracteres. Limpia mustChangePassword.
 * Usado por el cerrojo del primer ingreso del root, el gate de contraseña
 * pendiente (v5.0.1) y "Mi cuenta".
 *
 * v5.0.1 (RS-12, H-4): tras un cambio exitoso se RE-EMITE una sesión LIMPIA
 * (sin el claim mustChangePassword) que se devuelve igual que /api/auth/2fa/enable:
 * `{ ok: true, token }` + set-cookie. El cliente debe canjear el token nuevo
 * (setSessionToken de auth-client.ts) ANTES de refrescar la sesión — si no,
 * /api/auth/me seguiría reportando la sesión bloqueada. Las sesiones marcadas
 * `mustChangePassword` pueden llegar hasta aquí (es justamente su ruta de
 * rescate); las `twoFaPending` conservan ese claim en la sesión re-emitida
 * (su configuración sigue pendiente).
 */
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { SESSION_COOKIE, requireSession, hashPassword, signSession, verifyPassword } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";

export async function POST(req: NextRequest) {
  // v5.0.1 (RS-12): allowPasswordPending — esta ruta ES el flujo de rescate de
  // una sesión marcada mustChangePassword (el resto de la API la bloquea).
  // allowTwoFaPending: paridad con el comportamiento anterior (una sesión en
  // plena configuración del 2FA también puede cambiar su contraseña).
  const guard = requireSession(req, { allowTwoFaPending: true, allowPasswordPending: true });
  if (guard instanceof Response) return guard;
  const session = guard;

  let currentPassword = "";
  let newPassword = "";
  try {
    const body = (await req.json()) as { currentPassword?: string; newPassword?: string };
    currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
    newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
  } catch {
    currentPassword = "";
  }

  if (!currentPassword || !newPassword) {
    return Response.json({ error: "Indica tu contraseña actual y la nueva" }, { status: 400 });
  }
  if (newPassword.length < 8) {
    return Response.json({ error: "La nueva contraseña debe tener al menos 8 caracteres" }, { status: 400 });
  }
  if (newPassword === currentPassword) {
    return Response.json({ error: "La nueva contraseña debe ser distinta de la actual" }, { status: 400 });
  }

  const user = await db.user.findUnique({ where: { id: session.id } });
  if (!user) return Response.json({ error: "No autenticado" }, { status: 401 });
  if (!verifyPassword(currentPassword, user.password)) {
    logAudit({
      user: user.name, role: user.role, action: "cambio_password_fallido", entity: "usuario",
      entityId: user.id, details: "Contraseña actual incorrecta",
    });
    return Response.json({ error: "La contraseña actual no es correcta" }, { status: 403 });
  }

  // (a) La cuenta queda limpia en BD: el flag ya no debe reaparecer en futuros logins.
  await db.user.update({
    where: { id: user.id },
    data: { password: hashPassword(newPassword), mustChangePassword: false },
  });

  // La advertencia persistente de "cambia tu contraseña" (si existía) se marca leída
  await db.notification.updateMany({
    where: { userId: user.id, type: "seguridad", read: false, title: { contains: "contraseña" } },
    data: { read: true },
  });

  logAudit({
    user: user.name, role: user.role, action: "cambiar_password", entity: "usuario",
    entityId: user.id, details: user.mustChangePassword
      ? "Cambio forzado completado (primer ingreso)"
      : "Cambio desde Mi cuenta",
  });

  // (b) v5.0.1 (RS-12): sesión LIMPIA re-emitida (sin mustChangePassword) y
  // devuelta como /api/auth/2fa/enable — { token } + set-cookie — para que el
  // cliente canjee el token marcado por el nuevo. El claim twoFaPending se
  // CONSERVA si la sesión actuante lo traía: esa configuración sigue pendiente
  // y su cerrojo (TwoFaPendingGate) la gestiona por su cuenta.
  const { token, maxAgeSeconds } = signSession({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    ...(session.twoFaPending === true ? { twoFaPending: true } : {}),
  });
  // v5.0.1 (RS-09, H-2): SIEMPRE SameSite=Lax (el canal Bearer cubre el iframe
  // del live preview — ver comentario de /api/auth/login).
  const viaHttps = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
  const cookieAttrs = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${viaHttps ? "; Secure" : ""}; Max-Age=${maxAgeSeconds}`;

  const res = new Response(JSON.stringify({ ok: true, token }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
  res.headers.append("set-cookie", cookieAttrs);
  return res;
}
