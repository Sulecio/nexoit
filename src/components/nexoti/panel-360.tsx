"use client";
// Nexo TI — panel de contexto 360 del solicitante · v4.5.0 (RF-120)
// Componente PRESENTACIONAL (sin fetch): MAIN (T608) trae el contrato
// RequesterContext de GET /api/tickets/[id]/requester-context y cablea los
// callbacks de navegación. Degradación elegante: solicitante externo sin
// cuenta oculta activos/pendientes, y cada sección se omite si no aplica.
import { type JSX, type ReactNode } from "react";
import { Building2, History, Hourglass, MonitorSmartphone, Star, UserX, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/nexoti/status-badge";
// (v4.5.1, RF-130) término de glosario con ayuda inmediata (nivel 3)
import { HelpTerm } from "@/components/nexoti/help/help-term";
import { cn } from "@/lib/utils";
import { fmtDate, initials } from "@/lib/nexoti/api";
import {
  PRIORITIES,
  TICKET_STATUS,
  priorityBadge,
  ticketStatusBadge,
} from "@/lib/nexoti/constants";
import type { RequesterContext } from "@/lib/nexoti/types";

interface Panel360Props {
  /** undefined mientras carga la petición. */
  data: RequesterContext | undefined;
  isLoading?: boolean;
  /** Clic en otro ticket del solicitante (código visible al usuario). */
  onNavigateToTicket?: (code: string) => void;
  /** «+N más» / clic en chip de activo: ver todos los activos del solicitante. */
  onNavigateToAssets?: () => void;
}

/** Estilo de scrollbar discreto usado en las listas del proyecto. */
const THIN_SCROLL =
  "overflow-y-auto pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

/** Encabezado de sección del panel (mismo patrón que el detalle de ticket). */
function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      {children}
    </h4>
  );
}

/** Fila clicable (button) o estática (div) según haya handler — a11y intacta. */
function Row({ onClick, children, className }: { onClick?: () => void; children: ReactNode; className?: string }) {
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "w-full text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          className
        )}
      >
        {children}
      </button>
    );
  }
  return <div className={className}>{children}</div>;
}

function MiniKpi({
  label,
  value,
  tone = "default",
  star = false,
}: {
  label: React.ReactNode;
  value: string | number;
  tone?: "default" | "warning" | "success";
  star?: boolean;
}) {
  return (
    <div className="rounded-lg border p-3">
      <p className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p
        className={cn(
          "mt-1 flex items-center gap-1 text-xl font-semibold tabular-nums",
          tone === "warning" && "text-nx-warning",
          tone === "success" && "text-nx-success"
        )}
      >
        {star && value !== "—" && (
          <Star className="h-4 w-4 shrink-0 fill-amber-400 text-amber-500" aria-hidden="true" />
        )}
        {value}
      </p>
    </div>
  );
}

