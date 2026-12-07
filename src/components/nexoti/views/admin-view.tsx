"use client";
// Nexo TI — vista de Administración (v3.0): sedes, departamentos y usuarios
// (CRUD completo: root, contraseñas y cargas; RF-61: username + perfil 1:1 +
// contactos multivaluados 4FN con diálogo en 3 secciones), toggles operativos del
// login (credenciales demo / avisos a agentes) y pestaña SMTP del correo saliente.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, AtSign, Ban, BookOpenCheck, Briefcase, Building2, CalendarClock, Check, ChevronLeft, ChevronRight, Coins, Copy,
  Database, Download, Dices, Headset, Inbox, KeyRound, Layers, Loader2, Mail, MailPlus, Monitor, MoreHorizontal,
  Network, Palette, Pencil, Phone, Plus, RefreshCw, Save, Send, Server, Shield, ShieldCheck, Sparkles,
  Trash2, Users, Webhook, X, Zap,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PasswordInputField from "@/components/nexoti/password-input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink,
} from "@/components/ui/pagination";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DepartmentForm, SiteForm } from "@/components/nexoti/admin-forms";
import { BanRulesAdmin, EmailTemplatesAdmin } from "@/components/nexoti/admin-communications";
import { CurrencyAdmin } from "@/components/nexoti/admin-currencies";
import { OsCatalogAdmin } from "@/components/nexoti/admin-os-catalog"; // (v4.0, RF-68)
import { HelpdeskAdmin } from "@/components/nexoti/admin-helpdesk";
import { EmailAdmin } from "@/components/nexoti/admin-email";
import { AdminBranding } from "@/components/nexoti/admin-branding";
import { AdminData } from "@/components/nexoti/admin-data";
import { AdminDatabase } from "@/components/nexoti/admin-database";
// (v4.5.1, RF-131) panel de administración de la documentación integrada
import { AdminDocumentacion } from "@/components/nexoti/admin-documentacion";
// (v4.6.0, RF-134..139) automatización, integraciones y mantenimiento
import { AdminAutomatizacion } from "@/components/nexoti/admin-automatizacion";
import { AdminWebhooks } from "@/components/nexoti/admin-webhooks";
// (v4.7, RF-154/153) pestaña Seguridad: SSO OIDC + política de doble factor
import { AdminSeguridad } from "@/components/nexoti/admin-seguridad";
import { AdminTokens } from "@/components/nexoti/admin-tokens";
import AdminIa from "@/components/nexoti/admin-ia";
import { AdminMacros } from "@/components/nexoti/admin-macros";
import { AdminReportes } from "@/components/nexoti/admin-reportes";
import { FilterBar } from "@/components/nexoti/filter-bar";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/nexoti/page-parts";
// (v4.5.1, RF-129) ayuda contextual del módulo
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import { cn } from "@/lib/utils";
import { SITE_TYPES, USER_ROLES, label, userRoleOptions } from "@/lib/nexoti/constants";
import { apiGet, apiPost, exportCsv, fmtDate, initials } from "@/lib/nexoti/api";
import { useAuth } from "@/lib/nexoti/use-auth";
import { useCreate, useList, useRemove, useUpdate } from "@/lib/nexoti/hooks";
import type { Department, ListResponse, Site, User } from "@/lib/nexoti/types";

const PAGE_SIZE = 10;

/** Ventana de páginas para el paginador (con elipsis) */
function pageRange(current: number, total: number): (number | "ellipsis")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total, current - 1, current, current + 1]);
  const sorted = [...set].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | "ellipsis")[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - (sorted[i - 1] as number) > 1) out.push("ellipsis");
    out.push(p);
  });
  return out;
}

// ==================== Tipos y helpers locales (v3.0) ====================

/** Perfil laboral 1:1 con User (UserProfile, RF-61 4FN) */
interface AdminUserProfile {
  firstName?: string | null;
  lastName?: string | null;
  jobTitle?: string | null;
  employeeCode?: string | null;
  extension?: string | null;
  officePhone?: string | null;
  birthDate?: string | null;
  hireDate?: string | null;
  notes?: string | null;
}

/** Contacto multivaluado de User (UserContact, RF-61 4FN) */
interface AdminUserContact {
  id?: string;
  type: string;
  value: string;
  label?: string | null;
  isPrimary?: boolean;
  isWhatsApp?: boolean;
  sortOrder?: number;
}

/** Usuario con los flags v2.2/v3.0 que entrega la API pero el tipo base aún no declara */
type AdminUser = User & {
  isRoot?: boolean;
  mustChangePassword?: boolean;
  username?: string | null;
  profile?: AdminUserProfile | null;
  contacts?: AdminUserContact[];
};

/** Tipos válidos de contacto multivaluado (RF-61; espejo del catálogo de la API) */
const CONTACT_TYPE_OPTIONS = [
  { value: "celular_personal", label: "Celular personal" },
  { value: "celular_corporativo", label: "Celular corporativo" },
  { value: "telefono_oficina", label: "Teléfono de oficina" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "otro", label: "Otro" },
] as const;

const contactTypeLabel = (v: string) =>
  CONTACT_TYPE_OPTIONS.find((o) => o.value === v)?.label ?? v;

/** Máximo de contactos multivaluados por usuario (RF-61) */
const MAX_USER_CONTACTS = 10;

/** Patrón del identificador de login (RF-60/61) — mismo que valida la API */
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

/** Respuesta de GET /api/settings (claves operativas junto al branding) */
interface SettingsFlagsResponse {
  settings: Record<string, string>;
  show_demo_credentials: boolean;
  notify_agents_email?: boolean;
}

/** Configuración SMTP que expone /api/admin/smtp (nunca incluye la contraseña) */
interface SmtpConfig {
  smtp_enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_security: "none" | "ssl" | "starttls";
  smtp_user: string;
  smtp_from_name: string;
  smtp_from_email: string;
  has_password: boolean;
}

interface SmtpPreset {
  label: string;
  host: string;
  port: number;
  security: SmtpConfig["smtp_security"];
  hint: string;
}

interface SmtpResponse {
  smtp: SmtpConfig;
  presets: Record<string, SmtpPreset>;
}

const SMTP_SECURITY_LABELS: Record<SmtpConfig["smtp_security"], string> = {
  none: "Sin cifrado",
  ssl: "SSL/TLS implícito",
  starttls: "STARTTLS",
};

/** Valor «sin asignar» de los selects del formulario de usuario (no viaja a la API) */
const NO_ASSIGNMENT = "__none__";

