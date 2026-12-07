// Nexo TI — API de ticket individual · GET/PATCH /api/tickets/[id]
// PATCH actualiza campos, registra eventos de historial (estado/prioridad/asignación/
// equipo/transferencia/incidencia), mantiene timestamps del ciclo de vida, notifica
// asignaciones y encuestas, y valida el cierre con tareas pendientes (osTicket).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity, parseDate } from "@/lib/nexoti/server";
import { notifyRequester } from "@/lib/nexoti/helpdesk";
import { notifyUsers, notifyRequesterUser } from "@/lib/nexoti/notify";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireStaff } from "@/lib/nexoti/auth";
// (v4.6.0, RF-134) motor de automatización + webhooks al actualizar tickets
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";
import { getPriorityMatrix, suggestPriority } from "@/lib/nexoti/priority-matrix";

const updateSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140).optional(),
  description: z.string().max(4000).nullish(),
  category: z
    .enum(["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"])
    .nullish(),
  status: z
    .enum(["abierto", "en_progreso", "pendiente_usuario", "resuelto", "cerrado", "cancelado"])
    .optional(),
  priority: z.enum(["critica", "alta", "media", "baja"]).optional(),
  // v4.5.0 (RF-124a): ejes ITIL — si el body trae AMBOS y no trae prioridad
  // explícita, la matriz configurada sugiere la prioridad. Ausencia = no tocar.
  urgency: z.enum(["baja", "media", "alta", "critica"]).nullish(),
  impact: z.enum(["baja", "media", "alta", "critica"]).nullish(),
  assigneeId: z.string().nullish(),
  teamId: z.string().nullish(),
  departmentId: z.string().nullish(),
  helpTopicId: z.string().nullish(),
  siteId: z.string().nullish(),
  assetId: z.string().nullish(),
  issueId: z.string().nullish(),
  organizationId: z.string().nullish(),
  slaDueAt: z.string().nullish(),
  customFields: z.record(z.string(), z.string().max(2000)).nullish(),
  // v4.8 (RF-164): jerarquía padre-hijo — null desvincula, string vincula
  // (validando existencia y ausencia de ciclos). Ausencia = no tocar.
  parentId: z.string().nullable().optional(),
});

