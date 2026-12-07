// Nexo TI — API pública v1: tickets · GET/POST /api/v1/tickets (RF-136)
// Espejo de /api/tickets con autenticación por token personal:
// GET  (tickets:read)  → mismo alcance por rol: solicitante solo SUS tickets
// POST (tickets:write) → solo staff; source y creationType se fuerzan a "api"
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity, nextCode } from "@/lib/nexoti/server";
// (v4.6.0, RF-134) motor de automatización + webhooks (integración MAIN)
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";
import { ensureSeed } from "@/lib/nexoti/seed";
import { notifyUsers, notifyRoles } from "@/lib/nexoti/notify";
import { SLA_HOURS } from "@/lib/nexoti/constants";
import { getPriorityMatrix, suggestPriority } from "@/lib/nexoti/priority-matrix";
import { autoRespondNewTicket, computeSlaDueAt, computeSlaDue } from "@/lib/nexoti/helpdesk";
import { logAudit } from "@/lib/nexoti/audit";
import { requireApiToken } from "@/lib/nexoti/api-auth";

// Mismo esquema del interno, SIN source ni creationType: en la API pública
// el origen del ticket es siempre "api" y no es negociable desde el body.
const createSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140),
  type: z.enum(["incidente", "solicitud", "cambio"]),
  category: z
    .enum(["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"])
    .nullish(),
  priority: z.enum(["critica", "alta", "media", "baja"]).nullish(),
  urgency: z.enum(["baja", "media", "alta", "critica"]).nullish(),
  impact: z.enum(["baja", "media", "alta", "critica"]).nullish(),
  description: z.string().max(4000).nullish(),
  requesterId: z.string().nullish(),
  assigneeId: z.string().nullish(),
  assetId: z.string().nullish(),
  siteId: z.string().nullish(),
  departmentId: z.string().nullish(),
  helpTopicId: z.string().nullish(),
  teamId: z.string().nullish(),
  requesterName: z.string().min(3, "El nombre del solicitante es muy corto").max(80).nullish(),
  requesterEmail: z.string().email("Correo del solicitante inválido").nullish(),
  customFields: z.record(z.string(), z.string().max(2000)).nullish(),
});

/** Include ligero para listados (idéntico al interno) */
const listInclude = {
  requester: { select: { id: true, name: true, email: true } },
  createdBy: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  helpTopic: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  asset: {
    select: {
      id: true,
      code: true,
      type: true,
      brand: true,
      model: true,
      status: true,
      assignedTo: { select: { id: true, name: true } },
      site: { select: { id: true, name: true } },
    },
  },
  site: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  issue: { select: { id: true, code: true, title: true, status: true } },
  mergedInto: { select: { id: true, code: true } },
  _count: { select: { comments: true, tasks: true, collaborators: true } },
};

