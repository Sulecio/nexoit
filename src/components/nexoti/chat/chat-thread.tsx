"use client";
/**
 * Nexo TI — Chat interno · hilo de conversación (v3.0, RF-63)
 *
 * Motor completo del hilo, compartido por la vista de la consola y el widget
 * de soporte del portal:
 * - channel:join / channel:leave al abrir/cambiar de canal (+ al reconectar).
 * - Histórico por página (limit 50, cursor `before`) + carga de anteriores.
 * - Envío optimista con clientRef (crypto.randomUUID) reemplazado por el ack
 *   o por el eco message:new; errores de ack mapeados a mensajes en español.
 * - typing:start/stop con debounce y feed "escribiendo…" de los demás.
 * - Marca leído (REST + socket) al abrir y al llegar mensajes del otro lado.
 * - contextLabel (v4.0, RF-70): etiqueta opcional del módulo activo que se
 *   reenvía al composer para el toggle "adjuntar contexto" del widget
 *   flotante. Sin ella el comportamiento es idéntico a v3.0.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Socket } from "socket.io-client";
import { toast } from "sonner";
import { WifiOff } from "lucide-react";
import { apiGet, apiPost } from "@/lib/nexoti/api";
import { cn } from "@/lib/utils";
import { MessageList } from "./message-list";
import { ChatComposer } from "./composer";
import { CHAT_SEND_ERRORS, type ChatChannel, type ChatMessage, type MessagesPage } from "./types";

const PAGE_SIZE = 50;

interface TypingUser {
  name: string;
  at: number;
}

interface ChatThreadProps {
  channel: ChatChannel;
  socket: Socket | null;
  connected: boolean;
  currentUserId: string;
  currentUserName: string;
  /** Cabecera propia del consumidor (nombre del canal, miembros, acciones…). */
  header?: ReactNode;
  /** Aviso de conexión opcional mostrado cuando no hay socket conectado. */
  connectionError?: string | null;
  onReconnect?: () => void;
  /** Lo llama tras marcar el canal como leído (para limpiar badges del padre). */
  onRead?: (channelId: string) => void;
  /** Cada mensaje confirmado/entrante del hilo (previews en listas del padre). */
  onMessage?: (message: ChatMessage) => void;
  /**
   * Etiqueta del módulo activo de la consola (v4.0, RF-70 — widget flotante):
   * se reenvía al composer para habilitar el toggle "adjuntar contexto"
   * (prefijo "[Contexto: {módulo}] "). Opcional y retrocompatible.
   */
  contextLabel?: string;
  className?: string;
}

