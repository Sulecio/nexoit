"use client";
// Nexo TI — Administración de webhooks salientes (RF-137):
// 1) Tabla con toggle de activación optimista y resumen de entregas.
// 2) CRUD en dialog; al crear, el secret de firma HMAC se muestra una vez.
// 3) Ping de prueba con resultado en vivo (estado HTTP + snippet).
// 4) Log de entregas en sheet lateral (últimas 50, más recientes primero).
import { useState, type JSX } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, Copy, KeyRound, Loader2, Pencil, Plus, RefreshCw,
  ScrollText, Trash2, Webhook, Zap,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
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
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { apiGet, apiPatch, apiPost, fmtDateTime } from "@/lib/nexoti/api";
import { useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";

// ==================== Tipos y vocabulario local ====================

interface WebhookRow {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  enabled: boolean;
  description?: string | null;
  createdAt: string;
  pendientes?: number;
  fallidas?: number;
}

interface DeliveryRow {
  id: string;
  evento: string;
  ticketCode?: string | null;
  status: string; // pendiente | entregado | fallido
  attempts: number;
  responseStatus?: number | null;
  responseSnippet?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
}

interface TestResult {
  ok: boolean;
  status: number | null;
  snippet: string | null;
  firma: string;
}

interface WebhooksResponse { data: WebhookRow[]; total: number }
interface DeliveriesResponse { data: DeliveryRow[]; total: number }

/** Eventos válidos del sistema (espejo del vocabulario del servidor). */
const WEBHOOK_EVENTS: Record<string, string> = {
  "ticket.created": "Ticket creado",
  "ticket.updated": "Ticket actualizado",
  "ticket.commented": "Ticket comentado",
  "ticket.escalated": "Ticket escalado",
};

const eventBadge: Record<string, string> = {
  "ticket.created": "border-primary/25 bg-primary/10 text-primary",
  "ticket.updated": "border-nx-accent/25 bg-nx-accent/10 text-nx-accent",
  "ticket.commented": "border-nx-success/25 bg-nx-success/10 text-nx-success",
  "ticket.escalated": "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
};

const deliveryBadge: Record<string, { label: string; cls: string }> = {
  entregado: { label: "Entregado", cls: "border-nx-success/25 bg-nx-success/10 text-nx-success" },
  pendiente: { label: "Pendiente", cls: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning" },
  fallido: { label: "Fallido", cls: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger" },
};

const inactiveBadge =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

/** Etiqueta legible de un evento (incluye el ping "test" del log de entregas). */
function eventLabel(evento: string): string {
  if (evento === "test") return "Ping de prueba";
  return WEBHOOK_EVENTS[evento] ?? evento;
}

/** Misma validación de URL que el servidor: http(s) y host presente. */
function isValidHttpUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.length > 0;
  } catch {
    return false;
  }
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copiado al portapapeles");
  } catch {
    toast.error("No se pudo copiar al portapapeles");
  }
}

// ==================== Componente principal ====================

