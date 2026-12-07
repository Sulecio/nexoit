/**
 * Nexo TI — mcp-server · Generación del cliente Prisma (v5.0, RF-177)
 *
 * Patrón idéntico al chat-service: genera los clientes desde los esquemas
 * del repo raíz (SQLite + MariaDB dual) hacia ./generated/client{,-mariadb},
 * sin modificar los esquemas origen.
 *
 * Uso: bun scripts/generate.ts  (o `bun run generate`)
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { $ } from "bun";

const SERVICE_DIR = path.resolve(import.meta.dir, "..");
const ROOT_SCHEMA = path.resolve(SERVICE_DIR, "..", "..", "prisma", "schema.prisma");
const ROOT_SCHEMA_MARIADB = path.resolve(SERVICE_DIR, "..", "..", "prisma", "schema.mariadb.prisma");
const LOCAL_DIR = path.join(SERVICE_DIR, "prisma");
const LOCAL_SCHEMA = path.join(LOCAL_DIR, "generated.schema.prisma");
const LOCAL_SCHEMA_MARIADB = path.join(LOCAL_DIR, "generated.mariadb.schema.prisma");

const GENERATOR_BLOCK = 'provider = "prisma-client-js"';

mkdirSync(LOCAL_DIR, { recursive: true });
process.chdir(SERVICE_DIR);

// ---------- Cliente SQLite (siempre) ----------------------------------------
const source = readFileSync(ROOT_SCHEMA, "utf8");
if (!source.includes(GENERATOR_BLOCK)) {
  console.error("[mcp-server] No se encontró el bloque generator esperado en el esquema raíz");
  process.exit(1);
}
const patched = source.replace(
  GENERATOR_BLOCK,
  `${GENERATOR_BLOCK}\n  output = "../generated/client"`,
);
writeFileSync(LOCAL_SCHEMA, patched);
try {
  rmSync(path.join(SERVICE_DIR, "generated", "client"), { recursive: true, force: true });
} catch {
  /* no existe: no pasa nada */
}
await $`bunx prisma generate --schema prisma/generated.schema.prisma`.quiet();
console.log("[mcp-server] Cliente Prisma SQLite generado en ./generated/client (desde el esquema raíz)");

// ---------- Cliente MariaDB (opcional) --------------------------------------
if (existsSync(ROOT_SCHEMA_MARIADB)) {
  const mariadbSource = readFileSync(ROOT_SCHEMA_MARIADB, "utf8");
  if (!mariadbSource.includes(GENERATOR_BLOCK)) {
    console.error("[mcp-server] Bloque generator no encontrado en prisma/schema.mariadb.prisma");
    process.exit(1);
  }
  const patchedMariadb = mariadbSource.replace(
    /output\s*=\s*"[^"]*"/,
    'output = "../generated/client-mariadb"',
  );
  writeFileSync(LOCAL_SCHEMA_MARIADB, patchedMariadb);
  try {
    rmSync(path.join(SERVICE_DIR, "generated", "client-mariadb"), { recursive: true, force: true });
  } catch {
    /* no existe: no pasa nada */
  }
  await $`bunx prisma generate --schema prisma/generated.mariadb.schema.prisma`.quiet();
  console.log("[mcp-server] Cliente Prisma MariaDB generado en ./generated/client-mariadb (dual)");
} else {
  console.log("[mcp-server] prisma/schema.mariadb.prisma no existe → cliente MariaDB omitido (SQLite-only)");
}
