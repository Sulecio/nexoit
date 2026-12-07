"use client";
/**
 * Nexo TI — Widget de chat flotante persistente de la consola (v4.0, RF-70)
 *
 * Chat interno "siempre a mano" para el personal de TI (los solicitantes ya
 * tienen el widget de soporte del portal). Se monta en app-shell.tsx FUERA del
 * switch de vistas: al cambiar de módulo NO se desmonta, de modo que el canal
 * abierto, su historial (REST + socket en vivo) y la posición se conservan.
 *
 * - Burbuja (FAB) arrastrable con pointer events (umbral de 5 px que
 *   distingue clic de arrastre) y panel arrastrable por la cabecera en
 *   escritorio. El estado (expandido, canal, posiciones) persiste en
 *   localStorage con claves nexoti:fchat:*.
 * - Móvil (<640 px): el panel se ancla como hoja inferior casi completa
 *   (patrón del widget del portal) respetando env(safe-area-inset-bottom);
 *   la burbuja sigue arrastrable con márgenes seguros.
 * - No leídos: GET /api/chat/channels + refresco con el CustomEvent
 *   "nexoti:chat-notify" que emite use-chat (la campana NO se toca ni se
 *   duplican toasts) + pulso de la burbuja al llegar mensajes colapsado.
 * - v4.4.5 (RF-109/T402): ding sintetizado (Web Audio, sin assets) + Notification
 *   del navegador cuando la pestaña está en segundo plano y el usuario concedió
 *   el permiso (botón campana del header — gesto explícito, nunca al cargar).
 * - v4.4.5 (RF-111/T404): burbuja esmeralda con MessageCircle y etiqueta
 *   «Chat» — reconocible al primer vistazo, distinta del azul corporativo.
 * - Contexto del módulo: app-shell pasa la vista activa; la cabecera muestra
 *   el chip del módulo y el composer (prop contextLabel, retrocompatible)
 *   puede prefijar los envíos con "[Contexto: {módulo}] ".
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft, Bell, BellOff, BellRing, GripVertical, Hash, MapPin, MessageCircle,
  MessagesSquare, Minimize2, Ticket as TicketIcon, Users as UsersIcon, Volume2, VolumeX, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiGet } from "@/lib/nexoti/api";
import { CHAT_NOTIFY_EVENT, useChat, type ChatNotifyPayload } from "@/lib/nexoti/use-chat";
import {
  chatSoundEnabled, desktopPermission, notifyDesktopMessage, playChatDing,
  requestDesktopPermission, setChatSoundEnabled, type DesktopPerm,
} from "@/lib/nexoti/chat-notify";
import { cn } from "@/lib/utils";
import { ChatThread } from "./chat-thread";
import { timeAgo, type ChatChannel, type ChatMessage } from "./types";

// ==================== Constantes (v4.0, RF-70) ====================

const TAM_FAB = 56;             // tamaño de la burbuja (14 × 14 = 56 px)
const MARGEN_BORDE = 12;        // distancia mínima al borde al arrastrar
const MARGEN_DEFECTO = 20;      // margen de la posición inicial (abajo-derecha)
const UMBRAL_ARRASTRE = 5;      // px de movimiento que distinguen clic de arrastre
const ANCHO_PANEL = 380;        // sm:w-[380px]
const ALTO_PANEL = 520;         // sm:h-[520px]
const REFRESCO_NOTIFY_MS = 2000; // anti-spam del refresco por notificaciones
/** v4.4.5 (T402): ventana mínima entre ding+desktop aunque lleguen message:new
 * y notify por el mismo mensaje (el socket y la notificación se cruzan). */
const DEDUP_AVISO_MS = 3000;

/** Claves de persistencia del widget (sobreviven recargas). */
const LS_EXPANDIDO = "nexoti:fchat:expanded";
const LS_CANAL = "nexoti:fchat:channel";
const LS_POS_FAB = "nexoti:fchat:fab-pos";
const LS_POS_PANEL = "nexoti:fchat:panel-pos";

// ==================== Utilidades ====================

function leerLS(clave: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(clave);
  } catch {
    return null;
  }
}

function escribirLS(clave: string, valor: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(clave, valor);
  } catch {
    // almacenamiento no disponible (modo privado) → el widget sigue en memoria
  }
}

