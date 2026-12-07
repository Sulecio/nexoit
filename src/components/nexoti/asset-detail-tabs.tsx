"use client";
// Nexo TI — ficha del activo con pestañas de datos (v5.1, T5116 · RF-190/191/192)
// Transforma el detalle (Sheet) del activo en pestañas:
//   1. Resumen    — datos básicos, acceso remoto (RF-200/201/203), SO, specs,
//                   fotos, notas, tickets y tareas (lo que ya existía).
//   2. Hardware   — AssetComponent agrupado por clase (RF-190) con fallback
//                   al JSON legacy specifications.
//   3. Software   — instalado con búsqueda local + histórico colapsable (RF-190).
//   4. Red        — NetworkInterface: MAC, IPs, hostname, última vista (RF-190).
//   5. Ciclo      — timeline de LifecycleEvent + control de transición FSM (RF-191).
//   6. Financiero — SOLO admin: GET financials + CRUD de CostEvent (RF-192).
// Las colecciones llegan en el GET /api/assets/[id] (una sola consulta, sin N+1).
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Box, ChevronLeft, ChevronRight, CircleDashed, ClipboardList, Copy, Cpu, GitCommitVertical,
  HardDrive, History, Inbox, Layers, Loader2, Lock, MapPin, MemoryStick, Monitor, MonitorSmartphone,
  Network as NetworkIcon, NotebookPen, Pencil, Plus, RefreshCw, Search, TriangleAlert, Trash2,
  UserRound, Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/nexoti/page-parts";
import { StatusBadge } from "@/components/nexoti/status-badge";
import { conectarActivoRemoto, copiarIdRemoto } from "@/components/nexoti/asset-remote";
import { useList } from "@/lib/nexoti/hooks";
import { useAuth } from "@/lib/nexoti/use-auth";
import { apiDelete, apiGet, apiPatch, apiPost, daysUntil, fmtDate, fmtDateTime, fmtMoney, parseSpecs } from "@/lib/nexoti/api";
import {
  ASSET_STATUS, COMPONENT_KINDS, COST_EVENT_TYPES, LIFECYCLE_EVENT_KINDS, LIFECYCLE_STAGES,
  LIFECYCLE_TRANSITIONS, PRIORITIES, RECURRENCES, REMOTE_ID_PATTERNS, REMOTE_TOOLS,
  TASK_STATUS, TASK_TYPES, TICKET_STATUS,
  costEventTypeOptions, genericStatusBadge, label, priorityBadge, ticketStatusBadge,
} from "@/lib/nexoti/constants";
import type {
  Asset, AssetComponent, CostEvent, LifecycleEvent, ListResponse, NetworkInterface,
  RemoteConnectionLog, SoftwareInstallation, Supplier, Task, Ticket,
} from "@/lib/nexoti/types";
import { parseAssetImages, parseOsInstalls, thumbUrlFor } from "@/lib/nexoti/types";

const NONE = "none";

// ==================== Tipos locales (reportados en la bitácora) ====================

export type AssetTicketRef = Pick<Ticket, "id" | "code" | "title" | "status" | "priority" | "createdAt" | "resolvedAt">;
export type AssetTaskRef = Pick<Task, "id" | "title" | "type" | "status" | "dueDate" | "completedAt" | "recurrence">;

/**
 * (v5.1) GET /api/assets/[id] con las colecciones del inventario vivo incluidas.
 * costEvents solo está presente para administradores (RBAC RF-192) y
 * hasRemotePassword/mergedIntoCode son indicadores derivados por la ruta.
 */
export type AssetDetailData = Asset & {
  tickets: AssetTicketRef[];
  tasks: AssetTaskRef[];
  components: AssetComponent[];
  softwareInstalled: SoftwareInstallation[];
  networkInterfaces: NetworkInterface[];
  lifecycleEvents: LifecycleEvent[];
  remoteConnections: RemoteConnectionLog[];
  costEvents?: CostEvent[];
  mergedIntoCode?: string | null;
  hasRemotePassword?: boolean;
};

/** Cálculo puro de GET /api/assets/[id]/financials (lib inventario.ts). */
interface CalculoFinanciero {
  costoAdquisicion: number | null;
  gastosOperativos: number;
  comprasRegistradas: number;
  tco: number;
  depreciacionMensual: number | null;
  depreciacionAcumulada: number | null;
  valorLibros: number | null;
  mesesTranscurridos: number | null;
}

interface FinancialsResponse {
  activo: {
    id: string; code: string; currency: string;
    purchaseCost: number | null; purchaseDate: string | null;
    depreciationYears: number | null; residualValue: number | null;
    leaseEnd: string | null; invoiceRef: string | null;
    supplier: { id: string; name: string } | null;
  };
  calculo: CalculoFinanciero;
  desglose: Record<string, number>;
  eventos: CostEvent[];
}

// ==================== Utilidades ====================

/** Etiquetas legibles de claves del JSON detail de AssetComponent. */
const DETALLE_ETIQUETA: Record<string, string> = {
  cores: "Núcleos", hilos: "Hilos", interfaz: "Interfaz", tipo: "Tipo",
  slots: "Ranuras", formFactor: "Formato", canal: "Canal",
};

/** Claves con unidad conocida → texto legible directo. */
const DETALLE_FORMATO: Record<string, (v: unknown) => string> = {
  capacidadGb: (v) => `${String(v)} GB`,
  capacidadTb: (v) => `${String(v)} TB`,
  velocidadMhz: (v) => `${String(v)} MHz`,
  velocidadMt_s: (v) => `${String(v)} MT/s`,
};

function lineasDetalle(raw?: string | null): Array<{ etiqueta: string; valor: string }> {
  if (!raw) return [];
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return Object.entries(obj)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => {
        const fmt = DETALLE_FORMATO[k];
        return { etiqueta: DETALLE_ETIQUETA[k] ?? k, valor: fmt ? fmt(v) : String(v) };
      });
  } catch {
    return [];
  }
}

