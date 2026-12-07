"use client";
// Nexo TI — Administración de reportes programados por correo:
// 1) Tabla con tipo legible, frecuencia+hora, destinatarios (chips +N),
//    último envío, próxima ejecución y toggle optimista de activación.
// 2) CRUD en dialog con constructor de destinatarios (Enter añade chip).
// 3) «Enviar ahora» dispara el envío inmediato fuera de la programación.
// Contrato de rutas: /api/reportes-programados (GET/POST) y
// /api/reportes-programados/[id] (PATCH/DELETE) + /enviar (POST).
import { useState, type JSX } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, CalendarClock, Loader2, Mail, Pencil, Plus,
  RefreshCw, Send, Trash2, X,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { apiPatch, apiPost, fmtDateTime } from "@/lib/nexoti/api";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";

// ==================== Tipos y vocabulario local ====================

type ReporteTipo = "resumen" | "agentes" | "sla" | "backlog";
type ReporteFrecuencia = "diaria" | "semanal" | "mensual";

interface ReporteRow {
  id: string;
  name: string;
  reportType: ReporteTipo;
  frecuencia: ReporteFrecuencia;
  hora: number; // 0-23
  destinatarios: string[];
  enabled: boolean;
  lastRunAt?: string | null;
  nextRunAt?: string | null;
}

interface ReportesResponse { data: ReporteRow[] }

const REPORT_TYPES: Record<ReporteTipo, string> = {
  resumen: "Resumen diario",
  agentes: "Rendimiento de agentes",
  sla: "SLA",
  backlog: "Backlog",
};

const FRECUENCIAS: Record<ReporteFrecuencia, string> = {
  diaria: "Diario",
  semanal: "Semanal",
  mensual: "Mensual",
};

const tipoBadge: Record<ReporteTipo, string> = {
  resumen: "border-primary/25 bg-primary/10 text-primary",
  agentes: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  sla: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  backlog: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
};

const inactiveBadge =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_DESTINATARIOS = 10;

/** «08:00» a partir de la hora (0-23). */
function fmtHora(hora: number): string {
  return `${String(hora).padStart(2, "0")}:00`;
}

// ==================== Componente principal ====================

