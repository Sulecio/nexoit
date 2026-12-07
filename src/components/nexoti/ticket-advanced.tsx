"use client";
// Nexo TI — panel ITSM avanzado del ticket · v4.9 (RF-162/163/164/165/173/174)
// Séptima pestaña del detalle: tiempo trabajado (con cronómetro en vivo),
// aprobaciones multinivel, pausas del SLA y jerarquía padre-hijo. Las
// mutaciones apuntan a los sub-recursos /time, /timer, /approvals, /pauses y
// al PATCH del ticket (parentId); el refresco llega por onChanged →
// invalidateQueries(["tickets"]) (lista y detalle comparten clave).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BadgeCheck, CheckCircle2, ChevronRight, ChevronsUpDown, Clock, GitBranch, Link2, Loader2,
  Lock, PauseCircle, PlayCircle, Send, Square, Timer, Trash2, Unlink, XCircle, type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/nexoti/api";
import { TICKET_STATUS, ticketStatusBadge } from "@/lib/nexoti/constants";
import { useAuth } from "@/lib/nexoti/use-auth";
import { cn } from "@/lib/utils";
import type {
  ApprovalsResumen, ListResponse, SlaPause, Ticket, TicketApproval, TicketTimeEntry,
  TicketTimerState, User,
} from "@/lib/nexoti/types";

// ---- Contrato v4.8 en el cliente ----
// El detalle y los sub-recursos viajan con user/approver ANIDADOS (include de
// Prisma: user:{id,name}, approver:{id,name,email}); los tipos cliente los
// aplanan como userName/approverName. Se declara la unión de ambas formas
// para consumir el JSON real sin editar los tipos congelados.
export type TimeEntryWire = TicketTimeEntry & { user?: { id: string; name: string } | null };
export type ApprovalWire = TicketApproval & {
  approver?: { id: string; name: string; email: string } | null;
};
/** Bloques del GET /api/tickets/[id] que la interfaz Ticket aún no declara. */
export interface TicketAdvancedData {
  timeEntries?: TimeEntryWire[];
  approvals?: ApprovalWire[];
  pauses?: SlaPause[];
}

/** Fila resumida de otro ticket (padre o hijo). */
export interface TicketKin {
  id: string;
  code: string;
  title: string;
  status: string;
}

export interface TicketAdvancedPanelProps {
  ticketId: string;
  code: string;
  timeEntries: TimeEntryWire[];
  approvals: ApprovalWire[];
  pauses: SlaPause[];
  parent?: TicketKin | null;
  childTickets?: TicketKin[];
  timeSpentMinutes: number;
  slaPausedMinutes: number;
  pausaActiva: boolean;
  /** Invalida ["tickets"]: lista y detalle se refrescan juntos. */
  onChanged: () => void;
  /** Abre el detalle de otro ticket por su código visible (TKT-…). */
  onOpenTicket?: (code: string) => void;
}

/** Scroll interno discreto (mismo estilo que las listas del detalle). */
const THIN_SCROLL =
  "max-h-56 overflow-y-auto pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

/** Tonos del badge de estado de una aprobación (ámbar/verde/rojo). */
const APPROVAL_BADGE: Record<string, string> = {
  pendiente:
    "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300",
  aprobado: "border-nx-success/30 bg-nx-success/10 text-nx-success",
  rechazado:
    "border-red-300 bg-red-100 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-300",
};

/** Botón verde de acción (aprobar / reanudar) con hover y dark estables. */
const GREEN_BUTTON = "bg-emerald-600 hover:bg-emerald-700";

/** Botón rojo suave (rechazar / confirmar rechazo). */
const RED_BUTTON =
  "border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/50";

