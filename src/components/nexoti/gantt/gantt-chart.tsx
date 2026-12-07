"use client";
// ===== Diagrama de Gantt interactivo — SPEC v4.2 RF-82 (F3) + v4.3 F7 =====
// SVG propio + framer-motion, sin dependencias nuevas (decisión §6.2).
//
// v4.3 (F7) edición por arrastre (SOLO desktop/ratón):
//   · mover barra horizontalmente  → onTaskSchedule({ startDate }) → el server
//     lo traduce a constraint «no_iniciar_antes» + constraintDate (mover = anclar).
//   · redimensionar borde derecho   → onTaskSchedule({ durationDays }) → cambia
//     durationValue en la unidad actual de la tarea.
//   · umbral de activación 8px, snap a día laborable, fantasma + guía vertical,
//     Escape cancela, y la posición final SIEMPRE es la que devuelve el backend
//     (el server es la fuente única de verdad; la versión visual nunca toca data).
//   · táctil/móvil: SIN arrastre (doc F7 por imprecisión) — el tap abre el Sheet.
//
// Arquitectura (RF-12): un único contenedor con scroll nativo (overflow-auto,
// scroll táctil gratis). La columna de etiquetas y la esquina de la cabecera
// son sticky (left/top) y conviven con UN solo <svg> que contiene todas las
// barras y flechas — así las flechas pueden cruzar filas. Las filas (labels
// HTML absolutos + grupos SVG) se animan en Y con framer-motion al colapsar.

import { AnimatePresence, motion } from "framer-motion";
import { ChartGantt, ChevronDown, ChevronRight, X } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";

import { EmptyState } from "@/components/nexoti/page-parts";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
// (v4.5.1, RF-130) término de glosario con ayuda inmediata (nivel 3)
import { HelpTerm } from "@/components/nexoti/help/help-term";
import {
  CONSTRAINT_TYPE_LABELS,
  DEP_TYPE_LABELS,
  PRIORITIES,
  TASK_STATUS,
  genericStatusBadge,
  label as lbl,
  priorityBadge,
} from "@/lib/nexoti/constants";
import {
  GANTT_ZOOM_LEVELS,
  GANTT_ZOOM_LABELS,
  type GanttData,
  type GanttTask,
  type GanttZoom,
} from "@/lib/nexoti/gantt-types";
// motor CPM puro (sin BD/React): seguro de importar en cliente para la
// aritmética de días laborables del teclado (Alt+flechas, v4.3 F7)
import { workingDayIndexToDate } from "@/lib/nexoti/cpm";
import { cn } from "@/lib/utils";
import {
  MS_DAY,
  clamp,
  dayWidth,
  eachDayHeader,
  eachMonthHeader,
  eachWeekHeader,
  elbowPath,
  epochToIso,
  formatIsoDate,
  isNonWorking,
  isoToEpoch,
  roundTimelineEnd,
  roundTimelineStart,
  type ArrowSide,
  type HeaderSeg,
} from "./gantt-utils";

// ---------- constantes de layout ----------

const ROW_H = 36; // altura de fila
const BAR_H = 18; // altura de barra
const MONTH_H = 24; // fila de meses de la cabecera
const SUB_H = 20; // fila de días/semanas de la cabecera
const LABEL_W_BASE = 148; // ancho etiquetas en móvil (<640px)
const LABEL_W_SM = 256; // ancho etiquetas en escritorio
const TIP_W = 288; // ancho estimado del tooltip (w-72)
const ARROW_ID = "gx-arrow";
const ARROW_CRIT_ID = "gx-arrow-crit";

// ---------- edición por arrastre (v4.3 F7) ----------
const DRAG_THRESHOLD_PX = 8; // umbral de activación (drag commence, doc F7)
const DRAG_EDGE_PX = 8; // ancho de la zona de redimensión en el borde derecho
const DRAG_MAX_DAYS = 3650; // límite de durationDays del endpoint /schedule

export interface GanttChartProps {
  data: GanttData;
  /** abre el detalle de la tarea (Sheet del padre) al clic/tap en barra o fila */
  onSelectTask?: (taskId: string) => void;
  /**
   * (v4.3 F7) confirmación de un drop / Alt+flechas: el padre hace el POST
   * /api/tasks/[id]/schedule, invalida y muestra el toast con «Deshacer».
   * Presente → las barras son arrastrables (solo ratón) y ganan Alt+flechas.
   */
  onTaskSchedule?: (taskId: string, change: { startDate?: string; durationDays?: number }) => void;
  className?: string;
}

// ---------- modelos internos ----------

interface BarGeom {
  x: number;
  w: number;
}

/** modo de edición por arrastre (v4.3 F7) */
type DragMode = "move" | "resize";

/** geometría inmutable de la barra al iniciar un arrastre (px del espacio SVG) */
interface BarDragInfo {
  taskId: string;
  isMilestone: boolean;
  /** y de la fila (dónde dibujar el fantasma) */
  rowY: number;
  /** x/w de la barra original */
  barX: number;
  barW: number;
  /** duración actual en días laborables (para la etiqueta «3 d → 5 d») */
  origDurationDays: number;
  /** ISO de inicio actual (para la etiqueta «12 nov → 15 nov») */
  origStartIso: string;
}

interface RowModel {
  task: GanttTask;
  y: number;
  bar: BarGeom | null;
  baseline: BarGeom | null;
  /** barra resumen del padre colapsado (RF-8) */
  rollup: { x: number; w: number; progress: number } | null;
  /** x central del rombo (solo hitos) */
  milestoneCx: number | null;
  /** la fila abarca hoy (matiz sutil de fondo) */
  todayRow: boolean;
}

interface ArrowModel {
  id: string;
  d: string;
  critical: boolean;
  lagDays: number;
  lx: number;
  ly: number;
  lAnchor: "start" | "end";
}

// ---------- helpers de presentación (sin estado) ----------

function barAriaLabel(t: GanttTask): string {
  const tipo = t.isMilestone ? "Hito" : "Tarea";
  const fechas =
    t.startDate && t.endDate
      ? `del ${formatIsoDate(t.startDate)} al ${formatIsoDate(t.endDate)}`
      : "sin fechas";
  return `${tipo} ${t.wbsCode || ""} ${t.title}, días ${t.esDays} a ${t.efDays}, ${fechas}` +
    `${t.critical ? ", crítica" : ""}, avance ${t.progressPct} %` +
    `, responsable ${t.assigneeName ?? "sin asignar"}`;
}

/** puntos del rombo de hito centrado en (cx, cy) */
function diamondPts(cx: number, cy: number, size: number): string {
  const h = size / 2;
  return `${cx} ${cy - h}, ${cx + h} ${cy}, ${cx} ${cy + h}, ${cx - h} ${cy}`;
}

// ---------- helpers de arrastre (puros, v4.3 F7) ----------

/** ancho de la zona de redimensión según el tamaño de la barra */
function resizeEdgeWidth(barW: number): number {
  return Math.min(DRAG_EDGE_PX, Math.max(barW / 2, 2));
}

/** coordenada x (espacio SVG, 1:1 px) de un evento de puntero sobre una barra */
function pointerSvgX(el: SVGGElement, clientX: number): number {
  const svg = el.ownerSVGElement;
  if (!svg) return 0;
  return clientX - svg.getBoundingClientRect().left;
}

