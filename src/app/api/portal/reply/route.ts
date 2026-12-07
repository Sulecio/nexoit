// Nexo TI — Portal del cliente · POST /api/portal/reply
// El cliente responde a su ticket; reabre el ticket si estaba resuelto/cerrado
// y opcionalmente registra la encuesta de satisfacción.
// v4.4.2 (RF-100): con sesión de cuenta basta el código (sin repetir el correo).
// v4.4.6 (RF-116/117): el token del enlace privado también autoriza la
// respuesta (una sola credencial para TODO el ciclo sin cuenta) y se aceptan
// adjuntos (mismos topes que al abrir: 3 anónimo / 5 con sesión).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest } from "@/lib/nexoti/auth";
// (v4.6.0, RF-134) las respuestas del portal también disparan reglas y webhooks
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";

const replySchema = z.object({
  code: z.string().min(3).max(20).optional(),
  email: z.string().email("Correo electrónico inválido").optional(),
  token: z.string().min(20).max(80).optional(),
  message: z.string().min(1, "El mensaje no puede estar vacío").max(4000),
  attachmentIds: z.array(z.string().max(64)).max(5).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const parsed = replySchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const code = parsed.data.code?.trim().toUpperCase();
    const email = parsed.data.email?.trim().toLowerCase();
    const token = parsed.data.token?.trim();
    const { message, attachmentIds } = parsed.data;
    const session = getSessionFromRequest(req);
    if (!token && !email && !session) {
      return bad("Ingresa tu correo electrónico");
    }
    if (!token && !code) {
      return bad("Ingresa el código del ticket");
    }

    const ticket = await db.ticket.findUnique({
      where: token ? { accessToken: token } : { code: code! },
      include: { requester: { select: { id: true, email: true, name: true, emailVerified: true } } },
    });
    if (!ticket) return notFound("No encontramos ese ticket");

    // ---- Autorización (tres vías) ----
    let authorized: boolean;
    if (token) {
      // Enlace privado: vigente = autorizado (alcance UN solo ticket).
      authorized = !!ticket.accessExpiresAt && ticket.accessExpiresAt.getTime() >= Date.now();
      if (!authorized) {
        return bad("Tu enlace privado expiró (dura 180 días). Consulta con tu código de ticket y tu correo.");
      }
    } else {
      const requesterEmail = ticket.requester?.email?.toLowerCase();
      authorized =
        (!!email && requesterEmail === email) ||
        (!!session && (ticket.requester?.id === session.id || (!!requesterEmail && requesterEmail === session.email.toLowerCase())));
      if (!authorized) {
        return bad("El correo no coincide con el solicitante del ticket");
      }
    }

    if (ticket.status === "cancelado") {
      return bad("Este ticket fue cancelado y ya no admite respuestas");
    }

    // ---- Adjuntos de la respuesta (RF-117): tope por modalidad ----
    const maxFiles = session || token ? 5 : 3;
    if (attachmentIds && attachmentIds.length > maxFiles) {
      return bad(`Puedes adjuntar hasta ${maxFiles} archivos por respuesta`);
    }

    const now = new Date();
    const comment = await db.ticketComment.create({
      data: {
        ticketId: ticket.id,
        authorId: ticket.requester?.id ?? null,
        body: message,
        isInternal: false,
      },
    });

    if (attachmentIds && attachmentIds.length > 0) {
      const uploads = await db.upload.findMany({ where: { id: { in: attachmentIds } } });
      if (uploads.length > 0) {
        // Dedupe manual (SQLite no soporta skipDuplicates en createMany)
        const ya = await db.ticketAttachment.findMany({
          where: { ticketId: ticket.id, uploadId: { in: uploads.map((u) => u.id) } },
          select: { uploadId: true },
        });
        const yaSet = new Set(ya.map((a) => a.uploadId));
        const nuevos = uploads.filter((u) => !yaSet.has(u.id));
        if (nuevos.length > 0) {
          await db.ticketAttachment.createMany({
            data: nuevos.map((u) => ({
              ticketId: ticket.id,
              uploadId: u.id,
              commentId: comment.id,
              uploadedById: ticket.requester?.id ?? null,
            })),
          });
        }
      }
    }

    // Un mensaje del cliente reabre el ticket
    const shouldReopen = ticket.status === "resuelto" || ticket.status === "cerrado";
    await db.ticket.update({
      where: { id: ticket.id },
      data: {
        lastMessageAt: now,
        ...(shouldReopen ? { status: "abierto", resolvedAt: null, closedAt: null } : {}),
      },
    });
    await db.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "comentario",
        toValue: message.slice(0, 120),
        byUserId: ticket.requester?.id ?? null,
      },
    });
    if (shouldReopen) {
      await db.ticketEvent.create({
        data: { ticketId: ticket.id, type: "estado", fromValue: ticket.status, toValue: "abierto" },
      });
    }
    // (v4.6.0, RF-134) dispara reglas y webhooks por la respuesta del solicitante
    void emitTicketEvent("comentario_agregado", ticket.id, { byUserId: session?.id });
    return ok({ comment, reopened: shouldReopen }, 201);
  } catch (e) {
    return serverError(e);
  }
}
