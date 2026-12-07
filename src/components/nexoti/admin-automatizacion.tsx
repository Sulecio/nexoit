"use client";
// Nexo TI — Administración · Automatización (v4.6.0 · RF-134/136/138 · v4.6.1 · RF-143/144 · v4.7.0 · RF-151/157)
// 1) Reglas de automatización del motor: builder de condiciones/acciones,
//    prueba en seco (dry-run) sobre un ticket real e historial de ejecuciones.
//    (v4.6.1, RF-143) Con es/no_es el valor se elige de un desplegable con los
//    valores existentes en el sistema (enums + catálogos de la BD); solo
//    "contiene" (o campos sin catálogo) acepta texto libre.
//    (v4.6.1, RF-144) Tooltips en los iconos de acción de reglas y recurrencias.
//    (v4.7.0, RF-151) Al cerrar el diálogo de regla el formulario se desmonta
//    (key ligada a formOpen): reabrir «Nueva regla» tras cancelar empieza
//    limpio en vez de heredar el borrador anterior.
//    (v4.7.0, RF-157) Plantillas de regla: desplegable solo en creación que
//    aplica una receta como prefill editable (lib/nexoti/automation/plantillas).
//    (v4.9.0, RF-172 · T3004) Acciones «Pausar SLA» (motivo obligatorio, ≤200)
//    y «Reanudar SLA» (sin valor) en el editor, labels del select y chips.
// 2) Mantenimiento automático: auto-cierre de tickets resueltos sin actividad
//    y ejecución manual de los trabajos programados.
// 3) Tickets recurrentes: plantillas que el trabajo programado materializa
//    como tickets nuevos y reprograma según la frecuencia.
// Se renderiza dentro de un <TabsContent> de admin-view (sin Tabs raíz propio).
import { useEffect, useMemo, useState, type JSX } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, Bot, Check, CheckCircle2, Clock, FlaskConical, History, Loader2,
  Pencil, Play, Plus, RefreshCw, Repeat, Search, Sparkles, Timer, Trash2, X, XCircle,
  Zap,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import {
  PRIORITIES, TICKET_CATEGORIES, TICKET_SOURCES, TICKET_STATUS, TICKET_TYPES, label,
  priorityBadge,
} from "@/lib/nexoti/constants";
import { apiGet, apiPatch, apiPost, apiPut, fmtDateTime } from "@/lib/nexoti/api";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import {
  CAMPOS_CONDICION, ESTADOS_TICKET, PRIORIDADES_TICKET, TIPOS_ACCION_VALIDOS,
  TIPOS_TICKET, TRIGGERS_VALIDOS,
  type AccionAutomatizacion, type CondicionAutomatizacion, type TipoAccion,
} from "@/lib/nexoti/automation/types";
import { PLANTILLAS_REGLA, type PlantillaRegla } from "@/lib/nexoti/automation/plantillas";
import type {
  Department, HelpTopic, ListResponse, Organization, Site, Team, User,
} from "@/lib/nexoti/types";

// ==================== Tipos locales (espejo de las APIs congeladas) ====================

