// Nexo TI — Marcar todas las notificaciones como leídas (v2.2) · POST /api/notifications/read-all
import { db, ok, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";

export async function POST(req: Request) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const result = await db.notification.updateMany({
      where: { userId: session.id, read: false },
      data: { read: true },
    });
    return ok({ updated: result.count });
  } catch (e) {
    return serverError(e);
  }
}