/** Nombre corto de activo para el chip (truncado determinista). */
function shortName(name: string, max = 18): string {
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

export function Panel360({
  data,
  isLoading,
  onNavigateToTicket,
  onNavigateToAssets,
}: Panel360Props): JSX.Element {
  // Carga inicial (sin datos aún): 3 skeletons compactos.
  if (isLoading && !data) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Cargando contexto del solicitante">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  if (!data) {
    return (
      <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        No hay contexto disponible del solicitante.
      </p>
    );
  }

  const { requester, organization, stats, tickets, assets, totalAssets, pendientes } = data;
  const csat = stats.csatPromedio;

  return (
    <div className="space-y-4">
      {/* --- Identidad del solicitante --- */}
      <div className="rounded-lg border p-4">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border bg-muted text-sm font-semibold"
            aria-hidden="true"
          >
            {initials(requester.name)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold" title={requester.name}>
                {requester.name}
              </h3>
              {requester.hasAccount === false && (
                <Badge
                  variant="outline"
                  className="border-nx-warning/25 bg-nx-warning/10 text-nx-warning"
                  title="Solicitante externo registrado sin cuenta de usuario"
                >
                  <UserX className="h-3 w-3" aria-hidden="true" />
                  Sin cuenta
                </Badge>
              )}
            </div>
            {requester.position && (
              <p className="truncate text-xs text-muted-foreground">{requester.position}</p>
            )}
            {requester.email && (
              <p className="truncate text-xs text-muted-foreground" title={requester.email}>
                {requester.email}
              </p>
            )}
            {requester.phone && (
              <p className="truncate text-xs text-muted-foreground">{requester.phone}</p>
            )}
          </div>
        </div>
      </div>

      {/* --- Fila de mini-KPIs --- */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MiniKpi label="Tickets" value={stats.total} />
        <MiniKpi label="Abiertos" value={stats.abiertos} tone="warning" />
        <MiniKpi label="Resueltos" value={stats.resueltos} tone="success" />
        <MiniKpi label={<HelpTerm slug="csat">CSAT promedio</HelpTerm>} value={csat === null ? "—" : csat.toFixed(1)} star />
      </div>

      {/* --- Organización --- */}
      {organization && (
        <div className="rounded-lg border p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={organization.name}>
                  {organization.name}
                </p>
                {organization.type && (
                  <p className="truncate text-xs text-muted-foreground">{organization.type}</p>
                )}
              </div>
            </div>
            <Badge
              variant="outline"
              className={
                organization.active !== false
                  ? "border-nx-success/25 bg-nx-success/10 text-nx-success"
                  : "border-border bg-muted text-muted-foreground"
              }
            >
              {organization.active !== false ? "Activo" : "Inactivo"}
            </Badge>
          </div>
        </div>
      )}

      {/* --- Activos asignados (solo solicitantes con cuenta) --- */}
      {requester.hasAccount && (
        <section aria-labelledby="nx360-activos">
          <SectionTitle icon={MonitorSmartphone}>
            <span id="nx360-activos">Activos asignados</span>
          </SectionTitle>
          {assets.length === 0 ? (
            <p className="text-sm text-muted-foreground">Sin activos asignados</p>
          ) : (
            <>
              <div className="flex max-h-[3.75rem] flex-wrap gap-1.5 overflow-hidden">
                {assets.map((a) => {
                  const chip = (
                    <>
                      <span className="font-mono font-medium">{a.code}</span>
                      <span className="truncate text-muted-foreground">{shortName(a.name)}</span>
                    </>
                  );
                  const tip = [a.code, a.name, a.siteName].filter(Boolean).join(" · ");
                  return onNavigateToAssets ? (
                    <button
                      key={a.id}
                      type="button"
                      onClick={onNavigateToAssets}
                      title={tip}
                      className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border bg-muted/50 px-2.5 py-1 text-xs transition-colors hover:border-nx-success/50 hover:bg-nx-success/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {chip}
                    </button>
                  ) : (
                    <span
                      key={a.id}
                      title={tip}
                      className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border bg-muted/50 px-2.5 py-1 text-xs"
                    >
                      {chip}
                    </span>
                  );
                })}
              </div>
              {totalAssets > assets.length && (
                onNavigateToAssets ? (
                  <button
                    type="button"
                    onClick={onNavigateToAssets}
                    className="mt-1.5 text-xs font-medium text-nx-success hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                  >
                    +{totalAssets - assets.length} más
                  </button>
                ) : (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    +{totalAssets - assets.length} más
                  </p>
                )
              )}
            </>
          )}
        </section>
      )}

      {/* --- Pendientes activos --- */}
      {pendientes.length > 0 && (
        <section aria-labelledby="nx360-pendientes">
          <SectionTitle icon={Hourglass}>
            <span id="nx360-pendientes">Pendientes activos</span>
          </SectionTitle>
          <ul className="divide-y rounded-lg border">
            {pendientes.map((p) => (
              <li key={p.id}>
                <Row
                  onClick={onNavigateToTicket ? () => onNavigateToTicket(p.code) : undefined}
                  className="flex items-center justify-between gap-2 p-2.5"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-medium">{p.code}</span>
                    <p className="truncate text-sm" title={p.title}>
                      {p.title}
                    </p>
                  </div>
                  <StatusBadge
                    dict={TICKET_STATUS}
                    value={p.status}
                    colorMap={ticketStatusBadge}
                    className="shrink-0 px-1.5 py-0 text-[10px]"
                  />
                </Row>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* --- Últimos tickets del solicitante --- */}
      <section aria-labelledby="nx360-tickets">
        <SectionTitle icon={History}>
          <span id="nx360-tickets">Últimos tickets</span>
        </SectionTitle>
        {tickets.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
            Sin otros tickets del solicitante.
          </p>
        ) : (
          <ul className={cn("max-h-72 divide-y rounded-lg border", THIN_SCROLL)}>
            {tickets.map((t) => (
              <li key={t.id}>
                <Row
                  onClick={onNavigateToTicket ? () => onNavigateToTicket(t.code) : undefined}
                  className="p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-medium">{t.code}</span>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      {t.csat != null && (
                        <span
                          className="inline-flex items-center gap-0.5 font-medium text-nx-warning"
                          title={`CSAT ${t.csat.toFixed(1)}`}
                        >
                          <Star className="h-3 w-3 fill-amber-400 text-amber-500" aria-hidden="true" />
                          {t.csat.toFixed(1)}
                        </span>
                      )}
                      <span className="whitespace-nowrap">{fmtDate(t.createdAt)}</span>
                    </span>
                  </div>
                  <p className="truncate text-sm" title={t.title}>
                    {t.title}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <StatusBadge
                      dict={TICKET_STATUS}
                      value={t.status}
                      colorMap={ticketStatusBadge}
                      className="px-1.5 py-0 text-[10px]"
                    />
                    <StatusBadge
                      dict={PRIORITIES}
                      value={t.priority}
                      colorMap={priorityBadge}
                      className="px-1.5 py-0 text-[10px]"
                    />
                  </div>
                </Row>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
