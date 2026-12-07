"use client";

/**
 * Nexo TI — Hoja de atajos de teclado (v4.5.0, RF-119)
 * Diálogo de consulta con tres secciones: general ("?" y la secuencia "g"),
 * navegación completa (g+tecla) y los atajos propios de la vista ACTIVA.
 *
 * La sección "Vista actual" congela el snapshot de useViewHotkeys al abrirse:
 * el contenido del diálogo se monta al abrir (Radix Presence), así que el
 * inicializador de useState captura los atajos vigentes en ese momento y no
 * se re-dibuja con cada pulsación posterior.
 *
 * Se abre con "?" desde cualquier parte de la consola o con el botón
 * "Atajos" del pie del sidebar (la vía de ratón siempre existe).
 */
import { useState } from "react";
import { Keyboard } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  NAV_SHORTCUTS,
  getViewHotkeySnapshot,
  type ViewHotkey,
} from "@/lib/nexoti/use-hotkeys";

/** Estilo compartido de todas las teclas mostradas en la hoja. */
const KBD_CLASS =
  "rounded border bg-muted px-1.5 py-0.5 font-mono text-[11px] font-semibold text-muted-foreground";

/** Tecla estilizada (kbd) con el lenguaje visual de la consola. */
function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className={KBD_CLASS}>{children}</kbd>;
}

/** Fila de la hoja: acción a la izquierda, tecla(s) a la derecha. */
function ShortcutRow({
  keys,
  children,
}: {
  keys: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center justify-between gap-4 rounded-md px-2.5 py-1.5 transition-colors hover:bg-muted/50">
      <span className="min-w-0 truncate text-sm text-muted-foreground">{children}</span>
      <span className="flex shrink-0 items-center gap-1">{keys}</span>
    </li>
  );
}

/**
 * Sección "Vista actual": se monta al abrirse el diálogo y congela ahí el
 * snapshot de los atajos registrados por la vista activa.
 */
function ViewHotkeysSection() {
  const [hotkeys] = useState<ViewHotkey[]>(() => getViewHotkeySnapshot());

  return (
    <section aria-labelledby="sc-vista">
      <h3 id="sc-vista" className="text-sm font-semibold text-foreground">
        Vista actual
      </h3>
      {hotkeys.length === 0 ? (
        <p className="mt-2 rounded-lg border bg-card px-3 py-2.5 text-sm text-muted-foreground">
          Esta vista no tiene atajos propios.
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {hotkeys.map((h, i) => (
            <li
              key={`${h.key}-${i}`}
              className="flex items-start justify-between gap-4 rounded-md px-2.5 py-1.5 transition-colors hover:bg-muted/50"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{h.label}</p>
                <p className="text-xs leading-snug text-muted-foreground">{h.description}</p>
              </div>
              <Kbd>{h.key}</Kbd>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function KeyboardShortcutsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        {/* ================= Cabecera ================= */}
        <div className="flex shrink-0 items-center gap-3 border-b px-6 py-4">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-teal-500/10 text-teal-600 dark:bg-teal-400/15 dark:text-teal-300"
          >
            <Keyboard className="size-4" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-left">Atajos de teclado</DialogTitle>
            <DialogDescription className="sr-only">
              Consulta de los atajos de teclado de la consola: generales, de
              navegación con la secuencia g y los propios de la vista actual.
            </DialogDescription>
          </div>
        </div>

        {/* ================= Cuerpo scrollable ================= */}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* ---- General ---- */}
          <section aria-labelledby="sc-general">
            <h3 id="sc-general" className="text-sm font-semibold text-foreground">
              General
            </h3>
            <ul className="mt-2 space-y-1">
              <ShortcutRow keys={<Kbd>?</Kbd>}>Abrir o cerrar esta hoja</ShortcutRow>
              <ShortcutRow
                keys={
                  <>
                    <Kbd>g</Kbd>
                    <span aria-hidden="true" className="text-[11px] text-muted-foreground">+</span>
                    <Kbd>tecla</Kbd>
                  </>
                }
              >
                Ir a una vista
              </ShortcutRow>
            </ul>
          </section>

          {/* ---- Navegación (g + tecla) ---- */}
          <section aria-labelledby="sc-nav">
            <h3 id="sc-nav" className="text-sm font-semibold text-foreground">
              Navegación
            </h3>
            <p className="mt-1 px-2.5 text-xs leading-relaxed text-muted-foreground">
              Pulsa <Kbd>g</Kbd> y, en menos de un segundo, la tecla de la vista:
            </p>
            <ul className="mt-2 grid grid-cols-1 gap-x-6 sm:grid-cols-2">
              {NAV_SHORTCUTS.map((n) => (
                <ShortcutRow
                  key={n.key}
                  keys={
                    <>
                      <Kbd>g</Kbd>
                      <Kbd>{n.key}</Kbd>
                    </>
                  }
                >
                  {n.label}
                </ShortcutRow>
              ))}
            </ul>
          </section>

          {/* ---- Vista actual (snapshot al abrir) ---- */}
          <ViewHotkeysSection />
        </div>

        {/* ================= Pie discreto ================= */}
        <div className="shrink-0 border-t bg-muted/30 px-6 py-3">
          <p className="text-xs text-muted-foreground">
            Los atajos no funcionan mientras escribes en un campo.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
