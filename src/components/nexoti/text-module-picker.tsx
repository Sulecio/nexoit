"use client";
// Nexo TI — picker de módulos de texto «::» · v4.5.0 (RF-123)
// Trigger pegado al textarea: al teclear «::keyword» antes del caret se abre un
// menú listbox filtrable; Enter/Tab/clic inserta el cuerpo reemplazando el
// token. Reutilizable en el compositor del ticket y del chat (mismo hook).
//
// El hook NO guarda el texto en estado de React (evita re-renders por tecla):
// solo open/filter/activeIndex viajan por useState; el texto, el caret y la
// posición del token viven en refs actualizadas por detect().
import { useCallback, useEffect, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";
import type { TextModule } from "@/lib/nexoti/types";

export interface TextModuleTriggerState {
  open: boolean;
  filter: string;
}

/** Token «::» inmediatamente antes del caret (vacío = lista completa). */
const TRIGGER_RE = /::([a-zA-Z0-9áéíóúüñ-]*)$/;

/** Normaliza quitando acentos y case para comparación insensible. */
function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Filtrado insensible a acentos/case sobre keyword + título.
 * Exportado para que el hook y el menú compartan exactamente el mismo criterio
 * (y para que MAIN pueda reutilizarlo en el botón «Módulos»).
 */
export function filterModules(modules: TextModule[], filter: string): TextModule[] {
  const q = normalizeText(filter.trim());
  if (!q) return modules;
  return modules.filter(
    (m) => normalizeText(m.keyword).includes(q) || normalizeText(m.title).includes(q)
  );
}

/**
 * Estado del trigger «::» sobre un textarea.
 *
 * Uso (MAIN): onChange → detect(text, selectionStart); onKeyDown → si devuelve
 * true, e.preventDefault() ya se hizo dentro y (Enter/Tab) toca llamar
 * pick(moduloResaltado) y aplicar {text, caret} al textarea + mover el caret.
 */
export function useTextModuleTrigger(opts: { modules: TextModule[] }): {
  /** Estado para decidir si renderizar el menú (y con qué filtro). */
  state: TextModuleTriggerState;
  /** Llamar en cada onChange del textarea (texto completo + caret). */
  detect: (text: string, caret: number) => void;
  /** Devuelve true si consumió la tecla (MAIN no debe procesarla). */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Reemplaza el último «::token» antes del caret por m.body; null si no hay trigger activo. */
  pick: (m: TextModule) => { text: string; caret: number } | null;
  /** Cierra el menú y descarta el match pendiente. */
  close: () => void;
  /** Fila resaltada dentro de la lista filtrada. */
  activeIndex: number;
  /** Extra (adicional al contrato): fija la fila resaltada — cablear a onHover del menú. */
  setActive: (i: number) => void;
} {
  const [state, setState] = useState<TextModuleTriggerState>({ open: false, filter: "" });
  const [activeIndex, setActiveIndex] = useState(0);

  // Espejos en refs para que los handlers tengan identidad estable ([]) y
  // lean siempre el valor vigente sin re-crear closures por render.
  const openRef = useRef(false);
  const filterRef = useRef("");
  const activeRef = useRef(0);
  const modulesRef = useRef(opts.modules);
  // Último texto/caret reportados por detect (pick opera sobre ellos).
  const textRef = useRef("");
  const caretRef = useRef(0);

  useEffect(() => {
    modulesRef.current = opts.modules;
  }, [opts.modules]);

  const applyOpen = useCallback((open: boolean, filter: string) => {
    if (openRef.current === open && filterRef.current === filter) return; // sin re-render
    openRef.current = open;
    filterRef.current = filter;
    setState({ open, filter });
  }, []);

  const applyActive = useCallback((i: number) => {
    if (activeRef.current === i) return;
    activeRef.current = i;
    setActiveIndex(i);
  }, []);

  const close = useCallback(() => {
    openRef.current = false;
    filterRef.current = "";
    activeRef.current = 0;
    setState({ open: false, filter: "" });
    setActiveIndex(0);
  }, []);

  const detect = useCallback(
    (text: string, caret: number) => {
      const safeCaret = Math.min(Math.max(caret, 0), text.length);
      const m = TRIGGER_RE.exec(text.slice(0, safeCaret));
      if (m) {
        textRef.current = text;
        caretRef.current = safeCaret;
        const filterChanged = filterRef.current !== m[1];
        applyOpen(true, m[1]);
        // Al cambiar la consulta la selección vuelve a la primera fila
        // (comportamiento estándar de autocompletado).
        if (filterChanged) applyActive(0);
      } else {
        applyOpen(false, "");
      }
    },
    [applyActive, applyOpen]
  );

  const setActive = useCallback(
    (i: number) => {
      if (i < 0) return;
      const len = filterModules(modulesRef.current, filterRef.current).length;
      applyActive(len === 0 ? 0 : Math.min(i, len - 1));
    },
    [applyActive]
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!openRef.current || e.ctrlKey || e.metaKey || e.altKey) return false;
      const len = filterModules(modulesRef.current, filterRef.current).length;
      switch (e.key) {
        case "ArrowDown":
          if (len === 0) return false;
          e.preventDefault();
          applyActive((activeRef.current + 1) % len); // circular
          return true;
        case "ArrowUp":
          if (len === 0) return false;
          e.preventDefault();
          applyActive((activeRef.current - 1 + len) % len); // circular
          return true;
        case "Enter":
        case "Tab":
          // Con lista vacía la tecla sigue su curso (Enviar debe funcionar).
          if (len === 0) return false;
          e.preventDefault();
          return true; // MAIN hace pick del resaltado
        case "Escape":
          close();
          return true;
        default:
          return false;
      }
    },
    [applyActive, close]
  );

  const pick = useCallback(
    (m: TextModule): { text: string; caret: number } | null => {
      if (!openRef.current) return null;
      const text = textRef.current;
      const caret = caretRef.current;
      // Refdetecta sobre el último texto/caret conocidos: si el token ya no
      // termina en el caret (el texto cambió sin pasar por detect), no hay
      // trigger activo y no se toca nada.
      const match = TRIGGER_RE.exec(text.slice(0, caret));
      if (!match) {
        close();
        return null;
      }
      const start = match.index;
      const end = start + match[0].length;
      const nextText = text.slice(0, start) + m.body + text.slice(end);
      close();
      return { text: nextText, caret: start + m.body.length };
    },
    [close]
  );

  return { state, detect, onKeyDown, pick, close, activeIndex, setActive };
}

