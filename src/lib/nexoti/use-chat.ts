"use client";
/**
 * Nexo TI — Hook de conexión del chat interno (v3.0, RF-63)
 *
 * Gestiona un ÚNICO socket.io para toda la app (singleton a nivel módulo):
 * - URL RELATIVA "/?XTransformPort=3003" (regla del gateway Caddy, plan §2.3):
 *   JAMÁS se usa una URL absoluta con puerto.
 * - Handshake autenticado: auth.token = token Bearer de la sesión (mismo
 *   secreto HMAC que la app; el chat-service lo revalida en cada reconexión).
 * - Refcount de consumidores: el socket vive mientras haya vistas montadas
 *   (consola o widget del portal); con StrictMode el doble montaje NO provoca
 *   desconexiones porque el release se aplaza 1.5 s y un remontaje lo cancela.
 * - Presencia: mantiene onlineUsers (Map userId → name) a partir de
 *   presence:list / presence:update.
 * - Notificaciones: al llegar "notify" (chat) emite el CustomEvent de window
 *   "nexoti:chat-notify" (la campana sigue con su propio polling — NO se
 *   modifica notifications-bell.tsx) y refresca /api/notifications en
 *   segundo plano.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { io, type Socket } from "socket.io-client";
import { getAuthToken } from "@/lib/nexoti/auth-client";
import { useAuth, type AuthUser } from "@/lib/nexoti/use-auth";

/** CustomEvent de window disparado al recibir una notificación "notify" del chat. */
export const CHAT_NOTIFY_EVENT = "nexoti:chat-notify";

/** Payload de notify (mismo shape que crea el chat-service, plan §7.1). */
export interface ChatNotifyPayload {
  id: string;
  type: "chat";
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  createdAt: string;
}

export interface OnlineUser {
  userId: string;
  name: string;
}

export interface UseChatResult {
  /** Sesión (expuesta para que el consumidor no duplique useAuth). */
  session: AuthUser | null;
  authLoading: boolean;
  /** Socket singleton vivo (null si aún no hay sesión/conexión). */
  socket: Socket | null;
  connected: boolean;
  /** Mensaje humano del último connect_error (p. ej. sesión expirada). */
  error: string | null;
  /** userId → nombre de los usuarios en línea. */
  onlineUsers: ReadonlyMap<string, string>;
  /** Reintento manual tras agotar reconexiones. */
  reconnect: () => void;
}

interface ChatStore {
  socket: Socket | null;
  connected: boolean;
  error: string | null;
  onlineUsers: ReadonlyMap<string, string>;
}

// ---------- Singleton a nivel módulo ----------

let socket: Socket | null = null;
let tokenUsed: string | null = null;
let refCount = 0;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

let onlineUsers = new Map<string, string>();
let snapshot: ChatStore = {
  socket: null,
  connected: false,
  error: null,
  onlineUsers,
};

const listeners = new Set<() => void>();

function publish(patch: Partial<ChatStore>): void {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((l) => l());
}

function describeConnectError(err: Error): string {
  const msg = err?.message ?? "";
  if (msg.includes("no_autenticado")) {
    return "Tu sesión expiró. Vuelve a iniciar sesión para usar el chat.";
  }
  if (msg.includes("demasiadas_conexiones")) {
    return "Tienes demasiadas pestañas abiertas con el chat. Cierra algunas e inténtalo de nuevo.";
  }
  // engine.io reporta fallos de transporte genéricos: el gateway o la red
  // están bloqueando el canal (WS y/o polling). Con tryAllTransports el
  // cliente ya intentó ambos, así que esto es casi siempre red/proxy.
  if (msg.includes("websocket error") || msg.includes("xhr poll error") || msg.includes("transport error")) {
    return "No se puede alcanzar el chat (revisa tu red o el gateway). Reintentando…";
  }
  return "Conexión perdida con el chat. Reintentando…";
}

