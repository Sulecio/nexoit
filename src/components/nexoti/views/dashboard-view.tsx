"use client";
// Nexo TI — Panel de control 2.0 (workspace de widgets, estilo osTicket 2.0):
// cada bloque es un widget personalizable (ocultar / reordenar / arrastrar) con
// persistencia en localStorage (nexoti.dashboard.widgets).
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity as ActivityIcon,
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  Copy,
  Eye,
  EyeOff,
  FileText,
  Flame,
  FolderKanban,
  Gauge,
  GripVertical,
  Headset,
  Inbox,
  KeyRound,
  LayoutGrid,
  ListChecks,
  Mail,
  MapPin,
  Monitor,
  RotateCcw,
  Server,
  Star,
  Ticket as TicketIcon,
  Timer,
  TrendingUp,
  Truck,
  User as UserIcon,
  Wallet,
  XCircle,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { EmptyState, PageHeader } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { apiGet, fmtDate, fmtDateTime, fmtMoney } from "@/lib/nexoti/api";
import { useList } from "@/lib/nexoti/hooks";
import {
  CONTRACT_STATUS, ISSUE_SEVERITIES, ISSUE_STATUSES, label, priorityBadge,
} from "@/lib/nexoti/constants";
import { cn } from "@/lib/utils";
import type { DashboardData, Issue, ListResponse, Ticket } from "@/lib/nexoti/types";

// ---- Paleta de gráficos (hex directos, sin azul primario) ----
const PALETTE = ["#10b981", "#0ea5e9", "#f59e0b", "#8b5cf6", "#71717a", "#ef4444"];
const ESTADO_COLORS: Record<string, string> = {
  Abierto: "#0ea5e9",
  "En progreso": "#8b5cf6",
  "Pendiente usuario": "#f59e0b",
  Resuelto: "#10b981",
  Cerrado: "#71717a",
  Cancelado: "#ef4444",
};
const PRIORIDAD_COLORS: Record<string, string> = {
  Crítica: "#ef4444",
  Alta: "#f59e0b",
  Media: "#0ea5e9",
  Baja: "#71717a",
};
const FUENTE_COLORS: Record<string, string> = {
  "Agente (consola)": "#71717a",
  "Portal cliente": "#14b8a6",
  "Correo electrónico": "#0ea5e9",
  API: "#8b5cf6",
  "Teléfono": "#f59e0b",
};

const BADGE_ROJO =
  "border-red-200 bg-red-100 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300";
const BADGE_AMBAR =
  "border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300";
const BADGE_NEUTRO =
  "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";

const LISTA_SCROLL =
  "max-h-80 overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-700";

const ACTION_LABELS: Record<string, string> = {
  creado: "Creado",
  actualizado: "Actualizado",
  eliminado: "Eliminado",
  estado: "Cambio de estado",
  comentario: "Comentario",
};

const ENTITY_ICONS: Record<string, LucideIcon> = {
  ticket: TicketIcon,
  asset: Monitor,
  user: UserIcon,
  site: MapPin,
  department: Building2,
  contract: FileText,
  license: KeyRound,
  supplier: Truck,
  infra: Server,
  project: FolderKanban,
  task: ListChecks,
  access: KeyRound,
};

// ==================== Catálogo de widgets ====================

type WidgetId =
  | "w-kpis" | "w-helpdesk" | "w-estado" | "w-prioridad" | "w-tendencia"
  | "w-carga" | "w-canal" | "w-sla" | "w-csat" | "w-issues"
  | "w-vencimientos" | "w-panorama" | "w-actividad";

interface WidgetDef {
  id: WidgetId;
  title: string;
  defaultVisible: boolean;
  /** Ocupa las 2 columnas del grid en pantallas lg+ */
  wide?: boolean;
}

const WIDGET_DEFS: WidgetDef[] = [
  { id: "w-kpis", title: "Indicadores clave", defaultVisible: true, wide: true },
  { id: "w-helpdesk", title: "Mesa de servicio", defaultVisible: true, wide: true },
  { id: "w-estado", title: "Tickets por estado", defaultVisible: true },
  { id: "w-prioridad", title: "Tickets por prioridad", defaultVisible: true },
  { id: "w-tendencia", title: "Tickets creados por mes", defaultVisible: true, wide: true },
  { id: "w-carga", title: "Carga por agente", defaultVisible: true },
  { id: "w-canal", title: "Tickets por canal de entrada", defaultVisible: true },
  { id: "w-sla", title: "SLA y vencidos", defaultVisible: true },
  { id: "w-csat", title: "Satisfacción del cliente", defaultVisible: true },
  { id: "w-issues", title: "Incidencias activas", defaultVisible: true },
  { id: "w-vencimientos", title: "Vencimientos próximos", defaultVisible: true },
  { id: "w-panorama", title: "Panorama general", defaultVisible: true },
  { id: "w-actividad", title: "Actividad reciente", defaultVisible: true, wide: true },
];

