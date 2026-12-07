"use client";
// Nexo TI — formulario de creación/edición de proyectos (Dialog)
// v4.2 (RF-83): calendario laboral del proyecto — días laborables y feriados
// que alimentan el cálculo CPM del diagrama de Gantt.
// v4.3 (RF-85): tarifa por hora-hombre y presupuesto declarado (BAC) que
// alimentan los indicadores de valor ganado (EVM) del proyecto.
import { useState, type FormEvent } from "react";
import { CalendarPlus, Loader2, X } from "lucide-react";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Badge } from "@/components/ui/badge";
import { priorityOptions, projectStatusOptions } from "@/lib/nexoti/constants";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import type { Project, Site, User , ListResponse } from "@/lib/nexoti/types";

const NONE = "none";

interface ProjectFormState {
  name: string;
  description: string;
  status: string;
  priority: string;
  managerId: string;
  siteId: string;
  startDate: string;
  endDate: string;
  progress: number;
  // ---- v4.2 Calendario laboral ----
  workingDays: number[]; // ISO: 1=lunes … 7=domingo
  holidays: string[]; // "YYYY-MM-DD"
  // ---- v4.3 EVM ----
  hourlyRate: string; // tarifa h-hombre para estimar AC
  budgetBAC: string; // presupuesto declarado
}

const emptyForm: ProjectFormState = {
  name: "",
  description: "",
  status: "planificacion",
  priority: "media",
  managerId: NONE,
  siteId: NONE,
  startDate: "",
  endDate: "",
  progress: 0,
  workingDays: [1, 2, 3, 4, 5],
  holidays: [],
  hourlyRate: "",
  budgetBAC: "",
};

/** Etiquetas cortas de los días (1=lunes … 7=domingo) */
const DAY_LABELS = ["L", "M", "X", "J", "V", "S", "D"];

/** toggle de un día laborable */
function toggleDay(days: number[], day: number): number[] {
  const has = days.includes(day);
  if (has && days.length === 1) return days; // mínimo un día laborable
  return has ? days.filter((d) => d !== day) : [...days, day].sort((a, b) => a - b);
}

/** Parsea un monto del formulario ("" → null, redondeado a 2 decimales) */
function moneyOrNull(v: string): number | null {
  const t = v.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

interface ProjectFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Proyecto a editar; si es null, el formulario crea uno nuevo */
  project?: Project | null;
}

interface ProjectFormBody {
  name: string;
  description: string | null;
  status: string;
  priority: string;
  managerId: string | null;
  siteId: string | null;
  startDate: string | null;
  endDate: string | null;
  progress: number;
  // ---- v4.2 Calendario laboral ----
  workingDays: string;
  holidays: string[];
  // ---- v4.3 EVM ----
  hourlyRate: number | null;
  budgetBAC: number | null;
}

/** Mapea un proyecto existente al estado del formulario */
function formFromProject(project: Project): ProjectFormState {
  return {
    name: project.name,
    description: project.description ?? "",
    status: project.status,
    priority: project.priority,
    managerId: project.managerId ?? NONE,
    siteId: project.siteId ?? NONE,
    startDate: project.startDate ? project.startDate.slice(0, 10) : "",
    endDate: project.endDate ? project.endDate.slice(0, 10) : "",
    progress: project.progress,
    workingDays: (project.workingDays ?? "1,2,3,4,5")
      .split(",")
      .map((d) => Number(d.trim()))
      .filter((d) => d >= 1 && d <= 7),
    holidays: Array.isArray(project.holidays) ? project.holidays : [],
    hourlyRate: project.hourlyRate != null ? String(project.hourlyRate) : "",
    budgetBAC: project.budgetBAC != null ? String(project.budgetBAC) : "",
  };
}

