// Nexo TI — Trabajos programados de la plataforma (v4.6.0 · RF-142)
//
// Un único orquestador con los seis mantenimientos periódicos de la mesa:
//   1. SLA: barrido de vencidos y escalamiento (sweepSla, helpdesk.ts).
//   2. Auto-cierre: tickets resueltos sin actividad se cierran tras N días,
//      con aviso previo in-app configurable (osTicket "auto-close").
//   3. Recurrencias: cada plantilla activa vencida genera un ticket nuevo.
//   4. Reportes programados: genera y envía por correo (RF-139).
//   5. Webhooks: reintenta entregas pendientes con backoff (RF-137).
//   6. Inventario: alertas de activos — garantía/arrendamiento por vencer,
//      inventario desactualizado (sweepAssets, inventario.ts, v5.1 RF-191).
//
// Cada paso vive en su propio try/catch: un paso roto se reporta en
// `errores` (prefijo legible) y NO frena los demás. Lo llama POST /api/jobs/run
// (sesión staff, token de API con alcance jobs:run o token de servicio).
import { db } from "@/lib/db";
import { nextCode } from "@/lib/nexoti/server";
import { sweepSla } from "@/lib/nexoti/helpdesk";
import { sweepAssets } from "@/lib/nexoti/inventario";
import { notifyUsers, notifyRequesterUser } from "@/lib/nexoti/notify";
import { deliverPendingWebhooks } from "@/lib/nexoti/webhooks";
import { generarYEnviarReporte } from "@/lib/nexoti/reportes";

const MS_DIA = 86_400_000;

/** Tope de tickets procesados por sub-paso del auto-cierre. */
const TOPE_AUTOCIERRE = 200;
/** Tope de recurrencias y reportes por corrida (evita ráfagas largas). */
const TOPE_RECURRENCIAS = 50;
const TOPE_REPORTES = 20;

export interface JobsResult {
  sla: { revisados: number; vencidos: number; escalados: number };
  autocierre: { cerrados: number; avisados: number };
  recurrencias: { creados: number };
  reportes: { enviados: number };
  webhooks: { reintentados: number; entregados: number; fallidos: number };
  /** (v5.1, RF-191) Alertas de activos generadas por el barrido (deduplicadas). */
  inventario: { garantias: number; arrendamientos: number; inventario: number; alertas: number };
  errores: string[];
}

/** Frecuencias soportadas por recurrencias (5) y reportes programados (3). */
export type Frecuencia =
  | "diaria"
  | "semanal"
  | "quincenal"
  | "mensual"
  | "trimestral"
  | "anual";

/** Frecuencias de los reportes programados. */
export type FrecuenciaReporte = "diaria" | "semanal" | "mensual";

