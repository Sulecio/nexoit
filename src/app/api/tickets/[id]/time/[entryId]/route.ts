// Nexo TI — API de entrada de tiempo individual · DELETE /api/tickets/[id]/time/[entryId]
// v4.8 (RF-162): elimina un registro (su autor o un admin) y recalcula el total
// denormalizado desde la suma de las entradas restantes del ticket.
import { NextRequest } from "next/server";
import { db, ok, notFound, forbidden, serverError } from "@/lib/nexoti/server";
import { requireStaff, isAdmin } from "@/lib/nexoti/auth";

type Params = { params: Promise<{ id: string; entryId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id, entryId } = await params;
    const entry = await db.ticketTimeEntry.findUnique({ where: { id: entryId } });
    if (!entry || entry.ticketId !== id) return notFound("Registro de tiempo no encontrado");
    if (entry.userId !== guard.id && !isAdmin(guard)) {
      return forbidden("Solo el autor del registro o un administrador puede eliminarlo");
    }
    await db.ticketTimeEntry.delete({ where: { id: entryId } });
    // Recalcula el total desde la fuente de verdad (suma de entradas)
    const agg = await db.ticketTimeEntry.aggregate({
      where: { ticketId: id },
      _sum: { minutes: true },
    });
    const total = agg._sum.minutes ?? 0;
    await db.ticket.update({ where: { id }, data: { timeSpentMinutes: total } });
    await db.ticketEvent.create({
      data: { ticketId: id, type: "tiempo", toValue: `-${entry.minutes}m`, byUserId: guard.id },
    });
    return ok({ ok: true, total });
  } catch (e) {
    return serverError(e);
  }
}
