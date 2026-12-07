"use client";
// Nexo TI — Administración de comunicaciones (capa estilo osTicket):
// 1) Plantillas de correo editables con variables {{ticket.code}}… y vista previa.
// 2) Reglas de baneo (banlist): correos/dominios/asuntos que se rechazan al ingresar.
import { useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle, Ban, Braces, Inbox, Loader2, MailPlus, Pencil, Plus,
  RefreshCw, ScrollText, ShieldAlert, Trash2,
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { MarkdownEditor } from "@/components/nexoti/markdown-editor";
import {
  BAN_RULE_TYPES, EMAIL_TEMPLATE_TYPES, EMAIL_TEMPLATE_VARS, label,
} from "@/lib/nexoti/constants";
import { fmtDateTime } from "@/lib/nexoti/api";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import type { BanRule, EmailTemplate, ListResponse } from "@/lib/nexoti/types";

// ==================== Badges por tipo ====================

const templateTypeBadge: Record<string, string> = {
  autorespuesta: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  asignacion: "border-nx-success/25 bg-nx-success/10 text-nx-success",
  estado: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  sla_vencido: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
  encuesta: "border-primary/25 bg-primary/10 text-primary",
};

const banTypeBadge: Record<string, string> = {
  email: "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  dominio: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  asunto: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger",
};

const inactiveBadge =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

// ==================== Utilidades de plantillas ====================

/** Datos de ejemplo para la vista previa en vivo del editor */
const PREVIEW_VARS: Record<string, string> = {
  "{{ticket.code}}": "TKT-0042",
  "{{ticket.title}}": "Ejemplo: no puedo imprimir",
  "{{ticket.status}}": "En progreso",
  "{{user.name}}": "María",
  "{{sla.dueAt}}": "mañana 14:00",
  "{{portal_url}}": "/",
};

/** Sustituye las variables {{...}} por los datos de ejemplo */
function renderTemplateVars(text: string): string {
  return text.replace(/\{\{[^}]+\}\}/g, (m) => PREVIEW_VARS[m] ?? m);
}

