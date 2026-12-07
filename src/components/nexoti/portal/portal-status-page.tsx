"use client";
// Nexo TI — Portal del cliente · página de estado del sistema (v4.4.2, RF-100/T208)
// Porta la antigua SystemStatusSection: GET /api/issues (refresco por minuto)
// con tarjetas de incidentes activos (barra de tono por estado, servicios
// afectados, última actualización y timeline expandible con detalle bajo
// demanda GET /api/issues/[id]) e historial de incidentes resueltos.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity, AlertTriangle, CheckCircle2, ChevronDown, RefreshCw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { apiGet, fmtDateTime } from "@/lib/nexoti/api";
import { ISSUE_SEVERITIES } from "@/lib/nexoti/constants";
import {
  formatDuration, issueStatusAccent, issueStatusLabel, issueStatusTone, parseServices,
} from "@/lib/nexoti/kb-issues";
import type { Issue, ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";

export function PortalStatusPage() {
  const issuesQ = useQuery({
    queryKey: ["portal-issues"],
    queryFn: () => apiGet<ListResponse<Issue>>("/api/issues"),
    refetchInterval: 60_000,
  });
  const issues = issuesQ.data?.data ?? [];
  const active = issues.filter((i) => i.status !== "resuelto");
  const resolved = issues
    .filter((i) => i.status === "resuelto")
    .sort((a, b) => new Date(b.resolvedAt ?? b.startedAt).getTime() - new Date(a.resolvedAt ?? a.startedAt).getTime())
    .slice(0, 10);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight sm:text-2xl">
            <span
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
            >
              <Activity className="h-5 w-5" />
            </span>
            Estado del sistema
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Incidentes en curso y su historial de actualizaciones, revisado cada minuto.
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => issuesQ.refetch()}
          aria-label="Actualizar estado"
          className="size-11 shrink-0"
        >
          <RefreshCw className={cn("h-4 w-4", issuesQ.isFetching && "animate-spin")} aria-hidden="true" />
        </Button>
      </div>

      {issuesQ.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      ) : issuesQ.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar el estado"
          description={issuesQ.error instanceof Error ? issuesQ.error.message : "Error desconocido"}
          action={
            <Button variant="outline" size="sm" onClick={() => issuesQ.refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Reintentar
            </Button>
          }
        />
      ) : (
        <>
          {active.length === 0 ? (
            <div
              role="status"
              className="flex items-center gap-3 rounded-xl border border-nx-success/25 bg-nx-success/10 p-4 text-nx-success"
            >
              <CheckCircle2 className="h-6 w-6 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">Todos los sistemas operativos</p>
                <p className="text-sm text-nx-success/80">
                  No hay incidentes activos. Última revisión: {fmtDateTime(new Date().toISOString())}
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {active.map((issue) => (
                <ActiveIssueCard key={issue.id} issue={issue} />
              ))}
            </div>
          )}

          {/* Historial de incidentes */}
          <section aria-labelledby="historial-incidentes">
            <h2
              id="historial-incidentes"
              className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground"
            >
              Historial de incidentes
            </h2>
            {resolved.length === 0 ? (
              <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                Aún no hay incidentes resueltos registrados.
              </p>
            ) : (
              <div className="divide-y rounded-xl border bg-card">
                {resolved.map((issue) => (
                  <ResolvedIssueRow key={issue.id} issue={issue} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** Tarjeta de incidente activo con timeline expandible. */
function ActiveIssueCard({ issue }: { issue: Issue }) {
  const [open, setOpen] = useState(false);
  const detailQ = useQuery({
    queryKey: ["portal-issue-detail", issue.id],
    queryFn: () => apiGet<Issue>(`/api/issues/${issue.id}`),
  });
  const updates = detailQ.data?.updates ?? [];
  const latest = updates[0];
  const services = parseServices(issue.services);

  return (
    <article className="relative overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow hover:shadow-md">
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-0 left-0 w-1.5", issueStatusAccent[issue.status] ?? "bg-nx-warning")}
      />
      <div className="p-5 pl-6">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={cn("font-medium", issueStatusTone[issue.status] ?? "")}>
            {issueStatusLabel(issue.status)}
          </Badge>
          <StatusBadge dict={ISSUE_SEVERITIES} value={issue.severity} colorMap={{}} />
        </div>
        <h3 className="mt-1.5 font-semibold leading-snug">{issue.title}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Inicio: {fmtDateTime(issue.startedAt)} · En curso {formatDuration(issue.startedAt)}
        </p>
        {services.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {services.map((s) => (
              <Badge key={s.name} variant="secondary" className="gap-1 text-xs font-normal">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    s.status === "operativo" ? "bg-nx-success" : s.status === "caido" ? "bg-nx-danger" : "bg-nx-warning"
                  )}
                />
                {s.name}
              </Badge>
            ))}
          </div>
        )}
        {latest && (
          <p className="mt-2 rounded-lg bg-muted/60 p-2.5 text-sm">
            <span className="text-xs text-muted-foreground">
              Última actualización · {fmtDateTime(latest.createdAt)}
            </span>
            <br />
            {latest.message}
          </p>
        )}
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="mt-1 h-9 px-2 text-xs text-primary">
              <ChevronDown
                className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
                aria-hidden="true"
              />
              {open ? "Ocultar historial" : "Ver historial"}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            {detailQ.isLoading ? (
              <div className="mt-2 space-y-2" aria-busy="true">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : updates.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">Sin actualizaciones publicadas.</p>
            ) : (
              <ol className="relative mt-2 space-y-3 border-l pl-4">
                {updates.map((u) => (
                  <li key={u.id} className="relative">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute -left-[23px] top-1 size-3 rounded-full border-2 border-card",
                        u.status === "resuelto" ? "bg-nx-success" : u.status === "identificado" ? "bg-nx-accent" : "bg-nx-warning"
                      )}
                    />
                    <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                      {issueStatusLabel(u.status)}
                      {" · "}{fmtDateTime(u.createdAt)}
                    </p>
                    <p className="text-sm">{u.message}</p>
                  </li>
                ))}
              </ol>
            )}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </article>
  );
}

/** Fila de historial (incidente resuelto) expandible. */
function ResolvedIssueRow({ issue }: { issue: Issue }) {
  const [open, setOpen] = useState(false);
  const detailQ = useQuery({
    queryKey: ["portal-issue-detail", issue.id],
    queryFn: () => apiGet<Issue>(`/api/issues/${issue.id}`),
    enabled: open,
  });
  const updates = detailQ.data?.updates ?? [];

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="flex items-center gap-2 p-3">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-nx-success" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{issue.title}</p>
          <p className="text-xs text-muted-foreground">
            {fmtDateTime(issue.startedAt)} · Resuelto en {formatDuration(issue.startedAt, issue.resolvedAt)}
          </p>
        </div>
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-9"
            aria-label={open ? `Ocultar detalle de ${issue.title}` : `Ver detalle de ${issue.title}`}
          >
            <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <div className="border-t bg-muted/30 px-3 py-2.5">
          {open && detailQ.isLoading ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ) : updates.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sin actualizaciones registradas.</p>
          ) : (
            <ol className="relative space-y-2.5 border-l pl-4">
              {updates.map((u) => (
                <li key={u.id} className="relative">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute -left-[23px] top-1 size-2.5 rounded-full border-2 border-card",
                      u.status === "resuelto" ? "bg-nx-success" : u.status === "identificado" ? "bg-nx-accent" : "bg-nx-warning"
                    )}
                  />
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    {issueStatusLabel(u.status)}
                    {" · "}{fmtDateTime(u.createdAt)}
                  </p>
                  <p className="text-sm">{u.message}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
