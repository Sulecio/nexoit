"use client";
// Nexo TI — Editor de la matriz de prioridad ITIL (v4.5.0, RF-124a)
// Componente presentacional 5x5: filas = urgencia (crítica → baja), columnas =
// impacto (crítica → baja). Cada celda elige una de las 4 prioridades y el
// color del valor refleja su severidad (coherente con los badges del proyecto).
// El padre posee el estado: value/onChange controlados, sin mutar props.

import type { JSX } from "react";
import { PRIORITIES, TICKET_IMPACT, TICKET_URGENCY } from "@/lib/nexoti/constants";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** Niveles de mayor a menor severidad (orden de filas y columnas). */
const LEVELS = ["critica", "alta", "media", "baja"] as const;

/** Color del valor seleccionado según severidad. */
const valueColor: Record<string, string> = {
  critica: "text-rose-600 dark:text-rose-400 font-semibold",
  alta: "text-amber-600 dark:text-amber-500 font-semibold",
  media: "text-emerald-600 dark:text-emerald-400 font-medium",
  baja: "text-muted-foreground font-medium",
};

/** Punto de color de cada opción del menú. */
const dotColor: Record<string, string> = {
  critica: "bg-rose-500",
  alta: "bg-amber-500",
  media: "bg-emerald-500",
  baja: "bg-zinc-400",
};

export function PriorityMatrixEditor(props: {
  /** urgencia → impacto → prioridad sugerida */
  value: Record<string, Record<string, string>>;
  onChange: (next: Record<string, Record<string, string>>) => void;
  disabled?: boolean;
}): JSX.Element {
  const { value, onChange, disabled = false } = props;

  /** Cambia una celda con copia nueva de la fila y de la matriz (sin mutar props). */
  const setCell = (urgency: string, impact: string, priority: string) => {
    onChange({
      ...value,
      [urgency]: { ...(value[urgency] ?? {}), [impact]: priority },
    });
  };

  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[520px] border-collapse text-sm">
        <caption className="sr-only">
          Matriz de prioridad sugerida: cruce de urgencia (filas) e impacto (columnas)
        </caption>
        <thead>
          <tr className="border-b bg-muted/50">
            <th scope="col" className="sticky left-0 z-10 min-w-[104px] bg-muted/50 px-3 py-2 text-left">
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Urgencia <span aria-hidden="true">↓</span>
              </span>
              <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Impacto <span aria-hidden="true">→</span>
              </span>
            </th>
            {LEVELS.map((impact) => (
              <th key={impact} scope="col" className="px-2 py-2 text-center font-semibold">
                {TICKET_IMPACT[impact]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LEVELS.map((urgency) => (
            <tr key={urgency} className="border-b last:border-b-0">
              <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-card px-3 py-2 text-left font-semibold">
                {TICKET_URGENCY[urgency]}
              </th>
              {LEVELS.map((impact) => {
                const current = value[urgency]?.[impact] ?? "media";
                return (
                  <td key={impact} className="px-1.5 py-1.5">
                    <Select
                      value={current}
                      onValueChange={(p) => setCell(urgency, impact, p)}
                      disabled={disabled}
                    >
                      <SelectTrigger
                        size="sm"
                        className={cn("w-full min-w-28 justify-center", valueColor[current])}
                        aria-label={`Prioridad para urgencia ${TICKET_URGENCY[urgency].toLowerCase()} e impacto ${TICKET_IMPACT[impact].toLowerCase()}`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {LEVELS.map((p) => (
                          <SelectItem key={p} value={p}>
                            <span className="flex items-center gap-1.5">
                              <span className={cn("h-2 w-2 shrink-0 rounded-full", dotColor[p])} aria-hidden="true" />
                              {PRIORITIES[p]}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
