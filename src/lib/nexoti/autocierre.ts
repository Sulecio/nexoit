// Nexo TI — Auto-cierre C4 + recordatorios (v5.1, RF-205)
//
// Extensión del barrido periódico de la mesa (sweepSla, helpdesk.ts):
//   1. Tickets `resuelto` con resolvedAt + N días → aviso 24 h antes y cierre
//      automático (status "cerrado" + closedAt) con comentario/evento de
//      sistema y notificación al solicitante.
//   2. Tickets `pendiente_usuario` sin actividad (max(lastMessageAt,
//      updatedAt)) > M días → notificación recordatorio al solicitante.
//
// Configuración (tabla Setting, patrón del repo con default en código):
//   - `autoCloseDays`        default 7 · 0 = desactivado.
//   - `pendingReminderDays`  default 3 · 0 = desactivado.
//
// IDEMPOTENCIA (nunca re-notificar lo mismo):
//   - Aviso: marker TicketEvent type "autocierre_aviso" (el MISMO tipo que el
//     auto-cierre v4.6 por actividad): quien avise primero marca y el otro lo
//     respeta — los dos sistemas conviven sin duplicar avisos.
//   - Cierre: UPDATE atómico con guardia `status: "resuelto"` (updateMany):
//     si el auto-cierre v4.6 o un agente cerró antes, count=0 y se omite.
//   - Recordatorio: solo si NO existe un evento "recordatorio_pendiente"
//     POSTERIOR a la última actividad del ticket (cada racha de inactividad
//     genera a lo sumo UN recordatorio).
import { db } from "@/lib/db";
import { notifyUsers } from "@/lib/nexoti/notify";

const MS_DIA = 86_400_000;

/** Tope de tickets por sub-paso y corrida (evita ráfagas largas, patrón jobs.ts). */
const TOPE_POR_CORRIDA = 200;

// (v5.1, RF-205) claves de Setting — nombres EXACTOS pedidos por el spec.
export const SETTING_AUTO_CLOSE_DAYS = "autoCloseDays";
export const SETTING_PENDING_REMINDER_DAYS = "pendingReminderDays";
export const AUTO_CLOSE_DAYS_DEFAULT = 7;
export const PENDING_REMINDER_DAYS_DEFAULT = 3;

export interface AutoCloseC4Result {
  /** Avisos de "se cerrará en <24 h" emitidos (idempotentes). */
  avisos: number;
  /** Tickets resueltos cerrados automáticamente. */
  cerrados: number;
  /** Recordatorios a solicitantes con ticket pendiente_usuario inactivo. */
  recordatorios: number;
  /** Configuración efectiva aplicada en la corrida (transparencia). */
  config: { autoCloseDays: number; pendingReminderDays: number };
}

/**
 * Lee un Setting numérico entero ≥ 0. Acepta "0" como valor VÁLIDO (0 =
 * desactivado); vacío/corrupto/fuera de rango → default. Nunca lanza.
 */
function leerEnteroSetting(raw: string | null | undefined, defecto: number): number {
  if (raw == null) return defecto;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < 0) return defecto;
  return Math.floor(n);
}

/**
 * Auto-cierre C4 + recordatorios. NUNCA lanza hacia arriba: cada ticket se
 * procesa en su propio try/catch y un fallo individual queda en consola sin
 * frenar el barrido (mismo criterio que pasoAutocierre de jobs.ts).
 */