/** Mensaje de error legible (prefijo del paso + causa). */
function mensaje(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------- Aritmética de calendario ----------

/** Suma meses preservando el fin de mes (31 ene + 1 mes = 28/29 feb, no 3 mar). */
function sumaMeses(desde: Date, meses: number): Date {
  const resultado = new Date(desde);
  const dia = resultado.getDate();
  resultado.setMonth(resultado.getMonth() + meses);
  if (resultado.getDate() !== dia) {
    // el día se desbordó al mes siguiente: clamp al último día del mes destino
    resultado.setDate(0);
  }
  return resultado;
}

/**
 * Avanza UN periodo de la frecuencia desde la fecha dada.
 * Frecuencia desconocida → +1 día (conservador: el trabajo vuelve a sondear).
 */
export function avanzaFrecuencia(frecuencia: string, desde: Date): Date {
  switch (frecuencia) {
    case "diaria": {
      const r = new Date(desde);
      r.setDate(r.getDate() + 1);
      return r;
    }
    case "semanal": {
      const r = new Date(desde);
      r.setDate(r.getDate() + 7);
      return r;
    }
    case "quincenal": {
      const r = new Date(desde);
      r.setDate(r.getDate() + 15);
      return r;
    }
    case "mensual":
      return sumaMeses(desde, 1);
    case "trimestral":
      return sumaMeses(desde, 3);
    case "anual":
      return sumaMeses(desde, 12);
    default: {
      const r = new Date(desde);
      r.setDate(r.getDate() + 1);
      return r;
    }
  }
}

/**
 * Próxima programación de un reporte (POST/PATCH de /api/reportes-programados):
 * la próxima ocurrencia de `hora` (hoy si aún no llega, si no mañana) ajustada
 * por la frecuencia (semanal +7 d, mensual +1 mes con tope de fin de mes).
 */
export function proximoEnvio(
  hora: number,
  frecuencia: FrecuenciaReporte,
  desde: Date = new Date()
): Date {
  const base = new Date(desde);
  base.setHours(hora, 0, 0, 0);
  if (base.getTime() <= desde.getTime()) {
    base.setDate(base.getDate() + 1); // la hora de hoy ya pasó → mañana
  }
  if (frecuencia === "semanal") {
    base.setDate(base.getDate() + 7);
    return base;
  }
  if (frecuencia === "mensual") {
    return sumaMeses(base, 1);
  }
  return base; // diaria: la próxima ocurrencia tal cual
}

/**
 * Reprogramación tras un envío (trabajo programado): ancla en la ocurrencia
 * de HOY a la `hora` y avanza un periodo completo. Así la cadencia no deriva
 * (un semanal que corre el lunes a las 08:00:30 queda para el PRÓXIMO lunes
 * 08:00, no para el martes) y un envío de recuperación no se duplica el mismo
 * día (la ocurrencia de hoy ya fue cubierta por el envío tardío).
 */
function siguienteEnvio(hora: number, frecuencia: FrecuenciaReporte, desde: Date): Date {
  const ancla = new Date(desde);
  ancla.setHours(hora, 0, 0, 0);
  return avanzaFrecuencia(frecuencia, ancla);
}

// ---------- Paso 2: auto-cierre por inactividad ----------

/**
 * Tickets "resueltos" cuya última actividad (max(lastMessageAt, updatedAt))
 * es anterior al corte se cierran; los que están a punto (ventana de aviso)
 * reciben una notificación in-app una sola vez (TicketEvent autocierre_aviso).
 * Configuración en Setting: autoclose_enabled / autoclose_days / autoclose_aviso_dias.
 */
async function pasoAutocierre(errores: string[]): Promise<{ cerrados: number; avisados: number }> {
  const [enabledRow, daysRow, avisoRow] = await Promise.all([
    db.setting.findUnique({ where: { key: "autoclose_enabled" } }),
    db.setting.findUnique({ where: { key: "autoclose_days" } }),
    db.setting.findUnique({ where: { key: "autoclose_aviso_dias" } }),
  ]);
  // Default activo (coincide con el valor por defecto que muestra GET /api/settings):
  // solo se desactiva con un "false" explícito del administrador.
  if (enabledRow?.value === "false") return { cerrados: 0, avisados: 0 };

  const days = parseInt(daysRow?.value ?? "", 10) || 7;
  const aviso = parseInt(avisoRow?.value ?? "", 10) || 2;

  const ahora = Date.now();
  const corte = new Date(ahora - days * MS_DIA);
  const corteAviso = new Date(ahora - Math.max(days - aviso, 0) * MS_DIA);

  // La actividad siempre es >= updatedAt, así que updatedAt < corte es un
  // superconjunto de ambos grupos (cierre y aviso); se re-clasifica en memoria.
  const candidatos = await db.ticket.findMany({
    where: { status: "resuelto", updatedAt: { lt: corte } },
    orderBy: { updatedAt: "asc" },
    take: 500,
    select: { id: true, code: true, title: true, requesterId: true, lastMessageAt: true, updatedAt: true },
  });

  const actividadDe = (t: { lastMessageAt: Date | null; updatedAt: Date }): number =>
    Math.max(t.lastMessageAt?.getTime() ?? 0, t.updatedAt.getTime());

  const ordenados = candidatos
    .map((t) => ({ ticket: t, actividad: actividadDe(t) }))
    .sort((a, b) => a.actividad - b.actividad); // los más viejos primero

  let cerrados = 0;
  let avisados = 0;

  // ---- Aviso previo (ventana corteAviso < actividad < corte, sin aviso ya dado) ----
  for (const { ticket, actividad } of ordenados) {
    if (avisados >= TOPE_AUTOCIERRE) break;
    if (actividad >= corte.getTime() || actividad <= corteAviso.getTime()) continue;
    try {
      const yaAvisado = await db.ticketEvent.findFirst({
        where: { ticketId: ticket.id, type: "autocierre_aviso" },
        select: { id: true },
      });
      if (yaAvisado) continue;

      await db.ticketEvent.create({
        data: {
          ticketId: ticket.id,
          type: "autocierre_aviso",
          toValue: `Se cerrará automáticamente en ${aviso} día(s) por inactividad`,
        },
      });
      // Aviso SOLO in-app (sin correo externo), si el solicitante tiene cuenta.
      await notifyRequesterUser(ticket.requesterId, {
        type: "sistema",
        title: `${ticket.code} se cerrará pronto por inactividad`,
        body: `El ticket «${ticket.title}» está resuelto y sin actividad. Se cerrará automáticamente en ${aviso} día(s).`,
        link: `tickets:${ticket.code}`,
      });
      avisados += 1;
    } catch (e) {
      errores.push(`Auto-cierre aviso ${ticket.code}: ${mensaje(e)}`);
    }
  }

  // ---- Cierre definitivo (actividad < corte) ----
  for (const { ticket, actividad } of ordenados) {
    if (cerrados >= TOPE_AUTOCIERRE) break;
    if (actividad >= corte.getTime()) continue;
    try {
      await db.ticket.update({
        where: { id: ticket.id },
        data: { status: "cerrado", closedAt: new Date() },
      });
      await db.ticketComment.create({
        data: {
          ticketId: ticket.id,
          authorId: null,
          body: "Cerrado automáticamente por inactividad — configuración de mantenimiento",
          isInternal: false,
          isSystem: true,
        },
      });
      await db.ticketEvent.create({
        data: { ticketId: ticket.id, type: "autocierre", fromValue: "resuelto", toValue: "cerrado" },
      });
      await notifyUsers([ticket.requesterId], {
        type: "ticket_resuelto",
        title: `${ticket.code} fue cerrado por inactividad`,
        body: "El ticket resuelto se cerró automáticamente por falta de actividad. Si el problema reaparece, abre un ticket nuevo.",
        link: `tickets:${ticket.code}`,
      });
      cerrados += 1;
    } catch (e) {
      errores.push(`Auto-cierre ${ticket.code}: ${mensaje(e)}`);
    }
  }

  return { cerrados, avisados };
}

// ---------- Paso 3: recurrencias ----------

/**
 * Cada recurrencia activa con nextRunAt vencido genera un ticket (canal
 * "sistema", creationType "recurrente") y se reprograma. Un fallo individual
 * no frena las demás: queda en `errores` y se reintenta en el próximo ciclo
 * con el MISMO nextRunAt (no se reprograma si falló la creación).
 */
async function pasoRecurrencias(
  ahora: Date,
  errores: string[]
): Promise<{ creados: number }> {
  const vencidas = await db.ticketRecurrence.findMany({
    where: { activo: true, nextRunAt: { lte: ahora } },
    orderBy: { nextRunAt: "asc" },
    take: TOPE_RECURRENCIAS,
  });

  let creados = 0;
  for (const r of vencidas) {
    try {
      // Mismo generador de código que POST /api/tickets (TKT-#### secuencial).
      const code = await nextCode("TKT", "ticket");
      const ticket = await db.ticket.create({
        data: {
          code,
          type: r.type,
          category: r.category ?? null,
          title: r.title,
          description: r.description ?? null,
          priority: r.priority,
          status: "abierto",
          requesterId: r.requesterId,
          helpTopicId: r.helpTopicId ?? null,
          siteId: r.siteId ?? null,
          departmentId: r.departmentId ?? null,
          source: "sistema",
          creationType: "recurrente",
          // Simplificación T806: el ticket recurrente nace SIN SLA calculado
          // (null); el agente que lo atiende puede replanificarlo a mano.
          slaDueAt: null,
          lastMessageAt: new Date(),
        },
      });
      await db.ticketEvent.create({
        data: { ticketId: ticket.id, type: "creado", toValue: "abierto" },
      });
      await db.ticketEvent.create({
        data: {
          ticketId: ticket.id,
          type: "recurrencia",
          fromValue: r.lastTicketCode ?? null,
          toValue: code,
        },
      });

      // Reprograma desde la fecha PLANIFICADA (conserva la cadencia); si la
      // recurrencia quedó muy atrasada (gateway caído) avanza en cascada hasta
      // superar `ahora` para no generar un ticket por minuto mientras alcanza.
      let siguiente = avanzaFrecuencia(r.frecuencia, r.nextRunAt);
      let vueltas = 0;
      while (siguiente.getTime() <= ahora.getTime() && vueltas < 500) {
        siguiente = avanzaFrecuencia(r.frecuencia, siguiente);
        vueltas += 1;
      }

      await db.ticketRecurrence.update({
        where: { id: r.id },
        data: { lastRunAt: new Date(), lastTicketCode: code, nextRunAt: siguiente },
      });
      creados += 1;
    } catch (e) {
      errores.push(`Recurrencia «${r.title}»: ${mensaje(e)}`);
    }
  }
  return { creados };
}

// ---------- Paso 4: reportes programados ----------

async function pasoReportes(errores: string[]): Promise<{ enviados: number }> {
  const pendientes = await db.scheduledReport.findMany({
    where: { enabled: true, nextRunAt: { lte: new Date() } },
    orderBy: { nextRunAt: "asc" },
    take: TOPE_REPORTES,
  });

  let enviados = 0;
  for (const reporte of pendientes) {
    try {
      await generarYEnviarReporte(reporte);
      const frecuencia: FrecuenciaReporte =
        reporte.frecuencia === "semanal" || reporte.frecuencia === "mensual"
          ? reporte.frecuencia
          : "diaria";
      await db.scheduledReport.update({
        where: { id: reporte.id },
        data: {
          lastRunAt: new Date(),
          nextRunAt: siguienteEnvio(reporte.hora, frecuencia, new Date()),
        },
      });
      enviados += 1;
    } catch (e) {
      errores.push(`Reporte «${reporte.name}»: ${mensaje(e)}`);
    }
  }
  return { enviados };
}

// ---------- Orquestador ----------

/**
 * Ejecuta los cinco trabajos programados. NUNCA lanza: cualquier fallo queda
 * reportado en `errores` con prefijo del paso y el resto de pasos continúa.
 */
export async function runScheduledJobs(): Promise<JobsResult> {
  const errores: string[] = [];
  const ahora = new Date();

  // ---- Paso 1: SLA ----
  let sla: JobsResult["sla"] = { revisados: 0, vencidos: 0, escalados: 0 };
  try {
    sla = await sweepSla();
  } catch (e) {
    errores.push(`SLA: ${mensaje(e)}`);
  }

  // ---- Paso 2: auto-cierre por inactividad ----
  let autocierre: JobsResult["autocierre"] = { cerrados: 0, avisados: 0 };
  try {
    autocierre = await pasoAutocierre(errores);
  } catch (e) {
    errores.push(`Auto-cierre: ${mensaje(e)}`);
  }

  // ---- Paso 3: recurrencias ----
  let recurrencias: JobsResult["recurrencias"] = { creados: 0 };
  try {
    recurrencias = await pasoRecurrencias(ahora, errores);
  } catch (e) {
    errores.push(`Recurrencias: ${mensaje(e)}`);
  }

  // ---- Paso 4: reportes programados ----
  let reportes: JobsResult["reportes"] = { enviados: 0 };
  try {
    reportes = await pasoReportes(errores);
  } catch (e) {
    errores.push(`Reportes: ${mensaje(e)}`);
  }

  // ---- Paso 5: reintentos de webhooks ----
  let webhooks: JobsResult["webhooks"] = { reintentados: 0, entregados: 0, fallidos: 0 };
  try {
    webhooks = await deliverPendingWebhooks();
  } catch (e) {
    errores.push(`Webhooks: ${mensaje(e)}`);
  }

  // ---- Paso 6: alertas de inventario (v5.1, RF-191) ----
  let inventario: JobsResult["inventario"] = { garantias: 0, arrendamientos: 0, inventario: 0, alertas: 0 };
  try {
    inventario = await sweepAssets();
  } catch (e) {
    errores.push(`Inventario: ${mensaje(e)}`);
  }

  return { sla, autocierre, recurrencias, reportes, webhooks, inventario, errores };
}
