"use client";
// Nexo TI — KPIs de rendimiento del equipo de TI (pestaña "Equipo" de reportes)
// ¿Quién resuelve más y quién demora más? Carga, SLA, CSAT y tendencia por agente.
// Autónomo: se alimenta de GET /api/reports/agents?days={7|30|90|365}
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ClipboardList,
  Download,
  RefreshCw,
  ShieldCheck,
  Star,
  Timer,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { cn } from "@/lib/utils";

// ---- Tipos (espejo de la respuesta de /api/reports/agents) ----

interface AgentRow {
  id: string;
  name: string;
  email: string;
  assigned: number;
  open: number;
  resolved: number;
  resolutionRatePct: number;
  avgFirstResponseHs: number | null;
  avgResolutionHs: number | null;
  slaCompliancePct: number | null;
  csatAvg: number | null;
  csatCount: number;
  overdue: number;
}

interface AgentsReport {
  rangeDays: number;
  agents: AgentRow[];
  departmentSummary: { name: string; tickets: number; resolved: number; avgResolutionHs: number | null }[];
  trend: { date: string; created: number; resolved: number }[];
  totals: {
    tickets: number;
    resolved: number;
    avgResolutionHs: number | null;
    slaCompliancePct: number | null;
    csatAvg: number | null;
  };
}

// ---- Configuración ----

const RANGE_OPTIONS = [
  { value: "7", label: "Últimos 7 días" },
  { value: "30", label: "Últimos 30 días" },
  { value: "90", label: "Últimos 90 días" },
  { value: "365", label: "Últimos 365 días" },
];

// Colores de gráficos (sin azul primario, marca navy)
const BRAND_NAVY = "#042556";
const COLOR_CREADOS = "#0ea5e9";
const COLOR_RESUELTOS = "#10b981";

const BADGE_RAPIDO =
  "border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300";
const BADGE_LENTO =
  "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900";

type SortKey =
  | "name"
  | "assigned"
  | "open"
  | "resolved"
  | "resolutionRatePct"
  | "avgFirstResponseHs"
  | "avgResolutionHs"
  | "slaCompliancePct"
  | "csatAvg"
  | "overdue";

const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: "name", label: "Agente" },
  { key: "assigned", label: "Asignados", numeric: true },
  { key: "open", label: "Abiertos", numeric: true },
  { key: "resolved", label: "Resueltos", numeric: true },
  { key: "resolutionRatePct", label: "Tasa resolución %", numeric: true },
  { key: "avgFirstResponseHs", label: "1ª respuesta (h)", numeric: true },
  { key: "avgResolutionHs", label: "Resolución (h)", numeric: true },
  { key: "slaCompliancePct", label: "SLA %", numeric: true },
  { key: "csatAvg", label: "CSAT", numeric: true },
  { key: "overdue", label: "Vencidos", numeric: true },
];

// ---- Utilidades de formato (es) ----

const fmtInt = (v: unknown): string => new Intl.NumberFormat("es-GT").format(Number(v));

function fmtHrs(v: number | null): string {
  return v === null ? "—" : `${v.toFixed(1)} h`;
}

function fmtPct(v: number | null): string {
  return v === null ? "—" : `${v.toFixed(1)} %`;
}

function fmtCsat(v: number | null): string {
  return v === null ? "—" : v.toFixed(1);
}

/** Etiqueta corta de día: "12 feb" (fecha local desde YYYY-MM-DD) */
function fmtDay(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  }).replace(/\./g, "");
}

