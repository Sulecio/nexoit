"use client";
// Nexo TI — Administración de monedas (multimoneda)
// Gestiona el catálogo de monedas del sistema: GTQ/USD/EUR activas por defecto
// y decenas más del catálogo mundial. Al agregar o quitar monedas aquí, todos
// los campos de moneda de la plataforma (inventario, contratos, licencias…)
// se actualizan automáticamente.
import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowUpDown, BadgeCheck, Banknote, Coins, Loader2, Pencil, Plus,
  RefreshCw, Search, Star, Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { WORLD_CURRENCIES, label } from "@/lib/nexoti/constants";
import { useCurrencies } from "@/lib/nexoti/hooks";
import { apiPatch, apiPost } from "@/lib/nexoti/api";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import type { Currency } from "@/lib/nexoti/types";

const NONE = "__none__";

const activeBadgeClass =
  "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-900";
const inactiveBadgeClass =
  "bg-zinc-100 text-zinc-500 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700";

export function CurrencyAdmin() {
  const qc = useQueryClient();
  const currenciesQ = useCurrencies();
  const [addOpen, setAddOpen] = useState(false);
  const [editRate, setEditRate] = useState<Currency | null>(null);
  const [rateValue, setRateValue] = useState("");
  const [busy, setBusy] = useState(false);

  const currencies = currenciesQ.data?.data ?? [];
  const defaultCode = currenciesQ.data?.defaultCode ?? "GTQ";

  const refresh = () => qc.invalidateQueries({ queryKey: ["currencies"] });

  /** Acción PATCH con feedback y manejo de errores del servidor */
  const act = async (id: string, body: Record<string, unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await apiPatch(`/api/currencies/${id}`, body);
      toast.success(okMsg);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: Currency) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/currencies/${c.id}`, { method: "DELETE" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
      toast.success(`${c.code} eliminada`);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const openEditRate = (c: Currency) => {
    setEditRate(c);
    setRateValue(String(c.rate));
  };

  const saveRate = async () => {
    if (!editRate) return;
    const rate = parseFloat(rateValue);
    if (isNaN(rate) || rate <= 0) {
      toast.error("Ingresa una tasa de cambio válida");
      return;
    }
    await act(editRate.id, { rate }, `Tasa de ${editRate.code} actualizada`);
    setEditRate(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold">Monedas del sistema</h3>
          <p className="text-sm text-muted-foreground">
            {currencies.length} moneda(s) en el catálogo · Predeterminada:{" "}
            <Badge variant="outline" className="font-mono">{defaultCode}</Badge>
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => currenciesQ.refetch()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualizar
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Agregar moneda
          </Button>
        </div>
      </div>

      <p className="rounded-lg border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
        <Coins className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
        Las monedas que agregues o retires aquí se reflejan al instante en todos los formularios
        del sistema (costos de inventario, contratos y licencias). Los registros históricos
        conservan la moneda con la que fueron capturados.
      </p>

      {currenciesQ.isError ? (
        <EmptyState
          icon={<AlertTriangle className="h-8 w-8" aria-hidden="true" />}
          title="No se pudo cargar el catálogo de monedas"
          description={currenciesQ.error instanceof Error ? currenciesQ.error.message : "Error desconocido"}
          action={<Button variant="outline" size="sm" onClick={() => currenciesQ.refetch()}>Reintentar</Button>}
        />
      ) : currenciesQ.isLoading ? (
        <TableSkeleton rows={4} cols={6} />
      ) : currencies.length === 0 ? (
        <EmptyState
          icon={<Banknote className="h-8 w-8" aria-hidden="true" />}
          title="Sin monedas"
          description="Agrega monedas para usarlas en los costos del sistema."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-20">Código</TableHead>
                  <TableHead>Nombre</TableHead>
                  <TableHead className="w-16">Símbolo</TableHead>
                  <TableHead className="w-28">Tasa referencial</TableHead>
                  <TableHead className="w-24">Uso</TableHead>
                  <TableHead className="w-24">Estado</TableHead>
                  <TableHead className="w-56 text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {currencies.map((c) => (
                  <TableRow key={c.id} className={cn(!c.active && "opacity-60")}>
                    <TableCell className="font-mono text-sm font-semibold">
                      <span className="flex items-center gap-1.5">
                        {c.code}
                        {c.isDefault && (
                          <Badge variant="outline" className="gap-1 border-yellow-300 bg-yellow-50 text-yellow-700 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-300">
                            <Star className="h-3 w-3 fill-current" aria-hidden="true" /> Base
                          </Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm">{c.name}</TableCell>
                    <TableCell className="text-sm">{c.symbol}</TableCell>
                    <TableCell>
                      <button
                        className="flex items-center gap-1 text-sm tabular-nums hover:text-primary"
                        onClick={() => openEditRate(c)}
                        title="Editar tasa de cambio"
                      >
                        <ArrowUpDown className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
                        {c.rate.toLocaleString("es-GT", { maximumFractionDigits: 4 })}
                      </button>
                    </TableCell>
                    <TableCell className="text-sm tabular-nums">
                      {c.usage ?? 0}
                      <span className="ml-1 text-xs text-muted-foreground">reg.</span>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={c.active ? activeBadgeClass : inactiveBadgeClass}>
                        {c.active ? "Activa" : "Retirada"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        {!c.isDefault && (
                          <Button
                            variant="ghost" size="icon" className="h-8 w-8"
                            title="Designar como moneda predeterminada"
                            disabled={busy}
                            onClick={() => act(c.id, { isDefault: true }, `${c.code} es ahora la moneda predeterminada`)}
                          >
                            <Star className="h-4 w-4" aria-hidden="true" />
                            <span className="sr-only">Predeterminar {c.code}</span>
                          </Button>
                        )}
                        <Button
                          variant="ghost" size="icon" className="h-8 w-8"
                          title={c.active ? "Retirar de los formularios (desactivar)" : "Reactivar"}
                          disabled={busy}
                          onClick={() =>
                            act(
                              c.id,
                              { active: !c.active },
                              c.active ? `${c.code} retirada de los formularios` : `${c.code} reactivada`
                            )
                          }
                        >
                          <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                          <span className="sr-only">{c.active ? "Desactivar" : "Activar"} {c.code}</span>
                        </Button>
                        {!c.isDefault && (c.usage ?? 0) === 0 && (
                          <Button
                            variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            title="Eliminar moneda"
                            disabled={busy}
                            onClick={() => remove(c)}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            <span className="sr-only">Eliminar {c.code}</span>
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* ---- Diálogo: agregar moneda ---- */}
      <AddCurrencyDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        existingCodes={new Set(currencies.map((c) => c.code))}
        onAdded={refresh}
      />

      {/* ---- Diálogo: editar tasa ---- */}
      <Dialog open={!!editRate} onOpenChange={(o) => !o && setEditRate(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Tasa de cambio · {editRate?.code}</DialogTitle>
            <DialogDescription>
              Tasa referencial frente a la moneda base ({defaultCode} = 1). Se usa solo como
              referencia para reportes.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="cur-rate">1 {defaultCode} equivale a…</Label>
            <Input
              id="cur-rate" type="number" min="0.0001" step="0.0001"
              value={rateValue} onChange={(e) => setRateValue(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditRate(null)} disabled={busy}>Cancelar</Button>
            <Button onClick={saveRate} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AddCurrencyDialog({
  open, onOpenChange, existingCodes, onAdded,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  existingCodes: Set<string>;
  onAdded: () => void;
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(NONE);
  const [rate, setRate] = useState("1");
  const [busy, setBusy] = useState(false);

  const available = useMemo(
    () => WORLD_CURRENCIES.filter(
      (c) => !existingCodes.has(c.code) &&
        (search.trim() === "" ||
          c.code.toLowerCase().includes(search.toLowerCase()) ||
          c.name.toLowerCase().includes(search.toLowerCase()))
    ),
    [existingCodes, search]
  );
  const chosen = WORLD_CURRENCIES.find((c) => c.code === selected) ?? null;

  const submit = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      await apiPost("/api/currencies", {
        code: chosen.code,
        name: chosen.name,
        symbol: chosen.symbol,
        rate: parseFloat(rate) || 1,
      });
      toast.success(`${chosen.code} agregada al sistema`);
      setSelected(NONE);
      setSearch("");
      setRate("1");
      onAdded();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Agregar moneda</DialogTitle>
          <DialogDescription>
            Elige una moneda del catálogo mundial. Quedará disponible de inmediato en todos los
            formularios del sistema.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por código o nombre (ej. JPY, yen)…"
              className="pl-8"
              aria-label="Buscar moneda en el catálogo"
            />
          </div>
          <Select value={selected} onValueChange={setSelected}>
            <SelectTrigger aria-label="Moneda del catálogo mundial">
              <SelectValue placeholder={`${available.length} moneda(s) disponibles`} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {available.length === 0 ? (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">
                  Sin resultados (ya agregadas o no coincide la búsqueda)
                </div>
              ) : (
                available.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.code} · {c.name} ({c.symbol})
                  </SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
          {chosen && (
            <div className="grid gap-2">
              <Label htmlFor="new-cur-rate">Tasa referencial (1 = moneda base)</Label>
              <Input
                id="new-cur-rate" type="number" min="0.0001" step="0.0001"
                value={rate} onChange={(e) => setRate(e.target.value)}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={submit} disabled={!chosen || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
            Agregar {chosen ? chosen.code : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
