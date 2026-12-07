// Nexo TI — API de tickets (mesa de servicio estilo osTicket) · GET/POST /api/tickets
// GET  ?q=&status=(CSV permitido)&priority=&type=&siteId=&assigneeId=&requesterId=&category=&assetId=
//      &helpTopicId=&teamId=&departmentId=&source=&overdue=1&queue= (abiertos|sin_asignar|vencidos|escalados|pendientes|resueltos|cerrados)
// POST crea ticket con code, SLA (plan del tema o prioridad), evento "creado" y auto-respuesta
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity, nextCode } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { notifyUsers, notifyRoles } from "@/lib/nexoti/notify";
import { SLA_HOURS, PRIORITIES } from "@/lib/nexoti/constants";
import { getPriorityMatrix, suggestPriority } from "@/lib/nexoti/priority-matrix";
import { autoRespondNewTicket, computeSlaDueAt, computeSlaDue } from "@/lib/nexoti/helpdesk";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireSession, requireStaff } from "@/lib/nexoti/auth";
// (v4.6.0, RF-134) motor de automatización + webhooks al crear tickets
import { emitTicketEvent } from "@/lib/nexoti/automation/engine";

/**
 * v4.7 (F-001): estrecha el string de suggestPriority a los 4 niveles válidos
 * (la matriz validada solo produce estos valores — sin cambio de comportamiento).
 */
function isPriorityLevel(v: string): v is keyof typeof PRIORITIES {
  return v === "critica" || v === "alta" || v === "media" || v === "baja";
}

const createSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140),
  type: z.enum(["incidente", "solicitud", "cambio"]),
  category: z
    .enum(["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"])
    .nullish(),
  priority: z.enum(["critica", "alta", "media", "baja"]).nullish(),
  // v4.5.0 (RF-124a): ejes ITIL — cuando AMBOS están presentes y el payload
  // no trae prioridad explícita, la matriz configurada sugiere la prioridad.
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
  source: z.enum(["portal", "telefono", "presencial", "whatsapp", "email", "sistema", "agente", "api"]).default("agente"),
  // v4.4.6 (RF-118): solicitante libre cuando no elige un usuario de la lista —
  // el agente registra a nombre de un externo (Carlos → Karla sin cuenta).
  requesterName: z.string().min(3, "El nombre del solicitante es muy corto").max(80).nullish(),
  requesterEmail: z.string().email("Correo del solicitante inválido").nullish(),
  customFields: z.record(z.string(), z.string().max(2000)).nullish(),
  // v4.8 (RF-164): ticket padre — jerarquía padre-hijo (nada de ciclos: el
  // padre debe existir y un ticket recién creado no puede ser ancestro de nadie).
  parentId: z.string().optional().nullable(),
});

/** Include ligero para listados */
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
  // v4.8 (RF-164/165): jerarquía padre-hijo + pausa activa del SLA (la
  // existencia de filas en `pauses` se convierte a `pausaActiva` antes de
  // responder para no ensuciar el contrato del listado).
  parent: { select: { id: true, code: true, title: true, status: true } },
  children: { select: { id: true, code: true, title: true, status: true }, orderBy: { createdAt: "asc" as const } },
  pauses: { where: { endedAt: null }, select: { id: true } },
  _count: { select: { comments: true, tasks: true, collaborators: true } },
};

/** v4.8 (RF-165): expone `pausaActiva` y elimina la fila interna de pausas. */
function withPausaActiva<T extends { pauses: unknown[] }>(ticket: T) {
  const { pauses, ...rest } = ticket;
  return { ...rest, pausaActiva: pauses.length > 0 };
}

