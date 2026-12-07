"use client";
/**
 * Nexo TI — Chat interno · lista de mensajes del hilo (v3.0, RF-63)
 *
 * Motor de render compartido (consola + portal):
 * - Mensajes en orden ASCENDENTE agrupados por día con separador de fecha.
 * - Agrupación visual de ráfagas del mismo autor (nombre solo en la primera).
 * - Autoscroll al fondo en mensajes nuevos SOLO si el usuario estaba cerca
 *   del fondo; al paginar hacia atrás se conserva la posición de lectura.
 * - Paginación con cursor `before`: botón "Cargar anteriores" arriba del hilo.
 */
import { useLayoutEffect, useRef } from "react";
import { ChevronUp, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MessageBubble } from "./message-bubble";
import { dayLabel, sameDay, type ChatMessage } from "./types";

/** ¿El autor y el momento hacen que este mensaje continúe la ráfaga anterior? */
function continuaRafaga(prev: ChatMessage, cur: ChatMessage): boolean {
  if (prev.author?.id !== cur.author?.id) return false;
  if (prev.deleted || cur.deleted) return false;
  return new Date(cur.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
}

interface MessageListProps {
  /** Orden ascendente (más antiguos primero). */
  messages: ChatMessage[];
  currentUserId: string | null;
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  className?: string;
}

export function MessageList({
  messages,
  currentUserId,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
  className,
}: MessageListProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Posición del último scroll del usuario (para decidir el autoscroll) y
  // ancla de lectura (para no perder el lugar al paginar hacia atrás).
  const atBottomRef = useRef(true);
  const anchorRef = useRef<{ firstId: string | null; lastId: string | null; height: number; top: number }>({
    firstId: null,
    lastId: null,
    height: 0,
    top: 0,
  });

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const firstId = messages[0]?.id ?? null;
    const lastId = messages[messages.length - 1]?.id ?? null;
    const prev = anchorRef.current;

    if (prev.lastId === null) {
      // Primera carga del hilo: al fondo sin animación.
      el.scrollTop = el.scrollHeight;
    } else if (firstId !== prev.firstId && lastId === prev.lastId) {
      // Se antepusieron históricos: conservar la posición visual de lectura.
      el.scrollTop = el.scrollHeight - prev.height + prev.top;
    } else if (lastId !== prev.lastId && atBottomRef.current) {
      // Mensaje nuevo y el usuario estaba cerca del fondo → seguir el hilo.
      el.scrollTop = el.scrollHeight;
    }

    anchorRef.current = {
      firstId,
      lastId,
      height: el.scrollHeight,
      top: el.scrollTop,
    };
  }, [messages]);

  const onScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    anchorRef.current.top = el.scrollTop;
    anchorRef.current.height = el.scrollHeight;
  };

  return (
    <div
      ref={containerRef}
      onScroll={onScroll}
      className={cn("flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-4", className)}
      role="log"
      aria-live="polite"
      aria-label="Mensajes de la conversación"
    >
      {/* Paginación hacia atrás (cursor before) */}
      {loading ? (
        <p className="py-2 text-center text-xs text-muted-foreground" role="status">
          Cargando conversación…
        </p>
      ) : hasMore ? (
        <div className="mb-3 flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="h-8 gap-1.5 rounded-full text-xs"
          >
            {loadingMore ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Cargar anteriores
          </Button>
        </div>
      ) : messages.length > 0 ? (
        <p className="mb-3 text-center text-[11px] text-muted-foreground">Inicio de la conversación</p>
      ) : null}

      {/* Skeleton de carga inicial */}
      {loading && messages.length === 0 && (
        <div className="space-y-4" aria-hidden="true">
          <Skeleton className="h-12 w-2/3 rounded-2xl" />
          <Skeleton className="ml-auto h-12 w-1/2 rounded-2xl" />
          <Skeleton className="h-12 w-3/5 rounded-2xl" />
        </div>
      )}

      {!loading && messages.length === 0 && (
        <div className="flex h-full min-h-32 flex-col items-center justify-center gap-1 text-center">
          <p className="text-sm font-medium">Aún no hay mensajes</p>
          <p className="text-xs text-muted-foreground">Escribe el primero para comenzar la conversación.</p>
        </div>
      )}

      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const nuevoDia = !prev || !sameDay(prev.createdAt, m.createdAt);
        const conAutor = nuevoDia || !prev || !continuaRafaga(prev, m);
        const mine = m.author?.id != null && m.author.id === currentUserId;
        return (
          <div key={m.id}>
            {nuevoDia && (
              <div className="my-4 flex items-center gap-3" role="separator" aria-label={dayLabel(m.createdAt)}>
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
                <span className="rounded-full border bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {dayLabel(m.createdAt)}
                </span>
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
              </div>
            )}
            <div className={cn(!nuevoDia && (conAutor ? "mt-2" : "mt-0.5"), nuevoDia && "mt-1")}>
              <MessageBubble message={m} mine={mine} pending={m.id.startsWith("pending-")} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
