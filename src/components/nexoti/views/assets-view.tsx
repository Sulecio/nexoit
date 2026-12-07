"use client";
// Nexo TI — vista de Inventario de Activos
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Boxes, ChevronLeft, ChevronRight, ClipboardList, Copy, Download, Eye, Inbox,
  Laptop, Loader2, Monitor, MonitorCheck, MonitorSmartphone, MoreHorizontal, Package, Pencil, Plus, RefreshCw, Ticket as TicketIcon,
  Trash2, Upload, Wrench,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink,
} from "@/components/ui/pagination";
import { Separator } from "@/components/ui/separator";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AssetForm } from "@/components/nexoti/asset-form";
import { AssetDetailTabs, type AssetDetailData } from "@/components/nexoti/asset-detail-tabs";
import { AssetImportDialog } from "@/components/nexoti/asset-import-dialog";
import { conectarActivoRemoto, copiarIdRemoto, type AssetRow } from "@/components/nexoti/asset-remote";
import { useAuth } from "@/lib/nexoti/use-auth";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  ASSET_STATUS, ASSET_TYPES, PRIORITIES, RECURRENCES, REMOTE_TOOLS, TASK_STATUS, TASK_TYPES,
  TICKET_STATUS, assetStatusBadge, assetStatusOptions, assetTypeOptions,
  genericStatusBadge, label, priorityBadge, ticketStatusBadge,
} from "@/lib/nexoti/constants";
import { daysUntil, exportCsv, fmtDate, fmtMoney, parseSpecs } from "@/lib/nexoti/api";
import { useDetail, useList, useRemove } from "@/lib/nexoti/hooks";
import type { Asset, Department, Site, Task, Ticket, ListResponse } from "@/lib/nexoti/types";
import { parseOsInstalls, parseAssetImages, thumbUrlFor } from "@/lib/nexoti/types";

const PAGE_SIZE = 12;

type AssetTicketRef = Pick<Ticket, "id" | "code" | "title" | "status" | "priority" | "createdAt" | "resolvedAt">;
type AssetTaskRef = Pick<Task, "id" | "title" | "type" | "status" | "dueDate" | "completedAt" | "recurrence">;
type AssetDetail = AssetDetailData; // (v5.1) colecciones del inventario vivo incluidas

/** Marca + modelo combinados ("Dell OptiPlex 3080") */
const brandModel = (a: Asset): string => [a.brand, a.model].filter(Boolean).join(" ");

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

