/**
 * Nexo TI — chat-service · Acceso a datos (v3.0 → v4.4.1 dual)
 *
 * Clientes Prisma generados desde los MISMOS esquemas del repo raíz hacia
 * ./generated/client (SQLite) y ./generated/client-mariadb (MariaDB/MySQL),
 * ambos apuntando a la misma base de datos que la app Next vía DATABASE_URL.
 *
 * Selección de motor en RUNTIME (v4.4.1, mismo criterio que src/lib/db.ts):
 *   - `file:…`                    → cliente SQLite + PRAGMA WAL/busy_timeout
 *   - `mysql://` / `mariadb://`   → cliente MariaDB (PRAGMA omitidos)
 *
 * El cliente MariaDB se resuelve con createRequire para que el compilador
 * nunca intente resolver estáticamente `generated/client-mariadb` (la carpeta
 * puede no existir en builds SQLite-only).
 */
import { PrismaClient } from "../generated/client";
import { createRequire } from "node:module";
import path from "node:path";

type PrismaClientConstructor = new (
  options: { datasources: { db: { url: string } } },
) => PrismaClient;

const url = process.env.DATABASE_URL?.trim() ?? "";

/** true si DATABASE_URL apunta a MariaDB/MySQL (motor dual activo). */
const isMariaDb = /^(mysql|mariadb):\/\//i.test(url);

function createClient(): PrismaClient {
  if (!isMariaDb) {
    return new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
  }
  // Resolución relativa al package.json del mini-servicio → ./generated/client-mariadb
  const nodeRequire = createRequire(path.join(process.cwd(), "package.json"));
  let mod: { PrismaClient: PrismaClientConstructor };
  try {
    mod = nodeRequire("./generated/client-mariadb") as typeof mod;
  } catch {
    throw new Error(
      "[chat-service] DATABASE_URL apunta a MariaDB/MySQL pero el cliente dual no está " +
        "generado (falta generated/client-mariadb). Genera ambos clientes con:\n" +
        "    bun scripts/generate.ts",
    );
  }
  return new mod.PrismaClient({ datasources: { db: { url } } });
}

export const db = createClient();

/**
 * WAL + busy_timeout para la coexistencia multi-proceso Next + chat-service
 * (plan §9.3): transacciones cortas y escrituras serializadas sin
 * "database is locked". Solo aplica a SQLite — en MariaDB/MySQL el motor
 * gestiona la concurrencia y los PRAGMA no existen.
 * Idempotente: se llama una vez al arrancar el servicio.
 */
export async function initDb(): Promise<void> {
  if (isMariaDb) {
    console.log("[chat-service] MariaDB/MySQL activo — PRAGMA WAL/busy_timeout omitidos");
    return;
  }
  // ambas PRAGMA devuelven un resultado → $queryRawUnsafe (execute lo rechaza en SQLite)
  await db.$queryRawUnsafe("PRAGMA journal_mode=WAL;");
  await db.$queryRawUnsafe("PRAGMA busy_timeout=5000;");
}
