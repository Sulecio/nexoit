"use client";
// ===== Panel de Indicadores PERT/EVM — SPEC v4.3 §7.3/§8.1 (RF-84/85) =====
// Segundo nivel de navegación DENTRO de la pestaña «Diagrama de Gantt» de
// ProjectsView (toggle «Diagrama | Indicadores»). Consume el contrato
// IndicatorsData de GET /api/projects/[id]/indicators y calcula las
// probabilidades PERT EN CLIENTE con la librería pura src/lib/nexoti/pert.ts.
//
// Gráficos (curva S y burndown): SVG propio sin dependencias nuevas, con el
// mismo lenguaje visual del Gantt (tokens del tema, dark mode, tooltip HTML
// posicionado sobre un rect overlay). Ancho medido con ResizeObserver para
// que los tamaños de texto no se degraden en columnas angostas.

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Activity, AlertTriangle, CalendarClock, Coins, Flame, Gauge, Info, RefreshCw, Route, Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/nexoti/page-parts";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { apiGet, fmtDateTime } from "@/lib/nexoti/api";
import { pertDaysAtConfidence, pertProbability } from "@/lib/nexoti/pert";
import type {
  BurndownPoint, CriticalTaskRow, HealthBlock, IndicatorsData, SCurvePoint,
} from "@/lib/nexoti/indicators-types";
import { cn } from "@/lib/utils";
import { formatIsoDate } from "./gantt-utils";
import {
  addWorkingDays, fmtCompact, fmtMoney, niceCeil, workingDayIndexToIso, workingDaysBetween,
} from "./indicators-panel-utils";

// ---------- tonos compartidos ----------

type KpiTone = "default" | "success" | "warning" | "danger" | "info";
type HealthTone = HealthBlock["tone"];

/** spiTone/cpiTone del backend («verde|ambar|rojo») → tono de KpiCard. */
const KPI_TONE_BY_FLAG: Record<string, KpiTone> = {
  verde: "success", ambar: "warning", rojo: "danger",
};

const HEALTH_TEXT: Record<HealthTone, string> = {
  verde: "Salud verde", ambar: "Salud ámbar", rojo: "Salud roja", sin_datos: "Sin datos",
};
/** Punto del semáforo (span de color). */
const HEALTH_DOT: Record<HealthTone, string> = {
  verde: "bg-nx-success", ambar: "bg-nx-warning", rojo: "bg-nx-danger", sin_datos: "bg-muted-foreground/40",
};
/** Badge outline con tokens semánticos (contraste AA en light/dark). */
const HEALTH_BADGE: Record<HealthTone, string> = {
  verde: "border-nx-success/30 bg-nx-success/10 text-nx-success",
  ambar: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  rojo: "border-nx-danger/30 bg-nx-danger/10 text-nx-danger",
  sin_datos: "text-muted-foreground",
};
/** Barra del semáforo (el indicador de Progress es un div hijo). */
const HEALTH_BAR: Record<HealthTone, string> = {
  verde: "[&>div]:bg-nx-success", ambar: "[&>div]:bg-nx-warning",
  rojo: "[&>div]:bg-nx-danger", sin_datos: "[&>div]:bg-muted-foreground/50",
};

/** Umbral de color de un puntaje 0-100 (verde ≥85 · ámbar ≥70 · rojo <70). */
function scoreTone(n: number): HealthTone {
  if (n >= 85) return "verde";
  if (n >= 70) return "ambar";
  return "rojo";
}

/** Color de texto para valores grandes según el tono de salud. */
const HEALTH_VALUE_COLOR: Record<HealthTone, string> = {
  verde: "text-nx-success", ambar: "text-nx-warning", rojo: "text-nx-danger", sin_datos: "",
};

// ---------- hook: ancho medido (gráficos a píxel real, texto legible) ----------

function useMeasureWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && Number.isFinite(w)) setWidth(Math.round(w));
    });
    ro.observe(el);
    setWidth(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

// ============================================================ componente exportado

export interface IndicatorsPanelProps {
  projectId: string;
  /** abre el Sheet de detalle de tarea del padre (misma acción que el Gantt) */
  onOpenTask?: (taskId: string) => void;
}

export function IndicatorsPanel({ projectId, onOpenTask }: IndicatorsPanelProps) {
  const q = useQuery<IndicatorsData>({
    queryKey: ["indicators", projectId],
    queryFn: () => apiGet<IndicatorsData>(`/api/projects/${projectId}/indicators`),
  });
  const data = q.data;

  if (q.isError) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
        title="Error al cargar los indicadores"
        description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo."}
        action={
          <Button variant="outline" onClick={() => q.refetch()}>
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
          </Button>
        }
      />
    );
  }

  if (q.isLoading || !data) return <IndicatorsSkeleton />;

  // Estado vacío global: sin tareas planificadas no hay CPM que analizar
  if (data.health.tone === "sin_datos") {
    return (
      <EmptyState
        icon={<Gauge className="h-8 w-8" aria-hidden="true" />}
        title="Aún no hay indicadores"
        description="Añade duración y dependencias a las tareas del proyecto para calcular indicadores."
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* pieza de cortesía: corte temporal + recálculo manual */}
      <div className="flex items-center justify-end gap-1.5 text-[11px] text-muted-foreground">
        <span>
          Generado {fmtDateTime(data.generatedAt)} · corte día {data.project.todayIdx}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6"
          aria-label="Recalcular indicadores"
          onClick={() => q.refetch()}
          disabled={q.isFetching}
        >
          <RefreshCw
            className={cn("h-3.5 w-3.5", q.isFetching && "animate-spin")}
            aria-hidden="true"
          />
        </Button>
      </div>

      {/* la clave remonta el estado interno (calculadora PERT) al cambiar de proyecto */}
      <IndicatorsPanelBody key={data.project.id} data={data} onOpenTask={onOpenTask} />
    </div>
  );
}

