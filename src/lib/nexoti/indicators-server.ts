// Nexo TI — builder server-side de indicadores PERT/EVM (v4.3, RF-84/85)
// Fuente única para:
//  - buildIndicatorsData(projectId): construye el IndicatorsData (contrato
//    indicators-types.ts) que sirve /api/projects/[id]/indicators.
// Reutiliza la proyección CPM de gantt-server (calendario, inicio, nodos,
// aristas, WBS) y añade los motores puros pert.ts / evm.ts.
//
// APROXIMACIONES documentadas (el modelo no guarda fechas de costo real):
//  - Curva S · EV(d): el avance real conocido se alcanza linealmente entre el
//    inicio real (actualStart o ES) y el fin planificado; desde hoy se mantiene.
//  - Curva S · AC(d): se interpola PROPORCIONAL al avance (AC_d = AC_total ×
//    EV_d / EV_total) — sin partidas fechadas es la única lectura honesta.
//  - Burndown · actual: una tarea hecha sin completedAt cuenta como hecha
//    desde el inicio; el corte real usa completedAt → índice laborable.
// Server-only: solo imports seguros para servidor (db, motores puros).
import { db } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import {
  computeCpm,
  dateToWorkingDayIndex,
  workingDayIndexToDate,
  type WorkCalendar,
} from "@/lib/nexoti/cpm";
import { durationToDays } from "@/lib/nexoti/constants";
import {
  buildCpmEdges,
  buildCpmNodes,
  computeWbs,
  dateToIsoDate,
  parseHolidays,
  parseWorkingDays,
  resolveProjectStart,
} from "@/lib/nexoti/gantt-server";
import { computeEvm, plannedFraction } from "@/lib/nexoti/evm";
import { pertSigma, pertTe } from "@/lib/nexoti/pert";
import type {
  BurndownPoint,
  CriticalTaskRow,
  EvmBlock,
  HealthBlock,
  IndicatorsData,
  PertBlock,
  PertTaskRow,
  SCurvePoint,
} from "@/lib/nexoti/indicators-types";

// ===== Carga del grafo: ganttTaskSelect + campos PERT/EVM v4.3 =====

const indicatorsTaskSelect = {
  // Base Gantt/CPM (mismos campos que ganttTaskSelect en gantt-server.ts:
  // los exigen buildCpmNodes/computeWbs/resolveProjectStart por tipo)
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
  // v4.3 PERT/EVM
  optimistic: true,
  mostLikely: true,
  pessimistic: true,
  budgetCost: true,
  actualCost: true,
  hoursSpent: true,
  completedAt: true,
} as const;

type IndicatorsTaskRow = Prisma.TaskGetPayload<{ select: typeof indicatorsTaskSelect }>;

/** Redondeo a 2 decimales (convención de todo el payload de indicadores). */
function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

// ===== buildIndicatorsData =====

