/**
 * Nexo TI — chat-service · Generación del cliente Prisma (v3.0 → v4.4.1 dual)
 *
 * Genera los clientes Prisma del mini-servicio desde los esquemas del repo
 * raíz, sin modificarlos:
 *
 *   prisma/schema.prisma         → ./generated/client           (SQLite)
 *   prisma/schema.mariadb.prisma → ./generated/client-mariadb    (MariaDB/MySQL)
 *
 * Prisma 6 no admite la opción CLI `--output` (el destino se declara en el
 * bloque `generator` del esquema), así que se escribe una copia temporal de
 * cada esquema con `output` añadido/reemplazado y se genera desde ahí. Las
 * copias viven en ./prisma/generated.*.schema.prisma y se regeneran en cada
 * ejecución para no divergir nunca de los esquemas raíz.
 *
 * El cliente MariaDB es opcional (v4.4.1): si el esquema dual no existe en la
 * raíz, se omite con aviso y el servicio queda en modo SQLite-only. En tiempo
 * de ejecución lib/db.ts elige el cliente según DATABASE_URL (ver lib/db.ts).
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
process.chdir(SERVICE_DIR); // asegura que .env del mini-servicio alimente env("DATABASE_URL")

// ---------- Cliente SQLite (siempre) ----------------------------------------
const source = readFileSync(ROOT_SCHEMA, "utf8");
if (!source.includes(GENERATOR_BLOCK)) {
  console.error("[chat-service] No se encontró el bloque generator esperado en el esquema raíz");
  process.exit(1);
}
// Añade output al bloque generator (ruta relativa al archivo de esquema temporal)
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
console.log("[chat-service] Cliente Prisma SQLite generado en ./generated/client (desde el esquema raíz)");

// ---------- Cliente MariaDB (v4.4.1, opcional) -------------------------------
if (existsSync(ROOT_SCHEMA_MARIADB)) {
  const mariadbSource = readFileSync(ROOT_SCHEMA_MARIADB, "utf8");
  if (!mariadbSource.includes(GENERATOR_BLOCK)) {
    console.error("[chat-service] Bloque generator no encontrado en prisma/schema.mariadb.prisma");
    process.exit(1);
  }
  // El esquema dual ya declara output (generated/mariadb de la raíz): se
  // reemplaza hacia el cliente local del mini-servicio.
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
  console.log("[chat-service] Cliente Prisma MariaDB generado en ./generated/client-mariadb (dual v4.4.1)");
} else {
  console.log("[chat-service] prisma/schema.mariadb.prisma no existe → cliente MariaDB omitido (modo SQLite-only)");
}
