// Nexo TI — API de pausas del SLA · GET/POST /api/tickets/[id]/pauses
// v4.8 (RF-165): congela el vencimiento mientras la pausa está activa (endedAt
// null). Al reanudar, slaDueAt se extiende por los minutos pausados y el
// acumulado viaja denormalizado en Ticket.slaPausedMinutes. Los tickets con
// pausa activa quedan fuera de la cola de vencidos y del sweep de escalamiento.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const actionSchema = z.object({
  accion: z.enum(["pausar", "reanudar"]),
  motivo: z.string().min(1, "El motivo de la pausa es obligatorio").max(200).nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, slaPausedMinutes: true },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    const pauses = await db.slaPause.findMany({
      where: { ticketId: id },
      orderBy: { startedAt: "desc" },
    });
    return ok({
      data: pauses,
      activa: pauses.some((p) => p.endedAt === null),
      totalMin: ticket.slaPausedMinutes,
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = actionSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, status: true, slaDueAt: true, slaPausedMinutes: true },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    const { accion, motivo } = parsed.data;

    if (accion === "pausar") {
      if (!motivo) return bad("El motivo de la pausa es obligatorio");
      const active = await db.slaPause.findFirst({
        where: { ticketId: id, endedAt: null },
        select: { id: true },
      });
      if (active) {
        return Response.json({ error: "El SLA del ticket ya está en pausa" }, { status: 409 });
      }
      if (ticket.status === "resuelto" || ticket.status === "cerrado" || ticket.status === "cancelado") {
        return bad("No se puede pausar el SLA de un ticket cerrado o resuelto");
      }
      await db.slaPause.create({ data: { ticketId: id, motivo } });
      await db.ticketEvent.create({
        data: { ticketId: id, type: "pausa_sla", toValue: `Pausado: ${motivo}`, byUserId: guard.id },
      });
      return ok({ ok: true, activa: true, totalMin: ticket.slaPausedMinutes });
    }

    // ---- reanudar ----
    const active = await db.slaPause.findFirst({ where: { ticketId: id, endedAt: null } });
    if (!active) {
      return Response.json({ error: "El SLA del ticket no está en pausa" }, { status: 409 });
    }
    const endedAt = new Date();
    // Mínimo 1 minuto: redondeo hacia arriba para no regalar SLA en fracciones
    const pausedMin = Math.max(1, Math.ceil((endedAt.getTime() - active.startedAt.getTime()) / 60000));
    await db.slaPause.update({ where: { id: active.id }, data: { endedAt } });
    const totalMin = ticket.slaPausedMinutes + pausedMin;
    await db.ticket.update({
      where: { id },
      data: {
        // Solo extiende el vencimiento si el ticket tenía SLA
        slaDueAt: ticket.slaDueAt ? new Date(ticket.slaDueAt.getTime() + pausedMin * 60000) : undefined,
        slaPausedMinutes: { increment: pausedMin },
      },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "pausa_sla",
        fromValue: "Pausado",
        toValue: `Reanudado (+${pausedMin}m de SLA)`,
        byUserId: guard.id,
      },
    });
    return ok({ ok: true, activa: false, totalMin, pausedMin });
  } catch (e) {
    return serverError(e);
  }
}
