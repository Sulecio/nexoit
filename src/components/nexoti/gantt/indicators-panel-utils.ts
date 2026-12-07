// ===== Indicadores — utilidades puras de fechas/formato (SPEC v4.3 §7.3/§8.1) =====
// Helpers locales del panel de indicadores (PERT/EVM). Reutilizan la aritmética
// UTC pura de gantt-utils (sin DST ni zonas horarias), igual que el CPM.
//
// LIMITACIÓN DOCUMENTADA: el contrato IndicatorsData NO expone los feriados ni
// el calendario laboral personalizado del proyecto, por lo que aquí «día hábil»
// significa estrictamente lunes–viernes. Para las etiquetas y la calculadora
// interactiva del panel la aproximación es aceptable (desvío ± feriados); el
// CPM calculado en el backend sigue siendo la fuente exacta de fechas.

import { epochToIso, epochWeekday, isoToEpoch } from "./gantt-utils";

/**
 * Días hábiles (lun–vie) dentro del rango [startIso, endIso], ambos inclusive.
 * Sigue la convención de duración del CPM: un proyecto que inicia y termina el
 * mismo día hábil dura 1 día (el inicio cuenta como día 1). Devuelve 0 si el
 * fin es anterior al inicio o si alguna fecha es inválida.
 */
export function workingDaysBetween(startIso: string, endIso: string): number {
  const s = isoToEpoch(startIso);
  const e = isoToEpoch(endIso);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return 0;
  let count = 0;
  for (let d = s; d <= e; d++) {
    const wd = epochWeekday(d);
    if (wd >= 1 && wd <= 5) count++;
  }
  return count;
}

/**
 * ISO del n-ésimo día hábil contando startIso como el primero: si startIso es
 * hábil, addWorkingDays(s, 1) = s; si cae en fin de semana salta al siguiente
 * lunes. Es el inverso de workingDaysBetween para duraciones: la fecha de fin
 * de un proyecto de D días que inicia en s es addWorkingDays(s, D).
 * n < 1 se trata como 1; se redondea hacia arriba (una fecha no es fraccionaria).
 */
export function addWorkingDays(startIso: string, n: number): string {
  const s = isoToEpoch(startIso);
  if (!Number.isFinite(s)) return startIso;
  let remaining = Math.max(1, Math.ceil(n));
  let d = s;
  while (remaining > 0) {
    const wd = epochWeekday(d);
    if (wd >= 1 && wd <= 5) remaining--;
    if (remaining > 0) d++;
  }
  return epochToIso(d);
}

/**
 * ISO del día laborable con índice CPM `idx` (0 = projectStart). Los offsets
 * es/ef del backend son half-open [es, ef): la tarea termina el día ef−1, es
 * decir, en addWorkingDays(start, ef) — ver la tabla de tareas críticas.
 */
export function workingDayIndexToIso(startIso: string, idx: number): string {
  return addWorkingDays(startIso, idx + 1);
}

/** Formato monetario NEUTRO (el proyecto es multi-moneda): es-GT, sin símbolo. */
export function fmtMoney(n?: number | null): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("es-GT", { maximumFractionDigits: 0 }).format(n);
}

/** Formato compacto para ejes y tooltips: 1200 → «1.2 k». */
export function fmtCompact(n?: number | null): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("es-GT", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** Techo «bonito» para autoescalar el eje Y de dinero (1·2·2.5·5·10 × 10^k). */
export function niceCeil(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const frac = v / pow;
  const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 2.5 ? 2.5 : frac <= 5 ? 5 : 10;
  return nice * pow;
}
