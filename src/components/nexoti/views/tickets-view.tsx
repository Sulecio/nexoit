"use client";
// Nexo TI — vista de Mesa de Servicio (tickets) estilo osTicket
// Colas predefinidas, búsqueda avanzada, hilo conversacional, notas internas,
// respuestas guardadas, tareas, detección de colisión, encuesta y enrutamiento.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {  AlertTriangle, AlarmClock, ArrowDown, ArrowRightLeft, ArrowUp, ArrowUpRight, ArrowUpDown, BadgeCheck, Bot,
  BookmarkPlus, BookMarked, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  CircleDashed, Clock, Columns3, Copy, Download, ExternalLink, Eye, FileText, Flag, GitBranch, Globe, Headset, ImageIcon, Inbox, Link2,
  ListChecks, Loader2, Mail, Maximize2, MessageCircle, Merge, MessageSquare,
  Minimize2, MonitorCog, PauseCircle, Pencil, Phone, Plus,
  RefreshCw, Send, Share2, ShieldAlert, Siren, Star, TicketPlus, Trash2, Unlink, UserPlus, UserCheck,
  Users, Webhook, X, Zap,
  Sparkles,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { MarkdownEditor } from "@/components/nexoti/markdown-editor";
import { TicketForm } from "@/components/nexoti/ticket-form";
import { Panel360 } from "@/components/nexoti/panel-360";
import { TextModuleMenu, filterModules, useTextModuleTrigger } from "@/components/nexoti/text-module-picker";
import { useTicketDraft } from "@/lib/nexoti/use-ticket-draft";
import { useViewHotkeys } from "@/lib/nexoti/use-hotkeys";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { StatusBadge } from "@/components/nexoti/status-badge";
// (v4.5.1, RF-130) término de glosario con ayuda inmediata (nivel 3)
import { HelpTerm } from "@/components/nexoti/help/help-term";
// (v4.6.0, RF-135) barra flotante de acciones en lote sobre la selección múltiple
import { BulkActionsBar } from "@/components/nexoti/bulk-actions-bar";
// (v4.8, RF-162/163/164/165) panel ITSM avanzado del detalle (7ª pestaña)
import { TicketAdvancedPanel, type TicketAdvancedData } from "@/components/nexoti/ticket-advanced";
import {
  ASSET_STATUS, ASSET_TYPES, ISSUE_STATUSES, PRIORITIES, SLA_HOURS, TICKET_CATEGORIES,
  TICKET_CREATION_TYPES, TICKET_COLUMNS, TICKET_EVENT_TYPES, TICKET_IMPACT, TICKET_QUEUES, TICKET_SOURCES, TICKET_STATUS,
  TICKET_TYPES, TICKET_URGENCY, assetStatusBadge, creationTypeBadge, issueStatusBadge,
  label as lbl, priorityBadge, sourceBadge, ticketCategoryOptions, ticketStatusBadge,
  ticketStatusOptions, ticketTypeOptions, ticketQueueOptions, ticketSourceOptions,
} from "@/lib/nexoti/constants";
import { apiGet, apiPatch, apiPost, exportCsv, fmtDate, fmtDateTime, initials, parseSpecs } from "@/lib/nexoti/api";
import type { RequesterContext, TicketAttachmentLink } from "@/lib/nexoti/types";
import { useCreate, useDetail, useList, useUpdate } from "@/lib/nexoti/hooks";
import {
  parseFormFields, parseViewColumns, parseViewFilters, useAddCollaborator, useCollaborators,
  useCreateView, useDeleteView, useMergeTickets, useOpenIssues, useRemoveCollaborator,
  useSavedViews,
} from "@/lib/nexoti/hooks-tickets";
import { useAuth } from "@/lib/nexoti/use-auth";
import { cn } from "@/lib/utils";
import type {
  CannedResponse, Department, HelpTopic, ListResponse, SavedView, Site, Team, TextModule, Ticket,
  TicketComment, TicketEvent, TicketTask, User, UserPreferences,
} from "@/lib/nexoti/types";

const PAGE_SIZE = 12;

/**
 * (v4.6.1, RF-145) Token dinámico de las vistas guardadas: «el usuario de la
 * sesión». Una vista con assigneeId "@me" muestra los tickets del responsable
 * que la aplica — así la vista compartida «Mis abiertos asignados» es de cada
 * quien, y las vistas propias siguen siendo del usuario aunque cambie de rol.
 */
const ME_TOKEN = "@me";
/** (v4.4.4) Límite de caracteres del cuerpo de una respuesta/nota del hilo (se valida al enviar) */
const COMMENT_MAX_LENGTH = 4000;
/** Estados activos: el SLA sigue corriendo */
const ACTIVE_STATUSES = ["abierto", "en_progreso", "pendiente_usuario"];
/** Valor centinela para selects sin selección */
const NONE = "__none__";
/** Scroll interno con scrollbar discreto */
const SCROLLABLE =
  "max-h-96 overflow-y-auto pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

const SLA_BADGE: Record<string, string> = {
  vencido: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  por_vencer: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
};

const INTERNAL_BADGE =
  "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900";

/** Columnas visibles por defecto (View Builder, osTicket 2.0) */
const DEFAULT_COLUMNS = ["code", "title", "status", "priority", "requester", "assignee", "slaDueAt"];
/** Claves de orden permitidas (columnas de vista + updatedAt) */
const SORT_KEYS = [...Object.keys(TICKET_COLUMNS), "updatedAt"];
/** Severidad para ordenar prioridades (menor = más urgente) */
const PRIORITY_RANK: Record<string, number> = { critica: 0, alta: 1, media: 2, baja: 3 };
/** Visibilidad responsive por columna (móvil primero; índices 0-1 siempre visibles) */
const COL_RESPONSIVE: Record<string, string> = {
  priority: "hidden md:table-cell",
  source: "hidden md:table-cell",
  createdAt: "hidden sm:table-cell",
  requester: "hidden lg:table-cell",
  assignee: "hidden lg:table-cell",
  site: "hidden lg:table-cell",
  department: "hidden lg:table-cell",
  lastMessageAt: "hidden lg:table-cell",
};
/** Scroll horizontal discreto para la barra de vistas guardadas */
const CHIP_SCROLL =
  "overflow-x-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:h-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-muted-foreground/30";

/** Estado del SLA de un ticket (vencido / por vencer) según estado activo */
function slaState(t: Ticket, now = Date.now()): "vencido" | "por_vencer" | null {
  if (!t.slaDueAt || !ACTIVE_STATUSES.includes(t.status)) return null;
  const diff = new Date(t.slaDueAt).getTime() - now;
  if (diff < 0) return "vencido";
  if (diff < 2 * 3_600_000) return "por_vencer";
  return null;
}

