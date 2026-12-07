"use client";

/**
 * Nexo TI — Pantalla de inicio de sesión (v4.7)
 * - Login dual (RF-60): campo único "Usuario o correo" — el backend acepta
 *   username o email como identifier
 * - Doble factor (RF-153): si la cuenta tiene TOTP activo, el login devuelve
 *   un desafío pendiente y la pantalla cambia al paso "Verificación en dos
 *   pasos" (código TOTP o de respaldo) sin perder el layout de marca
 * - SSO (v4.7): consulta /api/auth/sso/status y, si hay proveedor activo,
 *   ofrece "Continuar con <nombre>" (navegación directa al authorize). Los
 *   retornos del callback (?sso=ok / ?sso_error=…) se leen al montar
 * - Split screen: panel de marca (navy #042556) + formulario centrado
 * - (v5.0.2) Slogan unificado «Plataforma integral de gestión de TI» vía
 *   APP_TAGLINE (fuente única de verdad) y 8 características en cuadrícula
 *   que cuentan la plataforma completa, no solo el helpdesk
 * - Branding dinámico desde /api/settings con fallback a valores por defecto
 *   (la API puede no existir todavía → try/catch, nunca rompe)
 * - Credenciales demo con autocompletado al hacer clic (usuario + correo,
 *   ocultables si /api/settings devuelve show_demo_credentials === false)
 * - Accesible: labels, aria-invalid, role="alert", estados disabled
 */
import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { ArrowLeft, BarChart3, BookOpen, Bot, ChevronDown, CircleAlert, Info, KeyRound, Loader2, Plug, Server, ShieldCheck, TicketIcon, Workflow } from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/nexoti/password-input";
// (v4.4.4, RF-106) recuperación de acceso «¿Olvidaste tu contraseña?»
import { ForgotPasswordDialog } from "@/components/nexoti/forgot-password-dialog";
import { cn } from "@/lib/utils";
import {
  DEMO_CREDENTIALS,
  isPending2FA,
  loginRequest,
  verify2FA,
  type AuthUser,
} from "@/lib/nexoti/use-auth";
// (v3.0, RF-64) identidad de producto para la línea de pie
import {
  APP_AUTHOR,
  APP_TAGLINE,
  APP_VERSION_LABEL,
  APP_WEBSITE,
  copyrightYear,
} from "@/lib/nexoti/version";

interface Branding {
  company_name: string;
  hero_title: string;
  hero_subtitle: string;
  accent_color: string;
  login_message: string;
}

const DEFAULT_BRANDING: Branding = {
  company_name: "Nexo TI",
  hero_title: "Centro de soporte tecnológico",
  // (v5.0.2) descripción de la plataforma unificada: siempre APP_TAGLINE.
  hero_subtitle: APP_TAGLINE,
  accent_color: "#042556",
  login_message: "Bienvenido",
};

/** (v5.0.2) Las 8 capacidades del panel de marca: la solución es una
 *  plataforma integral de TI (mesa de servicio, KB, seguridad, SLA y
 *  automatización, activos, IA, reportes, API/MCP) — no un simple helpdesk. */
const FEATURES = [
  {
    icon: TicketIcon,
    title: "Mesa de servicio 24/7",
    desc: "Tickets, incidencias y solicitudes en un solo lugar.",
  },
  {
    icon: BookOpen,
    title: "Base de conocimiento",
    desc: "Artículos y soluciones probadas para autoservicio.",
  },
  {
    icon: ShieldCheck,
    title: "Seguridad y auditoría",
    desc: "Roles, bitácora y trazabilidad de cada operación.",
  },
  {
    icon: Workflow,
    title: "Automatización y SLA",
    desc: "Reglas, pausas de SLA y aprobación multinivel.",
  },
  {
    icon: Server,
    title: "Activos e infraestructura",
    desc: "Inventario, diagnósticos y control de accesos.",
  },
  {
    icon: Bot,
    title: "Chat y asistente IA",
    desc: "Nexobot responde citando la base de conocimiento.",
  },
  {
    icon: BarChart3,
    title: "Reportes gerenciales",
    desc: "Tableros, valoraciones y presupuesto por organización.",
  },
  {
    icon: Plug,
    title: "API e integraciones",
    desc: "Tokens con alcance, endpoints y servidor MCP.",
  },
] as const;

