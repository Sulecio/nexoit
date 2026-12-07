// Nexo TI — API de chat · utilidades compartidas por las rutas /api/chat/* (v3.0)
// Plan NEXOTI-PLAN-CHAT.md §3.4 (adjuntos), §4 (APIs REST), §4.6 (privacidad).
//
// Este archivo NO es una ruta: solo los route.ts de cada segmento se exponen.
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { dbPath } from "@/lib/nexoti/paths";

// ---------- Rutas de disco (compartidas con mini-services/chat-service) ----------

// v4.4.4 (RF-104): raíz por NEXOTI_ROOT (paridad con el chat-service, cuyo
// staging ya vive en <raíz>/db/uploads/chat). Antes con el cwd standalone de
// Docker (/app/app) el staging quedaba en la capa efímera y el chat-service
// no encontraba los adjuntos en el volumen.
export const UPLOADS_ROOT = dbPath("uploads", "chat");
export const TMP_DIR = path.join(UPLOADS_ROOT, "tmp");
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB (plan §3.4)

/** Metadatos sidecar de un adjunto en staging (contrato con el chat-service). */
export interface StagingMeta {
  stagingId: string;
  filename: string; // nombre original SANITIZADO
  ext: string; // extensión canónica con punto: ".png"
  mimeType: string; // verificado contra allowlist + magic bytes
  sizeBytes: number;
  checksum: string; // sha256 hex
  uploadedById: string;
  uploadedAt: string; // ISO
}

/** Genera un id estilo cuid (mismo formato que los ids de Prisma). */
export function newCuid(): string {
  return "c" + randomBytes(12).toString("hex"); // 24 chars hex
}

// ---------- Validación de adjuntos (plan §3.4) ----------

