// ===== Gantt — helpers puros de layout/fechas (sin React) — SPEC v4.2 RF-82 =====
// Todo el mapeo fecha↔píxel del diagrama vive aquí: el componente solo dibuja.
// Aritmética Date.UTC pura (sin DST ni zonas horarias), igual que cpm.ts.

import type { GanttZoom } from "@/lib/nexoti/gantt-types";

/** ms por día natural */
export const MS_DAY = 86_400_000;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

// ---------- fechas ISO ----------

/** "YYYY-MM-DD" → epoch en días UTC. NaN si la fecha es inválida. */
export function isoToEpoch(iso: string): number {
  const m = ISO_DATE_RE.exec(typeof iso === "string" ? iso : "");
  if (!m) return Number.NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  // rechaza desbordes de calendario (p. ej. 2026-02-30)
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return Number.NaN;
  }
  return Math.round(ms / MS_DAY);
}

/** epoch en días UTC → "YYYY-MM-DD" */
export function epochToIso(epoch: number): string {
  const dt = new Date(epoch * MS_DAY);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

/** día de semana ISO (1=lunes … 7=domingo) */
export function epochWeekday(epoch: number): number {
  const g = new Date(epoch * MS_DAY).getUTCDay(); // 0=domingo
  return g === 0 ? 7 : g;
}

const fmtDayMonth = new Intl.DateTimeFormat("es", { day: "numeric", month: "short" });

/** "2026-11-12" → "12 nov" (fechas cortas en español) */
export function formatIsoDate(iso: string): string {
  const e = isoToEpoch(iso);
  if (!Number.isFinite(e)) return iso;
  const parts = fmtDayMonth.formatToParts(new Date(e * MS_DAY));
  const day = parts.find(p => p.type === "day")?.value ?? "";
  const month = (parts.find(p => p.type === "month")?.value ?? "").replace(/\./g, "");
  return `${day} ${month}`.trim();
}

const fmtMonthYear = new Intl.DateTimeFormat("es", { month: "short", year: "numeric" });

/** "2026-11-12" → "nov 2026" (cabecera de meses) */
export function formatMonthYear(iso: string): string {
  const e = isoToEpoch(iso);
  if (!Number.isFinite(e)) return iso;
  const parts = fmtMonthYear.formatToParts(new Date(e * MS_DAY));
  const month = (parts.find(p => p.type === "month")?.value ?? "").replace(/\./g, "");
  const year = parts.find(p => p.type === "year")?.value ?? "";
  return `${month} ${year}`.trim();
}

/** número de semana ISO (algoritmo del jueves) */
export function isoWeekNumber(epoch: number): number {
  const day = epochWeekday(epoch) - 1; // 0=lunes
  const thursday = epoch - day + 3;
  const jan1 = Math.round(Date.UTC(new Date(thursday * MS_DAY).getUTCFullYear(), 0, 1) / MS_DAY);
  return Math.floor((thursday - jan1) / 7) + 1;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

// ---------- escala / zoom (RF-1) ----------

/** px por día natural según el nivel de zoom */
export function dayWidth(zoom: GanttZoom): number {
  if (zoom === "dia") return 34;
  if (zoom === "semana") return 9;
  return 3.2; // mes
}

/** fecha ISO → píxel x (timelineStart = epoch del primer día dibujado) */
export function dateToX(iso: string, timelineStart: number, zoom: GanttZoom): number {
  return (isoToEpoch(iso) - timelineStart) * dayWidth(zoom);
}

/** inversa de dateToX (píxel → fecha ISO) */
export function xToDate(px: number, timelineStart: number, zoom: GanttZoom): string {
  return epochToIso(Math.round(px / dayWidth(zoom)) + timelineStart);
}

// ---------- cabecera temporal (RF-11) ----------

export interface HeaderSeg {
  label: string;
  x: number;
  width: number;
}

function monthStart(epoch: number): number {
  const d = new Date(epoch * MS_DAY);
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / MS_DAY);
}

function nextMonthStart(epoch: number): number {
  const d = new Date(epoch * MS_DAY);
  return Math.round(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / MS_DAY);
}

function mondayOf(epoch: number): number {
  return epoch - (epochWeekday(epoch) - 1);
}

/** segmentos "nov 2026" alineados a inicio de mes */
export function eachMonthHeader(timelineStart: number, timelineEnd: number, dw: number): HeaderSeg[] {
  const out: HeaderSeg[] = [];
  let m = monthStart(timelineStart);
  while (m <= timelineEnd) {
    const nm = nextMonthStart(m);
    const from = Math.max(m, timelineStart);
    const to = Math.min(nm - 1, timelineEnd);
    out.push({
      label: formatMonthYear(epochToIso(m)),
      x: (from - timelineStart) * dw,
      width: (to - from + 1) * dw,
    });
    m = nm;
  }
  return out;
}

/** segmentos semanales (lunes→domingo) etiquetados "S46" */
export function eachWeekHeader(timelineStart: number, timelineEnd: number, dw: number): HeaderSeg[] {
  const out: HeaderSeg[] = [];
  let w = mondayOf(timelineStart);
  while (w <= timelineEnd) {
    const to = Math.min(w + 6, timelineEnd);
    out.push({
      label: `S${isoWeekNumber(w)}`,
      x: (w - timelineStart) * dw,
      width: (to - w + 1) * dw,
    });
    w += 7;
  }
  return out;
}

/** segmentos diarios etiquetados con el día del mes */
export function eachDayHeader(timelineStart: number, timelineEnd: number, dw: number): HeaderSeg[] {
  const out: HeaderSeg[] = [];
  for (let e = timelineStart; e <= timelineEnd; e++) {
    out.push({
      label: String(new Date(e * MS_DAY).getUTCDate()),
      x: (e - timelineStart) * dw,
      width: dw,
    });
  }
  return out;
}

/** ¿día no laborable? (fin de semana según workingDays o feriado) — para el sombreado */
export function isNonWorking(iso: string, workingDays: readonly number[], holidays: readonly string[]): boolean {
  const e = isoToEpoch(iso);
  if (!Number.isFinite(e)) return false;
  if (holidays.includes(iso)) return true;
  return !workingDays.includes(epochWeekday(e));
}

// ---------- límites del timeline ----------
// Desde min(inicio proyecto, primer startDate, baselineStart) − 7 días hasta
// max(fin proyecto, hoy) + 7 días, redondeado a inicio de mes/semana.

export function roundTimelineStart(epoch: number, zoom: GanttZoom): number {
  return zoom === "mes" ? monthStart(epoch) : mondayOf(epoch);
}

export function roundTimelineEnd(epoch: number, zoom: GanttZoom): number {
  return zoom === "mes" ? nextMonthStart(epoch) - 1 : mondayOf(epoch) + 6;
}

// ---------- flechas de dependencia (RF-4) ----------

export type ArrowSide = "left" | "right";

const r2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Path en codo (elbow) para una flecha de dependencia.
 * `arrive` = lado por el que la flecha entra al destino: "left" apunta →
 * (FS/SS), "right" apunta ← (FF/SF). Si el destino queda a la izquierda del
 * punto de partida, el codo baja (`detourY`) para rodear por debajo de la
 * fila de origen y volver a atacar el destino.
 */
export function elbowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  arrive: ArrowSide,
  detourY?: number,
): string {
  const GAP = 9; // acercamiento horizontal final antes de la punta
  const bend = arrive === "left" ? x2 - GAP : x2 + GAP;
  const direct = arrive === "left" ? bend >= x1 + 2 : bend <= x1 - 2;
  if (direct) {
    return `M ${r2(x1)} ${r2(y1)} L ${r2(bend)} ${r2(y1)} L ${r2(bend)} ${r2(y2)} L ${r2(x2)} ${r2(y2)}`;
  }
  // rodea: baja desde el origen, cruza por debajo y entra al destino
  const dy = detourY ?? Math.max(y1, y2) + 18;
  return `M ${r2(x1)} ${r2(y1)} L ${r2(x1)} ${r2(dy)} L ${r2(bend)} ${r2(dy)} L ${r2(bend)} ${r2(y2)} L ${r2(x2)} ${r2(y2)}`;
}
