/**
 * Nexo TI — Motor de automatización (v4.9.0 · RF-134/RF-172)
 *
 * Punto de entrada único: `emitTicketEvent(evento, ticketId, ctx)`. Las rutas
 * de tickets (integración T808) lo llaman tras cada operación y el motor:
 *
 *  1. Carga el ticket con sus relaciones (condiciones legibles por nombre).
 *  2. Recorre las reglas habilitadas con ese trigger (orden asc, createdAt).
 *  3. Evalúa TODAS las condiciones (AND; array vacío = siempre aplica).
 *  4. Ejecuta las acciones EN ORDEN — un fallo en una acción NO aborta las
 *     demás: se acumula y queda registrado en AutomationLog.
 *  5. AL FINAL, siempre, dispara los webhooks salientes (RF-137).
 *
 * El motor NUNCA lanza: la automatización es un efecto secundario y no puede
 * romper la operación del ticket que la originó. Todo error va a
 * console.error("[automatizacion]", ...) y a la bitácora.
 */
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { notifyRoles, notifyUsers } from "@/lib/nexoti/notify";
import { pickRoundRobinAssignee } from "@/lib/nexoti/automation/roundrobin";
import {
  ESTADOS_TICKET,
  PRIORIDADES_TICKET,
  type AccionAutomatizacion,
  type CondicionAutomatizacion,
  type EventoTicket,
  type EventoWebhook,
  type OpCondicion,
} from "@/lib/nexoti/automation/types";
import { dispatchWebhooks, mapEventoWebhook } from "@/lib/nexoti/webhooks";

const ROLES_STAFF = ["admin", "agente"];

/** Include compartido del motor (y del dry-run): datos para condiciones y logs. */
export const includeMotor = {
  requester: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  helpTopic: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  site: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  organization: { select: { id: true, name: true } },
} satisfies Prisma.TicketInclude;

/** Ticket con las relaciones que el motor necesita para evaluar y auditar. */
export type TicketMotor = Prisma.TicketGetPayload<{ include: typeof includeMotor }>;