const WIDGET_MAP = new Map(WIDGET_DEFS.map((w) => [w.id, w]));

interface WidgetPrefs {
  order: WidgetId[];
  hidden: WidgetId[];
}

const STORAGE_KEY = "nexoti.dashboard.widgets";

const DEFAULT_PREFS: WidgetPrefs = {
  order: WIDGET_DEFS.map((w) => w.id),
  hidden: WIDGET_DEFS.filter((w) => !w.defaultVisible).map((w) => w.id),
};

/** Lee las preferencias guardadas y las fusiona con el catálogo (widgets nuevos al final) */
function readWidgetPrefs(): WidgetPrefs {
  const defaults = DEFAULT_PREFS.order;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as { order?: unknown; hidden?: unknown } | null;
    const savedOrder = Array.isArray(parsed?.order)
      ? parsed.order.filter((id): id is WidgetId => defaults.includes(id as WidgetId))
      : [];
    const order = [...savedOrder, ...defaults.filter((id) => !savedOrder.includes(id))];
    const hidden = Array.isArray(parsed?.hidden)
      ? parsed.hidden.filter((id): id is WidgetId => order.includes(id as WidgetId))
      : [];
    return { order, hidden };
  } catch {
    return DEFAULT_PREFS;
  }
}

const EMPTY_DASHBOARD: DashboardData = {
  tickets: {
    total: 0,
    abiertos: 0,
    enProgreso: 0,
    pendientesUsuario: 0,
    resueltos: 0,
    cerrados: 0,
    vencidos: 0,
    criticosAbiertos: 0,
    porEstado: [],
    porPrioridad: [],
    porSede: [],
    porCategoria: [],
    porFuente: [],
    cargaAgentes: [],
    tiempoMedioRespuestaHrs: null,
    tiempoMedioResolucionHrs: null,
    creadosPorMes: [],
    satisfaccionPromedio: null,
    satisfaccionTotal: 0,
    slaCumplimiento: null,
    escalados: 0,
    sinAsignar: 0,
  },
  emails: { recibidos: 0, procesados: 0, rechazados: 0, duplicados: 0, errores: 0, hoy: 0 },
  assets: { total: 0, enUso: 0, stock: 0, mantenimiento: 0, porTipo: [], porSede: [], porRenovar: 0 },
  infra: { total: 0, caidos: 0, degradados: 0, certificadosPorVencer: 0, criticos: 0 },
  tareas: { pendientes: 0, vencidas: 0, recurrentesPendientes: 0, completadasMes: 0 },
  proyectos: { activos: 0, completados: 0, enRiesgo: 0, promedioProgreso: 0 },
  accesos: { pendientes: 0 },
  costos: { mensualContratos: 0, anualContratos: 0, anualLicencias: 0, porSede: [] },
  vencimientos: { contratos: [], licencias: [], certificados: [] },
  actividad: [],
  mantenimientosCumplimiento: 0,
};

function fmtHrs(v: number | null): string {
  return v === null ? "—" : `${v.toFixed(1)} h`;
}