function leerPosLS(clave: string): { x: number; y: number } | null {
  const crudo = leerLS(clave);
  if (!crudo) return null;
  try {
    const p = JSON.parse(crudo) as { x?: unknown; y?: unknown };
    if (typeof p.x === "number" && typeof p.y === "number" && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      return { x: p.x, y: p.y };
    }
  } catch {
    // valor corrupto → se ignora y se usa la posición por defecto
  }
  return null;
}

/** Alto del área segura inferior, medido con una sonda DOM (env(safe-area-inset-bottom)). */
function medirSafeAreaInferior(): number {
  if (typeof document === "undefined") return 0;
  try {
    const sonda = document.createElement("div");
    sonda.style.cssText =
      "position:fixed;bottom:0;left:0;height:0;width:0;padding-bottom:env(safe-area-inset-bottom);visibility:hidden;pointer-events:none;";
    document.body.appendChild(sonda);
    const alto = sonda.getBoundingClientRect().height;
    sonda.remove();
    return alto;
  } catch {
    return 0;
  }
}

/** Sujeta la esquina superior izquierda de una caja de {ancho}×{alto} al viewport. */
function clampPos(
  x: number,
  y: number,
  ancho: number,
  alto: number,
  extraInferior = 0
): { x: number; y: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxX = Math.max(MARGEN_BORDE, vw - ancho - MARGEN_BORDE);
  const maxY = Math.max(MARGEN_BORDE, vh - alto - MARGEN_BORDE - extraInferior);
  return {
    x: Math.min(Math.max(x, MARGEN_BORDE), maxX),
    y: Math.min(Math.max(y, MARGEN_BORDE), maxY),
  };
}

/** ¿El objetivo del puntero es un control interactivo (no se arrastra desde él)? */
function esInteractivo(objetivo: EventTarget | null): boolean {
  return (
    objetivo instanceof Element &&
    !!objetivo.closest("button, a, input, textarea, select, [role='button'], [data-no-arrastre]")
  );
}

/** Icono según el tipo de canal: directo → Users, soporte → Ticket, equipo → Hash. */
function iconoCanal(c: ChatChannel) {
  if (c.kind === "directo") return UsersIcon;
  if (c.directKey?.startsWith("support:")) return TicketIcon;
  return Hash;
}

/** Preview de una línea para la lista de canales. */
function previewCanal(c: ChatChannel): string {
  const lm = c.lastMessage;
  if (!lm) return "Sin mensajes todavía";
  if (lm.deleted) return "Mensaje eliminado";
  if (!lm.body) return "Adjunto";
  return lm.body;
}

/** Subtítulo del canal en la cabecera del hilo. */
function subtituloCanal(c: ChatChannel, conectado: boolean, userId: string | null): string {
  if (!conectado) return "Conectando…";
  if (c.kind === "directo") {
    return c.members.find((m) => m.id !== userId)?.name ?? "Conversación directa";
  }
  return `${c.members.length} ${c.members.length === 1 ? "miembro" : "miembros"}`;
}

/** Breakpoint escritorio (≥640 px, mismo corte que las clases sm: del panel). */
function useEsEscritorio(): boolean {
  const [es, setEs] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const actualizar = () => setEs(mq.matches);
    actualizar();
    mq.addEventListener("change", actualizar);
    return () => mq.removeEventListener("change", actualizar);
  }, []);
  return es;
}

// ==================== Widget ====================

