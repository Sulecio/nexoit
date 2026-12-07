"use client";
// Nexo TI — vista de Proveedores, Contratos y Licencias (3 tabs)
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Building2, CalendarClock, ChevronLeft, ChevronRight, CircleDollarSign,
  Download, FileCheck, FileText, Inbox, KeyRound, Loader2, MoreHorizontal, Pencil, Plus,
  RefreshCw, Trash2, Users,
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
import { Progress } from "@/components/ui/progress";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContractForm, LicenseForm, SupplierForm } from "@/components/nexoti/supplier-forms";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  BILLING_CYCLES, CONTRACT_STATUS, CONTRACT_TYPES, LICENSE_TYPES, SUPPLIER_TYPES,
  billingCycleOptions, contractStatusOptions, contractTypeOptions, genericStatusBadge,
  label, licenseTypeOptions, supplierTypeOptions,
} from "@/lib/nexoti/constants";
import { daysUntil, exportCsv, fmtDate, fmtMoney } from "@/lib/nexoti/api";
import { useList, useRemove } from "@/lib/nexoti/hooks";
import type { Contract, License, Supplier , ListResponse } from "@/lib/nexoti/types";

const PAGE_SIZE = 10;

// ---- Colores de badges (paleta del proyecto) ----
const RED_BADGE =
  "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900";
const AMBER_BADGE =
  "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900";
const GREEN_BADGE =
  "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900";
const MUTED_BADGE =
  "bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

/** Plural simple en español */
const plural = (n: number, singular: string, pluralWord: string): string =>
  n === 1 ? singular : pluralWord;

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

/** Badge de urgencia por días restantes: rojo "Vencido" (<0) · rojo ≤15 · ámbar ≤60 */
function DaysBadge({ date }: { date?: string | null }) {
  const d = daysUntil(date);
  if (d === null) return null;
  if (d < 0) return <Badge variant="outline" className={RED_BADGE}>Vencido</Badge>;
  const text = d === 0 ? "Vence hoy" : `${d} ${plural(d, "día", "días")}`;
  if (d <= 15) return <Badge variant="outline" className={RED_BADGE}>{text}</Badge>;
  if (d <= 60) return <Badge variant="outline" className={AMBER_BADGE}>{text}</Badge>;
  return null;
}

/** Opciones del filtro de vencimiento (v4.4.5, RF-112 — compartido por contratos y licencias). */
const vencimientoOptions = [
  { value: "porVencer", label: "Por vencer ≤60d" },
  { value: "vencidos", label: "Vencidos" },
];

/** Días restantes de un contrato (null sin fecha) — nivel módulo: sin closure por render. */
const diasRestantesContrato = (c: Contract) => daysUntil(c.endDate);

export function SuppliersView() {
  // v4.4.5 (RF-112): Tabs controlados para que los KPIs del tab Proveedores
  // (portafolio transversal) puedan navegar a Contratos/Licencias.
  const [tab, setTab] = useState("proveedores");
  return (
    <>
      <PageHeader
        title="Proveedores, contratos y licencias"
        description="Gestión de proveedores, condiciones contractuales, licenciamiento y alertas de vencimiento."
        actions={<ContextualHelp modulo="suppliers" />}
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="proveedores" className="gap-1.5">
            <Building2 className="h-4 w-4" aria-hidden="true" /> Proveedores
          </TabsTrigger>
          <TabsTrigger value="contratos" className="gap-1.5">
            <FileText className="h-4 w-4" aria-hidden="true" /> Contratos
          </TabsTrigger>
          <TabsTrigger value="licencias" className="gap-1.5">
            <KeyRound className="h-4 w-4" aria-hidden="true" /> Licencias
          </TabsTrigger>
        </TabsList>

        <TabsContent value="proveedores" className="mt-4">
          <SuppliersTab
            onIrContratos={() => setTab("contratos")}
            onIrLicencias={() => setTab("licencias")}
          />
        </TabsContent>
        <TabsContent value="contratos" className="mt-4">
          <ContractsTab />
        </TabsContent>
        <TabsContent value="licencias" className="mt-4">
          <LicensesTab />
        </TabsContent>
      </Tabs>
    </>
  );
}

// ==================== Tab Proveedores ====================

