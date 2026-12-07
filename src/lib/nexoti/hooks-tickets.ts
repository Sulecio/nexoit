"use client";
// Nexo TI — hooks cliente del workspace de tickets (osTicket 2.0):
// vistas guardadas (View Builder), colaboradores CC, fusión de tickets,
// incidencias abiertas y utilidades de campos personalizados v2 (condicionales).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPost } from "./api";
import { TICKET_COLUMNS } from "./constants";
import type {
  Issue, ListResponse, SavedView, SavedViewFilters, TicketCollaborator,
} from "./types";

// ==================== Vistas guardadas (View Builder) ====================

/** Filtros extendidos que puede guardar una vista (retrocompatible con SavedViewFilters) */
export type ViewFilters = SavedViewFilters & {
  queue?: string;
  type?: string;
  helpTopicId?: string;
};

/** GET /api/views?entity= — compartidas primero */
export function useSavedViews(entity = "ticket") {
  return useQuery({
    queryKey: ["views", entity],
    queryFn: () => apiGet<ListResponse<SavedView>>(`/api/views?entity=${entity}`),
    staleTime: 30_000,
  });
}

/** filters (JSON string) → objeto, tolerante a JSON inválido */
export function parseViewFilters(view: SavedView): ViewFilters {
  try {
    const parsed: unknown = JSON.parse(view.filters);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as ViewFilters;
    }
    return {};
  } catch {
    return {};
  }
}

/** columns (JSON string) → lista validada contra las columnas permitidas */
export function parseViewColumns(view: SavedView, allowed: readonly string[] = Object.keys(TICKET_COLUMNS)): string[] {
  try {
    const parsed: unknown = JSON.parse(view.columns);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c): c is string => typeof c === "string" && allowed.includes(c));
  } catch {
    return [];
  }
}

export interface SaveViewBody {
  name: string;
  entity: string;
  /** Se envía como objeto; el backend lo normaliza a JSON string */
  filters: Record<string, string | number>;
  columns: string[];
  sortBy: string;
  sortDir: "asc" | "desc";
  isShared: boolean;
}

