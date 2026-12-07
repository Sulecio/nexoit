"use client";
// (v4.5.1, RF-131) Nexo TI — Administración · Documentación
// Panel de gestión del sistema de ayuda integrada: KPIs de cobertura, tabla de
// cobertura por módulo, catálogo filtrable de documentos (tipo/estado/búsqueda),
// deuda documental (sinDoc), pendientes de actualización, cambio de estado con
// confirmación + nota de auditoría e historial de cambios filtrable por doc.
// Se renderiza dentro de un <TabsContent value="documentacion"> de admin-view
// (sin Tabs raíz propio). APIs congeladas: /api/help/admin/** y /api/help/docs/[id].
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, AlertTriangle, BookCheck, BookOpen, CheckCircle2, Eye, FileCheck2, FilePenLine,
  FilePlus2, History, Info, Loader2, MoreHorizontal, Pencil, RefreshCw, Users, X,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { AdminDocEditor } from "@/components/nexoti/admin-doc-editor";
import { cn } from "@/lib/utils";
import { apiGet, apiPost, fmtDate, fmtDateTime } from "@/lib/nexoti/api";
import { useAuth } from "@/lib/nexoti/use-auth";
import { useHelpStore } from "@/lib/nexoti/help-store";
import type { HelpDocEstado, HelpOverview } from "@/lib/nexoti/help/types";

// ==================== Tipos locales (espejo de las APIs congeladas) ====================

/** Doc del overview: meta + bandera de contenido por detrás de la versión actual. */
type OverviewDoc = HelpOverview["docs"][number];

/** Evento de auditoría (GET /api/help/admin/historial, select exacto de la ruta). */
interface HelpEvento {
  id: string;
  docId: string;
  accion: string;
  estadoAnterior: string | null;
  estadoNuevo: string | null;
  actorName: string | null;
  detalle: string | null;
  createdAt: string;
}

interface HistorialResponse {
  eventos: HelpEvento[];
}

interface CambioEstadoResponse {
  ok: boolean;
  doc: HelpOverview["docs"][number];
}

/** GET /api/help/docs/[id] — meta + cuerpo markdown (null si restringido). */
interface DocDetalleResponse {
  meta: HelpOverview["docs"][number];
  cuerpo: string | null;
  restringido?: boolean;
}

/** Fila de la tabla de cobertura: un módulo del mapa funcional. */
interface FilaCobertura {
  moduloId: string;
  doc: OverviewDoc | null;
}

/** (RF-140) Cobertura de funcionalidades por módulo (extensión del overview). */
interface CoberturaFuncionalidadModulo {
  moduloId: string;
  nombre: string;
  total: number;
  documentadas: number;
}

interface CoberturaFuncionalidad {
  porModulo: CoberturaFuncionalidadModulo[];
  total: number;
  documentadas: number;
}

/** Overview extendido (RF-140): la API añade coberturaFuncionalidad. */
type OverviewCompleto = HelpOverview & { coberturaFuncionalidad?: CoberturaFuncionalidad };

// ==================== Constantes y helpers ====================

const ESTADO_LABEL: Record<HelpDocEstado, string> = {
  publicado: "Publicado",
  borrador: "Borrador",
  desactualizado: "Desactualizado",
};

/** Etiqueta del botón de confirmación según el estado destino. */
const ESTADO_ACCION: Record<HelpDocEstado, string> = {
  publicado: "Publicar",
  borrador: "Pasar a borrador",
  desactualizado: "Marcar desactualizado",
};

const ESTADO_DESCRIPCION: Record<HelpDocEstado, string> = {
  publicado: "El documento quedará visible en el Centro de ayuda para los roles autorizados.",
  borrador: "El documento se ocultará del Centro de ayuda y solo será visible desde este panel.",
  desactualizado: "El documento seguirá visible, pero marcado como no confiable para la versión actual de la aplicación.",
};

const estadoBadgeClass: Record<HelpDocEstado, string> = {
  publicado: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900",
  borrador: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  desactualizado: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
};

const sinDocBadgeClass =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

const TIPO_OPTIONS = [
  { value: "usuario", label: "Usuario" },
  { value: "administracion", label: "Administración" },
];

const ESTADO_OPTIONS = [
  { value: "publicado", label: "Publicado" },
  { value: "borrador", label: "Borrador" },
  { value: "desactualizado", label: "Desactualizado" },
];

/** Scroll interno discreto (patrón del proyecto para listas largas). */
const SCROLL_INNER =
  "max-h-[26rem] overflow-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

/** «modulo.tickets» → «tickets»; ids legibles como fallback humano. */
function humanizarId(id: string): string {
  return id
    .split(/[-_.]/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

// ==================== Piezas visuales ====================

function EstadoBadge({ estado }: { estado: HelpDocEstado }) {
  return (
    <Badge variant="outline" className={cn("whitespace-nowrap font-medium", estadoBadgeClass[estado])}>
      {ESTADO_LABEL[estado]}
    </Badge>
  );
}

function TipoBadge({ tipo }: { tipo: "usuario" | "administracion" }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "whitespace-nowrap font-medium",
        tipo === "administracion" &&
          "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900"
      )}
    >
      {tipo === "administracion" ? "Administración" : "Usuario"}
    </Badge>
  );
}