export async function GET(req: NextRequest) {
  try {
    // v4.4.2 (RF-99): sesión obligatoria + scope por rol — un solicitante solo
    // ve SUS tickets (defensa en profundidad: la consola ya lo redirige al
    // portal, pero la API no debe filtrar datos ajenos aunque cambie la UI).
    const guard = requireSession(req);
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
        // Vencidos (vistas guardadas): estados abiertos + SLA superado.
        // v4.8 (RF-165): un ticket con pausa ACTIVA no cuenta como vencido —
        // su SLA está congelado hasta que se reanude.
        overdue === "1" || overdue === "true"
          ? { slaDueAt: { lt: now }, status: { in: ["abierto", "en_progreso", "pendiente_usuario"] }, pauses: { none: { endedAt: null } } }
          : {},
        // ---- Colas predefinidas ----
        queue === "abiertos" ? { status: { in: ["abierto", "en_progreso", "pendiente_usuario"] } } : {},
        queue === "sin_asignar" ? { assigneeId: null, status: { in: ["abierto", "en_progreso"] } } : {},
        queue === "vencidos"
          ? { slaDueAt: { lt: now }, status: { in: ["abierto", "en_progreso", "pendiente_usuario"] }, pauses: { none: { endedAt: null } } }
          : {},
        queue === "escalados"
          ? { escalated: true, status: { in: ["abierto", "en_progreso", "pendiente_usuario"] } }
          : {},
        queue === "pendientes" ? { status: "pendiente_usuario" } : {},
        queue === "resueltos" ? { status: { in: ["resuelto", "cerrado"] } } : {},
        queue === "cerrados" ? { status: "cerrado" } : {},
      ],
    };
    const rows = await db.ticket.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: listInclude,
      take: limit,
    });
    const data = rows.map(withPausaActiva);
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const session = getSessionFromRequest(req);
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const {
      description, requesterId, requesterName, requesterEmail, assigneeId, assetId, siteId, departmentId,
      helpTopicId, teamId, customFields, priority, urgency, impact, parentId, ...rest
    } = parsed.data;

    // ---- v4.8 (RF-164): ticket padre — valida existencia antes de crear ----
    // Un ticket nuevo jamás puede cerrar un ciclo: aún no tiene hijos.
    if (parentId) {
      const parent = await db.ticket.findUnique({ where: { id: parentId }, select: { id: true } });
      if (!parent) return bad("El ticket padre no existe");
    }

    // ---- Solicitante (RF-118): usuario elegido O externo por nombre+correo ----
    // El find-or-create por correo mantiene una identidad única por persona
    // (mismo patrón del portal público) para no duplicar solicitantes.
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
      // Solo nombre, sin correo: solicitante libre sin identidad verificable
      requesterNameFinal = requesterName.trim();
    }

    // ---- Tema de ayuda: aplicar valores por defecto ----
    let effectivePriority: keyof typeof PRIORITIES | null = priority ?? null;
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
        // La prioridad explícita prevalece sobre la del tema
      }
    }

    // ---- Ejes ITIL (v4.5.0, RF-124a): matriz urgencia x impacto ----
    // La prioridad explícita del payload gana; si no viene y AMBOS ejes están
    // presentes, la matriz configurada (Setting.priority_matrix) sugiere la
    // prioridad. Fallback final: "media", el default del modelo Ticket.
    // v4.7 (F-001): suggestPriority devuelve string|null — se estrecha a los 4
    // niveles del catálogo sin cambiar comportamiento (la matriz validada
    // solo produce esos valores).
    if (!effectivePriority && urgency && impact) {
      const suggested = suggestPriority(await getPriorityMatrix(), urgency, impact);
      if (suggested && isPriorityLevel(suggested)) effectivePriority = suggested;
    }
    effectivePriority = effectivePriority ?? "media";

    const slaDueAt = slaPlan
      ? computeSlaDue(slaPlan, new Date(), effectivePriority)
      : computeSlaDueAt(effectivePriority, SLA_HOURS[effectivePriority] ?? 24);
    // Tipo de creación (RF-118): derivado del rol de la SESIÓN — no editable.
    // v4.7 (F-001): SessionUser no tiene isRoot (era siempre undefined) — el
    // rol "admin" es la condición equivalente, mismo resultado en runtime.
    const creationType = session?.role === "admin" ? "administrador" : session ? "agente" : "sistema";
    // ---- v5.1.5 (RF-214, contraejemplo I-1 de props/folio.test.ts): el folio
    // por count()+1 tenía una carrera REAL bajo concurrencia — dos POST
    // simultáneos leen el mismo count, calculan el MISMO folio y el índice
    // único de `code` rechazaba a los perdedores con 500 (reproducido: 3 de 8
    // y hasta 10 de 16 creaciones paralelas). Fix en dos capas: nextCode usa
    // MÁXIMO+1 (deletion-safe, server.ts) y AQUÍ se reintenta con jitter ante
    // el conflicto de único (P2002): la espera aleatoria dispersa la manada
    // de reintentos para que cada uno recalcule con el máximo ya avanzado.
    const esConflictoUnico = (e: unknown): boolean =>
      e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
    const crearTicket = async () => {
      for (let intento = 0; ; intento++) {
        const code = await nextCode("TKT", "ticket");
        try {
          return await db.ticket.create({
            data: {
              ...rest,
              code,
              priority: effectivePriority,
              urgency: urgency ?? null,
              impact: impact ?? null,
              slaDueAt,
              description: description || null,
              requesterId: requesterIdFinal,
              requesterName: requesterNameFinal,
              requesterEmail: requesterEmailFinal,
              createdById: session?.id ?? null,
              creationType,
              assigneeId: assigneeId || null,
              assetId: assetId || null,
              siteId: siteId || null,
              departmentId: effectiveDepartmentId,
              helpTopicId: helpTopicId || null,
              teamId: teamId || null,
              parentId: parentId || null,
              customFields: customFields && Object.keys(customFields).length > 0 ? JSON.stringify(customFields) : null,
              lastMessageAt: new Date(),
            },
            include: listInclude,
          });
        } catch (e) {
          if (!esConflictoUnico(e) || intento >= 7) throw e;
          // Folio tomado por otra creación concurrente: jitter aleatorio y
          // recalcular (el máximo ya avanzó cuando este reintento llegue).
          await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 80) + intento * 10));
        }
      }
    };
    const ticket = await crearTicket();
    await db.ticketEvent.create({
      data: {
        ticketId: ticket.id,
        type: "creado",
        toValue: "abierto",
        // v4.4.6: el evento queda atribuido al CREADOR real (la sesión que
        // registró), no al solicitante — trazabilidad Carlos→Karla.
        byUserId: session?.id ?? requesterIdFinal,
      },
    });

    // ---- Auto-respuesta (si el tema lo permite y hay correo del solicitante) ----
    if (autoRespond && requesterEmailFinal) {
      await autoRespondNewTicket(
        { id: ticket.id, code: ticket.code, title: ticket.title, priority: effectivePriority },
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
    // Ticket asignado directamente → notificar al asignado
    if (assigneeId) {
      await notifyUsers([assigneeId], {
        type: "ticket_asignado",
        title: `${ticket.code} te fue asignado`,
        body: ticket.title,
        link: `tickets:${ticket.code}`,
      });
    }
    // Ticket nuevo (sin asignar) → agentes y admins (excluyendo al creador)
    if (!assigneeId) {
      await notifyRoles(["agente", "admin"], {
        type: "ticket_nuevo",
        title: `Nuevo ticket ${ticket.code}`,
        body: `${ticket.title} · prioridad ${effectivePriority}`,
        link: `tickets:${ticket.code}`,
      }, [session?.id, requesterIdFinal]);
    }
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "ticket",
      entityId: ticket.code,
      details: ticket.title,
    });
    // (v4.6.0, RF-134) dispara reglas de automatización y webhooks — nunca bloquea la respuesta
    void emitTicketEvent("ticket_creado", ticket.id, { byUserId: session?.id });
    return ok(withPausaActiva(ticket), 201);
  } catch (e) {
    return serverError(e);
  }
}
