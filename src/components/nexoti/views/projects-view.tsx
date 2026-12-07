"use client";
// Nexo TI — vista de Proyectos y Tareas (tabs: tarjetas de proyectos / tabla de tareas /
// diagrama de Gantt v4.2 con ruta crítica y línea base)
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Activity, AlertTriangle, ArrowUpCircle, Building2, CalendarDays, CheckCheck, CheckCircle2, ChevronLeft,
  ChevronRight, ClipboardList, Database, Download, Eye, FileImage, FileSpreadsheet, FileText,
  FolderKanban, Gauge, GanttChart as GanttChartIcon,
  History, Inbox, ListChecks, Loader2, MoreHorizontal, Pencil, Pin, Plus, RefreshCw, Rocket, ShieldCheck,
  Trash2, User as UserIcon, Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink,
} from "@/components/ui/pagination";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GanttChart, GanttChartSkeleton } from "@/components/nexoti/gantt/gantt-chart";
import { IndicatorsPanel } from "@/components/nexoti/gantt/indicators-panel";
import { ProjectForm } from "@/components/nexoti/project-form";
import { TaskForm } from "@/components/nexoti/task-form";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  PRIORITIES, PROJECT_STATUS, RECURRENCES, TASK_STATUS, TASK_TYPES,
  genericStatusBadge, label, priorityBadge, priorityOptions, projectStatusOptions,
  taskStatusOptions, taskTypeOptions,
} from "@/lib/nexoti/constants";
import { exportCsv, fmtDate, apiGet, apiPatch, apiPost } from "@/lib/nexoti/api";
import { exportGanttPng } from "@/lib/nexoti/gantt-export-png";
import { useDetail, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import type {
  GanttData,
  GanttTask,
  TaskScheduleResponse,
  TaskScheduleSnapshot,
} from "@/lib/nexoti/gantt-types";
import type { Project, Site, Task, User , ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 12;
const MS_DAY = 86400000;

/** Icono por tipo de tarea */
const TASK_TYPE_ICONS: Record<string, LucideIcon> = {
  tarea: ClipboardList,
  mantenimiento_preventivo: Wrench,
  respaldo: Database,
  prueba_restauracion: History,
  parcheo: ArrowUpCircle,
  revision_seguridad: ShieldCheck,
};

const OVERDUE_BADGE =
  "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900";
const RECURRENCE_BADGE =
  "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900";

/** Tarea vencida: fecha pasada y estado pendiente/en_progreso */
function isTaskOverdue(t: Pick<Task, "dueDate" | "status">): boolean {
  if (!t.dueDate) return false;
  if (t.status !== "pendiente" && t.status !== "en_progreso") return false;
  return new Date(t.dueDate).getTime() < Date.now();
}

/** Etiquetas y colores del semáforo de salud del cronograma (RF-81) */
const HEALTH_LABELS: Record<string, string> = {
  verde: "Salud: verde", ambar: "Salud: ámbar", rojo: "Salud: rojo", sin_datos: "Sin planificación",
};
const HEALTH_CLASSES: Record<string, string> = {
  verde: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900",
  ambar: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  rojo: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  sin_datos: "bg-muted text-muted-foreground border-border",
};

/** Ventana de páginas para el paginador (con elipsis) */
function pageRange(current: number, total: number): (number | "ellipsis")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total, current - 1, current, current + 1]);
  const sorted = [...set].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | "ellipsis")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - (sorted[i - 1] as number) > 1) out.push("ellipsis");
    out.push(p);
  });
  return out;
}

