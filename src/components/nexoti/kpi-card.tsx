"use client";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Filter, type LucideIcon } from "lucide-react";

interface KpiCardProps {
  title: string;
  value: string | number;
  icon: LucideIcon;
  hint?: string;
  tone?: "default" | "success" | "warning" | "danger" | "info";
  loading?: boolean;
  /**
   * v4.4.5 (RF-112): si se define, la tarjeta se vuelve un BOTÓN que aplica un
   * filtro al hacer clic (p. ej. el KPI «Por vencer ≤60d» filtra la lista).
   * `active` resalta la tarjeta cuando su filtro está aplicado (toggle).
   */
  onClick?: () => void;
  /** Texto del tooltip cuando la tarjeta es clicable (default: «Filtrar la lista»). */
  actionLabel?: string;
  active?: boolean;
}

const tones: Record<string, string> = {
  default: "bg-primary/10 text-primary",
  info: "bg-nx-accent/10 text-nx-accent",
  success: "bg-nx-success/10 text-nx-success",
  warning: "bg-nx-warning/10 text-nx-warning",
  danger: "bg-nx-danger/10 text-nx-danger",
};

export function KpiCard({
  title,
  value,
  icon: Icon,
  hint,
  tone = "default",
  loading,
  onClick,
  actionLabel = "Filtrar la lista",
  active = false,
}: KpiCardProps) {
  const contenido = (
    <CardContent className="p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground truncate">{title}</p>
          {loading ? (
            <Skeleton className="mt-2 h-8 w-16" />
          ) : (
            <p className="mt-1 text-2xl font-bold tabular-nums truncate">{value}</p>
          )}
          {hint && <p className="mt-1 text-xs text-muted-foreground truncate">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {/* v4.4.5: marca visual de que la tarjeta filtra (aparece al hover
              en escritorio; siempre visible como icono discreto). */}
          {onClick && (
            <span
              aria-hidden="true"
              className={cn(
                "rounded-md p-1 transition-colors",
                active ? "bg-primary/15 text-primary" : "text-muted-foreground/50 group-hover/kpi:text-muted-foreground"
              )}
            >
              <Filter className="h-3.5 w-3.5" />
            </span>
          )}
          <div className={cn("rounded-lg p-2", tones[tone])}>
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>
        </div>
      </div>
    </CardContent>
  );

  // Tarjeta estática (sin filtro asociado): igual que siempre.
  if (!onClick) {
    return (
      <Card className="gap-0 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
        {contenido}
      </Card>
    );
  }

  // Tarjeta-filtro (v4.4.5): botón real con a11y, anillo cuando su filtro
  // está aplicado y micro-elevación al hover. aria-pressed comunica el toggle.
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={active ? `Quitar el filtro: ${actionLabel}` : actionLabel}
      className="group/kpi text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background rounded-xl"
    >
      <Card
        className={cn(
          "gap-0 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md",
          active && "ring-2 ring-primary/60 shadow-md"
        )}
      >
        {contenido}
      </Card>
    </button>
  );
}