/** Contexto opcional de quién disparó el evento (auditoría de TicketEvent). */
export interface ContextoEvento {
  byUserId?: string;
  cambios?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Parseo defensivo del JSON de la regla (la BD guarda Json, no tipos)
// ---------------------------------------------------------------------------

/** Normaliza `conditions` (Json) a CondicionAutomatizacion[]; corrupto = []. */
export function parseCondiciones(raw: unknown): CondicionAutomatizacion[] {
  let lista: unknown;
  try {
    lista = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  const opsValidas: OpCondicion[] = ["es", "no_es", "contiene"];
  return lista.filter(
    (c): c is CondicionAutomatizacion =>
      !!c &&
      typeof c === "object" &&
      typeof (c as CondicionAutomatizacion).campo === "string" &&
      typeof (c as CondicionAutomatizacion).valor === "string" &&
      opsValidas.includes((c as CondicionAutomatizacion).op)
  );
}

/** Normaliza `actions` (Json) a AccionAutomatizacion[]; corrupto = []. */
export function parseAcciones(raw: unknown): AccionAutomatizacion[] {
  let lista: unknown;
  try {
    lista = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  return lista.filter(
    (a): a is AccionAutomatizacion =>
      !!a &&
      typeof a === "object" &&
      typeof (a as AccionAutomatizacion).tipo === "string" &&
      typeof (a as AccionAutomatizacion).valor === "string"
  );
}

// ---------------------------------------------------------------------------
// Evaluación de condiciones (compartida con el dry-run de la API test)
// ---------------------------------------------------------------------------

/**
 * Valores comparables de un campo del ticket. Los campos por relación devuelven
 * [nombre, id] para que la condición sea expresible en términos humanos
 * ("equipo es Soporte Nivel 1") o por id crudo. Los escalares devuelven un
 * único valor; null/undefined se comparan como "".
 */
function valoresCampo(ticket: TicketMotor, campo: string): string[] {
  const nombreOId = (rel: { name: string } | null, id: string | null): string[] =>
    rel ? [rel.name, ...(id ? [id] : [])] : id ? [id] : [""];
  const escalar = (v: string | null | undefined): string[] => [v == null ? "" : String(v)];

  switch (campo) {
    case "estado":
      return escalar(ticket.status);
    case "prioridad":
      return escalar(ticket.priority);
    case "tipo":
      return escalar(ticket.type);
    case "categoria":
      return escalar(ticket.category);
    case "canal":
      return escalar(ticket.source);
    case "tema":
      return nombreOId(ticket.helpTopic, ticket.helpTopicId);
    case "departamento":
      return nombreOId(ticket.department, ticket.departmentId);
    case "sede":
      return nombreOId(ticket.site, ticket.siteId);
    case "equipo":
      return nombreOId(ticket.team, ticket.teamId);
    case "organizacion":
      return nombreOId(ticket.organization, ticket.organizationId);
    default:
      return [""]; // campo desconocido: nunca empareja "es", "no_es" siempre cumple
  }
}

/** Evalúa UNA condición contra los valores actuales del campo. */
function evaluarCondicion(condicion: CondicionAutomatizacion, ticket: TicketMotor): boolean {
  const actuales = valoresCampo(ticket, condicion.campo);
  const esperado = String(condicion.valor);
  switch (condicion.op) {
    case "es":
      return actuales.includes(esperado);
    case "no_es":
      return !actuales.includes(esperado);
    case "contiene": {
      const aguja = esperado.toLowerCase();
      return actuales.some((v) => v.toLowerCase().includes(aguja));
    }
    default:
      return false;
  }
}

/** Resultado de evaluación con detalle por condición (para live y dry-run). */
export interface EvaluacionCondiciones {
  aplica: boolean;
  detalle: { campo: string; op: OpCondicion; valor: string; cumple: boolean }[];
}

/**
 * Evalúa TODAS las condiciones (AND lógico). Array vacío = aplica siempre.
 * La misma función alimenta el motor en vivo y el dry-run de /api/automatizacion/test
 * para que ambos veredictos sean idénticos.
 */
export function evaluarCondiciones(
  condiciones: CondicionAutomatizacion[],
  ticket: TicketMotor
): EvaluacionCondiciones {
  const detalle = condiciones.map((c) => ({
    campo: c.campo,
    op: c.op,
    valor: c.valor,
    cumple: evaluarCondicion(c, ticket),
  }));
  return { aplica: detalle.every((d) => d.cumple), detalle };
}

// ---------------------------------------------------------------------------
// Descripción legible de acciones (para el dry-run de la API test)
// ---------------------------------------------------------------------------

/** Texto en español de una acción, resolviendo nombres cuando es posible. */
export async function describirAccion(accion: AccionAutomatizacion, ticket: TicketMotor): Promise<string> {
  switch (accion.tipo) {
    case "prioridad":
      return `Establecer prioridad a ${accion.valor}`;
    case "estado":
      return `Cambiar estado a ${accion.valor}`;
    case "asignar": {
      const user = await db.user.findUnique({
        where: { id: accion.valor },
        select: { name: true },
      });
      return `Asignar a ${user?.name ?? accion.valor}`;
    }
    case "equipo": {
      const equipo = await db.team.findUnique({
        where: { id: accion.valor },
        select: { name: true },
      });
      return `Asignar al equipo ${equipo?.name ?? accion.valor}`;
    }
    case "asignar_round_robin": {
      if (!accion.valor) return "Asignar round-robin global (sin equipo)";
      const equipo = await db.team.findUnique({
        where: { id: accion.valor },
        select: { name: true },
      });
      return `Asignar round-robin del equipo ${equipo?.name ?? accion.valor}`;
    }
    case "escalar": {
      const prioridad = (PRIORIDADES_TICKET as readonly string[]).includes(accion.valor)
        ? ` y subir prioridad a ${accion.valor}`
        : "";
      return `Escalar el ticket${prioridad}`;
    }
    case "nota_interna": {
      const recorte = accion.valor.length > 80 ? `${accion.valor.slice(0, 77)}...` : accion.valor;
      return `Agregar nota interna: "${recorte}"`;
    }
    case "notificar_rol": {
      try {
        const config = JSON.parse(accion.valor) as { roles?: unknown; mensaje?: unknown };
        const roles = Array.isArray(config.roles)
          ? config.roles.filter((r): r is string => typeof r === "string" && !!r)
          : [];
        if (roles.length === 0) return "Notificar a roles (JSON sin roles válidos)";
        const mensaje = typeof config.mensaje === "string" ? config.mensaje : "";
        const recorte = mensaje.length > 60 ? `${mensaje.slice(0, 57)}...` : mensaje;
        return `Notificar a roles ${roles.join(", ")}: "${recorte}"`;
      } catch {
        return "Notificar a roles (valor JSON inválido)";
      }
    }
    case "pausar_sla":
      return `Pausar SLA (motivo: ${accion.valor})`;
    case "reanudar_sla":
      return "Reanudar SLA";
    default:
      return `Acción desconocida: ${accion.tipo}`;
  }
}

// ---------------------------------------------------------------------------
// Aplicación de acciones
// ---------------------------------------------------------------------------

/** Registro de una acción ejecutada — forma JSON-serializable para el log. */
interface AccionAplicada {
  tipo: string;
  valor: string;
  ok: boolean;
  detalle: string | null;
  error: string | null;
}

/** Crea un TicketEvent de cambio (fromValue/toValue) a nombre del motor. */
async function registrarEvento(
  ticket: TicketMotor,
  type: string,
  fromValue: string | null,
  toValue: string | null,
  ctx?: ContextoEvento
): Promise<void> {
  await db.ticketEvent.create({
    data: {
      ticketId: ticket.id,
      type,
      fromValue,
      toValue,
      byUserId: ctx?.byUserId ?? null,
    },
  });
}

/** Asigna el ticket a un usuario validado (staff activo) y lo notifica. */
async function asignarAUsuario(
  ticket: TicketMotor,
  userId: string,
  ctx: ContextoEvento | undefined,
  motivo: string
): Promise<string> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, active: true },
  });
  if (!user) throw new Error(`El usuario indicado no existe (${userId})`);
  if (!ROLES_STAFF.includes(user.role) || !user.active) {
    throw new Error(`«${user.name}» no es agente/administrador activo`);
  }
  if (ticket.assigneeId === user.id) return `El ticket ya estaba asignado a ${user.name}`;

  await db.ticket.update({ where: { id: ticket.id }, data: { assigneeId: user.id } });
  await registrarEvento(
    ticket,
    "asignacion",
    ticket.assignee?.name ?? ticket.assigneeId ?? null,
    user.name,
    ctx
  );
  ticket.assigneeId = user.id;
  ticket.assignee = { id: user.id, name: user.name };

  await notifyUsers([user.id], {
    type: "ticket_asignado",
    title: `Ticket ${ticket.code} asignado automáticamente`,
    body: `Asignación automática (${motivo}).`,
    link: `tickets:${ticket.code}`,
  });
  return `Asignado a ${user.name} (${motivo})`;
}

