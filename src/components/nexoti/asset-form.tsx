"use client";
// Nexo TI — formulario de creación/edición de activos (Dialog)
// (v4.0, RF-67) Acceso remoto: herramienta (RustDesk/AnyDesk/Otra) + ID con
//   validación cruzada (ambos o ninguno) y placeholders por herramienta.
// (v4.0, RF-68) Sistemas operativos de selección MÚLTIPLE: chips de familias del
//   catálogo administrable + Select de versiones dependiente por familia.
//   Mantiene compatibilidad con el texto legacy specs.SO cuando no hay selección.
// (v4.0, RF-69) Especificaciones opcionales ampliadas: GPU y monitores.
// (v5.1, RF-200) Combo remoto ampliado (TeamViewer) + etiqueta libre para "otro"
//   + validación SUAVE del ID contra REMOTE_ID_PATTERNS (aviso, nunca bloqueo).
// (v5.1, RF-203) Bóveda opcional: contraseña cifrada AES-256-GCM, solo admin,
//   que se guarda vía PUT /api/assets/[id]/remote-vault DESPUÉS de crear/editar.
// (v5.1, RF-189/191/192) Sección Financiero (proveedor/factura/arrendamiento/
//   depreciación/valor residual) + selector de fase de ciclo de vida.
import { useMemo, useState, type FormEvent } from "react";
import { KeyRound, Loader2, Lock, Monitor, MonitorCheck, Plus, TriangleAlert, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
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
  REMOTE_ID_PATTERNS, assetStatusOptions, assetTypeOptions, label, lifecycleStageOptions,
  remoteToolOptions,
} from "@/lib/nexoti/constants";
import { CurrencySelect } from "@/components/nexoti/currency-select";
import { ImageUploader } from "@/components/nexoti/image-uploader";
import type { AssetRow } from "@/components/nexoti/asset-remote";
import { apiDelete, apiPut, parseSpecs } from "@/lib/nexoti/api";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import { useAuth } from "@/lib/nexoti/use-auth";
import type {
  Asset, Department, ListResponse, OsFamily, OsInstall, Site, Supplier, User,
} from "@/lib/nexoti/types";
import { parseOsInstalls, parseAssetImages } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";

const NONE = "none";
/** Valor del Select de versión cuando el activo no tiene una específica. */
const NO_VERSION = "__noversion__";

interface AssetFormState {
  type: string;
  brand: string;
  model: string;
  serialNumber: string;
  status: string;
  specCpu: string;
  specRam: string;
  specDisk: string;
  specGpu: string;      // (v4.0, RF-69) tarjeta gráfica
  specMonitors: string; // (v4.0, RF-69) monitores
  remoteTool: string;   // "" | rustdesk | anydesk | teamviewer | otro (v4.0 RF-67 · v5.1 RF-200)
  remoteId: string;     // (v4.0, RF-67)
  remoteToolNote: string; // (v5.1, RF-200) etiqueta libre cuando la herramienta es "otro"
  vaultPassword: string;  // (v5.1, RF-203) SOLO local: se envía a /remote-vault, nunca a /api/assets
  osInstalls: OsInstall[]; // (v4.0, RF-68)
  images: string[];        // (v4.1, RF-72) URLs /api/files/<id> de las fotos
  location: string;
  siteId: string;
  departmentId: string;
  assignedToId: string;
  purchaseDate: string;
  purchaseCost: string;
  currency: string;
  warrantyUntil: string;
  notes: string;
  // ---- v5.1 (RF-189/191/192) ----
  lifecycleStage: string;   // fase de negocio (edición directa; la FSM con motivo va en la ficha)
  supplierId: string;       // proveedor de compra
  invoiceRef: string;       // factura
  leaseEnd: string;         // fin de arrendamiento
  depreciationYears: string; // vida útil en años
  residualValue: string;    // valor residual
}

