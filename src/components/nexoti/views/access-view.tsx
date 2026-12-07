"use client";
// Nexo TI — vista de Accesos y Seguridad (solicitudes de acceso)
// Flujo: pendiente → aprobada/rechazada → implementada
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Ban, BadgeCheck, Check, CheckCheck, ChevronLeft, ChevronRight,
  Download, Hourglass, KeyRound, Loader2, MoreHorizontal, Pencil, Plus,
  RefreshCw, ShieldCheck, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink,
} from "@/components/ui/pagination";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { KpiCard } from "@/components/nexoti/kpi-card";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  ACCESS_STATUS, ACCESS_TYPES, accessStatusOptions, accessTypeOptions,
  genericStatusBadge, label,
} from "@/lib/nexoti/constants";
import { exportCsv, fmtDate } from "@/lib/nexoti/api";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import type { AccessRequest, ListResponse, User } from "@/lib/nexoti/types";

const PAGE_SIZE = 12;
const NONE = "none";
const OTHER = "otro";

/** Sistemas frecuentes para el alta rápida en el formulario */
const SYSTEM_PRESETS = [
  { value: "SAP Business One", label: "SAP Business One" },
  { value: "Microsoft 365", label: "Microsoft 365" },
  { value: "Carpeta compartida", label: "Carpeta compartida" },
  { value: "VPN", label: "VPN" },
  { value: "Correo electrónico", label: "Correo electrónico" },
  { value: OTHER, label: "Otro…" },
];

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