function fmtDayLong(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Primer nombre para ejes compactos */
function shortName(name: string): string {
  return name.split(" ")[0] ?? name;
}

/** Comparador con nulos siempre al final (independiente de la dirección) */
function compareAgents(a: AgentRow, b: AgentRow, key: SortKey, dir: "asc" | "desc"): number {
  const mul = dir === "asc" ? 1 : -1;
  if (key === "name") return a.name.localeCompare(b.name) * mul;
  const va = a[key];
  const vb = b[key];
  if (va === null && vb === null) return 0;
  if (va === null) return 1;
  if (vb === null) return -1;
  return (va - vb) * mul;
}

// ---- Exportación CSV (BOM UTF-8 + separador ";") ----

function exportAgentsCsv(days: number, agents: AgentRow[]): void {
  const headers = [
    "Agente",
    "Email",
    "Asignados",
    "Abiertos",
    "Resueltos",
    "Tasa resolución (%)",
    "1ª respuesta (h)",
    "Resolución (h)",
    "SLA (%)",
    "CSAT",
    "Encuestas CSAT",
    "Vencidos",
  ];
  const rows = agents.map((a) => [
    a.name,
    a.email,
    a.assigned,
    a.open,
    a.resolved,
    a.resolutionRatePct,
    a.avgFirstResponseHs,
    a.avgResolutionHs,
    a.slaCompliancePct,
    a.csatAvg,
    a.csatCount,
    a.overdue,
  ]);
  const esc = (v: string | number | null | undefined) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers, ...rows].map((r) => r.map(esc).join(";")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rendimiento-equipo-${days}d.csv`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success(`CSV exportado (${rows.length} agentes)`);
}

// ---- Piezas ----

function ErrorState({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
      title="No se pudo cargar el reporte del equipo"
      description={message ?? "Inténtalo de nuevo más tarde."}
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reintentar
        </Button>
      }
    />
  );
}

function SortHeader({
  label,
  active,
  dir,
  numeric,
  onSort,
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  numeric?: boolean;
  onSort: () => void;
}) {
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <TableHead className={cn(numeric && "text-right")}>
      <button
        type="button"
        onClick={onSort}
        aria-label={`Ordenar por ${label}`}
        className={cn(
          "inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
          numeric && "justify-end",
          active && "text-foreground",
        )}
      >
        {label}
        <Icon className="h-3 w-3" aria-hidden="true" />
      </button>
    </TableHead>
  );
}

// ============================================================
// Componente principal
// ============================================================

export function ReportsAgents() {
  const [days, setDays] = useState(30);
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState<AgentsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("resolved");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/reports/agents?days=${days}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `Error ${res.status}`);
        }
        const json = (await res.json()) as AgentsReport;
        if (cancelled) return;
        setData(json);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "Error desconocido");
        toast.error("No se pudo cargar el reporte del equipo");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [days, reloadKey]);

  /** Reinicia el estado de carga desde un manejador de evento (cambio de rango / reintento) */
  const beginLoad = () => {
    setLoading(true);
    setError(null);
  };

  const agents = data?.agents ?? [];
  const isEmpty = !loading && !error && agents.length === 0;

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "name" ? "asc" : "desc");
    }
  };

  const sortedAgents = useMemo(
    () => [...agents].sort((a, b) => compareAgents(a, b, sortKey, sortDir)),
    [agents, sortKey, sortDir],
  );

  // Mejor (más rápido) y peor (más lento) tiempo de resolución medio
  const { bestId, worstId } = useMemo(() => {
    const withRes = agents
      .filter((a) => a.avgResolutionHs !== null)
      .map((a) => ({ id: a.id, v: a.avgResolutionHs as number }))
      .sort((x, y) => x.v - y.v);
    if (withRes.length < 2 || withRes[0].v === withRes[withRes.length - 1].v) {
      return { bestId: null, worstId: null };
    }
    return { bestId: withRes[0].id, worstId: withRes[withRes.length - 1].id };
  }, [agents]);

  const totals = data?.totals;
  const slaTone =
    totals?.slaCompliancePct == null
      ? "default"
      : totals.slaCompliancePct >= 90
        ? "success"
        : totals.slaCompliancePct >= 70
          ? "warning"
          : "danger";
  const csatTone =
    totals?.csatAvg == null
      ? "default"
      : totals.csatAvg >= 4
        ? "success"
        : totals.csatAvg >= 3
          ? "warning"
          : "danger";

  const barData = useMemo(
    () => agents.map((a) => ({ name: a.name, resueltos: a.resolved })),
    [agents],
  );

  const handleExport = () => {
    if (!data || agents.length === 0) return;
    exportAgentsCsv(days, sortedAgents);
  };

  if (error) {
    return (
      <ErrorState
        message={error}
        onRetry={() => {
          beginLoad();
          setReloadKey((k) => k + 1);
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Barra de control */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">Rendimiento del equipo de TI</h2>
          <p className="text-xs text-muted-foreground">
            Carga, velocidad de resolución, SLA y satisfacción por agente. Haz clic en los
            encabezados para ordenar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Select
            value={String(days)}
            onValueChange={(v) => {
              setDays(Number(v));
              beginLoad();
            }}
          >
            <SelectTrigger className="w-44" aria-label="Seleccionar rango del reporte">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={loading || agents.length === 0}
          >
            <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard title="Asignados" value={0} icon={ClipboardList} loading />
            <KpiCard title="Resueltos" value={0} icon={CheckCircle2} loading />
            <KpiCard title="Resolución media" value={0} icon={Timer} loading />
            <KpiCard title="Cumplimiento SLA" value={0} icon={ShieldCheck} loading />
            <KpiCard title="CSAT medio" value={0} icon={Star} loading />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-[310px] w-full" />
            <Skeleton className="h-[310px] w-full" />
          </div>
          <TableSkeleton rows={6} cols={10} />
        </div>
      ) : isEmpty ? (
        <EmptyState
          icon={<Users className="h-8 w-8" aria-hidden="true" />}
          title="Sin datos en el rango"
          description="No hay tickets asignados ni resueltos por agentes en el período seleccionado."
        />
      ) : (
        <>
          {/* KPIs del equipo */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard
              title="Asignados"
              value={totals?.tickets ?? 0}
              icon={ClipboardList}
              tone="info"
              hint={`En los últimos ${days} días`}
            />
            <KpiCard
              title="Resueltos"
              value={totals?.resolved ?? 0}
              icon={CheckCircle2}
              tone="success"
              hint="Resueltos dentro del rango"
            />
            <KpiCard
              title="Resolución media"
              value={fmtHrs(totals?.avgResolutionHs ?? null)}
              icon={Timer}
              hint="Desde creación a resolución"
            />
            <KpiCard
              title="Cumplimiento SLA"
              value={fmtPct(totals?.slaCompliancePct ?? null)}
              icon={ShieldCheck}
              tone={slaTone}
              hint="Resueltos dentro del SLA"
            />
            <KpiCard
              title="CSAT medio"
              value={fmtCsat(totals?.csatAvg ?? null)}
              icon={Star}
              tone={csatTone}
              hint="Escala 1 a 5"
            />
          </div>

          {/* Gráficas */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Tickets resueltos por agente</CardTitle>
                <CardDescription>Quién resuelve más en los últimos {days} días</CardDescription>
              </CardHeader>
              <CardContent>
                <div role="img" aria-label="Tickets resueltos por agente">
                  <ResponsiveContainer width="100%" height={250}>
                    <BarChart data={barData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="name"
                        tickFormatter={shortName}
                        tick={{ fontSize: 12 }}
                        interval="preserveStartEnd"
                      />
                      <YAxis allowDecimals={false} width={32} tick={{ fontSize: 12 }} />
                      <Tooltip
                        cursor={{ fillOpacity: 0.08 }}
                        contentStyle={{ fontSize: 12, borderRadius: 8 }}
                        formatter={(value) => [fmtInt(value), "Resueltos"]}
                      />
                      <Bar
                        dataKey="resueltos"
                        name="Resueltos"
                        fill={BRAND_NAVY}
                        radius={[4, 4, 0, 0]}
                        maxBarSize={48}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Tendencia creados vs resueltos</CardTitle>
                <CardDescription>Evolución diaria de los últimos {days} días</CardDescription>
              </CardHeader>
              <CardContent>
                <div role="img" aria-label="Tendencia diaria de tickets creados y resueltos">
                  <ResponsiveContainer width="100%" height={250}>
                    <AreaChart data={data?.trend ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <defs>
                        <linearGradient id="gradCreados" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={COLOR_CREADOS} stopOpacity={0.35} />
                          <stop offset="95%" stopColor={COLOR_CREADOS} stopOpacity={0.05} />
                        </linearGradient>
                        <linearGradient id="gradResueltos" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={COLOR_RESUELTOS} stopOpacity={0.35} />
                          <stop offset="95%" stopColor={COLOR_RESUELTOS} stopOpacity={0.05} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={fmtDay}
                        tick={{ fontSize: 12 }}
                        minTickGap={24}
                      />
                      <YAxis allowDecimals={false} width={32} tick={{ fontSize: 12 }} />
                      <Tooltip
                        contentStyle={{ fontSize: 12, borderRadius: 8 }}
                        labelFormatter={fmtDayLong}
                        formatter={(value) => fmtInt(value)}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Area
                        type="monotone"
                        dataKey="created"
                        name="Creados"
                        stroke={COLOR_CREADOS}
                        strokeWidth={2}
                        fill="url(#gradCreados)"
                      />
                      <Area
                        type="monotone"
                        dataKey="resolved"
                        name="Resueltos"
                        stroke={COLOR_RESUELTOS}
                        strokeWidth={2}
                        fill="url(#gradResueltos)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Tabla detallada */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Detalle por agente</CardTitle>
              <CardDescription>
                {agents.length} agente{agents.length === 1 ? "" : "s"} · orden actual:{" "}
                {COLUMNS.find((c) => c.key === sortKey)?.label} ({sortDir === "asc" ? "ascendente" : "descendente"})
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    {COLUMNS.map((col) => (
                      <SortHeader
                        key={col.key}
                        label={col.label}
                        numeric={col.numeric}
                        active={sortKey === col.key}
                        dir={sortDir}
                        onSort={() => toggleSort(col.key)}
                      />
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sortedAgents.map((a) => (
                    <TableRow
                      key={a.id}
                      className={cn(a.id === worstId && "bg-nx-warning/5")}
                    >
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="font-medium">{a.name}</span>
                          <span className="text-xs text-muted-foreground max-w-52 truncate">
                            {a.email}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{a.assigned}</TableCell>
                      <TableCell className="text-right tabular-nums">{a.open}</TableCell>
                      <TableCell className="text-right tabular-nums font-medium">
                        {a.resolved}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmtPct(a.resolutionRatePct)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmtHrs(a.avgFirstResponseHs)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        <span className="inline-flex items-center justify-end gap-1.5">
                          {fmtHrs(a.avgResolutionHs)}
                          {a.id === bestId && (
                            <Badge variant="outline" className={cn("text-[10px] px-1.5", BADGE_RAPIDO)}>
                              Más rápido
                            </Badge>
                          )}
                          {a.id === worstId && (
                            <Badge variant="outline" className={cn("text-[10px] px-1.5", BADGE_LENTO)}>
                              Más lento
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmtPct(a.slaCompliancePct)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {a.csatAvg === null ? (
                          "—"
                        ) : (
                          <span>
                            {fmtCsat(a.csatAvg)}{" "}
                            <span className="text-xs text-muted-foreground">({a.csatCount})</span>
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {a.overdue > 0 ? (
                          <span className="font-medium text-nx-danger">{a.overdue}</span>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
