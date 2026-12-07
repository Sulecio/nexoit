// Nexo TI — Exportación PNG del cronograma (v4.3 F8, RF-86) · 100% cliente
//
// DECISIÓN DE DISEÑO — NO serializar el DOM:
// La vía "obvia" (serializar el <svg> del Gantt a una imagen) NO funciona en
// este proyecto: las barras del componente usan clases Tailwind (fill-*,
// stroke-*) que NO viajan en un SVG standalone — al rasterizarlo fuera del
// documento los estilos se pierden y la imagen sale sin color. En su lugar se
// dibuja un canvas 2D DEDICADO con estilo "impresión": fondo blanco SIEMPRE
// (legibilidad sobre cualquier tema claro/oscuro), la misma geometría de días
// laborables del GanttData y una paleta fija (sin clases CSS).
//
// Escala: día laborable uniforme (los fines de semana/feriados NO ocupan
// ancho — es la escala "pura" del CPM). Ancho máximo 4000px: primero se
// comprime la escala hasta 6px/día; si aún excede (proyectos > ~666 días),
// se recorta la ventana a los primeros 400 días laborables con nota al pie.
import { dateToWorkingDayIndex, workingDayIndexToDate } from "@/lib/nexoti/cpm";
import type { WorkCalendar } from "@/lib/nexoti/cpm";
import type { GanttData, GanttTask } from "@/lib/nexoti/gantt-types";

export interface GanttPngOptions {
  /** título alternativo (por defecto: «CÓDIGO — Nombre del proyecto») */
  title?: string;
}

// ---------- paleta fija (sin clases CSS: ver cabecera) ----------

const INK = "#0f172a"; // texto principal
const MUTED = "#475569"; // texto secundario / barras normales (slate, no azul)
const GRID = "#e2e8f0"; // líneas de grid
const ROW_SEP = "#f1f5f9"; // separadores de fila / zebra
const BAR_DONE = "#1e293b"; // avance (relleno más oscuro)
const CRIT = "#dc2626"; // ruta crítica
const CRIT_DONE = "#7f1d1d"; // avance de críticas
const GHOST_FILL = "#f8fafc";
const GHOST_STROKE = "#cbd5e1"; // línea base fantasma
const ARROW = "#94a3b8"; // flechas de dependencia
const TODAY = "#dc2626";

// ---------- layout ----------

const FONT = "12px system-ui, sans-serif";
const FONT_SMALL = "10px system-ui, sans-serif";
const FONT_TITLE = "bold 16px system-ui, sans-serif";

const MARGIN = 24;
const WBS_W = 52;
const TITLE_W = 200;
const ASSIGNEE_W = 110;
const LEFT_W = WBS_W + TITLE_W + ASSIGNEE_W;
const CHART_GAP = 16;
const ROW_H = 30;
const BAR_H = 14;
const TOP_H = 68; // cabecera (título + meta) + eje de fechas
const FOOTER_H = 30;
const MAX_W = 4000;
const MIN_PX = 6;
const WINDOW_DAYS = 400;

const HEALTH_LABELS: Record<string, string> = {
  verde: "salud verde",
  ambar: "salud ámbar",
  rojo: "salud roja",
  sin_datos: "sin planificación",
};

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

/** "1,2,3,4,5" → [1,2,3,4,5] (parse cliente del calendario, tolerante). */
function parseWorkingDaysClient(raw: string | null | undefined): number[] {
  if (!raw) return [1, 2, 3, 4, 5];
  const days = raw
    .split(",")
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
  return days.length > 0 ? days : [1, 2, 3, 4, 5];
}