/** Fecha relativa corta en español; el título muestra la fecha completa */
function timeAgo(iso: string): string {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "justo ahora";
  if (min < 60) return `hace ${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `hace ${hrs} h`;
  const dias = Math.floor(hrs / 24);
  if (dias < 30) return `hace ${dias} d`;
  const meses = Math.floor(dias / 30);
  return `hace ${meses} ${meses === 1 ? "mes" : "meses"}`;
}

function DaysBadge({ days }: { days: number }) {
  if (days < 0) {
    return (
      <Badge variant="outline" className={BADGE_ROJO}>
        Vencido
      </Badge>
    );
  }
  const texto = `${days} día${days === 1 ? "" : "s"}`;
  if (days <= 15) {
    return (
      <Badge variant="outline" className={BADGE_ROJO}>
        {texto}
      </Badge>
    );
  }
  if (days <= 60) {
    return (
      <Badge variant="outline" className={BADGE_AMBAR}>
        {texto}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className={BADGE_NEUTRO}>
      {texto}
    </Badge>
  );
}

interface ChartCardProps {
  title: string;
  description?: string;
  loading: boolean;
  isEmpty: boolean;
  emptyDescription?: string;
  children: ReactElement;
}

function ChartCard({ title, description, loading, isEmpty, emptyDescription, children }: ChartCardProps) {
  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-[250px] w-full" aria-label={`Cargando ${title.toLowerCase()}`} />
        ) : isEmpty ? (
          <EmptyState
            title="Sin datos"
            description={emptyDescription ?? "No hay registros para graficar"}
          />
        ) : (
          <div role="img" aria-label={title}>
            <ResponsiveContainer width="100%" height={250}>
              {children}
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function MiniStat({
  icon: Icon,
  label: etiqueta,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border p-3">
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate text-[11px] font-medium uppercase tracking-wide">{etiqueta}</span>
      </div>
      <p className="mt-1.5 truncate text-lg font-bold tabular-nums">{value}</p>
      {hint && <p className="truncate text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

// ==================== Marco de widgets (modo personalización) ====================

interface WidgetFrameProps {
  def: WidgetDef;
  customizing: boolean;
  hidden: boolean;
  index: number;
  count: number;
  isDragging: boolean;
  onToggle: (id: WidgetId) => void;
  onMove: (id: WidgetId, dir: -1 | 1) => void;
  onDragStart: (id: WidgetId) => void;
  onDragEnd: () => void;
  onDropOn: (id: WidgetId) => void;
  children: ReactNode;
}

function WidgetFrame({
  def, customizing, hidden, index, count, isDragging,
  onToggle, onMove, onDragStart, onDragEnd, onDropOn, children,
}: WidgetFrameProps) {
  // Fuera del modo personalización los widgets ocultos no se renderizan
  if (!customizing && hidden) return null;

  return (
    <section
      aria-label={def.title}
      draggable={customizing}
      onDragStart={
        customizing
          ? (e) => {
              onDragStart(def.id);
              e.dataTransfer.effectAllowed = "move";
            }
          : undefined
      }
      onDragEnd={customizing ? onDragEnd : undefined}
      onDragOver={
        customizing
          ? (e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
            }
          : undefined
      }
      onDrop={
        customizing
          ? (e) => {
              e.preventDefault();
              onDropOn(def.id);
            }
          : undefined
      }
      className={cn(
        "relative min-w-0",
        def.wide && "lg:col-span-2",
        customizing &&
          "cursor-grab rounded-xl border-2 border-dashed border-primary/40 transition-opacity active:cursor-grabbing",
        customizing && hidden && "opacity-50",
        customizing && isDragging && "border-primary opacity-70"
      )}
    >
      {children}
      {customizing && (
        <div className="absolute inset-0 z-10 flex items-start justify-between gap-2 rounded-xl bg-background/30 p-2 backdrop-blur-[1px]">
          <Badge variant="secondary" className="max-w-[60%] gap-1 shadow-sm" title={def.title}>
            <GripVertical className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{def.title}</span>
            {hidden && <span className="whitespace-nowrap text-muted-foreground">· oculto</span>}
          </Badge>
          <div className="flex shrink-0 gap-1">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="h-8 w-8 shadow-sm"
              onClick={() => onToggle(def.id)}
              aria-label={hidden ? `Mostrar el widget ${def.title}` : `Ocultar el widget ${def.title}`}
              title={hidden ? "Mostrar widget" : "Ocultar widget"}
            >
              {hidden ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="h-8 w-8 shadow-sm"
              disabled={index === 0}
              onClick={() => onMove(def.id, -1)}
              aria-label={`Mover el widget ${def.title} hacia arriba`}
              title="Subir"
            >
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="h-8 w-8 shadow-sm"
              disabled={index === count - 1}
              onClick={() => onMove(def.id, 1)}
              aria-label={`Mover el widget ${def.title} hacia abajo`}
              title="Bajar"
            >
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

// ==================== Widgets con datos propios ====================

function SlaWidget({ t, loading }: { t: DashboardData["tickets"]; loading: boolean }) {
  const cumplimiento = t.slaCumplimiento ?? 0;
  return (
    <Card className="h-full">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">SLA y vencidos</CardTitle>
        <CardDescription>Cumplimiento de acuerdos y alertas de la mesa de servicio</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-16 w-full" />
            <div className="grid grid-cols-3 gap-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">Cumplimiento SLA</span>
                <span
                  className={cn(
                    "text-2xl font-bold tabular-nums",
                    t.slaCumplimiento === null ? "text-muted-foreground" : "text-nx-success"
                  )}
                >
                  {t.slaCumplimiento === null ? "—" : `${t.slaCumplimiento}%`}
                </span>
              </div>
              <div
                className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={cumplimiento}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Cumplimiento SLA"
              >
                <div
                  className="h-full rounded-full bg-nx-success transition-all"
                  style={{ width: `${cumplimiento}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Tickets resueltos dentro del acuerdo de servicio
              </p>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <MiniStat icon={AlertTriangle} label="Vencidos" value={t.vencidos} hint="SLA superado" />
              <MiniStat icon={TrendingUp} label="Escalados" value={t.escalados} hint="Abiertos" />
              <MiniStat icon={CircleDashed} label="Sin asignar" value={t.sinAsignar} hint="En cola" />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CsatWidget({
  avg, total, loading,
}: {
  avg: number | null;
  total: number;
  loading: boolean;
}) {
  // La distribución por estrellas no viene en /api/dashboard: se calcula en cliente
  const q = useQuery({
    queryKey: ["dashboard", "csat-dist"],
    queryFn: () => apiGet<ListResponse<Ticket>>("/api/tickets?limit=200"),
    staleTime: 60_000,
  });

  const dist = useMemo(() => {
    const counts = [0, 0, 0, 0, 0];
    for (const tk of q.data?.data ?? []) {
      const r = tk.satisfactionRating;
      if (typeof r === "number" && r >= 1 && r <= 5) counts[Math.trunc(r) - 1] += 1;
    }
    return counts;
  }, [q.data]);

  const maxDist = Math.max(1, ...dist);

  return (
    <Card className="h-full">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Satisfacción del cliente</CardTitle>
        <CardDescription>Encuesta de tickets resueltos (escala 1–5)</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-10 w-48" />
            <Skeleton className="h-2.5 w-full" />
            <Skeleton className="h-2.5 w-full" />
            <Skeleton className="h-2.5 w-3/4" />
          </div>
        ) : avg === null ? (
          <EmptyState
            icon={<Star className="h-8 w-8" aria-hidden="true" />}
            title="Sin encuestas todavía"
            description="La encuesta de satisfacción se envía al resolver un ticket."
          />
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-0.5" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star
                    key={n}
                    className={cn(
                      "h-5 w-5",
                      n <= Math.round(avg) ? "fill-nx-warning text-nx-warning" : "text-muted-foreground/40"
                    )}
                  />
                ))}
              </div>
              <div>
                <p className="text-2xl font-bold leading-none tabular-nums">
                  {avg.toFixed(1)}
                  <span className="text-sm font-normal text-muted-foreground">/5</span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {total} encuesta{total === 1 ? "" : "s"}
                </p>
              </div>
            </div>
            {q.isLoading ? (
              <div className="space-y-2" aria-busy="true">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Skeleton key={i} className="h-2.5 w-full" />
                ))}
              </div>
            ) : (
              <div
                role="img"
                aria-label={`Distribución de calificaciones: ${[5, 4, 3, 2, 1]
                  .map((n) => `${n} estrellas: ${dist[n - 1]}`)
                  .join(", ")}`}
              >
                {[5, 4, 3, 2, 1].map((n) => (
                  <div key={n} className="flex items-center gap-2 py-0.5">
                    <span className="flex w-9 shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
                      {n}
                      <Star
                        className={cn(
                          "h-3 w-3",
                          dist[n - 1] > 0
                            ? "fill-nx-warning text-nx-warning"
                            : "text-muted-foreground/40"
                        )}
                        aria-hidden="true"
                      />
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-nx-warning transition-all"
                        style={{ width: `${Math.round((dist[n - 1] / maxDist) * 100)}%` }}
                      />
                    </div>
                    <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                      {dist[n - 1]}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const SEVERITY_ORDER: Record<string, number> = { critica: 0, alta: 1, media: 2, baja: 3 };

function IssuesWidget() {
  const q = useList<ListResponse<Issue>>(["issues"], "/api/issues");

  // Solo incidencias activas (estado ≠ resuelto), ordenadas por severidad
  const issues = useMemo(() => {
    const activas = (q.data?.data ?? []).filter((i) => i.status !== "resuelto");
    return [...activas].sort(
      (a, b) =>
        (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9) ||
        new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
  }, [q.data]);

  return (
    <Card className="h-full">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">Incidencias activas</CardTitle>
          {!q.isLoading && !q.isError && (
            <Badge variant="secondary" className="tabular-nums">{issues.length}</Badge>
          )}
        </div>
        <CardDescription>Interrupciones y degradaciones de servicios en curso</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isLoading ? (
          <div className="space-y-2" aria-busy="true">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : q.isError ? (
          <EmptyState
            icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
            title="No se pudieron cargar las incidencias"
          />
        ) : issues.length === 0 ? (
          <EmptyState
            icon={<Zap className="h-8 w-8" aria-hidden="true" />}
            title="Sin incidencias activas"
            description="Todos los servicios operan con normalidad."
          />
        ) : (
          <ul className={LISTA_SCROLL}>
            {issues.map((i) => (
              <li
                key={i.id}
                className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={i.title}>
                    {i.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono">{i.code}</span> · {label(ISSUE_STATUSES, i.status)} ·
                    iniciada {timeAgo(i.startedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge
                    variant="outline"
                    className="gap-1 font-mono text-[11px]"
                    title="Tickets vinculados"
                  >
                    <TicketIcon className="h-3 w-3" aria-hidden="true" />
                    {i._count?.tickets ?? 0}
                  </Badge>
                  <Badge variant="outline" className={priorityBadge[i.severity] ?? ""}>
                    {label(ISSUE_SEVERITIES, i.severity)}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// ==================== Vista principal ====================

export function DashboardView() {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiGet<DashboardData>("/api/dashboard"),
  });

  const [customizing, setCustomizing] = useState(false);
  const [prefs, setPrefs] = useState<WidgetPrefs>(DEFAULT_PREFS);
  const [dragId, setDragId] = useState<WidgetId | null>(null);

  // Carga diferida de las preferencias guardadas (evita desajustes de hidratación)
  useEffect(() => {
    const t = setTimeout(() => setPrefs(readWidgetPrefs()), 0);
    return () => clearTimeout(t);
  }, []);

  /** Aplica un cambio y lo persiste en localStorage */
  const applyPrefs = (next: WidgetPrefs) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Almacenamiento no disponible: la personalización vive solo en memoria
    }
  };

  const toggleWidget = (id: WidgetId) => {
    const hidden = prefs.hidden.includes(id)
      ? prefs.hidden.filter((h) => h !== id)
      : [...prefs.hidden, id];
    applyPrefs({ ...prefs, hidden });
  };

  const moveWidget = (id: WidgetId, dir: -1 | 1) => {
    const order = [...prefs.order];
    const idx = order.indexOf(id);
    const target = idx + dir;
    if (idx === -1 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    applyPrefs({ ...prefs, order });
  };

  const dropWidget = (targetId: WidgetId) => {
    const sourceId = dragId;
    setDragId(null);
    if (!sourceId || sourceId === targetId) return;
    const order = [...prefs.order];
    const from = order.indexOf(sourceId);
    const to = order.indexOf(targetId);
    if (from === -1 || to === -1) return;
    order.splice(from, 1);
    order.splice(to, 0, sourceId);
    applyPrefs({ ...prefs, order });
  };

  const resetWidgets = () => {
    setPrefs(DEFAULT_PREFS);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // noop
    }
    toast.success("Panel restablecido a la vista predeterminada");
  };

  if (isError) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Panel de control"
          description="Resumen operativo del departamento de TI"
        />
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" />}
          title="No se pudo cargar el panel"
          description={error instanceof Error ? error.message : "Inténtalo de nuevo más tarde."}
        />
      </div>
    );
  }

  const d = data ?? EMPTY_DASHBOARD;
  const t = d.tickets;
  const abiertosTotal = t.abiertos + t.enProgreso + t.pendientesUsuario;
  const infraAlertas = d.infra.caidos + d.infra.degradados;
  const mesesVacios = t.creadosPorMes.every((m) => m.value === 0);
  const visibleCount = prefs.order.length - prefs.hidden.length;

  // Contenido de cada widget (el orden lo decide la personalización)
  const content: Record<WidgetId, ReactNode> = {
    "w-kpis": (
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
        <KpiCard
          title="Tickets abiertos"
          value={abiertosTotal}
          icon={TicketIcon}
          hint={`${t.vencidos} vencidos`}
          tone={t.vencidos > 0 ? "danger" : "default"}
          loading={isLoading}
        />
        <KpiCard
          title="Críticos abiertos"
          value={t.criticosAbiertos}
          icon={Flame}
          hint="Prioridad crítica activa"
          tone={t.criticosAbiertos > 0 ? "danger" : "success"}
          loading={isLoading}
        />
        <KpiCard
          title="Tiempo medio de resolución"
          value={fmtHrs(t.tiempoMedioResolucionHrs)}
          icon={Timer}
          hint={`Primera respuesta: ${fmtHrs(t.tiempoMedioRespuestaHrs)}`}
          tone="info"
          loading={isLoading}
        />
        <KpiCard
          title="Activos en uso"
          value={d.assets.enUso}
          icon={Monitor}
          hint={`${d.assets.total} en total`}
          tone="success"
          loading={isLoading}
        />
        <KpiCard
          title="Infra caída o degradada"
          value={infraAlertas}
          icon={Server}
          hint={`${d.infra.caidos} caídos · ${d.infra.degradados} degradados`}
          tone={d.infra.caidos > 0 ? "danger" : d.infra.degradados > 0 ? "warning" : "success"}
          loading={isLoading}
        />
        <KpiCard
          title="Tareas vencidas"
          value={d.tareas.vencidas}
          icon={CalendarClock}
          hint={`${d.tareas.pendientes} pendientes`}
          tone={d.tareas.vencidas > 0 ? "danger" : "default"}
          loading={isLoading}
        />
        <KpiCard
          title="Accesos pendientes"
          value={d.accesos.pendientes}
          icon={KeyRound}
          hint="Solicitudes por aprobar"
          tone={d.accesos.pendientes > 0 ? "warning" : "default"}
          loading={isLoading}
        />
        <KpiCard
          title="Costo mensual contratos"
          value={fmtMoney(d.costos.mensualContratos)}
          icon={Wallet}
          hint={`Anuales: ${fmtMoney(d.costos.anualContratos)}`}
          tone="info"
          loading={isLoading}
        />
      </div>
    ),
    "w-helpdesk": (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <MiniStat icon={Inbox} label="Correos recibidos" value={d.emails.recibidos} hint="Bitácora del gateway" />
        <MiniStat icon={CheckCircle2} label="Procesados" value={d.emails.procesados} hint="Convertidos en ticket" />
        <MiniStat icon={XCircle} label="Rechazados" value={d.emails.rechazados} hint="Filtros y baneo" />
        <MiniStat icon={Copy} label="Duplicados" value={d.emails.duplicados} hint="Mismo Message-ID" />
        <MiniStat icon={Mail} label="Correos hoy" value={d.emails.hoy} hint="Recibidos del día" />
        <MiniStat
          icon={Headset}
          label="Por canal"
          value={t.porFuente.map((f) => `${f.name.split(" ")[0]} ${f.value}`).join(" · ") || "—"}
          hint="Agente · Portal · Correo"
        />
      </div>
    ),
    "w-estado": (
      <ChartCard
        title="Tickets por estado"
        description="Distribución actual de la bandeja de tickets"
        loading={isLoading}
        isEmpty={t.porEstado.length === 0}
        emptyDescription="Aún no hay tickets registrados"
      >
        <PieChart>
          <Pie
            data={t.porEstado}
            dataKey="value"
            nameKey="name"
            innerRadius={55}
            outerRadius={85}
            paddingAngle={2}
            stroke="none"
          >
            {t.porEstado.map((entry, i) => (
              <Cell key={entry.name} fill={ESTADO_COLORS[entry.name] ?? PALETTE[i % PALETTE.length]} />
            ))}
          </Pie>
          <Tooltip />
          <Legend iconType="circle" iconSize={10} />
        </PieChart>
      </ChartCard>
    ),
    "w-prioridad": (
      <ChartCard
        title="Tickets por prioridad"
        description="Volumen de tickets según su prioridad"
        loading={isLoading}
        isEmpty={t.porPrioridad.length === 0}
        emptyDescription="Aún no hay tickets registrados"
      >
        <BarChart data={t.porPrioridad} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <Tooltip />
          <Bar dataKey="value" name="Tickets" radius={[4, 4, 0, 0]} maxBarSize={48}>
            {t.porPrioridad.map((entry, i) => (
              <Cell key={entry.name} fill={PRIORIDAD_COLORS[entry.name] ?? PALETTE[i % PALETTE.length]} />
            ))}
          </Bar>
        </BarChart>
      </ChartCard>
    ),
    "w-tendencia": (
      <ChartCard
        title="Tickets creados por mes"
        description="Evolución de los últimos 6 meses"
        loading={isLoading}
        isEmpty={mesesVacios}
        emptyDescription="Sin tickets creados en los últimos 6 meses"
      >
        <AreaChart data={t.creadosPorMes} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
          <defs>
            <linearGradient id="gradCreados" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
              <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <Tooltip />
          <Area
            type="monotone"
            dataKey="value"
            name="Creados"
            stroke="#10b981"
            strokeWidth={2}
            fill="url(#gradCreados)"
          />
        </AreaChart>
      </ChartCard>
    ),
    "w-carga": (
      <ChartCard
        title="Carga por agente"
        description="Tickets abiertos contra resueltos por agente TI"
        loading={isLoading}
        isEmpty={t.cargaAgentes.length === 0}
        emptyDescription="No hay agentes de TI registrados"
      >
        <BarChart
          data={t.cargaAgentes}
          layout="vertical"
          margin={{ top: 5, right: 10, left: 10, bottom: 0 }}
        >
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <YAxis
            type="category"
            dataKey="name"
            width={110}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12 }}
          />
          <Tooltip />
          <Legend iconType="circle" iconSize={10} />
          <Bar dataKey="abiertos" name="Abiertos" fill="#f59e0b" radius={[0, 4, 4, 0]} maxBarSize={16} />
          <Bar dataKey="resueltos" name="Resueltos" fill="#10b981" radius={[0, 4, 4, 0]} maxBarSize={16} />
        </BarChart>
      </ChartCard>
    ),
    "w-canal": (
      <ChartCard
        title="Tickets por canal de entrada"
        description="Cómo llegan las solicitudes: agente, portal o correo"
        loading={isLoading}
        isEmpty={t.porFuente.length === 0}
        emptyDescription="Aún no hay tickets registrados"
      >
        <BarChart data={t.porFuente} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <Tooltip />
          <Bar dataKey="value" name="Tickets" radius={[4, 4, 0, 0]} maxBarSize={48}>
            {t.porFuente.map((entry, i) => (
              <Cell key={entry.name} fill={FUENTE_COLORS[entry.name] ?? PALETTE[i % PALETTE.length]} />
            ))}
          </Bar>
        </BarChart>
      </ChartCard>
    ),
    "w-sla": <SlaWidget t={t} loading={isLoading} />,
    "w-csat": (
      <CsatWidget avg={t.satisfaccionPromedio} total={t.satisfaccionTotal} loading={isLoading} />
    ),
    "w-issues": <IssuesWidget />,
    "w-vencimientos": (
      <Card className="h-full">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Vencimientos próximos</CardTitle>
          <CardDescription>
            Contratos, licencias y certificados que vencen en 90 días o menos
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <Tabs defaultValue="contratos">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="contratos">
                  Contratos ({d.vencimientos.contratos.length})
                </TabsTrigger>
                <TabsTrigger value="licencias">
                  Licencias ({d.vencimientos.licencias.length})
                </TabsTrigger>
                <TabsTrigger value="certificados">
                  Certificados ({d.vencimientos.certificados.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="contratos" className="mt-3">
                {d.vencimientos.contratos.length === 0 ? (
                  <EmptyState
                    title="Sin contratos próximos a vencer"
                    description="No hay contratos que venzan en los próximos 90 días"
                  />
                ) : (
                  <ul className={LISTA_SCROLL}>
                    {d.vencimientos.contratos.map((c) => (
                      <li
                        key={c.id}
                        className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{c.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {fmtDate(c.endDate)} · {label(CONTRACT_STATUS, c.status)}
                          </p>
                        </div>
                        <DaysBadge days={c.daysLeft} />
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>

              <TabsContent value="licencias" className="mt-3">
                {d.vencimientos.licencias.length === 0 ? (
                  <EmptyState
                    title="Sin licencias próximas a vencer"
                    description="No hay licencias que venzan en los próximos 90 días"
                  />
                ) : (
                  <ul className={LISTA_SCROLL}>
                    {d.vencimientos.licencias.map((l) => (
                      <li
                        key={l.id}
                        className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{l.softwareName}</p>
                          <p className="text-xs text-muted-foreground">{fmtDate(l.expiresAt)}</p>
                        </div>
                        <DaysBadge days={l.daysLeft} />
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>

              <TabsContent value="certificados" className="mt-3">
                {d.vencimientos.certificados.length === 0 ? (
                  <EmptyState
                    title="Sin certificados próximos a vencer"
                    description="No hay certificados SSL que venzan en los próximos 90 días"
                  />
                ) : (
                  <ul className={LISTA_SCROLL}>
                    {d.vencimientos.certificados.map((c) => (
                      <li
                        key={c.id}
                        className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{c.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {fmtDate(c.certificateExpiresAt)}
                          </p>
                        </div>
                        <DaysBadge days={c.daysLeft} />
                      </li>
                    ))}
                  </ul>
                )}
              </TabsContent>
            </Tabs>
          )}
        </CardContent>
      </Card>
    ),
    "w-panorama": (
      <Card className="h-full">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Panorama general</CardTitle>
          <CardDescription>Proyectos, mantenimientos y licenciamiento</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="grid grid-cols-2 gap-3" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <MiniStat
                icon={FolderKanban}
                label="Proyectos activos"
                value={d.proyectos.activos}
                hint={d.proyectos.enRiesgo > 0 ? `${d.proyectos.enRiesgo} en riesgo` : "Sin riesgos"}
              />
              <MiniStat
                icon={Gauge}
                label="Progreso promedio"
                value={`${d.proyectos.promedioProgreso}%`}
                hint="Proyectos activos"
              />
              <MiniStat
                icon={ListChecks}
                label="Cumplimiento"
                value={`${d.mantenimientosCumplimiento}%`}
                hint="Tareas recurrentes hechas"
              />
              <MiniStat
                icon={KeyRound}
                label="Licencias / año"
                value={fmtMoney(d.costos.anualLicencias)}
                hint="Costo anual de licencias"
              />
            </div>
          )}
        </CardContent>
      </Card>
    ),
    "w-actividad": (
      <Card className="h-full">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Actividad reciente</CardTitle>
          <CardDescription>Últimos movimientos registrados en la plataforma</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : d.actividad.length === 0 ? (
            <EmptyState
              title="Sin actividad"
              description="Todavía no se han registrado movimientos en la plataforma"
            />
          ) : (
            <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 sm:gap-x-6">
              {d.actividad.map((a) => {
                const Icon = ENTITY_ICONS[a.entity] ?? ActivityIcon;
                return (
                  <li
                    key={a.id}
                    className="flex min-w-0 items-start gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted/60"
                  >
                    <div className="mt-0.5 shrink-0 rounded-lg bg-muted p-1.5">
                      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">
                        <span className="font-medium">{a.entityLabel ?? a.entity}</span>
                        <span className="text-muted-foreground">
                          {" "}
                          · {ACTION_LABELS[a.action] ?? a.action}
                        </span>
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {a.byUser?.name ?? "Sistema"}
                      </p>
                    </div>
                    <time
                      dateTime={a.createdAt}
                      title={fmtDateTime(a.createdAt)}
                      className="shrink-0 whitespace-nowrap pt-0.5 text-xs text-muted-foreground"
                    >
                      {timeAgo(a.createdAt)}
                    </time>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    ),
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Panel de control"
        description="Workspace personalizable: reordena y oculta los widgets según tu operación"
        actions={
          <>
            <Badge variant="secondary" className="gap-1.5 whitespace-nowrap">
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              {visibleCount} de {WIDGET_DEFS.length} widgets
            </Badge>
            <Button
              variant={customizing ? "default" : "outline"}
              size="sm"
              onClick={() => setCustomizing((c) => !c)}
              aria-pressed={customizing}
            >
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              {customizing ? "Finalizar" : "Personalizar"}
            </Button>
          <ContextualHelp modulo="dashboard" />
          </>
        }
      />

      {customizing && (
        <div className="flex flex-col gap-2 rounded-lg border border-dashed bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <GripVertical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Modo de personalización: oculta, muestra y reordena los widgets con los botones
            (también puedes arrastrarlos). Los cambios se guardan en este navegador.
          </p>
          <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={resetWidgets}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restablecer
          </Button>
        </div>
      )}

      {visibleCount === 0 && !customizing ? (
        <EmptyState
          icon={<LayoutGrid className="h-8 w-8" aria-hidden="true" />}
          title="No hay widgets visibles"
          description="Ocultaste todos los widgets del panel. Personaliza la vista para mostrarlos de nuevo."
          action={
            <Button variant="outline" size="sm" onClick={() => setCustomizing(true)}>
              <LayoutGrid className="mr-2 h-4 w-4" aria-hidden="true" /> Personalizar vista
            </Button>
          }
        />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2" aria-busy={isLoading}>
          {prefs.order.map((id, index) => {
            const def = WIDGET_MAP.get(id);
            if (!def) return null;
            return (
              <WidgetFrame
                key={id}
                def={def}
                customizing={customizing}
                hidden={prefs.hidden.includes(id)}
                index={index}
                count={prefs.order.length}
                isDragging={dragId === id}
                onToggle={toggleWidget}
                onMove={moveWidget}
                onDragStart={setDragId}
                onDragEnd={() => setDragId(null)}
                onDropOn={dropWidget}
              >
                {content[id]}
              </WidgetFrame>
            );
          })}
        </div>
      )}
    </div>
  );
}
