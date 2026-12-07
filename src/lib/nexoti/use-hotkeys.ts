"use client";
// Nexo TI — Atajos de teclado globales (v4.5.0, RF-119)
//
// Dos piezas que se complementan:
//  1) useViewHotkeys: la vista ACTIVA registra sus atajos (j/k/r/1..5/Enter…)
//     en una variable de módulo; el listener global los consulta en cada
//     pulsación. Sin estado de React: registrar no provoca re-render.
//  2) useAppHotkeys: instala UN único listener de window (en el AppShell)
//     que resuelve, por orden: la secuencia de navegación "g"+tecla, la hoja
//     de atajos "?" y los atajos de la vista activa.
//
// Los atajos son ACELERADORES: nunca sustituyen la vía de ratón/táctil —
// solo añaden una capa de teclado para el trabajo continuo en la cola.

import { useEffect, useRef, useState } from "react";

/** Atajo registrado por la vista activa (T608 registra j/k/r/etc.). */
export interface ViewHotkey {
  key: string;          // tecla simple: "j", "k", "r", "1".."5", "Enter", "Escape"
  label: string;        // nombre corto: "Siguiente ticket"
  description: string;  // qué hace: "Baja el resaltado de fila en la lista"
  handler: () => void;  // acción (sin evento — el hook ya validó contexto)
}

/** Ventana máxima entre la "g" y la tecla de navegación (ms). */
const G_SEQUENCE_TIMEOUT_MS = 800;

/** Focos que significan "el usuario está escribiendo": no se interceptan. */
const TYPING_SELECTOR =
  "input, textarea, select, [contenteditable='true'], [role='textbox']";

/** Atajos de navegación g+tecla (para la hoja y el listener). */
export const NAV_SHORTCUTS: ReadonlyArray<{ key: string; view: string; label: string }> = [
  { key: "d", view: "dashboard", label: "Panel" },
  { key: "t", view: "tickets", label: "Mesa de servicio" },
  { key: "c", view: "chat", label: "Chat" },
  { key: "e", view: "issues", label: "Incidencias" },
  { key: "p", view: "projects", label: "Proyectos" },
  { key: "a", view: "assets", label: "Activos" },
  // (v5.1, RF-194..199) g+n → Inventario vivo (panel, cola de fusión, agentes);
  // «n» queda libre en el mapa y no colisiona con ningún atajo existente.
  { key: "n", view: "inventory", label: "Inventario" },
  { key: "i", view: "infrastructure", label: "Infraestructura" },
  { key: "s", view: "suppliers", label: "Proveedores" },
  { key: "k", view: "kb", label: "Base de conocimiento" },
  { key: "o", view: "orgs", label: "Organizaciones" },
  { key: "r", view: "reports", label: "Reportes" },
  // (v4.5.1, RF-128) g+h → Centro de ayuda (transversal a todos los roles;
  // el guard de AppShell respeta la matriz VIEW_ROLES como el resto).
  { key: "h", view: "help", label: "Ayuda" },
];

// ---- Registro de la vista activa (variable de módulo, sin estado) ----

/** Atajos de la vista montada actualmente ([] mientras ninguna registra). */
let registeredViewHotkeys: ViewHotkey[] = [];

/**
 * Registra los atajos de la vista ACTIVA. Limpia al desmontar/cambiar.
 * Los consumers pasan arrays memoizados: la dependencia [hotkeys] evita
 * re-registrar en cada render (solo cuando cambia la identidad del array,
 * p. ej. porque un handler se recreó con estado nuevo).
 */
export function useViewHotkeys(hotkeys: ViewHotkey[]): void {
  useEffect(() => {
    registeredViewHotkeys = hotkeys;
    return () => {
      // Solo se limpia si este sigue siendo el registro vigente: en un cambio
      // de vista el cleanup de la saliente corre antes que el alta de la
      // entrante, pero por si algún día se solapan, que no se pisen.
      if (registeredViewHotkeys === hotkeys) registeredViewHotkeys = [];
    };
  }, [hotkeys]);
}

/** Snapshot de los atajos de vista registrados (para la hoja). Copia defensiva. */
export function getViewHotkeySnapshot(): ViewHotkey[] {
  return registeredViewHotkeys.slice();
}

/** Coincidencia de tecla: letras case-insensitive; "Enter"/"Escape" exactos. */
function matchesHotkey(hotkey: ViewHotkey, e: KeyboardEvent): boolean {
  return hotkey.key.length === 1
    ? hotkey.key.toLowerCase() === e.key.toLowerCase()
    : hotkey.key === e.key;
}

/**
 * Instala el listener global (una sola vez, en AppShell). Devuelve el control
 * de la hoja de atajos (se abre con "?" o con el botón "Atajos" del sidebar).
 */
export function useAppHotkeys(opts: {
  onNavigate: (view: string) => void;
  enabled?: boolean;
}): {
  sheetOpen: boolean;
  setSheetOpen: (v: boolean) => void;
} {
  const [sheetOpen, setSheetOpen] = useState(false);

  // Ref siempre fresco: el listener se instala UNA sola vez (deps []) y en
  // cada pulsación lee onNavigate/enabled de aquí — así un cambio de sesión
  // o de callback no recarga el listener ni pierde la secuencia "g" en curso.
  const optsRef = useRef(opts);
  useEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    // Estado de la secuencia "g"+tecla, en la clausura del propio listener.
    let gActive = false;
    let gAt = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      // 1. Ctrl/Cmd/Alt: atajos del navegador o del SO — nunca se interceptan.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      // 2. Si el foco está escribiendo se ignora todo, EXCEPTO Escape (para
      //    cerrar diálogos o salir del detalle incluso desde un campo).
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.(TYPING_SELECTOR);
      if (typing && e.key !== "Escape") return;

      const key = e.key.toLowerCase();

      // 3. Secuencia "g" armada: esta es la segunda tecla. Si coincide con un
      //    atajo de navegación (y no está deshabilitado) se navega; cualquier
      //    otra tecla —o caducada la ventana de 800 ms— cancela la secuencia
      //    y la tecla sigue su curso normal (incluida "?", que cae al paso 4).
      if (gActive) {
        gActive = false;
        const nav =
          Date.now() - gAt < G_SEQUENCE_TIMEOUT_MS
            ? NAV_SHORTCUTS.find((n) => n.key === key)
            : undefined;
        if (nav) {
          if (optsRef.current.enabled !== false) {
            // Si la hoja estaba abierta, se retira al navegar con g+tecla.
            setSheetOpen(false);
            optsRef.current.onNavigate(nav.view);
          }
          return;
        }
      }

      // 4. "?" alterna la hoja de atajos.
      if (e.key === "?") {
        setSheetOpen((v) => !v);
        return;
      }

      // 5. "g" arma la secuencia de navegación (sin preventDefault: si la
      //    secuencia falla, "g" conserva su comportamiento normal).
      if (key === "g") {
        gActive = true;
        gAt = Date.now();
        return;
      }

      // 6. Atajos de la vista activa: solo la PRIMERA coincidencia dispara.
      const match = getViewHotkeySnapshot().find((h) => matchesHotkey(h, e));
      if (match) {
        e.preventDefault();
        match.handler();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return { sheetOpen, setSheetOpen };
}
