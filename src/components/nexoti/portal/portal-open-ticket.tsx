"use client";
// Nexo TI — Portal del cliente · abrir ticket (v4.4.2, RF-100/T208; v4.4.6 RF-115/117)
// Porta la antigua OpenTicketForm: temas de ayuda públicos (GET /api/help-topics)
// con campos dinámicos runtime v2 (tipos extendidos + visibilidad condicional)
// y envío a POST /api/portal/open. Mejoras de experiencia:
//  - Datos de contacto precargados desde la cuenta (si hay sesión).
//  - Pantalla de éxito con el código destacado, botón de copiar y acceso
//    directo a la consulta de estado.
//  - Validación inline y estados de carga/error claros.
// v4.4.6:
//  - Respeta la modalidad portal_access_mode: en "solo autenticados" el
//    visitante sin sesión ve una tarjeta que le invita a entrar/registrarse.
//  - Adjuntos con restricciones (3 anónimo / 5 con cuenta, 5 MB, allowlist):
//    suben a /api/portal/upload y se enlazan al crear el ticket.
//  - Pantalla de éxito con el enlace privado cuando el correo no pudo enviarse.
import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, Check, CheckCircle2, Copy, FileText, ImageIcon, Link2, Loader2,
  Lock, Paperclip, Send, UserRound, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { apiPost } from "@/lib/nexoti/api";