/** Nombre original sanitizado: NFC, máx 120, sin \ / .. : * ? " < > | ni controles. */
export function sanitizeFilename(raw: string): string {
  let name = raw.normalize("NFC").replace(/[\u0000-\u001F\u007F]/g, "");
  name = name.replace(/[\\/:*?"<>|]/g, "_").replace(/\.\./g, "_");
  name = name.trim().replace(/^\.+/, "_");
  return name.slice(0, 120).trim() || "archivo";
}

const esPng = (b: Buffer): boolean =>
  b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const esJpeg = (b: Buffer): boolean => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const esWebp = (b: Buffer): boolean =>
  b.length >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";
const esPdf = (b: Buffer): boolean => b.subarray(0, 5).toString("latin1") === "%PDF-";
const esZip = (b: Buffer): boolean =>
  b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
/** TXT/CSV: heurística — sin bytes NUL/binarios en los primeros 8 KB (plan §3.4). */
const esTexto = (b: Buffer): boolean => !b.subarray(0, 8192).includes(0);

interface TipoPermitido {
  mimeType: string; // MIME canónico de la allowlist (el que se persiste)
  magic: (b: Buffer) => boolean;
  /** MIME declarados por el navegador aceptados como coherentes con la extensión. */
  mimesAceptados: string[];
}

const MIME_OCTET = "application/octet-stream";

export const TIPOS_ARCHIVO: Record<string, TipoPermitido> = {
  ".png": { mimeType: "image/png", magic: esPng, mimesAceptados: ["image/png"] },
  ".jpg": { mimeType: "image/jpeg", magic: esJpeg, mimesAceptados: ["image/jpeg", "image/jpg"] },
  ".jpeg": { mimeType: "image/jpeg", magic: esJpeg, mimesAceptados: ["image/jpeg", "image/jpg"] },
  ".webp": { mimeType: "image/webp", magic: esWebp, mimesAceptados: ["image/webp"] },
  ".pdf": { mimeType: "application/pdf", magic: esPdf, mimesAceptados: ["application/pdf"] },
  ".txt": { mimeType: "text/plain", magic: esTexto, mimesAceptados: ["text/plain"] },
  ".csv": { mimeType: "text/csv", magic: esTexto, mimesAceptados: ["text/csv", "text/plain"] },
  ".xlsx": {
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    magic: esZip,
    mimesAceptados: [],
  },
  ".docx": {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    magic: esZip,
    mimesAceptados: [],
  },
  ".zip": { mimeType: "application/zip", magic: esZip, mimesAceptados: ["application/x-zip-compressed"] },
};

/**
 * Coherencia triple extensión ↔ MIME declarado ↔ magic bytes (plan §3.4):
 * cualquier discrepancia → 415. El MIME que se persiste SIEMPRE es el canónico
 * de la allowlist (derivado de la extensión verificada), nunca el del navegador.
 */
export function validarTipoArchivo(
  filename: string,
  buffer: Buffer,
  declaredMime: string
): { ok: true; ext: string; mimeType: string } | { ok: false; error: string } {
  const ext = path.extname(filename).toLowerCase();
  const tipo = TIPOS_ARCHIVO[ext];
  if (!tipo) return { ok: false, error: `Tipo de archivo no permitido: ${ext || "(sin extensión)"}` };
  if (!tipo.magic(buffer)) {
    return { ok: false, error: `El contenido del archivo no corresponde a un ${ext.slice(1).toUpperCase()} válido` };
  }
  if (
    declaredMime &&
    declaredMime !== MIME_OCTET &&
    !declaredMime.startsWith("text/plain;") &&
    !tipo.mimesAceptados.includes(declaredMime)
  ) {
    return { ok: false, error: `El tipo declarado (${declaredMime}) no coincide con la extensión ${ext}` };
  }
  return { ok: true, ext, mimeType: tipo.mimeType };
}

/** Deja el archivo en staging tmp/ + sidecar de metadatos; el chat-service lo moverá al enlazarlo. */
export function guardarStaging(buffer: Buffer, meta: Omit<StagingMeta, "checksum" | "uploadedAt">): StagingMeta {
  mkdirSync(TMP_DIR, { recursive: true });
  const checksum = createHash("sha256").update(buffer).digest("hex");
  const completo: StagingMeta = { ...meta, checksum, uploadedAt: new Date().toISOString() };
  writeFileSync(path.join(TMP_DIR, `${meta.stagingId}${meta.ext}`), buffer);
  writeFileSync(path.join(TMP_DIR, `${meta.stagingId}.json`), JSON.stringify(completo));
  return completo;
}

// ---------- Shapes comunes de respuestas ----------

export const MEMBERS_INCLUDE = {
  members: {
    include: {
      user: { select: { id: true, name: true, username: true, role: true } },
    },
  },
} satisfies Prisma.ChatChannelInclude;

export type CanalConMiembros = Prisma.ChatChannelGetPayload<{ include: typeof MEMBERS_INCLUDE }>;

export const MESSAGE_LIST_INCLUDE = {
  user: { select: { id: true, name: true, username: true } },
  attachments: { select: { id: true, filename: true, mimeType: true, sizeBytes: true } },
} satisfies Prisma.ChatMessageInclude;

export type MensajeConAutor = Prisma.ChatMessageGetPayload<{ include: typeof MESSAGE_LIST_INCLUDE }>;

/** Mensaje público (mismo shape que emite el chat-service por message:new). */
export function shapeMensaje(m: MensajeConAutor) {
  return {
    id: m.id,
    channelId: m.channelId,
    author: m.user ? { id: m.user.id, name: m.user.name, username: m.user.username } : null,
    body: m.deletedAt ? "" : m.body, // soft-delete: el FE decide cómo mostrarlo
    createdAt: m.createdAt.toISOString(),
    editedAt: m.editedAt?.toISOString() ?? null,
    deletedAt: m.deletedAt?.toISOString() ?? null,
    deleted: !!m.deletedAt,
    clientRef: m.clientRef,
    seq: m.seq,
    attachments: m.attachments,
  };
}

/** Preview de una línea para la lista de canales. */
function preview(body: string, max = 80): string {
  const primera = body.split("\n")[0] ?? "";
  return primera.length > max ? `${primera.slice(0, max - 1)}…` : primera;
}

/** Item de canal (shape de GET /api/chat/channels, POST channels y POST support-channel). */
export function shapeCanal(
  channel: CanalConMiembros,
  viewerId: string,
  unreadCount: number,
  lastMessage: MensajeConAutor | null
) {
  return {
    id: channel.id,
    name: channel.name,
    kind: channel.kind,
    directKey: channel.directKey,
    lastMessageAt: channel.lastMessageAt?.toISOString() ?? null,
    createdAt: channel.createdAt.toISOString(),
    unreadCount,
    lastMessage: lastMessage
      ? {
          body: preview(lastMessage.deletedAt ? "" : lastMessage.body),
          authorName: lastMessage.user?.name ?? "(usuario eliminado)",
          createdAt: lastMessage.createdAt.toISOString(),
          deleted: !!lastMessage.deletedAt,
        }
      : null,
    members: channel.members.map((m) => ({
      id: m.user.id,
      name: m.user.name,
      username: m.user.username,
      role: m.user.role,
      memberRole: m.role, // admin | miembro dentro del canal
    })),
    viewerRole: channel.members.find((m) => m.user.id === viewerId)?.role ?? null,
  };
}

/** Cuenta los no leídos del viewer en un canal (mensajes > lastReadAt; propios y borrados excluidos). */
export async function contarNoLeidos(channelId: string, userId: string, lastReadAt: Date | null): Promise<number> {
  return db.chatMessage.count({
    where: {
      channelId,
      createdAt: { gt: lastReadAt ?? new Date(0) },
      userId: { not: userId },
      deletedAt: null,
    },
  });
}

/** Último mensaje del canal (para el preview de la lista). */
export async function ultimoMensaje(channelId: string): Promise<MensajeConAutor | null> {
  return db.chatMessage.findFirst({
    where: { channelId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: MESSAGE_LIST_INCLUDE,
  });
}

/** Content-Disposition attachment con filename* UTF-8 (plan §3.4). */
export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
