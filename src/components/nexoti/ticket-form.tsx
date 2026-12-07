"use client";
// Nexo TI — formulario de creación/edición de tickets (diálogo, estilo osTicket)
// El tema de ayuda enruta: prioridad sugerida, departamento, SLA y campos personalizados.
// Custom Forms v2: los formFields del tema soportan tipos extendidos, secciones y
// visibilidad condicional (visibleIf) evaluada en vivo contra los valores actuales.
// v4.4.6 (RF-118): solicitante con búsqueda (Command) + opción «otra persona sin
// cuenta» (nombre+correo), campo informativo «Creado por» y canal de entrada ampliado.
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";
import { ChevronsUpDown, Loader2, Save, Search, UserPlus, X } from "lucide-react";
// (v4.5.1, RF-130) término de glosario con ayuda inmediata (nivel 3)
import { HelpTerm } from "@/components/nexoti/help/help-term";
import { useCreate, useList, useUpdate } from "@/lib/nexoti/hooks";
import { useAuth } from "@/lib/nexoti/use-auth";
import { cn } from "@/lib/utils";
import {
  ASSET_TYPES,
  PRIORITIES,
  TICKET_IMPACT,
  TICKET_STATUS,
  TICKET_URGENCY,
  label as lbl,
  priorityBadge,
  priorityOptions,
  ticketCategoryOptions,
  ticketSourceOptions,
  ticketTypeOptions,
  USER_ROLES,
} from "@/lib/nexoti/constants";
import {
  evaluateVisibleIf,
  missingRequiredFields,
  parseFormFields,
  serializeCustomFields,
  type CustomFieldDef,
  type CustomFieldValue,
  type CustomFieldValues,
} from "@/lib/nexoti/hooks-tickets";
import type {
  Asset,
  Department,
  HelpTopic,
  ListResponse,
  Site,
  Team,
  Ticket,
  User,
} from "@/lib/nexoti/types";

/** Valor centinela para "sin selección" (Radix no acepta string vacío) */
const NONE = "__none__";

interface TicketFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Si se pasa, el formulario entra en modo edición (PATCH de campos editables) */
  ticket?: Ticket | null;
}

interface CreateBody {
  title: string;
  type: string;
  category: string | null;
  priority: string;
  // v4.5.0 (RF-124a): ejes ITIL — la matriz sugiere la prioridad en el backend
  urgency: string | null;
  impact: string | null;
  description: string | null;
  requesterId: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
  assetId: string | null;
  siteId: string | null;
  departmentId: string | null;
  helpTopicId: string | null;
  teamId: string | null;
  source: string;
  customFields: Record<string, string> | null;
  // v4.8 (RF-164): jerarquía — ticket padre opcional al crear
  parentId: string | null;
}

interface EditBody {
  title: string;
  category: string | null;
  priority: string;
  urgency: string | null;
  impact: string | null;
  description: string | null;
  assetId: string | null;
}

