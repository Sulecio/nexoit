"use client";
// Nexo TI — Panel del inventario vivo (v5.1, RF-199): KPIs de cobertura,
// duplicados pendientes, huérfanos y frescura; distribución por fuente y
// actividad reciente. Visible para todo el personal TI (la API solo exige
// sesión); las acciones de fusión viven en la pestaña Cola.
import { useQuery } from "@tanstack/react-query";
import {
  CalendarX2, CopyPlus, Info, Radar, RefreshCw, UserX2,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { apiGet, fmtDateTime } from "@/lib/nexoti/api";
import { INVENTORY_SOURCES, SNAPSHOT_OUTCOMES, label } from "@/lib/nexoti/constants";
import { timeAgo } from "@/components/nexoti/portal/portal-shared";
import type { DashboardData } from "./shared";

/** Clave de consulta compartida: la cola de fusión la invalida al actuar. */
export const DASHBOARD_KEY = ["inventory-dashboard"] as const;

/** Tonos suaves del resultado del snapshot (SNAPSHOT_OUTCOMES). */
const OUTCOME_BADGES: Record<string, string> = {
  creado: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  fusionado: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  actualizado: "border-border bg-muted text-muted-foreground",
  error: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
};

interface InventoryDashboardTabProps {
  /** Salta a la pestaña Cola de fusión (KPI clicable de duplicados). */
  onIrACola: () => void;
  /** Resalta el KPI mientras la pestaña Cola está activa. */
  colaActiva: boolean;
}

export function InventoryDashboardTab({ onIrACola, colaActiva }: InventoryDashboardTabProps) {
  const q = useQuery({
    queryKey: DASHBOARD_KEY,
    queryFn: () => apiGet<DashboardData>("/api/inventory/dashboard"),
  });
  const d = q.data;

  return (
    <div className="space-y-4">
      {/* Mensaje educativo breve (tono sobrio, sin marketing) */}
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          El inventario se mantiene vivo con agentes de equipo y descubrimiento; los
          duplicados se revisan en la cola.
        </span>
      </p>

      {q.isError ? (
        <Alert variant="destructive">
          <AlertTitle>No se pudo cargar el panel</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{q.error instanceof Error ? q.error.message : "Error desconocido"}</span>
            <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {/* KPIs (RF-199) */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              title="Cobertura de agentes"
              value={d ? `${d.coveragePct}%` : "—"}
              hint={d ? `${d.withSnapshot30d} de ${d.total} activos con snapshot ≤30d` : undefined}
              icon={Radar}
              tone={d ? (d.coveragePct >= 70 ? "success" : d.coveragePct >= 40 ? "warning" : "danger") : "default"}
              loading={q.isLoading}
            />
            <KpiCard
              title="Duplicados pendientes"
              value={d ? d.pendingMerges : "—"}
              hint={d && d.pendingMerges > 0 ? "Pares esperando revisión" : "Sin pares por revisar"}
              icon={CopyPlus}
              tone={d && d.pendingMerges > 0 ? "warning" : "success"}
              loading={q.isLoading}
              onClick={onIrACola}
              actionLabel="Ir a la cola de fusión"
              active={colaActiva}
            />
            <KpiCard
              title="Huérfanos"
              value={d ? d.orphans : "—"}
              hint="Descubiertos sin asignar"
              icon={UserX2}
              tone={d && d.orphans > 0 ? "warning" : "default"}
              loading={q.isLoading}
            />
            <KpiCard
              title="Sin reporte >90 días"
              value={d ? d.stale90d : "—"}
              hint="Activos con inventario vencido"
              icon={CalendarX2}
              tone={d && d.stale90d > 0 ? "warning" : "success"}
              loading={q.isLoading}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Distribución por fuente (barras HTML/CSS, sin librerías) */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Distribución por fuente</CardTitle>
                <CardDescription>
                  Cómo se conoció el último inventario de cada activo.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {q.isLoading ? (
                  <div className="space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-8 w-full" />
                    ))}
                  </div>
                ) : (
                  <SourceBars bySource={d?.bySource ?? []} />
                )}
              </CardContent>
            </Card>

            {/* Actividad reciente (últimos snapshots procesados) */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Actividad reciente</CardTitle>
                <CardDescription>Últimos reportes procesados por el inventario.</CardDescription>
              </CardHeader>
              <CardContent>
                {q.isLoading ? (
                  <div className="space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-8 w-full" />
                    ))}
                  </div>
                ) : !d || d.recentChanges.length === 0 ? (
                  <EmptyState
                    icon={<Radar />}
                    title="Aún no hay actividad de inventario"
                    description="Cuando los agentes o la importación reporten equipos, los cambios aparecerán aquí."
                  />
                ) : (
                  <ul className="max-h-96 divide-y overflow-y-auto pr-1" aria-label="Cambios recientes de inventario">
                    {d.recentChanges.map((c, i) => (
                      <li key={`${c.assetId}-${i}`} className="flex items-center gap-2 py-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium" title={c.code}>
                          {c.code}
                        </span>
                        <Badge
                          variant="outline"
                          className={OUTCOME_BADGES[c.change] ?? OUTCOME_BADGES.actualizado}
                        >
                          {label(SNAPSHOT_OUTCOMES, c.change)}
                        </Badge>
                        <span className="w-20 shrink-0 text-right text-xs text-muted-foreground" title={fmtDateTime(c.at)}>
                          {timeAgo(c.at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

/** Barras horizontales proporcionales por fuente (Agente/SNMP/Escáner/Importación/Manual). */
function SourceBars({ bySource }: { bySource: Array<{ source: string; count: number }> }) {
  const totalConFuente = bySource.reduce((acc, s) => acc + s.count, 0);
  const max = Math.max(...bySource.map((s) => s.count), 1);
  return (
    <div className="space-y-3">
      <ul className="space-y-2.5">
        {Object.entries(INVENTORY_SOURCES).map(([key, nombre]) => {
          const count = bySource.find((s) => s.source === key)?.count ?? 0;
          const pct = count === 0 ? 0 : Math.max((count / max) * 100, 2);
          return (
            <li key={key}>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium">{nombre}</span>
                <span className="tabular-nums text-muted-foreground">{count}</span>
              </div>
              {/* Barra: ancho proporcional al máximo (HTML/CSS puro) */}
              <div
                className="h-2 overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={`${nombre}: ${count} ${count === 1 ? "activo" : "activos"}`}
              >
                <div
                  className="h-full rounded-full bg-primary/70 transition-[width] duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        {totalConFuente} {totalConFuente === 1 ? "activo conoce" : "activos conocen"} su fuente de
        inventario; el resto fue inventariado fuera del descubrimiento.
      </p>
    </div>
  );
}