export function AccessView() {
  // ---- Filtros ----
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("todos");
  const [type, setType] = useState("todos");

  // ---- Estado de UI ----
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [justificationTarget, setJustificationTarget] = useState<AccessRequest | null>(null);

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Al cambiar filtros se vuelve a la primera página (ajuste durante render)
  const filtersKey = `${q}|${status}|${type}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<AccessRequest>>(["access-requests"], "/api/access-requests", {
    q, status, type,
  });
  // Usuario admin simulado (sesión actual): se usa como aprobador del flujo
  const adminsQ = useList<ListResponse<User>>(["users", "role-admin"], "/api/users", {
    role: "admin",
  });
  const admin = adminsQ.data?.data[0];

  // ---- Mutaciones de flujo ----
  const approveMut = useUpdate<{ status: string; approvedById?: string }, AccessRequest>(
    "/api/access-requests", ["access-requests"], { onSuccessMessage: "Solicitud aprobada" }
  );
  const rejectMut = useUpdate<{ status: string; approvedById?: string }, AccessRequest>(
    "/api/access-requests", ["access-requests"], { onSuccessMessage: "Solicitud rechazada" }
  );
  const implementMut = useUpdate<{ status: string }, AccessRequest>(
    "/api/access-requests", ["access-requests"], { onSuccessMessage: "Acceso marcado como implementado" }
  );

  const approve = (r: AccessRequest) =>
    approveMut.mutate({ id: r.id, status: "aprobada", approvedById: admin?.id });
  const reject = (r: AccessRequest) =>
    rejectMut.mutate({ id: r.id, status: "rechazada", approvedById: admin?.id });
  const implement = (r: AccessRequest) =>
    implementMut.mutate({ id: r.id, status: "implementada" });

  const rows = list.data?.data;
  const total = rows?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageRows = useMemo(
    () => (rows ?? []).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [rows, page]
  );

  // ---- KPIs (cálculo client-side sobre la lista filtrada) ----
  const kpis = useMemo(() => {
    const r = rows ?? [];
    return {
      pendientes: r.filter((x) => x.status === "pendiente").length,
      aprobadas: r.filter((x) => x.status === "aprobada").length,
      implementadas: r.filter((x) => x.status === "implementada").length,
      rechazadas: r.filter((x) => x.status === "rechazada").length,
    };
  }, [rows]);

  const handleExport = () => {
    if (!rows || rows.length === 0) return;
    exportCsv(
      "solicitudes-acceso-nexoti.csv",
      ["Sistema", "Tipo", "Solicitante", "Departamento", "Justificación", "Estado", "Aprobado por", "Solicitada", "Implementada"],
      rows.map((r) => [
        r.systemName,
        label(ACCESS_TYPES, r.type),
        r.requester?.name ?? "",
        r.requester?.department?.name ?? "",
        r.justification ?? "",
        label(ACCESS_STATUS, r.status),
        r.approvedBy?.name ?? "",
        r.createdAt ? r.createdAt.slice(0, 10) : "",
        r.implementedAt ? r.implementedAt.slice(0, 10) : "",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  const hasActiveFilters = q !== "" || status !== "todos" || type !== "todos";

  return (
    <>
      <PageHeader
        title="Solicitudes de acceso"
        description="Altas, modificaciones y bajas de acceso con flujo de aprobación e implementación."
        actions={
          <>
            {admin && (
              <span className="hidden items-center gap-1.5 rounded-md border bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground md:inline-flex">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Aprobando como: {admin.name}
              </span>
            )}
            <Button variant="outline" onClick={handleExport} disabled={!rows || rows.length === 0}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Exportar CSV
            </Button>
            <Button onClick={() => setFormOpen(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva solicitud
            </Button>
          <ContextualHelp modulo="access" />
          </>
        }
      />

      {/* ---- KPIs ---- */}
      <section aria-label="Resumen de solicitudes de acceso" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard title="Pendientes" value={kpis.pendientes} icon={Hourglass} tone="warning" loading={list.isLoading} hint="En espera de aprobación" />
        <KpiCard title="Aprobadas" value={kpis.aprobadas} icon={BadgeCheck} tone="info" loading={list.isLoading} hint="Pendientes de implementar" />
        <KpiCard title="Implementadas" value={kpis.implementadas} icon={ShieldCheck} tone="success" loading={list.isLoading} hint="Accesos aplicados" />
        <KpiCard title="Rechazadas" value={kpis.rechazadas} icon={Ban} tone="danger" loading={list.isLoading} hint="No procedieron" />
      </section>

      {/* ---- Filtros ---- */}
      <FilterBar
        q={qInput}
        onQ={setQInput}
        filters={[
          { key: "status", value: status, onChange: setStatus, options: accessStatusOptions, placeholder: "Estado" },
          { key: "type", value: type, onChange: setType, options: accessTypeOptions, placeholder: "Tipo" },
        ]}
      />

      {/* ---- Tabla ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="Error al cargar las solicitudes"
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
          icon={<KeyRound className="h-8 w-8" aria-hidden="true" />}
          title={hasActiveFilters ? "Sin resultados" : "Aún no hay solicitudes"}
          description={
            hasActiveFilters
              ? "Ninguna solicitud coincide con los filtros aplicados."
              : "Registra la primera solicitud de acceso para comenzar el flujo de aprobación."
          }
          action={
            hasActiveFilters ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQInput(""); setStatus("todos"); setType("todos");
                }}
              >
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={() => setFormOpen(true)}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva solicitud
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
                    <TableHead>Sistema</TableHead>
                    <TableHead className="hidden md:table-cell">Tipo</TableHead>
                    <TableHead>Solicitante</TableHead>
                    <TableHead className="hidden lg:table-cell">Justificación</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="hidden lg:table-cell">Aprobado por</TableHead>
                    <TableHead className="hidden sm:table-cell">Solicitado</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageRows.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="max-w-44">
                        <span className="block truncate font-medium" title={r.systemName}>
                          {r.systemName}
                        </span>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap md:table-cell">
                        {label(ACCESS_TYPES, r.type)}
                      </TableCell>
                      <TableCell className="max-w-40">
                        {r.requester ? (
                          <div className="min-w-0">
                            <span className="block truncate" title={r.requester.name}>{r.requester.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {r.requester.department?.name ?? "Sin departamento"}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Sin solicitante</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden max-w-52 lg:table-cell">
                        <span className="block truncate text-muted-foreground" title={r.justification ?? ""}>
                          {r.justification ?? "—"}
                        </span>
                      </TableCell>
                      <TableCell>
                        <StatusBadge dict={ACCESS_STATUS} value={r.status} colorMap={genericStatusBadge} />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {r.approvedBy ? (
                          <span className="block truncate" title={r.approvedBy.name}>{r.approvedBy.name}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap sm:table-cell">
                        {fmtDate(r.createdAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              aria-label={`Acciones de ${r.systemName}`}
                            >
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {r.status === "pendiente" && (
                              <>
                                <DropdownMenuItem onClick={() => approve(r)} disabled={approveMut.isPending}>
                                  <Check aria-hidden="true" /> Aprobar
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => reject(r)} disabled={rejectMut.isPending}>
                                  <X aria-hidden="true" /> Rechazar
                                </DropdownMenuItem>
                              </>
                            )}
                            {r.status === "aprobada" && (
                              <DropdownMenuItem onClick={() => implement(r)} disabled={implementMut.isPending}>
                                <CheckCheck aria-hidden="true" /> Marcar implementada
                              </DropdownMenuItem>
                            )}
                            {(r.status === "implementada" || r.status === "rechazada") && (
                              <DropdownMenuItem onClick={() => setJustificationTarget(r)}>
                                <Pencil aria-hidden="true" /> Editar justificación
                              </DropdownMenuItem>
                            )}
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
              Mostrando {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de {total} solicitudes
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

      {/* ---- Formulario nueva solicitud ---- */}
      <NewAccessRequestDialog open={formOpen} onOpenChange={setFormOpen} />

      {/* ---- Edición de justificación (solicitudes cerradas) ---- */}
      <JustificationDialog
        target={justificationTarget}
        onOpenChange={(o) => !o && setJustificationTarget(null)}
      />
    </>
  );
}

// ==================== Nueva solicitud (Dialog) ====================

interface AccessFormState {
  systemPreset: string;
  systemCustom: string;
  type: string;
  requesterId: string;
  justification: string;
}

const emptyAccessForm: AccessFormState = {
  systemPreset: "SAP Business One",
  systemCustom: "",
  type: "alta",
  requesterId: NONE,
  justification: "",
};

interface AccessFormBody {
  type: string;
  systemName: string;
  justification: string | null;
  requesterId: string | null;
}

function NewAccessRequestDialog({
  open, onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [form, setForm] = useState<AccessFormState>(emptyAccessForm);
  const usersQ = useList<ListResponse<User>>(["users"], "/api/users");

  const createMut = useCreate<AccessFormBody, AccessRequest>("/api/access-requests", ["access-requests"], {
    onSuccessMessage: "Solicitud de acceso creada",
    onDone: () => onOpenChange(false),
  });

  // Reinicio del formulario al abrir/cerrar — ajuste controlado durante render
  const resetKey = open ? "open" : "closed";
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(emptyAccessForm);
  }

  const set = <K extends keyof AccessFormState>(key: K, value: AccessFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const isOtherSystem = form.systemPreset === OTHER;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const systemName = isOtherSystem ? form.systemCustom.trim() : form.systemPreset;
    if (systemName.length < 2) return; // cubierto por el required del input
    createMut.mutate({
      type: form.type,
      systemName,
      justification: form.justification.trim() || null,
      requesterId: form.requesterId === NONE ? null : form.requesterId,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nueva solicitud de acceso</DialogTitle>
          <DialogDescription>
            La solicitud se registra como pendiente y entra al flujo de aprobación.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="acc-system">Sistema *</Label>
            <Select value={form.systemPreset} onValueChange={(v) => set("systemPreset", v)} required>
              <SelectTrigger id="acc-system" aria-label="Sistema de destino">
                <SelectValue placeholder="Selecciona un sistema" />
              </SelectTrigger>
              <SelectContent>
                {SYSTEM_PRESETS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="acc-type">Tipo *</Label>
            <Select value={form.type} onValueChange={(v) => set("type", v)} required>
              <SelectTrigger id="acc-type" aria-label="Tipo de solicitud">
                <SelectValue placeholder="Selecciona un tipo" />
              </SelectTrigger>
              <SelectContent>
                {accessTypeOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {isOtherSystem && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="acc-system-custom">Nombre del sistema *</Label>
              <Input
                id="acc-system-custom"
                value={form.systemCustom}
                minLength={2}
                maxLength={120}
                required
                onChange={(e) => set("systemCustom", e.target.value)}
                placeholder="Ej. Salesforce, Jira, control biométrico de planta…"
              />
            </div>
          )}

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="acc-requester">Solicitante</Label>
            <Select
              value={form.requesterId}
              onValueChange={(v) => set("requesterId", v)}
              disabled={usersQ.isLoading}
            >
              <SelectTrigger id="acc-requester" aria-label="Usuario solicitante">
                <SelectValue placeholder="Selecciona un solicitante" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value={NONE}>Sin solicitante</SelectItem>
                {(usersQ.data?.data ?? []).map((u) => (
                  <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="acc-justification">Justificación</Label>
            <Textarea
              id="acc-justification"
              rows={3}
              maxLength={2000}
              value={form.justification}
              onChange={(e) => set("justification", e.target.value)}
              placeholder="Motivo del acceso, módulo o permisos requeridos…"
            />
          </div>

          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={createMut.isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={createMut.isPending}>
              {createMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Crear solicitud
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Editar justificación (Dialog) ====================

function JustificationDialog({
  target, onOpenChange,
}: {
  target: AccessRequest | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [text, setText] = useState("");

  const updateMut = useUpdate<{ justification: string | null }, AccessRequest>(
    "/api/access-requests",
    ["access-requests"],
    { onSuccessMessage: "Justificación actualizada", onDone: () => onOpenChange(false) }
  );

  // Precarga al abrir — reinicio controlado durante render
  const resetKey = target?.id ?? "cerrado";
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setText(target?.justification ?? "");
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!target) return;
    updateMut.mutate({ id: target.id, justification: text.trim() || null });
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Editar justificación</DialogTitle>
          <DialogDescription>
            {target ? `${label(ACCESS_TYPES, target.type)} · ${target.systemName}` : ""}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="acc-just-edit">Justificación</Label>
            <Textarea
              id="acc-just-edit"
              rows={4}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Motivo de la solicitud…"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={updateMut.isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={updateMut.isPending}>
              {updateMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
