"use client";

/**
 * Nexo TI — Pantalla de restablecimiento de contraseña (v4.4.4, RF-106)
 *
 * Se abre con el enlace del correo (?reset=<token>) y también sirve al flujo
 * manual: si un administrador cambió la clave por el usuario, este entra y se
 * la piden nueva (mustChangePassword). Sin sesión: es el punto final público
 * del "olvidé mi clave". Estética alineada con LoginScreen (marca a la
 * izquierda en desktop, tarjeta centrada en móvil).
 */
import { useEffect, useState, type FormEvent } from "react";
import { CircleAlert, KeyRound, Loader2, ShieldCheck } from "lucide-react";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PasswordInput from "@/components/nexoti/password-input";
import { cn } from "@/lib/utils";
import { APP_AUTHOR, APP_TAGLINE, APP_VERSION_LABEL, APP_WEBSITE, copyrightYear } from "@/lib/nexoti/version";

interface ResetPasswordScreenProps {
  /** Token del enlace (?reset=…). */
  token: string;
  /** Al terminar con éxito: limpia ?reset= y vuelve al login. */
  onDone: () => void;
}

/** Requisitos visibles de la nueva clave (paridad con la política del API). */
const RULES = [
  { id: "len", label: "Al menos 8 caracteres", test: (v: string) => v.length >= 8 },
  { id: "num", label: "Un número o símbolo (recomendado)", test: (v: string) => /[0-9\W_]/.test(v) },
] as const;

export function ResetPasswordScreen({ token, onDone }: ResetPasswordScreenProps) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Limpieza defensiva: el token jamás debe quedar en la barra al terminar.
  useEffect(() => {
    if (done) {
      const t = setTimeout(onDone, 1800);
      return () => clearTimeout(t);
    }
  }, [done, onDone]);

  const rulesOk = RULES.every((r) => r.test(password));
  const match = confirm.length > 0 && password === confirm;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !rulesOk || !match) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "No se pudo restablecer la contraseña");
        return;
      }
      setPassword("");
      setConfirm("");
      setDone(true);
    } catch {
      setError("Sin conexión con el servidor. Revisa tu red e inténtalo de nuevo.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <main className="flex flex-1 items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm space-y-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl bg-primary text-lg font-black tracking-tight text-primary-foreground shadow-md">
              NX
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Nueva contraseña</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {done ? "Todo listo" : "Pon la clave nueva de tu cuenta de Nexo TI"}
              </p>
            </div>
          </div>

          {done ? (
            <div className="space-y-4" role="status">
              <Alert className="border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                <ShieldCheck className="size-4" aria-hidden="true" />
                <AlertTitle>Contraseña actualizada</AlertTitle>
                <p className="mt-1 text-sm">
                  Ya puedes iniciar sesión con tu nueva clave. Te llevamos al login…
                </p>
              </Alert>
              <Button type="button" className="w-full" onClick={onDone}>
                Ir a iniciar sesión
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="new-password">Contraseña nueva</Label>
                <PasswordInput
                  id="new-password"
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  required
                  autoFocus
                />
                <ul className="space-y-1" aria-label="Requisitos de la contraseña">
                  {RULES.map((r) => (
                    <li
                      key={r.id}
                      className={cn(
                        "flex items-center gap-1.5 text-xs",
                        r.test(password) ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "inline-block size-1.5 rounded-full",
                          r.test(password) ? "bg-emerald-500" : "bg-muted-foreground/40"
                        )}
                      />
                      {r.label}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirmar contraseña</Label>
                <Input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  disabled={submitting}
                  required
                  aria-invalid={confirm.length > 0 && !match ? true : undefined}
                />
                {confirm.length > 0 && !match && (
                  <p className="text-xs text-destructive" role="alert">
                    Las contraseñas no coinciden
                  </p>
                )}
              </div>

              {error && (
                <Alert variant="destructive" role="alert">
                  <CircleAlert className="size-4" aria-hidden="true" />
                  <AlertTitle>{error}</AlertTitle>
                </Alert>
              )}

              <Button
                type="submit"
                className="w-full"
                disabled={submitting || !rulesOk || !match}
                aria-busy={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                    Guardando…
                  </>
                ) : (
                  <>
                    <KeyRound className="size-4" aria-hidden="true" />
                    Restablecer contraseña
                  </>
                )}
              </Button>

              <p className="text-center text-xs text-muted-foreground">
                El enlace dura 1 hora y es de un solo uso. Si expiró, pide uno nuevo con
                «¿Olvidaste tu contraseña?» en el login.
              </p>
            </form>
          )}
        </div>
      </main>

      <footer className="border-t bg-card/60 py-4">
        <p className="mx-auto max-w-6xl px-6 text-center text-[11px] leading-relaxed text-muted-foreground">
          {APP_TAGLINE} · {APP_VERSION_LABEL} · {copyrightYear()} {APP_AUTHOR} ·{" "}
          <a href={APP_WEBSITE} className="underline hover:text-foreground" target="_blank" rel="noopener noreferrer">
            {APP_WEBSITE.replace(/^https?:\/\//, "")}
          </a>
        </p>
      </footer>
    </div>
  );
}
