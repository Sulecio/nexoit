"use client";
// Nexo TI — formularios de proveedores, contratos y licencias (Dialogs)
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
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
import { Switch } from "@/components/ui/switch";
import {
  billingCycleOptions, contractStatusOptions, contractTypeOptions,
  licenseTypeOptions, supplierTypeOptions,
} from "@/lib/nexoti/constants";
import { CurrencySelect } from "@/components/nexoti/currency-select";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import type { Contract, License, Supplier , ListResponse } from "@/lib/nexoti/types";

const NONE = "none";

// ==================== Proveedor ====================

interface SupplierFormState {
  name: string;
  type: string;
  contactName: string;
  email: string;
  phone: string;
  notes: string;
  active: boolean;
}

const emptySupplier: SupplierFormState = {
  name: "",
  type: "hardware",
  contactName: "",
  email: "",
  phone: "",
  notes: "",
  active: true,
};

interface SupplierFormBody {
  name: string;
  type: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  active: boolean;
}

function supplierFromForm(s: Supplier): SupplierFormState {
  return {
    name: s.name,
    type: s.type,
    contactName: s.contactName ?? "",
    email: s.email ?? "",
    phone: s.phone ?? "",
    notes: s.notes ?? "",
    active: s.active,
  };
}

export function SupplierForm({
  open, onOpenChange, supplier,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Proveedor a editar; si es null, el formulario crea uno nuevo */
  supplier?: Supplier | null;
}) {
  const editing = Boolean(supplier);
  const [form, setForm] = useState<SupplierFormState>(emptySupplier);

  const createMut = useCreate<SupplierFormBody, Supplier>("/api/suppliers", ["suppliers"], {
    onSuccessMessage: "Proveedor creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<SupplierFormBody, Supplier>("/api/suppliers", ["suppliers"], {
    onSuccessMessage: "Proveedor actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${open ? "open" : "closed"}:${supplier?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && supplier ? supplierFromForm(supplier) : emptySupplier);
  }

  const set = <K extends keyof SupplierFormState>(key: K, value: SupplierFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (form.name.trim().length < 2) {
      toast.error("El nombre debe tener al menos 2 caracteres");
      return;
    }
    const body: SupplierFormBody = {
      name: form.name.trim(),
      type: form.type,
      contactName: form.contactName.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      notes: form.notes.trim() || null,
      active: form.active,
    };
    if (editing && supplier) {
      updateMut.mutate({ id: supplier.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar proveedor: ${supplier?.name ?? ""}` : "Nuevo proveedor"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos de contacto del proveedor."
              : "Registra un proveedor de hardware, software, internet o servicios."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="supplier-name">Nombre *</Label>
            <Input id="supplier-name" value={form.name} maxLength={120} required
              onChange={(e) => set("name", e.target.value)} placeholder="TechDistribuciones del Norte…" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="supplier-type">Tipo *</Label>
            <Select value={form.type} onValueChange={(v) => set("type", v)} required>
              <SelectTrigger id="supplier-type" aria-label="Tipo de proveedor">
                <SelectValue placeholder="Selecciona un tipo" />
              </SelectTrigger>
              <SelectContent>
                {supplierTypeOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="supplier-contact">Contacto</Label>
            <Input id="supplier-contact" value={form.contactName} maxLength={120}
              onChange={(e) => set("contactName", e.target.value)} placeholder="Nombre de la persona de contacto" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="supplier-email">Email</Label>
            <Input id="supplier-email" type="email" value={form.email} maxLength={160}
              onChange={(e) => set("email", e.target.value)} placeholder="ventas@proveedor.com" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="supplier-phone">Teléfono</Label>
            <Input id="supplier-phone" value={form.phone} maxLength={40}
              onChange={(e) => set("phone", e.target.value)} placeholder="81-1234-5600" />
          </div>

          <div className="flex items-center justify-between rounded-lg border p-3 sm:col-span-2">
            <div className="space-y-0.5">
              <Label htmlFor="supplier-active">Proveedor activo</Label>
              <p className="text-xs text-muted-foreground">Desactívalo si ya no trabaja con la empresa.</p>
            </div>
            <Switch id="supplier-active" checked={form.active} onCheckedChange={(v) => set("active", v)} />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="supplier-notes">Notas</Label>
            <Textarea id="supplier-notes" value={form.notes} rows={3} maxLength={2000}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Condiciones comerciales, acuerdos, observaciones…" />
          </div>

          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {editing ? "Guardar cambios" : "Crear proveedor"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Contrato ====================

interface ContractFormState {
  name: string;
  supplierId: string;
  type: string;
  contractNumber: string;
  startDate: string;
  endDate: string;
  cost: string;
  currency: string;
  billingCycle: string;
  autoRenew: boolean;
  status: string;
  notes: string;
}

const emptyContract: ContractFormState = {
  name: "",
  supplierId: NONE,
  type: "servicio",
  contractNumber: "",
  startDate: "",
  endDate: "",
  cost: "",
  currency: "GTQ",
  billingCycle: "anual",
  autoRenew: false,
  status: "activo",
  notes: "",
};

interface ContractFormBody {
  name: string;
  type: string;
  status: string;
  billingCycle: string;
  supplierId: string | null;
  contractNumber: string | null;
  startDate: string | null;
  endDate: string | null;
  cost: number | null;
  currency: string;
  autoRenew: boolean;
  notes: string | null;
}

function contractFromForm(c: Contract): ContractFormState {
  return {
    name: c.name,
    supplierId: c.supplierId ?? NONE,
    type: c.type,
    contractNumber: c.contractNumber ?? "",
    startDate: c.startDate ? c.startDate.slice(0, 10) : "",
    endDate: c.endDate ? c.endDate.slice(0, 10) : "",
    cost: c.cost !== null && c.cost !== undefined ? String(c.cost) : "",
    currency: c.currency,
    billingCycle: c.billingCycle,
    autoRenew: c.autoRenew,
    status: c.status,
    notes: c.notes ?? "",
  };
}

export function ContractForm({
  open, onOpenChange, contract,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Contrato a editar; si es null, el formulario crea uno nuevo */
  contract?: Contract | null;
}) {
  const editing = Boolean(contract);
  const [form, setForm] = useState<ContractFormState>(emptyContract);

  const suppliersQ = useList<ListResponse<Supplier>>(["suppliers"], "/api/suppliers");

  const createMut = useCreate<ContractFormBody, Contract>("/api/contracts", ["contracts"], {
    onSuccessMessage: "Contrato creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<ContractFormBody, Contract>("/api/contracts", ["contracts"], {
    onSuccessMessage: "Contrato actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  const resetKey = `${open ? "open" : "closed"}:${contract?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && contract ? contractFromForm(contract) : emptyContract);
  }

  const set = <K extends keyof ContractFormState>(key: K, value: ContractFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (form.name.trim().length < 3) {
      toast.error("El nombre debe tener al menos 3 caracteres");
      return;
    }
    if (form.cost.trim() !== "" && !(Number(form.cost) > 0)) {
      toast.error("El costo debe ser un número mayor a 0");
      return;
    }
    const body: ContractFormBody = {
      name: form.name.trim(),
      type: form.type,
      status: form.status,
      billingCycle: form.billingCycle,
      supplierId: form.supplierId === NONE ? null : form.supplierId,
      contractNumber: form.contractNumber.trim() || null,
      startDate: form.startDate || null,
      endDate: form.endDate || null,
      cost: form.cost.trim() === "" ? null : Number(form.cost),
      currency: form.currency,
      autoRenew: form.autoRenew,
      notes: form.notes.trim() || null,
    };
    if (editing && contract) {
      updateMut.mutate({ id: contract.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const suppliers = suppliersQ.data?.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar contrato: ${contract?.name ?? ""}` : "Nuevo contrato"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza las condiciones, costo y vigencia del contrato."
              : "Registra un contrato de licencia, soporte, garantía, servicio o internet."}
          </DialogDescription>
        </DialogHeader>

        {suppliersQ.isLoading ? (
          <div className="space-y-3 py-2" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
            <p className="text-xs text-muted-foreground">Cargando catálogos…</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="contract-name">Nombre *</Label>
              <Input id="contract-name" value={form.name} maxLength={160} required
                onChange={(e) => set("name", e.target.value)} placeholder="Licenciamiento Microsoft 365…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-supplier">Proveedor</Label>
              <Select value={form.supplierId} onValueChange={(v) => set("supplierId", v)}>
                <SelectTrigger id="contract-supplier" aria-label="Proveedor del contrato">
                  <SelectValue placeholder="Selecciona un proveedor" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin proveedor</SelectItem>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-type">Tipo *</Label>
              <Select value={form.type} onValueChange={(v) => set("type", v)} required>
                <SelectTrigger id="contract-type" aria-label="Tipo de contrato">
                  <SelectValue placeholder="Selecciona un tipo" />
                </SelectTrigger>
                <SelectContent>
                  {contractTypeOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-number">Nº de contrato</Label>
              <Input id="contract-number" value={form.contractNumber} maxLength={60}
                onChange={(e) => set("contractNumber", e.target.value)} placeholder="SL-M365-2024" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-status">Estado</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v)}>
                <SelectTrigger id="contract-status" aria-label="Estado del contrato">
                  <SelectValue placeholder="Selecciona un estado" />
                </SelectTrigger>
                <SelectContent>
                  {contractStatusOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-start">Fecha de inicio</Label>
              <Input id="contract-start" type="date" value={form.startDate}
                onChange={(e) => set("startDate", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-end">Fecha de fin</Label>
              <Input id="contract-end" type="date" value={form.endDate}
                onChange={(e) => set("endDate", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-cost">Costo</Label>
              <Input id="contract-cost" type="number" min="0" step="0.01" value={form.cost}
                onChange={(e) => set("cost", e.target.value)} placeholder="14500" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-currency">Moneda</Label>
              <CurrencySelect id="contract-currency" value={form.currency} onChange={(v) => set("currency", v)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="contract-cycle">Ciclo de facturación</Label>
              <Select value={form.billingCycle} onValueChange={(v) => set("billingCycle", v)}>
                <SelectTrigger id="contract-cycle" aria-label="Ciclo de facturación">
                  <SelectValue placeholder="Selecciona un ciclo" />
                </SelectTrigger>
                <SelectContent>
                  {billingCycleOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div className="space-y-0.5">
                <Label htmlFor="contract-autorenew">Renovación automática</Label>
                <p className="text-xs text-muted-foreground">Se renueva sin intervención manual.</p>
              </div>
              <Switch id="contract-autorenew" checked={form.autoRenew} onCheckedChange={(v) => set("autoRenew", v)} />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="contract-notes">Notas</Label>
              <Textarea id="contract-notes" value={form.notes} rows={3} maxLength={2000}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Condiciones, penalizaciones, alcance del servicio…" />
            </div>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear contrato"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ==================== Licencia ====================

interface LicenseFormState {
  softwareName: string;
  type: string;
  totalSeats: string;
  usedSeats: string;
  purchaseDate: string;
  expiresAt: string;
  cost: string;
  currency: string;
  supplierId: string;
  contractId: string;
  notes: string;
}

const emptyLicense: LicenseFormState = {
  softwareName: "",
  type: "por_usuario",
  totalSeats: "1",
  usedSeats: "0",
  purchaseDate: "",
  expiresAt: "",
  cost: "",
  currency: "GTQ",
  supplierId: NONE,
  contractId: NONE,
  notes: "",
};

interface LicenseFormBody {
  softwareName: string;
  type: string;
  totalSeats: number;
  usedSeats: number;
  purchaseDate: string | null;
  expiresAt: string | null;
  cost: number | null;
  currency: string;
  supplierId: string | null;
  contractId: string | null;
  notes: string | null;
}

function licenseFromForm(l: License): LicenseFormState {
  return {
    softwareName: l.softwareName,
    type: l.type,
    totalSeats: String(l.totalSeats),
    usedSeats: String(l.usedSeats),
    purchaseDate: l.purchaseDate ? l.purchaseDate.slice(0, 10) : "",
    expiresAt: l.expiresAt ? l.expiresAt.slice(0, 10) : "",
    cost: l.cost !== null && l.cost !== undefined ? String(l.cost) : "",
    currency: l.currency,
    supplierId: l.supplierId ?? NONE,
    contractId: l.contractId ?? NONE,
    notes: l.notes ?? "",
  };
}

export function LicenseForm({
  open, onOpenChange, license,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Licencia a editar; si es null, el formulario crea una nueva */
  license?: License | null;
}) {
  const editing = Boolean(license);
  const [form, setForm] = useState<LicenseFormState>(emptyLicense);

  const suppliersQ = useList<ListResponse<Supplier>>(["suppliers"], "/api/suppliers");
  const contractsQ = useList<ListResponse<Contract>>(["contracts"], "/api/contracts");

  const createMut = useCreate<LicenseFormBody, License>("/api/licenses", ["licenses"], {
    onSuccessMessage: "Licencia creada correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<LicenseFormBody, License>("/api/licenses", ["licenses"], {
    onSuccessMessage: "Licencia actualizada correctamente",
    onDone: () => onOpenChange(false),
  });

  const resetKey = `${open ? "open" : "closed"}:${license?.id ?? "nueva"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && license ? licenseFromForm(license) : emptyLicense);
  }

  const set = <K extends keyof LicenseFormState>(key: K, value: LicenseFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (form.softwareName.trim().length < 2) {
      toast.error("El nombre del software debe tener al menos 2 caracteres");
      return;
    }
    const total = Number(form.totalSeats);
    const used = Number(form.usedSeats || 0);
    if (!Number.isFinite(total) || !Number.isInteger(total) || total < 1) {
      toast.error("El total de asientos debe ser un entero mayor o igual a 1");
      return;
    }
    if (!Number.isFinite(used) || !Number.isInteger(used) || used < 0) {
      toast.error("Los asientos usados deben ser un entero mayor o igual a 0");
      return;
    }
    if (used > total) {
      toast.error(`Los asientos usados (${used}) no pueden exceder el total (${total})`);
      return;
    }
    const body: LicenseFormBody = {
      softwareName: form.softwareName.trim(),
      type: form.type,
      totalSeats: total,
      usedSeats: used,
      purchaseDate: form.purchaseDate || null,
      expiresAt: form.expiresAt || null,
      cost: form.cost.trim() === "" ? null : Number(form.cost),
      currency: form.currency,
      supplierId: form.supplierId === NONE ? null : form.supplierId,
      contractId: form.contractId === NONE ? null : form.contractId,
      notes: form.notes.trim() || null,
    };
    if (editing && license) {
      updateMut.mutate({ id: license.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const selectsLoading = suppliersQ.isLoading || contractsQ.isLoading;
  const suppliers = suppliersQ.data?.data ?? [];
  const contracts = contractsQ.data?.data ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar licencia: ${license?.softwareName ?? ""}` : "Nueva licencia"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los asientos, vigencia y costo de la licencia."
              : "Registra una licencia de software y su consumo de asientos."}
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
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="license-software">Software *</Label>
              <Input id="license-software" value={form.softwareName} maxLength={160} required
                onChange={(e) => set("softwareName", e.target.value)} placeholder="Microsoft 365 Business Premium…" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-type">Tipo *</Label>
              <Select value={form.type} onValueChange={(v) => set("type", v)} required>
                <SelectTrigger id="license-type" aria-label="Tipo de licencia">
                  <SelectValue placeholder="Selecciona un tipo" />
                </SelectTrigger>
                <SelectContent>
                  {licenseTypeOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="license-total">Asientos totales *</Label>
                <Input id="license-total" type="number" min="1" step="1" value={form.totalSeats} required
                  onChange={(e) => set("totalSeats", e.target.value)} placeholder="65" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="license-used">Usados</Label>
                <Input id="license-used" type="number" min="0" step="1" value={form.usedSeats}
                  onChange={(e) => set("usedSeats", e.target.value)} placeholder="58" />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-purchase">Fecha de compra</Label>
              <Input id="license-purchase" type="date" value={form.purchaseDate}
                onChange={(e) => set("purchaseDate", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-expires">Expira</Label>
              <Input id="license-expires" type="date" value={form.expiresAt}
                onChange={(e) => set("expiresAt", e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-cost">Costo anual</Label>
              <Input id="license-cost" type="number" min="0" step="0.01" value={form.cost}
                onChange={(e) => set("cost", e.target.value)} placeholder="3028" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-currency">Moneda</Label>
              <CurrencySelect id="license-currency" value={form.currency} onChange={(v) => set("currency", v)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-supplier">Proveedor</Label>
              <Select value={form.supplierId} onValueChange={(v) => set("supplierId", v)}>
                <SelectTrigger id="license-supplier" aria-label="Proveedor de la licencia">
                  <SelectValue placeholder="Selecciona un proveedor" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin proveedor</SelectItem>
                  {suppliers.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="license-contract">Contrato</Label>
              <Select value={form.contractId} onValueChange={(v) => set("contractId", v)}>
                <SelectTrigger id="license-contract" aria-label="Contrato asociado">
                  <SelectValue placeholder="Selecciona un contrato" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value={NONE}>Sin contrato</SelectItem>
                  {contracts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="license-notes">Notas</Label>
              <Textarea id="license-notes" value={form.notes} rows={3} maxLength={2000}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Detalles de la suscripción, restricciones, renovación…" />
            </div>

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear licencia"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
