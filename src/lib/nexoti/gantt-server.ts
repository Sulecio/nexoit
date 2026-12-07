// Nexo TI — helpers server-side de planificación Gantt/CPM (SPEC v4.2, RF-81)
// Fuente única para:
//  - buildGanttData(projectId): construye el GanttData (contrato gantt-types.ts)
//    que sirven /api/projects/[id]/gantt y /api/projects/[id]/baseline.
//  - recalcProjectProgress(projectId): progreso ponderado por duración.
//  - checkDependencyCycle(projectId, candidata): anti-ciclo del alta de deps.
//  - parseo del calendario laborable (workingDays/holidays) y guard de staff.
//  - (v4.3, RF-84/85) resolveProjectStart/buildCpmNodes/buildCpmEdges/computeWbs
//    también se exportan para indicators-server (motores PERT/EVM).
// Server-only: solo imports seguros para servidor (db, motor CPM, tipos puros).
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import {
  computeCpm,
  dateToWorkingDayIndex,
  workingDayIndexToDate,
  type CpmEdge,
  type CpmNodeInput,
  type DepType,
  type WorkCalendar,
} from "@/lib/nexoti/cpm";
import { durationToDays } from "@/lib/nexoti/constants";
import { getSessionFromRequest, unauthorized, type SessionUser } from "@/lib/nexoti/auth";
import type {
  GanttData,
  GanttDependency,
  GanttHealth,
  GanttProject,
  GanttSummary,
  GanttTask,
} from "@/lib/nexoti/gantt-types";

const DEP_TYPE_VALUES: readonly string[] = ["FS", "SS", "FF", "SF"];
const DEFAULT_WORKING_DAYS_NUM: number[] = [1, 2, 3, 4, 5];

// ===== Guard de personal TI (admin | agente) para los endpoints de planificación =====

export type StaffGuard = { session: SessionUser } | { response: Response };

/** 401 sin sesión · 403 para solicitante · session para admin/agente. */
export function requireStaff(req: Request): StaffGuard {
  const session = getSessionFromRequest(req);
  if (!session) return { response: unauthorized() };
  if (session.role !== "admin" && session.role !== "agente") {
    return {
      response: Response.json(
        { error: "Requiere rol de personal TI (administrador o agente)" },
        { status: 403 },
      ),
    };
  }
  return { session };
}

// ===== Calendario laborable =====

/** "1,2,3,4,5" → [1,2,3,4,5]; tolera null/corrupto → lun-vie. */
export function parseWorkingDays(raw: string | null | undefined): number[] {
  if (!raw) return [...DEFAULT_WORKING_DAYS_NUM];
  const days = raw
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  return days.length > 0 ? days : [...DEFAULT_WORKING_DAYS_NUM];
}

/** holidays (JSON string) → string[] ISO; tolera null/corrupto → []. */
export function parseHolidays(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((h): h is string => typeof h === "string");
  } catch {
    return [];
  }
}

/** Convierte la entrada workingDays (string "1,2,3" o number[]) al formato
 *  almacenado coma-separado. null si hay días duplicados. */
export function toWorkingDaysString(v: string | number[]): string | null {
  const parts = typeof v === "string" ? v.split(",").map((s) => s.trim()) : v.map(String);
  if (parts.length === 0 || new Set(parts).size !== parts.length) return null;
  return parts.join(",");
}

/** Date → "YYYY-MM-DD" (UTC puro, sin DST). */
export function dateToIsoDate(d: Date | null | undefined): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** "YYYY-MM-DD" → Date a medianoche UTC (para persistir fechas de calendario). */
export function isoDateToDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

// ===== Carga del grafo del proyecto =====

const ganttTaskSelect = {
  id: true,
  title: true,
  status: true,
  priority: true,
  progressPct: true,
  durationValue: true,
  durationUnit: true,
  isMilestone: true,
  dueDate: true,
  actualStart: true,
  baselineStart: true,
  baselineFinish: true,
  constraintType: true,
  constraintDate: true,
  parentId: true,
  createdAt: true,
  assigneeId: true,
  assignee: { select: { name: true } },
} as const;

export type GanttTaskRow = Prisma.TaskGetPayload<{ select: typeof ganttTaskSelect }>;

const projectGraphInclude = {
  manager: { select: { name: true } },
  tasks: { select: ganttTaskSelect, orderBy: { createdAt: "asc" } },
  dependencies: true,
} as const;

type ProjectGraph = Prisma.ProjectGetPayload<{ include: typeof projectGraphInclude }>;

