// Nexo TI — API de encuesta de satisfacción · GET/POST /api/tickets/[id]/survey
// Disponible cuando el ticket está resuelto o cerrado (estilo osTicket).
// RF-51 (v2.2): SOLO el solicitante del ticket puede responder la encuesta:
//  a) Sesión autenticada cuyo id === ticket.requesterId, o
//  b) Portal público: body.requesterEmail coincide (case-insensitive) con el
//     email del solicitante — la consulta del portal ya exige código+email.
// Agentes y administradores reciben 403 con instrucciones para solicitarla.
// RF-65 (v3.0): GET anti-redundancia — expone el estado de la encuesta
//  ({ responded, canRespond, rating… }) para que el portal NUNCA re-ofrezca
//  el formulario si ya fue respondida (misma autorización que el POST).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";

const surveySchema = z.object({
  rating: z.number().int().min(1, "La calificación mínima es 1").max(5, "La calificación máxima es 5"),
  comment: z.string().max(1000).nullish(),
  // Verificación del canal portal (sin sesión): email del solicitante
  requesterEmail: z.string().max(160).optional(),
});

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/tickets/[id]/survey?requesterEmail=… (v3.0, RF-65)
 * Estado de la encuesta para el portal del cliente (anti-redundancia):
 * el solicitante consulta si ya respondió antes de que se le muestre el
 * formulario. Autorización idéntica al POST (sesión = solicitante, o email
 * del portal que coincida); agentes/admin reciben 403.
 */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: {
        code: true, status: true,
        satisfactionRating: true, satisfactionComment: true, satisfactionAt: true,
        requesterId: true,
        requester: { select: { email: true } },
      },
    });
    if (!ticket) return notFound("Ticket no encontrado");

    // ---- Autorización: únicamente el solicitante (igual que el POST) ----
    const session = getSessionFromRequest(req);
    const isRequesterBySession = !!session && !!ticket.requesterId && session.id === ticket.requesterId;
    const portalEmail = (req.nextUrl.searchParams.get("requesterEmail") ?? "").trim().toLowerCase();
    const isRequesterByPortal =
      !session && !!ticket.requester?.email && portalEmail === ticket.requester.email.toLowerCase();

    if (!isRequesterBySession && !isRequesterByPortal) {
      return Response.json(
        { error: "Solo el solicitante del ticket puede ver la encuesta" },
        { status: 403 }
      );
    }

    const responded = ticket.satisfactionRating !== null;
    return ok({
      ticketCode: ticket.code,
      status: ticket.status,
      isRequester: true,
      responded,
      canRespond: !responded && (ticket.status === "resuelto" || ticket.status === "cerrado"),
      ...(responded
        ? {
            rating: ticket.satisfactionRating ?? undefined,
            comment: ticket.satisfactionComment ?? undefined,
            respondedAt: ticket.satisfactionAt?.toISOString(),
          }
        : {}),
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const parsed = surveySchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: {
        id: true, status: true, satisfactionRating: true, code: true,
        requesterId: true,
        requester: { select: { id: true, email: true } },
      },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    if (ticket.status !== "resuelto" && ticket.status !== "cerrado") {
      return bad("La encuesta solo está disponible cuando el ticket está resuelto o cerrado");
    }
    if (ticket.satisfactionRating !== null) {
      return bad("Este ticket ya tiene una encuesta registrada");
    }

    // ---- Autorización: únicamente el solicitante (RF-51) ----
    const session = getSessionFromRequest(req);
    const isRequesterBySession = !!session && !!ticket.requesterId && session.id === ticket.requesterId;
    const portalEmail = (parsed.data.requesterEmail ?? "").trim().toLowerCase();
    const isRequesterByPortal =
      !session && !!ticket.requester?.email && portalEmail === ticket.requester.email.toLowerCase();

    if (!isRequesterBySession && !isRequesterByPortal) {
      logAudit({
        user: session?.name ?? (portalEmail || "anónimo"),
        role: session?.role ?? "anónimo",
        action: "encuesta_rechazada",
        entity: "ticket",
        entityId: ticket.code,
        details: "Solo el solicitante puede responder la encuesta",
      });
      return Response.json(
        {
          error:
            "Solo el solicitante del ticket puede responder la encuesta. Envíale el enlace por correo o pídele que la llene desde el Portal del Cliente.",
        },
        { status: 403 }
      );
    }

    const updated = await db.ticket.update({
      where: { id },
      data: {
        satisfactionRating: parsed.data.rating,
        satisfactionComment: parsed.data.comment || null,
        satisfactionAt: new Date(),
      },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: id,
        type: "encuesta",
        toValue: `Calificación: ${parsed.data.rating}/5${parsed.data.comment ? ` — “${parsed.data.comment.slice(0, 120)}”` : ""}`,
      },
    });
    logAudit({
      user: ticket.requester?.email ?? session?.name ?? "solicitante",
      role: "solicitante",
      action: "encuesta_registrada",
      entity: "ticket",
      entityId: ticket.code,
      details: `Calificación ${parsed.data.rating}/5`,
    });
    return ok(updated);
  } catch (e) {
    return serverError(e);
  }
}
