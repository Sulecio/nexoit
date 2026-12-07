"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { AppShell, canViewView, type ViewId } from "@/components/nexoti/app-shell";
// v5.1.5 (RF-211) — Code-splitting por vista: las 16 vistas de la consola y el
// portal se cargan BAJO DEMANDA (next/dynamic, sin SSR — la app ya es un SPA
// cliente con splash de carga). ANTES: TODO el árbol (18k+ LOC de vistas +
// recharts + framer-motion + react-markdown + dnd) viajaba en el bundle
// inicial — la pantalla de login evaluaba la consola entera antes de poder
// escribir una contraseña. AHORA: el primer paint solo trae shell + login;
// cada vista llega en su propio chunk al abrirse, con skeleton de carga.
// Quedan estáticos (flujos de entrada, críticos y pequeños): LoginScreen,
// ResetPasswordScreen y los cerrojos 2FA/contraseña.
import { LoginScreen } from "@/components/nexoti/login-screen";
// (v4.4.4, RF-106) pantalla pública del enlace "olvidé mi clave" (?reset=token)
import { ResetPasswordScreen } from "@/components/nexoti/reset-password-screen";
// (v4.8, RF-159) cerrojo de sesión pendiente de configurar el 2FA (política
// obligatoria dentro de gracia): pantalla completa ANTES de AppShell/Portal
import { TwoFaPendingGate } from "@/components/nexoti/two-fa-pending-gate";
// (v5.0.1, RS-12) cerrojo de sesión pendiente de cambiar contraseña (root con
// clave de fábrica —H-4— o cambio forzado por admin): pantalla completa que
// precede incluso al cerrojo 2FA (ver comentario del render)
import { PasswordPendingGate } from "@/components/nexoti/password-pending-gate";
import { useAuth } from "@/lib/nexoti/use-auth";
// (v4.5.1) store compartido del sistema de ayuda (navegación cruzada)
import { useHelpStore } from "@/lib/nexoti/help-store";

/** Skeleton de carga de vista (mismo lenguaje visual del splash de sesión). */
function VistaCargando({ etiqueta }: { etiqueta: string }) {
  return (
    <div
      className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      <span
        aria-hidden="true"
        className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"
      />
      Cargando {etiqueta}…
    </div>
  );
}

