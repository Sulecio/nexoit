"use client";
// Nexo TI — formulario de creación/edición de tareas (Dialog)
// v4.2 (RF-83): sección «Planificación» — duración, hito, avance, restricción,
// tarea padre (WBS) y editor de dependencias (FS/SS/FF/SF + lag) con detección
// de ciclos reportada por el backend (409) sin cerrar el diálogo.
// v4.3 (RF-84/85): estimación PERT (o/m/p → te y σ, con botón para adoptar te
// como duración) y costos EVM por tarea (presupuestado y real a la fecha).
import { useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Plus, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ASSET_TYPES, CONSTRAINT_TYPES, CONSTRAINT_TYPE_LABELS, DEP_TYPE_LABELS, DURATION_UNITS,
  priorityOptions, recurrenceOptions, taskStatusOptions, taskTypeOptions, label,
} from "@/lib/nexoti/constants";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/nexoti/api";
import { useList } from "@/lib/nexoti/hooks";
import type { GanttData } from "@/lib/nexoti/gantt-types";
import type { Asset, InfraItem, Project, Task, User, ListResponse } from "@/lib/nexoti/types";

const NONE = "none";

/** Etiquetas cortas de las unidades de duración */
const UNIT_LABELS: Record<string, string> = { horas: "Horas", dias: "Días", semanas: "Semanas" };
/** Etiquetas de los días ISO (1=lunes) para el editor de feriados/proyectos */
const DAY_LETTERS = ["L", "M", "X", "J", "V", "S", "D"];

