"use client";
// Nexo TI — Portal del cliente · widget de chat de soporte (v4.4.2, RF-100/T208)
// Porta la antigua PortalChatSupport (RF-63): burbuja flotante + panel con el
// mismo motor de hilo de la consola (chat/chat-thread). Al abrir el panel se
// hace get-or-create del canal "Soporte · {nombre}" (POST
// /api/chat/portal/support-channel). El badge de no leídos se inicializa por
// REST (GET /api/chat/channels) y se refresca en vivo con el CustomEvent
// CHAT_NOTIFY_EVENT que emite use-chat al llegar "notify" del socket (socket
// singleton con URL relativa "/?XTransformPort=3003" — regla del gateway).
// Mejora T208: los visitantes anónimos pueden abrir el diálogo de sesión del
// propio portal (antes el botón estaba deshabilitado o devolvía al login).
// v4.4.5 (RF-109): el cliente también recibe ding + notificación de escritorio
// cuando soporte responde y la pestaña está en segundo plano; el banner del
// panel pide el permiso con gesto explícito (nunca al cargar).
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { BellRing, Headset, Loader2, Lock, LogIn, MessagesSquare, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChatThread } from "@/components/nexoti/chat/chat-thread";
import type { ChatChannel } from "@/components/nexoti/chat/types";
import { apiGet, apiPost } from "@/lib/nexoti/api";
import { CHAT_NOTIFY_EVENT, useChat, type ChatNotifyPayload } from "@/lib/nexoti/use-chat";
import { notifyDesktopMessage, desktopPermission, playChatDing, requestDesktopPermission } from "@/lib/nexoti/chat-notify";
import { cn } from "@/lib/utils";

interface PortalSupportWidgetProps {
  /** Abre el diálogo de sesión del portal (visitantes anónimos). */
  onLogin: () => void;
}

