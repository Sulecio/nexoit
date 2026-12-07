// Nexo TI — API de aprobaciones de ticket · GET/POST /api/tickets/[id]/approvals
// v4.8 (RF-163): solicita la aprobación de un agente/admin sobre el ticket
// (p. ej. cambios); solo una solicitud PENDIENTE por (ticket, aprobador) y
// cada decisión queda en el historial (TicketEvent "aprobacion").
// v4.9 (RF-173): cadenas multinivel — `orden` (1..5) define el nivel; mismo
// orden = aprobadores paralelos del nivel. El listado ordena por nivel y
// devuelve un `resumen` { niveles, aprobados, rechazados, pendientes, completa }.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";
import { notifyUsers } from "@/lib/nexoti/notify";

const createSchema = z.object({
  approverId: z.string().min(1, "Debe indicar el aprobador"),
  comentario: z.string().max(500).nullish(),
  // (RF-173) nivel en la cadena de aprobación: 1 = primer nivel (como v4.8)
  orden: z.number().int().min(1, "El nivel de aprobación debe ser entre 1 y 5").max(5, "El nivel de aprobación debe ser entre 1 y 5").default(1),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    const approvals = await db.ticketApproval.findMany({
      where: { ticketId: id },
      include: { approver: { select: { id: true, name: true, email: true } } },
      orderBy: [{ orden: "asc" }, { createdAt: "asc" }],
    });
    // (RF-173) resumen del estado de la cadena (aditivo: `data` no cambia)
    const aprobados = approvals.filter((a) => a.estado === "aprobado").length;
    const rechazados = approvals.filter((a) => a.estado === "rechazado").length;
    const pendientes = approvals.filter((a) => a.estado === "pendiente").length;
    return ok({
      data: approvals,
      resumen: {
        niveles: approvals.reduce((max, a) => Math.max(max, a.orden), 0),
        aprobados,
        rechazados,
        pendientes,
        completa: pendientes === 0 && rechazados === 0,
      },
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
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, code: true, title: true },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    const { approverId, comentario, orden } = parsed.data;
    const approver = await db.user.findUnique({
      where: { id: approverId },
      select: { id: true, name: true, role: true, active: true },
    });
    if (!approver || !approver.active) return bad("El aprobador indicado no existe o está inactivo");
    if (approver.role !== "agente" && approver.role !== "admin") {
      return bad("El aprobador debe ser agente o administrador");
    }
    // Una sola solicitud PENDIENTE por (ticket, aprobador)
    const pending = await db.ticketApproval.findFirst({
      where: { ticketId: id, approverId, estado: "pendiente" },
      select: { id: true },
    });
    if (pending) {
      return Response.json(
        { error: "Ya existe una aprobación pendiente de este aprobador para el ticket" },
        { status: 409 }
      );
    }
    const approval = await db.ticketApproval.create({
      data: {
        ticketId: id,
        approverId,
        comentario: comentario || null,
        orden,
      },
      include: { approver: { select: { id: true, name: true, email: true } } },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "aprobacion",
        toValue: `Solicitada a ${approver.name}${orden > 1 ? ` (nivel ${orden})` : ""}`,
        byUserId: guard.id,
      },
    });
    // "sistema" pasa sin filtro de preferencias: la solicitud es bloqueante
    await notifyUsers([approverId], {
      type: "sistema",
      title: `Aprobación pendiente en ${ticket.code}`,
      body: ticket.title,
      link: `tickets:${ticket.code}`,
    });
    return ok(approval, 201);
  } catch (e) {
    return serverError(e);
  }
}
