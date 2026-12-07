/**
 * Nexo TI — Motor de acciones en lote (v4.6.0 · RF-135)
 *
 * Repertorio compartido entre /api/tickets/bulk (ejecución) y /api/macros
 * (persistencia): define qué es una acción de lote, cómo se valida y cómo se
 * aplica sobre un ticket dejando rastro en el historial (TicketEvent).
 *
 * Reglas del repertorio (estilo osTicket):
 *  - prioridad      → enum critica|alta|media|baja
 *  - estado         → enum abierto|…|cancelado (+resolvedAt/closedAt derivados)
 *  - asignar        → userId de personal TI activo (notifica al asignado)
 *  - equipo         → teamId existente
 *  - nota_interna   → comentario interno de sistema (≤1000 caracteres)
 *
 * Una acción que falla NO aborta las demás: los errores se acumulan y se
 * devuelven para que la ruta los reporte por ticket (parcialidad tolerada).
 */
import { z } from "zod";
import { db } from "@/lib/db";
import { notifyUsers } from "@/lib/nexoti/notify";

// ---- Vocabulario del lote (espejo de los enums del modelo Ticket) ----

export const LOTE_ESTADOS = [
  "abierto",
  "en_progreso",
  "pendiente_usuario",
  "resuelto",
  "cerrado",
  "cancelado",
] as const;

export const LOTE_PRIORIDADES = ["critica", "alta", "media", "baja"] as const;

export const LOTE_TIPOS = [
  "prioridad",
  "estado",
  "asignar",
  "equipo",
  "nota_interna",
] as const;

// ---- Contrato de datos ----

export interface AccionLote {
  tipo: "prioridad" | "estado" | "asignar" | "equipo" | "nota_interna";
  valor: string;
}

/** Esquema zod de UNA acción (compartido por bulk y macros). */
export const accionLoteSchema = z.object({
  tipo: z.enum(LOTE_TIPOS, { error: "Tipo de acción inválido" }),
  valor: z
    .string()
    .min(1, "El valor de la acción no puede estar vacío")
    .max(1000, "El valor de la acción no puede exceder 1000 caracteres"),
});

/** Esquema zod del repertorio completo (1 a 5 acciones por lote). */
export const accionesLoteSchema = z
  .array(accionLoteSchema)
  .min(1, "El lote requiere al menos una acción")
  .max(5, "El lote admite máximo 5 acciones");

/** Contexto de ejecución: quién aplica y desde dónde (macro o manual). */
export interface ContextoLote {
  byUserId: string;
  byName: string;
  origen: string;
}

/**
 * Valida SEMÁNTICAMENTE un repertorio antes de guardarlo como macro o de
 * aceptarlo en línea: enums correctos, agente staff activo y equipo existente.
 * Devuelve el primer error legible o null si todo está en orden.
 */
export async function validarAccionesLote(acciones: AccionLote[]): Promise<string | null> {
  for (const accion of acciones) {
    switch (accion.tipo) {
      case "prioridad":
        if (!(LOTE_PRIORIDADES as readonly string[]).includes(accion.valor)) {
          return `Prioridad inválida: ${accion.valor}`;
        }
        break;
      case "estado":
        if (!(LOTE_ESTADOS as readonly string[]).includes(accion.valor)) {
          return `Estado inválido: ${accion.valor}`;
        }
        break;
      case "asignar": {
        const usuario = await db.user.findUnique({
          where: { id: accion.valor },
          select: { name: true, role: true, active: true },
        });
        if (!usuario) return "La acción «asignar» apunta a un usuario que no existe";
        if (usuario.role !== "admin" && usuario.role !== "agente") {
          return `El usuario ${usuario.name} no es personal TI (admin o agente)`;
        }
        if (!usuario.active) {
          return `El usuario ${usuario.name} está inactivo`;
        }
        break;
      }
      case "equipo": {
        const equipo = await db.team.findUnique({
          where: { id: accion.valor },
          select: { id: true },
        });
        if (!equipo) return "La acción «equipo» apunta a un equipo que no existe";
        break;
      }
      case "nota_interna":
        if (accion.valor.length > 1000) {
          return "La nota interna no puede exceder 1000 caracteres";
        }
        break;
    }
  }
  return null;
}

/**
 * Resumen corto del repertorio para eventos de historial y confirmaciones:
 * "prioridad=alta; estado=resuelto". La nota se trunca para mantenerlo breve.
 */
export function resumenAcciones(acciones: AccionLote[]): string {
  return acciones
    .map((a) => `${a.tipo}=${a.tipo === "nota_interna" ? a.valor.slice(0, 40) : a.valor}`)
    .join("; ");
}

/**
 * Aplica un repertorio de acciones sobre UN ticket. Cada acción es independiente:
 * si una falla (valor inválido, entidad inexistente, error de BD) se acumula en
 * `errores` y se continúa con la siguiente. Los cambios efectivos (valor nuevo
 * distinto al actual) dejan su TicketEvent correspondiente en el historial.
 */