// ===== Duración y nodos CPM =====

/** Duración efectiva en días laborables: hito = 0 · planificada = conversión · degradado = 1. */
export function taskDurationDays(t: {
  isMilestone: boolean;
  durationValue: number | null;
  durationUnit: string | null;
}): number {
  if (t.isMilestone) return 0;
  if (t.durationValue != null) return durationToDays(t.durationValue, t.durationUnit ?? "dias");
  return 1;
}

/** projectStart ISO: startDate del proyecto → dueDate más antigua → HOY (UTC). */
export function resolveProjectStart(
  project: { startDate: Date | null },
  tasks: { dueDate: Date | null }[],
): string {
  const start = dateToIsoDate(project.startDate);
  if (start) return start;
  let min: string | null = null;
  for (const t of tasks) {
    const iso = dateToIsoDate(t.dueDate);
    if (iso && (min === null || iso < min)) min = iso;
  }
  if (min) return min;
  return new Date().toISOString().slice(0, 10);
}

/** Nodos CPM: duración, ancla de degradados (barra que termina en dueDate) y restricciones. */
export function buildCpmNodes(
  tasks: GanttTaskRow[],
  baseStart: string,
  cal: WorkCalendar,
): { nodes: CpmNodeInput[]; durationById: Map<string, number> } {
  const durationById = new Map<string, number>();
  const nodes: CpmNodeInput[] = tasks.map((t) => {
    const duration = taskDurationDays(t);
    durationById.set(t.id, duration);
    const node: CpmNodeInput = { id: t.id, duration };
    // modo degradado (sin duración planificada): anclar la barra de 1 día a su
    // dueDate → es = índiceDe(dueDate) − 1 (clamp ≥ 0); sin dueDate → es = 0
    if (t.durationValue == null && !t.isMilestone && t.dueDate) {
      const dueIso = dateToIsoDate(t.dueDate);
      if (dueIso) {
        node.anchorOffset = Math.max(0, dateToWorkingDayIndex(baseStart, dueIso, cal) - 1);
      }
    }
    if (
      (t.constraintType === "no_iniciar_antes" || t.constraintType === "no_terminar_despues") &&
      t.constraintDate
    ) {
      const constraintIso = dateToIsoDate(t.constraintDate);
      if (constraintIso) {
        node.constraint = {
          type: t.constraintType,
          offsetDays: dateToWorkingDayIndex(baseStart, constraintIso, cal),
        };
      }
    }
    return node;
  });
  return { nodes, durationById };
}

/** Aristas CPM desde las TaskDependency del proyecto (tipos válidos únicamente). */
export function buildCpmEdges(deps: ProjectGraph["dependencies"]): CpmEdge[] {
  return deps
    .filter((d) => DEP_TYPE_VALUES.includes(d.type))
    .map((d) => ({
      from: d.predecessorId,
      to: d.successorId,
      type: d.type as DepType,
      lag: d.lagDays,
    }));
}

// ===== WBS: códigos "1.2.3", profundidad y orden entre hermanos =====

interface WbsInfo {
  wbsCode: string;
  depth: number;
  hasChildren: boolean;
  wbsOrder: number;
}

export function computeWbs(tasks: GanttTaskRow[]): Map<string, WbsInfo> {
  const ids = new Set(tasks.map((t) => t.id));
  const childrenOf = new Map<string, GanttTaskRow[]>();
  const roots: GanttTaskRow[] = [];
  const orphans: GanttTaskRow[] = []; // padre fuera del conjunto (otro proyecto)
  for (const t of tasks) {
    if (t.parentId == null) {
      roots.push(t);
    } else if (!ids.has(t.parentId)) {
      orphans.push(t);
    } else {
      const list = childrenOf.get(t.parentId) ?? [];
      list.push(t);
      childrenOf.set(t.parentId, list);
    }
  }

  const info = new Map<string, WbsInfo>();
  const walk = (t: GanttTaskRow, code: string, depth: number, order: number): void => {
    const children = childrenOf.get(t.id) ?? [];
    info.set(t.id, { wbsCode: code, depth, hasChildren: children.length > 0, wbsOrder: order });
    children.forEach((child, i) => walk(child, `${code}.${i + 1}`, depth + 1, i));
  };
  roots.forEach((t, i) => walk(t, String(i + 1), 0, i));

  // huérfanos: sin código WBS (se dibujan al final, la decisión visual es del cliente)
  orphans.forEach((t, i) => {
    info.set(t.id, {
      wbsCode: "",
      depth: 0,
      hasChildren: (childrenOf.get(t.id)?.length ?? 0) > 0,
      wbsOrder: i,
    });
  });
  // descendientes de huérfanos que quedaron fuera del recorrido
  let extra = 0;
  for (const t of tasks) {
    if (!info.has(t.id)) {
      info.set(t.id, {
        wbsCode: "",
        depth: 0,
        hasChildren: (childrenOf.get(t.id)?.length ?? 0) > 0,
        wbsOrder: extra++,
      });
    }
  }
  return info;
}

