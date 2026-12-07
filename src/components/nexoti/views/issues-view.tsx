"use client";
// Nexo TI — Incidencias mayores y página de estado (osTicket 2.0 Issues)
// KPIs, listado con duración en vivo, panel de detalle con timeline de
// actualizaciones y vinculación de tickets abiertos.
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Activity, CheckCircle2, Clock, Link2, Link2Off, Loader2, Plus, Search, Siren,
  Trash2, TrendingUp,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, PageHeader } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  ISSUE_SEVERITIES, ISSUE_STATUSES, PRIORITIES, TICKET_STATUS,
  issueSeverityOptions, issueStatusOptions, priorityBadge, ticketStatusBadge,
} from "@/lib/nexoti/constants";
import {
  formatDuration, issueStatusTone, parseServices, servicesToJson,
} from "@/lib/nexoti/kb-issues";
import { apiPatch, apiPost, fmtDateTime } from "@/lib/nexoti/api";
import { useList } from "@/lib/nexoti/hooks";
import { cn } from "@/lib/utils";
import type { Issue, ListResponse, Ticket } from "@/lib/nexoti/types";

const WEEK_MS = 7 * 24 * 3_600_000;

function IssueStatusBadge({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={cn("font-medium", issueStatusTone[status] ?? "")}>
      {ISSUE_STATUSES[status as keyof typeof ISSUE_STATUSES] ?? status}
    </Badge>
  );
}

// ==================== Vista principal ====================

export function IssuesView() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("todos");
  const [severity, setSeverity] = useState("todos");

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Listado filtrado + consulta completa para KPIs
  const listQ = useList<ListResponse<Issue>>(["issues"], "/api/issues", { q, status, severity });
  const kpiQ = useList<ListResponse<Issue>>(["issues", "kpi"], "/api/issues");
  const all = kpiQ.data?.data ?? [];

  const activeCount = all.filter((i) => i.status !== "resuelto").length;
  const resolvedWeek = all.filter(
    (i) => i.status === "resuelto" && i.resolvedAt && Date.now() - new Date(i.resolvedAt).getTime() <= WEEK_MS
  ).length;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="Incidencias del sistema"
        description="Incidentes mayores que afectan servicios: timeline público, severidad y tickets vinculados."
        actions={
            <>
            <Button onClick={() => setFormOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo incidente
            </Button>
            <ContextualHelp modulo="issues" />
            </>
        }
      />

      {/* KPIs */}
      <div className="flex flex-wrap gap-2">
        <KpiChip icon={<Siren className="h-4 w-4" aria-hidden="true" />} label="Activas" value={activeCount} tone="warning" />
        <KpiChip icon={<CheckCircle2 className="h-4 w-4" aria-hidden="true" />} label="Resueltas esta semana" value={resolvedWeek} tone="success" />
        <KpiChip icon={<Activity className="h-4 w-4" aria-hidden="true" />} label="Total" value={all.length} tone="muted" />
      </div>

      {/* Filtros */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={qInput} onChange={(e) => setQInput(e.target.value)}
            placeholder="Buscar por código, título o descripción…" className="pl-8" aria-label="Buscar incidencias"
          />
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filtrar por estado">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos los estados</SelectItem>
              {issueStatusOptions.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={severity} onValueChange={setSeverity}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Filtrar por severidad">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Severidad</SelectItem>
              {issueSeverityOptions.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Listado */}
      {listQ.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}
        </div>
      ) : listQ.isError ? (
        <EmptyState
          icon={<Siren aria-hidden="true" />}
          title="No se pudieron cargar las incidencias"
          description={listQ.error instanceof Error ? listQ.error.message : "Error desconocido"}
        />
      ) : (listQ.data?.data ?? []).length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 aria-hidden="true" />}
          title={q || status !== "todos" || severity !== "todos" ? "Sin resultados" : "Sin incidencias registradas"}
          description={
            q || status !== "todos" || severity !== "todos"
              ? "Ajusta la búsqueda o los filtros de estado y severidad."
              : "Cuando un servicio falle de forma general, registra el incidente aquí para comunicar su estado."
          }
          action={
            <Button variant="outline" size="sm" onClick={() => setFormOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Registrar incidente
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3">
          {(listQ.data?.data ?? []).map((issue) => (
            <IssueCard key={issue.id} issue={issue} onClick={() => setSelectedId(issue.id)} />
          ))}
        </div>
      )}

      {/* Detalle */}
      <IssueDetailSheet issueId={selectedId} onClose={() => setSelectedId(null)} />

      {/* Nuevo incidente */}
      <NewIssueDialog open={formOpen} onOpenChange={setFormOpen} />
    </>
  );
}

