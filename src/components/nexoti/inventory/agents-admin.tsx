"use client";
// Nexo TI — Administración de agentes de inventario (v5.1, RF-194/196):
// tabla de agentes registrados (plataforma, versión, activo vinculado, último
// reporte, reportes y estado de bloqueo), alta con token de UNA sola vez y la
// guía viva de instalación de los scripts por plataforma. Solo administradores
// (la API /api/agents lo exige); para el resto del personal TI la pestaña
// explica el permiso.
import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Ban, Check, Copy, Download, Loader2, Plus, RefreshCw, ShieldAlert, Terminal,
  TriangleAlert, Trash2,
} from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { EmptyState, TableSkeleton } from "@/components/nexoti/page-parts";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/nexoti/api";
import type { AgentRegistry } from "@/lib/nexoti/types";
import { timeAgo } from "@/components/nexoti/portal/portal-shared";
import { cn } from "@/lib/utils";
import { AGENT_PLATFORMS, AGENT_SCRIPTS, platformIcon, platformLabel, type AgentsResponse, type CreateAgentResponse } from "./shared";

/** Fila de comando remoto de un agente (v5.1.4, RF-210) — la respuesta de
 * GET /api/agents/[id]/commands trae el registro completo con resultado. */
interface AgentCommandRow {
  id: string;
  agentId: string | null;
  agentName: string;
  assetId: string | null;
  assetCode: string | null;
  command: string;
  timeoutSeconds: number;
  status: string;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  sentAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  stdout: string | null;
  stderr: string | null;
  expiresAt: string;
}

/** Clave de la lista de agentes. */
export const AGENTS_KEY = ["agents"] as const;

/** Copia al portapapeles con el feedback estándar de la consola. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copiado al portapapeles");
  } catch {
    toast.error("No se pudo copiar al portapapeles");
  }
}

interface AgentsAdminProps {
  /** La gestión de agentes es exclusiva de administradores (API admin-only). */
  isAdmin: boolean;
}

