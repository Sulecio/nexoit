// Nexo TI — Portal del cliente · POST /api/portal/open
// Abre un ticket desde el portal (estilo open.php de osTicket).
// v4.4.2: sin sesión crea/actualiza el usuario por correo.
// v4.4.6 (RF-115/116/117):
//   · Respeta la modalidad `portal_access_mode`: en "solo autenticados" un
//     anónimo recibe 403 con mensaje claro (la UI lo anticipa).
//   · Rate-limit anti-spam por IP para anónimos (10/hora).
//   · Adjuntos restringidos: 3 anónimo / 5 con sesión, validados en la subida.
//   · Ticket sin sesión → enlace privado (token 180d) que viaja en el correo
//     de confirmación; sin SMTP se devuelve en pantalla como respaldo.
import { NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db, ok, bad, forbidden, serverError, logActivity, nextCode, readPortalAccessMode, originFromReq } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { autoRespondNewTicket, computeSlaDueAt } from "@/lib/nexoti/helpdesk";
import { getSessionFromRequest } from "@/lib/nexoti/auth";
// (v4.6.0, RF-134) los tickets del portal también disparan reglas y webhooks
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";
import { clientIpFromReq, rateAllow, rateRetryMinutes } from "@/lib/nexoti/register-guard";

const ACCESS_TOKEN_DAYS = 180;

const openSchema = z.object({
  name: z.string().min(3, "Tu nombre es obligatorio").max(80),
  email: z.string().email("Correo electrónico inválido"),
  phone: z.string().max(30).nullish(),
  helpTopicId: z.string().min(1, "Selecciona un tema de ayuda"),
  subject: z.string().min(5, "El asunto debe tener al menos 5 caracteres").max(140),
  message: z.string().min(10, "Describe tu solicitud con al menos 10 caracteres").max(4000),
  customFields: z.record(z.string(), z.string().max(2000)).nullish(),
  attachmentIds: z.array(z.string().max(64)).max(5).optional(),
});

