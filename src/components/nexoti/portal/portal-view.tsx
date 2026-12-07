"use client";
// Nexo TI — Portal del cliente · orquestador (v4.4.2, RF-100/T208)
// Rediseño del portal como experiencia profesional con cuentas propias:
//  - Topbar con nav de 5 secciones + sesión (login/registro con captcha y
//    honeypot — portal-auth-dialog) y badge de estado del sistema.
//  - Home dual (anónimo vs. autenticado), abrir ticket, mis tickets con
//    detalle completo, consultar con código, página de estado y KB.
//  - Widget de chat de soporte (useChat + support-channel).
//  - Flujo de verificación de correo: al montar, si la URL trae ?verify=
//    se hace POST /api/auth/verify-email, se avisa con sonner y se limpia el
//    parámetro (history.replaceState) conservando el resto (?portal=1, code…).
//  - Enlace directo ?code=…[&email=…]: arranca en "Mis tickets" con los datos
//    precargados (el envío sigue siendo manual, como en el portal original).
//  - v4.4.6 (RF-116): enlace privado ?t=… del correo de confirmación — aterriza
//    directo en el detalle del ticket sin cuenta (token como credencial).
// La identidad (logo, textos, color) proviene de /api/settings (useBranding);
// los tokens de marca son var(--brand)/var(--brand-bright) — nunca azul/índigo.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { Info, Mail } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
// (v3.0, RF-64) diálogo "Acerca de" corporativo compartido con la consola
import { AboutDialog } from "@/components/nexoti/about-dialog";
import { apiPost } from "@/lib/nexoti/api";
import { BRANDING_DEFAULTS, shadeHex } from "@/lib/nexoti/branding";
import { useAuth, type AuthUser } from "@/lib/nexoti/use-auth";
import { useBranding } from "@/lib/nexoti/use-branding";
import { PortalAuthDialog } from "./portal-auth-dialog";
import { PortalCheckStatus } from "./portal-check-status";
import { PortalHome } from "./portal-home";
import { PortalKb } from "./portal-kb";
import { PortalMyTickets } from "./portal-my-tickets";
import { PortalOpenTicket } from "./portal-open-ticket";
import { PortalStatusPage } from "./portal-status-page";
import { PortalSupportWidget } from "./portal-support-widget";
import { PortalTopbar } from "./portal-topbar";
// (v4.5.1, RF-128/RF-129) diálogo de documentación del portal: el cliente
// puede pedir «ver documentación completa» desde la ayuda contextual
import { PortalHelpDialog } from "@/components/nexoti/help/portal-help-dialog";
import { firstName, type PortalSection } from "./portal-shared";

