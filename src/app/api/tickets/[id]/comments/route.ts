// Nexo TI — API de comentarios de ticket · POST /api/tickets/[id]/comments
// Respuestas públicas y notas internas del hilo; marca primera respuesta,
// actualiza último mensaje y notifica al solicitante las respuestas públicas.
// (v5.0.1, RS-22) El authorId del body se IGNORA para sesiones normales: el
// autor es SIEMPRE el usuario de la sesión. Solo una llamada autenticada con
// el token de servicio (verifyServiceToken — la usan los jobs/bot) puede
// fijar el autor, y aún así debe existir en BD.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { notifyRequester } from "@/lib/nexoti/helpdesk";
import { notifyUsers } from "@/lib/nexoti/notify";
import { requireStaff } from "@/lib/nexoti/auth";
import { verifyServiceToken } from "@/lib/nexoti/api-auth";
// (v4.6.0, RF-134) motor de automatización + webhooks al comentar
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";

const commentSchema = z.object({
  body: z.string().min(1, "El comentario no puede estar vacío").max(4000),
  isInternal: z.boolean().default(false),
  authorId: z.string().nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = commentSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({
      where: { id },
      include: { requester: { select: { id: true, name: true, email: true } } },
    });
    if (!ticket) return notFound("Ticket no encontrado");

    // (v5.0.1, RS-22) Autoridad del autor:
    //  · Llamada con token de servicio (jobs/bot) → respeta el authorId del
    //    body, validando que el usuario exista (así el bot comenta en nombre
    //    del usuario que corresponda).
    //  · Cualquier otra (sesión de staff) → SIEMPRE el usuario de la sesión:
    //    el authorId del body se ignora y nadie puede firmar como otro.
    let authorId: string;
    let authorRole: string;
    if (verifyServiceToken(req) && parsed.data.authorId) {
      const autor = await db.user.findUnique({
        where: { id: parsed.data.authorId },
        select: { id: true, role: true },
      });
      if (!autor) return bad("El autor indicado (authorId) no existe");
      authorId = autor.id;
      authorRole = autor.role;
    } else {
      authorId = guard.id;
      authorRole = guard.role;
    }

    const now = new Date();
    const comment = await db.ticketComment.create({
      data: {
        ticketId: id,
        body: parsed.data.body,
        isInternal: parsed.data.isInternal,
        authorId,
      },
      include: { author: { select: { id: true, name: true } } },
    });

    // Primera respuesta pública del equipo marca firstResponseAt (SLA)
    const isAgent = authorRole === "agente" || authorRole === "admin";
    if (!parsed.data.isInternal && isAgent && !ticket.firstResponseAt) {
      await db.ticket.update({ where: { id }, data: { firstResponseAt: now, lastMessageAt: now } });
    } else {
      await db.ticket.update({ where: { id }, data: { lastMessageAt: now } });
    }

    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "comentario",
        toValue: parsed.data.body.slice(0, 120),
        byUserId: authorId,
      },
    });

    // Notificar respuestas públicas al solicitante
    if (!parsed.data.isInternal && isAgent && ticket.requester?.email) {
      await notifyRequester(
        id, ticket.code, ticket.title, ticket.requester.email, "mensaje",
        `[${ticket.code}] Nueva respuesta de soporte`,
        `El equipo de soporte respondió tu solicitud "${ticket.title}". Ingresa al Portal del Cliente para ver la respuesta completa.`
      );
    }

    // Notificación interna (RF-52): respuesta del SOLICITANTE → avisar al asignado
    // (los agentes no necesitan campana por sus propias respuestas)
    if (!parsed.data.isInternal && !isAgent && ticket.assigneeId && ticket.assigneeId !== authorId) {
      const authorName = comment.author?.name ?? "El solicitante";
      await notifyUsers([ticket.assigneeId], {
        type: "ticket_comentario",
        title: `${authorName} respondió en ${ticket.code}`,
        body: parsed.data.body.slice(0, 140),
        link: `tickets:${ticket.code}`,
      });
    }

    await logActivity({
      entity: "ticket",
      entityId: id,
      entityLabel: `${ticket.code} · ${ticket.title}`,
      action: "comentario",
      details: { isInternal: parsed.data.isInternal, autor: authorId },
    });
    // (v4.6.0, RF-134) dispara reglas y webhooks por el nuevo comentario
    // v4.7 (F-001): ContextoEvento.byUserId es string opcional — el motor hace
    // `?? null`, así que undefined produce el mismo valor en BD que el null viejo.
    void emitTicketEvent("comentario_agregado", id, { byUserId: authorId });
    return ok(comment, 201);
  } catch (e) {
    return serverError(e);
  }
}
