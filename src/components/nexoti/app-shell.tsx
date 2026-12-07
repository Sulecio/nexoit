"use client";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { APP_TAGLINE, APP_VERSION_LABEL } from "@/lib/nexoti/version";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Toaster } from "@/components/ui/sonner";
import {
  LayoutDashboard, Ticket as TicketIcon, MonitorSmartphone, Server, ClipboardList,
  KeyRound, Keyboard, Building2, BarChart3, Settings, Menu, Moon, Sun, Users, ChevronDown, LogOut, CircleHelp,
  BookOpen, Siren, Boxes, MessagesSquare, Network, SlidersHorizontal, Radar,
} from "lucide-react";
import { useTheme } from "next-themes";
import { SettingsMenu } from "@/components/nexoti/settings-menu";
import { NotificationsBell } from "@/components/nexoti/notifications-bell";
import { ChangePasswordDialog } from "@/components/nexoti/change-password-dialog";
import { UserPreferencesDialog } from "@/components/nexoti/user-preferences-dialog";
// (v4.5.0, RF-119) atajos de teclado globales (listener "g"+tecla y "?") y
// hoja de consulta asociada, montados junto al resto de diálogos del shell.
import { useAppHotkeys } from "@/lib/nexoti/use-hotkeys";
import { KeyboardShortcutsSheet } from "@/components/nexoti/keyboard-shortcuts";
// (v3.0, RF-63) badge de no leídos del chat en la navegación
import { ChatNavBadge } from "@/components/nexoti/chat/nav-badge";
// (v4.0, RF-70) widget de chat flotante persistente (solo personal TI)
import { FloatingChat } from "@/components/nexoti/chat/floating-chat";
import { initials } from "@/lib/nexoti/api";
import type { AuthUser } from "@/lib/nexoti/use-auth";

export type ViewId =
  | "dashboard" | "tickets" | "chat" | "issues" | "assets" | "inventory" | "infrastructure" | "projects"
  | "access" | "suppliers" | "kb" | "orgs" | "reports" | "admin" | "diagnostics"
  // (v4.5.1, RF-128) Centro de ayuda — visible a los tres roles de la consola
  | "help";

export interface ViewDef {
  id: ViewId;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
}

export const VIEWS: ViewDef[] = [
  { id: "dashboard", label: "Panel", description: "Indicadores generales del departamento", icon: LayoutDashboard, group: "Operación" },
  { id: "tickets", label: "Mesa de servicio", description: "Incidentes, solicitudes y cambios", icon: TicketIcon, group: "Operación" },
  // (v3.0, RF-63) chat interno en tiempo real — solo personal TI (el ítem se
  // oculta para solicitantes: ellos usan el widget del portal del cliente)
  { id: "chat", label: "Chat", description: "Mensajería interna del equipo en tiempo real", icon: MessagesSquare, group: "Operación" },
  { id: "issues", label: "Incidencias", description: "Incidentes mayores y página de estado del sistema", icon: Siren, group: "Operación" },
  { id: "projects", label: "Proyectos y tareas", description: "Trabajos, mantenimientos y planificación", icon: ClipboardList, group: "Operación" },
  { id: "assets", label: "Activos", description: "Catálogo de activos tecnológicos de la empresa", icon: MonitorSmartphone, group: "Recursos" },
  // (v5.1, RF-194/196/198/199) Inventario vivo: descubrimiento con agentes,
  // cola de fusión de duplicados y panel de cobertura. El catálogo pasa a
  // llamarse «Activos» para distinguirlo de este módulo de descubrimiento.
  { id: "inventory", label: "Inventario", description: "Descubrimiento con agentes, fusión de duplicados y cobertura", icon: Radar, group: "Recursos" },
  { id: "infrastructure", label: "Infraestructura", description: "Servidores, aplicaciones y servicios", icon: Server, group: "Recursos" },
  // (v4.1.1, RF-77) módulo de diagnósticos de red — solo personal TI (el
  // solicitante no lo ve: el API además lo exige con 403)
  { id: "diagnostics", label: "Diagnósticos", description: "Velocidad, herramientas de red y escáner IP", icon: Network, group: "Recursos" },
  { id: "access", label: "Accesos", description: "Solicitudes de acceso y permisos", icon: KeyRound, group: "Recursos" },
  { id: "suppliers", label: "Proveedores", description: "Contratos, licencias y compras", icon: Boxes, group: "Gestión" },
  { id: "kb", label: "Base de conocimiento", description: "Artículos, FAQ y documentación de soporte", icon: BookOpen, group: "Gestión" },
  { id: "orgs", label: "Organizaciones", description: "Empresas clientes, cuentas y usuarios", icon: Building2, group: "Gestión" },
  { id: "reports", label: "Reportes", description: "Reportes gerenciales y exportación", icon: BarChart3, group: "Gestión" },
  { id: "admin", label: "Administración", description: "Sedes, departamentos y usuarios", icon: Settings, group: "Sistema" },
  // (v4.5.1, RF-128) Centro de ayuda y documentación integrada: manual por
  // módulos, búsqueda, glosario y novedades. Transversal a todos los roles.
  { id: "help", label: "Ayuda", description: "Manual, glosario y documentación del sistema", icon: CircleHelp, group: "Sistema" },
];