// (v3.0, RF-63) vista de chat interno (la usa el personal TI; el solicitante
// chatea desde el widget de soporte del portal)
const ChatView = dynamic(
  () => import("@/components/nexoti/views/chat-view").then((m) => m.ChatView),
  { ssr: false, loading: () => <VistaCargando etiqueta="el chat interno" /> }
);
const DashboardView = dynamic(
  () => import("@/components/nexoti/views/dashboard-view").then((m) => m.DashboardView),
  { ssr: false, loading: () => <VistaCargando etiqueta="el tablero" /> }
);
const TicketsView = dynamic(
  () => import("@/components/nexoti/views/tickets-view").then((m) => m.TicketsView),
  { ssr: false, loading: () => <VistaCargando etiqueta="la mesa de servicio" /> }
);
// (v5.1, RF-194/196/198/199) vista Inventario: descubrimiento con agentes,
// cola de fusión de duplicados y panel de cobertura (T5117+T5118)
const InventoryView = dynamic(
  () => import("@/components/nexoti/views/inventory-view").then((m) => m.InventoryView),
  { ssr: false, loading: () => <VistaCargando etiqueta="el inventario" /> }
);
const AssetsView = dynamic(
  () => import("@/components/nexoti/views/assets-view").then((m) => m.AssetsView),
  { ssr: false, loading: () => <VistaCargando etiqueta="los activos" /> }
);
const InfrastructureView = dynamic(
  () => import("@/components/nexoti/views/infrastructure-view").then((m) => m.InfrastructureView),
  { ssr: false, loading: () => <VistaCargando etiqueta="la infraestructura" /> }
);
const ProjectsView = dynamic(
  () => import("@/components/nexoti/views/projects-view").then((m) => m.ProjectsView),
  { ssr: false, loading: () => <VistaCargando etiqueta="los proyectos" /> }
);
const AccessView = dynamic(
  () => import("@/components/nexoti/views/access-view").then((m) => m.AccessView),
  { ssr: false, loading: () => <VistaCargando etiqueta="los accesos" /> }
);
const SuppliersView = dynamic(
  () => import("@/components/nexoti/views/suppliers-view").then((m) => m.SuppliersView),
  { ssr: false, loading: () => <VistaCargando etiqueta="los proveedores" /> }
);
const ReportsView = dynamic(
  () => import("@/components/nexoti/views/reports-view").then((m) => m.ReportsView),
  { ssr: false, loading: () => <VistaCargando etiqueta="los reportes" /> }
);
const AdminView = dynamic(
  () => import("@/components/nexoti/views/admin-view").then((m) => m.AdminView),
  { ssr: false, loading: () => <VistaCargando etiqueta="la administración" /> }
);
const KbView = dynamic(
  () => import("@/components/nexoti/views/kb-view").then((m) => m.KbView),
  { ssr: false, loading: () => <VistaCargando etiqueta="la base de conocimiento" /> }
);
const IssuesView = dynamic(
  () => import("@/components/nexoti/views/issues-view").then((m) => m.IssuesView),
  { ssr: false, loading: () => <VistaCargando etiqueta="las incidencias" /> }
);
const OrgsView = dynamic(
  () => import("@/components/nexoti/views/orgs-view").then((m) => m.OrgsView),
  { ssr: false, loading: () => <VistaCargando etiqueta="las organizaciones" /> }
);
// (v4.1.1, RF-77) módulo de diagnósticos de red (velocidad, herramientas, escáner)
const DiagnosticsView = dynamic(
  () => import("@/components/nexoti/views/diagnostics-view").then((m) => m.DiagnosticsView),
  { ssr: false, loading: () => <VistaCargando etiqueta="los diagnósticos" /> }
);
// (v4.5.1, RF-128) Centro de ayuda y documentación integrada
const HelpView = dynamic(
  () => import("@/components/nexoti/views/help-view").then((m) => m.HelpView),
  { ssr: false, loading: () => <VistaCargando etiqueta="el centro de ayuda" /> }
);
// Portal del cliente (solicitante y modo /?portal=1) — el más pesado de los
// públicos (framer-motion): también bajo demanda.
const PortalView = dynamic(
  () => import("@/components/nexoti/portal/portal-view").then((m) => m.PortalView),
  { ssr: false, loading: () => <VistaCargando etiqueta="el portal" /> }
);

const VIEWS: Record<ViewId, React.ComponentType> = {
  dashboard: DashboardView,
  tickets: TicketsView,
  chat: ChatView,
  issues: IssuesView,
  assets: AssetsView,
  inventory: InventoryView,
  infrastructure: InfrastructureView,
  projects: ProjectsView,
  access: AccessView,
  suppliers: SuppliersView,
  kb: KbView,
  orgs: OrgsView,
  reports: ReportsView,
  admin: AdminView,
  diagnostics: DiagnosticsView,
  help: HelpView,
};

