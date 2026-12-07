"use client";
// Nexo TI — Portal del cliente · diálogo de sesión (v4.4.2, RF-100/T208)
// Dialog con dos pestañas:
//  · "Iniciar sesión": identifier (usuario o correo, RF-60) + PasswordInput.
//    Si el backend responde 403 con code "verifica_correo" (cuenta auto-
//    registrada sin confirmar) se muestra un aviso especial ámbar en lugar del
//    error genérico. El POST es el mismo de loginRequest, pero se lee `code`
//    del cuerpo para diferenciarlo; el token Bearer se persiste con
//    setAuthToken (mismo canal que usa la consola).
//    v4.7 (RF-153): si la respuesta trae `requires2fa` (200 sin usuario) la
//    cuenta tiene doble factor — el flujo de código vive en la consola, así
//    que se guía al usuario con un mensaje claro en lugar de un error críptico.
//  · "Crear cuenta": auto-registro con captcha aritmético firmado de un solo
//    uso (GET /api/auth/captcha → POST /api/auth/register) + honeypot oculto
//    "website" + indicador de longitud de contraseña (mín. 8). El captcha se
//    solicita al abrir la pestaña y se auto-refresca ante un 400 (consumido).
import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2, CircleAlert, Loader2, LogIn, MailCheck, RefreshCw, ShieldCheck, UserPlus,
} from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import PasswordInput from "@/components/nexoti/password-input";
// (v4.4.4, RF-106) recuperación de acceso para clientes del portal
import { ForgotPasswordDialog } from "@/components/nexoti/forgot-password-dialog";
import { setAuthToken } from "@/lib/nexoti/auth-client";
import type { AuthUser } from "@/lib/nexoti/use-auth";
import { cn } from "@/lib/utils";
import type { CaptchaChallenge, RegisterResult } from "./portal-shared";

type AuthTab = "login" | "registro";

interface PortalAuthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Se llama tras un login exitoso (el padre refresca la sesión y cierra). */
  onSuccess: (user: AuthUser) => void;
  /** Pestaña inicial (p. ej. "registro" desde la tarjeta "Crear cuenta"). */
  initialTab?: AuthTab;
}

