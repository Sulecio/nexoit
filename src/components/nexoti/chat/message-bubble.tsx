"use client";
/**
 * Nexo TI — Chat interno · burbuja de mensaje (v3.0, RF-63)
 *
 * Compartida por el hilo de la consola y el widget de soporte del portal:
 * - Mías a la derecha (bg-primary), de otros a la izquierda (bg-muted).
 * - Soft-deleted → itálica "Mensaje eliminado" (el backend manda body vacío).
 * - Adjuntos como chips descargables (Bearer → blob → objectURL).
 * - Envío optimista: `pending` baja la opacidad hasta llegar el ack/eco.
 */
import { useState } from "react";
import { Download, Loader2, Paperclip, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/nexoti/api";
import {
  downloadChatAttachment, formatBytes, timeHM, type ChatMessage,
} from "./types";

interface MessageBubbleProps {
  message: ChatMessage;
  mine: boolean;
  /** Envío optimista sin confirmación del servidor todavía. */
  pending?: boolean;
}

export function MessageBubble({ message, mine, pending = false }: MessageBubbleProps) {
  const [downloading, setDownloading] = useState<string | null>(null);

  const descargar = async (attId: string, filename: string) => {
    if (downloading) return;
    setDownloading(attId);
    try {
      await downloadChatAttachment({ id: attId, filename });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo descargar el adjunto");
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className={cn("flex w-full gap-2", mine ? "justify-end" : "justify-start")}>
      {!mine && (
        <span
          aria-hidden="true"
          className="mt-auto flex h-7 w-7 shrink-0 select-none items-center justify-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground ring-1 ring-border"
        >
          {initials(message.author?.name)}
        </span>
      )}
      <div
        className={cn(
          "flex max-w-[85%] flex-col gap-1 rounded-2xl px-3 py-2 text-sm shadow-sm sm:max-w-[75%]",
          mine
            ? "rounded-br-md bg-primary text-primary-foreground"
            : "rounded-bl-md bg-muted text-foreground",
          pending && "opacity-60"
        )}
        aria-label={`Mensaje de ${message.author?.name ?? "desconocido"}${message.deleted ? " (eliminado)" : ""}`}
      >
        <span className={cn("flex items-baseline gap-2", mine && "flex-row-reverse")}>
          {!mine && (
            <span className="text-xs font-semibold text-foreground/85">
              {message.author?.name ?? "(usuario eliminado)"}
            </span>
          )}
          {message.isAi && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                mine ? "bg-primary-foreground/15" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
              )}
              title="Respuesta generada por inteligencia artificial"
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" /> IA
            </span>
          )}
          <span className={cn("text-[10px] tabular-nums", mine ? "text-primary-foreground/70" : "text-muted-foreground")}>
            {timeHM(message.createdAt)}
            {pending && <Loader2 className="ml-1 inline h-3 w-3 animate-spin" aria-hidden="true" />}
          </span>
        </span>

        {message.deleted ? (
          <p className="italic opacity-70">Mensaje eliminado</p>
        ) : (
          message.body && (
            <p className="whitespace-pre-wrap break-words">{message.body}</p>
          )
        )}

        {message.attachments.length > 0 && (
          <ul className="flex flex-col gap-1" aria-label="Adjuntos del mensaje">
            {message.attachments.map((att) => (
              <li key={att.id}>
                <button
                  type="button"
                  onClick={() => void descargar(att.id, att.filename)}
                  disabled={downloading === att.id}
                  title={`Descargar ${att.filename}`}
                  className={cn(
                    "flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    mine
                      ? "border-primary-foreground/25 bg-primary-foreground/10 hover:bg-primary-foreground/20"
                      : "border-border bg-background/60 hover:bg-accent",
                    downloading === att.id && "opacity-60"
                  )}
                >
                  {downloading === att.id ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="max-w-44 truncate font-medium">{att.filename}</span>
                  <span className={cn("shrink-0 tabular-nums", mine ? "text-primary-foreground/70" : "text-muted-foreground")}>
                    {formatBytes(att.sizeBytes)}
                  </span>
                  <Download className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