function SuppliersTab({ onIrContratos, onIrLicencias }: {
  onIrContratos: () => void;
  onIrLicencias: () => void;
}) {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [type, setType] = useState("todos");

  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Al cambiar filtros se vuelve a la primera página (ajuste durante render)
  const filtersKey = `${q}|${type}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<Supplier>>(["suppliers"], "/api/suppliers", { q, type });
  // KPIs transversales del portafolio (contratos vigentes y licencias globales)
  const activeContractsQ = useList<ListResponse<Contract>>(["contracts"], "/api/contracts", { status: "activo" });
  const licensesQ = useList<ListResponse<License>>(["licenses"], "/api/licenses");

  const removeMut = useRemove("/api/suppliers", ["suppliers"], {
    onSuccessMessage: "Proveedor eliminado correctamente",
    onDone: () => setDeleteTarget(null),
  });

  const suppliers = list.data?.data;
  const total = suppliers?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => (suppliers ?? []).slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [suppliers, safePage]
  );

  const activos = useMemo(() => (suppliers ?? []).filter((s) => s.active).length, [suppliers]);

  const openCreate = () => {
    setEditingSupplier(null);
    setFormOpen(true);
  };
  const openEdit = (s: Supplier) => {
    setEditingSupplier(s);
    setFormOpen(true);
  };

  const handleExport = () => {
    if (!suppliers || suppliers.length === 0) return;
    exportCsv(
      "proveedores-nexoti.csv",
      ["Nombre", "Tipo", "Contacto", "Email", "Teléfono", "Contratos", "Licencias", "Activo"],
      suppliers.map((s) => [
        s.name,
        label(SUPPLIER_TYPES, s.type),
        s.contactName ?? "",
        s.email ?? "",
        s.phone ?? "",
        s._count?.contracts ?? 0,
        s._count?.licenses ?? 0,
        s.active ? "Sí" : "No",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasActiveFilters = q !== "" || type !== "todos";

  return (
    <div className="space-y-4">
      {/* ---- KPIs (v4.4.5: los de portafolio navegan al tab correspondiente) ---- */}
      <section aria-label="Resumen de proveedores" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <KpiCard title="Total activos" value={activos} icon={Building2} tone="success"
          loading={list.isLoading} hint="Proveedores activos" />
        <KpiCard title="Contratos vigentes" value={activeContractsQ.data?.total ?? 0} icon={FileCheck}
          tone="info" loading={activeContractsQ.isLoading} hint="Estado activo — clic para verlos"
          onClick={onIrContratos} actionLabel="Ir a la pestaña Contratos" />
        <KpiCard title="Licencias asociadas" value={licensesQ.data?.total ?? 0} icon={KeyRound}
          tone="warning" loading={licensesQ.isLoading} hint="Suscripciones de software — clic para verlas"
          onClick={onIrLicencias} actionLabel="Ir a la pestaña Licencias" />
      </section>

      {/* ---- Filtros + acciones ---- */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <FilterBar
          q={qInput}
          onQ={setQInput}
          filters={[
            { key: "type", value: type, onChange: setType, options: supplierTypeOptions, placeholder: "Tipo" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={!suppliers || suppliers.length === 0}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo proveedor
          </Button>
        </div>
      </div>

      {/* ---- Tabla ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar los proveedores"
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
          icon={hasActiveFilters ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <Building2 className="h-8 w-8" aria-hidden="true" />}
          title={hasActiveFilters ? "Sin resultados" : "Aún no hay proveedores"}
          description={
            hasActiveFilters
              ? "Ningún proveedor coincide con los filtros aplicados."
              : "Registra el primer proveedor para comenzar a gestionar contratos y licencias."
          }
          action={
            hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={() => { setQInput(""); setType("todos"); }}>
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo proveedor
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
                    <TableHead>Nombre</TableHead>
                    <TableHead>Tipo</TableHead>
                    <TableHead className="hidden md:table-cell">Contacto</TableHead>
                    <TableHead className="hidden lg:table-cell">Email</TableHead>
                    <TableHead className="hidden xl:table-cell">Teléfono</TableHead>
                    <TableHead className="hidden sm:table-cell text-center">Contratos</TableHead>
                    <TableHead className="hidden sm:table-cell text-center">Licencias</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="max-w-52">
                        <span className="flex items-center gap-2">
                          <span className="block truncate font-medium" title={s.name}>{s.name}</span>
                          {!s.active && <Badge variant="outline" className={MUTED_BADGE}>Inactivo</Badge>}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{label(SUPPLIER_TYPES, s.type)}</TableCell>
                      <TableCell className="hidden md:table-cell max-w-40">
                        <span className="block truncate" title={s.contactName ?? ""}>{s.contactName ?? "—"}</span>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell max-w-52">
                        <span className="block truncate text-muted-foreground" title={s.email ?? ""}>{s.email ?? "—"}</span>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell whitespace-nowrap tabular-nums text-muted-foreground">
                        {s.phone ?? "—"}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell text-center tabular-nums">{s._count?.contracts ?? 0}</TableCell>
                      <TableCell className="hidden sm:table-cell text-center tabular-nums">{s._count?.licenses ?? 0}</TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de ${s.name}`}>
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEdit(s)}>
                              <Pencil aria-hidden="true" /> Editar
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(s)}>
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
              Mostrando {total === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, total)} de {total} {plural(total, "proveedor", "proveedores")}
            </p>
            {totalPages > 1 && (
              <Pagination className="mx-0 w-auto justify-start sm:justify-end">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationLink
                      href="#" size="default" aria-disabled={safePage === 1} aria-label="Página anterior"
                      className={safePage === 1 ? "pointer-events-none opacity-50" : ""}
                      onClick={(e) => { e.preventDefault(); setPage(Math.max(1, safePage - 1)); }}
                    >
                      <ChevronLeft aria-hidden="true" />
                      <span className="hidden sm:block">Anterior</span>
                    </PaginationLink>
                  </PaginationItem>
                  {pageRange(safePage, totalPages).map((p, i) =>
                    p === "ellipsis" ? (
                      <PaginationItem key={`ellipsis-${i}`}>
                        <PaginationEllipsis />
                      </PaginationItem>
                    ) : (
                      <PaginationItem key={p}>
                        <PaginationLink href="#" isActive={p === safePage} onClick={(e) => { e.preventDefault(); setPage(p); }}>
                          {p}
                        </PaginationLink>
                      </PaginationItem>
                    )
                  )}
                  <PaginationItem>
                    <PaginationLink
                      href="#" size="default" aria-disabled={safePage === totalPages} aria-label="Página siguiente"
                      className={safePage === totalPages ? "pointer-events-none opacity-50" : ""}
                      onClick={(e) => { e.preventDefault(); setPage(Math.min(totalPages, safePage + 1)); }}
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
      <SupplierForm open={formOpen} onOpenChange={setFormOpen} supplier={editingSupplier} />

      {/* ---- Confirmación de borrado ---- */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar {deleteTarget?.name ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el proveedor. Los contratos, licencias y elementos de infraestructura
              asociados quedarán sin proveedor asignado. Esta acción no se puede deshacer.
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
    </div>
  );
}

// ==================== Tab Contratos ====================

function ContractsTab() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [type, setType] = useState("todos");
  const [status, setStatus] = useState("todos");
  // v4.4.5 (RF-112): filtro de vencimiento aplicado en cliente (los KPIs lo
  // activan con un clic; también está en la barra de filtros).
  const [ven, setVen] = useState("todos");

  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<Contract | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Contract | null>(null);

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Al cambiar filtros se vuelve a la primera página (ajuste durante render)
  const filtersKey = `${q}|${type}|${status}|${ven}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<Contract>>(["contracts"], "/api/contracts", { q, type, status });

  const removeMut = useRemove("/api/contracts", ["contracts"], {
    onSuccessMessage: "Contrato eliminado correctamente",
    onDone: () => setDeleteTarget(null),
  });

  const contracts = list.data?.data;

  // ---- Vencimiento en cliente: filtra las FILAS VISIBLES; los KPIs siguen
  // midiendo el portafolio bajo los filtros de búsqueda/tipo/estado (así el
  // usuario puede comparar "cuántas son" vs "cuáles son"). ----
  const visibles = useMemo(() => {
    if (!contracts) return [];
    if (ven === "porVencer") {
      return contracts.filter((c) => {
        const d = diasRestantesContrato(c);
        return d !== null && d >= 0 && d <= 60;
      });
    }
    if (ven === "vencidos") {
      return contracts.filter((c) => {
        const d = diasRestantesContrato(c);
        return d !== null && d < 0;
      });
    }
    return contracts;
  }, [contracts, ven]);

  const total = visibles.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => visibles.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [visibles, safePage]
  );

  // ---- KPIs y alertas (sobre la lista filtrada) ----
  const kpis = useMemo(() => {
    const rows = contracts ?? [];
    const daysLeft = (c: Contract) => daysUntil(c.endDate);
    return {
      activos: rows.filter((c) => c.status === "activo").length,
      porVencer: rows.filter((c) => {
        const d = daysLeft(c);
        return d !== null && d >= 0 && d <= 60;
      }).length,
      vencidos: rows.filter((c) => {
        const d = daysLeft(c);
        return d !== null && d < 0;
      }).length,
      costoMensual: rows
        .filter((c) => c.status === "activo" && c.billingCycle === "mensual" && c.cost !== null && c.cost !== undefined)
        .reduce((acc, c) => acc + (c.cost ?? 0), 0),
    };
  }, [contracts]);

  const openCreate = () => {
    setEditingContract(null);
    setFormOpen(true);
  };
  const openEdit = (c: Contract) => {
    setEditingContract(c);
    setFormOpen(true);
  };

  const handleExport = () => {
    if (!contracts || contracts.length === 0) return;
    exportCsv(
      "contratos-nexoti.csv",
      ["Nombre", "Proveedor", "Tipo", "Nº contrato", "Inicio", "Fin", "Ciclo", "Costo", "Moneda", "Renovación", "Estado"],
      visibles.map((c) => [
        c.name,
        c.supplier?.name ?? "",
        label(CONTRACT_TYPES, c.type),
        c.contractNumber ?? "",
        c.startDate ? c.startDate.slice(0, 10) : "",
        c.endDate ? c.endDate.slice(0, 10) : "",
        label(BILLING_CYCLES, c.billingCycle),
        c.cost ?? "",
        c.currency,
        c.autoRenew ? "Automática" : "Manual",
        label(CONTRACT_STATUS, c.status),
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasActiveFilters = q !== "" || type !== "todos" || status !== "todos" || ven !== "todos";
  const loaded = !list.isLoading && !list.isError;

  return (
    <div className="space-y-4">
      {/* ---- Alertas de vencimiento (v4.4.5: con acción para filtrar) ---- */}
      {loaded && kpis.vencidos > 0 && (
        <Alert className="border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>
            {kpis.vencidos} {plural(kpis.vencidos, "contrato vencido", "contratos vencidos")}{" "}
            {plural(kpis.vencidos, "requiere", "requieren")} atención
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-red-700 dark:text-red-300">
            <span>
              {plural(kpis.vencidos, "Existe un contrato", "Existen contratos")} con fecha de fin pasada.
              Gestiona su renovación o cancelación para evitar interrupciones de servicio.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-red-300 bg-red-50 px-2 text-[11px] text-red-800 hover:bg-red-100 dark:border-red-800 dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-900"
              onClick={() => setVen(ven === "vencidos" ? "todos" : "vencidos")}
              aria-pressed={ven === "vencidos"}
            >
              {ven === "vencidos" ? "Mostrando — quitar filtro" : "Ver contratos vencidos"}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {loaded && kpis.porVencer > 0 && (
        <Alert className="border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <CalendarClock className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>
            {kpis.porVencer} {plural(kpis.porVencer, "contrato por vencer", "contratos por vencer")} en los próximos 60 días
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-amber-700 dark:text-amber-300">
            <span>Revisa las fechas de fin y confirma la renovación con cada proveedor a tiempo.</span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-amber-300 bg-amber-50 px-2 text-[11px] text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300 dark:hover:bg-amber-900"
              onClick={() => setVen(ven === "porVencer" ? "todos" : "porVencer")}
              aria-pressed={ven === "porVencer"}
            >
              {ven === "porVencer" ? "Mostrando — quitar filtro" : "Ver contratos por vencer"}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* ---- KPIs (v4.4.5: clic para filtrar la lista) ---- */}
      <section aria-label="Resumen de contratos" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard title="Activos" value={kpis.activos} icon={FileCheck} tone="success"
          loading={list.isLoading} hint="Estado activo — clic para filtrar"
          onClick={() => setStatus(status === "activo" ? "todos" : "activo")} active={status === "activo"}
          actionLabel="Mostrar solo contratos activos" />
        <KpiCard title="Por vencer ≤60d" value={kpis.porVencer} icon={CalendarClock} tone="warning"
          loading={list.isLoading} hint="Terminan en ≤60 días — clic para filtrar"
          onClick={() => setVen(ven === "porVencer" ? "todos" : "porVencer")} active={ven === "porVencer"}
          actionLabel="Mostrar solo contratos por vencer" />
        <KpiCard title="Vencidos" value={kpis.vencidos} icon={AlertTriangle} tone="danger"
          loading={list.isLoading} hint="Fecha de fin pasada — clic para filtrar"
          onClick={() => setVen(ven === "vencidos" ? "todos" : "vencidos")} active={ven === "vencidos"}
          actionLabel="Mostrar solo contratos vencidos" />
        <KpiCard title="Costo mensual total" value={fmtMoney(kpis.costoMensual)} icon={CircleDollarSign}
          tone="info" loading={list.isLoading} hint="Contratos mensuales activos" />
      </section>

      {/* ---- Filtros + acciones ---- */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <FilterBar
          q={qInput}
          onQ={setQInput}
          filters={[
            { key: "type", value: type, onChange: setType, options: contractTypeOptions, placeholder: "Tipo" },
            { key: "status", value: status, onChange: setStatus, options: contractStatusOptions, placeholder: "Estado" },
            { key: "ven", value: ven, onChange: setVen, options: vencimientoOptions, placeholder: "Vencimiento" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={!contracts || contracts.length === 0}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo contrato
          </Button>
        </div>
      </div>

      {/* ---- Tabla ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar los contratos"
          description={list.error instanceof Error ? list.error.message : "Inténtalo de nuevo."}
          action={
            <Button variant="outline" onClick={() => list.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : list.isLoading ? (
        <TableSkeleton rows={8} cols={7} />
      ) : total === 0 ? (
        <EmptyState
          icon={hasActiveFilters ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <FileText className="h-8 w-8" aria-hidden="true" />}
          title={hasActiveFilters ? "Sin resultados" : "Aún no hay contratos"}
          description={
            hasActiveFilters
              ? "Ningún contrato coincide con los filtros aplicados."
              : "Registra el primer contrato para dar seguimiento a costos y vencimientos."
          }
          action={
            hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={() => { setQInput(""); setType("todos"); setStatus("todos"); setVen("todos"); }}>
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo contrato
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
                    <TableHead>Nombre</TableHead>
                    <TableHead className="hidden md:table-cell">Proveedor</TableHead>
                    <TableHead className="hidden sm:table-cell">Tipo</TableHead>
                    <TableHead className="hidden lg:table-cell">Nº contrato</TableHead>
                    <TableHead>Fin</TableHead>
                    <TableHead className="hidden md:table-cell">Ciclo</TableHead>
                    <TableHead className="hidden sm:table-cell text-right">Costo</TableHead>
                    <TableHead className="hidden lg:table-cell">Renovación</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="max-w-56">
                        <span className="block truncate font-medium" title={c.name}>{c.name}</span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell max-w-44">
                        <span className="block truncate" title={c.supplier?.name ?? ""}>
                          {c.supplier?.name ?? <span className="text-muted-foreground">—</span>}
                        </span>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell whitespace-nowrap">
                        {label(CONTRACT_TYPES, c.type)}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell font-mono text-xs text-muted-foreground">
                        {c.contractNumber ?? "—"}
                      </TableCell>
                      <TableCell>
                        <span className="flex flex-col items-start gap-1">
                          <span className="whitespace-nowrap text-xs">{fmtDate(c.endDate)}</span>
                          <DaysBadge date={c.endDate} />
                        </span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell whitespace-nowrap">
                        {label(BILLING_CYCLES, c.billingCycle)}
                      </TableCell>
                      <TableCell className="hidden sm:table-cell text-right whitespace-nowrap tabular-nums">
                        {c.cost === null || c.cost === undefined ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <span>
                            {fmtMoney(c.cost, c.currency)}
                            <span className="ml-1 text-xs text-muted-foreground">{c.currency}</span>
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <Badge variant="outline" className={c.autoRenew ? GREEN_BADGE : MUTED_BADGE}>
                          {c.autoRenew ? "Auto" : "Manual"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusBadge dict={CONTRACT_STATUS} value={c.status} colorMap={genericStatusBadge} />
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de ${c.name}`}>
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEdit(c)}>
                              <Pencil aria-hidden="true" /> Editar
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(c)}>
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
              Mostrando {total === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, total)} de {total} {plural(total, "contrato", "contratos")}
            </p>
            {totalPages > 1 && (
              <Pagination className="mx-0 w-auto justify-start sm:justify-end">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationLink
                      href="#" size="default" aria-disabled={safePage === 1} aria-label="Página anterior"
                      className={safePage === 1 ? "pointer-events-none opacity-50" : ""}
                      onClick={(e) => { e.preventDefault(); setPage(Math.max(1, safePage - 1)); }}
                    >
                      <ChevronLeft aria-hidden="true" />
                      <span className="hidden sm:block">Anterior</span>
                    </PaginationLink>
                  </PaginationItem>
                  {pageRange(safePage, totalPages).map((p, i) =>
                    p === "ellipsis" ? (
                      <PaginationItem key={`ellipsis-${i}`}>
                        <PaginationEllipsis />
                      </PaginationItem>
                    ) : (
                      <PaginationItem key={p}>
                        <PaginationLink href="#" isActive={p === safePage} onClick={(e) => { e.preventDefault(); setPage(p); }}>
                          {p}
                        </PaginationLink>
                      </PaginationItem>
                    )
                  )}
                  <PaginationItem>
                    <PaginationLink
                      href="#" size="default" aria-disabled={safePage === totalPages} aria-label="Página siguiente"
                      className={safePage === totalPages ? "pointer-events-none opacity-50" : ""}
                      onClick={(e) => { e.preventDefault(); setPage(Math.min(totalPages, safePage + 1)); }}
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
      <ContractForm open={formOpen} onOpenChange={setFormOpen} contract={editingContract} />

      {/* ---- Confirmación de borrado ---- */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar el contrato {deleteTarget?.name ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el contrato del portafolio. Las licencias asociadas quedarán sin
              contrato vinculado. Esta acción no se puede deshacer.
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
    </div>
  );
}

// ==================== Tab Licencias ====================

function LicensesTab() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [type, setType] = useState("todos");
  // v4.4.5 (RF-112): filtro de vencimiento (KPI clicable + barra de filtros).
  const [ven, setVen] = useState("todos");

  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editingLicense, setEditingLicense] = useState<License | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<License | null>(null);

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Al cambiar filtros se vuelve a la primera página (ajuste durante render)
  const filtersKey = `${q}|${type}|${ven}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<License>>(["licenses"], "/api/licenses", { q, type });

  const removeMut = useRemove("/api/licenses", ["licenses"], {
    onSuccessMessage: "Licencia eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });

  const licenses = list.data?.data;

  // ---- Vencimiento en cliente (mismo criterio que Contratos): filtra las
  // filas visibles; los KPIs miden el portafolio bajo búsqueda/tipo. ----
  const visibles = useMemo(() => {
    if (!licenses) return [];
    if (ven === "porVencer") {
      return licenses.filter((l) => {
        const d = daysUntil(l.expiresAt);
        return d !== null && d >= 0 && d <= 60;
      });
    }
    if (ven === "vencidos") {
      return licenses.filter((l) => {
        const d = daysUntil(l.expiresAt);
        return d !== null && d < 0;
      });
    }
    return licenses;
  }, [licenses, ven]);

  const total = visibles.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(
    () => visibles.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [visibles, safePage]
  );

  // ---- KPIs (sobre la lista filtrada por búsqueda/tipo; el ven solo filtra filas) ----
  const kpis = useMemo(() => {
    const rows = licenses ?? [];
    const totalSeats = rows.reduce((acc, l) => acc + l.totalSeats, 0);
    const usedSeats = rows.reduce((acc, l) => acc + l.usedSeats, 0);
    return {
      total: rows.length,
      seatsPct: totalSeats > 0 ? Math.round((usedSeats / totalSeats) * 100) : 0,
      usedSeats,
      totalSeats,
      porVencer: rows.filter((l) => {
        const d = daysUntil(l.expiresAt);
        return d !== null && d >= 0 && d <= 60;
      }).length,
      vencidas: rows.filter((l) => {
        const d = daysUntil(l.expiresAt);
        return d !== null && d < 0;
      }).length,
    };
  }, [licenses]);

  const openCreate = () => {
    setEditingLicense(null);
    setFormOpen(true);
  };
  const openEdit = (l: License) => {
    setEditingLicense(l);
    setFormOpen(true);
  };

  const handleExport = () => {
    if (!licenses || licenses.length === 0) return;
    exportCsv(
      "licencias-nexoti.csv",
      ["Software", "Tipo", "Asientos totales", "Asientos usados", "Compra", "Expira", "Costo anual", "Moneda", "Proveedor", "Contrato"],
      visibles.map((l) => [
        l.softwareName,
        label(LICENSE_TYPES, l.type),
        l.totalSeats,
        l.usedSeats,
        l.purchaseDate ? l.purchaseDate.slice(0, 10) : "",
        l.expiresAt ? l.expiresAt.slice(0, 10) : "",
        l.cost ?? "",
        l.currency,
        l.supplier?.name ?? "",
        l.contract?.name ?? "",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasActiveFilters = q !== "" || type !== "todos" || ven !== "todos";

  return (
    <div className="space-y-4">
      {/* ---- KPIs (v4.4.5: clic para filtrar la lista) ---- */}
      <section aria-label="Resumen de licencias" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard title="Total" value={kpis.total} icon={KeyRound}
          loading={list.isLoading} hint="Licencias de software" />
        <KpiCard title="Asientos usados" value={`${kpis.seatsPct} %`} icon={Users} tone="info"
          loading={list.isLoading} hint={`${kpis.usedSeats} de ${kpis.totalSeats} asientos`} />
        <KpiCard title="Por vencer ≤60d" value={kpis.porVencer} icon={CalendarClock} tone="warning"
          loading={list.isLoading} hint="Expiran en ≤60 días — clic para filtrar"
          onClick={() => setVen(ven === "porVencer" ? "todos" : "porVencer")} active={ven === "porVencer"}
          actionLabel="Mostrar solo licencias por vencer" />
        <KpiCard title="Vencidas" value={kpis.vencidas} icon={AlertTriangle} tone="danger"
          loading={list.isLoading} hint="Ya expiraron — clic para filtrar"
          onClick={() => setVen(ven === "vencidos" ? "todos" : "vencidos")} active={ven === "vencidos"}
          actionLabel="Mostrar solo licencias vencidas" />
      </section>

      {/* ---- Alerta de licencias vencidas (v4.4.5, paridad con contratos) ---- */}
      {!list.isLoading && !list.isError && kpis.vencidas > 0 && (
        <Alert className="border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>
            {kpis.vencidas} {plural(kpis.vencidas, "licencia vencida", "licencias vencidas")}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-red-700 dark:text-red-300">
            <span>
              {plural(kpis.vencidas, "Hay una licencia", "Hay licencias")} con fecha de expiración pasada — renuévala
              o desactívala para evitar sorpresas en auditoría.
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 border-red-300 bg-red-50 px-2 text-[11px] text-red-800 hover:bg-red-100 dark:border-red-800 dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-900"
              onClick={() => setVen(ven === "vencidos" ? "todos" : "vencidos")}
              aria-pressed={ven === "vencidos"}
            >
              {ven === "vencidos" ? "Mostrando — quitar filtro" : "Ver licencias vencidas"}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* ---- Filtros + acciones ---- */}
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <FilterBar
          q={qInput}
          onQ={setQInput}
          filters={[
            { key: "type", value: type, onChange: setType, options: licenseTypeOptions, placeholder: "Tipo" },
            { key: "ven", value: ven, onChange: setVen, options: vencimientoOptions, placeholder: "Vencimiento" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={!licenses || licenses.length === 0}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva licencia
          </Button>
        </div>
      </div>

      {/* ---- Tabla ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar las licencias"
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
          icon={hasActiveFilters ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <KeyRound className="h-8 w-8" aria-hidden="true" />}
          title={hasActiveFilters ? "Sin resultados" : "Aún no hay licencias"}
          description={
            hasActiveFilters
              ? "Ninguna licencia coincide con los filtros aplicados."
              : "Registra la primera licencia para controlar asientos y renovaciones."
          }
          action={
            hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={() => { setQInput(""); setType("todos"); setVen("todos"); }}>
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva licencia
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
                    <TableHead>Software</TableHead>
                    <TableHead className="hidden sm:table-cell">Tipo</TableHead>
                    <TableHead>Asientos</TableHead>
                    <TableHead>Expira</TableHead>
                    <TableHead className="hidden sm:table-cell text-right">Costo anual</TableHead>
                    <TableHead className="hidden md:table-cell">Proveedor</TableHead>
                    <TableHead className="hidden xl:table-cell">Contrato</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map((l) => {
                    const pct = l.totalSeats > 0 ? Math.round((l.usedSeats / l.totalSeats) * 100) : 0;
                    return (
                      <TableRow key={l.id}>
                        <TableCell className="max-w-56">
                          <span className="block truncate font-medium" title={l.softwareName}>{l.softwareName}</span>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell whitespace-nowrap">
                          {label(LICENSE_TYPES, l.type)}
                        </TableCell>
                        <TableCell>
                          <span className="flex items-center gap-2">
                            <span className="whitespace-nowrap text-xs tabular-nums">{l.usedSeats}/{l.totalSeats}</span>
                            <Progress
                              value={pct}
                              className="h-1.5 w-14 shrink-0"
                              aria-label={`${pct}% de ${l.totalSeats} asientos usados`}
                            />
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className="flex flex-col items-start gap-1">
                            <span className="whitespace-nowrap text-xs">{fmtDate(l.expiresAt)}</span>
                            <DaysBadge date={l.expiresAt} />
                          </span>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell text-right whitespace-nowrap tabular-nums">
                          {l.cost === null || l.cost === undefined ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <span>
                              {fmtMoney(l.cost, l.currency)}
                              <span className="ml-1 text-xs text-muted-foreground">{l.currency}</span>
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="hidden md:table-cell max-w-40">
                          <span className="block truncate" title={l.supplier?.name ?? ""}>
                            {l.supplier?.name ?? <span className="text-muted-foreground">—</span>}
                          </span>
                        </TableCell>
                        <TableCell className="hidden xl:table-cell max-w-44">
                          <span className="block truncate" title={l.contract?.name ?? ""}>
                            {l.contract?.name ?? <span className="text-muted-foreground">—</span>}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de ${l.softwareName}`}>
                                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => openEdit(l)}>
                                <Pencil aria-hidden="true" /> Editar
                              </DropdownMenuItem>
                              <DropdownMenuItem variant="destructive" onClick={() => setDeleteTarget(l)}>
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
              Mostrando {total === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, total)} de {total} {plural(total, "licencia", "licencias")}
            </p>
            {totalPages > 1 && (
              <Pagination className="mx-0 w-auto justify-start sm:justify-end">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationLink
                      href="#" size="default" aria-disabled={safePage === 1} aria-label="Página anterior"
                      className={safePage === 1 ? "pointer-events-none opacity-50" : ""}
                      onClick={(e) => { e.preventDefault(); setPage(Math.max(1, safePage - 1)); }}
                    >
                      <ChevronLeft aria-hidden="true" />
                      <span className="hidden sm:block">Anterior</span>
                    </PaginationLink>
                  </PaginationItem>
                  {pageRange(safePage, totalPages).map((p, i) =>
                    p === "ellipsis" ? (
                      <PaginationItem key={`ellipsis-${i}`}>
                        <PaginationEllipsis />
                      </PaginationItem>
                    ) : (
                      <PaginationItem key={p}>
                        <PaginationLink href="#" isActive={p === safePage} onClick={(e) => { e.preventDefault(); setPage(p); }}>
                          {p}
                        </PaginationLink>
                      </PaginationItem>
                    )
                  )}
                  <PaginationItem>
                    <PaginationLink
                      href="#" size="default" aria-disabled={safePage === totalPages} aria-label="Página siguiente"
                      className={safePage === totalPages ? "pointer-events-none opacity-50" : ""}
                      onClick={(e) => { e.preventDefault(); setPage(Math.min(totalPages, safePage + 1)); }}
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
      <LicenseForm open={formOpen} onOpenChange={setFormOpen} license={editingLicense} />

      {/* ---- Confirmación de borrado ---- */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la licencia {deleteTarget?.softwareName ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará la licencia y su registro de asientos. Esta acción no se puede deshacer.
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
    </div>
  );
}