/** Comparator WBS numérico por tuplas ("1.2.10" > "1.2.9"; sin código → al final). */
function compareWbs(a: string, b: string): number {
  const pa = a ? a.split(".").map(Number) : [Number.POSITIVE_INFINITY];
  const pb = b ? b.split(".").map(Number) : [Number.POSITIVE_INFINITY];
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const d = (pa[i] ?? -1) - (pb[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

/** Rectángulo redondeado sin depender de CanvasRenderingContext2D.roundRect. */
function rrect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Rombo de hito centrado en (cx, cy). */
function diamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  s: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - s);
  ctx.lineTo(cx + s, cy);
  ctx.lineTo(cx, cy + s);
  ctx.lineTo(cx - s, cy);
  ctx.closePath();
}

/** Trunca con "…" para caber en maxPx píxeles con la fuente activa. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxPx: number): string {
  if (ctx.measureText(text).width <= maxPx) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxPx) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

/**
 * Rasteriza el cronograma a PNG y lo descarga
 * (`{code}-gantt-YYYYMMDD.png` vía <a download> + ObjectURL revocado).
 */
export async function exportGanttPng(data: GanttData, opts: GanttPngOptions = {}): Promise<void> {
  const { project, summary } = data;
  const cal: WorkCalendar = {
    workingDays: parseWorkingDaysClient(project.workingDays),
    holidays: project.holidays,
  };
  const projectStart = summary.projectStart;
  if (!projectStart) {
    throw new Error("El cronograma no tiene fecha de inicio: agrega tareas con duración");
  }

  // ---- orden y escala (día laborable uniforme) ----
  const tasks = [...data.tasks].sort(
    (a: GanttTask, b: GanttTask) =>
      a.esDays - b.esDays || compareWbs(a.wbsCode, b.wbsCode) || a.title.localeCompare(b.title),
  );
  const maxEf = tasks.reduce((m, t) => Math.max(m, t.efDays), 0);
  const totalDays = Math.max(summary.durationDays, maxEf) + 2; // aire a la derecha
  let pxPerDay = clamp(24 - Math.floor(totalDays / 30) * 2, 8, 24);
  if (totalDays * pxPerDay > MAX_W) pxPerDay = Math.max(MIN_PX, Math.floor(MAX_W / totalDays));
  let visibleDays = totalDays;
  if (visibleDays * pxPerDay > MAX_W) {
    // imposible incluso al mínimo: ventana [0, 400] días laborables
    visibleDays = WINDOW_DAYS;
  }

  const chartX = MARGIN + LEFT_W + CHART_GAP;
  const chartW = visibleDays * pxPerDay;
  const width = chartX + chartW + MARGIN;
  const y0 = MARGIN + TOP_H;
  const height = y0 + tasks.length * ROW_H + FOOTER_H + MARGIN;
  if (tasks.length === 0) throw new Error("El proyecto no tiene tareas que exportar");

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Este navegador no soporta canvas 2D");

  const dayX = (d: number): number => chartX + d * pxPerDay;
  const rowY = (i: number): number => y0 + i * ROW_H;

  // ---- fondo blanco SIEMPRE (estilo impresión, legible en cualquier tema) ----
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // ---- cabecera: título + meta (fecha de exportación + salud) ----
  const todayIso = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = INK;
  ctx.font = FONT_TITLE;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  const title = opts.title ?? `${project.code} — ${project.name}`;
  ctx.fillText(fitText(ctx, title, width - MARGIN * 2), MARGIN, MARGIN + 14);
  ctx.font = FONT;
  ctx.fillStyle = MUTED;
  const meta = `Exportado: ${todayIso} · ${HEALTH_LABELS[summary.health] ?? summary.health} · ${summary.durationDays} días laborables · Fin calculado: ${summary.projectFinish ?? "—"}`;
  ctx.fillText(fitText(ctx, meta, width - MARGIN * 2), MARGIN, MARGIN + 36);

  // ---- grid vertical: línea cada 5 días laborables, fecha ISO cada 10 ----
  ctx.font = FONT_SMALL;
  for (let d = 0; d <= visibleDays; d += 5) {
    const x = dayX(d);
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, y0);
    ctx.lineTo(x + 0.5, y0 + tasks.length * ROW_H);
    ctx.stroke();
    if (d % 10 === 0 && (d < visibleDays || visibleDays % 10 === 0)) {
      ctx.fillStyle = MUTED;
      const iso = workingDayIndexToDate(projectStart, d, cal);
      ctx.fillText(iso, x + 3, y0 - 8);
    }
  }

  // ---- separadores de fila + tabla izquierda (WBS · título · responsable) ----
  tasks.forEach((t, i) => {
    const y = rowY(i);
    if (i % 2 === 1) {
      ctx.fillStyle = ROW_SEP;
      ctx.fillRect(MARGIN, y, canvas.width - MARGIN * 2, ROW_H);
    }
    ctx.fillStyle = MUTED;
    ctx.font = FONT_SMALL;
    ctx.fillText(t.wbsCode || "—", MARGIN + 4, y + ROW_H / 2 + 4);
    ctx.fillStyle = INK;
    ctx.font = FONT;
    // título truncado a 28 caracteres (spec F8)
    const title28 = t.title.length > 28 ? `${t.title.slice(0, 28)}…` : t.title;
    ctx.fillText(fitText(ctx, title28, TITLE_W - 12), MARGIN + WBS_W, y + ROW_H / 2 + 4);
    ctx.fillStyle = MUTED;
    ctx.font = FONT_SMALL;
    ctx.fillText(
      fitText(ctx, t.assigneeName ?? "—", ASSIGNEE_W - 8),
      MARGIN + WBS_W + TITLE_W,
      y + ROW_H / 2 + 4,
    );
  });
  // línea vertical que separa tabla y área de barras
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(chartX - CHART_GAP / 2 + 0.5, y0);
  ctx.lineTo(chartX - CHART_GAP / 2 + 0.5, y0 + tasks.length * ROW_H);
  ctx.stroke();

  // ---- línea base fantasma (antes de las barras: queda detrás) ----
  tasks.forEach((t, i) => {
    if (!t.baselineStart || !t.baselineFinish) return;
    const b0 = dateToWorkingDayIndex(projectStart, t.baselineStart, cal);
    const b1 = dateToWorkingDayIndex(projectStart, t.baselineFinish, cal);
    const x = dayX(b0);
    const w = Math.max((b1 + 1 - b0) * pxPerDay, 3);
    const y = rowY(i) + (ROW_H - BAR_H) / 2;
    ctx.fillStyle = GHOST_FILL;
    ctx.strokeStyle = GHOST_STROKE;
    ctx.lineWidth = 1;
    rrect(ctx, x, y, w, BAR_H, 2);
    ctx.fill();
    ctx.stroke();
  });

  // ---- flechas de dependencia simplificadas: FS solamente, rectas y grises ----
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const rowIndex = new Map(tasks.map((t, i) => [t.id, i]));
  ctx.strokeStyle = ARROW;
  ctx.fillStyle = ARROW;
  ctx.lineWidth = 1;
  for (const dep of data.dependencies) {
    if (dep.type !== "FS") continue;
    const p = byId.get(dep.from);
    const s = byId.get(dep.to);
    const pi = rowIndex.get(dep.from);
    const si = rowIndex.get(dep.to);
    if (!p || !s || pi == null || si == null) continue;
    const x1 = dayX(p.efDays);
    const y1 = rowY(pi) + ROW_H / 2;
    const x2 = dayX(s.esDays);
    const y2 = rowY(si) + ROW_H / 2;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    // punta de flecha orientada según la dirección de la línea
    const ang = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - 6 * Math.cos(ang - 0.4), y2 - 6 * Math.sin(ang - 0.4));
    ctx.lineTo(x2 - 6 * Math.cos(ang + 0.4), y2 - 6 * Math.sin(ang + 0.4));
    ctx.closePath();
    ctx.fill();
  }

  // ---- barras: críticas #dc2626, normales slate #475569, avance más oscuro ----
  tasks.forEach((t, i) => {
    const y = rowY(i) + (ROW_H - BAR_H) / 2;
    if (t.isMilestone) {
      diamond(ctx, dayX(t.esDays) + pxPerDay / 2, y + BAR_H / 2, 7);
      ctx.fillStyle = t.critical ? CRIT : INK;
      ctx.fill();
      return;
    }
    const x = dayX(t.esDays);
    const w = Math.max(t.durationDays * pxPerDay, 3);
    const base = t.critical ? CRIT : MUTED;
    ctx.fillStyle = base;
    rrect(ctx, x, y, w, BAR_H, 3);
    ctx.fill();
    const done = (w * clamp(t.progressPct, 0, 100)) / 100;
    if (done >= 1) {
      ctx.fillStyle = t.critical ? CRIT_DONE : BAR_DONE;
      rrect(ctx, x, y, done, BAR_H, 3);
      ctx.fill();
    }
  });

  // ---- línea de hoy (solo si cae dentro del rango dibujado) ----
  const todayIdx = dateToWorkingDayIndex(projectStart, todayIso, cal);
  if (todayIso >= projectStart && todayIdx <= visibleDays) {
    const x = dayX(todayIdx) + 0.5;
    ctx.save();
    ctx.strokeStyle = TODAY;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y0 + tasks.length * ROW_H);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = TODAY;
    ctx.font = FONT_SMALL;
    ctx.fillText("Hoy", x + 3, y0 - 8);
  }

  // ---- pie: conteos + escala (y nota si se recortó la ventana) ----
  ctx.fillStyle = MUTED;
  ctx.font = FONT_SMALL;
  ctx.fillText(
    `Nexo TI · ${tasks.length} tareas · ${summary.criticalCount} críticas · escala ${pxPerDay}px/día laborable`,
    MARGIN,
    height - MARGIN - 6,
  );
  if (visibleDays < totalDays) {
    const note = `Rango recortado a los primeros ${WINDOW_DAYS} días laborables de ${totalDays}`;
    ctx.textAlign = "right";
    ctx.fillText(note, canvas.width - MARGIN, height - MARGIN - 6);
    ctx.textAlign = "left";
  }

  // ---- descarga: canvas.toBlob → <a download> (ObjectURL revocado) ----
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("No se pudo generar la imagen PNG");
  const ymd = todayIso.replace(/-/g, "");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${project.code}-gantt-${ymd}.png`;
  a.click();
  URL.revokeObjectURL(url);
}