// ============================================================ cuerpo del panel

function IndicatorsPanelBody({
  data, onOpenTask,
}: {
  data: IndicatorsData;
  onOpenTask?: (taskId: string) => void;
}) {
  const { evm, pert, health, criticalTasks } = data;
  const lateCritical = criticalTasks.filter((t) => t.late);
  const noEvm = "Asigna costos presupuestados a las tareas";

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="space-y-4"
    >
      {/* ---- Fila de KPIs (RF-85) ---- */}
      <section aria-label="Resumen de indicadores" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          title="SPI · cronograma"
          value={evm.available && evm.spi != null ? evm.spi.toFixed(2) : "—"}
          icon={CalendarClock}
          tone={evm.available && evm.spiTone ? KPI_TONE_BY_FLAG[evm.spiTone] : "default"}
          hint={!evm.available ? noEvm : evm.spi != null ? `EV ${fmtCompact(evm.ev)} / PV ${fmtCompact(evm.pv)}` : "Sin PV acumulado a la fecha"}
        />
        <KpiCard
          title="CPI · costo"
          value={evm.available && evm.cpi != null ? evm.cpi.toFixed(2) : "—"}
          icon={Coins}
          tone={evm.available && evm.cpiTone ? KPI_TONE_BY_FLAG[evm.cpiTone] : "default"}
          hint={!evm.available ? noEvm : evm.cpi != null ? `EV ${fmtCompact(evm.ev)} / AC ${fmtCompact(evm.ac)}` : "Sin costos reales registrados"}
        />
        <KpiCard
          title="EAC · costo final"
          value={evm.available && evm.eac != null ? fmtMoney(evm.eac) : "—"}
          icon={Wallet}
          tone={
            !evm.available || evm.vac == null
              ? "default"
              : evm.vac < 0
                ? "danger"
                : evm.vac > 0
                  ? "success"
                  : "default"
          }
          hint={!evm.available ? noEvm : evm.eac != null ? `BAC: ${fmtMoney(evm.bac)}` : "Sin pronóstico"}
        />
        <KpiCard
          title="Críticas retrasadas"
          value={`${lateCritical.length} / ${criticalTasks.length}`}
          icon={Flame}
          tone={
            lateCritical.length > 0 ? "danger" : criticalTasks.length > 0 ? "warning" : "default"
          }
          hint="retrasadas / tareas críticas"
        />
      </section>

      {/* ---- Salud + curva S ---- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <HealthCard health={health} />
        <SCurveCard data={data} />
      </div>

      {/* ---- Burndown + PERT ---- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <BurndownCard data={data} />
        <PertCard data={data} />
      </div>

      {/* ---- Tabla de tareas críticas ---- */}
      <CriticalTasksCard data={data} onOpenTask={onOpenTask} />
    </motion.div>
  );
}

// ============================================================ esqueleto de carga

function IndicatorsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <KpiCard key={i} title="" value="" icon={Gauge} loading />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 lg:col-span-1" />
        <Skeleton className="h-80 lg:col-span-2" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 lg:col-span-1" />
        <Skeleton className="h-80 lg:col-span-2" />
      </div>
      <Skeleton className="h-56" />
    </div>
  );
}

// ============================================================ salud (semáforo §7.3)

