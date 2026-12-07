// Nexo TI — Autenticación: sesión actual · GET /api/auth/me (v4.8)
// Devuelve el usuario de la sesión (cookie o Bearer) o 401 si no hay sesión válida.
// Incluye flags v2.2: isRoot y mustChangePassword (para restaurar el diálogo
// forzado de cambio de contraseña tras una recarga) y `username` (v3.0 RF-60).
// v4.8 (RF-159): añade `twoFaPending` (claim del token — la sesión quedó
// limitada a la configuración del 2FA bajo política obligatoria) y
// `politica2fa` (política organizacional vigente leída de Setting) para que la
// UI pueda dirigir al usuario a completar su segundo factor.
// Las sesiones twoFaPending SÍ pueden consultar este endpoint: el cliente
// necesita conocer su propio estado.
// v5.0.1 (RS-12): igual para las sesiones marcadas mustChangePassword —
// allowPasswordPending deja pasar el cerrojo de contraseña pendiente porque
// el gate frontend necesita leer /api/auth/me para saber que sigue bloqueado.
import { db } from "@/lib/db";
import { requireSession, unauthorized } from "@/lib/nexoti/auth";

export async function GET(req: Request) {
  // v5.0.1 (RS-12): los dos claims de sesión pendiente (2FA y contraseña)
  // pasan por aquí — es la ruta de auto-consulta de estado del propio gate.
  const guard = requireSession(req, { allowTwoFaPending: true, allowPasswordPending: true });
  if (guard instanceof Response) return guard;
  const session = guard;
  // Los flags viven en la BD (no en el token) para que un cambio surta efecto
  // sin esperar a que expire la sesión firmada. El username (RF-60) también se
  // lee de la BD: el token solo transporta id/nombre/email/rol.
  const [user, politicaRow] = await Promise.all([
    db.user.findUnique({
      where: { id: session.id },
      select: { mustChangePassword: true, isRoot: true, active: true, username: true },
    }),
    db.setting.findUnique({ where: { key: "politica_2fa" } }),
  ]);
  if (!user || user.active === false) return unauthorized();
  const politica = politicaRow?.value;
  return Response.json({
    user: {
      id: session.id,
      name: session.name,
      email: session.email,
      username: user.username ?? null, // identificador de ingreso (RF-60)
      role: session.role,
      isRoot: user.isRoot === true,
      mustChangePassword: user.mustChangePassword === true,
    },
    // v4.8 (RF-159): estado de la sesión (desde el claim del token) y política
    // 2FA vigente ("opcional" si el Setting falta o trae un valor desconocido).
    twoFaPending: session.twoFaPending === true,
    politica2fa: politica === "recomendado" || politica === "obligatorio" ? politica : "opcional",
  });
}
