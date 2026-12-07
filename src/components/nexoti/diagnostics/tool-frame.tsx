"use client";
/**
 * Nexo TI — Diagnósticos: piezas compartidas de la UI (v4.1.1, RF-77)
 * - useRunTool: ejecuta una herramienta contra POST /api/diagnostics
 * - ToolPanel: cabecera + área de formulario + resultado (estructurado + terminal)
 * - TerminalOut: salida cruda estilo terminal con copiar y colapsar
 * - KeyValue: pares etiqueta/valor para resultados estructurados
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { ChevronDown, Copy, Loader2, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { apiPost } from "@/lib/nexoti/api";

// ==================== Ejecución de herramientas ====================

export interface ToolResponse<T> {
  tool: string;
  result: T;
}

export function useRunTool<T>() {
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiPost<ToolResponse<T>>("/api/diagnostics", body),
    onError: (e: Error) => toast.error(e.message, { duration: 6000 }),
  });
}

// ==================== Panel de herramienta ====================

export function ToolPanel({
  title, description, icon, children, resultArea, onRun, onReset, pending, runLabel = "Ejecutar", canRun = true,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  /** Área de resultado separada (opcional: los paneles que renderizan el
   *  resultado dentro de `children` no necesitan pasarla — v4.1.1 T65). */
  resultArea?: React.ReactNode;
  onRun: () => void;
  onReset?: () => void;
  pending: boolean;
  runLabel?: string;
  canRun?: boolean;
}) {
  return (
    <div className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-start gap-3 border-b p-4 sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary dark:bg-[var(--nx-accent)]/15 dark:text-[var(--nx-accent)]"
            aria-hidden="true"
          >
            {icon}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold">{title}</h3>
            <p className="line-clamp-2 text-xs text-muted-foreground">{description}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onReset && (
            <Button variant="outline" size="sm" onClick={onReset} disabled={pending}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Limpiar</span>
            </Button>
          )}
          <Button size="sm" onClick={onRun} disabled={pending || !canRun}>
            {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
            {pending ? "Ejecutando…" : runLabel}
          </Button>
        </div>
      </div>
      <div className="space-y-4 p-4">
        {children}
        {resultArea}
      </div>
    </div>
  );
}

// ==================== Terminal ====================

export function TerminalOut({ raw, label = "Salida cruda", className }: { raw: string; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(raw);
      toast.success("Salida copiada al portapapeles");
    } catch {
      toast.error("No se pudo copiar");
    }
  };
  if (!raw.trim()) return null;
  return (
    <div className={cn("overflow-hidden rounded-lg border border-zinc-800", className)}>
      <div className="flex items-center justify-between gap-2 bg-zinc-950 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex min-h-8 items-center gap-1.5 text-[11px] font-medium text-zinc-400 transition-colors hover:text-zinc-200"
          aria-expanded={open}
        >
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} aria-hidden="true" />
          {label}
        </button>
        <button
          type="button"
          onClick={copy}
          className="flex min-h-8 items-center gap-1 rounded px-1.5 text-[11px] text-zinc-400 transition-colors hover:text-zinc-100"
          aria-label="Copiar salida al portapapeles"
        >
          <Copy className="size-3" aria-hidden="true" />
          Copiar
        </button>
      </div>
      <pre
        className={cn(
          "overflow-x-auto whitespace-pre px-3 py-2 font-mono text-[11px] leading-relaxed text-emerald-300/90",
          !open && "max-h-24",
        )}
      >
        {raw}
      </pre>
      {open && (
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="w-full bg-zinc-950 py-1 text-[11px] text-zinc-500 transition-colors hover:text-zinc-300"
        >
          Contraer
        </button>
      )}
    </div>
  );
}

// ==================== Pares clave/valor ====================

export function KeyValue({ items }: { items: Array<{ k: string; v: React.ReactNode; mono?: boolean; tone?: "default" | "good" | "warn" | "bad" }> }) {
  const visible = items.filter((i) => i.v !== undefined && i.v !== null && i.v !== "");
  if (visible.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
      {visible.map((i) => (
        <div key={i.k} className="min-w-0">
          <dt className="text-muted-foreground">{i.k}</dt>
          <dd
            className={cn(
              "truncate font-medium",
              i.mono && "font-mono",
              i.tone === "good" && "text-nx-success",
              i.tone === "warn" && "text-amber-600 dark:text-amber-400",
              i.tone === "bad" && "text-nx-danger",
            )}
          >
            {i.v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ==================== Campo host con botón ejecutar implícito ====================

export function HostField({
  id, label, value, onChange, placeholder, hint, onEnter,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; hint?: string; onEnter?: () => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }}
        placeholder={placeholder}
        className="font-mono text-sm"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
      />
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Aviso cuando una herramienta no está disponible en el servidor. */
export function UnavailableHint({ hint }: { hint: string }) {
  return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
      {hint}
    </p>
  );
}
