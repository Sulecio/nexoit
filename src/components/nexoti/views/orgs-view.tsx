"use client";
// Nexo TI — Organizaciones (estilo osTicket orgs: cuentas cliente con usuarios y tickets)
// (v4.1.1, RF-76) Datos normalizados: identificación tributaria con etiqueta
// dinámica según país (NIT/CIF/RFC…), contacto y direcciones multivaluadas (4FN).
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Building2, Globe, Loader2, Mail, MapPin, Pencil, Phone, Plus, Search, Trash2, UserRound,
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
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, PageHeader } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  ORG_COUNTRIES, TICKET_STATUS, USER_ROLES, countryName, taxIdLabel, ticketStatusBadge,
} from "@/lib/nexoti/constants";
import { apiDelete, fmtDateTime, fmtMoney, initials } from "@/lib/nexoti/api";
import { useList, useUpdate } from "@/lib/nexoti/hooks";
import { cn } from "@/lib/utils";
import type { ListResponse, Organization } from "@/lib/nexoti/types";

/**
 * (v5.0.1, RS-23) Guarda de render anti-XSS: el «Sitio web» solo se
 * convierte en enlace cuando es una URL http(s) absoluta — el mismo patrón
 * que help-view.tsx («t.verMas.startsWith("http")»). React NO sanea el href
 * de un <a>, y el dato puede ser legacy (anterior a la validación de escritura
 * de org-schema.ts) con javascript:/data:. Los que no pasan la guarda se
 * muestran como texto plano, sin enlace.
 */
function safeWebsiteHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

// ==================== Vista principal ====================