/** Fecha corta con hora para columnas compactas */
function fmtShort(d?: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("es-GT", {
    day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/** v4.4.6 (RF-117.5): chips de adjuntos de un ticket (descripción o respuesta). */
function AttachmentChips({ files }: { files: TicketAttachmentLink[] }) {
  if (!files || files.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {files.map((a) => {
        const esImagen = a.upload.mime.startsWith("image/");
        return (
          <a
            key={a.id}
            href={`/api/files/${a.upload.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border bg-muted/50 px-2.5 py-1 text-xs transition-colors hover:border-nx-accent/50 hover:bg-nx-accent/10"
            title={`${a.upload.filename} · ${(a.upload.size / 1024).toFixed(0)} KB — abrir en pestaña nueva`}
          >
            {esImagen ? (
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-nx-accent" aria-hidden="true" />
            ) : (
              <FileText className="h-3.5 w-3.5 shrink-0 text-nx-accent" aria-hidden="true" />
            )}
            <span className="truncate">{a.upload.filename}</span>
            <span className="shrink-0 text-[10px] text-muted-foreground">
              {(a.upload.size / 1024).toFixed(0)} KB
            </span>
          </a>
        );
      })}
    </div>
  );
}

/** Icono del badge según el canal de entrada del ticket */
function sourceIconOf(source: string): LucideIcon {
  switch (source) {
    case "email": return Mail;
    case "portal": return Globe;
    case "telefono": return Phone;
    case "api": return Webhook;
    case "presencial": return Users;
    case "whatsapp": return MessageCircle;
    case "sistema": return MonitorCog;
    default: return Headset;
  }
}

/** Comparador client-side por columna (la API entrega createdAt desc) */
function compareTickets(a: Ticket, b: Ticket, key: string): number {
  const txt = (x?: string | null, y?: string | null) => (x ?? "").localeCompare(y ?? "", "es");
  const num = (x?: number | null, y?: number | null) => (x ?? 0) - (y ?? 0);
  const date = (x?: string | null, y?: string | null) => {
    if (!x && !y) return 0;
    if (!x) return 1; // sin fecha al final
    if (!y) return -1;
    return new Date(x).getTime() - new Date(y).getTime();
  };
  switch (key) {
    case "code": return txt(a.code, b.code);
    case "title": return txt(a.title, b.title);
    case "status": return txt(lbl(TICKET_STATUS, a.status), lbl(TICKET_STATUS, b.status));
    case "priority": return num(PRIORITY_RANK[a.priority] ?? 9, PRIORITY_RANK[b.priority] ?? 9);
    case "source": return txt(lbl(TICKET_SOURCES, a.source), lbl(TICKET_SOURCES, b.source));
    case "requester": return txt(a.requester?.name, b.requester?.name);
    case "assignee": return txt(a.assignee?.name ?? a.team?.name, b.assignee?.name ?? b.team?.name);
    case "site": return txt(a.site?.name, b.site?.name);
    case "department": return txt(a.department?.name, b.department?.name);
    case "slaDueAt": return date(a.slaDueAt, b.slaDueAt);
    case "createdAt": return date(a.createdAt, b.createdAt);
    case "lastMessageAt": return date(a.lastMessageAt, b.createdAt);
    case "updatedAt": return date(a.updatedAt, b.updatedAt);
    default: return 0;
  }
}

/** ¿El ticket puede fusionarse en otro? (cerrados y ya fusionados no) */
function canMerge(t: Ticket): boolean {
  return !t.mergedIntoId && t.status !== "cerrado";
}

/** Celda de la tabla según la columna configurada por la vista */
function renderTicketCell(t: Ticket, key: string): ReactNode {
  const sla = slaState(t);
  switch (key) {
    case "code":
      return <span className="whitespace-nowrap font-mono text-xs font-medium">{t.code}</span>;
    case "title":
      return (
        <div className="max-w-[180px] sm:max-w-[280px]">
          <p className="truncate font-medium" title={t.title}>{t.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {t.helpTopic?.name ?? (t.category ? lbl(TICKET_CATEGORIES, t.category) : lbl(TICKET_TYPES, t.type))}
            {typeof t._count?.comments === "number" && t._count.comments > 0
              ? ` · ${t._count.comments} mensaje${t._count.comments === 1 ? "" : "s"}`
              : ""}
            {typeof t._count?.tasks === "number" && t._count.tasks > 0
              ? ` · ${t._count.tasks} tarea${t._count.tasks === 1 ? "" : "s"}`
              : ""}
            {typeof t._count?.collaborators === "number" && t._count.collaborators > 0
              ? ` · ${t._count.collaborators} CC`
              : ""}
          </p>
        </div>
      );
    case "status":
      return (
        <div className="flex flex-col items-start gap-1">
          <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
          {t.escalated && ACTIVE_STATUSES.includes(t.status) && (
            <Badge variant="outline" className="bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950 dark:text-fuchsia-300 dark:border-fuchsia-900">
              <ArrowUpRight className="mr-1 h-3 w-3" aria-hidden="true" /> Escalado
            </Badge>
          )}
        </div>
      );
    case "priority":
      return <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />;
    case "requester": {
      // v4.4.6: solicitante (usuario o libre) + creador como subtítulo cuando difiere
      const nombreSolicitante = t.requester?.name ?? t.requesterName ?? "—";
      const creadorDistinto =
        !!t.createdBy?.name &&
        t.createdBy.name !== nombreSolicitante &&
        t.createdById !== t.requesterId;
      return (
        <span className="block max-w-[140px] truncate text-sm" title={t.requester?.email ?? t.requesterEmail ?? ""}>
          {nombreSolicitante}
          {creadorDistinto && (
            <span className="block truncate text-[11px] text-muted-foreground">
              registrado por {t.createdBy?.name}
            </span>
          )}
        </span>
      );
    }
    case "assignee":
      return (
        <span className="block max-w-[140px] truncate text-sm">
          {t.assignee?.name ?? (t.team?.name ? `Eq. ${t.team.name}` : "—")}
        </span>
      );
    case "site":
      return <span className="block max-w-[140px] truncate text-sm">{t.site?.name ?? "—"}</span>;
    case "department":
      return <span className="block max-w-[140px] truncate text-sm">{t.department?.name ?? "—"}</span>;
    case "source": {
      const Icon = sourceIconOf(t.source);
      return (
        <Badge variant="outline" className={sourceBadge[t.source] ?? sourceBadge.agente}>
          <Icon className="mr-1 h-3 w-3" aria-hidden="true" />
          {lbl(TICKET_SOURCES, t.source)}
        </Badge>
      );
    }
    case "slaDueAt":
      return t.slaDueAt ? (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-xs text-muted-foreground">{fmtShort(t.slaDueAt)}</span>
          {sla === "vencido" && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" title="SLA vencido" />
          )}
          {sla === "por_vencer" && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" title="SLA por vencer" />
          )}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    case "createdAt":
      return <span className="whitespace-nowrap text-xs text-muted-foreground">{fmtShort(t.createdAt)}</span>;
    case "lastMessageAt":
      return (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {fmtShort(t.lastMessageAt ?? t.createdAt)}
        </span>
      );
    default:
      return <span className="text-muted-foreground">—</span>;
  }
}

// ---- Iconos y textos del historial de eventos ----
const EVENT_META: Record<string, { icon: LucideIcon; className: string }> = {
  creado: { icon: TicketPlus, className: "text-emerald-600 dark:text-emerald-400" },
  estado: { icon: ArrowRightLeft, className: "text-sky-600 dark:text-sky-400" },
  asignacion: { icon: UserCheck, className: "text-violet-600 dark:text-violet-400" },
  prioridad: { icon: Flag, className: "text-amber-600 dark:text-amber-400" },
  comentario: { icon: MessageSquare, className: "text-zinc-600 dark:text-zinc-400" },
  escalamiento: { icon: ArrowUpRight, className: "text-red-600 dark:text-red-400" },
  sla: { icon: AlarmClock, className: "text-red-600 dark:text-red-400" },
  tarea: { icon: ListChecks, className: "text-teal-600 dark:text-teal-400" },
  encuesta: { icon: Star, className: "text-yellow-600 dark:text-yellow-400" },
  correo: { icon: Mail, className: "text-cyan-600 dark:text-cyan-400" },
  filtro: { icon: ShieldAlert, className: "text-fuchsia-600 dark:text-fuchsia-400" },
  transferencia: { icon: ArrowRightLeft, className: "text-orange-600 dark:text-orange-400" },
  equipo: { icon: Users, className: "text-indigo-600 dark:text-indigo-400" },
  fusion: { icon: Merge, className: "text-orange-600 dark:text-orange-400" },
  incidencia: { icon: Siren, className: "text-rose-600 dark:text-rose-400" },
  // v4.8 (RF-162/163/164/165): eventos del bloque ITSM avanzado
  tiempo: { icon: Clock, className: "text-lime-600 dark:text-lime-400" },
  aprobacion: { icon: BadgeCheck, className: "text-emerald-600 dark:text-emerald-400" },
  pausa_sla: { icon: PauseCircle, className: "text-amber-600 dark:text-amber-400" },
  padre: { icon: GitBranch, className: "text-blue-600 dark:text-blue-400" },
};

function eventText(ev: TicketEvent): string {
  const tr = (v: string | null | undefined): string | null => {
    if (!v) return null;
    if (ev.type === "estado" || ev.type === "creado") return lbl(TICKET_STATUS, v);
    if (ev.type === "prioridad") return lbl(PRIORITIES, v);
    return v;
  };
  const from = tr(ev.fromValue);
  const to = tr(ev.toValue);
  switch (ev.type) {
    case "creado":
      return `Ticket creado${to ? ` (${to})` : ""}`;
    case "estado":
      return `Estado: ${from ?? "—"} → ${to ?? "—"}`;
    case "prioridad":
      return `Prioridad: ${from ?? "—"} → ${to ?? "—"}`;
    case "asignacion":
      return from
        ? `Reasignado: ${from} → ${to ?? "sin asignar"}`
        : `Asignado a ${to ?? "sin asignar"}`;
    case "equipo":
      return from
        ? `Equipo: ${from} → ${to ?? "sin equipo"}`
        : `Asignado al equipo ${to ?? ""}`;
    case "transferencia":
      return `Transferido: ${from ?? "—"} → ${to ?? "—"}`;
    case "fusion":
      return `Fusión: ${from ?? "—"} se incorporó a ${to ?? "—"}`;
    case "incidencia":
      return `Incidencia vinculada: ${from ?? "sin vínculo"} → ${to ?? "sin vínculo"}`;
    case "comentario":
      return `Comentario: “${ev.toValue ?? ""}”`;
    case "tarea":
      return ev.toValue ?? "Tarea actualizada";
    case "escalamiento":
      return `Escalado: ${from ?? "—"} → ${to ?? "—"} (SLA vencido)`;
    case "sla":
      return ev.toValue === "Vencido" ? "SLA vencido" : "Ajuste de SLA";
    case "correo":
      return ev.toValue ?? "Correo recibido";
    case "filtro":
      return `Filtros aplicados: ${ev.toValue ?? ""}`;
    case "encuesta":
      return ev.toValue ?? "Encuesta registrada";
    default:
      return lbl(TICKET_EVENT_TYPES, ev.type);
  }
}

/** Nombre del agente que opera la consola (sin login: identidad local) */
function getAgentName(): string {
  try {
    return localStorage.getItem("nexoti-agent") || "Agente";
  } catch {
    return "Agente";
  }
}
function setAgentName(name: string) {
  try {
    localStorage.setItem("nexoti-agent", name || "Agente");
  } catch { /* sin storage */ }
}

// v4.7 (RF-150): deep-link de vista guardada — patrón ?ticket=
/** Sincroniza el parámetro ?view=<id> de la URL con la vista guardada activa
 *  (replaceState: no ensucia el historial y preserva el resto de parámetros). */
function setUrlViewParam(id: string | null) {
  try {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("view", id);
    else url.searchParams.delete("view");
    window.history.replaceState(null, "", url.toString());
  } catch { /* defensivo, patrón page.tsx */ }
}

/** Mini estadística para la fila de KPIs */
function MiniStat({
  icon: Icon, label, value, hint, tone, loading,
}: {
  icon: LucideIcon; label: React.ReactNode; value: number; hint?: string; tone: string; loading?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
      <div className={cn("shrink-0 rounded-md p-2", tone)}>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <p className="truncate text-xs text-muted-foreground">{label}</p>
        {loading ? (
          <Skeleton className="mt-1 h-6 w-10" />
        ) : (
          <p className="text-xl font-bold leading-tight tabular-nums">{value}</p>
        )}
        {hint && !loading && <p className="truncate text-[11px] text-muted-foreground">{hint}</p>}
      </div>
    </div>
  );
}

/** Par dato-valor para la ficha del ticket */
function InfoItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium">{children}</dd>
    </div>
  );
}

/** (v4.4.4) Markdown compacto para el hilo del ticket (descripción y mensajes):
 *  ReactMarkdown + GFM con prosa manual de Tailwind, sin plugin de tipografía,
 *  con el mismo estilo discreto que la vista previa del editor. */
function TicketMarkdown({ children, className }: { children: string; className?: string }) {
  return (
    <div
      className={cn(
        "text-sm space-y-1.5 break-words [&_img]:max-w-full [&_img]:rounded-md",
        "[&_a]:underline [&_code]:bg-muted [&_code]:px-1 [&_code]:rounded",
        // Prosa compacta manual: listas, títulos, citas, código en bloque y tablas
        "[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5",
        "[&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold",
        "[&_h3]:font-semibold [&_h4]:text-sm [&_h4]:font-semibold",
        "[&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-2.5 [&_blockquote]:text-muted-foreground",
        "[&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
        "[&_table]:w-full [&_table]:text-xs [&_th]:border [&_th]:bg-muted/50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border [&_td]:px-2 [&_td]:py-1",
        "[&_hr]:border-border",
        className
      )}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
    </div>
  );
}

export function TicketsView({ initialTicketCode, onInitialTicketConsumed }: {
  /** (v4.4.4) Código TCK-… de un deep-link (?ticket=CODE, botón «nueva pestaña») */
  initialTicketCode?: string;
  /** Avisa a la página que el deep-link ya se consumió (evita reaperturas) */
  onInitialTicketConsumed?: () => void;
}) {
  // ---- Cola activa + filtros (con debounce en la búsqueda) ----
  const [queue, setQueue] = useState("todos");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("todos");
  const [priority, setPriority] = useState("todos");
  const [type, setType] = useState("todos");
  const [siteId, setSiteId] = useState("todos");
  const [helpTopicId, setHelpTopicId] = useState("todos");
  const [source, setSource] = useState("todos");
  // Filtros extendidos que solo aplican las vistas guardadas (sin control dedicado)
  const [departmentId, setDepartmentId] = useState("todos");
  const [assigneeId, setAssigneeId] = useState("todos");
  const [overdue, setOverdue] = useState<number | undefined>(undefined);

  // ---- View Builder: vista activa, columnas visibles y orden ----
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [visibleCols, setVisibleCols] = useState<string[]>(DEFAULT_COLUMNS);
  const [sortBy, setSortBy] = useState("createdAt");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  // (v4.7, RF-150) Deep-link ?view=<id>: vista guardada pendiente de restaurar.
  // Se lee UNA vez al montar (initializer perezoso, mismo patrón que ?ticket=
  // de page.tsx); el efecto de restauración (junto a applyView) la aplica
  // cuando terminan de cargar las vistas guardadas.
  const [pendingViewId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return new URLSearchParams(window.location.search).get("view");
    } catch {
      return null;
    }
  });
  /** (v4.7, RF-150) El deep-link ya se consumió (aplicado o descartado) */
  const restauradoRef = useRef(false);

  // ---- Selección múltiple para fusión ----
  const [selected, setSelected] = useState<Record<string, { code: string; title: string }>>({});
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");

  // ---- Diálogos del View Builder ----
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveShared, setSaveShared] = useState(false);
  const [deleteViewId, setDeleteViewId] = useState<string | null>(null);
  const [colsOpen, setColsOpen] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const [page, setPage] = useState(1);
  useEffect(
    () => setPage(1),
    [q, status, priority, type, siteId, helpTopicId, source, queue, departmentId, assigneeId, overdue, sortBy, sortDir]
  );
  // La selección para fusión no sobrevive a los cambios de filtros
  useEffect(
    () => setSelected({}),
    [q, status, priority, type, siteId, helpTopicId, source, queue, departmentId, assigneeId, overdue]
  );

  // ---- Estado de UI ----
  const [sheetOpen, setSheetOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  // (v4.4.4) Detalle a pantalla completa: alterna el ancho/alto del Sheet del detalle
  const [detailExpanded, setDetailExpanded] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Ticket | null>(null);
  const [agentName, setAgentNameState] = useState("Agente");

  // ---- (v4.5.0, RF-119) Fila resaltada por teclado (j/k) + (RF-124b) modo focus ----
  const [hotIndex, setHotIndex] = useState(-1);
  const [focusMode, setFocusMode] = useState(false);
  const qcViews = useQueryClient();

  useEffect(() => setAgentNameState(getAgentName()), []);

  // (v4.6.1, RF-145) Identidad de sesión para resolver el token «@me» de las
  // vistas guardadas. Se consulta UNA vez al montar; sin sesión (no debería
  // ocurrir en la consola) el token degrada a «todos» en vez de romper.
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { user?: { id?: string } };
        if (!cancelled && data.user?.id) setSessionUserId(data.user.id);
      } catch {
        // red caída: @me queda neutro hasta la próxima carga de la vista
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // (v4.4.4) Deep-link ?ticket=TCK-…: resuelve el código a id y abre el detalle.
  // Se ejecuta UNA vez: el aviso de consumo evita que vuelva a abrir tras
  // navegar a otra vista y regresar.
  useEffect(() => {
    if (!initialTicketCode) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/tickets?q=${encodeURIComponent(initialTicketCode)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as ListResponse<Ticket>;
        const exacto = (data.data ?? []).find((t) => t.code?.toUpperCase() === initialTicketCode.toUpperCase());
        if (!cancelled && exacto) {
          setDetailId(exacto.id);
          setSheetOpen(true);
        }
      } catch {
        // red caída: la lista normal seguirá su curso
      } finally {
        if (!cancelled) onInitialTicketConsumed?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialTicketCode, onInitialTicketConsumed]);

  const list = useList<ListResponse<Ticket>>(["tickets"], "/api/tickets", {
    q, status, priority, type, siteId, helpTopicId, source, queue, departmentId, assigneeId, overdue,
  });
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const topicsQ = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");

  // ---- Vistas guardadas (View Builder, osTicket 2.0) ----
  const viewsQ = useSavedViews("ticket");
  const views = viewsQ.data?.data ?? [];
  const viewToDelete = views.find((v) => v.id === deleteViewId) ?? null;
  const createView = useCreateView();
  const deleteView = useDeleteView();
  const mergeTickets = useMergeTickets();

  const tickets = list.data?.data;
  const total = tickets?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  // El orden se resuelve en cliente (la API siempre entrega createdAt desc)
  const sortedTickets = useMemo(
    () =>
      [...(tickets ?? [])].sort(
        (a, b) => (sortDir === "asc" ? 1 : -1) * compareTickets(a, b, sortBy)
      ),
    [tickets, sortBy, sortDir]
  );
  const pageTickets = useMemo(
    () => sortedTickets.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [sortedTickets, currentPage]
  );

  // ---- Selección de fusión ----
  const mergeableAll = sortedTickets.filter(canMerge);
  const selectedList = Object.entries(selected).map(([id, info]) => ({ id, ...info }));
  const selCount = selectedList.length;
  const allSelected = mergeableAll.length > 0 && mergeableAll.every((t) => selected[t.id]);
  const someSelected = mergeableAll.some((t) => selected[t.id]);
  const from = total === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const to = Math.min(currentPage * PAGE_SIZE, total);

  // ---- (v4.5.0, RF-119/124b) Atajos de la vista + avance de la cola en modo focus ----
  /** Cambia de estado el ticket abierto (1-5) sin salir del detalle. */
  const hotSetStatus = (status: string) => {
    if (!detailId) return;
    void apiPatch(`/api/tickets/${detailId}`, { status })
      .then(() => {
        toast.success(`Estado cambiado a "${lbl(TICKET_STATUS, status)}"`);
        return qcViews.invalidateQueries({ queryKey: ["tickets"] });
      })
      .catch((e: Error) => toast.error(e.message));
  };
  /** Enfoca el compositor de respuesta (r) — el editor lleva id fijo. */
  const focusComposer = () => {
    const el = document.getElementById("nuevo-comentario");
    if (el) {
      el.focus();
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };
  /** Siguiente ticket de la página actual (modo focus); false si era el último. */
  const goToNextTicket = (): boolean => {
    if (!detailId) return false;
    const idx = pageTickets.findIndex((t) => t.id === detailId);
    const next = idx >= 0 ? pageTickets[idx + 1] : undefined;
    if (!next) return false;
    setDetailId(next.id);
    setHotIndex(idx + 1);
    return true;
  };
  const advanceOrDone = (label: string) => {
    if (!goToNextTicket()) toast.info(`${label}: fin de la cola en esta página`);
  };

  useEffect(() => {
    setHotIndex(-1);
  }, [currentPage, q, status, priority, queue]);

  const viewHotkeys = useMemo(
    () => [
      { key: "j", label: "Siguiente fila", description: "Baja el resaltado en la lista", handler: () => setHotIndex((i) => Math.min(i + 1, pageTickets.length - 1)) },
      { key: "k", label: "Fila anterior", description: "Sube el resaltado en la lista", handler: () => setHotIndex((i) => Math.max(i - 1, 0)) },
      { key: "o", label: "Abrir resaltado", description: "Abre el detalle del ticket resaltado", handler: () => { const t = pageTickets[hotIndex >= 0 ? hotIndex : 0]; if (t) openDetail(t.id); } },
      { key: "Enter", label: "Abrir resaltado", description: "Abre el detalle del ticket resaltado", handler: () => { const t = pageTickets[hotIndex >= 0 ? hotIndex : 0]; if (t) openDetail(t.id); } },
      { key: "n", label: "Nuevo ticket", description: "Abre el formulario de creación", handler: () => openCreate() },
      { key: "Escape", label: "Cerrar detalle", description: "Cierra el panel del ticket abierto", handler: () => setSheetOpen(false) },
      { key: "r", label: "Responder", description: "Enfoca el compositor de respuesta del ticket abierto", handler: focusComposer },
      { key: "1", label: "Estado: Abierto", description: "Cambia el estado del ticket abierto", handler: () => hotSetStatus("abierto") },
      { key: "2", label: "Estado: En progreso", description: "Cambia el estado del ticket abierto", handler: () => hotSetStatus("en_progreso") },
      { key: "3", label: "Estado: Pendiente usuario", description: "Cambia el estado del ticket abierto", handler: () => hotSetStatus("pendiente_usuario") },
      { key: "4", label: "Estado: Resuelto", description: "Cambia el estado del ticket abierto", handler: () => hotSetStatus("resuelto") },
      { key: "5", label: "Estado: Cerrado", description: "Cambia el estado del ticket abierto", handler: () => hotSetStatus("cerrado") },
      { key: "f", label: "Modo focus", description: "Alterna el modo concentrado de cola (responder/resolver y siguiente)", handler: () => setFocusMode((v) => !v) },
    ],
    [pageTickets, hotIndex, detailId]
  );
  useViewHotkeys(viewHotkeys);

  // ---- KPIs (cálculo client-side sobre la cola actual) ----
  const stats = useMemo(() => {
    const now = Date.now();
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    let abiertos = 0;
    let sinAsignar = 0;
    let vencidos = 0;
    let escalados = 0;
    let resueltosMes = 0;
    for (const t of tickets ?? []) {
      if (ACTIVE_STATUSES.includes(t.status)) {
        abiertos++;
        if (!t.assigneeId) sinAsignar++;
      }
      if (slaState(t, now) === "vencido") vencidos++;
      if (t.escalated && ACTIVE_STATUSES.includes(t.status)) escalados++;
      if (t.resolvedAt && new Date(t.resolvedAt).getTime() >= monthStart.getTime()) resueltosMes++;
    }
    return { abiertos, sinAsignar, vencidos, escalados, resueltosMes };
  }, [tickets]);

  const siteOptions = (sitesQ.data?.data ?? []).map((s) => ({ value: s.id, label: s.name }));
  const topicOptions = (topicsQ.data?.data ?? []).map((t) => ({ value: t.id, label: t.name }));
  const hasFilters =
    q !== "" ||
    [status, priority, type, siteId, helpTopicId, source, departmentId, assigneeId].some(
      (v) => v !== "" && v !== "todos"
    ) ||
    overdue === 1;

  /** Vuelve a los valores por defecto (equivale a la vista "Todas") */
  const resetAll = () => {
    setQInput("");
    setQ("");
    setStatus("todos");
    setPriority("todos");
    setType("todos");
    setSiteId("todos");
    setHelpTopicId("todos");
    setSource("todos");
    setDepartmentId("todos");
    setAssigneeId("todos");
    setOverdue(undefined);
    setQueue("todos");
    setSortBy("createdAt");
    setSortDir("desc");
    setVisibleCols(DEFAULT_COLUMNS);
    setActiveViewId(null);
    // (v4.7, RF-150) La vista "Todas" no deja deep-link en la URL
    setUrlViewParam(null);
  };

  /** Aplica una vista guardada sobre filtros, columnas y orden */
  const applyView = (view: SavedView) => {
    const f = parseViewFilters(view);
    setQInput(f.q ?? "");
    setQ(f.q ?? "");
    setStatus(f.status ?? "todos");
    setPriority(f.priority ?? "todos");
    setType(f.type ?? "todos");
    setSiteId(f.siteId ?? "todos");
    setHelpTopicId(f.helpTopicId ?? "todos");
    setSource(f.source ?? "todos");
    setDepartmentId(f.departmentId ?? "todos");
    // (v4.6.1, RF-145) Vista dinámica: el token «@me» del filtro de asignado
    // se resuelve al usuario de la sesión (sin sesión → filtro neutro).
    setAssigneeId(
      f.assigneeId === ME_TOKEN ? (sessionUserId ?? "todos") : (f.assigneeId ?? "todos")
    );
    setQueue(f.queue ?? "todos");
    setOverdue(f.overdue === 1 ? 1 : undefined);
    const cols = parseViewColumns(view);
    if (cols.length >= 2) setVisibleCols(cols);
    if (SORT_KEYS.includes(view.sortBy)) setSortBy(view.sortBy);
    if (view.sortDir === "asc" || view.sortDir === "desc") setSortDir(view.sortDir);
    setActiveViewId(view.id);
    // (v4.7, RF-150) Persiste la vista activa en la URL (deep-link recargable)
    setUrlViewParam(view.id);
  };

  /** Un cambio manual de filtros desactiva la vista guardada activa */
  const manualFilter = (apply: () => void) => {
    setActiveViewId(null);
    // (v4.7, RF-150) Sin vista activa no hay deep-link que conservar
    setUrlViewParam(null);
    apply();
  };

  // (v4.7, RF-150) Restauración del deep-link ?view=<id>: se aplica UNA sola
  // vez, cuando las vistas guardadas ya cargaron (y la sesión, si la vista usa
  // el token «@me», para no degradarlo a «todos»). Un id huérfano (vista
  // borrada o enlace inválido) limpia el parámetro de la URL.
  useEffect(() => {
    if (restauradoRef.current || !pendingViewId) return;
    // Si el usuario ya eligió otra vista, guardó una o filtró a mano mientras
    // esperábamos, la URL dejó de apuntar al deep-link → no pisar su elección.
    let urlView: string | null = null;
    try {
      urlView = new URLSearchParams(window.location.search).get("view");
    } catch { /* sin location → se confía en el valor leído al montar */ }
    if (activeViewId !== null || urlView !== pendingViewId) {
      restauradoRef.current = true;
      return;
    }
    if (!viewsQ.data) return; // vistas aún sin cargar (o red caída) → esperar
    const target = views.find((v) => v.id === pendingViewId);
    if (!target) {
      // id huérfano: la vista se borró o el enlace nunca fue válido
      restauradoRef.current = true;
      setUrlViewParam(null);
      return;
    }
    // El token «@me» necesita al usuario de la sesión (fetch a /api/auth/me)
    if (parseViewFilters(target).assigneeId === ME_TOKEN && sessionUserId === null) return;
    restauradoRef.current = true;
    // Diferido al siguiente tick: evita el render en cascada que señala la
    // regla react-hooks/set-state-in-effect (mismo patrón que page.tsx).
    setTimeout(() => applyView(target), 0);
  }, [pendingViewId, viewsQ.data, sessionUserId, activeViewId]);

  /** Guarda la vista con los filtros, columnas y orden actuales */
  const handleSaveView = () => {
    const name = saveName.trim();
    if (name.length < 2) {
      toast.error("Escribe un nombre para la vista");
      return;
    }
    const filters: Record<string, string | number> = {};
    if (q !== "") filters.q = q;
    if (status !== "todos") filters.status = status;
    if (priority !== "todos") filters.priority = priority;
    if (type !== "todos") filters.type = type;
    if (siteId !== "todos") filters.siteId = siteId;
    if (helpTopicId !== "todos") filters.helpTopicId = helpTopicId;
    if (source !== "todos") filters.source = source;
    if (departmentId !== "todos") filters.departmentId = departmentId;
    // (v4.6.1, RF-145) Simetría del token dinámico: si el filtro «Asignado a»
    // es el propio usuario de la sesión, la vista se guarda con «@me» para
    // que siga siendo suya aunque sea compartida o cambie de equipo.
    if (assigneeId !== "todos") {
      filters.assigneeId =
        sessionUserId && assigneeId === sessionUserId ? ME_TOKEN : assigneeId;
    }
    if (queue !== "todos") filters.queue = queue;
    if (overdue === 1) filters.overdue = 1;
    createView.mutate(
      { name, entity: "ticket", filters, columns: visibleCols, sortBy, sortDir, isShared: saveShared },
      {
        onSuccess: (v) => {
          setActiveViewId(v.id);
          setSaveOpen(false);
          setSaveName("");
          setSaveShared(false);
        },
      }
    );
  };

  const confirmDeleteView = () => {
    if (!deleteViewId) return;
    const id = deleteViewId;
    deleteView.mutate(id, {
      onSettled: () => {
        setDeleteViewId(null);
        if (activeViewId === id) resetAll();
      },
    });
  };

  /** Alterna una columna visible (mínimo 2 obligatorias) */
  const toggleColumn = (key: string) => {
    if (visibleCols.includes(key)) {
      if (visibleCols.length <= 2) {
        toast.error("La vista debe conservar al menos 2 columnas");
        return;
      }
      setVisibleCols(visibleCols.filter((c) => c !== key));
    } else {
      setVisibleCols([...visibleCols, key]);
    }
  };

  /** Cabecera clicable: ordena por la columna (asc → desc) */
  const toggleSort = (key: string) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(key);
      setSortDir("asc");
    }
  };

  const toggleSelected = (t: Ticket) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[t.id]) delete next[t.id];
      else next[t.id] = { code: t.code, title: t.title };
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected((prev) => {
      if (mergeableAll.length > 0 && mergeableAll.every((t) => prev[t.id])) return {};
      const next = { ...prev };
      for (const t of mergeableAll) next[t.id] = { code: t.code, title: t.title };
      return next;
    });
  };

  const openMergeDialog = () => {
    setMergeTargetId(selectedList[0]?.id ?? "");
    setMergeOpen(true);
  };

  /** Fusiona los seleccionados en el destino elegido (secuencial, tolerante a fallos) */
  const confirmMerge = () => {
    const target = selectedList.find((s) => s.id === mergeTargetId);
    if (!target || mergeTickets.isPending) return;
    const sources = selectedList
      .filter((s) => s.id !== target.id)
      .map((s) => ({ id: s.id, code: s.code }));
    mergeTickets.mutate(
      { sources, targetId: target.id, targetCode: target.code },
      {
        onSettled: () => {
          setSelected({});
          setMergeOpen(false);
          list.refetch();
        },
      }
    );
  };

  const openDetail = (id: string) => {
    setDetailId(id);
    setSheetOpen(true);
  };
  const closeSheet = (open: boolean) => {
    setSheetOpen(open);
    if (!open) {
      // Al cerrar, el panel lateral vuelve a su tamaño normal
      setDetailExpanded(false);
      // Retiene el contenido durante la animación de cierre
      const closing = detailId;
      window.setTimeout(() => setDetailId((cur) => (cur === closing ? null : cur)), 400);
    }
  };
  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (t: Ticket) => {
    setEditing(t);
    setFormOpen(true);
  };

  const handleExport = () => {
    const rows = (tickets ?? []).map((t) => [
      t.code,
      t.title,
      lbl(TICKET_TYPES, t.type),
      t.helpTopic?.name ?? "",
      t.category ? lbl(TICKET_CATEGORIES, t.category) : "",
      lbl(PRIORITIES, t.priority),
      lbl(TICKET_STATUS, t.status),
      lbl(TICKET_SOURCES, t.source),
      t.requester?.name ?? "",
      t.assignee?.name ?? "",
      t.team?.name ?? "",
      t.slaDueAt ?? "",
      t.createdAt,
    ]);
    exportCsv(
      "tickets-nexoti.csv",
      ["Código", "Título", "Tipo", "Tema", "Categoría", "Prioridad", "Estado", "Origen", "Solicitante", "Asignado", "Equipo", "Vence (SLA)", "Creado"],
      rows
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Mesa de servicio"
        description="Atención de incidencias, solicitudes y cambios con SLA, enrutamiento y portal de cliente"
        actions={
          <>
            <label className="hidden items-center gap-1.5 rounded-md border bg-card px-2 py-1.5 text-xs text-muted-foreground md:flex" title="Nombre que se muestra a otros agentes al ver un ticket">
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="whitespace-nowrap">Atendiendo como</span>
              <input
                value={agentName}
                onChange={(e) => {
                  setAgentNameState(e.target.value);
                  setAgentName(e.target.value);
                }}
                className="w-24 border-none bg-transparent p-0 text-xs font-medium text-foreground outline-none"
                aria-label="Nombre del agente para detección de colisiones"
                maxLength={40}
              />
            </label>
            <Button
              variant={focusMode ? "default" : "outline"}
              onClick={() => setFocusMode((v) => !v)}
              aria-pressed={focusMode}
              title="Modo focus (f): responder/resolver y saltar al siguiente ticket de la cola"
            >
              <Zap className={cn("h-4 w-4", focusMode && "fill-current")} aria-hidden="true" /> Modo focus
            </Button>
            <Button variant="outline" onClick={handleExport} disabled={total === 0}>
              <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
            </Button>
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo ticket
            </Button>
          <ContextualHelp modulo="tickets" />
          </>
        }
      />

      {/* ---- Colas predefinidas (estilo osTicket) ---- */}
      <div className="overflow-x-auto pb-1">
        <div role="tablist" aria-label="Colas de tickets" className="flex min-w-max gap-1.5">
          {ticketQueueOptions.map((o) => {
            const active = queue === o.value;
            return (
              <button
                key={o.value}
                role="tab"
                aria-selected={active}
                onClick={() => manualFilter(() => setQueue(o.value))}
                className={cn(
                  "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                {o.label}
                {o.value === queue && total > 0 ? ` · ${total}` : ""}
              </button>
            );
          })}
        </div>
      </div>

      {/* ---- KPIs ---- */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <MiniStat
          icon={Inbox} label="Abiertos" value={stats.abiertos} tone="text-sky-600 bg-sky-500/10 dark:text-sky-400"
          loading={list.isLoading}
        />
        <MiniStat
          icon={CircleDashed} label="Sin asignar" value={stats.sinAsignar} tone="text-orange-600 bg-orange-500/10 dark:text-orange-400"
          loading={list.isLoading}
        />
        <MiniStat
          icon={AlertTriangle} label={<HelpTerm slug="sla">Vencidos (SLA)</HelpTerm>} value={stats.vencidos} tone="text-red-600 bg-red-500/10 dark:text-red-400"
          loading={list.isLoading}
        />
        <MiniStat
          icon={ArrowUpRight} label="Escalados" value={stats.escalados} tone="text-fuchsia-600 bg-fuchsia-500/10 dark:text-fuchsia-400"
          loading={list.isLoading}
        />
        <MiniStat
          icon={CheckCircle2} label="Resueltos (mes)" value={stats.resueltosMes}
          tone="text-emerald-600 bg-emerald-500/10 dark:text-emerald-400" loading={list.isLoading}
        />
      </div>

      {/* ---- Filtros ---- */}
      <FilterBar
        q={qInput}
        onQ={(v) => manualFilter(() => setQInput(v))}
        filters={[
          { key: "status", value: status, onChange: (v) => manualFilter(() => setStatus(v)), options: ticketStatusOptions, placeholder: "Estado" },
          { key: "priority", value: priority, onChange: (v) => manualFilter(() => setPriority(v)), options: [{ value: "critica", label: "Crítica" }, { value: "alta", label: "Alta" }, { value: "media", label: "Media" }, { value: "baja", label: "Baja" }], placeholder: "Prioridad" },
          { key: "type", value: type, onChange: (v) => manualFilter(() => setType(v)), options: ticketTypeOptions, placeholder: "Tipo" },
          { key: "helpTopicId", value: helpTopicId, onChange: (v) => manualFilter(() => setHelpTopicId(v)), options: topicOptions, placeholder: "Tema" },
          { key: "source", value: source, onChange: (v) => manualFilter(() => setSource(v)), options: ticketSourceOptions, placeholder: "Origen" },
          { key: "siteId", value: siteId, onChange: (v) => manualFilter(() => setSiteId(v)), options: siteOptions, placeholder: "Sede" },
        ]}
      />

      {/* ---- View Builder: vistas guardadas + columnas (osTicket 2.0) ---- */}
      <div className="flex items-center gap-2">
        <div
          role="tablist"
          aria-label="Vistas guardadas de tickets"
          className={cn("flex min-w-0 flex-1 items-center gap-2 pb-1", CHIP_SCROLL)}
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeViewId === null}
            onClick={resetAll}
            title="Todas las tickets, sin filtros de vista"
            className={cn(
              "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
              activeViewId === null
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
            )}
          >
            Todas
          </button>
          {viewsQ.isLoading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-28 shrink-0 rounded-full" />
            ))
          ) : (
            views.map((v) => {
              const active = v.id === activeViewId;
              return (
                <div
                  key={v.id}
                  className={cn(
                    "group flex shrink-0 items-center rounded-full border transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => applyView(v)}
                    title={`Vista «${v.name}»${v.isShared ? " (compartida)" : ""}`}
                    className="flex items-center gap-1 py-1.5 pl-3 pr-1 text-xs font-medium"
                  >
                    {v.isShared && (
                      <Users className="h-3 w-3 opacity-70" aria-label="Vista compartida" />
                    )}
                    {v.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteViewId(v.id)}
                    aria-label={`Eliminar la vista ${v.name}`}
                    className={cn(
                      "mr-1.5 rounded-full p-0.5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100",
                      active
                        ? "text-primary-foreground/70 hover:text-primary-foreground"
                        : "text-muted-foreground hover:text-destructive"
                    )}
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setSaveOpen(true)}
            aria-label="Guardar la vista actual"
          >
            <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Guardar vista</span>
          </Button>
          <Popover open={colsOpen} onOpenChange={setColsOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" aria-label="Configurar columnas visibles">
                <Columns3 className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Columnas</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-0">
              <p className="border-b px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Columnas visibles
              </p>
              <div className={cn("p-1", SCROLLABLE)}>
                {Object.entries(TICKET_COLUMNS).map(([key, colLabel]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                  >
                    <Checkbox
                      checked={visibleCols.includes(key)}
                      onCheckedChange={() => toggleColumn(key)}
                      aria-label={`Columna ${colLabel}`}
                    />
                    {colLabel}
                  </label>
                ))}
              </div>
              <p className="border-t px-3 py-2 text-[11px] text-muted-foreground">
                Mínimo 2 columnas · {visibleCols.length} activas
              </p>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* ---- Tabla ---- */}
      {list.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar la mesa de servicio"
          description={list.error instanceof Error ? list.error.message : "Error desconocido"}
          action={
            <Button variant="outline" size="sm" onClick={() => list.refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : list.isLoading ? (
        <TableSkeleton rows={8} cols={7} />
      ) : total === 0 ? (
        <EmptyState
          icon={<Headset className="h-8 w-8" aria-hidden="true" />}
          title={hasFilters || queue !== "todos" ? "Sin resultados en esta cola" : "Aún no hay tickets"}
          description={
            hasFilters || queue !== "todos"
              ? "Ningún ticket coincide con los filtros aplicados."
              : "Crea el primer ticket o abre uno desde el portal del cliente."
          }
          action={
            hasFilters || queue !== "todos" ? (
              <Button variant="outline" size="sm" onClick={resetAll}>
                Limpiar filtros
              </Button>
            ) : (
              <Button size="sm" onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo ticket
              </Button>
            )
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allSelected ? true : someSelected ? "indeterminate" : false}
                      onCheckedChange={toggleSelectAll}
                      disabled={mergeableAll.length === 0}
                      aria-label="Seleccionar todos los tickets filtrados (fusionables)"
                    />
                  </TableHead>
                  {visibleCols.map((key, i) => {
                    const colLabel = TICKET_COLUMNS[key as keyof typeof TICKET_COLUMNS] ?? key;
                    const active = sortBy === key;
                    return (
                      <TableHead
                        key={key}
                        className={cn(i >= 2 && COL_RESPONSIVE[key])}
                        aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSort(key)}
                          className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                          aria-label={`Ordenar por ${colLabel}`}
                        >
                          {colLabel}
                          {active ? (
                            sortDir === "asc" ? (
                              <ArrowUp className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <ArrowDown className="h-3 w-3" aria-hidden="true" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />
                          )}
                        </button>
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageTickets.map((t, hotRow) => {
                  const mergeable = canMerge(t);
                  const isHot = hotRow === hotIndex;
                  return (
                    <TableRow
                      key={t.id}
                      tabIndex={0}
                      aria-label={`Ver detalle del ticket ${t.code}`}
                      aria-current={isHot ? "true" : undefined}
                      onClick={() => openDetail(t.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openDetail(t.id);
                        }
                      }}
                      className={cn(
                        "cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none",
                        // (v4.5.0, RF-119) fila resaltada por teclado (j/k)
                        isHot && "bg-muted/60 outline outline-1 outline-offset-[-1px] outline-emerald-500/60"
                      )}
                    >
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          checked={!!selected[t.id]}
                          disabled={!mergeable}
                          onCheckedChange={() => toggleSelected(t)}
                          aria-label={
                            mergeable
                              ? `Seleccionar ${t.code} para fusionar`
                              : `${t.code} no admite fusión`
                          }
                        />
                      </TableCell>
                      {visibleCols.map((key, i) => (
                        <TableCell key={key} className={cn(i >= 2 && COL_RESPONSIVE[key])}>
                          {renderTicketCell(t, key)}
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* ---- Paginación ---- */}
      {total > 0 && (
        <div className="flex flex-col items-center justify-between gap-2 sm:flex-row">
          <p className="text-sm text-muted-foreground">
            Mostrando {from}–{to} de {total}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline" size="sm"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Anterior
            </Button>
            <span className="text-sm text-muted-foreground">Página {currentPage} de {totalPages}</span>
            <Button
              variant="outline" size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Siguiente <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}

      {/* ---- Barra flotante de fusión ---- */}
      {selCount >= 2 && (
        <div
          role="toolbar"
          aria-label="Acciones sobre los tickets seleccionados"
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 py-2 text-primary-foreground shadow-lg"
        >
          <Merge className="h-4 w-4 shrink-0" aria-hidden="true" />
          <button
            type="button"
            onClick={openMergeDialog}
            className="text-sm font-medium hover:underline"
          >
            Fusionar {selCount} tickets
          </button>
          <span className="h-4 w-px shrink-0 bg-primary-foreground/30" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setSelected({})}
            aria-label="Cancelar la selección"
            className="shrink-0 rounded-full p-1 transition-colors hover:bg-primary-foreground/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* ---- (v4.6.0, RF-135) Barra flotante de acciones en lote ----
           Misma selección que la fusión: con ≥1 marcado ofrece estado/prioridad/
           asignación/equipo/nota/macro sobre hasta 50 tickets. */}
      <BulkActionsBar
        seleccionados={selectedList}
        onLimpiar={() => setSelected({})}
        onTerminado={() => {
          // invalida y limpia la selección: el lote ya se aplicó a esos tickets
          void qcViews.invalidateQueries({ queryKey: ["tickets"] });
          void qcViews.invalidateQueries({ queryKey: ["macros"] });
          setSelected({});
        }}
      />

      {/* ---- Sheet de detalle ---- */}
      <Sheet open={sheetOpen} onOpenChange={closeSheet}>
        <SheetContent
          className={cn(
            "w-full gap-0 p-0 sm:max-w-2xl",
            // (v4.4.4) Pantalla completa: sin tope de ancho y altura de viewport completa
            // (v4.5.0) El modo focus también ocupa toda la pantalla (RF-124b)
            (detailExpanded || focusMode) && "sm:max-w-none h-screen"
          )}
        >
          <SheetTitle className="sr-only">Detalle del ticket</SheetTitle>
          <SheetDescription className="sr-only">
            Información, conversación, tareas, historial y acciones del ticket
          </SheetDescription>
          {detailId && (
            <TicketDetail
              key={detailId}
              ticketId={detailId}
              agentName={agentName}
              onEdit={openEdit}
              onNavigate={(id) => setDetailId(id)}
              expanded={detailExpanded || focusMode}
              onToggleExpand={() => setDetailExpanded((v) => !v)}
              focusMode={focusMode}
              onAdvance={() => advanceOrDone("Modo focus")}
              queuePosition={
                pageTickets.length > 0 && detailId
                  ? `${Math.max(pageTickets.findIndex((t) => t.id === detailId), 0) + 1} / ${pageTickets.length}`
                  : undefined
              }
              onExitFocus={() => setFocusMode(false)}
            />
          )}
        </SheetContent>
      </Sheet>

      {/* ---- Diálogo: fusión de tickets ---- */}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Fusionar tickets</DialogTitle>
            <DialogDescription>
              Elige el ticket destino: los otros {Math.max(selCount - 1, 0)} seleccionados se
              cerrarán y sus mensajes, tareas e historial se incorporarán al destino.
            </DialogDescription>
          </DialogHeader>
          <RadioGroup value={mergeTargetId} onValueChange={setMergeTargetId} className="gap-2">
            <div className={cn("space-y-2", SCROLLABLE)}>
              {selectedList.map((s) => (
                <label
                  key={s.id}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary"
                >
                  <RadioGroupItem value={s.id} id={`merge-target-${s.id}`} className="mt-0.5" />
                  <div className="min-w-0">
                    <span className="font-mono text-xs font-medium">{s.code}</span>
                    <p className="truncate text-sm" title={s.title}>{s.title}</p>
                  </div>
                </label>
              ))}
            </div>
          </RadioGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={confirmMerge} disabled={!mergeTargetId || mergeTickets.isPending}>
              {mergeTickets.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Merge className="h-4 w-4" aria-hidden="true" />
              )}
              Fusionar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---- Diálogo: guardar vista ---- */}
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Guardar vista</DialogTitle>
            <DialogDescription>
              Guarda los filtros, columnas y orden actuales como una vista reutilizable de la
              mesa de servicio.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid gap-1.5">
              <Label htmlFor="vista-nombre">Nombre de la vista</Label>
              <Input
                id="vista-nombre"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Ej. Vencidos de la sede central"
                maxLength={60}
              />
            </div>
            <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <span className="text-sm">
                <span className="block font-medium">Vista compartida</span>
                <span className="block text-xs text-muted-foreground">
                  Visible para todos los agentes de la mesa
                </span>
              </span>
              <Switch
                checked={saveShared}
                onCheckedChange={setSaveShared}
                aria-label="Compartir la vista con el resto de agentes"
              />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleSaveView}
              disabled={createView.isPending || saveName.trim().length < 2}
            >
              {createView.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
              )}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---- Diálogo: eliminar vista ---- */}
      <Dialog open={!!deleteViewId} onOpenChange={(o) => !o && setDeleteViewId(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Eliminar vista</DialogTitle>
            <DialogDescription>
              ¿Eliminar la vista «{viewToDelete?.name ?? ""}»? Esta acción no se puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteViewId(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDeleteView}
              disabled={deleteView.isPending || !viewToDelete}
            >
              {deleteView.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              Eliminar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---- Diálogo de creación/edición ---- */}
      <TicketForm
        open={formOpen}
        onOpenChange={(o) => {
          setFormOpen(o);
          if (!o) setEditing(null);
        }}
        ticket={editing}
      />
    </div>
  );
}

// ==================== Detalle (Sheet con tabs, estilo osTicket) ====================

interface TicketPatchBody {
  status?: string;
  priority?: string;
  assigneeId?: string | null;
  teamId?: string | null;
  departmentId?: string | null;
  helpTopicId?: string | null;
  issueId?: string | null;
}

interface CommentBody {
  body: string;
  isInternal: boolean;
}

interface PresenceResponse {
  others: { sessionId: string; userName: string; lastSeenAt: string }[];
}

function TicketDetail({ ticketId, agentName, onEdit, onNavigate, expanded, onToggleExpand, focusMode, onAdvance, queuePosition, onExitFocus }: {
  ticketId: string;
  agentName: string;
  onEdit: (t: Ticket) => void;
  /** Navega el detalle a otro ticket (p. ej. el destino de una fusión) */
  onNavigate?: (id: string) => void;
  /** (v4.4.4) El detalle ocupa toda la pantalla (Sheet sin tope de ancho) */
  expanded: boolean;
  /** (v4.4.4) Alterna entre el panel lateral y la pantalla completa */
  onToggleExpand: () => void;
  /** (v4.5.0, RF-124b) Modo focus: barra de acciones de cola */
  focusMode?: boolean;
  /** (v4.5.0, RF-124b) Avanza al siguiente ticket de la cola (false = fin) */
  onAdvance?: () => void;
  /** (v4.5.0, RF-124b) Posición en la cola visible: "3 / 12" */
  queuePosition?: string;
  /** (v4.5.0, RF-124b) Sale del modo focus */
  onExitFocus?: () => void;
}) {
  const detail = useDetail<Ticket>(["tickets"], "/api/tickets", ticketId);
  // Sesión actual: la encuesta solo puede responderla el solicitante del ticket
  const { session } = useAuth();
  const [commentBody, setCommentBody] = useState("");
  const [commentInternal, setCommentInternal] = useState(false);
  // v5.0 (RF-182): asistencia de redacción con IA (estado del botón).
  const [aiDrafting, setAiDrafting] = useState(false);
  const [newTask, setNewTask] = useState("");
  const [surveyComment, setSurveyComment] = useState("");

  // ---- (v4.5.0) Productividad del agente — solo para personal TI ----
  // RF-123 módulos ::, RF-121 borradores, RF-122 firma/preferencias, RF-124d traffic cop
  const isStaff = session?.role === "admin" || session?.role === "agente";
  // v5.0 (RF-182): el botón «Borrador IA» solo aparece con la capa activa.
  const aiStatusQ = useQuery({
    queryKey: ["ai-status"],
    queryFn: () => apiGet<{ aiEnabled: boolean }>("/api/ai/status"),
    staleTime: 60_000,
    enabled: isStaff,
  });
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [trafficCopOpen, setTrafficCopOpen] = useState(false);
  const pendingSubmitRef = useRef<(() => void) | null>(null);
  /** La firma se inserta UNA vez por ticket y sesión (RF-122) */
  const signatureInsertedRef = useRef(false);
  /** v5.0 (RF-182): pide un borrador al asistente IA y lo vierte en el compositor. */
  async function generarBorradorIa() {
    if (aiDrafting || !detail.data) return;
    setAiDrafting(true);
    try {
      const r = await fetch("/api/ai/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketId: detail.data.id }),
      });
      const j = (await r.json()) as { draft?: string; citas?: string[]; error?: string };
      if (!r.ok || !j.draft) throw new Error(j.error ?? "El asistente IA no está disponible");
      setCommentBody((prev) => (prev ? `${prev}\n\n${j.draft}` : j.draft!));
      toast.success("Borrador generado", {
        description: j.citas?.length
          ? `Basado en la base de conocimiento: ${j.citas.slice(0, 2).join(" · ")}`
          : "Revísalo y ajústalo antes de enviar.",
      });
      requestAnimationFrame(() => composerRef.current?.focus());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo generar el borrador");
    } finally {
      setAiDrafting(false);
    }
  }

  /** Enfoca el compositor de respuesta (r) — el editor lleva id fijo. */

  // Colaboradores CC (osTicket collaborators) + incidencias + hilo colapsable
  const [collabName, setCollabName] = useState("");
  const [collabEmail, setCollabEmail] = useState("");
  const [issueSel, setIssueSel] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [cannedOpen, setCannedOpen] = useState(false);
  const [cannedSearch, setCannedSearch] = useState("");

  // Identidad local para la detección de colisiones
  const sessionIdRef = useRef(`s-${Math.random().toString(36).slice(2, 10)}`);

  const t = detail.data;
  const assetId = t?.assetId ?? null;
  const requesterId = t?.requesterId ?? null;

  // Agentes y catálogos
  const agentsQ = useList<ListResponse<User>>(["users"], "/api/users", { role: "agente" });
  const teamsQ = useList<ListResponse<Team>>(["teams"], "/api/teams");
  const departmentsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");
  const cannedQ = useList<ListResponse<CannedResponse>>(["canned"], "/api/canned-responses");
  const topicsQ = useList<ListResponse<HelpTopic>>(["help-topics"], "/api/help-topics");

  // Presencia: latido cada 15 s (detección de colisión estilo osTicket)
  const presenceQ = useQuery({
    queryKey: ["presence", ticketId, sessionIdRef.current],
    queryFn: () =>
      apiPost<PresenceResponse>(`/api/tickets/${ticketId}/presence`, {
        sessionId: sessionIdRef.current,
        userName: agentName,
      }),
    refetchInterval: 15_000,
    retry: false,
  });
  const othersViewing = presenceQ.data?.others ?? [];

  // (v4.5.0, RF-120) El contexto del solicitante ahora vive en el Panel 360
  // (/api/tickets/[id]/requester-context: stats + org + activos + tickets);
  // la consulta por requesterId fue reemplazada por el endpoint agregado.

  // Otros tickets del mismo activo
  const relatedQ = useQuery({
    queryKey: ["tickets", "por-activo", assetId],
    queryFn: () => apiGet<ListResponse<Ticket>>(`/api/tickets?assetId=${assetId}`),
    enabled: !!assetId,
  });

  // Colaboradores CC del hilo (osTicket 2.0)
  const collabQ = useCollaborators(ticketId);
  const addCollab = useAddCollaborator(ticketId);
  const removeCollab = useRemoveCollaborator(ticketId);

  // Incidencias abiertas para vincular el ticket (Status Page)
  const openIssuesQ = useOpenIssues();

  // ---- (v4.5.0, RF-120) Contexto 360 del solicitante (solo staff) ----
  const ctxQ = useQuery({
    queryKey: ["requester-context", ticketId],
    queryFn: () => apiGet<RequesterContext>(`/api/tickets/${ticketId}/requester-context`),
    enabled: isStaff,
    staleTime: 30_000,
  });

  // ---- (v4.5.0, RF-123) Módulos de texto aplicables (::keyword) ----
  const modulesQ = useList<ListResponse<TextModule>>(
    ["text-modules", "composer"],
    "/api/text-modules",
    t?.helpTopicId ? { helpTopicId: t.helpTopicId } : undefined
  );
  const modules = isStaff ? (modulesQ.data?.data ?? []).filter((m) => m.active) : [];
  const trigger = useTextModuleTrigger({ modules });

  // ---- (v4.5.0, RF-121) Borradores: autosave personal + compartidos de equipo ----
  const draft = useTicketDraft({
    ticketId: isStaff ? ticketId : null,
    onRestored: (body) => {
      setCommentBody(body);
      toast.info("Borrador restaurado", { description: "Se recuperó tu respuesta sin enviar de una sesión anterior." });
    },
  });

  // ---- (v4.5.0, RF-122) Preferencias: firma del agente ----
  const prefsQ = useQuery({
    queryKey: ["user-prefs"],
    queryFn: () => apiGet<UserPreferences>("/api/users/me/preferences"),
    enabled: isStaff,
    staleTime: 60_000,
  });
  const signature = prefsQ.data?.notifyPrefs?.usarFirma !== false ? (prefsQ.data?.signature ?? "") : "";

  const patchTicket = useUpdate<TicketPatchBody>("/api/tickets", ["tickets"], {
    onSuccessMessage: "Ticket actualizado",
  });
  const addComment = useCreate<CommentBody, TicketComment>(
    `/api/tickets/${ticketId}/comments`,
    ["tickets"],
    {
      onSuccessMessage: "Mensaje enviado",
      onDone: () => {
        setCommentBody("");
        // (v4.5.0, RF-121) Al enviar se limpia el borrador personal del ticket
        if (isStaff) void draft.flushAndClear();
      },
    }
  );
  const addTask = useCreate<{ title: string }>(
    `/api/tickets/${ticketId}/tasks`,
    ["tickets"],
    { onSuccessMessage: "Tarea agregada", onDone: () => setNewTask("") }
  );
  const qc = useQueryClient();
  const patchTask = useUpdate<{ done?: boolean }>(`/api/tickets/${ticketId}/tasks`, ["tickets"], {
    onSuccessMessage: "Tarea actualizada",
  });
  const removeTask = useRemoveTask(`/api/tickets/${ticketId}/tasks`, ["tickets"], "Tarea eliminada");
  const submitSurvey = useCreate<{ rating: number; comment: string | null }>(
    `/api/tickets/${ticketId}/survey`,
    ["tickets"],
    { onSuccessMessage: "¡Gracias por tu retroalimentación!" }
  );

  // Enviar por correo el enlace de la encuesta al solicitante (agente/admin).
  // (v3.0, RF-65) Anti-redundancia: si el solicitante ya respondió, la API
  // devuelve { alreadyResponded, rating } sin enviar correo → aviso informativo.
  const sendSurveyLink = useMutation({
    mutationFn: () =>
      apiPost<{
        ok?: boolean;
        simulated?: boolean;
        message?: string;
        alreadyResponded?: boolean;
        rating?: number;
      }>(`/api/tickets/${ticketId}/survey-link`, {}),
    onSuccess: (data) => {
      if (data.alreadyResponded) {
        // El solicitante ya calificó: no fue un fallo de envío, se informa y
        // se refresca el detalle para que el chip cambie a "Respondida ★ N".
        toast.info(`El solicitante ya respondió esta encuesta (★ ${data.rating ?? "—"})`);
        void qc.invalidateQueries({ queryKey: ["tickets"] });
        return;
      }
      toast.success(data.message);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Copiar el enlace del portal para que el solicitante consulte y califique su ticket
  const copyPortalLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/?portal=1`);
      toast.success("Enlace del portal copiado: pídele al solicitante consultar su ticket y calificar.");
    } catch {
      toast.error("No se pudo copiar el enlace del portal.");
    }
  };

  if (detail.isError) {
    return (
      <div className="p-6">
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar el ticket"
          description={detail.error instanceof Error ? detail.error.message : "Error desconocido"}
          action={
            <Button variant="outline" size="sm" onClick={() => detail.refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      </div>
    );
  }

  if (!t) {
    return (
      <div className="space-y-4 p-6" aria-busy="true">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-3/4" />
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const sla = slaState(t);
  const comments = t.comments ?? [];
  const events = t.events ?? [];
  const tasks = t.tasks ?? [];
  // v4.8: bloques ITSM avanzado que llegan en el JSON del detalle pero la
  // interfaz Ticket aún no declara (timeEntries/approvals/pauses)
  const adv = t as Ticket & TicketAdvancedData;
  const relatedTickets = (relatedQ.data?.data ?? []).filter((rt) => rt.id !== ticketId);
  // ¿La sesión actual es el solicitante del ticket? (único autorizado para responder la encuesta)
  const isRequester = !!session && session.id === t.requesterId;
  const agents = agentsQ.data?.data ?? [];
  const teams = teamsQ.data?.data ?? [];
  const departments = departmentsQ.data?.data ?? [];
  const canned = (cannedQ.data?.data ?? []).filter((c) => c.active);
  const pending = patchTicket.isPending || addComment.isPending;
  const collaborators = collabQ.data?.data ?? [];
  const openIssues = openIssuesQ.data ?? [];
  const filteredCanned = canned.filter((c) =>
    `${c.title} ${c.body}`.toLowerCase().includes(cannedSearch.trim().toLowerCase())
  );
  // Hilo colapsable: mensaje original + comentarios (los de sistema van en fila delgada)
  const threadIds = ["__original__", ...comments.filter((c) => !c.isSystem).map((c) => c.id)];
  const anyExpanded = threadIds.some((id) => !collapsed[id]);
  const toggleCollapse = (id: string) =>
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  const toggleAllCollapse = () => {
    setCollapsed(anyExpanded ? Object.fromEntries(threadIds.map((id) => [id, true])) : {});
  };

  /** Agrega un colaborador CC validando nombre y correo en cliente */
  const submitCollaborator = () => {
    const name = collabName.trim();
    const email = collabEmail.trim().toLowerCase();
    if (name.length < 2) {
      toast.error("El nombre del colaborador debe tener al menos 2 caracteres");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error("Correo electrónico inválido");
      return;
    }
    addCollab.mutate(
      { name, email },
      {
        onSuccess: () => {
          setCollabName("");
          setCollabEmail("");
        },
      }
    );
  };

  const customFields = t.customFields ? parseSpecs(t.customFields) : null;
  const topicFields = t.helpTopic?.formFields ? parseFormFields(t.helpTopic.formFields) : [];
  const tasksDone = tasks.filter((tk) => tk.done).length;

  const submitComment = async (): Promise<boolean> => {
    const body = commentBody.trim();
    if (!body || addComment.isPending) return false;
    // (v4.4.4) El editor enriquecido no impone maxLength: se valida al enviar
    if (commentBody.length > COMMENT_MAX_LENGTH) {
      toast.error(
        `El mensaje supera el límite de ${COMMENT_MAX_LENGTH} caracteres (tiene ${commentBody.length}). Recórtalo antes de enviar.`
      );
      return false;
    }
    // (v4.5.0, RF-124d) Traffic Cop: si el ticket cambió desde lo último que
    // veíamos (otro agente respondió/escaló/fusionó), se advierte ANTES de
    // enviar. Las mutaciones propias siempre se sincronizan en `t`, así que
    // cualquier diferencia es actividad externa. El borrador nunca se pierde.
    if (isStaff && t) {
      try {
        const knownAt = new Date(t.updatedAt).getTime();
        const fresh = await detail.refetch();
        const freshAt = fresh.data ? new Date(fresh.data.updatedAt).getTime() : null;
        if (freshAt !== null && freshAt > knownAt + 500) {
          pendingSubmitRef.current = () => addComment.mutate({ body, isInternal: commentInternal });
          setTrafficCopOpen(true);
          return false;
        }
      } catch {
        // sin datos frescos el envío sigue su curso normal
      }
    }
    addComment.mutate({ body, isInternal: commentInternal });
    return true;
  };

  /** (v4.5.0, RF-121/123) Cambio del compositor: trigger :: + autosave del borrador. */
  const handleComposerChange = (v: string) => {
    setCommentBody(v);
    if (isStaff) {
      trigger.detect(v, composerRef.current?.selectionStart ?? v.length);
      draft.autosave(v);
    }
  };

  /** (v4.5.0, RF-123) Inserta el módulo elegido reemplazando el token ::keyword. */
  const applyModulePick = (m: TextModule) => {
    const res = trigger.pick(m);
    if (res) {
      setCommentBody(res.text);
      if (isStaff) draft.autosave(res.text);
      requestAnimationFrame(() => composerRef.current?.setSelectionRange(res.caret, res.caret));
    }
  };

  /** (v4.5.0, RF-123) Teclado del compositor: el picker consume flechas/Enter/Tab/Escape. */
  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!isStaff || !trigger.state.open) return false;
    const consumed = trigger.onKeyDown(e);
    if (consumed && (e.key === "Enter" || e.key === "Tab")) {
      const filtered = filterModules(modules, trigger.state.filter);
      const m = filtered[trigger.activeIndex];
      if (m) {
        e.preventDefault();
        applyModulePick(m);
      }
    }
    return consumed;
  };

  /** (v4.5.0, RF-122) Al enfocar el compositor se inserta la firma (una vez por ticket). */
  const handleComposerFocus = () => {
    if (!isStaff || !signature || signatureInsertedRef.current) return;
    signatureInsertedRef.current = true;
    setCommentBody((prev) => (prev.trim() ? `${prev}\n\n${signature}` : signature));
  };

  const submitTask = () => {
    const title = newTask.trim();
    if (title.length < 3 || addTask.isPending) return;
    addTask.mutate({ title });
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {/* (v4.5.0, RF-124b) Barra de acciones del modo focus: responder/resolver y siguiente */}
      {focusMode && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-card/95 px-4 py-2.5 backdrop-blur">
          <Badge variant="outline" className="border-emerald-300 bg-emerald-50 font-mono text-xs dark:border-emerald-900 dark:bg-emerald-950">
            <Zap className="mr-1 h-3 w-3" aria-hidden="true" /> <HelpTerm slug="modo-focus">Modo focus</HelpTerm>
          </Badge>
          {queuePosition && (
            <span className="text-xs tabular-nums text-muted-foreground" aria-label="Posición en la cola">
              {queuePosition}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</span>
          <Button
            size="sm"
            className="h-9 px-4"
            disabled={!commentBody.trim() || addComment.isPending}
            onClick={() => void submitComment().then((sent) => { if (sent) onAdvance?.(); })}
          >
            <Send className="h-4 w-4" aria-hidden="true" /> Enviar y siguiente
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-9 px-4"
            disabled={patchTicket.isPending}
            onClick={() => {
              patchTicket.mutate({ id: ticketId, status: "resuelto" });
              onAdvance?.();
            }}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Resolver y siguiente
          </Button>
          {onExitFocus && (
            <Button size="sm" variant="ghost" className="h-9" onClick={onExitFocus} title="Salir del modo focus (f)">
              <X className="h-4 w-4" aria-hidden="true" /> Salir
            </Button>
          )}
        </div>
      )}
      <SheetHeader className="border-b pb-4">
        <div className="flex flex-wrap items-center gap-1.5 pr-8">
          <Badge variant="outline" className="font-mono text-xs">{t.code}</Badge>
          <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
          <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
          <Badge variant="outline" className={sourceBadge[t.source] ?? sourceBadge.agente}>
            {t.source === "email" ? <Mail className="mr-1 h-3 w-3" aria-hidden="true" /> : null}
            {lbl(TICKET_SOURCES, t.source)}
          </Badge>
          {t.escalated && (
            <Badge variant="outline" className="bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950 dark:text-fuchsia-300 dark:border-fuchsia-900">
              <ArrowUpRight className="mr-1 h-3 w-3" aria-hidden="true" /> Escalado
            </Badge>
          )}
          {/* (v4.4.4) Controles de vista: abrir en nueva pestaña + pantalla completa */}
          <span className="ml-auto flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
              onClick={() =>
                window.open("/?ticket=" + encodeURIComponent(t.code), "_blank", "noopener")
              }
              aria-label="Abrir el ticket en una nueva pestaña"
              title="Abrir el ticket en una nueva pestaña"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
              onClick={onToggleExpand}
              aria-label={expanded ? "Volver al panel" : "Ver a pantalla completa"}
              aria-pressed={expanded}
              title={expanded ? "Volver al panel" : "Ver a pantalla completa"}
            >
              {expanded ? (
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
          </span>
        </div>
        <h2 className="pr-8 text-base font-semibold text-foreground sm:text-lg">{t.title}</h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>
            Creado el {fmtDateTime(t.createdAt)}
            {t.createdBy && t.createdBy.name !== (t.requester?.name ?? t.requesterName) ? (
              <> por <strong className="font-medium text-foreground">{t.createdBy.name}</strong></>
            ) : t.requester ? (
              <> por {t.requester.name}</>
            ) : null}
          </span>
          {t.creationType && t.creationType !== "usuario" && (
            <Badge variant="outline" className={`${creationTypeBadge[t.creationType] ?? ""} text-[10px]`}>
              {lbl(TICKET_CREATION_TYPES, t.creationType)}
            </Badge>
          )}
          {t.helpTopic ? <span>· Tema: {t.helpTopic.name}</span> : null}
          {t.helpTopic?.slaPlan ? <span>· SLA {t.helpTopic.slaPlan.graceHours} h</span> : null}
        </div>
        {/* ---- Solicitante vs Creado por (RF-118.5) ---- */}
        {t.createdBy && t.createdBy.name !== (t.requester?.name ?? t.requesterName) && (
          <p className="text-xs text-muted-foreground">
            Solicitante: <strong className="font-medium text-foreground">{t.requester?.name ?? t.requesterName ?? "—"}</strong>
            {t.requesterEmail && !t.requester ? ` (${t.requesterEmail})` : t.requester?.email ? ` (${t.requester.email})` : ""}
            {t.createdById !== t.requesterId ? ` · Registrado por ${t.createdBy.name}` : ""}
          </p>
        )}
      </SheetHeader>

      <div className="flex-1 space-y-4 p-4 pb-6">
        {/* ---- Aviso de colisión (otro agente viendo este ticket) ---- */}
        {othersViewing.length > 0 && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>Posible colisión:</strong>{" "}
              {othersViewing.map((o) => o.userName).join(", ")}{" "}
              {othersViewing.length === 1 ? "también está viendo" : "también están viendo"} este
              ticket. Coordina antes de responder para no duplicar trabajo.
            </span>
          </div>
        )}

        {/* ---- Fusión: este ticket fue incorporado a otro ---- */}
        {t.mergedInto && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <ArrowRightLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              Fusionado con <strong className="font-mono">{t.mergedInto.code}</strong>: este
              ticket se cerró al incorporar su contenido al destino.
            </span>
            {onNavigate && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 border-amber-300 bg-transparent text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-900/40"
                onClick={() => t.mergedInto && onNavigate(t.mergedInto.id)}
              >
                Ver
              </Button>
            )}
          </div>
        )}
        {t.mergedChildren && t.mergedChildren.length > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t.mergedChildren.length} ticket{t.mergedChildren.length === 1 ? "" : "s"} fusionado
            {t.mergedChildren.length === 1 ? "" : "s"} en este ticket
            ({t.mergedChildren.map((m) => m.code).join(", ")}).
          </p>
        )}

        {/* ---- Incidencia vinculada (osTicket 2.0 Status Page) ---- */}
        {t.issue ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-nx-accent/25 bg-nx-accent/5 p-2.5 text-sm">
            <Siren className="h-4 w-4 shrink-0 text-nx-accent" aria-hidden="true" />
            <span className="shrink-0 font-medium">Incidencia</span>
            <Badge variant="outline" className="font-mono text-xs">{t.issue.code}</Badge>
            <span className="min-w-0 flex-1 truncate" title={t.issue.title}>{t.issue.title}</span>
            <StatusBadge dict={ISSUE_STATUSES} value={t.issue.status} colorMap={issueStatusBadge} />
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              onClick={() => patchTicket.mutate({ id: ticketId, issueId: null })}
              disabled={patchTicket.isPending}
              aria-label="Desvincular el ticket de la incidencia"
              title="Desvincular incidencia"
            >
              <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
            <Siren className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="shrink-0 text-sm text-muted-foreground">Incidencia:</span>
            <Select value={issueSel} onValueChange={setIssueSel}>
              <SelectTrigger
                className="h-8 min-w-0 flex-1 bg-card text-xs sm:max-w-xs"
                aria-label="Incidencia abierta a vincular"
              >
                <SelectValue placeholder="Vincular a una incidencia abierta…" />
              </SelectTrigger>
              <SelectContent>
                {openIssues.length === 0 ? (
                  <div className="p-2 text-xs text-muted-foreground">No hay incidencias abiertas</div>
                ) : (
                  openIssues.map((i) => (
                    <SelectItem key={i.id} value={i.id}>
                      {i.code} · {i.title}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={!issueSel || patchTicket.isPending}
              onClick={() =>
                patchTicket.mutate(
                  { id: ticketId, issueId: issueSel },
                  { onSuccess: () => setIssueSel("") }
                )
              }
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Vincular
            </Button>
          </div>
        )}

        {/* ---- Ficha de datos ---- */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border p-3 sm:grid-cols-4">
          <InfoItem label="Solicitante">
            {t.requester ? (
              <span title={t.requester.email ?? ""}>
                {t.requester.name}
                {t.requester.position ? ` · ${t.requester.position}` : ""}
              </span>
            ) : "—"}
          </InfoItem>
          <InfoItem label="Asignado a">{t.assignee?.name ?? "—"}</InfoItem>
          <InfoItem label="Equipo">
            {t.team ? `${t.team.name}${t.team.members ? ` (${t.team.members.length})` : ""}` : "—"}
          </InfoItem>
          <InfoItem label="Departamento">{t.department?.name ?? "—"}</InfoItem>
          <InfoItem label="Sede">{t.site?.name ?? "—"}</InfoItem>
          <InfoItem label="Tema de ayuda">{t.helpTopic?.name ?? "—"}</InfoItem>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Vence (SLA)</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm font-medium">
              <span>{fmtDateTime(t.slaDueAt)}</span>
              {sla === "vencido" && <Badge variant="outline" className={SLA_BADGE.vencido}>Vencido</Badge>}
              {sla === "por_vencer" && <Badge variant="outline" className={SLA_BADGE.por_vencer}>Por vencer</Badge>}
              {/* (v4.8, RF-165) chip de pausa activa: el vencimiento está congelado */}
              {t.pausaActiva && (
                <Badge
                  variant="outline"
                  className="gap-1 border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                >
                  <PauseCircle className="h-3 w-3" aria-hidden="true" /> SLA en pausa
                </Badge>
              )}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Primera respuesta</dt>
            <dd className="mt-0.5 truncate text-sm font-medium">{fmtDateTime(t.firstResponseAt)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Resolución</dt>
            <dd className="mt-0.5 truncate text-sm font-medium">{fmtDateTime(t.resolvedAt)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Último mensaje</dt>
            <dd className="mt-0.5 truncate text-sm font-medium">{fmtDateTime(t.lastMessageAt ?? t.createdAt)}</dd>
          </div>
          {customFields && Object.keys(customFields).length > 0 && (
            <div className="col-span-2 min-w-0 rounded-md bg-muted/50 p-2 sm:col-span-4">
              <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Datos adicionales</dt>
              <dd className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
                {Object.entries(customFields).map(([k, v]) => (
                  <p key={k} className="truncate">
                    <span className="text-muted-foreground">
                      {topicFields.find((f) => f.key === k)?.label ?? k}:
                    </span>{" "}
                    <span className="font-medium">{v || "—"}</span>
                  </p>
                ))}
              </dd>
            </div>
          )}
          <div className="col-span-2 min-w-0">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Activo vinculado
            </dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
              {t.asset ? (
                <>
                  <span className="font-mono text-xs font-medium">{t.asset.code}</span>
                  <StatusBadge dict={ASSET_STATUS} value={t.asset.status} colorMap={assetStatusBadge} />
                  <span className="truncate text-xs text-muted-foreground">
                    {lbl(ASSET_TYPES, t.asset.type)}
                    {t.asset.assignedTo ? ` · ${t.asset.assignedTo.name}` : ""}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </dd>
          </div>
        </dl>

        {/* ---- Encuesta de satisfacción ---- */}
        {(t.status === "resuelto" || t.status === "cerrado") && (
          <div className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <Star className="h-4 w-4 text-yellow-500" aria-hidden="true" />
                Encuesta de satisfacción
              </p>
              {/* (v3.0, RF-65) Chip de estado anti-redundancia */}
              {t.satisfactionRating ? (
                <Badge className="gap-1 border-nx-success/30 bg-nx-success/10 text-nx-success hover:bg-nx-success/10">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Respondida ★ {t.satisfactionRating}
                </Badge>
              ) : (
                <Badge className="gap-1 border-nx-warning/40 bg-nx-warning/10 text-nx-warning hover:bg-nx-warning/10">
                  <CircleDashed className="h-3 w-3" aria-hidden="true" />
                  Pendiente
                </Badge>
              )}
            </div>
            {!isRequester && !t.satisfactionRating && (
              <Badge variant="secondary" className="mt-1.5 text-xs">
                Solo solicitante
              </Badge>
            )}
            {t.satisfactionRating ? (
              <div className="mt-2">
                <p className="text-xs text-muted-foreground">
                  Respondida el {fmtDate(t.satisfactionAt)}
                </p>
                <p className="flex items-center gap-1" aria-label={`Calificación: ${t.satisfactionRating} de 5`}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Star
                      key={i}
                      className={cn(
                        "h-5 w-5",
                        i <= (t.satisfactionRating ?? 0)
                          ? "fill-yellow-400 text-yellow-500"
                          : "text-muted-foreground/40"
                      )}
                      aria-hidden="true"
                    />
                  ))}
                  <span className="ml-1 text-sm font-bold">{t.satisfactionRating}/5</span>
                </p>
                {t.satisfactionComment && (
                  <p className="mt-1.5 rounded-md bg-muted/50 p-2 text-sm italic">“{t.satisfactionComment}”</p>
                )}
              </div>
            ) : !isRequester ? (
              <div className="mt-2 space-y-2">
                <p className="text-sm text-muted-foreground">
                  Solo el solicitante puede responder la encuesta.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => sendSurveyLink.mutate()}
                    disabled={sendSurveyLink.isPending}
                  >
                    {sendSurveyLink.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    Enviar por correo
                  </Button>
                  <Button variant="outline" size="sm" onClick={copyPortalLink}>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    Copiar enlace del portal
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="flex items-center gap-1" role="group" aria-label="Calificar atención">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <Button
                      key={i}
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9"
                      disabled={submitSurvey.isPending}
                      onClick={() =>
                        submitSurvey.mutate({ rating: i, comment: surveyComment.trim() || null })
                      }
                      aria-label={`Calificar con ${i} de 5`}
                    >
                      <Star className="h-5 w-5 text-yellow-500 hover:fill-yellow-400" aria-hidden="true" />
                    </Button>
                  ))}
                </div>
                <Input
                  value={surveyComment}
                  onChange={(e) => setSurveyComment(e.target.value)}
                  placeholder="Comentario (opcional)"
                  maxLength={1000}
                  className="flex-1"
                  aria-label="Comentario de la encuesta"
                />
              </div>
            )}
          </div>
        )}

        {/* ---- Tabs ---- */}
        <Tabs defaultValue="conversacion">
          <TabsList className="grid w-full grid-cols-3 sm:grid-cols-4 lg:grid-cols-7">
            <TabsTrigger value="conversacion" className="text-xs sm:text-sm">Hilo</TabsTrigger>
            <TabsTrigger value="tareas" className="text-xs sm:text-sm">
              Tareas{tasks.length > 0 ? ` (${tasksDone}/${tasks.length})` : ""}
            </TabsTrigger>
            <TabsTrigger value="solicitante" className="text-xs sm:text-sm">Solicitante</TabsTrigger>
            <TabsTrigger value="historial" className="text-xs sm:text-sm">Historial</TabsTrigger>
            <TabsTrigger value="activo" className="text-xs sm:text-sm">Activo</TabsTrigger>
            <TabsTrigger value="acciones" className="text-xs sm:text-sm">Acciones</TabsTrigger>
            {/* (v4.8) bloque ITSM avanzado: tiempo, aprobaciones, pausas y jerarquía */}
            <TabsTrigger value="avanzado" className="text-xs sm:text-sm">Avanzado</TabsTrigger>
          </TabsList>

          {/* --- Tab: Hilo conversacional --- */}
          <TabsContent value="conversacion" className="mt-3 space-y-3">
            <div className="flex items-center justify-end">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={toggleAllCollapse}
                aria-label={anyExpanded ? "Colapsar todos los mensajes del hilo" : "Expandir todos los mensajes del hilo"}
              >
                {anyExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {anyExpanded ? "Colapsar todo" : "Expandir todo"}
              </Button>
            </div>
            <div className={SCROLLABLE}>
              {/* Mensaje original del solicitante */}
              <div className="flex gap-2.5">
                <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-background">
                  <MessageSquare className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1 rounded-lg border bg-muted/30 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-sm font-medium">{t.requester?.name ?? "Solicitante"}</span>
                    <span className="flex items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">
                        {fmtDateTime(t.createdAt)} · Mensaje original
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleCollapse("__original__")}
                        aria-expanded={!collapsed["__original__"]}
                        aria-label={
                          collapsed["__original__"]
                            ? "Expandir el mensaje original"
                            : "Colapsar el mensaje original"
                        }
                        className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {collapsed["__original__"] ? (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </span>
                  </div>
                  {!collapsed["__original__"] && t.description && (
                    <TicketMarkdown className="mt-1.5">{t.description}</TicketMarkdown>
                  )}
                  {!collapsed["__original__"] && (
                    <AttachmentChips files={(t.attachments ?? []).filter((a) => !a.commentId)} />
                  )}
                </div>
              </div>

              {comments.map((c) => {
                // Eventos automáticos: fila delgada de línea de tiempo (no colapsable)
                if (c.isSystem) {
                  return (
                    <div key={c.id} className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                      <Bot className="h-3.5 w-3.5 shrink-0 text-fuchsia-600 dark:text-fuchsia-400" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate" title={c.body}>{c.body}</span>
                      <span className="shrink-0">{fmtDateTime(c.createdAt)}</span>
                    </div>
                  );
                }
                const isCollapsed = !!collapsed[c.id];
                return (
                  <div key={c.id} className="mt-3 flex gap-2.5">
                    <span
                      className={cn(
                        "mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-background",
                        c.isInternal && "border-amber-300 dark:border-amber-800"
                      )}
                    >
                      {c.isInternal ? (
                        <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      ) : (
                        <MessageSquare className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                      )}
                    </span>
                    <div
                      className={cn(
                        "min-w-0 flex-1 rounded-lg border p-3",
                        c.isInternal && "border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/20"
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <span className="text-sm font-medium">{c.author?.name ?? "Sistema"}</span>
                        <span className="flex items-center gap-2">
                          {c.isInternal && (
                            <Badge variant="outline" className={INTERNAL_BADGE}>Nota interna</Badge>
                          )}
                          <span className="text-xs text-muted-foreground">{fmtDateTime(c.createdAt)}</span>
                          <button
                            type="button"
                            onClick={() => toggleCollapse(c.id)}
                            aria-expanded={!isCollapsed}
                            aria-label={
                              isCollapsed
                                ? `Expandir el mensaje de ${c.author?.name ?? "sistema"}`
                                : `Colapsar el mensaje de ${c.author?.name ?? "sistema"}`
                            }
                            className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </span>
                      </div>
                      {!isCollapsed && (
                        <>
                          <TicketMarkdown className="mt-1.5">{c.body}</TicketMarkdown>
                          <AttachmentChips files={c.attachments ?? []} />
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ---- Colaboradores CC (osTicket 2.0) ---- */}
            <section aria-labelledby="colaboradores-cc" className="rounded-lg border p-3">
              <h4 id="colaboradores-cc" className="flex items-center gap-1.5 text-sm font-semibold">
                <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Colaboradores (CC)
                {collaborators.length > 0 && (
                  <span className="text-xs font-normal text-muted-foreground">
                    ({collaborators.length})
                  </span>
                )}
              </h4>
              {collabQ.isLoading ? (
                <div className="mt-2 flex flex-wrap gap-2" aria-busy="true">
                  <Skeleton className="h-8 w-40 rounded-full" />
                  <Skeleton className="h-8 w-36 rounded-full" />
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  {collaborators.map((c) => (
                    <span
                      key={c.id}
                      className="flex items-center gap-2 rounded-full border bg-muted/40 py-1 pl-1 pr-1.5"
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-bold text-primary"
                        aria-hidden="true"
                      >
                        {initials(c.name)}
                      </span>
                      <span className="min-w-0" title={`${c.name} <${c.email}>`}>
                        <span className="block text-xs font-medium leading-tight">{c.name}</span>
                        <span className="block text-[11px] leading-tight text-muted-foreground">{c.email}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeCollab.mutate(c.email)}
                        disabled={removeCollab.isPending}
                        aria-label={`Quitar a ${c.name} de los colaboradores`}
                        className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                  {collaborators.length === 0 && (
                    <p className="w-full text-xs text-muted-foreground">
                      Sin colaboradores. Agrega personas en CC para mantenerlas al tanto del hilo.
                    </p>
                  )}
                </div>
              )}
              <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                <Input
                  value={collabName}
                  onChange={(e) => setCollabName(e.target.value)}
                  placeholder="Nombre"
                  maxLength={120}
                  className="h-8 flex-1 sm:max-w-[180px]"
                  aria-label="Nombre del nuevo colaborador"
                />
                <Input
                  value={collabEmail}
                  onChange={(e) => setCollabEmail(e.target.value)}
                  placeholder="correo@empresa.com"
                  maxLength={160}
                  className="h-8 flex-1"
                  aria-label="Correo del nuevo colaborador"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      submitCollaborator();
                    }
                  }}
                />
                <Button
                  size="sm"
                  className="h-8"
                  onClick={submitCollaborator}
                  disabled={addCollab.isPending}
                >
                  {addCollab.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                  )}
                  Agregar
                </Button>
              </div>
            </section>

            {/* ---- Caja de respuesta ---- */}
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Tipo de respuesta"
                  className="inline-flex rounded-lg border bg-muted/50 p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={!commentInternal}
                    onClick={() => setCommentInternal(false)}
                    className={cn(
                      "flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                      !commentInternal
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Send className="h-3 w-3" aria-hidden="true" /> Respuesta
                  </button>
                  <button
                    type="button"
                    aria-pressed={commentInternal}
                    onClick={() => setCommentInternal(true)}
                    className={cn(
                      "flex items-center gap-1 rounded-md px-3 py-1 text-xs font-medium transition-colors",
                      commentInternal
                        ? "bg-amber-100 text-amber-800 shadow-sm dark:bg-amber-950 dark:text-amber-300"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <ShieldAlert className="h-3 w-3" aria-hidden="true" /> Nota interna
                  </button>
                </div>
                {aiStatusQ.data?.aiEnabled && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8"
                    disabled={aiDrafting || !detail.data}
                    onClick={() => void generarBorradorIa()}
                    aria-label="Generar un borrador de respuesta con inteligencia artificial"
                    title="Genera un borrador con el contexto del ticket y la base de conocimiento — edítalo antes de enviar"
                  >
                    {aiDrafting ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                    )}
                    <span className="hidden sm:inline">{aiDrafting ? "Generando…" : "Borrador IA"}</span>
                  </Button>
                )}
                <Popover open={cannedOpen} onOpenChange={setCannedOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8"
                      disabled={canned.length === 0}
                      aria-label="Insertar una respuesta guardada"
                    >
                      <BookMarked className="h-4 w-4" aria-hidden="true" />
                      <span className="hidden sm:inline">Respuestas guardadas</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-80 p-0">
                    <div className="border-b p-2">
                      <Input
                        value={cannedSearch}
                        onChange={(e) => setCannedSearch(e.target.value)}
                        placeholder="Buscar respuesta guardada…"
                        className="h-8 text-xs"
                        aria-label="Buscar respuesta guardada"
                      />
                    </div>
                    <div className={cn("p-1", SCROLLABLE)}>
                      {filteredCanned.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => {
                            setCommentBody((prev) => (prev ? `${prev}\n\n${c.body}` : c.body));
                            setCannedOpen(false);
                            setCannedSearch("");
                          }}
                          className="w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
                        >
                          <span className="block text-xs font-medium">{c.title}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {c.body.replace(/\s+/g, " ")}
                          </span>
                        </button>
                      ))}
                      {filteredCanned.length === 0 && (
                        <p className="p-3 text-center text-xs text-muted-foreground">Sin resultados</p>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
              {/* (v4.4.4) Editor enriquecido: barra de herramientas Markdown, imágenes
                  por URL o subidas reales (/api/uploads) y vista previa integrada.
                  (v4.5.0) RF-121 autosave de borrador · RF-122 firma al enfocar ·
                  RF-123 picker de módulos :: · RF-124d traffic cop al enviar. */}
              <div className="relative">
                {isStaff && trigger.state.open && (
                  <div className="absolute bottom-full left-0 z-40 mb-1">
                    <TextModuleMenu
                      modules={modules}
                      filter={trigger.state.filter}
                      activeIndex={trigger.activeIndex}
                      onPick={applyModulePick}
                      onHover={trigger.setActive}
                    />
                  </div>
                )}
                <MarkdownEditor
                  id="nuevo-comentario"
                  value={commentBody}
                  onChange={handleComposerChange}
                  onRawKeyDown={handleComposerKeyDown}
                  onFocus={handleComposerFocus}
                  onModEnter={() => void submitComment()}
                  placeholder={
                    commentInternal
                      ? "Escribe una nota interna para el equipo TI… (\"::\" inserta módulos de texto)"
                      : "Escribe una respuesta para el solicitante… (\"::\" inserta módulos de texto)"
                  }
                  minHeight={140}
                  textareaRef={composerRef}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="text-[11px] text-muted-foreground">
                    Ctrl+Enter para enviar
                    {commentInternal ? " · La nota interna no llega al solicitante" : ""}
                  </p>
                  {isStaff && draft.savedAt && (
                    <span
                      className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
                      title="Borrador personal guardado automáticamente: se restaura si recargas o cambias de equipo"
                    >
                      <FileText className="h-3 w-3" aria-hidden="true" />
                      <HelpTerm slug="borradores-compartidos">Borrador guardado</HelpTerm> {draft.savedAt.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {isStaff && (
                    <>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8"
                            disabled={draft.sharedDrafts.length === 0}
                            title="Borradores compartidos por el equipo para este ticket"
                          >
                            <Users className="h-4 w-4" aria-hidden="true" />
                            <span className="hidden sm:inline">Equipo ({draft.sharedDrafts.length})</span>
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-80 p-0">
                          <div className="border-b px-3 py-2 text-xs font-semibold">
                            Borradores del equipo
                          </div>
                          <div className={cn("p-1", SCROLLABLE)}>
                            {draft.sharedDrafts.map((d) => (
                              <button
                                key={d.id}
                                type="button"
                                onClick={() => {
                                  setCommentBody((prev) => (prev.trim() ? `${prev}\n\n${d.body}` : d.body));
                                }}
                                className="w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
                              >
                                <span className="block text-[11px] font-medium">
                                  {d.updatedByName ?? "Equipo"}
                                  <span className="font-normal text-muted-foreground">
                                    {" "}· {fmtDate(d.updatedAt)}
                                  </span>
                                </span>
                                <span className="block truncate text-[11px] text-muted-foreground">
                                  {d.body.replace(/\s+/g, " ")}
                                </span>
                              </button>
                            ))}
                          </div>
                        </PopoverContent>
                      </Popover>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8"
                        disabled={!commentBody.trim() || draft.savingShared}
                        title="Guardar este borrador como compartido para el equipo asignado"
                        onClick={() => {
                          if (!t.teamId) {
                            toast.error("Asigna un equipo al ticket para compartir borradores.");
                            return;
                          }
                          void draft.saveShared(commentBody, t.teamId);
                        }}
                      >
                        <Share2 className="h-4 w-4" aria-hidden="true" />
                        <span className="hidden sm:inline">Compartir</span>
                      </Button>
                    </>
                  )}
                  <Button size="sm" onClick={() => void submitComment()} disabled={!commentBody.trim() || addComment.isPending}>
                    {addComment.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                    {commentInternal ? "Guardar nota" : "Enviar"}
                  </Button>
                </div>
              </div>
            </div>
          </TabsContent>

          {/* --- Tab: Tareas (checklist interno) --- */}
          <TabsContent value="tareas" className="mt-3 space-y-3">
            {tasks.length > 0 && (
              <div className="rounded-lg border p-3">
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="font-medium">Progreso</span>
                  <span className="tabular-nums text-muted-foreground">
                    {tasksDone}/{tasks.length} completadas
                  </span>
                </div>
                <Progress value={(tasksDone / tasks.length) * 100} aria-label="Progreso de tareas" />
              </div>
            )}
            {tasks.length === 0 ? (
              <EmptyState
                icon={<ListChecks className="h-6 w-6" aria-hidden="true" />}
                title="Sin tareas"
                description="Agrega los pasos a seguir para resolver este ticket. El cierre queda bloqueado con tareas pendientes."
              />
            ) : (
              <ul className="space-y-1.5">
                {tasks.map((tk: TicketTask) => (
                  <li key={tk.id} className="flex items-center gap-2.5 rounded-lg border p-2.5">
                    <Checkbox
                      id={`task-${tk.id}`}
                      checked={tk.done}
                      onCheckedChange={(v) => patchTask.mutate({ id: tk.id, done: v === true })}
                      disabled={patchTask.isPending}
                      aria-label={`Marcar tarea: ${tk.title}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-sm font-medium", tk.done && "text-muted-foreground line-through")}>
                        {tk.title}
                      </p>
                      {tk.dueAt && (
                        <p className="text-xs text-muted-foreground">Vence: {fmtDate(tk.dueAt)}</p>
                      )}
                    </div>
                    {tk.doneAt && (
                      <Badge variant="outline" className="hidden bg-emerald-50 text-emerald-700 sm:inline-flex dark:bg-emerald-950 dark:text-emerald-300">
                        <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" /> {fmtDate(tk.doneAt)}
                      </Badge>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => removeTask.mutate(tk.id)}
                      disabled={removeTask.isPending}
                      aria-label={`Eliminar tarea: ${tk.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitTask();
                  }
                }}
                placeholder="Nueva tarea (ej. Revisar cableado del switch)…"
                maxLength={200}
                aria-label="Nueva tarea del ticket"
              />
              <Button size="sm" onClick={submitTask} disabled={newTask.trim().length < 3 || addTask.isPending}>
                {addTask.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                Agregar
              </Button>
            </div>
          </TabsContent>

          {/* --- Tab: Solicitante → (v4.5.0, RF-120) Panel de contexto 360 --- */}
          <TabsContent value="solicitante" className="mt-3">
            {isStaff ? (
              <Panel360
                data={ctxQ.data}
                isLoading={ctxQ.isLoading}
                onNavigateToTicket={(code) => {
                  const target = ctxQ.data?.tickets.find((rt) => rt.code === code);
                  if (target) onNavigate?.(target.id);
                }}
                onNavigateToAssets={() => onEdit(t)}
              />
            ) : (
              <div className="rounded-lg border p-4">
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                  <InfoItem label="Nombre">{t.requester?.name ?? t.requesterName ?? "—"}</InfoItem>
                  <InfoItem label="Correo">{t.requester?.email ?? t.requesterEmail ?? "—"}</InfoItem>
                  <InfoItem label="Puesto">{t.requester?.position ?? "—"}</InfoItem>
                  <InfoItem label="Teléfono">{t.requester?.phone ?? "—"}</InfoItem>
                </dl>
              </div>
            )}
          </TabsContent>

          {/* --- Tab: Historial --- */}
          <TabsContent value="historial" className="mt-3">
            {events.length === 0 ? (
              <EmptyState
                icon={<TicketPlus className="h-6 w-6" aria-hidden="true" />}
                title="Sin eventos"
                description="El historial se construye con los cambios del ticket."
              />
            ) : (
              <div className={SCROLLABLE}>
                <ol className="space-y-4">
                  {events.map((ev, i) => {
                    const meta = EVENT_META[ev.type] ?? {
                      icon: TicketPlus,
                      className: "text-muted-foreground",
                    };
                    return (
                      <li key={ev.id} className="relative pl-11">
                        {i < events.length - 1 && (
                          <span
                            className="absolute top-9 -bottom-4 left-[15px] w-px bg-border"
                            aria-hidden="true"
                          />
                        )}
                        <span className="absolute left-0 top-1 flex h-8 w-8 items-center justify-center rounded-full border bg-background">
                          <meta.icon className={cn("h-4 w-4", meta.className)} aria-hidden="true" />
                        </span>
                        <p className={cn("text-sm font-medium", ev.type === "comentario" && "line-clamp-2")}>
                          {eventText(ev)}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {lbl(TICKET_EVENT_TYPES, ev.type)} · {ev.byUser?.name ?? "Sistema"} · {fmtDateTime(ev.createdAt)}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </TabsContent>

          {/* --- Tab: Activo vinculado --- */}
          <TabsContent value="activo" className="mt-3">
            {!t.asset ? (
              <EmptyState
                icon={<Unlink className="h-6 w-6" aria-hidden="true" />}
                title="Sin activo vinculado"
                description="Este ticket no está asociado a ningún activo del inventario."
              />
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold">{t.asset.code}</span>
                    <StatusBadge dict={ASSET_STATUS} value={t.asset.status} colorMap={assetStatusBadge} />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                    <InfoItem label="Tipo">{lbl(ASSET_TYPES, t.asset.type)}</InfoItem>
                    <InfoItem label="Marca / Modelo">
                      {[t.asset.brand, t.asset.model].filter(Boolean).join(" ") || "—"}
                    </InfoItem>
                    <InfoItem label="Serie">{t.asset.serialNumber ?? "—"}</InfoItem>
                    <InfoItem label="Asignado a">{t.asset.assignedTo?.name ?? "—"}</InfoItem>
                    <InfoItem label="Sede">{t.asset.site?.name ?? "—"}</InfoItem>
                    <InfoItem label="Ubicación">{t.asset.location ?? "—"}</InfoItem>
                    <InfoItem label="Garantía">{fmtDate(t.asset.warrantyUntil)}</InfoItem>
                  </dl>
                </div>
                <section aria-labelledby="otros-tickets-activo">
                  <h4 id="otros-tickets-activo" className="mb-2 text-sm font-semibold">
                    Otros tickets del activo
                  </h4>
                  {relatedQ.isLoading ? (
                    <div className="space-y-2" aria-busy="true">
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                    </div>
                  ) : relatedTickets.length === 0 ? (
                    <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                      No hay otros tickets registrados para este activo.
                    </p>
                  ) : (
                    <ul className={cn("divide-y rounded-lg border", SCROLLABLE, "max-h-64")}>
                      {relatedTickets.map((rt) => (
                        <li key={rt.id} className="flex items-center justify-between gap-2 p-2.5">
                          <div className="min-w-0">
                            <span className="font-mono text-xs font-medium">{rt.code}</span>
                            <p className="truncate text-sm" title={rt.title}>{rt.title}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <StatusBadge dict={TICKET_STATUS} value={rt.status} colorMap={ticketStatusBadge} />
                            <span className="whitespace-nowrap text-xs text-muted-foreground">
                              {fmtDate(rt.createdAt)}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}
          </TabsContent>

          {/* --- Tab: Acciones (gestión del ticket) --- */}
          <TabsContent value="acciones" className="mt-3 space-y-4">
            {pending && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Aplicando cambios…
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="grid gap-2">
                <Label htmlFor="acc-status">Estado</Label>
                <Select
                  value={t.status}
                  onValueChange={(v) => patchTicket.mutate({ id: ticketId, status: v })}
                  disabled={patchTicket.isPending}
                >
                  <SelectTrigger id="acc-status" className="w-full">
                    <SelectValue placeholder="Estado" />
                  </SelectTrigger>
                  <SelectContent>
                    {ticketStatusOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="acc-priority">Prioridad</Label>
                <Select
                  value={t.priority}
                  onValueChange={(v) => patchTicket.mutate({ id: ticketId, priority: v })}
                  disabled={patchTicket.isPending}
                >
                  <SelectTrigger id="acc-priority" className="w-full">
                    <SelectValue placeholder="Prioridad" />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(PRIORITIES).map(([value, l]) => (
                      <SelectItem key={value} value={value}>
                        {l} · SLA {SLA_HOURS[value]}h
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="acc-assignee">Asignado a</Label>
                <Select
                  value={t.assigneeId ?? NONE}
                  onValueChange={(v) =>
                    patchTicket.mutate({ id: ticketId, assigneeId: v === NONE ? null : v })
                  }
                  disabled={patchTicket.isPending}
                >
                  <SelectTrigger id="acc-assignee" className="w-full">
                    <SelectValue placeholder="Sin asignar" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin asignar</SelectItem>
                    {agents.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="acc-team">Equipo</Label>
                <Select
                  value={t.teamId ?? NONE}
                  onValueChange={(v) =>
                    patchTicket.mutate({ id: ticketId, teamId: v === NONE ? null : v })
                  }
                  disabled={patchTicket.isPending}
                >
                  <SelectTrigger id="acc-team" className="w-full">
                    <SelectValue placeholder="Sin equipo" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin equipo</SelectItem>
                    {teams.filter((tm) => tm.active).map((tm) => (
                      <SelectItem key={tm.id} value={tm.id}>
                        {tm.name}
                        {tm._count?.tickets !== undefined ? ` · ${tm._count.tickets} tickets` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="acc-department">Transferir a departamento</Label>
                <Select
                  value={t.departmentId ?? NONE}
                  onValueChange={(v) =>
                    patchTicket.mutate({ id: ticketId, departmentId: v === NONE ? null : v })
                  }
                  disabled={patchTicket.isPending}
                >
                  <SelectTrigger id="acc-department" className="w-full">
                    <SelectValue placeholder="Sin departamento" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin departamento</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="acc-topic">Tema de ayuda</Label>
                <Select
                  value={t.helpTopicId ?? NONE}
                  onValueChange={(v) =>
                    patchTicket.mutate({ id: ticketId, helpTopicId: v === NONE ? null : v })
                  }
                  disabled={patchTicket.isPending}
                >
                  <SelectTrigger id="acc-topic" className="w-full">
                    <SelectValue placeholder="Sin tema" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Sin tema</SelectItem>
                    {topicsQ.data?.data?.filter((tp) => tp.active).map((tp) => (
                      <SelectItem key={tp.id} value={tp.id}>{tp.name}</SelectItem>
                    )) ?? []}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              Flujo sugerido: Abierto → En progreso → Resuelto → Cerrado. El cierre se bloquea si
              hay tareas pendientes. Los tickets vencidos se escalan automáticamente y toda acción
              queda registrada en el historial.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => onEdit(t)}>
                <Pencil className="h-4 w-4" aria-hidden="true" /> Editar ticket
              </Button>
              {t.status !== "cerrado" && t.status !== "resuelto" && (
                <Button
                  variant="outline" size="sm"
                  onClick={() => patchTicket.mutate({ id: ticketId, status: "resuelto" })}
                  disabled={patchTicket.isPending}
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Marcar resuelto
                </Button>
              )}
              <Button
                variant="outline" size="sm"
                onClick={() => qc.invalidateQueries({ queryKey: ["tickets"] })}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualizar
              </Button>
            </div>
          </TabsContent>

          {/* --- Tab: Avanzado (v4.8, RF-162/163/164/165) --- */}
          <TabsContent value="avanzado" className="mt-3">
            <TicketAdvancedPanel
              ticketId={ticketId}
              code={t.code}
              timeEntries={adv.timeEntries ?? []}
              approvals={adv.approvals ?? []}
              pauses={adv.pauses ?? []}
              parent={t.parent ?? null}
              childTickets={t.children ?? []}
              timeSpentMinutes={t.timeSpentMinutes ?? 0}
              slaPausedMinutes={t.slaPausedMinutes ?? 0}
              pausaActiva={!!t.pausaActiva}
              onChanged={() => {
                // Lista y detalle comparten el prefijo ["tickets"]
                void qc.invalidateQueries({ queryKey: ["tickets"] });
              }}
              onOpenTicket={(ticketCode) => {
                // Código → id (mismo patrón que el deep-link ?ticket=) y navega
                void (async () => {
                  try {
                    const res = await fetch(`/api/tickets?q=${encodeURIComponent(ticketCode)}&limit=5`, {
                      cache: "no-store",
                    });
                    if (!res.ok) throw new Error("No se pudo abrir el ticket");
                    const data = (await res.json()) as ListResponse<Ticket>;
                    const target = (data.data ?? []).find(
                      (x) => x.code.toUpperCase() === ticketCode.toUpperCase()
                    );
                    if (target) onNavigate?.(target.id);
                    else toast.error(`No se encontró el ticket ${ticketCode}`);
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "Error al abrir el ticket");
                  }
                })();
              }}
            />
          </TabsContent>
        </Tabs>
      </div>

      {/* (v4.5.0, RF-124d) Traffic Cop: el ticket cambió mientras escribías */}
      <AlertDialog open={trafficCopOpen} onOpenChange={setTrafficCopOpen}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden="true" />
              Este ticket cambió mientras escribías
            </AlertDialogTitle>
            <AlertDialogDescription>
              Hay actividad nueva en {t.code} (otra persona respondió, escaló o cambió el estado desde
              que abriste el editor). Tu respuesta NO se perdió: sigue en el compositor.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                // "Ver cambios": el detalle ya se refrescó en submitComment; el
                // compositor conserva el texto (y su borrador) para revisar y enviar.
                setTrafficCopOpen(false);
              }}
            >
              Ver cambios
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setTrafficCopOpen(false);
                pendingSubmitRef.current?.();
                pendingSubmitRef.current = null;
              }}
            >
              Enviar de todos modos
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** DELETE de tareas del ticket (sin confirmación, feedback por toast) */
function useRemoveTask(base: string, keyToInvalidate: unknown[], message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) =>
      fetch(`${base}/${taskId}`, { method: "DELETE" }).then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error ?? `Error ${res.status}`);
        }
        return res.json();
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keyToInvalidate });
      toast.success(message);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
