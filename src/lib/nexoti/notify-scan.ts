// Nexo TI — Motor de alertas de proyecto (v4.3, RF-88 · §9.4 del diseño)
// Escanea los cronogramas calculados (CPM) de los proyectos activos y genera
// notificaciones in-app para la campana del topbar:
//
//   1. «tarea_critica_retrasada» — tarea de la RUTA CRÍTICA con EF < hoy y
//      estado ≠ hecha/cancelada → notifica al responsable Y al manager.
//   2. «hito_proximo» — hito (isMilestone) pendiente a ≤ 3 días laborables
//      → recordatorio al responsable.
//
// Anti-spam (§9.4: "una notificación por tarea por día"): antes de crear se
// consultan las notificaciones de estos tipos creadas HOY y se deduplica por
// usuario+link (link = `projects:{code}|{taskId}` — también sirve a la campana
// para navegar a la vista de proyectos).
//
// Cadencia: el endpoint POST /api/projects/notify-scan lo invoca la vista
// «Proyectos y tareas» al montar (una vez por sesión) — en servidor dedicado
// puede elevarse a cron diario sin cambios en este módulo.
//
// Server-only: usa db y la proyección CPM de gantt-server.
import { db } from "@/lib/db";
import { dateToWorkingDayIndex } from "@/lib/nexoti/cpm";
import { buildGanttData } from "@/lib/nexoti/gantt-server";
import { notifyUsers } from "@/lib/nexoti/notify";
import type { GanttTask } from "@/lib/nexoti/gantt-types";

/** Días laborables de anticipación para el recordatorio de hitos (§9.4). */
export const MILESTONE_LOOKAHEAD_DAYS = 3;

export interface NotifyScanSummary {
  /** proyectos con datos de planificación evaluados */
  scannedProjects: number;
  /** tareas críticas retrasadas detectadas */
  criticalAlerts: number;
  /** hitos próximos detectados */
  milestoneAlerts: number;
  /** notificaciones creadas tras el anti-spam (0 = todo ya notificado hoy) */
  created: number;
}

/** Estados que NO generan alerta de retraso. */
const DONE_LIKE = new Set(["hecha", "cancelada"]);

/** Inicio del día actual (hora local del servidor) para el anti-spam diario. */
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** ISO YYYY-MM-DD de hoy en UTC — MISMA convención que indicators-server.ts
 * (new Date().toISOString().slice(0, 10)) para que campana y panel coincidan. */
function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Escanea uno (projectId) o todos los proyectos con planificación y crea las
 * notificaciones anti-spam. Nunca lanza: una vista no debe romperse porque el
 * escaneo falle — el error se loguea y el resumen refleja lo procesado.
 */