export function ProjectForm({ open, onOpenChange, project }: ProjectFormProps) {
  const editing = Boolean(project);
  const [form, setForm] = useState<ProjectFormState>(emptyForm);

  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const usersQ = useList<ListResponse<User>>(["users"], "/api/users");

  const createMut = useCreate<ProjectFormBody, Project>("/api/projects", ["projects"], {
    onSuccessMessage: "Proyecto creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<ProjectFormBody, Project>("/api/projects", ["projects"], {
    onSuccessMessage: "Proyecto actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${open ? "open" : "closed"}:${project?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && project ? formFromProject(project) : emptyForm);
  }

  const set = <K extends keyof ProjectFormState>(key: K, value: ProjectFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body: ProjectFormBody = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      status: form.status,
      priority: form.priority,
      managerId: form.managerId === NONE ? null : form.managerId,
      siteId: form.siteId === NONE ? null : form.siteId,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      progress: form.progress,
      workingDays: form.workingDays.join(","),
      holidays: form.holidays,
      // v4.3: EVM — "" → null (limpia), redondeo a 2 decimales
      hourlyRate: moneyOrNull(form.hourlyRate),
      budgetBAC: moneyOrNull(form.budgetBAC),
    };

    if (editing && project) {
      updateMut.mutate({ id: project.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const selectsLoading = sitesQ.isLoading || usersQ.isLoading;

  // ---- v4.2: alta de feriados ----
  const [holidayInput, setHolidayInput] = useState("");
  const addHoliday = () => {
    const value = holidayInput.trim();
    if (!value || form.holidays.includes(value) || form.holidays.length >= 60) return;
    set("holidays", [...form.holidays, value].sort());
    setHolidayInput("");
  };
  const removeHoliday = (iso: string) =>
    set("holidays", form.holidays.filter((h) => h !== iso));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar proyecto ${project?.code ?? ""}` : "Nuevo proyecto"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos, responsables y avance del proyecto."
              : "Registra un nuevo proyecto o iniciativa de TI."}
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
              <Label htmlFor="project-name">Nombre *</Label>
              <Input id="project-name" value={form.name} maxLength={120} required
                onChange={(e) => set("name", e.target.value)}
                placeholder="Migración de correo corporativo…" />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="project-description">Descripción</Label>
              <Textarea id="project-description" value={form.description} rows={3} maxLength={2000}
                onChange={(e) => set("description", e.target.value)}
                placeholder="Objetivo, alcance y entregables del proyecto…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="project-status">Estado</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="project-status" aria-label="Estado del proyecto">
                  <SelectValue placeholder="Selecciona un estado" />
                </SelectTrigger>
                <SelectContent>
                  {projectStatusOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="project-priority">Prioridad</Label>
              <Select value={form.priority} onValueChange={(v) => set("priority", v)}>
                <SelectTrigger id="project-priority" aria-label="Prioridad del proyecto">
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
              <Label htmlFor="project-manager">Responsable</Label>
              <Select value={form.managerId} onValueChange={(v) => set("managerId", v)}>
                <SelectTrigger id="project-manager" aria-label="Responsable del proyecto">
                  <SelectValue placeholder="Selecciona un responsable" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin responsable</SelectItem>
                  {(usersQ.data?.data ?? []).map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="project-site">Sede</Label>
              <Select value={form.siteId} onValueChange={(v) => set("siteId", v)}>
                <SelectTrigger id="project-site" aria-label="Sede del proyecto">
                  <SelectValue placeholder="Selecciona una sede" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin sede</SelectItem>
                  {(sitesQ.data?.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="project-start-date">Fecha de inicio</Label>
              <Input id="project-start-date" type="date" value={form.startDate}
                onChange={(e) => set("startDate", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="project-end-date">Fecha de fin</Label>
              <Input id="project-end-date" type="date" value={form.endDate}
                onChange={(e) => set("endDate", e.target.value)} />
            </div>

            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-medium">
                Progreso <span className="ml-1 font-mono text-xs text-muted-foreground tabular-nums">{form.progress}%</span>
              </legend>
              <Slider
                value={[form.progress]}
                onValueChange={(v) => set("progress", v[0] ?? 0)}
                min={0}
                max={100}
                step={5}
                aria-label="Progreso del proyecto (porcentaje)"
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
            </fieldset>

            {/* ==================== v4.2 · Calendario laboral ==================== */}
            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-medium">Calendario laboral</legend>
              <p className="text-xs text-muted-foreground">
                Días que cuentan para el cronograma: la ruta crítica y las fechas del Gantt avanzan solo en días laborables.
              </p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Días laborables">
                {DAY_LABELS.map((letter, i) => {
                  const day = i + 1;
                  const active = form.workingDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={active}
                      aria-label={`${active ? "Quitar" : "Añadir"} el día ${letter} como laborable`}
                      onClick={() => set("workingDays", toggleDay(form.workingDays, day))}
                      className={`h-9 w-9 rounded-md border text-sm font-medium transition-colors ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input bg-background text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {letter}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2">
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="project-holiday">Feriado (no laborable)</Label>
                    <Input
                      id="project-holiday" type="date" value={holidayInput}
                      onChange={(e) => setHolidayInput(e.target.value)}
                    />
                  </div>
                  <Button type="button" variant="outline" onClick={addHoliday} disabled={!holidayInput.trim()}>
                    <CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Añadir
                  </Button>
                </div>
                {form.holidays.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Feriados del proyecto">
                    {form.holidays.map((iso) => (
                      <li key={iso}>
                        <Badge variant="outline" className="gap-1 py-1">
                          {iso}
                          <button
                            type="button" aria-label={`Quitar feriado ${iso}`}
                            className="ml-0.5 rounded-full p-0.5 hover:bg-muted"
                            onClick={() => removeHoliday(iso)}
                          >
                            <X className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Sin feriados registrados. Añade festivos locales para que el Gantt los respete.
                  </p>
                )}
              </div>
            </fieldset>

            {/* ==================== v4.3 · Costos y presupuesto (EVM) ==================== */}
            <fieldset className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-medium">Costos y presupuesto (EVM)</legend>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="project-hourly-rate">Tarifa por hora-hombre</Label>
                  <Input id="project-hourly-rate" type="number" min="0" step="0.01"
                    value={form.hourlyRate}
                    onChange={(e) => set("hourlyRate", e.target.value)} placeholder="65" />
                  <p className="text-xs text-muted-foreground">
                    Usada para estimar el costo real (AC) de tareas con horas registradas y sin costo real explícito.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="project-budget-bac">Presupuesto declarado (BAC)</Label>
                  <Input id="project-budget-bac" type="number" min="0" step="0.01"
                    value={form.budgetBAC}
                    onChange={(e) => set("budgetBAC", e.target.value)} placeholder="5000" />
                  <p className="text-xs text-muted-foreground">
                    Referencia de presupuesto total; el BAC operativo se calcula como la suma de
                    costos presupuestados de las tareas.
                  </p>
                </div>
              </div>
            </fieldset>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear proyecto"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
