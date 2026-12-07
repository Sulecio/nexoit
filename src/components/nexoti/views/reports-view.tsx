"use client";
// Nexo TI — Reportes gerenciales: resumen ejecutivo, costos TI, operación por sede y bitácora
import { useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  Download,
  FileText,
  FolderKanban,
  History,
  KeyRound,
  Monitor,
  RefreshCw,
  Search,
  ShieldCheck,
  Ticket as TicketIcon,
  Timer,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { ReportsAgents } from "@/components/nexoti/reports-agents";
import { apiGet, daysUntil, exportCsv, fmtDate, fmtDateTime, fmtMoney } from "@/lib/nexoti/api";
import {
  ASSET_STATUS,
  ASSET_TYPES,
  BILLING_CYCLES,
  CONTRACT_STATUS,
  CONTRACT_TYPES,
  PRIORITIES,
  SITE_TYPES,
  TICKET_STATUS,
  assetStatusBadge,
  genericStatusBadge,
  label,
  priorityBadge,
  ticketStatusBadge,
  type Option,
} from "@/lib/nexoti/constants";
import { useList } from "@/lib/nexoti/hooks";
import type {
  ActivityLog,
  Asset,
  Contract,
  DashboardData,
  License,
  ListResponse,
  Site,
  Ticket,
} from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";

// ---- Colores de gráficos y badges (hex / clases directas, sin azul primario) ----
const COLOR_TICKETS = "#10b981";
const COLOR_ACTIVOS = "#0ea5e9";

const BADGE_ROJO =
  "border-red-200 bg-red-100 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300";
const BADGE_AMBAR =
  "border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300";
const BADGE_NEUTRO =
  "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";

const SCROLL_Y =
  "overflow-y-auto pr-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-zinc-300 dark:[&::-webkit-scrollbar-thumb]:bg-zinc-700";

const TABLA_SCROLL = cn("max-h-96 rounded-md border", SCROLL_Y);

// ---- Catálogo de entidades de la bitácora ----
interface EntityMeta {
  label: string;
  badge: string;
}

const ENTITIES: Record<string, EntityMeta> = {
  ticket: {
    label: "Ticket",
    badge: "border-sky-200 bg-sky-100 text-sky-800 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-300",
  },
  asset: {
    label: "Activo",
    badge: "border-emerald-200 bg-emerald-100 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300",
  },
  user: {
    label: "Usuario",
    badge: "border-violet-200 bg-violet-100 text-violet-800 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-300",
  },
  contract: {
    label: "Contrato",
    badge: "border-amber-200 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300",
  },
  site: {
    label: "Sede",
    badge: "border-teal-200 bg-teal-100 text-teal-800 dark:border-teal-900 dark:bg-teal-950 dark:text-teal-300",
  },
  department: {
    label: "Departamento",
    badge: "border-orange-200 bg-orange-100 text-orange-800 dark:border-orange-900 dark:bg-orange-950 dark:text-orange-300",
  },
  task: {
    label: "Tarea",
    badge: "border-cyan-200 bg-cyan-100 text-cyan-800 dark:border-cyan-900 dark:bg-cyan-950 dark:text-cyan-300",
  },
  project: {
    label: "Proyecto",
    badge: "border-rose-200 bg-rose-100 text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300",
  },
  infrastructure: {
    label: "Infraestructura",
    badge: "border-red-200 bg-red-100 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300",
  },
  license: {
    label: "Licencia",
    badge: "border-fuchsia-200 bg-fuchsia-100 text-fuchsia-800 dark:border-fuchsia-900 dark:bg-fuchsia-950 dark:text-fuchsia-300",
  },
  access_request: {
    label: "Acceso",
    badge: BADGE_NEUTRO,
  },
  supplier: {
    label: "Proveedor",
    badge: "border-lime-200 bg-lime-100 text-lime-800 dark:border-lime-900 dark:bg-lime-950 dark:text-lime-300",
  },
};

const ENTITY_FILTERS: Option[] = [
  { value: "ticket", label: "Tickets" },
  { value: "asset", label: "Activos" },
  { value: "user", label: "Usuarios" },
  { value: "contract", label: "Contratos" },
  { value: "site", label: "Sedes" },
  { value: "department", label: "Departamentos" },
  { value: "task", label: "Tareas" },
  { value: "project", label: "Proyectos" },
  { value: "infrastructure", label: "Infraestructura" },
  { value: "license", label: "Licencias" },
  { value: "access_request", label: "Solicitudes de acceso" },
];

const ACTION_LABELS: Record<string, string> = {
  creado: "Creado",
  actualizado: "Actualizado",
  eliminado: "Eliminado",
  estado: "Cambio de estado",
  comentario: "Comentario",
  asignacion: "Asignación",
  prioridad: "Cambio de prioridad",
  escalamiento: "Escalamiento",
  sla: "SLA",
};

const TICKET_STATUS_FIN = new Set(["resuelto", "cerrado", "cancelado"]);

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

// ---- Utilidades ----
function fmtHrs(v: number | null): string {
  return v === null ? "—" : `${v.toFixed(1)} h`;
}

function pct(parte: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((parte / total) * 100);
}

function slaVencido(t: Ticket): boolean {
  return (
    !!t.slaDueAt && !TICKET_STATUS_FIN.has(t.status) && new Date(t.slaDueAt).getTime() < Date.now()
  );
}

// ---- Piezas compartidas ----
function ErrorState({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
      title="No se pudo cargar el reporte"
      description={message ?? "Inténtalo de nuevo más tarde."}
      action={
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reintentar
        </Button>
      }
    />
  );
}

function VenceBadge({ date }: { date?: string | null }) {
  const days = daysUntil(date);
  if (days === null) {
    return (
      <Badge variant="outline" className={BADGE_NEUTRO}>
        Sin fecha
      </Badge>
    );
  }
  if (days < 0) {
    return (
      <Badge variant="outline" className={BADGE_ROJO}>
        Vencido
      </Badge>
    );
  }
  const texto = `${days} día${days === 1 ? "" : "s"}`;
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
    <Card>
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

interface TableCardProps {
  title: string;
  description?: string;
  onExport?: () => void;
  exportDisabled?: boolean;
  children: ReactNode;
}

function TableCard({ title, description, onExport, exportDisabled, children }: TableCardProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="text-base">{title}</CardTitle>
            {description && <CardDescription>{description}</CardDescription>}
          </div>
          {onExport && (
            <Button
              variant="outline"
              size="sm"
              onClick={onExport}
              disabled={exportDisabled}
              className="shrink-0"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// ============================================================
// TAB 1 — Resumen ejecutivo
// ============================================================
function ResumenTab() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiGet<DashboardData>("/api/dashboard"),
  });

  if (isError) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const d = data ?? EMPTY_DASHBOARD;
  const t = d.tickets;
  const abiertosTotal = t.abiertos + t.enProgreso + t.pendientesUsuario;
  const resueltosTot = t.resueltos + t.cerrados;
  const totalAnualTI = d.costos.anualContratos + d.costos.anualLicencias;
  const cumpl = d.mantenimientosCumplimiento;
  const totalCategorias = t.porCategoria.reduce((sum, c) => sum + c.value, 0);

  const exportCategorias = () => {
    exportCsv(
      "reporte-tickets-categoria.csv",
      ["Categoría", "Tickets", "% del total"],
      t.porCategoria.map((c) => [c.name, c.value, `${pct(c.value, t.total)}%`])
    );
  };

  return (
    <div className="space-y-4">
      {/* ---- KPIs gerenciales ---- */}
      <section aria-label="Indicadores gerenciales" className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          title="Tickets totales"
          value={t.total}
          icon={TicketIcon}
          hint={`${abiertosTotal} abiertos`}
          loading={isLoading}
        />
        <KpiCard
          title="Resueltos"
          value={`${pct(resueltosTot, t.total)}%`}
          icon={CheckCircle2}
          hint={`${resueltosTot} de ${t.total} tickets`}
          tone="success"
          loading={isLoading}
        />
        <KpiCard
          title="TMR resolución"
          value={fmtHrs(t.tiempoMedioResolucionHrs)}
          icon={Timer}
          hint="Tiempo medio de resolución"
          tone="info"
          loading={isLoading}
        />
        <KpiCard
          title="Cumplimiento mantenim."
          value={`${cumpl}%`}
          icon={ShieldCheck}
          hint="Tareas recurrentes a tiempo"
          tone={cumpl >= 80 ? "success" : cumpl >= 50 ? "warning" : "danger"}
          loading={isLoading}
        />
        <KpiCard
          title="Proyectos activos"
          value={d.proyectos.activos}
          icon={FolderKanban}
          hint={d.proyectos.enRiesgo > 0 ? `${d.proyectos.enRiesgo} en riesgo` : "Sin riesgos"}
          tone={d.proyectos.enRiesgo > 0 ? "warning" : "success"}
          loading={isLoading}
        />
        <KpiCard
          title="Costo anual TI"
          value={fmtMoney(totalAnualTI)}
          icon={Wallet}
          hint={`${fmtMoney(d.costos.anualContratos)} contratos · ${fmtMoney(d.costos.anualLicencias)} licencias`}
          tone="info"
          loading={isLoading}
        />
      </section>

      {/* ---- Gráficos por sede ---- */}
      <section aria-label="Gráficos por sede" className="grid gap-4 md:grid-cols-2">
        <ChartCard
          title="Tickets por sede"
          description="Volumen total de tickets registrados por sede"
          loading={isLoading}
          isEmpty={t.porSede.length === 0}
          emptyDescription="Aún no hay tickets registrados"
        >
          <BarChart data={t.porSede} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
            <Tooltip />
            <Bar dataKey="value" name="Tickets" fill={COLOR_TICKETS} radius={[4, 4, 0, 0]} maxBarSize={48} />
          </BarChart>
        </ChartCard>

        <ChartCard
          title="Activos por sede"
          description="Inventario de activos asignados a cada sede"
          loading={isLoading}
          isEmpty={d.assets.porSede.length === 0}
          emptyDescription="Aún no hay activos registrados"
        >
          <BarChart data={d.assets.porSede} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
            <Tooltip />
            <Bar dataKey="value" name="Activos" fill={COLOR_ACTIVOS} radius={[4, 4, 0, 0]} maxBarSize={48} />
          </BarChart>
        </ChartCard>
      </section>

      {/* ---- Tickets por categoría ---- */}
      <TableCard
        title="Tickets por categoría y prioridad"
        description="Distribución del volumen de tickets según su categoría de atención"
        onExport={exportCategorias}
        exportDisabled={t.porCategoria.length === 0}
      >
        {isLoading ? (
          <TableSkeleton rows={5} cols={2} />
        ) : t.porCategoria.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="h-8 w-8" aria-hidden="true" />}
            title="Sin categorías"
            description="Aún no hay tickets con categoría registrada"
          />
        ) : (
          <div className="overflow-hidden rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Categoría</TableHead>
                  <TableHead className="text-right">Tickets</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {t.porCategoria.map((c) => (
                  <TableRow key={c.name}>
                    <TableCell className="font-medium">{c.name}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {c.value}
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        ({pct(c.value, t.total)}%)
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right tabular-nums">{totalCategorias}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
      </TableCard>
    </div>
  );
}

// ============================================================
// TAB 2 — Costos tecnológicos
// ============================================================
function CostosTab() {
  const dash = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => apiGet<DashboardData>("/api/dashboard"),
  });
  const contractsQ = useList<ListResponse<Contract>>(["contracts"], "/api/contracts");
  const licensesQ = useList<ListResponse<License>>(["licenses"], "/api/licenses");

  if (dash.isError) {
    return (
      <ErrorState
        message={dash.error instanceof Error ? dash.error.message : undefined}
        onRetry={() => dash.refetch()}
      />
    );
  }

  const k = dash.data?.costos;
  const contratos = contractsQ.data?.data ?? [];
  const licencias = licensesQ.data?.data ?? [];
  const totalAnual = (k?.anualContratos ?? 0) + (k?.anualLicencias ?? 0);

  const exportContratos = () => {
    exportCsv(
      "reporte-contratos.csv",
      ["Nombre", "Proveedor", "Tipo", "Ciclo de facturación", "Costo", "Moneda", "Fin", "Días para vencer", "Estado"],
      contratos.map((c) => [
        c.name,
        c.supplier?.name ?? "",
        label(CONTRACT_TYPES, c.type),
        label(BILLING_CYCLES, c.billingCycle),
        c.cost ?? "",
        c.currency,
        c.endDate ? fmtDate(c.endDate) : "",
        daysUntil(c.endDate) ?? "",
        label(CONTRACT_STATUS, c.status),
      ])
    );
  };

  const exportLicencias = () => {
    exportCsv(
      "reporte-licencias.csv",
      ["Software", "Asientos usados", "Asientos totales", "Costo", "Moneda", "Expira", "Días para vencer"],
      licencias.map((l) => [
        l.softwareName,
        l.usedSeats,
        l.totalSeats,
        l.cost ?? "",
        l.currency,
        l.expiresAt ? fmtDate(l.expiresAt) : "",
        daysUntil(l.expiresAt) ?? "",
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* ---- KPIs de costo ---- */}
      <section aria-label="Costos tecnológicos" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <KpiCard
          title="Costo mensual contratos"
          value={fmtMoney(k?.mensualContratos)}
          icon={Wallet}
          hint="Contratos activos"
          loading={dash.isLoading}
        />
        <KpiCard
          title="Costo anual contratos"
          value={fmtMoney(k?.anualContratos)}
          icon={FileText}
          hint="Contratos activos"
          loading={dash.isLoading}
        />
        <KpiCard
          title="Costo anual licencias"
          value={fmtMoney(k?.anualLicencias)}
          icon={KeyRound}
          hint="Suscripciones de software"
          loading={dash.isLoading}
        />
        <KpiCard
          title="Total anual estimado"
          value={fmtMoney(totalAnual)}
          icon={CircleDollarSign}
          hint="Contratos + licencias"
          tone="info"
          loading={dash.isLoading}
        />
      </section>

      {/* ---- Contratos ---- */}
      <TableCard
        title="Contratos"
        description={contractsQ.isLoading ? "Cargando…" : `${contratos.length} contratos registrados`}
        onExport={exportContratos}
        exportDisabled={contratos.length === 0}
      >
        {contractsQ.isLoading ? (
          <TableSkeleton rows={6} cols={8} />
        ) : contractsQ.isError ? (
          <ErrorState
            message={contractsQ.error instanceof Error ? contractsQ.error.message : undefined}
            onRetry={() => contractsQ.refetch()}
          />
        ) : contratos.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-8 w-8" aria-hidden="true" />}
            title="Sin contratos"
            description="No hay contratos registrados con proveedores"
          />
        ) : (
          <div className={TABLA_SCROLL}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nombre</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Ciclo</TableHead>
                  <TableHead className="text-right">Costo</TableHead>
                  <TableHead>Fin</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Vencimiento</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {contratos.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="max-w-56 truncate font-medium" title={c.name}>
                      {c.name}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {c.supplier?.name ?? "—"}
                    </TableCell>
                    <TableCell>{label(CONTRACT_TYPES, c.type)}</TableCell>
                    <TableCell>{label(BILLING_CYCLES, c.billingCycle)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmtMoney(c.cost, c.currency)}
                    </TableCell>
                    <TableCell>{fmtDate(c.endDate)}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={genericStatusBadge[c.status] ?? BADGE_NEUTRO}
                      >
                        {label(CONTRACT_STATUS, c.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <VenceBadge date={c.endDate} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TableCard>

      {/* ---- Licencias ---- */}
      <TableCard
        title="Licencias"
        description={licensesQ.isLoading ? "Cargando…" : `${licencias.length} licencias registradas`}
        onExport={exportLicencias}
        exportDisabled={licencias.length === 0}
      >
        {licensesQ.isLoading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : licensesQ.isError ? (
          <ErrorState
            message={licensesQ.error instanceof Error ? licensesQ.error.message : undefined}
            onRetry={() => licensesQ.refetch()}
          />
        ) : licencias.length === 0 ? (
          <EmptyState
            icon={<KeyRound className="h-8 w-8" aria-hidden="true" />}
            title="Sin licencias"
            description="No hay licencias de software registradas"
          />
        ) : (
          <div className={TABLA_SCROLL}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Software</TableHead>
                  <TableHead>Asientos</TableHead>
                  <TableHead className="text-right">Costo</TableHead>
                  <TableHead>Expira</TableHead>
                  <TableHead>Vencimiento</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {licencias.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="max-w-56 truncate font-medium" title={l.softwareName}>
                      {l.softwareName}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {l.usedSeats} / {l.totalSeats}
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        ({pct(l.usedSeats, l.totalSeats)}% uso)
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmtMoney(l.cost, l.currency)}
                    </TableCell>
                    <TableCell>{fmtDate(l.expiresAt)}</TableCell>
                    <TableCell>
                      <VenceBadge date={l.expiresAt} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TableCard>
    </div>
  );
}

// ============================================================
// TAB 3 — Operación por sede
// ============================================================
function SedesTab() {
  const [siteId, setSiteId] = useState("todos");
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const assetsQ = useList<ListResponse<Asset>>(["assets"], "/api/assets", { siteId });
  const ticketsQ = useList<ListResponse<Ticket>>(["tickets"], "/api/tickets", { siteId });

  const sites = sitesQ.data?.data ?? [];
  const activos = assetsQ.data?.data ?? [];
  const tickets = ticketsQ.data?.data ?? [];
  const selectedName =
    siteId === "todos" ? "Todas las sedes" : (sites.find((s) => s.id === siteId)?.name ?? "Sede");

  const totales = sites.reduce(
    (acc, s) => ({
      departments: acc.departments + (s._count?.departments ?? 0),
      users: acc.users + (s._count?.users ?? 0),
      assets: acc.assets + (s._count?.assets ?? 0),
      tickets: acc.tickets + (s._count?.tickets ?? 0),
    }),
    { departments: 0, users: 0, assets: 0, tickets: 0 }
  );

  const exportSedes = () => {
    exportCsv(
      "reporte-sedes.csv",
      ["Sede", "Código", "Tipo", "Departamentos", "Usuarios", "Activos", "Tickets"],
      sites.map((s) => [
        s.name,
        s.code,
        label(SITE_TYPES, s.type),
        s._count?.departments ?? 0,
        s._count?.users ?? 0,
        s._count?.assets ?? 0,
        s._count?.tickets ?? 0,
      ])
    );
  };

  const exportActivos = () => {
    exportCsv(
      "reporte-activos-por-sede.csv",
      ["Código", "Tipo", "Estado", "Asignado", "Costo", "Moneda", "Sede"],
      activos.map((a) => [
        a.code,
        label(ASSET_TYPES, a.type),
        label(ASSET_STATUS, a.status),
        a.assignedTo?.name ?? "",
        a.purchaseCost ?? "",
        a.currency,
        a.site?.name ?? "",
      ])
    );
  };

  const exportTicketsSede = () => {
    exportCsv(
      "reporte-tickets-por-sede.csv",
      ["Código", "Título", "Estado", "Prioridad", "Límite SLA", "SLA vencido", "Sede"],
      tickets.map((t) => [
        t.code,
        t.title,
        label(TICKET_STATUS, t.status),
        label(PRIORITIES, t.priority),
        t.slaDueAt ? fmtDateTime(t.slaDueAt) : "",
        slaVencido(t) ? "Sí" : "No",
        t.site?.name ?? "",
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* ---- Selector de sede ---- */}
      <div
        className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
        role="group"
        aria-label="Filtro por sede"
      >
        <div className="flex items-center gap-2">
          <label htmlFor="reporte-sede" className="whitespace-nowrap text-sm font-medium">
            Sede
          </label>
          <Select value={siteId} onValueChange={setSiteId}>
            <SelectTrigger id="reporte-sede" className="w-full sm:w-64">
              <SelectValue placeholder="Todas las sedes" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todas las sedes</SelectItem>
              {sites.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-sm text-muted-foreground">
          {assetsQ.isLoading || ticketsQ.isLoading
            ? "Cargando operación…"
            : `${activos.length} activos · ${tickets.length} tickets`}
        </p>
      </div>

      {/* ---- Resumen por sede ---- */}
      <TableCard
        title="Resumen por sede"
        description={sitesQ.isLoading ? "Cargando…" : `${sites.length} sedes registradas`}
        onExport={exportSedes}
        exportDisabled={sites.length === 0}
      >
        {sitesQ.isLoading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : sitesQ.isError ? (
          <ErrorState
            message={sitesQ.error instanceof Error ? sitesQ.error.message : undefined}
            onRetry={() => sitesQ.refetch()}
          />
        ) : sites.length === 0 ? (
          <EmptyState
            icon={<Building2 className="h-8 w-8" aria-hidden="true" />}
            title="Sin sedes"
            description="No hay sedes registradas en la plataforma"
          />
        ) : (
          <div className="overflow-hidden rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Sede</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead className="text-right">Departamentos</TableHead>
                  <TableHead className="text-right">Usuarios</TableHead>
                  <TableHead className="text-right">Activos</TableHead>
                  <TableHead className="text-right">Tickets</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sites.map((s) => (
                  <TableRow
                    key={s.id}
                    className={siteId === s.id ? "bg-muted/60" : undefined}
                  >
                    <TableCell className="font-medium">
                      {s.name}
                      <span className="ml-1.5 text-xs text-muted-foreground">{s.code}</span>
                    </TableCell>
                    <TableCell>{label(SITE_TYPES, s.type)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s._count?.departments ?? 0}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s._count?.users ?? 0}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s._count?.assets ?? 0}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s._count?.tickets ?? 0}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className="text-muted-foreground">{sites.length} sedes</TableCell>
                  <TableCell className="text-right tabular-nums">{totales.departments}</TableCell>
                  <TableCell className="text-right tabular-nums">{totales.users}</TableCell>
                  <TableCell className="text-right tabular-nums">{totales.assets}</TableCell>
                  <TableCell className="text-right tabular-nums">{totales.tickets}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
      </TableCard>

      {/* ---- Activos de la sede ---- */}
      <TableCard
        title={`Activos — ${selectedName}`}
        description={assetsQ.isLoading ? "Cargando…" : `${activos.length} activos`}
        onExport={exportActivos}
        exportDisabled={activos.length === 0}
      >
        {assetsQ.isLoading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : assetsQ.isError ? (
          <ErrorState
            message={assetsQ.error instanceof Error ? assetsQ.error.message : undefined}
            onRetry={() => assetsQ.refetch()}
          />
        ) : activos.length === 0 ? (
          <EmptyState
            icon={<Monitor className="h-8 w-8" aria-hidden="true" />}
            title="Sin activos"
            description={
              siteId === "todos"
                ? "No hay activos registrados en la plataforma"
                : "Esta sede no tiene activos asignados"
            }
          />
        ) : (
          <div className={TABLA_SCROLL}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Código</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Asignado</TableHead>
                  <TableHead className="text-right">Costo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activos.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.code}</TableCell>
                    <TableCell>{label(ASSET_TYPES, a.type)}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={assetStatusBadge[a.status] ?? BADGE_NEUTRO}
                      >
                        {label(ASSET_STATUS, a.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {a.assignedTo?.name ?? "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {fmtMoney(a.purchaseCost, a.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TableCard>

      {/* ---- Tickets de la sede ---- */}
      <TableCard
        title={`Tickets — ${selectedName}`}
        description={ticketsQ.isLoading ? "Cargando…" : `${tickets.length} tickets`}
        onExport={exportTicketsSede}
        exportDisabled={tickets.length === 0}
      >
        {ticketsQ.isLoading ? (
          <TableSkeleton rows={6} cols={5} />
        ) : ticketsQ.isError ? (
          <ErrorState
            message={ticketsQ.error instanceof Error ? ticketsQ.error.message : undefined}
            onRetry={() => ticketsQ.refetch()}
          />
        ) : tickets.length === 0 ? (
          <EmptyState
            icon={<TicketIcon className="h-8 w-8" aria-hidden="true" />}
            title="Sin tickets"
            description={
              siteId === "todos"
                ? "No hay tickets registrados en la plataforma"
                : "Esta sede no tiene tickets registrados"
            }
          />
        ) : (
          <div className={TABLA_SCROLL}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Código</TableHead>
                  <TableHead>Título</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Prioridad</TableHead>
                  <TableHead>SLA</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tickets.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.code}</TableCell>
                    <TableCell className="max-w-72 truncate" title={t.title}>
                      {t.title}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={ticketStatusBadge[t.status] ?? BADGE_NEUTRO}>
                        {label(TICKET_STATUS, t.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={priorityBadge[t.priority] ?? BADGE_NEUTRO}>
                        {label(PRIORITIES, t.priority)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {slaVencido(t) ? (
                        <span className="font-medium text-red-600 dark:text-red-400">
                          {fmtDateTime(t.slaDueAt)} · vencido
                        </span>
                      ) : (
                        <span className="text-muted-foreground">{fmtDateTime(t.slaDueAt)}</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TableCard>
    </div>
  );
}

// ============================================================
// TAB 4 — Bitácora de actividad
// ============================================================
function BitacoraTab() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [entity, setEntity] = useState("todos");

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const list = useList<ListResponse<ActivityLog>>(["activity"], "/api/activity", {
    q,
    entity,
    limit: 200,
  });

  const entries = list.data?.data ?? [];
  const total = list.data?.total ?? 0;
  const hasFilters = q !== "" || entity !== "todos";

  const limpiarFiltros = () => {
    setQInput("");
    setQ("");
    setEntity("todos");
  };

  const exportBitacora = () => {
    exportCsv(
      "reporte-bitacora.csv",
      ["Fecha", "Entidad", "Acción", "Registro", "Usuario"],
      entries.map((a) => [
        fmtDateTime(a.createdAt),
        ENTITIES[a.entity]?.label ?? a.entity,
        ACTION_LABELS[a.action] ?? a.action,
        a.entityLabel ?? a.entityId,
        a.byUser?.name ?? "Sistema",
      ])
    );
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="text-base">Bitácora de actividad</CardTitle>
            <CardDescription>
              {list.isLoading
                ? "Cargando…"
                : `${total} registro${total === 1 ? "" : "s"}` +
                  (entries.length < total ? ` · mostrando ${entries.length}` : "")}
            </CardDescription>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={exportBitacora}
            disabled={entries.length === 0}
            className="shrink-0"
          >
            <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {/* ---- Filtros ---- */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search
              className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Buscar en la bitácora…"
              className="pl-8"
              aria-label="Buscar en la bitácora"
            />
          </div>
          <Select value={entity} onValueChange={setEntity}>
            <SelectTrigger id="bitacora-entidad" className="w-full sm:w-56">
              <SelectValue placeholder="Todas las entidades" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todas las entidades</SelectItem>
              {ENTITY_FILTERS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={limpiarFiltros}>
              <X className="h-4 w-4" aria-hidden="true" /> Limpiar
            </Button>
          )}
        </div>

        {/* ---- Timeline ---- */}
        {list.isError ? (
          <div className="mt-4">
            <ErrorState
              message={list.error instanceof Error ? list.error.message : undefined}
              onRetry={() => list.refetch()}
            />
          </div>
        ) : list.isLoading ? (
          <div className="mt-4 space-y-3" aria-busy="true">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={<History className="h-8 w-8" aria-hidden="true" />}
              title={hasFilters ? "Sin resultados" : "Bitácora vacía"}
              description={
                hasFilters
                  ? "Ningún movimiento coincide con los filtros aplicados."
                  : "Todavía no se han registrado movimientos en la plataforma."
              }
              action={
                hasFilters ? (
                  <Button variant="outline" size="sm" onClick={limpiarFiltros}>
                    Limpiar filtros
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div
            className={cn("mt-4 max-h-[480px]", SCROLL_Y)}
            role="log"
            aria-label="Entradas de la bitácora"
          >
            <ol className="ml-2">
              {entries.map((a) => {
                const meta = ENTITIES[a.entity];
                return (
                  <li
                    key={a.id}
                    className="relative border-l-2 border-muted pb-4 pl-5 last:border-l-transparent last:pb-0"
                  >
                    <span
                      className="absolute -left-[7px] top-0.5 h-3 w-3 rounded-full border-2 border-background bg-muted-foreground/50"
                      aria-hidden="true"
                    />
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Badge variant="outline" className={meta?.badge ?? BADGE_NEUTRO}>
                        {meta?.label ?? a.entity}
                      </Badge>
                      <span className="text-sm font-medium">
                        {ACTION_LABELS[a.action] ?? a.action}
                      </span>
                      <span className="min-w-0 truncate text-sm text-muted-foreground">
                        {a.entityLabel ?? a.entityId}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {a.byUser?.name ?? "Sistema"} ·{" "}
                      <time dateTime={a.createdAt}>{fmtDateTime(a.createdAt)}</time>
                    </p>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ============================================================
// Vista principal
// ============================================================
export function ReportsView() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Reportes gerenciales"
        description="Indicadores ejecutivos, costos tecnológicos, operación por sede y bitácora de actividad"
        actions={<ContextualHelp modulo="reports" />}
      />
      <Tabs defaultValue="resumen">
        <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5">
          <TabsTrigger value="resumen">Resumen ejecutivo</TabsTrigger>
          <TabsTrigger value="equipo" className="gap-1.5">
            <Users className="h-4 w-4" aria-hidden="true" /> Equipo
          </TabsTrigger>
          <TabsTrigger value="costos">Costos</TabsTrigger>
          <TabsTrigger value="sedes">Operación por sede</TabsTrigger>
          <TabsTrigger value="bitacora">Bitácora</TabsTrigger>
        </TabsList>
        <TabsContent value="resumen" className="mt-4">
          <ResumenTab />
        </TabsContent>
        <TabsContent value="equipo" className="mt-4">
          <ReportsAgents />
        </TabsContent>
        <TabsContent value="costos" className="mt-4">
          <CostosTab />
        </TabsContent>
        <TabsContent value="sedes" className="mt-4">
          <SedesTab />
        </TabsContent>
        <TabsContent value="bitacora" className="mt-4">
          <BitacoraTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
