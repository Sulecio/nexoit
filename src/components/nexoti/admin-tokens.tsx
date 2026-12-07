"use client";
// Nexo TI — Administración de tokens personales de API (RF-136 / RF-156 / RF-166·167):
// 1) Tabla con dueño (vista «todos» para admins), alcances, consumo, expiración y estado.
// 2) Alta en dialog: el token en claro (raw) se muestra UNA sola vez en un
//    diálogo bloqueante que solo se cierra con «Ya lo copié».
// 3) Revocación con confirmación destructiva.
// 4) Edición de límites de uso: rate-limit por minuto y cuota mensual (v4.7).
// 5) v4.8 (RF-166/167): informe mensual de uso con costo informativo y
//    configuración de facturación de la API (solo administradores).
import { useState, type JSX } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle, Ban, BarChart3, Copy, Download, KeyRound, Loader2, Plus, Receipt,
  RefreshCw, Save, ShieldCheck, SlidersHorizontal, TriangleAlert,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, fmtDateTime } from "@/lib/nexoti/api";
import { useList } from "@/lib/nexoti/hooks";
import { cn } from "@/lib/utils";

// ==================== Tipos y vocabulario local ====================

interface ApiTokenRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
  user?: { name: string } | null;
  // v4.7 (RF-156): límites y consumo del token.
  rateLimitPerMin: number | null;
  quotaMonthly: number | null;
  usageCount: number;
  usageWindowStart: string | null;
}

interface TokenCreatedResponse {
  token: {
    id: string;
    name: string;
    prefix: string;
    raw: string;
    scopes: string[];
    expiresAt: string | null;
  };
  aviso?: string;
}

interface TokensResponse { data: ApiTokenRow[] }

/** Fila del informe mensual de uso (GET /api/admin/api-usage/informe, v4.8). */
interface InformeTokenRow {
  tokenId: string;
  nombre: string;
  usuario: string;
  llamadas: number;
  quotaMonthly: number | null;
  costo: number;
  revocado: boolean;
}

/** (v4.9, RF-175) Endpoint del top 10 del informe mensual de uso. */
interface InformeEndpointRow {
  ruta: string;
  metodo: string;
  llamadas: number;
  errores: number;
}

/** (v4.9, RF-176) Consumo y presupuesto de una organización en el informe. */
interface InformeOrgRow {
  orgId: string;
  nombre: string;
  llamadas: number;
  costo: number;
  presupuesto: number | null;
  pct: number | null;
  excedido: boolean;
}

/** Respuesta del informe mensual de uso de la API (v4.8, RF-166; v4.9 RF-175/176). */
interface InformeResponse {
  mes: string;
  moneda: string;
  costoPorLlamada: number;
  billingActivo: boolean;
  totalLlamadas: number;
  totalCosto: number;
  tokens: InformeTokenRow[];
  mesesDisponibles: string[];
  // v4.9 (RF-175/176): desglose por endpoint (top 10), errores totales y
  // consumo por organización contra su presupuesto mensual.
  endpoints?: InformeEndpointRow[];
  totalErrores?: number;
  organizaciones?: InformeOrgRow[];
}

/** Claves de facturación que GET /api/settings devuelve solo a admins (v4.8). */
interface BillingSettings {
  api_billing_enabled?: boolean;
  api_costo_por_llamada?: string;
  api_moneda?: string;
  api_alerta_80?: boolean;
  api_alerta_100?: boolean;
}

/**
 * Alcances de la API (copia local del vocabulario del servidor — el módulo
 * api-auth importa el cliente Prisma y no puede usarse en el navegador).
 */
const API_SCOPES_UI: { scope: string; label: string }[] = [
  { scope: "tickets:read", label: "Leer tickets" },
  { scope: "tickets:write", label: "Escribir tickets" },
  { scope: "comments:write", label: "Comentar tickets" },
  { scope: "kb:read", label: "Leer base de conocimiento" },
  { scope: "assets:read", label: "Leer inventario" },
  { scope: "reports:read", label: "Leer reportes" },
  { scope: "dashboard:read", label: "Leer panel" },
  { scope: "jobs:run", label: "Ejecutar trabajos" },
];