export function PortalSupportWidget({ onLogin }: PortalSupportWidgetProps) {
  const { session, authLoading, socket, connected, error, reconnect } = useChat();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<ChatChannel | null>(null);
  const [abriendo, setAbriendo] = useState(false);
  const [unread, setUnread] = useState(0);
  // v4.4.5 (RF-109): banner para pedir el permiso de notificaciones del
  // navegador (solo si aún está en "default" — con granted/denied/unsupported
  // no se muestra). Se descarta si el usuario lo cierra sin aceptar.
  const [permBanner, setPermBanner] = useState(false);
  useEffect(() => {
    setPermBanner(desktopPermission() === "default");
  }, []);
  const pedirPermiso = async () => {
    await requestDesktopPermission();
    setPermBanner(false); // granted o denied: en ambos casos se retira
  };
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const esSolicitante = session?.role === "solicitante";

  // Badge inicial (sesión de solicitante, panel cerrado).
  useEffect(() => {
    if (!esSolicitante) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiGet<{ data: ChatChannel[] }>("/api/chat/channels");
        if (cancelled) return;
        const soporte = res.data.find((c) => c.directKey?.startsWith("support:"));
        setUnread(soporte?.unreadCount ?? 0);
      } catch {
        // silencioso: el badge se recalculará con la próxima notificación
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [esSolicitante]);

  // Abrir el panel: get-or-create del canal de soporte (solo solicitantes).
  useEffect(() => {
    if (!open || !esSolicitante || channel) return;
    let cancelled = false;
    setAbriendo(true);
    void (async () => {
      try {
        const res = await apiPost<{ data: ChatChannel; created: boolean }>(
          "/api/chat/portal/support-channel",
          {}
        );
        if (cancelled) return;
        setChannel(res.data);
      } catch (e) {
        if (!cancelled) {
          toast.error(e instanceof Error ? e.message : "No se pudo abrir el chat de soporte");
        }
      } finally {
        if (!cancelled) setAbriendo(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, esSolicitante, channel]);

  // Notificación de chat en vivo (panel cerrado) → refrescar el badge +
  // ding/notificación de escritorio (v4.4.5, RF-109 — paridad con la consola).
  useEffect(() => {
    const onNotify = (e: Event) => {
      const n = (e as CustomEvent<ChatNotifyPayload>).detail;
      if (openRef.current) return;
      playChatDing();
      if (n) {
        const nombre = n.title.startsWith("Chat: ") ? n.title.slice(6) : n.title;
        notifyDesktopMessage({
          author: null,
          body: n.body || "Nuevo mensaje de soporte",
          channelName: nombre || "Soporte de TI",
          tag: "portal-support",
        });
      }
      void (async () => {
        try {
          const res = await apiGet<{ data: ChatChannel[] }>("/api/chat/channels");
          const soporte = res.data.find((c) => c.directKey?.startsWith("support:"));
          setUnread(soporte?.unreadCount ?? 0);
        } catch {
          // silencioso
        }
      })();
    };
    window.addEventListener(CHAT_NOTIFY_EVENT, onNotify);
    return () => window.removeEventListener(CHAT_NOTIFY_EVENT, onNotify);
  }, []);

  // Durante la verificación de sesión no se pinta nada (evita parpadeos).
  if (authLoading) return null;

  // El personal TI no ve el widget en el portal (su chat vive en la consola).
  if (session && !esSolicitante) return null;

  return (
    <>
      {/* Panel de conversación (móvil: casi pantalla completa) */}
      {open && (
        <div
          role="dialog"
          aria-label="Chat de soporte de TI"
          className="fixed inset-x-3 bottom-3 top-16 z-50 flex flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl sm:inset-auto sm:bottom-20 sm:right-5 sm:top-auto sm:h-[520px] sm:max-h-[calc(100dvh-7rem)] sm:w-[380px]"
        >
          {session ? (
            abriendo || !channel ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <Loader2
                  className="h-6 w-6 animate-spin text-[var(--brand)] dark:text-[var(--brand-bright)]"
                  aria-hidden="true"
                />
                <p className="text-sm text-muted-foreground">Abriendo tu conversación con soporte…</p>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                {permBanner && (
                  <div className="flex items-center gap-2 border-b bg-muted/50 px-3 py-2">
                    <BellRing className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <p className="min-w-0 flex-1 text-[11px] leading-snug text-muted-foreground">
                      ¿Avisarte aunque estés en otra pestaña?
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 shrink-0 px-2 text-[11px]"
                      onClick={() => void pedirPermiso()}
                    >
                      Activar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 shrink-0 px-1.5 text-[11px] text-muted-foreground"
                      onClick={() => setPermBanner(false)}
                      aria-label="Descartar aviso de notificaciones"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                )}
                <ChatThread
                  channel={channel}
                  socket={socket}
                  connected={connected}
                  currentUserId={session.id}
                  currentUserName={session.name}
                  connectionError={error}
                  onReconnect={reconnect}
                  onRead={() => setUnread(0)}
                  header={
                    <header className="flex items-center gap-2.5 border-b bg-card/70 px-3 py-2.5">
                      <span
                        aria-hidden="true"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-white dark:bg-[var(--brand-bright)]"
                      >
                        <Headset className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">Soporte de TI</p>
                        <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "h-1.5 w-1.5 rounded-full",
                              connected ? "bg-emerald-500" : "bg-muted-foreground"
                            )}
                          />
                          {connected ? "Conectado — el equipo te responde al instante" : "Conectando…"}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0"
                        onClick={() => setOpen(false)}
                        aria-label="Cerrar chat de soporte"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </header>
                  }
                  className="min-h-0 flex-1"
                />
              </div>
            )
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <span
                aria-hidden="true"
                className="flex h-11 w-11 items-center justify-center rounded-full bg-muted"
              >
                <Lock className="h-5 w-5 text-muted-foreground" />
              </span>
              <div>
                <p className="text-sm font-semibold">Inicia sesión para chatear</p>
                <p className="mx-auto mt-1 max-w-64 text-xs text-muted-foreground">
                  El chat de soporte en tiempo real está disponible para clientes con una cuenta activa.
                </p>
              </div>
              <Button size="sm" onClick={onLogin}>
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Iniciar sesión o crear cuenta
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Burbuja flotante */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={
          open
            ? "Cerrar chat de soporte"
            : `Abrir chat de soporte${unread > 0 ? ` (${unread} sin leer)` : ""}`
        }
        aria-expanded={open}
        title="Chat de soporte"
        className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--brand)] text-white shadow-lg transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:bg-[var(--brand-bright)]"
      >
        {open ? (
          <X className="h-6 w-6" aria-hidden="true" />
        ) : (
          <MessagesSquare className="h-6 w-6" aria-hidden="true" />
        )}
        {!open && unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold leading-none text-destructive-foreground ring-2 ring-background"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
    </>
  );
}
