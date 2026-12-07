// Nexo TI — API de presencia (detección de colisión de agentes) · POST /api/tickets/[id]/presence
// Registra un latido de "estoy viendo este ticket" y devuelve los otros agentes activos.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const presenceSchema = z.object({
  sessionId: z.string().min(6).max(64),
  userName: z.string().min(1).max(80),
});

const STALE_MS = 90_000; // 90 s sin latido → ya no está viendo

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = presenceSchema.safeParse(await req.json());
    if (!parsed.success) return ok({ others: [] }); // latidos inválidos no rompen la UI
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");

    await db.ticketPresence.upsert({
      where: { ticketId_sessionId: { ticketId: id, sessionId: parsed.data.sessionId } },
      create: { ticketId: id, sessionId: parsed.data.sessionId, userName: parsed.data.userName },
      update: { userName: parsed.data.userName, lastSeenAt: new Date() },
    });

    const cutoff = new Date(Date.now() - STALE_MS);
    const active = await db.ticketPresence.findMany({
      where: { ticketId: id, lastSeenAt: { gte: cutoff }, sessionId: { not: parsed.data.sessionId } },
      select: { sessionId: true, userName: true, lastSeenAt: true },
    });
    return ok({ others: active });
  } catch (e) {
    return serverError(e);
  }
}
