"use client";
// Nexo TI — Gestor de doble factor (2FA TOTP) · v4.8, RF-153/159
// Diálogo autónomo con el ciclo de vida completo del 2FA:
//  · Al abrir: POST /api/auth/2fa/setup → { secret, otpauth }. Si el backend
//    responde 400 «El doble factor ya está activado» pasa directo al modo
//    "desactivar" (la cuenta ya lo tiene).
//  · Modo "activar": QR (paquete `qrcode`, import dinámico para no inflar el
//    bundle inicial) + secreto en claro con copiar + verificación del primer
//    código → POST /api/auth/2fa/enable → { backupCodes } (UNA sola vez).
//  · Modo "respaldos": los 8 códigos «XXXX-XXXX» en grilla, copiar todos y
//    confirmar que se guardaron. Se bloquea el cierre accidental (Esc/clic
//    fuera) porque los códigos no vuelven a mostrarse.
//  · Modo "desactivar": re-autenticación con contraseña → POST
//    /api/auth/2fa/disable.
// onStateChanged avisa al padre tras cualquier cambio real (activado o
// desactivado) para que refresque lo que necesite.
// v4.8 (RF-159, T2005): `forceOpen` convierte el diálogo en infranqueable (sin
// botón de cierre, sin Esc ni clic fuera) para el cerrojo de sesión pendiente
// (TwoFaPendingGate); `onEnabled` entrega { backupCodes, token? } justo tras
// un enable exitoso — el token NUEVO sin el claim twoFaPending solo aparece
// cuando la sesión actuante era pendiente y el cliente debe reemplazarlo.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  CircleAlert, Copy, KeyRound, Loader2, ShieldCheck, ShieldOff, TriangleAlert,
} from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/nexoti/password-input";
import { apiPost } from "@/lib/nexoti/api";

type Mode = "cargando" | "activar" | "respaldos" | "desactivar";

