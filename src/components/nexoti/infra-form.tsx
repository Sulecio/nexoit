"use client";
// Nexo TI — formulario de creación/edición de elementos de infraestructura (Dialog)
import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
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
import {
  INFRA_KINDS, criticalityOptions, environmentOptions, infraKindOptions,
  infraStatusOptions, label,
} from "@/lib/nexoti/constants";
import { apiGet } from "@/lib/nexoti/api";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import type { InfraItem, ListResponse, Site, Supplier, User } from "@/lib/nexoti/types";

const NONE = "none";

interface InfraFormState {
  name: string;
  kind: string;
  environment: string;
  criticality: string;
  status: string;
  host: string;
  ipAddress: string;
  provider: string;
  version: string;
  responsibleUserId: string;
  supplierId: string;
  siteId: string;
  parentId: string;
  certificateExpiresAt: string;
  lastBackupAt: string;
  recoveryProcedure: string;
  notes: string;
}

const emptyForm: InfraFormState = {
  name: "",
  kind: "servidor",
  environment: "produccion",
  criticality: "media",
  status: "operativo",
  host: "",
  ipAddress: "",
  provider: "",
  version: "",
  responsibleUserId: NONE,
  supplierId: NONE,
  siteId: NONE,
  parentId: NONE,
  certificateExpiresAt: "",
  lastBackupAt: "",
  recoveryProcedure: "",
  notes: "",
};

interface InfraFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Elemento a editar; si es null, el formulario crea uno nuevo */
  item?: InfraItem | null;
}

interface InfraFormBody {
  name: string;
  kind: string;
  environment: string;
  criticality: string;
  status: string;
  host: string | null;
  ipAddress: string | null;
  provider: string | null;
  version: string | null;
  responsibleUserId: string | null;
  supplierId: string | null;
  siteId: string | null;
  parentId: string | null;
  certificateExpiresAt: string | null;
  lastBackupAt: string | null;
  recoveryProcedure: string | null;
  notes: string | null;
}

/** Mapea un elemento existente al estado del formulario */
function formFromItem(item: InfraItem): InfraFormState {
  return {
    name: item.name,
    kind: item.kind,
    environment: item.environment,
    criticality: item.criticality,
    status: item.status,
    host: item.host ?? "",
    ipAddress: item.ipAddress ?? "",
    provider: item.provider ?? "",
    version: item.version ?? "",
    responsibleUserId: item.responsibleUserId ?? NONE,
    supplierId: item.supplierId ?? NONE,
    siteId: item.siteId ?? NONE,
    parentId: item.parentId ?? NONE,
    certificateExpiresAt: item.certificateExpiresAt ? item.certificateExpiresAt.slice(0, 10) : "",
    lastBackupAt: item.lastBackupAt ? item.lastBackupAt.slice(0, 10) : "",
    recoveryProcedure: item.recoveryProcedure ?? "",
    notes: item.notes ?? "",
  };
}