/** Aplica una acción al ticket; lanza Error con mensaje en español al fallar. */
async function aplicarAccion(
  accion: AccionAutomatizacion,
  ticket: TicketMotor,
  regla: { id: string; name: string },
  ctx: ContextoEvento | undefined
): Promise<string> {
  switch (accion.tipo) {
    case "prioridad": {
      if (!(PRIORIDADES_TICKET as readonly string[]).includes(accion.valor)) {
        throw new Error(`Prioridad inválida: «${accion.valor}»`);
      }
      if (ticket.priority === accion.valor) return `La prioridad ya era ${accion.valor}`;
      const previa = ticket.priority;
      await db.ticket.update({ where: { id: ticket.id }, data: { priority: accion.valor } });
      await registrarEvento(ticket, "prioridad", previa, accion.valor, ctx);
      ticket.priority = accion.valor;
      return `Prioridad ${previa} → ${accion.valor}`;
    }

    case "estado": {
      if (!(ESTADOS_TICKET as readonly string[]).includes(accion.valor)) {
        throw new Error(`Estado inválido: «${accion.valor}»`);
      }
      if (ticket.status === accion.valor) return `El estado ya era ${accion.valor}`;
      const previo = ticket.status;
      const data: { status: string; resolvedAt?: Date; closedAt?: Date } = { status: accion.valor };
      if (accion.valor === "resuelto" && !ticket.resolvedAt) {
        data.resolvedAt = new Date();
        ticket.resolvedAt = data.resolvedAt;
      }
      if (accion.valor === "cerrado" && !ticket.closedAt) {
        data.closedAt = new Date();
        ticket.closedAt = data.closedAt;
      }
      await db.ticket.update({ where: { id: ticket.id }, data });
      await registrarEvento(ticket, "estado", previo, accion.valor, ctx);
      ticket.status = accion.valor;
      return `Estado ${previo} → ${accion.valor}`;
    }

    case "asignar":
      return asignarAUsuario(ticket, accion.valor, ctx, "regla de automatización");

    case "equipo": {
      if (!accion.valor) throw new Error("Falta el identificador del equipo");
      const equipo = await db.team.findUnique({
        where: { id: accion.valor },
        select: { id: true, name: true },
      });
      if (!equipo) throw new Error(`El equipo indicado no existe (${accion.valor})`);
      if (ticket.teamId === equipo.id) return `Ya pertenecía al equipo ${equipo.name}`;
      const previo = ticket.team?.name ?? ticket.teamId ?? null;
      await db.ticket.update({ where: { id: ticket.id }, data: { teamId: equipo.id } });
      await registrarEvento(ticket, "equipo", previo, equipo.name, ctx);
      ticket.teamId = equipo.id;
      ticket.team = { id: equipo.id, name: equipo.name };
      return `Equipo ${previo ?? "(sin equipo)"} → ${equipo.name}`;
    }

    case "asignar_round_robin": {
      const userId = await pickRoundRobinAssignee(accion.valor || null);
      if (!userId) {
        throw new Error(
          accion.valor
            ? "No hay agentes/administradores activos en el equipo indicado (round-robin)"
            : "No hay agentes/administradores activos para el round-robin global"
        );
      }
      return asignarAUsuario(ticket, userId, ctx, "round-robin");
    }

    case "escalar": {
      const previa = ticket.priority;
      const destino = (PRIORIDADES_TICKET as readonly string[]).includes(accion.valor)
        ? accion.valor
        : previa; // valor inválido/vacío: conserva la prioridad actual
      await db.ticket.update({
        where: { id: ticket.id },
        data: { escalated: true, escalatedAt: new Date(), priority: destino },
      });
      await registrarEvento(ticket, "escalamiento", previa, destino, ctx);
      ticket.escalated = true;
      ticket.escalatedAt = new Date();
      ticket.priority = destino;

      const payload = {
        type: "ticket_escalado" as const,
        title: `Ticket ${ticket.code} escalado`,
        body: `Escalado por la regla «${regla.name}»${
          destino !== previa ? `; prioridad ${previa} → ${destino}` : ""
        }`,
        link: `tickets:${ticket.code}`,
      };
      await notifyUsers([ticket.assigneeId], payload);
      await notifyRoles(["admin"], payload);
      return `Ticket escalado${destino !== previa ? ` (prioridad ${previa} → ${destino})` : ""}`;
    }

    case "nota_interna": {
      const cuerpo = accion.valor.slice(0, 1000);
      await db.ticketComment.create({
        data: {
          ticketId: ticket.id,
          authorId: null,
          body: cuerpo,
          isInternal: true,
          isSystem: true,
        },
      });
      await registrarEvento(ticket, "automatizacion", "regla", regla.name, ctx);
      return `Nota interna agregada (${cuerpo.length} caracteres)`;
    }

    case "notificar_rol": {
      let config: { roles?: unknown; mensaje?: unknown };
      try {
        config = JSON.parse(accion.valor) as { roles?: unknown; mensaje?: unknown };
      } catch {
        throw new Error("El valor de la acción no es un JSON válido { roles, mensaje }");
      }
      const roles = Array.isArray(config.roles)
        ? config.roles.filter((r): r is string => typeof r === "string" && !!r)
        : [];
      if (roles.length === 0) throw new Error("El JSON de la acción no incluye roles válidos");
      const mensaje = typeof config.mensaje === "string" ? config.mensaje : "";
      await notifyRoles(roles, {
        type: "sistema",
        title: `Automatización: ${regla.name}`,
        body: mensaje,
        link: `tickets:${ticket.code}`,
      });
      return `Notificación enviada a roles: ${roles.join(", ")}`;
    }

    case "pausar_sla": {
      // Misma lógica de negocio que la pausa manual (RF-165), sin lanzar:
      // los casos que no aplican se describen como omitidos en el log.
      if (
        ticket.status === "resuelto" ||
        ticket.status === "cerrado" ||
        ticket.status === "cancelado"
      ) {
        return "Omitida: el ticket está resuelto/cerrado/cancelado";
      }
      const activa = await db.slaPause.findFirst({
        where: { ticketId: ticket.id, endedAt: null },
        select: { id: true },
      });
      if (activa) return "Omitida: el SLA ya está en pausa";
      if (!ticket.slaDueAt) return "Omitida: el ticket no tiene SLA";
      const motivo = accion.valor.trim().slice(0, 200) || "Pausa automática";
      await db.slaPause.create({ data: { ticketId: ticket.id, motivo } });
      await registrarEvento(ticket, "pausa_sla", "activo", motivo, ctx);
      return `SLA pausado: ${motivo}`;
    }

    case "reanudar_sla": {
      const activa = await db.slaPause.findFirst({
        where: { ticketId: ticket.id, endedAt: null },
      });
      if (!activa) return "Omitida: el SLA no está en pausa";
      const endedAt = new Date();
      // Mínimo 1 minuto: redondeo hacia arriba para no regalar SLA en fracciones
      const pausedMin = Math.max(
        1,
        Math.ceil((endedAt.getTime() - activa.startedAt.getTime()) / 60000)
      );
      await db.slaPause.update({ where: { id: activa.id }, data: { endedAt } });
      if (ticket.slaDueAt) {
        const nuevaFecha = new Date(ticket.slaDueAt.getTime() + pausedMin * 60000);
        await db.ticket.update({
          where: { id: ticket.id },
          data: { slaDueAt: nuevaFecha, slaPausedMinutes: { increment: pausedMin } },
        });
        ticket.slaDueAt = nuevaFecha;
        ticket.slaPausedMinutes += pausedMin;
      }
      await registrarEvento(ticket, "reanudar_sla", "pausado", `+${pausedMin}m`, ctx);
      return `SLA reanudado (+${pausedMin}m)`;
    }

    default:
      throw new Error(`Tipo de acción no soportado: ${accion.tipo}`);
  }
}