/** Parsea un campo numérico del formulario ("" o no finito → null) */
function parseFormNum(v: string): number | null {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Parsea y redondea a 2 decimales (PERT y montos EVM); "" → null */
function parseFormRounded(v: string): number | null {
  const n = parseFormNum(v);
  return n === null ? null : Math.round(n * 100) / 100;
}

/** Formatea para lectura con 2 decimales como máximo (sin ceros de cola) */
function fmtNum(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** Fila del editor de dependencias */
interface DepRow {
  key: number;
  predecessorId: string;
  type: string;
  lagDays: string;
}

interface TaskFormState {
  title: string;
  description: string;
  type: string;
  status: string;
  priority: string;
  recurrence: string;
  assigneeId: string;
  projectId: string;
  assetId: string;
  infraItemId: string;
  dueDate: string;
  hoursSpent: string;
  notes: string;
  // ---- v4.2 Planificación ----
  durationValue: string;
  durationUnit: string;
  isMilestone: boolean;
  progressPct: string;
  parentId: string;
  constraintType: string;
  constraintDate: string;
  // ---- v4.3 PERT/EVM ----
  pertOptimistic: string;
  pertMostLikely: string;
  pertPessimistic: string;
  budgetCost: string;
  actualCost: string;
}

const emptyForm: TaskFormState = {
  title: "",
  description: "",
  type: "tarea",
  status: "pendiente",
  priority: "media",
  recurrence: "unica",
  assigneeId: NONE,
  projectId: NONE,
  assetId: NONE,
  infraItemId: NONE,
  dueDate: "",
  hoursSpent: "",
  notes: "",
  durationValue: "",
  durationUnit: "dias",
  isMilestone: false,
  progressPct: "",
  parentId: NONE,
  constraintType: NONE,
  constraintDate: "",
  pertOptimistic: "",
  pertMostLikely: "",
  pertPessimistic: "",
  budgetCost: "",
  actualCost: "",
};

interface TaskFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Tarea a editar; si es null, el formulario crea una nueva */
  task?: Task | null;
  /** Proyecto precargado al crear desde el detalle de un proyecto */
  defaultProjectId?: string | null;
}

interface TaskFormBody {
  title: string;
  description: string | null;
  notes: string | null;
  type: string;
  status: string;
  priority: string;
  recurrence: string;
  assigneeId: string | null;
  projectId: string | null;
  assetId: string | null;
  infraItemId: string | null;
  dueDate: string | null;
  hoursSpent: number | null;
  // ---- v4.2 Planificación ----
  durationValue: number | null;
  durationUnit: string | null;
  isMilestone: boolean;
  progressPct: number;
  parentId: string | null;
  constraintType: string | null;
  constraintDate: string | null;
  // ---- v4.3 PERT/EVM ----
  pert: { optimistic: number | null; mostLikely: number | null; pessimistic: number | null };
  budgetCost: number | null;
  actualCost: number | null;
}

/** Mapea una tarea existente al estado del formulario */
function formFromTask(task: Task): TaskFormState {
  return {
    title: task.title,
    description: task.description ?? "",
    type: task.type,
    status: task.status,
    priority: task.priority,
    recurrence: task.recurrence,
    assigneeId: task.assigneeId ?? NONE,
    projectId: task.projectId ?? NONE,
    assetId: task.assetId ?? NONE,
    infraItemId: task.infraItemId ?? NONE,
    dueDate: task.dueDate ? task.dueDate.slice(0, 10) : "",
    hoursSpent: task.hoursSpent !== null && task.hoursSpent !== undefined ? String(task.hoursSpent) : "",
    notes: task.notes ?? "",
    durationValue: task.durationValue !== null && task.durationValue !== undefined ? String(task.durationValue) : "",
    durationUnit: task.durationUnit ?? "dias",
    isMilestone: task.isMilestone ?? false,
    progressPct: task.progressPct !== null && task.progressPct !== undefined ? String(task.progressPct) : "",
    parentId: task.parentId ?? NONE,
    constraintType: task.constraintType ?? NONE,
    constraintDate: task.constraintDate ? task.constraintDate.slice(0, 10) : "",
    pertOptimistic: task.optimistic != null ? String(task.optimistic) : "",
    pertMostLikely: task.mostLikely != null ? String(task.mostLikely) : "",
    pertPessimistic: task.pessimistic != null ? String(task.pessimistic) : "",
    budgetCost: task.budgetCost != null ? String(task.budgetCost) : "",
    actualCost: task.actualCost != null ? String(task.actualCost) : "",
  };
}

export function TaskForm({ open, onOpenChange, task, defaultProjectId }: TaskFormProps) {
  const editing = Boolean(task);
  const qc = useQueryClient();
  const [form, setForm] = useState<TaskFormState>(emptyForm);
  const [depRows, setDepRows] = useState<DepRow[]>([]);
  const [saving, setSaving] = useState(false);
  /** dependencias existentes (del gantt) indexadas por `${from}|${type}` con su lag */
  const [existingDeps, setExistingDeps] = useState<Record<string, { id: string; lagDays: number }>>({});

  const usersQ = useList<ListResponse<User>>(["users"], "/api/users");
  const projectsQ = useList<ListResponse<Project>>(["projects"], "/api/projects");
  const assetsQ = useList<ListResponse<Asset>>(["assets"], "/api/assets");
  // El módulo de infraestructura puede no estar disponible aún: carga silenciosa
  const infraQ = useList<ListResponse<InfraItem>>(["infrastructure"], "/api/infrastructure");

  // Tareas del proyecto seleccionado (para WBS y predecesoras)
  const projectId = form.projectId !== NONE ? form.projectId : null;
  const projectTasksQ = useQuery<ListResponse<Task>>({
    queryKey: ["tasks", "byProject", projectId ?? "-"],
    queryFn: () => apiGet<ListResponse<Task>>(`/api/tasks?projectId=${projectId ?? ""}`),
    enabled: open && Boolean(projectId),
  });

  // Dependencias actuales de la tarea editada (desde el gantt del proyecto)
  const ganttQ = useQuery<GanttData>({
    queryKey: ["gantt", projectId],
    queryFn: () => apiGet<GanttData>(`/api/projects/${projectId}/gantt`),
    enabled: open && editing && Boolean(projectId) && Boolean(task),
  });

  const projectTasks = useMemo(() => projectTasksQ.data?.data ?? [], [projectTasksQ.data]);

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${open ? "open" : "closed"}:${task?.id ?? `nuevo:${defaultProjectId ?? ""}`}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(
      open && task
        ? formFromTask(task)
        : { ...emptyForm, projectId: defaultProjectId || NONE }
    );
    setDepRows([]);
    setExistingDeps({});
  }

  // Al tener el gantt disponible, hidrata el editor de dependencias con las
  // aristas entrantes de esta tarea (una fila por dependencia existente)
  const ganttDeps = ganttQ.data?.dependencies ?? [];
  const ganttDepsKey = `${task?.id ?? ""}|${projectId ?? ""}|${ganttDeps.length}|${ganttDeps.map((d) => d.id).join(",")}`;
  const [lastDepsKey, setLastDepsKey] = useState<string | null>(null);
  if (open && editing && task && ganttDepsKey !== lastDepsKey && ganttQ.isSuccess) {
    setLastDepsKey(ganttDepsKey);
    const mine = ganttDeps.filter((d) => d.to === task.id);
    setExistingDeps(Object.fromEntries(mine.map((d) => [`${d.from}|${d.type}`, { id: d.id, lagDays: d.lagDays }])));
    setDepRows(mine.map((d) => ({ key: Date.now() + Math.random(), predecessorId: d.from, type: d.type, lagDays: String(d.lagDays) })));
  }

  const set = <K extends keyof TaskFormState>(key: K, value: TaskFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // ---- Editor de dependencias ----
  const addDepRow = () =>
    setDepRows((rows) => [...rows, { key: Date.now() + rows.length, predecessorId: NONE, type: "FS", lagDays: "0" }]);
  const updateDepRow = (key: number, patch: Partial<DepRow>) =>
    setDepRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const removeDepRow = (key: number) =>
    setDepRows((rows) => rows.filter((r) => r.key !== key));

  /** tareas candidatas a predecesora: mismo proyecto, distintas de esta */
  const predecessorOptions = useMemo(
    () => projectTasks.filter((t) => t.id !== task?.id),
    [projectTasks, task]
  );
  /** candidatas a padre WBS: mismo proyecto, ni esta ni sus descendientes */
  const parentOptions = useMemo(() => {
    if (!task) return projectTasks;
    const childrenOf = new Map<string, string[]>();
    for (const t of projectTasks) {
      if (t.parentId) {
        const arr = childrenOf.get(t.parentId) ?? [];
        arr.push(t.id);
        childrenOf.set(t.parentId, arr);
      }
    }
    const excluded = new Set<string>([task.id]);
    const stack = [...(childrenOf.get(task.id) ?? [])];
    while (stack.length) {
      const id = stack.pop()!;
      if (excluded.has(id)) continue;
      excluded.add(id);
      stack.push(...(childrenOf.get(id) ?? []));
    }
    return projectTasks.filter((t) => !excluded.has(t.id));
  }, [projectTasks, task]);

  const taskName = (id: string): string =>
    projectTasks.find((t) => t.id === id)?.title ?? id;

  // ---- v4.3 PERT: análisis en vivo de la estimación a tres puntos ----
  const pertO = parseFormNum(form.pertOptimistic);
  const pertM = parseFormNum(form.pertMostLikely);
  const pertP = parseFormNum(form.pertPessimistic);
  // orden o ≤ m ≤ p evaluado por pares con los valores presentes (tolerancia 1e-9)
  const pertOrderInvalid =
    (pertO !== null && pertM !== null && pertO > pertM + 1e-9) ||
    (pertM !== null && pertP !== null && pertM > pertP + 1e-9);
  // te = (o + 4m + p) / 6 y σ = (p − o) / 6 solo con los tres valores presentes y coherentes
  const pertLive =
    pertO !== null && pertM !== null && pertP !== null && !pertOrderInvalid
      ? { te: (pertO + 4 * pertM + pertP) / 6, sigma: (pertP - pertO) / 6 }
      : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    // v4.3: PERT exige o ≤ m ≤ p — se bloquea el envío y el diálogo permanece abierto
    if (pertOrderInvalid) {
      toast.error("El optimista debe ser ≤ más probable ≤ pesimista");
      return;
    }
    setSaving(true);
    try {
      const isMilestone = form.isMilestone;
      const body: TaskFormBody = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        notes: form.notes.trim() || null,
        type: form.type,
        status: form.status,
        priority: form.priority,
        recurrence: form.recurrence,
        assigneeId: form.assigneeId === NONE ? null : form.assigneeId,
        projectId: form.projectId === NONE ? null : form.projectId,
        assetId: form.assetId === NONE ? null : form.assetId,
        infraItemId: form.infraItemId === NONE ? null : form.infraItemId,
        dueDate: form.dueDate || null,
        hoursSpent: form.hoursSpent.trim() === "" ? null : Number(form.hoursSpent),
        // v4.2: hito → sin duración; avance coherente al estado
        durationValue: isMilestone || form.durationValue.trim() === "" ? null : Number(form.durationValue),
        durationUnit: isMilestone ? null : form.durationUnit,
        isMilestone,
        progressPct: form.status === "hecha"
          ? 100
          : form.progressPct.trim() === "" ? 0 : Math.max(0, Math.min(100, Number(form.progressPct))),
        parentId: form.parentId === NONE ? null : form.parentId,
        constraintType: form.constraintType === NONE ? null : form.constraintType,
        constraintDate:
          form.constraintType === "no_iniciar_antes" || form.constraintType === "no_terminar_despues"
            ? form.constraintDate || null
            : null,
        // v4.3: PERT y costos EVM ("" → null, redondeo a 2 decimales)
        pert: {
          optimistic: parseFormRounded(form.pertOptimistic),
          mostLikely: parseFormRounded(form.pertMostLikely),
          pessimistic: parseFormRounded(form.pertPessimistic),
        },
        budgetCost: parseFormRounded(form.budgetCost),
        actualCost: parseFormRounded(form.actualCost),
      };

      // 1) Guardar la tarea (PATCH si edita, POST si crea)
      const saved: Task = editing && task
        ? await apiPatch<Task>(`/api/tasks/${task.id}`, body)
        : await apiPost<Task>("/api/tasks", body);

      // 2) Sincronizar dependencias (solo edición: al crear aún no hay sucesora)
      if (editing && saved.projectId) {
        const desired = depRows
          .filter((r) => r.predecessorId !== NONE)
          .map((r) => ({
            predecessorId: r.predecessorId,
            type: r.type,
            lagDays: r.lagDays.trim() === "" ? 0 : Math.round(Number(r.lagDays)),
          }));

        // eliminar las que ya no están y recrear las cuyo lag cambió
        for (const [key, existing] of Object.entries(existingDeps)) {
          const match = desired.find((d) => `${d.predecessorId}|${d.type}` === key);
          const changed = match !== undefined && match.lagDays !== existing.lagDays;
          if (match === undefined || changed) {
            await apiDelete(`/api/tasks/${saved.id}/dependencies?depId=${existing.id}`);
          }
        }
        // crear las nuevas (y las recreadas por cambio de lag)
        for (const d of desired) {
          const key = `${d.predecessorId}|${d.type}`;
          const existing = existingDeps[key];
          const unchanged = existing !== undefined && existing.lagDays === d.lagDays;
          if (!unchanged) {
            await apiPost(`/api/tasks/${saved.id}/dependencies`, d);
          }
        }
      }

      // 3) Éxito: invalidar y cerrar
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["gantt"] });
      // v4.3: los campos PERT (o/m/p) y EVM (budgetCost/actualCost) editables
      // aquí alimentan el panel de indicadores → invalidarlo también
      qc.invalidateQueries({ queryKey: ["indicators"] });
      toast.success(editing ? "Tarea actualizada correctamente" : "Tarea creada correctamente");
      onOpenChange(false);
    } catch (err) {
      // 409 de ciclo u otros errores del backend: se muestran y el diálogo
      // permanece abierto para que el usuario corrija las dependencias
      const message = err instanceof Error ? err.message : "No se pudo guardar la tarea";
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const pending = saving;
  const selectsLoading = usersQ.isLoading || projectsQ.isLoading || assetsQ.isLoading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar tarea" : "Nueva tarea"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos, asignación, vínculos y planificación de la tarea."
              : "Registra una tarea, mantenimiento o actividad recurrente."}
          </DialogDescription>
        </DialogHeader>

        {selectsLoading ? (
          <div className="space-y-3 py-2" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
            <p className="text-xs text-muted-foreground">Cargando catálogos…</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="task-title">Título *</Label>
              <Input id="task-title" value={form.title} maxLength={160} required
                onChange={(e) => set("title", e.target.value)}
                placeholder="Respaldo mensual del servidor de BD…" />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="task-description">Descripción</Label>
              <Textarea id="task-description" value={form.description} rows={3} maxLength={2000}
                onChange={(e) => set("description", e.target.value)}
                placeholder="Detalle de la actividad, procedimiento o alcance…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-type">Tipo</Label>
              <Select value={form.type} onValueChange={(v) => set("type", v)}>
                <SelectTrigger id="task-type" aria-label="Tipo de tarea">
                  <SelectValue placeholder="Selecciona un tipo" />
                </SelectTrigger>
                <SelectContent>
                  {taskTypeOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-status">Estado</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="task-status" aria-label="Estado de la tarea">
                  <SelectValue placeholder="Selecciona un estado" />
                </SelectTrigger>
                <SelectContent>
                  {taskStatusOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-priority">Prioridad</Label>
              <Select value={form.priority} onValueChange={(v) => set("priority", v)}>
                <SelectTrigger id="task-priority" aria-label="Prioridad de la tarea">
                  <SelectValue placeholder="Selecciona una prioridad" />
                </SelectTrigger>
                <SelectContent>
                  {priorityOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-recurrence">Recurrencia</Label>
              <Select value={form.recurrence} onValueChange={(v) => set("recurrence", v)}>
                <SelectTrigger id="task-recurrence" aria-label="Recurrencia de la tarea">
                  <SelectValue placeholder="Selecciona una recurrencia" />
                </SelectTrigger>
                <SelectContent>
                  {recurrenceOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-assignee">Asignado a</Label>
              <Select value={form.assigneeId} onValueChange={(v) => set("assigneeId", v)}>
                <SelectTrigger id="task-assignee" aria-label="Agente asignado">
                  <SelectValue placeholder="Selecciona un responsable" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin asignar</SelectItem>
                  {(usersQ.data?.data ?? []).map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-project">Proyecto</Label>
              <Select value={form.projectId} onValueChange={(v) => set("projectId", v)}>
                <SelectTrigger id="task-project" aria-label="Proyecto vinculado">
                  <SelectValue placeholder="Selecciona un proyecto" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin proyecto</SelectItem>
                  {(projectsQ.data?.data ?? []).map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <span className="font-mono text-xs text-muted-foreground">{p.code}</span> · {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-asset">Activo vinculado</Label>
              <Select value={form.assetId} onValueChange={(v) => set("assetId", v)}>
                <SelectTrigger id="task-asset" aria-label="Activo vinculado">
                  <SelectValue placeholder="Selecciona un activo" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin activo</SelectItem>
                  {(assetsQ.data?.data ?? []).map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <span className="font-mono text-xs text-muted-foreground">{a.code}</span> · {label(ASSET_TYPES, a.type)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-infra">Elemento de infraestructura</Label>
              <Select value={form.infraItemId} onValueChange={(v) => set("infraItemId", v)}>
                <SelectTrigger id="task-infra" aria-label="Elemento de infraestructura vinculado">
                  <SelectValue placeholder="Selecciona un elemento" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin elemento</SelectItem>
                  {(infraQ.data?.data ?? []).map((i) => (
                    <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-due-date">Vencimiento</Label>
              <Input id="task-due-date" type="date" value={form.dueDate}
                onChange={(e) => set("dueDate", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-hours">Horas invertidas</Label>
              <Input id="task-hours" type="number" min="0" step="0.5" value={form.hoursSpent}
                onChange={(e) => set("hoursSpent", e.target.value)} placeholder="2.5" />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="task-notes">Notas</Label>
              <Textarea id="task-notes" value={form.notes} rows={2} maxLength={2000}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Observaciones, bloqueos, dependencias…" />
            </div>

            {/* ==================== v4.2 · Planificación ==================== */}
            <Separator className="sm:col-span-2" />
            <div className="sm:col-span-2">
              <h3 className="text-sm font-semibold">Planificación (Gantt)</h3>
              <p className="text-xs text-muted-foreground">
                Duración, avance y dependencias alimentan el diagrama de Gantt y el cálculo de ruta crítica.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-duration">Duración {form.isMilestone && "(los hitos no tienen duración)"}</Label>
              <div className="flex gap-2">
                <Input id="task-duration" type="number" min="0" step="0.5" max="9999"
                  value={form.isMilestone ? "" : form.durationValue}
                  disabled={form.isMilestone}
                  onChange={(e) => set("durationValue", e.target.value)}
                  placeholder={form.isMilestone ? "—" : "3"} className="flex-1" />
                <Select value={form.durationUnit} onValueChange={(v) => set("durationUnit", v)} disabled={form.isMilestone}>
                  <SelectTrigger id="task-duration-unit" aria-label="Unidad de duración" className="w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DURATION_UNITS.map((u) => (
                      <SelectItem key={u} value={u}>{UNIT_LABELS[u] ?? u}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-progress">Avance (%)</Label>
              <Input id="task-progress" type="number" min="0" max="100" step="5"
                value={form.status === "hecha" ? "100" : form.progressPct}
                onChange={(e) => set("progressPct", e.target.value)} placeholder="0" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-milestone">Tipo de fila</Label>
              <label
                htmlFor="task-milestone"
                className="flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm"
              >
                <input
                  id="task-milestone" type="checkbox" className="h-4 w-4 accent-(--color-primary)"
                  checked={form.isMilestone}
                  onChange={(e) => set("isMilestone", e.target.checked)}
                />
                Es un hito (entregable sin duración)
              </label>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-parent">Tarea padre (WBS)</Label>
              <Select value={form.parentId} onValueChange={(v) => set("parentId", v)} disabled={projectId === null}>
                <SelectTrigger id="task-parent" aria-label="Tarea padre para agrupación jerárquica">
                  <SelectValue placeholder={projectId === null ? "Requiere proyecto" : "Nivel superior"} />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Nivel superior</SelectItem>
                  {parentOptions.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-constraint">Restricción de calendario</Label>
              <Select value={form.constraintType} onValueChange={(v) => set("constraintType", v)}>
                <SelectTrigger id="task-constraint" aria-label="Restricción de calendario">
                  <SelectValue placeholder="Sin restricción" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin restricción</SelectItem>
                  {CONSTRAINT_TYPES.map((c) => (
                    <SelectItem key={c} value={c}>{CONSTRAINT_TYPE_LABELS[c]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="task-constraint-date">Fecha de la restricción</Label>
              <Input id="task-constraint-date" type="date" value={form.constraintDate}
                disabled={form.constraintType !== "no_iniciar_antes" && form.constraintType !== "no_terminar_despues"}
                onChange={(e) => set("constraintDate", e.target.value)} />
            </div>

            {/* ==================== v4.3 · Estimación PERT ==================== */}
            <Separator className="sm:col-span-2" />
            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-medium">Estimación PERT (opcional)</legend>
              <p className="text-xs text-muted-foreground">
                {form.isMilestone ? (
                  "Los hitos no tienen duración: la estimación PERT no aplica."
                ) : (
                  <>
                    Tres puntos en {UNIT_LABELS[form.durationUnit] ?? "días"}: la duración
                    esperada (te) pondera (o + 4·m + p) / 6 y σ = (p − o) / 6 mide la incertidumbre.
                  </>
                )}
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="task-pert-optimistic">Optimista (o)</Label>
                  <Input id="task-pert-optimistic" type="number" min="0" max="9999" step="0.5"
                    value={form.pertOptimistic} disabled={form.isMilestone}
                    onChange={(e) => set("pertOptimistic", e.target.value)} placeholder="4" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="task-pert-most-likely">Más probable (m)</Label>
                  <Input id="task-pert-most-likely" type="number" min="0" max="9999" step="0.5"
                    value={form.pertMostLikely} disabled={form.isMilestone}
                    onChange={(e) => set("pertMostLikely", e.target.value)} placeholder="6" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="task-pert-pessimistic">Pesimista (p)</Label>
                  <Input id="task-pert-pessimistic" type="number" min="0" max="9999" step="0.5"
                    value={form.pertPessimistic} disabled={form.isMilestone}
                    onChange={(e) => set("pertPessimistic", e.target.value)} placeholder="11" />
                </div>
              </div>
              {pertOrderInvalid ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  El optimista debe ser ≤ más probable ≤ pesimista
                </p>
              ) : pertLive !== null && !form.isMilestone ? (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="text-xs text-muted-foreground">
                    Duración esperada (te):{" "}
                    <span className="font-mono tabular-nums">{fmtNum(pertLive.te)}</span> · σ:{" "}
                    <span className="font-mono tabular-nums">{fmtNum(pertLive.sigma)}</span>
                  </p>
                  <Button
                    type="button" variant="outline" size="sm"
                    onClick={() => set("durationValue", fmtNum(pertLive.te))}
                  >
                    <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    Adoptar te como duración
                  </Button>
                </div>
              ) : null}
            </fieldset>

            {/* ==================== v4.3 · Costos (EVM) ==================== */}
            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-medium">Costos (EVM)</legend>
              <p className="text-xs text-muted-foreground">
                Alimentan los indicadores de valor ganado (SPI/CPI/EAC) del proyecto.
              </p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="task-budget-cost">Costo presupuestado</Label>
                  <Input id="task-budget-cost" type="number" min="0" step="0.01"
                    value={form.budgetCost}
                    onChange={(e) => set("budgetCost", e.target.value)} placeholder="160" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="task-actual-cost">Costo real a la fecha</Label>
                  <Input id="task-actual-cost" type="number" min="0" step="0.01"
                    value={form.actualCost}
                    onChange={(e) => set("actualCost", e.target.value)} placeholder="132.5" />
                  <p className="text-xs text-muted-foreground">
                    Si se omite el costo real, se estimará como horas × tarifa del proyecto.
                  </p>
                </div>
              </div>
            </fieldset>

            {/* ---- Editor de dependencias ---- */}
            <div className="space-y-2 sm:col-span-2">
              <div className="flex items-center justify-between">
                <Label>Dependencias (predecesoras)</Label>
                <Button type="button" variant="outline" size="sm" onClick={addDepRow}
                  disabled={projectId === null || !editing}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Añadir
                </Button>
              </div>
              {!editing ? (
                <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                  Guarda la tarea primero; después podrás vincular sus dependencias desde este mismo formulario.
                </p>
              ) : depRows.length === 0 ? (
                <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
                  {projectId === null
                    ? "Las dependencias requieren que la tarea pertenezca a un proyecto."
                    : "Sin predecesoras: esta tarea puede iniciar en cuanto arranque el proyecto."}
                </p>
              ) : (
                <ul className="space-y-2">
                  {depRows.map((row) => (
                    <li key={row.key} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                      <Select value={row.predecessorId} onValueChange={(v) => updateDepRow(row.key, { predecessorId: v })}>
                        <SelectTrigger aria-label="Tarea predecesora" className="h-8 min-w-40 flex-1">
                          <SelectValue placeholder="Predecesora…" />
                        </SelectTrigger>
                        <SelectContent className="max-h-56">
                          {predecessorOptions.map((t) => (
                            <SelectItem key={t.id} value={t.id}>{t.title}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select value={row.type} onValueChange={(v) => updateDepRow(row.key, { type: v })}>
                        <SelectTrigger aria-label="Tipo de dependencia" className="h-8 w-36">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(Object.keys(DEP_TYPE_LABELS) as Array<keyof typeof DEP_TYPE_LABELS>).map((t) => (
                            <SelectItem key={t} value={t}>{DEP_TYPE_LABELS[t]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        type="number" min="-365" max="365" step="1"
                        value={row.lagDays} className="h-8 w-20"
                        aria-label="Retardo (días laborables)"
                        onChange={(e) => updateDepRow(row.key, { lagDays: e.target.value })} />
                      <span className="text-xs text-muted-foreground">días</span>
                      <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive"
                        aria-label="Quitar dependencia" onClick={() => removeDepRow(row.key)}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {editing && ganttQ.isLoading && projectId !== null && (
                <p className="text-xs text-muted-foreground">Cargando dependencias actuales…</p>
              )}
            </div>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear tarea"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