/** IPs del JSON de NetworkInterface (tolerante). */
function parseIps(json?: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Valor de un evento legible según su kind (fase/estado → catálogo). */
function valorLegible(kind: string, v?: string | null): string {
  if (!v) return "—";
  if (kind === "stage") return label(LIFECYCLE_STAGES, v);
  if (kind === "status") return label(ASSET_STATUS, v);
  return v;
}

const ICONO_EVENTO: Record<string, LucideIcon> = {
  stage: GitCommitVertical,
  status: RefreshCw,
  asignacion: UserRound,
  ubicacion: MapPin,
  otro: CircleDashed,
};

const ICONO_COMPONENTE: Record<string, LucideIcon> = {
  cpu: Cpu, ram: MemoryStick, disk: HardDrive, nic: NetworkIcon, gpu: Layers,
  board: Monitor, psu: Zap, monitor: Monitor, otro: Box,
};

/** Badge suave por tipo de evento de costo (paleta del repo, sin azul/índigo). */
const COSTE_BADGE: Record<string, string> = {
  compra: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900",
  reparacion: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900",
  mejora: "bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950 dark:text-teal-300 dark:border-teal-900",
  contrato: "bg-stone-100 text-stone-700 border-stone-300 dark:bg-stone-900 dark:text-stone-300 dark:border-stone-700",
  mano_obra: "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:border-orange-900",
  licencia: "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-900",
};

// ==================== Componente principal ====================

export function AssetDetailTabs({ asset, onRefetch }: { asset: AssetDetailData; onRefetch: () => void }) {
  const { session } = useAuth();
  const esAdmin = session?.role === "admin" || session?.isRoot === true;
  const [tab, setTab] = useState("resumen"); // pestaña activa por defecto: Resumen

  const instaladas = asset.softwareInstalled.filter((s) => !s.uninstalledAt).length;

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-0">
      <div className="shrink-0 border-b px-4 py-2.5 sm:px-6">
        <TabsList className="h-auto w-full flex-wrap gap-1">
          <TabsTrigger value="resumen" className="gap-1.5">Resumen</TabsTrigger>
          <TabsTrigger value="hardware" className="gap-1.5">
            <Cpu className="h-4 w-4" aria-hidden="true" /> Hardware ({asset.components.length})
          </TabsTrigger>
          <TabsTrigger value="software" className="gap-1.5">
            <NotebookPen className="h-4 w-4" aria-hidden="true" /> Software ({instaladas})
          </TabsTrigger>
          <TabsTrigger value="red" className="gap-1.5">
            <NetworkIcon className="h-4 w-4" aria-hidden="true" /> Red ({asset.networkInterfaces.length})
          </TabsTrigger>
          <TabsTrigger value="ciclo" className="gap-1.5">
            <GitCommitVertical className="h-4 w-4" aria-hidden="true" /> Ciclo de vida
          </TabsTrigger>
          {esAdmin && (
            <TabsTrigger value="financiero" className="gap-1.5">
              <NotebookPen className="h-4 w-4" aria-hidden="true" /> Financiero
            </TabsTrigger>
          )}
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
        <TabsContent value="resumen" className="mt-0">
          <ResumenTab asset={asset} onRefetch={onRefetch} />
        </TabsContent>
        <TabsContent value="hardware" className="mt-0">
          <HardwareTab asset={asset} />
        </TabsContent>
        <TabsContent value="software" className="mt-0">
          <SoftwareTab asset={asset} />
        </TabsContent>
        <TabsContent value="red" className="mt-0">
          <RedTab asset={asset} />
        </TabsContent>
        <TabsContent value="ciclo" className="mt-0">
          <CicloTab asset={asset} onRefetch={onRefetch} />
        </TabsContent>
        {esAdmin && (
          <TabsContent value="financiero" className="mt-0">
            <FinancieroTab asset={asset} />
          </TabsContent>
        )}
      </div>
    </Tabs>
  );
}

// ==================== 1. Resumen ====================