export function LoginScreen({
  onSuccess,
  onOpenPortal,
}: {
  onSuccess: (u: AuthUser) => void;
  onOpenPortal?: () => void;
}) {
  const [branding, setBranding] = useState<Branding>(DEFAULT_BRANDING);
  // RF-60: campo único que admite usuario o correo
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoOpen, setDemoOpen] = useState(false);
  // v4.4.4 (RF-106): diálogo «¿Olvidaste tu contraseña?»
  const [forgotOpen, setForgotOpen] = useState(false);
  // GET /api/settings → { settings, show_demo_credentials } (default true si no viene)
  const [showDemo, setShowDemo] = useState(true);
  // v4.7 (RF-153): paso del login — credenciales o código de doble factor
  const [step, setStep] = useState<"credenciales" | "codigo">("credenciales");
  const [pendingChallenge, setPendingChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  // v4.7: proveedor SSO activo (null → no se pinta el botón)
  const [sso, setSso] = useState<{ enabled: boolean; nombre: string | null } | null>(null);

  // ---- Branding dinámico (/api/settings puede no existir → fallback) ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        if (!res.ok) return; // 404 u otro error → se quedan los defaults
        const raw: unknown = await res.json();
        const container =
          raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
        const source = (container.settings ?? container.data ?? container) as Record<
          string,
          unknown
        >;
        const pick = (key: keyof Branding): string | undefined => {
          const v = source?.[key];
          return typeof v === "string" && v.trim() ? v.trim() : undefined;
        };
        const next: Branding = {
          company_name: pick("company_name") ?? DEFAULT_BRANDING.company_name,
          hero_title: pick("hero_title") ?? DEFAULT_BRANDING.hero_title,
          hero_subtitle: pick("hero_subtitle") ?? DEFAULT_BRANDING.hero_subtitle,
          accent_color: pick("accent_color") ?? DEFAULT_BRANDING.accent_color,
          login_message: pick("login_message") ?? DEFAULT_BRANDING.login_message,
        };
        if (!cancelled) {
          setBranding(next);
          // Flag top-level de la respuesta (fuera de "settings"): solo un
          // false explícito oculta el bloque de credenciales demo.
          setShowDemo(container.show_demo_credentials !== false);
        }
      } catch {
        // API de configuración no disponible todavía → defaults
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- SSO (v4.7): estado público del proveedor + mensajes del callback ----
  useEffect(() => {
    let cancelled = false;
    // Retorno del callback SSO: ?sso_error=<mensaje> se muestra como error
    // del login y se limpia de la URL; ?sso=ok no necesita acción — la sesión
    // ya quedó en la cookie y el gate de page.tsx la detecta con refresh().
    try {
      const params = new URLSearchParams(window.location.search);
      const ssoError = params.get("sso_error");
      if (ssoError) {
        setError(decodeURIComponent(ssoError));
        params.delete("sso_error");
        const qs = params.toString();
        window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : ""));
      }
    } catch {
      // historial no disponible → el parámetro queda, no rompe nada
    }
    // Silencioso: si la API falla o SSO está apagado, simplemente no hay botón.
    (async () => {
      try {
        const res = await fetch("/api/auth/sso/status", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { enabled?: boolean; nombre?: string | null };
        if (!cancelled && data.enabled && data.nombre) setSso({ enabled: true, nombre: data.nombre });
      } catch {
        // sin estado SSO → login local únicamente
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        // loginRequest guarda el token Bearer (necesario en el live preview
        // embebido) y la cookie la setea el servidor en la misma respuesta.
        const result = await loginRequest(identifier.trim(), password);
        if (isPending2FA(result)) {
          // RF-153: falta el segundo factor — guardar el desafío y pedir el
          // código SIN llamar onSuccess (aún no hay sesión).
          setPendingChallenge(result.challenge);
          setCode("");
          setStep("codigo");
          return;
        }
        // v4.8 (RF-159): un login con twoFaPending=true es un éxito normal
        // (sesión válida pero marcada) — onSuccess dispara el refresh y el
        // cerrojo de page.tsx (TwoFaPendingGate) aparece después.
        onSuccess(result);
      } catch (err) {
        // v4.8 (RF-159): gracia de la política 2FA obligatoria VENCIDA — el
        // backend responde 403 { code: "two_fa_gracia_vencida" } y loginRequest
        // pega el code al Error. Mensaje específico y permanente (no genérico):
        // solo un administrador puede restablecer el acceso (RF-160).
        if ((err as { code?: string }).code === "two_fa_gracia_vencida") {
          setError(
            err instanceof Error && err.message
              ? err.message
              : "El período de gracia para configurar la verificación en dos pasos ha vencido. Contacte a un administrador para restablecer su acceso."
          );
          return;
        }
        setError(
          err instanceof Error && err.message
            ? err.message
            : "Error de conexión. Verifica tu red e inténtalo de nuevo."
        );
      } finally {
        setSubmitting(false);
      }
    },
    [identifier, password, submitting, onSuccess]
  );

  // RF-153: canje del desafío por la sesión (código TOTP o de respaldo).
  const handleVerifySubmit = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (submitting || !pendingChallenge) return;
      setSubmitting(true);
      setError(null);
      try {
        const user = await verify2FA(pendingChallenge, code.trim());
        onSuccess(user);
      } catch (err) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : "No se pudo verificar el código. Inténtalo de nuevo."
        );
      } finally {
        setSubmitting(false);
      }
    },
    [code, pendingChallenge, submitting, onSuccess]
  );

  // RF-153: volver al paso de credenciales (descarta el desafío pendiente).
  const backToCredentials = useCallback(() => {
    setStep("credenciales");
    setPendingChallenge(null);
    setCode("");
    setError(null);
  }, []);

  const fillDemo = useCallback((demoIdentifier: string, demoPassword: string) => {
    setIdentifier(demoIdentifier);
    setPassword(demoPassword);
    setError(null);
  }, []);

  const brandStyle = { "--brand": branding.accent_color } as CSSProperties;
  const invalid = error !== null;

  return (
    <div className="flex min-h-screen flex-col bg-background" style={brandStyle}>
      <main className="grid flex-1 lg:grid-cols-2">
        {/* ------------------- Panel de marca (izquierda) ------------------- */}
        <section className="relative hidden flex-col overflow-hidden bg-primary p-10 text-primary-foreground lg:flex xl:p-14">
          {/* Capas decorativas: brillo radial (nx-accent), patrón de puntos y glow */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "radial-gradient(65% 50% at 15% 0%, color-mix(in srgb, var(--nx-accent) 38%, transparent), transparent 70%)",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage: "radial-gradient(rgba(255,255,255,0.9) 1px, transparent 1px)",
              backgroundSize: "22px 22px",
              maskImage: "radial-gradient(75% 65% at 30% 20%, black, transparent)",
              WebkitMaskImage: "radial-gradient(75% 65% at 30% 20%, black, transparent)",
            }}
          />
          <div aria-hidden className="pointer-events-none absolute -right-24 -bottom-28 size-[26rem] rounded-full bg-[var(--brand)] opacity-25 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute top-1/3 -left-24 size-72 rounded-full bg-white/5 blur-2xl" />

          {/* Marca */}
          <div className="relative z-10 flex items-center gap-3">
            <div className="flex size-12 items-center justify-center rounded-xl bg-gradient-to-br from-white to-white/60 text-lg font-black tracking-tight text-primary shadow-lg ring-1 ring-white/40">
              NX
            </div>
            <div>
              <p className="text-lg font-semibold leading-tight">{branding.company_name}</p>
              <p className="text-xs text-primary-foreground/60">{APP_TAGLINE}</p>
            </div>
          </div>

          {/* Hero */}
          <div className="relative z-10 my-auto max-w-md py-10">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-primary-foreground/85">
              <span className="size-2 rounded-full bg-[var(--brand)]" />
              {branding.login_message}
            </p>
            <h1 className="mt-5 text-3xl font-bold leading-tight tracking-tight xl:text-4xl">
              {branding.hero_title}
            </h1>
            <div className="mt-4 h-1 w-14 rounded-full bg-[var(--brand)]" />
            <p className="mt-4 text-base leading-relaxed text-primary-foreground/70">
              {branding.hero_subtitle}
            </p>
          </div>

          {/* Características — (v5.0.2) cuadrícula de 8 capacidades reales
              de la plataforma (verificadas en el roadmap v4.x–v5.x). */}
          <ul className="relative z-10 grid grid-cols-2 gap-3">
            {FEATURES.map((f) => (
              <li
                key={f.title}
                className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/5 p-3 backdrop-blur-sm"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-inset ring-white/15">
                  <f.icon className="size-[18px]" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-tight">{f.title}</p>
                  <p className="mt-1 text-[11px] leading-snug text-primary-foreground/60">{f.desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* ------------------- Formulario (derecha) ------------------- */}
        <section className="flex items-center justify-center px-6 py-12 sm:px-10">
          <div className="w-full max-w-sm">
            {/* Marca compacta (solo móvil / tablet) */}
            <div className="mb-8 flex flex-col items-center gap-2 text-center lg:hidden">
              <div className="flex size-12 items-center justify-center rounded-xl bg-primary text-lg font-black tracking-tight text-primary-foreground shadow-md">
                NX
              </div>
              <div>
                <p className="text-base font-semibold leading-tight">{branding.company_name}</p>
                <p className="text-xs text-muted-foreground">{APP_TAGLINE}</p>
              </div>
            </div>

            <div className="mb-8">
              <h2 className="text-2xl font-bold tracking-tight">
                {step === "codigo" ? "Verificación en dos pasos" : "Iniciar sesión"}
              </h2>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {step === "codigo" ? "Tu cuenta está protegida con doble factor" : "Plataforma integral de gestión de TI"}
              </p>
            </div>

            {step === "codigo" ? (
              /* ---------------- RF-153: paso 2 — código TOTP o de respaldo ---------------- */
              <form onSubmit={handleVerifySubmit} noValidate className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Ingresa el código de 6 dígitos de tu aplicación de autenticación (o un código de respaldo)
                </p>
                {identifier.trim() && (
                  <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                    Continuando como{" "}
                    <span className="font-medium text-foreground">{identifier.trim()}</span>
                  </p>
                )}
                <div className="space-y-2">
                  <Label htmlFor="twofa-code" className="sr-only">
                    Código de verificación
                  </Label>
                  <Input
                    id="twofa-code"
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    placeholder="123456 o ABCD-EFGH"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    disabled={submitting}
                    required
                    autoFocus
                    aria-label="Código de verificación en dos pasos"
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? "login-error" : undefined}
                    className="text-center font-mono text-lg tracking-widest"
                    maxLength={12}
                  />
                </div>

                {error && (
                  <Alert variant="destructive" id="login-error">
                    <CircleAlert />
                    <AlertTitle>{error}</AlertTitle>
                  </Alert>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || !code.trim()}
                  aria-busy={submitting}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                      Verificando…
                    </>
                  ) : (
                    "Verificar"
                  )}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={backToCredentials}
                  disabled={submitting}
                >
                  <ArrowLeft className="size-4" aria-hidden />
                  Volver a las credenciales
                </Button>
              </form>
            ) : (
              <>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="identifier">Usuario o correo</Label>
                <Input
                  id="identifier"
                  name="identifier"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  placeholder="usuario o nombre@empresa.com"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  disabled={submitting}
                  required
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? "login-error" : "identifier-hint"}
                />
                {/* RF-60: hint del login dual (usuario sin espacios o correo) */}
                <p id="identifier-hint" className="text-xs text-muted-foreground">
                  Puedes ingresar con tu usuario (sin espacios) o tu correo
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Contraseña</Label>
                  {/* v4.4.4 (RF-106): recuperación de acceso — mismo campo dual usuario/correo */}
                  <button
                    type="button"
                    onClick={() => setForgotOpen(true)}
                    className="rounded text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
                <PasswordInput
                  id="password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? "login-error" : undefined}
                />
              </div>

              {error && (
                <Alert variant="destructive" id="login-error">
                  <CircleAlert />
                  <AlertTitle>{error}</AlertTitle>
                </Alert>
              )}

              <Button type="submit" className="w-full" disabled={submitting} aria-busy={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Verificando…
                  </>
                ) : (
                  "Entrar"
                )}
              </Button>
            </form>

                {/* ---- SSO (v4.7): separador «o» + botón del proveedor activo ---- */}
                {sso?.enabled && sso.nombre && (
                  <div className="mt-4 space-y-3">
                    <div className="flex items-center gap-3" aria-hidden="true">
                      <span className="h-px flex-1 bg-border" />
                      <span className="text-xs uppercase tracking-wide text-muted-foreground">o</span>
                      <span className="h-px flex-1 bg-border" />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={() => {
                        // Navegación directa: el authorize responde 302 al IdP.
                        window.location.href = "/api/auth/sso/authorize";
                      }}
                    >
                      <KeyRound className="size-4" aria-hidden />
                      Continuar con {sso.nombre}
                    </Button>
                  </div>
                )}

            {onOpenPortal && (
              <Button
                type="button"
                variant="ghost"
                className="mt-3 w-full text-muted-foreground"
                onClick={onOpenPortal}
              >
                Entrar como cliente al portal →
              </Button>
            )}

            {/* Credenciales demo — solo si la configuración lo permite */}
            {showDemo && (
              <div className="mt-6 rounded-xl border bg-card">
                <Collapsible open={demoOpen} onOpenChange={setDemoOpen}>
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex items-center gap-2">
                        <Info className="size-4 text-muted-foreground" aria-hidden />
                        Credenciales demo
                      </span>
                      <ChevronDown
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                          demoOpen && "rotate-180"
                        )}
                        aria-hidden
                      />
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="space-y-2 border-t px-3 pb-3 pt-3">
                      {DEMO_CREDENTIALS.map((c) => (
                        <button
                          key={c.username}
                          type="button"
                          title="Clic para autocompletar el formulario"
                          onClick={() => fillDemo(c.username, c.password)}
                          className="flex w-full items-center gap-3 rounded-lg border bg-background/60 px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Badge
                            variant={
                              c.role === "Root" || c.role === "Administrador"
                                ? "default"
                                : c.role === "Agente"
                                  ? "secondary"
                                  : "outline"
                            }
                            className="shrink-0"
                          >
                            {c.role}
                          </Badge>
                          {/* RF-60: cada rol muestra su usuario y su correo
                              (ambos identificadores sirven para entrar) */}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs text-muted-foreground">
                              <span className="font-mono font-semibold text-foreground">{c.username}</span>
                              <span className="mx-1" aria-hidden>·</span>
                              {c.email}
                            </span>
                            <span className="block truncate font-mono text-xs">{c.password}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </div>
            )}
              </>
            )}
          </div>
        </section>
      </main>

      <footer className="mt-auto border-t bg-background">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-6 py-4 text-xs text-muted-foreground sm:flex-row">
          <div className="flex flex-col items-center gap-1 sm:items-start">
            <p>© {new Date().getFullYear()} {branding.company_name}. Todos los derechos reservados.</p>
            {/* (v3.0, RF-64) línea de producto: tagline · versión · autoría de la plataforma */}
            <p>
              {APP_TAGLINE} · {APP_VERSION_LABEL} · © {copyrightYear()}{" "}
              <a
                href={APP_WEBSITE}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline"
              >
                {APP_AUTHOR}
              </a>
            </p>
          </div>
          <p className="flex items-center gap-1.5">
            <ShieldCheck className="size-3.5" aria-hidden />
            Sesiones firmadas con bitácora de auditoría
          </p>
        </div>
      </footer>

      {/* (v4.4.4, RF-106) recuperación de acceso — doble vía correo/administradores */}
      <ForgotPasswordDialog
        open={forgotOpen}
        onOpenChange={setForgotOpen}
        initialIdentifier={identifier}
      />
    </div>
  );
}
