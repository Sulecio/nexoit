"use client";
// Nexo TI — Administración de correo (capa estilo osTicket)
// Bandejas configurables, simulador de correo entrante (prueba el pipeline completo)
// y bitácoras de correos recibidos y notificaciones salientes.
import { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, Bot, Braces, Inbox, Loader2, Mail, MailOpen, Pencil, Plus, RefreshCw,
  Send, Server, Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PasswordInput from "@/components/nexoti/password-input";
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
// (v4.5.1, RF-130) término de glosario con ayuda inmediata (nivel 3)
import { HelpTerm } from "@/components/nexoti/help/help-term";
import {
  EMAIL_STATUSES, NOTIFICATION_TYPES, emailStatusBadge, label as lbl,
} from "@/lib/nexoti/constants";
import { apiPost, fmtDateTime } from "@/lib/nexoti/api";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import { cn } from "@/lib/utils";
import type { EmailInbox, EmailLog, HelpTopic, ListResponse, NotificationLog } from "@/lib/nexoti/types";

const NONE = "__none__";
const activeBadge = "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900";
const inactiveBadge = "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

/**
 * (v4.5.0, RF-124c) Catálogo de variables disponibles en las plantillas de
 * correo (asunto y cuerpo), agrupadas por origen. Las nuevas de v4.5.0 se
 * resuelven automáticamente desde el ticket aunque la ruta que notifica solo
 * pase el código; las vacías (p. ej. sin activo) se sustituyen por texto vacío.
 */
const TEMPLATE_VAR_GROUPS: Array<{ group: string; hint: string; vars: Array<[string, string]> }> = [
  {
    group: "Ticket",
    hint: "Datos del ticket que dispara la notificación",
    vars: [
      ["{{ticket.code}}", "Código"],
      ["{{ticket.title}}", "Título"],
      ["{{ticket.status}}", "Estado"],
      ["{{ticket.priority}}", "Prioridad"],
      ["{{ticket.requester}}", "Solicitante"],
      ["{{ticket.assignee}}", "Asignado"],
      ["{{ticket.url}}", "Enlace público de consulta"],
      ["{{ticket.link}}", "Enlace privado (si existe)"],
      ["{{ticket.asset}}", "Activo relacionado"],
      ["{{ticket.lastComment}}", "Último comentario público"],
    ],
  },
  {
    group: "Contexto",
    hint: "Destinatario y datos del solicitante",
    vars: [
      ["{{user.name}}", "Destinatario"],
      ["{{organization.name}}", "Organización"],
      ["{{requester.phone}}", "Teléfono del solicitante"],
    ],
  },
  {
    group: "SLA y portal",
    hint: "Vencimiento y acceso al portal del cliente",
    vars: [
      ["{{sla.dueAt}}", "Vencimiento SLA"],
      ["{{portal_url}}", "URL del portal"],
    ],
  },
];

interface EmailsResponse {
  emails: EmailLog[];
  notifications: NotificationLog[];
}

export function EmailAdmin() {
  return (
    <div className="space-y-4">
      <EmailSimulator />
      <Tabs defaultValue="inboxes" className="space-y-4">
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="inboxes" className="gap-1.5">
            <Inbox className="h-4 w-4" aria-hidden="true" /> Bandejas
          </TabsTrigger>
          <TabsTrigger value="received" className="gap-1.5">
            <Mail className="h-4 w-4" aria-hidden="true" /> Correos recibidos
          </TabsTrigger>
          <TabsTrigger value="sent" className="gap-1.5">
            <MailOpen className="h-4 w-4" aria-hidden="true" /> Notificaciones salientes
          </TabsTrigger>
          <TabsTrigger value="vars" className="gap-1.5">
            <Braces className="h-4 w-4" aria-hidden="true" /> <HelpTerm slug="variables-plantilla">Variables de plantillas</HelpTerm>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="inboxes"><InboxesTab /></TabsContent>
        <TabsContent value="received"><ReceivedTab /></TabsContent>
        <TabsContent value="sent"><SentTab /></TabsContent>
        <TabsContent value="vars"><TemplateVarsTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// ==================== Simulador ====================

function EmailSimulator() {
  const [from, setFrom] = useState("cliente.prueba@empresa-gt.com");
  const [fromName, setFromName] = useState("Cliente de Prueba");
  const [to, setTo] = useState("soporte@nexoti.gt");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const valid = /.+@.+\..+/.test(from) && subject.trim().length >= 3;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await apiPost<{ status: string; ticketCode?: string; message: string }>(
        "/api/emails",
        {
          from,
          fromName: fromName || null,
          to: to || null,
          subject: subject.trim(),
          text: text.trim() || "(Sin contenido)",
        }
      );
      setResult(
        res.status === "procesado"
          ? `✓ ${res.message}: ${res.ticketCode}`
          : `• ${res.status.toUpperCase()} — ${res.message}${res.ticketCode ? ` (${res.ticketCode})` : ""}`
      );
      setSubject("");
      setText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al simular correo");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} className="rounded-xl border bg-card p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-2">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
          <Send className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h3 className="text-sm font-semibold">Simulador de correo entrante</h3>
          <p className="text-xs text-muted-foreground">
            Prueba el pipeline completo (filtros → tema → ticket → auto-respuesta) sin enviar
            correos reales.
          </p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="sim-from">Remitente *</Label>
          <Input id="sim-from" type="email" value={from} onChange={(e) => setFrom(e.target.value)} required />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="sim-name">Nombre del remitente</Label>
          <Input id="sim-name" value={fromName} onChange={(e) => setFromName(e.target.value)} maxLength={120} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="sim-to">Destinatario (bandeja)</Label>
          <Input id="sim-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="sim-subject">Asunto *</Label>
          <Input id="sim-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Ej: No puedo imprimir en bodega" maxLength={200} required />
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="sim-text">Mensaje</Label>
          <Textarea id="sim-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="Cuerpo del correo…" maxLength={10000} />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Pista: incluye un código existente en el asunto (ej. «Re: [TKT-0051]…») para responder
          a un ticket, o «urgente» para activar los filtros.
        </p>
        <Button type="submit" size="sm" disabled={!valid || busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
          Recibir correo
        </Button>
      </div>
      {result && (
        <p role="status" className="mt-2 rounded-md border bg-muted/50 px-3 py-2 font-mono text-sm">
          {result}
        </p>
      )}
    </form>
  );
}

// ==================== Bandejas ====================

function InboxesTab() {
  const q = useList<ListResponse<EmailInbox>>(["email-inboxes"], "/api/email-inboxes");
  const remove = useRemove("/api/email-inboxes", ["email-inboxes"], { onSuccessMessage: "Bandeja eliminada" });
  const [editing, setEditing] = useState<EmailInbox | null>(null);
  const [open, setOpen] = useState(false);

  const inboxes = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Cada bandeja convierte los correos recibidos en tickets. El gateway escucha en el
          puerto SMTP 2525 y expone el webhook <code className="rounded bg-muted px-1">POST /inbound?XTransformPort=3030</code>.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva bandeja
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={2} cols={4} />
      ) : inboxes.length === 0 ? (
        <EmptyState icon={<Inbox className="h-8 w-8" aria-hidden="true" />} title="Sin bandejas configuradas" />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bandeja</TableHead>
                  <TableHead className="hidden md:table-cell">Protocolo</TableHead>
                  <TableHead className="hidden lg:table-cell">Tema asignado</TableHead>
                  <TableHead className="hidden sm:table-cell">Última sincronización</TableHead>
                  <TableHead className="w-24">Estado</TableHead>
                  <TableHead className="w-20 text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {inboxes.map((b) => (
                  <TableRow key={b.id} className={cn(!b.active && "opacity-60")}>
                    <TableCell>
                      <p className="font-medium">{b.name}</p>
                      <p className="font-mono text-xs text-muted-foreground">{b.email}</p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <Badge variant="outline" className="gap-1">
                        <Server className="h-3 w-3" aria-hidden="true" />
                        {b.protocol === "webhook" ? "Webhook/SMTP" : b.protocol.toUpperCase()}
                        {b.server ? ` · ${b.server}` : ""}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell text-sm">{b.helpTopic?.name ?? "Auto-detección"}</TableCell>
                    <TableCell className="hidden sm:table-cell text-sm">{b.lastFetchAt ? fmtDateTime(b.lastFetchAt) : "—"}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={b.active ? activeBadge : inactiveBadge}>
                        {b.active ? "Activa" : "Inactiva"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => { setEditing(b); setOpen(true); }} aria-label={`Editar ${b.name}`}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate(b.id)} disabled={remove.isPending} aria-label={`Eliminar ${b.name}`}>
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

      <InboxFormDialog open={open} onOpenChange={setOpen} inbox={editing} />
    </div>
  );
}

function InboxFormDialog({ open, onOpenChange, inbox }: {
  open: boolean; onOpenChange: (o: boolean) => void; inbox: EmailInbox | null;
}) {
  const editing = !!inbox;
  const topicsQ = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");
  const [name, setName] = useState(inbox?.name ?? "");
  const [email, setEmail] = useState(inbox?.email ?? "");
  const [protocol, setProtocol] = useState(inbox?.protocol ?? "webhook");
  const [server, setServer] = useState(inbox?.server ?? "");
  const [port, setPort] = useState(inbox?.port ? String(inbox.port) : "");
  const [username, setUsername] = useState(inbox?.username ?? "");
  const [password, setPassword] = useState("");
  const [pollMinutes, setPollMinutes] = useState(String(inbox?.pollMinutes ?? 5));
  const [helpTopicId, setHelpTopicId] = useState(inbox?.helpTopicId ?? NONE);
  const [active, setActive] = useState(inbox?.active ?? true);
  const [notes, setNotes] = useState(inbox?.notes ?? "");

  const create = useCreate("/api/email-inboxes", ["email-inboxes"], { onSuccessMessage: "Bandeja creada", onDone: () => onOpenChange(false) });
  const update = useUpdate("/api/email-inboxes", ["email-inboxes"], { onSuccessMessage: "Bandeja actualizada", onDone: () => onOpenChange(false) });
  const pending = create.isPending || update.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 3 || !/.+@.+\..+/.test(email) || pending) return;
    const body: Record<string, unknown> = {
      name: name.trim(),
      email: email.trim().toLowerCase(),
      protocol,
      server: server.trim() || null,
      port: port ? parseInt(port, 10) : null,
      username: username.trim() || null,
      pollMinutes: parseInt(pollMinutes, 10) || 5,
      helpTopicId: helpTopicId === NONE ? null : helpTopicId,
      active,
      notes: notes.trim() || null,
    };
    if (password) body.password = password;
    if (editing && inbox) update.mutate({ id: inbox.id, ...body });
    else create.mutate(body);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar bandeja · ${inbox?.name}` : "Nueva bandeja de correo"}</DialogTitle>
          <DialogDescription>
            Configura una cuenta que convierte correos en tickets automáticamente.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="ib-name">Nombre *</Label>
            <Input id="ib-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ib-email">Correo de la bandeja *</Label>
            <Input id="ib-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ib-protocol">Protocolo</Label>
            <Select value={protocol} onValueChange={setProtocol}>
              <SelectTrigger id="ib-protocol"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="webhook">Webhook / SMTP del gateway</SelectItem>
                <SelectItem value="imap">IMAP</SelectItem>
                <SelectItem value="pop3">POP3</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="ib-topic">Tema de ayuda asignado</Label>
            <Select value={helpTopicId} onValueChange={setHelpTopicId}>
              <SelectTrigger id="ib-topic"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Auto-detección por contenido</SelectItem>
                {topicsQ.data?.data.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>) ?? []}
              </SelectContent>
            </Select>
          </div>
          {protocol !== "webhook" && (
            <>
              <div className="grid gap-2">
                <Label htmlFor="ib-server">Servidor</Label>
                <Input id="ib-server" value={server} onChange={(e) => setServer(e.target.value)} placeholder="imap.gmail.com" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ib-port">Puerto</Label>
                <Input id="ib-port" type="number" value={port} onChange={(e) => setPort(e.target.value)} placeholder="993" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ib-user">Usuario</Label>
                <Input id="ib-user" value={username} onChange={(e) => setUsername(e.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ib-pass">Contraseña {editing ? "(dejar vacío para conservar)" : ""}</Label>
                <PasswordInput id="ib-pass" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="ib-poll">Frecuencia de consulta (min)</Label>
                <Input id="ib-poll" type="number" min="1" value={pollMinutes} onChange={(e) => setPollMinutes(e.target.value)} />
              </div>
            </>
          )}
          <div className="grid gap-2 sm:col-span-2">
            <Label htmlFor="ib-notes">Notas</Label>
            <Textarea id="ib-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={280} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Switch checked={active} onCheckedChange={setActive} id="ib-act" /> Bandeja activa
          </label>
          <DialogFooter className="gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancelar</Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Server className="h-4 w-4" aria-hidden="true" />}
              {editing ? "Guardar" : "Crear bandeja"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Variables de plantillas (v4.5.0, RF-124c) ====================

function TemplateVarsTab() {
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Catálogo completo de variables que puedes copiar en el asunto y cuerpo de las
        plantillas de correo (Administración → Plantillas de correo). Se sustituyen al
        momento de enviar cada notificación; las que no apliquen (p. ej. un ticket sin
        activo relacionado) quedan como texto vacío en el correo final.
      </p>
      <section aria-label="Variables disponibles" className="rounded-xl border bg-card p-4 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Braces className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-semibold">Variables disponibles</h3>
            <p className="text-xs text-muted-foreground">
              {TEMPLATE_VAR_GROUPS.reduce((n, g) => n + g.vars.length, 0)} variables agrupadas por origen (RF-124c)
            </p>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          {TEMPLATE_VAR_GROUPS.map((g) => (
            <div key={g.group} className="rounded-lg border bg-background/40 p-3">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.group}</h4>
              <p className="mb-2 mt-0.5 text-xs text-muted-foreground">{g.hint}</p>
              <ul className="space-y-1.5">
                {g.vars.map(([token, desc]) => (
                  <li key={token} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <code className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-xs text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                      {token}
                    </code>
                    <span className="text-xs text-muted-foreground">{desc}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          {"Nota: {{ticket.link}} solo existe en tickets abiertos sin cuenta de usuario (enlace privado de 180 días); {{ticket.url}} es el enlace público de consulta por código. Para variables sin valor en el ticket, la plantilla muestra el hueco vacío — diseña el texto para degradar bien."}
        </p>
      </section>
    </div>
  );
}

// ==================== Correos recibidos ====================

function ReceivedTab() {
  const q = useList<EmailsResponse>(["emails"], "/api/emails");

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Bitácora de correos procesados por el gateway (deduplicados por Message-ID).
        </p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {q.isLoading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : q.isError ? (
        <EmptyState icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />} title="No se pudo cargar la bitácora" />
      ) : (q.data?.emails ?? []).length === 0 ? (
        <EmptyState icon={<Mail className="h-8 w-8" aria-hidden="true" />} title="Sin correos recibidos" description="Usa el simulador o escribe a soporte@nexoti.gt para probar." />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">Estado</TableHead>
                  <TableHead>Asunto</TableHead>
                  <TableHead className="hidden md:table-cell">Remitente</TableHead>
                  <TableHead className="hidden sm:table-cell">Recibido</TableHead>
                  <TableHead className="w-28">Ticket</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(q.data?.emails ?? []).map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>
                      <Badge variant="outline" className={emailStatusBadge[e.status] ?? inactiveBadge}>
                        {lbl(EMAIL_STATUSES, e.status)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <p className="max-w-[240px] truncate font-medium" title={e.subject}>{e.subject}</p>
                      {e.error && <p className="max-w-[240px] truncate text-xs text-destructive" title={e.error}>{e.error}</p>}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <p className="text-sm">{e.fromName ?? e.fromEmail}</p>
                      {e.fromName && <p className="text-xs text-muted-foreground">{e.fromEmail}</p>}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell text-sm text-muted-foreground">{fmtDateTime(e.createdAt)}</TableCell>
                    <TableCell>
                      {e.ticketId ? (
                        <Badge variant="outline" className="bg-emerald-50 font-mono text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          vinculado
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}

// ==================== Notificaciones salientes ====================

function SentTab() {
  const q = useList<EmailsResponse>(["emails"], "/api/emails");

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          Auto-respuestas y avisos generados por la plataforma (envío simulado en este entorno).
        </p>
        <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {q.isLoading ? (
        <TableSkeleton rows={5} cols={4} />
      ) : (q.data?.notifications ?? []).length === 0 ? (
        <EmptyState icon={<Bot className="h-8 w-8" aria-hidden="true" />} title="Sin notificaciones" description="Se generan al crear tickets, responder y escalar." />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-32">Tipo</TableHead>
                  <TableHead>Asunto</TableHead>
                  <TableHead className="hidden md:table-cell">Destinatario</TableHead>
                  <TableHead className="hidden sm:table-cell">Fecha</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(q.data?.notifications ?? []).map((n) => (
                  <TableRow key={n.id}>
                    <TableCell>
                      <Badge variant="outline" className="gap-1">
                        <Bot className="h-3 w-3" aria-hidden="true" />
                        {lbl(NOTIFICATION_TYPES, n.type)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <p className="max-w-[280px] truncate font-medium" title={n.subject}>{n.subject}</p>
                    </TableCell>
                    <TableCell className="hidden md:table-cell font-mono text-xs">{n.toEmail}</TableCell>
                    <TableCell className="hidden sm:table-cell text-sm text-muted-foreground">{fmtDateTime(n.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </div>
  );
}