export function AdminWebhooks(): JSX.Element {
  const q = useList<WebhooksResponse>(["webhooks"], "/api/webhooks");
  const [editing, setEditing] = useState<WebhookRow | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WebhookRow | null>(null);
  const [testing, setTesting] = useState<WebhookRow | null>(null);
  const [sheetFor, setSheetFor] = useState<WebhookRow | null>(null);

  const remove = useRemove("/api/webhooks", ["webhooks"], {
    onSuccessMessage: "Webhook eliminado correctamente",
    onDone: () => setDeleteTarget(null),
  });

  // Toggle de activación con actualización optimista (revert si falla el PATCH).
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiPatch(`/api/webhooks/${id}`, { enabled }),
    onMutate: async ({ id, enabled }) => {
      await qc.cancelQueries({ queryKey: ["webhooks"] });
      const prev = qc.getQueriesData<WebhooksResponse>({ queryKey: ["webhooks"] });
      qc.setQueriesData<WebhooksResponse>({ queryKey: ["webhooks"] }, (old) =>
        old ? { ...old, data: old.data.map((w) => (w.id === id ? { ...w, enabled } : w)) } : old
      );
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([key, data]) => qc.setQueryData(key, data));
      toast.error(e.message);
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["webhooks"] });
    },
  });

  // Ping de prueba: la ruta SIEMPRE responde 200 con el resultado del intento.
  const test = useMutation({
    mutationFn: (id: string) => apiPost<TestResult>(`/api/webhooks/${id}/test`, {}),
    onError: (e: Error) => toast.error(e.message),
  });
  const runTest = (w: WebhookRow) => {
    setTesting(w);
    test.mutate(w.id);
  };

  // Log de entregas del webhook seleccionado (solo con el sheet abierto).
  const deliveries = useQuery({
    queryKey: ["webhook-deliveries", sheetFor?.id],
    queryFn: () =>
      apiGet<DeliveriesResponse>(`/api/webhooks/${sheetFor?.id}/deliveries?take=50`),
    enabled: Boolean(sheetFor),
  });

  const webhooks = q.data?.data ?? [];

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (w: WebhookRow) => {
    setEditing(w);
    setFormOpen(true);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Notifica a sistemas externos con un POST firmado (HMAC SHA-256 en la cabecera{" "}
          <code className="rounded bg-muted px-1 font-mono text-[11px] text-nx-accent">
            X-Nexoti-Signature
          </code>
          ) cuando ocurre un evento de ticket.
        </p>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar webhooks">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo webhook
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar los webhooks"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : webhooks.length === 0 ? (
        <EmptyState
          icon={<Webhook className="h-8 w-8" aria-hidden="true" />}
          title="Sin webhooks configurados"
          description="Crea el primero para que los eventos de tickets se notifiquen a un sistema externo."
          action={
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo webhook
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-40">Nombre</TableHead>
                  <TableHead className="min-w-52">URL</TableHead>
                  <TableHead className="min-w-44">Eventos</TableHead>
                  <TableHead className="hidden lg:table-cell">Entregas</TableHead>
                  <TableHead className="w-20">Activo</TableHead>
                  <TableHead className="w-28 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {webhooks.map((w) => {
                  const pend = w.pendientes ?? 0;
                  const fall = w.fallidas ?? 0;
                  return (
                    <TableRow key={w.id} className={w.enabled ? "" : "opacity-60"}>
                      <TableCell>
                        <span className="block max-w-44 truncate font-medium" title={w.name}>
                          {w.name}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-56">
                        <code
                          className="block max-w-56 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs"
                          title={w.url}
                        >
                          {w.url}
                        </code>
                      </TableCell>
                      <TableCell>
                        <div className="flex max-w-52 flex-wrap gap-1">
                          {w.events.map((ev) => (
                            <Badge key={ev} variant="outline" className={eventBadge[ev] ?? inactiveBadge}>
                              {eventLabel(ev)}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {pend === 0 && fall === 0 ? (
                          <span className="text-sm text-muted-foreground">Sin pendientes</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {pend > 0 && (
                              <Badge variant="outline" className={deliveryBadge.pendiente.cls}>
                                {pend} pendiente{pend === 1 ? "" : "s"}
                              </Badge>
                            )}
                            {fall > 0 && (
                              <Badge variant="outline" className={deliveryBadge.fallido.cls}>
                                {fall} fallida{fall === 1 ? "" : "s"}
                              </Badge>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Switch
                          checked={w.enabled}
                          onCheckedChange={(v) => toggle.mutate({ id: w.id, enabled: v })}
                          disabled={toggle.isPending}
                          aria-label={`Activar o desactivar el webhook ${w.name}`}
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => runTest(w)}
                            aria-label={`Probar el webhook ${w.name}`}
                          >
                            <Zap className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => setSheetFor(w)}
                            aria-label={`Ver entregas del webhook ${w.name}`}
                          >
                            <ScrollText className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => openEdit(w)}
                            aria-label={`Editar el webhook ${w.name}`}
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={() => setDeleteTarget(w)}
                            aria-label={`Eliminar el webhook ${w.name}`}
                          >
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
        </div>
      )}

      <WebhookDialog
        key={editing?.id ?? "new"}
        open={formOpen}
        onOpenChange={setFormOpen}
        webhook={editing}
      />

      {/* Ping de prueba: resultado en vivo del POST firmado */}
      <Dialog open={Boolean(testing)} onOpenChange={(o) => !o && setTesting(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Ping de prueba · {testing?.name ?? ""}</DialogTitle>
            <DialogDescription>
              Se envió un payload {"{"}evento: "test", ticket: null{"}"} firmado con el secret del
              webhook, con un timeout de 10 segundos.
            </DialogDescription>
          </DialogHeader>
          {test.isPending ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Esperando la respuesta del destino...
            </div>
          ) : test.data ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant="outline"
                  className={
                    test.data.ok
                      ? "border-nx-success/25 bg-nx-success/10 text-nx-success"
                      : "border-nx-danger/25 bg-nx-danger/10 text-nx-danger"
                  }
                >
                  {test.data.ok ? "Entregado" : "Fallido"}
                </Badge>
                <Badge variant="outline" className={inactiveBadge}>
                  HTTP {test.data.status ?? "sin respuesta"}
                </Badge>
              </div>
              <div className="grid gap-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Respuesta del destino
                </p>
                <pre className="max-h-[300px] overflow-auto whitespace-pre-wrap rounded-lg border bg-muted p-3 font-mono text-xs leading-relaxed">
                  {test.data.snippet?.trim() || "(el destino no devolvió cuerpo de respuesta)"}
                </pre>
              </div>
              <div className="grid gap-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Firma enviada (X-Nexoti-Signature)
                </p>
                <code className="block truncate rounded bg-muted px-2 py-1 font-mono text-xs" title={test.data.firma}>
                  sha256={test.data.firma}
                </code>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {test.data.ok
                  ? "El destino aceptó el ping y la entrega quedó registrada en el log con estado Entregado."
                  : test.data.status === null
                    ? "No se pudo conectar con la URL (DNS, red o timeout de 10 s). Verifica que el endpoint esté publicado y acepte POST."
                    : "El destino rechazó el ping con un código de error. example.com no acepta POST — prueba con un endpoint real tipo webhook.site."}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">El ping no pudo ejecutarse.</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTesting(null)}>
              Cerrar
            </Button>
            {testing && (
              <Button onClick={() => test.mutate(testing.id)} disabled={test.isPending}>
                {test.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                <Zap className="h-4 w-4" aria-hidden="true" /> Repetir ping
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Log de entregas en sheet lateral */}
      <Sheet open={Boolean(sheetFor)} onOpenChange={(o) => !o && setSheetFor(null)}>
        <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-2xl">
          <SheetHeader className="border-b px-4 pb-4 sm:px-6">
            <SheetTitle className="leading-snug">Entregas · {sheetFor?.name ?? ""}</SheetTitle>
            <SheetDescription>
              Últimas 50 entregas, más recientes primero. Las fallidas se reintentan en segundo plano.
            </SheetDescription>
          </SheetHeader>
          <div className="p-4 sm:px-6">
            {deliveries.isLoading ? (
              <TableSkeleton rows={6} cols={5} />
            ) : deliveries.isError ? (
              <EmptyState
                icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
                title="No se pudieron cargar las entregas"
                description={
                  deliveries.error instanceof Error ? deliveries.error.message : "Inténtalo de nuevo más tarde."
                }
              />
            ) : (deliveries.data?.data ?? []).length === 0 ? (
              <EmptyState
                icon={<ScrollText className="h-8 w-8" aria-hidden="true" />}
                title="Sin entregas registradas"
                description="Cuando ocurra un evento suscrito (o ejecutes un ping de prueba) aparecerá aquí."
              />
            ) : (
              <div className="overflow-hidden rounded-lg border bg-card">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Evento</TableHead>
                        <TableHead>Ticket</TableHead>
                        <TableHead>Estado</TableHead>
                        <TableHead className="text-center">Intentos</TableHead>
                        <TableHead>HTTP</TableHead>
                        <TableHead className="hidden md:table-cell">Fecha</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(deliveries.data?.data ?? []).map((d) => {
                        const badge = deliveryBadge[d.status];
                        return (
                          <TableRow key={d.id}>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={d.evento === "test" ? inactiveBadge : eventBadge[d.evento] ?? inactiveBadge}
                              >
                                {eventLabel(d.evento)}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              {d.ticketCode ?? "—"}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className={badge?.cls ?? inactiveBadge}>
                                {badge?.label ?? d.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-center text-sm">{d.attempts}</TableCell>
                            <TableCell className="text-sm">{d.responseStatus ?? "—"}</TableCell>
                            <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                              {fmtDateTime(d.createdAt)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar el webhook «{deleteTarget?.name ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Los eventos {deleteTarget?.events.map((e) => `«${eventLabel(e)}»`).join(", ")} dejarán de
              notificarse a {deleteTarget?.url ?? ""} y se perderá su historial de entregas.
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

// ==================== Dialog de creación / edición ====================

function WebhookDialog({
  open, onOpenChange, webhook,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  webhook: WebhookRow | null;
}) {
  const editing = Boolean(webhook);
  const qc = useQueryClient();
  const [name, setName] = useState(webhook?.name ?? "");
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [events, setEvents] = useState<string[]>(webhook?.events ?? []);
  const [description, setDescription] = useState(webhook?.description ?? "");
  const [enabled, setEnabled] = useState(webhook?.enabled ?? true);
  // Webhook recién creado: su secret se muestra una única vez en el dialog.
  const [created, setCreated] = useState<WebhookRow | null>(null);

  const resetForm = () => {
    setName("");
    setUrl("");
    setEvents([]);
    setDescription("");
    setEnabled(true);
  };

  // El create es un mutation local (no useCreate) para capturar el secret
  // de la respuesta y mostrarlo antes de cerrar.
  const create = useMutation({
    mutationFn: (body: {
      name: string; url: string; events: string[]; enabled: boolean; description?: string;
    }) => apiPost<{ data: WebhookRow }>("/api/webhooks", body),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["webhooks"] });
      toast.success("Webhook creado");
      setCreated(res.data);
      resetForm();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const update = useUpdate<{ name: string; url: string; events: string[]; enabled: boolean; description?: string }>(
    "/api/webhooks",
    ["webhooks"],
    { onSuccessMessage: "Webhook actualizado", onDone: () => onOpenChange(false) }
  );

  const pending = create.isPending || update.isPending;
  const urlValid = url.trim().length === 0 || isValidHttpUrl(url.trim());
  const valid =
    name.trim().length >= 3 && isValidHttpUrl(url.trim()) && urlValid && events.length >= 1 && events.length <= 4;

  const toggleEvent = (ev: string, on: boolean) => {
    setEvents((prev) => (on ? [...new Set([...prev, ev])] : prev.filter((e) => e !== ev)));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    const payload = {
      name: name.trim(),
      url: url.trim(),
      events,
      enabled,
      description: description.trim() || undefined,
    };
    if (editing && webhook) update.mutate({ id: webhook.id, ...payload });
    else create.mutate(payload);
  };

  const close = (o: boolean) => {
    if (!o) setCreated(null);
    onOpenChange(o);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {created ? (
          /* Éxito del alta: el secret de firma se muestra UNA sola vez. */
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>Webhook «{created.name}» creado</DialogTitle>
              <DialogDescription>
                Úsalo para verificar la autenticidad de las notificaciones que recibas.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 rounded-lg border border-nx-warning/30 bg-nx-warning/10 p-3">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 shrink-0 text-nx-warning" aria-hidden="true" />
                <p className="text-sm font-medium">Secreto de firma (HMAC SHA-256)</p>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Cada POST incluye la cabecera{" "}
                <code className="rounded bg-muted px-1 font-mono text-[11px]">X-Nexoti-Signature: sha256=…</code>{" "}
                calculada con este secret sobre el cuerpo exacto del mensaje.
              </p>
              <div className="flex items-center gap-2">
                <code
                  className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 font-mono text-xs"
                  title={created.secret}
                >
                  {created.secret}
                </code>
                <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => copyText(created.secret)}>
                  <Copy className="h-4 w-4" aria-hidden="true" /> Copiar
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>
                Entendido
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>{editing ? `Editar webhook · ${webhook?.name}` : "Nuevo webhook"}</DialogTitle>
              <DialogDescription>
                Define la URL de destino y los eventos de ticket que la disparan.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-2">
              <Label htmlFor="wh-name">Nombre *</Label>
              <Input
                id="wh-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Ej. Notificar a Teams"
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="wh-url">URL de destino *</Label>
              <Input
                id="wh-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                maxLength={500}
                placeholder="https://ejemplo.com/webhook"
                className="font-mono text-sm"
                required
                aria-invalid={!urlValid}
              />
              {!urlValid && (
                <p className="text-xs text-destructive">
                  La URL debe ser válida y usar protocolo http o https.
                </p>
              )}
            </div>

            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Eventos *</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {Object.entries(WEBHOOK_EVENTS).map(([value, text]) => (
                  <label key={value} className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                    <Checkbox
                      checked={events.includes(value)}
                      onCheckedChange={(v) => toggleEvent(value, v === true)}
                      aria-label={text}
                    />
                    {text}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Entre 1 y 4 eventos. Cada uno enviará un POST firmado a la URL de destino.
              </p>
            </fieldset>

            <div className="grid gap-2">
              <Label htmlFor="wh-desc">Descripción</Label>
              <Textarea
                id="wh-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
                maxLength={300}
                placeholder="Ej. Canal de alertas del NOC (opcional)"
              />
            </div>

            <label className="flex items-center gap-2 text-sm">
              <Switch checked={enabled} onCheckedChange={setEnabled} id="wh-enabled" /> Activo (los
              eventos suscritos se notifican de inmediato)
            </label>

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending || !valid}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                <Webhook className="h-4 w-4" aria-hidden="true" />
                {editing ? "Guardar cambios" : "Crear webhook"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
