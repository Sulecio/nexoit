// Nexo TI — API pública v1: comentarios de ticket · GET/POST /api/v1/tickets/[id]/comments (RF-136)
// GET  (tickets:read)   → hilo del ticket; solicitante solo tickets propios y
//                         SIN notas internas (isInternal filtrado)
// POST (comments:write) → solo staff; el autor siempre es el usuario del token
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { notifyRequester } from "@/lib/nexoti/helpdesk";
import { logAudit } from "@/lib/nexoti/audit";
import { requireApiToken } from "@/lib/nexoti/api-auth";
// (v4.6.0, RF-134) motor de automatización + webhooks (integración MAIN)
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";

const commentSchema = z.object({
  body: z.string().min(1, "El comentario no puede estar vacío").max(4000),
  isInternal: z.boolean().default(false),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = await requireApiToken(req, "tickets:read");
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, code: true, requesterId: true },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    // Alcance por rol (RF-99): un solicitante solo ve SUS tickets.
    if (guard.role === "solicitante" && ticket.requesterId !== guard.id) {
      return Response.json({ error: "No tienes acceso a este ticket" }, { status: 403 });
    }
    // Solicitante: sin notas internas del equipo.
    const comments = await db.ticketComment.findMany({
      where: { ticketId: id, ...(guard.role === "solicitante" ? { isInternal: false } : {}) },
      include: { author: { select: { id: true, name: true } } },
      orderBy: { createdAt: "asc" },
    });
    return ok({ data: comments, total: comments.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = await requireApiToken(req, "comments:write");
    if (guard instanceof Response) return guard;
    if (guard.role === "solicitante") {
      return Response.json(
        { error: "Los comentarios por API requieren personal TI" },
        { status: 403 }
      );
    }
    const { id } = await params;
    const parsed = commentSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({
      where: { id },
      include: { requester: { select: { id: true, name: true, email: true } } },
    });
    if (!ticket) return notFound("Ticket no encontrado");

    // El autor es SIEMPRE el usuario del token (no aceptable por el body:
    // un authorId libre permitiría suplantar identidad).
    const authorId = guard.id;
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
    const isAgent = guard.role === "agente" || guard.role === "admin";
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

    await logActivity({
      entity: "ticket",
      entityId: id,
      entityLabel: `${ticket.code} · ${ticket.title}`,
      action: "comentario",
      details: { isInternal: parsed.data.isInternal, autor: authorId },
    });
    logAudit({
      user: guard.name,
      role: `${guard.role}+api`,
      action: "comentar",
      entity: "ticket",
      entityId: ticket.code,
      details: parsed.data.body.slice(0, 120),
    });
    // (v4.6.0, RF-134) dispara reglas y webhooks por el nuevo comentario
    void emitTicketEvent("comentario_agregado", id, { byUserId: guard.id });
    return ok(comment, 201);
  } catch (e) {
    return serverError(e);
  }
}
