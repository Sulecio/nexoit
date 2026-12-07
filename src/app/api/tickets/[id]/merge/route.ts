// Nexo TI — API de fusión de tickets (estilo osTicket merge) · POST /api/tickets/[id]/merge
// Fusiona el ticket actual EN el ticket objetivo ({targetId}):
//  · mueve comentarios y tareas al objetivo
//  · copia el historial de eventos como nota JSON en el objetivo (transferencia)
//  · cierra el ticket actual y lo marca mergedIntoId = objetivo
//  · agrega comentario de sistema en ambos tickets y devuelve el objetivo actualizado
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const mergeSchema = z.object({
  targetId: z.string().min(1, "Falta el ticket objetivo (targetId)"),
});

const targetInclude = {
  requester: { select: { id: true, name: true, email: true } },
  assignee: { select: { id: true, name: true } },
  site: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  helpTopic: { select: { id: true, name: true } },
  issue: { select: { id: true, code: true, title: true, status: true } },
  _count: { select: { comments: true, tasks: true, collaborators: true } },
};

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = mergeSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const source = await db.ticket.findUnique({
      where: { id },
      include: { events: { orderBy: { createdAt: "asc" } } },
    });
    if (!source) return notFound("Ticket no encontrado");
    const target = await db.ticket.findUnique({ where: { id: parsed.data.targetId } });
    if (!target) return notFound("Ticket objetivo no encontrado");
    if (source.id === target.id) return bad("No puedes fusionar un ticket consigo mismo");
    if (source.mergedIntoId) {
      return bad(`El ticket ${source.code} ya fue fusionado en otro ticket`);
    }
    if (target.mergedIntoId) {
      return bad("El ticket objetivo ya fue fusionado en otro ticket; usa el ticket destino final");
    }

    const now = new Date();

    // ---- 1) Mover comentarios y tareas al objetivo ----
    await db.ticketComment.updateMany({ where: { ticketId: source.id }, data: { ticketId: target.id } });
    await db.ticketTask.updateMany({ where: { ticketId: source.id }, data: { ticketId: target.id } });

    // ---- 2) Copiar el historial de eventos como nota JSON en el objetivo ----
    const history = source.events.map((e) => ({
      tipo: e.type,
      de: e.fromValue,
      a: e.toValue,
      fecha: e.createdAt,
    }));
    await db.ticketEvent.create({
      data: {
        ticketId: target.id,
        type: "transferencia",
        fromValue: source.code,
        toValue: JSON.stringify(history).slice(0, 3900),
      },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: source.id,
        type: "fusion",
        fromValue: source.code,
        toValue: target.code,
      },
    });

    // ---- 3) Cerrar el ticket origen y enlazarlo al objetivo ----
    await db.ticket.update({
      where: { id: source.id },
      data: {
        status: "cerrado",
        closedAt: source.closedAt ?? now,
        resolvedAt: source.resolvedAt ?? now,
        mergedIntoId: target.id,
      },
    });

    // ---- 4) Comentarios de sistema en ambos tickets ----
    await db.ticketComment.createMany({
      data: [
        {
          ticketId: source.id,
          body: `Fusionado con ${target.code}`,
          isInternal: true,
          isSystem: true,
        },
        {
          ticketId: target.id,
          body: `Fusionado con ${target.code} · se incorporaron los mensajes y tareas de ${source.code}`,
          isInternal: true,
          isSystem: true,
        },
      ],
    });

    const updatedTarget = await db.ticket.findUnique({
      where: { id: target.id },
      include: targetInclude,
    });

    await logActivity({
      entity: "ticket",
      entityId: source.id,
      entityLabel: `${source.code} → ${target.code}`,
      action: "fusion",
      details: { origen: source.code, destino: target.code },
    });
    return ok({ merged: true, source: source.code, target: updatedTarget });
  } catch (e) {
    return serverError(e);
  }
}