/** Include completo para el detalle (ficha + hilo + historial + tareas + equipo) */
const detailInclude = {
  requester: { select: { id: true, name: true, email: true, position: true, phone: true } },
  // v4.4.6 (RF-118): creador separado del solicitante + adjuntos del ticket
  createdBy: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true, email: true, position: true } },
  helpTopic: { select: { id: true, name: true, formFields: true, slaPlan: { select: { id: true, name: true, graceHours: true } } } },
  team: {
    select: {
      id: true, name: true,
      members: { include: { user: { select: { id: true, name: true } } } },
    },
  },
  asset: {
    select: {
      id: true,
      code: true,
      type: true,
      brand: true,
      model: true,
      serialNumber: true,
      status: true,
      location: true,
      warrantyUntil: true,
      assignedTo: { select: { id: true, name: true } },
      site: { select: { id: true, name: true } },
    },
  },
  site: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  organization: { select: { id: true, name: true, account: true } },
  issue: { select: { id: true, code: true, title: true, status: true, severity: true } },
  mergedInto: { select: { id: true, code: true } },
  mergedChildren: { select: { id: true, code: true }, orderBy: { code: "asc" as const } },
  collaborators: { orderBy: { createdAt: "asc" as const } },
  attachments: {
    include: { upload: { select: { id: true, filename: true, size: true, mime: true, storage: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  comments: {
    include: { author: { select: { id: true, name: true } }, attachments: { include: { upload: { select: { id: true, filename: true, size: true, mime: true, storage: true } } } } },
    orderBy: { createdAt: "asc" as const },
  },
  events: {
    include: { byUser: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  tasks: { orderBy: [{ sortOrder: "asc" as const }, { createdAt: "asc" as const }] },
  // ---- v4.8 bloque ITSM avanzado (RF-162/163/164/165) ----
  timeEntries: {
    include: { user: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" as const },
  },
  approvals: {
    include: { approver: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  pauses: { orderBy: { startedAt: "desc" as const } },
  parent: { select: { id: true, code: true, title: true, status: true } },
  children: { select: { id: true, code: true, title: true, status: true }, orderBy: { createdAt: "asc" as const } },
};

/** v4.8 (RF-165): expone `pausaActiva` conservando el historial de pausas. */
function withPausaActiva<T extends { pauses: { endedAt: Date | null }[] }>(ticket: T) {
  return { ...ticket, pausaActiva: ticket.pauses.some((p) => p.endedAt === null) };
}

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    // v4.4.2 (RF-99): detalle de ticket solo para personal TI con sesión —
    // antes cualquier llamador anónimo podía leer el hilo completo de
    // cualquier ticket por id (los clientes usan /api/portal/status y la
    // encuesta con su propio flujo autorizado).
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({ where: { id }, include: detailInclude });
    if (!ticket) return notFound("Ticket no encontrado");
    return ok(withPausaActiva(ticket));
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    // v4.4.2 (RF-99): modificación de ticket solo para personal TI.
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.ticket.findUnique({
      where: { id },
      include: {
        requester: { select: { id: true, name: true, email: true } },
        tasks: true,
        issue: { select: { id: true, code: true } },
      },
    });
    if (!existing) return notFound("Ticket no encontrado");

    const d = parsed.data;
    const now = new Date();
    const data: Record<string, unknown> = {};

    // ---- Cierre bloqueado con tareas pendientes (estilo osTicket) ----
    if (d.status === "cerrado") {
      const pending = existing.tasks.filter((t) => !t.done).length;
      if (pending > 0) {
        return bad(`No puedes cerrar el ticket: tiene ${pending} tarea(s) pendiente(s). Complétalas primero.`);
      }
    }

    if (d.title !== undefined) data.title = d.title;
    if (d.description !== undefined) data.description = d.description || null;
    if (d.category !== undefined) data.category = d.category || null;
    if (d.assetId !== undefined) data.assetId = d.assetId || null;
    if (d.siteId !== undefined) data.siteId = d.siteId || null;
    if (d.assigneeId !== undefined) data.assigneeId = d.assigneeId || null;
    if (d.teamId !== undefined) data.teamId = d.teamId || null;
    if (d.helpTopicId !== undefined) data.helpTopicId = d.helpTopicId || null;
    if (d.organizationId !== undefined) {
      if (d.organizationId) {
        const org = await db.organization.findUnique({ where: { id: d.organizationId } });
        if (!org) return bad("La organización indicada no existe");
      }
      data.organizationId = d.organizationId || null;
    }
    if (d.customFields !== undefined) {
      data.customFields = d.customFields && Object.keys(d.customFields).length > 0 ? JSON.stringify(d.customFields) : null;
    }
    const sla = parseDate(d.slaDueAt);
    if (sla !== undefined) data.slaDueAt = sla;

    // ---- Ejes ITIL (v4.5.0, RF-124a): urgencia x impacto ----
    // Ausencia = no tocar la columna. Si el body trae AMBOS ejes y NO trae
    // prioridad explícita (priority === undefined), la matriz configurada
    // (Setting.priority_matrix) sugiere la prioridad; el override manual gana.
    let matrixPriority: string | null = null;
    if (d.priority === undefined && d.urgency && d.impact) {
      matrixPriority = suggestPriority(await getPriorityMatrix(), d.urgency, d.impact);
    }
    if (d.urgency !== undefined) data.urgency = d.urgency || null;
    if (d.impact !== undefined) data.impact = d.impact || null;
    if (d.priority !== undefined) data.priority = d.priority;
    else if (matrixPriority) data.priority = matrixPriority;
    if (d.status !== undefined) data.status = d.status;

    // Timestamps de ciclo de vida
    if (d.status) {
      if ((d.status === "en_progreso" || d.status === "resuelto") && !existing.firstResponseAt) {
        data.firstResponseAt = now;
      }
      if (d.status === "resuelto") data.resolvedAt = now;
      if (d.status === "cerrado") data.closedAt = now;
      // Reabrir limpia la resolución previa
      if (d.status === "abierto" && (existing.status === "resuelto" || existing.status === "cerrado")) {
        data.resolvedAt = null;
        data.closedAt = null;
      }
    }

    // ---- Vinculación con issue/incidencia (osTicket 2.0 Status Page) ----
    if (d.issueId !== undefined) {
      const newIssueId = d.issueId || null;
      if (newIssueId && newIssueId !== existing.issueId) {
        const issue = await db.issue.findUnique({ where: { id: newIssueId }, select: { id: true, code: true } });
        if (!issue) return bad("La incidencia indicada no existe");
      }
      if (newIssueId !== existing.issueId) {
        let fromCode: string | null = null;
        if (existing.issueId) {
          const prev = await db.issue.findUnique({
            where: { id: existing.issueId },
            select: { code: true },
          });
          fromCode = prev?.code ?? null;
        }
        const newIssue = newIssueId
          ? await db.issue.findUnique({ where: { id: newIssueId }, select: { code: true } })
          : null;
        await db.ticketEvent.create({
          data: {
            ticketId: id,
            type: "incidencia",
            fromValue: fromCode,
            toValue: newIssue?.code ?? null,
          },
        });
      }
      data.issueId = newIssueId;
    }

    // ---- v4.8 (RF-164): jerarquía padre-hijo con protección anti-ciclo ----
    if (d.parentId !== undefined) {
      const newParentId = d.parentId || null;
      if (newParentId === existing.parentId) {
        // Mismo padre: no registra evento duplicado (idempotente)
        data.parentId = newParentId;
      } else {
        let toCode: string | null = null;
        if (newParentId) {
          if (newParentId === id) return bad("Un ticket no puede ser su propio padre");
          const parent = await db.ticket.findUnique({
            where: { id: newParentId },
            select: { code: true },
          });
          if (!parent) return bad("El ticket padre no existe");
          // Anti-ciclo: sube por la cadena de ancestros del nuevo padre (tope
          // de 50 saltos — protección contra datos corruptos con ciclos
          // preexistentes). Si el propio ticket aparece como ancestro, el
          // vínculo lo convertiría en su propio descendiente.
          let cursor: string | null = newParentId;
          let cyclic = false;
          for (let hop = 0; hop < 50 && cursor; hop++) {
            if (cursor === id) {
              cyclic = true;
              break;
            }
            const ancestor = await db.ticket.findUnique({
              where: { id: cursor },
              select: { parentId: true },
            });
            cursor = ancestor?.parentId ?? null;
          }
          if (cyclic || cursor) return bad("Operación crearía un ciclo de tickets padre-hijo");
          toCode = parent.code;
        }
        const fromCode = existing.parentId
          ? (await db.ticket.findUnique({ where: { id: existing.parentId }, select: { code: true } }))?.code ?? null
          : null;
        await db.ticketEvent.create({
          data: {
            ticketId: id,
            type: "padre",
            fromValue: fromCode,
            toValue: toCode,
            byUserId: session?.id ?? null,
          },
        });
        data.parentId = newParentId;
      }
    }

    // ---- Eventos de historial ----
    if (d.status && d.status !== existing.status) {
      await db.ticketEvent.create({
        data: { ticketId: id, type: "estado", fromValue: existing.status, toValue: d.status },
      });
      // Notificar al solicitante los cambios relevantes
      if (existing.requester?.email) {
        const friendly =
          d.status === "resuelto" ? "Tu solicitud fue resuelta" :
          d.status === "cerrado" ? "Tu solicitud fue cerrada" :
          d.status === "pendiente_usuario" ? "Esperamos tu respuesta" :
          "El estado de tu solicitud cambió";
        await notifyRequester(
          id, existing.code, existing.title, existing.requester.email, "estado",
          `[${existing.code}] ${friendly}`,
          `${friendly}.\n\nAsunto original: "${existing.title}". Puedes consultar el detalle desde el Portal del Cliente.`,
          { status: d.status, userName: existing.requester.name }
        );
      }
      // Encuesta de satisfacción al resolver (estilo osTicket)
      if (d.status === "resuelto" && existing.requester?.email) {
        await notifyRequester(
          id, existing.code, existing.title, existing.requester.email, "encuesta",
          `[${existing.code}] ¿Cómo fue tu experiencia?`,
          `Hola${existing.requester.name ? ` ${existing.requester.name}` : ""}: tu solicitud "${existing.title}" fue resuelta.\n\nAyúdanos a mejorar calificando la atención recibida (1 a 5) desde el Portal del Cliente: {{portal_url}}`,
          { status: d.status, userName: existing.requester.name }
        );
      }
      // Notificación interna al solicitante: resuelto + encuesta pendiente (RF-52)
      if (d.status === "resuelto" && existing.requesterId) {
        await notifyRequesterUser(existing.requesterId, {
          type: "ticket_resuelto",
          title: `Tu ticket ${existing.code} fue resuelto`,
          body: "Califica la atención recibida en el Portal del Cliente (pestaña Mis tickets).",
          link: `tickets:${existing.code}`,
        });
      }
    }
    // Evento de prioridad: aplica igual si vino explícita en el body o si la
    // sugirió la matriz (RF-124a); mantiene el patrón fromValue/toValue.
    const finalPriority = d.priority ?? matrixPriority;
    if (finalPriority && finalPriority !== existing.priority) {
      await db.ticketEvent.create({
        data: { ticketId: id, type: "prioridad", fromValue: existing.priority, toValue: finalPriority },
      });
    }
    const newAssigneeId = d.assigneeId !== undefined ? d.assigneeId || null : undefined;
    if (newAssigneeId !== undefined && newAssigneeId !== existing.assigneeId) {
      const [fromUser, toUser] = await Promise.all([
        existing.assigneeId
          ? db.user.findUnique({ where: { id: existing.assigneeId }, select: { name: true } })
          : null,
        newAssigneeId
          ? db.user.findUnique({ where: { id: newAssigneeId }, select: { name: true, email: true } })
          : null,
      ]);
      await db.ticketEvent.create({
        data: {
          ticketId: id,
          type: "asignacion",
          fromValue: fromUser?.name ?? null,
          toValue: toUser?.name ?? null,
        },
      });
      // Notificar la asignación al agente (plantilla "asignacion")
      if (toUser?.email) {
        await notifyRequester(
          id, existing.code, existing.title, toUser.email, "asignacion",
          `[${existing.code}] Ticket asignado`,
          `Hola${toUser.name ? ` ${toUser.name}` : ""}: el ticket "${existing.title}" te fue asignado.\n\nPuedes revisarlo en la consola de agente: {{portal_url}}`,
          { status: existing.status, slaDueAt: existing.slaDueAt, userName: toUser.name }
        );
      }
      // Notificación interna al nuevo asignado (RF-52) — salta si se autoasigna
      if (newAssigneeId && newAssigneeId !== session?.id) {
        await notifyUsers([newAssigneeId], {
          type: "ticket_asignado",
          title: `${existing.code} te fue asignado`,
          body: `${existing.title} (de: ${fromUser?.name ?? "sin asignar"})`,
          link: `tickets:${existing.code}`,
        });
      }
    }
    const newTeamId = d.teamId !== undefined ? d.teamId || null : undefined;
    if (newTeamId !== undefined && newTeamId !== existing.teamId) {
      const [fromTeam, toTeam] = await Promise.all([
        existing.teamId ? db.team.findUnique({ where: { id: existing.teamId }, select: { name: true } }) : null,
        newTeamId ? db.team.findUnique({ where: { id: newTeamId }, select: { name: true } }) : null,
      ]);
      await db.ticketEvent.create({
        data: {
          ticketId: id,
          type: "equipo",
          fromValue: fromTeam?.name ?? null,
          toValue: toTeam?.name ?? null,
        },
      });
    }
    const newDeptId = d.departmentId !== undefined ? d.departmentId || null : undefined;
    if (newDeptId !== undefined && newDeptId !== existing.departmentId) {
      const [fromDept, toDept] = await Promise.all([
        existing.departmentId ? db.department.findUnique({ where: { id: existing.departmentId }, select: { name: true } }) : null,
        newDeptId ? db.department.findUnique({ where: { id: newDeptId }, select: { name: true } }) : null,
      ]);
      await db.ticketEvent.create({
        data: {
          ticketId: id,
          type: "transferencia",
          fromValue: fromDept?.name ?? null,
          toValue: toDept?.name ?? null,
        },
      });
      data.departmentId = newDeptId;
      // Notificación interna de transferencia al asignado (RF-52)
      if (existing.assigneeId && toDept) {
        await notifyUsers([existing.assigneeId], {
          type: "ticket_transferido",
          title: `${existing.code} fue transferido a ${toDept.name}`,
          body: existing.title,
          link: `tickets:${existing.code}`,
        });
      }
    }

    const ticket = await db.ticket.update({ where: { id }, data, include: detailInclude });
    await logActivity({
      entity: "ticket",
      entityId: id,
      entityLabel: `${ticket.code} · ${ticket.title}`,
      action: "actualizado",
      details: parsed.data,
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "ticket",
      entityId: ticket.code,
      details: ticket.title,
    });
    // (v4.6.0, RF-134) dispara reglas y webhooks con los campos que cambiaron
    void emitTicketEvent("ticket_actualizado", ticket.id, {
      byUserId: session?.id,
      cambios: Object.fromEntries(
        Object.entries(parsed.data).map(([k, v]) => [k, typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)])
      ),
    });
    return ok(withPausaActiva(ticket));
  } catch (e) {
    return serverError(e);
  }
}