/** PUT con JSON — los helpers de api.ts no exponen el verbo PUT */
async function apiPut<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Error ${res.status}`);
  return data as T;
}

/** Contraseña aleatoria segura estilo Nx-XXXXXXXX!9 (crypto del navegador) */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = new Uint32Array(8);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `Nx-${body}!9`;
}

// ==================== Badges ====================

const activeBadgeClass =
  "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900";
const inactiveBadgeClass =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";
const roleBadgeClass: Record<string, string> = {
  admin: "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900",
  agente: "bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:border-violet-900",
};
const pendingBadgeClass =
  "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900";

function BooleanBadge({ on, onLabel, offLabel }: { on: boolean; onLabel: string; offLabel: string }) {
  return (
    <Badge variant="outline" className={cn("font-medium", on ? activeBadgeClass : inactiveBadgeClass)}>
      {on ? onLabel : offLabel}
    </Badge>
  );
}

function RoleBadge({ role }: { role: string }) {
  if (role === "solicitante") {
    return <Badge variant="secondary" className="font-medium">{label(USER_ROLES, role)}</Badge>;
  }
  return (
    <Badge variant="outline" className={cn("font-medium", roleBadgeClass[role] ?? "")}>
      {label(USER_ROLES, role)}
    </Badge>
  );
}

/** Badge ROOT: cuenta de rescate del sistema (rol/correo/activo inmutables) */
function RootBadge() {
  return (
    <Badge variant="outline" className="gap-1 font-medium">
      <Shield className="h-3 w-3" aria-hidden="true" /> ROOT
    </Badge>
  );
}

/** Badge ámbar: el usuario debe cambiar su contraseña en el próximo inicio */
function PendingPasswordBadge() {
  return (
    <Badge variant="outline" className={cn("gap-1 font-medium", pendingBadgeClass)}>
      <KeyRound className="h-3 w-3" aria-hidden="true" /> Cambio pendiente
    </Badge>
  );
}

/** Chip compacto de carga del usuario (tickets / activos / tareas asignadas) */
function CountChip({ label, value }: { label: string; value: number }) {
  return (
    <span
      title={`${value} ${label.toLowerCase()} asignados`}
      className="inline-flex items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground"
    >
      <span aria-hidden="true">{label}</span>
      <span className="text-foreground">{value}</span>
    </span>
  );
}

// ==================== Piezas compartidas de tabla ====================

/** Estados de carga, error y vacío que envuelven a la tabla + paginación */
interface TabStatesProps {
  isLoading: boolean;
  isError: boolean;
  errorMessage: string;
  onRetry: () => void;
  isEmpty: boolean;
  emptyIcon: ReactNode;
  emptyTitle: string;
  emptyDescription: string;
  emptyAction?: ReactNode;
  children: ReactNode;
}

function TabStates({
  isLoading, isError, errorMessage, onRetry, isEmpty, emptyIcon, emptyTitle,
  emptyDescription, emptyAction, children,
}: TabStatesProps) {
  if (isError) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
        title="Error al cargar los datos"
        description={errorMessage}
        action={
          <Button variant="outline" onClick={onRetry}>
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
          </Button>
        }
      />
    );
  }
  if (isLoading) return <TableSkeleton rows={6} cols={6} />;
  if (isEmpty) {
    return (
      <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} action={emptyAction} />
    );
  }
  return <>{children}</>;
}

/** Contador "Mostrando X–Y de Z" + paginación */
function ListFooter({
  page, totalPages, total, entityLabel, onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  entityLabel: string;
  onPageChange: (p: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        Mostrando {total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} de {total} {entityLabel}
      </p>
      {totalPages > 1 && (
        <Pagination className="mx-0 w-auto justify-start sm:justify-end">
          <PaginationContent>
            <PaginationItem>
              <PaginationLink
                href="#"
                size="default"
                aria-disabled={page === 1}
                aria-label="Página anterior"
                className={page === 1 ? "pointer-events-none opacity-50" : ""}
                onClick={(e) => {
                  e.preventDefault();
                  onPageChange(Math.max(1, page - 1));
                }}
              >
                <ChevronLeft aria-hidden="true" />
                <span className="hidden sm:block">Anterior</span>
              </PaginationLink>
            </PaginationItem>
            {pageRange(page, totalPages).map((p, i) =>
              p === "ellipsis" ? (
                <PaginationItem key={`ellipsis-${i}`}>
                  <PaginationEllipsis />
                </PaginationItem>
              ) : (
                <PaginationItem key={p}>
                  <PaginationLink
                    href="#"
                    isActive={p === page}
                    onClick={(e) => {
                      e.preventDefault();
                      onPageChange(p);
                    }}
                  >
                    {p}
                  </PaginationLink>
                </PaginationItem>
              )
            )}
            <PaginationItem>
              <PaginationLink
                href="#"
                size="default"
                aria-disabled={page === totalPages}
                aria-label="Página siguiente"
                className={page === totalPages ? "pointer-events-none opacity-50" : ""}
                onClick={(e) => {
                  e.preventDefault();
                  onPageChange(Math.min(totalPages, page + 1));
                }}
              >
                <span className="hidden sm:block">Siguiente</span>
                <ChevronRight aria-hidden="true" />
              </PaginationLink>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
}

/** Menú de acciones por fila: editar / eliminar */
function RowActions({ label, onEdit, onDelete }: {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={label}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>
          <Pencil aria-hidden="true" /> Editar
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2 aria-hidden="true" /> Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Menú de acciones por fila de usuario: editar / contraseña / eliminar (reglas ROOT) */
function UserRowActions({ user, isSelf, onEdit, onPassword, onDelete }: {
  user: AdminUser;
  isSelf: boolean;
  onEdit: () => void;
  onPassword: () => void;
  onDelete: () => void;
}) {
  // El ROOT es indeleble y su contraseña solo la cambia él mismo → solo «Editar»
  if (user.isRoot) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de ${user.name}`}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onEdit}>
            <Pencil aria-hidden="true" /> Editar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de ${user.name}`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={onEdit}>
          <Pencil aria-hidden="true" /> Editar
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onPassword}>
          <KeyRound aria-hidden="true" /> Cambiar contraseña
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          disabled={isSelf}
          title={isSelf ? "No puedes eliminar tu propia cuenta" : undefined}
          onClick={onDelete}
        >
          <Trash2 aria-hidden="true" /> Eliminar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Confirmación de borrado genérica */
function DeleteDialog({ open, title, description, pending, onCancel, onConfirm }: {
  open: boolean;
  title: string;
  description: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            Eliminar
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ==================== Piezas compartidas de formularios (v2.2) ====================

/** Campo con etiqueta y hint opcional (patrón de admin-forms) */
function FormField({ label, htmlFor, hint, hintTone = "muted", children, className }: {
  label: string;
  htmlFor: string;
  hint?: string;
  hintTone?: "muted" | "destructive";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && (
        <p className={cn("text-xs", hintTone === "destructive" ? "text-destructive" : "text-muted-foreground")}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** Switch con etiqueta y descripción (usuarios, ajustes operativos, SMTP…) */
function SwitchRow({ id, label, description, checked, onCheckedChange, disabled }: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-label={label}
      />
    </div>
  );
}

/** Encabezado de sección del diálogo de usuario (v3.0, RF-61): Identidad / Perfil laboral / Contactos */
function FormSection({ icon, title, description }: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-center gap-2.5 border-t pt-4 first:border-t-0 first:pt-0 sm:col-span-2">
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border bg-muted/60 text-muted-foreground"
        aria-hidden="true"
      >
        {icon}
      </span>
      <div className="min-w-0">
        <h4 className="text-sm font-semibold leading-tight">{title}</h4>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

/** Contraseña con generador seguro (crypto) y copia al portapapeles */
function PasswordInput({ id, value, onChange, placeholder }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const onGenerate = () => onChange(generatePassword());
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("Contraseña copiada al portapapeles");
    } catch {
      toast.error("No se pudo copiar; selecciónala manualmente");
    }
  };
  return (
    <div className="flex gap-2">
      <Input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="new-password"
        className="font-mono text-sm"
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="shrink-0"
        onClick={onGenerate}
        aria-label="Generar contraseña segura"
        title="Generar contraseña segura"
      >
        <Dices className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="shrink-0"
        onClick={() => void onCopy()}
        disabled={!value}
        aria-label="Copiar contraseña"
        title="Copiar contraseña"
      >
        <Copy className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

// ==================== Vista principal ====================

export function AdminView() {
  // Tab controlado para permitir saltar a la bitácora de correo desde las reglas de baneo
  const [tab, setTab] = useState("sites");
  return (
    <>
      <PageHeader
        title="Administración"
        description="Catálogos maestros y ajustes de la plataforma: usuarios, monedas, mesa de servicio, correo entrante y SMTP saliente, comunicaciones, personalización de marca y datos."
        actions={<ContextualHelp modulo="admin" />}
      />
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="h-auto w-full flex-wrap gap-1">
          <TabsTrigger value="sites" className="gap-1.5">
            <Building2 className="h-4 w-4" aria-hidden="true" /> Sedes
          </TabsTrigger>
          <TabsTrigger value="departments" className="gap-1.5">
            <Network className="h-4 w-4" aria-hidden="true" /> Departamentos
          </TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="h-4 w-4" aria-hidden="true" /> Usuarios
          </TabsTrigger>
          <TabsTrigger value="currencies" className="gap-1.5">
            <Coins className="h-4 w-4" aria-hidden="true" /> Monedas
          </TabsTrigger>
          <TabsTrigger value="os-catalog" className="gap-1.5">
            <Monitor className="h-4 w-4" aria-hidden="true" /> Sistemas operativos
          </TabsTrigger>
          <TabsTrigger value="helpdesk" className="gap-1.5">
            <Headset className="h-4 w-4" aria-hidden="true" /> Mesa de servicio
          </TabsTrigger>
          {/* (v4.6.0, RF-134..139) automatización, integraciones y mantenimiento */}
          <TabsTrigger value="automatizacion" className="gap-1.5">
            <Zap className="h-4 w-4" aria-hidden="true" /> Automatización
          </TabsTrigger>
          <TabsTrigger value="webhooks" className="gap-1.5">
            <Webhook className="h-4 w-4" aria-hidden="true" /> Webhooks
          </TabsTrigger>
          <TabsTrigger value="asistente-ia" className="gap-1.5">
          <Sparkles className="h-4 w-4" aria-hidden="true" /> Asistente IA
        </TabsTrigger>
        <TabsTrigger value="tokens" className="gap-1.5">
            <KeyRound className="h-4 w-4" aria-hidden="true" /> API y tokens
          </TabsTrigger>
          <TabsTrigger value="seguridad" className="gap-1.5">
            <Shield className="h-4 w-4" aria-hidden="true" /> Seguridad
          </TabsTrigger>
          <TabsTrigger value="macros" className="gap-1.5">
            <Layers className="h-4 w-4" aria-hidden="true" /> Macros
          </TabsTrigger>
          <TabsTrigger value="reportes-programados" className="gap-1.5">
            <CalendarClock className="h-4 w-4" aria-hidden="true" /> Reportes programados
          </TabsTrigger>
          <TabsTrigger value="email" className="gap-1.5">
            <Mail className="h-4 w-4" aria-hidden="true" /> Correo
          </TabsTrigger>
          <TabsTrigger value="templates" className="gap-1.5">
            <MailPlus className="h-4 w-4" aria-hidden="true" /> Plantillas de correo
          </TabsTrigger>
          <TabsTrigger value="smtp" className="gap-1.5">
            <Send className="h-4 w-4" aria-hidden="true" /> Correo SMTP
          </TabsTrigger>
          <TabsTrigger value="ban-rules" className="gap-1.5">
            <Ban className="h-4 w-4" aria-hidden="true" /> Reglas de baneo
          </TabsTrigger>
          <TabsTrigger value="branding" className="gap-1.5">
            <Palette className="h-4 w-4" aria-hidden="true" /> Personalización
          </TabsTrigger>
          <TabsTrigger value="data" className="gap-1.5">
            <Database className="h-4 w-4" aria-hidden="true" /> Datos
          </TabsTrigger>
          <TabsTrigger value="database" className="gap-1.5">
            <Database className="h-4 w-4" aria-hidden="true" /> Base de datos
          </TabsTrigger>
          {/* (v4.5.1, RF-131) administración de la documentación integrada */}
          <TabsTrigger value="documentacion" className="gap-1.5">
            <BookOpenCheck className="h-4 w-4" aria-hidden="true" /> Documentación
          </TabsTrigger>
        </TabsList>
        <TabsContent value="sites">
          <SitesTab />
        </TabsContent>
        <TabsContent value="departments">
          <DepartmentsTab />
        </TabsContent>
        <TabsContent value="users">
          <UsersTab />
        </TabsContent>
        <TabsContent value="currencies">
          <CurrencyAdmin />
        </TabsContent>
        <TabsContent value="os-catalog">
          <OsCatalogAdmin />
        </TabsContent>
        <TabsContent value="helpdesk">
          <HelpdeskAdmin />
        </TabsContent>
        <TabsContent value="email">
          <EmailAdmin />
        </TabsContent>
        <TabsContent value="templates">
          <EmailTemplatesAdmin />
        </TabsContent>
        <TabsContent value="smtp">
          <SmtpTab />
        </TabsContent>
        <TabsContent value="ban-rules">
          <BanRulesAdmin onGoToEmailLog={() => setTab("email")} />
        </TabsContent>
        <TabsContent value="branding" className="space-y-4">
          <AdminBranding />
          <BrandingSwitches />
        </TabsContent>
        <TabsContent value="data">
          <AdminData />
        </TabsContent>
        <TabsContent value="database">
          <AdminDatabase />
        </TabsContent>
        <TabsContent value="documentacion">
          <AdminDocumentacion />
        </TabsContent>
        {/* (v4.6.0, RF-134..139) */}
        <TabsContent value="automatizacion">
          <AdminAutomatizacion />
        </TabsContent>
        <TabsContent value="webhooks">
          <AdminWebhooks />
        </TabsContent>
        <TabsContent value="tokens">
          <AdminTokens />
        </TabsContent>
        <TabsContent value="asistente-ia">
          <AdminIa />
        </TabsContent>
        <TabsContent value="seguridad">
          <AdminSeguridad />
        </TabsContent>
        <TabsContent value="macros">
          <AdminMacros />
        </TabsContent>
        <TabsContent value="reportes-programados">
          <AdminReportes />
        </TabsContent>
      </Tabs>
    </>
  );
}

// ==================== Tab: Sedes ====================

function SitesTab() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Site | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Site | null>(null);

  // Búsqueda con debounce
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Vuelve a la primera página al cambiar los filtros (ajuste durante render)
  const filtersKey = q;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<Site>>(["sites"], "/api/sites", { q });
  const removeMut = useRemove("/api/sites", ["sites"], {
    onSuccessMessage: "Sede eliminada correctamente",
    onDone: () => setDeleteTarget(null),
  });

  const sites = list.data?.data ?? [];
  const total = sites.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageSites = useMemo(
    () => sites.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [sites, page]
  );

  // Corrige la página si el total se reduce (p. ej. tras eliminar)
  const [lastTotalPages, setLastTotalPages] = useState(totalPages);
  if (totalPages !== lastTotalPages) {
    setLastTotalPages(totalPages);
    if (page > totalPages) setPage(totalPages);
  }

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (s: Site) => {
    setEditing(s);
    setFormOpen(true);
  };

  const handleExport = () => {
    if (sites.length === 0) return;
    exportCsv(
      "sedes-nexoti.csv",
      ["Código", "Nombre", "Tipo", "Ciudad", "Dirección", "Departamentos", "Usuarios", "Activos", "Tickets", "Estado"],
      sites.map((s) => [
        s.code,
        s.name,
        label(SITE_TYPES, s.type),
        s.city ?? "",
        s.address ?? "",
        s._count?.departments ?? 0,
        s._count?.users ?? 0,
        s._count?.assets ?? 0,
        s._count?.tickets ?? 0,
        s.active ? "Activa" : "Inactiva",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  return (
    <>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <FilterBar q={qInput} onQ={setQInput} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExport} disabled={list.isLoading || total === 0}>
            <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva sede
          </Button>
        </div>
      </div>

      <TabStates
        isLoading={list.isLoading}
        isError={list.isError}
        errorMessage={list.error instanceof Error ? list.error.message : "Inténtalo de nuevo."}
        onRetry={() => list.refetch()}
        isEmpty={total === 0}
        emptyIcon={
          q ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <Building2 className="h-8 w-8" aria-hidden="true" />
        }
        emptyTitle={q ? "Sin resultados" : "Aún no hay sedes"}
        emptyDescription={
          q ? "Ninguna sede coincide con la búsqueda." : "Registra la primera sede de la organización."
        }
        emptyAction={
          q ? (
            <Button variant="outline" size="sm" onClick={() => setQInput("")}>Limpiar búsqueda</Button>
          ) : (
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nueva sede
            </Button>
          )
        }
      >
        <div className="space-y-3">
          <div className="overflow-hidden rounded-lg border">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-20">Código</TableHead>
                    <TableHead>Nombre</TableHead>
                    <TableHead className="hidden lg:table-cell">Tipo</TableHead>
                    <TableHead className="hidden md:table-cell">Ciudad</TableHead>
                    <TableHead className="hidden xl:table-cell">Dirección</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Deptos.</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Usuarios</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Activos</TableHead>
                    <TableHead className="hidden lg:table-cell text-right">Tickets</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageSites.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-mono text-xs font-semibold">{s.code}</TableCell>
                      <TableCell className="max-w-44">
                        <span className="block truncate font-medium" title={s.name}>{s.name}</span>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell whitespace-nowrap">
                        {label(SITE_TYPES, s.type)}
                      </TableCell>
                      <TableCell className="hidden md:table-cell max-w-32">
                        <span className="block truncate" title={s.city ?? ""}>{s.city ?? "—"}</span>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell max-w-48">
                        <span className="block truncate text-muted-foreground" title={s.address ?? ""}>
                          {s.address ?? "—"}
                        </span>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-right tabular-nums">
                        {s._count?.departments ?? 0}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-right tabular-nums">
                        {s._count?.users ?? 0}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-right tabular-nums">
                        {s._count?.assets ?? 0}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-right tabular-nums">
                        {s._count?.tickets ?? 0}
                      </TableCell>
                      <TableCell>
                        <BooleanBadge on={s.active} onLabel="Activa" offLabel="Inactiva" />
                      </TableCell>
                      <TableCell className="text-right">
                        <RowActions
                          label={`Acciones de ${s.name}`}
                          onEdit={() => openEdit(s)}
                          onDelete={() => setDeleteTarget(s)}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          <ListFooter
            page={page}
            totalPages={totalPages}
            total={total}
            entityLabel="sedes"
            onPageChange={setPage}
          />
        </div>
      </TabStates>

      <SiteForm open={formOpen} onOpenChange={setFormOpen} site={editing} />

      <DeleteDialog
        open={Boolean(deleteTarget)}
        title={`¿Eliminar sede ${deleteTarget?.name ?? ""}?`}
        description="Se eliminará la sede del catálogo. Los registros asociados quedarán sin sede asignada. Esta acción no se puede deshacer."
        pending={removeMut.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) removeMut.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}

// ==================== Tab: Departamentos ====================

function DepartmentsTab() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [siteId, setSiteId] = useState("todos");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Vuelve a la primera página al cambiar los filtros (ajuste durante render)
  const filtersKey = `${q}|${siteId}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<Department>>(["departments"], "/api/departments", { q, siteId });
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");

  const removeMut = useRemove("/api/departments", ["departments"], {
    onSuccessMessage: "Departamento eliminado correctamente",
    onDone: () => setDeleteTarget(null),
  });

  const departments = list.data?.data ?? [];
  const total = departments.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageDepartments = useMemo(
    () => departments.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [departments, page]
  );

  // Corrige la página si el total se reduce (p. ej. tras eliminar)
  const [lastTotalPages, setLastTotalPages] = useState(totalPages);
  if (totalPages !== lastTotalPages) {
    setLastTotalPages(totalPages);
    if (page > totalPages) setPage(totalPages);
  }

  const siteOptions = useMemo(
    () => (sitesQ.data?.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    [sitesQ.data]
  );

  const hasActiveFilters = q !== "" || siteId !== "todos";

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (d: Department) => {
    setEditing(d);
    setFormOpen(true);
  };

  const clearFilters = () => {
    setQInput("");
    setSiteId("todos");
  };

  const handleExport = () => {
    if (departments.length === 0) return;
    exportCsv(
      "departamentos-nexoti.csv",
      ["Nombre", "Sede", "Encargado", "Usuarios", "Activos", "Estado"],
      departments.map((d) => [
        d.name,
        d.site?.name ?? "",
        d.manager ?? "",
        d._count?.users ?? 0,
        d._count?.assets ?? 0,
        d.active ? "Activo" : "Inactivo",
      ])
    );
    toast.success("Archivo CSV generado");
  };

  return (
    <>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <FilterBar
          q={qInput}
          onQ={setQInput}
          filters={[
            { key: "siteId", value: siteId, onChange: setSiteId, options: siteOptions, placeholder: "Sede" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExport} disabled={list.isLoading || total === 0}>
            <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo departamento
          </Button>
        </div>
      </div>

      <TabStates
        isLoading={list.isLoading}
        isError={list.isError}
        errorMessage={list.error instanceof Error ? list.error.message : "Inténtalo de nuevo."}
        onRetry={() => list.refetch()}
        isEmpty={total === 0}
        emptyIcon={
          hasActiveFilters ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <Network className="h-8 w-8" aria-hidden="true" />
        }
        emptyTitle={hasActiveFilters ? "Sin resultados" : "Aún no hay departamentos"}
        emptyDescription={
          hasActiveFilters
            ? "Ningún departamento coincide con los filtros aplicados."
            : "Registra el primer departamento de la organización."
        }
        emptyAction={
          hasActiveFilters ? (
            <Button variant="outline" size="sm" onClick={clearFilters}>Limpiar filtros</Button>
          ) : (
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo departamento
            </Button>
          )
        }
      >
        <div className="space-y-3">
          <div className="overflow-hidden rounded-lg border">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Nombre</TableHead>
                    <TableHead>Sede</TableHead>
                    <TableHead className="hidden lg:table-cell">Encargado</TableHead>
                    <TableHead className="hidden md:table-cell text-right">Usuarios</TableHead>
                    <TableHead className="hidden md:table-cell text-right">Activos</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageDepartments.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="max-w-52">
                        <span className="block truncate font-medium" title={d.name}>{d.name}</span>
                      </TableCell>
                      <TableCell className="max-w-40">
                        {d.site ? (
                          <span className="block truncate" title={d.site.name}>{d.site.name}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell max-w-44">
                        {d.manager ? (
                          <span className="block truncate" title={d.manager}>{d.manager}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-right tabular-nums">
                        {d._count?.users ?? 0}
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-right tabular-nums">
                        {d._count?.assets ?? 0}
                      </TableCell>
                      <TableCell className="text-right">
                        <RowActions
                          label={`Acciones de ${d.name}`}
                          onEdit={() => openEdit(d)}
                          onDelete={() => setDeleteTarget(d)}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          <ListFooter
            page={page}
            totalPages={totalPages}
            total={total}
            entityLabel="departamentos"
            onPageChange={setPage}
          />
        </div>
      </TabStates>

      <DepartmentForm open={formOpen} onOpenChange={setFormOpen} department={editing} />

      <DeleteDialog
        open={Boolean(deleteTarget)}
        title={`¿Eliminar departamento ${deleteTarget?.name ?? ""}?`}
        description="Se eliminará el departamento del catálogo. Los usuarios y activos asociados quedarán sin departamento asignado. Esta acción no se puede deshacer."
        pending={removeMut.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) removeMut.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}

// ==================== Tab: Usuarios (v3.0: root, contraseñas, cargas y 4FN) ====================

function UsersTab() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("todos");
  const [siteId, setSiteId] = useState("todos");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [pwTarget, setPwTarget] = useState<AdminUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);

  // Sesión actual: no se ofrece «Eliminar» sobre la propia cuenta
  const { session } = useAuth();
  const isSelf = (u: AdminUser) => session?.id === u.id;

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  // Vuelve a la primera página al cambiar los filtros (ajuste durante render)
  const filtersKey = `${q}|${role}|${siteId}`;
  const [lastFiltersKey, setLastFiltersKey] = useState(filtersKey);
  if (filtersKey !== lastFiltersKey) {
    setLastFiltersKey(filtersKey);
    setPage(1);
  }

  const list = useList<ListResponse<AdminUser>>(["users"], "/api/users", { q, role, siteId });
  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");

  const removeMut = useRemove("/api/users", ["users"], {
    onSuccessMessage: "Usuario eliminado correctamente",
    onDone: () => setDeleteTarget(null),
  });

  const users = list.data?.data ?? [];
  const total = users.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageUsers = useMemo(
    () => users.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [users, page]
  );

  // Corrige la página si el total se reduce (p. ej. tras eliminar)
  const [lastTotalPages, setLastTotalPages] = useState(totalPages);
  if (totalPages !== lastTotalPages) {
    setLastTotalPages(totalPages);
    if (page > totalPages) setPage(totalPages);
  }

  const siteOptions = useMemo(
    () => (sitesQ.data?.data ?? []).map((s) => ({ value: s.id, label: s.name })),
    [sitesQ.data]
  );

  const hasActiveFilters = q !== "" || role !== "todos" || siteId !== "todos";

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (u: AdminUser) => {
    setEditing(u);
    setFormOpen(true);
  };

  const clearFilters = () => {
    setQInput("");
    setRole("todos");
    setSiteId("todos");
  };

  const handleExport = () => {
    if (users.length === 0) return;
    exportCsv(
      "usuarios-nexoti.csv",
      [
        "Nombre", "Usuario", "Correo", "Rol", "Puesto", "Extensión", "Teléfono",
        "Departamento", "Sede",
        "Equipos asignados", "Tickets asignados", "Tareas asignadas", "Estado",
        "Cambio de contraseña", "ROOT", "Fecha de alta",
      ],
      users.map((u) => [
        u.name,
        u.username ? `@${u.username}` : "",
        u.email,
        label(USER_ROLES, u.role),
        u.profile?.jobTitle ?? u.position ?? "",
        u.profile?.extension ?? "",
        u.phone ?? "",
        u.department?.name ?? "",
        u.site?.name ?? "",
        u._count?.assignedAssets ?? 0,
        u._count?.ticketsAssigned ?? 0,
        u._count?.tasksAssigned ?? 0,
        u.active ? "Activo" : "Inactivo",
        u.mustChangePassword ? "Pendiente" : "",
        u.isRoot ? "ROOT" : "",
        fmtDate(u.createdAt),
      ])
    );
    toast.success("Archivo CSV generado");
  };

  return (
    <>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <FilterBar
          q={qInput}
          onQ={setQInput}
          filters={[
            { key: "role", value: role, onChange: setRole, options: userRoleOptions, placeholder: "Rol" },
            { key: "siteId", value: siteId, onChange: setSiteId, options: siteOptions, placeholder: "Sede" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExport} disabled={list.isLoading || total === 0}>
            <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo usuario
          </Button>
        </div>
      </div>

      <TabStates
        isLoading={list.isLoading}
        isError={list.isError}
        errorMessage={list.error instanceof Error ? list.error.message : "Inténtalo de nuevo."}
        onRetry={() => list.refetch()}
        isEmpty={total === 0}
        emptyIcon={
          hasActiveFilters ? <Inbox className="h-8 w-8" aria-hidden="true" /> : <Users className="h-8 w-8" aria-hidden="true" />
        }
        emptyTitle={hasActiveFilters ? "Sin resultados" : "Aún no hay usuarios"}
        emptyDescription={
          hasActiveFilters
            ? "Ningún usuario coincide con los filtros aplicados."
            : "Registra el primer usuario de la plataforma."
        }
        emptyAction={
          hasActiveFilters ? (
            <Button variant="outline" size="sm" onClick={clearFilters}>Limpiar filtros</Button>
          ) : (
            <Button size="sm" onClick={openCreate}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo usuario
            </Button>
          )
        }
      >
        <div className="space-y-3">
          <div className="overflow-hidden rounded-lg border">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Nombre</TableHead>
                    <TableHead className="hidden sm:table-cell">Usuario</TableHead>
                    <TableHead>Rol</TableHead>
                    <TableHead className="hidden md:table-cell">Departamento / Sede</TableHead>
                    <TableHead className="hidden lg:table-cell">Cargas</TableHead>
                    <TableHead className="hidden sm:table-cell">Estado</TableHead>
                    <TableHead className="hidden xl:table-cell">Alta</TableHead>
                    <TableHead className="w-12"><span className="sr-only">Acciones</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageUsers.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className="max-w-56">
                        <div className="flex items-center gap-2.5">
                          <Avatar className="h-8 w-8">
                            <AvatarFallback className="text-xs font-semibold">{initials(u.name)}</AvatarFallback>
                          </Avatar>
                          <div className="min-w-0">
                            <span className="block truncate font-medium" title={u.name}>{u.name}</span>
                            <span className="block truncate text-xs text-muted-foreground" title={u.email}>
                              {u.email}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <div className="flex flex-col items-start gap-1">
                          {u.username ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
                              title={`Usuario de inicio de sesión: ${u.username}`}
                            >
                              <AtSign className="h-3 w-3" aria-hidden="true" />{u.username}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                          {/* Extensión telefónica del perfil (RF-61) */}
                          {u.profile?.extension && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300"
                              title={`Extensión: ${u.profile.extension}`}
                            >
                              <Phone className="h-3 w-3" aria-hidden="true" /> Ext. {u.profile.extension}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <RoleBadge role={u.role} />
                          {u.isRoot && <RootBadge />}
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell max-w-44">
                        <span className="block truncate" title={u.department?.name ?? ""}>
                          {u.department?.name ?? "Sin departamento"}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground" title={u.site?.name ?? ""}>
                          {u.site?.name ?? "Sin sede"}
                        </span>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">
                        <div className="flex flex-wrap items-center gap-1">
                          <CountChip label="Tickets" value={u._count?.ticketsAssigned ?? 0} />
                          <CountChip label="Activos" value={u._count?.assignedAssets ?? 0} />
                          <CountChip label="Tareas" value={u._count?.tasksAssigned ?? 0} />
                        </div>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <div className="flex flex-col items-start gap-1">
                          <BooleanBadge on={u.active} onLabel="Activo" offLabel="Inactivo" />
                          {u.mustChangePassword && <PendingPasswordBadge />}
                        </div>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell whitespace-nowrap text-muted-foreground">
                        <time dateTime={u.createdAt}>{fmtDate(u.createdAt)}</time>
                      </TableCell>
                      <TableCell className="text-right">
                        <UserRowActions
                          user={u}
                          isSelf={isSelf(u)}
                          onEdit={() => openEdit(u)}
                          onPassword={() => setPwTarget(u)}
                          onDelete={() => setDeleteTarget(u)}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          <ListFooter
            page={page}
            totalPages={totalPages}
            total={total}
            entityLabel="usuarios"
            onPageChange={setPage}
          />
        </div>
      </TabStates>

      <UserFormDialog open={formOpen} onOpenChange={setFormOpen} user={editing} />

      <UserPasswordDialog
        open={Boolean(pwTarget)}
        onOpenChange={(o) => !o && setPwTarget(null)}
        user={pwTarget}
      />

      <DeleteDialog
        open={Boolean(deleteTarget)}
        title={`¿Eliminar usuario ${deleteTarget?.name ?? ""}?`}
        description="Se eliminará el usuario del catálogo. Los registros asociados quedarán sin usuario asignado. Esta acción no se puede deshacer."
        pending={removeMut.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) removeMut.mutate(deleteTarget.id);
        }}
      />
    </>
  );
}

// ==================== Diálogo de usuario: alta / edición (v3.0, RF-61) ====================
// Tres secciones: Identidad (username + cuenta), Perfil laboral (UserProfile 1:1)
// y Contactos multivaluados (UserContact 1:N, filas repetibles, máx. 10).

/** Fila editable de contacto multivaluado dentro del diálogo */
interface ContactRow {
  type: string;
  value: string;
  isPrimary: boolean;
  isWhatsApp: boolean;
}

interface UserDialogState {
  username: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  // Perfil laboral (UserProfile, 4FN)
  jobTitle: string;
  employeeCode: string;
  extension: string;
  officePhone: string;
  birthDate: string;
  hireDate: string;
  // Resumen legado en User (position se sincroniza con jobTitle)
  position: string;
  phone: string;
  departmentId: string;
  siteId: string;
  active: boolean;
  password: string;
  mustChangePassword: boolean;
  contacts: ContactRow[];
}

const emptyContactRow: ContactRow = {
  type: "celular_personal", value: "", isPrimary: false, isWhatsApp: false,
};

const emptyUserDialog: UserDialogState = {
  username: "", name: "", firstName: "", lastName: "", email: "", role: "solicitante",
  jobTitle: "", employeeCode: "", extension: "", officePhone: "", birthDate: "", hireDate: "",
  position: "", phone: "",
  departmentId: NO_ASSIGNMENT, siteId: NO_ASSIGNMENT, active: true,
  password: "", mustChangePassword: true,
  contacts: [],
};

/** ISO → "YYYY-MM-DD" para los inputs date del perfil */
const dateInput = (iso?: string | null) => (iso ? iso.slice(0, 10) : "");

function userDialogFrom(u: AdminUser): UserDialogState {
  return {
    username: u.username ?? "",
    name: u.name,
    firstName: u.profile?.firstName ?? "",
    lastName: u.profile?.lastName ?? "",
    email: u.email,
    role: u.role,
    // El puesto del perfil manda; el resumen legado sirve de respaldo
    jobTitle: u.profile?.jobTitle ?? u.position ?? "",
    employeeCode: u.profile?.employeeCode ?? "",
    extension: u.profile?.extension ?? "",
    officePhone: u.profile?.officePhone ?? "",
    birthDate: dateInput(u.profile?.birthDate),
    hireDate: dateInput(u.profile?.hireDate),
    position: u.position ?? "",
    phone: u.phone ?? "",
    departmentId: u.departmentId ?? NO_ASSIGNMENT,
    siteId: u.siteId ?? NO_ASSIGNMENT,
    active: u.active,
    password: "",
    mustChangePassword: true,
    contacts: (u.contacts ?? []).map((c) => ({
      type: c.type,
      value: c.value,
      isPrimary: c.isPrimary ?? false,
      isWhatsApp: c.isWhatsApp ?? false,
    })),
  };
}

function UserFormDialog({ open, onOpenChange, user }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Usuario a editar; null → alta de uno nuevo */
  user: AdminUser | null;
}) {
  const editing = Boolean(user);
  const rootLocked = Boolean(user?.isRoot);
  const [form, setForm] = useState<UserDialogState>(emptyUserDialog);

  const sitesQ = useList<ListResponse<Site>>(["sites"], "/api/sites");
  const departmentsQ = useList<ListResponse<Department>>(["departments"], "/api/departments");

  const createMut = useCreate<Record<string, unknown>>("/api/users", ["users"], {
    onSuccessMessage: "Usuario creado correctamente",
    onDone: () => onOpenChange(false),
  });
  const updateMut = useUpdate<Record<string, unknown>>("/api/users", ["users"], {
    onSuccessMessage: "Usuario actualizado correctamente",
    onDone: () => onOpenChange(false),
  });

  // Reset del formulario en cada apertura/cambio de destino (ajuste durante render)
  const resetKey = `${open ? "open" : "closed"}:${user?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(user ? userDialogFrom(user) : emptyUserDialog);
  }

  const set = <K extends keyof UserDialogState>(key: K, value: UserDialogState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // ---- Filas repetibles de contactos (RF-61) ----
  const setContact = (i: number, patch: Partial<ContactRow>) =>
    setForm((f) => ({
      ...f,
      contacts: f.contacts.map((c, idx) => (idx === i ? { ...c, ...patch } : c)),
    }));
  const addContact = () =>
    setForm((f) =>
      f.contacts.length >= MAX_USER_CONTACTS ? f : { ...f, contacts: [...f.contacts, { ...emptyContactRow }] }
    );
  const removeContact = (i: number) =>
    setForm((f) => ({ ...f, contacts: f.contacts.filter((_, idx) => idx !== i) }));

  // ---- Validación inline (RF-61): username sin espacios y nombre presente ----
  const username = form.username.trim().toLowerCase();
  const usernameValid = USERNAME_PATTERN.test(username);
  const hasProfileNames = Boolean(form.firstName.trim() || form.lastName.trim());
  const nameMissing = !hasProfileNames && form.name.trim().length < 2;
  // Filas con valor fuera de rango (las vacías simplemente se descartan al enviar)
  const invalidContactValue = (v: string) => v.length > 0 && (v.trim().length < 5 || v.trim().length > 20);
  const hasInvalidContacts = form.contacts.some((c) => invalidContactValue(c.value));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!usernameValid || nameMissing || hasInvalidContacts) return;

    // Perfil laboral: se envía si hay algún dato o si ya existía (para poder limpiarlo)
    const profileFilled = Boolean(
      form.firstName.trim() || form.lastName.trim() || form.jobTitle.trim() ||
      form.employeeCode.trim() || form.extension.trim() || form.officePhone.trim() ||
      form.birthDate || form.hireDate
    );
    const sendProfile = profileFilled || Boolean(user?.profile);
    // Contactos: se descartan las filas vacías y se numeran por orden (REPLACE en la API)
    const contactsPayload = form.contacts
      .filter((c) => c.value.trim().length > 0)
      .map((c, i) => ({
        type: c.type,
        value: c.value.trim(),
        isPrimary: c.isPrimary,
        isWhatsApp: c.isWhatsApp,
        sortOrder: i,
      }));
    const sendContacts = contactsPayload.length > 0 || (editing && (user?.contacts?.length ?? 0) > 0);

    // Campos comunes: el puesto del perfil se replica en el resumen legado `position`
    const base = {
      position: form.jobTitle.trim() || null,
      phone: form.phone.trim() || null,
      departmentId: form.departmentId === NO_ASSIGNMENT ? null : form.departmentId,
      siteId: form.siteId === NO_ASSIGNMENT ? null : form.siteId,
      ...(sendProfile ? {
        profile: {
          firstName: form.firstName.trim() || null,
          lastName: form.lastName.trim() || null,
          jobTitle: form.jobTitle.trim() || null,
          employeeCode: form.employeeCode.trim() || null,
          extension: form.extension.trim() || null,
          officePhone: form.officePhone.trim() || null,
          birthDate: form.birthDate || null,
          hireDate: form.hireDate || null,
        },
      } : {}),
      ...(sendContacts ? { contacts: contactsPayload } : {}),
      // Nombre a mostrar: si hay nombres/apellidos, manda la sincronización 4FN del perfil
      ...(hasProfileNames ? {} : { name: form.name.trim() }),
    };

    if (editing && user) {
      // El root tiene username/correo/rol/activo inmutables (la API los ignora/bloquea)
      updateMut.mutate({
        id: user.id,
        ...base,
        ...(rootLocked ? {} : {
          username,
          email: form.email.trim().toLowerCase(),
          role: form.role,
          active: form.active,
        }),
      });
    } else {
      createMut.mutate({
        ...base,
        username,
        email: form.email.trim().toLowerCase(),
        role: form.role,
        active: form.active,
        // Contraseña opcional en el alta; si se define, se puede forzar su cambio
        ...(form.password ? { password: form.password, mustChangePassword: form.mustChangePassword } : {}),
      });
    }
  };

  const pending = createMut.isPending || updateMut.isPending;
  const selectsLoading = sitesQ.isLoading || departmentsQ.isLoading;
  const invalidPassword = form.password.length > 0 && form.password.length < 8;
  const submitBlocked = pending || invalidPassword || !usernameValid || nameMissing || hasInvalidContacts;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Editar usuario ${user?.name ?? ""}` : "Nuevo usuario"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Actualiza la identidad, el perfil laboral y los contactos del usuario."
              : "Registra un nuevo usuario con su identificador de acceso, perfil y contactos."}
          </DialogDescription>
        </DialogHeader>

        {selectsLoading ? (
          <div className="space-y-3 py-2" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
            <p className="text-xs text-muted-foreground">Cargando catálogos…</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {rootLocked && (
              <Alert className="sm:col-span-2">
                <Shield className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>
                  Cuenta ROOT de rescate: el usuario, el correo, el rol y el estado activo son inmutables.
                </AlertDescription>
              </Alert>
            )}

            {/* ========== Sección: Identidad (RF-61) ========== */}
            <FormSection
              icon={<AtSign className="h-4 w-4" aria-hidden="true" />}
              title="Identidad"
              description="Identificador de acceso, correo y datos de la cuenta."
            />

            <div className="sm:col-span-2">
              <FormField
                label="Usuario *"
                htmlFor="ud-username"
                hint={username.length > 0 && !usernameValid
                  ? "El usuario no debe contener espacios ni caracteres especiales"
                  : "3-32 caracteres: letras, números, punto, guion y guion bajo. Sin espacios."}
                hintTone={username.length > 0 && !usernameValid ? "destructive" : "muted"}
              >
                <div className="flex gap-2">
                  <Input
                    id="ud-username"
                    value={form.username}
                    required={!rootLocked}
                    maxLength={32}
                    onChange={(e) => set("username", e.target.value.replace(/\s+/g, "").toLowerCase())}
                    placeholder="ana.reyes"
                    className="font-mono text-sm"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={rootLocked}
                    aria-invalid={username.length > 0 && !usernameValid}
                  />
                  {usernameValid && (
                    <span
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-300"
                      title="Formato de usuario válido"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" /> Válido
                    </span>
                  )}
                </div>
              </FormField>
            </div>

            <div className="sm:col-span-2">
              <FormField
                label="Correo electrónico *"
                htmlFor="ud-email"
                hint={rootLocked ? "El correo del root no puede cambiarse." : undefined}
              >
                <Input
                  id="ud-email"
                  type="email"
                  value={form.email}
                  required
                  maxLength={120}
                  onChange={(e) => set("email", e.target.value)}
                  placeholder="ana.martinez@empresa.com"
                  className="font-mono text-sm"
                  autoComplete="off"
                  disabled={rootLocked}
                />
              </FormField>
            </div>

            <FormField
              label={hasProfileNames ? "Nombre para mostrar (automático)" : "Nombre para mostrar *"}
              htmlFor="ud-name"
              hint={hasProfileNames
                ? "Se sincroniza con los nombres/apellidos del perfil."
                : nameMissing
                  ? "Indica el nombre a mostrar o los nombres/apellidos del perfil."
                  : undefined}
              hintTone={nameMissing ? "destructive" : "muted"}
            >
              <Input
                id="ud-name"
                value={form.name}
                required={!hasProfileNames}
                minLength={2}
                maxLength={80}
                onChange={(e) => set("name", e.target.value)}
                placeholder="Ana Martínez"
                disabled={hasProfileNames}
                title={hasProfileNames ? "Derivado de los nombres y apellidos del perfil" : undefined}
              />
            </FormField>

            <FormField label="Nombres" htmlFor="ud-firstname" hint="Nombres de pila (perfil 4FN).">
              <Input
                id="ud-firstname"
                value={form.firstName}
                maxLength={80}
                onChange={(e) => set("firstName", e.target.value)}
                placeholder="Ana Sofía"
              />
            </FormField>

            <FormField label="Apellidos" htmlFor="ud-lastname">
              <Input
                id="ud-lastname"
                value={form.lastName}
                maxLength={80}
                onChange={(e) => set("lastName", e.target.value)}
                placeholder="Reyes López"
              />
            </FormField>

            <FormField label="Rol *" htmlFor="ud-role">
              <Select value={form.role} onValueChange={(v) => set("role", v)} required disabled={rootLocked}>
                <SelectTrigger id="ud-role" aria-label="Rol del usuario">
                  <SelectValue placeholder="Selecciona un rol" />
                </SelectTrigger>
                <SelectContent>
                  {userRoleOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>

            <FormField label="Sede" htmlFor="ud-site">
              <Select value={form.siteId} onValueChange={(v) => set("siteId", v)}>
                <SelectTrigger id="ud-site" aria-label="Sede del usuario">
                  <SelectValue placeholder="Selecciona una sede" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_ASSIGNMENT}>Sin sede</SelectItem>
                  {(sitesQ.data?.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>

            <div className="sm:col-span-2">
              <FormField label="Departamento" htmlFor="ud-department">
                <Select value={form.departmentId} onValueChange={(v) => set("departmentId", v)}>
                  <SelectTrigger id="ud-department" aria-label="Departamento del usuario">
                    <SelectValue placeholder="Selecciona un departamento" />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    <SelectItem value={NO_ASSIGNMENT}>Sin departamento</SelectItem>
                    {(departmentsQ.data?.data ?? []).map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            </div>

            <div className="sm:col-span-2">
              <SwitchRow
                id="ud-active"
                label="Usuario activo"
                description={rootLocked
                  ? "El root no puede desactivarse."
                  : "Los usuarios inactivos no aparecen para nuevas asignaciones."}
                checked={form.active}
                onCheckedChange={(v) => set("active", v)}
                disabled={rootLocked}
              />
            </div>

            {/* ========== Sección: Perfil laboral (UserProfile, RF-61) ========== */}
            <FormSection
              icon={<Briefcase className="h-4 w-4" aria-hidden="true" />}
              title="Perfil laboral"
              description="Puesto, datos del empleado y teléfonos de oficina."
            />

            <FormField label="Puesto" htmlFor="ud-jobtitle" hint="Se guarda en el perfil y como resumen del usuario.">
              <Input
                id="ud-jobtitle"
                value={form.jobTitle}
                maxLength={120}
                onChange={(e) => set("jobTitle", e.target.value)}
                placeholder="Analista de soporte"
              />
            </FormField>

            <FormField label="Código de empleado" htmlFor="ud-employee-code">
              <Input
                id="ud-employee-code"
                value={form.employeeCode}
                maxLength={40}
                onChange={(e) => set("employeeCode", e.target.value)}
                placeholder="EMP-0142"
                className="font-mono text-sm"
              />
            </FormField>

            <FormField label="Extensión" htmlFor="ud-extension" hint="Extensión de la central telefónica.">
              <Input
                id="ud-extension"
                value={form.extension}
                maxLength={20}
                onChange={(e) => set("extension", e.target.value)}
                placeholder="1510"
                inputMode="tel"
                className="font-mono text-sm"
              />
            </FormField>

            <FormField label="Teléfono de oficina" htmlFor="ud-office-phone" hint="Línea directa con número propio.">
              <Input
                id="ud-office-phone"
                type="tel"
                value={form.officePhone}
                maxLength={30}
                onChange={(e) => set("officePhone", e.target.value)}
                placeholder="2295 4000"
              />
            </FormField>

            <FormField label="Fecha de ingreso" htmlFor="ud-hire-date">
              <Input
                id="ud-hire-date"
                type="date"
                value={form.hireDate}
                onChange={(e) => set("hireDate", e.target.value)}
                aria-label="Fecha de ingreso a la empresa"
              />
            </FormField>

            <FormField label="Fecha de nacimiento" htmlFor="ud-birth-date">
              <Input
                id="ud-birth-date"
                type="date"
                value={form.birthDate}
                onChange={(e) => set("birthDate", e.target.value)}
                aria-label="Fecha de nacimiento"
              />
            </FormField>

            {/* ========== Sección: Contactos multivaluados (UserContact, RF-61) ========== */}
            <FormSection
              icon={<Phone className="h-4 w-4" aria-hidden="true" />}
              title="Contactos"
              description={`Teléfonos multivaluados (máximo ${MAX_USER_CONTACTS}).`}
            />

            <div className="space-y-2 sm:col-span-2">
              {form.contacts.length === 0 && (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  Sin contactos registrados. Agrega celulares, teléfonos de oficina o números de WhatsApp.
                </p>
              )}
              {form.contacts.map((c, i) => (
                <div
                  key={i}
                  className="grid grid-cols-1 items-center gap-2 rounded-lg border p-2 sm:grid-cols-12"
                >
                  <div className="sm:col-span-3">
                    <Select value={c.type} onValueChange={(v) => setContact(i, { type: v })}>
                      <SelectTrigger
                        id={`uc-type-${i}`}
                        className="h-9"
                        aria-label={`Tipo del contacto ${i + 1}`}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CONTACT_TYPE_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="sm:col-span-4">
                    <Input
                      id={`uc-value-${i}`}
                      type="tel"
                      value={c.value}
                      maxLength={20}
                      onChange={(e) => setContact(i, { value: e.target.value })}
                      placeholder="81 1234 5678"
                      className="font-mono text-sm"
                      aria-label={`Número del contacto ${i + 1} (${contactTypeLabel(c.type)})`}
                      aria-invalid={invalidContactValue(c.value)}
                    />
                  </div>
                  <div className="flex items-center gap-1.5 sm:col-span-2">
                    <Checkbox
                      id={`uc-primary-${i}`}
                      checked={c.isPrimary}
                      onCheckedChange={(v) => setContact(i, { isPrimary: v === true })}
                    />
                    <Label htmlFor={`uc-primary-${i}`} className="text-xs font-normal text-muted-foreground">
                      Principal
                    </Label>
                  </div>
                  <div className="flex items-center gap-1.5 sm:col-span-2">
                    <Checkbox
                      id={`uc-wa-${i}`}
                      checked={c.isWhatsApp}
                      onCheckedChange={(v) => setContact(i, { isWhatsApp: v === true })}
                    />
                    <Label htmlFor={`uc-wa-${i}`} className="text-xs font-normal text-muted-foreground">
                      WhatsApp
                    </Label>
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      onClick={() => removeContact(i)}
                      aria-label={`Quitar contacto ${i + 1}`}
                      title="Quitar contacto"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              ))}
              {hasInvalidContacts && (
                <p className="text-xs text-destructive" role="alert">
                  Cada número de contacto debe tener entre 5 y 20 caracteres.
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addContact}
                disabled={form.contacts.length >= MAX_USER_CONTACTS}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> Agregar contacto
              </Button>
            </div>

            <div className="sm:col-span-2">
              <FormField
                label="Teléfono principal (resumen)"
                htmlFor="ud-phone"
                hint="Se muestra como resumen en listados; el detalle vive en los contactos."
              >
                <Input
                  id="ud-phone"
                  type="tel"
                  value={form.phone}
                  maxLength={30}
                  onChange={(e) => set("phone", e.target.value)}
                  placeholder="81 1234 5678"
                />
              </FormField>
            </div>

            {!editing && (
              <>
                <div className="sm:col-span-2">
                  <FormField
                    label="Contraseña"
                    htmlFor="ud-password"
                    hint={invalidPassword
                      ? "Debe tener al menos 8 caracteres."
                      : "Opcional: si no la defines, el usuario no podrá iniciar sesión hasta que se le asigne una."}
                    hintTone={invalidPassword ? "destructive" : "muted"}
                  >
                    <PasswordInput
                      id="ud-password"
                      value={form.password}
                      onChange={(v) => set("password", v)}
                      placeholder="Mínimo 8 caracteres (opcional)"
                    />
                  </FormField>
                </div>
                <div className="sm:col-span-2">
                  <SwitchRow
                    id="ud-must-change"
                    label="Forzar cambio en el próximo inicio"
                    description="El usuario deberá elegir una contraseña nueva la primera vez que inicie sesión."
                    checked={form.mustChangePassword}
                    onCheckedChange={(v) => set("mustChangePassword", v)}
                    disabled={!form.password}
                  />
                </div>
              </>
            )}

            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={submitBlocked}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {editing ? "Guardar cambios" : "Crear usuario"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ==================== Diálogo: cambiar contraseña de un usuario (v2.2) ====================

function UserPasswordDialog({ open, onOpenChange, user }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user: AdminUser | null;
}) {
  const [password, setPassword] = useState("");
  const [forceChange, setForceChange] = useState(true);

  const updateMut = useUpdate<{ password: string; mustChangePassword: boolean }>("/api/users", ["users"], {
    onSuccessMessage: "Contraseña actualizada correctamente",
    onDone: () => onOpenChange(false),
  });

  // Limpia el formulario en cada apertura (ajuste durante render; no filtra contraseñas)
  const resetKey = open ? "open" : "closed";
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setPassword("");
    setForceChange(true);
  }

  const valid = password.length >= 8;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!user || !valid) return;
    updateMut.mutate({ id: user.id, password, mustChangePassword: forceChange });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cambiar contraseña de {user?.name ?? ""}</DialogTitle>
          <DialogDescription>
            Establece una contraseña nueva para el usuario. Puedes generar una segura y copiarla para compartirla.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <FormField
            label="Nueva contraseña *"
            htmlFor="pw-new"
            hint={password.length === 0
              ? "Mínimo 8 caracteres. Usa el dado para generar una segura."
              : valid
                ? "Contraseña válida."
                : "Debe tener al menos 8 caracteres."}
            hintTone={password.length > 0 && !valid ? "destructive" : "muted"}
          >
            <PasswordInput
              id="pw-new"
              value={password}
              onChange={setPassword}
              placeholder="Mínimo 8 caracteres"
            />
          </FormField>
          <SwitchRow
            id="pw-force"
            label="Forzar cambio en el próximo inicio"
            description="El usuario deberá elegir una contraseña nueva al iniciar sesión."
            checked={forceChange}
            onCheckedChange={setForceChange}
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={updateMut.isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!valid || updateMut.isPending}>
              {updateMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Guardar contraseña
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Personalización: toggles operativos (v2.2) ====================

function BrandingSwitches() {
  const qc = useQueryClient();
  const settingsQ = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<SettingsFlagsResponse>("/api/settings"),
  });

  // Overrides locales para respuesta inmediata hasta que refresca el GET
  const [local, setLocal] = useState<{ demo?: boolean; notify?: boolean }>({});

  const demo = local.demo ?? settingsQ.data?.show_demo_credentials ?? true;
  const notify = local.notify ?? settingsQ.data?.notify_agents_email ?? false;
  const notifyVisible = settingsQ.isSuccess && settingsQ.data.notify_agents_email !== undefined;

  const saveMut = useMutation({
    mutationFn: (patch: { demo?: boolean; notify?: boolean }) =>
      apiPut<unknown>("/api/settings", {
        ...(patch.demo !== undefined ? { show_demo_credentials: patch.demo } : {}),
        ...(patch.notify !== undefined ? { notify_agents_email: patch.notify } : {}),
      }),
    onSuccess: () => {
      toast.success("Ajuste guardado");
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e: Error) => {
      toast.error(e.message);
      setLocal({}); // revierte al valor del servidor
    },
  });

  const toggle = (key: "demo" | "notify", value: boolean) => {
    setLocal((l) => ({ ...l, [key]: value }));
    saveMut.mutate({ [key]: value });
  };

  return (
    <section className="space-y-4" aria-label="Ajustes del acceso y notificaciones">
      <Separator />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Acceso y notificaciones
          </CardTitle>
          <CardDescription>
            Ajustes operativos de la pantalla de acceso y de los avisos por correo a los agentes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {settingsQ.isLoading ? (
            <>
              <Skeleton className="h-[4.5rem] w-full rounded-lg" aria-hidden="true" />
              <Skeleton className="h-[4.5rem] w-full rounded-lg" aria-hidden="true" />
            </>
          ) : settingsQ.isError ? (
            <p
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {settingsQ.error instanceof Error ? settingsQ.error.message : "No se pudieron cargar los ajustes."}
            </p>
          ) : (
            <>
              <SwitchRow
                id="setting-demo-credentials"
                label="Mostrar credenciales demo en el login"
                description="Muestra la tarjeta con usuarios y contraseñas de demostración en la pantalla de acceso. Desactívalo en producción."
                checked={demo}
                disabled={saveMut.isPending}
                onCheckedChange={(v) => toggle("demo", v)}
              />
              {notifyVisible && (
                <SwitchRow
                  id="setting-notify-agents"
                  label="Notificar a agentes por correo"
                  description="Envía además un correo a los agentes en tickets nuevos, asignaciones, transferencias y escalamientos (requiere SMTP activo)."
                  checked={notify}
                  disabled={saveMut.isPending}
                  onCheckedChange={(v) => toggle("notify", v)}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

// ==================== Tab: Correo SMTP (v2.2) ====================

interface SmtpFormState {
  enabled: boolean;
  host: string;
  port: string;
  security: SmtpConfig["smtp_security"];
  user: string;
  password: string;
  fromName: string;
  fromEmail: string;
  hasPassword: boolean;
}

const PRESET_LABELS: Record<string, string> = {
  gmail: "Gmail",
  m365: "Microsoft 365",
  generic: "Propio",
};

function SmtpTab() {
  const qc = useQueryClient();
  const smtpQ = useQuery({
    queryKey: ["smtp"],
    queryFn: () => apiGet<SmtpResponse>("/api/admin/smtp"),
  });

  const [form, setForm] = useState<SmtpFormState | null>(null);
  const [presetKey, setPresetKey] = useState<string | null>(null);

  // Inicializa el borrador cuando llegan los datos (una sola vez, sin pisar ediciones)
  if (smtpQ.data && !form) {
    const { smtp, presets } = smtpQ.data;
    setForm({
      enabled: smtp.smtp_enabled,
      host: smtp.smtp_host,
      port: String(smtp.smtp_port ?? 587),
      security: smtp.smtp_security,
      user: smtp.smtp_user,
      password: "",
      fromName: smtp.smtp_from_name,
      fromEmail: smtp.smtp_from_email,
      hasPassword: smtp.has_password,
    });
    // Detecta el preset por host para mostrar su hint
    const match = Object.entries(presets).find(([, p]) => p.host && p.host === smtp.smtp_host);
    setPresetKey(match ? match[0] : null);
  }

  const presets = smtpQ.data?.presets ?? {};

  const saveMut = useMutation({
    mutationFn: (f: SmtpFormState) =>
      apiPut<{ ok: boolean }>("/api/admin/smtp", {
        smtp_enabled: f.enabled,
        smtp_host: f.host.trim(),
        smtp_port: Number(f.port),
        smtp_security: f.security,
        smtp_user: f.user.trim(),
        // La contraseña solo se envía si el admin escribe una ("" → sin cambios)
        ...(f.password ? { smtp_password: f.password } : {}),
        smtp_from_name: f.fromName.trim(),
        smtp_from_email: f.fromEmail.trim(),
      }),
    onSuccess: () => {
      toast.success("Configuración SMTP guardada");
      setForm((f) => (f ? { ...f, password: "", hasPassword: f.hasPassword || Boolean(f.password) } : f));
      qc.invalidateQueries({ queryKey: ["smtp"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Correo de prueba con la configuración GUARDADA
  const [testOpen, setTestOpen] = useState(false);
  const [testTo, setTestTo] = useState("");
  const testMut = useMutation({
    mutationFn: (to: string) =>
      apiPost<{ ok: boolean; simulated: boolean; message: string }>("/api/admin/smtp/test", { to }),
    onSuccess: (d) => {
      toast.success(d.message);
      setTestOpen(false);
      setTestTo("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const set = <K extends keyof SmtpFormState>(key: K, value: SmtpFormState[K]) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  const applyPreset = (key: string) => {
    const p = presets[key];
    if (!p || !form) return;
    setPresetKey(key);
    setForm({
      ...form,
      host: p.host || form.host, // «Propio» no impone host
      port: String(p.port),
      security: p.security,
    });
  };

  const handleSave = () => {
    if (!form) return;
    const port = Number(form.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast.error("El puerto debe ser un número entre 1 y 65535");
      return;
    }
    if (form.enabled && !form.host.trim()) {
      toast.error("Indica el servidor (host) para activar SMTP");
      return;
    }
    if (form.enabled && !form.fromEmail.trim()) {
      toast.error("Indica el correo remitente (from) para activar SMTP");
      return;
    }
    saveMut.mutate(form);
  };

  const handleTest = (e: FormEvent) => {
    e.preventDefault();
    if (!testTo.trim()) return;
    testMut.mutate(testTo.trim());
  };

  if (smtpQ.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-[30rem] w-full rounded-xl" />
      </div>
    );
  }

  if (smtpQ.isError || !form) {
    return (
      <EmptyState
        icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
        title="Error al cargar la configuración SMTP"
        description={smtpQ.error instanceof Error ? smtpQ.error.message : "Inténtalo de nuevo."}
        action={
          <Button variant="outline" onClick={() => smtpQ.refetch()}>
            <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
          </Button>
        }
      />
    );
  }

  const presetHint = presetKey ? presets[presetKey]?.hint : null;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Server className="h-4 w-4 text-primary" aria-hidden="true" />
            Servidor de correo saliente
          </CardTitle>
          <CardDescription>
            Configura el SMTP que usa Nexo TI para notificaciones y respuestas por correo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <SwitchRow
            id="smtp-enabled"
            label="SMTP activado"
            description={form.enabled
              ? "Los correos salientes se envían a través de este servidor."
              : "Desactivado: los correos solo quedan registrados en el log (modo simulado)."}
            checked={form.enabled}
            onCheckedChange={(v) => set("enabled", v)}
          />

          {/* Presets de proveedores: aplican host/puerto/seguridad sin guardar */}
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Proveedores rápidos</p>
            <div className="flex flex-wrap items-center gap-2">
              {Object.keys(presets).map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant={presetKey === key ? "default" : "outline"}
                  size="sm"
                  aria-pressed={presetKey === key}
                  onClick={() => applyPreset(key)}
                >
                  {PRESET_LABELS[key] ?? presets[key].label}
                </Button>
              ))}
            </div>
            {presetHint && <p className="text-xs text-muted-foreground">{presetHint}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Servidor (host) *" htmlFor="smtp-host">
              <Input
                id="smtp-host"
                value={form.host}
                onChange={(e) => set("host", e.target.value)}
                placeholder="smtp.gmail.com"
                autoComplete="off"
              />
            </FormField>

            <FormField label="Puerto *" htmlFor="smtp-port">
              <Input
                id="smtp-port"
                type="number"
                min={1}
                max={65535}
                value={form.port}
                onChange={(e) => set("port", e.target.value)}
                placeholder="587"
              />
            </FormField>

            <FormField label="Seguridad *" htmlFor="smtp-security">
              <Select
                value={form.security}
                onValueChange={(v) => set("security", v as SmtpConfig["smtp_security"])}
              >
                <SelectTrigger id="smtp-security" aria-label="Seguridad de la conexión">
                  <SelectValue placeholder="Selecciona la seguridad" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{SMTP_SECURITY_LABELS.none}</SelectItem>
                  <SelectItem value="ssl">{SMTP_SECURITY_LABELS.ssl}</SelectItem>
                  <SelectItem value="starttls">{SMTP_SECURITY_LABELS.starttls}</SelectItem>
                </SelectContent>
              </Select>
            </FormField>

            <FormField label="Usuario" htmlFor="smtp-user">
              <Input
                id="smtp-user"
                value={form.user}
                onChange={(e) => set("user", e.target.value)}
                placeholder="cuenta@dominio.com"
                autoComplete="off"
              />
            </FormField>

            <FormField
              label="Contraseña"
              htmlFor="smtp-password"
              hint={form.hasPassword
                ? "Ya hay una guardada: escribe una nueva solo si quieres cambiarla."
                : "Sin guardar todavía. Gmail requiere contraseña de aplicación."}
            >
              <PasswordInputField
                id="smtp-password"
                value={form.password}
                onChange={(e) => set("password", e.target.value)}
                placeholder={form.hasPassword ? "•••••• (sin cambios)" : "Contraseña del SMTP"}
                autoComplete="new-password"
              />
            </FormField>

            <FormField label="Nombre del remitente" htmlFor="smtp-from-name">
              <Input
                id="smtp-from-name"
                value={form.fromName}
                onChange={(e) => set("fromName", e.target.value)}
                placeholder="Nexo TI"
                maxLength={120}
              />
            </FormField>

            <FormField label="Correo remitente (from) *" htmlFor="smtp-from-email">
              <Input
                id="smtp-from-email"
                type="email"
                value={form.fromEmail}
                onChange={(e) => set("fromEmail", e.target.value)}
                placeholder="nexoti@empresa.com"
              />
            </FormField>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={handleSave} disabled={saveMut.isPending}>
              {saveMut.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-4 w-4" aria-hidden="true" />
              )}
              Guardar
            </Button>
            <Button variant="outline" onClick={() => setTestOpen(true)}>
              <Send className="h-4 w-4" aria-hidden="true" /> Enviar correo de prueba
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Enviar correo de prueba</DialogTitle>
            <DialogDescription>
              Envía un correo con la configuración SMTP guardada para verificar que el servidor responde.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={handleTest}>
            <FormField label="Destinatario *" htmlFor="smtp-test-to">
              <Input
                id="smtp-test-to"
                type="email"
                required
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="destino@empresa.com"
              />
            </FormField>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTestOpen(false)} disabled={testMut.isPending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={testMut.isPending || !testTo.trim()}>
                {testMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Enviar prueba
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