export function TicketForm({ open, onOpenChange, ticket = null }: TicketFormProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{ticket ? `Editar ${ticket.code}` : "Nuevo ticket"}</DialogTitle>
          <DialogDescription>
            {ticket
              ? "Actualiza los datos editables del ticket. Los cambios quedan en el historial."
              : "Registra una incidencia, solicitud o cambio. El tema de ayuda sugiere prioridad y enrutamiento."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <TicketFormFields
            key={ticket?.id ?? "nuevo"}
            ticket={ticket}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

// ==================== Runtime de campos personalizados (Custom Forms v2) ====================
// Renderiza los formFields de un tema de ayuda tal como los ve el agente/portal:
// secciones como separadores, condicionales evaluadas en vivo y validación visual.
// También lo usa el constructor visual de admin-forms.tsx como vista previa en vivo.

export interface CustomFieldsRuntimeProps {
  fields: CustomFieldDef[];
  values: CustomFieldValues;
  onChange: (key: string, value: CustomFieldValue) => void;
  /** Prefijo para los ids/labels de accesibilidad */
  idPrefix?: string;
  /** Muestra los obligatorios pendientes con texto de error */
  showErrors?: boolean;
  /** Clase del contenedor de cada campo (para grillas del host) */
  className?: string;
}

export function CustomFieldsRuntime({
  fields,
  values,
  onChange,
  idPrefix = "cf",
  showErrors = false,
  className = "",
}: CustomFieldsRuntimeProps) {
  const missing = showErrors ? missingRequiredFields(fields, values) : [];
  return (
    <>
      {fields.map((f) => {
        // Sección: separador visual con título (no guarda valor)
        if (f.type === "section") {
          return (
            <div key={`sec-${f.key}`} className={`sm:col-span-2 ${className}`}>
              <div className="flex items-center gap-2 pt-1">
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {f.label}
                </p>
                <span className="h-px flex-1 bg-border" aria-hidden="true" />
              </div>
            </div>
          );
        }
        // Condicional: oculto hasta que visibleIf se cumpla
        if (!evaluateVisibleIf(f, values)) return null;
        const isMissing = missing.some((m) => m.key === f.key);
        const fieldId = `${idPrefix}-${f.key}`;
        const wrap = `${className} ${isMissing ? "rounded-md" : ""}`.trim();

        if (f.type === "checkbox") {
          return (
            <div key={f.key} className={`${wrap} sm:col-span-2`}>
              <label
                htmlFor={fieldId}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition-colors hover:bg-muted/40 has-[button[data-state=checked]]:border-primary/40"
              >
                <Checkbox
                  id={fieldId}
                  checked={values[f.key] === true}
                  onCheckedChange={(v) => onChange(f.key, v === true)}
                  aria-required={f.required}
                />
                <span className="min-w-0">
                  <span className="font-medium">
                    {f.label}
                    {f.required ? " *" : ""}
                  </span>
                  {isMissing && (
                    <span className="mt-0.5 block text-xs text-destructive">
                      Debes marcar esta casilla para continuar.
                    </span>
                  )}
                </span>
              </label>
            </div>
          );
        }

        const value = values[f.key];
        const strValue = typeof value === "string" ? value : "";
        const inputCls = isMissing ? "aria-invalid:border-destructive aria-invalid:ring-destructive/25" : "";

        return (
          <div key={f.key} className={wrap}>
            <Label htmlFor={fieldId}>
              {f.label}
              {f.required ? " *" : ""}
            </Label>
            {f.type === "textarea" ? (
              <Textarea
                id={fieldId}
                value={strValue}
                onChange={(e) => onChange(f.key, e.target.value)}
                rows={2}
                maxLength={2000}
                aria-required={f.required}
                className={inputCls}
              />
            ) : f.type === "select" ? (
              <Select
                value={strValue || NONE}
                onValueChange={(v) => onChange(f.key, v === NONE ? "" : v)}
              >
                <SelectTrigger id={fieldId} aria-required={f.required} className={inputCls}>
                  <SelectValue placeholder="Selecciona…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Sin especificar</SelectItem>
                  {(f.options ?? []).map((o) => (
                    <SelectItem key={o} value={o}>{o}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : f.type === "multiselect" ? (
              <fieldset
                className="rounded-lg border p-2.5"
                aria-required={f.required}
              >
                <legend className="sr-only">{f.label}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {(f.options ?? []).map((o) => {
                    const arr = Array.isArray(value) ? value : [];
                    const active = arr.includes(o);
                    return (
                      <label
                        key={o}
                        className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "bg-muted/40 text-muted-foreground hover:bg-muted"
                        }`}
                      >
                        <Checkbox
                          checked={active}
                          onCheckedChange={(v) =>
                            onChange(f.key, v === true ? [...arr, o] : arr.filter((x) => x !== o))
                          }
                          aria-label={`${f.label}: ${o}`}
                        />
                        {o}
                      </label>
                    );
                  })}
                  {(f.options ?? []).length === 0 && (
                    <span className="text-xs text-muted-foreground">Sin opciones definidas.</span>
                  )}
                </div>
              </fieldset>
            ) : (
              <Input
                id={fieldId}
                type={
                  f.type === "number" ? "number"
                  : f.type === "date" ? "date"
                  : f.type === "phone" ? "tel"
                  : f.type === "url" ? "url"
                  : f.type === "email" ? "email"
                  : "text"
                }
                value={strValue}
                onChange={(e) => onChange(f.key, e.target.value)}
                aria-required={f.required}
                className={inputCls}
              />
            )}
            {isMissing && (
              <p className="mt-1 text-xs text-destructive">Este campo es obligatorio.</p>
            )}
          </div>
        );
      })}
    </>
  );
}

// ==================== Formulario de ticket ====================

function TicketFormFields({ ticket, onDone }: { ticket: Ticket | null; onDone: () => void }) {
  const editing = !!ticket;
  const [title, setTitle] = useState(ticket?.title ?? "");
  const [type, setType] = useState(ticket?.type ?? "incidente");
  const [category, setCategory] = useState(ticket?.category ?? NONE);
  const [priority, setPriority] = useState(ticket?.priority ?? "media");
  // v4.5.0 (RF-124a): ejes ITIL de la matriz de prioridad (urgencia x impacto)
  const [urgency, setUrgency] = useState(ticket?.urgency ?? NONE);
  const [impact, setImpact] = useState(ticket?.impact ?? NONE);
  const [matrix, setMatrix] = useState<Record<string, Record<string, string>> | null>(null);
  const [description, setDescription] = useState(ticket?.description ?? "");
  const [assetId, setAssetId] = useState(ticket?.assetId ?? NONE);
  const [requesterId, setRequesterId] = useState(ticket?.requesterId ?? NONE);
  // v4.4.6 (RF-118): solicitante externo sin cuenta + estado del picker
  const [externo, setExterno] = useState(false);
  const [externoName, setExternoName] = useState("");
  const [externoEmail, setExternoEmail] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const { session } = useAuth();
  const [siteId, setSiteId] = useState(ticket?.siteId ?? NONE);
  const [departmentId, setDepartmentId] = useState(ticket?.departmentId ?? NONE);
  const [helpTopicId, setHelpTopicId] = useState(ticket?.helpTopicId ?? NONE);
  const [teamId, setTeamId] = useState(ticket?.teamId ?? NONE);
  const [source, setSource] = useState(ticket?.source ?? "agente");
  const [custom, setCustom] = useState<CustomFieldValues>({});
  const [touchedPriority, setTouchedPriority] = useState(false);
  const [assets, setAssets] = useState<Asset[]>([]);
  /** Se activa tras un intento de envío para revelar los obligatorios pendientes */
  const [showCustomErrors, setShowCustomErrors] = useState(false);

  // ---- v4.8 (RF-164): ticket padre opcional en creación ----
  const [parentTicket, setParentTicket] = useState<{ id: string; code: string; title: string } | null>(null);
  const [parentPickerOpen, setParentPickerOpen] = useState(false);
  const [parentQuery, setParentQuery] = useState("");
  const [parentResults, setParentResults] = useState<Ticket[]>([]);
  const [parentSearching, setParentSearching] = useState(false);

  const users = useList<ListResponse<User>>(["users"], "/api/users");
  const sites = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const departments = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const topicsQ = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");
  const teamsQ = useList<ListResponse<Team>>(["teams"], "/api/teams");

  const topics = topicsQ.data?.data ?? [];
  const selectedTopic = useMemo(
    () => topics.find((t) => t.id === helpTopicId) ?? null,
    [topics, helpTopicId]
  );

  // Campos personalizados v2 del tema seleccionado (retrocompatible)
  const topicFields: CustomFieldDef[] = useMemo(
    () => parseFormFields(selectedTopic?.formFields),
    [selectedTopic]
  );

  // Activos: fetch directo y silencioso (el módulo puede no estar disponible aún)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/assets?q=");
        if (!res.ok) return;
        const json = (await res.json()) as ListResponse<Asset>;
        if (!cancelled && Array.isArray(json?.data)) setAssets(json.data.slice(0, 50));
      } catch {
        // Sin catálogo de activos disponible: el select queda vacío
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // (v4.5.0, RF-124a) Matriz de prioridad configurable (GET público de settings)
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/settings");
        if (!res.ok) return;
        const json = (await res.json()) as { priority_matrix?: Record<string, Record<string, string>> };
        if (!cancelled && json?.priority_matrix) setMatrix(json.priority_matrix);
      } catch {
        // Sin matriz: los ejes siguen siendo informativos y la prioridad manual
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // v4.8 (RF-164): búsqueda del ticket padre con debounce de 300 ms — solo
  // con el picker abierto y desde 2 caracteres (GET /api/tickets?q=&limit=8).
  // La limpieza (q < 2) también vive dentro del timer: los setState quedan
  // asíncronos y no disparan renders en cascada desde el cuerpo del efecto.
  useEffect(() => {
    if (!parentPickerOpen) return;
    const q = parentQuery.trim();
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (q.length < 2) {
        setParentResults([]);
        return;
      }
      setParentSearching(true);
      fetch(`/api/tickets?q=${encodeURIComponent(q)}&limit=8`, { cache: "no-store" })
        .then(async (res) => {
          if (!res.ok) return;
          const json = (await res.json()) as ListResponse<Ticket>;
          if (!cancelled) setParentResults(json.data ?? []);
        })
        .catch(() => {
          // red caída: el picker muestra "sin resultados" y se puede reintentar
        })
        .finally(() => {
          if (!cancelled) setParentSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [parentPickerOpen, parentQuery]);

  /** Prioridad sugerida por la matriz cuando AMBOS ejes están elegidos. */
  const suggestedPriority =
    urgency !== NONE && impact !== NONE ? (matrix?.[urgency]?.[impact] ?? null) : null;

  // La sugerencia de la matriz se aplica sola SOLO si el usuario no tocó la
  // prioridad a mano (el override explícito siempre gana, RF-124a). Patrón de
  // ajuste durante render (sin setState síncrono en efectos, ADR v4.4.5 #7).
  const [prevSuggested, setPrevSuggested] = useState<string | null>(null);
  if (suggestedPriority && !touchedPriority && suggestedPriority !== prevSuggested) {
    setPrevSuggested(suggestedPriority);
    setPriority(suggestedPriority);
  }

  const create = useCreate<CreateBody>("/api/tickets", ["tickets"], {
    onSuccessMessage: "Ticket creado",
    onDone,
  });
  const update = useUpdate<EditBody>("/api/tickets", ["tickets"], {
    onSuccessMessage: "Ticket actualizado",
    onDone,
  });
  const pending = create.isPending || update.isPending;

  const titleValid = title.trim().length >= 5;
  // Solo los campos visibles y obligatorios bloquean el envío
  const customMissing = missingRequiredFields(topicFields, custom);
  const customValid = customMissing.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleValid || pending) return;
    if (!customValid) {
      setShowCustomErrors(true);
      return;
    }
    if (editing && ticket) {
      update.mutate({
        id: ticket.id,
        title: title.trim(),
        category: category === NONE ? null : category,
        priority,
        urgency: urgency === NONE ? null : urgency,
        impact: impact === NONE ? null : impact,
        description: description.trim() || null,
        assetId: assetId === NONE ? null : assetId,
      });
    } else {
      create.mutate({
        title: title.trim(),
        type,
        category: category === NONE ? null : category,
        priority,
        urgency: urgency === NONE ? null : urgency,
        impact: impact === NONE ? null : impact,
        description: description.trim() || null,
        requesterId: !externo && requesterId !== NONE ? requesterId : null,
        requesterName: externo ? externoName.trim() || null : null,
        requesterEmail: externo ? externoEmail.trim().toLowerCase() || null : null,
        assetId: assetId === NONE ? null : assetId,
        siteId: siteId === NONE ? null : siteId,
        departmentId: departmentId === NONE ? null : departmentId,
        helpTopicId: helpTopicId === NONE ? null : helpTopicId,
        teamId: teamId === NONE ? null : teamId,
        source,
        // multiselect → "a, b" · checkbox → "Sí" (el backend espera strings)
        customFields: serializeCustomFields(custom, topicFields),
        // v4.8 (RF-164): jerarquía — cuid del padre elegido (o null)
        parentId: parentTicket?.id ?? null,
      });
    }
  };

  const assetOption = (a: Asset) => {
    const bm = [a.brand, a.model].filter(Boolean).join(" ");
    const tipo = lbl(ASSET_TYPES, a.type);
    return bm ? `${a.code} · ${bm} (${tipo})` : `${a.code} (${tipo})`;
  };

  const setCustomField = (key: string, value: CustomFieldValue) =>
    setCustom((prev) => ({ ...prev, [key]: value }));

  return (
    <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="tkt-title">Título *</Label>
        <Input
          id="tkt-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Describe brevemente el problema o solicitud"
          maxLength={140}
          required
          aria-invalid={!titleValid}
        />
        {!titleValid && title.length > 0 && (
          <p className="text-xs text-destructive">El título debe tener al menos 5 caracteres.</p>
        )}
      </div>

      {!editing && (
        <div className="grid gap-2">
          <Label htmlFor="tkt-topic">Tema de ayuda</Label>
          <Select
            value={helpTopicId}
            onValueChange={(v) => {
              setHelpTopicId(v);
              // El tema de ayuda sugiere prioridad y departamento si el usuario no los cambió
              const topic = topics.find((t) => t.id === v);
              if (topic && !editing) {
                if (!touchedPriority) setPriority(topic.priority);
                if (topic.departmentId && departmentId === NONE) setDepartmentId(topic.departmentId);
              }
            }}
          >
            <SelectTrigger id="tkt-topic">
              <SelectValue placeholder="Sin tema" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Sin tema</SelectItem>
              {topics.filter((t) => t.active).map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                  {t.slaPlan ? ` · SLA ${t.slaPlan.graceHours}h` : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selectedTopic?.description && (
            <p className="text-xs text-muted-foreground">{selectedTopic.description}</p>
          )}
        </div>
      )}

      {!editing && (
        <div className="grid gap-2">
          <Label htmlFor="tkt-type">Tipo *</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id="tkt-type">
              <SelectValue placeholder="Tipo" />
            </SelectTrigger>
            <SelectContent>
              {ticketTypeOptions.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="grid gap-2">
        <Label htmlFor="tkt-category">Categoría</Label>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger id="tkt-category">
            <SelectValue placeholder="Categoría" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Sin categoría</SelectItem>
            {ticketCategoryOptions.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="tkt-priority">
          Prioridad{" "}
          {!editing && selectedTopic
            ? "(sugerida por el tema)"
            : suggestedPriority && !touchedPriority
              ? "(sugerida por la matriz)"
              : "*"}
        </Label>
        <div className="flex items-center gap-2">
          <Select
            value={priority}
            onValueChange={(v) => {
              setTouchedPriority(true);
              setPriority(v);
            }}
          >
            <SelectTrigger id="tkt-priority" className="flex-1">
              <SelectValue placeholder="Prioridad" />
            </SelectTrigger>
            <SelectContent>
              {priorityOptions.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {suggestedPriority && (
            <Badge
              variant="outline"
              className={cn("shrink-0 whitespace-nowrap", priorityBadge[suggestedPriority] ?? "")}
              title="Según la matriz urgencia x impacto configurada (Administración → Centro de ayuda → Prioridades)"
            >
              Matriz: {lbl(PRIORITIES, suggestedPriority)}
            </Badge>
          )}
        </div>
      </div>

      {/* (v4.5.0, RF-124a) Ejes ITIL: urgencia x impacto alimentan la matriz */}
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="tkt-urgency">Urgencia</Label>
            {/* (v4.5.1, RF-130) la urgencia alimenta la matriz que sugiere la prioridad */}
            <HelpTerm slug="matriz-prioridades" />
          </div>
          <Select value={urgency} onValueChange={setUrgency}>
            <SelectTrigger id="tkt-urgency">
              <SelectValue placeholder="Sin definir" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Sin definir</SelectItem>
              {Object.entries(TICKET_URGENCY).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="tkt-impact">Impacto</Label>
          <Select value={impact} onValueChange={setImpact}>
            <SelectTrigger id="tkt-impact">
              <SelectValue placeholder="Sin definir" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Sin definir</SelectItem>
              {Object.entries(TICKET_IMPACT).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="tkt-asset">Activo vinculado</Label>
        <Select value={assetId} onValueChange={setAssetId}>
          <SelectTrigger id="tkt-asset">
            <SelectValue placeholder="Sin activo" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Sin activo</SelectItem>
            {assets.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {assetOption(a)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {!editing && (
        <>
          {/* ---- Solicitante con búsqueda (RF-118.4) ---- */}
          <div className="grid gap-2">
            <Label htmlFor="tkt-requester">Solicitante</Label>
            {!externo ? (
              <div className="flex gap-2">
                <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      id="tkt-requester"
                      variant="outline"
                      role="combobox"
                      aria-expanded={pickerOpen}
                      className="h-9 flex-1 justify-between font-normal"
                    >
                      <span className="truncate">
                        {requesterId === NONE
                          ? "Buscar persona…"
                          : (users.data?.data ?? []).find((u) => u.id === requesterId)?.name ?? "Buscar persona…"}
                      </span>
                      <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[22rem] p-0" align="start">
                    <Command shouldFilter={false}>
                      <CommandInput
                        value={pickerQuery}
                        onValueChange={setPickerQuery}
                        placeholder="Nombre, correo o puesto…"
                      />
                      <CommandList>
                        <CommandEmpty>
                          {pickerQuery.trim().length >= 2 ? (
                            <span>
                              Sin resultados para «{pickerQuery.trim()}».
                              {" "}Puedes registrar a {""}
                              <button
                                type="button"
                                className="font-medium underline underline-offset-2"
                                onClick={() => {
                                  setExternoName(pickerQuery.trim());
                                  setExterno(true);
                                  setPickerOpen(false);
                                }}
                              >
                                otra persona sin cuenta
                              </button>
                              .
                            </span>
                          ) : (
                            "Escribe al menos 2 caracteres…"
                          )}
                        </CommandEmpty>
                        <CommandGroup heading="Personas">
                          {(users.data?.data ?? [])
                            .filter((u) => {
                              const q = pickerQuery.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                u.name.toLowerCase().includes(q) ||
                                u.email.toLowerCase().includes(q) ||
                                (u.position ?? "").toLowerCase().includes(q)
                              );
                            })
                            .slice(0, 40)
                            .map((u) => (
                              <CommandItem
                                key={u.id}
                                value={u.id}
                                onSelect={() => {
                                  setRequesterId(u.id);
                                  setPickerOpen(false);
                                  setPickerQuery("");
                                }}
                              >
                                <Search className="h-3.5 w-3.5 shrink-0 opacity-40" aria-hidden="true" />
                                <span className="flex min-w-0 flex-1 flex-col">
                                  <span className="truncate font-medium">{u.name}</span>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {u.email}
                                    {u.position ? ` · ${u.position}` : ""}
                                  </span>
                                </span>
                                <Badge variant="outline" className="ml-1 shrink-0 text-[10px] font-normal">
                                  {lbl(USER_ROLES, u.role)}
                                </Badge>
                              </CommandItem>
                            ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 shrink-0 gap-1.5"
                  onClick={() => {
                    setExterno(true);
                    setRequesterId(NONE);
                  }}
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Otra persona</span>
                </Button>
              </div>
            ) : (
              <div className="grid gap-2 rounded-lg border border-dashed p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Solicitante sin cuenta (se vinculará por su correo)
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 gap-1 px-2 text-xs"
                    onClick={() => {
                      setExterno(false);
                      setExternoName("");
                      setExternoEmail("");
                    }}
                  >
                    <X className="h-3 w-3" aria-hidden="true" /> Elegir de la lista
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    aria-label="Nombre del solicitante"
                    placeholder="Nombre completo"
                    value={externoName}
                    onChange={(e) => setExternoName(e.target.value)}
                    maxLength={80}
                  />
                  <Input
                    aria-label="Correo del solicitante"
                    type="email"
                    placeholder="correo@empresa.com"
                    value={externoEmail}
                    onChange={(e) => setExternoEmail(e.target.value)}
                  />
                </div>
              </div>
            )}
          </div>

          {/* ---- Creado por (RF-118): informativo, viene de la sesión ---- */}
          <div className="grid gap-2">
            <Label htmlFor="tkt-createdby">Creado por</Label>
            <div
              id="tkt-createdby"
              className="flex h-9 items-center gap-2 rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground"
            >
              <span className="font-medium text-foreground">{session?.name ?? "—"}</span>
              <Badge variant="outline" className="text-[10px] font-normal">
                {session?.isRoot || session?.role === "admin" ? "Administrador" : session?.role === "agente" ? "Agente" : "—"}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Queda registrado como creador del ticket; el solicitante es quien necesita el servicio.
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tkt-source">Canal de entrada</Label>
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger id="tkt-source">
                <SelectValue placeholder="Canal" />
              </SelectTrigger>
              <SelectContent>
                {ticketSourceOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tkt-team">Equipo asignado</Label>
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger id="tkt-team">
                <SelectValue placeholder="Sin equipo" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Sin equipo</SelectItem>
                {(teamsQ.data?.data ?? []).filter((t) => t.active).map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tkt-site">Sede</Label>
            <Select value={siteId} onValueChange={setSiteId}>
              <SelectTrigger id="tkt-site">
                <SelectValue placeholder="Sin sede" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Sin sede</SelectItem>
                {(sites.data?.data ?? []).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tkt-department">Departamento</Label>
            <Select value={departmentId} onValueChange={setDepartmentId}>
              <SelectTrigger id="tkt-department">
                <SelectValue placeholder="Sin departamento" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Sin departamento</SelectItem>
                {(departments.data?.data ?? []).map((d) => (
                  <SelectItem key={d.id} value={d.id}>
                    {d.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* ---- v4.8 (RF-164): jerarquía — ticket padre opcional ---- */}
          <fieldset className="grid gap-2 rounded-lg border p-3 sm:col-span-2">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Ticket padre (opcional)
            </legend>
            {parentTicket ? (
              <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2">
                <span className="flex min-w-0 items-center gap-2 text-sm">
                  <Badge variant="outline" className="shrink-0 font-mono text-xs">
                    {parentTicket.code}
                  </Badge>
                  <span className="truncate" title={parentTicket.title}>
                    {parentTicket.title}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 shrink-0 gap-1 px-2 text-xs"
                  onClick={() => setParentTicket(null)}
                  aria-label="Quitar ticket padre"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" /> Quitar
                </Button>
              </div>
            ) : (
              <Popover open={parentPickerOpen} onOpenChange={setParentPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="tkt-parent"
                    variant="outline"
                    role="combobox"
                    aria-expanded={parentPickerOpen}
                    className="h-9 justify-between font-normal"
                  >
                    <span className="truncate">Buscar por código o título…</span>
                    <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[22rem] p-0" align="start">
                  <Command shouldFilter={false}>
                    <CommandInput
                      value={parentQuery}
                      onValueChange={setParentQuery}
                      placeholder="TKT-0001 o palabras del título…"
                    />
                    <CommandList>
                      <CommandEmpty>
                        {parentSearching
                          ? "Buscando…"
                          : parentQuery.trim().length >= 2
                            ? `Sin resultados para «${parentQuery.trim()}»`
                            : "Escribe al menos 2 caracteres…"}
                      </CommandEmpty>
                      <CommandGroup heading="Tickets">
                        {parentSearching && parentResults.length === 0 && (
                          <div
                            className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground"
                            aria-busy="true"
                          >
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Buscando…
                          </div>
                        )}
                        {parentResults.map((tk) => (
                          <CommandItem
                            key={tk.id}
                            value={tk.id}
                            onSelect={() => {
                              setParentTicket({ id: tk.id, code: tk.code, title: tk.title });
                              setParentPickerOpen(false);
                              setParentQuery("");
                              setParentResults([]);
                            }}
                          >
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-sm font-medium">
                                <span className="font-mono text-xs">{tk.code}</span> — {tk.title}
                              </span>
                              <span className="truncate text-xs text-muted-foreground">
                                {lbl(TICKET_STATUS, tk.status)}
                              </span>
                            </span>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            )}
            <p className="text-[11px] text-muted-foreground">
              Crea este ticket como hijo de otro (p. ej. un cambio con subtareas). Podrás cambiar
              el vínculo después en el detalle, pestaña Avanzado.
            </p>
          </fieldset>
        </>
      )}

      <div className="grid gap-2 sm:col-span-2">
        <Label htmlFor="tkt-description">Descripción</Label>
        <Textarea
          id="tkt-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Detalla el contexto, pasos para reproducir, impacto…"
          rows={4}
          maxLength={4000}
        />
      </div>

      {/* ---- Campos personalizados del tema de ayuda (Custom Forms v2) ---- */}
      {!editing && topicFields.length > 0 && (
        <fieldset className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 sm:col-span-2">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Datos adicionales · {selectedTopic?.name}
          </legend>
          <CustomFieldsRuntime
            fields={topicFields}
            values={custom}
            onChange={setCustomField}
            idPrefix="tkt-cf"
            showErrors={showCustomErrors}
            className="grid gap-1.5"
          />
          {showCustomErrors && !customValid && (
            <p className="text-xs text-destructive sm:col-span-2">
              Completa los campos obligatorios: {customMissing.map((f) => f.label).join(", ")}.
            </p>
          )}
          <p className="text-[11px] text-muted-foreground sm:col-span-2">
            Los campos condicionales aparecen según tus respuestas.
          </p>
        </fieldset>
      )}

      <DialogFooter className="gap-2 sm:col-span-2">
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          Cancelar
        </Button>
        <Button type="submit" disabled={!titleValid || pending}>
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Save className="h-4 w-4" aria-hidden="true" />
          )}
          {editing ? "Guardar cambios" : "Crear ticket"}
        </Button>
      </DialogFooter>
    </form>
  );
}
