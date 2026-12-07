// Nexo TI — Notificaciones del usuario actual (v2.2) · GET /api/notifications
// ?unread=1 → solo no leídas. Devuelve lista (más recientes primero) + conteo
// de no leídas para el badge de la campana. Requiere sesión.
import { NextRequest } from "next/server";
import { db, ok, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const unreadOnly = req.nextUrl.searchParams.get("unread") === "1";
    const where = { userId: session.id, ...(unreadOnly ? { read: false } : {}) };
    const [items, unread] = await Promise.all([
      db.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.notification.count({ where: { userId: session.id, read: false } }),
    ]);
    return ok({ items, unread });
  } catch (e) {
    return serverError(e);
  }
}