export async function POST(req: NextRequest) {
  try {
    await ensureSeed();
    const session = getSessionFromRequest(req);
    const parsed = openSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, email, phone, helpTopicId, subject, message, customFields, attachmentIds } = parsed.data;

    // ---- Modalidad de acceso (RF-115): "solo autenticados" bloquea anónimos ----
    const accessMode = await readPortalAccessMode();
    if (accessMode === "authenticated" && !session) {
      return forbidden(
        "Este portal requiere una cuenta para crear tickets. Inicia sesión o regístrate — también puedes llamar a la mesa de servicio."
      );
    }

    // ---- Anti-spam: solo anónimos (la sesión ya pasó autenticación) ----
    const ip = clientIpFromReq(req);
    if (!session && !rateAllow(ip, "portal-open")) {
      return Response.json(
        { error: `Has abierto demasiados tickets seguidos — reintenta en ${rateRetryMinutes(ip, "portal-open")} min` },
        { status: 429 }
      );
    }

    // ---- Adjuntos: tope por modalidad (RF-117.4) ----
    const maxFiles = session ? 5 : 3;
    if (attachmentIds && attachmentIds.length > maxFiles) {
      return bad(`Puedes adjuntar hasta ${maxFiles} archivos${session ? "" : " sin cuenta (con cuenta son 5)"}`);
    }

    // ---- Tema de ayuda público ----
    const topic = await db.helpTopic.findFirst({
      where: { id: helpTopicId, active: true, isPublic: true },
      include: { slaPlan: true },
    });
    if (!topic) return bad("El tema de ayuda seleccionado no está disponible");

    // ---- Usuario: buscar o crear por correo ----
    const emailNorm = email.trim().toLowerCase();
    let requester = await db.user.findUnique({ where: { email: emailNorm } });
    if (!requester) {
      requester = await db.user.create({
        data: { name: name.trim(), email: emailNorm, phone: phone || null, role: "solicitante" },
      });
    } else if (phone && !requester.phone) {
      await db.user.update({ where: { id: requester.id }, data: { phone } });
    }

    const priority = topic.priority;
    const code = await nextCode("TKT", "ticket");

    // ---- Enlace privado (RF-116): solo para tickets sin sesión ----
    const anonymous = !session;
    const accessToken = anonymous ? randomBytes(24).toString("hex") : null;
    const accessExpiresAt = anonymous
      ? new Date(Date.now() + ACCESS_TOKEN_DAYS * 24 * 60 * 60 * 1000)
      : null;

    const ticket = await db.ticket.create({
      data: {
        code,
        title: subject.trim(),
        description: message.trim(),
        type: "incidente",
        priority,
        status: "abierto",
        requesterId: requester.id,
        requesterName: requester.name,
        requesterEmail: emailNorm,
        creationType: "usuario",
        ...(anonymous && accessToken ? { accessToken, accessExpiresAt } : {}),
        departmentId: topic.departmentId,
        helpTopicId: topic.id,
        source: "portal",
        sourceMeta: JSON.stringify({
          via: "portal-cliente",
          name: name.trim(),
          phone: phone || null,
          anonimo: anonymous,
        }),
        customFields: customFields && Object.keys(customFields).length > 0 ? JSON.stringify(customFields) : null,
        slaDueAt: computeSlaDueAt(priority, topic.slaPlan?.graceHours ?? null),
        lastMessageAt: new Date(),
      },
    });

    // ---- Adjuntos: enlace con los archivos ya subidos (RF-117) ----
    let adjuntos = 0;
    if (attachmentIds && attachmentIds.length > 0) {
      const uploads = await db.upload.findMany({ where: { id: { in: attachmentIds } } });
      if (uploads.length > 0) {
        // Dedupe manual (SQLite no soporta skipDuplicates): se excluyen los
        // que ya estén enlazados a ESTE ticket (misma @@unique ticketId+uploadId).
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
              commentId: null,
              uploadedById: requester.id,
            })),
          });
        }
        adjuntos = yaSet.size + nuevos.length;
      }
    }

    await db.ticketEvent.create({
      data: { ticketId: ticket.id, type: "creado", toValue: "abierto", byUserId: requester.id },
    });
    await db.ticketEvent.create({
      data: { ticketId: ticket.id, type: "correo", toValue: `Abierto desde el portal por ${requester.name}` },
    });

    // ---- Correo de confirmación con el enlace privado (RF-116.2) ----
    const link = accessToken ? `${originFromReq(req)}/?portal=1&t=${accessToken}` : null;
    let emailed = false;
    if (topic.autoRespond || anonymous) {
      // Sin cuenta el enlace es la VÍA de acceso: se envía siempre. Con cuenta
      // se respeta el autoRespond del tema (el historial ya está en el portal).
      const envio = await autoRespondNewTicket(
        { id: ticket.id, code, title: ticket.title, priority },
        emailNorm,
        requester.name,
        topic.name,
        link
      );
      emailed = envio.emailed;
    }

    await logActivity({
      entity: "ticket",
      entityId: ticket.id,
      entityLabel: `${code} · ${ticket.title}`,
      action: "creado",
      details: {
        origen: "portal",
        email: emailNorm,
        tema: topic.name,
        modalidad: anonymous ? "anonimo" : "autenticado",
        adjuntos,
      },
    });
    // (v4.6.0, RF-134) dispara reglas y webhooks — nunca bloquea la respuesta
    void emitTicketEvent("ticket_creado", ticket.id, { byUserId: session?.id });
    return ok(
      {
        code,
        id: ticket.id,
        adjuntos,
        // Solo para anónimos: ruta relativa del enlace privado (el absoluto es
        // asunto del correo). emailed=false → la UI lo muestra en pantalla.
        ...(anonymous && accessToken
          ? { accessPath: `/?portal=1&t=${accessToken}`, emailed }
          : {}),
      },
      201
    );
  } catch (e) {
    return serverError(e);
  }
}
