// Nexo TI — Almacenamiento de imágenes (v4.1, RF-72/73).
// DECISIÓN (decisions.md v4.1 + download/NEXOTI-ADR-IMAGENES.md): filesystem
// direccionado por sha256 + metadatos en BD — el patrón de osTicket/GitLab/
// WordPress self-hosted. La BD guarda SOLO metadatos: las imágenes no inflan
// respuestas JSON, backups ni la caché de queries. Esta librería es la FRONTERA
// aislada: un driver S3/MinIO futuro implementa las mismas funciones sin
// tocar a los llamadores (APIs, semilla, editor).
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { db } from "@/lib/db";

/** Raíz de almacenamiento (sobreescribible con NEXOTI_UPLOAD_DIR en producción). */
export const UPLOAD_ROOT =
  process.env.NEXOTI_UPLOAD_DIR ?? path.join(process.cwd(), "db", "uploads", "images");

/** Límite duro de subida por archivo (validado también en el cliente). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

/**
 * Detecta el tipo real por MAGIC BYTES — nunca se confía en el Content-Type
 * que envía el cliente (un .exe renombrado a .png no pasa).
 */
export function detectImageMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") {
    return "image/webp";
  }
  if (buf.subarray(0, 3).toString("latin1") === "GIF") return "image/gif";
  return null;
}

export interface SavedImage {
  /** Ruta relativa a UPLOAD_ROOT: ab/cd/&lt;sha256&gt;.&lt;ext&gt; (sharding 2 niveles) */
  path: string;
  /** Miniatura 320px webp (misma raíz); null si falló (best-effort) */
  thumbPath: string | null;
  mime: string;
  /** Bytes del archivo principal ya optimizado */
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
}

/**
 * Pipeline de optimización (sinergia RF-74: payloads móviles controlados):
 * auto-orient EXIF → reescalado a máx 1600px sin agrandar → re-codificación
 * q82. El GIF se conserva intacto (animación; sharp no lo re-codifica sin
 * pérdida). Siempre genera miniatura 320px webp para grids/listados.
 */
export async function saveImage(buf: Buffer, mime: string): Promise<SavedImage> {
  let main = buf;
  let width: number | null = null;
  let height: number | null = null;

  if (mime === "image/gif") {
    const meta = await sharp(buf).metadata(); // dimensiones del primer frame
    width = meta.width ?? null;
    height = meta.height ?? null;
  } else {
    const meta = await sharp(buf).rotate().metadata();
    if ((meta.width ?? 0) > 1600 || (meta.height ?? 0) > 1600) {
      main = await sharp(buf)
        .rotate()
        .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .toBuffer();
      const after = await sharp(main).metadata();
      width = after.width ?? null;
      height = after.height ?? null;
    } else {
      main = await sharp(buf).rotate().toBuffer();
      width = meta.width ?? null;
      height = meta.height ?? null;
    }
    // Re-codificación en el formato original (quita metadatos EXIF/GPS pesados)
    if (mime === "image/jpeg") {
      main = await sharp(main).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    } else if (mime === "image/webp") {
      main = await sharp(main).webp({ quality: 82 }).toBuffer();
    } else if (mime === "image/png") {
      main = await sharp(main).png({ compressionLevel: 9 }).toBuffer();
    }
  }

  const sha256 = createHash("sha256").update(main).digest("hex");
  const ext = EXT_BY_MIME[mime];
  if (!ext) throw new Error("Tipo de imagen no soportado");

  const rel = `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}${ext}`;
  const abs = path.join(UPLOAD_ROOT, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, main);

  // Miniatura 320px webp (best-effort: si falla, se sirve la original)
  let thumbRel: string | null = null;
  try {
    const thumbBuf = await sharp(main)
      .resize({ width: 320, height: 320, fit: "cover" })
      .webp({ quality: 70 })
      .toBuffer();
    thumbRel = `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}_320.webp`;
    await writeFile(path.join(UPLOAD_ROOT, thumbRel), thumbBuf);
  } catch {
    thumbRel = null;
  }

  return { path: rel, thumbPath: thumbRel, mime, size: main.length, width, height, sha256 };
}