export function AgentsAdminTab({ isAdmin }: AgentsAdminProps) {
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  // URL de esta consola para los comandos de instalación (client-only: se
  // resuelve tras el montaje, diferido al siguiente tick, para no desincronizar
  // la hidratación del SSR — mismo patrón del deep-link de tickets en page.tsx).
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setOrigin(window.location.origin), 0);
    return () => clearTimeout(t);
  }, []);

  const q = useQuery({
    queryKey: AGENTS_KEY,
    queryFn: () => apiGet<AgentsResponse>("/api/agents"),
    enabled: isAdmin,
  });
  const agentes = q.data?.data ?? [];

  // Bloquear/desbloquear (RF-194): un agente bloqueado recibe 403 en su reporte.
  const alternarBloqueo = useMutation({
    mutationFn: ({ id, blocked }: { id: string; blocked: boolean }) =>
      apiPatch<AgentRegistry>(`/api/agents/${id}`, { blocked }),
    onSuccess: (a) => {
      toast.success(a.blocked ? `Agente bloqueado: ${a.name}` : `Agente desbloqueado: ${a.name}`);
      void qc.invalidateQueries({ queryKey: AGENTS_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Eliminar (los snapshots quedan con agentId null; el activo sobrevive).
  const eliminar = useMutation({
    mutationFn: (id: string) => apiDelete<{ deleted: boolean }>(`/api/agents/${id}`),
    onSuccess: () => {
      toast.success("Agente eliminado. Sus reportes previos se conservan en el historial.");
      void qc.invalidateQueries({ queryKey: AGENTS_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const [confirmarEliminar, setConfirmarEliminar] = useState<AgentRegistry | null>(null);
  const [comandosDe, setComandosDe] = useState<AgentRegistry | null>(null);

  if (!isAdmin) {
    return (
      <Alert>
        <ShieldAlert aria-hidden="true" />
        <AlertTitle>Requiere permiso de administrador</AlertTitle>
        <AlertDescription>
          La administración de agentes (altas, tokens, bloqueos y eliminación)
          está reservada a administradores.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Cada agente reporta el inventario de su equipo con el token asignado;
          el token se muestra únicamente al crearlo.
        </p>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cn("h-3.5 w-3.5", q.isFetching && "animate-spin")} aria-hidden="true" />
            Refrescar
          </Button>
          <Button size="sm" onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Nuevo agente
          </Button>
        </div>
      </div>

      {/* Tabla de agentes */}
      {q.isError ? (
        <EmptyState
          icon={<ShieldAlert />}
          title="Error al cargar los agentes"
          description={q.error instanceof Error ? q.error.message : "Inténtalo de nuevo."}
          action={
            <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" /> Reintentar
            </Button>
          }
        />
      ) : q.isLoading ? (
        <TableSkeleton rows={4} cols={7} />
      ) : agentes.length === 0 ? (
        <EmptyState
          icon={<Terminal />}
          title="Aún no hay agentes registrados"
          description="Crea el primer agente, copia su token e instala el script en el equipo para empezar a descubrir inventario."
          action={
            <Button size="sm" onClick={() => setDialogOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Crear el primer agente
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Nombre</TableHead>
                  <TableHead>Plataforma</TableHead>
                  <TableHead className="hidden md:table-cell">Versión</TableHead>
                  <TableHead>Activo vinculado</TableHead>
                  <TableHead>Último reporte</TableHead>
                  <TableHead className="hidden lg:table-cell text-center">Reportes</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="w-24"><span className="sr-only">Acciones</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agentes.map((a) => {
                  const Icono = platformIcon(a.platform);
                  const ultimoReporte = a.lastReportAt ?? a.lastSeenAt;
                  return (
                    <TableRow key={a.id}>
                      <TableCell className="font-medium">{a.name}</TableCell>
                      <TableCell>
                        <span className="flex items-center gap-1.5 text-sm">
                          <Icono className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="hidden sm:inline">{platformLabel(a.platform)}</span>
                        </span>
                      </TableCell>
                      <TableCell className="hidden md:table-cell font-mono text-xs">
                        {a.version ?? "—"}
                      </TableCell>
                      <TableCell>
                        {a.asset ? (
                          <span className="font-mono text-xs" title={a.asset.code}>{a.asset.code}</span>
                        ) : (
                          <span className="text-muted-foreground">Sin vincular</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {ultimoReporte ? (
                          <span className="text-sm" title={ultimoReporte}>
                            {timeAgo(ultimoReporte)}
                          </span>
                        ) : (
                          <Badge variant="outline" className="border-border bg-muted text-muted-foreground">Nunca</Badge>
                        )}
                      </TableCell>
                      <TableCell className="hidden lg:table-cell text-center tabular-nums">
                        {a._count?.snapshots ?? 0}
                      </TableCell>
                      <TableCell>
                        {a.blocked ? (
                          <Badge variant="outline" className="border-nx-danger/25 bg-nx-danger/10 text-nx-danger" title={a.blockedReason ?? "Agente bloqueado"}>
                            Bloqueado
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-nx-success/25 bg-nx-success/10 text-nx-success">
                            Activo
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            onClick={() => setComandosDe(a)}
                            title="Comandos remotos y su registro"
                            aria-label={`Comandos remotos de ${a.name}`}
                          >
                            <Terminal className="h-4 w-4" aria-hidden="true" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            disabled={alternarBloqueo.isPending}
                            onClick={() => alternarBloqueo.mutate({ id: a.id, blocked: !a.blocked })}
                            title={a.blocked ? "Desbloquear el agente" : "Bloquear el agente (sus reportes se rechazarán)"}
                            aria-label={a.blocked ? `Desbloquear ${a.name}` : `Bloquear ${a.name}`}
                          >
                            {alternarBloqueo.isPending && alternarBloqueo.variables?.id === a.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : a.blocked ? (
                              <Check className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Ban className="h-4 w-4" aria-hidden="true" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 text-nx-danger hover:text-nx-danger"
                            disabled={eliminar.isPending && eliminar.variables === a.id}
                            onClick={() => setConfirmarEliminar(a)}
                            title="Eliminar el agente"
                            aria-label={`Eliminar ${a.name}`}
                          >
                            {eliminar.isPending && eliminar.variables === a.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            )}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* Guía viva de instalación (RF-196) — colapsable, siempre presente */}
      <InstallGuideSection url={origin} />

      {/* Alta de agente: formulario → pantalla del token de una sola vez */}
      <NewAgentDialog open={dialogOpen} onOpenChange={setDialogOpen} url={origin} />

      {/* Comandos remotos del agente (v5.1.4, RF-210): envío con confirmación
          e historial registrado con resultados */}
      {comandosDe && (
        <AgentCommandsDialog agent={comandosDe} open onOpenChange={(v) => !v && setComandosDe(null)} />
      )}

      {/* Confirmación de eliminación */}
      <AlertDialog open={!!confirmarEliminar} onOpenChange={(v) => !v && setConfirmarEliminar(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar el agente «{confirmarEliminar?.name}»?</AlertDialogTitle>
            <AlertDialogDescription>
              El registro y su token dejan de funcionar de inmediato. Los reportes
              ya recibidos se conservan en el historial de inventario y el activo
              vinculado no se pierde. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmarEliminar) eliminar.mutate(confirmarEliminar.id);
                setConfirmarEliminar(null);
              }}
            >
              Sí, eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---- Alta de agente: formulario + token de una sola vez (RF-194) ----

const PLATAFORMA_NONE = "none";

function NewAgentDialog({ open, onOpenChange, url }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  url: string;
}) {
  const qc = useQueryClient();
  const [nombre, setNombre] = useState("");
  const [plataforma, setPlataforma] = useState(PLATAFORMA_NONE);
  // Token plano del alta: vive solo en este diálogo (nunca en la lista).
  const [tokenInfo, setTokenInfo] = useState<CreateAgentResponse | null>(null);

  const crear = useMutation({
    mutationFn: (body: { name: string; platform?: string }) =>
      apiPost<CreateAgentResponse>("/api/agents", body),
    onSuccess: (res) => {
      setTokenInfo(res);
      void qc.invalidateQueries({ queryKey: AGENTS_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Cierre del diálogo: descarta el token (por diseño no se puede recuperar)
  // y limpia el formulario — en el manejador del evento, sin efectos.
  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setTokenInfo(null);
      setNombre("");
      setPlataforma(PLATAFORMA_NONE);
    }
    onOpenChange(v);
  };

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (nombre.trim().length < 2) return;
    crear.mutate({
      name: nombre.trim(),
      platform: plataforma === PLATAFORMA_NONE ? undefined : plataforma,
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {tokenInfo ? (
          // ---- Pantalla del token de UNA sola vez ----
          <>
            <DialogHeader>
              <DialogTitle>Agente creado: {tokenInfo.name}</DialogTitle>
              <DialogDescription>
                Configura el script del agente con este token antes de cerrar esta ventana.
              </DialogDescription>
            </DialogHeader>

            <div className="rounded-lg border border-nx-warning/40 bg-nx-warning/5 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-nx-warning">
                <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                Guárdalo ahora: no volverá a mostrarse
              </p>
              <div className="mt-2 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md bg-muted px-3 py-2 font-mono text-xs sm:text-sm">
                  {tokenInfo.token}
                </code>
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  onClick={() => void copyText(tokenInfo.token)}
                  aria-label="Copiar el token del agente"
                  title="Copiar el token del agente"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {tokenInfo.advertencia}
              </p>
            </div>

            <AgentInstallGuide url={url} token={tokenInfo.token} />

            <DialogFooter>
              <Button onClick={() => handleOpenChange(false)}>
                Ya lo guardé, cerrar
              </Button>
            </DialogFooter>
          </>
        ) : (
          // ---- Formulario de alta ----
          <>
            <DialogHeader>
              <DialogTitle>Nuevo agente de inventario</DialogTitle>
              <DialogDescription>
                Registra el agente y copia el token que se genera: se muestra una
                sola vez y el script lo usará para reportar este equipo.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={enviar} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="agente-nombre">Nombre</Label>
                <Input
                  id="agente-nombre"
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="p. ej. Laptop de Miguel (AST-0001)"
                  maxLength={80}
                  autoFocus
                  required
                />
                <p className="text-xs text-muted-foreground">
                  Un nombre que identifique al equipo donde se instalará.
                </p>
              </div>
              <div className="space-y-2">
                <Label>Plataforma (opcional)</Label>
                <Select value={plataforma} onValueChange={setPlataforma}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Sin especificar" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={PLATAFORMA_NONE}>Sin especificar</SelectItem>
                    {Object.entries(AGENT_PLATFORMS).map(([value, meta]) => (
                      <SelectItem key={value} value={value}>{meta.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={crear.isPending || nombre.trim().length < 2}>
                  {crear.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  Crear agente
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- Guía de instalación del agente (RF-196) ----

/** Sección colapsable con la guía viva, siempre presente en la pestaña. */
function InstallGuideSection({ url }: { url: string }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <Collapsible open={abierto} onOpenChange={setAbierto}>
      <Card className="gap-0">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between gap-2 p-4 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-xl"
            aria-expanded={abierto}
          >
            <span className="text-sm font-semibold">
              Instalación del agente
              <span className="ml-2 font-normal text-muted-foreground">
                scripts y programación para Windows, Linux y macOS
              </span>
            </span>
            <Download className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t px-4 py-4 sm:px-6">
            <p className="mb-4 text-sm text-muted-foreground">
              Tres pasos por equipo: descargar el script, definir las variables de
              entorno y programar la ejecución. El agente solo envía metadatos de
              hardware, software y usuario: nunca credenciales ni archivos.
            </p>
            <AgentInstallGuide url={url} token={null} />
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}

/** Bloque de comando con copiado al portapapeles. */
function CodeBlock({ code, ariaLabel }: { code: string; ariaLabel: string }) {
  return (
    <div className="relative mt-1.5">
      <pre className="overflow-x-auto whitespace-pre rounded-md bg-muted p-3 pr-12 font-mono text-xs leading-relaxed">
        {code}
      </pre>
      <button
        type="button"
        onClick={() => void copyText(code)}
        aria-label={ariaLabel}
        title="Copiar"
        className="absolute right-1.5 top-1.5 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Enlace de descarga directa de los scripts (public/agents). */
function ScriptLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      download
      className="font-mono text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
    >
      {children}
    </a>
  );
}

/**
 * Guía de instalación (RF-196): los tres pasos por plataforma. Con `token` se
 * generan los comandos listos para pegar (pantalla del alta); sin token se
 * muestra el marcador para que el administrador lo sustituya.
 */
export function AgentInstallGuide({ url, token }: { url: string; token?: string | null }) {
  const base = url || "https://TU_CONSOLA_NEXOTI";
  const tok = token ?? "nxa_PEGA_AQUI_TU_TOKEN";
  return (
    <div className="space-y-4">
      {/* ---- Windows ---- */}
      <section aria-label="Instalación en Windows" className="rounded-lg border p-3 sm:p-4">
        <h4 className="text-sm font-semibold">Windows</h4>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
          <li>
            Descarga el script y guárdalo (p. ej. <code className="font-mono text-xs">C:\nexoti\nexoti-agent.ps1</code>):{" "}
            <ScriptLink href={AGENT_SCRIPTS.ps1}>nexoti-agent.ps1</ScriptLink>
          </li>
          <li>
            Define las variables de entorno del equipo (una sola vez, en CMD):
            <CodeBlock
              ariaLabel="Copiar comandos de variables de entorno para Windows"
              code={`setx NEXOTI_URL "${base}"\nsetx NEXOTI_TOKEN "${tok}"`}
            />
          </li>
          <li>
            Crea la tarea programada horaria (CMD como administrador) y verifica
            con una ejecución manual:
            <CodeBlock
              ariaLabel="Copiar comando de tarea programada para Windows"
              code={`schtasks /Create /TN "NexoTI Agente" /SC HOURLY /RU SYSTEM /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\\nexoti\\nexoti-agent.ps1"\n\n:: Ejecutar ahora para verificar el primer reporte:\npowershell -NoProfile -ExecutionPolicy Bypass -File C:\\nexoti\\nexoti-agent.ps1`}
            />
          </li>
        </ol>
      </section>

      {/* ---- Linux ---- */}
      <section aria-label="Instalación en Linux" className="rounded-lg border p-3 sm:p-4">
        <h4 className="text-sm font-semibold">Linux</h4>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
          <li>
            Descarga el script y dale permisos de ejecución:
            <CodeBlock
              ariaLabel="Copiar comandos de descarga para Linux"
              code={`sudo curl -fsSL -o /usr/local/bin/nexoti-agent.sh ${base}/agents/nexoti-agent.sh\nsudo chmod +x /usr/local/bin/nexoti-agent.sh`}
            />
          </li>
          <li>
            Prueba una ejecución manual con las variables de entorno:
            <CodeBlock
              ariaLabel="Copiar comando de prueba para Linux"
              code={`NEXOTI_URL="${base}" NEXOTI_TOKEN="${tok}" /usr/local/bin/nexoti-agent.sh`}
            />
          </li>
          <li>
            Programa el reporte horario con cron (o el timer de systemd de abajo):
            <CodeBlock
              ariaLabel="Copiar línea de cron para Linux"
              code={`# crontab -e  (cada hora, con bitácora)\n0 * * * * NEXOTI_URL="${base}" NEXOTI_TOKEN="${tok}" /usr/local/bin/nexoti-agent.sh >> /tmp/nexoti-agent.log 2>&1`}
            />
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                Alternativa con systemd timer
              </summary>
              <CodeBlock
                ariaLabel="Copiar unidades de systemd para Linux"
                code={`# /etc/systemd/system/nexoti-agent.service\n[Unit]\nDescription=Agente de inventario Nexo TI\n\n[Service]\nType=oneshot\nEnvironment=NEXOTI_URL=${base}\nEnvironment=NEXOTI_TOKEN=${tok}\nExecStart=/usr/local/bin/nexoti-agent.sh\n\n# /etc/systemd/system/nexoti-agent.timer\n[Unit]\nDescription=Reporte horario del agente Nexo TI\n\n[Timer]\nOnCalendar=hourly\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n\n# Activación:\n# sudo systemctl daemon-reload && sudo systemctl enable --now nexoti-agent.timer`}
              />
            </details>
          </li>
        </ol>
      </section>

      {/* ---- macOS ---- */}
      <section aria-label="Instalación en macOS" className="rounded-lg border p-3 sm:p-4">
        <h4 className="text-sm font-semibold">macOS</h4>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm">
          <li>
            Descarga el script y la plantilla de launchd:{" "}
            <ScriptLink href={AGENT_SCRIPTS.sh}>nexoti-agent.sh</ScriptLink> ·{" "}
            <ScriptLink href={AGENT_SCRIPTS.plist}>com.elianai.nexoti.agent.plist</ScriptLink>
            <CodeBlock
              ariaLabel="Copiar comandos de descarga para macOS"
              code={`sudo curl -fsSL -o /usr/local/bin/nexoti-agent.sh ${base}/agents/nexoti-agent.sh\nsudo chmod +x /usr/local/bin/nexoti-agent.sh\ncurl -fsSL -o ~/Library/LaunchAgents/com.elianai.nexoti.agent.plist ${base}/agents/com.elianai.nexoti.agent.plist`}
            />
          </li>
          <li>
            Edita <code className="font-mono text-xs">NEXOTI_URL</code> y{" "}
            <code className="font-mono text-xs">NEXOTI_TOKEN</code> dentro del plist
            (tu URL es <code className="font-mono text-xs">{base}</code>).
          </li>
          <li>
            Activa el agente con launchd y fuerza el primer reporte:
            <CodeBlock
              ariaLabel="Copiar comandos de launchd para macOS"
              code={`launchctl load ~/Library/LaunchAgents/com.elianai.nexoti.agent.plist\nlaunchctl start com.elianai.nexoti.agent\n# Revisa el primer reporte:\ntail -f /tmp/nexoti-agent.log`}
            />
          </li>
        </ol>
      </section>
    </div>
  );
}

// ---- Comandos remotos del agente (v5.1.4, RF-210) ----
// Diálogo por agente: envío de comandos (con confirmación explícita) e
// historial registrado con quién envió cada comando, cuándo, qué devolvió y
// cuánto tardó. El agente consulta los comandos en cada ejecución (reporte
// programado o manual), por lo que la latencia de ejecución es la del cron.

/** Etiqueta y estilo del badge según el estado del comando. */
function comandoStatus(status: string): { label: string; cls: string } {
  switch (status) {
    case "pending":
      return { label: "Pendiente", cls: "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400" };
    case "sent":
      return { label: "Enviado", cls: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400" };
    case "done":
      return { label: "Ejecutado", cls: "border-nx-success/25 bg-nx-success/10 text-nx-success" };
    case "failed":
      return { label: "Fallido", cls: "border-nx-danger/25 bg-nx-danger/10 text-nx-danger" };
    case "timeout":
      return { label: "Tiempo agotado", cls: "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400" };
    default:
      return { label: "Expirado", cls: "border-border bg-muted text-muted-foreground" };
  }
}

function AgentCommandsDialog({ agent, open, onOpenChange }: {
  agent: AgentRegistry;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [comando, setComando] = useState("");
  const [tmo, setTmo] = useState("120");
  const [confirmar, setConfirmar] = useState(false);
  const [salidas, setSalidas] = useState<Record<string, boolean>>({});

  const q = useQuery({
    queryKey: ["agent-commands", agent.id],
    queryFn: () => apiGet<{ commands: AgentCommandRow[] }>(`/api/agents/${agent.id}/commands`),
    enabled: open,
    refetchInterval: open ? 10_000 : false,
  });
  const comandos = q.data?.commands ?? [];

  const enviar = useMutation({
    mutationFn: () =>
      apiPost<{ id: string; status: string }>(`/api/agents/${agent.id}/commands`, {
        command: comando.trim(),
        timeoutSeconds: Number(tmo),
      }),
    onSuccess: () => {
      toast.success("Comando en cola — el agente lo recoge en su siguiente ejecución (cron o manual).");
      setComando("");
      setConfirmar(false);
      void q.refetch();
    },
    onError: (e: Error) => {
      toast.error(e.message);
      setConfirmar(false);
    },
  });

  const toggleSalida = (id: string) =>
    setSalidas((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Terminal className="h-4 w-4" aria-hidden="true" />
            Comandos remotos — {agent.name}
          </DialogTitle>
          <DialogDescription>
            {agent.asset ? `Activo vinculado ${agent.asset.code}. ` : ""}
            El agente recoge los comandos en su siguiente ejecución (reporte programado o manual) y
            todo queda registrado: quién lo envió, cuándo, qué devolvió y cuánto tardó.
          </DialogDescription>
        </DialogHeader>

        {/* Envío con confirmación explícita */}
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={comando}
              onChange={(e) => setComando(e.target.value)}
              placeholder="p. ej. systemctl status sshd --no-pager"
              aria-label="Comando a ejecutar en el equipo del agente"
              className="font-mono text-sm"
              onKeyDown={(e) => {
                if (e.key === "Enter" && comando.trim() && !enviar.isPending) setConfirmar(true);
              }}
            />
            <Select value={tmo} onValueChange={setTmo}>
              <SelectTrigger className="w-full sm:w-32" aria-label="Tiempo límite de ejecución">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="30">30 s</SelectItem>
                <SelectItem value="60">60 s</SelectItem>
                <SelectItem value="120">120 s</SelectItem>
                <SelectItem value="300">300 s</SelectItem>
              </SelectContent>
            </Select>
            <Button
              onClick={() => setConfirmar(true)}
              disabled={!comando.trim() || enviar.isPending}
              className="shrink-0"
            >
              {enviar.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Terminal className="h-4 w-4" aria-hidden="true" />}
              Enviar
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Comando de una sola línea. Se ejecuta en el equipo del agente con el usuario del agente
            (sin elevación) y con techo de {tmo} s.
          </p>
        </div>

        {/* Historial registrado */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium">Registro de comandos</h4>
            <Button variant="ghost" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
              <RefreshCw className={cn("h-3.5 w-3.5", q.isFetching && "animate-spin")} aria-hidden="true" />
              Refrescar
            </Button>
          </div>
          {q.isLoading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Cargando…</p>
          ) : comandos.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Aún no se han enviado comandos a este agente.
            </p>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1" aria-label="Historial de comandos">
              {comandos.map((c) => {
                const st = comandoStatus(c.status);
                const verSalida = salidas[c.id] ?? false;
                return (
                  <li key={c.id} className="rounded-lg border p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="min-w-0 flex-1 truncate font-mono text-xs" title={c.command}>{c.command}</code>
                      <Badge variant="outline" className={st.cls}>{st.label}</Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{c.requestedByName}</span>
                      <span title={c.requestedAt}>{timeAgo(c.requestedAt)}</span>
                      {c.exitCode != null && <span className="font-mono">exit {c.exitCode}</span>}
                      {c.durationMs != null && <span>{(c.durationMs / 1000).toFixed(1)} s</span>}
                      {c.assetCode && <span className="font-mono">{c.assetCode}</span>}
                    </div>
                    {(c.stdout || c.stderr) && (
                      <div className="mt-2">
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => toggleSalida(c.id)} aria-expanded={verSalida}>
                          {verSalida ? "Ocultar salida" : "Ver salida"}
                        </Button>
                        {verSalida && (
                          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 font-mono text-xs" tabIndex={0}>
                            {c.stdout || "(sin salida estándar)"}
                            {c.stderr ? `\n[stderr]\n${c.stderr}` : ""}
                          </pre>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Confirmación explícita del envío */}
        <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>¿Enviar este comando al equipo del agente?</AlertDialogTitle>
              <AlertDialogDescription>
                Se ejecutará <code className="font-mono">{comando.trim()}</code> en el equipo de{" "}
                {agent.name}{agent.asset ? ` (activo ${agent.asset.code})` : ""} con techo de {tmo} s.
                El comando, su resultado y tu nombre quedan registrados en la bitácora de auditoría.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={() => enviar.mutate()} disabled={enviar.isPending}>
                Sí, enviar
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