export function PortalView({ onBackToConsole }: { onBackToConsole?: () => void }) {
  const { session, loading: authLoading, refresh, logout } = useAuth();
  const { settings, portalAccessMode } = useBranding();
  const accent = settings.accent_color || BRANDING_DEFAULTS.accent_color;

  // Enlace privado ?t=… (v4.4.6): token del correo — aterriza en el detalle.
  const [linkToken, setLinkToken] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return (new URLSearchParams(window.location.search).get("t") ?? "").trim() || null;
  });
  // Enlace directo con ?code=…&email=…: arranca en "Mis tickets" con los
  // campos precargados (lazy initializer — el envío es manual).
  const [section, setSection] = useState<PortalSection>(() => {
    if (typeof window === "undefined") return "inicio";
    const p = new URLSearchParams(window.location.search);
    if (p.get("t")) return "tickets";
    return p.get("code") ? "tickets" : "inicio";
  });
  const [checkPrefill, setCheckPrefill] = useState<{ code: string; email?: string } | null>(() => {
    if (typeof window === "undefined") return null;
    const p = new URLSearchParams(window.location.search);
    const code = (p.get("code") ?? "").trim().toUpperCase();
    if (!code) return null;
    const email = (p.get("email") ?? "").trim();
    return { code, email: email || undefined };
  });
  // Ticket a abrir automáticamente en "Mis tickets" (actividad reciente del
  // home o "Consultar estado" tras crear un ticket con sesión).
  const [focusCode, setFocusCode] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return (new URLSearchParams(window.location.search).get("code") ?? "").trim().toUpperCase() || null;
  });

  const [authOpen, setAuthOpen] = useState(false);
  const [authTab, setAuthTab] = useState<"login" | "registro">("login");
  const [aboutOpen, setAboutOpen] = useState(false);

  // ---- Flujo de verificación de correo (?verify=…, un solo uso por carga) ----
  const verifyDone = useRef(false);
  useEffect(() => {
    if (verifyDone.current) return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get("verify");
    if (!token) return;
    verifyDone.current = true;
    void (async () => {
      try {
        const res = await apiPost<{ ok: boolean; message: string }>("/api/auth/verify-email", { token });
        toast.success(res.message || "Correo verificado. Ya puedes iniciar sesión.");
        // Tras verificar, ofrecemos el login de inmediato.
        setAuthTab("login");
        setAuthOpen(true);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "No se pudo verificar el correo");
      } finally {
        try {
          // Limpia solo ?verify — conserva ?portal=1 y ?code/… si existen.
          const p = new URLSearchParams(window.location.search);
          p.delete("verify");
          const qs = p.toString();
          window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
        } catch {
          // historial no disponible → la URL conserva el parámetro (inofensivo)
        }
      }
    })();
  }, []);

  // ---- Navegación (limpia los "deep links" consumidos) ----
  const navigate = (s: PortalSection) => {
    setFocusCode(null);
    setCheckPrefill(null);
    setLinkToken(null);
    setSection(s);
  };
  const openAuth = (tab: "login" | "registro") => {
    setAuthTab(tab);
    setAuthOpen(true);
  };
  const handleOpenTicket = (code: string) => {
    setFocusCode(code);
    setSection("tickets");
  };
  // "Consultar estado" tras crear un ticket: con sesión abre el detalle
  // directo; anónimo precarga código + correo en la consulta.
  const handleViewStatus = (code: string, email?: string) => {
    if (session) {
      setFocusCode(code);
      setSection("tickets");
    } else {
      setCheckPrefill({ code, email });
      setSection("tickets");
    }
  };
  const handleAuthSuccess = (user: AuthUser) => {
    setAuthOpen(false);
    void refresh();
    toast.success(`Bienvenido, ${firstName(user.name) || user.name}`);
    // El solicitante aterriza en su panel personalizado.
    if (user.role === "solicitante") {
      setFocusCode(null);
      setCheckPrefill(null);
      setSection("inicio");
    }
  };
  const handleLogout = () => {
    void logout().then(() => {
      toast.success("Sesión cerrada correctamente");
      setSection("inicio");
    });
  };

  // Remount de "Mis tickets"/consulta al cambiar el deep link activo.
  const sectionKey =
    section === "tickets"
      ? `tickets:${session ? (focusCode ?? "") : (checkPrefill?.code ?? linkToken ?? "")}`
      : section;

  return (
    <div
      className="flex min-h-screen flex-col bg-muted/30"
      style={
        {
          "--brand": accent,
          // Variante aclarada del acento para dark mode: el navy puro casi
          // desaparece sobre los fondos oscuros, por lo que los textos /
          // iconos / bordes de marca usan esta variable vía clases dark:*.
          "--brand-bright": shadeHex(accent, 0.55),
        } as React.CSSProperties
      }
    >
      {/* Toaster propio del portal (la consola monta el suyo en AppShell) */}
      <Toaster position="top-center" />

      <PortalTopbar
        settings={settings}
        section={section}
        onNavigate={navigate}
        session={session}
        authLoading={authLoading}
        onLogin={() => openAuth("login")}
        onLogout={handleLogout}
        onBackToConsole={onBackToConsole}
      />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        {authLoading ? (
          <PortalMainSkeleton />
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={sectionKey}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
            >
              {section === "inicio" && (
                <PortalHome
                  settings={settings}
                  session={session}
                  accessMode={portalAccessMode}
                  onNavigate={navigate}
                  onLogin={() => openAuth("login")}
                  onRegister={() => openAuth("registro")}
                  onOpenTicket={handleOpenTicket}
                />
              )}
              {section === "nuevo" && (
                <PortalOpenTicket
                  defaultContact={session ? { name: session.name, email: session.email } : null}
                  accessMode={portalAccessMode}
                  onRequireAuth={() => openAuth("login")}
                  onViewStatus={handleViewStatus}
                />
              )}
              {section === "tickets" &&
                (session ? (
                  <PortalMyTickets
                    focusCode={focusCode ?? undefined}
                    onNewTicket={() => navigate("nuevo")}
                  />
                ) : (
                  <PortalCheckStatus
                    initialCode={checkPrefill?.code}
                    initialEmail={checkPrefill?.email}
                    initialToken={linkToken ?? undefined}
                    onOpenAuth={openAuth}
                  />
                ))}
              {section === "estado" && <PortalStatusPage />}
              {section === "ayuda" && <PortalKb />}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* Pie del portal con branding (sticky: mt-auto sobre el flex column) */}
      <footer className="mt-auto border-t bg-background">
        <div className="mx-auto flex max-w-5xl flex-col gap-1 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            {settings.company_name} · {settings.footer_text}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <a
              href={`mailto:${settings.support_email}`}
              className="inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Mail className="h-3 w-3" aria-hidden="true" /> {settings.support_email}
            </a>
            {/* (v3.0, RF-64) acceso al diálogo "Acerca de" desde el portal */}
            <button
              type="button"
              onClick={() => setAboutOpen(true)}
              className="inline-flex items-center gap-1 rounded-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Info className="h-3 w-3" aria-hidden="true" /> Acerca de
            </button>
          </div>
        </div>
      </footer>

      {/* (v3.0, RF-64) mismo diálogo corporativo que usa la consola */}
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />

      {/* Sesión del portal: login + auto-registro (RF-100) */}
      <PortalAuthDialog
        open={authOpen}
        onOpenChange={setAuthOpen}
        onSuccess={handleAuthSuccess}
        initialTab={authTab}
      />

      {/* (v3.0, RF-63) burbuja + panel de chat de soporte para solicitantes */}
      <PortalSupportWidget onLogin={() => openAuth("login")} />

      {/* (v4.5.1) diálogo de ayuda/documentación abierta desde el topbar */}
      <PortalHelpDialog tieneSesion={!!session} />
    </div>
  );
}

/** Esqueleto del contenido mientras se verifica la sesión. */
function PortalMainSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" role="status">
      <span className="sr-only">Cargando el portal…</span>
      <Skeleton className="h-44 w-full rounded-3xl sm:h-56" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
