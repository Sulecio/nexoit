"use client";
// Nexo TI — Editor Markdown visual reutilizable (estilo osTicket).
// Componente controlado (`value`/`onChange`) con barra de herramientas, atajos
// Ctrl+B/Ctrl+I y alternancia Escribir / Vista previa (ReactMarkdown + GFM).
// (v4.1, RF-73) Subida real de imágenes desde el dispositivo (además de por URL):
// POST /api/uploads → inserta ![alt](/api/files/<id>) en el cursor.
// Todas las acciones conservan el foco y la selección del <textarea> tras insertar.
import {
  useEffect, useRef, useState,
  type KeyboardEvent, type ReactNode, type RefObject,
} from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bold, Code, Eye, EyeOff, Heading2, Heading3, Image as ImageIcon, Italic, Link2,
  List, ListOrdered, Loader2, Minus, Quote, Strikethrough, Table as TableIcon, Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export interface MarkdownEditorProps {
  /** Contenido markdown actual (controlado) */
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  /** Altura mínima del área de texto y de la vista previa */
  minHeight?: number;
  disabled?: boolean;
  className?: string;
  id?: string;
  /** Ref al <textarea> interno: permite insertar texto en el cursor desde fuera (p. ej. chips de variables) */
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  /** Se dispara cuando el área de texto gana el foco */
  onFocus?: () => void;
  /** (v4.5.0, RF-123) Intercepta teclas ANTES que los atajos internos (p. ej. el picker ::). Devuelve true = consumida. */
  onRawKeyDown?: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean | void;
  /** (v4.4.4) Se dispara con Ctrl/Cmd+Enter dentro del área de texto (p. ej. enviar la respuesta) */
  onModEnter?: () => void;
}

/** Plantilla de tabla markdown 3 columnas × 3 filas (encabezado + separador + 2 filas) */
const TABLE_TEMPLATE =
  "| Encabezado 1 | Encabezado 2 | Encabezado 3 |\n" +
  "| --- | --- | --- |\n" +
  "| Celda | Celda | Celda |\n" +
  "| Celda | Celda | Celda |";

