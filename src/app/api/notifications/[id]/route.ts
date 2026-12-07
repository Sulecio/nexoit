// Nexo TI — Marcar una notificación como leída (v2.2) · PATCH /api/notifications/[id]
// Solo el dueño puede modificar sus notificaciones.
import { NextRequest } from "next/server";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;
    const existing = await db.notification.findUnique({ where: { id } });
    if (!existing || existing.userId !== session.id) return notFound("Notificación no encontrada");
    const updated = await db.notification.update({ where: { id }, data: { read: true } });
    return ok(updated);
  } catch (e) {
    return serverError(e);
  }
}
