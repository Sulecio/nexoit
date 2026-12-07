"use client";
// Nexo TI — vista de Infraestructura y Servicios
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertOctagon, AlertTriangle, AppWindow, Boxes, CalendarClock, ChevronLeft, ChevronRight,
  ClipboardList, Cloud, Cog, Cpu, Database, Download, Eye, GitBranch, Globe, HardDrive, Inbox,
  Layers, Link2, Loader2, Lock, MoreHorizontal, Network, Pencil, Plus, RefreshCw, Server,
  ServerCog, Trash2, Waypoints, Wrench,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink,
} from "@/components/ui/pagination";
import { Separator } from "@/components/ui/separator";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InfraForm } from "@/components/nexoti/infra-form";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  CRITICALITIES, ENVIRONMENTS, INFRA_KINDS, INFRA_STATUS, TASK_STATUS, TASK_TYPES,
  criticalityBadge, criticalityOptions, environmentOptions, genericStatusBadge,
  infraKindOptions, infraStatusBadge, infraStatusOptions, label,
} from "@/lib/nexoti/constants";
import { daysUntil, exportCsv, fmtDate } from "@/lib/nexoti/api";
import { useDetail, useList, useRemove } from "@/lib/nexoti/hooks";
import type { InfraItem, Site, Task , ListResponse } from "@/lib/nexoti/types";

const PAGE_SIZE = 12;

/** Scroll interno con scrollbar discreto (listas largas) */
const SCROLL =
  "max-h-96 overflow-y-auto pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

/** Orden de criticidad para agrupar y ordenar (crítica primero) */
const CRITICALITY_ORDER: Record<string, number> = { critica: 0, alta: 1, media: 2, baja: 3 };

/** Ícono por tipo de elemento de infraestructura */
const KIND_ICONS: Record<string, LucideIcon> = {
  servidor: Server,
  vm: Cpu,
  almacenamiento: HardDrive,
  equipo_red: Network,
  base_datos: Database,
  aplicacion: AppWindow,
  servicio: Cog,
  dominio: Globe,
  certificado: Lock,
  dns: Waypoints,
  hosting: ServerCog,
  nube: Cloud,
  enlace: Link2,
};

type InfraTaskRef = Pick<Task, "id" | "title" | "type" | "status" | "dueDate">;
type InfraDetail = InfraItem & { tasks: InfraTaskRef[] };

interface KindGroup {
  kind: string;
  items: InfraItem[];
  criticalCount: number;
  order: number;
}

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

/** Host + IP combinados para mostrar en mono */
const hostIp = (i: InfraItem): string => [i.host, i.ipAddress].filter(Boolean).join(" · ");

/** Badge de días para vencimiento de certificados (rojo ≤15 / ámbar ≤60) */
function CertificateBadge({ date }: { date?: string | null }) {
  const left = daysUntil(date);
  if (left === null) return <span className="text-muted-foreground">—</span>;
  const cls =
    left <= 15
      ? "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900"
      : left <= 60
        ? "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900"
        : "";
  return (
    <Badge variant="outline" className={cls}>
      {left < 0 ? `Vencido hace ${Math.abs(left)} días` : `Vence en ${left} días`}
    </Badge>
  );
}

