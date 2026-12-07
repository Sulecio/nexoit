"use client";
// Nexo TI — Administración de macros de lote (RF-135):
// 1) Tabla con acciones legibles («Estado → Resuelto») y departamento.
// 2) CRUD en dialog con constructor dinámico de acciones (1 a 5):
//    prioridad/estado (enums), asignar (agente staff), equipo, nota interna.
// 3) Nota informativa: diferencia con los módulos de texto «::».
import { useState, type JSX } from "react";
import {
  AlertTriangle, Layers, Loader2, Pencil, Plus, RefreshCw,
  Terminal, Trash2, Wand2,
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
import { Textarea } from "@/components/ui/textarea";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { PRIORITIES, TICKET_STATUS, label } from "@/lib/nexoti/constants";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import type { Department, ListResponse, Team, User } from "@/lib/nexoti/types";

// ==================== Tipos y vocabulario local ====================

type AccionTipo = "prioridad" | "estado" | "asignar" | "equipo" | "nota_interna";

interface AccionMacro {
  tipo: AccionTipo;
  valor: string;
}

interface MacroRow {
  id: string;
  name: string;
  description?: string | null;
  acciones: AccionMacro[];
  departmentId?: string | null;
  department?: { id: string; name: string } | null;
  createdAt: string;
}

/** Tipos de acción del repertorio (espejo del vocabulario del servidor). */
const TIPOS_ACCION: Record<AccionTipo, string> = {
  prioridad: "Cambiar prioridad",
  estado: "Cambiar estado",
  asignar: "Asignar a agente",
  equipo: "Asignar a equipo",
  nota_interna: "Agregar nota interna",
};

const SIN_DEPTO = "todos";

/** Texto legible de una acción para los chips de la tabla. */
function accionChip(
  a: AccionMacro,
  staff: Map<string, string>,
  teams: Map<string, string>
): string {
  switch (a.tipo) {
    case "prioridad":
      return `Prioridad → ${label(PRIORITIES, a.valor)}`;
    case "estado":
      return `Estado → ${label(TICKET_STATUS, a.valor)}`;
    case "asignar":
      return `Asignar a → ${staff.get(a.valor) ?? "agente eliminado"}`;
    case "equipo":
      return `Equipo → ${teams.get(a.valor) ?? "equipo eliminado"}`;
    case "nota_interna":
      return "Nota interna";
  }
}

// ==================== Componente principal ====================

export function AdminMacros(): JSX.Element {
  const q = useList<ListResponse<MacroRow>>(["macros"], "/api/macros");
  const usersQ = useList<ListResponse<User>>(["users"], "/api/users");
  const teamsQ = useList<ListResponse<Team>>(["teams"], "/api/teams");
  const deptosQ = useList<ListResponse<Department>>(["departments"], "/api/departments");

  const [editing, setEditing] = useState<MacroRow | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MacroRow | null>(null);

  const remove = useRemove("/api/macros", ["macros"], {
    onSuccessMessage: "Macro eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });

  // Agentes staff activos (la acción «asignar» del servidor solo acepta estos).
  const staff = (usersQ.data?.data ?? []).filter(
    (u) => u.active && (u.role === "admin" || u.role === "agente")
  );
  const teams = (teamsQ.data?.data ?? []).filter((t) => t.active);
  const deptos = (deptosQ.data?.data ?? []).filter((d) => d.active);

  // Mapas id → nombre para los chips legibles de la tabla.
  const staffMap = new Map(staff.map((u) => [u.id, u.name]));
  const teamsMap = new Map(teams.map((t) => [t.id, t.name]));

  const macros = q.data?.data ?? [];

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (m: MacroRow) => {
    setEditing(m);
    setFormOpen(true);
  };

  return (
    <div className="space-y-3">
      {/* Nota informativa: macros vs módulos de texto «::» */}
      <div className="flex items-start gap-2.5 rounded-lg border border-nx-accent/25 bg-nx-accent/5 p-3">
        <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-nx-accent" aria-hidden="true" />
        <p className="text-sm leading-relaxed">
          No confundas con los módulos de texto{" "}
          <code className="rounded bg-muted px-1 font-mono text-[11px] text-nx-accent">::</code>: los
          módulos <span className="font-semibold">insertan texto prediseñado</span> en la respuesta,
          mientras que las macros{" "}
          <span className="font-semibold">ejecutan acciones en lote</span> (prioridad, estado,
          asignación, nota interna) sobre los tickets seleccionados.
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Repertorios de acciones aplicables desde la barra de lote de los tickets.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar macros">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva macro
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={5} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar las macros"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : macros.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-8 w-8" aria-hidden="true" />}
          title="Sin macros definidas"
          description="Crea la primera para aplicar acciones en lote sobre los tickets seleccionados."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva macro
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
                  <TableHead className="hidden lg:table-cell min-w-44">Descripción</TableHead>
                  <TableHead className="min-w-56">Acciones</TableHead>
                  <TableHead className="hidden md:table-cell">Departamento</TableHead>
                  <TableHead className="w-20 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {macros.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <span className="block max-w-44 truncate font-medium" title={m.name}>
                        {m.name}
                      </span>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell max-w-52">
                      <span
                        className="block truncate text-sm text-muted-foreground"
                        title={m.description ?? ""}
                      >
                        {m.description ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex max-w-72 flex-wrap gap-1">
                        {m.acciones.map((a, i) => (
                          <Badge
                            key={`${a.tipo}-${i}`}
                            variant="secondary"
                            className="max-w-64 truncate"
                            title={a.tipo === "nota_interna" ? a.valor : accionChip(a, staffMap, teamsMap)}
                          >
                            {accionChip(a, staffMap, teamsMap)}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                      {m.department?.name ?? (m.departmentId ? "—" : "Todos")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(m)}
                          aria-label={`Editar la macro ${m.name}`}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteTarget(m)}
                          aria-label={`Eliminar la macro ${m.name}`}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <MacroDialog
        key={editing?.id ?? "new"}
        open={formOpen}
        onOpenChange={setFormOpen}
        macro={editing}
        staff={staff}
        teams={teams}
        deptos={deptos}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la macro «{deleteTarget?.name ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Dejará de estar disponible en la barra de lote de los tickets. Esta acción no se puede
              deshacer.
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

interface MacroPayload {
  name: string;
  description?: string;
  acciones: AccionMacro[];
  departmentId: string | null;
}

function MacroDialog({
  open, onOpenChange, macro, staff, teams, deptos,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  macro: MacroRow | null;
  staff: User[];
  teams: Team[];
  deptos: Department[];
}) {
  const editing = Boolean(macro);
  const [name, setName] = useState(macro?.name ?? "");
  const [description, setDescription] = useState(macro?.description ?? "");
  const [acciones, setAcciones] = useState<AccionMacro[]>(
    macro?.acciones?.length ? macro.acciones.map((a) => ({ ...a })) : [{ tipo: "estado", valor: "resuelto" }]
  );
  const [depto, setDepto] = useState(macro?.departmentId ?? SIN_DEPTO);

  const create = useCreate<MacroPayload>("/api/macros", ["macros"], {
    onSuccessMessage: "Macro creada",
    onDone: () => onOpenChange(false),
  });
  const update = useUpdate<MacroPayload>("/api/macros", ["macros"], {
    onSuccessMessage: "Macro actualizada",
    onDone: () => onOpenChange(false),
  });
  const pending = create.isPending || update.isPending;

  const setAccion = (i: number, patch: Partial<AccionMacro>) => {
    setAcciones((prev) => prev.map((a, idx) => (idx === i ? { ...a, ...patch } : a)));
  };
  const removeAccion = (i: number) => {
    setAcciones((prev) => prev.filter((_, idx) => idx !== i));
  };

  // Validez: nombre 3..80, entre 1 y 5 acciones y todas con valor no vacío.
  const accionesValidas =
    acciones.length >= 1 &&
    acciones.length <= 5 &&
    acciones.every((a) => a.valor.trim().length > 0 && a.valor.trim().length <= 1000);
  const valid = name.trim().length >= 3 && accionesValidas;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload = {
      name: name.trim(),
      description: description.trim() || undefined,
      acciones: acciones.map((a) => ({ tipo: a.tipo, valor: a.valor.trim() })),
      departmentId: depto === SIN_DEPTO ? null : depto,
    };
    if (editing && macro) update.mutate({ id: macro.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{editing ? `Editar macro · ${macro?.name}` : "Nueva macro"}</DialogTitle>
            <DialogDescription>
              Define la secuencia de acciones que se aplican en lote a los tickets seleccionados.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="macro-name">Nombre *</Label>
              <Input
                id="macro-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Ej. Escalar a soporte nivel 2"
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="macro-depto">Departamento</Label>
              <Select value={depto} onValueChange={setDepto}>
                <SelectTrigger id="macro-depto">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SIN_DEPTO}>Todos los departamentos</SelectItem>
                  {deptos.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Solo informativo en la interfaz: la macro queda visible para todo el personal TI.
              </p>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="macro-desc">Descripción</Label>
            <Input
              id="macro-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={300}
              placeholder="Ej. Resuelve y notifica la encuesta de satisfacción (opcional)"
            />
          </div>

          {/* Constructor de acciones: entre 1 y 5 pasos en orden */}
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Acciones en lote * (1 a 5)</legend>
            <div className="grid gap-2">
              {acciones.map((a, i) => (
                <div
                  key={i}
                  className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[13rem_1fr_auto] sm:items-start"
                >
                  <div className="grid gap-1">
                    <Label htmlFor={`accion-tipo-${i}`} className="text-xs text-muted-foreground">
                      Acción {i + 1}
                    </Label>
                    <Select
                      value={a.tipo}
                      onValueChange={(v) => setAccion(i, { tipo: v as AccionTipo, valor: "" })}
                    >
                      <SelectTrigger id={`accion-tipo-${i}`} className="text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(TIPOS_ACCION) as AccionTipo[]).map((t) => (
                          <SelectItem key={t} value={t}>{TIPOS_ACCION[t]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid gap-1">
                    <Label htmlFor={`accion-valor-${i}`} className="text-xs text-muted-foreground">
                      Valor
                    </Label>
                    {a.tipo === "prioridad" && (
                      <Select value={a.valor} onValueChange={(v) => setAccion(i, { valor: v })}>
                        <SelectTrigger id={`accion-valor-${i}`} className="text-sm">
                          <SelectValue placeholder="Selecciona la prioridad" />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(PRIORITIES).map(([value, text]) => (
                            <SelectItem key={value} value={value}>{text}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {a.tipo === "estado" && (
                      <Select value={a.valor} onValueChange={(v) => setAccion(i, { valor: v })}>
                        <SelectTrigger id={`accion-valor-${i}`} className="text-sm">
                          <SelectValue placeholder="Selecciona el estado" />
                        </SelectTrigger>
                        <SelectContent>
                          {Object.entries(TICKET_STATUS).map(([value, text]) => (
                            <SelectItem key={value} value={value}>{text}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {a.tipo === "asignar" && (
                      <Select value={a.valor} onValueChange={(v) => setAccion(i, { valor: v })}>
                        <SelectTrigger id={`accion-valor-${i}`} className="text-sm">
                          <SelectValue placeholder="Selecciona el agente" />
                        </SelectTrigger>
                        <SelectContent>
                          {staff.map((u) => (
                            <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {a.tipo === "equipo" && (
                      <Select value={a.valor} onValueChange={(v) => setAccion(i, { valor: v })}>
                        <SelectTrigger id={`accion-valor-${i}`} className="text-sm">
                          <SelectValue placeholder="Selecciona el equipo" />
                        </SelectTrigger>
                        <SelectContent>
                          {teams.map((t) => (
                            <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                    {a.tipo === "nota_interna" && (
                      <Textarea
                        id={`accion-valor-${i}`}
                        value={a.valor}
                        onChange={(e) => setAccion(i, { valor: e.target.value.slice(0, 1000) })}
                        rows={2}
                        maxLength={1000}
                        placeholder="Ej. Escalado automático por vencimiento de SLA"
                        required
                      />
                    )}
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive sm:mt-6"
                    onClick={() => removeAccion(i)}
                    disabled={acciones.length <= 1}
                    aria-label={`Quitar la acción ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAcciones((prev) => [...prev, { tipo: "prioridad", valor: "" }])}
                disabled={acciones.length >= 5}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Añadir acción
              </Button>
            </div>
          </fieldset>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              <Terminal className="h-4 w-4" aria-hidden="true" />
              {editing ? "Guardar cambios" : "Crear macro"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
