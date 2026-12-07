"use client";
// Nexo TI — HelpTerm: término del glosario con definición en popover (nivel 3
// del sistema de ayuda integrada). Vive DENTRO de párrafos: botón inline con
// subrayado punteado y alineación baseline correcta. Fallback invisible: si
// el slug no existe en el glosario (o el glosario aún no carga / falla) se
// renderiza el children tal cual — NUNCA rompe el texto anfitrión.
// (v4.5.1, RF-130)

import { useState, type ReactNode } from "react";
import { CircleHelp, ExternalLink } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { useGlosario } from "@/hooks/use-help";
import { useHelpStore } from "@/lib/nexoti/help-store";
import { cn } from "@/lib/utils";

interface HelpTermProps {
  /** slug del término en el glosario (docs/ayuda/_data/glosario.json). */
  slug: string;
  /** Texto visible; por defecto, el nombre del término del glosario. */
  children?: ReactNode;
  className?: string;
}

export function HelpTerm({ slug, children, className }: HelpTermProps) {
  const [open, setOpen] = useState(false);
  const abrirDoc = useHelpStore((s) => s.abrirDoc);
  // Cache key compartida con todas las demás instancias de HelpTerm: React
  // Query deduplica y una única petición alimenta a la vista completa.
  const { data: terminos } = useGlosario();

  // Mientras carga (isLoading) o si falla, no hay término todavía: el
  // fallback invisible de abajo mantiene el texto original hasta saberlo.
  const term = terminos?.find((t) => t.slug === slug);

  if (!term) {
    // El término no existe en el glosario: children tal cual, sin envoltorios.
    return <>{children ?? null}</>;
  }

  // const local: el narrowing a string sobrevive al closure del onClick.
  const verMas = term.verMas;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* Radix inyecta en el trigger aria-haspopup="dialog", aria-expanded y
          aria-controls, gestiona Escape y devuelve el foco al cerrar — no se
          usa title nativo (accesibilidad real, no tooltip del navegador). */}
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex max-w-full cursor-help items-baseline gap-0.5 rounded-xs text-inherit",
            "transition-colors hover:text-primary",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
            className,
          )}
        >
          <span className="underline decoration-dotted decoration-1 underline-offset-4">
            {children ?? term.termino}
          </span>
          <CircleHelp className="h-3 w-3 shrink-0 self-center opacity-60" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={8} className="w-72 p-4">
        <p className="text-sm font-semibold leading-none">{term.termino}</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{term.definicion}</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {term.versionIntroducida ? (
            <Badge variant="secondary">Desde v{term.versionIntroducida}</Badge>
          ) : null}
          {term.tipo ? <Badge variant="outline">{term.tipo}</Badge> : null}
          {verMas ? (
            <button
              type="button"
              onClick={() => {
                // verMas puede ser id de doc (→ Centro de ayuda vía el store
                // compartido) o URL externa (→ pestaña nueva).
                if (/^https?:\/\//i.test(verMas)) {
                  window.open(verMas, "_blank", "noopener,noreferrer");
                } else {
                  abrirDoc(verMas);
                }
                setOpen(false);
              }}
              className="ml-auto inline-flex items-center gap-1 rounded-xs text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Ver más
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
