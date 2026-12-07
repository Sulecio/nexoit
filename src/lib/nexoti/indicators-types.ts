// ===== Contrato compartido Indicadores PERT/EVM — SPEC v4.3 RF-84/85 =====
// Fuente única de verdad entre la API (/api/projects/[id]/indicators) y los
// paneles de indicadores del cliente. Tipos puros: importables desde servidor
// y cliente (EvmResult viene de evm.ts, también puro).

import type { EvmResult } from "./evm";

/** Tarea crítica con estimación PERT completa (o/m/p ya convertidos a días laborables). */
export interface PertTaskRow {
  id: string;
  title: string;
  wbsCode: string;
  o: number;
  m: number;
  p: number;
  /** duración esperada beta ponderada (días laborables) */
  te: number;
  /** σ de la actividad (días laborables) */
  sigma: number;
  sigma2: number;
}

/** Bloque PERT de la ruta crítica (aproximación de una sola ruta). */
export interface PertBlock {
  /** ≥1 tarea crítica con o/m/p completos */
  available: boolean;
  /** SOLO tareas de la ruta crítica con o/m/p */
  tasks: PertTaskRow[];
  /** Σ te (días laborables) */
  pathTe: number;
  /** √(Σ σ²) */
  pathSigma: number;
  pathSigma2: number;
  /** σ_ruta > 15% de Σte */
  highUncertainty: boolean;
  /** duración CPM determinista (projectDuration) para comparar */
  deterministicDays: number;
}

/** Bloque EVM + presupuesto declarado a nivel proyecto (Project.budgetBAC). */
export interface EvmBlock extends EvmResult {
  budgetDeclared: number | null;
}

/** Salud ponderada del proyecto (doc §7.3): 40% SPI + 30% CPI + 20% holgura + 10% vencidas. */
export interface HealthBlock {
  tone: "verde" | "ambar" | "rojo" | "sin_datos";
  /** 0-100 */
  score: number;
  breakdown: {
    spiScore: number;
    cpiScore: number;
    floatScore: number;
    overdueScore: number;
  };
}

/** Punto de la curva S: acumulados PV/EV/AC al día laborable `day`. */
export interface SCurvePoint {
  day: number;
  pv: number;
  ev: number;
  ac: number;
}

/** Punto del burndown semanal: tareas restantes según plan (ideal) y reales. */
export interface BurndownPoint {
  week: number;
  ideal: number;
  /** null = semana futura (aún sin datos reales) */
  actual: number | null;
}

/** Fila de la tabla de tareas críticas. */
export interface CriticalTaskRow {
  id: string;
  title: string;
  wbsCode: string;
  totalFloat: number;
  efDays: number;
  assigneeName: string | null;
  /** avance efectivo (hecha → 100) */
  progressPct: number;
  /** activa && efDays < hoy */
  late: boolean;
}

/** Respuesta completa de GET /api/projects/[id]/indicators */
export interface IndicatorsData {
  project: {
    id: string;
    code: string;
    name: string;
    status: string;
    budgetBAC: number | null;
    hourlyRate: number | null;
    baselineLockedAt: string | null;
    /** ISO del día laborable 0 */
    projectStart: string;
    /** ISO del último día laborable ocupado */
    projectFinish: string;
    durationDays: number;
    todayIdx: number;
  };
  pert: PertBlock;
  evm: EvmBlock;
  health: HealthBlock;
  /** día 0..durationDays (muestreo si durationDays > 120) */
  sCurve: SCurvePoint[];
  burndown: BurndownPoint[];
  /** todas las críticas, ordenadas por efDays */
  criticalTasks: CriticalTaskRow[];
  /** ISO datetime de generación */
  generatedAt: string;
}