function ResumenTab({ asset: a, onRefetch }: { asset: AssetDetailData; onRefetch: () => void }) {
  return (
    <div className="space-y-6">
      {/* (v5.1, RF-197) aviso de fusión absorbida */}
      {a.mergedIntoCode && (
        <Alert>
          <GitCommitVertical className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Activo fusionado en {a.mergedIntoCode}</AlertTitle>
          <AlertDescription>
            Este activo fue absorbido por <span className="font-mono font-medium">{a.mergedIntoCode}</span>.
            Consulta en ese activo los datos estructurados consolidados (hardware, software y red).
          </AlertDescription>
        </Alert>
      )}

      {/* ---- Información general ---- */}
      <section aria-label="Información del activo" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <InfoItem label="Marca">{a.brand ?? "—"}</InfoItem>
        <InfoItem label="Modelo">{a.model ?? "—"}</InfoItem>
        <InfoItem label="Número de serie">
          <span className="font-mono text-xs">{a.serialNumber ?? "—"}</span>
        </InfoItem>
        <InfoItem label="Ubicación">{a.location ?? "—"}</InfoItem>
        <InfoItem label="Costo de compra">
          {fmtMoney(a.purchaseCost, a.currency)}
          {a.purchaseCost !== null && a.purchaseCost !== undefined && (
            <span className="ml-1 text-xs text-muted-foreground">({a.currency})</span>
          )}
        </InfoItem>
        <InfoItem label="Fecha de compra">{fmtDate(a.purchaseDate)}</InfoItem>
        <InfoItem label="Garantía">
          <span className="inline-flex flex-wrap items-center gap-2">
            {fmtDate(a.warrantyUntil)}
            <WarrantyBadge date={a.warrantyUntil} />
          </span>
        </InfoItem>
        <InfoItem label="Sede">{a.site?.name ?? "—"}</InfoItem>
        <InfoItem label="Departamento">{a.department?.name ?? "—"}</InfoItem>
        <InfoItem label="Asignado a">
          {a.assignedTo ? (
            <span>
              <span className="font-medium">{a.assignedTo.name}</span>
              <span className="block text-xs text-muted-foreground">
                {[a.assignedTo.position, a.assignedTo.department?.name].filter(Boolean).join(" · ") || "—"}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">Sin asignar</span>
          )}
        </InfoItem>
      </section>

      {/* ---- (v5.1, RF-200/201/203) Acceso remoto ---- */}
      <SeccionRemota asset={a} onRefetch={onRefetch} />

      {/* ---- (v4.0, RF-68) Sistemas operativos instalados ---- */}
      <section aria-label="Sistemas operativos del activo">
        <h3 className="mb-2 text-sm font-semibold">Sistemas operativos</h3>
        {(() => {
          const oses = parseOsInstalls(a.osInstalls);
          const legacySo = parseSpecs(a.specifications)?.SO;
          if (oses.length === 0 && !legacySo) {
            return <p className="text-sm text-muted-foreground">Sin sistemas operativos registrados.</p>;
          }
          return (
            <div className="flex flex-wrap gap-2">
              {oses.map((o) => (
                <Badge key={o.familyId} variant="secondary" className="gap-1.5 py-1">
                  <Monitor className="h-3 w-3" aria-hidden="true" />
                  {o.family}
                  {o.version ? <span className="font-medium">· {o.version}</span> : null}
                </Badge>
              ))}
              {oses.length === 0 && legacySo && (
                <Badge variant="outline" className="gap-1.5 py-1">
                  <Monitor className="h-3 w-3" aria-hidden="true" />
                  {legacySo} <span className="text-[10px] text-muted-foreground">(texto libre)</span>
                </Badge>
              )}
            </div>
          );
        })()}
      </section>

      {/* ---- Especificaciones legacy ---- */}
      <section aria-label="Especificaciones técnicas">
        <h3 className="mb-2 text-sm font-semibold">Especificaciones</h3>
        <SpecsTable specs={parseSpecs(a.specifications)} />
      </section>

      {/* ---- (v4.1, RF-72) Galería de fotos ---- */}
      <section aria-label="Fotos del activo">
        <h3 className="mb-2 text-sm font-semibold">Fotos del activo</h3>
        <AssetGallery urls={parseAssetImages(a.images)} code={a.code} />
      </section>

      {a.notes && (
        <section aria-label="Notas">
          <h3 className="mb-2 text-sm font-semibold">Notas</h3>
          <p className="whitespace-pre-line rounded-lg bg-muted/50 p-3 text-sm">{a.notes}</p>
        </section>
      )}

      <Separator />

      {/* ---- Tickets y tareas ---- */}
      <Tabs defaultValue="tickets">
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="tickets" className="gap-1.5">
            <Inbox className="h-4 w-4" aria-hidden="true" />
            Tickets relacionados ({a.tickets.length})
          </TabsTrigger>
          <TabsTrigger value="tasks" className="gap-1.5">
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            Mantenimientos y tareas ({a.tasks.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="tickets">
          {a.tickets.length === 0 ? (
            <EmptyState
              icon={<Inbox className="h-6 w-6" aria-hidden="true" />}
              title="Sin tickets relacionados"
              description="Este activo no tiene tickets vinculados."
            />
          ) : (
            <ul className="space-y-2">
              {a.tickets.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      <span className="mr-2 font-mono text-xs text-muted-foreground">{t.code}</span>
                      {t.title}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Creado: {fmtDate(t.createdAt)}
                      {t.resolvedAt ? ` · Resuelto: ${fmtDate(t.resolvedAt)}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <StatusBadge dict={TICKET_STATUS} value={t.status} colorMap={ticketStatusBadge} />
                    <StatusBadge dict={PRIORITIES} value={t.priority} colorMap={priorityBadge} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="tasks">
          {a.tasks.length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="h-6 w-6" aria-hidden="true" />}
              title="Sin tareas ni mantenimientos"
              description="Este activo no tiene tareas o mantenimientos vinculados."
            />
          ) : (
            <ul className="space-y-2">
              {a.tasks.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{t.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {label(TASK_TYPES, t.type)}
                      {t.completedAt
                        ? ` · Completada: ${fmtDate(t.completedAt)}`
                        : t.dueDate
                          ? ` · Vence: ${fmtDate(t.dueDate)}`
                          : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {t.recurrence !== "unica" && (
                      <Badge variant="outline" className="gap-1">
                        <RefreshCw className="h-3 w-3" aria-hidden="true" />
                        {label(RECURRENCES, t.recurrence)}
                      </Badge>
                    )}
                    <StatusBadge dict={TASK_STATUS} value={t.status} colorMap={genericStatusBadge} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** (v5.1, RF-200/201/202/203) Sección de acceso remoto de la ficha. */
function SeccionRemota({ asset: a, onRefetch }: { asset: AssetDetailData; onRefetch: () => void }) {
  const [conectando, setConectando] = useState(false);
  const patron = a.remoteTool ? REMOTE_ID_PATTERNS[a.remoteTool] : undefined;
  const idSospechoso = Boolean(patron && a.remoteId && !patron.pattern.test(a.remoteId.trim()));

  const conectar = async () => {
    setConectando(true);
    try {
      await conectarActivoRemoto(a, { onConectado: onRefetch });
    } finally {
      setConectando(false);
    }
  };

  if (!a.remoteTool) {
    return (
      <section aria-label="Acceso remoto">
        <h3 className="mb-2 text-sm font-semibold">Acceso remoto</h3>
        <p className="text-sm text-muted-foreground">
          Sin herramienta de acceso remoto configurada. Añádela editando el activo.
        </p>
      </section>
    );
  }

  return (
    <section aria-label="Acceso remoto" className="space-y-3">
      <h3 className="text-sm font-semibold">Acceso remoto</h3>
      <div className="space-y-3 rounded-lg border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1.5">
            <MonitorSmartphone className="h-3 w-3" aria-hidden="true" />
            {label(REMOTE_TOOLS, a.remoteTool)}
          </Badge>
          {a.remoteToolNote && (
            <span className="text-xs text-muted-foreground">{a.remoteToolNote}</span>
          )}
          {a.remoteId && <span className="font-mono text-sm font-semibold">{a.remoteId}</span>}
          {a.hasRemotePassword && (
            <Badge
              variant="secondary"
              className="gap-1"
              title="Se guarda cifrada (AES-256-GCM) y se usa automáticamente al conectar con RustDesk. Nunca se muestra."
            >
              <Lock className="h-3 w-3" aria-hidden="true" /> Contraseña almacenada
            </Badge>
          )}
        </div>

        {idSospechoso && (
          <p className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Formato esperado: {patron?.hint}. El ID actual no calza — verifícalo antes de conectar.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void conectar()} disabled={conectando || !a.remoteId}>
            {conectando
              ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              : <MonitorSmartphone className="mr-2 h-4 w-4" aria-hidden="true" />}
            Conectar
          </Button>
          <Button size="sm" variant="outline" onClick={() => void copiarIdRemoto(a)} disabled={!a.remoteId}>
            <Copy className="mr-2 h-4 w-4" aria-hidden="true" /> Copiar ID
          </Button>
        </div>

        {/* (RF-202) Historial de últimas conexiones */}
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <History className="h-3.5 w-3.5" aria-hidden="true" /> Últimas conexiones
          </p>
          {a.remoteConnections.length === 0 ? (
            <p className="text-xs text-muted-foreground">Ninguna conexión registrada todavía.</p>
          ) : (
            <ul className="max-h-44 space-y-1 overflow-y-auto pr-1 text-xs">
              {a.remoteConnections.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border bg-muted/30 px-2 py-1.5"
                >
                  <span className="shrink-0 tabular-nums text-muted-foreground">{fmtDateTime(c.createdAt)}</span>
                  <span className="font-medium">{c.user?.name ?? "Sistema"}</span>
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                    {label(REMOTE_TOOLS, c.tool)}
                  </Badge>
                  <span className="text-muted-foreground">
                    origen: {c.origin === "deep_link" ? "deep link" : c.origin}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

// ==================== 2. Hardware (RF-190) ====================

function HardwareTab({ asset: a }: { asset: AssetDetailData }) {
  const grupos = useMemo(() => {
    const porKind = new Map<string, AssetComponent[]>();
    for (const c of a.components) {
      const arr = porKind.get(c.kind) ?? [];
      arr.push(c);
      porKind.set(c.kind, arr);
    }
    // Orden estable según el catálogo COMPONENT_KINDS
    return Object.keys(COMPONENT_KINDS)
      .filter((k) => porKind.has(k))
      .map((k) => ({ kind: k, items: porKind.get(k)! }));
  }, [a.components]);

  if (a.components.length === 0) {
    return (
      <div className="space-y-4">
        <Alert>
          <Cpu className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Sin componentes estructurados</AlertTitle>
          <AlertDescription>
            Los datos estructurados llegarán con el agente de inventario. Por ahora se
            muestra el registro manual (especificaciones) tal como se capturó.
          </AlertDescription>
        </Alert>
        <section aria-label="Especificaciones manuales">
          <h3 className="mb-2 text-sm font-semibold">Especificaciones registradas</h3>
          <SpecsTable specs={parseSpecs(a.specifications)} />
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {grupos.map(({ kind, items }) => {
        const Icono = ICONO_COMPONENTE[kind] ?? Box;
        return (
          <section key={kind} aria-label={label(COMPONENT_KINDS, kind)}>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <Icono className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              {label(COMPONENT_KINDS, kind)}
              <Badge variant="outline">{items.length}</Badge>
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {items.map((c) => {
                const detalles = lineasDetalle(c.detail);
                return (
                  <div key={c.id} className="rounded-lg border p-3">
                    <p className="text-sm font-medium leading-snug">{c.name}</p>
                    {detalles.length > 0 && (
                      <ul className="mt-1.5 flex flex-wrap gap-1.5">
                        {detalles.map((d) => (
                          <li
                            key={d.etiqueta}
                            className="rounded-md bg-muted/60 px-1.5 py-0.5 text-xs text-muted-foreground"
                          >
                            {d.etiqueta}: <span className="font-medium text-foreground">{d.valor}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {c.serial && (
                      <p className="mt-1.5 font-mono text-xs text-muted-foreground">
                        Serie: {c.serial}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ==================== 3. Software (RF-190) ====================

function SoftwareTab({ asset: a }: { asset: AssetDetailData }) {
  const [q, setQ] = useState("");

  const instaladas = useMemo(
    () => a.softwareInstalled.filter((s) => !s.uninstalledAt),
    [a.softwareInstalled],
  );
  const historicas = useMemo(
    () => a.softwareInstalled.filter((s) => Boolean(s.uninstalledAt)),
    [a.softwareInstalled],
  );

  const filtradas = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return instaladas;
    return instaladas.filter((s) =>
      [s.name, s.version, s.publisher]
        .filter(Boolean)
        .some((v) => v!.toLowerCase().includes(needle)),
    );
  }, [instaladas, q]);

  if (a.softwareInstalled.length === 0) {
    return (
      <EmptyState
        icon={<NotebookPen className="h-8 w-8" aria-hidden="true" />}
        title="Sin software registrado"
        description="El software instalado se detecta automáticamente con el agente de inventario."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por nombre, versión o editor…"
            aria-label="Buscar software instalado"
            className="pl-8"
          />
        </div>
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {instaladas.length} instalados · {historicas.length} en histórico
        </p>
      </div>

      <div className="max-h-96 overflow-y-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Nombre</TableHead>
              <TableHead className="hidden sm:table-cell">Versión</TableHead>
              <TableHead className="hidden md:table-cell">Editor</TableHead>
              <TableHead>Primera vista</TableHead>
              <TableHead>Última vista</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtradas.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="h-20 text-center text-sm text-muted-foreground">
                  Ningún software coincide con la búsqueda.
                </TableCell>
              </TableRow>
            ) : (
              filtradas.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="max-w-48 font-medium">
                    <span className="block truncate" title={s.name}>{s.name}</span>
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs sm:table-cell">{s.version ?? "—"}</TableCell>
                  <TableCell className="hidden max-w-36 md:table-cell">
                    <span className="block truncate" title={s.publisher ?? ""}>{s.publisher ?? "—"}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(s.firstSeenAt)}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{fmtDate(s.lastSeenAt)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Histórico de desinstalados (colapsable) */}
      {historicas.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger className="group flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted/50">
            <span>
              Histórico ({historicas.length}) — software desinstalado
            </span>
            <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="mt-2 max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {historicas.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-col gap-0.5 rounded-md border bg-muted/30 px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-muted-foreground line-through" title={s.name}>
                      {s.name}
                      {s.version ? <span className="font-mono text-xs"> · {s.version}</span> : null}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    Visto hasta {fmtDate(s.lastSeenAt)} · desinstalado {fmtDate(s.uninstalledAt)}
                  </span>
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

// ==================== 4. Red (RF-190) ====================

function RedTab({ asset: a }: { asset: AssetDetailData }) {
  if (a.networkInterfaces.length === 0) {
    return (
      <EmptyState
        icon={<NetworkIcon className="h-8 w-8" aria-hidden="true" />}
        title="Sin interfaces de red registradas"
        description="Las interfaces (MAC, IPs, hostname) se detectan con el agente de inventario."
      />
    );
  }
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {a.networkInterfaces.map((n) => {
          const ips = parseIps(n.ips);
          return (
            <li key={n.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="gap-1.5 font-mono">
                  <NetworkIcon className="h-3 w-3" aria-hidden="true" />
                  {n.mac}
                </Badge>
                {n.name && <span className="text-sm font-medium">{n.name}</span>}
                {n.hostname && (
                  <span className="font-mono text-xs text-muted-foreground">{n.hostname}</span>
                )}
                <span className="ml-auto text-xs text-muted-foreground">
                  Visto: {fmtDateTime(n.lastSeenAt)}
                </span>
              </div>
              {ips.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {ips.map((ip) => (
                    <Badge key={ip} variant="secondary" className="font-mono text-xs">{ip}</Badge>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ==================== 5. Ciclo de vida (RF-191) ====================

function CicloTab({ asset: a, onRefetch }: { asset: AssetDetailData; onRefetch: () => void }) {
  const [toStage, setToStage] = useState("");
  const [motivo, setMotivo] = useState("");
  const [ticketId, setTicketId] = useState(NONE);
  const [costo, setCosto] = useState("");
  const [pendiente, setPendiente] = useState(false);

  const destinos = LIFECYCLE_TRANSITIONS[a.lifecycleStage] ?? [];
  const requiereMotivo =
    toStage === "retirado" || (a.lifecycleStage === "retirado" && toStage === "desplegado");

  const transicionar = async () => {
    if (!toStage) {
      toast.error("Elige la fase destino de la transición");
      return;
    }
    if (requiereMotivo && !motivo.trim()) {
      toast.error("Esta transición requiere un motivo (retiro o rehabilitación del activo)");
      return;
    }
    if (costo.trim() !== "" && (isNaN(Number(costo)) || Number(costo) < 0)) {
      toast.error("El costo asociado debe ser un número no negativo");
      return;
    }
    setPendiente(true);
    try {
      await apiPost(`/api/assets/${a.id}/lifecycle`, {
        toStage,
        reason: motivo.trim() || null,
        ticketId: ticketId === NONE ? null : ticketId,
        cost: costo.trim() === "" ? null : Number(costo),
      });
      toast.success(`Fase actualizada a «${label(LIFECYCLE_STAGES, toStage)}»`);
      setToStage("");
      setMotivo("");
      setTicketId(NONE);
      setCosto("");
      onRefetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo aplicar la transición");
    } finally {
      setPendiente(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* ---- Control de transición ---- */}
      <section aria-label="Cambiar fase de ciclo de vida" className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">Fase actual</h3>
          <Badge variant="secondary" className="gap-1">
            <GitCommitVertical className="h-3 w-3" aria-hidden="true" />
            {label(LIFECYCLE_STAGES, a.lifecycleStage)}
          </Badge>
          <span className="text-xs text-muted-foreground">
            (el estado operativo «{label(ASSET_STATUS, a.status)}» es independiente)
          </span>
        </div>

        {destinos.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay transiciones válidas desde la fase actual.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="ciclo-destino">Fase destino</Label>
              <Select value={toStage || undefined} onValueChange={(v) => setToStage(v)}>
                <SelectTrigger id="ciclo-destino" aria-label="Fase destino de la transición">
                  <SelectValue placeholder="Selecciona la fase destino" />
                </SelectTrigger>
                <SelectContent>
                  {destinos.map((d) => (
                    <SelectItem key={d} value={d}>{label(LIFECYCLE_STAGES, d)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Solo se ofrecen las transiciones válidas de la FSM desde «{label(LIFECYCLE_STAGES, a.lifecycleStage)}».
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ciclo-ticket">Ticket vinculado (opcional)</Label>
              {a.tickets.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Este activo no tiene tickets para vincular.
                </p>
              ) : (
                <Select value={ticketId} onValueChange={(v) => setTicketId(v)}>
                  <SelectTrigger id="ciclo-ticket" aria-label="Ticket vinculado a la transición">
                    <SelectValue placeholder="Sin ticket" />
                  </SelectTrigger>
                  <SelectContent className="max-h-60">
                    <SelectItem value={NONE}>Sin ticket</SelectItem>
                    {a.tickets.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.code} — {t.title.length > 40 ? `${t.title.slice(0, 40)}…` : t.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ciclo-motivo">
                Motivo {requiereMotivo ? "(obligatorio para esta transición)" : "(opcional)"}
              </Label>
              <Textarea
                id="ciclo-motivo"
                rows={2}
                maxLength={500}
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Razón del cambio de fase: baja del activo, rehabilitación, entrega…"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ciclo-costo">Costo asociado (opcional)</Label>
              <Input
                id="ciclo-costo"
                type="number"
                min="0"
                step="0.01"
                value={costo}
                onChange={(e) => setCosto(e.target.value)}
                placeholder={`Costo en ${a.currency} (reparación, mejora…)`}
              />
            </div>
            <div className="flex items-end">
              <Button onClick={() => void transicionar()} disabled={pendiente || !toStage}>
                {pendiente && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Aplicar transición
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* ---- Timeline ---- */}
      <section aria-label="Historial de ciclo de vida">
        <h3 className="mb-3 text-sm font-semibold">Historial ({a.lifecycleEvents.length})</h3>
        {a.lifecycleEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin eventos registrados todavía. Los cambios de fase, estado, asignación y
            ubicación quedan aquí automáticamente.
          </p>
        ) : (
          <ol className="relative ml-3 border-l">
            {a.lifecycleEvents.map((ev) => {
              const Icono = ICONO_EVENTO[ev.kind] ?? CircleDashed;
              return (
                <li key={ev.id} className="relative pb-5 pl-6 last:pb-0">
                  <span className="absolute -left-3 top-0.5 flex size-6 items-center justify-center rounded-full border bg-background">
                    <Icono className="size-3 text-muted-foreground" aria-hidden="true" />
                  </span>
                  <div className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                      <p className="text-sm font-medium">
                        {label(LIFECYCLE_EVENT_KINDS, ev.kind)}
                        {ev.fromValue || ev.toValue ? (
                          <span className="ml-1.5 font-normal text-muted-foreground">
                            {valorLegible(ev.kind, ev.fromValue)} → {valorLegible(ev.kind, ev.toValue)}
                          </span>
                        ) : null}
                      </p>
                      <span className="text-xs text-muted-foreground">{fmtDateTime(ev.createdAt)}</span>
                    </div>
                    {ev.reason && (
                      <p className="mt-1 text-xs text-muted-foreground">Motivo: {ev.reason}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                      {ev.actor && <span className="text-muted-foreground">por {ev.actor.name}</span>}
                      {ev.ticket && (
                        <Badge variant="outline" className="gap-1 font-mono" title={ev.ticket.title}>
                          {ev.ticket.code}
                        </Badge>
                      )}
                      {ev.cost !== null && ev.cost !== undefined && (
                        <Badge variant="secondary">{fmtMoney(ev.cost, a.currency)}</Badge>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

// ==================== 6. Financiero (RF-192 · solo admin) ====================

function FinancieroTab({ asset: a }: { asset: AssetDetailData }) {
  const qc = useQueryClient();
  const finQ = useQuery({
    queryKey: ["assets", "financials", a.id],
    queryFn: () => apiGet<FinancialsResponse>(`/api/assets/${a.id}/financials`),
  });

  const [dialogoAbierto, setDialogoAbierto] = useState(false);
  const [editando, setEditando] = useState<CostEvent | null>(null);
  const [borrando, setBorrando] = useState<CostEvent | null>(null);
  const [pendienteBorrado, setPendienteBorrado] = useState(false);

  const refrescar = () => {
    void qc.invalidateQueries({ queryKey: ["assets"] }); // lista + detalle + financials
  };

  const eliminar = async () => {
    if (!borrando) return;
    setPendienteBorrado(true);
    try {
      await apiDelete(`/api/cost-events/${borrando.id}`);
      toast.success("Evento de costo eliminado");
      setBorrando(null);
      refrescar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo eliminar el evento");
    } finally {
      setPendienteBorrado(false);
    }
  };

  if (finQ.isLoading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-20 w-full" />)}
        </div>
        <Skeleton className="h-40 w-full" />
        <p className="text-xs text-muted-foreground">Calculando financieros…</p>
      </div>
    );
  }

  if (finQ.isError || !finQ.data) {
    return (
      <Alert variant="destructive">
        <TriangleAlert className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>No se pudo cargar el panel financiero</AlertTitle>
        <AlertDescription>
          {finQ.error instanceof Error ? finQ.error.message : "Inténtalo de nuevo."}
        </AlertDescription>
      </Alert>
    );
  }

  const { calculo: c, activo, eventos } = finQ.data;
  const moneda = activo.currency ?? a.currency;
  const sinDepreciacion = c.depreciacionMensual === null;

  return (
    <div className="space-y-5">
      {/* ---- Panel de cálculos ---- */}
      <section aria-label="Resumen financiero">
        <h3 className="mb-2 text-sm font-semibold">Resumen financiero</h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatFin label="TCO" valor={fmtMoney(c.tco, moneda)} sub="Costo total de propiedad" destacado />
          <StatFin label="Costo de adquisición" valor={fmtMoney(c.costoAdquisicion, moneda)} sub="Compra del activo" />
          <StatFin label="Gastos operativos" valor={fmtMoney(c.gastosOperativos, moneda)} sub="Σ eventos (sin compras)" />
          <StatFin
            label="Depreciación mensual"
            valor={c.depreciacionMensual !== null ? fmtMoney(c.depreciacionMensual, moneda) : "—"}
            sub="Lineal por mes vencido"
          />
          <StatFin
            label="Depreciación acumulada"
            valor={c.depreciacionAcumulada !== null ? fmtMoney(c.depreciacionAcumulada, moneda) : "—"}
            sub={c.mesesTranscurridos !== null ? `${c.mesesTranscurridos} meses de uso` : "Sin fecha de compra"}
          />
          <StatFin
            label="Valor en libros"
            valor={c.valorLibros !== null ? fmtMoney(c.valorLibros, moneda) : "—"}
            sub="Costo − depreciación acumulada"
          />
        </div>
        {sinDepreciacion && (
          <p className="mt-2 rounded-md border border-dashed bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            Para calcular la depreciación configura el costo de compra, la fecha de compra y
            la vida útil (años) en el formulario del activo.
          </p>
        )}
        {(activo.invoiceRef || activo.leaseEnd || activo.supplier) && (
          <p className="mt-2 text-xs text-muted-foreground">
            {activo.supplier && <>Proveedor: <span className="font-medium text-foreground">{activo.supplier.name}</span></>}
            {activo.supplier && activo.invoiceRef && " · "}
            {activo.invoiceRef && <>Factura: <span className="font-mono text-foreground">{activo.invoiceRef}</span></>}
            {(activo.supplier || activo.invoiceRef) && activo.leaseEnd && " · "}
            {activo.leaseEnd && <>Fin de arrendamiento: <span className="text-foreground">{fmtDate(activo.leaseEnd)}</span></>}
          </p>
        )}
      </section>

      {/* ---- Tabla de eventos de costo ---- */}
      <section aria-label="Eventos de costo">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Eventos de costo ({eventos.length})</h3>
          <Button
            size="sm"
            onClick={() => {
              setEditando(null);
              setDialogoAbierto(true);
            }}
          >
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Agregar evento de costo
          </Button>
        </div>

        {eventos.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            Sin eventos de costo registrados para este activo.
          </p>
        ) : (
          <div className="max-h-96 overflow-y-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Tipo</TableHead>
                  <TableHead className="text-right">Monto</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead className="hidden md:table-cell">Proveedor</TableHead>
                  <TableHead className="hidden lg:table-cell">Referencia</TableHead>
                  <TableHead className="w-20"><span className="sr-only">Acciones</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {eventos.map((ev) => (
                  <TableRow key={ev.id}>
                    <TableCell>
                      <Badge variant="outline" className={COSTE_BADGE[ev.kind] ?? ""}>
                        {label(COST_EVENT_TYPES, ev.kind)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap tabular-nums font-medium">
                      {fmtMoney(ev.amount, ev.currency)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {fmtDate(ev.date)}
                    </TableCell>
                    <TableCell className="hidden max-w-32 md:table-cell">
                      <span className="block truncate" title={ev.supplier?.name ?? ""}>
                        {ev.supplier?.name ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell className="hidden max-w-32 lg:table-cell">
                      <span className="block truncate font-mono text-xs" title={ev.reference ?? ""}>
                        {ev.reference ?? "—"}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Editar evento de costo de ${fmtMoney(ev.amount, ev.currency)}`}
                          onClick={() => {
                            setEditando(ev);
                            setDialogoAbierto(true);
                          }}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive"
                          aria-label={`Eliminar evento de costo de ${fmtMoney(ev.amount, ev.currency)}`}
                          onClick={() => setBorrando(ev)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {eventos.length > 0 && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            Los montos se suman en su moneda de registro, sin conversión entre monedas.
          </p>
        )}
      </section>

      {/* ---- Dialog agregar/editar evento ---- */}
      <CostEventDialog
        abierto={dialogoAbierto}
        onOpenChange={(o) => {
          setDialogoAbierto(o);
          if (!o) setEditando(null);
        }}
        assetId={a.id}
        currency={moneda}
        evento={editando}
        onGuardado={refrescar}
      />

      {/* ---- Confirmación de borrado ---- */}
      <AlertDialog open={Boolean(borrando)} onOpenChange={(o) => !o && setBorrando(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              ¿Eliminar evento de {borrando ? label(COST_EVENT_TYPES, borrando.kind).toLowerCase() : ""}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Se quitará {borrando ? fmtMoney(borrando.amount, borrando.currency) : ""} del
              historial de costos del activo. Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pendienteBorrado}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={pendienteBorrado}
              onClick={(e) => {
                e.preventDefault();
                void eliminar();
              }}
            >
              {pendienteBorrado && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Tarjeta de estadística financiera compacta. */
function StatFin({ label: texto, valor, sub, destacado }: {
  label: string; valor: string; sub?: string; destacado?: boolean;
}) {
  return (
    <div className={destacado ? "rounded-lg border border-primary/40 bg-primary/5 p-3" : "rounded-lg border p-3"}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{texto}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{valor}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** Dialog de creación/edición de evento de costo (POST/PATCH). */
function CostEventDialog({ abierto, onOpenChange, assetId, currency, evento, onGuardado }: {
  abierto: boolean;
  onOpenChange: (o: boolean) => void;
  assetId: string;
  currency: string;
  evento: CostEvent | null;
  onGuardado: () => void;
}) {
  const suppliersQ = useList<ListResponse<Pick<Supplier, "id" | "name">>>(["suppliers"], "/api/suppliers");
  const [pendiente, setPendiente] = useState(false);
  const [form, setForm] = useState({
    kind: "compra",
    amount: "",
    date: new Date().toISOString().slice(0, 10),
    supplierId: NONE,
    reference: "",
    notes: "",
  });

  // Precarga al abrir (nuevo o edición) — reinicio controlado durante render
  const resetKey = `${abierto ? "open" : "closed"}:${evento?.id ?? "nuevo"}`;
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (resetKey !== lastResetKey) {
    setLastResetKey(resetKey);
    setForm(
      abierto && evento
        ? {
            kind: evento.kind,
            amount: evento.amount !== null ? String(evento.amount) : "",
            date: evento.date ? evento.date.slice(0, 10) : new Date().toISOString().slice(0, 10),
            supplierId: evento.supplierId ?? NONE,
            reference: evento.reference ?? "",
            notes: evento.notes ?? "",
          }
        : {
            kind: "compra",
            amount: "",
            date: new Date().toISOString().slice(0, 10),
            supplierId: NONE,
            reference: "",
            notes: "",
          },
    );
  }

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    const monto = Number(form.amount);
    if (!form.amount.trim() || isNaN(monto) || monto <= 0) {
      toast.error("El monto debe ser un número mayor que cero");
      return;
    }
    setPendiente(true);
    try {
      const body = {
        kind: form.kind,
        amount: monto,
        currency,
        date: form.date || null,
        supplierId: form.supplierId === NONE ? null : form.supplierId,
        reference: form.reference.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (evento) {
        await apiPatch(`/api/cost-events/${evento.id}`, body);
        toast.success("Evento de costo actualizado");
      } else {
        await apiPost(`/api/assets/${assetId}/cost-events`, body);
        toast.success("Evento de costo agregado");
      }
      onGuardado();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo guardar el evento");
    } finally {
      setPendiente(false);
    }
  };

  return (
    <Dialog open={abierto} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{evento ? "Editar evento de costo" : "Agregar evento de costo"}</DialogTitle>
          <DialogDescription>
            Compras, reparaciones, mejoras, contratos, mano de obra y licencias del activo.
            El TCO se recalcula al guardar.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={guardar} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ce-kind">Tipo *</Label>
            <Select value={form.kind} onValueChange={(v) => set("kind", v)} required>
              <SelectTrigger id="ce-kind" aria-label="Tipo de evento de costo">
                <SelectValue placeholder="Selecciona el tipo" />
              </SelectTrigger>
              <SelectContent>
                {costEventTypeOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ce-amount">Monto ({currency}) *</Label>
            <Input
              id="ce-amount"
              type="number"
              min="0"
              step="0.01"
              value={form.amount}
              onChange={(e) => set("amount", e.target.value)}
              placeholder="1500"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ce-date">Fecha *</Label>
            <Input
              id="ce-date"
              type="date"
              value={form.date}
              onChange={(e) => set("date", e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ce-supplier">Proveedor</Label>
            <Select value={form.supplierId} onValueChange={(v) => set("supplierId", v)}>
              <SelectTrigger id="ce-supplier" aria-label="Proveedor del evento">
                <SelectValue placeholder="Sin proveedor" />
              </SelectTrigger>
              <SelectContent className="max-h-60">
                <SelectItem value={NONE}>Sin proveedor</SelectItem>
                {(suppliersQ.data?.data ?? []).map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ce-reference">Referencia</Label>
            <Input
              id="ce-reference"
              value={form.reference}
              maxLength={120}
              onChange={(e) => set("reference", e.target.value)}
              placeholder="Factura, OT, número de contrato…"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ce-notes">Notas</Label>
            <Textarea
              id="ce-notes"
              rows={2}
              maxLength={500}
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
              placeholder="Detalle del evento…"
            />
          </div>

          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pendiente}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pendiente}>
              {pendiente && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {evento ? "Guardar cambios" : "Agregar evento"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ==================== Piezas auxiliares (migradas de assets-view) ====================

/** (v4.1, RF-72) Galería de fotos del activo: grid de miniaturas + lightbox con navegación. */
function AssetGallery({ urls, code }: { urls: string[]; code: string }) {
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);

  // Navegación por teclado cuando el lightbox está abierto
  useEffect(() => {
    if (!open || urls.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setIdx((i) => (i - 1 + urls.length) % urls.length);
      if (e.key === "ArrowRight") setIdx((i) => (i + 1) % urls.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, urls.length]);

  if (urls.length === 0) {
    return <p className="text-sm text-muted-foreground">Sin fotos registradas.</p>;
  }

  const prev = () => setIdx((i) => (i - 1 + urls.length) % urls.length);
  const next = () => setIdx((i) => (i + 1) % urls.length);

  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {urls.map((u, i) => (
          <button
            key={u}
            type="button"
            onClick={() => {
              setIdx(i);
              setOpen(true);
            }}
            className="group relative aspect-square overflow-hidden rounded-lg border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Ampliar foto ${i + 1} de ${urls.length} del activo ${code}`}
          >
            <img
              src={thumbUrlFor(u)}
              alt={`Foto ${i + 1} del activo ${code}`}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
            />
          </button>
        ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[95vw] gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="px-4 pb-2 pt-4">
            <DialogTitle className="text-sm">
              {code} · Foto {idx + 1} de {urls.length}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Visor ampliado de la fotografía {idx + 1} de {urls.length} del activo {code}. Usa las flechas para navegar.
            </DialogDescription>
          </DialogHeader>
          <div className="relative flex items-center justify-center bg-black/90 p-2">
            <img
              src={urls[idx]}
              alt={`Foto ampliada ${idx + 1} del activo ${code}`}
              className="max-h-[70vh] w-auto max-w-full object-contain"
            />
            {urls.length > 1 && (
              <>
                <Button
                  variant="secondary"
                  size="icon"
                  className="absolute left-2 rounded-full"
                  aria-label="Foto anterior"
                  onClick={prev}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  className="absolute right-2 rounded-full"
                  aria-label="Foto siguiente"
                  onClick={next}
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function InfoItem({ label: text, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{text}</p>
      <div className="mt-0.5 text-sm">{children}</div>
    </div>
  );
}

function SpecsTable({ specs }: { specs: Record<string, string> | null }) {
  if (!specs || Object.keys(specs).length === 0) {
    return <p className="text-sm text-muted-foreground">Sin especificaciones registradas.</p>;
  }
  return (
    <div className="rounded-lg border">
      <dl className="divide-y">
        {Object.entries(specs).map(([key, value]) => (
          <div key={key} className="flex items-center justify-between gap-4 px-3 py-2 text-sm">
            <dt className="text-muted-foreground">{key}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function WarrantyBadge({ date }: { date?: string | null }) {
  const left = daysUntil(date);
  if (left === null || left >= 60) return null;
  return (
    <Badge
      variant="outline"
      className={
        left < 0
          ? "bg-red-100 text-red-800 border-red-200 dark:bg-red-950 dark:text-red-300 dark:border-red-900"
          : "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-900"
      }
    >
      {left < 0 ? "Garantía vencida" : `Vence en ${left} días`}
    </Badge>
  );
}
