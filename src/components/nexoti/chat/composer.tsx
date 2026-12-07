"use client";
/**
 * Nexo TI — Chat interno · composer (v3.0, RF-63)
 *
 * Compartido por la consola y el widget de soporte del portal:
 * - Textarea auto-resize: Enter envía, Shift+Enter salto de línea.
 * - Adjuntos: input oculto con allowlist (.png .jpg .jpeg .webp .pdf .txt
 *   .csv .xlsx .docx .zip), máx 10 MB y 5 por mensaje; se suben a staging al
 *   elegir (POST /api/chat/upload) y se muestran como chips con X para quitar.
 *   v4.4.5 (T401): si el envío falla (desconexión, ack con error), el texto y
 *   las chips de adjuntos se RESTAURAN — el staging sigue válido 24 h, el
 *   usuario no pierde su trabajo por una caída pasajera.
 * - typing:start / typing:stop con debounce de 600 ms al teclear.
 * - Indicador "escribiendo…" del otro lado (lo pasa el hilo por props).
 * - contextLabel (v4.0, RF-70): toggle MapPin "adjuntar contexto" que prefija
 *   los envíos con "[Contexto: {módulo}] " (widget flotante de la consola);
 *   es opcional y retrocompatible — sin ella el composer queda como en v3.0.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { Loader2, MapPin, Paperclip, Send, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  CHAT_ACCEPT, CHAT_MAX_UPLOAD_BYTES, formatBytes, type StagedAttachment,
} from "./types";

const MAX_ADJUNTOS = 5; // plan §4.3 (chat-service)
const TYPING_DEBOUNCE_MS = 600;

interface ComposerProps {
  /**
   * Envía el mensaje. v4.4.5: puede reportar el resultado de forma asíncrona
   * con `onResult(false)` para que el composer RESTAURE texto y adjuntos si
   * el envío falló (el ack del socket llega después de que la UI ya limpió).
   * También puede devolver `false` síncronamente (p. ej. sin conexión).
   */
  onSend: (
    body: string,
    attachmentIds: string[],
    onResult?: (ok: boolean) => void
  ) => boolean | void;
  disabled?: boolean;
  /** Pista corta cuando está deshabilitado (p. ej. "Conectando…"). */
  disabledHint?: string;
  /** "Renata está escribiendo…" — lo calcula el hilo con los eventos typing. */
  typingLabel?: string | null;
  onTypingStart?: () => void;
  onTypingStop?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  /**
   * Etiqueta del módulo activo de la consola (v4.0, RF-70 — widget flotante):
   * si se define, muestra el toggle "adjuntar contexto" (MapPin) y los envíos
   * se prefijan con "[Contexto: {etiqueta}] ". Opcional y retrocompatible.
   */
  contextLabel?: string;
}