export async function aplicarAccionesLote(
  ticketId: string,
  acciones: AccionLote[],
  ctx: ContextoLote
): Promise<{ ok: boolean; errores: string[] }> {
  const errores: string[] = [];
  const ticket = await db.ticket.findUnique({
    where: { id: ticketId },
    select: {
      id: true,
      code: true,
      status: true,
      priority: true,
      assigneeId: true,
      teamId: true,
      resolvedAt: true,
      closedAt: true,
    },
  });
  if (!ticket) {
    return { ok: false, errores: ["ticket no encontrado"] };
  }

  for (const accion of acciones) {
    try {
      switch (accion.tipo) {
        case "prioridad": {
          if (!(LOTE_PRIORIDADES as readonly string[]).includes(accion.valor)) {
            errores.push(`prioridad inválida: ${accion.valor}`);
            break;
          }
          if (ticket.priority !== accion.valor) {
            await db.ticket.update({
              where: { id: ticket.id },
              data: { priority: accion.valor },
            });
            await db.ticketEvent.create({
              data: {
                ticketId: ticket.id,
                type: "prioridad",
                fromValue: ticket.priority,
                toValue: accion.valor,
                byUserId: ctx.byUserId,
              },
            });
            ticket.priority = accion.valor;
          }
          break;
        }

        case "estado": {
          if (!(LOTE_ESTADOS as readonly string[]).includes(accion.valor)) {
            errores.push(`estado inválido: ${accion.valor}`);
            break;
          }
          if (ticket.status !== accion.valor) {
            const data: { status: string; resolvedAt?: Date; closedAt?: Date } = {
              status: accion.valor,
            };
            // Ciclo de vida: la primera resolución/cierre sella la fecha; las
            // reaperturas no la borran (mismo criterio que PATCH /api/tickets/[id]).
            if (accion.valor === "resuelto" && !ticket.resolvedAt) {
              data.resolvedAt = new Date();
            }
            if (accion.valor === "cerrado" && !ticket.closedAt) {
              data.closedAt = new Date();
            }
            await db.ticket.update({ where: { id: ticket.id }, data });
            await db.ticketEvent.create({
              data: {
                ticketId: ticket.id,
                type: "estado",
                fromValue: ticket.status,
                toValue: accion.valor,
                byUserId: ctx.byUserId,
              },
            });
            ticket.status = accion.valor;
          }
          break;
        }

        case "asignar": {
          const usuario = await db.user.findUnique({
            where: { id: accion.valor },
            select: { id: true, name: true, role: true, active: true },
          });
          if (!usuario) {
            errores.push("usuario no encontrado");
            break;
          }
          if (usuario.role !== "admin" && usuario.role !== "agente") {
            errores.push(`el usuario ${usuario.name} no es personal TI`);
            break;
          }
          if (!usuario.active) {
            errores.push(`el usuario ${usuario.name} está inactivo`);
            break;
          }
          if (ticket.assigneeId !== usuario.id) {
            const anterior = ticket.assigneeId
              ? await db.user.findUnique({
                  where: { id: ticket.assigneeId },
                  select: { name: true },
                })
              : null;
            await db.ticket.update({
              where: { id: ticket.id },
              data: { assigneeId: usuario.id },
            });
            // Patrón del proyecto: la asignación se historiza con NOMBRES.
            await db.ticketEvent.create({
              data: {
                ticketId: ticket.id,
                type: "asignacion",
                fromValue: anterior?.name ?? null,
                toValue: usuario.name,
                byUserId: ctx.byUserId,
              },
            });
            await notifyUsers([usuario.id], {
              type: "ticket_asignado",
              title: `Ticket ${ticket.code} asignado (${ctx.origen})`,
              link: `tickets:${ticket.code}`,
            });
            ticket.assigneeId = usuario.id;
          }
          break;
        }

        case "equipo": {
          const equipo = await db.team.findUnique({
            where: { id: accion.valor },
            select: { id: true, name: true },
          });
          if (!equipo) {
            errores.push("equipo no encontrado");
            break;
          }
          if (ticket.teamId !== equipo.id) {
            const anterior = ticket.teamId
              ? await db.team.findUnique({
                  where: { id: ticket.teamId },
                  select: { name: true },
                })
              : null;
            await db.ticket.update({
              where: { id: ticket.id },
              data: { teamId: equipo.id },
            });
            await db.ticketEvent.create({
              data: {
                ticketId: ticket.id,
                type: "equipo",
                fromValue: anterior?.name ?? null,
                toValue: equipo.name,
                byUserId: ctx.byUserId,
              },
            });
            ticket.teamId = equipo.id;
          }
          break;
        }

        case "nota_interna": {
          if (accion.valor.length > 1000) {
            errores.push("la nota interna excede 1000 caracteres");
            break;
          }
          await db.ticketComment.create({
            data: {
              ticketId: ticket.id,
              authorId: ctx.byUserId,
              body: accion.valor,
              isInternal: true,
              isSystem: true,
            },
          });
          await db.ticketEvent.create({
            data: {
              ticketId: ticket.id,
              type: "lote",
              fromValue: "nota",
              byUserId: ctx.byUserId,
            },
          });
          break;
        }
      }
    } catch (err) {
      // Una acción con error de BD no aborta el resto del repertorio.
      errores.push(
        `error al aplicar ${accion.tipo}: ${err instanceof Error ? err.message : "error interno"}`
      );
    }
  }

  return { ok: errores.length === 0, errores };
}