const emptyForm: AssetFormState = {
  type: "computadora",
  brand: "",
  model: "",
  serialNumber: "",
  status: "en_uso",
  specCpu: "",
  specRam: "",
  specDisk: "",
  specGpu: "",
  specMonitors: "",
  remoteTool: "",
  remoteId: "",
  remoteToolNote: "",
  vaultPassword: "",
  osInstalls: [],
  images: [],
  location: "",
  siteId: NONE,
  departmentId: NONE,
  assignedToId: NONE,
  purchaseDate: "",
  purchaseCost: "",
  currency: "GTQ",
  warrantyUntil: "",
  notes: "",
  lifecycleStage: "desplegado",
  supplierId: NONE,
  invoiceRef: "",
  leaseEnd: "",
  depreciationYears: "",
  residualValue: "",
};

interface AssetFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Activo a editar; si es null, el formulario crea uno nuevo */
  asset?: AssetRow | null;
}

interface AssetFormBody {
  type: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  specifications: string | null;
  remoteTool: string | null;
  remoteId: string | null;
  remoteToolNote: string | null; // (v5.1, RF-200)
  osInstalls: string | null;
  images: string | null; // (v4.1, RF-72) JSON [/api/files/<id>…]
  status: string;
  location: string | null;
  notes: string | null;
  purchaseDate: string | null;
  purchaseCost: number | null;
  warrantyUntil: string | null;
  currency: string;
  assignedToId: string | null;
  departmentId: string | null;
  siteId: string | null;
  // ---- v5.1 (RF-189/191/192) ----
  lifecycleStage: string;
  supplierId: string | null;
  invoiceRef: string | null;
  leaseEnd: string | null;
  depreciationYears: number | null;
  residualValue: number | null;
}

/** Mapea un activo existente al estado del formulario */
function formFromAsset(asset: AssetRow): AssetFormState {
  const specs = parseSpecs(asset.specifications) ?? {};
  return {
    type: asset.type,
    brand: asset.brand ?? "",
    model: asset.model ?? "",
    serialNumber: asset.serialNumber ?? "",
    status: asset.status,
    specCpu: specs.CPU ?? "",
    specRam: specs.RAM ?? "",
    specDisk: specs.Disco ?? specs.Discos ?? "",
    specGpu: specs.GPU ?? "",
    specMonitors: specs.Monitores ?? "",
    remoteTool: asset.remoteTool ?? "",
    remoteId: asset.remoteId ?? "",
    remoteToolNote: asset.remoteToolNote ?? "", // (v5.1, RF-200)
    vaultPassword: "",                          // (v5.1, RF-203) nunca se precarga el secreto
    osInstalls: parseOsInstalls(asset.osInstalls),
    images: parseAssetImages(asset.images), // (v4.1, RF-72)
    location: asset.location ?? "",
    siteId: asset.siteId ?? NONE,
    departmentId: asset.departmentId ?? NONE,
    assignedToId: asset.assignedToId ?? NONE,
    purchaseDate: asset.purchaseDate ? asset.purchaseDate.slice(0, 10) : "",
    purchaseCost: asset.purchaseCost !== null && asset.purchaseCost !== undefined ? String(asset.purchaseCost) : "",
    currency: asset.currency,
    warrantyUntil: asset.warrantyUntil ? asset.warrantyUntil.slice(0, 10) : "",
    notes: asset.notes ?? "",
    lifecycleStage: asset.lifecycleStage ?? "desplegado", // (v5.1, RF-191)
    supplierId: asset.supplierId ?? NONE,
    invoiceRef: asset.invoiceRef ?? "",
    leaseEnd: asset.leaseEnd ? asset.leaseEnd.slice(0, 10) : "",
    depreciationYears:
      asset.depreciationYears !== null && asset.depreciationYears !== undefined
        ? String(asset.depreciationYears)
        : "",
    residualValue:
      asset.residualValue !== null && asset.residualValue !== undefined
        ? String(asset.residualValue)
        : "",
  };
}

/** Placeholder del ID remoto según la herramienta elegida. */
function remoteIdPlaceholder(tool: string): string {
  if (tool === "rustdesk") return "p. ej. 1 234 567 890";
  if (tool === "anydesk") return "p. ej. 853 912 046";
  if (tool === "teamviewer") return "p. ej. 123 456 789"; // (v5.1, RF-200)
  return "ID o alias de la herramienta";
}

