// Nexo TI — API de decisión de aprobación · POST /api/tickets/[id]/approvals/[approvalId]
// v4.8 (RF-163): el aprobador designado (o un admin) decide aprobado/rechazado
// con comentario opcional; el evento queda en el historial y el asignado del
// ticket recibe la notificación de la decisión.
// v4.9 (RF-173): cadenas multinivel — no se puede decidir si queda algún
// pendiente de nivel inferior (409 nivel_anterior_pendiente) ni si la cadena
// se detuvo por un rechazo de nivel inferior o paralelo (409 cadena_detenida);
// al completarse un nivel se notifica a los aprobadores del siguiente.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, forbidden, serverError } from "@/lib/nexoti/server";
import { requireStaff, isAdmin } from "@/lib/nexoti/auth";
import { notifyUsers } from "@/lib/nexoti/notify";

const decisionSchema = z.object({
  estado: z.enum(["aprobado", "rechazado"]),
  comentario: z.string().max(500).nullish(),
});

type Params = { params: Promise<{ id: string; approvalId: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id, approvalId } = await params;
    const parsed = decisionSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const approval = await db.ticketApproval.findUnique({
      where: { id: approvalId },
      include: { approver: { select: { id: true, name: true, email: true } } },
    });
    if (!approval || approval.ticketId !== id) return notFound("Aprobación no encontrada");
    // Actor: el aprobador designado o un administrador (en su nombre)
    if (approval.approverId !== guard.id && !isAdmin(guard)) {
      return forbidden("Solo el aprobador designado o un administrador puede decidir");
    }
    if (approval.estado !== "pendiente") {
      return Response.json({ error: "La aprobación ya fue decidida" }, { status: 409 });
    }
    // (RF-173) cadena multinivel: estado del resto de aprobaciones del ticket.
    const hermanas = await db.ticketApproval.findMany({
      where: { ticketId: id },
      select: { id: true, estado: true, orden: true },
    });
    if (
      hermanas.some(
        (h) => h.id !== approval.id && h.estado === "pendiente" && h.orden < approval.orden
      )
    ) {
      return Response.json(
        {
          error: "nivel_anterior_pendiente",
          message: "Hay aprobaciones pendientes en niveles anteriores",
        },
        { status: 409 }
      );
    }
    if (
      hermanas.some(
        (h) => h.id !== approval.id && h.estado === "rechazado" && h.orden <= approval.orden
      )
    ) {
      return Response.json(
        { error: "cadena_detenida", message: "La cadena se detuvo por un rechazo" },
        { status: 409 }
      );
    }
    const { estado, comentario } = parsed.data;
    const updated = await db.ticketApproval.update({
      where: { id: approvalId },
      data: {
        estado,
        // undefined (ausente en el body) conserva el comentario de la solicitud
        comentario: comentario === undefined ? undefined : comentario || null,
        decidedAt: new Date(),
      },
      include: { approver: { select: { id: true, name: true, email: true } } },
    });
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, code: true, title: true, assigneeId: true },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "aprobacion",
        toValue: `${estado === "aprobado" ? "Aprobada" : "Rechazada"} por ${guard.name}`,
        byUserId: guard.id,
      },
    });
    if (ticket?.assigneeId) {
      await notifyUsers([ticket.assigneeId], {
        type: "sistema",
        title: `Aprobación ${estado} en ${ticket.code}`,
        body: updated.comentario ?? ticket.title,
        link: `tickets:${ticket.code}`,
      });
    }
    // (RF-173) nivel completo → se activa el siguiente nivel de la cadena.
    if (estado === "aprobado" && ticket) {
      const todas = await db.ticketApproval.findMany({
        where: { ticketId: id },
        select: { estado: true, orden: true, approverId: true },
      });
      const nivelCompleto = !todas.some(
        (h) => h.estado === "pendiente" && h.orden <= updated.orden
      );
      const siguientes = todas.filter(
        (h) => h.estado === "pendiente" && h.orden > updated.orden
      );
      if (nivelCompleto && siguientes.length > 0) {
        const nivel = Math.min(...siguientes.map((h) => h.orden));
        const aprobadores = [
          ...new Set(
            siguientes.filter((h) => h.orden === nivel).map((h) => h.approverId)
          ),
        ];
        // "sistema" pasa sin filtro de preferencias: la cadena es bloqueante
        await notifyUsers(aprobadores, {
          type: "sistema",
          title: `Nivel ${nivel} de aprobación activado en ${ticket.code}`,
          body: ticket.title,
          link: `tickets:${ticket.code}`,
        });
      }
    }
    return ok(updated);
  } catch (e) {
    return serverError(e);
  }
}
