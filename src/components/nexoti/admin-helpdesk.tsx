"use client";
// Nexo TI — Administración de la mesa de servicio (estilo osTicket)
// Temas de ayuda (con enrutamiento y campos personalizados), planes SLA,
// equipos de agentes, respuestas guardadas, filtros de tickets y acceso al
// portal (v4.4.6: modalidades autenticados/públicos).
// v4.5.0: módulos de texto «::keyword» (RF-123) y matriz de prioridad ITIL
// urgencia × impacto editable (RF-124a).
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, BookMarked, Check, ClipboardList, DoorOpen, Filter, Globe, Grid3x3, ListChecks,
  Loader2, Lock, MessageSquareText, Pencil, Plus, RefreshCw, RotateCcw, Save, Search, ShieldAlert,
  Star, TextCursorInput, ThumbsDown, ThumbsUp, Timer, Trash2, Users, Zap,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { PriorityMatrixEditor } from "@/components/nexoti/priority-matrix-editor";
import { StatusBadge } from "@/components/nexoti/status-badge";
import {
  DEFAULT_PRIORITY_MATRIX, FILTER_FIELDS, FILTER_OPS, PRIORITIES, filterFieldOptions,
  filterOpOptions, label as lbl, priorityBadge, priorityOptions,
} from "@/lib/nexoti/constants";
import { parseSpecs } from "@/lib/nexoti/api";
import { apiGet, apiPut, fmtDate } from "@/lib/nexoti/api";
import {
  PORTAL_ACCESS_MODE_INFO, PORTAL_CAPABILITY_MATRIX, PORTAL_ACCESS_DEFAULT,
  type PortalAccessMode,
} from "@/lib/nexoti/portal-access";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import { cn } from "@/lib/utils";
import type {
  CannedResponse, Department, HelpTopic, ListResponse, SlaPlan, Team, TextModule, TicketFilter,
  TicketFilterActions, TicketFilterRule, User,
} from "@/lib/nexoti/types";

const NONE = "__none__";
const activeBadge = "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900";
const inactiveBadge = "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

interface FormFieldDef {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | "number" | "date";
  required: boolean;
  options: string[];
}

export function HelpdeskAdmin() {
  return (
    <Tabs defaultValue="portal" className="space-y-4">
      <TabsList className="h-auto w-full flex-wrap gap-1 sm:w-auto">
        <TabsTrigger value="portal" className="gap-1.5">
          <DoorOpen className="h-4 w-4" aria-hidden="true" /> Portal
        </TabsTrigger>
        <TabsTrigger value="topics" className="gap-1.5">
          <BookMarked className="h-4 w-4" aria-hidden="true" /> Temas de ayuda
        </TabsTrigger>
        <TabsTrigger value="sla" className="gap-1.5">
          <Timer className="h-4 w-4" aria-hidden="true" /> Planes SLA
        </TabsTrigger>
        <TabsTrigger value="teams" className="gap-1.5">
          <Users className="h-4 w-4" aria-hidden="true" /> Equipos
        </TabsTrigger>
        <TabsTrigger value="canned" className="gap-1.5">
          <Zap className="h-4 w-4" aria-hidden="true" /> Respuestas guardadas
        </TabsTrigger>
        <TabsTrigger value="filters" className="gap-1.5">
          <Filter className="h-4 w-4" aria-hidden="true" /> Filtros
        </TabsTrigger>
        <TabsTrigger value="modules" className="gap-1.5">
          <TextCursorInput className="h-4 w-4" aria-hidden="true" /> Módulos de texto
        </TabsTrigger>
        <TabsTrigger value="priority" className="gap-1.5">
          <Grid3x3 className="h-4 w-4" aria-hidden="true" /> Prioridades
        </TabsTrigger>
        <TabsTrigger value="feedback" className="gap-1.5">
          <Star className="h-4 w-4" aria-hidden="true" /> Valoraciones
        </TabsTrigger>
      </TabsList>
      <TabsContent value="portal"><PortalAccessAdmin /></TabsContent>
      <TabsContent value="topics"><TopicsAdmin /></TabsContent>
      <TabsContent value="sla"><SlaAdmin /></TabsContent>
      <TabsContent value="teams"><TeamsAdmin /></TabsContent>
      <TabsContent value="canned"><CannedAdmin /></TabsContent>
      <TabsContent value="filters"><FiltersAdmin /></TabsContent>
      <TabsContent value="modules"><TextModulesAdmin /></TabsContent>
      <TabsContent value="priority"><PriorityAdmin /></TabsContent>
      <TabsContent value="feedback"><FeedbackDocsAdmin /></TabsContent>
    </Tabs>
  );
}

/**
 * v4.4.6 (RF-115.2) — Modalidades de acceso del portal del cliente.
 * Radio-cards explicadas + matriz de capacidades; guardado con PUT /api/settings
 * (solo admins) e invalidación de la caché ["settings"] para que el portal
 * reaccione al instante sin recargar.
 */