/** Texto con las variables {{...}} resaltadas con estilo código sutil */
function VarText({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <span className={className} title={text}>
      {parts.map((p, i) =>
        /^\{\{[^}]+\}\}$/.test(p) ? (
          <code
            key={i}
            className="mx-0.5 rounded bg-nx-accent/10 px-1 py-px font-mono text-[11px] text-nx-accent"
          >
            {p}
          </code>
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </span>
  );
}

// ==================== Plantillas de correo ====================

export function EmailTemplatesAdmin() {
  const q = useList<ListResponse<EmailTemplate>>(["email-templates"], "/api/email-templates");
  const [editing, setEditing] = useState<EmailTemplate | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<EmailTemplate | null>(null);

  const remove = useRemove("/api/email-templates", ["email-templates"], {
    onSuccessMessage: "Plantilla eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });
  const toggle = useUpdate<{ active: boolean }>(
    "/api/email-templates",
    ["email-templates"],
    { onSuccessMessage: "Plantilla actualizada" }
  );

  const templates = q.data?.data ?? [];
  const usedTypes = templates.map((t) => t.type);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (t: EmailTemplate) => {
    setEditing(t);
    setFormOpen(true);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Asunto y cuerpo de los correos automáticos. Usa variables como{" "}
          <code className="rounded bg-muted px-1 font-mono text-[11px] text-nx-accent">{"{{ticket.code}}"}</code>{" "}
          para personalizar el contenido.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar plantillas">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate} disabled={usedTypes.length >= Object.keys(EMAIL_TEMPLATE_TYPES).length}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva plantilla
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar las plantillas"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : templates.length === 0 ? (
        <EmptyState
          icon={<MailPlus className="h-8 w-8" aria-hidden="true" />}
          title="Sin plantillas de correo"
          description="Crea la primera plantilla para las notificaciones automáticas."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva plantilla
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-44">Tipo</TableHead>
                  <TableHead>Nombre</TableHead>
                  <TableHead className="hidden lg:table-cell min-w-64">Asunto</TableHead>
                  <TableHead className="w-20">Activo</TableHead>
                  <TableHead className="hidden md:table-cell">Actualizada</TableHead>
                  <TableHead className="w-20 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {templates.map((t) => (
                  <TableRow key={t.id} className={t.active ? "" : "opacity-60"}>
                    <TableCell>
                      <Badge variant="outline" className={templateTypeBadge[t.type] ?? inactiveBadge}>
                        {label(EMAIL_TEMPLATE_TYPES, t.type)}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-44">
                      <span className="block truncate font-medium" title={t.name}>{t.name}</span>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <VarText
                        text={t.subject}
                        className="block max-w-72 truncate text-sm text-muted-foreground"
                      />
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={t.active}
                        onCheckedChange={(v) => toggle.mutate({ id: t.id, active: v })}
                        disabled={toggle.isPending}
                        aria-label={`Activar o desactivar ${t.name}`}
                      />
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                      {fmtDateTime(t.updatedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(t)}
                          aria-label={`Editar ${t.name}`}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteTarget(t)}
                          aria-label={`Eliminar ${t.name}`}
                        >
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

      <TemplateDialog
        key={editing?.id ?? "new"}
        open={formOpen}
        onOpenChange={setFormOpen}
        template={editing}
        usedTypes={usedTypes}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar plantilla {deleteTarget?.name ?? ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              Los correos de tipo «{deleteTarget ? label(EMAIL_TEMPLATE_TYPES, deleteTarget.type) : ""}»
              dejarán de enviarse con este contenido. Esta acción no se puede deshacer.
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

function TemplateDialog({
  open, onOpenChange, template, usedTypes,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  template: EmailTemplate | null;
  usedTypes: string[];
}) {
  const editing = !!template;
  const [type, setType] = useState(template?.type ?? "");
  const [name, setName] = useState(template?.name ?? "");
  const [subject, setSubject] = useState(template?.subject ?? "");
  const [body, setBody] = useState(template?.body ?? "");
  const [active, setActive] = useState(template?.active ?? true);

  // Tipos disponibles: al crear, solo los que aún no tienen plantilla
  const freeTypes = Object.entries(EMAIL_TEMPLATE_TYPES).filter(
    ([value]) => editing && value === template?.type ? true : !usedTypes.includes(value)
  );

  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastFieldRef = useRef<"subject" | "body">("body");

  /** Inserta una variable en el último campo enfocado (asunto o cuerpo), en el cursor */
  const insertVar = (v: string) => {
    const isSubject = lastFieldRef.current === "subject";
    const el = isSubject ? subjectRef.current : bodyRef.current;
    if (!el) return;
    // Campo enfocado → en el cursor; sin foco previo → al final (más intuitivo)
    const focused = document.activeElement === el;
    const start = focused ? (el.selectionStart ?? el.value.length) : el.value.length;
    const end = focused ? (el.selectionEnd ?? start) : start;
    const next = el.value.slice(0, start) + v + el.value.slice(end);
    if (isSubject) setSubject(next);
    else setBody(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + v.length, start + v.length);
    });
  };

  const create = useCreate("/api/email-templates", ["email-templates"], {
    onSuccessMessage: "Plantilla creada",
    onDone: () => onOpenChange(false),
  });
  const update = useUpdate("/api/email-templates", ["email-templates"], {
    onSuccessMessage: "Plantilla actualizada",
    onDone: () => onOpenChange(false),
  });
  const pending = create.isPending || update.isPending;

  const valid =
    type.length > 0 &&
    name.trim().length >= 3 &&
    subject.trim().length >= 3 &&
    body.trim().length >= 10;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload = { type, name: name.trim(), subject: subject.trim(), body: body.trim(), active };
    if (editing && template) update.mutate({ id: template.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar plantilla · ${template?.name}` : "Nueva plantilla de correo"}</DialogTitle>
          <DialogDescription>
            Define el asunto y el cuerpo que se envía cuando ocurre el evento.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="tpl-type">Tipo de notificación *</Label>
              <Select value={type} onValueChange={setType} disabled={editing}>
                <SelectTrigger id="tpl-type">
                  <SelectValue placeholder={editing ? undefined : "Selecciona un tipo"} />
                </SelectTrigger>
                <SelectContent>
                  {freeTypes.map(([value, text]) => (
                    <SelectItem key={value} value={value}>{text}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {editing && (
                <p className="text-xs text-muted-foreground">El tipo no puede cambiarse al editar.</p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="tpl-name">Nombre *</Label>
              <Input
                id="tpl-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Ej. Auto-respuesta de nuevo ticket"
                required
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tpl-subject">Asunto *</Label>
            <Input
              id="tpl-subject"
              ref={subjectRef}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              onFocus={() => (lastFieldRef.current = "subject")}
              maxLength={200}
              placeholder="Ej. [{{ticket.code}}] {{ticket.title}}"
              required
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="tpl-body">Cuerpo del mensaje *</Label>
            <MarkdownEditor
              id="tpl-body"
              value={body}
              onChange={(v) => setBody(v.slice(0, 8000))}
              onFocus={() => (lastFieldRef.current = "body")}
              textareaRef={bodyRef}
              minHeight={192}
              placeholder={"Hola {{user.name}}:\n\nTu ticket {{ticket.code}} fue recibido…"}
            />
          </div>

          {/* Barra de variables: se insertan en el último campo enfocado */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/40 px-3 py-2">
            <Braces className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="mr-1 text-xs font-medium text-muted-foreground">Variables:</span>
            {EMAIL_TEMPLATE_VARS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => insertVar(v)}
                title={`Insertar ${v} en el último campo enfocado`}
                className="rounded-md border bg-background px-1.5 py-1.5 font-mono text-[11px] text-nx-accent transition-colors hover:bg-nx-accent/10"
              >
                {v}
              </button>
            ))}
          </div>

          {/* Vista previa en vivo con datos de ejemplo */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Vista previa (datos de ejemplo)
            </p>
            <div className="rounded-lg border bg-card p-3 shadow-sm">
              <p className="border-b pb-2 text-sm font-semibold break-words">
                <VarText text={subject || "(sin asunto)"} />
              </p>
              <div className="pt-2 prose prose-sm dark:prose-invert max-w-none">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {renderTemplateVars(body) || "(sin cuerpo)"}
                </ReactMarkdown>
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} id="tpl-active" />
            Plantilla activa (los correos de este tipo se envían con este contenido)
          </label>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              <MailPlus className="h-4 w-4" aria-hidden="true" />
              {editing ? "Guardar cambios" : "Crear plantilla"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Reglas de baneo (banlist) ====================

const BAN_PLACEHOLDERS: Record<string, string> = {
  email: "usuario@dominio.com",
  dominio: "dominio.com",
  asunto: "texto del asunto",
};

export function BanRulesAdmin({ onGoToEmailLog }: { onGoToEmailLog?: () => void }) {
  const q = useList<ListResponse<BanRule>>(["ban-rules"], "/api/ban-rules");
  const [editing, setEditing] = useState<BanRule | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<BanRule | null>(null);

  const remove = useRemove("/api/ban-rules", ["ban-rules"], {
    onSuccessMessage: "Regla eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });
  const toggle = useUpdate<{ active: boolean }>("/api/ban-rules", ["ban-rules"], {
    onSuccessMessage: "Regla actualizada",
  });

  const rules = q.data?.data ?? [];

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (r: BanRule) => {
    setEditing(r);
    setFormOpen(true);
  };

  return (
    <div className="space-y-3">
      {/* Aviso informativo + acceso a la bitácora */}
      <div className="flex flex-col gap-2.5 rounded-lg border border-nx-warning/30 bg-nx-warning/10 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-nx-warning" aria-hidden="true" />
          <p className="text-sm leading-relaxed">
            Los correos que coincidan con estas reglas se rechazan al ingresar y quedan
            registrados en la bitácora de correo con estado{" "}
            <span className="font-semibold">Rechazado</span>.
          </p>
        </div>
        {onGoToEmailLog && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 border-nx-warning/40 text-nx-warning hover:bg-nx-warning/10"
            onClick={onGoToEmailLog}
          >
            <ScrollText className="h-4 w-4" aria-hidden="true" /> Ver bitácora
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Lista de baneo aplicada por el gateway antes de crear cualquier ticket.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar reglas">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva regla
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar las reglas"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : rules.length === 0 ? (
        <EmptyState
          icon={<Ban className="h-8 w-8" aria-hidden="true" />}
          title="Sin reglas de baneo"
          description="Agrega correos, dominios o palabras clave para bloquear el correo no deseado."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva regla
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-40">Tipo</TableHead>
                  <TableHead className="min-w-44">Patrón</TableHead>
                  <TableHead className="hidden lg:table-cell">Motivo</TableHead>
                  <TableHead className="w-20">Activo</TableHead>
                  <TableHead className="hidden md:table-cell">Creada</TableHead>
                  <TableHead className="w-20 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((r) => (
                  <TableRow key={r.id} className={r.active ? "" : "opacity-60"}>
                    <TableCell>
                      <Badge variant="outline" className={banTypeBadge[r.type] ?? inactiveBadge}>
                        {label(BAN_RULE_TYPES, r.type)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <code
                        className="block max-w-64 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
                        title={r.pattern}
                      >
                        {r.pattern}
                      </code>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell max-w-52">
                      <span className="block truncate text-sm text-muted-foreground" title={r.reason ?? ""}>
                        {r.reason ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={r.active}
                        onCheckedChange={(v) => toggle.mutate({ id: r.id, active: v })}
                        disabled={toggle.isPending}
                        aria-label={`Activar o desactivar la regla ${r.pattern}`}
                      />
                    </TableCell>
                    <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                      {fmtDateTime(r.createdAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(r)}
                          aria-label={`Editar regla ${r.pattern}`}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => setDeleteTarget(r)}
                          aria-label={`Eliminar regla ${r.pattern}`}
                        >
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

      <BanRuleDialog
        key={editing?.id ?? "new"}
        open={formOpen}
        onOpenChange={setFormOpen}
        rule={editing}
      />

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar la regla «{deleteTarget?.pattern ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Los correos que coincidan con este patrón volverán a aceptarse normalmente.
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

function BanRuleDialog({
  open, onOpenChange, rule,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  rule: BanRule | null;
}) {
  const editing = !!rule;
  const [type, setType] = useState(rule?.type ?? "email");
  const [pattern, setPattern] = useState(rule?.pattern ?? "");
  const [reason, setReason] = useState(rule?.reason ?? "");
  const [active, setActive] = useState(rule?.active ?? true);

  const create = useCreate("/api/ban-rules", ["ban-rules"], {
    onSuccessMessage: "Regla creada",
    onDone: () => onOpenChange(false),
  });
  const update = useUpdate("/api/ban-rules", ["ban-rules"], {
    onSuccessMessage: "Regla actualizada",
    onDone: () => onOpenChange(false),
  });
  const pending = create.isPending || update.isPending;

  const valid = pattern.trim().length >= 3;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload = { type, pattern: pattern.trim(), reason: reason.trim() || undefined, active };
    if (editing && rule) update.mutate({ id: rule.id, ...payload });
    else create.mutate(payload);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar regla · ${rule?.pattern}` : "Nueva regla de baneo"}</DialogTitle>
          <DialogDescription>
            Bloquea correos entrantes según remitente, dominio o contenido del asunto.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="ban-type">Tipo de coincidencia *</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger id="ban-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(BAN_RULE_TYPES).map(([value, text]) => (
                  <SelectItem key={value} value={value}>{text}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ban-pattern">Patrón *</Label>
            <Input
              id="ban-pattern"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              maxLength={200}
              placeholder={BAN_PLACEHOLDERS[type] ?? "patrón"}
              className="font-mono text-sm"
              required
            />
            <p className="text-xs text-muted-foreground">
              {type === "email" && "Correo exacto que será rechazado."}
              {type === "dominio" && "Todos los remitentes de este dominio serán rechazados."}
              {type === "asunto" && "Correos cuyo asunto contenga este texto serán rechazados."}
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ban-reason">Motivo</Label>
            <Textarea
              id="ban-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={280}
              placeholder="Ej. Spam reincidente, phishing reportado…"
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} onCheckedChange={setActive} id="ban-active" /> Regla activa
          </label>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              <Ban className="h-4 w-4" aria-hidden="true" />
              {editing ? "Guardar cambios" : "Crear regla"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
