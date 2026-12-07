"use client";

/**
 * Nexo TI — Cambio de contraseña propia (v2.2)
 *
 * Diálogo reutilizable con dos modos:
 * - Voluntario (forced=false): desde el menú de cuenta del topbar; se puede
 *   cerrar libremente (X, Escape o clic fuera).
 * - Forzado (forced=true): cuando la sesión trae mustChangePassword (p. ej.
 *   primer ingreso del root); NO se puede cerrar hasta completar el cambio.
 *
 * Submit → POST /api/auth/change-password { currentPassword, newPassword }.
 * Los errores del servidor (400/403 con { error }) se muestran en un Alert
 * destructive; el éxito dispara toast.success + onDone().
 */
import { useEffect, useState } from "react";
import { AlertCircle, Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import PasswordInput from "@/components/nexoti/password-input";
import { cn } from "@/lib/utils";

export function ChangePasswordDialog({
  open,
  forced = false,
  onDone,
}: {
  open: boolean;
  /** Modo bloqueante: no se puede cerrar hasta completar el cambio. */
  forced?: boolean;
  /** Se invoca al completar el cambio (y al cancelar en modo voluntario). */
  onDone: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Formulario limpio en cada apertura (evita filtrar contraseñas entre sesiones)
  useEffect(() => {
    if (open) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setError(null);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    // Validación local previa al envío
    if (!currentPassword) {
      setError("Introduce tu contraseña actual.");
      return;
    }
    if (newPassword.length < 8) {
      setError("La nueva contraseña debe tener al menos 8 caracteres.");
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
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(data.error ?? "No se pudo actualizar la contraseña. Inténtalo de nuevo.");
        return;
      }
      toast.success("Contraseña actualizada");
      onDone();
    } catch {
      setError("Error de red al actualizar la contraseña. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        // En modo forzado el diálogo solo se cierra desde onDone (cambio exitoso)
        if (!nextOpen && !forced) onDone();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!forced}
        onInteractOutside={(e) => {
          if (forced) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (forced) e.preventDefault();
        }}
      >
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-400"
            >
              <ShieldAlert className="h-5 w-5" />
            </span>
            <DialogTitle>{forced ? "Cambia tu contraseña" : "Cambiar mi contraseña"}</DialogTitle>
          </div>
          <DialogDescription>
            {forced
              ? "Por seguridad debes establecer una nueva contraseña antes de continuar."
              : "Elige una contraseña nueva para tu cuenta; necesitarás confirmar la actual."}
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)} noValidate>
          {error ? (
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="current-password">Contraseña actual</Label>
            <PasswordInput
              id="current-password"
              name="current-password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              disabled={busy}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="new-password">Nueva contraseña</Label>
              {newPassword.length > 0 ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "text-xs font-medium",
                    newPassword.length >= 8
                      ? "text-green-600 dark:text-green-400"
                      : "text-destructive"
                  )}
                >
                  {newPassword.length} / 8
                </span>
              ) : null}
            </div>
            <PasswordInput
              id="new-password"
              name="new-password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={busy}
              aria-describedby="new-password-hint"
            />
            <p id="new-password-hint" className="text-xs text-muted-foreground">
              Debe tener al menos 8 caracteres y ser distinta de la actual.
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirm-password">Confirmar nueva contraseña</Label>
            <PasswordInput
              id="confirm-password"
              name="confirm-password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={busy}
            />
          </div>

          <DialogFooter>
            {!forced ? (
              <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
                Cancelar
              </Button>
            ) : null}
            <Button type="submit" disabled={busy}>
              {busy ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : null}
              {busy ? "Guardando…" : "Actualizar contraseña"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