export function InfrastructureView() {
  // ---- Filtros ----
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("todos");
  const [environment, setEnvironment] = useState("todos");
  const [criticality, setCriticality] = useState("todos");
  const [status, setStatus] = useState("todos");
  const [siteId, setSiteId] = useState("todos");

  // ---- Estado de UI ----
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InfraItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InfraItem | null>(null);

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Al cambiar filtros se vuelve a la primera página (ajuste durante render)
  const filtersKey = `${q}|${kind}|${environment}|${criticality}|${status}|${siteId}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<InfraItem>>(["infrastructure"], "/api/infrastructure", {
    q, kind, environment, criticality, status, siteId,
  });
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");

  const removeMut = useRemove("/api/infrastructure", ["infrastructure"], {
    onSuccessMessage: "Elemento de infraestructura eliminado correctamente",
    onDone: () => {
      if (deleteTarget && selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
    },
  });

  const items = list.data?.data;
  const total = items?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageItems = useMemo(
    () => (items ?? []).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [items, page]
  );

  // ---- KPIs (cálculo client-side sobre la lista filtrada) ----
  const kpis = useMemo(() => {
    const rows = items ?? [];
    return {
      total: rows.length,
      criticos: rows.filter((i) => i.criticality === "critica").length,
      caidosDegradados: rows.filter((i) => i.status === "caido" || i.status === "degradado").length,
      certificadosPorVencer: rows.filter((i) => {
        const left = daysUntil(i.certificateExpiresAt);
        return left !== null && left <= 60;
      }).length,
      mantenimiento: rows.filter((i) => i.status === "mantenimiento").length,
    };
  }, [items]);

  // ---- Agrupación por tipo (orden: criticidad del grupo) ----
  const kindGroups = useMemo<KindGroup[]>(() => {
    const groups = new Map<string, InfraItem[]>();
    (items ?? []).forEach((i) => {
      const arr = groups.get(i.kind) ?? [];
      arr.push(i);
      groups.set(i.kind, arr);
    });
    return [...groups.entries()]
      .map(([k, arr]) => ({
        kind: k,
        items: arr,
        criticalCount: arr.filter((i) => i.criticality === "critica").length,
        order: Math.min(...arr.map((i) => CRITICALITY_ORDER[i.criticality] ?? 9)),
      }))
      .sort((a, b) => a.order - b.order || a.kind.localeCompare(b.kind, "es"));
  }, [items]);

  const siteOptions = useMemo(
    () => (sitesQ.data?.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    [sitesQ.data]
  );

  const openCreate = () => {
    setEditingItem(null);
    setFormOpen(true);
  };
  const openEdit = (item: InfraItem) => {
    setEditingItem(item);
    setFormOpen(true);
  };

  const handleExport = () => {
    if (!items || items.length === 0) return;
    exportCsv(
      "infraestructura-nexoti.csv",
      ["Nombre", "Tipo", "Entorno", "Criticidad", "Estado", "Host", "IP", "Proveedor", "Versión", "Responsable", "Sede", "Certificado (días)", "Último respaldo"],
      items.map((i) => [
        i.name,
        label(INFRA_KINDS, i.kind),
        label(ENVIRONMENTS, i.environment),
        label(CRITICALITIES, i.criticality),
        label(INFRA_STATUS, i.status),
        i.host ?? "",
        i.ipAddress ?? "",
        i.provider ?? "",
        i.version ?? "",
        i.responsibleUser?.name ?? "",
        i.site?.name ?? "",
        daysUntil(i.certificateExpiresAt) ?? "",
        i.lastBackupAt ? i.lastBackupAt.slice(0, 10) : "",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasActiveFilters =
    q !== "" || kind !== "todos" || environment !== "todos" ||
    criticality !== "todos" || status !== "todos" || siteId !== "todos";

  return (
    <>
      <PageHeader
        title="Infraestructura y servicios"
        description="Plataformas, dependencias, criticidad, certificados y respaldos."
        actions={
          <>
            <Button variant="outline" onClick={handleExport} disabled={!items || items.length === 0}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
            </Button>
            <Button onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo elemento
            </Button>
          <ContextualHelp modulo="infrastructure" />
          </>
        }
      />

      {/* ---- KPIs ---- */}
      <section aria-label="Resumen de infraestructura" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <KpiCard title="Total" value={kpis.total} icon={Layers} loading={list.isLoading} hint="Elementos registrados" />
        <KpiCard title="Críticos" value={kpis.criticos} icon={AlertTriangle} tone="danger" loading={list.isLoading} hint="Criticidad crítica" />
        <KpiCard title="Caídos / degradados" value={kpis.caidosDegradados} icon={AlertOctagon} tone="danger" loading={list.isLoading} hint="Requieren atención" />
        <KpiCard title="Certificados ≤ 60 días" value={kpis.certificadosPorVencer} icon={CalendarClock} tone="warning" loading={list.isLoading} hint="Incluye vencidos" />
        <KpiCard title="En mantenimiento" value={kpis.mantenimiento} icon={Wrench} tone="info" loading={list.isLoading} hint="Fuera de operación temporal" />
      </section>

      {/* ---- Filtros ---- */}
      <FilterBar
        q={qInput}
        onQ={setQInput}
        filters={[
          { key: "kind", value: kind, onChange: setKind, options: infraKindOptions, placeholder: "Tipo" },
          { key: "environment", value: environment, onChange: setEnvironment, options: environmentOptions, placeholder: "Entorno" },
          { key: "criticality", value: criticality, onChange: setCriticality, options: criticalityOptions, placeholder: "Criticidad" },
          { key: "status", value: status, onChange: setStatus, options: infraStatusOptions, placeholder: "Estado" },
          { key: "siteId", value: siteId, onChange: setSiteId, options: siteOptions, placeholder: "Sede" },
        ]}
      />

      {/* ---- Contenido principal ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar la infraestructura"
          description={list.error instanceof Error ? list.error.message : "Inténtalo de nuevo."}
          action={
            <Button variant="outline" onClick={() => list.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : list.isLoading ? (
        <TableSkeleton rows={8} cols={6} />
      ) : total === 0 ? (
        <EmptyState
          icon={<Server className="h-8 w-8" aria-hidden="true" />}
          title={hasActiveFilters ? "Sin resultados" : "Aún no hay infraestructura registrada"}
          description={
            hasActiveFilters
              ? "Ningún elemento coincide con los filtros aplicados."
              : "Registra el primer servidor, servicio o enlace para comenzar."
          }
          action={
            hasActiveFilters ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQInput(""); setKind("todos"); setEnvironment("todos");
                  setCriticality("todos"); setStatus("todos"); setSiteId("todos");
                }}
              >
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo elemento
              </Button>
            )
          }
        />
      ) : (
        <Tabs defaultValue="por-tipo">
          <TabsList className="w-full sm:w-auto">
            <TabsTrigger value="por-tipo">Por tipo</TabsTrigger>
            <TabsTrigger value="tabla">Tabla completa</TabsTrigger>
          </TabsList>

          {/* ---- Tab: agrupado por tipo ---- */}
          <TabsContent value="por-tipo" className="mt-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {kindGroups.map((group) => (
                <KindGroupCard key={group.kind} group={group} onVer={setSelectedId} />
              ))}
            </div>
          </TabsContent>

          {/* ---- Tab: tabla completa ---- */}
          <TabsContent value="tabla" className="mt-4">
            <div className="space-y-3">
              <div className="overflow-hidden rounded-lg border">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Nombre</TableHead>
                        <TableHead className="hidden md:table-cell">Tipo</TableHead>
                        <TableHead className="hidden lg:table-cell">Entorno</TableHead>
                        <TableHead>Criticidad</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead className="hidden md:table-cell">Host / IP</TableHead>
                        <TableHead className="hidden lg:table-cell">Responsable</TableHead>
                        <TableHead className="hidden lg:table-cell">Sitio</TableHead>
                        <TableHead className="hidden sm:table-cell">Certificado</TableHead>
                        <TableHead className="hidden xl:table-cell">Último respaldo</TableHead>
                        <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageItems.map((item) => (
                        <TableRow
                          key={item.id}
                          tabIndex={0}
                          aria-label={`Ver detalle de ${item.name}`}
                          onClick={() => setSelectedId(item.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setSelectedId(item.id);
                            }
                          }}
                          className="cursor-pointer"
                        >
                          <TableCell className="max-w-56">
                            <span className="block truncate font-medium" title={item.name}>{item.name}</span>
                          </TableCell>
                          <TableCell className="hidden md:table-cell whitespace-nowrap">
                            {label(INFRA_KINDS, item.kind)}
                          </TableCell>
                          <TableCell className="hidden lg:table-cell whitespace-nowrap">
                            {label(ENVIRONMENTS, item.environment)}
                          </TableCell>
                          <TableCell>
                            <StatusBadge dict={CRITICALITIES} value={item.criticality} colorMap={criticalityBadge} />
                          </TableCell>
                          <TableCell>
                            <StatusBadge dict={INFRA_STATUS} value={item.status} colorMap={infraStatusBadge} />
                          </TableCell>
                          <TableCell className="hidden md:table-cell max-w-48">
                            <span className="block truncate font-mono text-xs text-muted-foreground" title={hostIp(item)}>
                              {hostIp(item) || "—"}
                            </span>
                          </TableCell>
                          <TableCell className="hidden lg:table-cell max-w-36">
                            {item.responsibleUser ? (
                              <span className="block truncate" title={item.responsibleUser.name}>
                                {item.responsibleUser.name}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">Sin asignar</span>
                            )}
                          </TableCell>
                          <TableCell className="hidden lg:table-cell">
                            {item.site?.name ?? <span className="text-muted-foreground">—</span>}
                          </TableCell>
                          <TableCell className="hidden sm:table-cell">
                            <CertificateBadge date={item.certificateExpiresAt} />
                          </TableCell>
                          <TableCell className="hidden xl:table-cell whitespace-nowrap">
                            {fmtDate(item.lastBackupAt)}
                          </TableCell>
                          <TableCell
                            className="text-right"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  aria-label={`Acciones de ${item.name}`}
                                >
                                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => setSelectedId(item.id)}>
                                  <Eye aria-hidden="true" /> Ver detalle
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => openEdit(item)}>
                                  <Pencil aria-hidden="true" /> Editar
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  onClick={() => setDeleteTarget(item)}
                                >
                                  <Trash2 aria-hidden="true" /> Eliminar
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Mostrando {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de {total} elementos
                </p>
                {totalPages > 1 && (
                  <Pagination className="mx-0 w-auto justify-start sm:justify-end">
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationLink
                          href="#"
                          size="default"
                          aria-disabled={page === 1}
                          aria-label="Página anterior"
                          className={page === 1 ? "pointer-events-none opacity-50" : ""}
                          onClick={(e) => {
                            e.preventDefault();
                            setPage((p) => Math.max(1, p - 1));
                          }}
                        >
                          <ChevronLeft aria-hidden="true" />
                          <span className="hidden sm:block">Anterior</span>
                        </PaginationLink>
                      </PaginationItem>
                      {pageRange(page, totalPages).map((p, i) =>
                        p === "ellipsis" ? (
                          <PaginationItem key={`ellipsis-${i}`}>
                            <PaginationEllipsis />
                          </PaginationItem>
                        ) : (
                          <PaginationItem key={p}>
                            <PaginationLink
                              href="#"
                              isActive={p === page}
                              onClick={(e) => {
                                e.preventDefault();
                                setPage(p);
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
                          aria-disabled={page === totalPages}
                          aria-label="Página siguiente"
                          className={page === totalPages ? "pointer-events-none opacity-50" : ""}
                          onClick={(e) => {
                            e.preventDefault();
                            setPage((p) => Math.min(totalPages, p + 1));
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
          </TabsContent>
        </Tabs>
      )}

      {/* ---- Formulario crear/editar ---- */}
      <InfraForm open={formOpen} onOpenChange={setFormOpen} item={editingItem} />

      {/* ---- Confirmación de borrado ---- */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {deleteTarget?.name ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el elemento de infraestructura. Los elementos que dependen de él y las
              tareas vinculadas quedarán sin vínculo. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removeMut.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={removeMut.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) removeMut.mutate(deleteTarget.id);
              }}
            >
              {removeMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ---- Sheet de detalle ---- */}
      <InfraDetailSheet itemId={selectedId} onOpenChange={(o) => !o && setSelectedId(null)} />
    </>
  );
}

// ==================== Tarjeta por tipo (tab "Por tipo") ====================

function KindGroupCard({ group, onVer }: { group: KindGroup; onVer: (id: string) => void }) {
  const Icon = KIND_ICONS[group.kind] ?? Boxes;
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <div className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <CardTitle className="truncate text-sm">{label(INFRA_KINDS, group.kind)}</CardTitle>
              <p className="text-xs text-muted-foreground">
                {group.items.length} {group.items.length === 1 ? "elemento" : "elementos"}
              </p>
            </div>
          </div>
          {group.criticalCount > 0 && (
            <Badge variant="outline" className={criticalityBadge.critica}>
              {group.criticalCount} {group.criticalCount === 1 ? "crítico" : "críticos"}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <ul className={`${SCROLL} space-y-2`}>
          {group.items.map((item) => (
            <li key={item.id} className="space-y-1.5 rounded-lg border p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={item.name}>{item.name}</p>
                  {hostIp(item) && (
                    <p className="truncate font-mono text-xs text-muted-foreground" title={hostIp(item)}>
                      {hostIp(item)}
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 shrink-0 px-2"
                  onClick={() => onVer(item.id)}
                  aria-label={`Ver detalle de ${item.name}`}
                >
                  <Eye className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Ver
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge dict={CRITICALITIES} value={item.criticality} colorMap={criticalityBadge} />
                <StatusBadge dict={INFRA_STATUS} value={item.status} colorMap={infraStatusBadge} />
                {item.certificateExpiresAt && <CertificateBadge date={item.certificateExpiresAt} />}
              </div>
              <p className="text-xs text-muted-foreground">
                Responsable: {item.responsibleUser?.name ?? "Sin asignar"}
                {(item.children?.length ?? 0) > 0
                  ? ` · ${item.children?.length ?? 0} dependen de este elemento`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

// ==================== Detalle (Sheet) ====================

function InfraDetailSheet({
  itemId, onOpenChange,
}: {
  itemId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const detail = useDetail<InfraDetail>(["infrastructure", "detail"], "/api/infrastructure", itemId);
  const it = detail.data;

  return (
    <Sheet open={Boolean(itemId)} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-2xl">
        {detail.isError ? (
          <>
            {/* RF-66: título siempre presente (a11y Radix) incluso en error */}
            <SheetHeader className="sr-only">
              <SheetTitle>Detalle de infraestructura</SheetTitle>
              <SheetDescription>Error al cargar el elemento</SheetDescription>
            </SheetHeader>
            <div className="p-4 sm:p-6">
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>No se pudo cargar el elemento</AlertTitle>
                <AlertDescription>
                  {detail.error instanceof Error ? detail.error.message : "Inténtalo de nuevo."}
                </AlertDescription>
              </Alert>
            </div>
          </>
        ) : detail.isLoading || !it ? (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Cargando detalle de infraestructura</SheetTitle>
              <SheetDescription>Espere mientras se obtiene la información</SheetDescription>
            </SheetHeader>
            <div className="space-y-4 p-4 sm:p-6" aria-busy="true">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-5 w-64" />
            <div className="grid grid-cols-2 gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
            <Skeleton className="h-40 w-full" />
          </div>
          </>
        ) : (
          <>
            <SheetHeader className="border-b px-4 pb-4 sm:px-6">
              <SheetTitle className="pr-8">{it.name}</SheetTitle>
              <SheetDescription>
                {label(INFRA_KINDS, it.kind)} · {label(ENVIRONMENTS, it.environment)}
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <StatusBadge dict={CRITICALITIES} value={it.criticality} colorMap={criticalityBadge} />
                <StatusBadge dict={INFRA_STATUS} value={it.status} colorMap={infraStatusBadge} />
                {(it._count?.children ?? 0) > 0 && (
                  <Badge variant="outline" className="gap-1">
                    <GitBranch className="h-3 w-3" aria-hidden="true" /> {it._count?.children} dependen
                  </Badge>
                )}
                {(it._count?.tasks ?? 0) > 0 && (
                  <Badge variant="outline" className="gap-1">
                    <ClipboardList className="h-3 w-3" aria-hidden="true" /> {it._count?.tasks} tareas
                  </Badge>
                )}
              </div>
            </SheetHeader>

            <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4 sm:px-6">
              {/* ---- Información general ---- */}
              <section aria-label="Información del elemento" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <InfoItem label="Tipo">{label(INFRA_KINDS, it.kind)}</InfoItem>
                <InfoItem label="Entorno">{label(ENVIRONMENTS, it.environment)}</InfoItem>
                <InfoItem label="Criticidad">
                  <StatusBadge dict={CRITICALITIES} value={it.criticality} colorMap={criticalityBadge} />
                </InfoItem>
                <InfoItem label="Estado">
                  <StatusBadge dict={INFRA_STATUS} value={it.status} colorMap={infraStatusBadge} />
                </InfoItem>
                <InfoItem label="Host / FQDN">
                  <span className="break-all font-mono text-xs">{it.host ?? "—"}</span>
                </InfoItem>
                <InfoItem label="Dirección IP">
                  <span className="font-mono text-xs">{it.ipAddress ?? "—"}</span>
                </InfoItem>
                <InfoItem label="Proveedor / Marca">{it.provider ?? "—"}</InfoItem>
                <InfoItem label="Versión">{it.version ?? "—"}</InfoItem>
                <InfoItem label="Responsable">
                  {it.responsibleUser ? (
                    <span>
                      <span className="font-medium">{it.responsibleUser.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {it.responsibleUser.site?.name ?? ""}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Sin asignar</span>
                  )}
                </InfoItem>
                <InfoItem label="Sede">{it.site?.name ?? "—"}</InfoItem>
                <InfoItem label="Certificado expira">
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {fmtDate(it.certificateExpiresAt)}
                    {it.certificateExpiresAt && <CertificateBadge date={it.certificateExpiresAt} />}
                  </span>
                </InfoItem>
                <InfoItem label="Último respaldo">{fmtDate(it.lastBackupAt)}</InfoItem>
                {it.supplier && <InfoItem label="Proveedor comercial">{it.supplier.name}</InfoItem>}
              </section>

              {/* ---- Procedimiento de recuperación ---- */}
              {it.recoveryProcedure && (
                <section aria-label="Procedimiento de recuperación">
                  <h3 className="mb-2 text-sm font-semibold">Procedimiento de recuperación</h3>
                  <blockquote className="whitespace-pre-line rounded-r-lg border-l-4 border-primary/40 bg-muted/50 p-3 text-sm">
                    {it.recoveryProcedure}
                  </blockquote>
                </section>
              )}

              {/* ---- Notas ---- */}
              {it.notes && (
                <section aria-label="Notas">
                  <h3 className="mb-2 text-sm font-semibold">Notas</h3>
                  <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-sm">{it.notes}</p>
                </section>
              )}

              {/* ---- Configuración ---- */}
              {it.config && <ConfigBlock raw={it.config} />}

              <Separator />

              {/* ---- Dependencias ---- */}
              <section aria-label="Dependencias">
                <h3 className="mb-2 text-sm font-semibold">Dependencias</h3>
                {!it.parent && (it.children?.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin dependencias registradas.</p>
                ) : (
                  <div className="space-y-3">
                    {it.parent && (
                      <div className="flex items-center gap-3 rounded-lg border p-3">
                        <div className="shrink-0 rounded-lg bg-primary/10 p-2 text-primary">
                          <GitBranch className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                            Depende de
                          </p>
                          <p className="truncate text-sm font-medium" title={it.parent.name}>
                            {it.parent.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {label(INFRA_KINDS, it.parent.kind)}
                          </p>
                        </div>
                      </div>
                    )}
                    {(it.children?.length ?? 0) > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          Elementos que dependen de este
                        </p>
                        <ul className="space-y-2">
                          {it.children?.map((child) => (
                            <li
                              key={child.id}
                              className="flex flex-col gap-1.5 rounded-lg border p-2.5 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium" title={child.name}>
                                  {child.name}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {label(INFRA_KINDS, child.kind)}
                                </p>
                              </div>
                              <StatusBadge dict={INFRA_STATUS} value={child.status} colorMap={infraStatusBadge} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* ---- Tareas vinculadas ---- */}
              <section aria-label="Tareas vinculadas">
                <h3 className="mb-2 text-sm font-semibold">Tareas vinculadas</h3>
                {it.tasks.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Sin tareas vinculadas a este elemento.</p>
                ) : (
                  <ul className="space-y-2">
                    {it.tasks.map((t) => (
                      <li
                        key={t.id}
                        className="flex flex-col gap-1.5 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium" title={t.title}>{t.title}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {label(TASK_TYPES, t.type)}
                            {t.dueDate ? ` · Vence: ${fmtDate(t.dueDate)}` : " · Sin fecha de vencimiento"}
                          </p>
                        </div>
                        <StatusBadge dict={TASK_STATUS} value={t.status} colorMap={genericStatusBadge} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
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

/** Renderiza el campo config: JSON preformateado si es parseable, texto plano si no */
function ConfigBlock({ raw }: { raw: string }) {
  let pretty: string | null = null;
  try {
    pretty = JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    pretty = null;
  }
  return (
    <section aria-label="Configuración">
      <h3 className="mb-2 text-sm font-semibold">Configuración</h3>
      {pretty !== null ? (
        <pre className="overflow-x-auto rounded-lg bg-muted/50 p-3 font-mono text-xs leading-relaxed">
          {pretty}
        </pre>
      ) : (
        <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-sm">{raw}</p>
      )}
    </section>
  );
}