const GROUPS = ["Operación", "Recursos", "Gestión", "Sistema"];

/**
 * Matriz de acceso por rol (v4.4.2, RF-99): qué vistas de la consola puede
 * ver cada rol en la navegación. Antes el agente veía TODO (incluidos los
 * reportes gerenciales y el panel de Administración — error grave reportado)
 * y el solicitante solo perdía chat/diagnósticos pero conservaba vistas con
 * datos globales. Nota: al solicitante se le redirige al portal (page.tsx);
 * esta matriz es la defensa en profundidad de la consola.
 */
const VIEW_ROLES: Record<ViewId, readonly string[]> = {
  dashboard: ["admin", "agente"],
  // El solicitante conserva mesa/incidencias/KB como respaldo (las APIs ya
  // filtran: /api/tickets solo devuelve SUS tickets; issues/kb son públicas).
  tickets: ["admin", "agente", "solicitante"],
  chat: ["admin", "agente"],
  issues: ["admin", "agente", "solicitante"],
  projects: ["admin", "agente"],
  assets: ["admin", "agente"],
  // (v5.1) el inventario vivo es del personal TI: el panel para todos,
  // fusiones y agentes requieren admin (las APIs lo exigen).
  inventory: ["admin", "agente"],
  infrastructure: ["admin", "agente"],
  diagnostics: ["admin", "agente"],
  access: ["admin", "agente"],
  suppliers: ["admin", "agente"],
  kb: ["admin", "agente", "solicitante"],
  orgs: ["admin", "agente"],
  // Gerencia y configuración: SOLO administradores (Punto 5).
  reports: ["admin"],
  admin: ["admin"],
  // (v4.5.1, RF-128) el centro de ayuda es transversal: cualquier rol de la
  // consola puede consultarlo (el contenido ya filtra por rol y tipo).
  help: ["admin", "agente", "solicitante"],
};

/** ¿El rol puede ver esta vista? (sin rol → no) */
export function canViewView(view: ViewId, role: string | undefined | null): boolean {
  return !!role && VIEW_ROLES[view]?.includes(role) === true;
}

function Logo() {
  return (
    <div className="flex items-center gap-2.5 px-1">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#2e5db8] to-[#042556] text-sm font-black tracking-tight text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
        NX
      </div>
      <div className="leading-tight">
        <p className="text-sm font-bold text-white">Nexo TI</p>
        <p className="text-[11px] leading-tight text-sidebar-foreground/70">{APP_TAGLINE}</p>
      </div>
    </div>
  );
}