/** Mini badge de estado para la línea de tiempo del historial. */
function MiniEstado({ estado }: { estado: string }) {
  if (!(estado in ESTADO_LABEL)) {
    return <span className="font-medium text-foreground">{estado}</span>;
  }
  const e = estado as HelpDocEstado;
  return (
    <Badge variant="outline" className={cn("px-1.5 py-0 text-[10px] leading-4", estadoBadgeClass[e])}>
      {ESTADO_LABEL[e]}
    </Badge>
  );
}

/** Versión aplicable vs versión actual, con marca ámbar si quedó por detrás. */
function CeldaVersion({ doc, versionApp }: { doc: OverviewDoc; versionApp: string }) {
  const aplicable = doc.versionAplicable ? `v${doc.versionAplicable}` : "sin límite";
  if (doc.desactualizado) {
    return (
      <span
        className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-amber-700 dark:text-amber-400"
        title={`Contenido desactualizado: solo cubre hasta ${aplicable} y la aplicación va por v${versionApp}`}
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="tabular-nums">
          {aplicable} &lt; v{versionApp}
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap text-xs tabular-nums">
      {aplicable}
      <span className="text-muted-foreground">· v{versionApp} actual</span>
    </span>
  );
}

/** Menú «Cambiar estado» por fila (las 3 transiciones; la actual queda deshabilitada). */
function MenuEstado({ doc, onCambiar }: { doc: OverviewDoc; onCambiar: (doc: OverviewDoc, estado: HelpDocEstado) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          aria-label={`Cambiar el estado de ${doc.titulo}`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>Cambiar estado</DropdownMenuLabel>
        <DropdownMenuItem disabled={doc.estado === "publicado"} onClick={() => onCambiar(doc, "publicado")}>
          <CheckCircle2 aria-hidden="true" /> Publicar
        </DropdownMenuItem>
        <DropdownMenuItem disabled={doc.estado === "borrador"} onClick={() => onCambiar(doc, "borrador")}>
          <FilePenLine aria-hidden="true" /> Pasar a borrador
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={doc.estado === "desactualizado"}
          onClick={() => onCambiar(doc, "desactualizado")}
        >
          <AlertTriangle aria-hidden="true" /> Marcar desactualizado
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ==================== Componente principal ====================

export function AdminDocumentacion() {
  const abrirDocHelp = useHelpStore((s) => s.abrirDoc);
  const { session, loading: sesionCargando } = useAuth();
  const qc = useQueryClient();

  // ---- Filtros del catálogo de documentos ----
  const [filtroTipo, setFiltroTipo] = useState("todos");
  const [filtroEstado, setFiltroEstado] = useState("todos");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");

  // Búsqueda con debounce (patrón de admin-view)
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // ---- Paneles ----
  const [docVer, setDocVer] = useState<OverviewDoc | null>(null); // Sheet «Ver»
  const [confirmar, setConfirmar] = useState<{ doc: OverviewDoc; nuevo: HelpDocEstado } | null>(null);
  const [nota, setNota] = useState("");
  const [historialDocId, setHistorialDocId] = useState<string | null>(null);

  // ---- Editor de documentación (RF-141): docId null = documento nuevo ----
  const [editorDocId, setEditorDocId] = useState<string | null>(null);
  const [editorAbierto, setEditorAbierto] = useState(false);
  const [editorSesion, setEditorSesion] = useState(0); // key: remonta el editor por apertura

  // ---- Datos (React Query, claves congeladas del squad) ----
  const overviewQ = useQuery({
    queryKey: ["help", "admin", "overview"],
    queryFn: () => apiGet<OverviewCompleto>("/api/help/admin/overview"),
  });

  const historialQ = useQuery({
    queryKey: ["help", "admin", "historial", historialDocId ?? "todos"],
    queryFn: () =>
      apiGet<HistorialResponse>(
        historialDocId
          ? `/api/help/admin/historial?docId=${encodeURIComponent(historialDocId)}`
          : "/api/help/admin/historial"
      ),
  });

  // Cuerpo del doc del Sheet — misma clave que el Centro de ayuda (caché compartida)
  const docVerId = docVer?.id ?? "";
  const docQ = useQuery({
    queryKey: ["help", "doc", docVerId],
    queryFn: () => apiGet<DocDetalleResponse>(`/api/help/docs/${encodeURIComponent(docVerId)}`),
    enabled: docVer !== null,
  });

  const overview = overviewQ.data;
  const docs = useMemo(() => overview?.docs ?? [], [overview]);
  const versionApp = overview?.versionApp ?? "";

  /** Docs pendientes: estado «desactualizado» o contenido por detrás de la versión. */
  const pendientes = useMemo(
    () => docs.filter((d) => d.desactualizado || d.estado === "desactualizado"),
    [docs]
  );

  /** Cobertura por módulo: docs modulo.* + sinDoc (orden alfabético). */
  const filasCobertura = useMemo<FilaCobertura[]>(() => {
    const filas = new Map<string, FilaCobertura>();
    for (const doc of docs) {
      if (!doc.id.startsWith("modulo.")) continue;
      filas.set(doc.id.slice("modulo.".length), { moduloId: doc.id.slice("modulo.".length), doc });
    }
    for (const id of overview?.sinDoc ?? []) {
      if (!filas.has(id)) filas.set(id, { moduloId: id, doc: null });
    }
    return [...filas.values()].sort((a, b) => a.moduloId.localeCompare(b.moduloId, "es"));
  }, [docs, overview?.sinDoc]);

  /** Catálogo filtrado por tipo, estado y búsqueda (título, id, categoría, palabras clave). */
  const docsFiltrados = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return docs
      .filter(
        (d) =>
          (filtroTipo === "todos" || d.tipo === filtroTipo) &&
          (filtroEstado === "todos" ||
            d.estado === filtroEstado ||
            (filtroEstado === "desactualizado" && d.desactualizado)) &&
          (needle === "" ||
            `${d.titulo} ${d.id} ${d.categoria} ${d.palabrasClave.join(" ")}`
              .toLowerCase()
              .includes(needle))
      )
      .sort((a, b) => a.titulo.localeCompare(b.titulo, "es"));
  }, [docs, filtroTipo, filtroEstado, q]);

  /** (RF-140) Cobertura de funcionalidades por módulo, orden descendente por total. */
  const coberturaFunc = overview?.coberturaFuncionalidad ?? null;
  const coberturaOrdenada = useMemo(
    () =>
      coberturaFunc
        ? [...coberturaFunc.porModulo].sort(
            (a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, "es"),
          )
        : [],
    [coberturaFunc],
  );
  const coberturaFuncPct =
    coberturaFunc && coberturaFunc.total > 0
      ? Math.round((coberturaFunc.documentadas / coberturaFunc.total) * 100)
      : 0;

  // ---- Mutación: cambio de estado (POST /api/help/admin/docs/[id]/estado) ----
  const estadoMut = useMutation({
    mutationFn: (v: { doc: OverviewDoc; estado: HelpDocEstado; detalle: string }) =>
      apiPost<CambioEstadoResponse>(`/api/help/admin/docs/${encodeURIComponent(v.doc.id)}/estado`, {
        estado: v.estado,
        ...(v.detalle.trim() ? { detalle: v.detalle.trim() } : {}),
      }),
    onSuccess: (_res, v) => {
      toast.success(`Estado actualizado: «${v.doc.titulo}» ahora está ${ESTADO_LABEL[v.estado].toLowerCase()}.`);
      // Invalidación mutua: overview + historial + cachés de docs del Centro de ayuda.
      void qc.invalidateQueries({ queryKey: ["help"] });
      cerrarConfirmacion();
    },
    onError: (e: Error) => {
      // 409 (FS readonly) y otros errores llegan con mensaje accionable en error.
      toast.error(e.message || "No se pudo cambiar el estado del documento.");
    },
  });

  // ---- Handlers ----
  const abrirConfirmacion = (doc: OverviewDoc, estado: HelpDocEstado) => {
    setNota("");
    setConfirmar({ doc, nuevo: estado });
  };

  const cerrarConfirmacion = () => {
    setConfirmar(null);
    setNota("");
  };

  const confirmarCambio = () => {
    if (!confirmar) return;
    estadoMut.mutate({ doc: confirmar.doc, estado: confirmar.nuevo, detalle: nota });
  };

  const verHistorial = (docId: string) => {
    setHistorialDocId(docId);
    requestAnimationFrame(() => {
      document
        .getElementById("admin-documentacion-historial")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  // ---- Editor de documentación (RF-141) ----
  const abrirEditor = (docId: string | null) => {
    setEditorDocId(docId);
    setEditorSesion((s) => s + 1); // remonta el editor con estado fresco
    setEditorAbierto(true);
  };

  const editorGuardado = (_id: string) => {
    // Invalidación mutua: overview + historial + cachés de docs del Centro de ayuda.
    void qc.invalidateQueries({ queryKey: ["help"] });
    setEditorAbierto(false);
  };

  /** KPIs clicables (v4.4.5): alternan el filtro de estado del catálogo. */
  const alternarFiltroEstado = (estado: HelpDocEstado) =>
    setFiltroEstado((prev) => (prev === estado ? "todos" : estado));

  // ---- Estados derivados ----
  const restringido = !sesionCargando && session !== null && session.role !== "admin";
  const cargando = overviewQ.isLoading;
  const totalModulos = overview?.totalModulos ?? 0;
  const documentados = overview?.documentados ?? 0;
  const cobertura = totalModulos > 0 ? Math.round((documentados / totalModulos) * 100) : 0;
  const sinDoc = overview?.sinDoc ?? [];
  const eventos = historialQ.data?.eventos ?? [];

  return (
    <section className="space-y-4 sm:space-y-6" aria-label="Administración de la documentación">
      {/* ---- Nota de gobierno (RF-131) ---- */}
      <Alert>
        <Info className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Gobierno de la documentación</AlertTitle>
        <AlertDescription className="space-y-2">
          <p>
            La documentación se versiona junto al código fuente (docs/ayuda). Este panel gestiona estados y
            seguimiento; el contenido se edita en el repositorio siguiendo el contrato del sistema de ayuda
            (ver guia.sistema-de-ayuda en el Centro de ayuda).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => abrirDocHelp("guia.sistema-de-ayuda")}>
              <BookOpen className="h-4 w-4" aria-hidden="true" /> Ver la guía del sistema de ayuda
            </Button>
            {!restringido && (
              <Button size="sm" onClick={() => abrirEditor(null)}>
                <FilePlus2 className="h-4 w-4" aria-hidden="true" /> Nuevo documento
              </Button>
            )}
          </div>
        </AlertDescription>
      </Alert>

      {restringido ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Sección restringida"
          description="Solo los administradores pueden gestionar la documentación de la plataforma."
        />
      ) : overviewQ.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar la documentación"
          description={
            overviewQ.error instanceof Error
              ? overviewQ.error.message
              : "Ocurrió un error inesperado. Inténtalo de nuevo."
          }
          action={
            <Button variant="outline" onClick={() => overviewQ.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : (
        <>
          {/* ---- KPIs superiores ---- */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <KpiCard
              title="Módulos documentados"
              value={totalModulos === 0 ? "—" : `${documentados}/${totalModulos}`}
              icon={BookCheck}
              tone={totalModulos > 0 && documentados === totalModulos ? "success" : "warning"}
              loading={cargando}
              hint={`${cobertura}% de cobertura del mapa funcional`}
            />
            <KpiCard
              title="Documentos publicados"
              value={overview?.porEstado.publicado ?? 0}
              icon={FileCheck2}
              tone="success"
              loading={cargando}
              hint="Visibles en el Centro de ayuda"
              onClick={() => alternarFiltroEstado("publicado")}
              actionLabel="Filtrar el catálogo por publicados"
              active={filtroEstado === "publicado"}
            />
            <KpiCard
              title="Borradores"
              value={overview?.porEstado.borrador ?? 0}
              icon={FilePenLine}
              tone="warning"
              loading={cargando}
              hint="Ocultos del Centro de ayuda"
              onClick={() => alternarFiltroEstado("borrador")}
              actionLabel="Filtrar el catálogo por borradores"
              active={filtroEstado === "borrador"}
            />
            <KpiCard
              title="Desactualizados"
              value={pendientes.length}
              icon={AlertTriangle}
              tone="danger"
              loading={cargando}
              hint="Contenido por detrás de la versión"
              onClick={() => alternarFiltroEstado("desactualizado")}
              actionLabel="Filtrar el catálogo por desactualizados"
              active={filtroEstado === "desactualizado"}
            />
            <KpiCard
              title="Usuario vs administración"
              value={`${overview?.porTipo.usuario ?? 0} / ${overview?.porTipo.administracion ?? 0}`}
              icon={Users}
              tone="info"
              loading={cargando}
              hint="documentos de usuario / de administración"
            />
          </div>

          {/* ---- Deuda documental: sin doc + pendientes ---- */}
          {/* (v4.6.0) grid-cols-[minmax(0,1fr)]: sin ella, el min-content de las
              tarjetas empuja 56px de overflow horizontal en 375px (lección E2E) */}
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle>Sin documentación</CardTitle>
                    <CardDescription>Módulos del mapa funcional sin doc publicado</CardDescription>
                  </div>
                  <Badge variant={sinDoc.length > 0 ? "destructive" : "secondary"} className="tabular-nums">
                    {sinDoc.length}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                {cargando ? (
                  <div className="flex flex-wrap gap-2" aria-busy="true">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-6 w-24" />
                    ))}
                  </div>
                ) : sinDoc.length === 0 ? (
                  <EmptyState
                    icon={<CheckCircle2 className="h-8 w-8" aria-hidden="true" />}
                    title="Todos los módulos tienen documentación publicada"
                    description="No hay deuda documental: cada módulo del mapa funcional cuenta con su documento modulo.* publicado."
                  />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {sinDoc.map((id) => (
                      <Badge
                        key={id}
                        variant="outline"
                        className="gap-1.5 border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                      >
                        <AlertCircle className="h-3 w-3" aria-hidden="true" />
                        <span className="font-mono text-xs">{id}</span>
                      </Badge>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle>Pendientes de actualización</CardTitle>
                    <CardDescription>Contenido que no cubre la versión actual</CardDescription>
                  </div>
                  <Badge variant={pendientes.length > 0 ? "destructive" : "secondary"} className="tabular-nums">
                    {pendientes.length}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                {cargando ? (
                  <TableSkeleton rows={3} cols={4} />
                ) : pendientes.length === 0 ? (
                  <EmptyState
                    icon={<CheckCircle2 className="h-8 w-8" aria-hidden="true" />}
                    title="Nada pendiente de actualizar"
                    description="Todo el contenido documentado está al día con la versión actual de la aplicación."
                  />
                ) : (
                  <div className="overflow-hidden rounded-lg border">
                    <div className={SCROLL_INNER}>
                      <Table>
                        <TableHeader className="sticky top-0 z-10 bg-background">
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Documento</TableHead>
                            <TableHead className="hidden sm:table-cell">Versión</TableHead>
                            <TableHead className="hidden md:table-cell">Actualizado</TableHead>
                            <TableHead className="text-right">
                              <span className="sr-only">Acciones</span>
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pendientes.map((d) => (
                            <TableRow key={d.id}>
                              <TableCell className="max-w-52">
                                <span className="block truncate font-medium" title={d.titulo}>
                                  {d.titulo}
                                </span>
                                <span className="block truncate font-mono text-[11px] text-muted-foreground" title={d.id}>
                                  {d.id}
                                </span>
                              </TableCell>
                              <TableCell className="hidden sm:table-cell">
                                <CeldaVersion doc={d} versionApp={versionApp} />
                              </TableCell>
                              <TableCell className="hidden md:table-cell whitespace-nowrap text-muted-foreground">
                                {fmtDate(d.ultimaActualizacion)}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => abrirConfirmacion(d, "publicado")}
                                  aria-label={`Re-publicar ${d.titulo} tras actualizar el contenido`}
                                >
                                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Re-publicar
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* ---- Tabla de cobertura por módulo ---- */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle>Cobertura por módulo</CardTitle>
                  <CardDescription>
                    {cargando
                      ? "Cargando el mapa funcional…"
                      : `${filasCobertura.length} módulos · ${overview?.funcionalidades.documentadas ?? 0} de ${
                          overview?.funcionalidades.total ?? 0
                        } funcionalidades documentadas`}
                  </CardDescription>
                </div>
                <Badge variant="secondary" className="tabular-nums">
                  {documentados}/{totalModulos} con doc publicada
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              {cargando ? (
                <TableSkeleton rows={6} cols={5} />
              ) : filasCobertura.length === 0 ? (
                <EmptyState
                  icon={<BookCheck className="h-8 w-8" aria-hidden="true" />}
                  title="Sin módulos en el mapa funcional"
                  description="Cuando el mapa (docs/ayuda/_data/mapa-funcional.json) esté disponible, la cobertura aparecerá aquí."
                />
              ) : (
                <div className="overflow-hidden rounded-lg border">
                  <div className={SCROLL_INNER}>
                    <Table>
                      <TableHeader className="sticky top-0 z-10 bg-background">
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Módulo</TableHead>
                          <TableHead>Estado doc</TableHead>
                          <TableHead className="hidden lg:table-cell">Versión aplicable</TableHead>
                          <TableHead className="hidden md:table-cell">Última actualización</TableHead>
                          <TableHead className="w-24 text-right">
                            <span className="sr-only">Acciones</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filasCobertura.map(({ moduloId, doc }) =>
                          doc ? (
                            <TableRow key={moduloId}>
                              <TableCell className="max-w-52">
                                <span className="block truncate font-medium" title={doc.titulo}>
                                  {doc.titulo}
                                </span>
                                <span
                                  className="block truncate font-mono text-[11px] text-muted-foreground"
                                  title={`modulo.${moduloId}`}
                                >
                                  modulo.{moduloId}
                                </span>
                              </TableCell>
                              <TableCell>
                                <EstadoBadge estado={doc.estado} />
                              </TableCell>
                              <TableCell className="hidden lg:table-cell">
                                <CeldaVersion doc={doc} versionApp={versionApp} />
                              </TableCell>
                              <TableCell className="hidden md:table-cell whitespace-nowrap text-muted-foreground">
                                {fmtDate(doc.ultimaActualizacion)}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    onClick={() => setDocVer(doc)}
                                    aria-label={`Ver ${doc.titulo}`}
                                    title={`Ver ${doc.titulo}`}
                                  >
                                    <Eye className="h-4 w-4" aria-hidden="true" />
                                  </Button>
                                  <MenuEstado doc={doc} onCambiar={abrirConfirmacion} />
                                </div>
                              </TableCell>
                            </TableRow>
                          ) : (
                            <TableRow key={moduloId}>
                              <TableCell className="max-w-52">
                                <span className="block truncate font-medium">{humanizarId(moduloId)}</span>
                                <span className="block truncate font-mono text-[11px] text-muted-foreground">
                                  modulo.{moduloId}
                                </span>
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className={cn("whitespace-nowrap font-medium", sinDocBadgeClass)}>
                                  Sin documento
                                </Badge>
                              </TableCell>
                              <TableCell className="hidden lg:table-cell text-muted-foreground">—</TableCell>
                              <TableCell className="hidden md:table-cell text-muted-foreground">—</TableCell>
                              <TableCell className="text-right text-muted-foreground">
                                <span
                                  title={`Sin acciones: crea el documento modulo.${moduloId} en el repositorio (docs/ayuda)`}
                                >
                                  —<span className="sr-only">Sin acciones: módulo sin documento</span>
                                </span>
                              </TableCell>
                            </TableRow>
                          )
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ---- Cobertura por funcionalidad (RF-140) ---- */}
          {(cargando || coberturaFunc) && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle>Cobertura por funcionalidad</CardTitle>
                    <CardDescription>
                      Funcionalidades del mapa con documento asociado (documentadoEn)
                    </CardDescription>
                  </div>
                  <Badge variant="secondary" className="tabular-nums">
                    {coberturaFunc?.documentadas ?? 0}/{coberturaFunc?.total ?? 0} documentadas
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {!coberturaFunc ? (
                  <div className="space-y-3" aria-busy="true">
                    <Skeleton className="h-8 w-40" />
                    <Skeleton className="h-2 w-full" />
                    <Skeleton className="h-44 w-full" />
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-4">
                      <p className="text-3xl font-semibold tabular-nums">{coberturaFuncPct}%</p>
                      <div className="min-w-0 flex-1">
                        <Progress
                          value={coberturaFuncPct}
                          aria-label="Porcentaje global de funcionalidades documentadas"
                        />
                        <p className="mt-1 text-xs text-muted-foreground">
                          {coberturaFunc.documentadas} de {coberturaFunc.total} funcionalidades
                          documentadas en {coberturaFunc.porModulo.length} módulos
                        </p>
                      </div>
                    </div>
                    <div className="max-h-96 space-y-2.5 overflow-y-auto pr-2 [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30">
                      {coberturaOrdenada.map((m) => {
                        const docModulo = docs.find((d) => d.id === `modulo.${m.moduloId}`) ?? null;
                        const pct = m.total > 0 ? Math.round((m.documentadas / m.total) * 100) : 0;
                        return (
                          <div key={m.moduloId} className="flex items-center gap-3">
                            <div className="w-44 min-w-0 shrink-0">
                              {docModulo ? (
                                <button
                                  type="button"
                                  className="block max-w-full truncate text-left text-sm font-medium text-primary underline-offset-2 hover:underline"
                                  onClick={() => setDocVer(docModulo)}
                                  title={`Ver el documento modulo.${m.moduloId}`}
                                >
                                  {m.nombre}
                                </button>
                              ) : (
                                <span className="block truncate text-sm font-medium" title={m.nombre}>
                                  {m.nombre}
                                </span>
                              )}
                              <span className="block truncate font-mono text-[11px] text-muted-foreground">
                                {m.moduloId}
                              </span>
                            </div>
                            <Progress
                              value={pct}
                              className="h-2 min-w-0 flex-1"
                              aria-label={`Cobertura de funcionalidades de ${m.nombre}`}
                            />
                            <p className="w-20 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                              {m.documentadas} de {m.total}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          )}

          {/* ---- Catálogo de documentos (filtrable) ---- */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle>Documentos</CardTitle>
                  <CardDescription>
                    {cargando ? "Cargando el catálogo…" : `Catálogo completo de docs/ayuda (${docs.length})`}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <FilterBar
                q={qInput}
                onQ={setQInput}
                filters={[
                  { key: "tipo", value: filtroTipo, onChange: setFiltroTipo, options: TIPO_OPTIONS, placeholder: "Tipo" },
                  {
                    key: "estado",
                    value: filtroEstado,
                    onChange: setFiltroEstado,
                    options: ESTADO_OPTIONS,
                    placeholder: "Estado",
                  },
                ]}
              />
              {cargando ? (
                <TableSkeleton rows={6} cols={6} />
              ) : docs.length === 0 ? (
                <EmptyState
                  icon={<FileCheck2 className="h-8 w-8" aria-hidden="true" />}
                  title="Aún no hay documentos"
                  description="Los documentos de docs/ayuda aparecerán aquí cuando el sistema de ayuda los detecte."
                />
              ) : docsFiltrados.length === 0 ? (
                <EmptyState
                  icon={<FileCheck2 className="h-8 w-8" aria-hidden="true" />}
                  title="Sin resultados"
                  description="Ningún documento coincide con los filtros aplicados."
                  action={
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setQInput("");
                        setFiltroTipo("todos");
                        setFiltroEstado("todos");
                      }}
                    >
                      Limpiar filtros
                    </Button>
                  }
                />
              ) : (
                <div className="overflow-hidden rounded-lg border">
                  <div className={SCROLL_INNER}>
                    <Table>
                      <TableHeader className="sticky top-0 z-10 bg-background">
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Documento</TableHead>
                          <TableHead className="hidden lg:table-cell">Categoría</TableHead>
                          <TableHead className="hidden md:table-cell">Tipo</TableHead>
                          <TableHead>Estado</TableHead>
                          <TableHead className="hidden xl:table-cell">Versión</TableHead>
                          <TableHead className="hidden md:table-cell">Actualizada</TableHead>
                          <TableHead className="w-36 text-right">
                            <span className="sr-only">Acciones</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {docsFiltrados.map((d) => (
                          <TableRow key={d.id}>
                            <TableCell className="max-w-56">
                              <span className="block truncate font-medium" title={d.titulo}>
                                {d.titulo}
                              </span>
                              <span className="block truncate font-mono text-[11px] text-muted-foreground" title={d.id}>
                                {d.id}
                              </span>
                            </TableCell>
                            <TableCell className="hidden lg:table-cell">
                              <Badge variant="secondary" className="whitespace-nowrap font-medium">
                                {d.categoria}
                              </Badge>
                            </TableCell>
                            <TableCell className="hidden md:table-cell">
                              <TipoBadge tipo={d.tipo} />
                            </TableCell>
                            <TableCell>
                              <EstadoBadge estado={d.estado} />
                            </TableCell>
                            <TableCell className="hidden xl:table-cell">
                              <CeldaVersion doc={d} versionApp={versionApp} />
                            </TableCell>
                            <TableCell className="hidden md:table-cell whitespace-nowrap text-muted-foreground">
                              {fmtDate(d.ultimaActualizacion)}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => abrirEditor(d.id)}
                                  aria-label={`Editar ${d.titulo}`}
                                  title={`Editar ${d.titulo}`}
                                >
                                  <Pencil className="h-4 w-4" aria-hidden="true" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => setDocVer(d)}
                                  aria-label={`Ver ${d.titulo}`}
                                  title={`Ver ${d.titulo}`}
                                >
                                  <Eye className="h-4 w-4" aria-hidden="true" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="hidden h-8 w-8 sm:inline-flex"
                                  onClick={() => verHistorial(d.id)}
                                  aria-label={`Ver el historial de ${d.titulo}`}
                                  title={`Ver el historial de ${d.titulo}`}
                                >
                                  <History className="h-4 w-4" aria-hidden="true" />
                                </Button>
                                <MenuEstado doc={d} onCambiar={abrirConfirmacion} />
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ---- Historial de cambios ---- */}
          <Card id="admin-documentacion-historial" className="scroll-mt-24">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle>Historial de cambios</CardTitle>
                  <CardDescription>
                    Auditoría de cambios de estado (últimos 200 eventos)
                    {historialDocId ? " · filtrado por documento" : ""}
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {historialDocId && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="max-w-56"
                      onClick={() => setHistorialDocId(null)}
                      aria-label="Quitar el filtro por documento y ver todo el historial"
                      title="Quitar el filtro por documento"
                    >
                      <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate font-mono text-xs">{historialDocId}</span>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => void historialQ.refetch()}
                    disabled={historialQ.isFetching}
                    aria-label="Refrescar el historial"
                    title="Refrescar el historial"
                  >
                    <RefreshCw
                      className={cn("h-4 w-4", historialQ.isFetching && "animate-spin")}
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {historialQ.isError ? (
                <EmptyState
                  icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
                  title="No se pudo cargar el historial"
                  description={
                    historialQ.error instanceof Error
                      ? historialQ.error.message
                      : "Ocurrió un error inesperado. Inténtalo de nuevo."
                  }
                  action={
                    <Button variant="outline" onClick={() => historialQ.refetch()}>
                      <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
                    </Button>
                  }
                />
              ) : historialQ.isLoading ? (
                <div className="space-y-4" aria-busy="true">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="space-y-1.5">
                      <Skeleton className="h-4 w-44" />
                      <Skeleton className="h-3.5 w-72" />
                      <Skeleton className="h-3 w-52" />
                    </div>
                  ))}
                </div>
              ) : eventos.length === 0 ? (
                <EmptyState
                  icon={<History className="h-8 w-8" aria-hidden="true" />}
                  title={historialDocId ? "Sin eventos para este documento" : "Sin eventos registrados todavía"}
                  description="Los cambios de estado que hagas desde este panel quedarán registrados aquí con tu usuario, la nota y la fecha."
                />
              ) : (
                <div className={cn(SCROLL_INNER, "pr-2")} aria-live="polite">
                  <ol className="relative space-y-5 before:absolute before:inset-y-2 before:left-[5px] before:w-px before:bg-border">
                    {eventos.map((e) => (
                      <li key={e.id} className="relative pl-6">
                        <span
                          className="absolute left-0 top-1 h-3 w-3 rounded-full border-2 border-background bg-primary/60"
                          aria-hidden="true"
                        />
                        <div className="min-w-0 space-y-1">
                          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                            <span className="font-medium">{e.actorName ?? "Sistema"}</span>
                            <span className="text-xs text-muted-foreground">{fmtDateTime(e.createdAt)}</span>
                          </p>
                          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
                            {e.estadoAnterior && e.estadoNuevo ? (
                              <>
                                cambió
                                <code
                                  className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                                  title={e.docId}
                                >
                                  {e.docId}
                                </code>
                                de <MiniEstado estado={e.estadoAnterior} />
                                a <MiniEstado estado={e.estadoNuevo} />
                              </>
                            ) : (
                              <>
                                <code
                                  className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                                  title={e.docId}
                                >
                                  {e.docId}
                                </code>
                                <span className="text-foreground">{e.accion}</span>
                              </>
                            )}
                          </p>
                          {e.detalle && (
                            <p className="text-xs italic text-muted-foreground">“{e.detalle}”</p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {/* ---- Sheet: ver documento (meta + markdown crudo) ---- */}
      <Sheet open={Boolean(docVer)} onOpenChange={(o) => !o && setDocVer(null)}>
        <SheetContent className="w-full gap-0 p-0 sm:max-w-xl">
          <SheetHeader className="border-b">
            <SheetTitle className="pr-8">{docVer?.titulo ?? "Documento"}</SheetTitle>
            <SheetDescription className="font-mono text-xs">{docVer?.id}</SheetDescription>
            {docVer && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <EstadoBadge estado={docVer.estado} />
                <TipoBadge tipo={docVer.tipo} />
                <Badge variant="secondary" className="whitespace-nowrap font-medium">
                  {docVer.categoria}
                </Badge>
                {docVer.desactualizado && docVer.estado !== "desactualizado" && (
                  <Badge
                    variant="outline"
                    className="gap-1 whitespace-nowrap border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                  >
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" /> Contenido desactualizado
                  </Badge>
                )}
              </div>
            )}
          </SheetHeader>
          <div className="flex-1 space-y-4 overflow-y-auto p-4 [scrollbar-width:thin]">
            {docVer && (
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">{docVer.resumen}</p>
                <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="font-medium text-muted-foreground">Versión introducida</dt>
                    <dd className="tabular-nums">v{docVer.versionIntroducida}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-muted-foreground">Válido hasta</dt>
                    <dd className="tabular-nums">{docVer.versionAplicable ? `v${docVer.versionAplicable}` : "sin límite"}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-muted-foreground">Última actualización</dt>
                    <dd>{fmtDate(docVer.ultimaActualizacion)}</dd>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <dt className="font-medium text-muted-foreground">Roles</dt>
                    <dd className="mt-1 flex flex-wrap gap-1">
                      {docVer.roles.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        docVer.roles.map((r) => (
                          <Badge key={r} variant="secondary" className="font-medium">
                            {r}
                          </Badge>
                        ))
                      )}
                    </dd>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <dt className="font-medium text-muted-foreground">Módulos relacionados</dt>
                    <dd className="mt-1 flex flex-wrap gap-1">
                      {docVer.modulosRelacionados.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        docVer.modulosRelacionados.map((m) => (
                          <Badge key={m} variant="outline" className="font-mono text-[11px]">
                            {m}
                          </Badge>
                        ))
                      )}
                    </dd>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <dt className="font-medium text-muted-foreground">Palabras clave</dt>
                    <dd className="mt-1 flex flex-wrap gap-1">
                      {docVer.palabrasClave.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        docVer.palabrasClave.map((k) => (
                          <Badge key={k} variant="outline" className="font-medium">
                            {k}
                          </Badge>
                        ))
                      )}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            <Separator />

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Contenido (markdown del repositorio)</h3>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs text-muted-foreground"
                  onClick={() => {
                    if (docVer) abrirDocHelp(docVer.id);
                    setDocVer(null);
                  }}
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" /> Ver renderizado en el Centro de ayuda
                </Button>
              </div>
              {docQ.isLoading ? (
                <div className="space-y-2" aria-busy="true">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-5/6" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              ) : docQ.isError ? (
                <EmptyState
                  icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
                  title="No se pudo cargar el contenido"
                  description={
                    docQ.error instanceof Error ? docQ.error.message : "Inténtalo de nuevo en unos momentos."
                  }
                  action={
                    <Button variant="outline" onClick={() => docQ.refetch()}>
                      <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
                    </Button>
                  }
                />
              ) : docQ.data?.cuerpo ? (
                <div className="whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-4 font-mono text-xs leading-relaxed">
                  {docQ.data.cuerpo}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  El cuerpo de este documento es de uso interno del sistema y no está disponible para consulta.
                </p>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* ---- AlertDialog: confirmación de cambio de estado + nota ---- */}
      <AlertDialog
        open={Boolean(confirmar)}
        onOpenChange={(o) => {
          if (!o && !estadoMut.isPending) cerrarConfirmacion();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿{ESTADO_ACCION[confirmar?.nuevo ?? "publicado"]} «{confirmar?.doc.titulo ?? ""}»?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  El documento pasará de{" "}
                  <strong>{confirmar ? ESTADO_LABEL[confirmar.doc.estado] : ""}</strong> a{" "}
                  <strong>{confirmar ? ESTADO_LABEL[confirmar.nuevo] : ""}</strong>.{" "}
                  {confirmar ? ESTADO_DESCRIPCION[confirmar.nuevo] : ""}
                </p>
                <p>
                  El cambio se escribe en el frontmatter del archivo (docs/ayuda) y queda registrado en el
                  historial de auditoría con tu usuario.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="nota-estado">Nota de auditoría (opcional)</Label>
            <Textarea
              id="nota-estado"
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              rows={3}
              maxLength={300}
              placeholder="P. ej. «Revisado tras el cambio de flujo en 4.5.1»"
              aria-describedby="nota-estado-contador"
            />
            <p id="nota-estado-contador" className="text-right text-xs text-muted-foreground">
              {nota.length}/300
            </p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={estadoMut.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={estadoMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                confirmarCambio();
              }}
            >
              {estadoMut.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {ESTADO_ACCION[confirmar?.nuevo ?? "publicado"]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* ---- Editor de documentación (RF-141): docId null = documento nuevo ---- */}
      <AdminDocEditor
        key={`admin-doc-editor-${editorSesion}`}
        docId={editorDocId}
        abierto={editorAbierto}
        onCerrado={() => setEditorAbierto(false)}
        onGuardado={editorGuardado}
      />
    </section>
  );
}