export function AssetsView() {
  // ---- Filtros ----
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [type, setType] = useState("todos");
  const [status, setStatus] = useState("todos");
  const [siteId, setSiteId] = useState("todos");
  const [departmentId, setDepartmentId] = useState("todos");

  // ---- Estado de UI ----
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Asset | null>(null);
  const [importOpen, setImportOpen] = useState(false); // (v5.1, RF-193) importación CSV
  const { session } = useAuth();
  const esAdmin = session?.role === "admin" || session?.role === "root"; // (v5.1) importación y bóveda son de admin

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Al cambiar filtros se vuelve a la primera página (ajuste durante render —
  // patrón recomendado por React en lugar de setState dentro de un efecto)
  const assetFiltersKey = `${q}|${type}|${status}|${siteId}|${departmentId}`;
  const [prevAssetFiltersKey, setPrevAssetFiltersKey] = useState(assetFiltersKey);
  if (prevAssetFiltersKey !== assetFiltersKey) {
    setPrevAssetFiltersKey(assetFiltersKey);
    setPage(1);
  }

  const list = useList<ListResponse<AssetRow>>(["assets"], "/api/assets", { q, type, status, siteId, departmentId });
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const departmentsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");

  const removeMut = useRemove("/api/assets", ["assets"], {
    onSuccessMessage: "Activo eliminado correctamente",
    onDone: () => {
      if (deleteTarget && selectedId === deleteTarget.id) setSelectedId(null);
      setDeleteTarget(null);
    },
  });

  const assets = list.data?.data;
  const total = assets?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageAssets = useMemo(
    () => (assets ?? []).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [assets, page]
  );

  // ---- KPIs (cálculo client-side sobre la lista filtrada) ----
  const kpis = useMemo(() => {
    const rows = assets ?? [];
    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - 4);
    const cutoffMs = cutoff.getTime();
    return {
      total: rows.length,
      enUso: rows.filter((a) => a.status === "en_uso").length,
      stock: rows.filter((a) => a.status === "stock").length,
      mantenimiento: rows.filter((a) => a.status === "mantenimiento" || a.status === "reparacion").length,
      porRenovar: rows.filter((a) => a.purchaseDate && new Date(a.purchaseDate).getTime() < cutoffMs).length,
    };
  }, [assets]);

  const siteOptions = useMemo(
    () => (sitesQ.data?.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    [sitesQ.data]
  );
  const departmentOptions = useMemo(
    () => (departmentsQ.data?.data ?? []).map((d) => ({ value: d.id, label: d.name })),
    [departmentsQ.data]
  );

  const openCreate = () => {
    setEditingAsset(null);
    setFormOpen(true);
  };
  const openEdit = (asset: Asset) => {
    setEditingAsset(asset);
    setFormOpen(true);
  };

  const handleExport = () => {
    if (!assets || assets.length === 0) return;
    exportCsv(
      "activos-nexoti.csv",
      ["Código", "Tipo", "Marca", "Modelo", "Serie", "Estado", "Asignado a", "Sede", "Departamento", "Costo", "Moneda", "Fecha de compra"],
      assets.map((a) => [
        a.code,
        label(ASSET_TYPES, a.type),
        a.brand ?? "",
        a.model ?? "",
        a.serialNumber ?? "",
        label(ASSET_STATUS, a.status),
        a.assignedTo?.name ?? "Sin asignar",
        a.site?.name ?? "",
        a.department?.name ?? "",
        a.purchaseCost ?? "",
        a.currency,
        a.purchaseDate ? a.purchaseDate.slice(0, 10) : "",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasActiveFilters =
    q !== "" || type !== "todos" || status !== "todos" || siteId !== "todos" || departmentId !== "todos";

  return (
    <>
      <PageHeader
        title="Inventario de activos"
        description="Equipos tecnológicos, asignaciones, costos y mantenimiento."
        actions={
          <>
            {esAdmin && (
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload className="mr-2 h-4 w-4" aria-hidden="true" /> Importar CSV
              </Button>
            )}
            <Button variant="outline" onClick={handleExport} disabled={!assets || assets.length === 0}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
            </Button>
            <Button onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo activo
            </Button>
          <ContextualHelp modulo="assets" />
          </>
        }
      />

      {/* ---- KPIs ---- */}
      <section aria-label="Resumen de activos" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <KpiCard title="Total" value={kpis.total} icon={Boxes} loading={list.isLoading} hint="Activos en el inventario" />
        <KpiCard title="En uso" value={kpis.enUso} icon={MonitorCheck} tone="success" loading={list.isLoading} hint="Asignados y operativos" />
        <KpiCard title="En stock" value={kpis.stock} icon={Package} tone="info" loading={list.isLoading} hint="Disponibles para asignar" />
        <KpiCard title="Mantenimiento" value={kpis.mantenimiento} icon={Wrench} tone="warning" loading={list.isLoading} hint="Incluye reparación" />
        <KpiCard title="Por renovar" value={kpis.porRenovar} icon={RefreshCw} tone="danger" loading={list.isLoading} hint="Antigüedad ≥ 4 años" />
      </section>

      {/* ---- Filtros ---- */}
      <FilterBar
        q={qInput}
        onQ={setQInput}
        filters={[
          { key: "type", value: type, onChange: setType, options: assetTypeOptions, placeholder: "Tipo" },
          { key: "status", value: status, onChange: setStatus, options: assetStatusOptions, placeholder: "Estado" },
          { key: "siteId", value: siteId, onChange: setSiteId, options: siteOptions, placeholder: "Sede" },
          { key: "departmentId", value: departmentId, onChange: setDepartmentId, options: departmentOptions, placeholder: "Departamento" },
        ]}
      />

      {/* ---- Tabla ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar los activos"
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
          icon={<Laptop className="h-8 w-8" aria-hidden="true" />}
          title={hasActiveFilters ? "Sin resultados" : "Aún no hay activos"}
          description={
            hasActiveFilters
              ? "Ningún activo coincide con los filtros aplicados."
              : "Registra el primer activo del inventario para comenzar."
          }
          action={
            hasActiveFilters ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQInput(""); setType("todos"); setStatus("todos");
                  setSiteId("todos"); setDepartmentId("todos");
                }}
              >
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo activo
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
                    <TableHead className="w-24">Código</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead>Marca / Modelo</TableHead>
                    <TableHead className="hidden md:table-cell">Serie</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Asignado a</TableHead>
                    <TableHead className="hidden sm:table-cell">Sede</TableHead>
                    <TableHead className="hidden lg:table-cell">Departamento</TableHead>
                    <TableHead className="text-right">Costo</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageAssets.map((asset) => (
                    <TableRow
                      key={asset.id}
                      tabIndex={0}
                      aria-label={`Ver detalle de ${asset.code}`}
                      onClick={() => setSelectedId(asset.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedId(asset.id);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      <TableCell className="font-mono text-xs font-semibold">
                        {asset.code}
                        {asset.mergedIntoCode && (
                          <span
                            className="ml-1.5 font-sans text-[10px] font-normal text-muted-foreground"
                            title={`Activo fusionado en ${asset.mergedIntoCode} — los datos consolidados viven ahí`}
                          >
                            → fusionado en {asset.mergedIntoCode}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{label(ASSET_TYPES, asset.type)}</TableCell>
                      <TableCell className="max-w-48">
                        <span className="block truncate" title={brandModel(asset)}>
                          {brandModel(asset) || "—"}
                        </span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell font-mono text-xs text-muted-foreground">
                        {asset.serialNumber ?? "—"}
                      </TableCell>
                      <TableCell>
                        <StatusBadge dict={ASSET_STATUS} value={asset.status} colorMap={assetStatusBadge} />
                      </TableCell>
                      <TableCell className="max-w-36">
                        {asset.assignedTo ? (
                          <span className="block truncate" title={asset.assignedTo.name}>{asset.assignedTo.name}</span>
                        ) : (
                          <span className="text-muted-foreground">Sin asignar</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        {asset.site?.name ?? <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {asset.department?.name ?? <span className="text-muted-foreground">—</span>}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {fmtMoney(asset.purchaseCost, asset.currency)}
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
                              aria-label={`Acciones de ${asset.code}`}
                            >
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => setSelectedId(asset.id)}>
                              <Eye aria-hidden="true" /> Ver detalle
                            </DropdownMenuItem>
                            {asset.remoteId && (
                              <>
                                <DropdownMenuItem onClick={() => void conectarActivoRemoto(asset)}>
                                  <MonitorSmartphone aria-hidden="true" /> Conectar (acceso remoto)
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void copiarIdRemoto(asset)}>
                                  <Copy aria-hidden="true" /> Copiar ID remoto
                                </DropdownMenuItem>
                              </>
                            )}
                            <DropdownMenuItem onClick={() => openEdit(asset)}>
                              <Pencil aria-hidden="true" /> Editar
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => setDeleteTarget(asset)}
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
              Mostrando {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de {total} activos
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
      )}

      {/* ---- Formulario crear/editar ---- */}
      <AssetForm open={formOpen} onOpenChange={setFormOpen} asset={editingAsset} />
      <AssetImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={() => list.refetch()} />

      {/* ---- Confirmación de borrado ---- */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar activo {deleteTarget?.code ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el activo del inventario. Los tickets y tareas asociados quedarán
              sin vínculo. Esta acción no se puede deshacer.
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
      <AssetDetailSheet assetId={selectedId} onOpenChange={(o) => !o && setSelectedId(null)} />
    </>
  );
}

// ==================== Detalle (Sheet) ====================

function AssetDetailSheet({
  assetId, onOpenChange,
}: {
  assetId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const detail = useDetail<AssetDetail>(["assets", "detail"], "/api/assets", assetId);
  const a = detail.data;

  return (
    <Sheet open={Boolean(assetId)} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-2xl">
        {detail.isError ? (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Detalle de activo</SheetTitle>
              <SheetDescription>Error al cargar el activo</SheetDescription>
            </SheetHeader>
            <div className="p-4 sm:p-6">
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>No se pudo cargar el activo</AlertTitle>
                <AlertDescription>
                  {detail.error instanceof Error ? detail.error.message : "Inténtalo de nuevo."}
                </AlertDescription>
              </Alert>
            </div>
          </>
        ) : detail.isLoading || !a ? (
          <>
            <SheetHeader className="sr-only">
              <SheetTitle>Cargando detalle de activo</SheetTitle>
              <SheetDescription>Espere mientras se obtiene la información</SheetDescription>
            </SheetHeader>
            <div className="space-y-4 p-4 sm:p-6" aria-busy="true">
              <Skeleton className="h-7 w-32" />
              <Skeleton className="h-5 w-56" />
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
              <SheetTitle className="font-mono">{a.code}</SheetTitle>
              <SheetDescription>
                {brandModel(a) || label(ASSET_TYPES, a.type)}
                {a.location ? ` · ${a.location}` : ""}
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <StatusBadge dict={ASSET_STATUS} value={a.status} colorMap={assetStatusBadge} />
                <Badge variant="secondary">{label(ASSET_TYPES, a.type)}</Badge>
                {(a._count?.tickets ?? 0) > 0 && (
                  <Badge variant="outline" className="gap-1">
                    <TicketIcon className="h-3 w-3" aria-hidden="true" /> {a._count?.tickets} tickets
                  </Badge>
                )}
                {(a._count?.tasks ?? 0) > 0 && (
                  <Badge variant="outline" className="gap-1">
                    <ClipboardList className="h-3 w-3" aria-hidden="true" /> {a._count?.tasks} tareas
                  </Badge>
                )}
              </div>
            </SheetHeader>

            <AssetDetailTabs asset={a} onRefetch={() => detail.refetch()} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ==================== Piezas auxiliares ====================

/** (v4.1, RF-72) Galería de fotos del activo: grid de miniaturas + lightbox con navegación. */
function AssetGallery({ urls, code }: { urls: string[]; code: string }) {
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);

  // Navegación por teclado cuando el lightbox está abierto
  useEffect(() => {
    if (!open || urls.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setIdx((i) => (i - 1 + urls.length) % urls.length);
      if (e.key === "ArrowRight") setIdx((i) => (i + 1) % urls.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, urls.length]);

  if (urls.length === 0) {
    return <p className="text-sm text-muted-foreground">Sin fotos registradas.</p>;
  }

  const prev = () => setIdx((i) => (i - 1 + urls.length) % urls.length);
  const next = () => setIdx((i) => (i + 1) % urls.length);

  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {urls.map((u, i) => (
          <button
            key={u}
            type="button"
            onClick={() => {
              setIdx(i);
              setOpen(true);
            }}
            className="group relative aspect-square overflow-hidden rounded-lg border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Ampliar foto ${i + 1} de ${urls.length} del activo ${code}`}
          >
            <img
              src={thumbUrlFor(u)}
              alt={`Foto ${i + 1} del activo ${code}`}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
            />
          </button>
        ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[95vw] gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="px-4 pb-2 pt-4">
            <DialogTitle className="text-sm">
              {code} · Foto {idx + 1} de {urls.length}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Visor ampliado de la fotografía {idx + 1} de {urls.length} del activo {code}. Usa las flechas para navegar.
            </DialogDescription>
          </DialogHeader>
          <div className="relative flex items-center justify-center bg-black/90 p-2">
            <img
              src={urls[idx]}
              alt={`Foto ampliada ${idx + 1} del activo ${code}`}
              className="max-h-[70vh] w-auto max-w-full object-contain"
            />
            {urls.length > 1 && (
              <>
                <Button
                  variant="secondary"
                  size="icon"
                  className="absolute left-2 rounded-full"
                  aria-label="Foto anterior"
                  onClick={prev}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  className="absolute right-2 rounded-full"
                  aria-label="Foto siguiente"
                  onClick={next}
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function InfoItem({ label: text, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{text}</p>
      <div className="mt-0.5 text-sm">{children}</div>
    </div>
  );
}

function SpecsTable({ specs }: { specs: Record<string, string> | null }) {
  if (!specs || Object.keys(specs).length === 0) {
    return <p className="text-sm text-muted-foreground">Sin especificaciones registradas.</p>;
  }
  return (
    <div className="rounded-lg border">
      <dl className="divide-y">
        {Object.entries(specs).map(([key, value]) => (
          <div key={key} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
            <dt className="text-muted-foreground">{key}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function WarrantyBadge({ date }: { date?: string | null }) {
  const left = daysUntil(date);
  if (left === null || left >= 60) return null;
  return (
    <Badge
      variant="outline"
      className={
        left < 0
          ? "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900"
          : "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900"
      }
    >
      {left < 0 ? "Garantía vencida" : `Vence en ${left} días`}
    </Badge>
  );
}