export function ProjectsView() {
  const qc = useQueryClient();

  // ---- Filtros: proyectos ----
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("todos");
  const [siteId, setSiteId] = useState("todos");

  // ---- Filtros: tareas ----
  const [tqInput, setTqInput] = useState("");
  const [tq, setTq] = useState("");
  const [tStatus, setTStatus] = useState("todos");
  const [tType, setTType] = useState("todos");
  const [tPriority, setTPriority] = useState("todos");
  const [tAssigneeId, setTAssigneeId] = useState("todos");

  // ---- Estado de UI ----
  const [taskPage, setTaskPage] = useState(1);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectFormOpen, setProjectFormOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [deleteProject, setDeleteProject] = useState<Project | null>(null);
  const [taskFormOpen, setTaskFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [deleteTask, setDeleteTask] = useState<Task | null>(null);
  const [taskFormProjectId, setTaskFormProjectId] = useState<string | null>(null);

  // ---- v4.2: pestaña Gantt ----
  const [activeTab, setActiveTab] = useState("proyectos");
  const [ganttProjectId, setGanttProjectId] = useState<string | null>(null);
  /** tarea del Gantt seleccionada (abre su Sheet de detalle) */
  const [ganttTaskId, setGanttTaskId] = useState<string | null>(null);

  // Búsqueda con debounce (independiente por tab)
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);
  useEffect(() => {
    const t = setTimeout(() => setTq(tqInput), 300);
    return () => clearTimeout(t);
  }, [tqInput]);

  // Al cambiar filtros de tareas se vuelve a la primera página (ajuste durante
  // render — patrón recomendado por React en lugar de efecto)
  const taskFiltersKey = `${tq}|${tStatus}|${tType}|${tPriority}|${tAssigneeId}`;
  const [prevTaskFiltersKey, setPrevTaskFiltersKey] = useState(taskFiltersKey);
  if (prevTaskFiltersKey !== taskFiltersKey) {
    setPrevTaskFiltersKey(taskFiltersKey);
    setTaskPage(1);
  }

  // ---- Datos ----
  const projectsQ = useList<ListResponse<Project>>(["projects"], "/api/projects", { q, status, siteId });
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const agentsQ = useList<ListResponse<User>>(["users"], "/api/users", { role: "agente" });
  const tasksQ = useList<ListResponse<Task>>(
    ["tasks"], "/api/tasks",
    { q: tq, status: tStatus, type: tType, priority: tPriority, assigneeId: tAssigneeId }
  );

  const removeProjectMut = useRemove("/api/projects", ["projects"], {
    onSuccessMessage: "Proyecto eliminado correctamente",
    onDone: () => {
      // las tareas del proyecto quedan desvinculadas → refrescar listado de tareas
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["indicators"] });
      if (deleteProject && ganttProjectId === deleteProject.id) setGanttProjectId(null);
      if (deleteProject && selectedProjectId === deleteProject.id) setSelectedProjectId(null);
      setDeleteProject(null);
    },
  });
  const removeTaskMut = useRemove("/api/tasks", ["tasks"], {
    onSuccessMessage: "Tarea eliminada correctamente",
    onDone: () => {
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["indicators"] });
      setDeleteTask(null);
    },
  });
  const completeTaskMut = useUpdate<{ status: string; completedAt: string }>("/api/tasks", ["tasks"], {
    onSuccessMessage: "Tarea marcada como hecha",
    onDone: () => {
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["indicators"] });
    },
  });

  const projects = projectsQ.data?.data ?? [];
  const tasks = tasksQ.data?.data ?? [];
  const taskTotal = tasks.length;
  const taskTotalPages = Math.max(1, Math.ceil(taskTotal / PAGE_SIZE));
  const pageTasks = useMemo(
    () => tasks.slice((taskPage - 1) * PAGE_SIZE, taskPage * PAGE_SIZE),
    [tasks, taskPage]
  );

  // ---- KPIs Proyectos ----
  const prjKpis = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const in7d = todayStart.getTime() + 7 * MS_DAY;
    const activos = projects.filter((p) => p.status === "activo");
    return {
      activos: activos.length,
      completados: projects.filter((p) => p.status === "completado").length,
      enRiesgo: activos.filter(
        (p) => p.endDate !== null && p.endDate !== undefined && new Date(p.endDate).getTime() < in7d
      ).length,
      promedioProgreso: activos.length > 0
        ? Math.round(activos.reduce((sum, p) => sum + p.progress, 0) / activos.length)
        : 0,
    };
  }, [projects]);

  // ---- KPIs Tareas ----
  const taskKpis = useMemo(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const abiertas = tasks.filter((t) => t.status === "pendiente" || t.status === "en_progreso");
    return {
      pendientes: abiertas.length,
      vencidas: abiertas.filter((t) => t.dueDate && new Date(t.dueDate).getTime() < now.getTime()).length,
      recurrentesPend: abiertas.filter((t) => t.recurrence !== "unica").length,
      hechasMes: tasks.filter(
        (t) => t.completedAt && new Date(t.completedAt).getTime() >= startOfMonth
      ).length,
    };
  }, [tasks]);

  const siteOptions = useMemo(
    () => (sitesQ.data?.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    [sitesQ.data]
  );
  const agentOptions = useMemo(
    () => (agentsQ.data?.data ?? []).map((u) => ({ value: u.id, label: u.name })),
    [agentsQ.data]
  );

  // ---- Acciones ----
  const openCreateProject = () => {
    setEditingProject(null);
    setProjectFormOpen(true);
  };
  const openEditProject = (project: Project) => {
    setEditingProject(project);
    setProjectFormOpen(true);
  };
  const openCreateTask = () => {
    setEditingTask(null);
    setTaskFormProjectId(null);
    setTaskFormOpen(true);
  };
  const openEditTask = (task: Task) => {
    setEditingTask(task);
    setTaskFormProjectId(null);
    setTaskFormOpen(true);
  };
  const openNewTaskForProject = (projectId: string) => {
    setEditingTask(null);
    setTaskFormProjectId(projectId);
    setTaskFormOpen(true);
  };
  const handleCompleteTask = (task: Task) => {
    completeTaskMut.mutate({ id: task.id, status: "hecha", completedAt: new Date().toISOString() });
  };
  /** abre la pestaña Gantt con un proyecto concreto (desde tarjeta o detalle) */
  const openInGantt = (projectId: string) => {
    setGanttProjectId(projectId);
    setActiveTab("gantt");
  };
  const handleExportTasks = () => {
    if (tasks.length === 0) return;
    exportCsv(
      "tareas-nexoti.csv",
      ["Título", "Tipo", "Estado", "Prioridad", "Asignado", "Proyecto", "Recurrencia", "Vencimiento", "Vencida", "Horas"],
      tasks.map((t) => [
        t.title,
        label(TASK_TYPES, t.type),
        label(TASK_STATUS, t.status),
        label(PRIORITIES, t.priority),
        t.assignee?.name ?? "Sin asignar",
        t.project ? `${t.project.code} — ${t.project.name}` : "",
        label(RECURRENCES, t.recurrence),
        t.dueDate ? t.dueDate.slice(0, 10) : "",
        isTaskOverdue(t) ? "Sí" : "",
        t.hoursSpent ?? "",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasProjectFilters = q !== "" || status !== "todos" || siteId !== "todos";
  const hasTaskFilters =
    tq !== "" || tStatus !== "todos" || tType !== "todos" || tPriority !== "todos" || tAssigneeId !== "todos";

  return (
    <>
      <PageHeader
        title="Proyectos y tareas"
        description="Iniciativas del área de TI, mantenimientos preventivos y actividades recurrentes."
        actions={<ContextualHelp modulo="projects" />}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="proyectos" className="gap-1.5">
            <FolderKanban className="h-4 w-4" aria-hidden="true" /> Proyectos
          </TabsTrigger>
          <TabsTrigger value="tareas" className="gap-1.5">
            <ListChecks className="h-4 w-4" aria-hidden="true" /> Tareas
          </TabsTrigger>
          <TabsTrigger value="gantt" className="gap-1.5">
            <GanttChartIcon className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">Diagrama de Gantt</span>
            <span className="sm:hidden">Gantt</span>
          </TabsTrigger>
        </TabsList>

        {/* ==================== TAB PROYECTOS ==================== */}
        <TabsContent value="proyectos" className="space-y-4">
          <section aria-label="Resumen de proyectos" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard title="Activos" value={prjKpis.activos} icon={Rocket} tone="info" loading={projectsQ.isLoading} hint="En ejecución" />
            <KpiCard title="Completados" value={prjKpis.completados} icon={CheckCircle2} tone="success" loading={projectsQ.isLoading} hint="Finalizados" />
            <KpiCard title="En riesgo" value={prjKpis.enRiesgo} icon={AlertTriangle} tone="danger" loading={projectsQ.isLoading} hint="Terminan en ≤ 7 días" />
            <KpiCard title="Progreso promedio" value={`${prjKpis.promedioProgreso}%`} icon={Gauge} loading={projectsQ.isLoading} hint="Proyectos activos" />
          </section>

          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <FilterBar
              q={qInput}
              onQ={setQInput}
              filters={[
                { key: "status", value: status, onChange: setStatus, options: projectStatusOptions, placeholder: "Estado" },
                { key: "siteId", value: siteId, onChange: setSiteId, options: siteOptions, placeholder: "Sede" },
              ]}
            />
            <Button onClick={openCreateProject} className="shrink-0">
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo proyecto
            </Button>
          </div>

          {projectsQ.isError ? (
            <EmptyState
              icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
              title="Error al cargar los proyectos"
              description={projectsQ.error instanceof Error ? projectsQ.error.message : "Inténtalo de nuevo."}
              action={
                <Button variant="outline" onClick={() => projectsQ.refetch()}>
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
                </Button>
              }
            />
          ) : projectsQ.isLoading ? (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
              {Array.from({ length: 6 }).map((_, i) => (
                <Card key={i}>
                  <CardContent className="space-y-3 p-4 sm:p-5">
                    <Skeleton className="h-3.5 w-20" />
                    <Skeleton className="h-5 w-3/4" />
                    <div className="flex gap-2">
                      <Skeleton className="h-5 w-16" />
                      <Skeleton className="h-5 w-14" />
                    </div>
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-2 w-full" />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : projects.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="h-8 w-8" aria-hidden="true" />}
              title={hasProjectFilters ? "Sin resultados" : "Aún no hay proyectos"}
              description={
                hasProjectFilters
                  ? "Ningún proyecto coincide con los filtros aplicados."
                  : "Registra el primer proyecto o iniciativa de TI para comenzar."
              }
              action={
                hasProjectFilters ? (
                  <Button variant="outline" size="sm" onClick={() => { setQInput(""); setStatus("todos"); setSiteId("todos"); }}>
                    Limpiar filtros
                  </Button>
                ) : (
                  <Button size="sm" onClick={openCreateProject}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo proyecto
                  </Button>
                )
              }
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {projects.map((p) => (
                <ProjectCard
                  key={p.id}
                  project={p}
                  onView={() => setSelectedProjectId(p.id)}
                  onEdit={() => openEditProject(p)}
                  onDelete={() => setDeleteProject(p)}
                  onGantt={() => openInGantt(p.id)}
                />
              ))}
            </div>
          )}
        </TabsContent>

        {/* ==================== TAB TAREAS ==================== */}
        <TabsContent value="tareas" className="space-y-4">
          <section aria-label="Resumen de tareas" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard title="Pendientes" value={taskKpis.pendientes} icon={ClipboardList} tone="info" loading={tasksQ.isLoading} hint="Incluye en progreso" />
            <KpiCard title="Vencidas" value={taskKpis.vencidas} icon={AlertTriangle} tone="danger" loading={tasksQ.isLoading} hint="Fecha límite pasada" />
            <KpiCard title="Recurrentes pendientes" value={taskKpis.recurrentesPend} icon={RefreshCw} tone="warning" loading={tasksQ.isLoading} hint="Mantenimientos y respaldos" />
            <KpiCard title="Hechas este mes" value={taskKpis.hechasMes} icon={CheckCheck} tone="success" loading={tasksQ.isLoading} hint="Completadas en el mes" />
          </section>

          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <FilterBar
              q={tqInput}
              onQ={setTqInput}
              filters={[
                { key: "status", value: tStatus, onChange: setTStatus, options: taskStatusOptions, placeholder: "Estado" },
                { key: "type", value: tType, onChange: setTType, options: taskTypeOptions, placeholder: "Tipo" },
                { key: "priority", value: tPriority, onChange: setTPriority, options: priorityOptions, placeholder: "Prioridad" },
                { key: "assigneeId", value: tAssigneeId, onChange: setTAssigneeId, options: agentOptions, placeholder: "Asignado" },
              ]}
            />
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="outline" onClick={handleExportTasks} disabled={taskTotal === 0}>
                <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
              </Button>
              <Button onClick={openCreateTask}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva tarea
              </Button>
            </div>
          </div>

          {tasksQ.isError ? (
            <EmptyState
              icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
              title="Error al cargar las tareas"
              description={tasksQ.error instanceof Error ? tasksQ.error.message : "Inténtalo de nuevo."}
              action={
                <Button variant="outline" onClick={() => tasksQ.refetch()}>
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
                </Button>
              }
            />
          ) : tasksQ.isLoading ? (
            <TableSkeleton rows={8} cols={8} />
          ) : taskTotal === 0 ? (
            <EmptyState
              icon={<ClipboardList className="h-8 w-8" aria-hidden="true" />}
              title={hasTaskFilters ? "Sin resultados" : "Aún no hay tareas"}
              description={
                hasTaskFilters
                  ? "Ninguna tarea coincide con los filtros aplicados."
                  : "Registra la primera tarea, mantenimiento o actividad recurrente."
              }
              action={
                hasTaskFilters ? (
                  <Button variant="outline" size="sm" onClick={() => { setTqInput(""); setTStatus("todos"); setTType("todos"); setTPriority("todos"); setTAssigneeId("todos"); }}>
                    Limpiar filtros
                  </Button>
                ) : (
                  <Button size="sm" onClick={openCreateTask}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva tarea
                  </Button>
                )
              }
            />
          ) : (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-lg border">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="min-w-48">Título</TableHead>
                        <TableHead className="hidden md:table-cell">Tipo</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead className="hidden sm:table-cell">Prioridad</TableHead>
                        <TableHead className="hidden md:table-cell">Asignado</TableHead>
                        <TableHead className="hidden lg:table-cell">Proyecto</TableHead>
                        <TableHead className="hidden lg:table-cell">Recurrencia</TableHead>
                        <TableHead>Vencimiento</TableHead>
                        <TableHead className="hidden xl:table-cell text-right">Horas</TableHead>
                        <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageTasks.map((t) => {
                        const overdue = isTaskOverdue(t);
                        const TypeIcon = TASK_TYPE_ICONS[t.type] ?? ClipboardList;
                        return (
                          <TableRow
                            key={t.id}
                            className={overdue ? "bg-red-50/50 dark:bg-red-950/20" : undefined}
                          >
                            <TableCell className="max-w-64">
                              <span className="flex items-center gap-2">
                                <TypeIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span className="block truncate font-medium" title={t.title}>{t.title}</span>
                              </span>
                            </TableCell>
                            <TableCell className="hidden md:table-cell whitespace-nowrap text-muted-foreground">
                              {label(TASK_TYPES, t.type)}
                            </TableCell>
                            <TableCell>
                              <StatusBadge dict={TASK_STATUS} value={t.status} colorMap={genericStatusBadge} />
                            </TableCell>
                            <TableCell className="hidden sm:table-cell">
                              <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
                            </TableCell>
                            <TableCell className="hidden md:table-cell max-w-36">
                              {t.assignee ? (
                                <span className="block truncate" title={t.assignee.name}>{t.assignee.name}</span>
                              ) : (
                                <span className="text-muted-foreground">Sin asignar</span>
                              )}
                            </TableCell>
                            <TableCell className="hidden lg:table-cell max-w-44">
                              {t.project ? (
                                <span className="block truncate" title={`${t.project.code} — ${t.project.name}`}>
                                  <span className="font-mono text-xs text-muted-foreground">{t.project.code}</span>
                                  <span className="ml-1">{t.project.name}</span>
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="hidden lg:table-cell whitespace-nowrap">
                              {t.recurrence !== "unica" ? (
                                <Badge variant="outline" className={`gap-1 ${RECURRENCE_BADGE}`}>
                                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                                  {label(RECURRENCES, t.recurrence)}
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">{label(RECURRENCES, t.recurrence)}</span>
                              )}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {t.dueDate ? (
                                <span className="inline-flex flex-wrap items-center gap-1.5">
                                  {fmtDate(t.dueDate)}
                                  {overdue && (
                                    <Badge variant="outline" className={OVERDUE_BADGE}>Vencida</Badge>
                                  )}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="hidden xl:table-cell text-right tabular-nums">
                              {t.hoursSpent !== null && t.hoursSpent !== undefined ? t.hoursSpent : "—"}
                            </TableCell>
                            <TableCell className="text-right">
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    aria-label={`Acciones de ${t.title}`}
                                  >
                                    <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {t.status !== "hecha" && t.status !== "cancelada" && (
                                    <DropdownMenuItem onClick={() => handleCompleteTask(t)}>
                                      <CheckCheck aria-hidden="true" /> Marcar como hecha
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuItem onClick={() => openEditTask(t)}>
                                    <Pencil aria-hidden="true" /> Editar
                                  </DropdownMenuItem>
                                  <DropdownMenuItem variant="destructive" onClick={() => setDeleteTask(t)}>
                                    <Trash2 aria-hidden="true" /> Eliminar
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Mostrando {taskTotal === 0 ? 0 : (taskPage - 1) * PAGE_SIZE + 1}–{Math.min(taskPage * PAGE_SIZE, taskTotal)} de {taskTotal} tareas
                </p>
                {taskTotalPages > 1 && (
                  <Pagination className="mx-0 w-auto justify-start sm:justify-end">
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationLink
                          href="#"
                          size="default"
                          aria-disabled={taskPage === 1}
                          aria-label="Página anterior"
                          className={taskPage === 1 ? "pointer-events-none opacity-50" : ""}
                          onClick={(e) => {
                            e.preventDefault();
                            setTaskPage((p) => Math.max(1, p - 1));
                          }}
                        >
                          <ChevronLeft aria-hidden="true" />
                          <span className="hidden sm:block">Anterior</span>
                        </PaginationLink>
                      </PaginationItem>
                      {pageRange(taskPage, taskTotalPages).map((p, i) =>
                        p === "ellipsis" ? (
                          <PaginationItem key={`ellipsis-${i}`}>
                            <PaginationEllipsis />
                          </PaginationItem>
                        ) : (
                          <PaginationItem key={p}>
                            <PaginationLink
                              href="#"
                              isActive={p === taskPage}
                              onClick={(e) => {
                                e.preventDefault();
                                setTaskPage(p);
                              }}
                            >
                              {p}
                            </PaginationLink>
                          </PaginationItem>
                        )
                      )}
                      <PaginationItem>
                        <PaginationLink
                          href="#"
                          size="default"
                          aria-disabled={taskPage === taskTotalPages}
                          aria-label="Página siguiente"
                          className={taskPage === taskTotalPages ? "pointer-events-none opacity-50" : ""}
                          onClick={(e) => {
                            e.preventDefault();
                            setTaskPage((p) => Math.min(taskTotalPages, p + 1));
                          }}
                        >
                          <span className="hidden sm:block">Siguiente</span>
                          <ChevronRight aria-hidden="true" />
                        </PaginationLink>
                      </PaginationItem>
                    </PaginationContent>
                  </Pagination>
                )}
              </div>
            </div>
          )}
        </TabsContent>

        {/* ==================== TAB GANTT (v4.2) ==================== */}
        <TabsContent value="gantt" className="space-y-4">
          <GanttTabPanel
            projects={projects}
            projectsLoading={projectsQ.isLoading}
            selectedId={ganttProjectId}
            onSelect={setGanttProjectId}
            onOpenTask={(id) => setGanttTaskId(id)}
          />
        </TabsContent>
      </Tabs>

      {/* ---- Formularios ---- */}
      <ProjectForm open={projectFormOpen} onOpenChange={setProjectFormOpen} project={editingProject} />
      <TaskForm
        open={taskFormOpen}
        onOpenChange={setTaskFormOpen}
        task={editingTask}
        defaultProjectId={taskFormProjectId}
      />

      {/* ---- Confirmación: eliminar proyecto ---- */}
      <AlertDialog open={Boolean(deleteProject)} onOpenChange={(o) => !o && setDeleteProject(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar proyecto {deleteProject?.code ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el proyecto del sistema. Las tareas asociadas quedarán sin vínculo
              de proyecto. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeProjectMut.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={removeProjectMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteProject) removeProjectMut.mutate(deleteProject.id);
              }}
            >
              {removeProjectMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ---- Confirmación: eliminar tarea ---- */}
      <AlertDialog open={Boolean(deleteTask)} onOpenChange={(o) => !o && setDeleteTask(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la tarea seleccionada?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará «{deleteTask?.title ?? ""}». Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeTaskMut.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={removeTaskMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTask) removeTaskMut.mutate(deleteTask.id);
              }}
            >
              {removeTaskMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ---- Sheet de detalle de proyecto ---- */}
      <ProjectDetailSheet
        projectId={selectedProjectId}
        onOpenChange={(o) => !o && setSelectedProjectId(null)}
        onNewTask={openNewTaskForProject}
        onOpenGantt={openInGantt}
      />

      {/* ---- Sheet de detalle de tarea del Gantt (v4.2) ---- */}
      <GanttTaskDetailSheet
        taskId={ganttTaskId}
        onClose={() => setGanttTaskId(null)}
        onEdit={(t) => {
          setGanttTaskId(null);
          openEditTask(t);
        }}
      />
    </>
  );
}

// ==================== Panel de la pestaña Gantt (v4.2) ====================

function GanttTabPanel({
  projects, projectsLoading, selectedId, onSelect, onOpenTask,
}: {
  projects: Project[];
  projectsLoading: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const qc = useQueryClient();
  const [pinning, setPinning] = useState(false);
  // v4.3 (F7): edición por arrastre — reprogramación en vuelo (guarda contra
  // drops concurrentes mientras viaja un POST /schedule)
  const [scheduling, setScheduling] = useState(false);
  // v4.3 (§7.3): segundo nivel de navegación dentro de la pestaña —
  // «Diagrama» (Gantt) | «Indicadores» (PERT/EVM). Ambas comparten el selector
  // de proyecto y el resumen de salud del encabezado.
  const [view, setView] = useState<"gantt" | "indicators">("gantt");
  // v4.3 (F8): exportación en curso (PNG en cliente · CSV/PDF descargados de la API)
  const [exporting, setExporting] = useState<"png" | "csv" | "pdf" | null>(null);

  const ganttQ = useQuery<GanttData>({
    queryKey: ["gantt", selectedId],
    queryFn: () => apiGet<GanttData>(`/api/projects/${selectedId}/gantt`),
    enabled: Boolean(selectedId),
  });

  // si aún no hay selección, preselecciona el primer proyecto disponible
  useEffect(() => {
    if (!selectedId && !projectsLoading && projects.length > 0) onSelect(projects[0].id);
  }, [selectedId, projectsLoading, projects, onSelect]);

  const handlePinBaseline = async () => {
    if (!selectedId || pinning) return;
    setPinning(true);
    try {
      const res = await apiPost<{ lockedAt: string; tasks: number }>(`/api/projects/${selectedId}/baseline`, {});
      toast.success(`Línea base fijada (${res.tasks} tareas) — ${fmtDate(res.lockedAt)}`);
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["indicators"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo fijar la línea base");
    } finally {
      setPinning(false);
    }
  };

  // ---- v4.3 F7: reprogramación por arrastre (mover/redimensionar/Alt+flechas) ----

  /** deshace la última reprogramación: PATCH con el snapshot previo del server */
  const undoSchedule = async (taskId: string, previous: TaskScheduleSnapshot) => {
    try {
      await apiPatch(`/api/tasks/${taskId}`, {
        constraintType: previous.constraintType,
        constraintDate: previous.constraintDate,
        durationValue: previous.durationValue,
        durationUnit: previous.durationUnit,
      });
      toast.success("Reprogramación deshecha");
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["indicators"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo deshacer la reprogramación");
    }
  };

  /**
   * Al soltar una barra o pulsar Alt+flechas: POST /api/tasks/[id]/schedule y
   * se pinta EXACTAMENTE el GanttData que devolvió el server (posición real
   * tras el recálculo CPM — fuente única de verdad). Sin confirmación previa
   * en desktop (doc F7): se aplica directo y el toast ofrece «Deshacer».
   */
  const handleTaskSchedule = async (
    taskId: string,
    change: { startDate?: string; durationDays?: number },
  ) => {
    if (!selectedId || scheduling) return;
    setScheduling(true);
    try {
      const res = await apiPost<TaskScheduleResponse>(`/api/tasks/${taskId}/schedule`, change);
      // actualización optimista-real: lo que devuelve el backend es lo que se ve
      qc.setQueryData(["gantt", selectedId], res.gantt);
      qc.invalidateQueries({ queryKey: ["gantt"] });
      qc.invalidateQueries({ queryKey: ["indicators"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast.success("Tarea reprogramada", {
        duration: 8000,
        action: {
          label: "Deshacer",
          onClick: () => {
            void undoSchedule(taskId, res.previous);
          },
        },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo reprogramar la tarea");
    } finally {
      setScheduling(false);
    }
  };

  const data = ganttQ.data;
  const summary = data?.summary;
  const taskTitle = (id: string): string =>
    data?.tasks.find((t) => t.id === id)?.title ?? id;

  // ---- v4.3 F8: exportaciones del cronograma (PNG cliente · CSV/PDF server) ----

  /** Descarga un archivo servido por la API (fetch + blob + <a download>).
   *  Respeta el nombre del Content-Disposition si el server lo envía. */
  const downloadFile = async (path: string, fallbackName: string): Promise<void> => {
    const res = await fetch(path);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || `Error ${res.status}`);
    }
    const blob = await res.blob();
    const cd = res.headers.get("Content-Disposition") ?? "";
    const m = /filename\*=UTF-8''([^;]+)/.exec(cd);
    const name = m ? decodeURIComponent(m[1]) : fallbackName;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Ejecuta una exportación: PNG se rastrea en el cliente (canvas dedicado),
   *  CSV/PDF se descargan de GET /api/projects/{id}/export?format=… */
  const handleExport = async (fmt: "png" | "csv" | "pdf") => {
    if (!selectedId || exporting || !data) return;
    setExporting(fmt);
    try {
      if (fmt === "png") {
        await exportGanttPng(data);
      } else {
        await downloadFile(
          `/api/projects/${selectedId}/export?format=${fmt}`,
          `${data.project.code}-cronograma.${fmt}`,
        );
      }
      toast.success("Exportación lista");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo exportar el cronograma");
    } finally {
      setExporting(null);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="w-full max-w-md space-y-1.5">
          <Label htmlFor="gantt-project" className="sr-only">Proyecto del cronograma</Label>
          <Select value={selectedId ?? ""} onValueChange={(v) => onSelect(v)}>
            <SelectTrigger id="gantt-project" aria-label="Proyecto del cronograma">
              <SelectValue placeholder={projectsLoading ? "Cargando proyectos…" : "Selecciona un proyecto"} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  <span className="font-mono text-xs text-muted-foreground">{p.code}</span> · {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {data && (
            <p className="text-xs text-muted-foreground">
              {summary?.durationDays ?? 0} días laborables · fin calculado {summary?.projectFinish ?? "—"}
              {data.project.baselineLockedAt && <> · línea base del {fmtDate(data.project.baselineLockedAt)}</>}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {summary && (
            <Badge variant="outline" className={`gap-1 ${HEALTH_CLASSES[summary.health] ?? HEALTH_CLASSES.sin_datos}`}>
              <Activity className="h-3 w-3" aria-hidden="true" />
              {HEALTH_LABELS[summary.health] ?? summary.health}
            </Badge>
          )}
          {/* toggle de segundo nivel: Diagrama | Indicadores (v4.3 §7.3) */}
          <div
            className="inline-flex rounded-md border bg-muted/40 p-0.5"
            role="group"
            aria-label="Vista del cronograma"
          >
            <button
              type="button"
              aria-pressed={view === "gantt"}
              onClick={() => setView("gantt")}
              className={cn(
                "inline-flex min-h-[30px] items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors",
                view === "gantt"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <GanttChartIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Diagrama
            </button>
            <button
              type="button"
              aria-pressed={view === "indicators"}
              onClick={() => setView("indicators")}
              className={cn(
                "inline-flex min-h-[30px] items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors",
                view === "indicators"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
              Indicadores
            </button>
          </div>
          {view === "gantt" && (
            <>
              <Button variant="outline" onClick={handlePinBaseline} disabled={!selectedId || pinning || ganttQ.isLoading}>
                {pinning ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Pin className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                Fijar línea base
              </Button>
              {/* v4.3 F8: grupo de exportación (PNG cliente · CSV/PDF server-side) */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    disabled={!selectedId || exporting !== null || ganttQ.isLoading || !data}
                    aria-label="Exportar cronograma como PNG, CSV o PDF"
                  >
                    {exporting ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                    )}
                    Exportar
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => void handleExport("png")}>
                    <FileImage className="mr-2 h-4 w-4" aria-hidden="true" />
                    PNG (imagen)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handleExport("csv")}>
                    <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
                    CSV (hoja de cálculo)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handleExport("pdf")}>
                    <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
                    PDF (documento)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </div>

      {/* Banner: ciclo detectado en las dependencias */}
      {data?.summary.hasCycle && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Ciclo en las dependencias</AlertTitle>
          <AlertDescription>
            <p className="mb-1">El cronograma no se puede calcular: hay dependencias circulares. Corrige estas relaciones:</p>
            <ul className="list-disc pl-4">
              {data.summary.cycleEdges.map((e, i) => (
                <li key={i}>{taskTitle(e.from)} → {taskTitle(e.to)} ({e.type}{e.lagDays ? ` ${e.lagDays > 0 ? "+" : ""}${e.lagDays}d` : ""})</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {/* Banner: tareas en modo compatibilidad v4.1 */}
      {data && data.summary.degradedCount > 0 && (
        <Alert>
          <History className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>{data.summary.degradedCount} {data.summary.degradedCount === 1 ? "tarea sin" : "tareas sin"} duración planificada</AlertTitle>
          <AlertDescription>
            Se muestran en modo compatibilidad como barras de 1 día ancladas a su vencimiento. Edítales la duración para integrarlas a la ruta crítica.
          </AlertDescription>
        </Alert>
      )}

      {view === "indicators" ? (
        !selectedId ? (
          <EmptyState
            icon={<Gauge className="h-8 w-8" aria-hidden="true" />}
            title={projectsLoading ? "Cargando proyectos…" : "Sin proyectos"}
            description={projectsLoading ? "Espere mientras se obtiene el listado." : "Crea un proyecto para comenzar a planificar su cronograma."}
          />
        ) : (
          <IndicatorsPanel projectId={selectedId} onOpenTask={onOpenTask} />
        )
      ) : ganttQ.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar el cronograma"
          description={ganttQ.error instanceof Error ? ganttQ.error.message : "Inténtalo de nuevo."}
          action={
            <Button variant="outline" onClick={() => ganttQ.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : !selectedId ? (
        <EmptyState
          icon={<GanttChartIcon className="h-8 w-8" aria-hidden="true" />}
          title={projectsLoading ? "Cargando proyectos…" : "Sin proyectos"}
          description={projectsLoading ? "Espere mientras se obtiene el listado." : "Crea un proyecto para comenzar a planificar su cronograma."}
        />
      ) : ganttQ.isLoading || !data ? (
        <GanttChartSkeleton />
      ) : (
        <GanttChart data={data} onSelectTask={onOpenTask} onTaskSchedule={handleTaskSchedule} />
      )}
    </>
  );
}

// ==================== Detalle de tarea del Gantt (Sheet, v4.2) ====================

function GanttTaskDetailSheet({
  taskId, onClose, onEdit,
}: {
  taskId: string | null;
  onClose: () => void;
  onEdit: (task: Task) => void;
}) {
  const detail = useDetail<Task>(["tasks", "detail"], "/api/tasks", taskId);
  const t = detail.data;

  return (
    <Sheet open={Boolean(taskId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 pb-4 sm:px-6">
          <SheetTitle className="leading-snug">{t ? t.title : "Tarea"}</SheetTitle>
          <SheetDescription>Detalles de planificación y vínculos de la tarea.</SheetDescription>
        </SheetHeader>
        {detail.isLoading || !t ? (
          <div className="space-y-3 p-4 sm:p-6" aria-busy="true">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge dict={TASK_STATUS} value={t.status} colorMap={genericStatusBadge} />
              <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
              {t.isMilestone && (
                <Badge variant="outline" className="gap-1">
                  <GanttChartIcon className="h-3 w-3" aria-hidden="true" /> Hito
                </Badge>
              )}
            </div>
            <section className="grid grid-cols-2 gap-3 text-sm">
              <InfoItem label="Duración">
                {t.isMilestone ? "—" : t.durationValue != null ? `${t.durationValue} ${t.durationUnit ?? "dias"}` : "Sin planificar"}
              </InfoItem>
              <InfoItem label="Avance">{t.progressPct ?? 0}%</InfoItem>
              <InfoItem label="Inicio real">{fmtDate(t.actualStart)}</InfoItem>
              <InfoItem label="Vencimiento">{fmtDate(t.dueDate)}</InfoItem>
              <InfoItem label="Responsable">{t.assignee?.name ?? "Sin asignar"}</InfoItem>
              <InfoItem label="Proyecto">{t.project ? t.project.code : "—"}</InfoItem>
            </section>
            {t.description && (
              <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-sm">{t.description}</p>
            )}
            <Button className="w-full" onClick={() => onEdit(t)}>
              <Pencil className="mr-2 h-4 w-4" aria-hidden="true" /> Editar tarea
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ==================== Tarjeta de proyecto ====================

function ProjectCard({
  project: p, onView, onEdit, onDelete, onGantt,
}: {
  project: Project;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onGantt: () => void;
}) {
  return (
    <Card className="h-full">
      <CardContent className="flex h-full flex-col gap-3 p-4 sm:p-5">
        <div className="min-w-0">
          <p className="font-mono text-xs text-muted-foreground">{p.code}</p>
          <h3 className="mt-0.5 font-semibold leading-snug" title={p.name}>{p.name}</h3>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge dict={PROJECT_STATUS} value={p.status} colorMap={genericStatusBadge} />
          <StatusBadge dict={PRIORITIES} value={p.priority} colorMap={priorityBadge} />
        </div>

        {p.description && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{p.description}</p>
        )}

        <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <UserIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{p.manager?.name ?? "Sin responsable"}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {fmtDate(p.startDate)} → {fmtDate(p.endDate)}
          </span>
          {p.site && (
            <span className="inline-flex items-center gap-1.5">
              <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{p.site.name}</span>
            </span>
          )}
        </div>

        <div className="mt-auto space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {p._count?.tasks ?? 0} {p._count?.tasks === 1 ? "tarea" : "tareas"}
            </span>
            <span className="font-semibold tabular-nums">{p.progress}%</span>
          </div>
          <Progress value={p.progress} aria-label={`Progreso de ${p.name}: ${p.progress}%`} />
        </div>

        <div className="flex items-center gap-2 border-t pt-3">
          <Button variant="outline" size="sm" className="flex-1" onClick={onView}>
            <Eye className="mr-2 h-4 w-4" aria-hidden="true" /> Ver detalle
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={`Ver ${p.code} en el diagrama de Gantt`}
            title="Ver en Gantt"
            onClick={onGantt}
          >
            <GanttChartIcon className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={`Editar ${p.code}`}
            onClick={onEdit}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label={`Eliminar ${p.code}`}
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ==================== Detalle de proyecto (Sheet) ====================

function ProjectDetailSheet({
  projectId, onOpenChange, onNewTask, onOpenGantt,
}: {
  projectId: string | null;
  onOpenChange: (open: boolean) => void;
  onNewTask: (projectId: string) => void;
  onOpenGantt: (projectId: string) => void;
}) {
  return (
    <Sheet open={Boolean(projectId)} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-2xl">
        {projectId ? (
          <ProjectDetailBody projectId={projectId} onNewTask={onNewTask} onOpenGantt={onOpenGantt} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function ProjectDetailBody({
  projectId, onNewTask, onOpenGantt,
}: {
  projectId: string;
  onNewTask: (projectId: string) => void;
  onOpenGantt: (projectId: string) => void;
}) {
  const detail = useDetail<Project>(["projects", "detail"], "/api/projects", projectId);
  const tasksQ = useList<ListResponse<Task>>(["tasks", "byProject"], "/api/tasks", { projectId });
  // v4.2: resumen del cronograma (salud, ruta crítica, holguras)
  const ganttQ = useQuery<GanttData>({
    queryKey: ["gantt", projectId],
    queryFn: () => apiGet<GanttData>(`/api/projects/${projectId}/gantt`),
  });
  const p = detail.data;
  const tasks = tasksQ.data?.data ?? [];
  const summary = ganttQ.data?.summary;

  return (
    <>
      {detail.isError ? (
        <>
          <SheetHeader className="sr-only">
            <SheetTitle>Detalle de proyecto</SheetTitle>
            <SheetDescription>Error al cargar el proyecto</SheetDescription>
          </SheetHeader>
          <div className="p-4 sm:p-6">
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>No se pudo cargar el proyecto</AlertTitle>
              <AlertDescription>
                {detail.error instanceof Error ? detail.error.message : "Inténtalo de nuevo."}
              </AlertDescription>
            </Alert>
          </div>
        </>
      ) : detail.isLoading || !p ? (
        <>
          <SheetHeader className="sr-only">
            <SheetTitle>Cargando detalle de proyecto</SheetTitle>
            <SheetDescription>Espere mientras se obtiene la información</SheetDescription>
          </SheetHeader>
          <div className="space-y-4 p-4 sm:p-6" aria-busy="true">
            <Skeleton className="h-7 w-32" />
            <Skeleton className="h-5 w-56" />
            <div className="grid grid-cols-2 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
            <Skeleton className="h-40 w-full" />
          </div>
        </>
      ) : (
        <>
          <SheetHeader className="border-b px-4 pb-4 sm:px-6">
            <SheetTitle className="font-mono">{p.code}</SheetTitle>
            <SheetDescription>{p.name}</SheetDescription>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <StatusBadge dict={PROJECT_STATUS} value={p.status} colorMap={genericStatusBadge} />
              <StatusBadge dict={PRIORITIES} value={p.priority} colorMap={priorityBadge} />
              <Badge variant="outline" className="gap-1">
                <ClipboardList className="h-3 w-3" aria-hidden="true" />
                {p._count?.tasks ?? tasks.length} tareas
              </Badge>
              {summary && (
                <Badge variant="outline" className={`gap-1 ${HEALTH_CLASSES[summary.health] ?? HEALTH_CLASSES.sin_datos}`}>
                  <Activity className="h-3 w-3" aria-hidden="true" />
                  {HEALTH_LABELS[summary.health] ?? summary.health}
                </Badge>
              )}
            </div>
          </SheetHeader>

          <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4 sm:px-6">
            {/* ---- Información general ---- */}
            <section aria-label="Información del proyecto" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <InfoItem label="Responsable">
                {p.manager ? (
                  <span>
                    <span className="font-medium">{p.manager.name}</span>
                    {p.manager.position && (
                      <span className="block text-xs text-muted-foreground">{p.manager.position}</span>
                    )}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Sin responsable</span>
                )}
              </InfoItem>
              <InfoItem label="Sede">{p.site?.name ?? "—"}</InfoItem>
              <InfoItem label="Fecha de inicio">{fmtDate(p.startDate)}</InfoItem>
              <InfoItem label="Fecha de fin">{fmtDate(p.endDate)}</InfoItem>
              <InfoItem label="Creado">{fmtDate(p.createdAt)}</InfoItem>
              <InfoItem label="Última actualización">{fmtDate(p.updatedAt)}</InfoItem>
              <div className="sm:col-span-2">
                <InfoItem label="Progreso">
                  <span className="flex items-center gap-3">
                    <Progress value={p.progress} className="max-w-56" aria-label={`Progreso: ${p.progress}%`} />
                    <span className="font-semibold tabular-nums">{p.progress}%</span>
                  </span>
                </InfoItem>
              </div>
            </section>

            {/* ---- v4.2: resumen del cronograma (CPM) ---- */}
            {ganttQ.data && summary && (
              <section aria-label="Resumen del cronograma">
                <h3 className="mb-2 text-sm font-semibold">Cronograma (ruta crítica)</h3>
                <div className="grid grid-cols-2 gap-3 rounded-lg border p-3 sm:grid-cols-4">
                  <InfoItem label="Duración">{summary.durationDays} días</InfoItem>
                  <InfoItem label="Fin calculado">{summary.projectFinish ?? "—"}</InfoItem>
                  <InfoItem label="Tareas críticas">{summary.criticalCount}</InfoItem>
                  <InfoItem label="Holgura mínima">
                    {summary.minFloat === null ? "—" : `${summary.minFloat} días`}
                  </InfoItem>
                </div>
                <Button variant="outline" size="sm" className="mt-2" onClick={() => onOpenGantt(p.id)}>
                  <GanttChartIcon className="mr-2 h-4 w-4" aria-hidden="true" /> Ver en Gantt
                </Button>
              </section>
            )}

            {p.description && (
              <section aria-label="Descripción">
                <h3 className="mb-2 text-sm font-semibold">Descripción</h3>
                <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-sm">{p.description}</p>
              </section>
            )}

            <Separator />

            {/* ---- Tareas del proyecto ---- */}
            <section aria-label="Tareas del proyecto">
              <h3 className="mb-2 text-sm font-semibold">Tareas del proyecto</h3>
              {tasksQ.isLoading ? (
                <div className="space-y-2" aria-busy="true">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-16 w-full" />
                  ))}
                </div>
              ) : tasksQ.isError ? (
                <p className="text-sm text-muted-foreground">
                  No se pudieron cargar las tareas del proyecto.
                </p>
              ) : tasks.length === 0 ? (
                <EmptyState
                  icon={<Inbox className="h-6 w-6" aria-hidden="true" />}
                  title="Sin tareas"
                  description="Este proyecto aún no tiene tareas vinculadas."
                />
              ) : (
                <ul className="space-y-2">
                  {tasks.map((t) => {
                    const overdue = isTaskOverdue(t);
                    const TypeIcon = TASK_TYPE_ICONS[t.type] ?? ClipboardList;
                    return (
                      <li
                        key={t.id}
                        className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            <TypeIcon className="mr-1.5 inline h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            {t.title}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {label(TASK_TYPES, t.type)}
                            {" · "}
                            {t.assignee?.name ?? "Sin asignar"}
                            {t.completedAt
                              ? ` · Completada: ${fmtDate(t.completedAt)}`
                              : t.dueDate
                                ? ` · Vence: ${fmtDate(t.dueDate)}`
                                : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {overdue && <Badge variant="outline" className={OVERDUE_BADGE}>Vencida</Badge>}
                          {t.recurrence !== "unica" && (
                            <Badge variant="outline" className={`gap-1 ${RECURRENCE_BADGE}`}>
                              <RefreshCw className="h-3 w-3" aria-hidden="true" />
                              {label(RECURRENCES, t.recurrence)}
                            </Badge>
                          )}
                          <StatusBadge dict={TASK_STATUS} value={t.status} colorMap={genericStatusBadge} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <Button className="w-full" onClick={() => onNewTask(p.id)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva tarea en este proyecto
            </Button>
          </div>
        </>
      )}
    </>
  );
}

// ==================== Piezas auxiliares ====================

function InfoItem({ label: text, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{text}</p>
      <div className="mt-0.5 text-sm">{children}</div>
    </div>
  );
}
