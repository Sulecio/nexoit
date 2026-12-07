"use client";
// Nexo TI — Portal del cliente · detalle de ticket (v4.4.2, RF-100/T208)
// Porta la antigua TicketStatusView + PortalSurveyCard con mejor jerarquía:
//  - Resumen: código, badges (estado/prioridad/tema), SLA, asignado, canal y
//    campos personalizados + solicitud original.
//  - Hilo público de comentarios (solo comentarios públicos de la API) con
//    respuesta inline (POST /api/portal/reply — reabre si estaba resuelto).
//  - Encuesta CSAT con anti-redundancia: GET /api/tickets/[id]/survey decide
//    entre formulario y vista de solo lectura (RF-65).
// Autorización v4.4.2: con sesión del dueño basta el código; el flujo anónimo
// pasa código + correo (ambos soportados por las mismas APIs).
// v4.4.6 (RF-116/117): tercera credencial — el token del enlace privado
// (/?portal=1&t=…) autoriza consulta Y respuesta; el hilo muestra los
// adjuntos de la solicitud y de cada respuesta, y la propia respuesta admite
// adjuntos (3 anónimo / 5 con cuenta).
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowLeft, CheckCircle2, Clock, FileText, ImageIcon, MessageSquare,
  Paperclip, RefreshCw, Send, Star, X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/nexoti/page-parts";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { apiGet, apiPost, fmtDateTime, parseSpecs } from "@/lib/nexoti/api";
import { PRIORITIES, TICKET_SOURCES, TICKET_STATUS, label as lbl, priorityBadge, ticketStatusBadge } from "@/lib/nexoti/constants";
import { useAuth } from "@/lib/nexoti/use-auth";
import { cn } from "@/lib/utils";
import type { Ticket, TicketComment } from "@/lib/nexoti/types";
import {
  PORTAL_UPLOAD_ACCEPT, portalMaxFiles, type PortalUploadResult, type StatusResult, type SurveyState,
} from "./portal-shared";

interface PortalTicketDetailProps {
  code?: string;
  /** Flujo anónimo (código + correo). Con sesión no hace falta. */
  email?: string;
  /** v4.4.6: token del enlace privado — autoriza consulta y respuesta. */
  token?: string;
  onBack: () => void;
}

