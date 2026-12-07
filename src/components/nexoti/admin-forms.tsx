"use client";
// Nexo TI — formularios de administración: sedes, departamentos y usuarios (Dialogs)
// + FormFieldsBuilder: constructor visual de campos personalizados v2 (Custom Forms)
//   para los temas de ayuda, con lógica condicional y vista previa en vivo.
import { useState, type FormEvent, type ReactNode } from "react";
import {
  AlignLeft, AtSign, Calendar, ChevronDown, ChevronUp, Copy, Eye, Hash, Layers,
  Link2, List, ListChecks, Loader2, Phone, Plus, RotateCcw, SeparatorHorizontal,
  SquareCheck, Trash2, Type, X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/nexoti/page-parts";
import { CustomFieldsRuntime } from "@/components/nexoti/ticket-form";
import { siteTypeOptions, userRoleOptions } from "@/lib/nexoti/constants";
import {
  CUSTOM_FIELD_OP_LABELS, CUSTOM_FIELD_TYPE_LABELS, slugifyKey,
  type CustomFieldDef, type CustomFieldOp, type CustomFieldType, type CustomFieldValues,
  type VisibleIf,
} from "@/lib/nexoti/hooks-tickets";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import type { Department, ListResponse, Site, User } from "@/lib/nexoti/types";

/** Valor centinela para las opciones "Sin X" de los selects */
const NONE = "none";

// ==================== Piezas compartidas ====================

interface FieldProps {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}

function Field({ label, htmlFor, hint, children, className = "" }: FieldProps) {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

interface ActiveSwitchProps {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}

function ActiveSwitch({ id, label, hint, checked, onChange }: ActiveSwitchProps) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border p-3 sm:col-span-2">
      <div className="min-w-0">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}

// ==================== SiteForm ====================

interface SiteFormState {
  code: string;
  name: string;
  type: string;
  city: string;
  address: string;
  active: boolean;
}

const emptySiteForm: SiteFormState = {
  code: "", name: "", type: "sucursal", city: "", address: "", active: true,
};

interface SiteFormBody {
  code: string;
  name: string;
  type: string;
  city: string | null;
  address: string | null;
  active: boolean;
}

function siteFormFrom(s: Site): SiteFormState {
  return {
    code: s.code,
    name: s.name,
    type: s.type,
    city: s.city ?? "",
    address: s.address ?? "",
    active: s.active,
  };
}

export function SiteForm({
  open, onOpenChange, site,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sede a editar; si es null, el formulario crea una nueva */
  site?: Site | null;
}) {
  const editing = Boolean(site);
  const [form, setForm] = useState<SiteFormState>(emptySiteForm);

  const createMut = useCreate<SiteFormBody, Site>("/api/sites", ["sites"], {
    onSuccessMessage: "Sede creada correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<SiteFormBody, Site>("/api/sites", ["sites"], {
    onSuccessMessage: "Sede actualizada correctamente",
    onDone: () => onOpenChange(false),
  });

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${open ? "open" : "closed"}:${site?.id ?? "nueva"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && site ? siteFormFrom(site) : emptySiteForm);
  }

  const set = <K extends keyof SiteFormState>(key: K, value: SiteFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body: SiteFormBody = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      type: form.type,
      city: form.city.trim() || null,
      address: form.address.trim() || null,
      active: form.active,
    };
    if (editing && site) {
      updateMut.mutate({ id: site.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar sede ${site?.code ?? ""}` : "Nueva sede"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos de la sede."
              : "Registra una nueva sede o ubicación de la organización."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Código *" htmlFor="site-code" hint="2 a 10 caracteres, en mayúsculas.">
            <Input
              id="site-code"
              value={form.code}
              required
              minLength={2}
              maxLength={10}
              onChange={(e) => set("code", e.target.value.toUpperCase())}
              placeholder="MTY-01"
              className="font-mono uppercase"
              autoComplete="off"
            />
          </Field>

          <Field label="Tipo *" htmlFor="site-type">
            <Select value={form.type} onValueChange={(v) => set("type", v)} required>
              <SelectTrigger id="site-type" aria-label="Tipo de sede">
                <SelectValue placeholder="Selecciona un tipo" />
              </SelectTrigger>
              <SelectContent>
                {siteTypeOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <div className="sm:col-span-2">
            <Field label="Nombre *" htmlFor="site-name">
              <Input
                id="site-name"
                value={form.name}
                required
                minLength={2}
                maxLength={80}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Planta Monterrey"
              />
            </Field>
          </div>

          <Field label="Ciudad" htmlFor="site-city">
            <Input
              id="site-city"
              value={form.city}
              maxLength={80}
              onChange={(e) => set("city", e.target.value)}
              placeholder="Monterrey, NL"
            />
          </Field>

          <Field label="Dirección" htmlFor="site-address">
            <Input
              id="site-address"
              value={form.address}
              maxLength={200}
              onChange={(e) => set("address", e.target.value)}
              placeholder="Av. Industrial 1200"
            />
          </Field>

          <ActiveSwitch
            id="site-active"
            checked={form.active}
            onChange={(v) => set("active", v)}
            label="Sede activa"
            hint="Las sedes inactivas se conservan en el historial."
          />

          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {editing ? "Guardar cambios" : "Crear sede"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== DepartmentForm ====================

interface DepartmentFormState {
  name: string;
  siteId: string;
  manager: string;
  active: boolean;
}

const emptyDepartmentForm: DepartmentFormState = {
  name: "", siteId: NONE, manager: "", active: true,
};

interface DepartmentFormBody {
  name: string;
  siteId: string | null;
  manager: string | null;
  active: boolean;
}

function departmentFormFrom(d: Department): DepartmentFormState {
  return {
    name: d.name,
    siteId: d.siteId ?? NONE,
    manager: d.manager ?? "",
    active: d.active,
  };
}

export function DepartmentForm({
  open, onOpenChange, department,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Departamento a editar; si es null, el formulario crea uno nuevo */
  department?: Department | null;
}) {
  const editing = Boolean(department);
  const [form, setForm] = useState<DepartmentFormState>(emptyDepartmentForm);

  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");

  const createMut = useCreate<DepartmentFormBody, Department>("/api/departments", ["departments"], {
    onSuccessMessage: "Departamento creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<DepartmentFormBody, Department>("/api/departments", ["departments"], {
    onSuccessMessage: "Departamento actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  const resetKey = `${open ? "open" : "closed"}:${department?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && department ? departmentFormFrom(department) : emptyDepartmentForm);
  }

  const set = <K extends keyof DepartmentFormState>(key: K, value: DepartmentFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body: DepartmentFormBody = {
      name: form.name.trim(),
      siteId: form.siteId === NONE ? null : form.siteId,
      manager: form.manager.trim() || null,
      active: form.active,
    };
    if (editing && department) {
      updateMut.mutate({ id: department.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing ? `Editar departamento ${department?.name ?? ""}` : "Nuevo departamento"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos del departamento."
              : "Registra un nuevo área o departamento de la organización."}
          </DialogDescription>
        </DialogHeader>

        {sitesQ.isLoading ? (
          <div className="space-y-3 py-2" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
            <p className="text-xs text-muted-foreground">Cargando sedes…</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Nombre *" htmlFor="department-name">
                <Input
                  id="department-name"
                  value={form.name}
                  required
                  minLength={2}
                  maxLength={80}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="Recursos Humanos"
                />
              </Field>
            </div>

            <Field label="Sede" htmlFor="department-site" hint="Ubicación a la que pertenece.">
              <Select value={form.siteId} onValueChange={(v) => set("siteId", v)}>
                <SelectTrigger id="department-site" aria-label="Sede del departamento">
                  <SelectValue placeholder="Selecciona una sede" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin sede</SelectItem>
                  {(sitesQ.data?.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field label="Encargado" htmlFor="department-manager">
              <Input
                id="department-manager"
                value={form.manager}
                maxLength={80}
                onChange={(e) => set("manager", e.target.value)}
                placeholder="María González"
              />
            </Field>

            <ActiveSwitch
              id="department-active"
              checked={form.active}
              onChange={(v) => set("active", v)}
              label="Departamento activo"
              hint="Los departamentos inactivos se conservan en el historial."
            />

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear departamento"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ==================== UserForm ====================

interface UserFormState {
  name: string;
  email: string;
  role: string;
  position: string;
  phone: string;
  departmentId: string;
  siteId: string;
  active: boolean;
}

const emptyUserForm: UserFormState = {
  name: "", email: "", role: "solicitante", position: "",
  phone: "", departmentId: NONE, siteId: NONE, active: true,
};

interface UserFormBody {
  name: string;
  email: string;
  role: string;
  position: string | null;
  phone: string | null;
  departmentId: string | null;
  siteId: string | null;
  active: boolean;
}

function userFormFrom(u: User): UserFormState {
  return {
    name: u.name,
    email: u.email,
    role: u.role,
    position: u.position ?? "",
    phone: u.phone ?? "",
    departmentId: u.departmentId ?? NONE,
    siteId: u.siteId ?? NONE,
    active: u.active,
  };
}

export function UserForm({
  open, onOpenChange, user,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Usuario a editar; si es null, el formulario crea uno nuevo */
  user?: User | null;
}) {
  const editing = Boolean(user);
  const [form, setForm] = useState<UserFormState>(emptyUserForm);

  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const departmentsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");

  const createMut = useCreate<UserFormBody, User>("/api/users", ["users"], {
    onSuccessMessage: "Usuario creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<UserFormBody, User>("/api/users", ["users"], {
    onSuccessMessage: "Usuario actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  const resetKey = `${open ? "open" : "closed"}:${user?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(open && user ? userFormFrom(user) : emptyUserForm);
  }

  const set = <K extends keyof UserFormState>(key: K, value: UserFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const body: UserFormBody = {
      name: form.name.trim(),
      email: form.email.trim().toLowerCase(),
      role: form.role,
      position: form.position.trim() || null,
      phone: form.phone.trim() || null,
      departmentId: form.departmentId === NONE ? null : form.departmentId,
      siteId: form.siteId === NONE ? null : form.siteId,
      active: form.active,
    };
    if (editing && user) {
      updateMut.mutate({ id: user.id, ...body });
    } else {
      createMut.mutate(body);
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const selectsLoading = sitesQ.isLoading || departmentsQ.isLoading;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar usuario ${user?.name ?? ""}` : "Nuevo usuario"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza los datos, el rol y la ubicación del usuario."
              : "Registra un nuevo usuario y define su rol dentro de la plataforma."}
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
            <div className="sm:col-span-2">
              <Field label="Nombre *" htmlFor="user-name">
                <Input
                  id="user-name"
                  value={form.name}
                  required
                  minLength={2}
                  maxLength={80}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="Ana Martínez"
                />
              </Field>
            </div>

            <div className="sm:col-span-2">
              <Field label="Correo electrónico *" htmlFor="user-email">
                <Input
                  id="user-email"
                  type="email"
                  value={form.email}
                  required
                  maxLength={120}
                  onChange={(e) => set("email", e.target.value)}
                  placeholder="ana.martinez@empresa.com"
                  className="font-mono text-sm"
                  autoComplete="off"
                />
              </Field>
            </div>

            <Field label="Rol *" htmlFor="user-role">
              <Select value={form.role} onValueChange={(v) => set("role", v)} required>
                <SelectTrigger id="user-role" aria-label="Rol del usuario">
                  <SelectValue placeholder="Selecciona un rol" />
                </SelectTrigger>
                <SelectContent>
                  {userRoleOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field label="Puesto" htmlFor="user-position">
              <Input
                id="user-position"
                value={form.position}
                maxLength={80}
                onChange={(e) => set("position", e.target.value)}
                placeholder="Analista de compras"
              />
            </Field>

            <Field label="Teléfono" htmlFor="user-phone">
              <Input
                id="user-phone"
                type="tel"
                value={form.phone}
                maxLength={30}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="81 1234 5678"
              />
            </Field>

            <Field label="Sede" htmlFor="user-site">
              <Select value={form.siteId} onValueChange={(v) => set("siteId", v)}>
                <SelectTrigger id="user-site" aria-label="Sede del usuario">
                  <SelectValue placeholder="Selecciona una sede" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin sede</SelectItem>
                  {(sitesQ.data?.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <div className="sm:col-span-2">
              <Field label="Departamento" htmlFor="user-department">
                <Select value={form.departmentId} onValueChange={(v) => set("departmentId", v)}>
                  <SelectTrigger id="user-department" aria-label="Departamento del usuario">
                    <SelectValue placeholder="Selecciona un departamento" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value={NONE}>Sin departamento</SelectItem>
                    {(departmentsQ.data?.data ?? []).map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <ActiveSwitch
              id="user-active"
              checked={form.active}
              onChange={(v) => set("active", v)}
              label="Usuario activo"
              hint="Los usuarios inactivos no aparecen para nuevas asignaciones."
            />

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear usuario"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ==================== Constructor visual de campos (Custom Forms v2) ====================
// Drop-in para el formulario de temas de ayuda (HelpTopic.formFields):
//   <FormFieldsBuilder fields={fields} onChange={setFields} />
// Sustituye el editor simple de campos por un constructor con tipos extendidos,
// secciones, lógica condicional (visibleIf) y vista previa en vivo que usa el
// MISMO runtime que el formulario de tickets (CustomFieldsRuntime).
// Retrocompatible: los campos guardados sin visibleIf/options se muestran siempre.

const FIELD_TYPE_ICONS: Record<CustomFieldType, LucideIcon> = {
  text: Type,
  textarea: AlignLeft,
  number: Hash,
  date: Calendar,
  phone: Phone,
  url: Link2,
  email: AtSign,
  select: List,
  multiselect: ListChecks,
  checkbox: SquareCheck,
  section: SeparatorHorizontal,
};

export interface FormFieldsBuilderProps {
  fields: CustomFieldDef[];
  onChange: (fields: CustomFieldDef[]) => void;
}

export function FormFieldsBuilder({ fields, onChange }: FormFieldsBuilderProps) {
  const [preview, setPreview] = useState<CustomFieldValues>({});

  const update = (index: number, patch: Partial<CustomFieldDef>) =>
    onChange(fields.map((f, i) => (i === index ? { ...f, ...patch } : f)));

  const remove = (index: number) => onChange(fields.filter((_, i) => i !== index));

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const duplicate = (index: number) => {
    const src = fields[index];
    const copy: CustomFieldDef = {
      ...src,
      key: `${src.key || "campo"}_copia`,
      label: `${src.label} (copia)`,
    };
    onChange([...fields.slice(0, index + 1), copy, ...fields.slice(index + 1)]);
  };

  const add = (type: CustomFieldType) => {
    const base: CustomFieldDef = {
      key: "",
      label: type === "section" ? "Nueva sección" : "",
      type,
      required: false,
    };
    if (type === "select" || type === "multiselect") base.options = ["Opción 1"];
    onChange([...fields, base]);
  };

  /** Campos referenciables por condicionales (las secciones no guardan valor) */
  const referenceable = fields.filter((f) => f.type !== "section" && f.key);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      {/* ---- Lista de campos ---- */}
      <div className="min-w-0 space-y-2">
        {fields.length === 0 && (
          <EmptyState
            icon={<Layers className="h-6 w-6" aria-hidden="true" />}
            title="Sin campos personalizados"
            description="Agrega campos para pedir datos extra con este tema (ej. número de serie, módulo de SAP)."
          />
        )}
        {fields.map((f, i) => (
          <BuilderFieldCard
            key={i}
            field={f}
            index={i}
            total={fields.length}
            referenceable={referenceable}
            onUpdate={(patch) => update(i, patch)}
            onRemove={() => remove(i)}
            onMove={(dir) => move(i, dir)}
            onDuplicate={() => duplicate(i)}
          />
        ))}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={() => add("text")}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Campo
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => add("select")}>
            <List className="h-3.5 w-3.5" aria-hidden="true" /> Lista
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => add("checkbox")}>
            <SquareCheck className="h-3.5 w-3.5" aria-hidden="true" /> Casilla
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => add("section")}>
            <SeparatorHorizontal className="h-3.5 w-3.5" aria-hidden="true" /> Sección
          </Button>
        </div>
      </div>

      {/* ---- Vista previa en vivo (runtime real) ---- */}
      <div className="h-fit rounded-lg border bg-muted/30 p-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Vista previa
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => setPreview({})}
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" /> Reiniciar
          </Button>
        </div>
        {fields.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Agrega campos para verlos aquí tal como los verá el agente o el cliente.
          </p>
        ) : (
          <div className="grid gap-3 rounded-md border bg-background p-3">
            <CustomFieldsRuntime
              fields={fields}
              values={preview}
              onChange={(k, v) => setPreview((p) => ({ ...p, [k]: v }))}
              idPrefix="prev"
              className="grid gap-1.5"
            />
          </div>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
          Vista previa interactiva: los campos condicionales aparecen y desaparecen
          según los valores que pruebes aquí.
        </p>
      </div>
    </div>
  );
}

interface BuilderFieldCardProps {
  field: CustomFieldDef;
  index: number;
  total: number;
  referenceable: CustomFieldDef[];
  onUpdate: (patch: Partial<CustomFieldDef>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
}

function BuilderFieldCard({
  field, index, total, referenceable, onUpdate, onRemove, onMove, onDuplicate,
}: BuilderFieldCardProps) {
  const TypeIcon = FIELD_TYPE_ICONS[field.type] ?? Type;
  const others = referenceable.filter((f) => f.key !== field.key);
  const cond = field.visibleIf ?? null;
  const condTarget = cond ? others.find((f) => f.key === cond.field) : undefined;

  /** Etiqueta → clave: sincroniza el slug mientras la clave no se haya personalizado */
  const onLabelChange = (label: string) => {
    const prevSlug = slugifyKey(field.label);
    const key = !field.key || field.key === prevSlug ? slugifyKey(label) || field.key : field.key;
    onUpdate({ label, key });
  };

  const onTypeChange = (type: CustomFieldType) => {
    const patch: Partial<CustomFieldDef> = { type };
    if ((type === "select" || type === "multiselect") && !(field.options ?? []).length) {
      patch.options = ["Opción 1"];
    }
    if (type === "section") patch.required = false;
    onUpdate(patch);
  };

  const setOption = (oi: number, value: string) =>
    onUpdate({ options: (field.options ?? []).map((o, idx) => (idx === oi ? value : o)) });
  const addOption = () => onUpdate({ options: [...(field.options ?? []), ""] });
  const removeOption = (oi: number) =>
    onUpdate({ options: (field.options ?? []).filter((_, idx) => idx !== oi) });

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-muted/40 text-muted-foreground">
          <TypeIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {field.type === "section"
            ? `Sección · ${field.label || "sin título"}`
            : field.label || "(sin etiqueta)"}
        </span>
        {field.required && field.type !== "section" && (
          <Badge variant="outline" className="border-nx-warning/30 bg-nx-warning/10 text-nx-warning">
            Obligatorio
          </Badge>
        )}
        {cond && (
          <Badge variant="outline" className="border-nx-accent/25 bg-nx-accent/10 text-nx-accent">
            Condicional
          </Badge>
        )}
        <div className="flex items-center gap-0.5">
          <Button
            type="button" variant="ghost" size="icon" className="h-7 w-7"
            disabled={index === 0} onClick={() => onMove(-1)} aria-label="Subir campo"
          >
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button" variant="ghost" size="icon" className="h-7 w-7"
            disabled={index === total - 1} onClick={() => onMove(1)} aria-label="Bajar campo"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button" variant="ghost" size="icon" className="h-7 w-7"
            onClick={onDuplicate} aria-label="Duplicar campo"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button" variant="ghost" size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-destructive"
            onClick={onRemove} aria-label="Eliminar campo"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
        {field.type === "section" ? (
          <Field label="Título de la sección" htmlFor={`fb-${index}-label`} className="sm:col-span-2">
            <Input
              id={`fb-${index}-label`}
              value={field.label}
              onChange={(e) => onLabelChange(e.target.value)}
              maxLength={80}
              placeholder="Datos del equipo"
            />
          </Field>
        ) : (
          <>
            <Field label="Etiqueta *" htmlFor={`fb-${index}-label`}>
              <Input
                id={`fb-${index}-label`}
                value={field.label}
                onChange={(e) => onLabelChange(e.target.value)}
                maxLength={80}
                placeholder="Número de serie"
              />
            </Field>
            <Field
              label="Clave (identificador)"
              htmlFor={`fb-${index}-key`}
              hint="Se genera desde la etiqueta; editable y debe ser única."
            >
              <Input
                id={`fb-${index}-key`}
                value={field.key}
                onChange={(e) =>
                  onUpdate({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })
                }
                className="font-mono text-xs"
                placeholder="numero_de_serie"
                maxLength={40}
              />
            </Field>
          </>
        )}

        <Field label="Tipo" htmlFor={`fb-${index}-type`}>
          <Select value={field.type} onValueChange={(v) => onTypeChange(v as CustomFieldType)}>
            <SelectTrigger id={`fb-${index}-type`} aria-label="Tipo de campo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(CUSTOM_FIELD_TYPE_LABELS) as CustomFieldType[]).map((t) => (
                <SelectItem key={t} value={t}>{CUSTOM_FIELD_TYPE_LABELS[t]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {field.type !== "section" && (
          <label
            htmlFor={`fb-${index}-req`}
            className="flex cursor-pointer items-center gap-2 self-end pb-2 text-sm"
          >
            <Checkbox
              id={`fb-${index}-req`}
              checked={!!field.required}
              onCheckedChange={(v) => onUpdate({ required: v === true })}
            />
            Campo obligatorio
          </label>
        )}

        {(field.type === "select" || field.type === "multiselect") && (
          <div className="grid gap-1.5 sm:col-span-2">
            <Label className="text-xs">Opciones</Label>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {(field.options ?? []).map((o, oi) => (
                <div key={oi} className="flex gap-1.5">
                  <Input
                    value={o}
                    onChange={(e) => setOption(oi, e.target.value)}
                    placeholder={`Opción ${oi + 1}`}
                    maxLength={80}
                    aria-label={`Opción ${oi + 1}`}
                  />
                  <Button
                    type="button" variant="ghost" size="icon"
                    className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() => removeOption(oi)}
                    aria-label={`Quitar opción ${o || oi + 1}`}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={addOption}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Agregar opción
            </Button>
          </div>
        )}

        {field.type !== "section" && (
          <div className="rounded-md border bg-muted/30 p-2.5 sm:col-span-2">
            <label
              htmlFor={`fb-${index}-cond`}
              className="flex cursor-pointer items-center gap-2 text-sm font-medium"
            >
              <Checkbox
                id={`fb-${index}-cond`}
                checked={!!cond}
                onCheckedChange={(v) =>
                  onUpdate({
                    visibleIf: v === true
                      ? { field: others[0]?.key ?? "", op: "es", value: "" }
                      : null,
                  })
                }
              />
              Visibilidad condicional
            </label>
            {cond &&
              (others.length === 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Agrega otro campo con clave para poder referenciarlo.
                </p>
              ) : (
                <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto_minmax(0,1fr)] sm:items-center">
                  <Select
                    value={cond.field}
                    onValueChange={(v) => onUpdate({ visibleIf: { ...cond, field: v } })}
                  >
                    <SelectTrigger aria-label="Campo de referencia">
                      <SelectValue placeholder="Campo…" />
                    </SelectTrigger>
                    <SelectContent>
                      {others.map((o) => (
                        <SelectItem key={o.key} value={o.key}>{o.label || o.key}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select
                    value={cond.op}
                    onValueChange={(v) => onUpdate({ visibleIf: { ...cond, op: v as CustomFieldOp } })}
                  >
                    <SelectTrigger className="w-32" aria-label="Operador de comparación">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(CUSTOM_FIELD_OP_LABELS) as CustomFieldOp[]).map((op) => (
                        <SelectItem key={op} value={op}>{CUSTOM_FIELD_OP_LABELS[op]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <CondValueInput
                    cond={cond}
                    target={condTarget}
                    onChange={(value) => onUpdate({ visibleIf: { ...cond, value } })}
                  />
                </div>
              ))}
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Sin condición activada, el campo se muestra siempre.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Valor de comparación del condicional: lista de opciones cuando el campo
 *  referencia es select/multiselect, Sí/No cuando es checkbox, o texto libre. */
function CondValueInput({
  cond, target, onChange,
}: {
  cond: VisibleIf;
  target?: CustomFieldDef;
  onChange: (value: string) => void;
}) {
  if (target && (target.type === "select" || target.type === "multiselect")) {
    return (
      <Select value={cond.value} onValueChange={onChange}>
        <SelectTrigger aria-label="Valor de comparación">
          <SelectValue placeholder="Valor…" />
        </SelectTrigger>
        <SelectContent>
          {(target.options ?? []).filter(Boolean).map((o) => (
            <SelectItem key={o} value={o}>{o}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (target && target.type === "checkbox") {
    return (
      <Select value={cond.value || "Sí"} onValueChange={onChange}>
        <SelectTrigger aria-label="Valor de comparación">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="Sí">Marcada</SelectItem>
          <SelectItem value="No">Desmarcada</SelectItem>
        </SelectContent>
      </Select>
    );
  }
  return (
    <Input
      value={cond.value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Valor de comparación"
      maxLength={80}
      aria-label="Valor de comparación"
    />
  );
}
