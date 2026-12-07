"use client";
// Nexo TI — Administración de seguridad (v4.8 · T1009 + T2005)
// Pestaña «Seguridad»: tres tarjetas apiladas —
//  1. SSO/OIDC con claim de grupos y mapeo grupos→roles (v4.8, RF-168)
//  2. Política de doble factor: opcional | recomendado | obligatorio con
//     periodo de gracia en días (v4.8, RF-159)
//  3. Restablecer el 2FA de un usuario (v4.8, RF-160): buscador + re-autenticación
//     con la contraseña del admin actuante → POST /api/auth/2fa/admin-reset
// El client secret NUNCA vuelve del servidor: el GET expone solo
// sso_client_secret_configurado y la UI trabaja con un placeholder.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, CheckCircle2, ChevronsUpDown, Copy, Info, KeyRound, Link2, Loader2,
  Save, Search, ShieldAlert, ShieldCheck, ShieldOff, UserPlus, X, Zap,
} from "lucide-react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover, PopoverContent, PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PasswordInput } from "@/components/nexoti/password-input";
import { apiGet, apiPost, apiPut } from "@/lib/nexoti/api";
import { cn } from "@/lib/utils";

/** Literal especial que limpia el client secret (mismo contrato que la API). */
const SECRET_LIMPIAR = "(limpiar)";

type RolSso = "solicitante" | "agente";
type Politica2FA = "opcional" | "recomendado" | "obligatorio";

/** Roles válidos en el mapeo grupos→roles del SSO (RF-168, igual que la API). */
const SSO_MAP_ROLES = ["solicitante", "agente", "administrador"] as const;

/** Etiquetas legibles de los roles (picker del restablecimiento 2FA). */
const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  agente: "Agente",
  solicitante: "Solicitante",
};

interface SeguridadData {
  sso_enabled: boolean;
  sso_nombre: string;
  sso_issuer: string;
  sso_client_id: string;
  sso_auto_provision: boolean;
  sso_rol_default: RolSso;
  sso_roles_claim: string;
  sso_role_map: string;
  politica_2fa: Politica2FA;
  politica_2fa_gracia_dias: number;
  politica_2fa_desde: string | null;
  sso_client_secret_configurado: boolean;
}

/** Respuesta de POST /api/auth/sso/test (siempre 200; el error es un dato). */
interface SsoTestResult {
  ok: boolean;
  authorization_endpoint?: string | null;
  token_endpoint?: string | null;
  error?: string;
}

/** Usuario del picker de restablecimiento (subset del GET /api/users). */
interface UserPick {
  id: string;
  name: string;
  username?: string | null;
  email: string;
  role: string;
  active: boolean;
}

/** Normaliza el valor crudo de politica_2fa del GET. */
function normalizaPolitica(v: unknown): Politica2FA {
  return v === "recomendado" || v === "obligatorio" ? v : "opcional";
}

/**
 * Validación EN VIVO del JSON de mapeo grupos→roles (mismo criterio que el
 * backend): objeto plano, grupos 1-60, roles del set válido, máx. 30 entradas.
 * Devuelve null cuando el valor es válido (vacío = sin mapeo).
 */
function validarRoleMap(raw: string): string | null {
  const s = raw.trim();
  if (s === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(s);
  } catch {
    return "JSON inválido: revisa comillas dobles, llaves y comas.";
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return 'Debe ser un objeto { "grupo": "rol" }.';
  }
  const entradas = Object.entries(parsed as Record<string, unknown>);
  if (entradas.length > 30) return "El mapeo admite hasta 30 grupos.";
  for (const [grupo, rol] of entradas) {
    if (!grupo.trim()) return "Hay un grupo vacío en el mapeo.";
    if (grupo.length > 60) return `El grupo «${grupo}» excede 60 caracteres.`;
    if (typeof rol !== "string" || !(SSO_MAP_ROLES as readonly string[]).includes(rol)) {
      return `Rol inválido para «${grupo}»: debe ser solicitante, agente o administrador.`;
    }
  }
  return null;
}

