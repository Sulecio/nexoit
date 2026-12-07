"use client";
/**
 * Nexo TI — Notificaciones del chat: sonido + escritorio (v4.4.5, RF-109/T402)
 *
 * El usuario reportó: "el chat en las notificaciones no hace ningún sonido" y
 * pidió notificaciones a nivel navegador "por si tienen abierto el sistema de
 * tickets pero tal vez no están viendo la pestaña".
 *
 *  · SONIDO: "ding" sintetizado con Web Audio API (dos senos B5→E6, ~0,35 s).
 *    Sin archivos de audio externos — funciona offline y no añade assets. La
 *    política de autoplay exige un gesto del usuario ANTES de poder sonar:
 *    el AudioContext se crea perezosamente y, si nace "suspended", se engancha
 *    un listener único (pointerdown/keydown) que lo reanuda al primer clic o
 *    tecla — en la práctica el usuario siempre ha interactuado (login, clicks)
 *    antes de que llegue el primer mensaje.
 *    Preferencia "nexoti-chat-sound" en localStorage ("1" activado por defecto).
 *
 *  · ESCRITORIO: Notification API del navegador SOLO cuando (a) el permiso fue
 *    concedido mediante el botón explícito del panel del chat (nunca se pide al
 *    cargar la página — los navegadores lo bloquean y molesta), (b) la pestaña
 *    está OCULTA (document.hidden — si la está viendo, el toast in-app basta)
 *    y (c) el entorno la soporta. `silent:true` porque el ding ya suena por
 *    nuestra cuenta; `tag` por canal para que el SO agrupe ráfagas.
 *
 * Todo degrada en silencio: sin AudioContext, sin permiso, sin Notification
 * (iframes restrictivos, navegadores viejos) → no rompe nada.
 */

// ==================== Sonido (Web Audio) ====================

const SOUND_PREF_KEY = "nexoti-chat-sound";

let audioCtx: AudioContext | null = null;
let resumeHooked = false;

function ensureAudioCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx) {
    try {
      audioCtx = new AC();
    } catch {
      return null;
    }
  }
  // Política de autoplay: nace "suspended" hasta el primer gesto del usuario.
  if (audioCtx.state === "suspended" && !resumeHooked) {
    resumeHooked = true;
    const resume = () => {
      void audioCtx?.resume().catch(() => {
        /* se reintentará en el próximo play */
      });
    };
    window.addEventListener("pointerdown", resume, { once: true });
    window.addEventListener("keydown", resume, { once: true });
  }
  return audioCtx;
}

/** Preferencia de sonido del usuario (localStorage, "1" por defecto). */
export function chatSoundEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SOUND_PREF_KEY) !== "0";
  } catch {
    return true; // localStorage bloqueado → default on, sin persistir
  }
}

/** Alterna la preferencia de sonido y devuelve el nuevo estado. */
export function setChatSoundEnabled(on: boolean): boolean {
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, on ? "1" : "0");
  } catch {
    /* sin persistencia, solo el estado en memoria de esta sesión */
  }
  return on;
}

/** Ding corto y discreto (B5 987,77 Hz → E6 1318,51 Hz). */
export function playChatDing(): void {
  if (!chatSoundEnabled()) return;
  const ctx = ensureAudioCtx();
  if (!ctx || ctx.state !== "running") return; // aún sin gesto: silencio seguro
  try {
    const t0 = ctx.currentTime;
    const notas = [
      { f: 987.77, at: 0, dur: 0.12 }, // B5
      { f: 1318.51, at: 0.09, dur: 0.24 }, // E6
    ];
    for (const n of notas) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = n.f;
      const t = t0 + n.at;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + n.dur + 0.05);
    }
  } catch {
    /* audio no disponible: nada que hacer */
  }
}

// ==================== Notificaciones de escritorio ====================

export type DesktopPerm = "unsupported" | "default" | "granted" | "denied";

/** Estado del permiso de notificaciones del navegador. */
export function desktopPermission(): DesktopPerm {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission as DesktopPerm;
}

/**
 * Pide el permiso de notificaciones. Debe llamarse SIEMPRE desde un gesto
 * explícito del usuario (click en la campana del panel del chat) — pedirlo al
 * cargar la página lo bloquea o deniega automáticamente.
 */
export async function requestDesktopPermission(): Promise<DesktopPerm> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission as DesktopPerm;
  try {
    return (await Notification.requestPermission()) as DesktopPerm;
  } catch {
    return "denied";
  }
}

/**
 * Notificación de escritorio para un mensaje nuevo del chat. Condiciones:
 * permiso concedido + pestaña oculta (si la está viendo, el toast basta).
 * Coalescing por canal con `tag` y focus de la ventana al hacer clic.
 */
export function notifyDesktopMessage(opts: {
  author: string | null;
  body: string;
  channelName: string;
  tag?: string;
}): void {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  if (!document.hidden) return; // pestaña visible → toast in-app suficiente
  try {
    const n = new Notification(opts.author ? `${opts.author} · ${opts.channelName}` : `Chat · ${opts.channelName}`, {
      body: opts.body.length > 120 ? `${opts.body.slice(0, 117)}…` : opts.body,
      icon: "/nexoti-logo.png",
      tag: opts.tag ? `nexoti-chat-${opts.tag}` : undefined, // agrupa por canal
      silent: true, // el ding de Web Audio ya sonó
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* algunos entornos requieren ServiceWorkerRegistration.showNotification */
  }
}
