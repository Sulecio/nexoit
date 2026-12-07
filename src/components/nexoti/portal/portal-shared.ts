// Nexo TI — Portal del cliente (v4.4.2, RF-100/T208) · tipos y helpers compartidos
// Módulo neutro (sin JSX) que consumen todas las piezas de src/components/nexoti/portal/:
// sección activa, contratos de las APIs del portal (/api/portal/*, /api/auth/*),
// filtros de estado y formatos relativos. Mantener UNA sola definición evita
// derivaciones entre archivos (port de los contratos del portal-view original).
import type { Ticket, TicketComment } from "@/lib/nexoti/types";

/** Secciones navegables del portal (nav del topbar). */
export type PortalSection = "inicio" | "nuevo" | "tickets" | "estado" | "ayuda";

/** Valor "todas las categorías" del filtro de KB (compartido home/centro de ayuda). */
export const KB_CAT_ALL = "__todas__";

/** Respuesta de POST /api/portal/open (ticket recién creado). v4.4.6: adjuntos
 *  enlazados y, para tickets sin cuenta, la ruta del enlace privado + si el
 *  correo pudo enviarse de verdad (false → la UI lo muestra en pantalla). */
export interface OpenResult {
  code: string;
  id: string;
  adjuntos?: number;
  accessPath?: string;
  emailed?: boolean;
}

/** v4.4.6 (RF-117): respuesta de POST /api/portal/upload. */
export interface PortalUploadResult {
  id: string;
  url: string;
  filename: string;
  size: number;
  mime: string;
  kind: "image" | "file";
  deduped: boolean;
}

/** v4.4.6 (RF-117): extensión permitida — copy única para la UI del portal. */
export const PORTAL_UPLOAD_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.gif,.pdf,.txt,.log,.csv,.doc,.docx,.xls,.xlsx";

/** Límite por envío según modalidad (RF-117.4). */
export const portalMaxFiles = (autenticado: boolean) => (autenticado ? 5 : 3);

/** Respuesta de POST /api/portal/status (ticket + hilo público). */
export interface StatusResult {
  ticket: Ticket;
  comments: TicketComment[];
}

/** Estado de la encuesta devuelto por GET /api/tickets/[id]/survey (RF-65). */
export interface SurveyState {
  ticketCode: string;
  status: string;
  isRequester: boolean;
  responded: boolean;
  canRespond: boolean;
  rating?: number;
  comment?: string;
  respondedAt?: string;
}

/** Reto aritmético firmado de GET /api/auth/captcha (RF-100, un solo uso). */
export interface CaptchaChallenge {
  question: string;
  token: string;
  expiresInMs: number;
}

/** Respuesta de POST /api/auth/register (201). */
export interface RegisterResult {
  ok: boolean;
  needsVerification: boolean;
  message: string;
}

/** Fila de GET /api/portal/my/tickets (listado del cliente autenticado). */
export interface MyTicketSummary {
  id: string;
  code: string;
  title: string;
  status: string;
  priority: string;
  type: string;
  category?: string | null;
  createdAt: string;
  updatedAt: string;
  slaDueAt?: string | null;
  resolvedAt?: string | null;
  closedAt?: string | null;
  lastMessageAt?: string | null;
  satisfactionRating?: number | null;
  assignee?: { id: string; name: string } | null;
  helpTopic?: { id: string; name: string } | null;
  site?: { id: string; name: string } | null;
  _count?: { comments: number };
}

/** Grupos de estado usados por el resumen y los filtros de "Mis tickets". */
export const TICKET_GROUP_FILTERS = [
  { id: "todos", label: "Todos", match: () => true },
  { id: "abiertos", label: "Abiertos", match: (t: MyTicketSummary) => t.status === "abierto" || t.status === "pendiente_usuario" },
  { id: "curso", label: "En curso", match: (t: MyTicketSummary) => t.status === "en_progreso" },
  { id: "resueltos", label: "Resueltos", match: (t: MyTicketSummary) => t.status === "resuelto" || t.status === "cerrado" },
] as const;

export type TicketGroupFilter = (typeof TICKET_GROUP_FILTERS)[number]["id"];

/** Conteos por grupo (tarjetas del home y chips de "Mis tickets"). */
export function countByGroup(tickets: MyTicketSummary[]): Record<TicketGroupFilter, number> {
  const out: Record<TicketGroupFilter, number> = { todos: 0, abiertos: 0, curso: 0, resueltos: 0 };
  for (const t of tickets) {
    out.todos += 1;
    if (t.status === "abierto" || t.status === "pendiente_usuario") out.abiertos += 1;
    else if (t.status === "en_progreso") out.curso += 1;
    else if (t.status === "resuelto" || t.status === "cerrado") out.resueltos += 1;
  }
  return out;
}

/** Tiempo relativo en español: “hace 5 min”, “hace 2 h”, “hace 3 días”. */
export function timeAgo(iso?: string | null): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "—";
  const diff = Date.now() - then;
  if (diff < 0) return "justo ahora";
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "justo ahora";
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `hace ${days} ${days === 1 ? "día" : "días"}`;
  const months = Math.floor(days / 30);
  return `hace ${months} ${months === 1 ? "mes" : "meses"}`;
}

/** Primer nombre para saludos (“María” en “María López de León”). */
export function firstName(full?: string | null): string {
  return (full ?? "").trim().split(/\s+/)[0] ?? "";
}
