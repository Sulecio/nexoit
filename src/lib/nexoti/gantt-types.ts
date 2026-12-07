// ===== Contrato compartido Gantt/CPM — SPEC v4.2 RF-81/RF-82 =====
// Fuente única de verdad entre la API (/api/projects/[id]/gantt) y el
// componente de dibujo (src/components/nexoti/gantt/gantt-chart.tsx).
// Tipos puros: importables desde servidor y cliente.

import type { DepType } from "@/lib/nexoti/cpm";

/** Tarea proyectada al cronograma con su fila CPM calculada server-side. */
export interface GanttTask {
  id: string;
  title: string;
  /** "1.2.3" calculado on-the-fly; "" para huérfanos sin padre */
  wbsCode: string;
  isMilestone: boolean;
  status: string; // pendiente | en_progreso | hecha | bloqueada | cancelada
  priority: string; // critica | alta | media | baja
  /** avance 0-100 de la tarea */
  progressPct: number;
  durationValue: number | null;
  durationUnit: string | null; // horas | dias | semanas
  /** días laborables efectivos usados por el CPM (hito = 0, degradado = 1) */
  durationDays: number;
  /** true si la tarea no tenía duración planificada (modo compatibilidad v4.1) */
  degraded: boolean;
  // ---- CPM: offsets en días laborables desde projectStart (half-open [es, ef)) ----
  esDays: number;
  efDays: number;
  lsDays: number;
  lfDays: number;
  totalFloat: number;
  freeFloat: number;
  critical: boolean;
  // ---- fechas ISO YYYY-MM-DD derivadas del calendario laborable ----
  /** primer día de la barra (o día del rombo si es hito) */
  startDate: string | null;
  /** último día ocupado por la barra (inclusive); hito: === startDate */
  endDate: string | null;
  baselineStart: string | null;
  baselineFinish: string | null;
  actualStart: string | null;
  dueDate: string | null;
  constraintType: string | null; // asap | alap | no_iniciar_antes | no_terminar_despues
  constraintDate: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  // ---- WBS ----
  parentId: string | null;
  /** profundidad en el árbol WBS (0 = raíz) */
  depth: number;
  hasChildren: boolean;
  /** orden entre hermanos (para wbsCode estable) */
  wbsOrder: number;
}

/** Arista del grafo de dependencias. `from` = predecesora, `to` = sucesora. */
export interface GanttDependency {
  id: string;
  from: string;
  to: string;
  type: DepType; // FS | SS | FF | SF
  lagDays: number;
}

export interface GanttProject {
  id: string;
  code: string;
  name: string;
  status: string;
  priority: string;
  startDate: string | null;
  endDate: string | null;
  managerId: string | null;
  managerName: string | null;
  /** "1,2,3,4,5" (ISO: 1=lunes) */
  workingDays: string;
  /** feriados ISO YYYY-MM-DD */
  holidays: string[];
  baselineLockedAt: string | null;
}

export type GanttHealth = "verde" | "ambar" | "rojo" | "sin_datos";

export interface GanttSummary {
  /** duración del proyecto en días laborables (max EF) */
  durationDays: number;
  /** ISO del día laborable 0 */
  projectStart: string | null;
  /** ISO del último día laborable ocupado */
  projectFinish: string | null;
  /** holgura total mínima entre tareas no críticas (null si no aplica) */
  minFloat: number | null;
  criticalCount: number;
  degradedCount: number;
  health: GanttHealth;
  hasCycle: boolean;
  /** aristas responsables del ciclo (para la alerta 409/UI) */
  cycleEdges: Array<{ from: string; to: string; type: string; lagDays: number }>;
}

/** Respuesta completa de GET /api/projects/[id]/gantt */
export interface GanttData {
  project: GanttProject;
  tasks: GanttTask[];
  dependencies: GanttDependency[];
  /** ids de la cadena crítica en orden */
  criticalPath: string[];
  summary: GanttSummary;
}

// ===== v4.3 F7: edición por arrastre (POST /api/tasks/[id]/schedule) =====

/**
 * Snapshot previo de los campos que toca la reprogramación por arrastre.
 * El toast de éxito ofrece «Deshacer»: PATCH /api/tasks/[id] con este objeto
 * (todos los campos presentes; null limpia el valor).
 */
export interface TaskScheduleSnapshot {
  constraintType: string | null;
  /** ISO YYYY-MM-DD */
  constraintDate: string | null;
  durationValue: number | null;
  durationUnit: string | null;
}

/**
 * Respuesta de POST /api/tasks/[id]/schedule:
 * `previous` alimenta el undo y `gantt` es el GanttData recalculado
 * (mismo contrato que GET /api/projects/[id]/gantt — el server es la
 * fuente única de verdad y la UI se ajusta a lo que devuelve).
 */
export interface TaskScheduleResponse {
  previous: TaskScheduleSnapshot;
  gantt: GanttData;
}

/** Niveles de zoom del diagrama */
export const GANTT_ZOOM_LEVELS = ["dia", "semana", "mes"] as const;
export type GanttZoom = (typeof GANTT_ZOOM_LEVELS)[number];

export const GANTT_ZOOM_LABELS: Record<GanttZoom, string> = {
  dia: "Día",
  semana: "Semana",
  mes: "Mes",
};