export function FloatingChat({
  currentViewId,
  currentViewLabel,
}: {
  currentViewId: string;
  currentViewLabel: string;
}) {
  const { session, authLoading, socket, connected, error, onlineUsers, reconnect } = useChat();
  const esEscritorio = useEsEscritorio();

  // ----- Estado persistente (localStorage nexoti:fchat:*) -----
  const [expandido, setExpandido] = useState(() => leerLS(LS_EXPANDIDO) === "1");
  const [channelId, setChannelId] = useState<string | null>(() => leerLS(LS_CANAL) || null);
  const [posFab, setPosFab] = useState<{ x: number; y: number } | null>(() => leerPosLS(LS_POS_FAB));
  const [posPanel, setPosPanel] = useState<{ x: number; y: number } | null>(() => leerPosLS(LS_POS_PANEL));

  // ----- Estado volátil -----
  const [canales, setCanales] = useState<ChatChannel[]>([]);
  const [cargandoCanales, setCargandoCanales] = useState(true);
  const [errorCanales, setErrorCanales] = useState<string | null>(null);
  const [pulso, setPulso] = useState(false);
  const [arrastrandoFab, setArrastrandoFab] = useState(false);
  const [arrastrandoPanel, setArrastrandoPanel] = useState(false);
  // v4.4.5 (T402): permiso de notificaciones del navegador + sonido on/off.
  const [deskPerm, setDeskPerm] = useState<DesktopPerm>("unsupported");
  const [soundOn, setSoundOn] = useState(true);

  // ----- Refs -----
  const fabRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const safeBottomRef = useRef(0);
  const sesionIdRef = useRef<string | null>(null);
  const expandidoRef = useRef(false);
  const canalAbiertoRef = useRef<string | null>(null);
  const ultimoFetchRef = useRef(0);
  const fetchSeqRef = useRef(0);
  const arrastroFabRef = useRef(false); // suprime el click justo después de un arrastre
  const dragFabRef = useRef<{ px: number; py: number; ox: number; oy: number; movio: boolean } | null>(null);
  const dragPanelRef = useRef<{
    px: number; py: number; ox: number; oy: number; ancho: number; alto: number; movio: boolean;
  } | null>(null);
  const pulsoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const primerRenderRef = useRef(true);
  // v4.4.5 (T402): dedup de ding/escritorio — message:new y notify llegan por
  // el mismo mensaje con milisegundos de diferencia.
  const ultimoAvisoRef = useRef(0);

  // ----- Notificaciones: sonido + escritorio (v4.4.5, RF-109) -----
  useEffect(() => {
    // Lectura diferida al primer frame: hidratación sin mismatch y sin
    // setState síncrono en el cuerpo del efecto (react-hooks/set-state-in-effect).
    const raf = requestAnimationFrame(() => {
      setDeskPerm(desktopPermission());
      setSoundOn(chatSoundEnabled());
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  /** Ding + Notification de escritorio con dedup compartido entre eventos. */
  const avisarMensaje = useCallback((autor: string | null, cuerpo: string, canal: string, tag?: string) => {
    const ahora = Date.now();
    if (ahora - ultimoAvisoRef.current < DEDUP_AVISO_MS) return;
    ultimoAvisoRef.current = ahora;
    playChatDing();
    notifyDesktopMessage({ author: autor, body: cuerpo, channelName: canal, tag });
  }, []);

  const pedirPermisoEscritorio = useCallback(async () => {
    const res = await requestDesktopPermission();
    setDeskPerm(res);
  }, []);

  const alternarSonido = useCallback(() => {
    setSoundOn(setChatSoundEnabled(!chatSoundEnabled()));
  }, []);

  const sesionId = session?.id ?? null;
  const totalNoLeidos = useMemo(() => canales.reduce((acc, c) => acc + (c.unreadCount ?? 0), 0), [canales]);
  const canalSel = useMemo(() => canales.find((c) => c.id === channelId) ?? null, [canales, channelId]);

  // ----- Carga de canales (badge + lista) -----
  const cargarCanales = useCallback(async () => {
    if (!sesionIdRef.current) return;
    const seq = ++fetchSeqRef.current;
    setCargandoCanales(true);
    try {
      const res = await apiGet<{ data: ChatChannel[] }>("/api/chat/channels");
      if (seq !== fetchSeqRef.current) return; // llegó una respuesta más reciente
      setCanales(res.data ?? []);
      setErrorCanales(null);
    } catch (e) {
      if (seq === fetchSeqRef.current) {
        setErrorCanales(e instanceof Error ? e.message : "No se pudieron cargar las conversaciones");
      }
    } finally {
      if (seq === fetchSeqRef.current) setCargandoCanales(false);
    }
  }, []);

  // ----- Pulso de la burbuja (mensaje nuevo con el widget colapsado) -----
  const dispararPulso = useCallback(() => {
    if (pulsoTimerRef.current) clearTimeout(pulsoTimerRef.current);
    setPulso(true);
    pulsoTimerRef.current = setTimeout(() => setPulso(false), 1000);
  }, []);

  // ----- Callbacks del hilo -----
  /** El hilo marcó leído el canal → limpia su badge local. */
  const manejarLeido = useCallback((idCanal: string) => {
    setCanales((prev) => prev.map((c) => (c.id === idCanal ? { ...c, unreadCount: 0 } : c)));
  }, []);

  /** Mensaje confirmado/entrante del hilo → actualiza preview y orden de la lista. */
  const manejarMensajeHilo = useCallback((m: ChatMessage) => {
    if (!m) return;
    setCanales((prev) => {
      const idx = prev.findIndex((c) => c.id === m.channelId);
      if (idx === -1) return prev;
      const canal = prev[idx]!;
      const actualizado: ChatChannel = {
        ...canal,
        lastMessageAt: m.createdAt,
        lastMessage: {
          body: m.deleted ? "" : m.body,
          authorName: m.author?.name ?? "(usuario eliminado)",
          createdAt: m.createdAt,
          deleted: m.deleted,
        },
      };
      const data = [...prev];
      data.splice(idx, 1);
      data.unshift(actualizado);
      return data;
    });
  }, []);

  // ----- Refs sincronizados (evitan re-suscripciones) -----
  useEffect(() => {
    sesionIdRef.current = sesionId;
  }, [sesionId]);
  useEffect(() => {
    expandidoRef.current = expandido;
  }, [expandido]);
  useEffect(() => {
    canalAbiertoRef.current = channelId;
  }, [channelId]);

  // ----- Persistencia del estado -----
  useEffect(() => {
    escribirLS(LS_EXPANDIDO, expandido ? "1" : "0");
  }, [expandido]);
  useEffect(() => {
    escribirLS(LS_CANAL, channelId ?? "");
  }, [channelId]);

  // Carga inicial + refresco al expandir y al colapsar (recalcula no leídos).
  useEffect(() => {
    if (!sesionId) return;
    void cargarCanales();
  }, [sesionId, expandido, cargarCanales]);

  // Notificaciones del chat (CustomEvent de use-chat) → badge + pulso +
  // ding/escritorio (v4.4.5, T402 — el notify llega por mensajes ajenos).
  useEffect(() => {
    const alNotificar = (e: Event) => {
      const n = (e as CustomEvent<ChatNotifyPayload>).detail;
      if (!expandidoRef.current) dispararPulso();
      // Sonido + escritorio solo para mensajes de otros con el panel cerrado o
      // en otro canal (el link trae "chat:{channelId}", contrato del servicio).
      const canalId = n?.link?.startsWith("chat:") ? n.link.slice(5) : null;
      const visibleAqui = expandidoRef.current && canalId === canalAbiertoRef.current;
      if (n && !visibleAqui) {
        const nombre = n.title.startsWith("Chat: ") ? n.title.slice(6) : n.title;
        const cuerpo = (n.body ?? "").length > 100 ? `${n.body!.slice(0, 97)}…` : (n.body ?? "Adjunto");
        avisarMensaje(null, cuerpo || "Adjunto", nombre || "Chat del equipo", canalId ?? undefined);
      }
      const ahora = Date.now();
      if (ahora - ultimoFetchRef.current < REFRESCO_NOTIFY_MS) return;
      ultimoFetchRef.current = ahora;
      void cargarCanales();
    };
    window.addEventListener(CHAT_NOTIFY_EVENT, alNotificar);
    return () => window.removeEventListener(CHAT_NOTIFY_EVENT, alNotificar);
  }, [cargarCanales, dispararPulso, avisarMensaje]);

  // Mensajes en vivo: badge de la lista + pulso si el widget está colapsado +
  // ding/escritorio cuando el mensaje es de otro y no lo estoy viendo (T402).
  useEffect(() => {
    if (!socket) return;
    const alNuevo = (m: ChatMessage) => {
      if (!m) return;
      const mio = m.author?.id === sesionIdRef.current;
      const abierto = expandidoRef.current && m.channelId === canalAbiertoRef.current;
      if (!expandidoRef.current && !mio) dispararPulso();
      if (!mio && !abierto) {
        const cuerpo = m.deleted ? "Mensaje eliminado" : m.body || "Adjunto";
        avisarMensaje(m.author?.name ?? null, cuerpo, "Chat del equipo", m.channelId);
      }
      setCanales((prev) => {
        const idx = prev.findIndex((c) => c.id === m.channelId);
        if (idx === -1) return prev; // canal nuevo: lo traerá el próximo refresco
        const canal = prev[idx]!;
        const actualizado: ChatChannel = {
          ...canal,
          lastMessageAt: m.createdAt,
          unreadCount: abierto || mio ? canal.unreadCount : canal.unreadCount + 1,
          lastMessage: {
            body: m.deleted ? "" : m.body,
            authorName: m.author?.name ?? "(usuario eliminado)",
            createdAt: m.createdAt,
            deleted: m.deleted,
          },
        };
        const data = [...prev];
        data.splice(idx, 1);
        data.unshift(actualizado);
        return data;
      });
    };
    socket.on("message:new", alNuevo);
    return () => {
      socket.off("message:new", alNuevo);
    };
  }, [socket, dispararPulso, avisarMensaje]);

  // Esc minimiza el panel (accesibilidad por teclado).
  useEffect(() => {
    if (!expandido) return;
    const alTecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpandido(false);
    };
    window.addEventListener("keydown", alTecla);
    return () => window.removeEventListener("keydown", alTecla);
  }, [expandido]);

  // Foco: al expandir entra al panel; al colapsar vuelve a la burbuja.
  // (se omite en el primer render para no robar el foco al recargar la página)
  useEffect(() => {
    if (primerRenderRef.current) {
      primerRenderRef.current = false;
      return;
    }
    if (expandido) panelRef.current?.focus();
    else fabRef.current?.focus();
  }, [expandido]);

  // Posición inicial + re-clamp al redimensionar (la burbuja nunca queda fuera).
  useEffect(() => {
    safeBottomRef.current = medirSafeAreaInferior();
    setPosFab((prev) => {
      const base = prev ?? {
        x: window.innerWidth - TAM_FAB - MARGEN_DEFECTO,
        y: window.innerHeight - TAM_FAB - MARGEN_DEFECTO - safeBottomRef.current,
      };
      return clampPos(base.x, base.y, TAM_FAB, TAM_FAB, safeBottomRef.current);
    });
    setPosPanel((prev) =>
      prev
        ? clampPos(prev.x, prev.y, ANCHO_PANEL, Math.min(ALTO_PANEL, window.innerHeight - 112), safeBottomRef.current)
        : prev
    );
    const alRedimensionar = () => {
      safeBottomRef.current = medirSafeAreaInferior();
      setPosFab((p) => (p ? clampPos(p.x, p.y, TAM_FAB, TAM_FAB, safeBottomRef.current) : p));
      setPosPanel((p) => {
        if (!p) return p;
        const rect = panelRef.current?.getBoundingClientRect();
        return clampPos(
          p.x,
          p.y,
          rect?.width ?? ANCHO_PANEL,
          rect?.height ?? Math.min(ALTO_PANEL, window.innerHeight - 112),
          safeBottomRef.current
        );
      });
    };
    window.addEventListener("resize", alRedimensionar);
    return () => window.removeEventListener("resize", alRedimensionar);
  }, []);

  // Canal persistido que ya no existe (me sacaron) → volver a la lista.
  useEffect(() => {
    if (!channelId || cargandoCanales || errorCanales) return;
    if (!canales.some((c) => c.id === channelId)) setChannelId(null);
  }, [channelId, canales, cargandoCanales, errorCanales]);

  // Limpieza del temporizador de pulso.
  useEffect(
    () => () => {
      if (pulsoTimerRef.current) clearTimeout(pulsoTimerRef.current);
    },
    []
  );

  // ----- Arrastre de la burbuja (clic vs arrastre: umbral de 5 px) -----
  function enFabPointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const base = posFab;
    if (!base) return;
    dragFabRef.current = { px: e.clientX, py: e.clientY, ox: base.x, oy: base.y, movio: false };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // captura no disponible: el arrastre sigue con move/up sobre el botón
    }
  }

  function enFabPointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    const d = dragFabRef.current;
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.movio && Math.hypot(dx, dy) < UMBRAL_ARRASTRE) return;
    d.movio = true;
    setArrastrandoFab(true);
    setPosFab(clampPos(d.ox + dx, d.oy + dy, TAM_FAB, TAM_FAB, safeBottomRef.current));
  }

  function enFabPointerUp(e: React.PointerEvent<HTMLButtonElement>) {
    const d = dragFabRef.current;
    dragFabRef.current = null;
    setArrastrandoFab(false);
    if (!d) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // nada que liberar
    }
    if (d.movio) {
      arrastroFabRef.current = true; // el click posterior no debe expandir
      const final = clampPos(
        d.ox + (e.clientX - d.px),
        d.oy + (e.clientY - d.py),
        TAM_FAB,
        TAM_FAB,
        safeBottomRef.current
      );
      setPosFab(final);
      escribirLS(LS_POS_FAB, JSON.stringify(final));
    }
  }

  function enFabClick() {
    if (arrastroFabRef.current) {
      arrastroFabRef.current = false;
      return;
    }
    setExpandido((v) => !v);
  }

  // ----- Arrastre del panel por la cabecera (solo escritorio) -----
  function enCabeceraPointerDown(e: React.PointerEvent<HTMLElement>) {
    if (!esEscritorio) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (esInteractivo(e.target)) return; // botones de la cabecera no arrastran
    const rect = panelRef.current?.getBoundingClientRect();
    const base = posPanel ?? { x: rect?.left ?? 0, y: rect?.top ?? 0 };
    dragPanelRef.current = {
      px: e.clientX,
      py: e.clientY,
      ox: base.x,
      oy: base.y,
      ancho: rect?.width ?? ANCHO_PANEL,
      alto: rect?.height ?? ALTO_PANEL,
      movio: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // nada
    }
  }

  function enCabeceraPointerMove(e: React.PointerEvent<HTMLElement>) {
    const d = dragPanelRef.current;
    if (!d) return;
    const dx = e.clientX - d.px;
    const dy = e.clientY - d.py;
    if (!d.movio && Math.hypot(dx, dy) < UMBRAL_ARRASTRE) return;
    d.movio = true;
    setArrastrandoPanel(true);
    setPosPanel(clampPos(d.ox + dx, d.oy + dy, d.ancho, d.alto, safeBottomRef.current));
  }

  function enCabeceraPointerUp(e: React.PointerEvent<HTMLElement>) {
    const d = dragPanelRef.current;
    dragPanelRef.current = null;
    setArrastrandoPanel(false);
    if (!d) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // nada
    }
    if (d.movio) {
      const final = clampPos(
        d.ox + (e.clientX - d.px),
        d.oy + (e.clientY - d.py),
        d.ancho,
        d.alto,
        safeBottomRef.current
      );
      setPosPanel(final);
      escribirLS(LS_POS_PANEL, JSON.stringify(final));
    }
  }

  // ----- Guardas (el widget es del personal TI; el portal tiene el suyo) -----
  if (authLoading) return null;
  if (!session || session.role === "solicitante") return null;

  // ----- Cabeceras y lista (a partir de aquí session está garantizado) -----

  const usarPosPanel = esEscritorio && !!posPanel;
  const manejadoresDragCabecera = esEscritorio
    ? {
        onPointerDown: enCabeceraPointerDown,
        onPointerMove: enCabeceraPointerMove,
        onPointerUp: enCabeceraPointerUp,
        onPointerCancel: enCabeceraPointerUp,
      }
    : {};
  const clasesCabecera = cn(
    "flex items-center gap-1.5 border-b bg-card/95 px-2 py-2 sm:px-2.5",
    "sm:cursor-grab sm:active:cursor-grabbing",
    arrastrandoPanel && "select-none"
  );

  // Chip del módulo activo (se re-anima al cambiar de vista).
  const chipContexto = (
    <motion.span
      key={currentViewId}
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.25 }}
      title={`Módulo activo: ${currentViewLabel}`}
      className="flex min-w-0 shrink-0 items-center gap-1 rounded-full border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:text-[11px]"
    >
      <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="max-w-20 truncate sm:max-w-24">{currentViewLabel}</span>
    </motion.span>
  );

  const botonMinimizar = (
    <Button
      variant="ghost"
      size="icon"
      className="size-9 shrink-0"
      onClick={() => setExpandido(false)}
      aria-label="Minimizar el chat"
      title="Minimizar (Esc)"
    >
      <Minimize2 className="h-4 w-4" aria-hidden="true" />
    </Button>
  );

  // v4.4.5 (T402): sonido on/off + campana que pide el permiso de notificaciones
  // del navegador con gesto explícito (pedirlo al cargar la página lo bloquea).
  const botonesNotificacion = (
    <>
      <Button
        variant="ghost"
        size="icon"
        className={cn("size-9 shrink-0", !soundOn && "text-muted-foreground/50")}
        onClick={alternarSonido}
        aria-label={soundOn ? "Silenciar el sonido del chat" : "Activar el sonido del chat"}
        aria-pressed={soundOn}
        title={soundOn ? "Sonido activado" : "Sonido silenciado"}
      >
        {soundOn ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
      </Button>
      {deskPerm !== "unsupported" && (
        <Button
          variant="ghost"
          size="icon"
          className={cn("size-9 shrink-0", deskPerm === "granted" && "text-emerald-600 dark:text-emerald-400")}
          onClick={() => void pedirPermisoEscritorio()}
          aria-label={
            deskPerm === "granted"
              ? "Notificaciones del navegador activadas"
              : deskPerm === "denied"
                ? "Notificaciones bloqueadas por el navegador"
                : "Permitir notificaciones del navegador"
          }
          title={
            deskPerm === "granted"
              ? "Notificaciones del navegador activadas"
              : deskPerm === "denied"
                ? "Bloqueadas: permítelas desde el candado de la barra de direcciones"
                : "Avisar aunque estés en otra pestaña"
          }
        >
          {deskPerm === "granted" ? (
            <Bell className="h-4 w-4" aria-hidden="true" />
          ) : deskPerm === "denied" ? (
            <BellOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <BellRing className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      )}
    </>
  );

  const cabeceraLista = (
    <header
      className={clasesCabecera}
      style={{ touchAction: esEscritorio ? "none" : undefined }}
      {...manejadoresDragCabecera}
    >
      <GripVertical className="hidden h-4 w-4 shrink-0 text-muted-foreground/40 sm:block" aria-hidden="true" />
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--brand)] text-white dark:bg-[var(--brand-bright)]"
      >
        <MessagesSquare className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">Chat del equipo</p>
        <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn("h-1.5 w-1.5 shrink-0 rounded-full", connected ? "bg-emerald-500" : "bg-muted-foreground")}
          />
          {connected ? "Conectado en tiempo real" : "Conectando…"}
        </p>
      </div>
      {chipContexto}
      {botonesNotificacion}
      {botonMinimizar}
    </header>
  );

  const cabeceraHilo = canalSel ? (
    <header
      className={clasesCabecera}
      style={{ touchAction: esEscritorio ? "none" : undefined }}
      {...manejadoresDragCabecera}
    >
      <Button
        variant="ghost"
        size="icon"
        className="size-9 shrink-0"
        onClick={() => setChannelId(null)}
        aria-label="Volver a la lista de conversaciones"
        title="Volver a la lista"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      </Button>
      <GripVertical className="hidden h-4 w-4 shrink-0 text-muted-foreground/40 sm:block" aria-hidden="true" />
      {(() => {
        const Icono = iconoCanal(canalSel);
        return <Icono className="h-4.5 w-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
      })()}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{canalSel.name}</p>
        <p className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
          <span
            aria-hidden="true"
            className={cn("h-1.5 w-1.5 shrink-0 rounded-full", connected ? "bg-emerald-500" : "bg-muted-foreground")}
          />
          {subtituloCanal(canalSel, connected, sesionId)}
        </p>
      </div>
      {chipContexto}
      {botonMinimizar}
    </header>
  ) : null;

  const cuerpoLista =
    cargandoCanales && canales.length === 0 ? (
      <div className="space-y-2 p-3" aria-busy="true">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-lg" />
        ))}
      </div>
    ) : errorCanales ? (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <p className="text-sm font-medium text-destructive">{errorCanales}</p>
        <Button variant="outline" size="sm" onClick={() => void cargarCanales()}>
          Reintentar
        </Button>
      </div>
    ) : canales.length === 0 ? (
      <div className="flex flex-col items-center gap-2 p-6 text-center">
        <MessagesSquare className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm font-medium">Sin conversaciones</p>
        <p className="text-xs text-muted-foreground">
          Inicia una desde el módulo Chat del menú lateral y la verás aquí.
        </p>
      </div>
    ) : (
      canales.map((c) => {
        const Icono = iconoCanal(c);
        const enLinea =
          c.kind === "directo" && c.members.some((m) => m.id !== sesionId && onlineUsers.has(m.id));
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => setChannelId(c.id)}
            aria-current={c.id === channelId ? "true" : undefined}
            className={cn(
              "flex w-full items-start gap-2.5 border-b px-3 py-2.5 text-left transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              c.id === channelId ? "bg-accent" : "hover:bg-accent/60"
            )}
          >
            <span className="relative mt-0.5 shrink-0" aria-hidden="true">
              <Icono className="h-4 w-4 text-muted-foreground" />
              {enLinea && <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold">{c.name}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                  {timeAgo(c.lastMessageAt ?? c.createdAt)}
                </span>
              </span>
              <span className="mt-0.5 flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-xs text-muted-foreground">{previewCanal(c)}</span>
                {c.unreadCount > 0 && (
                  <span
                    aria-label={`${c.unreadCount} mensajes sin leer`}
                    className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold leading-none text-primary-foreground"
                  >
                    {c.unreadCount > 99 ? "99+" : c.unreadCount}
                  </span>
                )}
              </span>
            </span>
          </button>
        );
      })
    );

  return (
    <>
      {/* Panel expandido: móvil = hoja inferior casi completa; escritorio = tarjeta
          flotante (anclada abajo-derecha o en la posición arrastrada persistida). */}
      <AnimatePresence>
        {expandido && (
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-label="Chat interno del equipo"
            tabIndex={-1}
            initial={{ opacity: 0, y: 28, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 28, scale: 0.97 }}
            transition={{
              type: "spring",
              stiffness: 380,
              damping: 32,
              opacity: { duration: 0.18 },
            }}
            className={cn(
              "fixed inset-x-3 bottom-3 top-16 z-50 flex flex-col overflow-hidden rounded-2xl border bg-card shadow-2xl outline-none",
              "pb-[env(safe-area-inset-bottom)]",
              "sm:inset-auto sm:h-[520px] sm:max-h-[calc(100dvh-7rem)] sm:w-[380px] sm:pb-0",
              !usarPosPanel && "sm:bottom-20 sm:right-5",
              arrastrandoPanel && "select-none ring-2 ring-ring/30"
            )}
            style={usarPosPanel && posPanel ? { left: posPanel.x, top: posPanel.y } : undefined}
          >
            {canalSel ? (
              <ChatThread
                key={canalSel.id}
                channel={canalSel}
                socket={socket}
                connected={connected}
                currentUserId={session.id}
                currentUserName={session.name}
                connectionError={error}
                onReconnect={reconnect}
                onRead={manejarLeido}
                onMessage={manejarMensajeHilo}
                contextLabel={currentViewLabel}
                header={cabeceraHilo}
              />
            ) : (
              <>
                {cabeceraLista}
                <div className="min-h-0 flex-1 overflow-y-auto" aria-label="Lista de conversaciones">
                  {cuerpoLista}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Burbuja flotante (FAB): clic = expandir/colapsar · arrastre = mover.
          v4.4.5 (T404): esmeralda + MessageCircle + etiqueta «Chat» — el usuario
          reportó que la burbuja "se pierde" y no se sabía qué era. El verde la
          distingue del azul corporativo (patrón universal de chat) y la etiqueta
          elimina toda ambigüedad. La etiqueta va ARRIBA (chips con el badge). */}
      {posFab && (
        <motion.button
          ref={fabRef}
          type="button"
          aria-expanded={expandido}
          aria-label={
            expandido
              ? "Minimizar el chat del equipo"
              : `Abrir el chat del equipo${totalNoLeidos > 0 ? ` (${totalNoLeidos} sin leer)` : ""}`
          }
          title="Chat del equipo — clic para abrir, arrastra para mover"
          style={{ left: posFab.x, top: posFab.y, touchAction: "none" }}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={pulso ? { scale: [1, 1.18, 1, 1.12, 1], opacity: 1 } : { scale: 1, opacity: 1 }}
          transition={{ scale: { duration: 0.9, ease: "easeOut" }, opacity: { duration: 0.2 } }}
          whileHover={{ scale: 1.06, transition: { duration: 0.15 } }}
          whileTap={{ scale: 0.94, transition: { duration: 0.1 } }}
          onPointerDown={enFabPointerDown}
          onPointerMove={enFabPointerMove}
          onPointerUp={enFabPointerUp}
          onPointerCancel={enFabPointerUp}
          onClick={enFabClick}
          className={cn(
            "fixed z-50 flex h-14 w-14 cursor-grab items-center justify-center rounded-full",
            "bg-gradient-to-br from-emerald-500 to-emerald-700 text-white",
            "shadow-lg shadow-emerald-700/40 ring-2 ring-white/60 dark:ring-white/20",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:cursor-grabbing",
            arrastrandoFab && "ring-2 ring-ring/50"
          )}
        >
          {expandido ? (
            <X className="h-6 w-6" aria-hidden="true" />
          ) : (
            <MessageCircle className="h-7 w-7" aria-hidden="true" />
          )}
          {/* Etiqueta «Chat» (T404): arriba para no chocar con el margen seguro
              inferior del clamp; pointer-events-none para no interferir el arrastre. */}
          {!expandido && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-zinc-900/85 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white shadow dark:bg-zinc-100/95 dark:text-zinc-900"
            >
              Chat
            </span>
          )}
          {!expandido && totalNoLeidos > 0 && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[11px] font-bold leading-none text-destructive-foreground ring-2 ring-background"
            >
              {totalNoLeidos > 99 ? "99+" : totalNoLeidos}
            </span>
          )}
        </motion.button>
      )}
    </>
  );
}