// ===== buildGanttData: el contrato completo de /api/projects/[id]/gantt =====

/** null si el proyecto no existe (404 implícito para el route). */
export async function buildGanttData(projectId: string): Promise<GanttData | null> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: projectGraphInclude,
  });
  if (!project) return null;

  const tasks = project.tasks;
  const cal: WorkCalendar = {
    workingDays: parseWorkingDays(project.workingDays),
    holidays: parseHolidays(project.holidays),
  };
  const baseStart = resolveProjectStart(project, tasks);
  const { nodes, durationById } = buildCpmNodes(tasks, baseStart, cal);
  const edges = buildCpmEdges(project.dependencies);
  const cpm = computeCpm(nodes, edges);
  const resById = new Map(cpm.nodes.map((n) => [n.id, n]));
  const wbs = computeWbs(tasks);

  const ganttTasks: GanttTask[] = tasks.map((t) => {
    const r = resById.get(t.id);
    const durationDays = durationById.get(t.id) ?? 0;
    const w = wbs.get(t.id) ?? { wbsCode: "", depth: 0, hasChildren: false, wbsOrder: 0 };
    // fechas de calendario: la barra ocupa [es, ef) → último día = ef−1
    // (hito/ef===es → endDate = startDate: el rombo vive en su día)
    const startDate = r ? workingDayIndexToDate(baseStart, r.es, cal) : null;
    const endDate = r
      ? r.ef > r.es
        ? workingDayIndexToDate(baseStart, r.ef - 1, cal)
        : startDate
      : null;
    return {
      id: t.id,
      title: t.title,
      wbsCode: w.wbsCode,
      isMilestone: t.isMilestone,
      status: t.status,
      priority: t.priority,
      progressPct: t.progressPct,
      durationValue: t.durationValue,
      durationUnit: t.durationUnit,
      durationDays,
      degraded: t.durationValue == null && !t.isMilestone,
      esDays: r?.es ?? 0,
      efDays: r?.ef ?? 0,
      lsDays: r?.ls ?? 0,
      lfDays: r?.lf ?? 0,
      totalFloat: r?.totalFloat ?? 0,
      freeFloat: r?.freeFloat ?? 0,
      critical: r?.critical ?? false,
      startDate,
      endDate,
      baselineStart: dateToIsoDate(t.baselineStart),
      baselineFinish: dateToIsoDate(t.baselineFinish),
      actualStart: dateToIsoDate(t.actualStart),
      dueDate: dateToIsoDate(t.dueDate),
      constraintType: t.constraintType,
      constraintDate: dateToIsoDate(t.constraintDate),
      assigneeId: t.assigneeId,
      assigneeName: t.assignee?.name ?? null,
      parentId: t.parentId,
      depth: w.depth,
      hasChildren: w.hasChildren,
      wbsOrder: w.wbsOrder,
    };
  });

  const dependencies: GanttDependency[] = project.dependencies
    .filter((d) => DEP_TYPE_VALUES.includes(d.type))
    .map((d) => ({
      id: d.id,
      from: d.predecessorId,
      to: d.successorId,
      type: d.type as DepType,
      lagDays: d.lagDays,
    }));

  // ---- summary ----
  const degradedCount = ganttTasks.filter((t) => t.degraded).length;
  const criticalCount = ganttTasks.filter((t) => t.critical).length;
  let minFloat: number | null = null;
  for (const t of ganttTasks) {
    if (t.critical) continue;
    if (minFloat === null || t.totalFloat < minFloat) minFloat = t.totalFloat;
  }
  const calStart = workingDayIndexToDate(baseStart, 0, cal); // ISO del índice 0
  const projectFinish =
    cpm.projectDuration > 0
      ? workingDayIndexToDate(baseStart, cpm.projectDuration - 1, cal)
      : calStart;

  // ---- health ----
  const todayIso = new Date().toISOString().slice(0, 10);
  const todayIdx = dateToWorkingDayIndex(baseStart, todayIso, cal);
  const isActive = (s: string): boolean => s !== "hecha" && s !== "cancelada";
  const criticalLate = ganttTasks.some(
    (t) => t.critical && t.efDays < todayIdx && isActive(t.status),
  );
  const overdueDegraded = ganttTasks.some(
    (t) => t.degraded && t.dueDate != null && t.dueDate < todayIso && isActive(t.status),
  );
  let health: GanttHealth;
  if (tasks.length === 0 || (degradedCount === tasks.length && dependencies.length === 0)) {
    health = "sin_datos";
  } else if (cpm.hasCycle || criticalLate) {
    health = "rojo";
  } else if ((minFloat != null && minFloat <= 2) || overdueDegraded) {
    health = "ambar";
  } else {
    health = "verde";
  }

  const summary: GanttSummary = {
    durationDays: cpm.projectDuration,
    projectStart: calStart,
    projectFinish,
    minFloat,
    criticalCount,
    degradedCount,
    health,
    hasCycle: cpm.hasCycle,
    cycleEdges: cpm.cycleEdges.map((e) => ({
      from: e.from,
      to: e.to,
      type: e.type,
      lagDays: e.lag,
    })),
  };

  const ganttProject: GanttProject = {
    id: project.id,
    code: project.code,
    name: project.name,
    status: project.status,
    priority: project.priority,
    startDate: dateToIsoDate(project.startDate),
    endDate: dateToIsoDate(project.endDate),
    managerId: project.managerId,
    managerName: project.manager?.name ?? null,
    workingDays: project.workingDays,
    holidays: parseHolidays(project.holidays),
    baselineLockedAt: project.baselineLockedAt ? project.baselineLockedAt.toISOString() : null,
  };

  return {
    project: ganttProject,
    tasks: ganttTasks,
    dependencies,
    criticalPath: cpm.criticalPath,
    summary,
  };
}

