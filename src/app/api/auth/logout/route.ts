// Nexo TI — Autenticación: cierre de sesión · POST /api/auth/logout
// Audita el logout (si había sesión) y borra la cookie con Max-Age=0.
// v5.0.1 (RS-12): NO usa requireSession a propósito — getSessionFromRequest
// nunca rechaza sesiones marcadas (twoFaPending NI mustChangePassword), que es
// justo lo que el escape hatch «Cerrar sesión» de ambos cerrojos necesita, y
// sigue respondiendo 200 sin sesión (idempotente para el cliente, que descarta
// su estado local pase lo que pase).
import { SESSION_COOKIE, getSessionFromRequest } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";

export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (session) {
    logAudit({
      user: session.name,
      role: session.role,
      action: "logout",
      entity: "auth",
      details: "Cierre de sesión",
    });
  }

  const res = new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
  res.headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
  return res;
}
