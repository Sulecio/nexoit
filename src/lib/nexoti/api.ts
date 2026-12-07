// Nexo TI — helpers de API cliente y utilidades compartidas

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Error ${res.status}`);
  }
  return res.json();
}

export const apiGet = <T>(path: string) => api<T>(path);
export const apiPost = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const apiPatch = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
export const apiPut = <T>(path: string, body: unknown) =>
  api<T>(path, { method: "PUT", body: JSON.stringify(body) });
export const apiDelete = <T>(path: string) => api<T>(path, { method: "DELETE" });

// ---- Utilidades de formato ----
export function fmtDate(d?: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("es-MX", {
    day: "2-digit", month: "short", year: "numeric",
  });
}
export function fmtDateTime(d?: string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleString("es-MX", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}
export function fmtMoney(n?: number | null, currency = "GTQ", symbol?: string): string {
  if (n === null || n === undefined) return "—";
  try {
    return new Intl.NumberFormat("es-GT", {
      style: "currency", currency, maximumFractionDigits: 2,
    }).format(n);
  } catch {
    // código de moneda retirado/personalizado: formato de respaldo con símbolo
    const v = n.toLocaleString("es-GT", { maximumFractionDigits: 2 });
    return symbol ? `${symbol} ${v}` : `${v} ${currency}`;
  }
}
export function daysUntil(d?: string | null): number | null {
  if (!d) return null;
  const diff = new Date(d).getTime() - Date.now();
  return Math.ceil(diff / 86400000);
}
export function initials(name?: string | null): string {
  if (!name) return "?";
  return name.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}
export function parseSpecs(json?: string | null): Record<string, string> | null {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

// ---- Exportación CSV ----

/**
 * Escapa UNA celda de CSV (RFC 4180): comillas, comas, saltos y punto y coma
 * envuelven el valor entre comillas dobles (con "" interno escapado).
 * v5.1.5 (RF-213): extraído de exportCsv y exportado para pruebas de
 * propiedades (props/utilidades.test.ts — round-trip del formato).
 */
export function csvEscaparCelda(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const csv = [headers, ...rows].map((r) => r.map(csvEscaparCelda).join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