export default function Home() {
  const { session, loading, refresh, logout } = useAuth();
  const [view, setView] = useState<ViewId>(() => {
    // (v4.4.4) deep-link ?ticket=…: arranca directo en la vista de tickets para
    // que el detalle se abra en la primera pintura (mismo patrón del modo
    // portal: el splash de carga cubre la diferencia SSR/cliente).
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("ticket")) {
      return "tickets";
    }
    // (v4.7, RF-150) deep-link ?view=…: la vista guardada de tickets también
    // aterriza directo en Mesa de servicio (la vista se restaura cuando las
    // vistas guardadas terminan de cargar — ver tickets-view).
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("view")) {
      return "tickets";
    }
    return "dashboard";
  });
  // v4.4.4 (RF-106): token del enlace de recuperación (?reset=…). Estado aparte
  // del modo portal: el enlace llega por correo y debe mostrar la pantalla de
  // restablecimiento aunque el destinatario sea personal TI o cliente.
  const [resetToken, setResetToken] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const t = new URLSearchParams(window.location.search).get("reset");
    return t && /^[a-f0-9]{20,128}$/i.test(t) ? t : null;
  });
  // v4.4.4 (RF-107) deep-link al detalle de un ticket: ?ticket=TCK-… (botón
  // «abrir en nueva pestaña» del detalle del agente o enlaces compartidos).
  const [initialTicket, setInitialTicket] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const t = new URLSearchParams(window.location.search).get("ticket");
    return t && /^[A-Za-z]{2,4}-\d{2,8}$/.test(t) ? t.toUpperCase() : null;
  });
  // URL del portal del cliente: /?portal=1 o /#portal — arranca directamente en modo portal.
  // Inicializador perezoso: en SSR devuelve "agente", pero la primera pintura es el splash
  // de carga (idéntico en servidor y cliente), así que no hay mismatch de hidratación.
  const [mode, setMode] = useState<"agente" | "portal">(() => {
    if (typeof window === "undefined") return "agente";
    const params = new URLSearchParams(window.location.search);
    return params.get("portal") === "1" || window.location.hash.replace("#", "") === "portal"
      ? "portal"
      : "agente";
  });

  // Mantiene la URL sincronizada con el modo (compartible/recargable):
  // /?portal=1 al entrar al portal, limpia al volver a la consola.
  const enterPortal = () => {
    try {
      window.history.replaceState(null, "", "?portal=1");
    } catch {
      // historial no disponible → la app sigue funcionando solo con estado
    }
    setMode("portal");
  };
  const exitPortal = () => {
    try {
      window.history.replaceState(null, "", window.location.pathname);
    } catch {
      // idem
    }
    // v4.4.2 (RF-98): al volver del portal se relee la sesión — el modo portal
    // desmonta la consola y con ella cualquier estado local (p. ej. el cerrojo
    // del diálogo de cambio forzado); el refresco re-sincroniza los flags
    // reales de la BD (mustChangePassword, rol, usuario) y evita que un cambio
    // ya completado se vuelva a exigir.
    void refresh();
    setMode("agente");
  };

  // Salir del restablecimiento: limpia ?reset= de la URL y vuelve al flujo normal.
  const exitReset = () => {
    try {
      const params = new URLSearchParams(window.location.search);
      params.delete("reset");
      const qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
    } catch {
      // historial no disponible → la app sigue funcionando solo con estado
    }
    setResetToken(null);
  };

  // (v4.4.4) Consumo del deep-link de ticket: limpia ?ticket= de la URL sin
  // tocar el resto de parámetros (portal/reset siguen su curso).
  const consumeInitialTicket = () => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("ticket")) {
        params.delete("ticket");
        const qs = params.toString();
        window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
      }
    } catch {
      // idem
    }
    setInitialTicket(null);
  };

  // (v4.5.1, RF-128/RF-129) navegación cruzada hacia el Centro de ayuda: la
  // ayuda contextual (nivel 2) y los términos (nivel 3) de cualquier vista
  // piden abrir un documento vía useHelpStore; aquí se observa el estado y se
  // cambia a la vista "help" (help-view consume el valor pendiente al montarse).
  const docPendiente = useHelpStore((s) => s.docPendiente);
  const terminoPendiente = useHelpStore((s) => s.terminoPendiente);
  useEffect(() => {
    if (docPendiente !== null || terminoPendiente !== null) {
      // Diferido al siguiente tick (mismo patrón que el deep-link ?ticket= de
      // tickets-view): evita el render en cascada que señala la regla
      // react-hooks/set-state-in-effect del compilador de React.
      const t = setTimeout(() => setView("help"), 0);
      return () => clearTimeout(t);
    }
  }, [docPendiente, terminoPendiente]);

  // Splash mientras se verifica la sesión
  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background">
        <div
          aria-hidden="true"
          className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-[#2e5db8] to-[#042556] text-sm font-black tracking-tight text-white shadow-lg"
        >
          NX
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          />
          Cargando Nexo TI…
        </div>
      </div>
    );
  }

  // v4.4.4 (RF-106): pantalla pública de restablecimiento — precede a login y
  // portal (el enlace del correo debe funcionar para clientes y personal TI).
  if (resetToken) {
    return <ResetPasswordScreen token={resetToken} onDone={exitReset} />;
  }

  // v4.4.4 (RF-105): el portal del cliente es territorio de los clientes
  // finales — el personal TI (agentes y administradores) escala soportes por
  // canales internos y NO debe operar como cliente. El botón de entrada de la
  // consola y el regreso desde el portal quedan exclusivos del root (que sí
  // puede previsualizar la experiencia del cliente para soportarla).
  const canEnterPortal = session?.isRoot === true;

  // Modo portal del cliente (/?portal=1, botón "Portal del cliente" o acceso desde el login).
  // Se evalúa ANTES del gate de sesión: el portal es público por diseño (los clientes
  // consultan estado, incidencias y base de conocimiento sin iniciar sesión), y así el
  // botón "Entrar como cliente al portal" de la pantalla de login funciona directamente.
  if (mode === "portal") {
    return <PortalView onBackToConsole={canEnterPortal ? exitPortal : undefined} />;
  }

  // Puerta de autenticación (cookie firmada o token Bearer — ver auth-client.ts)
  if (!session) {
    return (
      <LoginScreen
        onSuccess={() => {
          void refresh();
        }}
        onOpenPortal={enterPortal}
      />
    );
  }

  // (v5.0.1, RS-12, H-4): sesión MARCADA como pendiente de cambiar contraseña
  // (contraseña de fábrica del root o cambio forzado por un administrador).
  // Cerrojo ANTES de cualquier destino — también antes del TwoFaPendingGate:
  // las rutas del flujo 2FA (/api/auth/2fa/setup|enable) no admiten sesiones
  // con contraseña pendiente, así que una sesión con AMBOS flags primero rota
  // su contraseña aquí (la sesión re-emitida conserva twoFaPending) y después
  // completa el segundo factor. Al terminar el cambio, el refresh despeja el
  // flag y este cerrojo se desmonta solo (mismo patrón del cerrojo 2FA).
  if (session.mustChangePassword) {
    return (
      <PasswordPendingGate
        session={session}
        onRefresh={refresh}
        onLogout={() => {
          setView("dashboard");
          void logout();
        }}
      />
    );
  }

  // (v4.8, RF-159): sesión MARCADA como pendiente de configurar el doble factor
  // (política obligatoria dentro del periodo de gracia). Pantalla de bloqueo
  // ANTES de cualquier destino — también para el solicitante, cuyo portal exige
  // sesión completa. Al completar la configuración, el refresh despeja el flag y
  // este cerrojo se desmonta solo (mismo patrón del diálogo forzado de password).
  if (session.twoFaPending) {
    return (
      <TwoFaPendingGate
        session={session}
        onRefresh={refresh}
        onLogout={() => {
          setView("dashboard");
          void logout();
        }}
      />
    );
  }

  // v4.4.2 (RF-99): el HOGAR del cliente (solicitante) es el PORTAL, no la
  // consola — antes entraba a la consola y veía KPIs globales, tickets de
  // terceros y catálogos internos. Sin botón de regreso a la consola: su
  // experiencia completa vive en el portal (sus tickets, estado, KB, chat).
  const isClient = session.role === "solicitante";
  if (isClient) {
    return <PortalView />;
  }

  // Vista efectiva (v4.4.2, RF-99): si la vista activa no está permitida para
  // el rol (p. ej. venía en "reports" y la sesión ahora es de agente), se
  // cae a la primera vista permitida en lugar de renderizar contenido vedado.
  const effectiveView: ViewId = canViewView(view, session.role) ? view : "tickets";
  const Current = VIEWS[effectiveView];
  return (
    <AppShell
      active={effectiveView}
      onNavigate={setView}
      onOpenPortal={canEnterPortal ? enterPortal : undefined}
      session={session}
      onSessionRefresh={() => {
        void refresh();
      }}
      onLogout={() => {
        // Al cerrar sesión se restaura la vista inicial (separación entre sesiones)
        setView("dashboard");
        void logout();
      }}
    >
      {effectiveView === "tickets" ? (
        <TicketsView
          initialTicketCode={initialTicket ?? undefined}
          onInitialTicketConsumed={consumeInitialTicket}
        />
      ) : (
        <Current />
      )}
    </AppShell>
  );
}
