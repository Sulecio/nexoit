"use client";
// Nexo TI — Portal del cliente · consultar estado con código (v4.4.2, RF-100/T208)
// Porta la antigua CheckStatusForm (estilo view.php de osTicket): el flujo
// anónimo pide código + correo del solicitante; con sesión de cuenta basta el
// código (v4.4.2: la sesión autoriza contra el dueño del ticket). La consulta
// se valida con POST /api/portal/status y, si existe, se abre el detalle
// (portal-ticket-detail) con el hilo público y la respuesta.
// v4.4.6 (RF-116): también resuelve el enlace privado ?t=… del correo — con
// token no se pide nada: se consulta directo y aterriza en el detalle.
import { useEffect, useState } from "react";
import { Inbox, Loader2, Lock, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiPost } from "@/lib/nexoti/api";
import type { AuthUser } from "@/lib/nexoti/use-auth";
import type { StatusResult } from "./portal-shared";
import { PortalTicketDetail } from "./portal-ticket-detail";

interface PortalCheckStatusProps {
  /** Con sesión se omite el campo de correo (la sesión autoriza). */
  session?: AuthUser | null;
  /** Prefill (p. ej. desde ?code=…&email=… o tras crear un ticket). */
  initialCode?: string;
  initialEmail?: string;
  /** v4.4.6: token del enlace privado (?t=…) — consulta directa sin form. */
  initialToken?: string;
  /** Abre el diálogo de sesión en la pestaña indicada (sugerencia anónima). */
  onOpenAuth?: (tab: "login" | "registro") => void;
}

export function PortalCheckStatus({
  session, initialCode = "", initialEmail = "", initialToken, onOpenAuth,
}: PortalCheckStatusProps) {
  const [code, setCode] = useState(initialCode);
  const [email, setEmail] = useState(session?.email ?? initialEmail);
  const [query, setQuery] = useState<{ code?: string; email?: string; token?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Enlace privado: se resuelve apenas monta (sin pedir nada al usuario).
  useEffect(() => {
    if (!initialToken) return;
    let alive = true;
    setLoading(true);
    apiPost<StatusResult>("/api/portal/status", { token: initialToken })
      .then(() => { if (alive) setQuery({ token: initialToken }); })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : "El enlace privado no es válido");
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [initialToken]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase();
    const m = email.trim();
    if (!c || (!session && !m)) return;
    setLoading(true);
    setError(null);
    try {
      // Validación de acceso: si el ticket no existe o el correo no coincide,
      // la API responde 4xx y apiPost lanza con el mensaje del servidor.
      await apiPost<StatusResult>("/api/portal/status", session ? { code: c } : { code: c, email: m });
      setQuery(session ? { code: c } : { code: c, email: m });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el ticket");
      setQuery(null);
    } finally {
      setLoading(false);
    }
  };

  if (query) {
    return (
      <PortalTicketDetail
        code={query.code}
        email={query.email}
        token={query.token}
        onBack={() => {
          setQuery(null);
          setError(null);
        }}
      />
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Consultar un ticket</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Revisa el estado y la conversación de una solicitud.
        </p>
      </div>

      {loading && initialToken ? (
        <Card>
          <CardContent className="flex items-center gap-3 p-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Abriendo tu enlace privado…
          </CardContent>
        </Card>
      ) : (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {session ? "Consulta con tu cuenta" : "Consulta sin contraseña"}
          </CardTitle>
          <CardDescription>
            {session
              ? "Tu sesión autoriza la consulta: solo necesitas el código del ticket."
              : "Solo tu código y el correo con el que abriste el ticket."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            {!session && (
              <p className="flex items-start gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Ingresa el código del ticket (ej. TKT-0051) y el correo de contacto. No necesitas contraseña.
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="st-code">Código del ticket *</Label>
                <Input
                  id="st-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="TKT-0000"
                  maxLength={20}
                  required
                  className="h-11 font-mono uppercase"
                  autoFocus
                />
              </div>
              {!session && (
                <div className="grid gap-1.5">
                  <Label htmlFor="st-email">Tu correo electrónico *</Label>
                  <Input
                    id="st-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="maria@empresa.com"
                    maxLength={120}
                    required
                    className="h-11"
                  />
                </div>
              )}
            </div>
            {error && (
              <p
                role="alert"
                className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {error}
              </p>
            )}
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={loading || !code.trim() || (!session && !email.trim())}
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Inbox className="h-4 w-4" aria-hidden="true" />
              )}
              Ver estado de mi ticket
            </Button>
          </form>
        </CardContent>
      </Card>
      )}

      {/* Sugerencia de cuenta (solo anónimos) */}
      {!session && onOpenAuth && (
        <Card className="border-[var(--brand)]/25 bg-[var(--brand)]/5 dark:border-[var(--brand-bright)]/30 dark:bg-[var(--brand-bright)]/10">
          <CardContent className="flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--brand)]/10 text-[var(--brand)] dark:bg-[var(--brand-bright)]/15 dark:text-[var(--brand-bright)]"
              >
                <UserPlus className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-semibold">¿Consultas tickets seguido?</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Regístrate y sigue todas tus solicitudes en un solo lugar, sin códigos.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" variant="outline" onClick={() => onOpenAuth("login")}>
                Iniciar sesión
              </Button>
              <Button size="sm" onClick={() => onOpenAuth("registro")}>
                Crear cuenta
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