export function OrgsView() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Organization | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Organization | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const listQ = useList<ListResponse<Organization>>(["organizations"], "/api/organizations", { q });
  const orgs = useMemo(() => listQ.data?.data ?? [], [listQ.data]);

  const qc = useQueryClient();
  const toggleActive = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      fetch(`/api/organizations/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "No se pudo actualizar");
      }),
    onSuccess: (_d, vars) => {
      toast.success(vars.active ? "Organización activada" : "Organización desactivada");
      qc.invalidateQueries({ queryKey: ["organizations"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const removeOrg = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiDelete<{ deleted: boolean; deactivated?: boolean; reason?: string }>(`/api/organizations/${id}`);
      return res;
    },
    onSuccess: (res) => {
      if (res.deactivated) {
        toast.warning("Organización desactivada", { description: res.reason });
      } else {
        toast.success("Organización eliminada");
      }
      setDeleteTarget(null);
      qc.invalidateQueries({ queryKey: ["organizations"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader
        title="Organizaciones"
        description="Empresas y cuentas cliente: usuarios asociados y tickets de la organización."
        actions={
            <>
            <Button onClick={() => { setEditing(null); setFormOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nueva organización
            </Button>
            <ContextualHelp modulo="orgs" />
            </>
        }
      />

      <div className="relative max-w-md">
        <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={qInput} onChange={(e) => setQInput(e.target.value)}
          placeholder="Buscar por nombre, cuenta o identificación…" className="pl-8" aria-label="Buscar organizaciones"
        />
      </div>

      {listQ.isLoading ? (
        <div className="space-y-2" aria-busy="true">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-14 w-full rounded-xl" />)}
        </div>
      ) : listQ.isError ? (
        <EmptyState
          icon={<Building2 aria-hidden="true" />}
          title="No se pudieron cargar las organizaciones"
          description={listQ.error instanceof Error ? listQ.error.message : "Error desconocido"}
        />
      ) : orgs.length === 0 ? (
        <EmptyState
          icon={<Building2 aria-hidden="true" />}
          title={q ? "Sin resultados" : "Aún no hay organizaciones"}
          description={
            q
              ? "Ninguna organización coincide con la búsqueda."
              : "Crea la primera organización para agrupar usuarios y tickets de empresas cliente."
          }
          action={
            <Button variant="outline" size="sm" onClick={() => { setEditing(null); setFormOpen(true); }}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nueva organización
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Organización</TableHead>
                <TableHead className="hidden sm:table-cell">Cuenta</TableHead>
                <TableHead className="hidden lg:table-cell">Identificación</TableHead>
                <TableHead className="text-center">Usuarios</TableHead>
                <TableHead className="hidden text-center md:table-cell">Tickets</TableHead>
                <TableHead className="text-center">Activa</TableHead>
                <TableHead className="w-28 text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orgs.map((o) => (
                <TableRow key={o.id} className={cn(!o.active && "opacity-60")}>
                  <TableCell className="max-w-64">
                    <button
                      className="text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                      onClick={() => setDetailId(o.id)}
                    >
                      <span className="line-clamp-1">{o.name}</span>
                    </button>
                    {o.notes && (
                      <p className="line-clamp-1 text-xs text-muted-foreground">{o.notes}</p>
                    )}
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {o.account ? (
                      <Badge variant="outline" className="font-mono text-xs">{o.account}</Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {o.taxId ? (
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-medium">{o.taxId}</span>
                        <p className="text-[11px] leading-tight text-muted-foreground">
                          {taxIdLabel(o.country)}{o.country ? ` · ${countryName(o.country)}` : ""}
                        </p>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                    {(o.addresses?.length ?? 0) > 0 && (
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MapPin className="size-3 shrink-0" aria-hidden="true" />
                        {o.addresses?.length} dirección{(o.addresses?.length ?? 0) === 1 ? "" : "es"}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="text-center tabular-nums">{o._count?.users ?? 0}</TableCell>
                  <TableCell className="hidden text-center tabular-nums md:table-cell">{o._count?.tickets ?? 0}</TableCell>
                  <TableCell className="text-center">
                    <Switch
                      checked={o.active}
                      onCheckedChange={(active) => toggleActive.mutate({ id: o.id, active })}
                      disabled={toggleActive.isPending}
                      aria-label={o.active ? `Desactivar ${o.name}` : `Activar ${o.name}`}
                    />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-0.5">
                      <Button variant="ghost" size="icon" className="size-8" onClick={() => setDetailId(o.id)} aria-label={`Ver detalle de ${o.name}`}>
                        <UserRound className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8" onClick={() => { setEditing(o); setFormOpen(true); }} aria-label={`Editar ${o.name}`}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8 text-muted-foreground hover:text-nx-danger" onClick={() => setDeleteTarget(o)} aria-label={`Eliminar ${o.name}`}>
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Detalle */}
      <OrgDetailSheet orgId={detailId} onClose={() => setDetailId(null)} />

      {/* Alta / edición */}
      <OrgFormDialog open={formOpen} onOpenChange={setFormOpen} org={editing} />

      {/* Confirmar eliminación */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la organización?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará «{deleteTarget?.name}»
              {(deleteTarget?._count?.users ?? 0) > 0 || (deleteTarget?._count?.tickets ?? 0) > 0
                ? ". Como tiene usuarios o tickets asociados, se desactivará para preservar el historial."
                : ". Esta acción no se puede deshacer."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-nx-danger text-white hover:bg-nx-danger/90"
              onClick={(e) => { e.preventDefault(); if (deleteTarget) removeOrg.mutate(deleteTarget.id); }}
            >
              {removeOrg.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

// ==================== Detalle (Sheet lateral) ====================

function OrgDetailSheet({ orgId, onClose }: { orgId: string | null; onClose: () => void }) {
  const detailQ = useQuery({
    queryKey: ["organization-detail", orgId],
    queryFn: async () => {
      const res = await fetch(`/api/organizations/${orgId}`);
      if (!res.ok) throw new Error("No se pudo cargar la organización");
      return (await res.json()) as Organization;
    },
    enabled: !!orgId,
  });
  const detail = detailQ.data;
  // El detalle incluye `active` por usuario (extiende el tipo mínimo de Organization["users"])
  const users = (detail?.users ?? []) as {
    id: string; name: string; email: string; role: string;
    position?: string | null; active?: boolean;
  }[];
  const tickets = detail?.tickets ?? [];

  return (
    <Sheet open={!!orgId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 overflow-y-auto p-0 sm:max-w-md">
        {detailQ.isLoading ? (
          <div className="space-y-3 p-6" aria-busy="true">
            <SheetHeader className="sr-only p-0">
              <SheetTitle>Cargando organización</SheetTitle>
              <SheetDescription>Cargando el detalle de la organización</SheetDescription>
            </SheetHeader>
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-32 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        ) : detailQ.isError || !detail ? (
          <div className="p-6">
            <SheetHeader className="sr-only p-0">
              <SheetTitle>Detalle de organización no disponible</SheetTitle>
              <SheetDescription>No se pudo cargar la organización</SheetDescription>
            </SheetHeader>
            <EmptyState
              icon={<Building2 aria-hidden="true" />}
              title="No se pudo cargar la organización"
              description={detailQ.error instanceof Error ? detailQ.error.message : "Error desconocido"}
            />
          </div>
        ) : (
          <>
            <SheetHeader className="border-b p-4">
              <div className="flex items-center gap-2 pr-6">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary">
                  {initials(detail.name)}
                </span>
                <div className="min-w-0">
                  <SheetTitle className="text-left text-base leading-tight">{detail.name}</SheetTitle>
                  <SheetDescription className="flex items-center gap-2 text-xs">
                    {detail.account && <span className="font-mono">{detail.account}</span>}
                    <StatusBadge
                      dict={{ activa: "Activa", inactiva: "Inactiva" }}
                      value={detail.active ? "activa" : "inactiva"}
                      colorMap={{}}
                    />
                  </SheetDescription>
                </div>
              </div>
              {detail.notes && <p className="text-left text-sm text-muted-foreground">{detail.notes}</p>}
            </SheetHeader>

            <div className="flex-1 space-y-5 p-4">
              {/* Información de la organización (v4.1.1, RF-76) */}
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Información
                </h4>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-lg border bg-card p-3 text-xs sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{taxIdLabel(detail.country)}</dt>
                    <dd className="font-mono font-medium">{detail.taxId ?? "—"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">País</dt>
                    <dd className="font-medium">{detail.country ? countryName(detail.country) : "—"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="flex items-center gap-1 text-muted-foreground"><Phone className="size-3" aria-hidden="true" /> Teléfono</dt>
                    <dd className="font-medium">{detail.phone ?? "—"}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="flex items-center gap-1 text-muted-foreground"><Mail className="size-3" aria-hidden="true" /> Correo</dt>
                    <dd className="truncate font-medium">{detail.email ?? "—"}</dd>
                  </div>
                  <div className="min-w-0 sm:col-span-2">
                    <dt className="flex items-center gap-1 text-muted-foreground"><Globe className="size-3" aria-hidden="true" /> Sitio web</dt>
                    <dd className="truncate font-medium">
                      {detail.website ? (
                        safeWebsiteHref(detail.website) ? (
                          <a
                            href={safeWebsiteHref(detail.website) as string}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary underline-offset-4 hover:underline dark:text-[var(--nx-accent)]"
                          >
                            {detail.website.replace(/^https?:\/\//, "")}
                          </a>
                        ) : (
                          // (RS-23) valor no http(s) —p. ej. javascript: legacy—:
                          // se muestra como texto plano, NUNCA como enlace.
                          <span className="text-muted-foreground">{detail.website}</span>
                        )
                      ) : ("—")}
                    </dd>
                  </div>
                  {/* v4.9 (RF-176): tope mensual de consumo de API */}
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">Presupuesto API (mensual)</dt>
                    <dd className="font-medium tabular-nums">
                      {detail.presupuestoMensual != null ? fmtMoney(detail.presupuestoMensual) : "—"}
                    </dd>
                  </div>
                </dl>
              </section>

              {/* Direcciones (4FN: multivaluadas) */}
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Direcciones ({detail.addresses?.length ?? 0})
                </h4>
                {(detail.addresses?.length ?? 0) === 0 ? (
                  <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                    Sin direcciones registradas. Edita la organización para agregar matriz, fiscal o sucursales.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {detail.addresses?.map((a) => (
                      <li key={a.id} className="rounded-lg border bg-card p-2.5">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="gap-1 text-[11px]">
                            <MapPin className="size-3" aria-hidden="true" />
                            {a.label}
                          </Badge>
                          {a.isDefault && (
                            <Badge className="bg-nx-success/15 text-nx-success border-nx-success/30 hover:bg-nx-success/15">Principal</Badge>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed">
                          {a.line1}{a.line2 ? `, ${a.line2}` : ""}
                          <br />
                          {[a.city, a.state, a.postalCode].filter(Boolean).join(", ")}
                          {a.country ? ` · ${countryName(a.country)}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Usuarios */}
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Usuarios ({users.length})
                </h4>
                {users.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                    Esta organización no tiene usuarios asignados. Asigna la organización desde el perfil de cada usuario.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {users.map((u) => (
                      <li key={u.id} className="flex items-center gap-2.5 rounded-lg border bg-card p-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-bold">
                          {initials(u.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">
                            {u.name}
                            {!u.active && <span className="ml-1 text-xs text-muted-foreground">(inactivo)</span>}
                          </p>
                          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                            <Mail className="h-3 w-3 shrink-0" aria-hidden="true" />
                            {u.email}
                            {u.position ? ` · ${u.position}` : ""}
                          </p>
                        </div>
                        <Badge variant="secondary" className="shrink-0 text-[11px]">
                          {USER_ROLES[u.role as keyof typeof USER_ROLES] ?? u.role}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Tickets */}
              <section>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Tickets ({tickets.length})
                </h4>
                {tickets.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                    Sin tickets registrados para esta organización.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {tickets.map((t) => (
                      <li key={t.id} className="rounded-lg border bg-card p-2">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="font-mono text-[11px]">{t.code}</Badge>
                          <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
                          <span className="ml-auto text-[11px] text-muted-foreground">{fmtDateTime(t.createdAt)}</span>
                        </div>
                        <p className="mt-1 line-clamp-1 text-sm">{t.title}</p>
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

// ==================== Formulario de organización ====================

function OrgFormDialog({ open, onOpenChange, org }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  org: Organization | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="px-6 pt-6">
          <DialogTitle>{org ? "Editar organización" : "Nueva organización"}</DialogTitle>
          <DialogDescription>
            Datos normalizados de la cuenta: identificación tributaria según país, contacto y direcciones.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {open && <OrgFormFields key={org?.id ?? "nueva"} org={org} onDone={() => onOpenChange(false)} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Borrador de dirección en el formulario (todas las casillas como string plano). */
type AddressDraft = {
  label: string; line1: string; line2: string;
  city: string; state: string; postalCode: string; country: string; isDefault: boolean;
};

const emptyAddress = (): AddressDraft => ({
  label: "", line1: "", line2: "", city: "", state: "", postalCode: "", country: "", isDefault: false,
});

function OrgFormFields({ org, onDone }: { org: Organization | null; onDone: () => void }) {
  const [name, setName] = useState(org?.name ?? "");
  const [account, setAccount] = useState(org?.account ?? "");
  const [country, setCountry] = useState(org?.country ?? "GT");
  const [taxId, setTaxId] = useState(org?.taxId ?? "");
  const [phone, setPhone] = useState(org?.phone ?? "");
  const [email, setEmail] = useState(org?.email ?? "");
  const [website, setWebsite] = useState(org?.website ?? "");
  const [notes, setNotes] = useState(org?.notes ?? "");
  const [active, setActive] = useState(org?.active ?? true);
  // v4.9 (RF-176): presupuesto mensual de consumo de API (cadena; vacío = null)
  const [presupuesto, setPresupuesto] = useState(
    org?.presupuestoMensual !== null && org?.presupuestoMensual !== undefined
      ? String(org.presupuestoMensual)
      : ""
  );
  const [addresses, setAddresses] = useState<AddressDraft[]>(
    org?.addresses?.length
      ? org.addresses.map((a) => ({
          label: a.label, line1: a.line1, line2: a.line2 ?? "",
          city: a.city ?? "", state: a.state ?? "", postalCode: a.postalCode ?? "",
          country: a.country ?? "", isDefault: a.isDefault,
        }))
      : [emptyAddress()],
  );

  const valid = name.trim().length >= 3;

  // v4.9 (RF-176): el presupuesto es opcional; si se indica debe ser ≥ 0.
  const presupuestoNum = presupuesto.trim() === "" ? null : Number(presupuesto);
  const presupuestoValido =
    presupuestoNum === null || (Number.isFinite(presupuestoNum) && presupuestoNum >= 0);

  const qc = useQueryClient();
  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ["organizations"] });
  };

  /** Construye el payload: filtra filas vacías, exige etiqueta+línea 1 juntas. */
  const buildPayload = () => {
    const rows = addresses
      .map((a) => ({
        label: a.label.trim(), line1: a.line1.trim(), line2: a.line2.trim() || null,
        city: a.city.trim() || null, state: a.state.trim() || null,
        postalCode: a.postalCode.trim() || null,
        country: a.country || null, isDefault: a.isDefault,
      }))
      .filter((a) => a.label !== "" || a.line1 !== "");
    if (rows.some((a) => a.label === "" || a.line1 === "")) {
      toast.error("Direcciones incompletas", {
        description: "Cada dirección necesita al menos etiqueta y primera línea; quita las filas que no uses.",
      });
      return null;
    }
    // Etiqueta por defecto si el usuario dejó filas sin nombre
    rows.forEach((a, i) => { if (a.label === "") a.label = `Dirección ${i + 1}`; });
    // Siempre hay una dirección principal (la primera si nadie marcó ninguna)
    if (rows.length > 0 && !rows.some((a) => a.isDefault)) rows[0]!.isDefault = true;
    return {
      name: name.trim(),
      account: account.trim() || null,
      country: country || null,
      taxId: taxId.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      website: website.trim() || null,
      notes: notes.trim() || null,
      active,
      presupuestoMensual: presupuestoNum,
      addresses: rows,
    };
  };

  const create = useMutation({
    mutationFn: (payload: NonNullable<ReturnType<typeof buildPayload>>) =>
      fetch("/api/organizations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "No se pudo crear");
      }),
    onSuccess: () => {
      toast.success("Organización creada");
      invalidateAll();
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const update = useUpdate<Record<string, unknown>>("/api/organizations", ["organizations"], {
    onSuccessMessage: "Organización actualizada",
    onDone,
  });

  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || !presupuestoValido || pending) return;
    const payload = buildPayload();
    if (!payload) return;
    if (org) {
      update.mutate({ id: org.id, ...payload });
    } else {
      create.mutate(payload);
    }
  };

  const setAddr = (idx: number, patch: Partial<AddressDraft>) =>
    setAddresses((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  const removeAddr = (idx: number) =>
    setAddresses((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  const makeDefault = (idx: number) =>
    setAddresses((prev) => prev.map((a, i) => ({ ...a, isDefault: i === idx })));

  return (
    <form onSubmit={submit} className="grid gap-5 pt-2">
      {/* ---- Identificación ---- */}
      <fieldset className="grid gap-4">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Identificación
        </legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="org-name">Nombre *</Label>
            <Input
              id="org-name" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Distribuidora del Norte, S.A. de C.V." maxLength={120} required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="org-account">Número de cuenta</Label>
            <Input
              id="org-account" value={account} onChange={(e) => setAccount(e.target.value)}
              placeholder="ACC-001" maxLength={40} className="font-mono"
            />
            <p className="text-[11px] text-muted-foreground">Identificador interno de facturación o contrato.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="org-country">País</Label>
            <Select value={country} onValueChange={setCountry}>
              <SelectTrigger id="org-country" className="w-full" aria-label="País de la organización">
                <SelectValue placeholder="Selecciona un país" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {ORG_COUNTRIES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="org-taxid">{taxIdLabel(country)}</Label>
            <Input
              id="org-taxid" value={taxId} onChange={(e) => setTaxId(e.target.value)}
              placeholder={country === "MX" ? "NDN-850315-K7A" : country === "ES" ? "B-87654321" : "891234-5"}
              maxLength={40} className="font-mono"
            />
            <p className="text-[11px] text-muted-foreground">
              Cada país nombra distinto a la identificación tributaria: en {countryName(country) || "este país"} se conoce como{" "}
              <span className="font-medium text-foreground">{taxIdLabel(country)}</span>.
            </p>
          </div>
        </div>
      </fieldset>

      {/* ---- Contacto ---- */}
      <fieldset className="grid gap-4">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Contacto
        </legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="grid gap-2">
            <Label htmlFor="org-phone">Teléfono</Label>
            <Input
              id="org-phone" value={phone} onChange={(e) => setPhone(e.target.value)}
              placeholder="+502 2360 4500" maxLength={40} type="tel"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="org-email">Correo</Label>
            <Input
              id="org-email" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="contacto@empresa.com" maxLength={120} type="email"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="org-website">Sitio web</Label>
            <Input
              id="org-website" value={website} onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://www.empresa.com" maxLength={160} type="url"
            />
          </div>
        </div>
      </fieldset>

      {/* ---- Direcciones (multivaluadas, 4FN) ---- */}
      <fieldset className="grid gap-3">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Direcciones ({addresses.length})
        </legend>
        <div className="space-y-3">
          {addresses.map((a, idx) => (
            <div key={idx} className="rounded-lg border bg-muted/30 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">Dirección {idx + 1}</span>
                <div className="flex items-center gap-1">
                  <Button
                    type="button" variant="ghost" size="sm"
                    className="h-7 gap-1.5 px-2 text-[11px]" onClick={() => makeDefault(idx)}
                    disabled={a.isDefault}
                    aria-label={`Marcar dirección ${idx + 1} como principal`}
                  >
                    <MapPin className="size-3" aria-hidden="true" />
                    {a.isDefault ? "Principal" : "Marcar principal"}
                  </Button>
                  <Button
                    type="button" variant="ghost" size="icon" className="size-7 text-muted-foreground hover:text-nx-danger"
                    onClick={() => removeAddr(idx)} disabled={addresses.length <= 1}
                    aria-label={`Quitar dirección ${idx + 1}`}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={`addr-${idx}-label`} className="text-[11px]">Etiqueta *</Label>
                  <Input
                    id={`addr-${idx}-label`} value={a.label} onChange={(e) => setAddr(idx, { label: e.target.value })}
                    placeholder="Matriz, Fiscal, Sucursal…" maxLength={60}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`addr-${idx}-line1`} className="text-[11px]">Calle y número *</Label>
                  <Input
                    id={`addr-${idx}-line1`} value={a.line1} onChange={(e) => setAddr(idx, { line1: e.target.value })}
                    placeholder="Av. Las Américas 15-70" maxLength={160}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`addr-${idx}-line2`} className="text-[11px]">Zona / interior</Label>
                  <Input
                    id={`addr-${idx}-line2`} value={a.line2} onChange={(e) => setAddr(idx, { line2: e.target.value })}
                    placeholder="Zona 10, Edificio Géminis, Nivel 8" maxLength={160}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`addr-${idx}-city`} className="text-[11px]">Ciudad</Label>
                  <Input
                    id={`addr-${idx}-city`} value={a.city} onChange={(e) => setAddr(idx, { city: e.target.value })}
                    placeholder="Guatemala" maxLength={80}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={`addr-${idx}-state`} className="text-[11px]">Departamento / estado</Label>
                  <Input
                    id={`addr-${idx}-state`} value={a.state} onChange={(e) => setAddr(idx, { state: e.target.value })}
                    placeholder="Guatemala" maxLength={80}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`addr-${idx}-postal`} className="text-[11px]">Código postal</Label>
                    <Input
                      id={`addr-${idx}-postal`} value={a.postalCode} onChange={(e) => setAddr(idx, { postalCode: e.target.value })}
                      placeholder="01010" maxLength={20}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`addr-${idx}-country`} className="text-[11px]">País</Label>
                    <Select value={a.country} onValueChange={(v) => setAddr(idx, { country: v })}>
                      <SelectTrigger id={`addr-${idx}-country`} className="w-full" aria-label={`País de la dirección ${idx + 1}`}>
                        <SelectValue placeholder="—" />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        {ORG_COUNTRIES.map((c) => (
                          <SelectItem key={c.code} value={c.code}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
        <Button
          type="button" variant="outline" size="sm" className="w-full gap-1.5"
          onClick={() => setAddresses((prev) => [...prev, emptyAddress()])}
          disabled={addresses.length >= 10}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Añadir dirección {addresses.length >= 10 ? "(máximo 10)" : ""}
        </Button>
      </fieldset>

      {/* ---- Notas y estado ---- */}
      <fieldset className="grid gap-4">
        <legend className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Notas y estado
        </legend>
        <div className="grid gap-2">
          <Label htmlFor="org-notes">Notas</Label>
          <Textarea
            id="org-notes" value={notes} onChange={(e) => setNotes(e.target.value)}
            placeholder="Matriz del grupo: administración y finanzas…" rows={3} maxLength={1000}
          />
        </div>
        {/* v4.9 (RF-176): tope de consumo mensual de la API para la org. */}
        <div className="grid gap-2">
          <Label htmlFor="org-presupuesto">Presupuesto mensual (API)</Label>
          <Input
            id="org-presupuesto"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            value={presupuesto}
            onChange={(e) => setPresupuesto(e.target.value)}
            placeholder="Sin presupuesto"
            aria-invalid={!presupuestoValido}
          />
          <p className="text-[11px] text-muted-foreground">
            Costo mensual máximo de consumo de API; alertas al 80 % y 100 %.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
          <Switch id="org-active" checked={active} onCheckedChange={setActive} />
          <Label htmlFor="org-active" className="cursor-pointer">
            Organización activa
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              (las inactivas no aparecen en nuevos tickets)
            </span>
          </Label>
        </div>
      </fieldset>

      <DialogFooter className="sticky -bottom-6 -mx-6 border-t bg-background/95 px-6 py-3 backdrop-blur">
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancelar
        </Button>
        <Button type="submit" disabled={!valid || !presupuestoValido || pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {org ? "Guardar cambios" : "Crear organización"}
        </Button>
      </DialogFooter>
    </form>
  );
}