/** null si el proyecto no existe (404 implícito para el route). */
export async function buildIndicatorsData(projectId: string): Promise<IndicatorsData | null> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      manager: { select: { name: true } },
      tasks: { select: indicatorsTaskSelect, orderBy: { createdAt: "asc" } },
      dependencies: true,
    },
  });
  if (!project) return null;

  const tasks: IndicatorsTaskRow[] = project.tasks;
  const deps = project.dependencies;

  // ---- proyección CPM (idéntica a /gantt: calendario, inicio, nodos, aristas) ----
  const cal: WorkCalendar = {
    workingDays: parseWorkingDays(project.workingDays),
    holidays: parseHolidays(project.holidays),
  };
  const baseStart = resolveProjectStart(project, tasks);
  const { nodes, durationById } = buildCpmNodes(tasks, baseStart, cal);
  const edges = buildCpmEdges(deps);
  const cpm = computeCpm(nodes, edges);
  const resById = new Map(cpm.nodes.map((n) => [n.id, n]));
  const wbs = computeWbs(tasks);

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayIdx = dateToWorkingDayIndex(baseStart, todayIso, cal);
  const isActive = (s: string): boolean => s !== "hecha" && s !== "cancelada";
  // avance efectivo: hecha → 100 (normalización que exige el contrato EVM)
  const effectivePct = (t: IndicatorsTaskRow): number =>
    t.status === "hecha" ? 100 : t.progressPct;

  const durationDays = cpm.projectDuration;
  const calStart = workingDayIndexToDate(baseStart, 0, cal);
  const projectFinish =
    durationDays > 0 ? workingDayIndexToDate(baseStart, durationDays - 1, cal) : calStart;

  // ---- PERT (doc §5): SOLO críticas con o/m/p completos, en días laborables ----
  const pertOrdered: Array<{
    id: string;
    title: string;
    wbsCode: string;
    o: number;
    m: number;
    p: number;
    te: number;
    sigma: number;
    efDays: number;
  }> = [];
  for (const t of tasks) {
    const r = resById.get(t.id);
    if (!r || !r.critical) continue;
    if (t.optimistic == null || t.mostLikely == null || t.pessimistic == null) continue;
    // o/m/p comparten unidad con durationValue → convertir a días laborables
    const unit = t.durationUnit ?? "dias";
    const o = durationToDays(t.optimistic, unit);
    const m = durationToDays(t.mostLikely, unit);
    const p = durationToDays(t.pessimistic, unit);
    pertOrdered.push({
      id: t.id,
      title: t.title,
      wbsCode: wbs.get(t.id)?.wbsCode ?? "",
      o,
      m,
      p,
      te: pertTe(o, m, p),
      sigma: pertSigma(o, p),
      efDays: r.ef,
    });
  }
  pertOrdered.sort((a, b) => a.efDays - b.efDays);
  let pathTe = 0;
  let pathSigma2 = 0;
  for (const x of pertOrdered) {
    pathTe += x.te;
    pathSigma2 += x.sigma * x.sigma;
  }
  const pathSigma = Math.sqrt(pathSigma2);
  const pertTasks: PertTaskRow[] = pertOrdered.map((x) => ({
    id: x.id,
    title: x.title,
    wbsCode: x.wbsCode,
    o: round2(x.o),
    m: round2(x.m),
    p: round2(x.p),
    te: round2(x.te),
    sigma: round2(x.sigma),
    sigma2: round2(x.sigma * x.sigma),
  }));
  const pert: PertBlock = {
    available: pertTasks.length > 0,
    tasks: pertTasks,
    pathTe: round2(pathTe),
    pathSigma: round2(pathSigma),
    pathSigma2: round2(pathSigma2),
    highUncertainty: pathTe > 0 && pathSigma > 0.15 * pathTe,
    deterministicDays: durationDays,
  };

  // ---- EVM (doc §7.1): progreso efectivo + corte en el día laborable de hoy ----
  const evmCore = computeEvm({
    tasks: tasks.map((t) => {
      const r = resById.get(t.id);
      return {
        budgetCost: t.budgetCost,
        actualCost: t.actualCost,
        hoursSpent: t.hoursSpent,
        progressPct: effectivePct(t),
        status: t.status,
        esDays: r?.es ?? 0,
        efDays: r?.ef ?? 0,
        durationDays: durationById.get(t.id) ?? 0,
        critical: r?.critical ?? false,
        totalFloat: r?.totalFloat ?? 0,
        dueDate: dateToIsoDate(t.dueDate),
      };
    }),
    hourlyRate: project.hourlyRate,
    todayIdx,
    todayIso,
  });
  const evm: EvmBlock = { ...evmCore, budgetDeclared: project.budgetBAC };

  // ---- Salud ponderada (doc §7.3): 40% SPI + 30% CPI + 20% holgura + 10% vencidas ----
  const toneScore = (tone: "verde" | "ambar" | "rojo" | null): number =>
    tone === "verde" ? 100 : tone === "ambar" ? 70 : tone === "rojo" ? 40 : 75; // null → neutro
  const spiScore = toneScore(evmCore.spiTone);
  const cpiScore = toneScore(evmCore.cpiTone);

  // críticas activas retrasadas (EF < hoy): siempre tope rojo
  let criticalLate = false;
  for (const t of tasks) {
    const r = resById.get(t.id);
    if (r && r.critical && isActive(t.status) && r.ef < todayIdx) {
      criticalLate = true;
      break;
    }
  }

  // mínima holgura total entre NO críticas (consumo de holgura del proyecto)
  let minFloat: number | null = null;
  for (const n of cpm.nodes) {
    if (n.critical) continue;
    if (minFloat === null || n.totalFloat < minFloat) minFloat = n.totalFloat;
  }
  const floatScore =
    tasks.length === 0 ? 75 : criticalLate ? 30 : minFloat != null && minFloat <= 2 ? 60 : 100;

  // % de tareas NO vencidas (activas con dueDate < hoy cuentan como vencidas)
  let overdueActive = 0;
  for (const t of tasks) {
    if (!isActive(t.status)) continue;
    const due = dateToIsoDate(t.dueDate);
    if (due != null && due < todayIso) overdueActive++;
  }
  const overdueScore =
    tasks.length === 0
      ? 75
      : Math.round((100 * (tasks.length - overdueActive)) / tasks.length);

  const score = Math.round(0.4 * spiScore + 0.3 * cpiScore + 0.2 * floatScore + 0.1 * overdueScore);

  // sin_datos con el mismo criterio que el Gantt v4.2: sin tareas, o todo
  // degradado sin dependencias que den estructura al grafo
  const degradedCount = tasks.filter((t) => t.durationValue == null && !t.isMilestone).length;
  const sinDatos = tasks.length === 0 || (degradedCount === tasks.length && deps.length === 0);
  let tone: HealthBlock["tone"];
  if (sinDatos) tone = "sin_datos";
  else if (criticalLate || cpm.hasCycle) tone = "rojo"; // conservador: retraso crítico o ciclo
  else if (score >= 85) tone = "verde";
  else if (score >= 70) tone = "ambar";
  else tone = "rojo";

  const health: HealthBlock = {
    tone,
    score,
    breakdown: { spiScore, cpiScore, floatScore, overdueScore },
  };

  // ---- Curva S: acumulados PV/EV/AC por día laborable 0..durationDays ----
  interface CurveTask {
    budget: number;
    esDays: number;
    efDays: number;
    progressFrac: number;
    startIdx: number;
    plannedSpan: number;
  }
  const curveTasks: CurveTask[] = [];
  for (const t of tasks) {
    if (t.budgetCost == null) continue;
    const r = resById.get(t.id);
    if (!r) continue;
    const actualStartIso = dateToIsoDate(t.actualStart);
    const startIdx =
      actualStartIso != null ? dateToWorkingDayIndex(baseStart, actualStartIso, cal) : r.es;
    curveTasks.push({
      budget: t.budgetCost,
      esDays: r.es,
      efDays: r.ef,
      progressFrac: effectivePct(t) / 100,
      startIdx,
      plannedSpan: Math.max(r.ef - startIdx, 1),
    });
  }
  const evTotal = curveTasks.reduce((acc, c) => acc + c.budget * c.progressFrac, 0);
  const acRatio = evmCore.ac > 0 && evTotal > 0 ? evmCore.ac / evTotal : 0;
  const step = durationDays > 120 ? Math.ceil(durationDays / 120) : 1; // muestreo en proyectos largos
  const sCurve: SCurvePoint[] = [];
  const pushPoint = (d: number): void => {
    let pv = 0;
    let ev = 0;
    for (const c of curveTasks) {
      pv += c.budget * plannedFraction(c.esDays, c.efDays, d);
      const frac =
        d >= todayIdx
          ? c.progressFrac
          : c.progressFrac *
            Math.min(1, Math.max(0, (d - c.startIdx) / c.plannedSpan));
      ev += c.budget * frac;
    }
    const ac = ev * acRatio; // AC proporcional al avance (ver cabecera)
    sCurve.push({ day: d, pv: round2(pv), ev: round2(ev), ac: round2(ac) });
  };
  for (let d = 0; d <= durationDays; d += step) pushPoint(d);
  if (sCurve.length === 0 || sCurve[sCurve.length - 1]!.day !== durationDays) {
    pushPoint(durationDays); // el último día siempre está
  }

  // ---- Burndown semanal: tareas NO hito restantes (ideal por plan vs real) ----
  interface BurnTask {
    efDays: number;
    status: string;
    /** índice laborable de completedAt; null = sin fecha de cierre */
    completedIdx: number | null;
  }
  const burnTasks: BurnTask[] = tasks
    .filter((t) => !t.isMilestone)
    .map((t) => {
      const r = resById.get(t.id);
      const completedIso = dateToIsoDate(t.completedAt);
      return {
        efDays: r?.ef ?? 0,
        status: t.status,
        completedIdx:
          completedIso != null ? dateToWorkingDayIndex(baseStart, completedIso, cal) : null,
      };
    });
  const totalWeeks = Math.ceil(durationDays / 5);
  const burndown: BurndownPoint[] = [];
  for (let w = 0; w <= totalWeeks; w++) {
    const dayIdx = w * 5;
    // ideal: restantes según plan (efDays dentro de la semana o después)
    const ideal = burnTasks.filter((b) => b.efDays > dayIdx).length;
    let actual: number | null = null;
    if (todayIdx >= dayIdx) {
      // semana iniciada: activas (no canceladas) aún no completadas a la fecha
      actual = burnTasks.filter((b) => {
        if (b.status === "cancelada") return false;
        if (b.status === "hecha") return !(b.completedIdx == null || b.completedIdx <= dayIdx);
        return true;
      }).length;
    }
    burndown.push({ week: w, ideal, actual });
  }

  // ---- Tabla de críticas (ordenada por efDays) ----
  const criticalTasks: CriticalTaskRow[] = [];
  for (const t of tasks) {
    const r = resById.get(t.id);
    if (!r || !r.critical) continue;
    criticalTasks.push({
      id: t.id,
      title: t.title,
      wbsCode: wbs.get(t.id)?.wbsCode ?? "",
      totalFloat: r.totalFloat,
      efDays: r.ef,
      assigneeName: t.assignee?.name ?? null,
      progressPct: effectivePct(t),
      late: isActive(t.status) && r.ef < todayIdx,
    });
  }
  criticalTasks.sort((a, b) => a.efDays - b.efDays);

  return {
    project: {
      id: project.id,
      code: project.code,
      name: project.name,
      status: project.status,
      budgetBAC: project.budgetBAC,
      hourlyRate: project.hourlyRate,
      baselineLockedAt: project.baselineLockedAt ? project.baselineLockedAt.toISOString() : null,
      projectStart: calStart,
      projectFinish,
      durationDays,
      todayIdx,
    },
    pert,
    evm,
    health,
    sCurve,
    burndown,
    criticalTasks,
    generatedAt: new Date().toISOString(),
  };
}