function HealthCard({ health }: { health: HealthBlock }) {
  const items = [
    { label: "SPI", weight: 40, score: health.breakdown.spiScore },
    { label: "CPI", weight: 30, score: health.breakdown.cpiScore },
    { label: "Holgura crítica", weight: 20, score: health.breakdown.floatScore },
    { label: "Tareas vencidas", weight: 10, score: health.breakdown.overdueScore },
  ];
  return (
    <Card className="h-full">
      <CardContent className="flex h-full flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Salud del proyecto
            </p>
            <p className="mt-1 flex items-baseline gap-1">
              <span className="text-4xl font-bold tabular-nums">{health.score}</span>
              <span className="text-sm text-muted-foreground">/ 100</span>
            </p>
          </div>
          {/* semáforo */}
          <span
            className={cn("mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full", HEALTH_DOT[health.tone])}
            aria-hidden="true"
          />
        </div>
        <Badge variant="outline" className={cn("mt-2 w-fit", HEALTH_BADGE[health.tone])}>
          {HEALTH_TEXT[health.tone]}
        </Badge>
        <Progress
          value={health.score}
          aria-label={`Puntaje de salud del proyecto: ${health.score} de 100`}
          className={cn("mt-3 h-2", HEALTH_BAR[health.tone])}
        />
        <dl className="mt-4 space-y-2.5">
          {items.map((it) => (
            <div key={it.label}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <dt className="truncate text-muted-foreground">
                  {it.label} <span className="text-muted-foreground/70">· {it.weight}%</span>
                </dt>
                <dd className="font-semibold tabular-nums">{it.score}</dd>
              </div>
              <Progress
                value={it.score}
                aria-label={`${it.label}: ${it.score} de 100`}
                className={cn("mt-1 h-1.5", HEALTH_BAR[scoreTone(it.score)])}
              />
            </div>
          ))}
        </dl>
        <p className="mt-auto pt-3 text-[11px] leading-relaxed text-muted-foreground">
          Puntaje ponderado: 40 % SPI · 30 % CPI · 20 % holgura de la ruta crítica · 10 % tareas vencidas.
        </p>
      </CardContent>
    </Card>
  );
}

// ============================================================ piezas SVG compartidas

interface ChartAxesProps {
  width: number;
  height: number;
  pad: { t: number; r: number; b: number; l: number };
  yTicks: Array<{ y: number; label: string }>;
  xTicks: Array<{ x: number; label: string }>;
  /** posición X (px) de la línea «hoy»; null la omite */
  todayX?: number | null;
}

/** Rejilla, ejes y marcador de hoy (decorativos: el svg padre lleva el aria-label). */
function ChartAxes({ width, height, pad, yTicks, xTicks, todayX }: ChartAxesProps) {
  const right = width - pad.r;
  const pillX =
    todayX != null ? Math.min(Math.max(todayX - 13, pad.l), Math.max(right - 26, pad.l)) : null;
  return (
    <g aria-hidden="true">
      {yTicks.map((t, i) => (
        <g key={`y${i}`}>
          <line
            x1={pad.l} y1={t.y} x2={right} y2={t.y}
            className="stroke-border" strokeWidth={1} strokeDasharray={i === 0 ? undefined : "3 3"}
          />
          <text x={pad.l - 6} y={t.y + 3} textAnchor="end" fontSize={9.5} className="fill-muted-foreground">
            {t.label}
          </text>
        </g>
      ))}
      {xTicks.map((t, i) => (
        <text key={`x${i}`} x={t.x} y={height - 6} textAnchor="middle" fontSize={9.5} className="fill-muted-foreground">
          {t.label}
        </text>
      ))}
      {todayX != null && pillX != null && todayX >= pad.l && todayX <= right && (
        <g className="pointer-events-none">
          <line
            x1={todayX} y1={pad.t - 4} x2={todayX} y2={height - pad.b}
            className="stroke-primary" strokeWidth={1.5} strokeDasharray="4 3"
          />
          <rect x={pillX} y={pad.t - 6} width={26} height={13} rx={3} className="fill-primary" />
          <text x={pillX + 13} y={pad.t + 3.5} textAnchor="middle" fontSize={8.5} className="fill-primary-foreground font-semibold">
            Hoy
          </text>
        </g>
      )}
    </g>
  );
}