/** Vista previa de una línea del cuerpo (blancos colapsados, máx 60 chars). */
function previewBody(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 60)}…` : flat;
}

/**
 * Menú listbox de módulos (RF-123). Renderízalo dentro de un contenedor
 * `relative` junto al textarea: es un div `absolute` SIN offsets — aparece
 * anclado bajo el textarea y el PARENT lo posiciona si necesita otra esquina.
 * Devuelve null cuando el filtro no produce filas.
 */
export function TextModuleMenu(props: {
  modules: TextModule[];
  filter: string;
  activeIndex: number;
  onPick: (m: TextModule) => void;
  onHover?: (i: number) => void;
}): JSX.Element | null {
  const { modules, filter, activeIndex, onPick, onHover } = props;
  const list = filterModules(modules, filter);
  if (list.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="Módulos de texto"
      className="absolute z-40 max-h-60 w-80 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30"
    >
      {list.map((m, i) => (
        <button
          key={m.id}
          id={`nx-text-module-opt-${m.id}`}
          type="button"
          role="option"
          aria-selected={i === activeIndex}
          onClick={() => onPick(m)}
          onMouseEnter={() => onHover?.(i)}
          title={m.title}
          className={cn(
            "flex w-full flex-col gap-0.5 rounded-sm px-2 py-1.5 text-left outline-none transition-colors",
            "hover:bg-accent hover:text-accent-foreground",
            i === activeIndex && "bg-accent text-accent-foreground"
          )}
        >
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 font-mono text-xs text-emerald-600 dark:text-emerald-400">
              ::{m.keyword}
            </span>
            <span className="truncate text-sm font-medium">{m.title}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground">{previewBody(m.body)}</span>
        </button>
      ))}
    </div>
  );
}
