// Nexo TI — Helpers de activo ↔ sistema operativo (v4.0, RF-67/68)
// v4.7 (F-001): los activos NO tienen tabla de unión AssetOs ni relación
// `osInstallations` — el histórico vive en el SNAPSHOT JSON del campo
// Asset.osInstalls. Este módulo parsea ese snapshot y lo aplana a `osVersions`
// para que la API de activos exponga un campo plano (id, nombre y familia de
// cada SO) sin consultas extra: todo sale del propio campo del activo.

/** Entrada del snapshot que guarda cada activo en Asset.osInstalls (JSON). */
export interface OsInstallSnapshot {
  familyId: string;
  family: string;
  versionId: string;
  version: string;
}

/**
 * Parsea el JSON de Asset.osInstalls de forma segura; [] si está vacío/corrupto.
 * Solo conserva entradas completas (los cuatro campos como string) — las
 * entradas "solo familia" (versión null, p. ej. ChromeOS sin versiones) no
 * representan una instalación enlazada al catálogo.
 */
export function parseOsSnapshot(raw: string | null | undefined): OsInstallSnapshot[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is OsInstallSnapshot =>
        !!x &&
        typeof x === "object" &&
        typeof (x as Record<string, unknown>).familyId === "string" &&
        typeof (x as Record<string, unknown>).family === "string" &&
        typeof (x as Record<string, unknown>).versionId === "string" &&
        typeof (x as Record<string, unknown>).version === "string"
    );
  } catch {
    return [];
  }
}

/** SO plano que consume el frontend (igual a Asset["osVersions"] de types.ts). */
export interface FlatOsVersion {
  id: string;
  name: string;
  family: { id: string; name: string };
}

/** Mínimo que necesita withOsVersions para aplanar (el resto del asset pasa intacto). */
type WithOsInstalls = { osInstalls: string | null };

/**
 * Convierte el snapshot `osInstalls` (JSON String) en el campo plano
 * `osVersions` ordenado por familia + versión, sin exponer el JSON crudo.
 * El resto de campos del activo pasa intacto.
 * v4.7 (F-001): misma salida que la versión con tabla de unión, ahora leída
 * del snapshot Asset.osInstalls.
 */
export function withOsVersions<T extends WithOsInstalls>(
  asset: T
): Omit<T, "osInstalls"> & { osVersions: FlatOsVersion[] } {
  const { osInstalls, ...rest } = asset;
  return {
    ...rest,
    osVersions: parseOsSnapshot(osInstalls)
      .map((i) => ({
        id: i.versionId,
        name: i.version,
        family: { id: i.familyId, name: i.family },
      }))
      .sort((a, b) => a.family.name.localeCompare(b.family.name) || a.name.localeCompare(b.name)),
  };
}