export function AssetForm({ open, onOpenChange, asset }: AssetFormProps) {
  const editing = Boolean(asset);
  const [form, setForm] = useState<AssetFormState>(emptyForm);
  const [vaultRemove, setVaultRemove] = useState(false); // (v5.1, RF-203) quitar la contraseña almacenada
  const { session } = useAuth();
  const esAdmin = session?.role === "admin" || session?.role === "root"; // (v5.1, RF-203) bóveda solo admin

  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const departmentsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const usersQ = useList<ListResponse<User>>(["users"], "/api/users");
  // (v4.0, RF-68) catálogo de SO administrable — el GET siembra el default si está vacío
  const osCatalogQ = useList<ListResponse<OsFamily>>(["os-catalog"], "/api/os-catalog");
  // (v5.1, RF-192) proveedores para la sección financiera
  const suppliersQ = useList<ListResponse<Supplier>>(["suppliers"], "/api/suppliers");

  /** (v5.1, RF-203) Guarda/quita la contraseña remota cifrada — se llama DESPUÉS
   *  de crear/editar el activo (necesita el id; en creación llega vía onSuccessData). */
  const guardarBoveda = (assetId: string | undefined) => {
    if (!assetId) return;
    if (form.vaultPassword.trim() !== "") {
      apiPut(`/api/assets/${assetId}/remote-vault`, { password: form.vaultPassword })
        .then(() => toast.success("Contraseña remota almacenada (cifrada)"))
        .catch(() => toast.error("No se pudo almacenar la contraseña remota"));
    } else if (vaultRemove) {
      apiDelete(`/api/assets/${assetId}/remote-vault`)
        .then(() => toast.success("Contraseña remota eliminada"))
        .catch(() => toast.error("No se pudo eliminar la contraseña remota"));
    }
  };

  const createMut = useCreate<AssetFormBody, Asset>("/api/assets", ["assets"], {
    onSuccessMessage: "Activo creado correctamente",
    onSuccessData: (a) => guardarBoveda((a as Asset | undefined)?.id),
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<AssetFormBody, Asset>("/api/assets", ["assets"], {
    onSuccessMessage: "Activo actualizado correctamente",
    onSuccessData: () => guardarBoveda(asset?.id),
    onDone: () => onOpenChange(false),
  });

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${open ? "open" : "closed"}:${asset?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && asset ? formFromAsset(asset) : emptyForm);
    setVaultRemove(false); // (v5.1, RF-203) el toggle no sobrevive entre aperturas
  }

  const set = <K extends keyof AssetFormState>(key: K, value: AssetFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const families = osCatalogQ.data?.data ?? [];

  /** Texto legacy de SO (specs.SO) solo informativo mientras no haya selección v4. */
  const legacyOs = useMemo(() => {
    const specs = parseSpecs(asset?.specifications);
    return specs?.SO ?? "";
  }, [asset?.specifications]);

  /** (v4.0, RF-68) alterna una familia de SO en la selección múltiple. */
  const toggleFamily = (fam: OsFamily) => {
    setForm((prev) => {
      const exists = prev.osInstalls.some((o) => o.familyId === fam.id);
      if (exists) {
        return { ...prev, osInstalls: prev.osInstalls.filter((o) => o.familyId !== fam.id) };
      }
      return {
        ...prev,
        osInstalls: [
          ...prev.osInstalls,
          { familyId: fam.id, family: fam.name, versionId: null, version: null },
        ],
      };
    });
  };

  /** (v4.0, RF-68) fija la versión elegida de una familia ya seleccionada. */
  const setVersion = (familyId: string, versionId: string, families: OsFamily[]) => {
    const fam = families.find((f) => f.id === familyId);
    const ver = fam?.versions?.find((v) => v.id === versionId) ?? null;
    setForm((prev) => ({
      ...prev,
      osInstalls: prev.osInstalls.map((o) =>
        o.familyId === familyId
          ? { ...o, versionId: ver?.id ?? null, version: ver?.name ?? null }
          : o
      ),
    }));
  };

  /** (v4.0, RF-67) validación cruzada: herramienta e ID van juntos. */
  const remoteError =
    (form.remoteTool !== "" && form.remoteId.trim() === "") ||
    (form.remoteTool === "" && form.remoteId.trim() !== "")
      ? "Indica la herramienta y su ID (o deja ambos vacíos)"
      : null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (remoteError) {
      toast.error(remoteError);
      return;
    }
    // Especificaciones → JSON (solo claves con valor)
    const specs: Record<string, string> = {};
    if (form.specCpu.trim()) specs.CPU = form.specCpu.trim();
    if (form.specRam.trim()) specs.RAM = form.specRam.trim();
    if (form.specDisk.trim()) specs.Disco = form.specDisk.trim();
    if (form.specGpu.trim()) specs.GPU = form.specGpu.trim();       // (v4.0, RF-69)
    if (form.specMonitors.trim()) specs.Monitores = form.specMonitors.trim(); // (v4.0, RF-69)
    // (v4.0, RF-68) el texto legacy SO solo se conserva si NO hay selección estructurada
    if (form.osInstalls.length === 0 && legacyOs) specs.SO = legacyOs;

    const body: AssetFormBody = {
      type: form.type,
      brand: form.brand.trim() || null,
      model: form.model.trim() || null,
      serialNumber: form.serialNumber.trim() || null,
      specifications: Object.keys(specs).length > 0 ? JSON.stringify(specs) : null,
      remoteTool: form.remoteTool || null,                       // (v4.0, RF-67)
      remoteId: form.remoteId.trim() || null,                    // (v4.0, RF-67)
      remoteToolNote: form.remoteTool === "otro" ? (form.remoteToolNote.trim() || null) : null, // (v5.1, RF-200)
      osInstalls: form.osInstalls.length > 0 ? JSON.stringify(form.osInstalls) : null, // (v4.0, RF-68)
      images: form.images.length > 0 ? JSON.stringify(form.images) : null,              // (v4.1, RF-72)
      status: form.status,
      location: form.location.trim() || null,
      notes: form.notes.trim() || null,
      purchaseDate: form.purchaseDate || null,
      purchaseCost: form.purchaseCost.trim() === "" ? null : Number(form.purchaseCost),
      warrantyUntil: form.warrantyUntil || null,
      currency: form.currency,
      assignedToId: form.assignedToId === NONE ? null : form.assignedToId,
      departmentId: form.departmentId === NONE ? null : form.departmentId,
      siteId: form.siteId === NONE ? null : form.siteId,
      // ---- v5.1 (RF-189/191/192): financiero + ciclo de vida ----
      lifecycleStage: form.lifecycleStage,
      supplierId: form.supplierId === NONE ? null : form.supplierId,
      invoiceRef: form.invoiceRef.trim() || null,
      leaseEnd: form.leaseEnd || null,
      depreciationYears: form.depreciationYears.trim() === "" ? null : Number(form.depreciationYears),
      residualValue: form.residualValue.trim() === "" ? null : Number(form.residualValue),
    };

    if (editing && asset) {
      updateMut.mutate({ id: asset.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const selectsLoading = sitesQ.isLoading || departmentsQ.isLoading || usersQ.isLoading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar activo ${asset?.code ?? ""}` : "Nuevo activo"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos del activo y su asignación."
              : "Registra un nuevo activo tecnológico en el inventario."}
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
            <div className="space-y-1.5">
              <Label htmlFor="asset-type">Tipo *</Label>
              <Select value={form.type} onValueChange={(v) => set("type", v)} required>
                <SelectTrigger id="asset-type" aria-label="Tipo de activo">
                  <SelectValue placeholder="Selecciona un tipo" />
                </SelectTrigger>
                <SelectContent>
                  {assetTypeOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-status">Estado</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="asset-status" aria-label="Estado del activo">
                  <SelectValue placeholder="Selecciona un estado" />
                </SelectTrigger>
                <SelectContent>
                  {assetStatusOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-brand">Marca</Label>
              <Input id="asset-brand" value={form.brand} maxLength={80}
                onChange={(e) => set("brand", e.target.value)} placeholder="Dell, HP, Lenovo…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-model">Modelo</Label>
              <Input id="asset-model" value={form.model} maxLength={80}
                onChange={(e) => set("model", e.target.value)} placeholder="OptiPlex 3080…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-serial">Número de serie</Label>
              <Input id="asset-serial" value={form.serialNumber} maxLength={80}
                onChange={(e) => set("serialNumber", e.target.value)} placeholder="SN-…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-location">Ubicación física</Label>
              <Input id="asset-location" value={form.location} maxLength={120}
                onChange={(e) => set("location", e.target.value)} placeholder="Oficina, rack, planta baja…" />
            </div>

            {/* ---- (v4.0, RF-68) Sistemas operativos: selección múltiple ---- */}
            <fieldset className="sm:col-span-2 space-y-3">
              <legend className="text-sm font-medium">Sistemas operativos</legend>
              <p className="text-xs text-muted-foreground">
                Selecciona una o varias familias (dual-boot, VM, móvil…); cada una con su versión.
                El catálogo se administra en <span className="font-medium">Administración → Sistemas operativos</span>.
              </p>

              {osCatalogQ.isLoading ? (
                <div className="flex flex-wrap gap-2" aria-busy="true">
                  <Skeleton className="h-8 w-24" />
                  <Skeleton className="h-8 w-20" />
                  <Skeleton className="h-8 w-28" />
                </div>
              ) : (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Familias de sistemas operativos">
                  {families.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      El catálogo de SO está vacío. Agrégalo desde Administración.
                    </p>
                  )}
                  {families.map((fam) => {
                    const selected = form.osInstalls.some((o) => o.familyId === fam.id);
                    return (
                      <button
                        key={fam.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleFamily(fam)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "bg-background text-foreground hover:bg-muted"
                        )}
                      >
                        {selected ? <X className="h-3 w-3" aria-hidden="true" /> : <Plus className="h-3 w-3" aria-hidden="true" />}
                        {fam.name}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Versiones dependientes de cada familia seleccionada */}
              {form.osInstalls.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {form.osInstalls.map((inst) => {
                    const fam = families.find((f) => f.id === inst.familyId);
                    const versions = fam?.versions ?? [];
                    return (
                      <div key={inst.familyId} className="space-y-1.5 rounded-lg border bg-muted/20 p-3">
                        <Label htmlFor={`os-ver-${inst.familyId}`} className="text-xs font-semibold uppercase tracking-wide">
                          {inst.family} — versión
                        </Label>
                        {versions.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Sin versiones específicas registradas para {inst.family}.
                          </p>
                        ) : (
                          <Select
                            value={inst.versionId ?? NO_VERSION}
                            onValueChange={(v) => setVersion(inst.familyId, v === NO_VERSION ? "" : v, families)}
                          >
                            <SelectTrigger id={`os-ver-${inst.familyId}`} aria-label={`Versión de ${inst.family}`}>
                              <SelectValue placeholder="Elige la versión" />
                            </SelectTrigger>
                            <SelectContent className="max-h-60">
                              <SelectItem value={NO_VERSION}>Sin versión específica</SelectItem>
                              {versions.map((v) => (
                                <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Texto legacy informativo (specs.SO de activos anteriores a v4) */}
              {legacyOs && form.osInstalls.length === 0 && (
                <p className="rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  SO registrado previamente (texto libre): <span className="font-medium text-foreground">{legacyOs}</span>.
                  Se conservará mientras no selecciones un SO del catálogo.
                </p>
              )}
            </fieldset>

            {/* ---- (v4.0, RF-67) Acceso remoto ---- */}
            <fieldset className="sm:col-span-2 space-y-3">
              <legend className="text-sm font-medium">Acceso remoto</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="asset-remote-tool">Herramienta</Label>
                  <Select value={form.remoteTool || NONE} onValueChange={(v) => set("remoteTool", v === NONE ? "" : v)}>
                    <SelectTrigger id="asset-remote-tool" aria-label="Herramienta de acceso remoto">
                      <SelectValue placeholder="Sin acceso remoto" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Sin acceso remoto</SelectItem>
                      {remoteToolOptions.map((o) => (
                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-remote-id">ID remoto</Label>
                  <Input
                    id="asset-remote-id"
                    value={form.remoteId}
                    maxLength={120}
                    onChange={(e) => set("remoteId", e.target.value)}
                    placeholder={remoteIdPlaceholder(form.remoteTool)}
                    aria-invalid={!!remoteError}
                    aria-describedby={remoteError ? "asset-remote-error" : undefined}
                  />
                </div>
              </div>
              {remoteError && (
                <p id="asset-remote-error" role="alert" className="text-xs text-destructive">
                  {remoteError}
                </p>
              )}
              {/* (v5.1, RF-200) Etiqueta libre cuando la herramienta es "otra" */}
              {form.remoteTool === "otro" && (
                <div className="space-y-1.5">
                  <Label htmlFor="asset-remote-note">¿Cuál herramienta?</Label>
                  <Input id="asset-remote-note" value={form.remoteToolNote} maxLength={80}
                    onChange={(e) => set("remoteToolNote", e.target.value)}
                    placeholder="p. ej. ConnectWise, Splashtop, VNC…" />
                </div>
              )}
              {/* (v5.1, RF-200) Validación SUAVE del ID: aviso amarillo, nunca bloqueo */}
              {form.remoteId.trim() !== "" && REMOTE_ID_PATTERNS[form.remoteTool] &&
                !REMOTE_ID_PATTERNS[form.remoteTool].pattern.test(form.remoteId.trim()) && (
                <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  El formato habitual de {REMOTE_ID_PATTERNS[form.remoteTool] ? (remoteToolOptions.find((o) => o.value === form.remoteTool)?.label ?? "esta herramienta") : ""} es: {REMOTE_ID_PATTERNS[form.remoteTool].hint}. Puedes guardar igualmente si el ID es válido.
                </p>
              )}
              {/* (v5.1, RF-203) Bóveda opcional — solo administradores */}
              {esAdmin && form.remoteTool !== "" && (
                <div className="space-y-1.5">
                  <Label htmlFor="asset-remote-vault" className="flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    Contraseña remota <span className="font-normal text-muted-foreground">(opcional, cifrada)</span>
                  </Label>
                  <Input id="asset-remote-vault" type="password" value={form.vaultPassword} maxLength={128} autoComplete="new-password"
                    onChange={(e) => { set("vaultPassword", e.target.value); if (e.target.value) setVaultRemove(false); }}
                    placeholder={asset?.hasRemotePassword ? "•••••••• (hay una guardada; escribe para reemplazar)" : "Se guarda cifrada; el técnico la confirma al conectar"} />
                  {editing && (asset?.hasRemotePassword ?? false) && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input type="checkbox" checked={vaultRemove} disabled={form.vaultPassword.trim() !== ""}
                        onChange={(e) => setVaultRemove(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
                      Quitar la contraseña almacenada
                    </label>
                  )}
                </div>
              )}
            </fieldset>

            {/* ---- Especificaciones (RF-69: GPU y monitores opcionales) ---- */}
            <fieldset className="sm:col-span-2 space-y-3">
              <legend className="text-sm font-medium">Especificaciones</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="spec-cpu">CPU</Label>
                  <Input id="spec-cpu" value={form.specCpu} maxLength={80}
                    onChange={(e) => set("specCpu", e.target.value)} placeholder="Intel i5-10400" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="spec-ram">RAM</Label>
                  <Input id="spec-ram" value={form.specRam} maxLength={80}
                    onChange={(e) => set("specRam", e.target.value)} placeholder="16 GB" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="spec-disk">Disco</Label>
                  <Input id="spec-disk" value={form.specDisk} maxLength={80}
                    onChange={(e) => set("specDisk", e.target.value)} placeholder="SSD 512 GB" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="spec-gpu" className="flex items-center gap-1.5">
                    <Monitor className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    Tarjeta gráfica <span className="font-normal text-muted-foreground">(opcional)</span>
                  </Label>
                  <Input id="spec-gpu" value={form.specGpu} maxLength={120}
                    onChange={(e) => set("specGpu", e.target.value)}
                    placeholder="NVIDIA RTX 3050 / Intel UHD integrada" />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="spec-monitors" className="flex items-center gap-1.5">
                    <MonitorCheck className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    Monitores <span className="font-normal text-muted-foreground">(opcional)</span>
                  </Label>
                  <Input id="spec-monitors" value={form.specMonitors} maxLength={120}
                    onChange={(e) => set("specMonitors", e.target.value)}
                    placeholder={'2× Dell P2422H 24"' } />
                </div>
              </div>
            </fieldset>

            {/* ---- (v4.1, RF-72) Fotos del activo: evidencia de entrega ---- */}
            <fieldset className="sm:col-span-2 space-y-2">
              <legend className="text-sm font-medium">Fotos del activo</legend>
              <ImageUploader
                value={form.images}
                onChange={(urls) => set("images", urls)}
                max={5}
                disabled={pending}
              />
            </fieldset>

            <div className="space-y-1.5">
              <Label htmlFor="asset-site">Sede</Label>
              <Select value={form.siteId} onValueChange={(v) => set("siteId", v)}>
                <SelectTrigger id="asset-site" aria-label="Sede del activo">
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
              <Label htmlFor="asset-department">Departamento</Label>
              <Select value={form.departmentId} onValueChange={(v) => set("departmentId", v)}>
                <SelectTrigger id="asset-department" aria-label="Departamento del activo">
                  <SelectValue placeholder="Selecciona un departamento" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin departamento</SelectItem>
                  {(departmentsQ.data?.data ?? []).map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="asset-assignee">Asignado a</Label>
              <Select value={form.assignedToId} onValueChange={(v) => set("assignedToId", v)}>
                <SelectTrigger id="asset-assignee" aria-label="Usuario asignado">
                  <SelectValue placeholder="Selecciona un usuario" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin asignar</SelectItem>
                  {(usersQ.data?.data ?? []).map((u) => (
                    <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-purchase-date">Fecha de compra</Label>
              <Input id="asset-purchase-date" type="date" value={form.purchaseDate}
                onChange={(e) => set("purchaseDate", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-warranty">Garantía hasta</Label>
              <Input id="asset-warranty" type="date" value={form.warrantyUntil}
                onChange={(e) => set("warrantyUntil", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-cost">Costo de compra</Label>
              <Input id="asset-cost" type="number" min="0" step="0.01" value={form.purchaseCost}
                onChange={(e) => set("purchaseCost", e.target.value)} placeholder="15000" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="asset-currency">Moneda</Label>
              <CurrencySelect id="asset-currency" value={form.currency} onChange={(v) => set("currency", v)} />
            </div>

            {/* ---- (v5.1, RF-191) Fase del ciclo de vida ---- */}
            <div className="space-y-1.5">
              <Label htmlFor="asset-lifecycle">Fase (ciclo de vida)</Label>
              <Select value={form.lifecycleStage} onValueChange={(v) => set("lifecycleStage", v)}>
                <SelectTrigger id="asset-lifecycle" aria-label="Fase del ciclo de vida">
                  <SelectValue placeholder="Desplegado" />
                </SelectTrigger>
                <SelectContent>
                  {lifecycleStageOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Fase de negocio del activo. Las transiciones con motivo, ticket y costo se registran desde la ficha del activo.
              </p>
            </div>

            {/* ---- (v5.1, RF-189/192) Financiero ---- */}
            <fieldset className="sm:col-span-2 space-y-3">
              <legend className="text-sm font-medium">Financiero</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="asset-supplier">Proveedor de compra</Label>
                  <Select value={form.supplierId} onValueChange={(v) => set("supplierId", v)}>
                    <SelectTrigger id="asset-supplier" aria-label="Proveedor de compra">
                      <SelectValue placeholder="Sin proveedor" />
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
                  <Label htmlFor="asset-invoice">Factura / referencia</Label>
                  <Input id="asset-invoice" value={form.invoiceRef} maxLength={60}
                    onChange={(e) => set("invoiceRef", e.target.value)} placeholder="FAC-2024-0812" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-lease">Arrendamiento hasta</Label>
                  <Input id="asset-lease" type="date" value={form.leaseEnd}
                    onChange={(e) => set("leaseEnd", e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-depreciation">Vida útil (años)</Label>
                  <Input id="asset-depreciation" type="number" min="0" max="50" step="1" value={form.depreciationYears}
                    onChange={(e) => set("depreciationYears", e.target.value)} placeholder="4" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-residual">Valor residual</Label>
                  <Input id="asset-residual" type="number" min="0" step="0.01" value={form.residualValue}
                    onChange={(e) => set("residualValue", e.target.value)} placeholder="2000" />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Con costo de compra, vida útil y valor residual la ficha calcula depreciación mensual, valor en libros y TCO.
              </p>
            </fieldset>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="asset-notes">Notas</Label>
              <Textarea id="asset-notes" value={form.notes} rows={3} maxLength={2000}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Observaciones, accesorios incluidos, condiciones…" />
            </div>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending || !!remoteError}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear activo"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
