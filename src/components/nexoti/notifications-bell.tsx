"use client";

/**
 * Nexo TI — Campana de notificaciones in-app (v2.2)
 *
 * Consulta GET /api/notifications cada 30 s (TanStack Query, clave
 * ["notifications"]) y muestra el conteo de no leídas en un badge rojo.
 * Acciones: marcar todas como leídas (POST /api/notifications/read-all) y
 * marcar ítems individuales al hacer clic (PATCH /api/notifications/[id]).
 * Los fetch van con ruta relativa: el parche global de auth inyecta el token.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  Flame,
  Loader2,
  MessageSquare,
  Settings,
  ShieldAlert,
  Star,
  Ticket as TicketIcon,
  UserCheck,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface AppNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  read: boolean;
  createdAt: string;
}

interface NotificationsData {
  items: AppNotification[];
  unread: number;
}

const NOTIFICATIONS_KEY = ["notifications"] as const;

/** Icono + tinte semántico por tipo de notificación (fallback: Bell neutro). */
const TYPE_META: Record<string, { icon: LucideIcon; chip: string }> = {
  ticket_nuevo: {
    icon: TicketIcon,
    chip: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  },
  ticket_asignado: {
    icon: UserCheck,
    chip: "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300",
  },
  ticket_transferido: {
    icon: ArrowRightLeft,
    chip: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  },
  ticket_escalado: {
    icon: Flame,
    chip: "bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
  },
  ticket_comentario: {
    icon: MessageSquare,
    chip: "bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300",
  },
  ticket_resuelto: {
    icon: CheckCircle2,
    chip: "bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300",
  },
  encuesta_pendiente: {
    icon: Star,
    chip: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  },
  seguridad: {
    icon: ShieldAlert,
    chip: "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300",
  },
  sistema: {
    icon: Settings,
    chip: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
};

const DEFAULT_META: { icon: LucideIcon; chip: string } = {
  icon: Bell,
  chip: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

/** Fecha relativa en español: "hace 5 min", "hace 2 h", "hace 3 d". */
function timeAgo(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "";
  const minutes = Math.floor((Date.now() - ts) / 60_000);
  if (minutes < 1) return "ahora mismo";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `hace ${days} d`;
  return new Date(ts).toLocaleDateString("es-GT", { day: "numeric", month: "short" });
}

export function NotificationsBell() {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: NOTIFICATIONS_KEY,
    refetchInterval: 30_000,
    queryFn: async (): Promise<NotificationsData> => {
      const res = await fetch("/api/notifications");
      if (!res.ok) throw new Error("No se pudieron cargar las notificaciones");
      return (await res.json()) as NotificationsData;
    },
  });

  const unread = data?.unread ?? 0;
  const items = data?.items ?? [];

  const markAllRead = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/notifications/read-all", { method: "POST" });
      if (!res.ok) throw new Error("fallo");
      return (await res.json().catch(() => ({}))) as { updated?: number };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
      toast.success("Notificaciones marcadas como leídas");
    },
    onError: () => toast.error("No se pudieron marcar las notificaciones como leídas."),
  });

  const markOneRead = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/notifications/${id}`, { method: "PATCH" });
      if (!res.ok) throw new Error("fallo");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });
    },
    onError: () => toast.error("No se pudo marcar la notificación como leída."),
  });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={unread > 0 ? `Notificaciones (${unread} sin leer)` : "Notificaciones"}
          title="Notificaciones"
          className="relative size-11 text-muted-foreground hover:text-foreground sm:size-9"
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] p-0">
        {/* Cabecera: título + acción masiva */}
        <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
          <p className="text-sm font-semibold">Notificaciones</p>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => markAllRead.mutate()}
            disabled={markAllRead.isPending || unread === 0}
          >
            {markAllRead.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Marcar todas
          </Button>
        </div>

        {isLoading ? (
          // Skeleton de carga inicial
          <div className="space-y-4 p-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={`sk-${i}`} className="flex items-start gap-3">
                <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          // Estado vacío
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span
              aria-hidden="true"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-muted"
            >
              <BellOff className="h-5 w-5 text-muted-foreground" />
            </span>
            <p className="text-sm font-medium">Sin notificaciones</p>
            <p className="max-w-64 text-xs text-muted-foreground">
              Aquí verás tickets nuevos, asignaciones y avisos de seguridad.
            </p>
          </div>
        ) : (
          // Lista (más recientes primero)
          <ul
            className="max-h-96 overflow-y-auto p-1 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-300 dark:[&::-webkit-scrollbar-thumb]:bg-slate-600"
            aria-label="Lista de notificaciones"
          >
            {items.map((n) => {
              const meta = TYPE_META[n.type] ?? DEFAULT_META;
              const Icon = meta.icon;
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.read && !markOneRead.isPending) markOneRead.mutate(n.id);
                    }}
                    className="flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        meta.chip
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium">{n.title}</span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className="text-[11px] text-muted-foreground">
                            {timeAgo(n.createdAt)}
                          </span>
                          {!n.read && (
                            <span
                              aria-hidden="true"
                              className="h-2 w-2 rounded-full bg-blue-500"
                            />
                          )}
                        </span>
                      </span>
                      {n.body ? (
                        <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                          {n.body}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
