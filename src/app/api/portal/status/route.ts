// Nexo TI — Portal del cliente · POST /api/portal/status
// Consulta el estado de un ticket con código + correo (estilo view.php de osTicket).
// v4.4.2 (RF-100): los clientes con CUENTA pueden consultarlo solo con el código
// (la sesión autoriza); el flujo anónimo código+correo sigue igual.
// v4.4.6 (RF-116): tercera credencial — el token del enlace privado
// (/?portal=1&t=…) da acceso directo a UN ticket, renueva su vigencia (+180d)
// y verifica el correo del solicitante (posesión del buzón = identidad).
// Solo expone comentarios públicos: nunca notas internas ni eventos internos.
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest } from "@/lib/nexoti/auth";

const ACCESS_TOKEN_DAYS = 180;

const statusSchema = z.object({
  code: z.string().min(3, "Ingresa el código del ticket").max(20).optional(),
  email: z.string().email("Ingresa tu correo electrónico").optional(),
  token: z.string().min(20).max(80).optional(),
});

/** Relaciones comunes a las dos vías de acceso (código y token). */
const TICKET_INCLUDE = {
  requester: { select: { id: true, email: true, name: true, emailVerified: true } },
  assignee: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  helpTopic: { select: { id: true, name: true } },
  site: { select: { id: true, name: true } },
} as const;

/**
 * v4.7 (F-001): el genérico directo de findUnique exige un `where`
 * (TicketFindUniqueArgs) y hacía colapsar la inferencia a 14 errores;
 * Prisma.TicketGetPayload tipa el payload del include sin ese requisito.
 * Shape idéntico al que ya devolvía la ruta.
 */
type TicketWithIncludes = Prisma.TicketGetPayload<{ include: typeof TICKET_INCLUDE }>;

/**
 * Resuelve el ticket por token de enlace privado. Devuelve también si el
 * token existió pero estaba expirado (para el mensaje exacto).
 */
async function findByToken(token: string): Promise<{ ticket: TicketWithIncludes | null; expired: boolean }> {
  const ticket = await db.ticket.findUnique({ where: { accessToken: token }, include: TICKET_INCLUDE });
  if (!ticket) return { ticket: null, expired: false };
  if (!ticket.accessExpiresAt || ticket.accessExpiresAt.getTime() < Date.now()) {
    return { ticket: null, expired: true };
  }
  return { ticket, expired: false };
}

export async function POST(req: NextRequest) {
  try {
    const parsed = statusSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const code = parsed.data.code?.trim().toUpperCase();
    const email = parsed.data.email?.trim().toLowerCase();
    const token = parsed.data.token?.trim();
    const session = getSessionFromRequest(req);
    if (!token && !email && !session) {
      return bad("Ingresa tu correo electrónico");
    }

    // ---- Vía 1 (v4.4.6): enlace privado por token ----
    let ticket: TicketWithIncludes | null = null;
    if (token) {
      const found = await findByToken(token);
      if (!found.ticket) {
        return bad(
          found.expired
            ? "Tu enlace privado expiró (dura 180 días). Consulta con tu código de ticket y tu correo, o pide uno nuevo a la mesa de servicio."
            : "El enlace privado no es válido"
        );
      }
      ticket = found.ticket;
      // Renovación de la vigencia + verificación implícita del correo
      await db.ticket.update({
        where: { id: ticket.id },
        data: { accessExpiresAt: new Date(Date.now() + ACCESS_TOKEN_DAYS * 24 * 60 * 60 * 1000) },
      });
      if (ticket.requester && !ticket.requester.emailVerified) {
        await db.user.update({ where: { id: ticket.requester.id }, data: { emailVerified: true } });
      }
    } else {
      if (!code) return bad("Ingresa el código del ticket");
      ticket = await db.ticket.findUnique({ where: { code }, include: TICKET_INCLUDE });
      if (!ticket) return notFound("No encontramos un ticket con ese código");
      // Autorización: correo del formulario (anónimo) O sesión dueña del ticket.
      const requesterEmail = ticket.requester?.email?.toLowerCase();
      const authorized =
        (!!email && requesterEmail === email) ||
        (!!session && (ticket.requester?.id === session.id || (!!requesterEmail && requesterEmail === session.email.toLowerCase())));
      if (!authorized) {
        return bad("El correo no coincide con el solicitante del ticket");
      }
    }

    const comments = await db.ticketComment.findMany({
      where: { ticketId: ticket.id, isInternal: false },
      include: {
        author: { select: { id: true, name: true } },
        attachments: { include: { upload: { select: { id: true, filename: true, size: true, mime: true, storage: true } } } },
      },
      orderBy: { createdAt: "asc" },
    });
    // Adjuntos de la descripción (RF-117.5)
    const descriptionAttachments = await db.ticketAttachment.findMany({
      where: { ticketId: ticket.id, commentId: null },
      include: { upload: { select: { id: true, filename: true, size: true, mime: true, storage: true } } },
      orderBy: { createdAt: "asc" },
    });
    return ok({
      ticket: {
        id: ticket.id,
        code: ticket.code,
        title: ticket.title,
        description: ticket.description,
        status: ticket.status,
        priority: ticket.priority,
        type: ticket.type,
        source: ticket.source,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
        slaDueAt: ticket.slaDueAt,
        resolvedAt: ticket.resolvedAt,
        closedAt: ticket.closedAt,
        satisfactionRating: ticket.satisfactionRating,
        satisfactionComment: ticket.satisfactionComment,
        requester: ticket.requester ? { id: ticket.requester.id, email: ticket.requester.email, name: ticket.requester.name } : null,
        assignee: ticket.assignee,
        team: ticket.team,
        helpTopic: ticket.helpTopic,
        site: ticket.site,
        customFields: ticket.customFields,
        descriptionAttachments: descriptionAttachments.map((a) => a.upload),
      },
      comments,
    });
  } catch (e) {
    return serverError(e);
  }
}
