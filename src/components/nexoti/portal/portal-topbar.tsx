"use client";
// Nexo TI — Portal del cliente · barra superior (v4.4.2, RF-100/T208)
// Encabezado sticky con: identidad de marca (useBranding → /api/settings), nav
// principal de 5 secciones (fila compacta y deslizable en móvil — sin overflow
// horizontal), badge en vivo del estado del sistema (GET /api/issues, mismo
// queryKey que la página de estado → una sola petición) y zona de sesión:
// botón "Iniciar sesión" (abre el diálogo de auth) o chip de usuario con menú
// (correo + cerrar sesión). El personal TI que visita el portal conserva el
// botón opcional "Volver a la consola" (RF-99).
import { useQuery } from "@tanstack/react-query";
import {
  Activity, ArrowLeft, BookOpen, ChevronDown, Home, Inbox, LogIn, LogOut,
  Ticket as TicketIcon,
} from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
// (v4.5.1, RF-129) ayuda contextual del portal (nivel 2) — solo con sesión:
// las APIs de ayuda la exigen; el portal anónimo conserva su sección «Ayuda» (KB)
import { ContextualHelp } from "@/components/nexoti/help/contextual-help";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { apiGet, initials } from "@/lib/nexoti/api";
import type { AuthUser } from "@/lib/nexoti/use-auth";
import type { BrandingSettings } from "@/lib/nexoti/branding";
import type { Issue, ListResponse } from "@/lib/nexoti/types";
import { cn } from "@/lib/utils";
import type { PortalSection } from "./portal-shared";

const NAV_ITEMS: { id: PortalSection; label: string; icon: typeof Home }[] = [
  { id: "inicio", label: "Inicio", icon: Home },
  { id: "nuevo", label: "Nuevo ticket", icon: TicketIcon },
  { id: "tickets", label: "Mis tickets", icon: Inbox },
  { id: "estado", label: "Estado", icon: Activity },
  { id: "ayuda", label: "Ayuda", icon: BookOpen },
];

interface PortalTopbarProps {
  settings: BrandingSettings;
  section: PortalSection;
  onNavigate: (s: PortalSection) => void;
  session: AuthUser | null;
  authLoading: boolean;
  onLogin: () => void;
  onLogout: () => void;
  onBackToConsole?: () => void;
}

export function PortalTopbar({
  settings, section, onNavigate, session, authLoading, onLogin, onLogout, onBackToConsole,
}: PortalTopbarProps) {
  // Badge de estado del sistema: misma key que la página de estado (dedup de
  // react-query) con refresco por minuto.
  const issuesQ = useQuery({
    queryKey: ["portal-issues"],
    queryFn: () => apiGet<ListResponse<Issue>>("/api/issues"),
    refetchInterval: 60_000,
  });
  const activeIssues = (issuesQ.data?.data ?? []).filter((i) => i.status !== "resuelto").length;

  return (
    <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      {/* Fila 1: marca + estado del sistema + sesión */}
      <div className="mx-auto flex h-16 max-w-5xl items-center gap-3 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate("inicio")}
          className="flex min-w-0 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Ir al inicio de ${settings.company_name}`}
        >
          {settings.logo_dataurl ? (
            <img
              src={settings.logo_dataurl}
              alt={`Logo de ${settings.company_name}`}
              className="h-9 w-9 shrink-0 rounded-lg object-contain"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--brand)] text-sm font-black tracking-tight text-white dark:bg-[var(--brand-bright)]"
            >
              {initials(settings.company_name) || "NX"}
            </span>
          )}
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-bold">{settings.company_name}</span>
            <span className="block truncate text-[11px] text-muted-foreground">
              Portal del cliente · {settings.footer_text}
            </span>
          </span>
        </button>

        <div className="ml-auto flex items-center gap-2">
          {/* Estado del sistema (clic → página de estado) */}
          <button
            type="button"
            onClick={() => onNavigate("estado")}
            aria-label={
              issuesQ.isLoading
                ? "Consultando estado de los sistemas"
                : activeIssues === 0
                  ? "Todos los sistemas operativos. Ver página de estado"
                  : `${activeIssues} ${activeIssues === 1 ? "incidente activo" : "incidentes activos"}. Ver página de estado`
            }
            className="hidden items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
          >
            {issuesQ.isLoading ? (
              <Skeleton className="h-2 w-2 rounded-full" />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  "h-2 w-2 rounded-full",
                  activeIssues === 0 ? "bg-nx-success" : "bg-nx-warning"
                )}
              />
            )}
            <span
              className={cn(
                "max-w-28 truncate",
                activeIssues === 0 ? "text-nx-success" : "text-nx-warning"
              )}
            >
              {issuesQ.isLoading
                ? "Verificando…"
                : activeIssues === 0
                  ? "Sistemas operativos"
                  : `${activeIssues} ${activeIssues === 1 ? "incidente" : "incidentes"}`}
            </span>
          </button>

          {/* RF-99: el personal TI puede volver a la consola; el cliente no. */}
          {onBackToConsole && (
            <Button variant="outline" size="sm" onClick={onBackToConsole} className="shrink-0">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Volver a la consola</span>
              <span className="sm:hidden">Consola</span>
            </Button>
          )}

          {/* Sesión: chip de usuario o "Iniciar sesión" */}
          {authLoading ? (
            <Skeleton className="h-9 w-24 rounded-md" aria-hidden="true" />
          ) : session ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="h-11 gap-2 px-2 sm:px-2.5"
                  aria-label={`Menú de cuenta de ${session.name}`}
                >
                  <Avatar className="size-8">
                    <AvatarFallback className="bg-[var(--brand)] text-xs font-bold text-white dark:bg-[var(--brand-bright)]">
                      {initials(session.name)}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-28 truncate text-sm font-medium sm:inline">
                    {session.name}
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <p className="truncate text-sm font-semibold">{session.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{session.email}</p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => onNavigate("tickets")}
                  className="min-h-9 cursor-pointer"
                >
                  <Inbox className="h-4 w-4" aria-hidden="true" />
                  Mis tickets
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onLogout}
                  className="min-h-9 cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Cerrar sesión
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button size="sm" onClick={onLogin} className="h-9 shrink-0">
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Iniciar sesión</span>
              <span className="sm:hidden">Entrar</span>
            </Button>
          )}
        </div>
      </div>

      {/* Fila 2: nav principal — deslizable en móvil (touch targets de 44px) */}
      <nav aria-label="Secciones del portal" className="border-t bg-background/60">
        <ul
          className="mx-auto flex max-w-5xl items-center gap-1 overflow-x-auto px-4 py-2 [scrollbar-width:none] sm:justify-center sm:px-6 [&::-webkit-scrollbar]:hidden"
        >
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            return (
              <li key={item.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "bg-[var(--brand)] text-white shadow-sm dark:bg-[var(--brand-bright)] dark:text-[#042556]"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                  {item.label}
                </button>
              </li>
            );
          })}
          {/* (v4.5.1, RF-129) botón de ayuda contextual del portal: explica
              dónde está el cliente y qué puede hacer aquí, según su sesión. */}
          {session && (
            <li className="ml-auto shrink-0 sm:ml-2">
              <ContextualHelp modulo="portal" />
            </li>
          )}
        </ul>
      </nav>
    </header>
  );
}
