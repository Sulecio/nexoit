// Nexo TI — helpers compartidos de KB, Issues y campos dinámicos (osTicket 2.0)
// Sin JSX: los renderers usan React.createElement para poder vivir en un .ts
// compartido entre kb-view, issues-view y portal-view sin acoplamientos.
import { createElement, type ReactNode } from "react";

// ==================== Markdown básico ====================
// Subconjunto soportado: # ## ### títulos · **negrita** · *cursiva* · `código`
// [enlaces](url) · listas - / * / 1. · citas > · separador ---

type InlineSeg =
  | { t: "text" | "b" | "i" | "c"; v: string }
  | { t: "a"; v: string; href: string };

/** Tokeniza una línea en segmentos inline (negrita, cursiva, código, enlaces) */
function parseInline(line: string): InlineSeg[] {
  const segs: InlineSeg[] = [];
  // El patrón captura en orden: enlace, código, negrita, cursiva
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) segs.push({ t: "text", v: line.slice(last, m.index) });
    if (m[1] !== undefined && m[2] !== undefined) segs.push({ t: "a", v: m[1], href: m[2] });
    else if (m[3] !== undefined) segs.push({ t: "c", v: m[3] });
    else if (m[4] !== undefined) segs.push({ t: "b", v: m[4] });
    else if (m[5] !== undefined) segs.push({ t: "i", v: m[5] });
    last = re.lastIndex;
  }
  if (last < line.length) segs.push({ t: "text", v: line.slice(last) });
  return segs;
}

function renderInline(line: string, keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  parseInline(line).forEach((s, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (s.t) {
      case "b":
        out.push(createElement("strong", { key, className: "font-semibold" }, s.v));
        break;
      case "i":
        out.push(createElement("em", { key }, s.v));
        break;
      case "c":
        out.push(createElement("code", { key, className: "rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]" }, s.v));
        break;
      case "a":
        out.push(
          createElement("a", { key, href: s.href, target: "_blank", rel: "noopener noreferrer", className: "font-medium text-primary underline underline-offset-2" }, s.v)
        );
        break;
      default:
        out.push(s.v);
    }
  });
  return out;
}

/**
 * Renderiza markdown simple (títulos, negritas, listas, enlaces, código, citas).
 * Uso: `<Markdown body={article.body} />` — implementado con createElement.
 */