/** Fila del tooltip de los gráficos (label + punto de color + valor). */
function ChartTipRow({ label, value, dot }: { label: string; value: string; dot: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="flex items-center gap-1.5 text-muted-foreground">
        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />
        {label}
      </dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/** Ítem de leyenda con swatch. */
function LegendItem({ swatch, label }: { swatch: ReactNode; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      {swatch}
      {label}
    </span>
  );
}

const SCROLLBAR_THIN =
  "[scrollbar-width:thin] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border";

// ============================================================ curva S (EVM)

function SCurveCard({ data }: { data: IndicatorsData }) {
  const { evm, project } = data;
  return (
    <Card className="h-full lg:col-span-2">
      <CardContent className="flex h-full flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Curva S (EVM)</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Valor planificado, valor ganado y costo real acumulados por día laborable
            </p>
          </div>
          {evm.available && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <LegendItem swatch={<span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground" aria-hidden="true" />} label="PV · plan" />
              <LegendItem swatch={<span className="h-0.5 w-4 rounded-full bg-primary" aria-hidden="true" />} label="EV · ganado" />
              <LegendItem swatch={<span className="h-0.5 w-4 rounded-full bg-nx-danger" aria-hidden="true" />} label="AC · real" />
            </div>
          )}
        </div>
        <div className="mt-3">
          {!evm.available ? (
            <EmptyState
              icon={<Wallet className="h-8 w-8" aria-hidden="true" />}
              title="Curva S sin datos"
              description="Asigna budgetCost a las tareas para ver la curva S."
            />
          ) : data.sCurve.length < 2 ? (
            <EmptyState
              icon={<Wallet className="h-8 w-8" aria-hidden="true" />}
              title="Curva S insuficiente"
              description="El cronograma es demasiado corto para trazar la curva."
            />
          ) : (
            <SCurveChart points={data.sCurve} projectStart={project.projectStart} todayIdx={project.todayIdx} />
          )}
        </div>
      </CardContent>
    </Card>
  );
}

const S_PAD = { t: 18, r: 14, b: 24, l: 48 };
const S_H = 260;

function SCurveChart({
  points, projectStart, todayIdx,
}: {
  points: SCurvePoint[];
  projectStart: string;
  todayIdx: number;
}) {
  const [wrapRef, width] = useMeasureWidth();
  const [hover, setHover] = useState<number | null>(null);

  const geo = useMemo(() => {
    const lastDay = points.length > 0 ? points[points.length - 1].day : 0;
    const domain = Math.max(lastDay, 1);
    const maxV = points.reduce((m, p) => Math.max(m, p.pv, p.ev, p.ac), 0);
    const yMax = niceCeil(maxV <= 0 ? 1 : maxV);
    const plotW = Math.max(width - S_PAD.l - S_PAD.r, 10);
    const plotH = S_H - S_PAD.t - S_PAD.b;
    const xOf = (day: number): number => S_PAD.l + (day / domain) * plotW;
    const yOf = (v: number): number => S_PAD.t + plotH - (v / yMax) * plotH;
    const toLine = (sel: (p: SCurvePoint) => number): string =>
      points.map((p) => `${xOf(p.day).toFixed(1)},${yOf(sel(p)).toFixed(1)}`).join(" ");
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
      y: yOf(f * yMax),
      label: fmtCompact(f * yMax),
    }));
    // eje X en semanas S0..SN (≤7 etiquetas)
    const totalWeeks = Math.ceil(domain / 5);
    const weekStep = Math.max(1, Math.ceil(totalWeeks / 6));
    const xTicks: Array<{ x: number; label: string }> = [];
    for (let w = 0; w <= totalWeeks; w += weekStep) {
      xTicks.push({ x: xOf(Math.min(w * 5, domain)), label: `S${w}` });
    }
    return { domain, xOf, yOf, toLine, yTicks, xTicks };
  }, [points, width]);

  const handlePointer = (e: ReactPointerEvent<SVGRectElement>): void => {
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const px = e.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < points.length; i++) {
      const d = Math.abs(geo.xOf(points[i].day) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    setHover(best);
  };

  const handleKey = (e: ReactKeyboardEvent<SVGRectElement>): void => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    setHover((h) => {
      const base = h ?? Math.round(points.length / 2);
      return Math.max(0, Math.min(points.length - 1, base + dir));
    });
  };

  const hp = hover != null ? points[hover] : null;
  const todayX = todayIdx >= 0 ? geo.xOf(Math.min(todayIdx, geo.domain)) : null;

  return (
    <div className="relative">
      {/* la caja medida tiene altura fija y el svg es absoluto: así el ancho
          intrínseco del svg NUNCA mantiene abierta la columna del grid y el
          ResizeObserver siempre ve el ancho real del contenedor */}
      <div ref={wrapRef} className="relative w-full overflow-hidden" style={{ height: S_H }}>
        {width < 10 ? (
          <Skeleton className="absolute inset-0 h-full w-full" />
        ) : (
          <svg
            width={width}
            height={S_H}
            viewBox={`0 0 ${width} ${S_H}`}
            role="img"
            aria-label={`Curva S del proyecto: costos planificados, ganados y reales acumulados desde ${formatIsoDate(projectStart)}; hoy es el día ${todayIdx}`}
            className="absolute left-0 top-0 block"
          >
            <ChartAxes
              width={width} height={S_H} pad={S_PAD}
              yTicks={geo.yTicks} xTicks={geo.xTicks} todayX={todayX}
            />
            <polyline points={geo.toLine((p) => p.pv)} fill="none" strokeWidth={1.5} strokeDasharray="5 4" className="stroke-muted-foreground" />
            <polyline points={geo.toLine((p) => p.ac)} fill="none" strokeWidth={2} className="stroke-nx-danger" />
            <polyline points={geo.toLine((p) => p.ev)} fill="none" strokeWidth={2} className="stroke-primary" />
            {hp && (
              <g className="pointer-events-none">
                <line
                  x1={geo.xOf(hp.day)} y1={S_PAD.t} x2={geo.xOf(hp.day)} y2={S_H - S_PAD.b}
                  className="stroke-foreground/30" strokeWidth={1}
                />
                <circle cx={geo.xOf(hp.day)} cy={geo.yOf(hp.pv)} r={3} className="fill-background stroke-muted-foreground" strokeWidth={1.5} />
                <circle cx={geo.xOf(hp.day)} cy={geo.yOf(hp.ev)} r={3.5} className="fill-background stroke-primary" strokeWidth={2} />
                <circle cx={geo.xOf(hp.day)} cy={geo.yOf(hp.ac)} r={3.5} className="fill-background stroke-nx-danger" strokeWidth={2} />
              </g>
            )}
            {/* overlay interactivo: hover/táctil + flechas de teclado */}
            <rect
              x={S_PAD.l} y={0}
              width={Math.max(width - S_PAD.l - S_PAD.r, 10)} height={S_H - S_PAD.b}
              fill="transparent"
              className="cursor-crosshair focus-visible:stroke-primary/70 focus-visible:outline-none"
              strokeWidth={1.5}
              tabIndex={0}
              role="img"
              aria-label="Explorar la curva S: mueve el puntero o usa las flechas izquierda y derecha para ver los valores de cada día"
              onPointerMove={handlePointer}
              onPointerLeave={() => setHover(null)}
              onKeyDown={handleKey}
              style={{ touchAction: "pan-y" }}
            />
          </svg>
        )}
      </div>
      {hp && width >= 10 && (
        <div
          className="pointer-events-none absolute top-1.5 z-20 w-44 rounded-lg border bg-background p-2.5 text-xs shadow-md"
          style={{ left: Math.min(Math.max(geo.xOf(hp.day) - 88, 4), Math.max(width - 184, 4)) }}
        >
          <p className="mb-1.5 font-medium">
            Día {hp.day}{" "}
            <span className="font-normal text-muted-foreground">
              · {formatIsoDate(workingDayIndexToIso(projectStart, hp.day))}
            </span>
          </p>
          <dl className="space-y-1">
            <ChartTipRow label="PV · plan" value={fmtCompact(hp.pv)} dot="bg-muted-foreground" />
            <ChartTipRow label="EV · ganado" value={fmtCompact(hp.ev)} dot="bg-primary" />
            <ChartTipRow label="AC · real" value={fmtCompact(hp.ac)} dot="bg-nx-danger" />
          </dl>
        </div>
      )}
    </div>
  );
}

