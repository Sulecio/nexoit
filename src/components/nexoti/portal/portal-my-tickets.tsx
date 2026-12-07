"use client";
// Nexo TI — Portal del cliente · "Mis tickets" (v4.4.2, RF-100/T208)
// Listado completo de los tickets del cliente autenticado (GET
// /api/portal/my/tickets) con búsqueda por código/título/tema, filtro por
// grupo de estado (chips con conteo) y tarjetas por ticket: código, título,
// badges de estado/prioridad, asignado, última actualización relativa y
// contador de comentarios. Skeleton al cargar, estado vacío profesional con
// CTA y error accionable. Al hacer clic se abre el detalle (portal-ticket-detail).
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, Inbox, MessageSquare, RefreshCw, Search, UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { apiGet } from "@/lib/nexoti/api";
import { PRIORITIES, TICKET_STATUS, priorityBadge, ticketStatusBadge } from "@/lib/nexoti/constants";
import type { ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";
import { PortalTicketDetail } from "./portal-ticket-detail";
import {
  TICKET_GROUP_FILTERS, timeAgo,
  type MyTicketSummary, type TicketGroupFilter,
} from "./portal-shared";

interface PortalMyTicketsProps {
  /** Código de ticket a abrir automáticamente (p. ej. desde la actividad reciente). */
  focusCode?: string;
  /** CTA del estado vacío ("Abrir un ticket"). */
  onNewTicket: () => void;
}

export function PortalMyTickets({ focusCode, onNewTicket }: PortalMyTicketsProps) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<TicketGroupFilter>("todos");
  // Ticket elegido manualmente desde la lista.
  const [selectedByUser, setSelectedByUser] = useState<MyTicketSummary | null>(null);
  // El deep link (focusCode) se muestra hasta que el usuario vuelve de él.
  const [dismissedFocus, setDismissedFocus] = useState(false);

  const myQ = useQuery({
    queryKey: ["portal-my-tickets"],
    queryFn: () => apiGet<ListResponse<MyTicketSummary>>("/api/portal/my/tickets"),
  });
  const tickets = useMemo(() => myQ.data?.data ?? [], [myQ.data]);

  // focusCode (desde el home o un enlace): se deriva durante el render para
  // evitar sincronizaciones de estado en efectos (el componente se remonta
  // con una key distinta cuando cambia el deep link).
  const focusedTicket = useMemo(
    () =>
      focusCode && !dismissedFocus
        ? (tickets.find((t) => t.code === focusCode.trim().toUpperCase()) ?? null)
        : null,
    [focusCode, dismissedFocus, tickets]
  );
  const selected = selectedByUser ?? focusedTicket;

  // ---- Detalle abierto: la lista se sustituye por la vista de ticket ----
  if (selected) {
    return (
      <PortalTicketDetail
        code={selected.code}
        onBack={() => {
          setSelectedByUser(null);
          if (focusedTicket) setDismissedFocus(true);
        }}
      />
    );
  }

  const needle = q.trim().toLowerCase();
  const visible = tickets.filter((t) => {
    const group = TICKET_GROUP_FILTERS.find((g) => g.id === filter)!;
    if (!group.match(t)) return false;
    if (!needle) return true;
    return (
      t.code.toLowerCase().includes(needle) ||
      t.title.toLowerCase().includes(needle) ||
      (t.helpTopic?.name ?? "").toLowerCase().includes(needle) ||
      (t.assignee?.name ?? "").toLowerCase().includes(needle)
    );
  });

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Mis tickets</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Todo tu historial de solicitudes, ordenado por última actualización.
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => myQ.refetch()}
          aria-label="Actualizar listado"
          className="size-11"
        >
          <RefreshCw className={cn("h-4 w-4", myQ.isFetching && "animate-spin")} aria-hidden="true" />
        </Button>
      </div>

      {/* Búsqueda */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por código, asunto, tema o agente…"
          className="h-11 rounded-xl pl-9 shadow-sm"
          aria-label="Buscar en mis tickets"
        />
      </div>

      {/* Filtros por grupo */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por estado">
        {TICKET_GROUP_FILTERS.map((g) => {
          const count = tickets.filter((t) => g.match(t)).length;
          const active = filter === g.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => setFilter(g.id)}
              aria-pressed={active}
              className={cn(
                "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              {g.label}
              <span className={cn("rounded-full px-1.5 tabular-nums", active ? "bg-primary-foreground/15" : "bg-muted")}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Listado */}
      {myQ.isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : myQ.isError ? (
        <div className="space-y-3">
          <EmptyState
            icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
            title="No se pudieron cargar tus tickets"
            description={myQ.error instanceof Error ? myQ.error.message : "Error desconocido"}
          />
          <Button variant="outline" className="mx-auto flex" onClick={() => myQ.refetch()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Reintentar
          </Button>
        </div>
      ) : visible.length === 0 ? (
        tickets.length === 0 ? (
          <EmptyState
            icon={<Inbox className="h-8 w-8" aria-hidden="true" />}
            title="Aún no tienes tickets"
            description="Abre tu primera solicitud y aparecerá aquí para que sigas su avance en tiempo real."
            action={
              <Button size="sm" onClick={onNewTicket}>
                Abrir un ticket
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Search className="h-8 w-8" aria-hidden="true" />}
            title="Sin resultados"
            description="Ningún ticket coincide con tu búsqueda o filtro. Prueba con otros términos."
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQ("");
                  setFilter("todos");
                }}
              >
                Limpiar filtros
              </Button>
            }
          />
        )
      ) : (
        <ul className="space-y-3">
          {visible.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => setSelectedByUser(t)}
                aria-label={`Ver detalle del ticket ${t.code}: ${t.title}`}
                className="w-full rounded-xl border bg-card p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-xs font-bold text-muted-foreground">{t.code}</span>
                  <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
                  <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
                  {t.helpTopic?.name && (
                    <span className="truncate text-[11px] text-muted-foreground">
                      {t.helpTopic.name}
                    </span>
                  )}
                </div>
                <p className="mt-1.5 font-semibold leading-snug">{t.title}</p>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.assignee?.name ?? "En cola de asignación"}
                  </span>
                  {(t._count?.comments ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                      {t._count?.comments} {t._count?.comments === 1 ? "comentario" : "comentarios"}
                    </span>
                  )}
                  <span className="ml-auto">Actualizado {timeAgo(t.updatedAt)}</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