// ==================== Piezas ====================

function KpiChip({ icon, label, value, tone }: {
  icon: React.ReactNode;
  label: string;
  value: number;
  tone: "warning" | "success" | "muted";
}) {
  const tones = {
    warning: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
    success: "border-nx-success/25 bg-nx-success/10 text-nx-success",
    muted: "border-border bg-muted text-muted-foreground",
  };
  return (
    <div className={cn("flex items-center gap-2.5 rounded-lg border px-3 py-2", tones[tone])}>
      {icon}
      <span className="text-lg font-bold tabular-nums leading-none">{value}</span>
      <span className="text-xs font-medium">{label}</span>
    </div>
  );
}

function IssueCard({ issue, onClick }: { issue: Issue; onClick: () => void }) {
  const resolved = issue.status === "resuelto";
  const services = parseServices(issue.services);
  // Detalle ligero para previsualizar la última actualización (misma caché que el sheet)
  const detailQ = useQuery({
    queryKey: ["issue-detail", issue.id],
    queryFn: async () => {
      const res = await fetch(`/api/issues/${issue.id}`);
      if (!res.ok) throw new Error("detalle no disponible");
      return (await res.json()) as Issue;
    },
    staleTime: 30_000,
  });
  const latest = detailQ.data?.updates?.[0];
  return (
    <button
      onClick={onClick}
      className={cn(
        "relative w-full overflow-hidden rounded-xl border bg-card p-4 text-left shadow-sm transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        resolved && "border-nx-success/20"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-y-0 left-0 w-1",
          resolved ? "bg-nx-success" : issue.status === "identificado" ? "bg-nx-accent" : "bg-nx-warning"
        )}
      />
      <div className="flex flex-wrap items-center gap-2 pl-1.5">
        <Badge variant="outline" className="font-mono text-xs">{issue.code}</Badge>
        <IssueStatusBadge status={issue.status} />
        <StatusBadge dict={ISSUE_SEVERITIES} value={issue.severity} colorMap={{}} />
        {resolved && (
          <CheckCircle2 className="ml-auto h-4 w-4 text-nx-success" aria-label="Resuelto" />
        )}
      </div>
      <h3 className="mt-2 pl-1.5 font-semibold leading-snug">{issue.title}</h3>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-1.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-1">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Inicio {fmtDateTime(issue.startedAt)}
        </span>
        <span className="flex items-center gap-1 font-medium text-foreground/80">
          <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
          {resolved ? `Duración total ${formatDuration(issue.startedAt, issue.resolvedAt)}` : `Transcurrido ${formatDuration(issue.startedAt)}`}
        </span>
        <span>
          {(issue._count?.tickets ?? 0) > 0
            ? `${issue._count?.tickets} ${issue._count?.tickets === 1 ? "ticket vinculado" : "tickets vinculados"}`
            : "Sin tickets vinculados"}
        </span>
        {(issue._count?.updates ?? 0) > 0 && (
          <span>{issue._count?.updates} {issue._count?.updates === 1 ? "actualización" : "actualizaciones"}</span>
        )}
      </div>
      {services.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-1.5">
          {services.slice(0, 4).map((s) => (
            <Badge key={s.name} variant="secondary" className="text-[11px] font-normal">{s.name}</Badge>
          ))}
          {services.length > 4 && (
            <Badge variant="secondary" className="text-[11px] font-normal">+{services.length - 4}</Badge>
          )}
        </div>
      )}
      {latest && (
        <p className="mt-2 line-clamp-1 pl-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground/70">Última actualización:</span> {latest.message}
        </p>
      )}
    </button>
  );
}

// ==================== Detalle (Sheet lateral) ====================

