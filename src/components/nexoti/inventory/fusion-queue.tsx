"use client";
// Nexo TI — Cola de revisión de duplicados e historial (v5.1, RF-198):
// comparativa lado a lado Superviviente|Hallazgo con score y reglas que
// coincidieron, aprobar/rechazar (solo admin) y un-merge de fusiones aplicadas.
// La API (GET/PATCH /api/inventory/merges) exige administrador: para el resto
// del personal TI la pestaña explica el permiso en lugar de fallar.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CheckCircle2, ChevronDown, GitMerge, History, Loader2, RefreshCw, ShieldAlert, X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/nexoti/page-parts";
import { apiGet, apiPatch, fmtDateTime } from "@/lib/nexoti/api";
import { ASSET_TYPES, INVENTORY_SOURCES, label } from "@/lib/nexoti/constants";
import { timeAgo } from "@/components/nexoti/portal/portal-shared";
import { cn } from "@/lib/utils";
import { DASHBOARD_KEY } from "./inventory-dashboard";
import {
  MERGE_STATE_META, mergeRuleLabel, scoreTone, shortUuid,
  type MergeAsset, type MergeItem, type MergesResponse,
} from "./shared";

/** Clave de la cola de fusión (pendientes + historial). */
export const MERGES_KEY = ["inventory-merges"] as const;

type MergeAction = "aprobar" | "rechazar" | "revertir";

interface AccionVars {
  id: string;
  action: MergeAction;
  survivorCode: string;
  absorbedCode: string;
}

interface FusionQueueProps {
  /** Solo el admin puede aprobar/rechazar/revertir (la API lo exige). */
  isAdmin: boolean;
}

export function FusionQueueTab({ isAdmin }: FusionQueueProps) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: MERGES_KEY,
    queryFn: () => apiGet<MergesResponse>("/api/inventory/merges"),
    enabled: isAdmin,
  });

  // Acción sobre una fusión (aprobar/rechazar en la cola, revertir en el
  // historial): al terminar se recargan la cola y los KPIs del panel.
  const accion = useMutation({
    mutationFn: (v: AccionVars) =>
      apiPatch<unknown>(`/api/inventory/merges/${v.id}`, { action: v.action }),
    onSuccess: (_res, v) => {
      if (v.action === "aprobar") {
        toast.success(`Fusión aplicada: ${v.survivorCode} absorbe a ${v.absorbedCode}`);
      } else if (v.action === "rechazar") {
        toast.info(`Fusión rechazada: ${v.absorbedCode} queda como activo independiente`);
      } else {
        toast.success("Fusión revertida: los activos recuperaron su estado previo");
      }
      void qc.invalidateQueries({ queryKey: MERGES_KEY });
      void qc.invalidateQueries({ queryKey: DASHBOARD_KEY });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const actuar = (m: MergeItem, action: MergeAction) =>
    accion.mutate({
      id: m.id,
      action,
      survivorCode: m.survivor?.code ?? "—",
      absorbedCode: m.absorbed?.code ?? "—",
    });

  // Personal TI sin permiso de administrador: la vista no falla, explica.
  if (!isAdmin) {
    return (
      <Alert>
        <ShieldAlert aria-hidden="true" />
        <AlertTitle>Requiere permiso de administrador</AlertTitle>
        <AlertDescription>
          La cola de revisión de duplicados y el historial de fusiones están
          reservados a administradores. El panel general sigue disponible para
          todo el personal TI.
        </AlertDescription>
      </Alert>
    );
  }

  const pendientes = q.data?.pending ?? [];

  return (
    <div className="space-y-4">
      {/* Encabezado de la cola */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {q.isLoading
            ? "Cargando la cola de revisión…"
            : pendientes.length === 0
              ? "No hay pares esperando revisión."
              : `${pendientes.length} ${pendientes.length === 1 ? "par espera revisión" : "pares esperan revisión"} (banda de score 0,50–0,89).`}
        </p>
        <Button variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={cn("h-3.5 w-3.5", q.isFetching && "animate-spin")} aria-hidden="true" />
          Refrescar
        </Button>
      </div>

      {/* Pares sugeridos (comparativa lado a lado) */}
      {q.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-64 w-full" />
          ))}
        </div>
      ) : pendientes.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 />}
          title="Sin duplicados pendientes"
          description="El inventario está limpio. Los hallazgos con score dudoso aparecerán aquí para su revisión."
        />
      ) : (
        <div className="space-y-4">
          {pendientes.map((m) => (
            <PendingPair key={m.id} m={m} pendiente={accion.isPending} onActuar={actuar} />
          ))}
        </div>
      )}

      {/* Historial de fusiones (sección colapsable) */}
      <HistorySection items={q.data?.history ?? []} cargando={q.isLoading} pendiente={accion.isPending} onActuar={actuar} />
    </div>
  );
}