export function useCreateView() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SaveViewBody) => apiPost<SavedView>("/api/views", body),
    onSuccess: (view) => {
      qc.invalidateQueries({ queryKey: ["views"] });
      toast.success(`Vista «${view.name}» guardada`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useDeleteView() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ deleted: boolean }>(`/api/views/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["views"] });
      toast.success("Vista eliminada");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ==================== Colaboradores (CC) ====================

export function useCollaborators(ticketId: string) {
  return useQuery({
    queryKey: ["tickets", ticketId, "collaborators"],
    queryFn: () => apiGet<ListResponse<TicketCollaborator>>(`/api/tickets/${ticketId}/collaborators`),
  });
}

export function useAddCollaborator(ticketId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; email: string }) =>
      apiPost<TicketCollaborator>(`/api/tickets/${ticketId}/collaborators`, body),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      toast.success(`Colaborador ${c.name} agregado`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useRemoveCollaborator(ticketId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (email: string) =>
      apiDelete<{ deleted: boolean }>(
        `/api/tickets/${ticketId}/collaborators?email=${encodeURIComponent(email)}`
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      toast.success("Colaborador eliminado");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

// ==================== Fusión de tickets ====================

export interface MergeTicketsArgs {
  /** Orígenes: se fusionan EN el objetivo, en orden */
  sources: { id: string; code: string }[];
  targetId: string;
  targetCode: string;
}

export interface MergeTicketsResult {
  merged: string[];
  failed: { code: string; message: string }[];
}

/**
 * Fusión secuencial: cada origen recibe POST /api/tickets/{id}/merge {targetId}.
 * Los errores (400: ya fusionado, cerrado, etc.) no abortan el lote — se reportan
 * uno por uno con sonner y los demás orígenes sí se fusionan.
 */
export function useMergeTickets() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ sources, targetId }: MergeTicketsArgs): Promise<MergeTicketsResult> => {
      const merged: string[] = [];
      const failed: { code: string; message: string }[] = [];
      for (const s of sources) {
        try {
          await apiPost(`/api/tickets/${s.id}/merge`, { targetId });
          merged.push(s.code);
        } catch (e) {
          failed.push({ code: s.code, message: e instanceof Error ? e.message : "Error desconocido" });
        }
      }
      return { merged, failed };
    },
    onSuccess: ({ merged, failed }, vars) => {
      qc.invalidateQueries({ queryKey: ["tickets"] });
      if (merged.length > 0) {
        toast.success(`Fusionados en ${vars.targetCode}`, {
          description:
            `${merged.length} ticket${merged.length === 1 ? "" : "s"} incorporado${merged.length === 1 ? "" : "s"} (${merged.join(", ")}).`,
        });
      }
      for (const f of failed) {
        toast.error(`No se pudo fusionar ${f.code}`, { description: f.message });
      }
    },
  });
}

// ==================== Incidencias abiertas ====================

/** Incidencias con estado ≠ resuelto, para vincular tickets (client-side filter) */
export function useOpenIssues() {
  return useQuery({
    queryKey: ["issues", "abiertas"],
    queryFn: () => apiGet<ListResponse<Issue>>("/api/issues"),
    select: (res) => (res.data ?? []).filter((i) => i.status !== "resuelto"),
    staleTime: 60_000,
  });
}

// ==================== Campos personalizados v2 (Custom Forms) ====================

export type CustomFieldOp = "es" | "no_es" | "contiene";

export interface VisibleIf {
  /** key del campo referencia */
  field: string;
  op: CustomFieldOp;
  value: string;
}

export type CustomFieldType =
  | "text" | "textarea" | "number" | "date" | "phone" | "url" | "email"
  | "select" | "multiselect" | "checkbox" | "section";

export interface CustomFieldDef {
  key: string;
  label: string;
  type: CustomFieldType;
  required?: boolean;
  /** Solo para select / multiselect */
  options?: string[];
  /** Condición de visibilidad; sin condición (o null) el campo se muestra siempre */
  visibleIf?: VisibleIf | null;
}

export type CustomFieldValue = string | string[] | boolean;
export type CustomFieldValues = Record<string, CustomFieldValue>;

export const CUSTOM_FIELD_TYPE_LABELS: Record<CustomFieldType, string> = {
  text: "Texto corto",
  textarea: "Texto largo",
  number: "Número",
  date: "Fecha",
  phone: "Teléfono",
  url: "URL",
  email: "Correo electrónico",
  select: "Lista (una opción)",
  multiselect: "Lista múltiple",
  checkbox: "Casilla de verificación",
  section: "Sección (separador)",
};

export const CUSTOM_FIELD_OP_LABELS: Record<CustomFieldOp, string> = {
  es: "es",
  no_es: "no es",
  contiene: "contiene",
};

const CUSTOM_FIELD_TYPES = Object.keys(CUSTOM_FIELD_TYPE_LABELS) as CustomFieldType[];

/** slug simple para claves de campo: "Número de Serie" → "numero_de_serie" */
export function slugifyKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

function normalizeField(raw: Record<string, unknown>, index: number): CustomFieldDef | null {
  const type =
    typeof raw.type === "string" && (CUSTOM_FIELD_TYPES as string[]).includes(raw.type)
      ? (raw.type as CustomFieldType)
      : "text";
  const label = typeof raw.label === "string" ? raw.label.trim() : "";
  if (type !== "section" && !label) return null; // basura sin etiqueta
  const def: CustomFieldDef = {
    key:
      typeof raw.key === "string" && raw.key.trim()
        ? raw.key.trim()
        : slugifyKey(label) || `campo${index + 1}`,
    label: label || "Sección",
    type,
    required: raw.required === true,
  };
  if (type === "select" || type === "multiselect") {
    def.options = Array.isArray(raw.options)
      ? raw.options.filter((o): o is string => typeof o === "string" && o.trim() !== "")
      : [];
  }
  if (raw.visibleIf && typeof raw.visibleIf === "object" && !Array.isArray(raw.visibleIf)) {
    const v = raw.visibleIf as Record<string, unknown>;
    if (typeof v.field === "string" && v.field && typeof v.value === "string") {
      const op: CustomFieldOp =
        v.op === "no_es" || v.op === "contiene" ? v.op : "es";
      def.visibleIf = { field: v.field, op, value: v.value };
    }
  }
  return def;
}

/**
 * Parsea el JSON de HelpTopic.formFields (array de definiciones).
 * Retrocompatible: campos antiguos sin visibleIf/options se normalizan y
 * se muestran siempre.
 */
export function parseFormFields(json?: string | null): CustomFieldDef[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    const out: CustomFieldDef[] = [];
    parsed.forEach((f, i) => {
      if (f && typeof f === "object" && !Array.isArray(f)) {
        const norm = normalizeField(f as Record<string, unknown>, i);
        if (norm) out.push(norm);
      }
    });
    return out;
  } catch {
    return [];
  }
}

/** Valor actual → texto comparable (para condicionales y vista previa) */
export function customValueToText(v: CustomFieldValue | undefined): string {
  if (v === undefined || v === null) return "";
  if (Array.isArray(v)) return v.join(", ");
  if (typeof v === "boolean") return v ? "Sí" : "No";
  return v;
}

/** Evalúa visibleIf contra los valores actuales (sin condición → siempre visible) */
export function evaluateVisibleIf(field: CustomFieldDef, values: CustomFieldValues): boolean {
  const cond = field.visibleIf;
  if (!cond || !cond.field) return true;
  const current = customValueToText(values[cond.field]).trim().toLowerCase();
  const expected = cond.value.trim().toLowerCase();
  switch (cond.op) {
    case "es":
      return current === expected;
    case "no_es":
      return current !== expected;
    case "contiene":
      return current.includes(expected);
    default:
      return true;
  }
}

/**
 * Serializa los valores al formato que exige el backend para Ticket.customFields:
 * Record<string, string> (multiselect → "a, b"; checkbox → "Sí"/"No").
 */
export function serializeCustomFields(
  values: CustomFieldValues,
  fields: CustomFieldDef[]
): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const f of fields) {
    if (f.type === "section") continue;
    const v = values[f.key];
    if (v === undefined || v === false || v === "") continue;
    if (Array.isArray(v)) {
      if (v.length > 0) out[f.key] = v.join(", ");
    } else if (v === true) {
      out[f.key] = "Sí";
    } else {
      out[f.key] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Reconstruye valores tipados desde el JSON almacenado (strings) */
export function deserializeCustomFields(
  stored: Record<string, string> | null | undefined,
  fields: CustomFieldDef[]
): CustomFieldValues {
  if (!stored) return {};
  const out: CustomFieldValues = {};
  for (const f of fields) {
    if (f.type === "section") continue;
    const raw = stored[f.key];
    if (raw === undefined) continue;
    if (f.type === "checkbox") {
      out[f.key] = raw === "Sí" || raw === "true" || raw.toLowerCase() === "si" || raw.toLowerCase() === "sí";
    } else if (f.type === "multiselect") {
      out[f.key] = raw.split(",").map((s) => s.trim()).filter(Boolean);
    } else {
      out[f.key] = raw;
    }
  }
  return out;
}

/** Campos visibles + obligatorios sin valor (validación de envío) */
export function missingRequiredFields(
  fields: CustomFieldDef[],
  values: CustomFieldValues
): CustomFieldDef[] {
  return fields.filter((f) => {
    if (f.type === "section" || !f.required) return false;
    if (!evaluateVisibleIf(f, values)) return false; // un campo oculto no bloquea el envío
    const v = values[f.key];
    if (Array.isArray(v)) return v.length === 0;
    if (typeof v === "boolean") return v !== true;
    return typeof v !== "string" || v.trim() === "";
  });
}
