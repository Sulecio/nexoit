"use client";
// Nexo TI — Cerrojo de sesión con contraseña pendiente (v5.0.1, RS-12 · T5004-b)
// PANTALLA COMPLETA (no un diálogo) que bloquea la aplicación cuando la sesión
// llega marcada con mustChangePassword: contraseña de fábrica del root (H-4) o
// cambio forzado por un administrador. La monta page.tsx ANTES de AppShell/
// Portal — y ANTES del TwoFaPendingGate — para que ninguna vista quede
// alcanzable: el resto de la API responde 403 «cambio_password_pendiente»
// salvo /api/auth/me, /api/auth/logout y /api/auth/change-password.
// Flujo:
//  1. Formulario inline (contraseña actual + nueva + confirmación) → POST
//     /api/auth/change-password. Se replica la validación local del
//     ChangePasswordDialog (≥8 caracteres, distinta de la actual, confirmación).
//  2. Éxito → la ruta re-emite una sesión LIMPIA y responde { ok, token } +
//     set-cookie (mismo patrón que /api/auth/2fa/enable): el token nuevo se
//     canjea (setSessionToken) ANTES del refresh — si no, /api/auth/me
//     seguiría reportando la sesión bloqueada.
//  3. El refresh despeja session.mustChangePassword y page.tsx desmonta el
//     cerrojo solo. Si la sesión trajera TAMBIÉN twoFaPending, la sesión
//     re-emitida lo conserva y el cerrojo 2FA toma el relevo (por eso este
//     gate se renderiza primero: /api/auth/2fa/setup no admite sesiones con
//     contraseña pendiente).
//  4. Escape hatch: «Cerrar sesión».
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, LogOut, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import PasswordInput from "@/components/nexoti/password-input";
import { setSessionToken } from "@/lib/nexoti/auth-client";
import type { AuthSession } from "@/lib/nexoti/use-auth";

export function PasswordPendingGate({
  session,
  onRefresh,
  onLogout,
}: {
  /** Sesión marcada (mustChangePassword=true) que disparó el cerrojo. */
  session: AuthSession;
  /** Refresca la sesión (GET /api/auth/me) tras el canje del token nuevo. */
  onRefresh: () => Promise<void> | void;
  /** Cierra la sesión (escape hatch de la pantalla). */
  onLogout: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [completing, setCompleting] = useState(false);
  // "Ya se intentó el canje": distingue un refresh EN CURSO de uno TERMINADO
  // que dejó la sesión marcada (p. ej. cambio sin token — no debería ocurrir)
  // para rehabilitar el formulario en vez de congelar el cerrojo.
  const [attempted, setAttempted] = useState(false);

  const handleSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      if (busy || completing) return;
      // Validación local previa al envío (espejo del ChangePasswordDialog).
      if (!currentPassword) {
        setError("Introduce tu contraseña actual.");
        return;
      }
      if (newPassword.length < 8) {
        setError("La nueva contraseña debe tener al menos 8 caracteres.");
        return;
      }
      if (newPassword === currentPassword) {
        setError("La nueva contraseña debe ser distinta de la actual.");
        return;
      }
      if (newPassword !== confirmPassword) {
        setError("Las contraseñas nuevas no coinciden.");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/change-password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          token?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setError(data.error ?? "No se pudo actualizar la contraseña. Inténtalo de nuevo.");
          return;
        }
        // v5.0.1 (RS-12): canje del token marcado por el NUEVO (sin el claim)
        // ANTES del refresh — sin esto /api/auth/me seguiría viendo la sesión
        // bloqueada y el cerrojo jamás se desmontaría.
        setCompleting(true);
        if (data.token) setSessionToken(data.token);
        await onRefresh();
        setAttempted(true);
        toast.success("Contraseña actualizada", {
          description: "Tu acceso queda liberado.",
        });
        // Sin setCompleting(false) a propósito: si el refresh despeja el flag,
        // page.tsx desmonta este cerrojo de inmediato.
      } catch {
        setError("Error de red al actualizar la contraseña. Inténtalo de nuevo.");
      } finally {
        setBusy(false);
      }
    },
    [busy, completing, currentPassword, newPassword, confirmPassword, onRefresh]
  );

  // Red de seguridad: el refresh terminó (attempted) pero la sesión SIGUE
  // marcada → rehabilitar el formulario para reintentar o cerrar sesión.
  // Diferido al siguiente tick (mismo patrón que two-fa-pending-gate) para no
  // señalar la regla react-hooks/set-state-in-effect con un render en cascada.
  useEffect(() => {
    if (!attempted || !session.mustChangePassword) return;
    const t = setTimeout(() => {
      setCompleting(false);
      setAttempted(false);
    }, 0);
    return () => clearTimeout(t);
  }, [attempted, session]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader className="text-center">
            <span className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400">
              <ShieldAlert className="size-7" aria-hidden />
            </span>
            <CardTitle className="text-xl">Cambio de contraseña obligatorio</CardTitle>
            <CardDescription className="text-balance">
              Por seguridad debes establecer una contraseña nueva antes de continuar usando
              la plataforma. Mientras tanto, el resto de la aplicación permanece bloqueado.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="rounded-md bg-muted px-3 py-2 text-center text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{session.name}</span>
            </p>
            {completing ? (
              <p
                className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Finalizando el cambio…
              </p>
            ) : (
              <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
                {error ? (
                  <Alert variant="destructive">
                    <ShieldAlert aria-hidden="true" />
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}

                <div className="space-y-2">
                  <Label htmlFor="gate-current-password">Contraseña actual</Label>
                  <PasswordInput
                    id="gate-current-password"
                    name="current-password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={busy}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="gate-new-password">Nueva contraseña</Label>
                  <PasswordInput
                    id="gate-new-password"
                    name="new-password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={busy}
                    aria-describedby="gate-new-password-hint"
                  />
                  <p id="gate-new-password-hint" className="text-xs text-muted-foreground">
                    Debe tener al menos 8 caracteres y ser distinta de la actual.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="gate-confirm-password">Confirmar nueva contraseña</Label>
                  <PasswordInput
                    id="gate-confirm-password"
                    name="confirm-password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={busy}
                  />
                </div>

                <Button type="submit" className="w-full" disabled={busy}>
                  {busy ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden="true" />
                      Guardando…
                    </>
                  ) : (
                    "Actualizar contraseña"
                  )}
                </Button>
              </form>
            )}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={onLogout}
              disabled={completing}
            >
              <LogOut className="size-4" aria-hidden />
              Cerrar sesión
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