/** GET /api/automatizacion → { data: Regla[] } (conditions/actions como Json). */
interface ReglaAutomatizacion {
  id: string;
  name: string;
  description: string | null;
  enabled: boolean;
  orden: number;
  trigger: string;
  conditions: CondicionAutomatizacion[];
  actions: AccionAutomatizacion[];
  runCount: number;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** GET /api/automatizacion/log → { data: Log[] } (ruleName denormalizado). */
interface LogAutomatizacion {
  id: string;
  ruleId: string;
  ruleName: string;
  evento: string;
  ticketCode: string | null;
  ok: boolean;
  error: string | null;
  duracionMs: number;
  accionesAplicadas: unknown;
  createdAt: string;
}

/** Ticket ligero para el buscador del dry-run (GET /api/tickets?q=). */
interface TicketBusqueda {
  id: string;
  code: string;
  title: string;
  status: string;
  priority: string;
}

/** POST /api/automatizacion/test → veredicto sin tocar la BD. */
interface ResultadoTest {
  "aplicaría": boolean;
  ticket: { id?: string; code: string; title: string };
  regla: string;
  condiciones: { campo: string; op: string; valor: string; cumple: boolean }[];
  acciones: { tipo: string; valor: string; descripcion: string }[];
}

/** GET /api/recurrencias → { data: RecurrenciaTicket[] } (contrato RF-138). */
interface RecurrenciaTicket {
  id: string;
  title: string;
  description: string | null;
  type: string;
  category: string | null;
  priority: string;
  requesterId: string;
  helpTopicId: string | null;
  siteId: string | null;
  departmentId: string | null;
  frecuencia: "semanal" | "quincenal" | "mensual" | "trimestral" | "anual";
  nextRunAt: string;
  lastRunAt: string | null;
  lastTicketCode: string | null;
  activo: boolean;
}

/** GET /api/settings — las claves autoclose_* llegan como strings (RF-136). */
interface SettingsResponse {
  settings?: Record<string, string>;
  autoclose_enabled?: string;
  autoclose_days?: string;
  autoclose_aviso_dias?: string;
}

/** POST /api/jobs/run — resumen por sección (los números los define el job). */
interface JobsRunResult {
  sla?: Record<string, unknown>;
  autocierre?: Record<string, unknown>;
  recurrencias?: Record<string, unknown>;
  reportes?: Record<string, unknown>;
  webhooks?: Record<string, unknown>;
  errores?: string[];
}

// ==================== Etiquetas y constantes ====================

const TRIGGER_LABEL: Record<string, string> = {
  ticket_creado: "Al crear ticket",
  ticket_actualizado: "Al actualizar",
  comentario_agregado: "Al comentar",
  sla_vencido: "SLA vencido",
};

const triggerBadgeClass: Record<string, string> = {
  ticket_creado: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  ticket_actualizado: "border-sky-200 bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  comentario_agregado: "border-amber-200 bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  sla_vencido: "border-red-200 bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
};

const OP_LABEL: Record<string, string> = { es: "Es", no_es: "No es", contiene: "Contiene" };

const ACCION_LABEL: Record<string, string> = {
  prioridad: "Cambiar prioridad",
  estado: "Cambiar estado",
  asignar: "Asignar a agente",
  equipo: "Asignar a equipo",
  asignar_round_robin: "Asignar round-robin",
  escalar: "Escalar",
  nota_interna: "Nota interna",
  notificar_rol: "Notificar a roles",
  pausar_sla: "Pausar SLA",
  reanudar_sla: "Reanudar SLA",
};

/** Ayuda contextual del editor por tipo de acción (v4.9.0, RF-172 · T3004). */
const ACCION_AYUDA: Record<string, string> = {
  pausar_sla: "Congela el vencimiento del SLA mientras la condición se cumple.",
  reanudar_sla: "Reanuda el cómputo del SLA extendiendo el vencimiento por lo pausado.",
};

const FRECUENCIA_LABEL: Record<string, string> = {
  semanal: "Semanal",
  quincenal: "Quincenal",
  mensual: "Mensual",
  trimestral: "Trimestral",
  anual: "Anual",
};

/** Valores centinela para opciones «vacías» de Radix Select (no admite value=""). */
const RR_GLOBAL = "__equipo_global__";
const ESCALAR_MANTENER = "__mantener_actual__";

const MAX_CONDICIONES = 10;
const MAX_ACCIONES = 10;

const inactiveBadge =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

const tipoTicketBadge: Record<string, string> = {
  incidente: "border-red-200 bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  solicitud: "border-sky-200 bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-900",
  cambio: "border-violet-200 bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300 dark:border-violet-900",
};

const successBadge = "border-nx-success/25 bg-nx-success/10 text-nx-success";
const dangerBadge =
  "border-red-200 bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 dark:border-red-900";

const chipAccionClass =
  "max-w-44 truncate border-zinc-200 bg-zinc-50 font-normal text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300";

/** Scroll interno discreto (patrón del proyecto para listas largas). */
const SCROLL_INNER =
  "max-h-56 overflow-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

// ==================== Helpers ====================

/** Fecha relativa en español: «hace 3 h», «hace 2 días», «nunca». */
function timeAgo(iso?: string | null): string {
  if (!iso) return "nunca";
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 0) return fmtDateTime(iso);
  if (s < 60) return "hace instantes";
  const m = Math.floor(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return `hace ${d} día${d === 1 ? "" : "s"}`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `hace ${mo} mes${mo === 1 ? "" : "es"}`;
  const y = Math.floor(mo / 12);
  return `hace ${y} año${y === 1 ? "" : "s"}`;
}

/** Etiqueta en español de un campo de condición (CAMPOS_CONDICION). */
function campoEtiqueta(campo: string): string {
  return CAMPOS_CONDICION.find((c) => c.campo === campo)?.etiqueta ?? campo;
}

/** Resumen legible de una condición: «prioridad es critica». */
function textoCondicion(c: CondicionAutomatizacion): string {
  return `${campoEtiqueta(c.campo)} ${OP_LABEL[c.op] ?? c.op} ${c.valor}`;
}

/** Texto corto de una acción para los chips de la tabla. */
function textoAccion(
  a: AccionAutomatizacion,
  nombreUsuario: (id: string) => string | undefined,
  nombreEquipo: (id: string) => string | undefined
): string {
  switch (a.tipo) {
    case "prioridad":
      return `Prioridad: ${label(PRIORITIES, a.valor)}`;
    case "estado":
      return `Estado: ${label(TICKET_STATUS, a.valor)}`;
    case "asignar":
      return `Asignar: ${nombreUsuario(a.valor) ?? a.valor}`;
    case "equipo":
      return `Equipo: ${nombreEquipo(a.valor) ?? a.valor}`;
    case "asignar_round_robin":
      return a.valor ? `Round-robin: ${nombreEquipo(a.valor) ?? a.valor}` : "Round-robin global";
    case "escalar":
      return (PRIORIDADES_TICKET as readonly string[]).includes(a.valor)
        ? `Escalar a ${label(PRIORITIES, a.valor)}`
        : "Escalar ticket";
    case "nota_interna":
      return "Nota interna";
    case "notificar_rol": {
      try {
        const cfg = JSON.parse(a.valor) as { roles?: unknown };
        const roles = Array.isArray(cfg.roles)
          ? cfg.roles.filter((r): r is string => typeof r === "string" && !!r)
          : [];
        return roles.length > 0 ? `Notificar: ${roles.join(", ")}` : "Notificar a roles";
      } catch {
        return "Notificar a roles";
      }
    }
    case "pausar_sla":
      return `Pausar SLA (${a.valor || "sin motivo"})`;
    case "reanudar_sla":
      return "Reanudar SLA";
    default:
      return a.tipo;
  }
}

/** ISO → valor de <input type="datetime-local"> (YYYY-MM-DDTHH:mm, hora local). */
function toLocalInputValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Acción en edición: notificar_rol se descompone en roles + mensaje. */
interface AccionDraft {
  tipo: TipoAccion;
  valor: string;
  rolesAdmin: boolean;
  rolesAgente: boolean;
  mensaje: string;
}

function parseAccionDraft(a: AccionAutomatizacion): AccionDraft {
  if (a.tipo === "notificar_rol") {
    try {
      const cfg = JSON.parse(a.valor) as { roles?: unknown; mensaje?: unknown };
      const roles = Array.isArray(cfg.roles)
        ? cfg.roles.filter((r): r is string => typeof r === "string")
        : [];
      return {
        tipo: a.tipo,
        valor: a.valor,
        rolesAdmin: roles.includes("admin"),
        rolesAgente: roles.includes("agente"),
        mensaje: typeof cfg.mensaje === "string" ? cfg.mensaje : "",
      };
    } catch {
      return { tipo: a.tipo, valor: a.valor, rolesAdmin: false, rolesAgente: false, mensaje: "" };
    }
  }
  return { tipo: a.tipo, valor: a.valor, rolesAdmin: false, rolesAgente: false, mensaje: "" };
}

/** Serializa el borrador a la forma del contrato { tipo, valor }. */
function serializarAccion(a: AccionDraft): AccionAutomatizacion {
  if (a.tipo === "notificar_rol") {
    const roles = [a.rolesAdmin ? "admin" : null, a.rolesAgente ? "agente" : null].filter(
      (r): r is string => r !== null
    );
    return { tipo: a.tipo, valor: JSON.stringify({ roles, mensaje: a.mensaje }) };
  }
  return { tipo: a.tipo, valor: a.valor.trim() };
}

/** Etiqueta legible del tipo de ticket (incidente/solicitud/cambio). */
function labelTipoTicket(type: string): string {
  const mapa: Record<string, string> = {
    incidente: "Incidente",
    solicitud: "Solicitud",
    cambio: "Cambio",
  };
  return mapa[type] ?? type;
}

/** Suma los valores numéricos de una sección del resumen de /api/jobs/run. */
function sumarSeccion(sec: Record<string, unknown> | undefined): number {
  if (!sec) return 0;
  return Object.values(sec).reduce<number>((acc, v) => (typeof v === "number" ? acc + v : acc), 0);
}

// ==================== Catálogos compartidos ====================

/** Usuarios y equipos (una sola consulta en caché, compartida por secciones). */
function useCatalogos() {
  const users = useList<ListResponse<User>>(["users"], "/api/users");
  const teams = useList<ListResponse<Team>>(["teams"], "/api/teams");
  // (v4.6.1, RF-143) Catálogos de la BD que alimentan el desplegable de valor
  // de las condiciones con operador es/no_es.
  const helpTopics = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");
  const departments = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const sites = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const organizations = useList<ListResponse<Organization>>(["organizations"], "/api/organizations");

  const lista = users.data?.data ?? [];
  const staff = useMemo(() => lista.filter((u) => u.role !== "solicitante"), [lista]);
  const nombreUsuario = useMemo(() => {
    const mapa = new Map(lista.map((u) => [u.id, u.name] as const));
    return (id: string) => mapa.get(id);
  }, [lista]);
  const nombreEquipo = useMemo(() => {
    const mapa = new Map((teams.data?.data ?? []).map((t) => [t.id, t.name] as const));
    return (id: string) => mapa.get(id);
  }, [teams.data]);

  /**
   * (v4.6.1, RF-143) Valores seleccionables para la condición de un campo con
   * operador es/no_es. Enums del ticket + catálogos de la BD por NOMBRE (el
   * motor empareja nombre o id, así que el nombre humano es la forma natural).
   * Campo sin catálogo (p. ej. cualquier otro) → lista vacía → texto libre.
   */
  const opcionesValorCampo = (campo: string): string[] => {
    switch (campo) {
      case "estado":
        return [...ESTADOS_TICKET];
      case "prioridad":
        return [...PRIORIDADES_TICKET];
      case "tipo":
        return [...TIPOS_TICKET];
      case "canal":
        return Object.keys(TICKET_SOURCES);
      case "categoria":
        return Object.keys(TICKET_CATEGORIES);
      case "tema":
        return (helpTopics.data?.data ?? []).map((t) => t.name);
      case "departamento":
        return (departments.data?.data ?? []).map((d) => d.name);
      case "sede":
        return (sites.data?.data ?? []).map((s) => s.name);
      case "equipo":
        return (teams.data?.data ?? []).map((t) => t.name);
      case "organizacion":
        return (organizations.data?.data ?? []).map((o) => o.name);
      default:
        return [];
    }
  };

  /** (v4.6.1, RF-143) Etiqueta legible de un valor (enums → español). */
  const etiquetaValorCampo = (campo: string, valor: string): string => {
    switch (campo) {
      case "estado":
        return label(TICKET_STATUS, valor);
      case "prioridad":
        return label(PRIORITIES, valor);
      case "tipo":
        return label(TICKET_TYPES, valor);
      case "canal":
        return label(TICKET_SOURCES, valor);
      case "categoria":
        return label(TICKET_CATEGORIES, valor);
      default:
        return valor; // catálogos de la BD: el nombre YA es la etiqueta
    }
  };

  return {
    users, teams, staff, nombreUsuario, nombreEquipo, opcionesValorCampo, etiquetaValorCampo,
  };
}

// ==================== Sección 1 · Reglas de automatización ====================

function ReglasAutomatizacion() {
  const qc = useQueryClient();
  const q = useList<ListResponse<ReglaAutomatizacion>>(["automatizacion"], "/api/automatizacion");
  const { staff, teams, nombreUsuario, nombreEquipo, opcionesValorCampo, etiquetaValorCampo } =
    useCatalogos();

  const [editing, setEditing] = useState<ReglaAutomatizacion | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ReglaAutomatizacion | null>(null);
  const [testTarget, setTestTarget] = useState<ReglaAutomatizacion | null>(null);
  const [logTarget, setLogTarget] = useState<ReglaAutomatizacion | null>(null);

  const remove = useRemove("/api/automatizacion", ["automatizacion"], {
    onSuccessMessage: "Regla eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });

  // Switch enabled: PATCH optimista con rollback si el servidor falla.
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiPatch<unknown>(`/api/automatizacion/${id}`, { enabled }),
    onMutate: async ({ id, enabled }) => {
      await qc.cancelQueries({ queryKey: ["automatizacion"] });
      const prev = qc.getQueryData<ListResponse<ReglaAutomatizacion>>(["automatizacion", undefined]);
      if (prev) {
        qc.setQueryData<ListResponse<ReglaAutomatizacion>>(["automatizacion", undefined], {
          ...prev,
          data: prev.data.map((r) => (r.id === id ? { ...r, enabled } : r)),
        });
      }
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["automatizacion", undefined], ctx.prev);
      toast.error(e.message);
    },
    onSuccess: () => toast.success("Regla actualizada"),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["automatizacion"] }),
  });

  const reglas = q.data?.data ?? [];

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (r: ReglaAutomatizacion) => {
    setEditing(r);
    setFormOpen(true);
  };

  return (
    <section aria-labelledby="auto-reglas-titulo" className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 id="auto-reglas-titulo" className="flex items-center gap-2 text-base font-semibold">
            <Zap className="h-4 w-4 shrink-0 text-nx-accent" aria-hidden="true" /> Reglas de automatización
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            El motor evalúa las reglas activas por orden ascendente cuando ocurre un evento del ticket.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar reglas">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva regla
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar las reglas"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : reglas.length === 0 ? (
        <EmptyState
          icon={<Bot className="h-8 w-8" aria-hidden="true" />}
          title="Sin reglas de automatización"
          description="Crea la primera regla para que el motor actúe solo: cambia prioridad, asigna, escala o notifica."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva regla
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-44">Regla</TableHead>
                  <TableHead className="w-36">Disparador</TableHead>
                  <TableHead className="hidden md:table-cell w-32">Condiciones</TableHead>
                  <TableHead className="hidden lg:table-cell min-w-52">Acciones</TableHead>
                  <TableHead className="hidden sm:table-cell w-28">Ejecuciones</TableHead>
                  <TableHead className="w-20">Activa</TableHead>
                  <TableHead className="w-28 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reglas.map((r) => (
                  <TableRow key={r.id} className={r.enabled ? "" : "opacity-60"}>
                    <TableCell>
                      <span className="block max-w-56 truncate font-medium" title={r.name}>
                        {r.name}
                      </span>
                      {r.description && (
                        <span
                          className="block max-w-56 truncate text-xs text-muted-foreground"
                          title={r.description}
                        >
                          {r.description}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={triggerBadgeClass[r.trigger] ?? inactiveBadge}>
                        {label(TRIGGER_LABEL, r.trigger)}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {r.conditions.length === 0 ? (
                        <span className="text-sm italic text-muted-foreground">Siempre</span>
                      ) : (
                        <span
                          className="text-sm"
                          title={r.conditions.map(textoCondicion).join(" · ")}
                        >
                          {r.conditions.length}{" "}
                          condición{r.conditions.length === 1 ? "" : "es"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex max-w-64 flex-wrap gap-1">
                        {r.actions.slice(0, 3).map((a, i) => (
                          <Badge
                            key={i}
                            variant="outline"
                            className={chipAccionClass}
                            title={textoAccion(a, nombreUsuario, nombreEquipo)}
                          >
                            {textoAccion(a, nombreUsuario, nombreEquipo)}
                          </Badge>
                        ))}
                        {r.actions.length > 3 && (
                          <Badge variant="outline" className={inactiveBadge}>
                            +{r.actions.length - 3} más
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <span className="text-sm font-medium tabular-nums">{r.runCount}</span>
                      <span
                        className="block text-xs text-muted-foreground"
                        title={r.lastRunAt ? fmtDateTime(r.lastRunAt) : undefined}
                      >
                        {timeAgo(r.lastRunAt)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={r.enabled}
                        onCheckedChange={(v) => toggle.mutate({ id: r.id, enabled: v })}
                        disabled={toggle.isPending}
                        aria-label={`Activar o desactivar la regla ${r.name}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(r)}
                          aria-label={`Editar la regla ${r.name}`}
                          title="Editar la regla"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => setTestTarget(r)}
                          aria-label={`Probar la regla ${r.name}`}
                          title="Probar la regla sin cambios (dry-run)"
                        >
                          <FlaskConical className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => setLogTarget(r)}
                          aria-label={`Ver el historial de la regla ${r.name}`}
                          title="Ver el historial de ejecuciones"
                        >
                          <History className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteTarget(r)}
                          aria-label={`Eliminar la regla ${r.name}`}
                          title="Eliminar la regla"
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

      {/* (v4.7.0, RF-151) La key incluye formOpen: al cerrar el diálogo cambia
          y el formulario se DESMONTA, de modo que reabrir «Nueva regla» tras
          cancelar empieza limpio en vez de heredar el borrador anterior. */}
      <ReglaDialog
        key={formOpen ? (editing?.id ?? "new") : "cerrado"}
        open={formOpen}
        onOpenChange={setFormOpen}
        regla={editing}
        staff={staff}
        teams={teams.data?.data ?? []}
        opcionesValorCampo={opcionesValorCampo}
        etiquetaValorCampo={etiquetaValorCampo}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la regla «{deleteTarget?.name ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              El motor dejará de ejecutar sus {deleteTarget?.actions.length ?? 0} acción/es. El
              historial de ejecuciones se conserva con el nombre de la regla. Esta acción no se
              puede deshacer.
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

      {testTarget && (
        <ProbarReglaDialog
          regla={testTarget}
          onOpenChange={(o) => !o && setTestTarget(null)}
        />
      )}

      {logTarget && (
        <HistorialReglaSheet
          regla={logTarget}
          onOpenChange={(o) => !o && setLogTarget(null)}
        />
      )}
    </section>
  );
}

// ==================== Diálogo de regla (builder condiciones/acciones) ====================

function ReglaDialog({
  open, onOpenChange, regla, staff, teams, opcionesValorCampo, etiquetaValorCampo,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  regla: ReglaAutomatizacion | null;
  staff: User[];
  teams: Team[];
  /** (v4.6.1, RF-143) Opciones del sistema para el valor de una condición es/no_es. */
  opcionesValorCampo: (campo: string) => string[];
  /** (v4.6.1, RF-143) Etiqueta legible del valor (enums → español). */
  etiquetaValorCampo: (campo: string, valor: string) => string;
}) {
  const editing = !!regla;
  const [name, setName] = useState(regla?.name ?? "");
  const [description, setDescription] = useState(regla?.description ?? "");
  const [orden, setOrden] = useState(String(regla?.orden ?? 0));
  const [enabled, setEnabled] = useState(regla?.enabled ?? true);
  const [trigger, setTrigger] = useState<string>(regla?.trigger ?? "ticket_creado");
  const [condiciones, setCondiciones] = useState<CondicionAutomatizacion[]>(
    regla?.conditions?.map((c) => ({ ...c })) ?? []
  );
  const [acciones, setAcciones] = useState<AccionDraft[]>(
    regla?.actions?.map(parseAccionDraft) ?? []
  );
  // (v4.7.0, RF-157) Plantilla elegida (solo creación): prefill editable.
  // `plantillaSel` vuelve siempre a "" tras aplicar para poder elegir otra;
  // `plantillaInfo` alimenta la ayuda contextual bajo el desplegable.
  const [plantillaSel, setPlantillaSel] = useState("");
  const [plantillaInfo, setPlantillaInfo] = useState<PlantillaRegla | null>(null);

  const create = useCreate<Record<string, unknown>>("/api/automatizacion", ["automatizacion"], {
    onSuccessMessage: "Regla creada",
    onDone: () => onOpenChange(false),
  });
  const update = useUpdate<Record<string, unknown>>("/api/automatizacion", ["automatizacion"], {
    onSuccessMessage: "Regla actualizada",
    onDone: () => onOpenChange(false),
  });
  const pending = create.isPending || update.isPending;

  // ---- Validación client-side (espejo del zod de la API) ----
  const errores: string[] = [];
  const nombre = name.trim();
  if (nombre.length < 3 || nombre.length > 80) {
    errores.push("El nombre debe tener entre 3 y 80 caracteres.");
  }
  const ordenNum = Number(orden);
  if (!Number.isInteger(ordenNum) || ordenNum < 0 || ordenNum > 999) {
    errores.push("El orden debe ser un entero entre 0 y 999.");
  }
  if (description.length > 300) {
    errores.push("La descripción no puede exceder 300 caracteres.");
  }
  if (condiciones.some((c) => !c.valor.trim())) {
    errores.push("Completa el valor de todas las condiciones (o quítalas).");
  }
  if (condiciones.some((c) => c.valor.trim().length > 200)) {
    errores.push("El valor de una condición no puede exceder 200 caracteres.");
  }
  if (acciones.length === 0) {
    errores.push("Añade al menos una acción.");
  }
  for (const a of acciones) {
    if (a.tipo === "notificar_rol") {
      if (!a.rolesAdmin && !a.rolesAgente) {
        errores.push("«Notificar a roles» necesita al menos un rol: admin o agente.");
      }
    } else if (a.tipo !== "asignar_round_robin" && a.tipo !== "reanudar_sla" && !a.valor.trim()) {
      // (v4.9, RF-172) «reanudar_sla» no lleva valor (se envía "");
      // «pausar_sla» SÍ lo exige (motivo no vacío, espejo del zod de la API).
      errores.push(`Completa el valor de la acción «${label(ACCION_LABEL, a.tipo)}».`);
    }
  }
  const valido = errores.length === 0;

  // ---- Operaciones del builder de condiciones ----
  const updCondicion = (i: number, patch: Partial<CondicionAutomatizacion>) =>
    setCondiciones((prev) => prev.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const quitarCondicion = (i: number) =>
    setCondiciones((prev) => prev.filter((_, j) => j !== i));
  const agregarCondicion = () =>
    setCondiciones((prev) =>
      prev.length >= MAX_CONDICIONES ? prev : [...prev, { campo: "estado", op: "es", valor: "" }]
    );

  // ---- Operaciones del builder de acciones ----
  const updAccion = (i: number, patch: Partial<AccionDraft>) =>
    setAcciones((prev) => prev.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const quitarAccion = (i: number) => setAcciones((prev) => prev.filter((_, j) => j !== i));
  const agregarAccion = () =>
    setAcciones((prev) =>
      prev.length >= MAX_ACCIONES ? prev : [...prev, {
        tipo: "prioridad", valor: "media", rolesAdmin: false, rolesAgente: false, mensaje: "",
      }]
    );
  const cambiarTipo = (i: number, tipo: TipoAccion) =>
    setAcciones((prev) =>
      prev.map((a, j) =>
        j === i
          ? { tipo, valor: "", rolesAdmin: false, rolesAgente: false, mensaje: "" }
          : a
      )
    );

  // (v4.7.0, RF-157) Aplica una plantilla como punto de partida: rellena el
  // formulario con la receta (el usuario puede seguir editando TODO) y
  // reinicia el Select a "" para permitir elegir otra plantilla después.
  const aplicarPlantilla = (id: string) => {
    const plantilla = PLANTILLAS_REGLA.find((p) => p.id === id);
    if (!plantilla) return;
    setName(plantilla.nombre);
    setDescription(plantilla.descripcion);
    setTrigger(plantilla.trigger);
    setCondiciones(plantilla.condiciones.map((c) => ({ ...c })));
    setAcciones(plantilla.acciones.map(parseAccionDraft));
    setPlantillaInfo(plantilla);
    setPlantillaSel("");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido || pending) return;
    const body = {
      name: nombre,
      description: description.trim() || null,
      enabled,
      orden: ordenNum,
      trigger,
      conditions: condiciones.map((c) => ({ campo: c.campo, op: c.op, valor: c.valor.trim() })),
      actions: acciones.map(serializarAccion),
    };
    if (editing && regla) update.mutate({ id: regla.id, ...body });
    else create.mutate(body);
  };

  // ---- Control de valor según el tipo de acción ----
  const valorControl = (a: AccionDraft, i: number) => {
    const idValor = `acc-valor-${i}`;
    switch (a.tipo) {
      case "prioridad":
        return (
          <Select value={a.valor} onValueChange={(v) => updAccion(i, { valor: v })}>
            <SelectTrigger id={idValor}>
              <SelectValue placeholder="Selecciona prioridad" />
            </SelectTrigger>
            <SelectContent>
              {PRIORIDADES_TICKET.map((p) => (
                <SelectItem key={p} value={p}>{label(PRIORITIES, p)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "estado":
        return (
          <Select value={a.valor} onValueChange={(v) => updAccion(i, { valor: v })}>
            <SelectTrigger id={idValor}>
              <SelectValue placeholder="Selecciona estado" />
            </SelectTrigger>
            <SelectContent>
              {ESTADOS_TICKET.map((s) => (
                <SelectItem key={s} value={s}>{label(TICKET_STATUS, s)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "asignar":
        return (
          <Select value={a.valor} onValueChange={(v) => updAccion(i, { valor: v })}>
            <SelectTrigger id={idValor}>
              <SelectValue placeholder="Selecciona agente" />
            </SelectTrigger>
            <SelectContent>
              {staff.length === 0 && (
                <SelectItem value="__sin_agentes__" disabled>Sin agentes disponibles</SelectItem>
              )}
              {staff.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name} · {u.role === "admin" ? "admin" : "agente"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "equipo":
        return (
          <Select value={a.valor} onValueChange={(v) => updAccion(i, { valor: v })}>
            <SelectTrigger id={idValor}>
              <SelectValue placeholder="Selecciona equipo" />
            </SelectTrigger>
            <SelectContent>
              {teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "asignar_round_robin":
        return (
          <Select
            value={a.valor || RR_GLOBAL}
            onValueChange={(v) => updAccion(i, { valor: v === RR_GLOBAL ? "" : v })}
          >
            <SelectTrigger id={idValor}>
              <SelectValue placeholder="Selecciona equipo" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={RR_GLOBAL}>(equipo global)</SelectItem>
              {teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "escalar":
        return (
          <Select
            value={a.valor || ESCALAR_MANTENER}
            onValueChange={(v) => updAccion(i, { valor: v === ESCALAR_MANTENER ? "" : v })}
          >
            <SelectTrigger id={idValor}>
              <SelectValue placeholder="Prioridad al escalar" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ESCALAR_MANTENER}>(mantener actual)</SelectItem>
              {PRIORIDADES_TICKET.map((p) => (
                <SelectItem key={p} value={p}>{label(PRIORITIES, p)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      case "nota_interna":
        return (
          <Textarea
            id={idValor}
            rows={2}
            maxLength={1000}
            value={a.valor}
            onChange={(e) => updAccion(i, { valor: e.target.value })}
            placeholder="Ej. Escalado automáticamente por SLA vencido…"
          />
        );
      case "notificar_rol":
        return (
          <div className="grid gap-2 rounded-md border bg-background p-2.5">
            <p className="text-xs font-medium text-muted-foreground">Roles a notificar</p>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  id={`acc-rol-admin-${i}`}
                  checked={a.rolesAdmin}
                  onCheckedChange={(v) => updAccion(i, { rolesAdmin: v })}
                />
                Administradores
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  id={`acc-rol-agente-${i}`}
                  checked={a.rolesAgente}
                  onCheckedChange={(v) => updAccion(i, { rolesAgente: v })}
                />
                Agentes
              </label>
            </div>
            <div className="grid gap-1">
              <Label htmlFor={`acc-mensaje-${i}`} className="text-xs text-muted-foreground">
                Mensaje de la notificación
              </Label>
              <Input
                id={`acc-mensaje-${i}`}
                value={a.mensaje}
                maxLength={800}
                onChange={(e) => updAccion(i, { mensaje: e.target.value })}
                placeholder="Ej. Ticket crítico sin asignar, requiere atención"
              />
            </div>
          </div>
        );
      // (v4.9, RF-172 · T3004) «pausar_sla»: motivo de texto obligatorio (≤200).
      case "pausar_sla":
        return (
          <div className="grid gap-1">
            <Input
              id={idValor}
              value={a.valor}
              maxLength={200}
              onChange={(e) => updAccion(i, { valor: e.target.value })}
              placeholder="Motivo de la pausa (máx. 200)"
              required
            />
            <p className="text-xs text-muted-foreground">
              El SLA deja de contar mientras el ticket esté pausado.
            </p>
          </div>
        );
      // (v4.9, RF-172 · T3004) «reanudar_sla»: sin campo de valor (se envía "").
      case "reanudar_sla":
        return null;
      default:
        return null;
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar regla · ${regla?.name}` : "Nueva regla de automatización"}</DialogTitle>
          <DialogDescription>
            Define cuándo se dispara, qué condiciones debe cumplir el ticket y qué acciones
            ejecuta el motor.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          {/* (v4.7.0, RF-157) Punto de partida opcional: solo en creación. */}
          {!editing && (
            <div className="grid gap-2">
              <Label htmlFor="regla-plantilla" className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-nx-accent" aria-hidden="true" />
                Empezar desde una plantilla…
              </Label>
              <Select value={plantillaSel} onValueChange={aplicarPlantilla}>
                <SelectTrigger id="regla-plantilla">
                  <SelectValue placeholder="— Elegir plantilla —" />
                </SelectTrigger>
                <SelectContent>
                  {PLANTILLAS_REGLA.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {plantillaInfo && (
                <p className="text-xs text-muted-foreground">
                  {plantillaInfo.descripcion}
                </p>
              )}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-[1fr_130px]">
            <div className="grid gap-2">
              <Label htmlFor="regla-nombre">Nombre *</Label>
              <Input
                id="regla-nombre"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Ej. Escalar tickets críticos al crear"
                required
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="regla-orden">Orden</Label>
              <Input
                id="regla-orden"
                type="number"
                min={0}
                max={999}
                value={orden}
                onChange={(e) => setOrden(e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="regla-descripcion">Descripción</Label>
            <Textarea
              id="regla-descripcion"
              rows={2}
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Qué resuelve esta regla y por qué existe (opcional)."
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="regla-trigger">Disparador *</Label>
              <Select value={trigger} onValueChange={setTrigger}>
                <SelectTrigger id="regla-trigger">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TRIGGERS_VALIDOS.map((t) => (
                    <SelectItem key={t} value={t}>{label(TRIGGER_LABEL, t)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={enabled} onCheckedChange={setEnabled} id="regla-enabled" />
                Regla activa (el motor la evalúa en cada evento)
              </label>
            </div>
          </div>

          <Separator />

          {/* ---- Builder de condiciones ---- */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Condiciones</p>
                <p className="text-xs text-muted-foreground">
                  Todas deben cumplirse (Y). Sin condiciones, la regla se aplica siempre.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={agregarCondicion}
                disabled={condiciones.length >= MAX_CONDICIONES}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Añadir condición
              </Button>
            </div>
            {condiciones.length >= MAX_CONDICIONES && (
              <p className="text-xs text-muted-foreground">Máximo {MAX_CONDICIONES} condiciones por regla.</p>
            )}
            {condiciones.map((c, i) => (
              <div
                key={i}
                className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/30 p-2"
              >
                <div className="grid w-full gap-1 sm:w-44">
                  <Label htmlFor={`cond-campo-${i}`} className="text-xs text-muted-foreground">
                    Campo
                  </Label>
                  <Select
                    value={c.campo}
                    onValueChange={(v) => {
                      // (v4.6.1, RF-143) Cambiar de campo invalida el valor: el
                      // desplegable del nuevo campo parte de cero.
                      updCondicion(i, { campo: v, valor: "" });
                    }}
                  >
                    <SelectTrigger id={`cond-campo-${i}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {CAMPOS_CONDICION.map((cc) => (
                        <SelectItem key={cc.campo} value={cc.campo}>{cc.etiqueta}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid w-full gap-1 sm:w-32">
                  <Label htmlFor={`cond-op-${i}`} className="text-xs text-muted-foreground">
                    Operador
                  </Label>
                  <Select
                    value={c.op}
                    onValueChange={(v) => {
                      const op = v as CondicionAutomatizacion["op"];
                      // (v4.6.1, RF-143) Al pasar de texto libre a es/no_es, un
                      // valor que no exista en el catálogo se reinicia para no
                      // guardar condiciones que nunca emparejarían.
                      const valorValido =
                        op === "contiene" || !c.valor || opcionesValorCampo(c.campo).includes(c.valor);
                      updCondicion(i, valorValido ? { op } : { op, valor: "" });
                    }}
                  >
                    <SelectTrigger id={`cond-op-${i}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(["es", "no_es", "contiene"] as const).map((op) => (
                        <SelectItem key={op} value={op}>{OP_LABEL[op]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid min-w-40 flex-1 gap-1">
                  <Label htmlFor={`cond-valor-${i}`} className="text-xs text-muted-foreground">
                    Valor
                  </Label>
                  {/* (v4.6.1, RF-143) es/no_es eligen de un desplegable con los
                      valores del sistema; contiene (o campo sin catálogo)
                      mantiene el texto libre. Si una regla vieja trae un valor
                      que ya no está en el catálogo, se muestra como opción
                      "(valor actual)" para no perder datos en silencio. */}
                  {(c.op === "es" || c.op === "no_es") && opcionesValorCampo(c.campo).length > 0 ? (
                    <Select value={c.valor} onValueChange={(v) => updCondicion(i, { valor: v })}>
                      <SelectTrigger id={`cond-valor-${i}`}>
                        <SelectValue placeholder="Elige un valor del sistema" />
                      </SelectTrigger>
                      <SelectContent>
                        {opcionesValorCampo(c.campo).map((v) => (
                          <SelectItem key={v} value={v}>
                            {etiquetaValorCampo(c.campo, v)}
                          </SelectItem>
                        ))}
                        {c.valor && !opcionesValorCampo(c.campo).includes(c.valor) && (
                          <SelectItem value={c.valor}>{c.valor} (valor actual)</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id={`cond-valor-${i}`}
                      value={c.valor}
                      maxLength={200}
                      onChange={(e) => updCondicion(i, { valor: e.target.value })}
                      placeholder={
                        c.op === "contiene"
                          ? "Texto a buscar dentro del campo"
                          : "Valor libre (campo sin catálogo)"
                      }
                      aria-label={`Valor de la condición ${i + 1}`}
                    />
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() => quitarCondicion(i)}
                  aria-label={`Quitar la condición ${i + 1}`}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
            {condiciones.length === 0 && (
              <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">
                Sin condiciones: la regla se aplicará a cualquier ticket que dispare el evento.
              </p>
            )}
          </div>

          <Separator />

          {/* ---- Builder de acciones ---- */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Acciones</p>
                <p className="text-xs text-muted-foreground">
                  Lo que el motor ejecuta cuando se cumplen las condiciones (entre 1 y{" "}
                  {MAX_ACCIONES}).
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={agregarAccion}
                disabled={acciones.length >= MAX_ACCIONES}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Añadir acción
              </Button>
            </div>
            {acciones.length >= MAX_ACCIONES && (
              <p className="text-xs text-muted-foreground">Máximo {MAX_ACCIONES} acciones por regla.</p>
            )}
            {acciones.map((a, i) => (
              <div key={i} className="space-y-2 rounded-lg border bg-muted/30 p-2">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="grid w-full gap-1 sm:w-52">
                    <Label htmlFor={`acc-tipo-${i}`} className="text-xs text-muted-foreground">
                      Acción
                    </Label>
                    <Select value={a.tipo} onValueChange={(v) => cambiarTipo(i, v as TipoAccion)}>
                      <SelectTrigger id={`acc-tipo-${i}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TIPOS_ACCION_VALIDOS.map((t) => (
                          <SelectItem key={t} value={t}>{label(ACCION_LABEL, t)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {a.tipo === "notificar_rol" ? (
                    <div className="min-w-48 flex-1">{valorControl(a, i)}</div>
                  ) : a.tipo === "reanudar_sla" ? (
                    // (v4.9, RF-172) Sin campo de valor: hueco que mantiene el
                    // botón de quitar alineado como en el resto de filas.
                    <div className="min-w-48 flex-1" aria-hidden="true" />
                  ) : (
                    <div className="grid min-w-48 flex-1 gap-1">
                      <Label htmlFor={`acc-valor-${i}`} className="text-xs text-muted-foreground">
                        {a.tipo === "pausar_sla" ? "Valor *" : "Valor"}
                      </Label>
                      {valorControl(a, i)}
                    </div>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => quitarAccion(i)}
                    aria-label={`Quitar la acción ${i + 1}`}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
                {/* (v4.9, RF-172 · T3004) Ayuda contextual de las acciones SLA. */}
                {ACCION_AYUDA[a.tipo] && (
                  <p className="text-xs text-muted-foreground">{ACCION_AYUDA[a.tipo]}</p>
                )}
              </div>
            ))}
          </div>

          {errores.length > 0 && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3" role="alert">
              <p className="flex items-center gap-2 text-sm font-medium text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                Revisa estos puntos antes de guardar:
              </p>
              <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-sm text-destructive">
                {errores.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending || !valido}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              <Zap className="h-4 w-4" aria-hidden="true" />
              {editing ? "Guardar cambios" : "Crear regla"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Diálogo de prueba (dry-run) ====================

function ProbarReglaDialog({
  regla, onOpenChange,
}: {
  regla: ReglaAutomatizacion;
  onOpenChange: (o: boolean) => void;
}) {
  const [texto, setTexto] = useState("");
  const [debounced, setDebounced] = useState("");
  const [elegido, setElegido] = useState<TicketBusqueda | null>(null);
  const [resultado, setResultado] = useState<ResultadoTest | null>(null);

  // Búsqueda con retardo (debounce) para no golpear la API en cada tecla.
  useEffect(() => {
    const t = setTimeout(() => setDebounced(texto.trim()), 300);
    return () => clearTimeout(t);
  }, [texto]);

  const tickets = useQuery({
    queryKey: ["automatizacion-test-tickets", debounced],
    queryFn: () =>
      apiGet<ListResponse<TicketBusqueda>>(`/api/tickets?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
    staleTime: 30_000,
  });

  const test = useMutation({
    mutationFn: (ticketId: string) =>
      apiPost<ResultadoTest>("/api/automatizacion/test", { reglaId: regla.id, ticketId }),
    onSuccess: (res) => setResultado(res),
    onError: (e: Error) => toast.error(e.message),
  });

  const elegirTicket = (t: TicketBusqueda) => {
    setElegido(t);
    setResultado(null);
    test.mutate(t.id);
  };

  const resultados = tickets.data?.data?.slice(0, 8) ?? [];

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Probar regla · {regla.name}</DialogTitle>
          <DialogDescription>
            Simula la regla sobre un ticket real. La prueba no modifica el ticket.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="test-busqueda">Buscar ticket</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id="test-busqueda"
                className="pl-8"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder="Código o título. Ej. TKT-0005 o impresora"
                autoComplete="off"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Escribe al menos 2 caracteres para buscar.
            </p>
          </div>

          {debounced.length >= 2 && (
            <div className="rounded-lg border bg-card">
              {tickets.isLoading ? (
                <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Buscando tickets…
                </p>
              ) : tickets.isError ? (
                <p className="p-3 text-sm text-destructive">
                  {tickets.error instanceof Error ? tickets.error.message : "No se pudo buscar tickets."}
                </p>
              ) : resultados.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">Sin resultados para «{debounced}».</p>
              ) : (
                <ul className={SCROLL_INNER} role="listbox" aria-label="Resultados de tickets">
                  {resultados.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={elegido?.id === t.id}
                        onClick={() => elegirTicket(t)}
                        className={`flex w-full items-center gap-3 border-b px-3 py-2 text-left text-sm transition-colors last:border-b-0 hover:bg-muted/60 ${
                          elegido?.id === t.id ? "bg-nx-accent/10" : ""
                        }`}
                      >
                        <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                          {t.code}
                        </code>
                        <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        <Badge variant="outline" className={priorityBadge[t.priority] ?? inactiveBadge}>
                          {label(PRIORITIES, t.priority)}
                        </Badge>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {test.isPending && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Evaluando la regla
              sobre {elegido?.code ?? "el ticket"}…
            </p>
          )}

          {test.isError && (
            <p className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {test.error instanceof Error ? test.error.message : "No se pudo ejecutar la prueba."}
            </p>
          )}

          {resultado && (
            <div className="space-y-3 rounded-lg border bg-card p-3 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                {resultado["aplicaría"] ? (
                  <Badge variant="outline" className={successBadge}>
                    <CheckCircle2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Aplicaría
                  </Badge>
                ) : (
                  <Badge variant="outline" className={dangerBadge}>
                    <XCircle className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> No aplicaría
                  </Badge>
                )}
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">
                  {resultado.ticket.code}
                </code>
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" title={resultado.ticket.title}>
                  {resultado.ticket.title}
                </span>
              </div>

              {resultado.condiciones.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  La regla no tiene condiciones: se aplicaría a cualquier ticket que dispare el evento.
                </p>
              ) : (
                <div className="overflow-hidden rounded-lg border">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Condición</TableHead>
                          <TableHead>Detalle</TableHead>
                          <TableHead className="w-24 text-right">¿Cumple?</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {resultado.condiciones.map((c, i) => (
                          <TableRow key={i}>
                            <TableCell className="text-sm">{campoEtiqueta(c.campo)}</TableCell>
                            <TableCell className="text-sm text-muted-foreground">
                              {OP_LABEL[c.op] ?? c.op} {c.valor}
                            </TableCell>
                            <TableCell className="text-right">
                              {c.cumple ? (
                                <span className="inline-flex items-center gap-1 text-sm font-medium text-nx-success">
                                  <Check className="h-4 w-4" aria-hidden="true" /> Sí
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-sm font-medium text-destructive">
                                  <X className="h-4 w-4" aria-hidden="true" /> No
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Acciones que se ejecutarían
                </p>
                <ul className="space-y-1">
                  {resultado.acciones.map((a, i) => (
                    <li key={i} className="flex items-start gap-2 text-sm">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-nx-success" aria-hidden="true" />
                      <span>{a.descripcion}</span>
                    </li>
                  ))}
                  {resultado.acciones.length === 0 && (
                    <li className="text-sm text-muted-foreground">La regla no define acciones.</li>
                  )}
                </ul>
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            La prueba usa la misma evaluación que el motor en vivo, pero no modifica el ticket.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Sheet de historial ====================

function HistorialReglaSheet({
  regla, onOpenChange,
}: {
  regla: ReglaAutomatizacion;
  onOpenChange: (o: boolean) => void;
}) {
  const q = useQuery({
    queryKey: ["automatizacion-log", regla.id],
    queryFn: () =>
      apiGet<ListResponse<LogAutomatizacion>>(
        `/api/automatizacion/log?reglaId=${encodeURIComponent(regla.id)}&take=100`
      ),
  });

  const logs = q.data?.data ?? [];

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-nx-accent" aria-hidden="true" /> Historial de ejecuciones
          </SheetTitle>
          <SheetDescription>
            Regla «{regla.name}» · últimas {Math.min(100, Math.max(logs.length, 1))} ejecuciones
            registradas por el motor.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-auto p-4">
          {q.isLoading ? (
            <TableSkeleton rows={6} cols={5} />
          ) : q.isError ? (
            <EmptyState
              icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
              title="No se pudo cargar el historial"
              description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
              action={
                <Button variant="outline" size="sm" onClick={() => q.refetch()}>
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
                </Button>
              }
            />
          ) : logs.length === 0 ? (
            <EmptyState
              icon={<History className="h-8 w-8" aria-hidden="true" />}
              title="Sin ejecuciones registradas"
              description="Esta regla aún no se ha disparado (o sus ejecuciones no generaron registro)."
            />
          ) : (
            <div className="overflow-hidden rounded-lg border bg-card">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-40">Fecha y hora</TableHead>
                      <TableHead className="w-36">Evento</TableHead>
                      <TableHead className="w-24">Ticket</TableHead>
                      <TableHead>Resultado</TableHead>
                      <TableHead className="w-20 text-right">Duración</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                          {fmtDateTime(l.createdAt)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className={triggerBadgeClass[l.evento] ?? inactiveBadge}>
                            {label(TRIGGER_LABEL, l.evento)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {l.ticketCode ? (
                            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                              {l.ticketCode}
                            </code>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {l.ok ? (
                            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-nx-success">
                              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Correcto
                            </span>
                          ) : (
                            <span className="inline-flex items-start gap-1.5 text-sm font-medium text-destructive">
                              <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                              <span
                                className="block max-w-56 font-normal text-muted-foreground"
                                title={l.error ?? undefined}
                              >
                                {l.error ? l.error : "Error"}
                              </span>
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums text-muted-foreground">
                          {l.duracionMs} ms
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ==================== Sección 2 · Mantenimiento automático ====================

function MantenimientoAutomatico() {
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<SettingsResponse>("/api/settings"),
  });

  // Valores del servidor (defaults 7/2 si las claves autoclose_* aún no existen).
  // Sin useEffect: el formulario se deriva de la consulta y el «override» local
  // solo entra en juego cuando el usuario modifica algo (sin setState-in-effect).
  const valoresServidor = useMemo(() => {
    const data = settings.data;
    const leerClave = (key: string): string | undefined => {
      const raiz = data?.[key];
      if (typeof raiz === "string") return raiz;
      const interno = data?.settings?.[key];
      if (typeof interno === "string") return interno;
      return undefined;
    };
    const entero = (raw: string | undefined, min: number, max: number, def: string): string => {
      const n = Number(raw);
      return Number.isInteger(n) && n >= min && n <= max ? String(n) : def;
    };
    return {
      enabled: leerClave("autoclose_enabled") !== "false",
      days: entero(leerClave("autoclose_days"), 1, 365, "7"),
      aviso: entero(leerClave("autoclose_aviso_dias"), 0, 365, "2"),
    };
  }, [settings.data]);

  const [override, setOverride] = useState<{ enabled: boolean; days: string; aviso: string } | null>(null);
  const enabled = override?.enabled ?? valoresServidor.enabled;
  const days = override?.days ?? valoresServidor.days;
  const aviso = override?.aviso ?? valoresServidor.aviso;

  const daysNum = Number(days);
  const avisoNum = Number(aviso);
  const validoAuto =
    Number.isInteger(daysNum) && daysNum >= 1 && daysNum <= 365 &&
    Number.isInteger(avisoNum) && avisoNum >= 0 && avisoNum <= 365 && avisoNum < daysNum;

  const guardar = useMutation({
    mutationFn: () =>
      apiPut<unknown>("/api/settings", {
        autoclose_enabled: enabled ? "true" : "false",
        autoclose_days: String(daysNum),
        autoclose_aviso_dias: String(avisoNum),
      }),
    onSuccess: () => {
      toast.success("Configuración de auto-cierre guardada");
      setOverride(null); // re-sincroniza con la respuesta del servidor
      void qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const ejecutarJobs = useMutation({
    mutationFn: () => apiPost<JobsRunResult>("/api/jobs/run", {}),
    onSuccess: (res) => {
      const partes = [
        `SLA: ${sumarSeccion(res.sla)}`,
        `Auto-cierre: ${sumarSeccion(res.autocierre)}`,
        `Recurrencias: ${sumarSeccion(res.recurrencias)}`,
        `Reportes: ${sumarSeccion(res.reportes)}`,
        `Webhooks: ${sumarSeccion(res.webhooks)}`,
      ].join(" · ");
      const errores = res.errores ?? [];
      if (errores.length > 0) {
        toast.warning(`Trabajos ejecutados con ${errores.length} error(es)`, {
          description: errores.slice(0, 3).join(" · "),
        });
      } else {
        toast.success(partes);
      }
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section aria-labelledby="auto-mantenimiento-titulo">
      <Card>
        <CardHeader>
          <CardTitle id="auto-mantenimiento-titulo" className="flex items-center gap-2 text-base">
            <Timer className="h-4 w-4 shrink-0 text-nx-accent" aria-hidden="true" /> Mantenimiento automático
          </CardTitle>
          <CardDescription>
            Tareas periódicas que mantienen la cola sana sin intervención manual.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* ---- Auto-cierre de tickets resueltos ---- */}
          <div className="space-y-4 rounded-lg border p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <h3 className="text-sm font-semibold">Auto-cierre de tickets resueltos</h3>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  El trabajo programado cierra los tickets en estado «Resuelto» que no registren
                  actividad del solicitante durante los días indicados. Antes de cerrar, los avisos
                  previos se envían al solicitante como recordatorio.
                </p>
              </div>
              <label className="flex shrink-0 items-center gap-2 text-sm" title="Activar o desactivar el auto-cierre">
                <Switch
                  id="autoclose-enabled"
                  checked={enabled}
                  onCheckedChange={(v) => setOverride({ enabled: v, days, aviso })}
                  aria-label="Cerrar tickets resueltos sin actividad"
                />
                <span className="sr-only sm:not-sr-only">Activado</span>
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="autoclose-days">Días sin actividad *</Label>
                <Input
                  id="autoclose-days"
                  type="number"
                  min={1}
                  max={365}
                  value={days}
                  onChange={(e) => setOverride({ enabled, days: e.target.value, aviso })}
                  aria-describedby="autoclose-days-ayuda"
                />
                <p id="autoclose-days-ayuda" className="text-xs text-muted-foreground">
                  Días que espera el trabajo antes de cerrar un ticket resuelto (1 a 365).
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="autoclose-aviso">Aviso previo (días) *</Label>
                <Input
                  id="autoclose-aviso"
                  type="number"
                  min={0}
                  max={365}
                  value={aviso}
                  onChange={(e) => setOverride({ enabled, days, aviso: e.target.value })}
                  aria-describedby="autoclose-aviso-ayuda"
                />
                <p id="autoclose-aviso-ayuda" className="text-xs text-muted-foreground">
                  Días antes del cierre en que se envía el recordatorio al solicitante.
                </p>
              </div>
            </div>
            {!validoAuto && (
              <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                Revisa los días: deben ser enteros entre 1 y 365 y el aviso previo debe ser menor
                que los días sin actividad.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {settings.isLoading
                  ? "Cargando configuración actual…"
                  : settings.isError
                    ? "No se pudo leer la configuración; se muestran los valores por defecto."
                    : "Valores actuales del sistema (por defecto: activado, 7 días, aviso a 2 días)."}
              </p>
              <Button
                size="sm"
                onClick={() => guardar.mutate()}
                disabled={!validoAuto || guardar.isPending}
              >
                {guardar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Guardar
              </Button>
            </div>
          </div>

          {/* ---- Ejecución manual de trabajos ---- */}
          <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">Trabajos programados</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Ejecuta ahora la barrida de SLA (escalados), auto-cierre, recurrencias, reportes y
                webhooks sin esperar al siguiente intervalo programado.
              </p>
            </div>
            <Button
              variant="outline"
              className="shrink-0"
              onClick={() => ejecutarJobs.mutate()}
              disabled={ejecutarJobs.isPending}
            >
              {ejecutarJobs.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4" aria-hidden="true" />
              )}
              Ejecutar trabajos ahora
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

// ==================== Sección 3 · Tickets recurrentes ====================

function RecurrenciasTickets() {
  const qc = useQueryClient();
  const q = useList<ListResponse<RecurrenciaTicket>>(["recurrencias"], "/api/recurrencias");
  const { users, nombreUsuario } = useCatalogos();
  const temas = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");

  const [editing, setEditing] = useState<RecurrenciaTicket | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<RecurrenciaTicket | null>(null);

  const remove = useRemove("/api/recurrencias", ["recurrencias"], {
    onSuccessMessage: "Recurrencia eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });

  // Switch activo: PATCH optimista con rollback.
  const toggle = useMutation({
    mutationFn: ({ id, activo }: { id: string; activo: boolean }) =>
      apiPatch<unknown>(`/api/recurrencias/${id}`, { activo }),
    onMutate: async ({ id, activo }) => {
      await qc.cancelQueries({ queryKey: ["recurrencias"] });
      const prev = qc.getQueryData<ListResponse<RecurrenciaTicket>>(["recurrencias", undefined]);
      if (prev) {
        qc.setQueryData<ListResponse<RecurrenciaTicket>>(["recurrencias", undefined], {
          ...prev,
          data: prev.data.map((r) => (r.id === id ? { ...r, activo } : r)),
        });
      }
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["recurrencias", undefined], ctx.prev);
      toast.error(e.message);
    },
    onSuccess: () => toast.success("Recurrencia actualizada"),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["recurrencias"] }),
  });

  const recurrencias = q.data?.data ?? [];
  const usuarios = users.data?.data ?? [];
  const listaTemas = (temas.data?.data ?? []).filter((t) => t.active);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (r: RecurrenciaTicket) => {
    setEditing(r);
    setFormOpen(true);
  };

  return (
    <section aria-labelledby="auto-recurrencias-titulo" className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 id="auto-recurrencias-titulo" className="flex items-center gap-2 text-base font-semibold">
            <Repeat className="h-4 w-4 shrink-0 text-nx-accent" aria-hidden="true" /> Tickets recurrentes
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            El trabajo programado crea el ticket automáticamente en la fecha indicada y reprograma
            la siguiente según la frecuencia.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar recurrencias">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva recurrencia
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar las recurrencias"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : recurrencias.length === 0 ? (
        <EmptyState
          icon={<Repeat className="h-8 w-8" aria-hidden="true" />}
          title="Sin tickets recurrentes"
          description="Crea una plantilla para generar tickets periódicos: inventarios mensuales, respaldos trimestrales, etc."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva recurrencia
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-44">Título</TableHead>
                  <TableHead className="w-28">Tipo</TableHead>
                  <TableHead className="w-28">Prioridad</TableHead>
                  <TableHead className="hidden md:table-cell w-28">Frecuencia</TableHead>
                  <TableHead className="hidden lg:table-cell">Solicitante</TableHead>
                  <TableHead className="hidden sm:table-cell w-40">Próxima ejecución</TableHead>
                  <TableHead className="hidden xl:table-cell w-28">Último ticket</TableHead>
                  <TableHead className="w-20">Activa</TableHead>
                  <TableHead className="w-20 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recurrencias.map((r) => (
                  <TableRow key={r.id} className={r.activo ? "" : "opacity-60"}>
                    <TableCell>
                      <span className="block max-w-52 truncate font-medium" title={r.title}>
                        {r.title}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={tipoTicketBadge[r.type] ?? inactiveBadge}>
                        {labelTipoTicket(r.type)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={priorityBadge[r.priority] ?? inactiveBadge}>
                        {label(PRIORITIES, r.priority)}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm">
                      {label(FRECUENCIA_LABEL, r.frecuencia)}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell max-w-40">
                      <span className="block truncate text-sm text-muted-foreground">
                        {nombreUsuario(r.requesterId) ?? r.requesterId}
                      </span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-sm text-muted-foreground">
                      {fmtDateTime(r.nextRunAt)}
                    </TableCell>
                    <TableCell className="hidden xl:table-cell">
                      {r.lastTicketCode ? (
                        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                          {r.lastTicketCode}
                        </code>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={r.activo}
                        onCheckedChange={(v) => toggle.mutate({ id: r.id, activo: v })}
                        disabled={toggle.isPending}
                        aria-label={`Activar o desactivar la recurrencia ${r.title}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(r)}
                          aria-label={`Editar la recurrencia ${r.title}`}
                          title="Editar la recurrencia"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteTarget(r)}
                          aria-label={`Eliminar la recurrencia ${r.title}`}
                          title="Eliminar la recurrencia"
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

      <RecurrenciaDialog
        key={editing?.id ?? "new"}
        open={formOpen}
        onOpenChange={setFormOpen}
        recurrencia={editing}
        usuarios={usuarios}
        temas={listaTemas}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la recurrencia «{deleteTarget?.title ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              No se generarán más tickets a partir de esta plantilla. Los tickets ya creados se
              conservan. Esta acción no se puede deshacer.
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
    </section>
  );
}

// ==================== Diálogo de recurrencia (CRUD) ====================

function RecurrenciaDialog({
  open, onOpenChange, recurrencia, usuarios, temas,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  recurrencia: RecurrenciaTicket | null;
  usuarios: User[];
  temas: HelpTopic[];
}) {
  const editing = !!recurrencia;
  const [title, setTitle] = useState(recurrencia?.title ?? "");
  const [description, setDescription] = useState(recurrencia?.description ?? "");
  const [type, setType] = useState<string>(recurrencia?.type ?? "incidente");
  const [category, setCategory] = useState(recurrencia?.category ?? "");
  const [priority, setPriority] = useState<string>(recurrencia?.priority ?? "media");
  const [requesterId, setRequesterId] = useState(recurrencia?.requesterId ?? "");
  const [helpTopicId, setHelpTopicId] = useState(recurrencia?.helpTopicId ?? "");
  const [frecuencia, setFrecuencia] = useState<string>(recurrencia?.frecuencia ?? "mensual");
  const [nextRunAt, setNextRunAt] = useState(toLocalInputValue(recurrencia?.nextRunAt));

  const create = useCreate<Record<string, unknown>>("/api/recurrencias", ["recurrencias"], {
    onSuccessMessage: "Recurrencia creada",
    onDone: () => onOpenChange(false),
  });
  const update = useUpdate<Record<string, unknown>>("/api/recurrencias", ["recurrencias"], {
    onSuccessMessage: "Recurrencia actualizada",
    onDone: () => onOpenChange(false),
  });
  const pending = create.isPending || update.isPending;

  const errores: string[] = [];
  if (title.trim().length < 3 || title.trim().length > 120) {
    errores.push("El título debe tener entre 3 y 120 caracteres.");
  }
  if (!requesterId) {
    errores.push("Selecciona el solicitante que recibirá los tickets generados.");
  }
  if (!nextRunAt || Number.isNaN(new Date(nextRunAt).getTime())) {
    errores.push("Indica la fecha y hora de la próxima ejecución.");
  }
  const valido = errores.length === 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valido || pending) return;
    const body = {
      title: title.trim(),
      description: description.trim() || null,
      type,
      category: category || undefined,
      priority,
      requesterId,
      helpTopicId: helpTopicId || undefined,
      frecuencia,
      nextRunAt: new Date(nextRunAt).toISOString(),
    };
    if (editing && recurrencia) update.mutate({ id: recurrencia.id, ...body });
    else create.mutate(body);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editing ? `Editar recurrencia · ${recurrencia?.title}` : "Nueva recurrencia de tickets"}
          </DialogTitle>
          <DialogDescription>
            Plantilla con la que el trabajo programado crea un ticket nuevo y reprograma la
            siguiente ejecución según la frecuencia.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="rec-titulo">Título *</Label>
            <Input
              id="rec-titulo"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              placeholder="Ej. Inventario mensual de activos"
              required
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="rec-descripcion">Descripción</Label>
            <Textarea
              id="rec-descripcion"
              rows={2}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Cuerpo con el que se crea el ticket (opcional)."
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="rec-tipo">Tipo *</Label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id="rec-tipo"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TIPOS_TICKET.map((t) => (
                    <SelectItem key={t} value={t}>{labelTipoTicket(t)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rec-categoria">Categoría</Label>
              <Select
                value={category || "rec-sin-categoria"}
                onValueChange={(v) => setCategory(v === "rec-sin-categoria" ? "" : v)}
              >
                <SelectTrigger id="rec-categoria">
                  <SelectValue placeholder="(sin categoría)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rec-sin-categoria">(sin categoría)</SelectItem>
                  {Object.entries(TICKET_CATEGORIES).map(([value, text]) => (
                    <SelectItem key={value} value={value}>{text}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="rec-prioridad">Prioridad *</Label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger id="rec-prioridad"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PRIORIDADES_TICKET.map((p) => (
                    <SelectItem key={p} value={p}>{label(PRIORITIES, p)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rec-solicitante">Solicitante *</Label>
              <Select value={requesterId} onValueChange={setRequesterId}>
                <SelectTrigger id="rec-solicitante">
                  <SelectValue placeholder="Selecciona solicitante" />
                </SelectTrigger>
                <SelectContent>
                  {usuarios.map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="rec-tema">Tema de ayuda</Label>
              <Select
                value={helpTopicId || "rec-sin-tema"}
                onValueChange={(v) => setHelpTopicId(v === "rec-sin-tema" ? "" : v)}
              >
                <SelectTrigger id="rec-tema">
                  <SelectValue placeholder="(ninguno)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="rec-sin-tema">(ninguno)</SelectItem>
                  {temas.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rec-frecuencia">Frecuencia *</Label>
              <Select value={frecuencia} onValueChange={setFrecuencia}>
                <SelectTrigger id="rec-frecuencia"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(FRECUENCIA_LABEL).map(([value, text]) => (
                    <SelectItem key={value} value={value}>{text}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="rec-next">Próxima ejecución *</Label>
            <Input
              id="rec-next"
              type="datetime-local"
              value={nextRunAt}
              onChange={(e) => setNextRunAt(e.target.value)}
              required
            />
            <p className="text-xs text-muted-foreground">
              El trabajo programado crea el ticket automáticamente en esta fecha y hora, y
              reprograma la siguiente según la frecuencia.
            </p>
          </div>

          {errores.length > 0 && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3" role="alert">
              <ul className="list-inside list-disc space-y-0.5 text-sm text-destructive">
                {errores.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending || !valido}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              <Repeat className="h-4 w-4" aria-hidden="true" />
              {editing ? "Guardar cambios" : "Crear recurrencia"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Vista principal ====================

export function AdminAutomatizacion(): JSX.Element {
  return (
    <div className="space-y-8">
      <ReglasAutomatizacion />
      <MantenimientoAutomatico />
      <RecurrenciasTickets />
    </div>
  );
}