// ---- Par sugerido: comparativa lado a lado ----

function PendingPair({ m, pendiente, onActuar }: {
  m: MergeItem;
  pendiente: boolean;
  onActuar: (m: MergeItem, action: MergeAction) => void;
}) {
  return (
    <Card className="gap-0">
      <CardContent className="p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Sugerido {timeAgo(m.createdAt)}
            {m.mode === "auto" && " · detectado automáticamente"}
          </p>
          <Badge variant="outline" className={MERGE_STATE_META.sugerido.badge}>
            {MERGE_STATE_META.sugerido.label}
          </Badge>
        </div>

        {/* Dos columnas: Superviviente | Hallazgo */}
        <div className="grid gap-3 md:grid-cols-2">
          <AssetPanel titulo="Superviviente" subtitulo="El activo que permanece" a={m.survivor} destacado />
          <AssetPanel titulo="Hallazgo" subtitulo="El duplicado descubierto" a={m.absorbed} />
        </div>

        {/* Score con barra visual + reglas que coincidieron */}
        <div className="mt-4 space-y-3 rounded-lg border bg-muted/30 p-3 sm:p-4">
          <div className="flex items-center gap-3">
            <span className="shrink-0 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Coincidencia
            </span>
            <div
              className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={`Score de coincidencia ${m.score.toFixed(2)} de 1,00`}
            >
              <div
                className={cn("h-full rounded-full transition-[width] duration-300", scoreTone(m.score))}
                style={{ width: `${Math.min(m.score, 1) * 100}%` }}
              />
            </div>
            <span className="shrink-0 font-mono text-sm font-semibold tabular-nums">{m.score.toFixed(2)}</span>
          </div>
          {m.rules.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Reglas:</span>
              {m.rules.map((r, i) => (
                <Badge key={`${r.clave}-${i}`} variant="secondary" className="font-mono text-[11px]">
                  {mergeRuleLabel(r.clave)} {r.peso.toFixed(2)}
                </Badge>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onActuar(m, "rechazar")}
              disabled={pendiente}
              title="Conserva ambos activos sin fusionar"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              Rechazar
            </Button>
            <Button
              size="sm"
              onClick={() => onActuar(m, "aprobar")}
              disabled={pendiente}
              title="El superviviente absorbe al hallazgo (reversible desde el historial)"
            >
              {pendiente ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <GitMerge className="h-4 w-4" aria-hidden="true" />}
              Fusionar
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** Columna de la comparativa: campos de identidad del activo. */
function AssetPanel({ titulo, subtitulo, a, destacado }: {
  titulo: string;
  subtitulo: string;
  a: MergeAsset;
  destacado?: boolean;
}) {
  return (
    <div className={cn("rounded-lg border p-3 sm:p-4", destacado ? "border-primary/30 bg-primary/5" : "bg-muted/20")}>
      <div className="mb-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{titulo}</p>
        <p className="text-[11px] text-muted-foreground/80">{subtitulo}</p>
      </div>
      <dl className="space-y-1.5 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-xs text-muted-foreground">Código</dt>
          <dd className="font-mono font-semibold">{a.code}</dd>
        </div>
        <Fila etiqueta="Tipo" valor={label(ASSET_TYPES, a.type)} />
        <Fila etiqueta="Marca / modelo" valor={[a.brand, a.model].filter(Boolean).join(" ") || "—"} />
        <Fila etiqueta="Serie" valor={a.serialNumber ?? "—"} mono truncar />
        <Fila etiqueta="UUID" valor={shortUuid(a.uuid)} mono truncar title={a.uuid ?? undefined} />
        <Fila etiqueta="Última fuente" valor={label(INVENTORY_SOURCES, a.inventorySource)} />
        <Fila
          etiqueta="Último inventario"
          valor={a.lastInventoryAt ? timeAgo(a.lastInventoryAt) : "Nunca"}
          title={a.lastInventoryAt ? fmtDateTime(a.lastInventoryAt) : undefined}
        />
      </dl>
    </div>
  );
}

function Fila({ etiqueta, valor, mono, truncar, title }: {
  etiqueta: string;
  valor: string;
  mono?: boolean;
  truncar?: boolean;
  title?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="shrink-0 text-xs text-muted-foreground">{etiqueta}</dt>
      <dd
        className={cn(
          "min-w-0 text-right",
          mono && "font-mono text-xs",
          truncar && "truncate"
        )}
        title={title ?? (truncar ? valor : undefined)}
      >
        {valor}
      </dd>
    </div>
  );
}

// ---- Historial (colapsable) ----

function HistorySection({ items, cargando, pendiente, onActuar }: {
  items: MergeItem[];
  cargando: boolean;
  pendiente: boolean;
  onActuar: (m: MergeItem, action: MergeAction) => void;
}) {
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
            <span className="flex items-center gap-2 text-sm font-semibold">
              <History className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              Historial de fusiones
              <Badge variant="secondary" className="font-mono text-[11px]">{items.length}</Badge>
            </span>
            <ChevronDown
              className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", abierto && "rotate-180")}
              aria-hidden="true"
            />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t px-4 py-3 sm:px-6">
            {cargando ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">
                Aún no hay fusiones aplicadas, rechazadas ni revertidas.
              </p>
            ) : (
              <ul className="max-h-96 divide-y overflow-y-auto pr-1" aria-label="Historial de fusiones">
                {items.map((m) => {
                  const meta = MERGE_STATE_META[m.state] ?? { label: m.state, badge: "border-border bg-muted text-muted-foreground" };
                  return (
                    <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
                      <span className="font-mono text-xs font-medium" title={`${m.survivor?.code ?? "—"} absorbe a ${m.absorbed?.code ?? "—"}`}>
                        {m.survivor?.code ?? "—"}
                        <span className="mx-1 text-muted-foreground" aria-hidden="true">←</span>
                        {m.absorbed?.code ?? "—"}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground" title="Score de coincidencia">
                        {m.score.toFixed(2)}
                      </span>
                      <Badge variant="outline" className="text-[11px]">
                        {m.mode === "auto" ? "Automática" : "Manual"}
                      </Badge>
                      <Badge variant="outline" className={cn("text-[11px]", meta.badge)}>
                        {meta.label}
                      </Badge>
                      {m.reviewedBy && (
                        <span className="text-xs text-muted-foreground" title={`Revisada por ${m.reviewedBy}`}>
                          por {m.reviewedBy}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground" title={fmtDateTime(m.createdAt)}>
                        {timeAgo(m.createdAt)}
                      </span>
                      {m.state === "aplicado" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="ml-auto h-8"
                          disabled={pendiente}
                          onClick={() => onActuar(m, "revertir")}
                          title="Restaura el estado previo de ambos activos"
                        >
                          <History className="h-3.5 w-3.5" aria-hidden="true" />
                          Deshacer fusión
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