export function ChatComposer({
  onSend,
  disabled = false,
  disabledHint,
  typingLabel,
  onTypingStart,
  onTypingStop,
  placeholder = "Escribe un mensaje…",
  autoFocus = false,
  contextLabel,
}: ComposerProps) {
  const [text, setText] = useState("");
  const [staged, setStaged] = useState<StagedAttachment[]>([]);
  const [uploading, setUploading] = useState(false);
  // (v4.0, RF-70) adjuntar el contexto del módulo activo al próximo envío
  const [adjuntarContexto, setAdjuntarContexto] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingActive = useRef(false);

  // Auto-resize del textarea (máx ~6 líneas).
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 150)}px`;
  }, [text]);

  const stopTyping = () => {
    if (typingTimer.current) {
      clearTimeout(typingTimer.current);
      typingTimer.current = null;
    }
    if (typingActive.current) {
      typingActive.current = false;
      onTypingStop?.();
    }
  };

  const handleTyping = () => {
    if (!typingActive.current) {
      typingActive.current = true;
      onTypingStart?.();
    }
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => stopTyping(), TYPING_DEBOUNCE_MS);
  };

  const enviar = () => {
    const cuerpo = text.trim();
    if (disabled || uploading) return;
    // (v4.0, RF-70) prefijo de contexto del módulo activo (widget flotante).
    const final =
      adjuntarContexto && contextLabel
        ? `[Contexto: ${contextLabel}]${cuerpo ? ` ${cuerpo}` : ""}`
        : cuerpo;
    if (!final && staged.length === 0) return;
    // v4.4.5 (T401): snapshot para restaurar si el envío falla — el staging
    // sigue válido 24 h en el servidor, así que reintentar no requiere subir
    // de nuevo los archivos.
    const textoPrevio = text;
    const stagingPrevio = staged;
    const ids = stagingPrevio.map((s) => s.stagingId);
    const restaurar = () => {
      setText(textoPrevio);
      setStaged((prev) => (prev.length > 0 ? prev : stagingPrevio));
    };
    const aceptado = onSend(final, ids, (ok) => {
      if (!ok) restaurar();
    });
    if (aceptado === false) {
      // rechazo síncrono (sin conexión): el hilo ya mostró el toast
      return; // no limpiar nada
    }
    setText("");
    setStaged([]);
    stopTyping();
    taRef.current?.focus();
  };

  const elegirArchivos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const pendientes = Array.from(files);
    if (staged.length + pendientes.length > MAX_ADJUNTOS) {
      toast.error(`Máximo ${MAX_ADJUNTOS} adjuntos por mensaje.`);
      return;
    }
    setUploading(true);
    try {
      for (const file of pendientes) {
        if (file.size > CHAT_MAX_UPLOAD_BYTES) {
          toast.error(`"${file.name}" supera el límite de 10 MB.`);
          continue;
        }
        // Subida a staging por REST (no por socket, plan §4.3). El parche
        // global de fetch adjunta el Bearer automáticamente.
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/chat/upload", { method: "POST", body: form });
        const data = (await res.json().catch(() => ({}))) as StagedAttachment & { error?: string };
        if (!res.ok) {
          toast.error(data.error ?? `No se pudo subir "${file.name}".`);
          continue;
        }
        setStaged((prev) =>
          prev.some((s) => s.stagingId === data.stagingId) ? prev : [...prev, {
            stagingId: data.stagingId,
            filename: data.filename,
            mimeType: data.mimeType,
            sizeBytes: data.sizeBytes,
          }]
        );
      }
    } catch {
      toast.error("No se pudo subir el adjunto. Intenta de nuevo.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = ""; // permitir reelegir el mismo archivo
    }
  };

  const puedeEnviar = !disabled && !uploading && (text.trim().length > 0 || staged.length > 0);

  return (
    <div className="border-t bg-card/60 px-3 py-2.5 sm:px-4">
      {/* Indicador "escribiendo…" del destinatario */}
      <p
        className={cn(
          "mb-1 flex h-4 items-center gap-1 text-[11px] text-muted-foreground transition-opacity",
          typingLabel ? "opacity-100" : "opacity-0"
        )}
        aria-live="polite"
        role="status"
      >
        {typingLabel && (
          <>
            <span className="flex gap-0.5" aria-hidden="true">
              <span className="h-1 w-1 animate-bounce rounded-full bg-muted-foreground/70 [animation-delay:0ms]" />
              <span className="h-1 w-1 animate-bounce rounded-full bg-muted-foreground/70 [animation-delay:120ms]" />
              <span className="h-1 w-1 animate-bounce rounded-full bg-muted-foreground/70 [animation-delay:240ms]" />
            </span>
            <span className="truncate">{typingLabel}</span>
          </>
        )}
      </p>

      {/* Aviso de contexto activo (v4.0 RF-70; copy aclarado en v4.4.5, T403):
          muestra EXACTAMENTE qué se enviará — el prefijo [Contexto: …] — para
          que el usuario sepa qué hace el toggle sin adivinar. */}
      {contextLabel && adjuntarContexto && (
        <p className="mb-1.5 flex items-start gap-1 text-[11px] font-medium text-muted-foreground" role="status">
          <MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">
            El mensaje se enviará con la referencia «[Contexto: {contextLabel}]» — así el equipo sabrá desde qué sección lo escribiste
          </span>
        </p>
      )}

      {/* Chips de adjuntos pendientes (staging) */}
      {staged.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Adjuntos listos para enviar">
          {staged.map((s) => (
            <li key={s.stagingId}>
              <span className="flex items-center gap-1.5 rounded-full border bg-muted/60 py-1 pl-2 pr-1 text-xs">
                <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="max-w-40 truncate font-medium">{s.filename}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{formatBytes(s.sizeBytes)}</span>
                <button
                  type="button"
                  onClick={() => setStaged((prev) => prev.filter((x) => x.stagingId !== s.stagingId))}
                  aria-label={`Quitar adjunto ${s.filename}`}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-end gap-1.5">
        <input
          ref={fileRef}
          type="file"
          accept={CHAT_ACCEPT}
          multiple
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => void elegirArchivos(e.target.files)}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => fileRef.current?.click()}
          disabled={disabled || uploading || staged.length >= MAX_ADJUNTOS}
          aria-label="Adjuntar archivo (máx 10 MB)"
          title="Adjuntar archivo (png, jpg, webp, pdf, txt, csv, xlsx, docx o zip — máx 10 MB)"
          className="h-9 w-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Paperclip className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>

        {/* (v4.0, RF-70) toggle "adjuntar contexto" del módulo activo */}
        {contextLabel && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setAdjuntarContexto((v) => !v)}
            disabled={disabled}
            aria-pressed={adjuntarContexto}
            aria-label={
              adjuntarContexto
                ? `Dejar de incluir la sección actual (${contextLabel}) en el mensaje`
                : `Incluir la sección actual (${contextLabel}) como referencia en el mensaje`
            }
            title={
              adjuntarContexto
                ? `Dejar de incluir la referencia de la sección «${contextLabel}»`
                : `El mensaje comenzará con «[Contexto: ${contextLabel}]» para que el equipo sepa desde qué sección de la consola lo envías`
            }
            className={cn(
              "h-9 w-9 shrink-0 rounded-full",
              adjuntarContexto
                ? "bg-accent text-[var(--brand)] dark:text-[var(--brand-bright)]"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <MapPin className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}

        <textarea
          ref={taRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim()) handleTyping();
            else stopTyping();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              enviar();
            }
          }}
          placeholder={disabled && disabledHint ? disabledHint : placeholder}
          disabled={disabled}
          rows={1}
          aria-label="Mensaje"
          className="max-h-[150px] min-h-9 flex-1 resize-none rounded-2xl border bg-background px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
        />

        <Button
          type="button"
          size="icon"
          onClick={enviar}
          disabled={!puedeEnviar}
          aria-label="Enviar mensaje"
          title="Enviar (Enter)"
          className="h-9 w-9 shrink-0 rounded-full"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