export function InfraForm({ open, onOpenChange, item }: InfraFormProps) {
  const editing = Boolean(item);
  const [form, setForm] = useState<InfraFormState>(emptyForm);

  const usersQ = useList<ListResponse<User>>(["users"], "/api/users");
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const infraQ = useList<ListResponse<InfraItem>>(["infrastructure"], "/api/infrastructure");

  // /api/suppliers puede no existir aún (otro módulo) → carga silenciosa, lista vacía si falla
  const suppliersQ = useQuery({
    queryKey: ["suppliers"],
    queryFn: async (): Promise<ListResponse<Supplier>> => {
      try {
        return await apiGet<ListResponse<Supplier>>("/api/suppliers");
      } catch {
        return { data: [], total: 0 };
      }
    },
  });

  const createMut = useCreate<InfraFormBody, InfraItem>("/api/infrastructure", ["infrastructure"], {
    onSuccessMessage: "Elemento de infraestructura creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<InfraFormBody, InfraItem>("/api/infrastructure", ["infrastructure"], {
    onSuccessMessage: "Elemento de infraestructura actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${open ? "open" : "closed"}:${item?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && item ? formFromItem(item) : emptyForm);
  }

  // Opciones de dependencia: todo excepto el propio elemento y sus hijos directos
  const parentOptions = useMemo(() => {
    const childIds = new Set((item?.children ?? []).map((c) => c.id));
    return (infraQ.data?.data ?? [])
      .filter((i) => i.id !== item?.id && !childIds.has(i.id))
      .map((i) => ({ value: i.id, label: `${i.name} (${label(INFRA_KINDS, i.kind)})` }));
  }, [infraQ.data, item]);

  const set = <K extends keyof InfraFormState>(key: K, value: InfraFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body: InfraFormBody = {
      name: form.name.trim(),
      kind: form.kind,
      environment: form.environment,
      criticality: form.criticality,
      status: form.status,
      host: form.host.trim() || null,
      ipAddress: form.ipAddress.trim() || null,
      provider: form.provider.trim() || null,
      version: form.version.trim() || null,
      responsibleUserId: form.responsibleUserId === NONE ? null : form.responsibleUserId,
      supplierId: form.supplierId === NONE ? null : form.supplierId,
      siteId: form.siteId === NONE ? null : form.siteId,
      parentId: form.parentId === NONE ? null : form.parentId,
      certificateExpiresAt: form.certificateExpiresAt || null,
      lastBackupAt: form.lastBackupAt || null,
      recoveryProcedure: form.recoveryProcedure.trim() || null,
      notes: form.notes.trim() || null,
    };

    if (editing && item) {
      updateMut.mutate({ id: item.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const catalogsLoading = usersQ.isLoading || sitesQ.isLoading || infraQ.isLoading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {editing ? `Editar: ${item?.name ?? ""}` : "Nuevo elemento de infraestructura"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos del elemento, su criticidad y sus dependencias."
              : "Registra servidores, servicios, redes, certificados y sus dependencias."}
          </DialogDescription>
        </DialogHeader>

        {catalogsLoading ? (
          <div className="space-y-3 py-2" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
            <p className="text-xs text-muted-foreground">Cargando catálogos…</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="infra-name">Nombre *</Label>
              <Input id="infra-name" value={form.name} maxLength={120} required
                onChange={(e) => set("name", e.target.value)}
                placeholder="SRV-APP-01, SAP Business One, Certificado SSL…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-kind">Tipo *</Label>
              <Select value={form.kind} onValueChange={(v) => set("kind", v)} required>
                <SelectTrigger id="infra-kind" aria-label="Tipo de elemento">
                  <SelectValue placeholder="Selecciona un tipo" />
                </SelectTrigger>
                <SelectContent>
                  {infraKindOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-environment">Entorno</Label>
              <Select value={form.environment} onValueChange={(v) => set("environment", v)}>
                <SelectTrigger id="infra-environment" aria-label="Entorno">
                  <SelectValue placeholder="Selecciona un entorno" />
                </SelectTrigger>
                <SelectContent>
                  {environmentOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-criticality">Criticidad</Label>
              <Select value={form.criticality} onValueChange={(v) => set("criticality", v)}>
                <SelectTrigger id="infra-criticality" aria-label="Criticidad">
                  <SelectValue placeholder="Selecciona una criticidad" />
                </SelectTrigger>
                <SelectContent>
                  {criticalityOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-status">Estado</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="infra-status" aria-label="Estado operativo">
                  <SelectValue placeholder="Selecciona un estado" />
                </SelectTrigger>
                <SelectContent>
                  {infraStatusOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-host">Host / FQDN</Label>
              <Input id="infra-host" value={form.host} maxLength={120}
                onChange={(e) => set("host", e.target.value)}
                placeholder="srv-app-01.empresa.local" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-ip">Dirección IP</Label>
              <Input id="infra-ip" value={form.ipAddress} maxLength={60}
                onChange={(e) => set("ipAddress", e.target.value)}
                placeholder="10.0.1.10" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-provider">Proveedor / Marca</Label>
              <Input id="infra-provider" value={form.provider} maxLength={120}
                onChange={(e) => set("provider", e.target.value)}
                placeholder="Dell, Microsoft, Cloudflare…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-version">Versión</Label>
              <Input id="infra-version" value={form.version} maxLength={80}
                onChange={(e) => set("version", e.target.value)}
                placeholder="Windows Server 2022, 10.0 PL28…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-responsible">Responsable</Label>
              <Select value={form.responsibleUserId} onValueChange={(v) => set("responsibleUserId", v)}>
                <SelectTrigger id="infra-responsible" aria-label="Usuario responsable">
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
              <Label htmlFor="infra-supplier">Proveedor comercial</Label>
              <Select value={form.supplierId} onValueChange={(v) => set("supplierId", v)}>
                <SelectTrigger id="infra-supplier" aria-label="Proveedor comercial">
                  <SelectValue placeholder="Selecciona un proveedor" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin proveedor</SelectItem>
                  {(suppliersQ.data?.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-site">Sede</Label>
              <Select value={form.siteId} onValueChange={(v) => set("siteId", v)}>
                <SelectTrigger id="infra-site" aria-label="Sede del elemento">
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
              <Label htmlFor="infra-parent">Depende de</Label>
              <Select value={form.parentId} onValueChange={(v) => set("parentId", v)}>
                <SelectTrigger id="infra-parent" aria-label="Elemento del que depende">
                  <SelectValue placeholder="Sin dependencia" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin dependencia</SelectItem>
                  {parentOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-cert">Certificado expira</Label>
              <Input id="infra-cert" type="date" value={form.certificateExpiresAt}
                onChange={(e) => set("certificateExpiresAt", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="infra-backup">Último respaldo</Label>
              <Input id="infra-backup" type="date" value={form.lastBackupAt}
                onChange={(e) => set("lastBackupAt", e.target.value)} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="infra-recovery">Procedimiento de recuperación</Label>
              <Textarea id="infra-recovery" value={form.recoveryProcedure} rows={3} maxLength={4000}
                onChange={(e) => set("recoveryProcedure", e.target.value)}
                placeholder="Pasos para restaurar el servicio en caso de falla…" />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="infra-notes">Notas</Label>
              <Textarea id="infra-notes" value={form.notes} rows={3} maxLength={2000}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Observaciones, configuración relevante, contacto de soporte…" />
            </div>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear elemento"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