/** 135 → "2h 15m" · 60 → "1h" · 45 → "45m" · 0 → "0m". */
function minutesLabel(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** "dd/MM HH:mm" compacto para listas densas. */
function fmtShortDateTime(d?: string | null): string {
  if (!d) return "—";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return "—";
  return dt.toLocaleString("es-MX", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

/** Duración de una pausa en minutos (la activa corre “en vivo” al render). */
function pauseDurationMin(p: SlaPause): number {
  const start = new Date(p.startedAt).getTime();
  const end = p.endedAt ? new Date(p.endedAt).getTime() : Date.now();
  if (isNaN(start) || isNaN(end)) return 0;
  return Math.max(1, Math.ceil((end - start) / 60_000));
}

/** Segundos transcurridos del cronómetro: 90 → "1m 30s" · 4212 → "1h 10m 12s". */
function elapsedLabel(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h === 0) return `${m}m ${pad(s)}s`;
  return `${h}h ${pad(m)}m ${pad(s)}s`;
}

/** Nivel de una aprobación (1 por defecto: solicitudes v4.8 sin `orden`). */
function ordenDe(a: TicketApproval): number {
  return typeof a.orden === "number" && a.orden >= 1 ? a.orden : 1;
}

/**
 * POST que propaga el MENSAJE completo del backend: los 409 del cronómetro
 * ("Ya tienes un cronómetro activo en TKT-…") y de la cadena multinivel
 * ("Hay aprobaciones pendientes en niveles anteriores") traen `message`
 * legible además del código `error`; el helper api() solo propaga `error`.
 */
async function postConMensaje<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      (typeof data.message === "string" && data.message.trim()) ||
      (typeof data.error === "string" && data.error.trim()) ||
      `Error ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

/** Bloque-Card con encabezado (icono + título) y acción opcional a la derecha. */
function Section({
  icon: Icon, title, action, children,
}: {
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border p-3" aria-label={title}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-sm font-semibold">
          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          {title}
        </h4>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Fila de otro ticket (padre/hijo): código + título + estado, clicable. */
function KinRow({ kin, onOpen }: { kin: TicketKin; onOpen?: (code: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen?.(kin.code)}
      className="flex w-full items-center gap-2 p-2 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <Badge variant="outline" className="shrink-0 font-mono text-xs">{kin.code}</Badge>
      <span className="min-w-0 flex-1 truncate text-sm" title={kin.title}>{kin.title}</span>
      <StatusBadge dict={TICKET_STATUS} value={kin.status} colorMap={ticketStatusBadge} />
      {onOpen && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
    </button>
  );
}

export function TicketAdvancedPanel({
  ticketId,
  code,
  timeEntries,
  approvals,
  pauses,
  parent,
  childTickets = [],
  timeSpentMinutes,
  slaPausedMinutes,
  pausaActiva,
  onChanged,
  onOpenTicket,
}: TicketAdvancedPanelProps) {
  const { session } = useAuth();
  const isAdmin = session?.role === "admin" || session?.isRoot === true;

  // ============ A. Tiempo trabajado (RF-162) ============
  const [minutes, setMinutes] = useState("");
  const [trabajo, setTrabajo] = useState("");
  const [timeError, setTimeError] = useState<string | null>(null);

  const addTime = useMutation({
    mutationFn: (body: { minutes: number; trabajo: string | null }) =>
      apiPost<TimeEntryWire>(`/api/tickets/${ticketId}/time`, body),
    onSuccess: () => {
      toast.success("Tiempo registrado");
      setMinutes("");
      setTrabajo("");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const removeTime = useMutation({
    mutationFn: (entryId: string) =>
      apiDelete<{ ok: boolean; total: number }>(`/api/tickets/${ticketId}/time/${entryId}`),
    onSuccess: () => {
      toast.success("Registro de tiempo eliminado");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const submitTime = () => {
    const n = Number(minutes);
    if (!Number.isInteger(n) || n < 1 || n > 1440) {
      setTimeError("Los minutos deben ser un entero entre 1 y 1440.");
      return;
    }
    setTimeError(null);
    addTime.mutate({ minutes: n, trabajo: trabajo.trim() || null });
  };

  // ---- A.2 Cronómetro en vivo (RF-174) ----
  // Polling suave cada 30 s (para ver el cronómetro de OTROS); el contador
  // propio avanza en local con un tick de 1 s sobre startedAt.
  const timerQ = useQuery({
    queryKey: ["ticket-timer", ticketId],
    queryFn: () => apiGet<TicketTimerState>(`/api/tickets/${ticketId}/timer`),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
  const timerActivo = timerQ.data?.activo ?? null;
  const timerMio = !!timerActivo && timerQ.data?.mio === true;

  /** Segundos transcurridos desde startedAt; se recalcula cada segundo. */
  const [transcurrido, setTranscurrido] = useState(0);
  const startedAt = timerActivo?.startedAt ?? null;
  // Reinicio inmediato al cambiar el cronómetro (patrón «ajustar estado
  // durante el render» de React): evita mostrar el valor del anterior.
  const [prevStartedAt, setPrevStartedAt] = useState(startedAt);
  if (startedAt !== prevStartedAt) {
    setPrevStartedAt(startedAt);
    setTranscurrido(
      startedAt
        ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000))
        : 0
    );
  }
  useEffect(() => {
    if (!startedAt) return;
    const inicio = new Date(startedAt).getTime();
    if (isNaN(inicio)) return;
    const t = setInterval(() => {
      setTranscurrido(Math.max(0, Math.floor((Date.now() - inicio) / 1000)));
    }, 1_000);
    return () => clearInterval(t);
  }, [startedAt]);

  const qc = useQueryClient();
  const refrescarTimer = () => {
    void qc.invalidateQueries({ queryKey: ["ticket-timer", ticketId] });
  };

  const startTimer = useMutation({
    mutationFn: () =>
      postConMensaje<{ startedAt: string }>(`/api/tickets/${ticketId}/timer`, {
        accion: "iniciar",
      }),
    onSuccess: () => {
      toast.success("Cronómetro iniciado");
      refrescarTimer();
    },
    // 409: "Ya tienes un cronómetro activo en TKT-…” (mensaje del backend)
    onError: (e: Error) => toast.error(e.message),
  });

  const stopTimer = useMutation({
    mutationFn: () =>
      postConMensaje<{ minutes: number; total: number }>(`/api/tickets/${ticketId}/timer`, {
        accion: "detener",
      }),
    onSuccess: (d) => {
      toast.success(`Registrados ${d.minutes}m`);
      // La detención crea la entrada de tiempo: refresca total y lista.
      refrescarTimer();
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ============ B. Aprobaciones multinivel (RF-163/173) ============
  const [approvalUserId, setApprovalUserId] = useState("");
  const [approvalComment, setApprovalComment] = useState("");
  /** (RF-173) Nivel de la nueva solicitud: 1..5, por defecto el primero. */
  const [approvalOrden, setApprovalOrden] = useState(1);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  /** Decisión en curso: {id de la aprobación, sentido} — abre el prompt inline. */
  const [decision, setDecision] = useState<{ id: string; estado: "aprobado" | "rechazado" } | null>(null);
  const [decisionComment, setDecisionComment] = useState("");

  // Misma orden que el GET /approvals: nivel ascendente, luego creación.
  const approvalsOrdenadas = useMemo(
    () => [...approvals].sort((a, b) => ordenDe(a) - ordenDe(b) || a.createdAt.localeCompare(b.createdAt)),
    [approvals]
  );

  // Resumen de la cadena (misma regla que el backend: completa = sin
  // pendientes ni rechazos). Se recalcula con cada refresco del detalle.
  const resumen: ApprovalsResumen = useMemo(() => {
    const aprobados = approvals.filter((a) => a.estado === "aprobado").length;
    const rechazados = approvals.filter((a) => a.estado === "rechazado").length;
    const pendientes = approvals.filter((a) => a.estado === "pendiente").length;
    return {
      niveles: approvals.reduce((m, a) => Math.max(m, ordenDe(a)), 0),
      aprobados,
      rechazados,
      pendientes,
      completa: approvals.length > 0 && pendientes === 0 && rechazados === 0,
    };
  }, [approvals]);

  /**
   * Candado visual (RF-173): una aprobación PENDIENTE está bloqueada si hay
   * un rechazo en su nivel o inferior ("cadena_detenida") o pendientes en
   * niveles anteriores ("nivel_anterior_pendiente") — réplica cliente de
   * la regla del backend, que sigue siendo la que decide.
   */
  const bloqueoDe = (a: ApprovalWire): "rechazo" | "nivel" | null => {
    if (a.estado !== "pendiente") return null;
    if (approvals.some((h) => h.id !== a.id && h.estado === "rechazado" && ordenDe(h) <= ordenDe(a))) {
      return "rechazo";
    }
    if (approvals.some((h) => h.id !== a.id && h.estado === "pendiente" && ordenDe(h) < ordenDe(a))) {
      return "nivel";
    }
    return null;
  };

  // Aprobadores: agentes y administradores activos (GET /api/users es staff-only)
  const approversQ = useQuery({
    queryKey: ["users", "aprobadores"],
    queryFn: () => apiGet<ListResponse<User>>("/api/users"),
    staleTime: 60_000,
  });
  const approvers = (approversQ.data?.data ?? []).filter(
    (u) => u.active && (u.role === "agente" || u.role === "admin")
  );
  const selectedApprover = approvers.find((u) => u.id === approvalUserId) ?? null;

  const requestApproval = useMutation({
    mutationFn: (body: { approverId: string; comentario: string | null; orden: number }) =>
      apiPost<ApprovalWire>(`/api/tickets/${ticketId}/approvals`, body),
    onSuccess: () => {
      toast.success("Aprobación solicitada");
      setApprovalUserId("");
      setApprovalComment("");
      setApprovalOrden(1);
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const decideApproval = useMutation({
    mutationFn: (v: { id: string; estado: "aprobado" | "rechazado"; comentario: string | null }) =>
      // postConMensaje: los 409 de la cadena traen mensaje legible
      // ("Hay aprobaciones pendientes en niveles anteriores", …).
      postConMensaje<ApprovalWire>(`/api/tickets/${ticketId}/approvals/${v.id}`, {
        estado: v.estado,
        comentario: v.comentario,
      }),
    onSuccess: (_d, v) => {
      toast.success(v.estado === "aprobado" ? "Aprobación concedida" : "Aprobación rechazada");
      setDecision(null);
      setDecisionComment("");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ============ C. Pausas del SLA (RF-165) ============
  const [pauseMotivo, setPauseMotivo] = useState("");
  const [pauseError, setPauseError] = useState<string | null>(null);

  const pauseSla = useMutation({
    mutationFn: (motivo: string) =>
      apiPost<{ ok: boolean; activa: boolean; totalMin: number }>(
        `/api/tickets/${ticketId}/pauses`,
        { accion: "pausar", motivo }
      ),
    onSuccess: () => {
      toast.success("SLA en pausa: el vencimiento queda congelado");
      setPauseMotivo("");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const resumeSla = useMutation({
    mutationFn: () =>
      apiPost<{ ok: boolean; activa: boolean; totalMin: number; pausedMin?: number }>(
        `/api/tickets/${ticketId}/pauses`,
        { accion: "reanudar" }
      ),
    onSuccess: (data) => {
      toast.success(
        data.pausedMin ? `+${data.pausedMin}m añadidos al SLA de ${code}` : `SLA de ${code} reanudado`
      );
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const submitPause = () => {
    if (!pauseMotivo.trim()) {
      setPauseError("El motivo de la pausa es obligatorio.");
      return;
    }
    setPauseError(null);
    pauseSla.mutate(pauseMotivo.trim());
  };

  // ============ D. Jerarquía padre-hijo (RF-164) ============
  const [parentCode, setParentCode] = useState("");

  // El usuario escribe un CÓDIGO: se resuelve a cuid con la búsqueda de tickets
  // (match exacto por code) y luego va al PATCH con parentId (anti-ciclo en API).
  const linkParent = useMutation({
    mutationFn: async (rawCode: string) => {
      const res = await apiGet<ListResponse<Ticket>>(
        `/api/tickets?q=${encodeURIComponent(rawCode)}&limit=5`
      );
      const target = (res.data ?? []).find(
        (tk) => tk.code.toUpperCase() === rawCode.toUpperCase()
      );
      if (!target) throw new Error(`No se encontró el ticket ${rawCode}`);
      return apiPatch<Ticket>(`/api/tickets/${ticketId}`, { parentId: target.id });
    },
    onSuccess: (_t, rawCode) => {
      toast.success(`${code} vinculado a ${rawCode}`);
      setParentCode("");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const unlinkParent = useMutation({
    mutationFn: () => apiPatch<Ticket>(`/api/tickets/${ticketId}`, { parentId: null }),
    onSuccess: () => {
      toast.success("Ticket desvinculado: vuelve a ser principal");
      onChanged();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="space-y-4">
      {/* ---------- A. Tiempo trabajado ---------- */}
      <Section
        icon={Clock}
        title="Tiempo trabajado"
        action={
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold tabular-nums">
              {timeSpentMinutes > 0 ? minutesLabel(timeSpentMinutes) : "Sin registro"}
            </span>
            {timerActivo ? (
              timerMio ? (
                <>
                  {/* Contador en vivo del propio cronómetro (tick de 1 s) */}
                  <Badge
                    variant="outline"
                    className="animate-pulse border-nx-success/30 bg-nx-success/10 font-semibold tabular-nums text-nx-success"
                    title={`Iniciado ${fmtShortDateTime(timerActivo.startedAt)}`}
                  >
                    <Timer className="h-3 w-3" aria-hidden="true" /> {elapsedLabel(transcurrido)}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    className={cn("h-7 gap-1", RED_BUTTON)}
                    disabled={stopTimer.isPending}
                    onClick={() => stopTimer.mutate()}
                  >
                    {stopTimer.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Detener
                  </Button>
                </>
              ) : (
                /* Cronómetro de otro agente: informativo, con el mismo tick */
                <Badge
                  variant="outline"
                  className="animate-pulse border-amber-300 bg-amber-100 tabular-nums text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                  title={`Iniciado ${fmtShortDateTime(timerActivo.startedAt)}`}
                >
                  <Timer className="h-3 w-3" aria-hidden="true" />
                  Cronómetro activo: {timerActivo.userName} ({elapsedLabel(transcurrido)})
                </Badge>
              )
            ) : (
              <Button
                size="sm"
                className={cn("h-7 gap-1", GREEN_BUTTON)}
                disabled={startTimer.isPending}
                onClick={() => startTimer.mutate()}
              >
                {startTimer.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Iniciar cronómetro
              </Button>
            )}
          </span>
        }
      >
        <div className="grid gap-2 sm:grid-cols-[7rem_1fr_auto] sm:items-center">
          <Input
            type="number"
            min={1}
            max={1440}
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            placeholder="30"
            aria-label="Minutos trabajados (1 a 1440)"
            aria-invalid={!!timeError}
            disabled={addTime.isPending}
          />
          <Input
            value={trabajo}
            onChange={(e) => setTrabajo(e.target.value)}
            placeholder="Descripción del trabajo…"
            maxLength={500}
            aria-label="Descripción del trabajo"
            disabled={addTime.isPending}
          />
          <Button size="sm" className="gap-1.5" disabled={addTime.isPending} onClick={submitTime}>
            {addTime.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Clock className="h-4 w-4" aria-hidden="true" />
            )}
            Registrar
          </Button>
        </div>
        {timeError && (
          <p className="mt-1 text-xs text-destructive" role="alert">{timeError}</p>
        )}
        {timeEntries.length === 0 ? (
          <p className="mt-2 rounded-md border border-dashed p-2.5 text-sm text-muted-foreground">
            Sin registros de tiempo todavía.
          </p>
        ) : (
          <ul className={cn("mt-2 divide-y rounded-md border", THIN_SCROLL)} aria-label="Registros de tiempo">
            {timeEntries.map((e) => {
              const canDelete = isAdmin || (!!session && e.userId === session.id);
              return (
                <li key={e.id} className="flex items-start gap-2 p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-medium tabular-nums">{fmtShortDateTime(e.fecha)}</span>
                      <span className="text-muted-foreground">
                        {e.user?.name ?? e.userName ?? "—"}
                      </span>
                      <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{e.minutes}m
                      </span>
                    </p>
                    {e.trabajo && (
                      <p className="truncate text-xs text-muted-foreground" title={e.trabajo}>
                        {e.trabajo}
                      </p>
                    )}
                  </div>
                  {canDelete && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Eliminar registro de ${e.minutes} minutos`}
                      disabled={removeTime.isPending}
                      onClick={() => removeTime.mutate(e.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {/* ---------- B. Aprobaciones multinivel ---------- */}
      <Section icon={BadgeCheck} title="Aprobaciones">
        {/* (RF-173) Banner de la cadena: solo cuando hay más de un nivel */}
        {resumen.niveles > 1 && (
          <div
            className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border bg-muted/40 px-2.5 py-2 text-sm"
            aria-label="Resumen de la cadena de aprobaciones"
          >
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Cadena
            </span>
            <span className="tabular-nums">{resumen.aprobados} aprobados</span>
            <span className="text-muted-foreground" aria-hidden="true">·</span>
            <span className="tabular-nums">{resumen.rechazados} rechazados</span>
            <span className="text-muted-foreground" aria-hidden="true">·</span>
            <span className="tabular-nums">{resumen.pendientes} pendientes</span>
            {resumen.completa && (
              <Badge variant="outline" className="border-nx-success/30 bg-nx-success/10 text-nx-success">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Completa
              </Badge>
            )}
          </div>
        )}
        {approvals.length === 0 ? (
          <p className="rounded-md border border-dashed p-2.5 text-sm text-muted-foreground">
            Sin solicitudes de aprobación.
          </p>
        ) : (
          <ul className={cn("divide-y rounded-md border", THIN_SCROLL)} aria-label="Solicitudes de aprobación">
            {approvalsOrdenadas.map((a) => {
              const canDecide =
                a.estado === "pendiente" && (isAdmin || (!!session && a.approverId === session.id));
              const name = a.approver?.name ?? a.approverName ?? "—";
              const bloqueo = bloqueoDe(a);
              return (
                <li key={a.id} className="p-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
                        <span className="truncate" title={name}>{name}</span>
                        {/* (RF-173) nivel de la cadena (neutro, estilo APPROVAL_BADGE) */}
                        <Badge variant="outline" className="text-[11px] text-muted-foreground">
                          Nivel {ordenDe(a)}
                        </Badge>
                        {/* Candado visual: pendiente bloqueada por niveles previos */}
                        {bloqueo && (
                          <span
                            className="flex items-center gap-1 text-[11px] text-muted-foreground"
                            title={
                              bloqueo === "rechazo"
                                ? "Detenida por rechazo"
                                : "Esperando niveles anteriores"
                            }
                          >
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            {bloqueo === "rechazo" ? "Detenida por rechazo" : "Esperando niveles anteriores"}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Solicitada {fmtShortDateTime(a.createdAt)}
                        {a.comentario && !a.decidedAt ? ` · “${a.comentario}”` : ""}
                        {a.decidedAt ? ` · Decidida ${fmtShortDateTime(a.decidedAt)}` : ""}
                      </p>
                      {a.comentario && a.decidedAt && (
                        <p className="truncate text-xs text-muted-foreground" title={a.comentario}>
                          “{a.comentario}”
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge variant="outline" className={cn("text-xs", APPROVAL_BADGE[a.estado] ?? "")}>
                        {a.estado}
                      </Badge>
                      {canDecide && !decision && (
                        <>
                          <Button
                            size="sm"
                            className={cn("h-7 gap-1", GREEN_BUTTON)}
                            onClick={() => setDecision({ id: a.id, estado: "aprobado" })}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Aprobar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className={cn("h-7 gap-1", RED_BUTTON)}
                            onClick={() => setDecision({ id: a.id, estado: "rechazado" })}
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Rechazar
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {decision?.id === a.id && (
                    <div className="mt-2 grid gap-2 rounded-md border bg-muted/40 p-2">
                      <Input
                        value={decisionComment}
                        onChange={(ev) => setDecisionComment(ev.target.value)}
                        placeholder="Comentario de la decisión (opcional)"
                        maxLength={500}
                        aria-label="Comentario de la decisión"
                        disabled={decideApproval.isPending}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant={decision.estado === "aprobado" ? "default" : "outline"}
                          className={cn(
                            "gap-1.5",
                            decision.estado === "aprobado" ? GREEN_BUTTON : RED_BUTTON
                          )}
                          disabled={decideApproval.isPending}
                          onClick={() =>
                            decideApproval.mutate({
                              id: a.id,
                              estado: decision.estado,
                              comentario: decisionComment.trim() || null,
                            })
                          }
                        >
                          {decideApproval.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : decision.estado === "aprobado" ? (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {decision.estado === "aprobado" ? "Confirmar aprobación" : "Confirmar rechazo"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={decideApproval.isPending}
                          onClick={() => {
                            setDecision(null);
                            setDecisionComment("");
                          }}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {/* Formulario: solicitar una nueva aprobación (con nivel de cadena) */}
        <div className="mt-2 grid gap-2 rounded-md bg-muted/40 p-2.5">
          <p className="text-xs font-medium text-muted-foreground">Solicitar aprobación</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {/* Picker de aprobador + nivel de la cadena (RF-173) */}
            <div className="flex gap-2">
              <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={pickerOpen}
                    className="h-9 flex-1 justify-between font-normal"
                  >
                    <span className="truncate">
                      {selectedApprover ? selectedApprover.name : "Buscar aprobador…"}
                    </span>
                    <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[20rem] p-0" align="start">
                <Command shouldFilter={false}>
                  <CommandInput
                    value={pickerQuery}
                    onValueChange={setPickerQuery}
                    placeholder="Nombre, correo o puesto…"
                  />
                  <CommandList>
                    <CommandEmpty>
                      {approversQ.isLoading ? "Cargando…" : "Sin resultados."}
                    </CommandEmpty>
                    <CommandGroup heading="Agentes y administradores">
                      {approvers
                        .filter((u) => {
                          const q = pickerQuery.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            u.name.toLowerCase().includes(q) ||
                            u.email.toLowerCase().includes(q) ||
                            (u.position ?? "").toLowerCase().includes(q)
                          );
                        })
                        .slice(0, 40)
                        .map((u) => (
                          <CommandItem
                            key={u.id}
                            value={u.id}
                            onSelect={() => {
                              setApprovalUserId(u.id);
                              setPickerOpen(false);
                              setPickerQuery("");
                            }}
                          >
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate font-medium">{u.name}</span>
                              <span className="truncate text-xs text-muted-foreground">
                                {u.email}
                                {u.position ? ` · ${u.position}` : ""}
                              </span>
                            </span>
                            {approvalUserId === u.id && (
                              <CheckCircle2
                                className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                                aria-hidden="true"
                              />
                            )}
                          </CommandItem>
                        ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
                </PopoverContent>
              </Popover>
              {/* (RF-173) Nivel de la cadena para la nueva solicitud */}
              <Select
                value={String(approvalOrden)}
                onValueChange={(v) => setApprovalOrden(Number(v))}
              >
                <SelectTrigger
                  className="h-9 w-[7.5rem] shrink-0"
                  aria-label="Nivel de aprobación (1 a 5)"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <SelectItem key={n} value={String(n)}>Nivel {n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Input
              value={approvalComment}
              onChange={(e) => setApprovalComment(e.target.value)}
              placeholder="Comentario (opcional)"
              maxLength={500}
              aria-label="Comentario de la solicitud de aprobación"
              disabled={requestApproval.isPending}
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            Los niveles superiores se activan al aprobarse los inferiores; mismo nivel = todos deben aprobar.
          </p>
          <Button
            size="sm"
            className="gap-1.5"
            disabled={!approvalUserId || requestApproval.isPending}
            onClick={() =>
              requestApproval.mutate({
                approverId: approvalUserId,
                comentario: approvalComment.trim() || null,
                orden: approvalOrden,
              })
            }
          >
            {requestApproval.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            Solicitar
          </Button>
        </div>
      </Section>

      {/* ---------- C. Pausas del SLA ---------- */}
      <Section
        icon={PauseCircle}
        title="Pausas del SLA"
        action={
          <span className="flex flex-wrap items-center gap-2">
            {pausaActiva ? (
              <Badge
                variant="outline"
                className="animate-pulse border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
              >
                <PauseCircle className="h-3 w-3" aria-hidden="true" /> SLA en pausa
              </Badge>
            ) : (
              <Badge variant="outline" className="border-nx-success/30 bg-nx-success/10 text-nx-success">
                <PlayCircle className="h-3 w-3" aria-hidden="true" /> SLA corriendo
              </Badge>
            )}
            <span className="text-xs text-muted-foreground">
              Pausado en total: {minutesLabel(slaPausedMinutes)}
            </span>
          </span>
        }
      >
        {pausaActiva ? (
          <Button
            size="sm"
            className={cn("gap-1.5", GREEN_BUTTON)}
            disabled={resumeSla.isPending}
            onClick={() => resumeSla.mutate()}
          >
            {resumeSla.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
            )}
            Reanudar SLA
          </Button>
        ) : (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
            <Input
              value={pauseMotivo}
              onChange={(e) => setPauseMotivo(e.target.value)}
              placeholder="Motivo de la pausa (requerido)"
              maxLength={200}
              aria-label="Motivo de la pausa"
              aria-invalid={!!pauseError}
              disabled={pauseSla.isPending}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitPause();
                }
              }}
            />
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-50 hover:text-amber-900 dark:border-amber-900 dark:text-amber-300 dark:hover:bg-amber-950/50"
              disabled={pauseSla.isPending}
              onClick={submitPause}
            >
              {pauseSla.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <PauseCircle className="h-4 w-4" aria-hidden="true" />
              )}
              Pausar SLA
            </Button>
          </div>
        )}
        {pauseError && (
          <p className="mt-1 text-xs text-destructive" role="alert">{pauseError}</p>
        )}
        {pauses.length === 0 ? (
          <p className="mt-2 rounded-md border border-dashed p-2.5 text-sm text-muted-foreground">
            Sin pausas registradas.
          </p>
        ) : (
          <ul className={cn("mt-2 divide-y rounded-md border", THIN_SCROLL)} aria-label="Historial de pausas del SLA">
            {pauses.map((p) => (
              <li key={p.id} className="p-2.5">
                <p className="text-sm font-medium">{p.motivo}</p>
                <p className="text-xs text-muted-foreground">
                  {fmtShortDateTime(p.startedAt)} →{" "}
                  {p.endedAt ? (
                    fmtShortDateTime(p.endedAt)
                  ) : (
                    <span className="font-medium text-amber-700 dark:text-amber-400">En curso</span>
                  )}{" "}
                  · {minutesLabel(pauseDurationMin(p))}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* ---------- D. Jerarquía padre-hijo ---------- */}
      <Section icon={GitBranch} title="Jerarquía padre-hijo">
        <div className="space-y-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Ticket padre
            </p>
            {parent ? (
              <div className="mt-1 rounded-md border">
                <KinRow kin={parent} onOpen={onOpenTicket} />
              </div>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">Ticket principal (sin padre).</p>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              value={parentCode}
              onChange={(e) => setParentCode(e.target.value.toUpperCase())}
              placeholder="TKT-0001"
              maxLength={20}
              aria-label="Código del nuevo ticket padre"
              className="font-mono sm:max-w-[12rem]"
              disabled={linkParent.isPending}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (parentCode.trim()) linkParent.mutate(parentCode.trim());
                }
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                disabled={!parentCode.trim() || linkParent.isPending}
                onClick={() => linkParent.mutate(parentCode.trim())}
              >
                {linkParent.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                )}
                Vincular
              </Button>
              {parent && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  disabled={unlinkParent.isPending}
                  onClick={() => unlinkParent.mutate()}
                >
                  {unlinkParent.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Unlink className="h-4 w-4" aria-hidden="true" />
                  )}
                  Desvincular
                </Button>
              )}
            </div>
          </div>

          <div>
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Tickets hijos{childTickets.length > 0 ? ` (${childTickets.length})` : ""}
            </p>
            {childTickets.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">Sin tickets hijos.</p>
            ) : (
              <ul className="mt-1 divide-y rounded-md border">
                {childTickets.map((c) => (
                  <li key={c.id}>
                    <KinRow kin={c} onOpen={onOpenTicket} />
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground">
            El vínculo valida ciclos: un ticket no puede volverse descendiente de sí mismo.
          </p>
        </div>
      </Section>
    </div>
  );
}