function NavLinks({ active, onNavigate, onPick, role }: {
  active: ViewId;
  onNavigate: (v: ViewId) => void;
  onPick?: () => void;
  role?: string;
}) {
  // v4.4.2 (RF-99): la navegación se filtra con la matriz VIEW_ROLES — el
  // agente ya no ve Reportes gerenciales ni Administración; el solicitante
  // (redirigido al portal, defensa en profundidad) solo ve sus propios
  // tickets, incidencias públicas y la base de conocimiento.
  const visibles = VIEWS.filter((v) => role === "admin" || VIEW_ROLES[v.id].includes(role ?? ""));
  return (
    <nav aria-label="Navegación principal" className="flex flex-col gap-5">
      {GROUPS.map((g) => (
        <div key={g}>
          <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/50">{g}</p>
          <div className="flex flex-col gap-0.5">
            {visibles.filter((v) => v.group === g).map((v) => {
              const isActive = active === v.id;
              return (
                <button
                  key={v.id}
                  onClick={() => { onNavigate(v.id); onPick?.(); }}
                  className={cn(
                    "relative flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-sm font-medium transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/80 focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar",
                    isActive
                      ? "bg-white/10 text-white"
                      : "text-sidebar-foreground/80 hover:bg-white/5 hover:text-white"
                  )}
                  aria-current={isActive ? "page" : undefined}
                >
                  {isActive && (
                    <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-white" />
                  )}
                  <v.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{v.label}</span>
                  {v.id === "chat" && <ChatNavBadge />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter({ onOpenPortal, onAction, onOpenShortcuts }: {
  onOpenPortal?: () => void;
  onAction?: () => void;
  /** (v4.5.0, RF-119) abre la hoja de atajos de teclado — vía de ratón. */
  onOpenShortcuts?: () => void;
}) {
  return (
    <div className="space-y-3 border-t border-sidebar-border pt-3">
      {onOpenPortal && (
        <button
          onClick={() => { onOpenPortal(); onAction?.(); }}
          title="Vista del portal del cliente (abrir tickets y consultar estado)"
          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 text-sm font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/80"
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          Portal del cliente
        </button>
      )}
      {/* (v4.5.0, RF-119) acceso de ratón a la hoja de atajos: mismo tamaño
          y tratamiento de foco que los enlaces de navegación. */}
      {onOpenShortcuts && (
        <button
          type="button"
          onClick={() => { onOpenShortcuts(); onAction?.(); }}
          aria-label="Ver atajos de teclado"
          title="Atajos de teclado (?)"
          className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring/80 focus-visible:ring-offset-1 focus-visible:ring-offset-sidebar"
        >
          <Keyboard className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Atajos</span>
          <kbd
            aria-hidden="true"
            className="ml-auto rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sidebar-foreground/60"
          >
            ?
          </kbd>
        </button>
      )}
      <div className="flex items-center justify-between px-2 pb-1 text-[11px] text-sidebar-foreground/60">
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_0_3px_rgba(52,211,153,0.2)]"
          />
          En línea
        </span>
        <span>{APP_VERSION_LABEL}</span>
      </div>
    </div>
  );
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      aria-label="Cambiar tema"
      className="size-11 text-muted-foreground hover:text-foreground sm:size-9"
    >
      <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" aria-hidden="true" />
      <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" aria-hidden="true" />
    </Button>
  );
}

/** Chip de cuenta con menú desplegable: identidad, preferencias y contraseña. */
function UserMenu({ session, onChangePassword }: {
  session?: AuthUser | null;
  onChangePassword: () => void;
}) {
  const name = session?.name ?? "Invitado";
  const role = session?.role ?? "—";
  // (v4.5.0, RF-122) Preferencias del usuario: firma, notificaciones e idioma
  const [prefsOpen, setPrefsOpen] = useState(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={`${name} · ${role}`}
          aria-label={`Menú de cuenta de ${name}`}
          className="hidden items-center gap-2 rounded-full border bg-card py-1 pl-1 pr-2.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 md:flex"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
            {initials(name)}
          </span>
          <span className="max-w-36 truncate text-sm font-medium">{name}</span>
          {session?.isRoot ? (
            <Badge
              variant="outline"
              title="Superadministrador del sistema"
              className="px-1.5 py-0 text-[10px] font-bold tracking-wide"
            >
              ROOT
            </Badge>
          ) : null}
          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium text-foreground">{name}</p>
          <p className="truncate text-xs font-normal text-muted-foreground">
            {session?.email ?? role}
          </p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setPrefsOpen(true)}>
          <SlidersHorizontal aria-hidden="true" />
          Preferencias
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onChangePassword()}>
          <KeyRound aria-hidden="true" />
          Cambiar mi contraseña
        </DropdownMenuItem>
      </DropdownMenuContent>
      {(typeof window !== "undefined") && (
        <UserPreferencesDialog open={prefsOpen} onOpenChange={setPrefsOpen} />
      )}
    </DropdownMenu>
  );
}

export function AppShell({ active, onNavigate, onOpenPortal, session, onLogout, onSessionRefresh, children }: {
  active: ViewId;
  onNavigate: (v: ViewId) => void;
  onOpenPortal?: () => void;
  session?: AuthUser | null;
  onLogout?: () => void;
  /** Relee /api/auth/me (v4.4.2, RF-98): tras un cambio de contraseña el flag
   *  mustChangePassword vive en la BD y la sesión en memoria queda obsoleta —
   *  sin este refresco el diálogo forzado reaparecía al volver del portal. */
  onSessionRefresh?: () => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const current = VIEWS.find((v) => v.id === active)!;

  // Cambio de contraseña: "pwdOpen" cubre la apertura voluntaria (menú de
  // cuenta) y el modo forzado se DERIVA de session.mustChangePassword (sin
  // efecto — setState-in-effect lo veta el lint). Mientras la sesión exija el
  // cambio, el diálogo se muestra en modo bloqueante y solo se libera al
  // completarlo (onDone activa el cerrojo "pwdForcedDone").
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdForcedDone, setPwdForcedDone] = useState(false);
  const pwdForced = session?.mustChangePassword === true && !pwdForcedDone;

  // (v4.5.0, RF-119) Atajos de teclado globales: el listener único de window
  // vive en el hook (instalado una sola vez, aquí en el shell). La navegación
  // g+tecla pasa por este envoltorio para respetar la matriz de permisos
  // (v4.4.2, RF-99): si la vista no existe en VIEWS o el rol no puede verla,
  // se ignora en silencio. La hoja se abre con "?" o con el botón del sidebar.
  const { sheetOpen, setSheetOpen } = useAppHotkeys({
    onNavigate: (view) => {
      const def = VIEWS.find((v) => v.id === view);
      if (!def || !canViewView(def.id, session?.role)) return;
      onNavigate(def.id);
    },
  });

  return (
    <div className="flex min-h-screen bg-background">
      {/* Sidebar escritorio — chrome de marca navy en ambos temas */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-sidebar p-3 lg:flex">
        <div className="px-1 pb-4 pt-1">
          <Logo />
        </div>
        <div className="mb-4 h-px bg-sidebar-border" aria-hidden="true" />
        <div className="flex-1 overflow-y-auto">
          <NavLinks active={active} onNavigate={onNavigate} role={session?.role} />
        </div>
        <SidebarFooter
          onOpenPortal={session?.isRoot === true ? onOpenPortal : undefined}
          onOpenShortcuts={() => setSheetOpen(true)}
        />
      </aside>

      {/* Contenido */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b bg-card/80 backdrop-blur supports-[backdrop-filter]:bg-card/60">
          <div className="mx-auto flex h-14 w-full max-w-[1600px] items-center gap-2 px-4 md:px-8">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 lg:hidden" aria-label="Abrir menú">
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="left"
                className="w-72 gap-0 border-sidebar-border bg-sidebar p-3 text-sidebar-foreground [&>button]:text-sidebar-foreground/80 [&>button:hover]:bg-white/10 [&>button:hover]:text-white"
              >
                <SheetTitle className="sr-only">Menú de navegación</SheetTitle>
                <SheetDescription className="sr-only">
                  Navegación principal de la consola agrupada por módulos.
                </SheetDescription>
                <div className="px-1 pb-4 pt-1">
                  <Logo />
                </div>
                <div className="mb-4 h-px bg-sidebar-border" aria-hidden="true" />
                <div className="flex-1 overflow-y-auto">
                  <NavLinks active={active} onNavigate={onNavigate} onPick={() => setMobileOpen(false)} role={session?.role} />
                </div>
                <SidebarFooter
                  onOpenPortal={session?.isRoot === true ? onOpenPortal : undefined}
                  onAction={() => setMobileOpen(false)}
                  onOpenShortcuts={() => setSheetOpen(true)}
                />
              </SheetContent>
            </Sheet>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{current.label}</p>
              <p className="hidden truncate text-xs text-muted-foreground sm:block">{current.description}</p>
            </div>
            <SettingsMenu session={session ? { name: session.name, role: session.role } : null} />
            <NotificationsBell />
            <ThemeToggle />
            <UserMenu session={session} onChangePassword={() => setPwdOpen(true)} />
            {onLogout && (
              <Button
                variant="ghost"
                size="icon"
                onClick={onLogout}
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
                className="size-11 text-muted-foreground hover:text-foreground sm:size-9"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1">
          <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 px-4 py-6 md:px-8">
            {children}
          </div>
        </main>

        <footer className="mt-auto border-t bg-card/60">
          <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-1 px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between md:px-8">
            <p>Nexo TI — Plataforma integral de gestión tecnológica</p>
            <p>Departamento de Informática</p>
          </div>
        </footer>

        {/* Cambio de contraseña: forzado (mustChangePassword de la sesión) o
            voluntario (item "Cambiar mi contraseña" del menú de cuenta). */}
        <ChangePasswordDialog
          open={pwdOpen || pwdForced}
          forced={pwdForced}
          onDone={() => {
            setPwdOpen(false);
            if (pwdForced) setPwdForcedDone(true);
            // v4.4.2 (RF-98): relee la sesión para que mustChangePassword=false
            // quede reflejado en memoria; sin esto, el latch local se perdía al
            // ir al portal (AppShell se desmonta) y el diálogo volvía a pedir
            // el cambio aunque ya se hubiera completado.
            onSessionRefresh?.();
          }}
        />

        {/* (v4.5.0, RF-119) Hoja de atajos de teclado: se abre con "?" o con
            el botón "Atajos" del pie del sidebar. */}
        <KeyboardShortcutsSheet open={sheetOpen} onOpenChange={setSheetOpen} />

        {/* Viewport de sonner: los toasts de la consola (campana, cambio de
            contraseña, vistas existentes) se montan junto al shell. */}
        <Toaster />
      </div>

      {/* (v4.0, RF-70) Chat flotante persistente: montado al nivel del shell
          (hermano del contenido, FUERA del switch de vistas) para sobrevivir
          los cambios de módulo. Solo personal TI — los solicitantes usan el
          widget de soporte del portal. Complementa (no reemplaza) la vista
          completa de Chat de la navegación. */}
      {session?.role !== "solicitante" && (
        <FloatingChat currentViewId={active} currentViewLabel={current.label} />
      )}
    </div>
  );
}