import {
  dynInputType, dynMultiValues, isDynFieldValid, isDynFieldVisible, parseDynFields,
} from "@/lib/nexoti/kb-issues";
import type { PortalAccessMode } from "@/lib/nexoti/portal-access";
import type { HelpTopic, ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";
import {
  PORTAL_UPLOAD_ACCEPT, portalMaxFiles, type OpenResult, type PortalUploadResult,
} from "./portal-shared";

interface PortalOpenTicketProps {
  /** Precarga de contacto desde la cuenta del cliente autenticado. */
  defaultContact?: { name?: string; email?: string; phone?: string } | null;
  /** v4.4.6 (RF-115): modalidad configurada por el admin. */
  accessMode?: PortalAccessMode;
  /** v4.4.6: abre el diálogo de acceso cuando la modalidad lo exige. */
  onRequireAuth?: () => void;
  /** Acción "Consultar estado" de la pantalla de éxito. */
  onViewStatus: (code: string, email?: string) => void;
}

export function PortalOpenTicket({ defaultContact, accessMode, onRequireAuth, onViewStatus }: PortalOpenTicketProps) {
  const autenticado = !!defaultContact?.email;
  const [name, setName] = useState(defaultContact?.name ?? "");
  const [email, setEmail] = useState(defaultContact?.email ?? "");
  const [phone, setPhone] = useState(defaultContact?.phone ?? "");
  const [topicId, setTopicId] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<PortalUploadResult[]>([]);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<OpenResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const maxFiles = portalMaxFiles(autenticado);

  const topicsQ = useQuery({
    queryKey: ["help-topics", "public"],
    queryFn: async () => {
      const res = await fetch("/api/help-topics");
      if (!res.ok) throw new Error("No se pudieron cargar los temas");
      const json = (await res.json()) as ListResponse<HelpTopic>;
      return json.data.filter((t) => t.active && t.isPublic);
    },
  });
  const topics = topicsQ.data ?? [];
  const selectedTopic = useMemo(() => topics.find((t) => t.id === topicId) ?? null, [topics, topicId]);
  // Campos dinámicos del tema (runtime v2: tipos extendidos + visibilidad condicional)
  const topicFields = useMemo(
    () => parseDynFields(selectedTopic?.formFields),
    [selectedTopic]
  );

  const valid =
    name.trim().length >= 3 &&
    /.+@.+\..+/.test(email) &&
    topicId &&
    subject.trim().length >= 5 &&
    message.trim().length >= 10 &&
    topicFields
      .filter((f) => f.type !== "section" && isDynFieldVisible(f, custom))
      .every((f) => isDynFieldValid(f, custom));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await apiPost<OpenResult>("/api/portal/open", {
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim() || null,
        helpTopicId: topicId,
        subject: subject.trim(),
        message: message.trim(),
        customFields: Object.keys(custom).length > 0 ? custom : null,
        attachmentIds: files.length > 0 ? files.map((f) => f.id) : undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el ticket");
    } finally {
      setSending(false);
    }
  };

  // ---- Adjuntos (RF-117): subida inmediata con validación server-side ----
  const pickFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const pendientes = Array.from(list);
    if (files.length + pendientes.length > maxFiles) {
      toast.error(`Puedes adjuntar hasta ${maxFiles} archivos${autenticado ? "" : " sin cuenta (con cuenta son 5)"}`);
      return;
    }
    setUploading(true);
    const subidos: PortalUploadResult[] = [];
    for (const f of pendientes) {
      try {
        const form = new FormData();
        form.append("file", f);
        const res = await fetch("/api/portal/upload", { method: "POST", body: form });
        const body = (await res.json().catch(() => ({}))) as PortalUploadResult & { error?: string };
        if (!res.ok) throw new Error(body.error || `No se pudo subir ${f.name}`);
        subidos.push(body);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `No se pudo subir ${f.name}`);
      }
    }
    if (subidos.length > 0) setFiles((prev) => [...prev, ...subidos]);
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const copyCode = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.code);
      setCopied(true);
      toast.success("Código copiado al portapapeles");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("No se pudo copiar. Selecciónalo manualmente.");
    }
  };

  // ==================== Éxito ====================
  if (result) {
    return (
      <div className="rounded-2xl border bg-card p-6 text-center shadow-sm sm:p-8">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-nx-success/10 text-nx-success">
          <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold">Solicitud registrada</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Guarda tu código de seguimiento para consultar el estado en cualquier momento:
        </p>
        <div className="mx-auto mt-4 flex w-fit items-center gap-2">
          <p
            className="rounded-lg border-2 border-dashed bg-muted/50 px-4 py-2 font-mono text-xl font-bold tracking-wider"
            aria-live="polite"
          >
            {result.code}
          </p>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={copyCode}
            aria-label={copied ? "Código copiado" : "Copiar código al portapapeles"}
            className="size-11"
          >
            {copied ? (
              <Check className="h-4 w-4 text-nx-success" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          Enviamos una confirmación a <span className="font-medium text-foreground">{email}</span>{" "}
          con los detalles de tu solicitud.
        </p>
        {/* v4.4.6 (RF-116.2): sin SMTP el enlace privado se muestra aquí */}
        {result.accessPath && !result.emailed && (
          <div
            role="status"
            className="mx-auto mt-4 max-w-md rounded-xl border border-amber-300 bg-amber-50 p-4 text-left dark:border-amber-900 dark:bg-amber-950"
          >
            <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-900 dark:text-amber-200">
              <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" /> Tu enlace privado
            </p>
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
              El correo no pudo enviarse (sin SMTP configurado), así que guárdalo ahora: te da
              acceso directo a este ticket, sin cuenta, durante 180 días.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md border bg-background px-2 py-1.5 font-mono text-[11px]">
                {result.accessPath}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard
                    .writeText(`${window.location.origin}${result.accessPath}`)
                    .then(() => toast.success("Enlace copiado al portapapeles"))
                    .catch(() => toast.error("No se pudo copiar. Selecciónalo manualmente."));
                }}
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copiar
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              className="mt-2 w-full"
              onClick={() => {
                // El enlace privado es la vía sin cuenta: navega con el token
                // (aterriza directo en el detalle, sin pedir código ni correo).
                if (result.accessPath) window.location.href = result.accessPath;
                else onViewStatus(result.code, email.trim());
              }}
            >
              Abrir mi ticket ahora
            </Button>
          </div>
        )}
        <div className="mt-5 flex flex-col justify-center gap-2 sm:flex-row">
          <Button onClick={() => onViewStatus(result.code, email.trim())}>
            Consultar estado del ticket
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setResult(null);
              setSubject(""); setMessage(""); setTopicId(""); setCustom({}); setFiles([]);
            }}
          >
            Abrir otro ticket
          </Button>
        </div>
      </div>
    );
  }

  // ==================== Formulario ====================
  // v4.4.6 (RF-115.3): modalidad "solo autenticados" — sin sesión no hay
  // formulario: tarjeta clara con las dos vías para identificarse.
  if (accessMode === "authenticated" && !autenticado) {
    return (
      <div className="mx-auto w-full max-w-xl">
        <Card className="border-[var(--brand)]/25">
          <CardHeader className="text-center">
            <span
              aria-hidden="true"
              className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
            >
              <Lock className="h-7 w-7" />
            </span>
            <CardTitle className="text-lg">Se necesita una cuenta</CardTitle>
            <CardDescription>
              Este portal está configurado para atender tickets solo a clientes
              identificados. Inicia sesión o regístrate — toma menos de un minuto.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            <Button size="lg" onClick={onRequireAuth}>
              <Lock className="h-4 w-4" aria-hidden="true" /> Iniciar sesión
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              ¿Prefieres llamar? La mesa de servicio también registra tu incidencia por teléfono.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Abrir un ticket</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Cuéntanos qué necesitas. Con más detalle podremos atenderte más rápido.
        </p>
      </div>

      {/* Sección: datos de contacto */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Datos de contacto</CardTitle>
          <CardDescription>¿Quién reporta la solicitud?</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          {defaultContact?.email && (
            <p className="flex items-center gap-2 rounded-md bg-[var(--brand)]/5 px-3 py-2 text-xs text-muted-foreground sm:col-span-2 dark:bg-[var(--brand-bright)]/10">
              <UserRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Datos precargados de tu cuenta. Ajústalos solo si este ticket corresponde a otra persona.
            </p>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="pt-name">Nombre completo *</Label>
            <Input
              id="pt-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="María López"
              maxLength={80}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pt-email">Correo electrónico *</Label>
            <Input
              id="pt-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="maria@empresa.com"
              maxLength={120}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pt-phone">Teléfono (opcional)</Label>
            <Input
              id="pt-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+502 5550 0000"
              maxLength={30}
            />
          </div>
        </CardContent>
      </Card>

      {/* Sección: detalle de la solicitud */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">2. Detalle de la solicitud</CardTitle>
          <CardDescription>Elige el tema que mejor describa tu caso.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="pt-topic">¿Con qué te ayudamos? *</Label>
            {topicsQ.isLoading ? (
              <Skeleton className="h-10 w-full" />
            ) : (
              <Select value={topicId} onValueChange={setTopicId}>
                <SelectTrigger id="pt-topic" aria-label="Tema de ayuda">
                  <SelectValue placeholder={topics.length === 0 ? "Sin temas disponibles" : "Selecciona un tema"} />
                </SelectTrigger>
                <SelectContent>
                  {topics.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                      {t.slaPlan ? ` · responde en ≤${t.slaPlan.graceHours}h` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {selectedTopic?.description && (
            <p className="rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              {selectedTopic.description}
            </p>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="pt-subject">Asunto *</Label>
            <Input
              id="pt-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Resumen breve del problema"
              maxLength={140}
              required
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pt-message">Describe tu solicitud *</Label>
            <Textarea
              id="pt-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Incluye detalles: qué pasó, desde cuándo, mensajes de error, qué intentaste…"
              rows={5}
              maxLength={4000}
              required
            />
          </div>

          {/* v4.4.6 (RF-117): adjuntos con restricciones */}
          <div className="grid gap-1.5">
            <Label htmlFor="pt-files">Adjuntar archivos (opcional)</Label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                id="pt-files"
                type="file"
                multiple
                accept={PORTAL_UPLOAD_ACCEPT}
                className="sr-only"
                onChange={(e) => { void pickFiles(e.target.files); }}
                disabled={uploading || files.length >= maxFiles}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || files.length >= maxFiles}
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Paperclip className="h-4 w-4" aria-hidden="true" />
                )}
                {files.length >= maxFiles ? `Máximo ${maxFiles} archivos` : "Agregar archivos"}
              </Button>
              <span className="text-xs text-muted-foreground">
                Hasta {maxFiles} · 5 MB c/u · imágenes, PDF y Office
              </span>
            </div>
            {files.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" aria-label="Archivos adjuntados">
                {files.map((f) => (
                  <li
                    key={f.id}
                    className="inline-flex max-w-[240px] items-center gap-1.5 rounded-full border bg-muted/50 py-1 pl-2.5 pr-1 text-xs"
                  >
                    {f.kind === "image" ? (
                      <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                    ) : (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                    )}
                    <span className="truncate" title={f.filename}>{f.filename}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {(f.size / 1024).toFixed(0)} KB
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiles((prev) => prev.filter((x) => x.id !== f.id))}
                      aria-label={`Quitar ${f.filename}`}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Sección: campos dinámicos del tema */}
      {topicFields.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Información adicional</CardTitle>
            <CardDescription>Datos específicos del tema seleccionado.</CardDescription>
          </CardHeader>
          <CardContent>
            <fieldset className="grid gap-3 sm:grid-cols-2" disabled={sending}>
              {topicFields.map((f) => {
                if (f.type === "section") {
                  return (
                    <div key={f.key} className="sm:col-span-2">
                      <p className="border-b pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        {f.label}
                      </p>
                    </div>
                  );
                }
                if (!isDynFieldVisible(f, custom)) return null;
                const setValue = (v: string) => setCustom((p) => ({ ...p, [f.key]: v }));
                if (f.type === "checkbox") {
                  return (
                    <div key={f.key} className="grid gap-1.5">
                      <label
                        htmlFor={`pcf-${f.key}`}
                        className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors hover:bg-muted/50"
                      >
                        <Checkbox
                          id={`pcf-${f.key}`}
                          checked={(custom[f.key] ?? "") === "Sí"}
                          onCheckedChange={(c) => setValue(c ? "Sí" : "")}
                        />
                        {f.label}
                        {f.required ? " *" : ""}
                      </label>
                    </div>
                  );
                }
                if (f.type === "multiselect") {
                  const selected = dynMultiValues(custom[f.key]);
                  return (
                    <div key={f.key} className="grid gap-1.5">
                      <span className="text-sm font-medium leading-none">
                        {f.label}
                        {f.required ? " *" : ""}
                      </span>
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label={f.label}>
                        {(f.options ?? []).map((o) => {
                          const on = selected.includes(o);
                          return (
                            <button
                              key={o}
                              type="button"
                              aria-pressed={on}
                              onClick={() =>
                                setValue((on ? selected.filter((v) => v !== o) : [...selected, o]).join(", "))
                              }
                              className={cn(
                                "min-h-9 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                                on
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "bg-background hover:bg-muted"
                              )}
                            >
                              {o}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                }
                return (
                  <div key={f.key} className={cn("grid gap-1.5", f.type === "textarea" && "sm:col-span-2")}>
                    <Label htmlFor={`pcf-${f.key}`}>
                      {f.label}
                      {f.required ? " *" : ""}
                    </Label>
                    {f.type === "textarea" ? (
                      <Textarea
                        id={`pcf-${f.key}`}
                        value={custom[f.key] ?? ""}
                        onChange={(e) => setValue(e.target.value)}
                        rows={2}
                        maxLength={2000}
                      />
                    ) : f.type === "select" ? (
                      <Select value={custom[f.key] ?? ""} onValueChange={setValue}>
                        <SelectTrigger id={`pcf-${f.key}`}>
                          <SelectValue placeholder="Selecciona…" />
                        </SelectTrigger>
                        <SelectContent>
                          {(f.options ?? []).map((o) => (
                            <SelectItem key={o} value={o}>{o}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        id={`pcf-${f.key}`}
                        type={dynInputType(f.type)}
                        value={custom[f.key] ?? ""}
                        onChange={(e) => setValue(e.target.value)}
                      />
                    )}
                  </div>
                );
              })}
            </fieldset>
          </CardContent>
        </Card>
      )}

      {error && (
        <p
          role="alert"
          className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {error}
        </p>
      )}

      <div className="space-y-2">
        <Button type="submit" size="lg" className="w-full" disabled={!valid || sending}>
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          Enviar solicitud
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          Al enviar recibirás un correo de confirmación con tu código de ticket.
        </p>
      </div>
    </form>
  );
}