export function Markdown({ body, className }: { body: string; className?: string }): ReactNode {
  const lines = (body ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushList = (key: string) => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    blocks.push(
      createElement(
        Tag,
        {
          key,
          className: list.ordered
            ? "ml-5 list-decimal space-y-1 text-sm"
            : "ml-5 list-disc space-y-1 text-sm",
        },
        list.items.map((item, idx) => createElement("li", { key: idx }, ...renderInline(item, `${key}-${idx}`)))
      )
    );
    list = null;
  };

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const key = `b${i}`;
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul) {
      if (!list || list.ordered) flushList(`l${i}`);
      list = list ?? { ordered: false, items: [] };
      list.items.push(ul[1]!);
      return;
    }
    if (ol) {
      if (!list || !list.ordered) flushList(`l${i}`);
      list = list ?? { ordered: true, items: [] };
      list.items.push(ol[1]!);
      return;
    }
    flushList(`l${i}`);
    if (!line.trim()) return; // línea vacía: separador
    if (/^#{3}\s/.test(line)) {
      blocks.push(createElement("h4", { key, className: "mt-3 text-sm font-semibold tracking-tight" }, ...renderInline(line.replace(/^#{3}\s+/, ""), key)));
    } else if (/^##\s/.test(line)) {
      blocks.push(createElement("h3", { key, className: "mt-4 text-base font-semibold tracking-tight" }, ...renderInline(line.replace(/^##\s+/, ""), key)));
    } else if (/^#\s/.test(line)) {
      blocks.push(createElement("h2", { key, className: "mt-4 text-lg font-bold tracking-tight" }, ...renderInline(line.replace(/^#\s+/, ""), key)));
    } else if (/^>\s?/.test(line)) {
      blocks.push(createElement("blockquote", { key, className: "mt-2 border-l-2 border-primary/40 pl-3 text-sm italic text-muted-foreground" }, ...renderInline(line.replace(/^>\s?/, ""), key)));
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push(createElement("hr", { key, className: "my-3 border-border" }));
    } else {
      blocks.push(createElement("p", { key, className: "mt-2 text-sm leading-relaxed" }, ...renderInline(line, key)));
    }
  });
  flushList("l-end");

  return createElement("div", { className: className ?? "space-y-0" }, ...blocks);
}

// ==================== Issues (página de estado) ====================

/** Tonos nx para badges de estado de incidente */
export const issueStatusTone: Record<string, string> = {
  investigando: "border-nx-warning/30 bg-nx-warning/10 text-nx-warning",
  identificado: "border-nx-accent/30 bg-nx-accent/10 text-nx-accent",
  monitoreando: "border-nx-warning/20 bg-nx-warning/10 text-nx-warning/90",
  resuelto: "border-nx-success/30 bg-nx-success/10 text-nx-success",
};

/** Color del punto/lateral de la tarjeta de estado (portal) */
export const issueStatusAccent: Record<string, string> = {
  investigando: "bg-nx-warning",
  identificado: "bg-nx-accent",
  monitoreando: "bg-nx-warning/80",
  resuelto: "bg-nx-success",
};

/** Etiqueta en español del estado de un incidente */
export function issueStatusLabel(status: string): string {
  const dict: Record<string, string> = {
    investigando: "Investigando",
    identificado: "Identificado",
    monitoreando: "Monitoreando",
    resuelto: "Resuelto",
  };
  return dict[status] ?? status;
}

/** Duración legible en español: "45m", "2h 15m", "3d 4h" */
export function formatDuration(startedAt: string, resolvedAt?: string | null): string {
  const start = new Date(startedAt).getTime();
  const end = resolvedAt ? new Date(resolvedAt).getTime() : Date.now();
  if (!Number.isFinite(start) || end < start) return "—";
  const mins = Math.max(0, Math.round((end - start) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** Parsea el JSON de servicios de un issue: [{name,status}] */
export function parseServices(json?: string | null): { name: string; status: string }[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json) as { name?: unknown; status?: unknown }[];
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((s) => typeof s?.name === "string" && (s.name as string).length > 0)
      .map((s) => ({ name: String(s.name), status: typeof s.status === "string" ? s.status : "degradado" }));
  } catch {
    return [];
  }
}

/** Convierte nombres separados por comas a JSON de servicios [{name,status}] */
export function servicesToJson(input: string): string | null {
  const names = input.split(",").map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) return null;
  return JSON.stringify(names.map((name) => ({ name, status: "degradado" })));
}

// ==================== Campos dinámicos de temas de ayuda (v2) ====================
// Runtime compartido por el formulario del agente y el portal. Soporta los tipos
// del v2 (phone/url/email/multiselect/checkbox/section + visibleIf) y degrada
// con gracia ante datos antiguos (solo text/textarea/select/number/date).

export type DynFieldType =
  | "text" | "textarea" | "number" | "date" | "phone" | "url" | "email"
  | "select" | "multiselect" | "checkbox" | "section";

export interface DynFieldDef {
  key: string;
  label: string;
  type: DynFieldType;
  required?: boolean;
  options?: string[];
  /** Condición de visibilidad (formato canónico del constructor): {field, op, value}.
  *  Compatible con el formato antiguo {key, equals} del portal. */
  visibleIf?: { field: string; op: "es" | "no_es" | "contiene"; value: string } | null;
}

/** Normaliza visibleIf desde cualquiera de los dos formatos históricos */
function normalizeVisibleIf(v: unknown): DynFieldDef["visibleIf"] {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const rec = v as Record<string, unknown>;
  // Formato canónico del constructor/agente: {field, op, value}
  if (typeof rec.field === "string") {
    const op = rec.op === "no_es" || rec.op === "contiene" ? rec.op : "es";
    return { field: rec.field, op, value: typeof rec.value === "string" ? rec.value : "" };
  }
  // Formato antiguo del portal: {key, equals}
  if (typeof rec.key === "string") {
    return { field: rec.key, op: "es", value: typeof rec.equals === "string" ? rec.equals : "" };
  }
  return null;
}

/** Parsea el JSON de formFields de un tema de ayuda a definiciones tipadas */
export function parseDynFields(json?: string | null): DynFieldDef[] {
  if (!json) return [];
  try {
    const arr = JSON.parse(json) as Record<string, unknown>[];
    if (!Array.isArray(arr)) return [];
    const known: DynFieldType[] = ["text", "textarea", "number", "date", "phone", "url", "email", "select", "multiselect", "checkbox", "section"];
    return arr
      .filter((f) => typeof f?.key === "string" && typeof f?.label === "string")
      .map((f) => ({
        key: String(f.key),
        label: String(f.label),
        type: (known as string[]).includes(String(f.type)) ? (f.type as DynFieldType) : "text",
        required: f.required === true,
        options: Array.isArray(f.options) ? f.options.map(String) : [],
        visibleIf: normalizeVisibleIf(f.visibleIf),
      }));
  } catch {
    return [];
  }
}

/** Tipo de <input> HTML para cada tipo de campo */
export function dynInputType(type: DynFieldType): string {
  switch (type) {
    case "number": return "number";
    case "date": return "date";
    case "phone": return "tel";
    case "url": return "url";
    case "email": return "email";
    default: return "text";
  }
}

/** ¿El campo es visible según los valores actuales? (visibleIf) */
export function isDynFieldVisible(field: DynFieldDef, values: Record<string, string>): boolean {
  const cond = field.visibleIf;
  if (!cond) return true;
  const dep = (values[cond.field] ?? "").toString().trim();
  const target = cond.value.trim();
  switch (cond.op) {
    case "no_es": return dep !== target;
    case "contiene": return dep.length > 0 && dep.toLowerCase().includes(target.toLowerCase());
    default: return dep === target;
  }
}

/** Valor de un multiselect como array (se almacena CSV en customFields) */
export function dynMultiValues(value?: string): string[] {
  return (value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** ¿El campo obligatorio tiene valor válido? */
export function isDynFieldValid(field: DynFieldDef, values: Record<string, string>): boolean {
  if (!field.required) return true;
  const v = (values[field.key] ?? "").trim();
  if (field.type === "checkbox") return v === "Sí" || v === "true" || v === "on";
  if (field.type === "multiselect") return v.length > 0;
  return v.length > 0;
}