function PortalAccessAdmin() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<PortalAccessMode | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGet<{ portal_access_mode?: PortalAccessMode }>("/api/settings")
      .then((res) => { if (alive) setMode(res.portal_access_mode ?? PORTAL_ACCESS_DEFAULT); })
      .catch(() => { if (alive) setMode(PORTAL_ACCESS_DEFAULT); });
    return () => { alive = false; };
  }, []);

  async function save(next: PortalAccessMode) {
    const prev = mode;
    setMode(next); // optimista
    setSaving(true);
    try {
      await apiPut("/api/settings", { portal_access_mode: next });
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["portal-access"] });
      toast.success("Modalidad del portal actualizada", {
        description: `Ahora: ${PORTAL_ACCESS_MODE_INFO.find((m) => m.value === next)?.label}`,
      });
    } catch (e) {
      setMode(prev);
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la modalidad");
    } finally {
      setSaving(false);
    }
  }

  if (mode === null) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Cargando modalidad…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-base font-semibold">Acceso al portal del cliente</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Define si los clientes necesitan una cuenta para reportar incidencias. La
          recomendación es mantener <strong>Autenticados y públicos</strong>: nadie queda
          bloqueado por no tener cuenta, y quien la tiene disfruta del historial completo.
        </p>
      </div>

      <div role="radiogroup" aria-label="Modalidad de acceso del portal" className="grid gap-3 md:grid-cols-3">
        {PORTAL_ACCESS_MODE_INFO.map((m) => {
          const active = mode === m.value;
          return (
            <button
              key={m.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={saving}
              onClick={() => { if (!active) save(m.value); }}
              className={cn(
                "group flex flex-col gap-2 rounded-xl border p-4 text-left transition-colors disabled:opacity-60",
                active
                  ? "border-nx-accent bg-nx-accent/5 ring-1 ring-nx-accent"
                  : "border-border bg-card hover:border-nx-accent/50 hover:bg-nx-accent/5"
              )}
            >
              <span className="flex items-center justify-between">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-nx-accent/10 text-nx-accent">
                  {m.value === "authenticated" ? <Lock className="h-4.5 w-4.5" aria-hidden="true" />
                    : m.value === "public" ? <Globe className="h-4.5 w-4.5" aria-hidden="true" />
                    : <DoorOpen className="h-4.5 w-4.5" aria-hidden="true" />}
                </span>
                {active && (
                  <span className="flex items-center gap-1 rounded-full bg-nx-accent px-2 py-0.5 text-[11px] font-semibold text-white">
                    <Check className="h-3 w-3" aria-hidden="true" /> Activa
                  </span>
                )}
              </span>
              <span className="font-semibold">{m.label}</span>
              <span className="text-xs font-medium text-nx-accent">{m.hint}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{m.detail}</span>
            </button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <caption className="sr-only">Capacidades del portal con y sin cuenta</caption>
          <thead className="bg-muted/50">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Funcionalidad</th>
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Con cuenta</th>
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Sin cuenta</th>
            </tr>
          </thead>
          <tbody>
            {PORTAL_CAPABILITY_MATRIX.map((row) => (
              <tr key={row.capability} className="border-t">
                <th scope="row" className="px-4 py-2 text-left font-normal">{row.capability}</th>
                <td className="px-4 py-2"><Badge className="bg-nx-success/15 text-nx-success border-nx-success/30 border">{row.authenticated}</Badge></td>
                <td className="px-4 py-2"><Badge variant="outline">{row.anonymous}</Badge></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Los tickets creados sin cuenta quedan vinculados a la identidad del correo (verificada
        al usar el enlace privado) para evitar duplicados y suplantaciones.
      </p>
    </div>
  );
}

// ==================== Temas de ayuda ====================

function TopicsAdmin() {
  const q = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");
  const deptsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const slasQ = useList<ListResponse<SlaPlan>>(["sla-plans"], "/api/sla-plans");
  const remove = useRemove("/api/help-topics", ["help-topics"], { onSuccessMessage: "Tema eliminado" });
  const [editing, setEditing] = useState<HelpTopic | null>(null);
  const [open, setOpen] = useState(false);

  const topics = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Los temas enrutan los tickets hacia un departamento, prioridad y SLA; pueden definir
          campos personalizados y mostrarse en el portal del cliente.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo tema
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : topics.length === 0 ? (
        <EmptyState icon={<BookMarked className="h-8 w-8" aria-hidden="true" />} title="Sin temas de ayuda" description="Crea el primer tema para enrutar los tickets." />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tema</TableHead>
                  <TableHead className="hidden md:table-cell">Prioridad</TableHead>
                  <TableHead className="hidden md:table-cell">SLA</TableHead>
                  <TableHead className="hidden lg:table-cell">Departamento</TableHead>
                  <TableHead className="hidden sm:table-cell">Tickets</TableHead>
                  <TableHead className="w-24">Estado</TableHead>
                  <TableHead className="w-20 text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {topics.map((t) => (
                  <TableRow key={t.id} className={cn(!t.active && "opacity-60")}>
                    <TableCell>
                      <p className="font-medium">{t.name}</p>
                      <p className="max-w-[220px] truncate text-xs text-muted-foreground" title={t.description ?? ""}>
                        {t.description ?? "—"}
                        {t.formFields ? ` · ${parseSpecs(t.formFields)?.length ?? 0} campo(s) custom` : ""}
                      </p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm">
                      {t.slaPlan ? `${t.slaPlan.graceHours} h` : "—"}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-sm">
                      {t.departmentId
                        ? deptsQ.data?.data.find((d) => d.id === t.departmentId)?.name ?? "—"
                        : "—"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-sm tabular-nums">{t._count?.tickets ?? 0}</TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <Badge variant="outline" className={t.active ? activeBadge : inactiveBadge}>
                          {t.active ? "Activo" : "Inactivo"}
                        </Badge>
                        <Badge variant="outline" className={t.isPublic ? "bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-900" : inactiveBadge}>
                          {t.isPublic ? "Público" : "Interno"}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(t); setOpen(true); }} aria-label={`Editar ${t.name}`}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate(t.id)} disabled={remove.isPending} aria-label={`Eliminar ${t.name}`}>
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <TopicFormDialog
        open={open}
        onOpenChange={setOpen}
        topic={editing}
        departments={deptsQ.data?.data ?? []}
        slaPlans={slasQ.data?.data ?? []}
      />
    </div>
  );
}

function TopicFormDialog({
  open, onOpenChange, topic, departments, slaPlans,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  topic: HelpTopic | null;
  departments: Department[];
  slaPlans: SlaPlan[];
}) {
  const editing = !!topic;
  const [name, setName] = useState(topic?.name ?? "");
  const [description, setDescription] = useState(topic?.description ?? "");
  const [departmentId, setDepartmentId] = useState(topic?.departmentId ?? NONE);
  const [priority, setPriority] = useState(topic?.priority ?? "media");
  const [slaPlanId, setSlaPlanId] = useState(topic?.slaPlanId ?? NONE);
  const [isPublic, setIsPublic] = useState(topic?.isPublic ?? true);
  const [autoRespond, setAutoRespond] = useState(topic?.autoRespond ?? true);
  const [active, setActive] = useState(topic?.active ?? true);
  const [fields, setFields] = useState<FormFieldDef[]>(() => {
    if (!topic?.formFields) return [];
    try {
      const parsed = JSON.parse(topic.formFields) as unknown;
      return Array.isArray(parsed) ? (parsed as FormFieldDef[]) : [];
    } catch {
      return [];
    }
  });

  const create = useCreate("/api/help-topics", ["help-topics"], { onSuccessMessage: "Tema creado", onDone: () => onOpenChange(false) });
  const update = useUpdate("/api/help-topics", ["help-topics"], { onSuccessMessage: "Tema actualizado", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 3 || pending) return;
    const body = {
      name: name.trim(),
      description: description.trim() || null,
      departmentId: departmentId === NONE ? null : departmentId,
      priority,
      slaPlanId: slaPlanId === NONE ? null : slaPlanId,
      isPublic,
      autoRespond,
      active,
      formFields: fields.map((f, i) => ({ ...f, key: f.key || `campo${i + 1}` })),
    };
    if (editing && topic) update.mutate({ id: topic.id, ...body });
    else create.mutate(body);
  };

  const setField = (i: number, patch: Partial<FormFieldDef>) =>
    setFields((prev) => prev.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar tema · ${topic?.name}` : "Nuevo tema de ayuda"}</DialogTitle>
          <DialogDescription>
            Define a dónde se enrutan los tickets de este tema y qué datos adicionales pide.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="tp-name">Nombre *</Label>
            <Input id="tp-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="tp-desc">Descripción</Label>
            <Textarea id="tp-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={280} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="tp-priority">Prioridad sugerida</Label>
            <Select value={priority} onValueChange={setPriority}>
              <SelectTrigger id="tp-priority"><SelectValue /></SelectTrigger>
              <SelectContent>
                {priorityOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="tp-sla">Plan SLA</Label>
            <Select value={slaPlanId} onValueChange={setSlaPlanId}>
              <SelectTrigger id="tp-sla"><SelectValue placeholder="Sin plan" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Sin plan (usa prioridad)</SelectItem>
                {slaPlans.filter((p) => p.active).map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name} · {p.graceHours} h</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="tp-dept">Departamento destino</Label>
            <Select value={departmentId} onValueChange={setDepartmentId}>
              <SelectTrigger id="tp-dept"><SelectValue placeholder="Sin departamento" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Sin departamento</SelectItem>
                {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="tp-public" checked={isPublic} onCheckedChange={setIsPublic} />
            <Label htmlFor="tp-public">Visible en el portal del cliente</Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="tp-auto" checked={autoRespond} onCheckedChange={setAutoRespond} />
            <Label htmlFor="tp-auto">Enviar auto-respuesta</Label>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="tp-active" checked={active} onCheckedChange={setActive} />
            <Label htmlFor="tp-active">Tema activo</Label>
          </div>

          {/* Campos personalizados */}
          <fieldset className="grid gap-2 rounded-lg border p-3 sm:col-span-2">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Campos personalizados
            </legend>
            {fields.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Pide datos extra al cliente con este tema (ej. número de serie, módulo de SAP).
              </p>
            )}
            {fields.map((f, i) => (
              <div key={i} className="grid gap-1.5 rounded-md border p-2 sm:grid-cols-[1fr_130px_auto_1fr_auto] sm:items-end">
                <div className="grid gap-1">
                  <Label className="text-xs">Etiqueta</Label>
                  <Input value={f.label} onChange={(e) => setField(i, { label: e.target.value })} maxLength={80} />
                </div>
                <div className="grid gap-1">
                  <Label className="text-xs">Tipo</Label>
                  <Select value={f.type} onValueChange={(v) => setField(i, { type: v as FormFieldDef["type"] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="text">Texto</SelectItem>
                      <SelectItem value="textarea">Texto largo</SelectItem>
                      <SelectItem value="select">Lista</SelectItem>
                      <SelectItem value="number">Número</SelectItem>
                      <SelectItem value="date">Fecha</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <label className="flex items-center gap-1.5 pb-2 text-xs">
                  <Checkbox checked={f.required} onCheckedChange={(v) => setField(i, { required: v === true })} />
                  Obligatorio
                </label>
                {f.type === "select" ? (
                  <div className="grid gap-1">
                    <Label className="text-xs">Opciones (coma)</Label>
                    <Input value={f.options.join(", ")} onChange={(e) => setField(i, { options: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} />
                  </div>
                ) : <div />}
                <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" onClick={() => setFields((prev) => prev.filter((_, idx) => idx !== i))} aria-label="Quitar campo">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setFields((prev) => [...prev, { key: "", label: "", type: "text", required: false, options: [] }])}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Agregar campo
            </Button>
          </fieldset>

          <DialogFooter className="gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={name.trim().length < 3 || pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar cambios" : "Crear tema"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Planes SLA ====================

function SlaAdmin() {
  const q = useList<ListResponse<SlaPlan>>(["sla-plans"], "/api/sla-plans");
  const remove = useRemove("/api/sla-plans", ["sla-plans"], { onSuccessMessage: "Plan eliminado" });
  const [editing, setEditing] = useState<SlaPlan | null>(null);
  const [open, setOpen] = useState(false);

  const plans = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Períodos de gracia por prioridad. El barrido automático escala los tickets vencidos
          (baja → media → alta → crítica) y notifica al solicitante.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo plan
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={4} />
      ) : plans.length === 0 ? (
        <EmptyState icon={<Timer className="h-8 w-8" aria-hidden="true" />} title="Sin planes SLA" />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead className="w-28">Gracia</TableHead>
                <TableHead className="hidden sm:table-cell">Escalamiento</TableHead>
                <TableHead className="hidden md:table-cell">Temas vinculados</TableHead>
                <TableHead className="w-24">Estado</TableHead>
                <TableHead className="w-20 text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {plans.map((p) => (
                <TableRow key={p.id} className={cn(!p.active && "opacity-60")}>
                  <TableCell>
                    <p className="font-medium">{p.name}</p>
                    <p className="max-w-[260px] truncate text-xs text-muted-foreground" title={p.description ?? ""}>{p.description ?? "—"}</p>
                  </TableCell>
                  <TableCell className="font-mono text-sm">{p.graceHours} h</TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <Badge variant="outline" className={p.escalate ? activeBadge : inactiveBadge}>
                      {p.escalate ? "Automático" : "Sin escalar"}
                    </Badge>
                  </TableCell>
                  <TableCell className="hidden md:table-cell text-sm tabular-nums">{p._count?.helpTopics ?? 0}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={p.active ? activeBadge : inactiveBadge}>
                      {p.active ? "Activo" : "Inactivo"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(p); setOpen(true); }} aria-label={`Editar ${p.name}`}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate(p.id)} disabled={remove.isPending} aria-label={`Eliminar ${p.name}`}>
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

      <SlaFormDialog open={open} onOpenChange={setOpen} plan={editing} />
    </div>
  );
}

function SlaFormDialog({ open, onOpenChange, plan }: {
  open: boolean; onOpenChange: (o: boolean) => void; plan: SlaPlan | null;
}) {
  const editing = !!plan;
  const [name, setName] = useState(plan?.name ?? "");
  const [description, setDescription] = useState(plan?.description ?? "");
  const [graceHours, setGraceHours] = useState(String(plan?.graceHours ?? 24));
  const [escalate, setEscalate] = useState(plan?.escalate ?? true);
  const [active, setActive] = useState(plan?.active ?? true);

  const create = useCreate("/api/sla-plans", ["sla-plans"], { onSuccessMessage: "Plan creado", onDone: () => onOpenChange(false) });
  const update = useUpdate("/api/sla-plans", ["sla-plans"], { onSuccessMessage: "Plan actualizado", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const hours = parseInt(graceHours, 10);
    if (name.trim().length < 3 || isNaN(hours) || hours < 1 || pending) return;
    const body = { name: name.trim(), description: description.trim() || null, graceHours: hours, escalate, active };
    if (editing && plan) update.mutate({ id: plan.id, ...body });
    else create.mutate(body);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar plan · ${plan?.name}` : "Nuevo plan SLA"}</DialogTitle>
          <DialogDescription>Define el tiempo máximo de atención.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="sla-name">Nombre *</Label>
            <Input id="sla-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="sla-desc">Descripción</Label>
            <Textarea id="sla-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={280} />
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="sla-hours">Período de gracia (horas) *</Label>
              <Input id="sla-hours" type="number" min="1" max="8760" value={graceHours} onChange={(e) => setGraceHours(e.target.value)} required />
            </div>
            <div className="flex flex-col gap-3 pt-6">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={escalate} onCheckedChange={setEscalate} id="sla-esc" /> Escalar al vencer
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={active} onCheckedChange={setActive} id="sla-act" /> Activo
              </label>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar" : "Crear plan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Equipos ====================

function TeamsAdmin() {
  const q = useList<ListResponse<Team>>(["teams"], "/api/teams");
  const remove = useRemove("/api/teams", ["teams"], { onSuccessMessage: "Equipo eliminado" });
  const [editing, setEditing] = useState<Team | null>(null);
  const [open, setOpen] = useState(false);

  const teams = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Organiza agentes en equipos para distribuir la carga de la mesa de servicio.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo equipo
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={3} cols={4} />
      ) : teams.length === 0 ? (
        <EmptyState icon={<Users className="h-8 w-8" aria-hidden="true" />} title="Sin equipos" />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {teams.map((t) => (
            <div key={t.id} className={cn("rounded-lg border bg-card p-4", !t.active && "opacity-60")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{t.name}</p>
                  <p className="truncate text-xs text-muted-foreground" title={t.notes ?? ""}>{t.notes ?? "—"}</p>
                </div>
                <Badge variant="outline" className={t.active ? activeBadge : inactiveBadge}>
                  {t.active ? "Activo" : "Inactivo"}
                </Badge>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {(t.members ?? []).map((m) => (
                  <Badge key={m.id} variant="secondary" className="font-normal">{m.user.name}</Badge>
                ))}
                {(t.members ?? []).length === 0 && (
                  <span className="text-xs text-muted-foreground">Sin miembros</span>
                )}
              </div>
              <div className="mt-3 flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {t._count?.tickets ?? 0} ticket(s) asignado(s)
                </p>
                <div className="flex gap-1">
                  <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(t); setOpen(true); }} aria-label={`Editar ${t.name}`}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate(t.id)} disabled={remove.isPending} aria-label={`Eliminar ${t.name}`}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <TeamFormDialog open={open} onOpenChange={setOpen} team={editing} />
    </div>
  );
}

function TeamFormDialog({ open, onOpenChange, team }: {
  open: boolean; onOpenChange: (o: boolean) => void; team: Team | null;
}) {
  const editing = !!team;
  const usersQ = useList<ListResponse<User>>(["users"], "/api/users", { role: "agente" });
  const [name, setName] = useState(team?.name ?? "");
  const [notes, setNotes] = useState(team?.notes ?? "");
  const [memberIds, setMemberIds] = useState<string[]>(
    () => (team?.members ?? []).map((m) => m.user.id)
  );
  const [active, setActive] = useState(team?.active ?? true);

  const create = useCreate("/api/teams", ["teams"], { onSuccessMessage: "Equipo creado", onDone: () => onOpenChange(false) });
  const update = useUpdate("/api/teams", ["teams"], { onSuccessMessage: "Equipo actualizado", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const agents = usersQ.data?.data ?? [];
  const toggleMember = (id: string, on: boolean) =>
    setMemberIds((prev) => (on ? [...new Set([...prev, id])] : prev.filter((x) => x !== id)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 3 || pending) return;
    const body = { name: name.trim(), notes: notes.trim() || null, active, memberIds };
    if (editing && team) update.mutate({ id: team.id, ...body });
    else create.mutate(body);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar equipo · ${team?.name}` : "Nuevo equipo"}</DialogTitle>
          <DialogDescription>Selecciona los agentes que lo integran.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="tm-name">Nombre *</Label>
            <Input id="tm-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="tm-notes">Notas</Label>
            <Textarea id="tm-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={280} />
          </div>
          <fieldset className="grid gap-2 rounded-lg border p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Miembros</legend>
            {agents.length === 0 ? (
              <p className="text-xs text-muted-foreground">No hay usuarios con rol «agente».</p>
            ) : (
              agents.map((a) => (
                <label key={a.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={memberIds.includes(a.id)}
                    onCheckedChange={(v) => toggleMember(a.id, v === true)}
                    aria-label={`Miembro: ${a.name}`}
                  />
                  {a.name}
                  <span className="text-xs text-muted-foreground">{a.email}</span>
                </label>
              ))
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} id="tm-act" /> Activo
          </label>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar" : "Crear equipo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Respuestas guardadas ====================

function CannedAdmin() {
  const q = useList<ListResponse<CannedResponse>>(["canned"], "/api/canned-responses");
  const remove = useRemove("/api/canned-responses", ["canned"], { onSuccessMessage: "Respuesta eliminada" });
  const [editing, setEditing] = useState<CannedResponse | null>(null);
  const [open, setOpen] = useState(false);

  const items = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Textos predefinidos que los agentes insertan al responder tickets.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva respuesta
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={3} />
      ) : items.length === 0 ? (
        <EmptyState icon={<Zap className="h-8 w-8" aria-hidden="true" />} title="Sin respuestas guardadas" />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Título</TableHead>
                <TableHead className="hidden md:table-cell">Contenido</TableHead>
                <TableHead className="w-24">Estado</TableHead>
                <TableHead className="w-20 text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((c) => (
                <TableRow key={c.id} className={cn(!c.active && "opacity-60")}>
                  <TableCell className="font-medium">{c.title}</TableCell>
                  <TableCell className="hidden max-w-[320px] truncate text-sm text-muted-foreground md:table-cell" title={c.body}>
                    {c.body}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={c.active ? activeBadge : inactiveBadge}>
                      {c.active ? "Activa" : "Inactiva"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(c); setOpen(true); }} aria-label={`Editar ${c.title}`}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate(c.id)} disabled={remove.isPending} aria-label={`Eliminar ${c.title}`}>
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

      <CannedFormDialog open={open} onOpenChange={setOpen} item={editing} />
    </div>
  );
}

function CannedFormDialog({ open, onOpenChange, item }: {
  open: boolean; onOpenChange: (o: boolean) => void; item: CannedResponse | null;
}) {
  const editing = !!item;
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [active, setActive] = useState(item?.active ?? true);

  const create = useCreate("/api/canned-responses", ["canned"], { onSuccessMessage: "Respuesta creada", onDone: () => onOpenChange(false) });
  const update = useUpdate("/api/canned-responses", ["canned"], { onSuccessMessage: "Respuesta actualizada", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3 || body.trim().length < 5 || pending) return;
    const payload = { title: title.trim(), body: body.trim(), active };
    if (editing && item) update.mutate({ id: item.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar · ${item?.title}` : "Nueva respuesta guardada"}</DialogTitle>
          <DialogDescription>Texto listo para insertar en la respuesta de un ticket.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="cr-title">Título *</Label>
            <Input id="cr-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cr-body">Contenido *</Label>
            <Textarea id="cr-body" value={body} onChange={(e) => setBody(e.target.value)} rows={6} maxLength={4000} required />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} id="cr-act" /> Activa
          </label>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar" : "Crear"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Filtros de tickets ====================

function FiltersAdmin() {
  const q = useList<ListResponse<TicketFilter>>(["ticket-filters"], "/api/ticket-filters");
  const remove = useRemove("/api/ticket-filters", ["ticket-filters"], { onSuccessMessage: "Filtro eliminado" });
  const [editing, setEditing] = useState<TicketFilter | null>(null);
  const [open, setOpen] = useState(false);

  const filters = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Reglas que se aplican a cada ticket entrante (correo o portal): si alguna regla
          coincide, se ejecutan las acciones (asignar, priorizar, rechazar…).
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo filtro
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={3} cols={4} />
      ) : filters.length === 0 ? (
        <EmptyState icon={<Filter className="h-8 w-8" aria-hidden="true" />} title="Sin filtros" />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Filtro</TableHead>
                <TableHead className="hidden md:table-cell">Reglas</TableHead>
                <TableHead className="hidden lg:table-cell">Acciones</TableHead>
                <TableHead className="w-24">Estado</TableHead>
                <TableHead className="w-20 text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filters.map((f) => {
                const rules = parseSafe<TicketFilterRule[]>(f.rules);
                const actions = parseSafe<TicketFilterActions>(f.actions);
                return (
                  <TableRow key={f.id} className={cn(!f.active && "opacity-60")}>
                    <TableCell className="font-medium">{f.name}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex max-w-[280px] flex-wrap gap-1">
                        {rules.map((r, i) => (
                          <Badge key={i} variant="secondary" className="font-normal">
                            {lbl(FILTER_FIELDS, r.field)} {lbl(FILTER_OPS, r.op).toLowerCase()} «{r.value}»
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-sm">
                      {actions.reject ? (
                        <Badge variant="outline" className="bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900">
                          <ShieldAlert className="mr-1 h-3 w-3" aria-hidden="true" /> Rechazar
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">
                          {actions.priority ? `→ ${lbl(PRIORITIES, actions.priority)}` : "→ enrutado"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={f.active ? activeBadge : inactiveBadge}>
                        {f.active ? "Activo" : "Inactivo"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(f); setOpen(true); }} aria-label={`Editar ${f.name}`}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate(f.id)} disabled={remove.isPending} aria-label={`Eliminar ${f.name}`}>
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <FilterFormDialog open={open} onOpenChange={setOpen} filter={editing} />
    </div>
  );
}

function parseSafe<T>(json: string): T {
  try { return JSON.parse(json) as T; } catch { return [] as unknown as T; }
}

function FilterFormDialog({ open, onOpenChange, filter }: {
  open: boolean; onOpenChange: (o: boolean) => void; filter: TicketFilter | null;
}) {
  const editing = !!filter;
  const deptsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const teamsQ = useList<ListResponse<Team>>(["teams"], "/api/teams");
  const topicsQ = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");

  const [name, setName] = useState(filter?.name ?? "");
  const [active, setActive] = useState(filter?.active ?? true);
  const [rules, setRules] = useState<TicketFilterRule[]>(
    () => parseSafe<TicketFilterRule[]>(filter?.rules ?? "[]")
  );
  const [actions, setActions] = useState<TicketFilterActions>(
    () => parseSafe<TicketFilterActions>(filter?.actions ?? "{}")
  );

  const create = useCreate("/api/ticket-filters", ["ticket-filters"], { onSuccessMessage: "Filtro creado", onDone: () => onOpenChange(false) });
  const update = useUpdate("/api/ticket-filters", ["ticket-filters"], { onSuccessMessage: "Filtro actualizado", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const setRule = (i: number, patch: Partial<TicketFilterRule>) =>
    setRules((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRules = rules.filter((r) => r.value.trim() !== "");
    if (name.trim().length < 3 || cleanRules.length === 0 || pending) return;
    const body = { name: name.trim(), active, rules: cleanRules, actions };
    if (editing && filter) update.mutate({ id: filter.id, ...body });
    else create.mutate(body);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar filtro · ${filter?.name}` : "Nuevo filtro de tickets"}</DialogTitle>
          <DialogDescription>
            Si <strong>cualquiera</strong> de las reglas coincide con el correo entrante, se
            aplican las acciones configuradas.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
            <div className="grid gap-2">
              <Label htmlFor="fl-name">Nombre *</Label>
              <Input id="fl-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
            </div>
            <label className="flex items-center gap-2 pb-1 text-sm">
              <Switch checked={active} onCheckedChange={setActive} id="fl-act" /> Activo
            </label>
          </div>

          <fieldset className="grid gap-2 rounded-lg border p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Reglas (cualquiera coincide)
            </legend>
            {rules.map((r, i) => (
              <div key={i} className="grid gap-1.5 sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:items-center">
                <Select value={r.field} onValueChange={(v) => setRule(i, { field: v as TicketFilterRule["field"] })}>
                  <SelectTrigger aria-label="Campo"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {filterFieldOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={r.op} onValueChange={(v) => setRule(i, { op: v as TicketFilterRule["op"] })}>
                  <SelectTrigger aria-label="Operador"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {filterOpOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input
                  value={r.value}
                  onChange={(e) => setRule(i, { value: e.target.value })}
                  placeholder="Valor a comparar"
                  maxLength={200}
                  aria-label="Valor"
                />
                <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" onClick={() => setRules((prev) => prev.filter((_, idx) => idx !== i))} aria-label="Quitar regla">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => setRules((prev) => [...prev, { field: "subject", op: "contiene", value: "" }])}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Agregar regla
            </Button>
          </fieldset>

          <fieldset className="grid gap-2 rounded-lg border p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Acciones</legend>
            <label className="flex items-center gap-2 text-sm font-medium text-destructive">
              <Checkbox
                checked={actions.reject ?? false}
                onCheckedChange={(v) => setActions((a) => ({ ...a, reject: v === true }))}
              />
              <ShieldAlert className="h-4 w-4" aria-hidden="true" /> Rechazar el correo (no crea ticket)
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label className="text-xs">Cambiar prioridad a</Label>
                <Select
                  value={actions.priority ?? NONE}
                  onValueChange={(v) => setActions((a) => ({ ...a, priority: v === NONE ? undefined : v }))}
                >
                  <SelectTrigger><SelectValue placeholder="Sin cambio" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin cambio</SelectItem>
                    {priorityOptions.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Asignar tema de ayuda</Label>
                <Select
                  value={actions.helpTopicId ?? NONE}
                  onValueChange={(v) => setActions((a) => ({ ...a, helpTopicId: v === NONE ? null : v }))}
                >
                  <SelectTrigger><SelectValue placeholder="Sin cambio" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin cambio</SelectItem>
                    {topicsQ.data?.data.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>) ?? []}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Asignar equipo</Label>
                <Select
                  value={actions.teamId ?? NONE}
                  onValueChange={(v) => setActions((a) => ({ ...a, teamId: v === NONE ? null : v }))}
                >
                  <SelectTrigger><SelectValue placeholder="Sin cambio" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin cambio</SelectItem>
                    {teamsQ.data?.data.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>) ?? []}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Transferir a departamento</Label>
                <Select
                  value={actions.departmentId ?? NONE}
                  onValueChange={(v) => setActions((a) => ({ ...a, departmentId: v === NONE ? null : v }))}
                >
                  <SelectTrigger><SelectValue placeholder="Sin cambio" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin cambio</SelectItem>
                    {deptsQ.data?.data.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>) ?? []}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </fieldset>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar" : "Crear filtro"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Módulos de texto (v4.5.0, RF-123) ====================

/** Body de POST /api/text-modules (campos que viajan al servidor). */
interface TextModuleBody {
  title: string;
  body: string;
  keyword?: string;
  departmentId?: string | null;
  helpTopicId?: string | null;
  active?: boolean;
}

/** Body parcial de PATCH /api/text-modules (el toggle de la tabla solo envía "active"). */
type TextModulePatchBody = Partial<TextModuleBody>;

function TextModulesAdmin() {
  const q = useList<ListResponse<TextModule>>(["text-modules"], "/api/text-modules");
  const deptsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const topicsQ = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");
  const [editing, setEditing] = useState<TextModule | null>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<TextModule | null>(null);
  const remove = useRemove("/api/text-modules", ["text-modules"], {
    onSuccessMessage: "Módulo eliminado",
    onDone: () => setDeleteTarget(null),
  });
  // Toggle rápido de "Activo" desde la tabla (PATCH parcial directo)
  const toggle = useUpdate<TextModulePatchBody>("/api/text-modules", ["text-modules"], {
    onSuccessMessage: "Módulo actualizado",
  });

  const items = q.data?.data ?? [];
  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return items;
    return items.filter((m) =>
      m.keyword.toLowerCase().includes(s) ||
      m.title.toLowerCase().includes(s) ||
      m.body.toLowerCase().includes(s)
    );
  }, [items, search]);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Fragmentos «::keyword» que los agentes insertan al responder tickets; la visibilidad
          puede acotarse a un departamento o tema de ayuda.
        </p>
        <div className="flex shrink-0 flex-wrap gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar módulo…"
              aria-label="Buscar módulo de texto"
              className="h-9 w-full pl-8 sm:w-52"
            />
          </div>
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo módulo
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<TextCursorInput className="h-8 w-8" aria-hidden="true" />}
          title="Sin módulos de texto"
          description="Crea el primer fragmento «::keyword» para acelerar las respuestas."
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-8 w-8" aria-hidden="true" />}
          title="Sin resultados"
          description="Ningún módulo coincide con la búsqueda."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Keyword</TableHead>
                  <TableHead>Título</TableHead>
                  <TableHead className="hidden lg:table-cell">Cuerpo</TableHead>
                  <TableHead className="hidden md:table-cell">Visibilidad</TableHead>
                  <TableHead className="w-20">Activo</TableHead>
                  <TableHead className="w-20 text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((m) => (
                  <TableRow key={m.id} className={cn(!m.active && "opacity-60")}>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-emerald-700 dark:text-emerald-400">
                      ::{m.keyword}
                    </TableCell>
                    <TableCell className="font-medium">{m.title}</TableCell>
                    <TableCell
                      className="hidden max-w-[280px] truncate text-sm text-muted-foreground lg:table-cell"
                      title={m.body}
                    >
                      {m.body.length > 60 ? `${m.body.slice(0, 60)}…` : m.body}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex max-w-[220px] flex-wrap gap-1">
                        {!m.departmentId && !m.helpTopicId ? (
                          <Badge variant="outline" className="bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-900">
                            Global
                          </Badge>
                        ) : (
                          <>
                            {m.department && (
                              <Badge variant="secondary" className="font-normal" title={`Departamento: ${m.department.name}`}>
                                {m.department.name}
                              </Badge>
                            )}
                            {m.helpTopic && (
                              <Badge variant="outline" className="font-normal" title={`Tema de ayuda: ${m.helpTopic.name}`}>
                                {m.helpTopic.name}
                              </Badge>
                            )}
                          </>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={m.active}
                        onCheckedChange={(v) => toggle.mutate({ id: m.id, active: v })}
                        disabled={toggle.isPending}
                        aria-label={m.active ? `Desactivar módulo ${m.keyword}` : `Activar módulo ${m.keyword}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(m); setOpen(true); }} aria-label={`Editar ${m.title}`}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => setDeleteTarget(m)} disabled={remove.isPending} aria-label={`Eliminar ${m.title}`}>
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <TextModuleFormDialog
        key={editing?.id ?? "new"}
        open={open}
        onOpenChange={setOpen}
        module={editing}
        departments={deptsQ.data?.data ?? []}
        helpTopics={topicsQ.data?.data ?? []}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar módulo ::{deleteTarget?.keyword}?</AlertDialogTitle>
            <AlertDialogDescription>
              El fragmento «{deleteTarget?.title}» dejará de estar disponible para los agentes.
              Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleteTarget) remove.mutate(deleteTarget.id);
              }}
            >
              {remove.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function TextModuleFormDialog({ open, onOpenChange, module, departments, helpTopics }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  module: TextModule | null;
  departments: Department[];
  helpTopics: HelpTopic[];
}) {
  const editing = !!module;
  const [keyword, setKeyword] = useState(module?.keyword ?? "");
  const [title, setTitle] = useState(module?.title ?? "");
  const [body, setBody] = useState(module?.body ?? "");
  const [departmentId, setDepartmentId] = useState(module?.departmentId ?? NONE);
  const [helpTopicId, setHelpTopicId] = useState(module?.helpTopicId ?? NONE);
  const [active, setActive] = useState(module?.active ?? true);

  const create = useCreate<TextModuleBody>("/api/text-modules", ["text-modules"], { onSuccessMessage: "Módulo creado", onDone: () => onOpenChange(false) });
  const update = useUpdate<TextModulePatchBody>("/api/text-modules", ["text-modules"], { onSuccessMessage: "Módulo actualizado", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3 || body.trim().length === 0 || pending) return;
    const payload: TextModuleBody = {
      title: title.trim(),
      body: body.trim(),
      keyword: keyword.trim() || undefined,
      departmentId: departmentId === NONE ? null : departmentId,
      helpTopicId: helpTopicId === NONE ? null : helpTopicId,
      active,
    };
    if (editing && module) update.mutate({ id: module.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar módulo · ::${module?.keyword}` : "Nuevo módulo de texto"}</DialogTitle>
          <DialogDescription>
            Fragmento insertable escribiendo «::keyword» en el compositor de respuestas.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="mod-keyword">Keyword</Label>
              <Input
                id="mod-keyword"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                maxLength={24}
                placeholder="p. ej. reinicio-vpn"
                aria-describedby="mod-keyword-hint"
                disabled={pending}
              />
              <p id="mod-keyword-hint" className="text-xs text-muted-foreground">
                Se genera del título si lo dejas vacío (letras, números y guiones).
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="mod-title">Título *</Label>
              <Input id="mod-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required disabled={pending} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="mod-body">Cuerpo *</Label>
            <Textarea id="mod-body" value={body} onChange={(e) => setBody(e.target.value)} rows={6} maxLength={8000} required disabled={pending} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="mod-dept">Departamento</Label>
              <Select value={departmentId} onValueChange={setDepartmentId} disabled={pending}>
                <SelectTrigger id="mod-dept" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Global</SelectItem>
                  {departments.filter((d) => d.active).map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="mod-topic">Tema de ayuda</Label>
              <Select value={helpTopicId} onValueChange={setHelpTopicId} disabled={pending}>
                <SelectTrigger id="mod-topic" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Todos los temas</SelectItem>
                  {helpTopics.filter((t) => t.active).map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} id="mod-active" disabled={pending} /> Activo
          </label>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={title.trim().length < 3 || body.trim().length === 0 || pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar cambios" : "Crear módulo"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Matriz de prioridad (v4.5.0, RF-124a) ====================

/** Copia profunda de una matriz (para no mutar DEFAULT_PRIORITY_MATRIX). */
function copyMatrix(m: Record<string, Record<string, string>>): Record<string, Record<string, string>> {
  return Object.fromEntries(Object.entries(m).map(([urgency, row]) => [urgency, { ...row }]));
}

/**
 * Matriz ITIL urgencia × impacto: alimenta el editor con el valor de
 * GET /api/settings (priority_matrix) y guarda con PUT /api/settings (admin).
 * "Restaurar por defecto" solo cambia el editor; el usuario revisa y guarda.
 */
function PriorityAdmin() {
  const qc = useQueryClient();
  const [matrix, setMatrix] = useState<Record<string, Record<string, string>> | null>(null);
  const [saved, setSaved] = useState<Record<string, Record<string, string>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    apiGet<{ priority_matrix?: Record<string, Record<string, string>> }>("/api/settings")
      .then((res) => {
        if (!alive) return;
        const m = copyMatrix(res.priority_matrix ?? DEFAULT_PRIORITY_MATRIX);
        setMatrix(m);
        setSaved(m);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : "No se pudo cargar la matriz de prioridad");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [reload]);

  const dirty = !!matrix && !!saved && JSON.stringify(matrix) !== JSON.stringify(saved);

  async function save() {
    if (!matrix || !dirty || saving) return;
    setSaving(true);
    try {
      await apiPut("/api/settings", { priority_matrix: matrix });
      setSaved(matrix);
      qc.invalidateQueries({ queryKey: ["settings"] });
      toast.success("Matriz de prioridad guardada", {
        description: "La sugerencia se aplicará al crear y actualizar tickets.",
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la matriz de prioridad");
    } finally {
      setSaving(false);
    }
  }

  function restoreDefaults() {
    if (loading || saving) return;
    setMatrix(copyMatrix(DEFAULT_PRIORITY_MATRIX));
    toast("Matriz por defecto cargada en el editor", {
      description: "Revisa el resultado y pulsa «Guardar matriz» para aplicarla.",
    });
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Cargando matriz de prioridad…
      </div>
    );
  }

  if (error || !matrix) {
    return (
      <div className="space-y-3 p-6" role="alert">
        <p className="text-sm text-destructive">{error ?? "No se pudo cargar la matriz de prioridad"}</p>
        <Button variant="outline" size="sm" className="w-fit" onClick={() => setReload((n) => n + 1)}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reintentar
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-sm text-muted-foreground">
          La matriz sugiere la prioridad cuando se eligen urgencia e impacto; el valor
          manual siempre prevalece.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={restoreDefaults} disabled={saving}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" /> Restaurar por defecto
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
            Guardar matriz
          </Button>
        </div>
      </div>

      <PriorityMatrixEditor value={matrix} onChange={setMatrix} disabled={saving} />

      {dirty && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400" role="status">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Cambios sin guardar: pulsa «Guardar matriz» para aplicarlos.
        </p>
      )}
    </div>
  );
}

// ==================== Valoraciones de la ayuda (v4.8, RF-161) ====================

/** Comentario público de un documento (GET /api/admin/help/feedback). */
interface FeedbackComentarioAdmin {
  nombre: string;
  util: boolean;
  comentario: string;
  createdAt: string;
}

/** Agregado por documento: contadores + últimos comentarios (máx 50). */
interface FeedbackDocRow {
  docId: string;
  titulo: string;
  utiles: number;
  noUtiles: number;
  comentarios: number;
  listaComentarios: FeedbackComentarioAdmin[];
  ultima: string;
}

interface FeedbackOverview {
  resumen: { totalValoraciones: number; totalComentarios: number; pctUtil: number };
  docs: FeedbackDocRow[];
}

/**
 * Pestaña «Valoraciones»: qué documentos del Centro de ayuda resultan útiles
 * según el widget «¿Te sirvió?» (RF-161). Mini-stats globales + tabla por
 * documento (ordenada por nº de valoraciones) con barra de % útil y diálogo
 * de comentarios por documento — sin llamadas extra: el endpoint agrega y
 * entrega los comentarios en la misma respuesta.
 */
function FeedbackDocsAdmin() {
  const [docComentarios, setDocComentarios] = useState<FeedbackDocRow | null>(null);

  const fbQ = useQuery({
    queryKey: ["admin", "help", "feedback"],
    queryFn: () => apiGet<FeedbackOverview>("/api/admin/help/feedback"),
    staleTime: 30_000,
    retry: 1,
  });

  // Error → toast (aviso a un sistema externo; sin setState en el efecto).
  useEffect(() => {
    if (fbQ.isError) {
      toast.error(
        fbQ.error instanceof Error ? fbQ.error.message : "No se pudo cargar las valoraciones",
      );
    }
  }, [fbQ.isError, fbQ.error]);

  if (fbQ.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true" role="status">
        <span className="sr-only">Cargando valoraciones…</span>
        <div className="grid gap-3 sm:grid-cols-3">
          <TableSkeleton rows={1} cols={1} />
          <TableSkeleton rows={1} cols={1} />
          <TableSkeleton rows={1} cols={1} />
        </div>
        <TableSkeleton rows={4} cols={6} />
      </div>
    );
  }

  if (fbQ.isError || !fbQ.data) {
    return (
      <div className="space-y-3 p-6" role="alert">
        <p className="text-sm text-destructive">
          {fbQ.error instanceof Error ? fbQ.error.message : "No se pudo cargar las valoraciones"}
        </p>
        <Button variant="outline" size="sm" className="w-fit" onClick={() => void fbQ.refetch()}>
          <RotateCcw className="h-4 w-4" aria-hidden="true" /> Reintentar
        </Button>
      </div>
    );
  }

  const { resumen, docs } = fbQ.data;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Qué documentos del Centro de ayuda resultan útiles al equipo, según las
          valoraciones «¿Te sirvió?» que aparecen al final de cada documento.
        </p>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={() => void fbQ.refetch()}
          aria-label="Actualizar valoraciones"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {/* Mini-stats globales */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">Total valoraciones</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{resumen.totalValoraciones}</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">% útil global</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-nx-success">{resumen.pctUtil}%</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">Comentarios</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{resumen.totalComentarios}</p>
        </div>
      </div>

      {docs.length === 0 ? (
        <EmptyState
          icon={<Star className="h-8 w-8" aria-hidden="true" />}
          title="Aún no hay valoraciones"
          description="Invita a tu equipo a opinar en el Centro de ayuda: cada documento termina con «¿Te sirvió este documento?»."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Documento</TableHead>
                <TableHead className="w-16 text-right">Útiles</TableHead>
                <TableHead className="hidden w-20 text-right sm:table-cell">No útiles</TableHead>
                <TableHead className="hidden w-44 md:table-cell">% útil</TableHead>
                <TableHead className="hidden w-24 text-right sm:table-cell">Comentarios</TableHead>
                <TableHead className="hidden text-xs lg:table-cell">Última</TableHead>
                <TableHead className="w-20 text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.map((d) => {
                const total = d.utiles + d.noUtiles;
                const pct = total > 0 ? Math.round((100 * d.utiles) / total) : 0;
                return (
                  <TableRow key={d.docId}>
                    <TableCell>
                      <p className="max-w-[260px] truncate font-medium" title={d.titulo}>{d.titulo}</p>
                      <p className="max-w-[260px] truncate font-mono text-xs text-muted-foreground" title={d.docId}>
                        {d.docId}
                      </p>
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="inline-flex items-center gap-1 font-medium tabular-nums text-nx-success">
                        <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" /> {d.utiles}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-right sm:table-cell">
                      <span className="inline-flex items-center gap-1 font-medium tabular-nums text-nx-danger">
                        <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" /> {d.noUtiles}
                      </span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="flex items-center gap-2">
                        <div
                          className="h-2 w-full overflow-hidden rounded-full bg-muted"
                          role="img"
                          aria-label={`${pct}% de valoraciones útiles`}
                        >
                          <div className="h-full rounded-full bg-nx-success" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="w-9 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                          {pct}%
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-right text-sm tabular-nums sm:table-cell">
                      {d.comentarios}
                    </TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">
                      {fmtDate(d.ultima)}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1.5 px-2.5"
                        onClick={() => setDocComentarios(d)}
                        disabled={d.listaComentarios.length === 0}
                        aria-label={`Ver comentarios de ${d.titulo}`}
                        title={
                          d.listaComentarios.length === 0
                            ? "Sin comentarios escritos"
                            : `Ver comentarios de ${d.titulo}`
                        }
                      >
                        <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                        <span className="hidden md:inline">Ver comentarios</span>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Comentarios del documento seleccionado */}
      <Dialog
        open={docComentarios !== null}
        onOpenChange={(o) => {
          if (!o) setDocComentarios(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="truncate pr-6">Comentarios · {docComentarios?.titulo}</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {docComentarios?.docId} · {docComentarios?.comentarios} comentario(s)
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {docComentarios?.listaComentarios.map((c, i) => (
              <div key={`${c.createdAt}-${i}`} className="rounded-lg border p-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold">{c.nombre}</span>
                  <Badge
                    variant="outline"
                    className={cn(
                      "px-1.5 text-[10px]",
                      c.util
                        ? "border-nx-success/30 bg-nx-success/10 text-nx-success"
                        : "border-nx-danger/30 bg-nx-danger/10 text-nx-danger",
                    )}
                  >
                    {c.util ? "Útil" : "No útil"}
                  </Badge>
                  <span className="ml-auto text-[11px] text-muted-foreground">{fmtDate(c.createdAt)}</span>
                </div>
                <p className="mt-1 break-words leading-relaxed text-muted-foreground">{c.comentario}</p>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