/** avanza el epoch natural hasta el siguiente día laborable (snap de caída) */
function snapForwardToWorking(
  epoch: number,
  workingDays: readonly number[],
  holidays: readonly string[],
): number {
  if (workingDays.length === 0) return epoch;
  let e = epoch;
  let guard = 0;
  while (guard++ < 400 && isNonWorking(epochToIso(e), workingDays, holidays)) e += 1;
  return e;
}

/** días laborables dentro del rango natural [from, to] (inclusive) */
function countWorkingDays(
  from: number,
  to: number,
  workingDays: readonly number[],
  holidays: readonly string[],
): number {
  if (to < from) return 0;
  let n = 0;
  for (let e = from; e <= to; e++) {
    if (!isNonWorking(epochToIso(e), workingDays, holidays)) n += 1;
  }
  return n;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const onChange = (): void => setMatches(m.matches);
    onChange();
    m.addEventListener("change", onChange);
    return () => m.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

// ---------- fila de etiquetas (columna HTML sticky) ----------

interface LabelRowProps {
  task: GanttTask;
  y: number;
  stripe: boolean;
  hovered: boolean;
  todayRow: boolean;
  collapsed: boolean;
  onHover: (id: string | null) => void;
  onToggle: (id: string) => void;
  onSelect: (task: GanttTask) => void;
}

const LabelRow = memo(function LabelRow({
  task, y, stripe, hovered, todayRow, collapsed, onHover, onToggle, onSelect,
}: LabelRowProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ opacity: { duration: 0.2 }, y: { duration: 0.18, ease: "easeOut" } }}
      className={cn(
        "absolute inset-x-0 top-0 flex cursor-pointer items-center gap-1 border-b border-border/40 pr-2 transition-colors",
        hovered
          ? "bg-muted/40"
          : todayRow
            ? "bg-primary/5 hover:bg-muted/30"
            : stripe
              ? "bg-muted/20 hover:bg-muted/30"
              : "bg-background hover:bg-muted/30",
      )}
      style={{ height: ROW_H, paddingLeft: 4 + task.depth * 14 }}
      onMouseEnter={() => onHover(task.id)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onSelect(task)}
    >
      {task.hasChildren ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggle(task.id); }}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expandir ${task.title}` : `Colapsar ${task.title}`}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {collapsed
            ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
      ) : (
        <span className="h-5 w-5 shrink-0" aria-hidden="true" />
      )}
      <span className="w-[44px] shrink-0 truncate text-[10px] font-medium tabular-nums text-muted-foreground">
        {task.wbsCode || "·"}
      </span>
      <span className="truncate text-xs">{task.title}</span>
    </motion.div>
  );
});

// ---------- fila de barras (grupo SVG dentro del lienzo único) ----------

interface BarRowProps {
  model: RowModel;
  totalW: number;
  stripe: boolean;
  hovered: boolean;
  delay: number;
  /** (v4.3 F7) el padre habilita la edición por arrastre (solo desktop) */
  canSchedule: boolean;
  /** esta barra está siendo arrastrada: se atenúa (el fantasma lo dibuja el padre) */
  dragging: boolean;
  onHover: (id: string | null) => void;
  onOpenTip: (task: GanttTask, el: Element) => void;
  onSelect: (task: GanttTask) => void;
  onBarPointerDown: (e: ReactPointerEvent<SVGGElement>, info: BarDragInfo) => void;
  onBarPointerMove: (e: ReactPointerEvent<SVGGElement>) => void;
  onBarPointerUp: (e: ReactPointerEvent<SVGGElement>) => void;
  onBarPointerCancel: (e: ReactPointerEvent<SVGGElement>) => void;
  onScheduleKey: (task: GanttTask, kind: DragMode, dir: 1 | -1) => void;
}

const BarRow = memo(function BarRow({
  model, totalW, stripe, hovered, delay, canSchedule, dragging,
  onHover, onOpenTip, onSelect,
  onBarPointerDown, onBarPointerMove, onBarPointerUp, onBarPointerCancel, onScheduleKey,
}: BarRowProps) {
  const { task, y, bar, baseline, rollup, milestoneCx } = model;
  const critical = task.critical;
  const isDone = task.status === "hecha";
  const isCancelled = task.status === "cancelada";
  const barY = (ROW_H - BAR_H) / 2;
  const cy = ROW_H / 2;

  // v4.3 F7: el arrastre solo donde el padre lo habilita; la barra resumen
  // (rollup) de un padre colapsado es un agregado y nunca se arrastra
  const scheduleOn = canSchedule && !rollup;
  const dragInfo: BarDragInfo | null =
    scheduleOn && bar
      ? {
          taskId: task.id,
          isMilestone: task.isMilestone,
          rowY: y,
          barX: bar.x,
          barW: bar.w,
          origDurationDays: task.durationDays,
          origStartIso: task.startDate ?? "",
        }
      : null;

  //    props comunes del grupo interactivo (RF-17: foco + teclado)
  const interactive = {
    tabIndex: 0,
    role: "img",
    "aria-label": barAriaLabel(task),
    ...(scheduleOn
      ? {
          // v4.3 F7: atajos de reprogramación por teclado (solo si se puede editar)
          "aria-keyshortcuts": task.isMilestone
            ? "Alt+ArrowLeft Alt+ArrowRight"
            : "Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight",
        }
      : {}),
    className: cn(
      "group outline-none",
      scheduleOn ? "cursor-grab" : "cursor-pointer",
      dragging && "opacity-40",
    ),
    onClick: (e: ReactMouseEvent<SVGGElement>) => {
      onOpenTip(task, e.currentTarget);
      onSelect(task);
    },
    onMouseEnter: (e: ReactMouseEvent<SVGGElement>) => {
      onHover(task.id);
      onOpenTip(task, e.currentTarget);
    },
    onMouseLeave: () => onHover(null),
    onFocus: (e: ReactFocusEvent<SVGGElement>) => onOpenTip(task, e.currentTarget),
    onKeyDown: (e: ReactKeyboardEvent<SVGGElement>) => {
      // v4.3 F7: Alt+←/→ mueve 1 día · Alt+Shift+←/→ redimensiona ±1 día
      if (scheduleOn && e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        onScheduleKey(task, e.shiftKey ? "resize" : "move", e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelect(task);
      }
    },
    // v4.3 F7: arrastre con ratón (pointerdown captura; ver padre)
    ...(dragInfo
      ? {
          onPointerDown: (e: ReactPointerEvent<SVGGElement>) => onBarPointerDown(e, dragInfo),
          onPointerMove: onBarPointerMove,
          onPointerUp: onBarPointerUp,
          onPointerCancel: onBarPointerCancel,
        }
      : {}),
  };

  return (
    <motion.g
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      transition={{ opacity: { duration: 0.2, delay }, y: { duration: 0.18, ease: "easeOut" } }}
    >
      {/* fondo de fila: franjas alternas + hover + matiz de "hoy" (RF-12) */}
      <rect
        x={0} y={0} width={totalW} height={ROW_H}
        className={hovered
          ? "fill-muted/40"
          : model.todayRow
            ? "fill-primary/5"
            : stripe
              ? "fill-muted/20"
              : "fill-transparent"}
        onMouseEnter={() => onHover(task.id)}
        onMouseLeave={() => onHover(null)}
      />
      {bar && (
        <motion.g
          initial={{ opacity: 0, scaleX: 0.9 }}
          animate={{ opacity: 1, scaleX: 1 }}
          transition={{ duration: 0.25, delay }}
          style={{ transformBox: "fill-box", transformOrigin: "left center" }}
        >
          {/* línea base fantasma, detrás de la barra real (RF-7) */}
          {baseline && (
            <rect
              x={baseline.x} y={ROW_H - 7} width={baseline.w} height={5} rx={1}
              className="fill-muted-foreground/25"
            />
          )}

          {task.isMilestone ? (
            // hito: rombo centrado en startDate (RF-3)
            <g {...interactive}>
              <rect
                x={(milestoneCx ?? bar.x) - 10} y={cy - 10} width={20} height={20} rx={3}
                className="pointer-events-none opacity-0 transition-opacity group-focus-visible:opacity-100"
                fill="none" stroke="var(--ring)" strokeWidth={1.5}
              />
              <polygon
                points={diamondPts(milestoneCx ?? bar.x, cy, 12)}
                className={critical ? "fill-destructive stroke-destructive" : "fill-primary stroke-primary"}
                strokeWidth={1.2}
              />
              {task.startDate && (
                <text
                  x={milestoneCx ?? bar.x} y={ROW_H - 3} textAnchor="middle" fontSize={8.5}
                  className="pointer-events-none fill-muted-foreground"
                >
                  {formatIsoDate(task.startDate)}
                </text>
              )}
            </g>
          ) : rollup ? (
            // barra resumen del padre colapsado (RF-8): min es → max ef ponderado
            <g {...interactive}>
              <rect
                x={rollup.x - 2} y={barY - 2} width={rollup.w + 4} height={BAR_H + 4} rx={3.5}
                className="pointer-events-none opacity-0 transition-opacity group-focus-visible:opacity-100"
                fill="none" stroke="var(--ring)" strokeWidth={1.5}
              />
              <rect
                x={rollup.x} y={cy - 4} width={rollup.w} height={8} rx={1.5}
                className="fill-primary/30 stroke-primary/70" strokeWidth={1}
              />
              <rect
                x={rollup.x} y={cy - 1.5}
                width={Math.max((rollup.w * rollup.progress) / 100, 0)}
                height={3} className="fill-primary/70"
              />
              {/* remates de la barra resumen */}
              <polygon points={`${rollup.x} ${cy - 5}, ${rollup.x} ${cy + 5}, ${rollup.x + 4} ${cy}`} className="fill-primary/60" />
              <polygon points={`${rollup.x + rollup.w} ${cy - 5}, ${rollup.x + rollup.w} ${cy + 5}, ${rollup.x + rollup.w - 4} ${cy}`} className="fill-primary/60" />
            </g>
          ) : (
            // barra normal con % de avance (RF-2)
            <g {...interactive}>
              <rect
                x={bar.x - 2.5} y={barY - 2.5} width={bar.w + 5} height={BAR_H + 5} rx={3.5}
                className="pointer-events-none opacity-0 transition-opacity group-focus-visible:opacity-100"
                fill="none" stroke="var(--ring)" strokeWidth={1.5}
              />
              <rect
                x={bar.x} y={barY} width={bar.w} height={BAR_H} rx={2}
                className={cn(
                  isCancelled
                    ? "fill-muted stroke-muted-foreground"
                    : critical
                      ? "fill-destructive/20 stroke-destructive"
                      : "fill-primary/20 stroke-primary/60",
                )}
                strokeWidth={task.status === "en_progreso" ? 2 : 1}
                strokeDasharray={isCancelled ? "4 3" : task.degraded ? "4 2" : undefined}
              />
              {task.progressPct > 0 && !isCancelled && (
                <rect
                  x={bar.x} y={barY}
                  width={(bar.w * task.progressPct) / 100} height={BAR_H} rx={2}
                  className={critical ? "fill-destructive/60" : isDone ? "fill-primary/70" : "fill-primary"}
                />
              )}
              {isDone && (
                <path
                  d={`M ${bar.x + 4} ${cy} l 2.5 2.5 l 4.5 -5`}
                  fill="none" stroke="var(--primary-foreground)"
                  strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round"
                  className="pointer-events-none"
                />
              )}
              {/* zona de redimensión: borde derecho de la barra (v4.3 F7, solo ratón) */}
              {scheduleOn && !task.isMilestone && (
                <rect
                  x={bar.x + bar.w - resizeEdgeWidth(bar.w)}
                  y={barY - 4}
                  width={resizeEdgeWidth(bar.w)}
                  height={BAR_H + 8}
                  fill="transparent"
                  className="cursor-ew-resize"
                />
              )}
            </g>
          )}
        </motion.g>
      )}
    </motion.g>
  );
});

// ---------- tooltip (RF-9) ----------

function TipRow({ k, v, tone }: { k: string; v: string; tone?: "danger" }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{k}</dt>
      <dd className={cn("text-right font-medium", tone === "danger" && "text-destructive")}>{v}</dd>
    </div>
  );
}

// ============================================================ componente principal

export function GanttChart({ data, onSelectTask, onTaskSchedule, className }: GanttChartProps) {
  const { project, tasks, dependencies, summary } = data;
  const isDesktop = useMediaQuery("(min-width: 640px)");
  const canSchedule = typeof onTaskSchedule === "function";

  // ---- estado de UI ----
  const [zoomSel, setZoomSel] = useState<GanttZoom>("semana");
  const zoom: GanttZoom = isDesktop ? zoomSel : "semana"; // móvil fijo (G3)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const [tip, setTip] = useState<{ id: string; cx: number; top: number; h: number } | null>(null);

  // ---- v4.3 F7: estado del arrastre (la versión visual NUNCA toca data) ----
  const [drag, setDrag] = useState<{
    info: BarDragInfo;
    mode: DragMode;
    /** epoch natural del inicio original (ancla del redimensionado) */
    origStartEpoch: number;
    /** epoch destino (columna de caída, ya con snap a laborable) */
    targetEpoch: number;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const lastProjectRef = useRef<string | null>(null);
  // arrastre en curso (ref: guards en callbacks sin re-crearlos)
  const pendingDragRef = useRef<{
    info: BarDragInfo;
    mode: DragMode;
    pointerId: number;
    startClientX: number;
    startSvgX: number;
    origStartEpoch: number;
    origEndEpoch: number;
    active: boolean;
    targetEpoch: number;
  } | null>(null);
  const dragActiveRef = useRef(false);
  const lastDragEndAtRef = useRef(0);
  const [todayEpoch] = useState(() => Math.floor(Date.now() / MS_DAY));
  const todayIso = epochToIso(todayEpoch);

  // ---- calendario ----
  const workingDaysArr = useMemo(
    () =>
      project.workingDays
        .split(",")
        .map((s) => parseInt(s, 10))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7),
    [project.workingDays],
  );

  // ---- timeline (RF-1): min(inicios) − 7d … max(fin, hoy) + 7d, redondeado ----
  const dw = dayWidth(zoom);
  const timeline = useMemo(() => {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    const see = (iso: string | null): void => {
      const e = isoToEpoch(iso ?? "");
      if (Number.isFinite(e)) {
        if (e < min) min = e;
        if (e > max) max = e;
      }
    };
    see(project.startDate);
    see(summary.projectFinish);
    for (const t of tasks) {
      see(t.startDate);
      see(t.endDate);
      see(t.baselineStart);
      see(t.baselineFinish);
    }
    if (!Number.isFinite(min)) min = todayEpoch;
    max = Number.isFinite(max) ? Math.max(max, todayEpoch) : todayEpoch;
    const s = roundTimelineStart(min - 7, zoom);
    const e = roundTimelineEnd(max + 7, zoom);
    return { start: s, end: e, width: (e - s + 1) * dayWidth(zoom) };
  }, [project.startDate, summary.projectFinish, tasks, todayEpoch, zoom]);

  const totalW = timeline.width;

  // epoch natural del día laborable 0 del proyecto (clamp inferior del arrastre:
  // el CPM nunca permite índices negativos — dateToWorkingDayIndex clampa a 0)
  const minEpoch = useMemo(() => {
    const e = summary.projectStart ? isoToEpoch(summary.projectStart) : Number.NaN;
    return Number.isFinite(e) ? e : timeline.start;
  }, [summary.projectStart, timeline.start]);

  // ---- WBS: colapso (RF-8) ----
  const childrenMap = useMemo(() => {
    const m = new Map<string, GanttTask[]>();
    for (const t of tasks) {
      if (!t.parentId) continue;
      const arr = m.get(t.parentId);
      if (arr) arr.push(t);
      else m.set(t.parentId, [t]);
    }
    return m;
  }, [tasks]);

  const tasksById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  /** todos los descendientes (cualquier profundidad), no solo hijos directos */
  const descendantsOf = useCallback(
    (id: string): GanttTask[] => {
      const out: GanttTask[] = [];
      const walk = (pid: string): void => {
        for (const c of childrenMap.get(pid) ?? []) {
          out.push(c);
          walk(c.id);
        }
      };
      walk(id);
      return out;
    },
    [childrenMap],
  );

  const hiddenIds = useMemo(() => {
    const s = new Set<string>();
    for (const id of collapsed) {
      for (const t of descendantsOf(id)) s.add(t.id);
    }
    return s;
  }, [collapsed, descendantsOf]);

  const visibleTasks = useMemo(
    () => tasks.filter((t) => !hiddenIds.has(t.id) && (!onlyCritical || t.critical)),
    [tasks, hiddenIds, onlyCritical],
  );

  // ---- barras resumen de padres colapsados: min es → max ef, progreso ponderado ----
  const rollups = useMemo(() => {
    const m = new Map<string, { x: number; w: number; progress: number }>();
    for (const t of visibleTasks) {
      if (!t.hasChildren || !collapsed.has(t.id)) continue;
      const descs = descendantsOf(t.id).filter(
        (x): x is GanttTask & { startDate: string; endDate: string } =>
          typeof x.startDate === "string" && typeof x.endDate === "string",
      );
      if (descs.length === 0) continue;
      let minE = Number.POSITIVE_INFINITY;
      let maxE = Number.NEGATIVE_INFINITY;
      let total = 0;
      let done = 0;
      for (const x of descs) {
        const s = isoToEpoch(x.startDate);
        const e = isoToEpoch(x.endDate);
        if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
        if (s < minE) minE = s;
        if (e > maxE) maxE = e;
        total += x.durationDays;
        done += x.durationDays * x.progressPct;
      }
      if (!Number.isFinite(minE)) continue;
      m.set(t.id, {
        x: (minE - timeline.start) * dw,
        w: Math.max((maxE - minE + 1) * dw, 3),
        progress: total > 0 ? done / total : 0,
      });
    }
    return m;
  }, [visibleTasks, collapsed, descendantsOf, timeline.start, dw]);

  // ---- geometría de filas ----
  const rowModels = useMemo<RowModel[]>(() => {
    const geom = (a: string | null, b: string | null): BarGeom | null => {
      if (!a || !b) return null;
      const s = isoToEpoch(a);
      const e = isoToEpoch(b);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) return null;
      return { x: (s - timeline.start) * dw, w: Math.max((e - s + 1) * dw, 2.5) };
    };
    return visibleTasks.map((task, i) => {
      const bar = geom(task.startDate, task.endDate);
      const todayRow =
        !!task.startDate && !!task.endDate && task.startDate <= todayIso && todayIso <= task.endDate;
      return {
        task,
        y: i * ROW_H,
        bar,
        baseline: geom(task.baselineStart, task.baselineFinish),
        rollup: rollups.get(task.id) ?? null,
        milestoneCx: task.isMilestone && bar ? bar.x + dw / 2 : null,
        todayRow,
      };
    });
  }, [visibleTasks, rollups, timeline.start, dw, todayIso]);

  const bodyH = Math.max(rowModels.length * ROW_H, 48);

  // ---- flechas de dependencia (RF-4) ----
  const arrows = useMemo<ArrowModel[]>(() => {
    const byId = new Map(rowModels.map((r) => [r.task.id, r]));
    const out: ArrowModel[] = [];
    for (const dep of dependencies) {
      if (dep.from === dep.to) continue;
      const a = byId.get(dep.from);
      const b = byId.get(dep.to);
      if (!a || !b || !a.bar || !b.bar) continue;
      const predStart = a.milestoneCx ?? a.bar.x;
      const predEnd = a.milestoneCx ?? a.bar.x + a.bar.w;
      const succStart = b.milestoneCx ?? b.bar.x;
      const succEnd = b.milestoneCx ?? b.bar.x + b.bar.w;
      const y1 = a.y + ROW_H / 2;
      const y2 = b.y + ROW_H / 2;
      let x1: number;
      let x2: number;
      let arrive: ArrowSide;
      switch (dep.type) {
        case "SS": x1 = predStart; x2 = succStart; arrive = "left"; break;
        case "FF": x1 = predEnd; x2 = succEnd; arrive = "right"; break;
        case "SF": x1 = predStart; x2 = succEnd; arrive = "right"; break;
        default: x1 = predEnd; x2 = succStart; arrive = "left"; break;
      }
      // el codo que rodea pasa bajo la fila de origen
      const detourY = a.y + ROW_H - 5;
      out.push({
        id: dep.id,
        d: elbowPath(x1, y1, x2, y2, arrive, detourY),
        critical: a.task.critical && b.task.critical,
        lagDays: dep.lagDays,
        lx: arrive === "left" ? x2 - 5 : x2 + 5,
        ly: y2 - 5,
        lAnchor: arrive === "left" ? "end" : "start",
      });
    }
    return out;
  }, [dependencies, rowModels]);

  // ---- cabecera temporal (RF-11) ----
  const monthSegs = useMemo(() => eachMonthHeader(timeline.start, timeline.end, dw), [timeline, dw]);
  const subSegs = useMemo<HeaderSeg[]>(() => {
    if (zoom === "dia") return eachDayHeader(timeline.start, timeline.end, dw);
    if (zoom === "semana") return eachWeekHeader(timeline.start, timeline.end, dw);
    return [];
  }, [timeline, dw, zoom]);
  const hdrH = MONTH_H + (zoom === "mes" ? 0 : SUB_H);

  // ---- sombreado de fines de semana y feriados (solo día/semana) ----
  const nonWorking = useMemo(() => {
    if (zoom === "mes") return [] as Array<{ x: number; w: number }>;
    const out: Array<{ x: number; w: number }> = [];
    for (let e = timeline.start; e <= timeline.end; e++) {
      if (isNonWorking(epochToIso(e), workingDaysArr, project.holidays)) {
        out.push({ x: (e - timeline.start) * dw, w: dw });
      }
    }
    return out;
  }, [zoom, timeline, dw, workingDaysArr, project.holidays]);

  // ---- marcador de hoy (RF-6) ----
  const todayX = (todayEpoch - timeline.start) * dw;
  const todayInRange = todayEpoch >= timeline.start && todayEpoch <= timeline.end;

  // ---- auto-scroll al montar / cambiar de proyecto: hoy al ~30% del ancho ----
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || tasks.length === 0) return;
    if (lastProjectRef.current === project.id) return;
    lastProjectRef.current = project.id;
    const labelW = window.matchMedia("(min-width: 640px)").matches ? LABEL_W_SM : LABEL_W_BASE;
    el.scrollLeft = clamp(
      labelW + todayX - el.clientWidth * 0.3,
      0,
      Math.max(0, el.scrollWidth - el.clientWidth),
    );
  }, [project.id, tasks.length, todayX]);

  // ---- zoom con ctrl+rueda (RF-1, listener no pasivo) ----
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isDesktop) return;
    let last = 0;
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return;
      if (dragActiveRef.current) return; // sin zoom en medio de un arrastre (v4.3 F7)
      e.preventDefault();
      const now = performance.now();
      if (now - last < 120) return;
      last = now;
      setZoomSel((z) => {
        const i = GANTT_ZOOM_LEVELS.indexOf(z);
        const ni = clamp(i + (e.deltaY < 0 ? -1 : 1), 0, GANTT_ZOOM_LEVELS.length - 1);
        return GANTT_ZOOM_LEVELS[ni] ?? z;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isDesktop, tasks.length]);

  // ---- tooltip: apertura, posicionamiento (clamped) y cierre (RF-9) ----
  const openTip = useCallback((task: GanttTask, el: Element) => {
    // sin tooltips durante el arrastre ni en el click inmediatamente posterior
    if (dragActiveRef.current || performance.now() - lastDragEndAtRef.current < 250) return;
    const root = rootRef.current;
    if (!root) return;
    const rr = root.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setTip({ id: task.id, cx: r.left - rr.left + r.width / 2, top: r.top - rr.top, h: r.height });
  }, []);

  // El tooltip se posiciona imperativamente (ref callback, tras el layout y
  // antes del paint) para medir su tamaño real y clampearlo al contenedor.
  const positionTip = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !tip) return;
      const root = rootRef.current;
      if (!root) return;
      const tw = node.offsetWidth || TIP_W;
      const th = node.offsetHeight || 320;
      const left = clamp(tip.cx - tw / 2, 8, Math.max(8, root.clientWidth - tw - 8));
      let top = tip.top + tip.h + 8;
      if (top + th > root.clientHeight - 8) top = Math.max(8, tip.top - th - 8);
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    },
    [tip],
  );

  useEffect(() => {
    if (!tip) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setTip(null);
    };
    const onPointerDown = (e: PointerEvent): void => {
      const t = e.target as Node | null;
      if (t && tipRef.current?.contains(t)) return;
      setTip(null);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [tip]);

  // ---- arrastre de barras (v4.3 F7) ----
  // MOVER = constraint «no_iniciar_antes» · REDIMENSIONAR = durationValue.
  // Este componente solo hace la parte visual; al soltar llama a onTaskSchedule
  // y el GanttData que devuelve el server re-posiciona las barras solas.

  const releaseDragVisual = useCallback(() => {
    pendingDragRef.current = null;
    dragActiveRef.current = false;
    document.body.style.userSelect = "";
    setDrag(null);
  }, []);

  const computeDragTarget = useCallback(
    (p: NonNullable<typeof pendingDragRef.current>, clientX: number, el: SVGGElement): number => {
      const x = pointerSvgX(el, clientX);
      const deltaCols = Math.round((x - p.startSvgX) / dw);
      if (p.mode === "move") {
        const target = clamp(p.origStartEpoch + deltaCols, minEpoch, timeline.end);
        return snapForwardToWorking(target, workingDaysArr, project.holidays);
      }
      const end = clamp(p.origEndEpoch + deltaCols, p.origStartEpoch, timeline.end);
      return snapForwardToWorking(end, workingDaysArr, project.holidays);
    },
    [dw, minEpoch, timeline.end, workingDaysArr, project.holidays],
  );

  const handleBarPointerDown = useCallback(
    (e: ReactPointerEvent<SVGGElement>, info: BarDragInfo) => {
      if (!canSchedule) return;
      // táctil/lápiz: sin arrastre (doc F7, imprecisión) — el tap abre el Sheet
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      const x = pointerSvgX(e.currentTarget, e.clientX);
      const edge = resizeEdgeWidth(info.barW);
      // dos zonas con ratón: cuerpo (mover) · borde derecho (redimensionar);
      // los hitos no tienen borde → solo se mueven
      const mode: DragMode =
        !info.isMilestone && x - info.barX >= info.barW - edge ? "resize" : "move";
      const startEpochRaw = timeline.start + Math.round(info.barX / dw);
      const origStartEpoch = snapForwardToWorking(startEpochRaw, workingDaysArr, project.holidays);
      const spanCols = Math.max(1, Math.round(info.barW / dw));
      const origEndEpoch = snapForwardToWorking(
        startEpochRaw + spanCols - 1,
        workingDaysArr,
        project.holidays,
      );
      pendingDragRef.current = {
        info,
        mode,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startSvgX: x,
        origStartEpoch,
        origEndEpoch,
        active: false,
        targetEpoch: mode === "move" ? origStartEpoch : origEndEpoch,
      };
      // captura inmediata: sin ella, un movimiento rápido saldría de la barra
      // y perderíamos los pointermove antes de cruzar el umbral de 8px
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // el puntero ya se liberó: el click sigue su curso normal
      }
    },
    [canSchedule, dw, timeline.start, workingDaysArr, project.holidays],
  );

  const handleBarPointerMove = useCallback(
    (e: ReactPointerEvent<SVGGElement>) => {
      const p = pendingDragRef.current;
      if (!p || e.pointerId !== p.pointerId) return;
      e.stopPropagation(); // el arrastre no debe arrastrar el scroll del lienzo
      if (!p.active) {
        if ((e.buttons & 1) === 0) {
          pendingDragRef.current = null;
          return;
        }
        if (Math.abs(e.clientX - p.startClientX) < DRAG_THRESHOLD_PX) return;
        p.active = true;
        dragActiveRef.current = true;
        document.body.style.userSelect = "none";
        setTip(null); // desactiva tooltips hover durante el drag
        setDrag({
          info: p.info,
          mode: p.mode,
          origStartEpoch: p.origStartEpoch,
          targetEpoch: p.targetEpoch,
        });
      }
      const target = computeDragTarget(p, e.clientX, e.currentTarget);
      // solo re-render cuando cambia el día destino (snap a la grilla)
      if (target !== p.targetEpoch) {
        p.targetEpoch = target;
        setDrag((prev) => (prev ? { ...prev, targetEpoch: target } : prev));
      }
    },
    [computeDragTarget],
  );

  const handleBarPointerUp = useCallback(
    (e: ReactPointerEvent<SVGGElement>) => {
      const p = pendingDragRef.current;
      if (!p || e.pointerId !== p.pointerId) return;
      e.stopPropagation();
      if (!p.active) {
        pendingDragRef.current = null;
        return; // < 8px: click normal → tooltip/detalle (comportamiento actual)
      }
      const target = computeDragTarget(p, e.clientX, e.currentTarget);
      releaseDragVisual();
      // suprime el click sintético posterior al arrastre (no abre el Sheet)
      lastDragEndAtRef.current = performance.now();
      if (p.mode === "move") {
        const iso = epochToIso(target);
        if (iso && iso !== p.info.origStartIso) {
          onTaskSchedule?.(p.info.taskId, { startDate: iso });
        }
      } else {
        const days = clamp(
          countWorkingDays(p.origStartEpoch, target, workingDaysArr, project.holidays),
          0,
          DRAG_MAX_DAYS,
        );
        if (days !== p.info.origDurationDays) {
          onTaskSchedule?.(p.info.taskId, { durationDays: days });
        }
      }
    },
    [computeDragTarget, onTaskSchedule, releaseDragVisual, workingDaysArr, project.holidays],
  );

  const handleBarPointerCancel = useCallback(
    (e: ReactPointerEvent<SVGGElement>) => {
      const p = pendingDragRef.current;
      if (!p || e.pointerId !== p.pointerId) return;
      releaseDragVisual(); // cancelación del puntero: restaura sin aplicar
    },
    [releaseDragVisual],
  );

  // Escape durante el arrastre: cancela y restaura (doc F7)
  useEffect(() => {
    if (!drag) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") releaseDragVisual();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drag, releaseDragVisual]);

  // si llega un Gantt nuevo del server (p. ej. otro cambio), el arrastre en
  // curso queda invalidado: se cancela y se restauran cursor/selección
  // (deferido con timeout: no acoplar setState síncrono al efecto)
  useEffect(() => {
    if (!dragActiveRef.current) return;
    const t = window.setTimeout(() => releaseDragVisual(), 0);
    return () => window.clearTimeout(t);
  }, [data, releaseDragVisual]);

  // desmontaje con un arrastre en curso: nunca dejar el body sin userSelect
  useEffect(() => {
    return () => {
      if (dragActiveRef.current) document.body.style.userSelect = "";
    };
  }, []);

  // ---- acciones ----
  const handleSelect = useCallback(
    (task: GanttTask) => {
      // click tras soltar un arrastre: no abre el detalle (doc F7)
      if (performance.now() - lastDragEndAtRef.current < 250) return;
      onSelectTask?.(task.id);
    },
    [onSelectTask],
  );

  // Alt+←/→ con la barra enfocada mueve 1 día laborable; Alt+Shift+←/→
  // redimensiona ±1 día — solo se exporta si onTaskSchedule está presente
  const handleScheduleKey = useCallback(
    (task: GanttTask, kind: DragMode, dir: 1 | -1) => {
      if (!onTaskSchedule) return;
      if (kind === "move") {
        const baseStart = summary.projectStart;
        if (!baseStart) return;
        const iso = workingDayIndexToDate(baseStart, Math.max(0, task.esDays + dir), {
          workingDays: workingDaysArr,
          holidays: project.holidays,
        });
        if (iso !== task.startDate) onTaskSchedule(task.id, { startDate: iso });
      } else {
        if (task.isMilestone) return; // los hitos no se redimensionan
        const days = clamp(task.durationDays + dir, 0, DRAG_MAX_DAYS);
        if (days !== task.durationDays) onTaskSchedule(task.id, { durationDays: days });
      }
    },
    [onTaskSchedule, summary.projectStart, workingDaysArr, project.holidays],
  );

  const toggleCollapse = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const tipTask = tip ? (tasksById.get(tip.id) ?? null) : null;
  const tipDeps = tip && tipTask ? dependencies.filter((dp) => dp.to === tipTask.id) : [];

  // ---- vacío (RF-13): el padre gestiona la alerta de ciclo, aquí solo dibujamos ----
  if (tasks.length === 0) {
    return (
      <div className={cn("relative", className)}>
        <EmptyState
          icon={<ChartGantt aria-hidden="true" />}
          title="Sin tareas para diagramar"
          description="Añade tareas con duración y dependencias para ver el diagrama."
        />
      </div>
    );
  }

  const pillX = clamp(todayX - 14, 0, Math.max(0, totalW - 28));

  return (
    <div
      ref={rootRef}
      className={cn("relative flex flex-col gap-3", className)}
      role="region"
      aria-label={`Diagrama de Gantt del proyecto ${project.name}`}
    >
      {/* ---- barra de herramientas ---- */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div
          className={cn("items-center gap-2", isDesktop ? "flex" : "hidden")}
          role="group"
          aria-label="Zoom temporal"
        >
          <span className="hidden text-xs text-muted-foreground md:inline">Zoom</span>
          <div className="inline-flex rounded-md border bg-muted/40 p-0.5">
            {GANTT_ZOOM_LEVELS.map((z) => (
              <button
                key={z}
                type="button"
                aria-pressed={zoomSel === z}
                onClick={() => setZoomSel(z)}
                className={cn(
                  "min-h-[28px] rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors",
                  zoomSel === z
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {GANTT_ZOOM_LABELS[z]}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="gantt-only-critical"
            checked={onlyCritical}
            onCheckedChange={setOnlyCritical}
          />
          <Label htmlFor="gantt-only-critical" className="text-xs text-muted-foreground">
            Solo ruta crítica
          </Label>
        </div>
        <p className="hidden text-[11px] text-muted-foreground lg:inline">
          Ctrl + rueda para acercar
        </p>
        {canSchedule && (
          <p className="hidden text-[11px] text-muted-foreground lg:inline">
            Arrastra las barras para reprogramar (desktop) · Alt+flechas con la barra enfocada
          </p>
        )}
      </div>

      {/* ---- lienzo con scroll nativo (RF-12) ---- */}
      <div
        ref={scrollRef}
        className={cn(
          "relative max-h-[560px] min-h-[220px] select-none overflow-auto rounded-lg border bg-background",
          "[scrollbar-width:thin] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar]:w-2.5",
          "[&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border",
          "[&::-webkit-scrollbar-track]:bg-transparent",
        )}
      >
        <div className="relative w-max min-w-full">
          {/* cabecera sticky arriba + esquina sticky izquierda */}
          <div className="sticky top-0 z-30 flex">
            <div className="sticky left-0 z-40 flex w-[148px] shrink-0 items-center border-b border-r bg-background px-2 sm:w-64">
              <span className="truncate text-[11px] font-medium text-muted-foreground">
                Tarea <span className="text-muted-foreground/70">({tasks.length})</span>
              </span>
            </div>
            <svg width={totalW} height={hdrH} className="block shrink-0 bg-background" aria-hidden="true">
              {monthSegs.map((s, i) => (
                <g key={`m${i}`}>
                  <rect x={s.x} y={0} width={s.width} height={MONTH_H} className="fill-muted/40" />
                  {s.width >= 44 && (
                    <text
                      x={s.x + s.width / 2} y={MONTH_H / 2 + 3.5} textAnchor="middle"
                      fontSize={10.5} className="pointer-events-none fill-foreground font-medium"
                    >
                      {s.label}
                    </text>
                  )}
                  <line x1={s.x} y1={0} x2={s.x} y2={hdrH} className="stroke-border" strokeWidth={1} />
                </g>
              ))}
              {zoom !== "mes" && <line x1={0} y1={MONTH_H} x2={totalW} y2={MONTH_H} className="stroke-border" />}
              {/* sub-fila: días o semanas */}
              {subSegs.map((s, i) => {
                const epoch = timeline.start + Math.round(s.x / dw);
                const nw = zoom === "dia" && isNonWorking(epochToIso(epoch), workingDaysArr, project.holidays);
                return (
                  <g key={`s${i}`}>
                    {nw && <rect x={s.x} y={MONTH_H} width={s.width} height={SUB_H} className="fill-muted/40" />}
                    <text
                      x={s.x + s.width / 2} y={MONTH_H + SUB_H / 2 + 3} textAnchor="middle"
                      fontSize={9.5}
                      className={cn("pointer-events-none", nw ? "fill-muted-foreground/60" : "fill-foreground/70")}
                    >
                      {s.label}
                    </text>
                  </g>
                );
              })}
              {zoom === "dia" &&
                nonWorking.map((r, i) => (
                  <rect key={`hnw${i}`} x={r.x} y={MONTH_H} width={r.w} height={SUB_H} className="fill-muted/40" />
                ))}
              {/* marcador de hoy en la cabecera (RF-6) */}
              {todayInRange && (
                <g className="pointer-events-none">
                  <line x1={todayX} y1={0} x2={todayX} y2={hdrH} className="stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" />
                  <rect x={pillX} y={2} width={28} height={12} rx={3} className="fill-primary" />
                  <text x={pillX + 14} y={11} textAnchor="middle" fontSize={8} className="fill-primary-foreground font-semibold">
                    Hoy
                  </text>
                </g>
              )}
            </svg>
          </div>

          {/* cuerpo: columna de etiquetas sticky + lienzo SVG único */}
          <div className="flex">
            <div
              className="sticky left-0 z-20 w-[148px] shrink-0 border-r bg-background sm:w-64"
              style={{ height: bodyH }}
            >
              <AnimatePresence>
                {rowModels.map((m, i) => (
                  <LabelRow
                    key={m.task.id}
                    task={m.task}
                    y={m.y}
                    stripe={i % 2 === 1}
                    hovered={hoveredRow === m.task.id}
                    todayRow={m.todayRow}
                    collapsed={collapsed.has(m.task.id)}
                    onHover={setHoveredRow}
                    onToggle={toggleCollapse}
                    onSelect={handleSelect}
                  />
                ))}
              </AnimatePresence>
            </div>
            {rowModels.length === 0 ? (
              <div className="flex h-12 flex-1 items-center justify-center px-4 text-xs text-muted-foreground">
                Sin tareas que mostrar con el filtro actual
              </div>
            ) : (
              <svg width={totalW} height={bodyH} className="block shrink-0">
                <defs>
                  <marker id={ARROW_ID} viewBox="0 0 8 8" refX={7} refY={4} markerWidth={7} markerHeight={7} orient="auto">
                    <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--muted-foreground)" />
                  </marker>
                  <marker id={ARROW_CRIT_ID} viewBox="0 0 8 8" refX={7} refY={4} markerWidth={7} markerHeight={7} orient="auto">
                    <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--destructive)" />
                  </marker>
                </defs>

                {/* sombreado de no laborables (RF-11) */}
                {nonWorking.map((r, i) => (
                  <rect key={`nw${i}`} x={r.x} y={0} width={r.w} height={bodyH} className="pointer-events-none fill-muted/40" />
                ))}
                {/* líneas verticales de mes */}
                {monthSegs.map((s, i) => (
                  <line key={`gl${i}`} x1={s.x} y1={0} x2={s.x} y2={bodyH} className="pointer-events-none stroke-border" />
                ))}
                {/* línea de hoy (RF-6) */}
                {todayInRange && (
                  <line x1={todayX} y1={0} x2={todayX} y2={bodyH} className="pointer-events-none stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" />
                )}

                {/* flechas de dependencia (RF-4) — bajo las barras */}
                {arrows.map((a) => (
                  <g key={a.id} className="pointer-events-none">
                    <path
                      d={a.d}
                      fill="none"
                      strokeWidth={1.25}
                      className={a.critical ? "stroke-destructive" : "stroke-muted-foreground/50"}
                      markerEnd={`url(#${a.critical ? ARROW_CRIT_ID : ARROW_ID})`}
                    />
                    {a.lagDays !== 0 && (
                      <text x={a.lx} y={a.ly} textAnchor={a.lAnchor} fontSize={9} className="fill-muted-foreground">
                        {a.lagDays > 0 ? `+${a.lagDays}d` : `−${Math.abs(a.lagDays)}d`}
                      </text>
                    )}
                  </g>
                ))}

                {/* filas de barras */}
                <AnimatePresence>
                  {rowModels.map((m, i) => (
                    <BarRow
                      key={m.task.id}
                      model={m}
                      totalW={totalW}
                      stripe={i % 2 === 1}
                      hovered={hoveredRow === m.task.id}
                      delay={Math.min(i * 0.02, 0.25)}
                      canSchedule={canSchedule}
                      dragging={drag?.info.taskId === m.task.id}
                      onHover={setHoveredRow}
                      onOpenTip={openTip}
                      onSelect={handleSelect}
                      onBarPointerDown={handleBarPointerDown}
                      onBarPointerMove={handleBarPointerMove}
                      onBarPointerUp={handleBarPointerUp}
                      onBarPointerCancel={handleBarPointerCancel}
                      onScheduleKey={handleScheduleKey}
                    />
                  ))}
                </AnimatePresence>

                {/* fantasma de arrastre + guía vertical + etiqueta (v4.3 F7):
                    la barra original queda semi-transparente y esta «sombra»
                    sigue el cursor con snap a la grilla (patrón MS Project) */}
                {drag && (() => {
                  const { info, mode, targetEpoch, origStartEpoch } = drag;
                  const ghostX = mode === "move" ? (targetEpoch - timeline.start) * dw : info.barX;
                  const ghostW =
                    mode === "move"
                      ? info.barW
                      : Math.max((targetEpoch - origStartEpoch + 1) * dw, dw);
                  const guideX = mode === "move" ? ghostX : ghostX + ghostW;
                  const newDays = clamp(
                    countWorkingDays(origStartEpoch, targetEpoch, workingDaysArr, project.holidays),
                    0,
                    DRAG_MAX_DAYS,
                  );
                  const label =
                    mode === "move"
                      ? `${formatIsoDate(info.origStartIso)} → ${formatIsoDate(epochToIso(targetEpoch))}`
                      : `${info.origDurationDays} d → ${newDays} d`;
                  return (
                    <g className="pointer-events-none" aria-hidden="true">
                      <line
                        x1={guideX} y1={0} x2={guideX} y2={bodyH}
                        className="stroke-primary" strokeWidth={1} strokeDasharray="4 3"
                      />
                      {info.isMilestone ? (
                        <polygon
                          points={diamondPts(
                            mode === "move" ? ghostX + dw / 2 : guideX,
                            info.rowY + ROW_H / 2,
                            12,
                          )}
                          className="fill-primary/30 stroke-primary" strokeWidth={1.4}
                        />
                      ) : (
                        <rect
                          x={ghostX}
                          y={info.rowY + (ROW_H - BAR_H) / 2}
                          width={ghostW}
                          height={BAR_H}
                          rx={2}
                          className="fill-primary/30 stroke-primary" strokeWidth={1.4}
                        />
                      )}
                      <text
                        x={mode === "move" ? ghostX : guideX}
                        y={info.rowY + ROW_H - 4}
                        textAnchor={mode === "move" ? "start" : "end"}
                        fontSize={10.5}
                        className="fill-foreground font-medium"
                        stroke="var(--background)"
                        strokeWidth={3}
                        paintOrder="stroke"
                        strokeLinejoin="round"
                      >
                        {label}
                      </text>
                    </g>
                  );
                })()}
              </svg>
            )}
          </div>
        </div>
      </div>

      {/* capa modal del arrastre (v4.3 F7): fuerza cursor-grabbing sobre todo
          el lienzo y aísla el hover — el puntero capturado sigue en la barra */}
      {drag && <div className="fixed inset-0 z-40 cursor-grabbing" aria-hidden="true" />}

      {/* ---- leyenda (RF-15) ---- */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="relative h-2.5 w-7 rounded-[3px] border border-primary/60 bg-primary/20">
            <span className="absolute inset-y-[2px] left-[2px] w-1/2 rounded-[2px] bg-primary" />
          </span>
          Barra
        </span>
        <span className="flex items-center gap-1.5">
          <span className="relative h-2.5 w-7 rounded-[3px] border border-destructive bg-destructive/20">
            <span className="absolute inset-y-[2px] left-[2px] w-1/2 rounded-[2px] bg-destructive/60" />
          </span>
          Ruta crítica
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rotate-45 rounded-[2px] bg-primary" />
          Hito
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-7 rounded-sm bg-muted-foreground/25" />
          <HelpTerm slug="linea-base">Línea base</HelpTerm>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-7 rounded-[3px] border border-dashed border-primary/60 bg-primary/10" />
          Degradada
        </span>
      </div>

      {/* ---- tooltip flotante (RF-9) ---- */}
      {tip && tipTask && (
        <div
          ref={(node) => {
            tipRef.current = node;
            positionTip(node);
          }}
          role="tooltip"
          className="pointer-events-none absolute z-50 w-72 rounded-md border bg-popover p-3 text-xs text-popover-foreground shadow-md"
          style={{ left: tip.cx - TIP_W / 2, top: tip.top + tip.h + 8 }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{tipTask.title}</p>
              <p className="text-[11px] text-muted-foreground">
                {tipTask.isMilestone ? "Hito" : "Tarea"}
                {tipTask.wbsCode && ` · ${tipTask.wbsCode}`}
                {tipTask.durationDays > 0 && ` · ${tipTask.durationDays} d`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTip(null)}
              aria-label="Cerrar detalle"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <StatusBadge dict={TASK_STATUS} value={tipTask.status} colorMap={genericStatusBadge} />
            <StatusBadge dict={PRIORITIES} value={tipTask.priority} colorMap={priorityBadge} />
            {tipTask.critical && (
              <Badge variant="outline" className="border-destructive/30 bg-destructive/10 text-destructive">
                Ruta crítica
              </Badge>
            )}
          </div>
          <dl className="mt-2 space-y-1">
            <TipRow
              k="Plan"
              v={tipTask.startDate && tipTask.endDate
                ? `del ${formatIsoDate(tipTask.startDate)} al ${formatIsoDate(tipTask.endDate)}`
                : "—"}
            />
            <TipRow k="Real" v={tipTask.actualStart ? formatIsoDate(tipTask.actualStart) : "—"} />
            <TipRow k="Avance" v={`${tipTask.progressPct} %`} />
            {tipTask.critical ? (
              <TipRow k="Holgura" v="0 días — crítica" tone="danger" />
            ) : (
              <TipRow k="Holgura" v={`${tipTask.totalFloat} d totales · ${tipTask.freeFloat} d libres`} />
            )}
            <TipRow k="Responsable" v={tipTask.assigneeName ?? "—"} />
            <TipRow k="Vencimiento" v={tipTask.dueDate ? formatIsoDate(tipTask.dueDate) : "—"} />
            {tipTask.baselineStart && tipTask.baselineFinish && (
              <TipRow
                k="Línea base"
                v={`del ${formatIsoDate(tipTask.baselineStart)} al ${formatIsoDate(tipTask.baselineFinish)}`}
              />
            )}
            {tipDeps.length > 0 && (
              <TipRow
                k="Depende de"
                v={tipDeps
                  .map((dp) => {
                    const p = tasksById.get(dp.from);
                    const lag = dp.lagDays !== 0 ? `, ${dp.lagDays > 0 ? "+" : "−"}${Math.abs(dp.lagDays)}d` : "";
                    return `${p ? p.title : dp.from} (${lbl(DEP_TYPE_LABELS, dp.type)}${lag})`;
                  })
                  .join(" · ")}
              />
            )}
            {tipTask.constraintType && (
              <TipRow
                k="Restricción"
                v={`${lbl(CONSTRAINT_TYPE_LABELS, tipTask.constraintType)}${tipTask.constraintDate ? ` ${formatIsoDate(tipTask.constraintDate)}` : ""}`}
              />
            )}
          </dl>
          {tipTask.degraded && (
            <p className="mt-2 text-[11px] italic text-muted-foreground">
              Sin duración planificada (modo compatibilidad)
            </p>
          )}
        </div>
      )}

      {/* ---- tabla alternativa para lectores de pantalla (RF-17) ---- */}
      {/* El wrapper lleva los estilos sr-only inline (las <table> ignoran
          width:1px porque expanden al contenido y desbordaban el layout en
          móvil); el overflow:hidden del wrapper la recorta sin dejar de ser
          accesible para lectores de pantalla. */}
      <div
        style={{
          position: "absolute",
          width: "1px",
          height: "1px",
          padding: 0,
          margin: "-1px",
          overflow: "hidden",
          clipPath: "inset(50%)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
      <table>
        <caption>{`Cronograma del proyecto ${project.name}`}</caption>
        <thead>
          <tr>
            <th scope="col">WBS</th>
            <th scope="col">Tarea</th>
            <th scope="col">Inicio</th>
            <th scope="col">Fin</th>
            <th scope="col">Holgura total</th>
            <th scope="col">Crítica</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id}>
              <td>{t.wbsCode || "—"}</td>
              <td>{t.isMilestone ? `[Hito] ${t.title}` : t.title}</td>
              <td>{t.startDate ? formatIsoDate(t.startDate) : "—"}</td>
              <td>{t.endDate ? formatIsoDate(t.endDate) : "—"}</td>
              <td>{t.critical ? "0 (crítica)" : `${t.totalFloat} días`}</td>
              <td>{t.critical ? "Sí" : "No"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

// ---------- skeleton de carga (RF-14) ----------

const SKELETON_BARS = [
  { left: "6%", width: "18%" },
  { left: "18%", width: "26%" },
  { left: "12%", width: "30%" },
  { left: "44%", width: "22%" },
  { left: "58%", width: "26%" },
  { left: "70%", width: "14%" },
];

export function GanttChartSkeleton() {
  return (
    <div className="flex flex-col gap-3" role="status" aria-busy="true" aria-label="Cargando diagrama de Gantt">
      <div className="flex items-center gap-3">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-5 w-36" />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <div className="flex">
          <div className="w-[148px] shrink-0 space-y-2.5 border-r p-2.5 sm:w-64">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-6 w-full" />
            ))}
          </div>
          <div className="relative h-72 flex-1 p-2.5">
            <Skeleton className="mb-4 h-10 w-full" />
            <div className="space-y-5">
              {SKELETON_BARS.map((b, i) => (
                <div key={i} className="relative h-5">
                  <div
                    className="absolute inset-y-0 animate-pulse rounded-md bg-muted"
                    style={{ left: b.left, width: b.width }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
