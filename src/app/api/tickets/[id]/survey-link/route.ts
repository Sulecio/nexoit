/**
 * Nexo TI — Enviar enlace de encuesta al solicitante (v2.2, RF-51) · POST /api/tickets/[id]/survey-link
 * El agente/admin no puede llenar la encuesta: con esta acción le envía al
 * solicitante un correo con el enlace directo al portal (código precargado).
 * Requiere sesión de agente o admin. El envío usa SMTP si está activo
 * (si no, queda en el registro de correos como simulado).
 * RF-65 (v3.0) anti-redundancia: si el solicitante YA respondió, se devuelve
 * 200 { alreadyResponded, rating, respondedAt } SIN enviar un correo nuevo;
 * la consola lo muestra como aviso informativo (no como error de envío).
 */
import { NextRequest } from "next/server";
import { db, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized, forbidden } from "@/lib/nexoti/auth";
import { sendMail } from "@/lib/nexoti/mailer";
import { logAudit } from "@/lib/nexoti/audit";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (session.role !== "admin" && session.role !== "agente") return forbidden();

    const { id } = await params;
    const ticket = await db.ticket.findUnique({
      where: { id },
      select: { id: true, code: true, title: true, status: true, satisfactionRating: true, satisfactionAt: true, requester: { select: { email: true, name: true } } },
    });
    if (!ticket) return notFound("Ticket no encontrado");
    if (ticket.status !== "resuelto" && ticket.status !== "cerrado") {
      return Response.json(
        { error: "La encuesta está disponible cuando el ticket está resuelto o cerrado" },
        { status: 400 }
      );
    }
    // ---- (v3.0, RF-65) Anti-redundancia ----
    // El solicitante ya respondió: no se envía otro correo; la consola muestra
    // un aviso informativo con la calificación en lugar de un error de envío.
    if (ticket.satisfactionRating !== null) {
      return Response.json({
        alreadyResponded: true,
        rating: ticket.satisfactionRating,
        respondedAt: ticket.satisfactionAt,
      });
    }
    if (!ticket.requester?.email) {
      return Response.json({ error: "El solicitante no tiene correo registrado" }, { status: 400 });
    }

    const result = await sendMail({
      to: ticket.requester.email,
      subject: `[${ticket.code}] ¿Cómo fue tu experiencia?`,
      text:
        `Hola${ticket.requester.name ? ` ${ticket.requester.name}` : ""}:\n\n` +
        `Tu solicitud "${ticket.title}" fue resuelta. Ayúdanos a mejorar calificando la atención (1 a 5):\n\n` +
        `Abre el Portal del Cliente y consulta tu ticket con el código ${ticket.code} y tu correo.\n\n` +
        `¡Gracias por tu retroalimentación!`,
      ticketId: ticket.id,
    });

    logAudit({
      user: session.name,
      role: session.role,
      action: "enviar_enlace_encuesta",
      entity: "ticket",
      entityId: ticket.code,
      details: result.simulated
        ? "Enlace de encuesta registrado (SMTP desactivado: modo simulado)"
        : "Enlace de encuesta enviado por correo",
    });
    return Response.json({
      ok: true,
      simulated: result.simulated,
      message: result.simulated
        ? "SMTP no está activo: el correo quedó registrado en el log (modo simulado). También puedes copiar el enlace del portal."
        : "Correo enviado al solicitante con el enlace de la encuesta.",
    });
  } catch (e) {
    return serverError(e);
  }
}