/** Resuelve una ruta relativa a UPLOAD_ROOT con guard anti path-traversal. */
export function safeImagePath(rel: string): string | null {
  const root = path.resolve(UPLOAD_ROOT);
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep)) return null;
  return abs;
}

/** Lee un archivo almacenado; null si no existe o la ruta es inválida. */
export async function readStoredImage(rel: string): Promise<Buffer | null> {
  const abs = safeImagePath(rel);
  if (!abs) return null;
  try {
    return await readFile(abs);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// v4.4.6 (RF-117) — Documentos genéricos del portal (pdf/doc/xls/txt/…)
// ---------------------------------------------------------------------------

/** Raíz de los documentos no-imagen (mismo patrón sha256 que las imágenes). */
export const FILES_UPLOAD_ROOT =
  process.env.NEXOTI_FILES_DIR ?? path.join(process.cwd(), "db", "uploads", "files");

/** Límite duro por archivo de portal (imágenes y documentos). */
export const MAX_PORTAL_FILE_BYTES = 5 * 1024 * 1024;

/** Extensiones permitidas → MIME canónico. La extensión sola NO basta: se
 *  verifica contra magic bytes (ver detectGenericFileMime). */
export const GENERIC_FILE_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".csv": "text/csv",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

const MIME_BY_EXT_IMAGE: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/**
 * Detecta el tipo REAL de un documento por magic bytes + heurísticas.
 * Devuelve el MIME verificado o null si el contenido no encaja con la
 * extensión declarada (un .exe renombrado a .pdf no pasa).
 */
export function detectGenericFileMime(buf: Buffer, ext: string): string | null {
  if (buf.length < 4) return null;
  // PDF: "%PDF-" al inicio (se tolera basura previa de algunos generadores)
  const head = buf.subarray(0, 1024).toString("latin1");
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-" || head.includes("%PDF-")) {
    return ext === ".pdf" ? "application/pdf" : null;
  }
  // OLE2 (doc/xls legado): D0 CF 11 E0 A1 B1 1A E1
  const isOle = buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0;
  if (isOle) return ext === ".doc" || ext === ".xls" ? GENERIC_FILE_TYPES[ext]! : null;
  // OOXML (docx/xlsx): contenedor ZIP — se distingue por el contenido interno
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5 || buf[2] === 7);
  if (isZip && (ext === ".docx" || ext === ".xlsx")) {
    const marker = ext === ".docx" ? "word/" : "xl/";
    return head.includes(marker) ? GENERIC_FILE_TYPES[ext]! : null;
  }
  // Texto plano (txt/log/csv): sin bytes NUL en el primer KB y mayoría ASCII
  if (ext === ".txt" || ext === ".log" || ext === ".csv") {
    const sample = buf.subarray(0, Math.min(buf.length, 1024));
    if (sample.includes(0)) return null;
    let printable = 0;
    for (const b of sample) {
      if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 160) printable++;
    }
    return printable / sample.length > 0.85 ? GENERIC_FILE_TYPES[ext]! : null;
  }
  return null;
}

export interface StoredPortalFile {
  id: string;
  url: string; // /api/files/<id>
  filename: string;
  size: number;
  mime: string;
  kind: "image" | "file";
  deduped: boolean;
}

/**
 * Punto único de entrada del portal (v4.4.6): valida extensión↔MIME↔magic
 * bytes y despacha — imágenes al pipeline sharp (optimización+miniatura+dedupe
 * global) y documentos al almacenamiento genérico sha256. Devuelve null con
 * motivo si el archivo no supera la coherencia triple.
 */