export async function scanProjectAlerts(projectId?: string): Promise<NotifyScanSummary> {
  const summary: NotifyScanSummary = { scannedProjects: 0, criticalAlerts: 0, milestoneAlerts: 0, created: 0 };
  try {
    // Proyectos candidatos: activos/planificación (los completados no alertan).
    const projects = await db.project.findMany({
      where: {
        ...(projectId ? { id: projectId } : { status: { in: ["activo", "planificacion"] } }),
      },
      select: { id: true, code: true, name: true, managerId: true },
    });
    if (projects.length === 0) return summary;

    // Anti-spam: notificaciones de estos tipos creadas hoy (por usuario+link).
    const alreadyNotified = new Set<string>();
    const todays = await db.notification.findMany({
      where: {
        type: { in: ["tarea_critica_retrasada", "hito_proximo"] },
        createdAt: { gte: startOfToday() },
      },
      select: { userId: true, link: true },
    });
    for (const n of todays) alreadyNotified.add(`${n.userId}::${n.link ?? ""}`);

    for (const project of projects) {
      // Proyección CPM completa (calendario, holguras, critical, fechas ISO).
      const gantt = await buildGanttData(project.id);
      if (!gantt || gantt.summary.hasCycle || !gantt.summary.projectStart) continue;
      // Sin duraciones planificadas (modo degradado PRJ-0007) no hay CPM que
      // vigilar: escaneamos solo proyectos con al menos una barra planificada.
      if (gantt.tasks.every((t) => t.degraded)) continue;
      summary.scannedProjects += 1;

      const todayIdx = dateToWorkingDayIndex(
        gantt.summary.projectStart,
        todayIso(),
        { workingDays: parseWorkingDaysArr(gantt.project.workingDays), holidays: gantt.project.holidays },
      );

      for (const task of gantt.tasks) {
        if (DONE_LIKE.has(task.status)) continue;

        // --- Regla 1: crítica retrasada (EF < hoy) → responsable + manager ---
        // EF en half-open [es, ef): la tarea debió terminar ANTES del índice
        // de hoy (efDays <= todayIdx) y sigue sin completarse.
        if (task.critical && task.efDays <= todayIdx && task.durationDays >= 0) {
          summary.criticalAlerts += 1;
          const link = `projects:${project.code}|${task.id}`;
          const recipients = [task.assigneeId, project.managerId];
          const fresh = dedupe(recipients, link, alreadyNotified);
          if (fresh.length > 0) {
            const retardo = Math.max(0, todayIdx - task.efDays);
            await notifyUsers(fresh, {
              type: "tarea_critica_retrasada",
              title: `Ruta crítica retrasada · ${project.code}`,
              body:
                `«${task.title}» debía terminar el ${task.endDate ?? "s/f"}` +
                `${retardo > 0 ? ` (${retardo} día${retardo === 1 ? "" : "s"} laborable${retardo === 1 ? "" : "s"} de retraso)` : ""}. ` +
                `Es parte de la ruta crítica de «${project.name}»: cada día de retraso desplaza el go-live.`,
              link,
            });
            for (const uid of fresh) alreadyNotified.add(`${uid}::${link}`);
            summary.created += fresh.length;
          }
          continue; // una tarea crítica no dispara además el recordatorio de hito
        }

        // --- Regla 2: hito a ≤ 3 días laborables → recordatorio al responsable ---
        if (task.isMilestone && task.esDays >= todayIdx && task.esDays - todayIdx <= MILESTONE_LOOKAHEAD_DAYS) {
          summary.milestoneAlerts += 1;
          const link = `projects:${project.code}|${task.id}`;
          const fresh = dedupe([task.assigneeId], link, alreadyNotified);
          if (fresh.length > 0) {
            const restantes = task.esDays - todayIdx;
            await notifyUsers(fresh, {
              type: "hito_proximo",
              title: `Hito próximo · ${project.code}`,
              body:
                `«${task.title}» ${restantes === 0 ? "es hoy" : `vence en ${restantes} día${restantes === 1 ? "" : "s"} laborable${restantes === 1 ? "" : "s"}`}` +
                ` (${task.startDate ?? "s/f"}). Proyecto: «${project.name}».`,
              link,
            });
            for (const uid of fresh) alreadyNotified.add(`${uid}::${link}`);
            summary.created += fresh.length;
          }
        }
      }
    }
  } catch (err) {
    console.error("[notify-scan] error durante el escaneo:", err);
  }
  return summary;
}

/** Deduplica destinatarios y aplica el anti-spam (ya notificado hoy). */
function dedupe(
  userIds: (string | null | undefined)[],
  link: string,
  alreadyNotified: Set<string>,
): string[] {
  return [...new Set(userIds.filter((u): u is string => !!u))].filter(
    (uid) => !alreadyNotified.has(`${uid}::${link}`),
  );
}

/** "1,2,3,4,5" → [1,2,3,4,5] (tolerante a null/corrupto). */
function parseWorkingDaysArr(raw: string): number[] {
  const parsed = raw
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => n >= 1 && n <= 7);
  return parsed.length > 0 ? parsed : [1, 2, 3, 4, 5];
}

/** Tipos de alerta generados por este motor (para tipado externo/tests). */
export type ProjectAlertType = "tarea_critica_retrasada" | "hito_proximo";

/** ¿La tarea del Gantt dispararía regla de crítica retrasada? (export para gates) */
export function isCriticalDelay(task: GanttTask, todayIdx: number): boolean {
  return !DONE_LIKE.has(task.status) && task.critical && task.efDays <= todayIdx;
}