export function TwoFactorDialog({
  open,
  onOpenChange,
  onStateChanged,
  forceOpen = false,
  onEnabled,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Se llama tras activar o desactivar el 2FA (estado cambiado). */
  onStateChanged?: () => void;
  /** (v4.8, RF-159) Modo cerrojo: sin botón de cierre, sin Esc ni clic fuera —
   *  la pantalla que lo monta decide cuándo terminar (onOpenChange sigue
   *  emitiendo los cierres internos, p. ej. «Ya los guardé — finalizar»). */
  forceOpen?: boolean;
  /** (v4.8, RF-159) Tras un enable exitoso: respaldos en claro + token NUEVO
   *  (solo cuando la sesión era twoFaPending — el cliente debe reemplazarlo). */
  onEnabled?: (data: { backupCodes: string[]; token?: string }) => void;
}) {
  const [mode, setMode] = useState<Mode>("cargando");
  const [secret, setSecret] = useState("");
  const [otpauth, setOtpauth] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // ---- Arranque: setup (o detección de «ya activado») al abrir ----
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setMode("cargando");
    setSecret("");
    setOtpauth("");
    setQrDataUrl(null);
    setCode("");
    setPassword("");
    setBackupCodes([]);
    setError(null);
    setLoadError(null);
    (async () => {
      try {
        const res = await fetch("/api/auth/2fa/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const data = (await res.json().catch(() => ({}))) as {
          secret?: string;
          otpauth?: string;
          error?: string;
        };
        if (!alive) return;
        if (res.ok && data.secret && data.otpauth) {
          setSecret(data.secret);
          setOtpauth(data.otpauth);
          setMode("activar");
        } else if (res.status === 400 && (data.error ?? "").includes("ya está activado")) {
          // La cuenta ya tiene 2FA: ofrecer la desactivación.
          setMode("desactivar");
        } else {
          setLoadError(data.error || "No se pudo iniciar la configuración del doble factor");
        }
      } catch {
        if (alive) setLoadError("Error de conexión. Inténtalo de nuevo.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, attempt]);

  // ---- QR del otpauth:// (import dinámico: solo se paga al activar) ----
  useEffect(() => {
    if (mode !== "activar" || !otpauth) return;
    let alive = true;
    (async () => {
      try {
        const QR = await import("qrcode");
        const dataUrl = await QR.toDataURL(otpauth, { margin: 1, width: 176 });
        if (alive) setQrDataUrl(dataUrl);
      } catch {
        // Sin QR el flujo sigue: el secreto manual está visible abajo.
        if (alive) setQrDataUrl(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, otpauth]);

  const copyText = useCallback(async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(message);
    } catch {
      toast.error("No se pudo copiar al portapapeles");
    }
  }, []);

  // ---- Paso 2: activar con el primer código TOTP ----
  const submitEnable = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        const data = await apiPost<{ backupCodes?: string[]; token?: string }>(
          "/api/auth/2fa/enable",
          { code: code.trim() }
        );
        const codes = Array.isArray(data.backupCodes) ? data.backupCodes : [];
        setBackupCodes(codes);
        setMode("respaldos");
        // v4.8 (RF-159): los respaldos se muestran aquí igual; el padre recibe
        // el resultado (con el token nuevo cuando la sesión era pendiente).
        onEnabled?.({ backupCodes: codes, token: data.token });
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo activar el doble factor");
      } finally {
        setSubmitting(false);
      }
    },
    [code, submitting, onEnabled]
  );

  // ---- Desactivar con la contraseña ----
  const submitDisable = useCallback(
    async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (submitting) return;
      setSubmitting(true);
      setError(null);
      try {
        await apiPost<{ ok: boolean }>("/api/auth/2fa/disable", { password });
        toast.success("Doble factor desactivado");
        onStateChanged?.();
        onOpenChange(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "No se pudo desactivar el doble factor");
      } finally {
        setSubmitting(false);
      }
    },
    [password, submitting, onOpenChange, onStateChanged]
  );

  // ---- Cierre controlado: en "respaldos" avisar el cambio de estado ----
  const handleOpenChange = useCallback(
    (o: boolean) => {
      if (!o && mode === "respaldos") onStateChanged?.();
      onOpenChange(o);
    },
    [mode, onOpenChange, onStateChanged]
  );

  const invalid = error !== null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-md"
        // v4.8 (RF-159): en modo cerrojo no hay botón de cierre (la X de
        // DialogContent se oculta; el cierre solo puede decidirlo el padre).
        showCloseButton={!forceOpen}
        onInteractOutside={(e) => {
          // Los respaldos no vuelven a mostrarse: no cerrar por clic accidental.
          // En modo cerrojo, jamás (la configuración es obligatoria para seguir).
          if (mode === "respaldos" || forceOpen) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (mode === "respaldos" || forceOpen) e.preventDefault();
        }}
      >
        {mode === "cargando" ? (
          loadError ? (
            <>
              <DialogHeader>
                <DialogTitle>Doble factor</DialogTitle>
                <DialogDescription>
                  No se pudo cargar el estado de la verificación en dos pasos.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertTitle>{loadError}</AlertTitle>
                </Alert>
                <div className="flex justify-end gap-2">
                  {/* En modo cerrojo no tiene sentido un botón que el padre
                      ignoraría: solo queda reintentar (o cerrar sesión desde
                      la pantalla de bloqueo). */}
                  {!forceOpen && (
                    <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                      Cerrar
                    </Button>
                  )}
                  <Button type="button" onClick={() => setAttempt((n) => n + 1)}>
                    Reintentar
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Encabezado siempre presente: Radix exige DialogTitle/Description
                  accesibles también durante la carga (0 errores de consola). */}
              <DialogHeader>
                <DialogTitle>Doble factor</DialogTitle>
                <DialogDescription>
                  Consultando el estado de la verificación en dos pasos de tu cuenta…
                </DialogDescription>
              </DialogHeader>
              <div className="flex flex-col items-center gap-3 py-10" role="status" aria-live="polite">
                <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
                <p className="text-sm text-muted-foreground">Preparando la configuración…</p>
              </div>
            </>
          )
        ) : mode === "activar" ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-nx-success" aria-hidden />
                Activar verificación en dos pasos
              </DialogTitle>
              <DialogDescription>
                Una capa extra de seguridad: además de tu contraseña pedirás un código que
                solo tú generas.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(e) => void submitEnable(e)} className="space-y-4" noValidate>
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Código QR de configuración TOTP"
                  className="mx-auto h-44 w-44 rounded border"
                />
              ) : (
                <div
                  className="mx-auto flex h-44 w-44 items-center justify-center rounded border"
                  role="status"
                  aria-live="polite"
                >
                  <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
                </div>
              )}
              <p className="text-center text-xs text-muted-foreground">
                Escanea el QR con tu app (Google Authenticator, Authy, 1Password…) o ingresa el
                secreto manualmente
              </p>
              <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2">
                <code className="min-w-0 flex-1 break-all font-mono text-xs">{secret}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0"
                  aria-label="Copiar secreto"
                  onClick={() => void copyText(secret, "Secreto copiado")}
                >
                  <Copy className="size-3.5" aria-hidden />
                </Button>
              </div>
              <div className="space-y-2">
                <Label htmlFor="twofa-enable-code">Código de verificación</Label>
                <Input
                  id="twofa-enable-code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  disabled={submitting}
                  required
                  autoFocus
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? "twofa-enable-error" : undefined}
                  className="text-center font-mono tracking-widest"
                  maxLength={6}
                />
              </div>
              {error && (
                <Alert variant="destructive" id="twofa-enable-error">
                  <CircleAlert />
                  <AlertTitle>{error}</AlertTitle>
                </Alert>
              )}
              <Button type="submit" className="w-full" disabled={submitting || !code.trim()} aria-busy={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Activando…
                  </>
                ) : (
                  "Activar doble factor"
                )}
              </Button>
            </form>
          </>
        ) : mode === "respaldos" ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <KeyRound className="size-5 text-nx-success" aria-hidden />
                Doble factor activado
              </DialogTitle>
              <DialogDescription>
                Guarda estos códigos de respaldo para entrar si pierdes tu teléfono.
              </DialogDescription>
            </DialogHeader>
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p className="font-medium">Guarda estos códigos ahora — no volverán a mostrarse</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {backupCodes.map((c) => (
                <code
                  key={c}
                  className="rounded-md border bg-muted/50 px-2 py-1.5 text-center font-mono text-sm tracking-wider"
                >
                  {c}
                </code>
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void copyText(backupCodes.join("\n"), "Códigos de respaldo copiados")}
              >
                <Copy className="size-4" aria-hidden />
                Copiar todos
              </Button>
              <Button type="button" onClick={() => handleOpenChange(false)}>
                <ShieldCheck className="size-4" aria-hidden />
                Ya los guardé — finalizar
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldOff className="size-5 text-destructive" aria-hidden />
                Desactivar verificación en dos pasos
              </DialogTitle>
              <DialogDescription>
                El doble factor está <strong>ACTIVADO</strong> para tu cuenta. Si lo apagas, el
                ingreso volverá a pedir solo tu contraseña.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={(e) => void submitDisable(e)} className="space-y-4" noValidate>
              <div className="space-y-2">
                <Label htmlFor="twofa-disable-password">Confirma tu contraseña</Label>
                <PasswordInput
                  id="twofa-disable-password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                  aria-invalid={invalid || undefined}
                  aria-describedby={invalid ? "twofa-disable-error" : undefined}
                />
              </div>
              {error && (
                <Alert variant="destructive" id="twofa-disable-error">
                  <CircleAlert />
                  <AlertTitle>{error}</AlertTitle>
                </Alert>
              )}
              <Button
                type="submit"
                variant="destructive"
                className="w-full"
                disabled={submitting || !password}
                aria-busy={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                    Desactivando…
                  </>
                ) : (
                  "Desactivar doble factor"
                )}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