function attachHandlers(s: Socket): void {
  s.on("connect", () => {
    publish({ socket: s, connected: true, error: null });
  });
  s.on("disconnect", () => {
    publish({ connected: false, error: null });
  });
  s.on("connect_error", (err: Error) => {
    publish({ connected: false, error: describeConnectError(err) });
  });
  s.on("presence:list", (payload: { online: OnlineUser[] }) => {
    onlineUsers = new Map((payload?.online ?? []).map((u) => [u.userId, u.name]));
    publish({ onlineUsers });
  });
  s.on("presence:update", (payload: OnlineUser & { online: boolean }) => {
    const next = new Map(onlineUsers);
    if (payload?.online) next.set(payload.userId, payload.name);
    else next.delete(payload.userId);
    onlineUsers = next;
    publish({ onlineUsers: next });
  });
  s.on("notify", (n: ChatNotifyPayload) => {
    // 1) CustomEvent para consumidores vivos (badge del portal, vistas…).
    if (typeof window !== "undefined" && n) {
      window.dispatchEvent(new CustomEvent<ChatNotifyPayload>(CHAT_NOTIFY_EVENT, { detail: n }));
    }
    // 2) Refresco en segundo plano de /api/notifications (la campana sigue
    //    con su propio polling de 30 s; NO se toca notifications-bell.tsx).
    if (typeof window !== "undefined") {
      void fetch("/api/notifications", { cache: "no-store" }).catch(() => {
        // silencioso: la campana volverá a sondear por sí sola
      });
    }
  });
}

/** Conecta (o reutiliza) el socket singleton con el token de la sesión actual. */
export function connectChat(): Socket | null {
  // Canal dual (v3.0): Bearer si existe; si no, la cookie nexoti_session viaja
  // con el handshake HTTP y el chat-service la acepta como respaldo.
  const token = getAuthToken() ?? "";

  // Cancelar un release pendiente (remontaje de StrictMode / nueva vista).
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  if (socket && tokenUsed === token) return socket;

  // Token distinto (reinicio de sesión): se recicla la conexión completa.
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }

  // URL RELATIVA con el puerto del gateway — NUNCA io("http://…") (plan §2.3).
  // v4.4.2 (fix chat en Docker): tryAllTransports hace fallback real a polling
  // si el websocket está bloqueado (proxies corporativos, antivirus, WS
  // filtrado): sin él, socket.io-client reintenta SOLO el primer transporte y
  // la UI queda "Conectando…" para siempre aunque el polling funcionase.
  // Reconexion infinita con techo de 10 s: el chat se recupera solo aunque el
  // servicio se reinicie o la red fluctúe (antes: 8 intentos y rendición).
  socket = io("/?XTransformPort=3003", {
    auth: token ? { token } : undefined, // sin token: el handshake lleva la cookie
    transports: ["websocket", "polling"],
    tryAllTransports: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 10000,
    timeout: 10000,
  });
  tokenUsed = token;
  attachHandlers(socket);
  publish({ socket, connected: socket.connected, error: null });
  return socket;
}

/** Libera una referencia; si nadie más consume, desconecta (aplazado 1.5 s). */
export function releaseChat(): void {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => {
    releaseTimer = null;
    if (refCount <= 0 && socket) {
      socket.removeAllListeners();
      socket.disconnect();
      socket = null;
      tokenUsed = null;
      onlineUsers = new Map();
      publish({ socket: null, connected: false, error: null, onlineUsers });
    }
  }, 1500);
}

// ---------- Hook ----------

/**
 * `useChat()` — conecta el socket del chat cuando hay sesión activa y expone
 * su estado en vivo. Consume `useAuth` para esperar a que exista la sesión.
 */
export function useChat(): UseChatResult {
  const { session, loading } = useAuth();
  const sessionId = session?.id ?? null;

  const subscribe = useCallback((cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  }, []);
  const getSnapshot = useCallback(() => snapshot, []);
  const getServerSnapshot = useCallback(
    (): ChatStore => ({ socket: null, connected: false, error: null, onlineUsers: new Map() }),
    []
  );

  useEffect(() => {
    if (!sessionId) return;
    refCount += 1;
    connectChat();
    return () => {
      refCount -= 1;
      releaseChat();
    };
  }, [sessionId]);

  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const reconnect = useCallback(() => {
    if (socket) {
      socket.connect();
    } else {
      connectChat();
    }
  }, []);

  return {
    session,
    authLoading: loading,
    socket: state.socket,
    connected: state.connected,
    error: state.error,
    onlineUsers: state.onlineUsers,
    reconnect,
  };
}