export async function sweepAutoCloseC4(hoy: Date = new Date()): Promise<AutoCloseC4Result> {
  const [closeRow, remindRow] = await Promise.all([
    db.setting.findUnique({ where: { key: SETTING_AUTO_CLOSE_DAYS } }),
    db.setting.findUnique({ where: { key: SETTING_PENDING_REMINDER_DAYS } }),
  ]);
  const autoCloseDays = leerEnteroSetting(closeRow?.value, AUTO_CLOSE_DAYS_DEFAULT);
  const reminderDays = leerEnteroSetting(remindRow?.value, PENDING_REMINDER_DAYS_DEFAULT);

  let avisos = 0;
  let cerrados = 0;
  let recordatorios = 0;

  // ---- Recordatorios: pendiente_usuario sin actividad > reminderDays ----
  if (reminderDays > 0) {
    const corte = new Date(hoy.getTime() - reminderDays * MS_DIA);
    // La actividad siempre es >= updatedAt, así que updatedAt < corte es un
    // superconjunto; se re-clasifica en memoria (mismo truco que jobs.ts).
    const pendientes = await db.ticket.findMany({
      where: { status: "pendiente_usuario", updatedAt: { lt: corte } },
      orderBy: { updatedAt: "asc" },
      take: TOPE_POR_CORRIDA,
      select: { id: true, code: true, title: true, requesterId: true, lastMessageAt: true, updatedAt: true },
    });

    for (const t of pendientes) {
      if (recordatorios >= TOPE_POR_CORRIDA) break;
      const actividad = Math.max(t.lastMessageAt?.getTime() ?? 0, t.updatedAt.getTime());
      if (actividad >= corte.getTime()) continue;
      try {
        // Idempotencia: un recordatorio por racha de inactividad — si ya hay
        // uno POSTERIOR a la última actividad, no se repite.
        const yaRecordado = await db.ticketEvent.findFirst({
          where: { ticketId: t.id, type: "recordatorio_pendiente", createdAt: { gt: new Date(actividad) } },
          select: { id: true },
        });
        if (yaRecordado) continue;

        await db.ticketEvent.create({
          data: {
            ticketId: t.id,
            type: "recordatorio_pendiente",
            toValue: `Recordatorio: sin respuesta del solicitante por ${reminderDays} día(s)`,
          },
        });
        await notifyUsers([t.requesterId], {
          type: "sistema",
          title: `${t.code} espera tu respuesta`,
          body: `El ticket «${t.title}» está esperando tu respuesta desde hace más de ${reminderDays} día(s). ` +
            "Responde o confírmanos si ya está resuelto para poder continuar.",
          link: `tickets:${t.code}`,
        });
        recordatorios += 1;
      } catch (e) {
        console.error(`[autocierre C4] recordatorio ${t.code}:`, e);
      }
    }
  }

  // ---- Auto-cierre: resuelto con resolvedAt + autoCloseDays ----
  if (autoCloseDays > 0) {
    const corte = new Date(hoy.getTime() - autoCloseDays * MS_DIA);
    const ventanaAviso = new Date(corte.getTime() + MS_DIA); // corte + 24 h

    // Candidatos: ya dentro de la ventana de aviso (resolvedAt <= corte+24 h).
    const resueltos = await db.ticket.findMany({
      where: { status: "resuelto", resolvedAt: { lte: ventanaAviso } },
      orderBy: { resolvedAt: "asc" },
      take: TOPE_POR_CORRIDA,
      select: { id: true, code: true, title: true, requesterId: true, resolvedAt: true },
    });

    for (const t of resueltos) {
      if (!t.resolvedAt) continue;
      try {
        if (t.resolvedAt.getTime() <= corte.getTime()) {
          // ---- Cierre definitivo (resolvedAt + N días cumplidos) ----
          // Guardia atómica: solo cierra si SIGUE resuelto (evita doble cierre
          // contra el auto-cierre v4.6, una re-apertura o cierre manual).
          const r = await db.ticket.updateMany({
            where: { id: t.id, status: "resuelto" },
            data: { status: "cerrado", closedAt: hoy },
          });
          if (r.count === 0) continue;

          // Patrón de acciones automáticas del repo (jobs.ts): comentario de
          // sistema + evento de historial + notificación in-app.
          await db.ticketComment.create({
            data: {
              ticketId: t.id,
              authorId: null,
              body: `Cerrado automáticamente ${autoCloseDays} día(s) después de resuelto, sin objeción del solicitante (auto-cierre C4 · configuración autoCloseDays).`,
              isInternal: false,
              isSystem: true,
            },
          });
          await db.ticketEvent.create({
            data: { ticketId: t.id, type: "autocierre_c4", fromValue: "resuelto", toValue: "cerrado" },
          });
          await notifyUsers([t.requesterId], {
            type: "ticket_resuelto",
            title: `${t.code} fue cerrado automáticamente`,
            body: `El ticket resuelto se cerró automáticamente ${autoCloseDays} día(s) después de su resolución. ` +
              "Si el problema reaparece, abre un ticket nuevo.",
            link: `tickets:${t.code}`,
          });
          cerrados += 1;
        } else {
          // ---- Aviso previo: se cerrará dentro de las próximas 24 h ----
          // Marker COMPARTIDO con el auto-cierre v4.6 ("autocierre_aviso"):
          // el primero que avise marca el evento y el otro sistema lo respeta.
          const yaAvisado = await db.ticketEvent.findFirst({
            where: { ticketId: t.id, type: "autocierre_aviso" },
            select: { id: true },
          });
          if (yaAvisado) continue;

          await db.ticketEvent.create({
            data: {
              ticketId: t.id,
              type: "autocierre_aviso",
              toValue: "Se cerrará automáticamente en menos de 24 horas por auto-cierre C4",
            },
          });
          await notifyUsers([t.requesterId], {
            type: "sistema",
            title: `${t.code} se cerrará pronto automáticamente`,
            body: `El ticket «${t.title}» está resuelto y se cerrará automáticamente en menos de 24 horas. ` +
              "Si consideras que no está resuelto, responde el ticket para pausar el cierre.",
            link: `tickets:${t.code}`,
          });
          avisos += 1;
        }
      } catch (e) {
        console.error(`[autocierre C4] cierre ${t.code}:`, e);
      }
    }
  }

  return { avisos, cerrados, recordatorios, config: { autoCloseDays, pendingReminderDays: reminderDays } };
}
