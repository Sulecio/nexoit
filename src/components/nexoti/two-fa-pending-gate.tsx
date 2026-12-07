"use client";
// Nexo TI — Cerrojo de sesión pendiente de 2FA (v4.8, RF-159 · T2005)
// PANTALLA COMPLETA (no un diálogo) que bloquea la aplicación cuando la sesión
// llega marcada con twoFaPending: política 2FA obligatoria dentro del periodo
// de gracia. La monta page.tsx ANTES de AppShell/Portal para que ninguna vista
// quede alcanzable — el resto de la API responde 403 «two_fa_pending» salvo el
// flujo de configuración del propio 2FA (setup/enable/verify) y auth/me|logout.
// Flujo:
//  1. Se monta con <TwoFactorDialog> FORZADO (forceOpen: sin X, sin Esc, sin
//     clic fuera) — el usuario recorre QR → código → respaldos.
//  2. onEnabled entrega { backupCodes, token? }: el token NUEVO (sin el claim)
//     se retiene SIN cerrar el diálogo — los respaldos DEBEN verse antes de
//     continuar (no vuelven a mostrarse jamás).
//  3. Cuando el usuario confirma «Ya los guardé» el diálogo emite
//     onOpenChange(false): ahí se canjea el token (setSessionToken) y se
//     refresca la sesión; session.twoFaPending pasa a false y page.tsx
//     desmonta el cerrojo solo.
//  4. Escape hatch: «Cerrar sesión» (si la gracia ya venció, el login le
//     explicará que debe contactar a un administrador — no es asunto del gate).
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CalendarClock, Loader2, LogOut, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import { TwoFactorDialog } from "@/components/nexoti/two-factor-dialog";
import { setSessionToken } from "@/lib/nexoti/auth-client";
import type { AuthSession } from "@/lib/nexoti/use-auth";

/** Mensaje neutro de gracia: la fecha límite exacta no viaja en /auth/me. */
const GRACIA_TEXTO = "Periodo de gracia en curso";

export function TwoFaPendingGate({
  session,
  onRefresh,
  onLogout,
}: {
  /** Sesión marcada (twoFaPending=true) que disparó el cerrojo. */
  session: AuthSession;
  /** Refresca la sesión (GET /api/auth/me) tras el canje del token. */
  onRefresh: () => Promise<void> | void;
  /** Cierra la sesión (escape hatch de la pantalla). */
  onLogout: () => void;
}) {
  // Resultado del enable: se retiene hasta que el usuario confirma que guardó
  // los respaldos — el token nuevo NO se aplica antes para no refrescar la
  // sesión y desmontar el diálogo con los códigos aún en pantalla.
  const [enabled, setEnabled] = useState<{ backupCodes: string[]; token?: string } | null>(null);
  const [completing, setCompleting] = useState(false);
  // "Ya se intentó el canje": distingue un refresh EN CURSO de uno TERMINADO
  // que dejó la sesión marcada (p. ej. enable sin token — no debería ocurrir)
  // para rehabilitar la UI en vez de dejar el cerrojo congelado.
  const [attempted, setAttempted] = useState(false);

  const complete = useCallback(async () => {
    if (completing || !enabled) return;
    setCompleting(true);
    try {
      // RF-159: canje del token marcado por el nuevo (sin twoFaPending) ANTES
      // del refresh — si no, /api/auth/me seguiría reportando la sesión bloqueada.
      if (enabled.token) setSessionToken(enabled.token);
      await onRefresh();
      setAttempted(true);
      toast.success("Verificación en dos pasos activada", {
        description: "Tu cuenta quedó protegida y el acceso queda liberado.",
      });
      // Sin setCompleting(false) a propósito: si el refresh despeja el flag,
      // page.tsx desmonta este cerrojo de inmediato.
    } catch {
      toast.error("No se pudo finalizar la activación", {
        description: "Tu doble factor ya está activo; reintenta en unos momentos.",
      });
      setCompleting(false);
    }
  }, [completing, enabled, onRefresh]);

  // Red de seguridad: el refresh terminó (attempted) pero la sesión SIGUE
  // marcada → rehabilitar botones para reintentar o cerrar sesión. Diferido al
  // siguiente tick (mismo patrón que page.tsx) para no señalar la regla
  // react-hooks/set-state-in-effect con un render en cascada.
  useEffect(() => {
    if (!attempted || !session.twoFaPending) return;
    const t = setTimeout(() => {
      setCompleting(false);
      setAttempted(false);
    }, 0);
    return () => clearTimeout(t);
  }, [attempted, session]);

  // Cierre del diálogo forzado: solo procede tras un enable exitoso + la
  // confirmación de los respaldos («Ya los guardé — finalizar»). Antes de eso
  // la pantalla es infranqueable (la X, Esc y el clic fuera ya están anulados).
  const handleDialogOpenChange = useCallback(
    (o: boolean) => {
      if (!o && enabled) void complete();
    },
    [enabled, complete]
  );

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md">
        <Card>
          <CardHeader className="text-center">
            <span className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
              <ShieldCheck className="size-7" aria-hidden />
            </span>
            <CardTitle className="text-xl">Verificación en dos pasos requerida</CardTitle>
            <CardDescription className="text-balance">
              Tu organización exige la verificación en dos pasos para proteger tu cuenta.
              Configúrala ahora para continuar usando Nexo TI.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="rounded-md bg-muted px-3 py-2 text-center text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{session.name}</span>
              {" · "}
              <CalendarClock className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
              {GRACIA_TEXTO}
            </p>
            {completing ? (
              <p
                className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
                role="status"
                aria-live="polite"
              >
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Finalizando la activación…
              </p>
            ) : (
              <p className="text-center text-sm text-muted-foreground">
                Completa la ventana de configuración: escanea el código QR con tu app de
                autenticación, verifica el primer código y guarda tus códigos de respaldo.
              </p>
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

      {/* Configuración FORZADA del doble factor (RF-159): sin botón de cierre,
          sin Esc ni clic fuera. El canje del token y el refresh ocurren al
          confirmar los respaldos — ver handleDialogOpenChange. */}
      <TwoFactorDialog
        open
        forceOpen
        onOpenChange={handleDialogOpenChange}
        onEnabled={(data) => setEnabled(data)}
      />
    </div>
  );
}
