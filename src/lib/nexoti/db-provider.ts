/**
 * Nexo TI — Proveedor de base de datos dual (v3.0, RF-62)
 *
 * Determina, a partir de DATABASE_URL, qué motor está activo:
 *  - `file:…`                      → SQLite (desarrollo y demo; runtime por defecto)
 *  - `mysql://…` / `mariadb://…`   → MariaDB/MySQL (producción y staging)
 *
 * Módulo puro de servidor (sin dependencias de Next): lo usan la app
 * (`src/lib/db.ts`, `/api/admin/database`) y el CLI (`scripts/db-manager.ts`),
 * que lo importa con ruta relativa porque corre con Bun fuera de Next.
 */
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { APP_VERSION } from "./version";

export type DatabaseProvider = "sqlite" | "mariadb";

/** Prefijos que activan el cliente MariaDB generado en `generated/mariadb`. */
const MARIADB_PREFIXES = ["mysql://", "mariadb://"] as const;

/** DATABASE_URL sin espacios (null si no está definida o viene vacía). */
export function getDatabaseUrl(): string | null {
  const url = process.env.DATABASE_URL?.trim();
  return url ? url : null;
}

/**
 * Proveedor activo según el esquema de DATABASE_URL.
 * Ante cualquier duda (URL ausente, `file:`, postgres…) se asume SQLite:
 * es el runtime documentado de la SPEC y jamás debe romperse el arranque.
 */
export function getDatabaseProvider(): DatabaseProvider {
  const url = getDatabaseUrl() ?? "";
  return MARIADB_PREFIXES.some((p) => url.startsWith(p)) ? "mariadb" : "sqlite";
}

/** true si DATABASE_URL apunta a MariaDB/MySQL. */
export function isMariaDbConfigured(): boolean {
  return getDatabaseProvider() === "mariadb";
}

/**
 * Enmascara la contraseña de una connection string para UI y logs.
 * `mysql://nexoti:SECRET@localhost:3306/nexoti?x=1` → `mysql://nexoti:***@localhost:3306/nexoti?x=1`
 * Las URLs sin credenciales (p. ej. `file:…`) se devuelven tal cual.
 */
export function maskUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const withCreds = /^(mysql|mariadb|postgres|postgresql):\/\/([^:@/\s]+):([^@/\s]*)@(.+)$/i.exec(url);
  if (withCreds) {
    const [, scheme, user, , rest] = withCreds;
    return `${scheme}://${user}:***@${rest}`;
  }
  return url;
}

/**
 * Resuelve la ruta absoluta del archivo SQLite a partir de una URL `file:`.
 * `file:/abs/path/db.sqlite` → `/abs/path/db.sqlite`;
 * `file:./db/custom.db`      → `<cwd>/db/custom.db`.
 */
export function sqliteFilePath(url: string | null | undefined): string | null {
  if (!url || !url.startsWith("file:")) return null;
  const raw = url.slice("file:".length);
  return path.resolve(process.cwd(), raw);
}

export interface SqliteDetails {
  /** Ruta absoluta del archivo (null si el proveedor activo no es SQLite). */
  file: string | null;
  exists: boolean;
  sizeBytes: number | null;
  /** true si existe el acompañante `-wal` (modo WAL activo). */
  wal: boolean;
}

export interface MariaDbDetails {
  configured: boolean;
  urlMasked: string | null;
}

export interface DatabaseDescription {
  provider: DatabaseProvider;
  /** Versión de la app (fuente única: src/lib/nexoti/version.ts). */
  appVersion: string;
  /** URL sin enmascarar — SOLO uso interno del servidor, jamás se expone por API. */
  url: string | null;
  urlMasked: string | null;
  sqlite: SqliteDetails;
  mariadb: MariaDbDetails;
}

/**
 * Diagnóstico completo del estado de la base de datos (sin abrir conexiones):
 * proveedor activo, versión de la app y detalles del archivo SQLite.
 * No incluye paridad de esquema ni conteos: eso vive en la API/CLI.
 */
export function describeDatabase(): DatabaseDescription {
  const url = getDatabaseUrl();
  const provider = getDatabaseProvider();
  const file = sqliteFilePath(url);

  let sizeBytes: number | null = null;
  let exists = false;
  let wal = false;
  if (file) {
    exists = existsSync(file);
    if (exists) sizeBytes = statSync(file).size;
    wal = existsSync(`${file}-wal`);
  }

  return {
    provider,
    appVersion: APP_VERSION,
    url,
    urlMasked: maskUrl(url),
    sqlite: { file, exists, sizeBytes, wal },
    mariadb: {
      configured: provider === "mariadb",
      urlMasked: provider === "mariadb" ? maskUrl(url) : null,
    },
  };
}