export async function GET(req: NextRequest) {
  try {
    const guard = await requireApiToken(req, "tickets:read");
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const status = sp.get("status");
    const priority = sp.get("priority");
    const type = sp.get("type");
    const siteId = sp.get("siteId");
    const assigneeId = sp.get("assigneeId");
    // solicitante: el filtro se fuerza a su propio id (ignora el parámetro)
    const requesterId = guard.role === "solicitante" ? guard.id : sp.get("requesterId");
    const category = sp.get("category");
    const assetId = sp.get("assetId");
    const helpTopicId = sp.get("helpTopicId");
    const teamId = sp.get("teamId");
    const departmentId = sp.get("departmentId");
    const source = sp.get("source");
    const queue = sp.get("queue");
    const overdue = sp.get("overdue");
    const limit = Math.min(Number(sp.get("limit")) || 500, 1000);

    const now = new Date();
    // El estado admite CSV (vistas guardadas): "abierto,en_progreso"
    const statusList = status
      ? status.split(",").map((s) => s.trim()).filter(Boolean)
      : [];
    const where = {
      AND: [
        q
          ? {
              OR: [
                { title: { contains: q } },
                { description: { contains: q } },
                { code: { contains: q } },
              ],
            }
          : {},
        statusList.length > 0 ? { status: { in: statusList } } : {},
        priority ? { priority } : {},
        type ? { type } : {},
        siteId ? { siteId } : {},
        assigneeId ? { assigneeId } : {},
        requesterId ? { requesterId } : {},
        category ? { category } : {},
        assetId ? { assetId } : {},
        helpTopicId ? { helpTopicId } : {},
        teamId ? { teamId } : {},
        departmentId ? { departmentId } : {},
        source ? { source } : {},
        overdue === "1" || overdue === "true"
          ? { slaDueAt: { lt: now }, status: { in: ["abierto", "en_progreso", "pendiente_usuario"] } }
          : {},
        queue === "abiertos" ? { status: { in: ["abierto", "en_progreso", "pendiente_usuario"] } } : {},
        queue === "sin_asignar" ? { assigneeId: null, status: { in: ["abierto", "en_progreso"] } } : {},
        queue === "vencidos"
          ? { slaDueAt: { lt: now }, status: { in: ["abierto", "en_progreso", "pendiente_usuario"] } }
          : {},
        queue === "escalados"
          ? { escalated: true, status: { in: ["abierto", "en_progreso", "pendiente_usuario"] } }
          : {},
        queue === "pendientes" ? { status: "pendiente_usuario" } : {},
        queue === "resueltos" ? { status: { in: ["resuelto", "cerrado"] } } : {},
        queue === "cerrados" ? { status: "cerrado" } : {},
      ],
    };
    const data = await db.ticket.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: listInclude,
      take: limit,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireApiToken(req, "tickets:write");
    if (guard instanceof Response) return guard;
    if (guard.role === "solicitante") {
      return Response.json(
        { error: "La creación de tickets por API requiere personal TI" },
        { status: 403 }
      );
    }
    await ensureSeed();
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const {
      description, requesterId, requesterName, requesterEmail, assigneeId, assetId, siteId, departmentId,
      helpTopicId, teamId, customFields, priority, urgency, impact, ...rest
    } = parsed.data;

    // ---- Solicitante (RF-118): usuario elegido O externo por nombre+correo ----
    let requesterIdFinal = requesterId || null;
    let requesterNameFinal: string | null = null;
    let requesterEmailFinal: string | null = null;
    if (!requesterIdFinal && requesterEmail) {
      const emailNorm = requesterEmail.trim().toLowerCase();
      let requester = await db.user.findUnique({ where: { email: emailNorm } });
      if (!requester) {
        requester = await db.user.create({
          data: {
            name: (requesterName ?? emailNorm.split("@")[0]!).trim(),
            email: emailNorm,
            role: "solicitante",
          },
        });
      }
      requesterIdFinal = requester.id;
      requesterNameFinal = requester.name;
      requesterEmailFinal = emailNorm;
    } else if (requesterIdFinal) {
      const requester = await db.user.findUnique({ where: { id: requesterIdFinal }, select: { name: true, email: true } });
      requesterNameFinal = requester?.name ?? null;
      requesterEmailFinal = requester?.email ?? null;
    } else if (requesterName) {
      requesterNameFinal = requesterName.trim();
    }

    // ---- Tema de ayuda: aplicar valores por defecto ----
    // (anotación string | null explícita: la matriz ITIL devuelve string)
    let effectivePriority: string | null = priority ?? null;
    let effectiveDepartmentId = departmentId ?? null;
    let slaPlan: { graceHours: number; schedule: string | null } | null = null;
    let topicName = "General";
    let autoRespond = false;
    if (helpTopicId) {
      const topic = await db.helpTopic.findUnique({
        where: { id: helpTopicId },
        include: { slaPlan: true },
      });
      if (topic) {
        if (!departmentId && topic.departmentId) effectiveDepartmentId = topic.departmentId;
        slaPlan = topic.slaPlan;
        topicName = topic.name;
        autoRespond = topic.autoRespond;
      }
    }

    // ---- Ejes ITIL (RF-124a): matriz urgencia x impacto ----
    if (!effectivePriority && urgency && impact) {
      effectivePriority = suggestPriority(await getPriorityMatrix(), urgency, impact);
    }
    effectivePriority = effectivePriority ?? "media";

    const code = await nextCode("TKT", "ticket");
    const slaDueAt = slaPlan
      ? computeSlaDue(slaPlan, new Date(), effectivePriority)
      : computeSlaDueAt(effectivePriority, SLA_HOURS[effectivePriority] ?? 24);
    const ticket = await db.ticket.create({
      data: {
        ...rest,
        code,
        priority: effectivePriority,
        urgency: urgency ?? null,
        impact: impact ?? null,
        slaDueAt,
        // Origen de la API pública: forzado, no editable desde el body.
        source: "api",
        creationType: "api",
        description: description || null,
        requesterId: requesterIdFinal,
        requesterName: requesterNameFinal,
        requesterEmail: requesterEmailFinal,
        createdById: guard.id,
        assigneeId: assigneeId || null,
        assetId: assetId || null,
        siteId: siteId || null,
        departmentId: effectiveDepartmentId,
        helpTopicId: helpTopicId || null,
        teamId: teamId || null,
        customFields: customFields && Object.keys(customFields).length > 0 ? JSON.stringify(customFields) : null,
        lastMessageAt: new Date(),
      },
      include: listInclude,
    });
    await db.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "creado",
        toValue: "abierto",
        // El evento queda atribuido al creador real (el usuario del token).
        byUserId: guard.id,
      },
    });

    // ---- Auto-respuesta (si el tema lo permite y hay correo del solicitante) ----
    if (autoRespond && requesterEmailFinal) {
      await autoRespondNewTicket(
        { id: ticket.id, code, title: ticket.title, priority: effectivePriority },
        requesterEmailFinal,
        requesterNameFinal,
        topicName
      );
    }

    await logActivity({
      entity: "ticket",
      entityId: ticket.id,
      entityLabel: `${ticket.code} · ${ticket.title}`,
      action: "creado",
      details: { ...parsed.data, tema: topicName },
    });

    // ---- Notificaciones internas (RF-52) ----
    if (assigneeId) {
      await notifyUsers([assigneeId], {
        type: "ticket_asignado",
        title: `${code} te fue asignado`,
        body: ticket.title,
        link: `tickets:${code}`,
      });
    }
    if (!assigneeId) {
      await notifyRoles(["agente", "admin"], {
        type: "ticket_nuevo",
        title: `Nuevo ticket ${code}`,
        body: `${ticket.title} · prioridad ${effectivePriority}`,
        link: `tickets:${code}`,
      }, [guard.id, requesterIdFinal]);
    }
    logAudit({
      user: guard.name,
      role: `${guard.role}+api`,
      action: "crear",
      entity: "ticket",
      entityId: ticket.code,
      details: ticket.title,
    });
    // (v4.6.0, RF-134) dispara reglas y webhooks — nunca bloquea la respuesta
    void emitTicketEvent("ticket_creado", ticket.id, { byUserId: guard.id });
    return ok(ticket, 201);
  } catch (e) {
    return serverError(e);
  }
}
