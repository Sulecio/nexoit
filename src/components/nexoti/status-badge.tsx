"use client";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { label as lbl } from "@/lib/nexoti/constants";

interface StatusBadgeProps {
  dict: Record<string, string>;
  value?: string | null;
  colorMap: Record<string, string>;
  className?: string;
}

// Tonos de severidad basados en tokens de la paleta navy de Nexo TI (osTicket 2.0).
// Estos tonos toman precedencia sobre el colorMap heredado cuando la clave es
// conocida; cualquier clave nueva/desconocida cae al colorMap recibido, por lo que
// todos los estados existentes (tickets, activos, infra, accesos, proyectos…)
// siguen funcionando sin cambios.
const NX_TONES: Record<string, string> = {
  // Tickets
  abierto: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  en_progreso: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  pendiente_usuario: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  resuelto: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  cerrado: "border-border bg-muted text-muted-foreground",
  cancelado: "border-border bg-muted text-muted-foreground line-through",
  cancelada: "border-border bg-muted text-muted-foreground line-through",
  vencido: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  sla_vencido: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  escalamiento: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  // Prioridad / criticidad
  critica: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  alta: "border-nx-warning/30 bg-nx-warning/15 text-nx-warning",
  media: "border-nx-warning/20 bg-nx-warning/10 text-nx-warning/90",
  baja: "border-border bg-muted text-muted-foreground",
  // Activos
  en_uso: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  stock: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  mantenimiento: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  reparacion: "border-nx-warning/30 bg-nx-warning/15 text-nx-warning",
  perdida: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  // Infraestructura
  operativo: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  degradado: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  caido: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  retirado: "border-border bg-muted text-muted-foreground",
  // Estados genéricos (proyectos, tareas, accesos, contratos…)
  pendiente: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  aprobada: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  rechazada: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  implementada: "border-nx-success/30 bg-nx-success/15 text-nx-success",
  hecha: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  bloqueada: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  activo: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  planificacion: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  en_pausa: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  completado: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  // Correo entrante
  recibido: "border-border bg-muted text-muted-foreground",
  procesado: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  duplicado: "border-nx-warning/25 bg-nx-warning/10 text-nx-warning",
  error: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
};

export function StatusBadge({ dict, value, colorMap, className }: StatusBadgeProps) {
  if (!value) return <span className="text-muted-foreground">—</span>;
  const tone = NX_TONES[value] || colorMap[value] || "border-border bg-muted text-muted-foreground";
  return (
    <Badge variant="outline" className={cn("font-medium", tone, className)}>
      {lbl(dict, value)}
    </Badge>
  );
}