// ---------------------------------------------------------------------------
// Validación semántica de acciones (compartida por POST/PATCH de la API)
// ---------------------------------------------------------------------------

/**
 * Valida que los VALORES de las acciones sean aplicables (referencias a
 * usuarios/equipos existentes, enums de ticket, JSON bien formado). Devuelve
 * un mensaje de error en español o null si todo es válido. Solo lectura de BD:
 * la usan las rutas de administración ANTES de persistir la regla, para no
 * guardar reglas que fallarían en cada ejecución.
 *
 * «escalar» NO se valida como prioridad: el contrato del motor conserva la
 * prioridad actual cuando el valor no es un enum válido (RF-134).
 */
export async function validarSemanticamente(
  acciones: AccionAutomatizacion[]
): Promise<string | null> {
  for (const accion of acciones) {
    switch (accion.tipo) {
      case "prioridad":
        if (!(PRIORIDADES_TICKET as readonly string[]).includes(accion.valor)) {
          return `Prioridad inválida «${accion.valor}». Valores permitidos: ${PRIORIDADES_TICKET.join(", ")}`;
        }
        break;

      case "estado":
        if (!(ESTADOS_TICKET as readonly string[]).includes(accion.valor)) {
          return `Estado inválido «${accion.valor}». Valores permitidos: ${ESTADOS_TICKET.join(", ")}`;
        }
        break;

      case "asignar": {
        const user = await db.user.findUnique({
          where: { id: accion.valor },
          select: { name: true, role: true, active: true },
        });
        if (!user) {
          return `La acción de asignación referencia un usuario que no existe (${accion.valor})`;
        }
        if (!ROLES_STAFF.includes(user.role) || !user.active) {
          return `«${user.name}» no es agente/administrador activo y no puede recibir asignaciones`;
        }
        break;
      }

      case "equipo":
      case "asignar_round_robin": {
        // round-robin con valor vacío = pool global (válido, sin equipo)
        if (accion.tipo === "asignar_round_robin" && !accion.valor.trim()) break;
        const equipo = await db.team.findUnique({
          where: { id: accion.valor },
          select: { name: true },
        });
        if (!equipo) {
          return `La acción «${accion.tipo}» referencia un equipo que no existe (${accion.valor})`;
        }
        break;
      }

      case "notificar_rol": {
        try {
          const config = JSON.parse(accion.valor) as { roles?: unknown };
          const roles = Array.isArray(config.roles)
            ? config.roles.filter((r): r is string => typeof r === "string" && !!r)
            : [];
          if (roles.length === 0) {
            return "La acción «notificar_rol» necesita un JSON { roles: [\"admin\"], mensaje } con al menos un rol";
          }
        } catch {
          return "El valor de la acción «notificar_rol» no es un JSON válido { roles, mensaje }";
        }
        break;
      }

      case "pausar_sla": {
        // (RF-172) el zod de la API permite hasta 1000: aquí se exige el
        // contrato real del motivo (no vacío, ≤200).
        const motivo = accion.valor.trim();
        if (!motivo) {
          return "La acción «pausar_sla» debe indicar el motivo de la pausa (valor)";
        }
        if (motivo.length > 200) {
          return "El motivo de la pausa no puede superar los 200 caracteres";
        }
        break;
      }

      case "reanudar_sla":
        // (RF-172) no requiere valor: siempre válida.
        break;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Punto de entrada del motor
// ---------------------------------------------------------------------------

/**
 * Emite un evento de ticket: evalúa las reglas de automatización habilitadas
 * para ese trigger y, al final, dispara los webhooks salientes SIEMPRE
 * (independiente de si hubo reglas o si alguna falló). NUNCA lanza.
 */
export async function emitTicketEvent(
  evento: EventoTicket,
  ticketId: string,
  ctx?: ContextoEvento
): Promise<void> {
  // ---- Fase 1: reglas de automatización ----
  try {
    const ticket = await db.ticket.findUnique({ where: { id: ticketId }, include: includeMotor });
    if (!ticket) return;

    const reglas = await db.automationRule.findMany({
      where: { enabled: true, trigger: evento },
      orderBy: [{ orden: "asc" }, { createdAt: "asc" }],
    });

    for (const regla of reglas) {
      const inicio = Date.now();
      const condiciones = parseCondiciones(regla.conditions);
      const acciones = parseAcciones(regla.actions);

      const evaluacion = evaluarCondiciones(condiciones, ticket);
      if (!evaluacion.aplica) continue;

      // Ejecuta las acciones EN ORDEN; un fallo NO aborta las demás.
      const aplicadas: AccionAplicada[] = [];
      const errores: string[] = [];
      for (const accion of acciones) {
        try {
          const detalle = await aplicarAccion(accion, ticket, regla, ctx);
          aplicadas.push({ tipo: accion.tipo, valor: accion.valor, ok: true, detalle, error: null });
        } catch (err) {
          const mensaje = err instanceof Error ? err.message : String(err);
          errores.push(`${accion.tipo}: ${mensaje}`);
          aplicadas.push({ tipo: accion.tipo, valor: accion.valor, ok: false, detalle: null, error: mensaje });
        }
      }

      // Bitácora de ejecución (éxito o error) — nunca rompe el flujo.
      try {
        await db.automationLog.create({
          data: {
            ruleId: regla.id,
            ruleName: regla.name,
            evento,
            ticketCode: ticket.code,
            ticketId: ticket.id,
            // Prisma.InputJsonValue no admite null en valores anidados: se
            // serializa tal cual (los null internos son válidos en el JSON real).
            accionesAplicadas: aplicadas as unknown as Prisma.InputJsonValue,
            ok: errores.length === 0,
            error: errores.length > 0 ? errores.join(" | ") : null,
            duracionMs: Date.now() - inicio,
          },
        });
      } catch (err) {
        console.error("[automatizacion] no se pudo registrar el log:", err);
      }

      // Contador de ejecuciones — la regla pudo borrarse a mitad: try/catch.
      try {
        await db.automationRule.update({
          where: { id: regla.id },
          data: { runCount: { increment: 1 }, lastRunAt: new Date() },
        });
      } catch {
        // regla eliminada durante la ejecución: el log ya quedó registrado
      }
    }
  } catch (err) {
    console.error("[automatizacion]", err);
  }

  // ---- Fase 2: webhooks salientes (SIEMPRE, con o sin reglas) ----
  try {
    const eventoWebhook: EventoWebhook = mapEventoWebhook(evento);
    await dispatchWebhooks(eventoWebhook, ticketId);
  } catch (err) {
    console.error("[automatizacion] webhooks:", err);
  }
}