export function PortalAuthDialog({ open, onOpenChange, onSuccess, initialTab = "login" }: PortalAuthDialogProps) {
  const [tab, setTab] = useState<AuthTab>(initialTab);
  // v4.4.4 (RF-106): diálogo de recuperación (anidado al de acceso)
  const [forgotOpen, setForgotOpen] = useState(false);

  // ---- Login ----
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loginSending, setLoginSending] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);

  // ---- Registro ----
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [regSending, setRegSending] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  // Honeypot: campo oculto que solo los bots rellenan (JAMÁS visible).
  const [website, setWebsite] = useState("");
  // Banner de éxito tras el registro (según needsVerification).
  const [registered, setRegistered] = useState<RegisterResult | null>(null);

  // La pestaña inicial del diálogo sigue a la prop cuando (re)abre.
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  // Captcha fresco cada vez que se abre la pestaña de registro (un solo uso).
  const fetchCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    try {
      const res = await fetch("/api/auth/captcha", { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as CaptchaChallenge & { error?: string };
      if (!res.ok || !data.token) {
        throw new Error(data.error || "No se pudo cargar la verificación humana");
      }
      setCaptcha(data);
      setCaptchaAnswer("");
    } catch (e) {
      setCaptcha(null);
      setRegError(e instanceof Error ? e.message : "No se pudo cargar la verificación humana");
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && tab === "registro" && !registered) void fetchCaptcha();
  }, [open, tab, registered, fetchCaptcha]);

  // Al cerrar se limpian los estados sensibles (contraseñas, errores, banner).
  useEffect(() => {
    if (!open) {
      setPassword("");
      setRegPassword("");
      setLoginError(null);
      setRegError(null);
      setNeedsVerification(false);
      setRegistered(null);
      setCaptchaAnswer("");
    }
  }, [open]);

  const submitLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginSending || !identifier.trim() || !password) return;
    setLoginSending(true);
    setLoginError(null);
    setNeedsVerification(false);
    try {
      // Mismo contrato que loginRequest (RF-60), pero leyendo `code` del 403
      // para el aviso de "verifica tu correo" (RF-100).
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        user?: AuthUser;
        token?: string;
        error?: string;
        code?: string;
        requires2fa?: boolean;
      };
      // v4.7 (RF-153): desafío 2FA — el paso del código solo existe en la
      //      pantalla de login de la consola.
      if (data.requires2fa) {
        throw new Error("Esta cuenta tiene doble factor activo: inicia sesión desde la consola");
      }
      if (!res.ok || !data.user) {
        if (res.status === 403 && data.code === "verifica_correo") {
          setNeedsVerification(true);
        }
        throw new Error(data.error || "No se pudo iniciar sesión. Inténtalo de nuevo.");
      }
      if (data.token) setAuthToken(data.token);
      onSuccess(data.user);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "No se pudo iniciar sesión. Inténtalo de nuevo.");
    } finally {
      setLoginSending(false);
    }
  };

  const regValid =
    name.trim().length >= 2 &&
    /.+@.+\..+/.test(email.trim()) &&
    regPassword.length >= 8 &&
    !!captcha?.token &&
    /^-?\d+$/.test(captchaAnswer.trim());

  const submitRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regValid || regSending) return;
    setRegSending(true);
    setRegError(null);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password: regPassword,
          captchaToken: captcha?.token,
          captchaAnswer: Number(captchaAnswer.trim()),
          website,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RegisterResult & { error?: string };
      if (res.status === 201 && data.ok) {
        setRegistered(data);
      } else {
        throw new Error(data.error || "No se pudo completar el registro");
      }
    } catch (err) {
      setRegError(err instanceof Error ? err.message : "No se pudo completar el registro");
      // El reto es de un solo uso: ante un 400 (captcha/validación) se emite
      // uno nuevo para no dejar al usuario bloqueado.
      void fetchCaptcha();
    } finally {
      setRegSending(false);
    }
  };

  const goToLoginWithEmail = () => {
    setIdentifier(email.trim());
    setTab("login");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-left text-xl tracking-tight">Tu cuenta del portal</DialogTitle>
          <DialogDescription className="text-left">
            Inicia sesión para seguir tus tickets en un solo lugar o crea tu cuenta en un minuto.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as AuthTab)}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="login">
              <LogIn className="mr-1.5 h-4 w-4" aria-hidden="true" /> Iniciar sesión
            </TabsTrigger>
            <TabsTrigger value="registro">
              <UserPlus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Crear cuenta
            </TabsTrigger>
          </TabsList>

          {/* -------------------- Iniciar sesión -------------------- */}
          <TabsContent value="login" className="mt-4">
            <form onSubmit={submitLogin} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label htmlFor="pauth-identifier">Usuario o correo</Label>
                <Input
                  id="pauth-identifier"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  placeholder="tuusuario o nombre@empresa.com"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  disabled={loginSending}
                  required
                  aria-invalid={!!loginError || undefined}
                />
                <p className="text-xs text-muted-foreground">
                  Ambos identificadores sirven: tu usuario o tu correo.
                </p>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="pauth-password">Contraseña</Label>
                  {/* v4.4.4 (RF-106): misma doble vía (correo o administradores) */}
                  <button
                    type="button"
                    onClick={() => setForgotOpen(true)}
                    className="rounded text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    ¿Olvidaste tu contraseña?
                  </button>
                </div>
                <PasswordInput
                  id="pauth-password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={loginSending}
                  required
                  aria-invalid={!!loginError || undefined}
                />
              </div>

              {loginError && needsVerification ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
                >
                  <MailCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">Confirma tu correo para continuar</p>
                    <p className="mt-0.5">{loginError}</p>
                  </div>
                </div>
              ) : loginError ? (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertTitle>{loginError}</AlertTitle>
                </Alert>
              ) : null}

              <Button type="submit" className="w-full" disabled={loginSending} aria-busy={loginSending}>
                {loginSending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Verificando…
                  </>
                ) : (
                  "Entrar"
                )}
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                ¿Sin cuenta?{" "}
                <button
                  type="button"
                  onClick={() => setTab("registro")}
                  className="font-medium text-foreground underline underline-offset-2 transition-colors hover:text-[var(--brand)] dark:hover:text-[var(--brand-bright)]"
                >
                  Regístrate
                </button>
              </p>
            </form>
          </TabsContent>

          {/* -------------------- Crear cuenta -------------------- */}
          <TabsContent value="registro" className="mt-4">
            {registered ? (
              // Banner de éxito: el texto depende de si SMTP está activo
              // (needsVerification) o la cuenta nació verificada.
              <div
                role="status"
                className={cn(
                  "flex flex-col items-center gap-3 rounded-xl border p-6 text-center",
                  registered.needsVerification
                    ? "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950"
                    : "border-nx-success/30 bg-nx-success/10"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-12 w-12 items-center justify-center rounded-full",
                    registered.needsVerification
                      ? "bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300"
                      : "bg-nx-success/15 text-nx-success"
                  )}
                >
                  {registered.needsVerification ? (
                    <MailCheck className="h-6 w-6" />
                  ) : (
                    <CheckCircle2 className="h-6 w-6" />
                  )}
                </span>
                <div>
                  <p className="font-semibold">Cuenta creada</p>
                  <p className="mt-1 text-sm text-muted-foreground">{registered.message}</p>
                  {registered.needsVerification && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      El enlace expira en 24 horas. Si no llega en unos minutos, revisa tu carpeta de spam.
                    </p>
                  )}
                </div>
                <Button
                  type="button"
                  variant={registered.needsVerification ? "outline" : "default"}
                  onClick={goToLoginWithEmail}
                  className="mt-1 w-full"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  {registered.needsVerification ? "Ya verifiqué: iniciar sesión" : "Iniciar sesión ahora"}
                </Button>
              </div>
            ) : (
              <form onSubmit={submitRegister} className="space-y-4" noValidate>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pauth-name">Nombre completo *</Label>
                    <Input
                      id="pauth-name"
                      autoComplete="name"
                      placeholder="María López"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={80}
                      disabled={regSending}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pauth-phone">Teléfono (opcional)</Label>
                    <Input
                      id="pauth-phone"
                      type="tel"
                      autoComplete="tel"
                      placeholder="+502 5550 0000"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      maxLength={30}
                      disabled={regSending}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pauth-email">Correo electrónico *</Label>
                  <Input
                    id="pauth-email"
                    type="email"
                    autoComplete="email"
                    placeholder="maria@empresa.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    maxLength={160}
                    disabled={regSending}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="pauth-reg-password">Contraseña *</Label>
                    <span
                      className={cn(
                        "text-xs font-medium tabular-nums",
                        regPassword.length >= 8 ? "text-nx-success" : "text-muted-foreground"
                      )}
                      aria-live="polite"
                    >
                      {regPassword.length}/8
                    </span>
                  </div>
                  <PasswordInput
                    id="pauth-reg-password"
                    autoComplete="new-password"
                    placeholder="Mínimo 8 caracteres"
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    maxLength={128}
                    disabled={regSending}
                    required
                  />
                </div>

                {/* Captcha aritmético de un solo uso */}
                <div className="space-y-1.5">
                  <Label htmlFor="pauth-captcha">Verificación humana *</Label>
                  <div className="flex items-stretch gap-2">
                    <div
                      className="flex h-10 min-w-0 flex-1 items-center justify-center rounded-md border bg-muted/60 px-3 font-mono text-sm font-semibold tracking-wide"
                      aria-live="polite"
                    >
                      {captchaLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
                      ) : captcha ? (
                        `${captcha.question} = ?`
                      ) : (
                        <span className="font-sans text-xs font-normal text-muted-foreground">
                          No disponible
                        </span>
                      )}
                    </div>
                    <Input
                      id="pauth-captcha"
                      type="number"
                      inputMode="numeric"
                      placeholder="Respuesta"
                      value={captchaAnswer}
                      onChange={(e) => setCaptchaAnswer(e.target.value)}
                      disabled={regSending || captchaLoading || !captcha}
                      required
                      className="h-10 w-24 shrink-0 text-center tabular-nums"
                      aria-describedby="pauth-captcha-hint"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-10 shrink-0"
                      onClick={() => void fetchCaptcha()}
                      disabled={captchaLoading}
                      aria-label="Generar otra verificación"
                    >
                      <RefreshCw className={cn("h-4 w-4", captchaLoading && "animate-spin")} aria-hidden="true" />
                    </Button>
                  </div>
                  <p id="pauth-captcha-hint" className="flex items-center gap-1 text-xs text-muted-foreground">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Resuelve la suma para comprobar que eres una persona.
                  </p>
                </div>

                {/* Honeypot: invisible para personas, irresistible para bots. */}
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="pauth-website">No completar este campo</label>
                  <input
                    id="pauth-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                </div>

                {regError && (
                  <Alert variant="destructive">
                    <CircleAlert />
                    <AlertTitle>{regError}</AlertTitle>
                  </Alert>
                )}

                <Button type="submit" className="w-full" disabled={!regValid || regSending} aria-busy={regSending}>
                  {regSending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Creando tu cuenta…
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" aria-hidden="true" /> Crear cuenta
                    </>
                  )}
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  Al crear tu cuenta podrás consultar tus tickets sin recordar códigos.
                </p>
              </form>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
      {/* (v4.4.4, RF-106) recuperación para clientes: correo con enlace o aviso a admins */}
      <ForgotPasswordDialog
        open={forgotOpen}
        onOpenChange={setForgotOpen}
        initialIdentifier={identifier}
      />
    </Dialog>
  );
}