export async function storePortalFile(opts: {
  buf: Buffer;
  filename: string;
  uploadedById?: string | null;
}): Promise<{ ok: true; file: StoredPortalFile } | { ok: false; error: string }> {
  const name = (opts.filename || "archivo").trim();
  const ext = path.extname(name).toLowerCase();

  // 1) Extensión conocida (imagen o documento permitido)
  const imageMime = MIME_BY_EXT_IMAGE[ext];
  const genericMime = GENERIC_FILE_TYPES[ext];
  if (!imageMime && !genericMime) {
    return {
      ok: false,
      error: `Tipo de archivo no permitido (${ext || "sin extensión"}). Permitidos: imágenes png/jpg/webp/gif y documentos pdf/txt/log/csv/doc/docx/xls/xlsx.`,
    };
  }
  if (opts.buf.length > MAX_PORTAL_FILE_BYTES) {
    return { ok: false, error: "El archivo excede el límite de 5 MB" };
  }

  // 2) Magic bytes: el contenido debe encajar con lo declarado
  if (imageMime) {
    const detected = detectImageMime(opts.buf);
    if (detected !== imageMime) return { ok: false, error: "El contenido no es una imagen válida del tipo declarado" };
    const stored = await storeUpload({ buf: opts.buf, mime: imageMime, filename: name, uploadedById: opts.uploadedById ?? null });
    return {
      ok: true,
      file: { id: stored.id, url: stored.url, filename: stored.filename, size: stored.size, mime: imageMime, kind: "image", deduped: stored.deduped },
    };
  }

  const verified = detectGenericFileMime(opts.buf, ext);
  if (!verified) return { ok: false, error: "El contenido del archivo no corresponde a su extensión" };

  // 3) Almacenamiento genérico sha256 (dedupe global, igual que imágenes)
  const sha256 = createHash("sha256").update(opts.buf).digest("hex");
  const existing = await db.upload.findUnique({ where: { sha256 } });
  if (existing) {
    return {
      ok: true,
      file: { id: existing.id, url: `/api/files/${existing.id}`, filename: existing.filename, size: existing.size, mime: existing.mime, kind: "file", deduped: true },
    };
  }
  const rel = `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}${ext}`;
  const abs = path.join(FILES_UPLOAD_ROOT, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, opts.buf);
  const row = await db.upload.create({
    data: {
      filename: sanitizeFilename(name),
      mime: verified,
      size: opts.buf.length,
      path: rel,
      sha256,
      storage: "files",
      uploadedById: opts.uploadedById ?? null,
    },
  });
  return {
    ok: true,
    file: { id: row.id, url: `/api/files/${row.id}`, filename: row.filename, size: row.size, mime: row.mime, kind: "file", deduped: false },
  };
}

/** Lee un documento genérico; null si no existe o la ruta es inválida. */
export async function readStoredFile(rel: string): Promise<Buffer | null> {
  const root = path.resolve(FILES_UPLOAD_ROOT);
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep)) return null; // anti path-traversal
  try {
    return await readFile(abs);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Almacenamiento con registro en BD (usado por la API y por la semilla demo)
// ---------------------------------------------------------------------------

/** Sanea el nombre original: visible en descargas y trazabilidad. */
function sanitizeFilename(name: string): string {
  const base = (name || "imagen").slice(0, 180);
  return base.replace(/[^\w.\-() áéíóúÁÉÍÓÚñÑ]/g, "_");
}

export interface StoredUpload {
  id: string;
  url: string; // /api/files/<id> — imagen optimizada
  thumbUrl: string; // /api/files/<id>?variant=thumb — miniatura 320px webp
  filename: string;
  size: number;
  width: number | null;
  height: number | null;
  deduped: boolean; // true si el contenido ya existía (misma sha256)
}

/**
 * Guarda una imagen (pipeline sharp) y registra/reaprovecha su fila en BD.
 * Dedupe global por sha256: subir el mismo contenido dos veces devuelve la
 * misma fila y no duplica bytes en disco. Punto único de entrada para
 * /api/uploads, la semilla demo y futuras importaciones.
 */
export async function storeUpload(opts: {
  buf: Buffer;
  mime: string;
  filename: string;
  uploadedById?: string | null;
}): Promise<StoredUpload> {
  const saved = await saveImage(opts.buf, opts.mime);
  const existing = await db.upload.findUnique({ where: { sha256: saved.sha256 } });
  const row =
    existing ??
    (await db.upload.create({
      data: {
        filename: sanitizeFilename(opts.filename),
        mime: saved.mime,
        size: saved.size,
        width: saved.width,
        height: saved.height,
        path: saved.path,
        thumbPath: saved.thumbPath,
        sha256: saved.sha256,
        uploadedById: opts.uploadedById ?? null,
      },
    }));
  return {
    id: row.id,
    url: `/api/files/${row.id}`,
    thumbUrl: `/api/files/${row.id}?variant=thumb`,
    filename: row.filename,
    size: row.size,
    width: row.width,
    height: row.height,
    deduped: Boolean(existing),
  };
}
