"use client";
// Nexo TI — hooks de datos con TanStack Query (patrón estándar para todas las vistas)

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPatch, apiPost } from "./api";
import type { Currency, CurrenciesResponse } from "./types";

interface ListParams {
  q?: string;
  status?: string;
  type?: string;
  siteId?: string;
  priority?: string;
  [key: string]: string | number | undefined;
}

function buildUrl(base: string, params?: ListParams): string {
  if (!params) return base;
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "" && v !== "todos") search.set(k, String(v));
  });
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}

/** GET listado con revalidación al invalidar la clave */
export function useList<T>(key: unknown[], base: string, params?: ListParams) {
  return useQuery({
    queryKey: [...key, params],
    queryFn: () => apiGet<T>(buildUrl(base, params)),
  });
}

/** GET detalle */
export function useDetail<T>(key: unknown[], base: string, id?: string | null) {
  return useQuery({
    queryKey: [...key, id],
    queryFn: () => apiGet<T>(`${base}/${id}`),
    enabled: !!id,
  });
}

interface MutateOpts {
  onSuccessMessage?: string;
  onDone?: () => void;
  /** (v5.1, RF-203) Callback con el RESULTADO de la mutación — permite encadenar
   *  acciones dependientes del id creado (p. ej. guardar la bóveda remota). */
  onSuccessData?: (data: unknown) => void;
}

/** POST create genérico */
export function useCreate<TBody, TResult = unknown>(base: string, keyToInvalidate: unknown[], opts?: MutateOpts) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => apiPost<TResult>(base, body),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: keyToInvalidate });
      toast.success(opts?.onSuccessMessage ?? "Registro creado");
      opts?.onSuccessData?.(data);
      opts?.onDone?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** PATCH update genérico */
export function useUpdate<TBody, TResult = unknown>(base: string, keyToInvalidate: unknown[], opts?: MutateOpts) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: TBody & { id: string }) => apiPatch<TResult>(`${base}/${id}`, body),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: keyToInvalidate });
      toast.success(opts?.onSuccessMessage ?? "Registro actualizado");
      opts?.onSuccessData?.(data);
      opts?.onDone?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** DELETE genérico */
export function useRemove(base: string, keyToInvalidate: unknown[], opts?: MutateOpts) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`${base}/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keyToInvalidate });
      toast.success(opts?.onSuccessMessage ?? "Registro eliminado");
      opts?.onDone?.();
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ---- Multimoneda: catálogo compartido por todos los formularios ----
// Al agregar/quitar monedas en Administración, la invalidación de ["currencies"]
// actualiza automáticamente TODOS los selects de moneda del sistema.

export function useCurrencies() {
  return useQuery({
    queryKey: ["currencies"],
    queryFn: () => apiGet<CurrenciesResponse>("/api/currencies"),
    staleTime: 60_000,
  });
}

/** Opciones de moneda para selects (activas + la actual si fue retirada) */
export function useCurrencyOptions(currentCode?: string | null): {
  options: { value: string; label: string }[];
  currencies: Currency[];
  defaultCode: string;
  isLoading: boolean;
} {
  const q = useCurrencies();
  const currencies = q.data?.data ?? [];
  const list = currentCode && !currencies.some((c) => c.code === currentCode)
    ? [{ id: "current", code: currentCode, name: `${currentCode} (retirada)`, symbol: currentCode, rate: 1, decimals: 2, isDefault: false, active: false, sortOrder: 999, createdAt: "", updatedAt: "" }, ...currencies]
    : currencies;
  return {
    options: list
      .filter((c) => c.active || c.code === currentCode)
      .map((c) => ({ value: c.code, label: `${c.code} · ${c.name} (${c.symbol})` })),
    currencies,
    defaultCode: q.data?.defaultCode ?? "GTQ",
    isLoading: q.isLoading,
  };
}