// ============================================================ burndown semanal

function BurndownCard({ data }: { data: IndicatorsData }) {
  const { burndown, project } = data;
  const hasActual = burndown.some((p) => p.actual != null);
  return (
    <Card className="h-full">
      <CardContent className="flex h-full flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Burndown semanal</p>
            <p className="mt-0.5 text-xs text-muted-foreground">Tareas restantes: plan ideal vs reales</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <LegendItem swatch={<span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground" aria-hidden="true" />} label="Ideal" />
            {hasActual && (
              <LegendItem swatch={<span className="h-0.5 w-4 rounded-full bg-primary" aria-hidden="true" />} label="Real" />
            )}
          </div>
        </div>
        <div className="mt-3">
          {burndown.length < 2 ? (
            <EmptyState
              icon={<Activity className="h-8 w-8" aria-hidden="true" />}
              title="Burndown sin datos"
              description="Se necesita al menos una semana de plan para trazar el avance."
            />
          ) : (
            <BurndownChart points={burndown} projectStart={project.projectStart} todayIdx={project.todayIdx} />
          )}
        </div>
        {!hasActual && burndown.length >= 2 && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Sin tareas completadas aún: solo se muestra la línea ideal del plan.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

const B_PAD = { t: 18, r: 14, b: 24, l: 34 };
const B_H = 260;

function BurndownChart({
  points, projectStart, todayIdx,
}: {
  points: BurndownPoint[];
  projectStart: string;
  todayIdx: number;
}) {
  const [wrapRef, width] = useMeasureWidth();
  const [hover, setHover] = useState<number | null>(null);

  const geo = useMemo(() => {
    const maxWeek = points.length > 0 ? points[points.length - 1].week : 0;
    const domain = Math.max(maxWeek, 1);
    const yMaxRaw = points.reduce((m, p) => Math.max(m, p.ideal, p.actual ?? 0), 0);
    // eje Y de enteros (número de tareas): 0..yMax crudo si es chico, si no 4 divisiones
    let yMax: number;
    let yTicks: Array<{ y: number; label: string }>;
    const plotW = Math.max(width - B_PAD.l - B_PAD.r, 10);
    const plotH = B_H - B_PAD.t - B_PAD.b;
    if (yMaxRaw <= 4) {
      yMax = Math.max(yMaxRaw, 1);
      yTicks = Array.from({ length: yMax + 1 }, (_, v) => ({ y: 0, label: String(v) }));
    } else {
      const step = Math.ceil(yMaxRaw / 4);
      yMax = step * 4;
      yTicks = Array.from({ length: 5 }, (_, i) => ({ y: 0, label: String(i * step) }));
    }
    const yOf = (v: number): number => B_PAD.t + plotH - (v / yMax) * plotH;
    yTicks = yTicks.map((t) => ({ ...t, y: yOf(Number(t.label)) }));
    const xOf = (week: number): number => B_PAD.l + (week / domain) * plotW;
    const weekStep = Math.max(1, Math.ceil(domain / 6));
    const xTicks: Array<{ x: number; label: string }> = [];
    for (let w = 0; w <= domain; w += weekStep) {
      xTicks.push({ x: xOf(w), label: `S${w}` });
    }
    const idealLine = points.map((p) => `${xOf(p.week).toFixed(1)},${yOf(p.ideal).toFixed(1)}`).join(" ");
    const actualLine = points
      .filter((p) => p.actual != null)
      .map((p) => `${xOf(p.week).toFixed(1)},${yOf(p.actual ?? 0).toFixed(1)}`)
      .join(" ");
    return { domain, xOf, yOf, yTicks, xTicks, idealLine, actualLine };
  }, [points, width]);

  const handlePointer = (e: ReactPointerEvent<SVGRectElement>): void => {
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const px = e.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < points.length; i++) {
      const d = Math.abs(geo.xOf(points[i].week) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    setHover(best);
  };

  const handleKey = (e: ReactKeyboardEvent<SVGRectElement>): void => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    setHover((h) => {
      const base = h ?? Math.round(points.length / 2);
      return Math.max(0, Math.min(points.length - 1, base + dir));
    });
  };

  const hp = hover != null ? points[hover] : null;
  const todayX = todayIdx >= 0 ? geo.xOf(Math.min(todayIdx / 5, geo.domain)) : null;

  return (
    <div className="relative">
      {/* igual que la curva S: caja de altura fija + svg absoluto (ver nota ahí) */}
      <div ref={wrapRef} className="relative w-full overflow-hidden" style={{ height: B_H }}>
        {width < 10 ? (
          <Skeleton className="absolute inset-0 h-full w-full" />
        ) : (
          <svg
            width={width}
            height={B_H}
            viewBox={`0 0 ${width} ${B_H}`}
            role="img"
            aria-label={`Burndown semanal del proyecto: tareas restantes según el plan ideal y las completadas en realidad; hoy es el día ${todayIdx}`}
            className="absolute left-0 top-0 block"
          >
            <ChartAxes
              width={width} height={B_H} pad={B_PAD}
              yTicks={geo.yTicks} xTicks={geo.xTicks} todayX={todayX}
            />
            <polyline points={geo.idealLine} fill="none" strokeWidth={1.5} strokeDasharray="5 4" className="stroke-muted-foreground" />
            {geo.actualLine && (
              <polyline points={geo.actualLine} fill="none" strokeWidth={2} className="stroke-primary" />
            )}
            {hp && (
              <g className="pointer-events-none">
                <line
                  x1={geo.xOf(hp.week)} y1={B_PAD.t} x2={geo.xOf(hp.week)} y2={B_H - B_PAD.b}
                  className="stroke-foreground/30" strokeWidth={1}
                />
                <circle cx={geo.xOf(hp.week)} cy={geo.yOf(hp.ideal)} r={3} className="fill-background stroke-muted-foreground" strokeWidth={1.5} />
                {hp.actual != null && (
                  <circle cx={geo.xOf(hp.week)} cy={geo.yOf(hp.actual)} r={3.5} className="fill-background stroke-primary" strokeWidth={2} />
                )}
              </g>
            )}
            <rect
              x={B_PAD.l} y={0}
              width={Math.max(width - B_PAD.l - B_PAD.r, 10)} height={B_H - B_PAD.b}
              fill="transparent"
              className="cursor-crosshair focus-visible:stroke-primary/70 focus-visible:outline-none"
              strokeWidth={1.5}
              tabIndex={0}
              role="img"
              aria-label="Explorar el burndown: mueve el puntero o usa las flechas izquierda y derecha para ver las tareas restantes de cada semana"
              onPointerMove={handlePointer}
              onPointerLeave={() => setHover(null)}
              onKeyDown={handleKey}
              style={{ touchAction: "pan-y" }}
            />
          </svg>
        )}
      </div>
      {hp && width >= 10 && (
        <div
          className="pointer-events-none absolute top-1.5 z-20 w-48 rounded-lg border bg-background p-2.5 text-xs shadow-md"
          style={{ left: Math.min(Math.max(geo.xOf(hp.week) - 96, 4), Math.max(width - 200, 4)) }}
        >
          <p className="mb-1.5 font-medium">
            Semana {hp.week}{" "}
            <span className="font-normal text-muted-foreground">
              · al {formatIsoDate(workingDayIndexToIso(projectStart, hp.week * 5 + 4))}
            </span>
          </p>
          <dl className="space-y-1">
            <ChartTipRow label="Ideal" value={`${hp.ideal} restantes`} dot="bg-muted-foreground" />
            <ChartTipRow
              label="Real"
              value={hp.actual != null ? `${hp.actual} restantes` : "sin datos aún"}
              dot="bg-primary"
            />
          </dl>
        </div>
      )}
    </div>
  );
}

// ============================================================ PERT (RF-84)

function PertCard({ data }: { data: IndicatorsData }) {
  const { pert, project } = data;
  const delta = pert.pathTe - pert.deterministicDays;

  return (
    <Card className="h-full lg:col-span-2">
      <CardContent className="flex h-full flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Ruta crítica PERT</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Estimación probabilística de la duración del proyecto
            </p>
          </div>
          {pert.available && pert.highUncertainty && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="outline" className="cursor-help gap-1 border-nx-warning/40 bg-nx-warning/10 text-nx-warning">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  Alta incertidumbre
                </Badge>
              </TooltipTrigger>
              <TooltipContent className="max-w-64 text-left">
                σ &gt; 15 % de la duración esperada: considera partir la tarea de mayor varianza.
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        {!pert.available ? (
          <div className="mt-3 flex-1">
            <EmptyState
              icon={<Gauge className="h-8 w-8" aria-hidden="true" />}
              title="PERT sin estimaciones"
              description="Añade estimaciones PERT (optimista/más probable/pesimista) a las tareas críticas desde el formulario de tareas."
            />
          </div>
        ) : (
          <>
            {/* ---- resumen de la ruta ---- */}
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">Duración esperada</p>
                <p className="mt-1 text-lg font-bold tabular-nums sm:text-xl">
                  {pert.pathTe.toFixed(1)}{" "}
                  <span className="text-xs font-normal text-muted-foreground">días</span>
                </p>
                <p className="text-[11px] text-muted-foreground">Σ te de la ruta crítica</p>
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">σ de la ruta</p>
                <p className="mt-1 text-lg font-bold tabular-nums sm:text-xl">
                  ±{pert.pathSigma.toFixed(2)}
                </p>
                <p className="text-[11px] text-muted-foreground">√(Σ σ²) en días</p>
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">vs CPM determinista</p>
                <p className="mt-1 text-lg font-bold tabular-nums sm:text-xl">
                  {pert.deterministicDays}{" "}
                  <span className="text-xs font-normal text-muted-foreground">días</span>
                </p>
                <Badge
                  variant="outline"
                  className={cn(
                    "mt-1 tabular-nums",
                    delta > 0.05
                      ? "border-nx-danger/30 bg-nx-danger/10 text-nx-danger"
                      : delta < -0.05
                        ? "border-nx-success/30 bg-nx-success/10 text-nx-success"
                        : "text-muted-foreground",
                  )}
                >
                  {delta > 0 ? "+" : ""}
                  {delta.toFixed(1)} d PERT
                </Badge>
              </div>
            </div>

            <Separator className="my-4" />

            {/* ---- calculadora interactiva (cliente, librería pura pert.ts) ---- */}
            <PertCalculator
              projectStart={project.projectStart}
              projectFinish={project.projectFinish}
              pathTe={pert.pathTe}
              pathSigma={pert.pathSigma}
            />

            <p className="mt-4 flex gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              PERT asume normalidad y una sola ruta crítica; con varias rutas casi críticas la
              probabilidad real puede ser menor.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function PertCalculator({
  projectStart, projectFinish, pathTe, pathSigma,
}: {
  projectStart: string;
  projectFinish: string;
  pathTe: number;
  pathSigma: number;
}) {
  const [target, setTarget] = useState(projectFinish);

  const calc = useMemo(() => {
    if (!target) return null;
    // días laborables aprox (lun–vie, sin feriados — ver indicators-panel-utils)
    const targetDays = workingDaysBetween(projectStart, target);
    const { z, p } = pertProbability(targetDays, pathTe, pathSigma);
    return { targetDays, z, p };
  }, [target, projectStart, pathTe, pathSigma]);

  const pct = calc ? Math.round(calc.p * 100) : null;
  const pctTone: HealthTone =
    pct == null ? "sin_datos" : pct >= 80 ? "verde" : pct >= 50 ? "ambar" : "rojo";
  const qualitative =
    pct == null ? "" : pct >= 80 ? "muy probable" : pct >= 50 ? "incierto" : "poco probable";

  const days90 = pertDaysAtConfidence(0.9, pathTe, pathSigma);
  const date90 = addWorkingDays(projectStart, Math.max(1, Math.ceil(days90)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-48 space-y-1.5">
          <Label htmlFor="pert-target-date" className="text-xs text-muted-foreground">
            Fecha objetivo de término
          </Label>
          <Input
            id="pert-target-date"
            type="date"
            value={target}
            min={projectStart}
            onChange={(e) => setTarget(e.target.value)}
          />
        </div>
        {calc && (
          <p className="pb-2 text-xs text-muted-foreground">
            ≈ {calc.targetDays} días laborables desde el inicio ({formatIsoDate(projectStart)})
          </p>
        )}
      </div>

      {calc ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="text-sm">
              P(terminar ≤ <span className="font-medium">{formatIsoDate(target)}</span>):
            </p>
            <p className={cn("text-2xl font-bold tabular-nums", HEALTH_VALUE_COLOR[pctTone])}>
              {pct} %
            </p>
          </div>
          <Progress
            value={pct ?? 0}
            aria-label={`Probabilidad de terminar para la fecha elegida: ${pct} por ciento`}
            className={cn("h-2", HEALTH_BAR[pctTone])}
          />
          <p className="text-xs text-muted-foreground">
            z = {calc.z.toFixed(2)} · {qualitative}
          </p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Elige una fecha para estimar la probabilidad.</p>
      )}

      <p className="text-xs text-muted-foreground">
        Fecha con 90 % de confianza:{" "}
        <span className="font-semibold text-foreground">{formatIsoDate(date90)}</span>{" "}
        <span className="text-muted-foreground/70">({Math.ceil(days90)} días laborables)</span>
      </p>
    </div>
  );
}

// ============================================================ tabla de críticas

function CriticalTasksCard({
  data, onOpenTask,
}: {
  data: IndicatorsData;
  onOpenTask?: (taskId: string) => void;
}) {
  const { criticalTasks, project } = data;
  return (
    <Card>
      <CardContent className="p-4 sm:p-5">
        <div className="mb-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Ruta crítica ({criticalTasks.length} {criticalTasks.length === 1 ? "tarea" : "tareas"})
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Ordenadas por fin temprano · su holgura (0 días) define la fecha del proyecto
          </p>
        </div>
        {criticalTasks.length === 0 ? (
          <EmptyState
            icon={<Route className="h-8 w-8" aria-hidden="true" />}
            title="Sin tareas críticas"
            description="La ruta crítica se calcula con tareas que tienen duración y dependencias."
          />
        ) : (
          <div className={cn("max-h-72 overflow-y-auto overflow-x-auto rounded-lg border", SCROLLBAR_THIN)}>
            <Table>
              <caption className="sr-only">
                Tareas de la ruta crítica del proyecto {project.code}
              </caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-16">WBS</TableHead>
                  <TableHead className="min-w-44">Tarea</TableHead>
                  <TableHead className="hidden md:table-cell">Responsable</TableHead>
                  <TableHead className="text-right">Holgura (d)</TableHead>
                  <TableHead>Fin plan.</TableHead>
                  <TableHead>Avance</TableHead>
                  <TableHead>Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {criticalTasks.map((t) => (
                  <CriticalTaskRowView key={t.id} task={t} projectStart={project.projectStart} onOpenTask={onOpenTask} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CriticalTaskRowView({
  task, projectStart, onOpenTask,
}: {
  task: CriticalTaskRow;
  projectStart: string;
  onOpenTask?: (taskId: string) => void;
}) {
  // efDays es half-open [es, ef): la tarea termina el día hábil ef (desde el inicio)
  const finishIso = addWorkingDays(projectStart, task.efDays);
  return (
    <TableRow className={task.late ? "bg-nx-danger/5" : undefined}>
      <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
        {task.wbsCode || "—"}
      </TableCell>
      <TableCell className="max-w-56">
        {onOpenTask ? (
          <button
            type="button"
            onClick={() => onOpenTask(task.id)}
            title={`Abrir detalle de ${task.title}`}
            className="rounded-sm text-left font-medium underline-offset-2 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          >
            <span className="block truncate">{task.title}</span>
          </button>
        ) : (
          <span className="block truncate font-medium" title={task.title}>
            {task.title}
          </span>
        )}
      </TableCell>
      <TableCell className="hidden max-w-36 md:table-cell">
        <span className="block truncate" title={task.assigneeName ?? undefined}>
          {task.assigneeName ?? "Sin asignar"}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-right tabular-nums">{task.totalFloat}</TableCell>
      <TableCell className="whitespace-nowrap tabular-nums">{formatIsoDate(finishIso)}</TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <Progress
            value={task.progressPct}
            aria-label={`Avance de ${task.title}: ${task.progressPct} por ciento`}
            className="h-1.5 w-14 shrink-0"
          />
          <span className="text-xs tabular-nums text-muted-foreground">{task.progressPct}%</span>
        </span>
      </TableCell>
      <TableCell>
        {task.late ? (
          <Badge variant="outline" className="border-nx-danger/30 bg-nx-danger/10 text-nx-danger">
            Retrasada
          </Badge>
        ) : task.progressPct >= 100 ? (
          <Badge variant="outline" className="border-nx-success/30 bg-nx-success/10 text-nx-success">
            Completada
          </Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">En plan</Badge>
        )}
      </TableCell>
    </TableRow>
  );
}