export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  minHeight = 240,
  disabled = false,
  className,
  id,
  textareaRef,
  onFocus,
  onRawKeyDown,
  onModEnter,
}: MarkdownEditorProps) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  /** Selección pendiente de aplicar cuando el nuevo `value` llegue al DOM */
  const pendingSelection = useRef<[number, number] | null>(null);
  const wasPreview = useRef(false);
  const [preview, setPreview] = useState(false);

  /** (v4.1, RF-73) Subida de imágenes desde el dispositivo */
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);

  // El componente es controlado: tras propagar el nuevo `value` se restauran
  // el foco y la selección calculada por la acción de la barra de herramientas.
  useEffect(() => {
    const el = innerRef.current;
    const pending = pendingSelection.current;
    if (!el || !pending) return;
    pendingSelection.current = null;
    el.focus();
    el.setSelectionRange(pending[0], pending[1]);
  }, [value]);

  // Al volver de vista previa a edición, el foco regresa al área de texto.
  useEffect(() => {
    if (wasPreview.current && !preview) innerRef.current?.focus();
    wasPreview.current = preview;
  }, [preview]);

  const attachRef = (el: HTMLTextAreaElement | null): void => {
    innerRef.current = el;
    if (textareaRef) textareaRef.current = el;
  };

  /** Reemplaza la selección actual por `text`; deja seleccionado [from, to) relativo al texto insertado */
  const replaceSelection = (text: string, from: number, to: number) => {
    const el = innerRef.current;
    if (!el || disabled) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    onChange(value.slice(0, start) + text + value.slice(end));
    pendingSelection.current = [start + from, start + to];
  };

  /** Rodea la selección con marcadores en línea (negrita, cursiva, tachado). Sin selección, inserta el marcador con texto de ejemplo. */
  const wrapSelection = (prefix: string, suffix: string, fallback: string) => {
    const el = innerRef.current;
    if (!el || disabled) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    const inner = value.slice(start, end) || fallback;
    replaceSelection(prefix + inner + suffix, prefix.length, prefix.length + inner.length);
  };

  /**
   * Inserta un bloque (título, lista, cita, código, tabla, línea horizontal)
   * iniciando en línea nueva. Con `useSelectionAsContent`, la selección actual
   * pasa a ser el contenido del bloque (p. ej. el texto de un título).
   */
  const insertAtCursor = (text: string, useSelectionAsContent = false) => {
    const el = innerRef.current;
    if (!el || disabled) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? start;
    const selected = value.slice(start, end);
    const content = useSelectionAsContent ? selected : "";
    const before = value.slice(0, start);
    const after = value.slice(end);

    // El bloque arranca en línea propia, separado del párrafo anterior…
    let lead = before;
    if (lead.length > 0) {
      if (!lead.endsWith("\n")) lead += "\n\n";
      else if (!lead.endsWith("\n\n")) lead += "\n";
    }
    const block = text + content;
    // …y no se mezcla con el texto que continúa en la línea del cursor.
    const trail = after.length > 0 && !after.startsWith("\n") && !block.endsWith("\n")
      ? `\n${after}`
      : after;

    onChange(lead + block + trail);
    const caret = lead.length + block.length;
    pendingSelection.current = [caret, caret];
  };

  /** Pide una URL con prompt y construye `[texto](url)` o `![alt](url)` en el cursor */
  const insertLinkOrImage = (isImage: boolean) => {
    if (disabled) return;
    const url = window.prompt(
      isImage ? "URL de la imagen (https://…)" : "URL del enlace (https://…)",
      "https://"
    );
    if (!url || !url.trim()) return; // cancelado o vacío: no insertar nada
    const el = innerRef.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? start;
    const label = value.slice(start, end) || (isImage ? "texto alternativo" : "texto del enlace");
    const prefix = isImage ? "![" : "[";
    const snippet = `${prefix}${label}](${url.trim()})`;
    replaceSelection(snippet, prefix.length, prefix.length + label.length);
  };

  /** (v4.1, RF-73) Sube una imagen del dispositivo vía /api/uploads e inserta ![alt](url) en el cursor. */
  const uploadAndInsertImage = async (file: File) => {
    if (disabled) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error("La imagen supera los 5 MB");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body: fd });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error ?? "No se pudo subir la imagen");
      const alt = file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "imagen";
      const snippet = `![${alt}](${json.url})`;
      replaceSelection(snippet, 2, 2 + alt.length);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo subir la imagen");
    } finally {
      setUploading(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // (v4.5.0, RF-123) El consumidor puede consumir la tecla primero (picker ::)
    if (onRawKeyDown?.(e)) return;
    if (disabled || !(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "b") {
      e.preventDefault();
      wrapSelection("**", "**", "negrita");
    } else if (key === "i") {
      e.preventDefault();
      wrapSelection("*", "*", "cursiva");
    } else if (key === "enter") {
      // (v4.4.4) Ctrl/Cmd+Enter delega la acción al consumidor sin tocar el foco
      // ni la selección del editor.
      e.preventDefault();
      onModEnter?.();
    }
  };

  return (
    <div
      data-slot="markdown-editor"
      className={cn(
        "border-input dark:bg-input/30 rounded-md border bg-transparent shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-ring/50 focus-within:ring-[3px]",
        disabled && "opacity-50",
        className
      )}
    >
      {/* ---- Barra de herramientas ---- */}
      <div
        className="flex flex-wrap items-center gap-0.5 border-b bg-muted/40 p-1"
        role="group"
        aria-label="Herramientas de formato Markdown"
      >
        <ToolButton label="Negrita" disabled={disabled} onClick={() => wrapSelection("**", "**", "negrita")}>
          <Bold className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Cursiva" disabled={disabled} onClick={() => wrapSelection("*", "*", "cursiva")}>
          <Italic className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Tachado" disabled={disabled} onClick={() => wrapSelection("~~", "~~", "tachado")}>
          <Strikethrough className="h-4 w-4" aria-hidden="true" />
        </ToolButton>

        <ToolbarSeparator />

        <ToolButton label="Título de sección (H2)" disabled={disabled} onClick={() => insertAtCursor("## ", true)}>
          <Heading2 className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Subtítulo (H3)" disabled={disabled} onClick={() => insertAtCursor("### ", true)}>
          <Heading3 className="h-4 w-4" aria-hidden="true" />
        </ToolButton>

        <ToolbarSeparator />

        <ToolButton label="Lista con viñetas" disabled={disabled} onClick={() => insertAtCursor("- ", true)}>
          <List className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Lista numerada" disabled={disabled} onClick={() => insertAtCursor("1. ", true)}>
          <ListOrdered className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Cita" disabled={disabled} onClick={() => insertAtCursor("> ", true)}>
          <Quote className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Bloque de código" disabled={disabled} onClick={() => insertAtCursor("```\ncódigo\n```\n")}>
          <Code className="h-4 w-4" aria-hidden="true" />
        </ToolButton>

        <ToolbarSeparator />

        <ToolButton label="Insertar enlace" disabled={disabled} onClick={() => insertLinkOrImage(false)}>
          <Link2 className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Insertar imagen" disabled={disabled} onClick={() => insertLinkOrImage(true)}>
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton
          label="Subir imagen desde el dispositivo"
          disabled={disabled || uploading}
          onClick={() => fileRef.current?.click()}
        >
          {uploading
            ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            : <Upload className="h-4 w-4" aria-hidden="true" />}
        </ToolButton>
        <ToolButton label="Insertar tabla" disabled={disabled} onClick={() => insertAtCursor(`${TABLE_TEMPLATE}\n`)}>
          <TableIcon className="h-4 w-4" aria-hidden="true" />
        </ToolButton>
        <ToolButton label="Línea horizontal" disabled={disabled} onClick={() => insertAtCursor("---\n")}>
          <Minus className="h-4 w-4" aria-hidden="true" />
        </ToolButton>

        <span className="ml-auto self-center px-1.5 text-[11px] text-muted-foreground">
          Soporta Markdown
        </span>
        <Button
          type="button"
          variant={preview ? "secondary" : "ghost"}
          size="sm"
          className="h-8 gap-1.5 px-2"
          onClick={() => setPreview((p) => !p)}
          disabled={disabled}
          aria-pressed={preview}
          title={preview ? "Volver a editar el contenido" : "Ver vista previa del contenido"}
          aria-label={preview ? "Volver a editar el contenido" : "Ver vista previa del contenido"}
          onMouseDown={(e) => e.preventDefault()}
        >
          {preview
            ? <EyeOff className="h-4 w-4" aria-hidden="true" />
            : <Eye className="h-4 w-4" aria-hidden="true" />}
          <span className="hidden md:inline">{preview ? "Editar" : "Vista previa"}</span>
        </Button>
      </div>

      {/* ---- Área de edición / Vista previa ---- */}
      {preview ? (
        <div
          className="prose prose-sm dark:prose-invert max-w-none overflow-y-auto p-4"
          style={{ minHeight }}
        >
          {value.trim() ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{value}</ReactMarkdown>
          ) : (
            <p className="text-sm text-muted-foreground">Aún no hay contenido para previsualizar.</p>
          )}
        </div>
      ) : (
        <textarea
          ref={attachRef}
          id={id}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={onFocus}
          className="placeholder:text-muted-foreground disabled:cursor-not-allowed w-full resize-y bg-transparent p-3 text-sm outline-none"
          style={{ minHeight }}
        />
      )}

      {/* ---- Pie: contador de caracteres ---- */}
      <div className="flex items-center justify-end border-t px-3 py-1.5">
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {value.length} {value.length === 1 ? "carácter" : "caracteres"}
        </span>
      </div>

      {/* (v4.1, RF-73) Entrada oculta: subir imagen desde el dispositivo */}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = ""; // permitir re-subir el mismo archivo
          if (f) void uploadAndInsertImage(f);
        }}
      />
    </div>
  );
}

/** Botón de la barra: 32px, ghost, con title/aria-label en español */
function ToolButton({ label, disabled, onClick, children }: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-8"
      title={label}
      aria-label={label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function ToolbarSeparator() {
  return <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden="true" />;
}
