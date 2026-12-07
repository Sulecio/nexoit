"use client";
/**
 * Nexo TI — Chat interno · tipos y utilidades compartidas (v3.0, RF-63)
 *
 * Shapes EXACTOS del contrato backend (APIs /api/chat/* y eventos del
 * chat-service, plan NEXOTI-PLAN-CHAT.md §4–§5). Los usan la vista de la
 * consola y el widget de soporte del portal.
 */
import { format, formatDistanceToNowStrict, isToday, isYesterday } from "date-fns";
import { es } from "date-fns/locale";

// ---------- Shapes del contrato ----------

export interface ChatAttachment {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ChatMessageAuthor {
  id: string;
  name: string;
  username?: string | null;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  author: ChatMessageAuthor | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  deleted: boolean;
  attachments: ChatAttachment[];
  clientRef?: string | null;
  seq?: number | null;
  /** v5.0 (RF-179): mensaje redactado por Nexobot — badge «IA». */
  isAi?: boolean;
}

export interface ChatChannelMember {
  id: string;
  name: string;
  username?: string | null;
  role: string; // rol en la app (admin | agente | solicitante)
  memberRole: string; // rol dentro del canal (admin | miembro)
}

export interface ChatChannel {
  id: string;
  name: string;
  kind: "directo" | "equipo";
  directKey: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  unreadCount: number;
  lastMessage: {
    body: string;
    authorName: string;
    createdAt: string;
    deleted: boolean;
  } | null;
  members: ChatChannelMember[];
}

export interface ChatUser {
  id: string;
  name: string;
  username?: string | null;
  email: string;
  role: string;
  /** v5.0 (RF-179): usuario sintético Nexobot (asistente IA). */
  isBot?: boolean;
  extension?: string | null;
}

/** Respuesta de GET messages (orden DESC: más nuevos primero). */
export interface MessagesPage {
  data: ChatMessage[];
  nextCursor: string | null;
}

/** Adjunto ya subido a staging (esperando el envío del mensaje). */
export interface StagedAttachment {
  stagingId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

// ---------- Constantes de adjuntos (plan §3.4) ----------

export const CHAT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
export const CHAT_ACCEPT = ".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv,.xlsx,.docx,.zip";

// ---------- Utilidades de formato ----------

/** "45 KB" / "1.8 MB" para chips de adjuntos. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Tiempo relativo en español: "hace 5 minutos" (date-fns, locale es). */
export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return formatDistanceToNowStrict(d, { addSuffix: true, locale: es });
}

/** Hora corta para las burbujas: "14:05". */
export function timeHM(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return format(d, "HH:mm", { locale: es });
}

/** Etiqueta del separador de día: "Hoy" / "Ayer" / "miércoles, 4 de marzo de 2026". */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (isToday(d)) return "Hoy";
  if (isYesterday(d)) return "Ayer";
  const s = format(d, "EEEE, d 'de' MMMM 'de' yyyy", { locale: es });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** ¿Los dos mensajes caen en el mismo día local? */
export function sameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  );
}

// ---------- Descarga de adjuntos (Bearer → blob → objectURL) ----------

/**
 * Descarga autenticada de un adjunto: GET /api/chat/attachments/[id] con el
 * token Bearer (inyectado por el parche de fetch), blob → objectURL → click.
 */
export async function downloadChatAttachment(att: Pick<ChatAttachment, "id" | "filename">): Promise<void> {
  const res = await fetch(`/api/chat/attachments/${att.id}`);
  if (!res.ok) {
    throw new Error(res.status === 404 ? "El adjunto ya no está disponible" : `Error ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = att.filename || "adjunto";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Mapa de errores de ack del socket → mensajes humanos (contrato §5.2). */
export const CHAT_SEND_ERRORS: Record<string, string> = {
  rate_limit: "Estás enviando mensajes muy rápido. Espera un momento.",
  debe_cambiar_contrasena: "Debes cambiar tu contraseña antes de escribir en el chat.",
  no_miembro: "Ya no eres miembro de este canal.",
  canal_invalido: "El canal ya no está disponible.",
  body_invalido: "El mensaje está vacío o es demasiado largo.",
  client_ref_invalido: "No se pudo confirmar el envío (referencia inválida).",
  adjuntos_invalidos: "Uno de los adjuntos ya no es válido (¿expiró?).",
  demasiado_adjuntos: "Demasiados adjuntos en un solo mensaje.",
  adjunto_no_encontrado: "Uno de los adjuntos ya no está disponible (¿expiró?).",
  error_interno: "Error interno del chat. Intenta de nuevo.",
};