function IssueDetailSheet({ issueId, onClose }: { issueId: string | null; onClose: () => void }) {
  const detailQ = useQuery({
    queryKey: ["issue-detail", issueId],
    queryFn: async () => {
      const res = await fetch(`/api/issues/${issueId}`);
      if (!res.ok) throw new Error("No se pudo cargar la incidencia");
      return (await res.json()) as Issue;
    },
    enabled: !!issueId,
  });
  const issue = detailQ.data;

  return (
    <Sheet open={!!issueId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md">
        {detailQ.isLoading ? (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Cargando detalle de incidencia</SheetTitle>
              <SheetDescription>Espere mientras se obtiene la información</SheetDescription>
            </SheetHeader>
            <div className="space-y-3 p-6" aria-busy="true">
              <Skeleton className="h-6 w-28" />
              <Skeleton className="h-7 w-3/4" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          </>
        ) : detailQ.isError || !issue ? (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Detalle de incidencia</SheetTitle>
              <SheetDescription>Error al cargar la incidencia</SheetDescription>
            </SheetHeader>
            <div className="p-6">
              <EmptyState
                icon={<Siren aria-hidden="true" />}
                title="No se pudo cargar la incidencia"
                description={detailQ.error instanceof Error ? detailQ.error.message : "Error desconocido"}
              />
            </div>
          </>
        ) : (
          <IssueDetailBody key={issue.id} issue={issue} onClose={onClose} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function IssueDetailBody({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const qc = useQueryClient();
  const resolved = issue.status === "resuelto";

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["issues"] });
    qc.invalidateQueries({ queryKey: ["issue-detail", issue.id] });
    qc.invalidateQueries({ queryKey: ["tickets"] });
  };

  // ---- Publicar actualización ----
  const [updStatus, setUpdStatus] = useState(issue.status === "resuelto" ? "monitoreando" : issue.status);
  const [updMessage, setUpdMessage] = useState("");
  const postUpdate = useMutation({
    mutationFn: (body: { status: string; message: string }) =>
      apiPost(`/api/issues/${issue.id}/updates`, body),
    onSuccess: (_d, vars) => {
      toast.success(vars.status === "resuelto" ? "Incidencia resuelta" : "Actualización publicada");
      setUpdMessage("");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ---- Vincular / desvincular tickets ----
  const [ticketSearch, setTicketSearch] = useState("");
  const [ticketQ, setTicketQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTicketQ(ticketSearch), 300);
    return () => clearTimeout(t);
  }, [ticketSearch]);
  const openTicketsQ = useQuery({
    queryKey: ["issue-linkable-tickets", ticketQ],
    queryFn: async () => {
      const res = await fetch(`/api/tickets?status=abierto,en_progreso&q=${encodeURIComponent(ticketQ)}`);
      if (!res.ok) throw new Error("No se pudieron cargar los tickets");
      return (await res.json()) as ListResponse<Ticket>;
    },
  });
  const linkTicket = useMutation({
    mutationFn: ({ ticketId, issueId: iid }: { ticketId: string; issueId: string | null }) =>
      apiPatch(`/api/tickets/${ticketId}`, { issueId: iid }),
    onSuccess: (_d, vars) => {
      toast.success(vars.issueId ? "Ticket vinculado" : "Ticket desvinculado");
      invalidate();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ---- Eliminar ----
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteIssue = useMutation({
    mutationFn: () => fetch(`/api/issues/${issue.id}`, { method: "DELETE" }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "No se pudo eliminar");
    }),
    onSuccess: () => {
      toast.success("Incidencia eliminada");
      setConfirmDelete(false);
      invalidate();
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const linkedIds = new Set((issue.tickets ?? []).map((t) => t.id));
  const linkable = (openTicketsQ.data?.data ?? []).filter((t) => !linkedIds.has(t.id)).slice(0, 8);

  return (
    <>
      <SheetHeader className="border-b p-4">
              <div className="flex flex-wrap items-center gap-2 pr-6">
                <Badge variant="outline" className="font-mono text-xs">{issue.code}</Badge>
                <IssueStatusBadge status={issue.status} />
                <StatusBadge dict={ISSUE_SEVERITIES} value={issue.severity} colorMap={{}} />
              </div>
              <SheetTitle className="text-left text-base leading-snug">{issue.title}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-x-3 text-xs">
                <span>Inicio: {fmtDateTime(issue.startedAt)}</span>
                <span className="font-medium text-foreground/70">
                  {resolved ? `Resuelto en ${formatDuration(issue.startedAt, issue.resolvedAt)}` : `En curso · ${formatDuration(issue.startedAt)}`}
                </span>
              </SheetDescription>
              {resolved && (
                <p className="flex items-center gap-1.5 rounded-md bg-nx-success/10 px-2 py-1.5 text-xs font-medium text-nx-success">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Resuelto {issue.resolvedAt ? `· ${fmtDateTime(issue.resolvedAt)}` : ""}
                </p>
              )}
            </SheetHeader>

            <div className="flex-1 space-y-5 p-4">
              {/* Descripción e impacto */}
              {issue.description && (
                <section>
                  <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Descripción</h4>
                  <p className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-3 text-sm">{issue.description}</p>
                </section>
              )}
              {issue.impact && (
                <section>
                  <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Impacto</h4>
                  <p className="text-sm text-muted-foreground">{issue.impact}</p>
                </section>
              )}
              {parseServices(issue.services).length > 0 && (
                <section>
                  <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Servicios afectados</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {parseServices(issue.services).map((s) => (
                      <Badge key={s.name} variant="outline" className="gap-1 text-xs">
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
                </section>
              )}

              {/* Tickets vinculados */}
              <section>
                <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Tickets vinculados ({issue.tickets?.length ?? 0})
                </h4>
                {(issue.tickets ?? []).length === 0 ? (
                  <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                    Ningún ticket vinculado todavía.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {issue.tickets?.map((t) => (
                      <li key={t.id} className="flex items-center gap-2 rounded-lg border bg-card p-2 text-sm">
                        <Badge variant="outline" className="font-mono text-[11px]">{t.code}</Badge>
                        <span className="min-w-0 flex-1 truncate" title={t.title}>{t.title}</span>
                        <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
                        <Button
                          variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground hover:text-nx-danger"
                          aria-label={`Desvincular ticket ${t.code}`}
                          disabled={linkTicket.isPending}
                          onClick={() => linkTicket.mutate({ ticketId: t.id, issueId: null })}
                        >
                          <Link2Off className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Vincular tickets abiertos */}
                <div className="mt-2 rounded-lg border bg-muted/30 p-2.5">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input
                      value={ticketSearch} onChange={(e) => setTicketSearch(e.target.value)}
                      placeholder="Buscar tickets abiertos para vincular…"
                      className="h-8 pl-8 text-xs" aria-label="Buscar tickets abiertos"
                    />
                  </div>
                  {openTicketsQ.isLoading ? (
                    <div className="mt-2 space-y-1.5" aria-busy="true">
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-8 w-full" />
                    </div>
                  ) : linkable.length === 0 ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {ticketQ ? "Sin resultados en tickets abiertos." : "No hay tickets abiertos disponibles para vincular."}
                    </p>
                  ) : (
                    <ul className="mt-2 max-h-44 space-y-1.5 overflow-y-auto pr-1">
                      {linkable.map((t) => (
                        <li key={t.id} className="flex items-center gap-2 rounded-md border bg-card p-1.5 text-xs">
                          <Badge variant="outline" className="font-mono text-[11px]">{t.code}</Badge>
                          <span className="min-w-0 flex-1 truncate" title={t.title}>{t.title}</span>
                          <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
                          <Button
                            variant="ghost" size="icon" className="size-6 shrink-0 text-nx-accent hover:bg-nx-accent/10"
                            aria-label={`Vincular ticket ${t.code}`}
                            disabled={linkTicket.isPending}
                            onClick={() => linkTicket.mutate({ ticketId: t.id, issueId: issue.id })}
                          >
                            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>

              {/* Timeline de actualizaciones */}
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Historial de actualizaciones
                </h4>
                {(issue.updates ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin actualizaciones todavía.</p>
                ) : (
                  <ol className="relative space-y-4 border-l pl-5">
                    {issue.updates?.map((u) => (
                      <li key={u.id} className="relative">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute -left-[27px] top-0.5 flex size-4 items-center justify-center rounded-full border-2 border-background",
                            u.status === "resuelto" ? "bg-nx-success" : u.status === "identificado" ? "bg-nx-accent" : "bg-nx-warning"
                          )}
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <IssueStatusBadge status={u.status} />
                          <time className="text-[11px] text-muted-foreground">{fmtDateTime(u.createdAt)}</time>
                        </div>
                        <p className="mt-1 text-sm">{u.message}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              {/* Nueva actualización */}
              {!resolved && (
                <section className="rounded-xl border bg-card p-3">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Publicar actualización
                  </h4>
                  <div className="grid gap-2">
                    <Select value={updStatus} onValueChange={setUpdStatus}>
                      <SelectTrigger aria-label="Estado de la actualización">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {issueStatusOptions.filter((o) => o.value !== "resuelto").map((o) => (
                          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                        ))}
                        <SelectItem value="resuelto">Resuelto</SelectItem>
                      </SelectContent>
                    </Select>
                    <Textarea
                      value={updMessage} onChange={(e) => setUpdMessage(e.target.value)}
                      placeholder="Mensaje visible en la página de estado del portal…"
                      rows={2} maxLength={2000}
                      aria-label="Mensaje de la actualización"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        variant="outline" size="sm"
                        disabled={postUpdate.isPending}
                        onClick={() =>
                          postUpdate.mutate({ status: "resuelto", message: "Incidente resuelto. Todos los servicios operativos." })
                        }
                      >
                        <CheckCircle2 className="h-4 w-4 text-nx-success" aria-hidden="true" /> Resolver
                      </Button>
                      <Button
                        size="sm"
                        disabled={updMessage.trim().length < 3 || postUpdate.isPending}
                        onClick={() => postUpdate.mutate({ status: updStatus, message: updMessage.trim() })}
                      >
                        {postUpdate.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                        Publicar
                      </Button>
                    </div>
                  </div>
                </section>
              )}
            </div>

            <div className="border-t p-3">
              <Button
                variant="ghost" size="sm" className="w-full text-muted-foreground hover:text-nx-danger"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" /> Eliminar incidencia
              </Button>
            </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la incidencia?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará «{issue.code} · {issue.title}». Los tickets vinculados quedarán sin incidencia asociada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-nx-danger text-white hover:bg-nx-danger/90"
              onClick={(e) => { e.preventDefault(); deleteIssue.mutate(); }}
            >
              {deleteIssue.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ==================== Nuevo incidente ====================

function NewIssueDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nuevo incidente</DialogTitle>
          <DialogDescription>
            Registra una interrupción o degradación de servicios. Se publicará en la página de estado del portal.
          </DialogDescription>
        </DialogHeader>
        {open && <NewIssueFields onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NewIssueFields({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState("media");
  const [impact, setImpact] = useState("");
  const [services, setServices] = useState("");
  const [status, setStatus] = useState("investigando");

  const valid = title.trim().length >= 5;

  const create = useMutation({
    mutationFn: () =>
      apiPost("/api/issues", {
        title: title.trim(),
        description: description.trim() || null,
        severity,
        impact: impact.trim() || null,
        status,
        services: servicesToJson(services),
      }),
    onSuccess: () => {
      toast.success("Incidente registrado");
      qc.invalidateQueries({ queryKey: ["issues"] });
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
        <form
          onSubmit={(e) => { e.preventDefault(); if (valid && !create.isPending) create.mutate(); }}
          className="grid gap-4"
        >
          <div className="grid gap-2">
            <Label htmlFor="iss-title">Título *</Label>
            <Input
              id="iss-title" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="SAP Business One lento en facturación" maxLength={140} required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="iss-desc">Descripción</Label>
            <Textarea
              id="iss-desc" value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder="Qué está pasando, qué se investiga, acciones en curso…" rows={3} maxLength={2000}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="iss-sev">Severidad</Label>
              <Select value={severity} onValueChange={setSeverity}>
                <SelectTrigger id="iss-sev"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {issueSeverityOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="iss-status">Estado inicial</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger id="iss-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {issueStatusOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="iss-impact">Impacto</Label>
            <Textarea
              id="iss-impact" value={impact} onChange={(e) => setImpact(e.target.value)}
              placeholder="Aproximadamente 12 usuarios del área de ventas…" rows={2} maxLength={500}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="iss-services">Servicios afectados</Label>
            <Input
              id="iss-services" value={services} onChange={(e) => setServices(e.target.value)}
              placeholder="SAP Business One, Servidor SQL" maxLength={400}
            />
            <p className="text-[11px] text-muted-foreground">
              Nombres separados por comas. Cada servicio se marca como «degradado» inicialmente.
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onDone} disabled={create.isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!valid || create.isPending}>
              {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Registrar incidente
            </Button>
          </DialogFooter>
        </form>
  );
}
