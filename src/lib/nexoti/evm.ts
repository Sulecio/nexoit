// Nexo TI — motor EVM (Earned Value Management) (v4.3, RF-85)
// Librería PURA: sin BD, sin React y sin dependencias externas; importable
// desde cliente y servidor. Fórmulas del documento §7.1. Toda la aritmética
// interna usa valores sin redondear; SOLO los valores finales del resultado
// se redondean a 2 decimales (los flags quedan intactos).

/** Entrada de computeEvm: tareas proyectadas al cronograma CPM (días laborables). */
export interface EvmInput {
  tasks: Array<{
    /** costo presupuestado de la tarea (solo cuentan las != null; hitos incluidos si tienen presupuesto) */
    budgetCost: number | null;
    /** costo real incurrido (si null → hoursSpent × hourlyRate) */
    actualCost: number | null;
    hoursSpent: number | null;
    /** avance efectivo 0-100 (hecha → 100) — normaliza quien llama */
    progressPct: number;
    status: string;
    /** offsets CPM en días laborables (half-open [es, ef)) */
    esDays: number;
    efDays: number;
    durationDays: number;
    critical: boolean;
    totalFloat: number;
    /** ISO "YYYY-MM-DD" o null */
    dueDate: string | null;
  }>;
  /** tarifa h-hombre del proyecto (para AC = hoursSpent × tarifa) */
  hourlyRate: number | null;
  /** índice de día laborable del corte (hoy, según el calendario del proyecto) */
  todayIdx: number;
  /** fecha del corte "YYYY-MM-DD" (contexto del llamador, ej. vencimientos) */
  todayIso: string;
}

export interface EvmResult {
  /** ¿hay presupuesto operativo? (BAC > 0) */
  available: boolean;
  bac: number;
  pv: number;
  ev: number;
  ac: number;
  sv: number | null;
  cv: number | null;
  spi: number | null;
  cpi: number | null;
  eac: number | null;
  etc: number | null;
  vac: number | null;
  tcpi: number | null;
  /** ≥0.95 verde · 0.85–0.95 ámbar · <0.85 rojo · null sin índice */
  spiTone: "verde" | "ambar" | "rojo" | null;
  cpiTone: "verde" | "ambar" | "rojo" | null;
  /** ¿hay algún actualCost u hoursSpent×tarifa > 0? */
  hasActualCosts: boolean;
}

/** Redondeo a 2 decimales de los valores finales (flags excluidos). */
function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

/** Umbral de color de un índice de desempeño (SPI/CPI). */
function idxTone(idx: number | null): "verde" | "ambar" | "rojo" | null {
  if (idx == null) return null;
  if (idx >= 0.95) return "verde";
  if (idx >= 0.85) return "ambar";
  return "rojo";
}

/**
 * Fracción planificada de una tarea al día de corte (doc §7.1):
 *   clamp((min(ef, corte) − es) / duración, 0, 1) con duración = max(ef − es, 0);
 *   duración 0 (hito o instantaneous) → 1 si ef ≤ corte, 0 si no.
 * (v4.3) exportada para que la curva S de indicators-server reutilice la
 * MISMA fórmula de PV día a día sin duplicar la lógica.
 */
export function plannedFraction(es: number, ef: number, cutoff: number): number {
  const span = Math.max(ef - es, 0);
  if (span <= 0) return ef <= cutoff ? 1 : 0;
  const raw = (Math.min(ef, cutoff) - es) / span;
  return Math.min(1, Math.max(0, raw));
}

/** Punto de entrada del motor EVM (doc §7.1). */
export function computeEvm(input: EvmInput): EvmResult {
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  const rate = input.hourlyRate;
  const todayIdx = input.todayIdx;

  // ---- acumuladores sin redondear ----
  let bac = 0;
  let ev = 0;
  let pv = 0;
  let ac = 0;
  let hasActualCosts = false;

  for (const t of tasks) {
    if (t.budgetCost != null) {
      bac += t.budgetCost;
      ev += t.budgetCost * (t.progressPct / 100);
      pv += t.budgetCost * plannedFraction(t.esDays, t.efDays, todayIdx);
    }
    const actual =
      t.actualCost != null
        ? t.actualCost
        : t.hoursSpent != null && rate != null
          ? t.hoursSpent * rate
          : 0;
    ac += actual;
    if (actual > 0) hasActualCosts = true;
  }

  // ---- índices y proyecciones (doc §7.1) ----
  const sv = ev - pv;
  const cv = ev - ac;
  // sin plan no hay índice: PV = 0 → SPI indefinido (aunque EV > 0)
  const spi = pv > 0 ? ev / pv : null;
  const cpi = ac > 0 ? ev / ac : null;
  const eac = cpi != null && cpi > 0 ? bac / cpi : null;
  const etc = eac != null ? eac - ac : null;
  const vac = eac != null ? bac - eac : null;
  const tcpi = bac - ev > 0 && bac - ac > 0 ? (bac - ev) / (bac - ac) : null;

  return {
    available: bac > 0,
    bac: round2(bac),
    pv: round2(pv),
    ev: round2(ev),
    ac: round2(ac),
    sv: round2(sv),
    cv: round2(cv),
    spi: spi == null ? null : round2(spi),
    cpi: cpi == null ? null : round2(cpi),
    eac: eac == null ? null : round2(eac),
    etc: etc == null ? null : round2(etc),
    vac: vac == null ? null : round2(vac),
    tcpi: tcpi == null ? null : round2(tcpi),
    spiTone: idxTone(spi),
    cpiTone: idxTone(cpi),
    hasActualCosts,
  };
}
