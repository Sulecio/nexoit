// Nexo TI — Chat interno · GET /api/chat/users (v3.0, RF-63)
// Directorio para iniciar conversaciones:
// - agente/admin → todos los usuarios activos (necesidad operativa, §4.6.5)
// - solicitante → solo agentes y admins (para abrir su chat de soporte)
import { NextRequest } from "next/server";
import { db, ok, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();

    const esInterno = session.role === "admin" || session.role === "agente";
    const usuarios = await db.user.findMany({
      where: esInterno ? { active: true } : { active: true, role: { in: ["agente", "admin"] } },
      select: {
        id: true,
        name: true,
        username: true,
        email: true,
        role: true,
        isBot: true, // v5.0 (RF-179): distingue a Nexobot en la lista
        profile: { select: { extension: true } },
      },
      orderBy: [{ role: "asc" }, { name: "asc" }],
    });

    return ok({
      data: usuarios.map((u) => ({
        id: u.id,
        name: u.name,
        username: u.username,
        email: u.email,
        role: u.role,
        isBot: u.isBot === true,
        extension: u.profile?.extension ?? null,
      })),
    });
  } catch (e) {
    return serverError(e);
  }
}