// ===== Progreso ponderado del proyecto =====

/**
 * Recalcula Project.progress con la fórmula ponderada:
 *   round(Σ(progressPct_efectivo × peso) / Σ peso)
 *   peso = duración en días (degradado = 1) · efectivo = hecha ? 100 : progressPct
 *   EXCLUYENDO hitos · Σpeso = 0 → 0.
 * Devuelve el nuevo progreso (null si el proyecto no existe).
 */
export async function recalcProjectProgress(projectId: string): Promise<number | null> {
  const exists = await db.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!exists) return null;
  const tasks = await db.task.findMany({
    where: { projectId },
    select: { status: true, progressPct: true, isMilestone: true, durationValue: true, durationUnit: true },
  });
  let weightSum = 0;
  let weighted = 0;
  for (const t of tasks) {
    if (t.isMilestone) continue;
    const weight = t.durationValue != null ? durationToDays(t.durationValue, t.durationUnit ?? "dias") : 1;
    const effective = t.status === "hecha" ? 100 : t.progressPct;
    weightSum += weight;
    weighted += effective * weight;
  }
  const progress = weightSum > 0 ? Math.round(weighted / weightSum) : 0;
  await db.project.update({ where: { id: projectId }, data: { progress } });
  return progress;
}

// ===== Anti-ciclo para el alta de dependencias =====

export interface CycleCheckResult {
  hasCycle: boolean;
  cycleEdges: Array<{ from: string; to: string; type: string; lagDays: number }>;
}

/**
 * Simula la dependencia candidata sobre el grafo COMPLETO del proyecto y
 * devuelve hasCycle + las aristas responsables (no persiste nada).
 */
export async function checkDependencyCycle(
  projectId: string,
  candidate: { predecessorId: string; successorId: string; type: DepType; lagDays: number },
): Promise<CycleCheckResult> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: projectGraphInclude,
  });
  if (!project) return { hasCycle: false, cycleEdges: [] };
  const cal: WorkCalendar = {
    workingDays: parseWorkingDays(project.workingDays),
    holidays: parseHolidays(project.holidays),
  };
  const baseStart = resolveProjectStart(project, project.tasks);
  const { nodes } = buildCpmNodes(project.tasks, baseStart, cal);
  const edges: CpmEdge[] = [
    ...buildCpmEdges(project.dependencies),
    { from: candidate.predecessorId, to: candidate.successorId, type: candidate.type, lag: candidate.lagDays },
  ];
  const cpm = computeCpm(nodes, edges);
  return {
    hasCycle: cpm.hasCycle,
    cycleEdges: cpm.cycleEdges.map((e) => ({
      from: e.from,
      to: e.to,
      type: e.type,
      lagDays: e.lag,
    })),
  };
}
