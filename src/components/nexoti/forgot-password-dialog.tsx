"use client";

/**
 * Nexo TI — Diálogo "¿Olvidaste tu contraseña?" (v4.4.4, RF-106)
 *
 * Reutilizable desde la pantalla de login de la consola y desde el diálogo de
 * acceso del portal (mismo endpoint, mismo comportamiento). Honesta doble vía:
 *   · SMTP activo    → informa que el enlace llega por correo (1 h de vigencia).
 *   · SMTP inactivo  → informa que NO hay correo configurado y que se notificó
 *                      a los administradores para el cambio manual de clave.
 * La respuesta del backend es genérica (no revela si la cuenta existe).
 */
import { useEffect, useState, type FormEvent } from "react";
import { CircleAlert, KeyRound, Loader2, MailCheck, ShieldQuestion } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertTitle } from "@/components/ui/alert";

interface ForgotPasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prellenado con lo que el usuario ya escribió en el login. */
  initialIdentifier?: string;
}

interface ForgotResult {
  smtp: boolean;
  adminCount: number;
  message: string;
}

export function ForgotPasswordDialog({ open, onOpenChange, initialIdentifier = "" }: ForgotPasswordDialogProps) {
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ForgotResult | null>(null);

  // Al abrir: adopta lo tecleado en el login y limpia el resultado anterior.
  useEffect(() => {
    if (open) {
      setIdentifier(initialIdentifier);
      setResult(null);
      setError(null);
    }
  }, [open, initialIdentifier]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ identifier: identifier.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "No se pudo procesar la solicitud");
        return;
      }
      setResult({ smtp: data.smtp === true, adminCount: data.adminCount ?? 0, message: data.message ?? "" });
    } catch {
      setError("Sin conexión con el servidor. Revisa tu red e inténtalo de nuevo.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5 text-primary" aria-hidden="true" />
            ¿Olvidaste tu contraseña?
          </DialogTitle>
          <DialogDescription>
            Escribe tu usuario o correo y te ayudamos a recuperar el acceso.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-4" role="status">
            <Alert className={result.smtp ? "" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"}>
              {result.smtp ? (
                <MailCheck className="size-4" aria-hidden="true" />
              ) : (
                <ShieldQuestion className="size-4" aria-hidden="true" />
              )}
              <AlertTitle>
                {result.smtp ? "Enlace enviado" : "Notificamos a los administradores"}
              </AlertTitle>
              <p className="mt-1 text-sm leading-relaxed">{result.message}</p>
            </Alert>
            <Button
              type="button"
              className="w-full"
              onClick={() => onOpenChange(false)}
            >
              Entendido
            </Button>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="forgot-identifier">Usuario o correo</Label>
              <Input
                id="forgot-identifier"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                placeholder="usuario o nombre@empresa.com"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                disabled={submitting}
                required
                autoFocus
              />
              <p className="text-xs text-muted-foreground">
                Te enviaremos un enlace para poner una contraseña nueva, o avisaremos a un
                administrador si el servidor no tiene correo configurado.
              </p>
            </div>

            {error && (
              <Alert variant="destructive" role="alert">
                <CircleAlert className="size-4" aria-hidden="true" />
                <AlertTitle>{error}</AlertTitle>
              </Alert>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
              >
                Cancelar
              </Button>
              <Button type="submit" className="flex-1" disabled={submitting || identifier.trim().length < 3}>
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    Enviando…
                  </>
                ) : (
                  "Recuperar acceso"
                )}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