export function PortalTicketDetail({ code, email, token, onBack }: PortalTicketDetailProps) {
  const { session } = useAuth();
  const [reply, setReply] = useState("");
  const [replyFiles, setReplyFiles] = useState<PortalUploadResult[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const replyInputRef = useRef<HTMLInputElement>(null);
  const autenticado = !!session || !!token;
  const maxFiles = portalMaxFiles(autenticado);

  const q = useQuery({
    queryKey: ["portal-status", code ?? "", email ?? "", token ?? ""],
    queryFn: () =>
      apiPost<StatusResult>(
        "/api/portal/status",
        token ? { token } : email ? { code: code!, email } : { code: code! }
      ),
  });
  const t = q.data?.ticket;
  const comments = q.data?.comments ?? [];

  // Encuesta (RF-65, anti-redundancia): se consulta con el correo del flujo o
  // con el correo de la cuenta autenticada (la API valida contra el solicitante).
  const surveyDone = !!t && (t.status === "resuelto" || t.status === "cerrado");
  const surveyEmail = email ?? session?.email ?? t?.requester?.email ?? null;
  const surveyQ = useQuery({
    queryKey: ["portal-survey", t?.id ?? "", surveyEmail ?? ""],
    queryFn: () =>
      apiGet<SurveyState>(
        `/api/tickets/${t?.id}/survey?requesterEmail=${encodeURIComponent(surveyEmail ?? "")}`
      ),
    enabled: surveyDone && !!surveyEmail,
    retry: false,
  });
  // El GET manda; si falla (p. ej. un agente con sesión abierta navegando el
  // portal recibe 403), se respalda con el rating que ya trae /api/portal/status.
  const survey: SurveyState | undefined = surveyQ.data ?? (
    t?.satisfactionRating
      ? {
          ticketCode: t.code,
          status: t.status,
          isRequester: true,
          responded: true,
          canRespond: false,
          rating: t.satisfactionRating,
          comment: t.satisfactionComment ?? undefined,
          respondedAt: t.satisfactionAt ?? undefined,
        }
      : undefined
  );

  const submitReply = async () => {
    const body = reply.trim();
    // Con token no hace falta código (el enlace privado es la credencial).
    if ((!body && replyFiles.length === 0) || sendingReply || (!code && !token)) return;
    setSendingReply(true);
    setReplyError(null);
    try {
      const res = await apiPost<{ reopened: boolean }>("/api/portal/reply", {
        ...(code ? { code } : {}),
        ...(email ? { email } : {}),
        ...(token ? { token } : {}),
        message: body || "(archivo adjunto)",
        ...(replyFiles.length > 0 ? { attachmentIds: replyFiles.map((f) => f.id) } : {}),
      });
      setReply("");
      setReplyFiles([]);
      toast.success("Respuesta enviada");
      if (res.reopened) {
        toast.info("Tu mensaje reabrió el ticket: el equipo lo revisará de nuevo.");
      }
      void q.refetch();
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : "No se pudo enviar la respuesta");
    } finally {
      setSendingReply(false);
    }
  };

  // Adjuntos de la respuesta (RF-117): misma subida validada del formulario
  const pickReplyFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const pendientes = Array.from(list);
    if (replyFiles.length + pendientes.length > maxFiles) {
      toast.error(`Puedes adjuntar hasta ${maxFiles} archivos por respuesta`);
      return;
    }
    setUploading(true);
    const subidos: PortalUploadResult[] = [];
    for (const f of pendientes) {
      try {
        const form = new FormData();
        form.append("file", f);
        const res = await fetch("/api/portal/upload", { method: "POST", body: form });
        const json = (await res.json().catch(() => ({}))) as PortalUploadResult & { error?: string };
        if (!res.ok) throw new Error(json.error || `No se pudo subir ${f.name}`);
        subidos.push(json);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `No se pudo subir ${f.name}`);
      }
    }
    if (subidos.length > 0) setReplyFiles((prev) => [...prev, ...subidos]);
    setUploading(false);
    if (replyInputRef.current) replyInputRef.current.value = "";
  };

  const customFields = t?.customFields ? parseSpecs(t.customFields) : null;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      {/* Encabezado: volver + actualizar */}
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Volver
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => q.refetch()}
          aria-label="Actualizar ticket"
          className="size-11"
        >
          <RefreshCw className={cn("h-4 w-4", q.isFetching && "animate-spin")} aria-hidden="true" />
        </Button>
      </div>

      {q.isLoading ? (
        <div className="space-y-3 rounded-xl border bg-card p-6" aria-busy="true">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar el ticket"
          description={q.error instanceof Error ? q.error.message : "Error desconocido"}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Reintentar
            </Button>
          }
        />
      ) : !t ? null : (
        <>
          {/* ==================== Resumen del ticket ==================== */}
          <article className="rounded-xl border bg-card p-5 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" className="font-mono">{t.code}</Badge>
              <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
              <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
              <Badge variant="outline" className="text-xs">{t.helpTopic?.name ?? "General"}</Badge>
            </div>
            <h2 className="mt-2 text-lg font-semibold leading-snug sm:text-xl">{t.title}</h2>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Abierto</dt>
                <dd className="mt-0.5 font-medium">{fmtDateTime(t.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Vence (SLA)</dt>
                <dd className="mt-0.5 font-medium">{fmtDateTime(t.slaDueAt)}</dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Asignado a</dt>
                <dd className="mt-0.5 font-medium">{t.assignee?.name ?? t.team?.name ?? "En cola"}</dd>
              </div>
              <div>
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Canal</dt>
                <dd className="mt-0.5 font-medium">{lbl(TICKET_SOURCES, t.source)}</dd>
              </div>
            </dl>

            {customFields && Object.keys(customFields).length > 0 && (
              <div className="mt-4 rounded-md bg-muted/50 p-3 text-sm">
                {Object.entries(customFields).map(([k, v]) => (
                  <p key={k}>
                    <span className="text-muted-foreground">{k}:</span>{" "}
                    <span className="font-medium">{v || "—"}</span>
                  </p>
                ))}
              </div>
            )}

            {t.description && (
              <div className="mt-4 rounded-lg border bg-muted/30 p-3">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Solicitud original · {fmtDateTime(t.createdAt)}
                </p>
                <p className="whitespace-pre-wrap text-sm leading-relaxed">{t.description}</p>
                {/* v4.4.6 (RF-117.5): adjuntos de la solicitud */}
                {(t.descriptionAttachments ?? []).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {t.descriptionAttachments!.map((a) => (
                      <a
                        key={a.id}
                        href={`/api/files/${a.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs transition-colors hover:border-[var(--brand)]/50"
                        title={`${a.filename} · ${(a.size / 1024).toFixed(0)} KB`}
                      >
                        {a.mime.startsWith("image/") ? (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                        ) : (
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                        )}
                        <span className="truncate">{a.filename}</span>
                        <span className="shrink-0 text-[10px] text-muted-foreground">{(a.size / 1024).toFixed(0)} KB</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </article>

          {/* ==================== Conversación pública ==================== */}
          <section aria-labelledby="ptd-conversacion" className="rounded-xl border bg-card p-5 shadow-sm sm:p-6">
            <h3 id="ptd-conversacion" className="flex items-center gap-1.5 text-sm font-semibold">
              <MessageSquare className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Conversación con soporte
            </h3>

            {comments.length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                <Clock className="mx-auto mb-2 h-5 w-5" aria-hidden="true" />
                Tu solicitud está en cola. Un agente te responderá pronto.
              </p>
            ) : (
              <ul className="mt-4 space-y-3 [&>li]:max-w-full">
                {comments.map((c) => (
                  <li
                    key={c.id}
                    className={cn(
                      "rounded-lg border p-3",
                      c.author?.id === t.requesterId
                        ? "bg-muted/30"
                        : "border-[var(--brand)]/20 bg-[var(--brand)]/5 dark:border-[var(--brand-bright)]/30 dark:bg-[var(--brand-bright)]/10"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span className="text-sm font-medium">
                        {c.author?.id === t.requesterId ? "Tú" : c.author?.name ?? "Soporte"}
                      </span>
                      <span className="text-xs text-muted-foreground">{fmtDateTime(c.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed">{c.body}</p>
                    {/* v4.4.6 (RF-117.5): adjuntos de la respuesta */}
                    {(c.attachments ?? []).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {c.attachments!.map((a) => (
                          <a
                            key={a.id}
                            href={`/api/files/${a.upload.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs transition-colors hover:border-[var(--brand)]/50"
                            title={`${a.upload.filename} · ${(a.upload.size / 1024).toFixed(0)} KB`}
                          >
                            {a.upload.mime.startsWith("image/") ? (
                              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                            )}
                            <span className="truncate">{a.upload.filename}</span>
                            <span className="shrink-0 text-[10px] text-muted-foreground">{(a.upload.size / 1024).toFixed(0)} KB</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {/* Responder */}
            {t.status !== "cancelado" ? (
              <div className="mt-4 space-y-2 border-t pt-4">
                <Label htmlFor="ptd-reply">Agregar una respuesta</Label>
                <Textarea
                  id="ptd-reply"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Escribe aquí tu respuesta al equipo de soporte…"
                  rows={3}
                  maxLength={4000}
                />
                {/* v4.4.6 (RF-117): adjuntos en la respuesta */}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={replyInputRef}
                    id="ptd-reply-files"
                    type="file"
                    multiple
                    accept={PORTAL_UPLOAD_ACCEPT}
                    className="sr-only"
                    onChange={(e) => { void pickReplyFiles(e.target.files); }}
                    disabled={uploading || replyFiles.length >= maxFiles}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => replyInputRef.current?.click()}
                    disabled={uploading || replyFiles.length >= maxFiles}
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    {replyFiles.length >= maxFiles ? `Máximo ${maxFiles}` : "Adjuntar"}
                  </Button>
                  {replyFiles.map((f) => (
                    <span
                      key={f.id}
                      className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border bg-muted/50 py-1 pl-2.5 pr-1 text-xs"
                    >
                      {f.kind === "image" ? (
                        <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--brand)] dark:text-[var(--brand-bright)]" aria-hidden="true" />
                      )}
                      <span className="truncate" title={f.filename}>{f.filename}</span>
                      <button
                        type="button"
                        onClick={() => setReplyFiles((prev) => prev.filter((x) => x.id !== f.id))}
                        aria-label={`Quitar ${f.filename}`}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
                {replyError && (
                  <p
                    role="alert"
                    className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {replyError}
                  </p>
                )}
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={submitReply}
                    disabled={(!reply.trim() && replyFiles.length === 0) || sendingReply}
                  >
                    {sendingReply ? (
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    Enviar respuesta
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Si respondes después de que el ticket fue resuelto, se reabrirá automáticamente.
                </p>
              </div>
            ) : (
              <p className="mt-4 border-t pt-4 text-sm text-muted-foreground">
                Este ticket fue cancelado y ya no admite respuestas.
              </p>
            )}
          </section>

          {/* ==================== Encuesta de satisfacción ==================== */}
          {(t.status === "resuelto" || t.status === "cerrado") && !!surveyEmail && (
            <SurveyCard
              ticketId={t.id}
              email={surveyEmail}
              survey={survey}
              loading={surveyQ.isPending}
              onResponded={() => {
                // Recarga encuesta + ticket para pasar a la vista de solo lectura.
                void surveyQ.refetch();
                void q.refetch();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

// ==================== Encuesta CSAT (port de PortalSurveyCard, RF-65) ====================

function SurveyCard({
  ticketId, email, survey, loading, onResponded,
}: {
  ticketId: string;
  email: string;
  survey?: SurveyState;
  /** Mientras se resuelve el GET se muestra un esqueleto (evita un destello). */
  loading: boolean;
  onResponded: () => void;
}) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Envío local exitoso: muestra la vista de solo lectura de inmediato,
  // sin esperar el refetch del GET (y aunque este falle).
  const [justSent, setJustSent] = useState<{ rating: number; comment: string } | null>(null);

  const submit = async () => {
    if (!rating || sending) return;
    setSending(true);
    setError(null);
    try {
      await apiPost(`/api/tickets/${ticketId}/survey`, {
        rating,
        comment: comment.trim() || null,
        // Email con el que el usuario consultó el ticket: la API lo valida
        // contra el solicitante (403 con { error } si no coincide).
        requesterEmail: email,
      });
      toast.success("Gracias por tu retroalimentación");
      setJustSent({ rating, comment: comment.trim() });
      onResponded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar la encuesta");
    } finally {
      setSending(false);
    }
  };

  // Vista de solo lectura: datos del GET anti-redundancia o, si acaba de
  // enviar, los valores locales mientras llega la recarga.
  const readOnly = justSent
    ? { rating: justSent.rating, comment: justSent.comment || null, respondedAt: null as string | null }
    : survey?.responded
      ? { rating: survey.rating ?? 0, comment: survey.comment ?? null, respondedAt: survey.respondedAt ?? null }
      : null;

  return (
    <section aria-labelledby="ptd-encuesta" className="rounded-xl border bg-card p-5 shadow-sm sm:p-6">
      <h3 id="ptd-encuesta" className="flex items-center gap-1.5 text-sm font-semibold">
        <Star className="h-4 w-4 text-yellow-500" aria-hidden="true" />
        Encuesta de satisfacción
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground">¿Cómo fue tu experiencia?</p>

      {loading && !readOnly ? (
        <div className="mt-3 space-y-2" aria-busy="true">
          <Skeleton className="h-6 w-44" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : readOnly ? (
        <div className="mt-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-nx-success">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Encuesta respondida
          </p>
          <p className="mt-2 flex items-center gap-1" aria-label={`Calificación: ${readOnly.rating} de 5`}>
            {[1, 2, 3, 4, 5].map((i) => (
              <Star
                key={i}
                className={cn(
                  "h-5 w-5",
                  i <= readOnly.rating ? "fill-yellow-400 text-yellow-500" : "text-muted-foreground/40"
                )}
                aria-hidden="true"
              />
            ))}
            <span className="ml-1 text-sm font-bold tabular-nums">{readOnly.rating}/5</span>
          </p>
          {readOnly.comment && (
            <p className="mt-1.5 rounded-md bg-muted/50 p-2 text-sm italic">“{readOnly.comment}”</p>
          )}
          {readOnly.respondedAt && (
            <p className="mt-2 text-xs text-muted-foreground">
              Respondida el {fmtDateTime(readOnly.respondedAt)}
            </p>
          )}
          <p className="mt-1 text-xs text-muted-foreground">Gracias por ayudarnos a mejorar.</p>
        </div>
      ) : (
        <form
          className="mt-2 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="text-sm text-muted-foreground">
            Califica la atención recibida en este ticket:
          </p>
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Calificar atención">
            {[1, 2, 3, 4, 5].map((i) => {
              const active = i <= (hover || rating);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => setRating(i)}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(0)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(0)}
                  aria-label={`Calificar con ${i} de 5`}
                  aria-pressed={rating === i}
                  className="rounded-md p-1 transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Star
                    className={cn(
                      "h-7 w-7 transition-colors",
                      active ? "fill-yellow-400 text-yellow-500" : "text-muted-foreground/50"
                    )}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
            {rating > 0 && (
              <span className="ml-1 text-sm font-bold tabular-nums text-yellow-600 dark:text-yellow-400">
                {rating}/5
              </span>
            )}
          </div>
          <Textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Comentario (opcional) — ¿qué podemos mejorar?"
            rows={3}
            maxLength={1000}
            aria-label="Comentario de la encuesta"
          />
          {error && (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" disabled={!rating || sending}>
              {sending ? (
                <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              Enviar encuesta
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