export function AdminSeguridad() {
  const [data, setData] = useState<SeguridadData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [secret, setSecret] = useState(""); // solo se envía si no está vacío
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SsoTestResult | null>(null);
  const [origin, setOrigin] = useState("");
  // v4.8 (RF-159): gracia de la política obligatoria (input numérico 0-90)
  const [graciaInput, setGraciaInput] = useState("");
  const [graciaSaving, setGraciaSaving] = useState(false);
  // v4.8 (RF-160): picker + confirmación del restablecimiento administrativo
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerUsers, setPickerUsers] = useState<UserPick[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [target, setTarget] = useState<UserPick | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [adminPassword, setAdminPassword] = useState("");
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  // Carga inicial: la sesión admin ya trae los campos planos del GET.
  useEffect(() => {
    let alive = true;
    apiGet<Partial<SeguridadData>>("/api/settings")
      .then((res) => {
        if (!alive) return;
        const gracia =
          typeof res.politica_2fa_gracia_dias === "number" && res.politica_2fa_gracia_dias >= 0
            ? res.politica_2fa_gracia_dias
            : 7;
        setData({
          sso_enabled: res.sso_enabled === true,
          sso_nombre: res.sso_nombre ?? "",
          sso_issuer: res.sso_issuer ?? "",
          sso_client_id: res.sso_client_id ?? "",
          sso_auto_provision: res.sso_auto_provision === true,
          sso_rol_default: res.sso_rol_default === "agente" ? "agente" : "solicitante",
          sso_roles_claim: res.sso_roles_claim ?? "",
          sso_role_map: res.sso_role_map ?? "",
          politica_2fa: normalizaPolitica(res.politica_2fa),
          politica_2fa_gracia_dias: gracia,
          politica_2fa_desde: res.politica_2fa_desde ?? null,
          sso_client_secret_configurado: res.sso_client_secret_configurado === true,
        });
        setGraciaInput(String(gracia));
      })
      .catch((e) => {
        if (alive) setLoadError(e instanceof Error ? e.message : "No se pudo cargar la configuración");
      });
    return () => { alive = false; };
  }, []);

  useEffect(() => { setOrigin(window.location.origin); }, []);

  // v4.8 (RF-160): búsqueda con debounce contra GET /api/users?q= (staff).
  // El filtrado de activos es local: las cuentas inactivas no se rescatan.
  useEffect(() => {
    if (!pickerOpen) return;
    let alive = true;
    const t = setTimeout(() => {
      setPickerLoading(true);
      apiGet<{ data?: UserPick[] }>(`/api/users?q=${encodeURIComponent(pickerQuery.trim())}`)
        .then((res) => {
          if (!alive) return;
          setPickerUsers((res.data ?? []).filter((u) => u.active === true));
        })
        .catch(() => {
          if (alive) setPickerUsers([]);
        })
        .finally(() => {
          if (alive) setPickerLoading(false);
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [pickerOpen, pickerQuery]);

  const redirectUri = `${origin || ""}/api/auth/sso/callback`;

  const ssoIncompleto = (): boolean =>
    data?.sso_issuer.trim() === "" || data?.sso_client_id.trim() === "";

  /** Validación en vivo del textarea de mapeo (deriva del estado, sin sync). */
  const roleMapError = data ? validarRoleMap(data.sso_role_map) : null;

  /** Relee /api/settings y fusiona los campos de política (refresca
   *  politica_2fa_desde tras activar «obligatorio», que el backend sella). */
  const recargarPolitica = async () => {
    const res = await apiGet<Partial<SeguridadData>>("/api/settings");
    setData((prev) =>
      prev
        ? {
            ...prev,
            politica_2fa: normalizaPolitica(res.politica_2fa),
            politica_2fa_desde: res.politica_2fa_desde ?? null,
          }
        : prev
    );
  };

  /** Activar exige issuer + client_id; si faltan, avisa y NO mueve el switch. */
  const onToggleSso = (next: boolean) => {
    if (!data) return;
    if (next && ssoIncompleto()) {
      toast.warning("Completa primero la URL del emisor y el Client ID", {
        description: "El SSO no puede activarse sin la configuración del proveedor.",
      });
      return;
    }
    setData({ ...data, sso_enabled: next });
  };

  const onGuardarSso = async () => {
    if (!data || saving) return;
    if (data.sso_enabled && ssoIncompleto()) {
      toast.error("No se puede guardar: el SSO activo exige URL del emisor y Client ID.");
      return;
    }
    // v4.8 (RF-168): el mapeo JSON se valida en el cliente ANTES de guardar.
    if (roleMapError) {
      toast.error("Revisa el mapeo de grupos a roles", { description: roleMapError });
      return;
    }
    const body: Record<string, unknown> = {
      sso_enabled: data.sso_enabled,
      sso_issuer: data.sso_issuer,
      sso_client_id: data.sso_client_id,
      sso_auto_provision: data.sso_auto_provision,
      sso_rol_default: data.sso_rol_default,
      sso_roles_claim: data.sso_roles_claim.trim(),
      sso_role_map: data.sso_role_map.trim(),
    };
    // El nombre es opcional en el formulario pero la API exige 1-60 si va.
    if (data.sso_nombre.trim() !== "") body.sso_nombre = data.sso_nombre;
    // El secreto solo viaja si el admin escribió algo ("(limpiar)" tal cual).
    if (secret !== "") body.sso_client_secret = secret;

    setSaving(true);
    try {
      await apiPut("/api/settings", body);
      const configurado = secret === "" ? data.sso_client_secret_configurado : secret !== SECRET_LIMPIAR;
      setData({ ...data, sso_client_secret_configurado: configurado });
      setSecret("");
      toast.success("Configuración de SSO guardada", {
        description: data.sso_enabled
          ? "El botón de acceso corporativo aparecerá en el login."
          : "El acceso corporativo queda oculto en el login.",
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la configuración de SSO");
    } finally {
      setSaving(false);
    }
  };

  /** Prueba el issuer ACTUAL del formulario (no el guardado). */
  const onProbarConexion = async () => {
    if (!data || testing) return;
    const issuer = data.sso_issuer.trim();
    if (issuer === "") {
      toast.warning("Ingresa primero la URL del emisor para probar la conexión.");
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await apiPost<SsoTestResult>("/api/auth/sso/test", { issuer }));
    } catch (e) {
      setTestResult({ ok: false, error: e instanceof Error ? e.message : "No se pudo probar la conexión" });
    } finally {
      setTesting(false);
    }
  };

  const copiarRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      toast.success("URL de redirección copiada al portapapeles");
    } catch {
      toast.error("No se pudo copiar. Selecciona el texto manualmente.");
    }
  };

  /** La política 2FA guarda al cambiar (optimista con rollback). */
  const onPoliticaChange = async (next: Politica2FA) => {
    if (!data) return;
    const prev = data.politica_2fa;
    setData({ ...data, politica_2fa: next });
    try {
      await apiPut("/api/settings", { politica_2fa: next });
      toast.success("Política de doble factor actualizada", {
        description:
          next === "obligatorio"
            ? "Los usuarios sin doble factor deberán configurarlo al iniciar sesión (raíz exenta)."
            : next === "recomendado"
              ? "Se recomendará a los usuarios activar la verificación en dos pasos."
              : "La verificación en dos pasos queda a criterio de cada usuario.",
      });
      // Al activar «obligatorio» el backend sella politica_2fa_desde: se relee
      // para mostrar la fecha real de inicio de la gracia.
      if (next === "obligatorio") await recargarPolitica();
    } catch (e) {
      setData({ ...data, politica_2fa: prev });
      toast.error(e instanceof Error ? e.message : "No se pudo guardar la política de doble factor");
    }
  };

  /** v4.8 (RF-159): guarda los días de gracia (entero 0-90). */
  const onGuardarGracia = async () => {
    if (!data || graciaSaving) return;
    const raw = graciaInput.trim();
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isInteger(n) || n < 0 || n > 90) {
      toast.error("Los días de gracia deben ser un entero entre 0 y 90.");
      return;
    }
    setGraciaSaving(true);
    try {
      await apiPut("/api/settings", {
        politica_2fa: data.politica_2fa,
        politica_2fa_gracia_dias: n,
      });
      setData({ ...data, politica_2fa_gracia_dias: n });
      toast.success("Periodo de gracia actualizado", {
        description:
          n === 0
            ? "Sin gracia: quien no tenga doble factor queda bloqueado en el próximo inicio de sesión."
            : `Los usuarios tienen ${n} ${n === 1 ? "día" : "días"} para configurar su doble factor.`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo guardar el periodo de gracia");
    } finally {
      setGraciaSaving(false);
    }
  };

  /** v4.8 (RF-160): restablecimiento administrativo del segundo factor. */
  const confirmReset = async () => {
    if (resetting || !target) return;
    setResetting(true);
    setResetError(null);
    try {
      await apiPost<{ ok: boolean; user: { id: string; name: string; email: string } }>(
        "/api/auth/2fa/admin-reset",
        { userId: target.id, password: adminPassword }
      );
      toast.success("Segundo factor restablecido", {
        description: `${target.name} deberá configurarlo de nuevo al iniciar sesión.`,
      });
      setConfirmOpen(false);
      setTarget(null);
      setAdminPassword("");
      setResetError(null);
    } catch (e) {
      // 400/401/403/404: el mensaje del body llega en el Error (helper api).
      const msg = e instanceof Error ? e.message : "No se pudo restablecer el segundo factor";
      setResetError(msg);
      toast.error("No se pudo restablecer el segundo factor", { description: msg });
    } finally {
      setResetting(false);
    }
  };

  if (loadError) {
    return (
      <Alert variant="destructive" role="alert">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>No se pudo cargar la configuración de seguridad</AlertTitle>
        <AlertDescription>{loadError}</AlertDescription>
      </Alert>
    );
  }

  if (!data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-[28rem] w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  const fechaActivacion = data.politica_2fa_desde
    ? new Date(data.politica_2fa_desde).toLocaleDateString("es-GT", {
        day: "numeric", month: "long", year: "numeric",
      })
    : null;
  const graciaSucia = Number(graciaInput.trim()) !== data.politica_2fa_gracia_dias;

  return (
    <div className="space-y-4">
      {/* ==================== Card 1 · SSO (OIDC) ==================== */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
            Inicio de sesión único (SSO · OIDC)
          </CardTitle>
          <CardDescription>
            Permite entrar con un proveedor de identidad corporativo (OIDC). El botón
            aparece en el login solo cuando está activo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Interruptor principal */}
          <div className="flex items-center justify-between gap-4 rounded-lg border bg-muted/30 p-3">
            <div className="space-y-0.5">
              <Label htmlFor="sso-enabled" className="text-sm font-medium">Activar SSO</Label>
              <p className="text-xs text-muted-foreground">
                Requiere la URL del emisor y el Client ID antes de activarse.
              </p>
            </div>
            <Switch
              id="sso-enabled"
              checked={data.sso_enabled}
              onCheckedChange={onToggleSso}
              aria-label="Activar el inicio de sesión único"
            />
          </div>

          {/* Credenciales del proveedor */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="sso-nombre">Nombre visible</Label>
              <Input
                id="sso-nombre"
                value={data.sso_nombre}
                onChange={(e) => setData({ ...data, sso_nombre: e.target.value })}
                placeholder="Continuar con…"
                maxLength={60}
              />
              <p className="text-xs text-muted-foreground">
                Texto del botón en el login (p. ej. «Continuar con Microsoft»).
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sso-issuer">URL del emisor</Label>
              <Input
                id="sso-issuer"
                value={data.sso_issuer}
                onChange={(e) => setData({ ...data, sso_issuer: e.target.value })}
                placeholder="https://proveedor.example.com"
                maxLength={200}
                inputMode="url"
                autoComplete="url"
              />
              <p className="text-xs text-muted-foreground">
                URL base del proveedor; el sistema descubre los endpoints OIDC automáticamente.
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sso-client-id">Client ID</Label>
              <Input
                id="sso-client-id"
                value={data.sso_client_id}
                onChange={(e) => setData({ ...data, sso_client_id: e.target.value })}
                placeholder="identificador-de-aplicacion"
                maxLength={120}
                autoComplete="off"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sso-secret">Client Secret</Label>
              <Input
                id="sso-secret"
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={
                  data.sso_client_secret_configurado
                    ? "•••••••• (sin cambios)"
                    : "Pega el client secret"
                }
                maxLength={200}
                autoComplete="new-password"
              />
              <p className="text-xs text-muted-foreground">
                Déjalo vacío para conservar el actual; escribe «(limpiar)» para eliminarlo.
              </p>
            </div>
          </div>

          {/* Aprovisionamiento de usuarios nuevos */}
          <fieldset className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Usuarios nuevos
            </legend>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="sso-autoprovision" className="text-sm font-medium">
                  Crear usuarios automáticamente al primer inicio
                </Label>
                <p className="text-xs text-muted-foreground">
                  Si se desactiva, solo entrarán las cuentas ya registradas.
                </p>
              </div>
              <Switch
                id="sso-autoprovision"
                checked={data.sso_auto_provision}
                onCheckedChange={(v) => setData({ ...data, sso_auto_provision: v })}
                aria-label="Crear usuarios automáticamente al primer inicio de sesión"
              />
            </div>
            <div className="grid gap-1.5 sm:max-w-sm">
              <Label htmlFor="sso-rol">Rol de los usuarios nuevos</Label>
              <Select
                value={data.sso_rol_default}
                onValueChange={(v) => setData({ ...data, sso_rol_default: v as RolSso })}
                disabled={!data.sso_auto_provision}
              >
                <SelectTrigger id="sso-rol" className="h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="solicitante">Solicitante</SelectItem>
                  <SelectItem value="agente">Agente</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Se aplica al aprovisionar una cuenta inexistente.
              </p>
            </div>
          </fieldset>

          {/* v4.8 (RF-168): roles derivados de los grupos del proveedor */}
          <fieldset className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Roles desde el proveedor
            </legend>
            <div className="grid gap-1.5 sm:max-w-sm">
              <Label htmlFor="sso-roles-claim">Claim de grupos/roles</Label>
              <Input
                id="sso-roles-claim"
                value={data.sso_roles_claim}
                onChange={(e) => setData({ ...data, sso_roles_claim: e.target.value })}
                placeholder="groups"
                maxLength={60}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                Claim del token donde el proveedor lista los grupos del usuario (vacío usa «groups»).
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sso-role-map">Mapeo de grupos a roles</Label>
              <Textarea
                id="sso-role-map"
                value={data.sso_role_map}
                onChange={(e) => setData({ ...data, sso_role_map: e.target.value })}
                rows={4}
                spellCheck={false}
                placeholder={'{"helpdesk-agentes": "agente", "helpdesk-admins": "administrador"}'}
                className="font-mono text-xs"
                aria-invalid={roleMapError !== null || undefined}
                aria-describedby={roleMapError ? "sso-role-map-error" : undefined}
              />
              {roleMapError ? (
                <p className="text-xs text-destructive" role="alert" id="sso-role-map-error">
                  {roleMapError}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  JSON {"{ grupo: rol }"} — roles válidos: solicitante, agente o administrador (hasta 30 grupos).
                </p>
              )}
            </div>
            <Alert>
              <Info className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                PKCE S256 se envía automáticamente en cada autorización; sin mapeo aplicable
                se usa el rol por defecto.
              </AlertDescription>
            </Alert>
          </fieldset>

          {/* URL de redirección para el IdP */}
          <Alert>
            <Link2 className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>URL de redirección a registrar en tu proveedor</AlertTitle>
            <AlertDescription>
              <div className="flex flex-wrap items-center gap-2">
                <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                  {redirectUri}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-11 p-0"
                  onClick={copiarRedirect}
                  aria-label="Copiar la URL de redirección"
                  title="Copiar la URL de redirección"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </AlertDescription>
          </Alert>

          {/* Resultado de la prueba de conexión */}
          {testResult && (
            testResult.ok ? (
              <Alert className="border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>Conexión correcta con el proveedor</AlertTitle>
                <AlertDescription className="text-emerald-800 dark:text-emerald-300">
                  <p className="font-mono text-xs break-all">
                    authorize: {testResult.authorization_endpoint || "(no anunciado)"}
                  </p>
                  <p className="font-mono text-xs break-all">
                    token: {testResult.token_endpoint || "(no anunciado)"}
                  </p>
                </AlertDescription>
              </Alert>
            ) : (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>No se pudo conectar con el proveedor</AlertTitle>
                <AlertDescription>{testResult.error ?? "Error desconocido"}</AlertDescription>
              </Alert>
            )
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={onGuardarSso} disabled={saving} className="h-11">
              {saving
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <Save className="h-4 w-4" aria-hidden="true" />}
              Guardar configuración
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onProbarConexion}
              disabled={testing}
              className="h-11"
            >
              {testing
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <Zap className="h-4 w-4" aria-hidden="true" />}
              Probar conexión
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ==================== Card 2 · Política 2FA ==================== */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Política de doble factor (2FA)
          </CardTitle>
          <CardDescription>
            Opcional, recomendada u obligatoria con periodo de gracia. La cuenta raíz está
            exenta de la imposición.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="politica-2fa">Política</Label>
              <Select value={data.politica_2fa} onValueChange={(v) => onPoliticaChange(v as Politica2FA)}>
                <SelectTrigger id="politica-2fa" className="h-11 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="opcional">Opcional</SelectItem>
                  <SelectItem value="recomendado">Recomendado</SelectItem>
                  <SelectItem value="obligatorio">Obligatorio</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Se guarda automáticamente al cambiar la selección.
              </p>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="politica-2fa-gracia">Días de gracia (0-90)</Label>
              <div className="flex gap-2">
                <Input
                  id="politica-2fa-gracia"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={90}
                  step={1}
                  value={graciaInput}
                  onChange={(e) => setGraciaInput(e.target.value)}
                  disabled={graciaSaving}
                  className="h-11"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 shrink-0"
                  onClick={onGuardarGracia}
                  disabled={graciaSaving || !graciaSucia}
                >
                  {graciaSaving
                    ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    : <Save className="h-4 w-4" aria-hidden="true" />}
                  Guardar
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Días para configurar el doble factor una vez exigida la política. 0 = bloqueo inmediato.
              </p>
            </div>
          </div>

          {data.politica_2fa === "obligatorio" ? (
            <Alert>
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>
                Política obligatoria {fechaActivacion ? `activa desde el ${fechaActivacion}` : "activa"}
              </AlertTitle>
              <AlertDescription>
                Los usuarios sin doble factor deberán configurarlo al iniciar sesión; la cuenta
                raíz está exenta. Vencida la gracia, el acceso se deniega hasta que un
                administrador lo restablezca (tarjeta inferior).
              </AlertDescription>
            </Alert>
          ) : (
            <Alert>
              <Info className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                Con «obligatorio», los usuarios sin doble factor quedan bloqueados al vencer el
                periodo de gracia; la cuenta raíz está exenta y los bloqueos se rescatan desde
                la tarjeta «Restablecer 2FA de un usuario».
              </AlertDescription>
            </Alert>
          )}

          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <UserPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Los usuarios gestionan su 2FA en Preferencias → Seguridad y privacidad.
          </p>
        </CardContent>
      </Card>

      {/* ==================== Card 3 · Restablecer 2FA (RF-160) ==================== */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldOff className="h-4 w-4 text-primary" aria-hidden="true" />
            Restablecer 2FA de un usuario
          </CardTitle>
          <CardDescription>
            Vía de rescate para quien perdió su segundo factor o cuya gracia venció: se limpia
            su TOTP y se abre un periodo de gracia individual. Requiere tu contraseña.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Buscador de usuario (combobox contra GET /api/users?q=) */}
          <div className="grid gap-1.5">
            <Label htmlFor="reset-user-picker">Usuario</Label>
            <Popover
              open={pickerOpen}
              onOpenChange={(o) => {
                setPickerOpen(o);
                if (o) setPickerQuery("");
              }}
            >
              <PopoverTrigger asChild>
                <Button
                  id="reset-user-picker"
                  type="button"
                  variant="outline"
                  role="combobox"
                  aria-expanded={pickerOpen}
                  className="h-11 w-full justify-between font-normal"
                >
                  <span className="min-w-0 truncate text-left">
                    {target
                      ? `${target.name} · ${target.email}`
                      : "Buscar por nombre, usuario o correo…"}
                  </span>
                  <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[20rem] p-0" align="start">
                <Command shouldFilter={false}>
                  <CommandInput
                    value={pickerQuery}
                    onValueChange={setPickerQuery}
                    placeholder="Nombre, usuario o correo…"
                  />
                  <CommandList>
                    {pickerLoading ? (
                      <div
                        className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground"
                        role="status"
                      >
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        Buscando usuarios…
                      </div>
                    ) : pickerUsers.length === 0 ? (
                      <CommandEmpty>
                        {pickerQuery.trim()
                          ? `Sin resultados para «${pickerQuery.trim()}».`
                          : "Sin usuarios disponibles."}
                      </CommandEmpty>
                    ) : (
                      <CommandGroup>
                        {pickerUsers.slice(0, 50).map((u) => (
                          <CommandItem
                            key={u.id}
                            value={u.id}
                            onSelect={() => {
                              setTarget(u);
                              setPickerOpen(false);
                            }}
                            className={cn(target?.id === u.id && "bg-accent")}
                          >
                            <Search className="size-4 shrink-0 opacity-40" aria-hidden="true" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium">{u.name}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {u.email}
                              </span>
                            </span>
                            <Badge variant="outline" className="shrink-0">
                              {ROLE_LABELS[u.role] ?? u.role}
                            </Badge>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    )}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
            <p className="text-xs text-muted-foreground">
              Solo cuentas activas. La cuenta raíz solo puede ser restablecida por otra raíz.
            </p>
          </div>

          {/* Resumen del elegido + acción */}
          {target && (
            <div className="flex items-start justify-between gap-3 rounded-lg border bg-muted/30 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{target.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {target.email}
                  {target.username ? ` · @${target.username}` : ""}
                </p>
                <Badge variant="outline" className="mt-1.5">
                  {ROLE_LABELS[target.role] ?? target.role}
                </Badge>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label="Quitar el usuario seleccionado"
                onClick={() => setTarget(null)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          )}
          <Button
            type="button"
            variant="outline"
            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive dark:border-destructive/50"
            disabled={!target}
            onClick={() => {
              setAdminPassword("");
              setResetError(null);
              setConfirmOpen(true);
            }}
          >
            <ShieldOff className="h-4 w-4" aria-hidden="true" />
            Restablecer segundo factor
          </Button>
        </CardContent>
      </Card>

      {/* Confirmación del restablecimiento: pide la contraseña del ADMIN actuante */}
      <AlertDialog
        open={confirmOpen}
        onOpenChange={(o) => {
          setConfirmOpen(o);
          if (!o) {
            setAdminPassword("");
            setResetError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Restablecer el segundo factor?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará el TOTP y los códigos de respaldo de{" "}
              <strong>{target?.name}</strong>
              {target ? ` (${target.email})` : ""}. Deberá configurar su verificación en dos
              pasos de nuevo al iniciar sesión y se abrirá un periodo de gracia individual. El
              usuario recibirá una notificación y la acción quedará en la bitácora de auditoría.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reset-admin-password">Tu contraseña (administrador)</Label>
            <PasswordInput
              id="reset-admin-password"
              autoComplete="current-password"
              placeholder="••••••••"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              disabled={resetting}
              required
              aria-invalid={resetError !== null || undefined}
              aria-describedby={resetError ? "reset-admin-error" : undefined}
            />
            {resetError && (
              <Alert variant="destructive" id="reset-admin-error">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                <AlertTitle>{resetError}</AlertTitle>
              </Alert>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetting}>Cancelar</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void confirmReset()}
              disabled={resetting || !adminPassword}
              aria-busy={resetting}
            >
              {resetting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {resetting ? "Restableciendo…" : "Restablecer segundo factor"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