const SCOPE_LABELS: Record<string, string> = Object.fromEntries(
  API_SCOPES_UI.map((s) => [s.scope, s.label])
);

function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? scope;
}

/** Estado derivado del token: revocado > expirado > activo. */
function tokenEstado(t: ApiTokenRow): { label: string; cls: string } {
  if (t.revokedAt) {
    return { label: "Revocado", cls: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger" };
  }
  if (t.expiresAt && new Date(t.expiresAt).getTime() < Date.now()) {
    return { label: "Expirado", cls: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning" };
  }
  return { label: "Activo", cls: "border-nx-success/25 bg-nx-success/10 text-nx-success" };
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copiado al portapapeles");
  } catch {
    toast.error("No se pudo copiar al portapapeles");
  }
}

// ==================== Componente principal ====================

export function AdminTokens(): JSX.Element {
  const [verTodos, setVerTodos] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ApiTokenRow | null>(null);
  const [limitsTarget, setLimitsTarget] = useState<ApiTokenRow | null>(null);
  // v4.8 (RF-166): informe mensual de uso de la API (solo admins).
  const [informeOpen, setInformeOpen] = useState(false);

  // El switch «ver todos» solo se ofrece a administradores (?todos=1).
  const me = useQuery({
    queryKey: ["auth-me"],
    queryFn: () => apiGet<{ user?: { role?: string } }>("/api/auth/me"),
    staleTime: 300_000,
  });
  const isAdmin = me.data?.user?.role === "admin";

  const q = useList<TokensResponse>(
    ["tokens"],
    "/api/tokens",
    isAdmin && verTodos ? { todos: 1 } : undefined
  );

  // v4.8 (RF-166): configuración de facturación — GET /api/settings solo
  // devuelve estas claves a administradores (si no vienen, no se renderiza
  // la card). Solo se pide cuando el rol ya se conoce.
  const settingsQ = useQuery({
    queryKey: ["settings"],
    queryFn: () => apiGet<BillingSettings>("/api/settings"),
    enabled: isAdmin,
    staleTime: 60_000,
  });
  const billing = settingsQ.data;

  const qc = useQueryClient();
  const revoke = useMutation({
    mutationFn: (id: string) => apiDelete(`/api/tokens/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tokens"] });
      toast.success("Token revocado");
      setRevokeTarget(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const tokens = q.data?.data ?? [];

  return (
    <div className="space-y-3">
      {/* Cabecera explicativa: identidad heredada + mención de la referencia */}
      <div className="flex flex-col gap-2.5 rounded-lg border border-nx-accent/25 bg-nx-accent/5 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-nx-accent" aria-hidden="true" />
          <p className="text-sm leading-relaxed">
            Los tokens permiten que integraciones externas actúen como su dueño: heredan su rol y
            solo el alcance los limita. Envíalos en la cabecera{" "}
            <code className="rounded bg-muted px-1 font-mono text-[11px] text-nx-accent">
              Authorization: Bearer
            </code>{" "}
            contra los endpoints{" "}
            <code className="rounded bg-muted px-1 font-mono text-[11px] text-nx-accent">/api/v1</code>{" "}
            —{" "}
            <span
              className="cursor-default font-medium text-primary underline underline-offset-4"
              title="Referencia disponible en la documentación técnica de la API v1"
            >
              Ver referencia de la API
            </span>
            .
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          {isAdmin && (
            <label className="flex items-center gap-2">
              <Switch
                checked={verTodos}
                onCheckedChange={setVerTodos}
                id="tokens-todos"
                aria-label="Ver tokens de todos los usuarios"
              />
              Ver tokens de todos los usuarios
            </label>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          {/* v4.8 (RF-166): informe mensual de uso con costo informativo. */}
          {isAdmin && (
            <Button variant="outline" size="sm" onClick={() => setInformeOpen(true)}>
              <BarChart3 className="h-4 w-4" aria-hidden="true" /> Informe de uso
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => q.refetch()} aria-label="Actualizar tokens">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button size="sm" onClick={() => setFormOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo token
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : q.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudieron cargar los tokens"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
          action={
            <Button variant="outline" size="sm" onClick={() => q.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : tokens.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="h-8 w-8" aria-hidden="true" />}
          title="Sin tokens de API"
          description="Crea el primero para que una integración externa consulte o actúe en tu nombre."
          action={
            <Button size="sm" onClick={() => setFormOpen(true)}>
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Nuevo token
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-40">Nombre</TableHead>
                  {verTodos && <TableHead className="hidden md:table-cell">Dueño</TableHead>}
                  <TableHead>Token</TableHead>
                  <TableHead className="min-w-48">Alcances</TableHead>
                  <TableHead className="hidden lg:table-cell">Último uso</TableHead>
                  <TableHead className="hidden md:table-cell min-w-32">Uso</TableHead>
                  <TableHead className="hidden md:table-cell">Expira</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="w-24 text-right">
                    <span className="sr-only">Acciones</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokens.map((t) => {
                  const estado = tokenEstado(t);
                  const revocado = Boolean(t.revokedAt);
                  return (
                    <TableRow key={t.id} className={revocado ? "opacity-60" : ""}>
                      <TableCell>
                        <span className="block max-w-44 truncate font-medium" title={t.name}>
                          {t.name}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {fmtDateTime(t.createdAt)}
                        </span>
                      </TableCell>
                      {verTodos && (
                        <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                          {t.user?.name ?? "—"}
                        </TableCell>
                      )}
                      <TableCell>
                        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs" title={`Prefijo ${t.prefix}`}>
                          {t.prefix}…
                        </code>
                      </TableCell>
                      <TableCell>
                        <div className="flex max-w-64 flex-wrap gap-1">
                          {t.scopes.map((s) => (
                            <Badge
                              key={s}
                              variant="outline"
                              className="font-mono text-[10px]"
                              title={scopeLabel(s)}
                            >
                              {s}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">
                        {fmtDateTime(t.lastUsedAt)}
                      </TableCell>
                      {/* v4.7 (RF-156): consumo acumulado + límites vigentes. */}
                      <TableCell className="hidden md:table-cell">
                        <div className="flex flex-col items-start gap-1">
                          <span className="text-sm">{t.usageCount} llamadas</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {t.quotaMonthly ? `${t.usageCount}/${t.quotaMonthly}` : "sin cuota"}
                          </Badge>
                          <span
                            className={
                              t.rateLimitPerMin
                                ? "text-xs"
                                : "text-xs text-muted-foreground"
                            }
                          >
                            {t.rateLimitPerMin ? `${t.rateLimitPerMin}/min` : "120/min global"}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell text-sm text-muted-foreground">
                        {t.expiresAt ? fmtDateTime(t.expiresAt) : "Nunca"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={estado.cls}>
                          {estado.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {revocado ? (
                          <span className="text-xs text-muted-foreground">—</span>
                        ) : (
                          <div className="flex justify-end gap-1">
                            {/* v4.7 (RF-156): editar límites de uso (PATCH). */}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => setLimitsTarget(t)}
                              aria-label={`Editar límites de uso del token ${t.name}`}
                              title="Editar límites de uso"
                            >
                              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => setRevokeTarget(t)}
                              aria-label={`Revocar el token ${t.name}`}
                            >
                              <Ban className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      <TokenDialog open={formOpen} onOpenChange={setFormOpen} />

      {/* v4.7 (RF-156): edición de límites de uso de un token activo. */}
      <LimitsDialog
        token={limitsTarget}
        open={Boolean(limitsTarget)}
        onOpenChange={(o) => !o && setLimitsTarget(null)}
      />

      <AlertDialog open={Boolean(revokeTarget)} onOpenChange={(o) => !o && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Revocar el token «{revokeTarget?.name ?? ""}»?</AlertDialogTitle>
            <AlertDialogDescription>
              Las integraciones que lo usen dejarán de autenticarse de inmediato. El token no puede
              reactivarse; deberás crear uno nuevo. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoke.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={revoke.isPending}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (revokeTarget) revoke.mutate(revokeTarget.id);
              }}
            >
              {revoke.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Revocar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* v4.8 (RF-166/167): informe de uso mensual y facturación de la API (solo admins). */}
      {isAdmin && (
        <UsageReportDialog open={informeOpen} onOpenChange={setInformeOpen} />
      )}
      {isAdmin && billing && billing.api_billing_enabled !== undefined && (
        <BillingCard
          key={`${billing.api_billing_enabled}|${billing.api_costo_por_llamada ?? ""}|${billing.api_moneda ?? ""}|${String(billing.api_alerta_80)}|${String(billing.api_alerta_100)}`}
          data={billing}
        />
      )}
    </div>
  );
}

// ==================== Informe mensual de uso (v4.8, RF-166) ====================

/** Formatea un costo del informe: "1.75 GTQ". */
function fmtCostoInforme(n: number, moneda: string): string {
  return `${n.toFixed(2)} ${moneda}`.trim();
}

/**
 * Informe mensual de uso de la API: resumen (llamadas, costo estimado y
 * tokens con consumo) + tabla por token con cuota y costo informativo.
 * El select de mes recarga al cambiar; sin selección pide el mes en curso
 * (UTC). Los costos se calculan siempre; si la facturación está
 * desactivada se señala con un chip y la nota al pie lo aclara.
 */
function UsageReportDialog({
  open, onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}): JSX.Element {
  const [mes, setMes] = useState<string | null>(null);

  // Al cerrar vuelve al mes en curso: la próxima apertura pide el actual.
  const handleOpenChange = (o: boolean) => {
    if (!o) setMes(null);
    onOpenChange(o);
  };

  const q = useQuery({
    queryKey: ["api-usage-informe", mes],
    queryFn: () =>
      apiGet<InformeResponse>(
        `/api/admin/api-usage/informe${mes ? `?mes=${encodeURIComponent(mes)}` : ""}`
      ),
    enabled: open,
  });
  const data = q.data;

  // Opciones: el mes consultado (siempre viene en la respuesta) + los meses
  // con datos registrados, sin duplicados.
  const mesesOpts = [...new Set([data?.mes, ...(data?.mesesDisponibles ?? [])])]
    .filter((m): m is string => Boolean(m));

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4" aria-hidden="true" /> Informe de uso de la API
          </DialogTitle>
          <DialogDescription>
            Consumo mensual por token con costo informativo según la configuración
            de facturación de la API.
          </DialogDescription>
        </DialogHeader>

        {q.isLoading ? (
          <TableSkeleton rows={4} cols={4} />
        ) : q.isError ? (
          <EmptyState
            icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
            title="No se pudo cargar el informe"
            description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo más tarde."}
            action={
              <Button variant="outline" size="sm" onClick={() => q.refetch()}>
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" /> Reintentar
              </Button>
            }
          />
        ) : data ? (
          <div className={`space-y-4 ${q.isFetching ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Select value={mes ?? data.mes} onValueChange={(v) => setMes(v)}>
                  <SelectTrigger className="w-36" aria-label="Mes del informe">
                    <SelectValue placeholder="Mes" />
                  </SelectTrigger>
                  <SelectContent>
                    {mesesOpts.map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {/* (RF-175) CSV del mes consultado — la sesión via por cookie,
                    el enlace directo descarga el attachment text/csv. */}
                <Button variant="outline" size="sm" asChild>
                  <a
                    href={`/api/admin/api-usage/informe.csv?mes=${encodeURIComponent(mes ?? data.mes)}`}
                    target="_blank"
                    rel="noopener"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" /> Exportar CSV
                  </a>
                </Button>
              </div>
              {!data.billingActivo && (
                <Badge
                  variant="outline"
                  className="border-nx-warning/30 bg-nx-warning/10 text-nx-warning"
                >
                  Facturación desactivada
                </Badge>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Total de llamadas</p>
                <p className="text-lg font-semibold tabular-nums">{data.totalLlamadas}</p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Costo estimado</p>
                <p className="text-lg font-semibold tabular-nums">
                  {fmtCostoInforme(data.totalCosto, data.moneda)}
                </p>
              </div>
              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-xs text-muted-foreground">Tokens con consumo</p>
                <p className="text-lg font-semibold tabular-nums">{data.tokens.length}</p>
              </div>
            </div>

            {data.tokens.length === 0 ? (
              <EmptyState
                icon={<BarChart3 className="h-8 w-8" aria-hidden="true" />}
                title="Sin consumo en este mes"
                description="Ningún token registró llamadas válidas durante el periodo seleccionado."
              />
            ) : (
              <div className="overflow-hidden rounded-lg border bg-card">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Token</TableHead>
                        <TableHead className="text-right">Llamadas</TableHead>
                        <TableHead className="text-right">Cuota</TableHead>
                        <TableHead className="text-right">Costo estimado</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.tokens.map((t) => (
                        <TableRow key={t.tokenId}>
                          <TableCell>
                            <span className="flex items-center gap-1.5">
                              <span className="block max-w-52 truncate font-medium" title={t.nombre}>
                                {t.nombre}
                              </span>
                              {t.revocado && (
                                <Badge
                                  variant="outline"
                                  className="border-nx-danger/25 bg-nx-danger/10 text-[10px] text-nx-danger"
                                >
                                  revocado
                                </Badge>
                              )}
                            </span>
                            <span className="block text-xs text-muted-foreground">{t.usuario}</span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{t.llamadas}</TableCell>
                          <TableCell className="text-right tabular-nums">
                            {t.quotaMonthly ?? "∞"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {fmtCostoInforme(t.costo, data.moneda)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            {/* (RF-175) Desglose por endpoint: top 10 de rutas más usadas. */}
            {(data.endpoints?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  Endpoints más usados
                  {(data.totalErrores ?? 0) > 0 && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {data.totalErrores} error{(data.totalErrores ?? 0) === 1 ? "" : "es"} en el periodo
                    </span>
                  )}
                </p>
                <div className="overflow-hidden rounded-lg border bg-card">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Ruta</TableHead>
                          <TableHead>Método</TableHead>
                          <TableHead className="text-right">Llamadas</TableHead>
                          <TableHead className="text-right">Errores</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.endpoints!.map((ep) => (
                          <TableRow key={`${ep.metodo} ${ep.ruta}`}>
                            <TableCell className="font-mono text-xs">{ep.ruta}</TableCell>
                            <TableCell>
                              <Badge variant="secondary" className="font-mono text-[11px]">
                                {ep.metodo}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{ep.llamadas}</TableCell>
                            <TableCell className="text-right">
                              {ep.errores > 0 ? (
                                <Badge
                                  variant="outline"
                                  className="border-nx-danger/25 bg-nx-danger/10 tabular-nums text-nx-danger"
                                >
                                  {ep.errores}
                                </Badge>
                              ) : (
                                <span className="tabular-nums text-muted-foreground">0</span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            )}

            {/* (RF-176) Consumo por organización contra su presupuesto mensual. */}
            {(data.organizaciones?.length ?? 0) > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-semibold">Por organización</p>
                <div className="overflow-hidden rounded-lg border bg-card">
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Organización</TableHead>
                          <TableHead className="text-right">Llamadas</TableHead>
                          <TableHead className="text-right">Costo estimado</TableHead>
                          <TableHead className="text-right">Presupuesto</TableHead>
                          <TableHead className="text-right">%</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data.organizaciones!.map((o) => (
                          <TableRow key={o.orgId}>
                            <TableCell className="max-w-56">
                              <span className="block truncate font-medium" title={o.nombre}>
                                {o.nombre}
                              </span>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{o.llamadas}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {fmtCostoInforme(o.costo, data.moneda)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {o.presupuesto === null || o.presupuesto === undefined
                                ? "—"
                                : fmtCostoInforme(o.presupuesto, data.moneda)}
                            </TableCell>
                            <TableCell className="text-right">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className={cn("tabular-nums", o.excedido && "font-semibold text-nx-danger")}
                                >
                                  {o.pct === null || o.pct === undefined
                                    ? "—"
                                    : `${Math.round(o.pct).toLocaleString("es-GT")} %`}
                                </span>
                                {o.excedido && (
                                  <Badge
                                    variant="outline"
                                    className="border-nx-danger/25 bg-nx-danger/10 text-[10px] text-nx-danger"
                                  >
                                    Excedido
                                  </Badge>
                                )}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>
            )}

            <p className="text-xs text-muted-foreground">
              Costo informativo = llamadas × costo por llamada (configurado en Facturación de la API).
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// ==================== Facturación de la API (v4.8, RF-166) ====================

/** Costo por llamada válido (mismo criterio que PUT /api/settings). */
const COSTO_RE = /^\d{1,4}(\.\d{1,4})?$/;

/**
 * Configuración de la facturación informativa de la API (solo admins):
 * switch principal, costo por llamada, moneda y alertas al 80/100 %. El
 * formulario nace de `data` (GET /api/settings: las claves solo viajan a
 * administradores, y el padre solo monta la card si llegaron); el padre la
 * REMONTA con una key derivada de los valores del servidor, de modo que
 * tras cada guardado (o cambio externo) el formulario se resincroniza sin
 * efectos. Guarda con PUT /api/settings enviando ÚNICAMENTE estas claves;
 * los 400 llegan con body.error y se muestran como toast.
 */
function BillingCard({ data }: { data: BillingSettings }): JSX.Element {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(data.api_billing_enabled === true);
  const [costo, setCosto] = useState(data.api_costo_por_llamada ?? "");
  const [moneda, setMoneda] = useState(data.api_moneda ?? "");
  const [alerta80, setAlerta80] = useState(data.api_alerta_80 !== false);
  const [alerta100, setAlerta100] = useState(data.api_alerta_100 !== false);

  const save = useMutation({
    mutationFn: () =>
      apiPut("/api/settings", {
        api_billing_enabled: enabled,
        api_costo_por_llamada: costo.trim(),
        api_moneda: moneda.trim(),
        api_alerta_80: alerta80,
        api_alerta_100: alerta100,
      }),
    onSuccess: () => {
      toast.success("Facturación de la API guardada");
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const costoValido = COSTO_RE.test(costo.trim());
  const monedaValida = moneda.trim().length >= 1 && moneda.trim().length <= 8;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Receipt className="h-4 w-4 text-nx-accent" aria-hidden="true" />
          Facturación de la API
        </CardTitle>
        <CardDescription>
          Costo informativo por llamada para el informe de uso. No afecta la
          operación de la API: solo calcula y presenta el consumo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex items-center justify-between gap-4 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
          <span>
            <span className="block font-medium">Facturación informativa</span>
            <span className="block text-xs text-muted-foreground">
              Activa el cálculo de costos en el informe de uso mensual.
            </span>
          </span>
          <Switch
            checked={enabled}
            onCheckedChange={setEnabled}
            aria-label="Facturación informativa"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="bill-costo">Costo por llamada</Label>
            <Input
              id="bill-costo"
              value={costo}
              onChange={(e) => setCosto(e.target.value)}
              placeholder="0.35"
              inputMode="decimal"
              aria-invalid={!costoValido}
            />
            <p className="text-xs text-muted-foreground">
              Decimal ≥ 0 con punto (hasta 4 enteros y 4 decimales).
            </p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="bill-moneda">Moneda</Label>
            <Input
              id="bill-moneda"
              value={moneda}
              onChange={(e) => setMoneda(e.target.value)}
              placeholder="GTQ"
              maxLength={8}
              aria-invalid={!monedaValida}
            />
            <p className="text-xs text-muted-foreground">
              Código de 1 a 8 caracteres (se guarda en mayúsculas).
            </p>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex items-center justify-between gap-4 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
            <span className="font-medium">Alertar al 80%</span>
            <Switch
              checked={alerta80}
              onCheckedChange={setAlerta80}
              aria-label="Alertar al llegar al 80% de la cuota"
            />
          </label>
          <label className="flex items-center justify-between gap-4 rounded-lg border bg-muted/30 px-3 py-2.5 text-sm">
            <span className="font-medium">Alertar al 100%</span>
            <Switch
              checked={alerta100}
              onCheckedChange={setAlerta100}
              aria-label="Alertar al agotar el 100% de la cuota"
            />
          </label>
        </div>

        <div className="flex justify-end">
          <Button size="sm" onClick={() => save.mutate()} disabled={!costoValido || !monedaValida || save.isPending}>
            {save.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            Guardar
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ==================== Diálogo de límites de uso (v4.7, RF-156) ====================

/**
 * Edita el rate-limit por minuto y la cuota mensual de un token ACTIVO vía
 * PATCH /api/tokens/[id]. Los campos vacíos limpian el límite (vuelven al
 * global 120/min o a cuota ilimitada); el placeholder muestra el valor vigente.
 */
function LimitsDialog({
  token, open, onOpenChange,
}: {
  token: ApiTokenRow | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [rateLimit, setRateLimit] = useState("");
  const [quota, setQuota] = useState("");

  const update = useMutation({
    mutationFn: (body: { rateLimitPerMin: number | null; quotaMonthly: number | null }) =>
      apiPatch<{ id: string; rateLimitPerMin: number | null; quotaMonthly: number | null }>(
        `/api/tokens/${token?.id ?? ""}`,
        body
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tokens"] });
      toast.success("Límites actualizados");
      close(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  /** Cierra (por cualquier vía) y limpia los campos para la próxima apertura. */
  const close = (o: boolean) => {
    if (!o) {
      setRateLimit("");
      setQuota("");
    }
    onOpenChange(o);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || update.isPending) return;
    update.mutate({
      rateLimitPerMin: rateLimit ? Number(rateLimit) : null,
      quotaMonthly: quota ? Number(quota) : null,
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Límites de uso del token «{token?.name ?? ""}»</DialogTitle>
            <DialogDescription>
              Ajusta el ritmo y la cuota mensual de consumo. Vaciar un campo lo
              devuelve a su valor global.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="lim-ratelimit">Límite por minuto</Label>
            <Input
              id="lim-ratelimit"
              type="number"
              min={1}
              max={600}
              value={rateLimit}
              onChange={(e) => setRateLimit(e.target.value)}
              placeholder={
                token?.rateLimitPerMin != null
                  ? `Actual: ${token.rateLimitPerMin}/min`
                  : "Global: 120/min"
              }
            />
            <p className="text-xs text-muted-foreground">
              Entre 1 y 600 peticiones por minuto. Vacío = límite global (120/min).
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="lim-quota">Cuota mensual</Label>
            <Input
              id="lim-quota"
              type="number"
              min={1}
              value={quota}
              onChange={(e) => setQuota(e.target.value)}
              placeholder={
                token?.quotaMonthly != null
                  ? `Actual: ${token.quotaMonthly} llamadas`
                  : "Ilimitada"
              }
            />
            <p className="text-xs text-muted-foreground">
              Máximo de llamadas en la ventana mensual (30 días). Vacío = sin cuota.
            </p>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={update.isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Guardar límites
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Dialog de creación (con éxito bloqueante) ====================

function TokenDialog({
  open, onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [expires, setExpires] = useState("");
  // v4.7 (RF-156): límites de uso opcionales (vacío = global / sin cuota).
  const [rateLimit, setRateLimit] = useState("");
  const [quota, setQuota] = useState("");
  // Token recién creado: el raw se muestra UNA sola vez y bloquea el cierre.
  const [created, setCreated] = useState<TokenCreatedResponse["token"] | null>(null);

  // datetime-local exige el formato local (sin zona) para el atributo min.
  const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);

  // Mutation local (no useCreate) para capturar el raw de la respuesta.
  const create = useMutation({
    mutationFn: (body: {
      name: string;
      scopes: string[];
      expiresAt?: string;
      rateLimitPerMin: number | null;
      quotaMonthly: number | null;
    }) => apiPost<TokenCreatedResponse>("/api/tokens", body),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["tokens"] });
      toast.success("Token creado");
      setCreated(res.token);
      setName("");
      setScopes([]);
      setExpires("");
      setRateLimit("");
      setQuota("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const pending = create.isPending;
  const valid = name.trim().length >= 3 && scopes.length >= 1;

  const toggleScope = (scope: string, on: boolean) => {
    setScopes((prev) => (on ? [...new Set([...prev, scope])] : prev.filter((s) => s !== scope)));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || pending) return;
    create.mutate({
      name: name.trim(),
      scopes,
      expiresAt: expires ? new Date(expires).toISOString() : undefined,
      rateLimitPerMin: rateLimit ? Number(rateLimit) : null,
      quotaMonthly: quota ? Number(quota) : null,
    });
  };

  /** Cierre bloqueado mientras el raw esté en pantalla. */
  const handleOpenChange = (o: boolean) => {
    if (created && !o) return;
    onOpenChange(o);
  };

  const cerrarExito = () => {
    setCreated(null);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-lg"
        showCloseButton={!created}
        onEscapeKeyDown={(e) => created && e.preventDefault()}
        onInteractOutside={(e) => created && e.preventDefault()}
      >
        {created ? (
          /* Éxito del alta: el token en claro se muestra UNA sola vez. */
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>Token «{created.name}» creado</DialogTitle>
              <DialogDescription>
                Prefijo {created.prefix} · {created.scopes.length} alcance
                {created.scopes.length === 1 ? "" : "s"}
                {created.expiresAt ? ` · expira ${fmtDateTime(created.expiresAt)}` : " · sin expiración"}.
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={created.raw}
                className="font-mono text-xs"
                aria-label="Token en claro"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="shrink-0"
                onClick={() => copyText(created.raw)}
                aria-label="Copiar el token al portapapeles"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <div className="flex items-start gap-2.5 rounded-lg border border-nx-warning/30 bg-nx-warning/10 p-3">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-nx-warning" aria-hidden="true" />
              <p className="text-sm leading-relaxed">
                <span className="font-semibold">Cópialo ahora:</span> por seguridad no volverá a
                mostrarse. El servidor solo guarda un hash y no puede recuperarlo.
              </p>
            </div>
            <DialogFooter>
              <Button type="button" onClick={cerrarExito}>
                Ya lo copié
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Nuevo token de API</DialogTitle>
              <DialogDescription>
                Actuará como tu usuario con los alcances que selecciones.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-2">
              <Label htmlFor="tok-name">Nombre *</Label>
              <Input
                id="tok-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                placeholder="Ej. Integración monitor NOC"
                required
              />
              <p className="text-xs text-muted-foreground">
                Identifica la integración en la lista (3 a 60 caracteres).
              </p>
            </div>

            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Alcances *</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {API_SCOPES_UI.map(({ scope, label }) => (
                  <label
                    key={scope}
                    className="flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-sm"
                  >
                    <Checkbox
                      checked={scopes.includes(scope)}
                      onCheckedChange={(v) => toggleScope(scope, v === true)}
                      aria-label={label}
                    />
                    <span className="min-w-0">
                      <span className="block truncate" title={label}>{label}</span>
                      <code className="block truncate font-mono text-[10px] text-muted-foreground">
                        {scope}
                      </code>
                    </span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Selecciona entre 1 y 8 alcances. Cada uno solo permite lo que indica su nombre.
              </p>
            </fieldset>

            {/* v4.7 (RF-156): límites de uso opcionales del token nuevo. */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="tok-ratelimit">Límite por minuto (opcional)</Label>
                <Input
                  id="tok-ratelimit"
                  type="number"
                  min={1}
                  max={600}
                  value={rateLimit}
                  onChange={(e) => setRateLimit(e.target.value)}
                  placeholder="Global: 120/min"
                />
                <p className="text-xs text-muted-foreground">
                  Entre 1 y 600; vacío usa el global.
                </p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="tok-quota">Cuota mensual (opcional)</Label>
                <Input
                  id="tok-quota"
                  type="number"
                  min={1}
                  value={quota}
                  onChange={(e) => setQuota(e.target.value)}
                  placeholder="Ilimitada"
                />
                <p className="text-xs text-muted-foreground">
                  Máximo de llamadas por mes.
                </p>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="tok-expires">Expiración (opcional)</Label>
              <Input
                id="tok-expires"
                type="datetime-local"
                value={expires}
                min={nowLocal}
                onChange={(e) => setExpires(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Sin fecha, el token no expira. Elige una fecha futura.
              </p>
            </div>

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
                Cancelar
              </Button>
              <Button type="submit" disabled={pending || !valid}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Crear token
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
