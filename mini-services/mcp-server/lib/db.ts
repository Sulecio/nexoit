/**
 * Nexo TI — mcp-server · Acceso a datos (v5.0, RF-177)
 *
 * Réplica del patrón chat-service: clientes Prisma generados desde los mismos
 * esquemas del repo raíz (SQLite + MariaDB dual), selección de motor en
 * runtime por DATABASE_URL, WAL + busy_timeout para la coexistencia
 * multi-proceso (Next + chat-service + mcp-server).
 */
import { PrismaClient } from "../generated/client";
import { createRequire } from "node:module";
import path from "node:path";

type PrismaClientConstructor = new (
  options: { datasources: { db: { url: string } } },
) => PrismaClient;

const url = process.env.DATABASE_URL?.trim() ?? "";
const isMariaDb = /^(mysql|mariadb):\/\//i.test(url);

function createClient(): PrismaClient {
  if (!isMariaDb) {
    return new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
  }
  const nodeRequire = createRequire(path.join(process.cwd(), "package.json"));
  let mod: { PrismaClient: PrismaClientConstructor };
  try {
    mod = nodeRequire("./generated/client-mariadb") as typeof mod;
  } catch {
    throw new Error(
      "[mcp-server] DATABASE_URL apunta a MariaDB/MySQL pero el cliente dual no está " +
        "generado (falta generated/client-mariadb). Genera ambos clientes con:\n" +
        "    bun scripts/generate.ts",
    );
  }
  return new mod.PrismaClient({ datasources: { db: { url } } });
}

export const db = createClient();

export async function initDb(): Promise<void> {
  if (isMariaDb) {
    console.log("[mcp-server] MariaDB/MySQL activo — PRAGMA omitidos");
    return;
  }
  await db.$queryRawUnsafe("PRAGMA journal_mode=WAL;");
  await db.$queryRawUnsafe("PRAGMA busy_timeout=5000;");
}
