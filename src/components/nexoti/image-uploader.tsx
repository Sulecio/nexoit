"use client";
// Nexo TI — ImageUploader (v4.1, RF-72): subida real de imágenes con
// optimización server-side (sharp), miniaturas y dedupe por sha256.
// Controlado: value = URLs [/api/files/<id>…], onChange = nuevo arreglo.
import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { thumbUrlFor } from "@/lib/nexoti/types";

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ["image/png", "image/jpeg", "image/webp", "image/gif"];

interface ImageUploaderProps {
  /** URLs de las imágenes ya guardadas (/api/files/<id>) */
  value: string[];
  onChange: (urls: string[]) => void;
  /** Máximo de imágenes permitidas (default 5, RF-72) */
  max?: number;
  disabled?: boolean;
  /** id base para asociar la entrada oculta (labels únicos) */
  id?: string;
}

export function ImageUploader({
  value,
  onChange,
  max = 5,
  disabled = false,
  id = "imgup",
}: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  /** Número de subidas en vuelo (spinner mientras > 0) */
  const [inFlight, setInFlight] = useState(0);

  const remaining = max - value.length;

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    if (inputRef.current) inputRef.current.value = ""; // permitir re-subir el mismo archivo

    const current = [...value];
    let added = 0;
    for (const file of list) {
      if (current.length >= max) {
        toast.info(`Máximo ${max} imágenes por activo`);
        break;
      }
      if (!ACCEPTED.includes(file.type)) {
        toast.error(`«${file.name}» no es PNG, JPEG, WebP o GIF`);
        continue;
      }
      if (file.size > MAX_BYTES) {
        toast.error(`«${file.name}» supera los 5 MB`);
        continue;
      }
      setInFlight((n) => n + 1);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/uploads", { method: "POST", body: fd });
        const json = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !json.url) throw new Error(json.error ?? "Error subiendo la imagen");
        current.push(json.url);
        onChange([...current]); // progreso visible imagen por imagen
        added++;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Error subiendo la imagen");
      } finally {
        setInFlight((n) => n - 1);
      }
    }
    if (added > 0) {
      toast.success(
        added === 1 ? "Imagen subida correctamente" : `${added} imágenes subidas correctamente`
      );
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-2">
        {value.map((url, i) => (
          <div
            key={`${url}:${i}`}
            className="group relative size-20 shrink-0 overflow-hidden rounded-lg border bg-muted"
          >
            <img
              src={thumbUrlFor(url)}
              alt={`Imagen ${i + 1} del activo`}
              className="h-full w-full object-cover"
              loading="lazy"
            />
            <button
              type="button"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
              disabled={disabled}
              className="absolute right-1 top-1 rounded-full bg-black/60 p-1.5 text-white opacity-100 transition-opacity hover:bg-black/80 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 disabled:cursor-not-allowed"
              aria-label={`Quitar imagen ${i + 1} de ${value.length}`}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        ))}

        {remaining > 0 && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || inFlight > 0}
            className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed text-muted-foreground transition-colors hover:border-ring hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            aria-label={`Añadir imagen (${value.length} de ${max}, quedan ${remaining})`}
          >
            {inFlight > 0 ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-5 w-5" aria-hidden="true" />
            )}
            <span className="text-[10px] leading-tight">
              {inFlight > 0 ? "Subiendo…" : "Añadir"}
            </span>
          </button>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        PNG · JPEG · WebP · GIF, hasta 5 MB por archivo · {value.length}/{max} imágenes.
        Se optimizan automáticamente y quedan como evidencia del estado de entrega del hardware.
      </p>

      <input
        ref={inputRef}
        id={id}
        type="file"
        accept={ACCEPTED.join(",")}
        multiple
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          void handleFiles(e.target.files);
        }}
      />
    </div>
  );
}