export function AdminReportes(): JSX.Element {
  const q = useList<ReportesResponse>(["reportes-programados"], "/api/reportes-programados");
  const [editing, setEditing] = useState<ReporteRow | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ReporteRow | null>(null);

  const remove = useRemove("/api/reportes-programados", ["reportes-programados"], {
    onSuccessMessage: "Reporte eliminado correctamente",
    onDone: () => setDeleteTarget(null),
  });

  // Toggle de activación con actualización optimista (revert si falla el PATCH).
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiPatch(`/api/reportes-programados/${id}`, { enabled }),
    onMutate: async ({ id, enabled }) => {
      await qc.cancelQueries({ queryKey: ["reportes-programados"] });
      const prev = qc.getQueriesData<ReportesResponse>({ queryKey: ["reportes-programados"] });
      qc.setQueriesData<ReportesResponse>({ queryKey: ["reportes-programados"] }, (old) =>
        old ? { ...old, data: old.data.map((r) => (r.id === id ? { ...r, enabled } : r)) } : old
      );
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([key, data]) => qc.setQueryData(key, data));
      toast.error(e.message);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["reportes-programados"] });
    },
  });

  // Envío inmediato fuera de la programación (sin SMTP se registra como simulado).
  const [enviandoId, setEnviandoId] = useState<string | null>(null);
  const enviar = useMutation({
    mutationFn: (id: string) =>
      apiPost<{ ok: boolean; enviados: number }>(`/api/reportes-programados/${id}/enviar`, {}),
    onSuccess: () => {
      toast.success("Reporte enviado (o simulado sin SMTP)");
      qc.invalidateQueries({ queryKey: ["reportes-programados"] });
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => setEnviandoId(null),
  });

  const reportes = q.data?.data ?? [];

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (r: ReporteRow) => {
    setEditing(r);
    setFormOpen(true);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Reportes que se envían por correo a los destinatarios según la frecuencia y hora
          programadas.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar reportes">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo reporte
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar los reportes programados"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : reportes.length === 0 ? (
        <EmptyState
          icon={<CalendarClock className="h-8 w-8" aria-hidden="true" />}
          title="Sin reportes programados"
          description="Crea el primero para enviar resúmenes periódicos por correo a los interesados."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo reporte
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-40">Nombre</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead className="hidden md:table-cell">Frecuencia</TableHead>
                  <TableHead className="hidden lg:table-cell min-w-44">Destinatarios</TableHead>
                  <TableHead className="hidden xl:table-cell">Último envío</TableHead>
                  <TableHead className="hidden lg:table-cell">Próxima ejecución</TableHead>
                  <TableHead className="w-20">Activo</TableHead>
                  <TableHead className="w-28 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reportes.map((r) => {
                  const extra = Math.max(0, r.destinatarios.length - 2);
                  return (
                    <TableRow key={r.id} className={r.enabled ? "" : "opacity-60"}>
                      <TableCell>
                        <span className="block max-w-44 truncate font-medium" title={r.name}>
                          {r.name}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={tipoBadge[r.reportType] ?? inactiveBadge}>
                          {REPORT_TYPES[r.reportType] ?? r.reportType}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                        {FRECUENCIAS[r.frecuencia] ?? r.frecuencia} {fmtHora(r.hora)}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <div
                          className="flex max-w-64 flex-wrap gap-1"
                          title={r.destinatarios.join(", ")}
                        >
                          {r.destinatarios.slice(0, 2).map((d) => (
                            <Badge key={d} variant="secondary" className="max-w-40 truncate">
                              {d}
                            </Badge>
                          ))}
                          {extra > 0 && (
                            <Badge variant="outline" className={inactiveBadge}>
                              +{extra}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell text-sm text-muted-foreground">
                        {fmtDateTime(r.lastRunAt)}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">
                        {fmtDateTime(r.nextRunAt)}
                      </TableCell>
                      <TableCell>
                        <Switch
                          checked={r.enabled}
                          onCheckedChange={(v) => toggle.mutate({ id: r.id, enabled: v })}
                          disabled={toggle.isPending}
                          aria-label={`Activar o desactivar el reporte ${r.name}`}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            disabled={enviandoId === r.id || enviar.isPending}
                            onClick={() => {
                              setEnviandoId(r.id);
                              enviar.mutate(r.id);
                            }}
                            aria-label={`Enviar ahora el reporte ${r.name}`}
                          >
                            {enviandoId === r.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <Send className="h-4 w-4" aria-hidden="true" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => openEdit(r)}
                            aria-label={`Editar el reporte ${r.name}`}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleteTarget(r)}
                            aria-label={`Eliminar el reporte ${r.name}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <ReporteDialog
        key={editing?.id ?? "new"}
        open={formOpen}
        onOpenChange={setFormOpen}
        reporte={editing}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar el reporte «{deleteTarget?.name ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Los destinatarios dejarán de recibir{" "}
              {deleteTarget ? REPORT_TYPES[deleteTarget.reportType] ?? deleteTarget.reportType : ""}{" "}
              por correo. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) remove.mutate(deleteTarget.id);
              }}
            >
              {remove.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ==================== Dialog de creación / edición ====================

interface ReportePayload {
  name: string;
  reportType: ReporteTipo;
  frecuencia: ReporteFrecuencia;
  hora: number;
  destinatarios: string[];
  enabled: boolean;
}

function ReporteDialog({
  open, onOpenChange, reporte,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  reporte: ReporteRow | null;
}) {
  const editing = Boolean(reporte);
  const [name, setName] = useState(reporte?.name ?? "");
  const [tipo, setTipo] = useState<ReporteTipo>(reporte?.reportType ?? "resumen");
  const [frecuencia, setFrecuencia] = useState<ReporteFrecuencia>(reporte?.frecuencia ?? "diaria");
  const [hora, setHora] = useState(reporte ? String(reporte.hora) : "08");
  const [destinatarios, setDestinatarios] = useState<string[]>(reporte?.destinatarios ?? []);
  const [emailInput, setEmailInput] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(reporte?.enabled ?? true);

  const create = useCreate<ReportePayload>("/api/reportes-programados", ["reportes-programados"], {
    onSuccessMessage: "Reporte programado creado",
    onDone: () => onOpenChange(false),
  });
  const update = useUpdate<ReportePayload>("/api/reportes-programados", ["reportes-programados"], {
    onSuccessMessage: "Reporte actualizado",
    onDone: () => onOpenChange(false),
  });
  const pending = create.isPending || update.isPending;

  const horaNum = Number(hora);
  const horaValida = /^\d+$/.test(hora.trim()) && horaNum >= 0 && horaNum <= 23;

  const valid =
    name.trim().length >= 3 &&
    horaValida &&
    destinatarios.length >= 1 &&
    destinatarios.length <= MAX_DESTINATARIOS;

  /** Añade el email del input como chip (Enter o botón). */
  const addDestinatario = () => {
    const email = emailInput.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL_RE.test(email)) {
      setEmailError("Escribe un correo electrónico válido.");
      return;
    }
    if (destinatarios.includes(email)) {
      setEmailError("Ese destinatario ya está en la lista.");
      return;
    }
    if (destinatarios.length >= MAX_DESTINATARIOS) {
      setEmailError(`Máximo ${MAX_DESTINATARIOS} destinatarios por reporte.`);
      return;
    }
    setDestinatarios((prev) => [...prev, email]);
    setEmailInput("");
    setEmailError(null);
  };

  const removeDestinatario = (email: string) => {
    setDestinatarios((prev) => prev.filter((d) => d !== email));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload: ReportePayload = {
      name: name.trim(),
      reportType: tipo,
      frecuencia,
      hora: horaNum,
      destinatarios,
      enabled,
    };
    if (editing && reporte) update.mutate({ id: reporte.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? `Editar reporte · ${reporte?.name}` : "Nuevo reporte programado"}</DialogTitle>
            <DialogDescription>
              Se enviará por correo a los destinatarios según la frecuencia y hora indicadas.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="rep-name">Nombre *</Label>
            <Input
              id="rep-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="Ej. Resumen diario para dirección"
              required
            />
            <p className="text-xs text-muted-foreground">Debe ser único (3 a 80 caracteres).</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="rep-tipo">Tipo de reporte *</Label>
              <Select value={tipo} onValueChange={(v) => setTipo(v as ReporteTipo)}>
                <SelectTrigger id="rep-tipo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(REPORT_TYPES) as ReporteTipo[]).map((t) => (
                    <SelectItem key={t} value={t}>{REPORT_TYPES[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rep-frec">Frecuencia *</Label>
              <Select value={frecuencia} onValueChange={(v) => setFrecuencia(v as ReporteFrecuencia)}>
                <SelectTrigger id="rep-frec">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(FRECUENCIAS) as ReporteFrecuencia[]).map((f) => (
                    <SelectItem key={f} value={f}>{FRECUENCIAS[f]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2 sm:max-w-40">
            <Label htmlFor="rep-hora">Hora de envío *</Label>
            <Input
              id="rep-hora"
              type="number"
              min={0}
              max={23}
              value={hora}
              onChange={(e) => setHora(e.target.value)}
              aria-invalid={!horaValida}
              required
            />
            {!horaValida && (
              <p className="text-xs text-destructive">La hora debe estar entre 0 y 23.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Se envía a las {horaValida ? fmtHora(horaNum) : "—"} (formato 24 horas).
            </p>
          </div>

          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Destinatarios * (1 a {MAX_DESTINATARIOS})</legend>
            <div className="flex gap-2">
              <Input
                type="email"
                value={emailInput}
                onChange={(e) => {
                  setEmailInput(e.target.value);
                  setEmailError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addDestinatario();
                  }
                }}
                placeholder="correo@empresa.com"
                aria-label="Correo del destinatario"
                aria-invalid={Boolean(emailError)}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                onClick={addDestinatario}
                disabled={destinatarios.length >= MAX_DESTINATARIOS}
                aria-label="Añadir destinatario"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            {emailError && <p className="text-xs text-destructive">{emailError}</p>}
            {destinatarios.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Escribe un correo y presiona Enter para añadirlo.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {destinatarios.map((d) => (
                  <Badge key={d} variant="secondary" className="gap-1 py-1 pl-2 pr-1">
                    {d}
                    <button
                      type="button"
                      onClick={() => removeDestinatario(d)}
                      className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted-foreground/15 hover:text-foreground"
                      aria-label={`Quitar a ${d} de los destinatarios`}
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </Badge>
                ))}
                <span className="self-center text-xs text-muted-foreground">
                  {destinatarios.length}/{MAX_DESTINATARIOS}
                </span>
              </div>
            )}
          </fieldset>

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={enabled} onCheckedChange={setEnabled} id="rep-enabled" /> Activo (se
            envía según la programación)
          </label>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              <Mail className="h-4 w-4" aria-hidden="true" />
              {editing ? "Guardar cambios" : "Crear reporte"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