export function ChatThread({
  channel,
  socket,
  connected,
  currentUserId,
  currentUserName,
  header,
  connectionError,
  onReconnect,
  onRead,
  onMessage,
  contextLabel,
  className,
}: ChatThreadProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [typing, setTyping] = useState<Map<string, TypingUser>>(new Map());
  const [joinError, setJoinError] = useState<string | null>(null);
  const cursorRef = useRef<string | null>(null);
  const typingTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Refs de callbacks del padre: evitan re-join del canal si el padre pasa
  // funciones inline (estabilidad del efecto de join/leave).
  const onReadRef = useRef(onRead);
  const onMessageRef = useRef(onMessage);
  useEffect(() => {
    onReadRef.current = onRead;
    onMessageRef.current = onMessage;
  });

  // ---------- Histórico (primera página, más nuevos primero → invertir) ----------
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setJoinError(null);
    setMessages([]);
    setTyping(new Map());
    cursorRef.current = null;
    setHasMore(false);
    void (async () => {
      try {
        const res = await apiGet<MessagesPage>(
          `/api/chat/channels/${channel.id}/messages?limit=${PAGE_SIZE}`
        );
        if (cancelled) return;
        cursorRef.current = res.nextCursor;
        setHasMore(!!res.nextCursor);
        setMessages([...res.data].reverse()); // ASC para renderizar
      } catch (e) {
        if (!cancelled) {
          setLoadError(e instanceof Error ? e.message : "No se pudieron cargar los mensajes");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channel.id]);

  // ---------- Marcar leído (REST + socket) ----------
  const marcarLeido = useCallback(() => {
    void apiPost(`/api/chat/channels/${channel.id}/read`, {}).catch(() => {
      // silencioso: el socket también registra la lectura
    });
    socket?.emit("message:read", { channelId: channel.id });
    onReadRef.current?.(channel.id);
  }, [channel.id, socket]);

  // ---------- Join / leave del canal (+ rejoin al reconectar) ----------
  useEffect(() => {
    if (!socket || !connected) return;
    setJoinError(null);
    socket.emit("channel:join", { channelId: channel.id }, (ack: { ok?: boolean; error?: string }) => {
      if (ack?.ok) {
        marcarLeido();
      } else if (ack?.error === "no_miembro") {
        setJoinError("Ya no eres miembro de este canal.");
      }
    });
    return () => {
      socket.emit("channel:leave", { channelId: channel.id });
    };
  }, [socket, connected, channel.id, marcarLeido]);

  // ---------- Listeners en vivo: message:new y typing ----------
  useEffect(() => {
    if (!socket) return;
    const onNew = (m: ChatMessage) => {
      if (!m || m.channelId !== channel.id) return;
      setMessages((prev) => {
        if (prev.some((x) => x.id === m.id)) return prev; // eco/duplicado
        const i = m.clientRef ? prev.findIndex((x) => x.clientRef === m.clientRef) : -1;
        if (i >= 0) {
          const next = [...prev];
          next[i] = m; // reemplazo del envío optimista
          return next;
        }
        return [...prev, m];
      });
      if (m.author?.id !== currentUserId) {
        marcarLeido(); // llegó algo del otro lado con el canal abierto → leído
        setTyping((prev) => {
          if (!m.author || !prev.has(m.author.id)) return prev;
          const next = new Map(prev);
          next.delete(m.author.id);
          return next;
        });
      }
      onMessageRef.current?.(m);
    };
    const onTyping = (p: { channelId?: string; userId?: string; name?: string; typing?: boolean }) => {
      if (!p || p.channelId !== channel.id || p.userId === currentUserId) return;
      setTyping((prev) => {
        const next = new Map(prev);
        const userId = p.userId!;
        // temporizador local de seguridad (el servidor auto-para a los 8 s)
        const t = typingTimers.current.get(userId);
        if (t) clearTimeout(t);
        if (p.typing) {
          next.set(userId, { name: p.name ?? "Alguien", at: Date.now() });
          typingTimers.current.set(
            userId,
            setTimeout(() => {
              setTyping((cur) => {
                const n = new Map(cur);
                n.delete(userId);
                return n;
              });
              typingTimers.current.delete(userId);
            }, 9000)
          );
        } else {
          next.delete(userId);
          typingTimers.current.delete(userId);
        }
        return next;
      });
    };
    socket.on("message:new", onNew);
    socket.on("typing", onTyping);
    return () => {
      socket.off("message:new", onNew);
      socket.off("typing", onTyping);
    };
  }, [socket, channel.id, currentUserId, marcarLeido]);

  // limpieza de temporizadores de typing al desmontar
  useEffect(() => {
    const timers = typingTimers.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  // ---------- Paginación hacia atrás (cursor before) ----------
  const cargarAnteriores = useCallback(async () => {
    const before = cursorRef.current;
    if (!before || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiGet<MessagesPage>(
        `/api/chat/channels/${channel.id}/messages?limit=${PAGE_SIZE}&before=${encodeURIComponent(before)}`
      );
      cursorRef.current = res.nextCursor;
      setHasMore(!!res.nextCursor);
      setMessages((prev) => [...[...res.data].reverse(), ...prev]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudieron cargar los mensajes anteriores");
    } finally {
      setLoadingMore(false);
    }
  }, [channel.id, loadingMore]);

  // ---------- Envío optimista con clientRef ----------
  const enviar = useCallback(
    (body: string, attachmentIds: string[], onResult?: (ok: boolean) => void) => {
      if (!socket || !connected) {
        toast.error("El chat no está conectado. Espera la reconexión.");
        onResult?.(false);
        return false;
      }
      const clientRef = crypto.randomUUID();
      const optimista: ChatMessage = {
        id: `pending-${clientRef}`,
        channelId: channel.id,
        author: { id: currentUserId, name: currentUserName },
        body,
        createdAt: new Date().toISOString(),
        editedAt: null,
        deletedAt: null,
        deleted: false,
        attachments: [],
        clientRef,
        seq: null,
      };
      setMessages((prev) => [...prev, optimista]);
      socket.emit(
        "message:send",
        { channelId: channel.id, body, clientRef, attachmentIds },
        (ack: { ok?: boolean; message?: ChatMessage; error?: string }) => {
          if (ack?.ok && ack.message) {
            setMessages((prev) => {
              const i = prev.findIndex((x) => x.id === optimista.id);
              if (i >= 0) {
                const next = [...prev];
                next[i] = ack.message!;
                return next;
              }
              if (!prev.some((x) => x.id === ack.message!.id)) return [...prev, ack.message!];
              return prev;
            });
            onMessageRef.current?.(ack.message);
            onResult?.(true);
          } else {
            setMessages((prev) => prev.filter((x) => x.id !== optimista.id));
            const key = ack?.error ?? "error_interno";
            if (key === "rate_limit") {
              toast.error("Estás enviando mensajes muy rápido. Espera un momento.");
            } else if (key === "debe_cambiar_contrasena") {
              toast.warning("Debes cambiar tu contraseña antes de escribir en el chat.");
            } else {
              toast.error(CHAT_SEND_ERRORS[key] ?? "No se pudo enviar el mensaje.");
            }
            // v4.4.5 (T401): el composer restaura texto y chips de adjuntos
            // (el staging sigue válido 24 h — reintentar no exige re-subir).
            onResult?.(false);
          }
        }
      );
      return true;
    },
    [socket, connected, channel.id, currentUserId, currentUserName]
  );

  // ---------- typing:start / stop ----------
  const typingStart = useCallback(() => {
    socket?.emit("typing:start", { channelId: channel.id });
  }, [socket, channel.id]);
  const typingStop = useCallback(() => {
    socket?.emit("typing:stop", { channelId: channel.id });
  }, [socket, channel.id]);

  // ---------- Etiqueta "escribiendo…" ----------
  let typingLabel: string | null = null;
  const names = [...typing.values()].map((t) => t.name);
  if (names.length === 1) typingLabel = `${names[0]} está escribiendo…`;
  else if (names.length === 2) typingLabel = `${names[0]} y ${names[1]} están escribiendo…`;
  else if (names.length > 2) typingLabel = "Varias personas están escribiendo…";

  const deshabilitado = !socket || !connected || !!joinError;

  return (
    <section
      aria-label={`Hilo de ${channel.name}`}
      className={cn("flex h-full min-h-0 flex-col bg-background", className)}
    >
      {header}

      {/* Estado de conexión / membresía */}
      {(connectionError || joinError) && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b bg-destructive/10 px-3 py-1.5 text-xs text-destructive sm:px-4"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{joinError ?? connectionError}</span>
          {onReconnect && !joinError && (
            <button
              type="button"
              onClick={onReconnect}
              className="shrink-0 rounded-sm font-semibold underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Reintentar
            </button>
          )}
        </div>
      )}
      {!connected && !connectionError && !joinError && (
        <p role="status" className="border-b bg-muted/40 px-3 py-1 text-center text-[11px] text-muted-foreground sm:px-4">
          Conectando al chat…
        </p>
      )}

      {loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-sm font-medium text-destructive">{loadError}</p>
        </div>
      ) : (
        <MessageList
          messages={messages}
          currentUserId={currentUserId}
          loading={loading}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => void cargarAnteriores()}
        />
      )}

      <ChatComposer
        onSend={enviar}
        disabled={deshabilitado}
        disabledHint={joinError ?? "Conectando al chat…"}
        typingLabel={typingLabel}
        onTypingStart={typingStart}
        onTypingStop={typingStop}
        contextLabel={contextLabel}
        autoFocus
      />
    </section>
  );
}
