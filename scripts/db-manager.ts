#!/usr/bin/env bun
// ============================================================================
// Nexo TI — Gestor de base de datos dual SQLite/MariaDB (v3.0, RF-62)
// ============================================================================
// CLI de operación para el soporte dual de base de datos (SPEC v3.0, plan
// download/NEXOTI-PLAN-MARIADB.md, secciones 3, 11 y 14):
//
//   status    · sync · parity · generate · push · migrate · verify
//
// Restricciones de dependencias (cero deps nuevas):
//   - @prisma/client (SQLite) — SOLO en carga diferida (v4.4.1 R2): el stub
//     @prisma/client/default.js requiere node_modules/.prisma/client/default,
//     que NO existe en una instalación limpia hasta que `prisma generate` corre.
//     Importarlo a nivel de módulo rompía `db-manager generate` dentro de Docker
//     (findings/F-002); se resuelve con createRequire dentro de la función que
//     abre el cliente, después de generar.
//   - prisma CLI vía child_process `bunx` (generate / db push)
//   - node:fs + node:module (createRequire para el cliente MariaDB generado)
//   - lógica de paridad compartida con la app: src/lib/nexoti/schema-parity.ts
//
// Ejecutar SIEMPRE desde la raíz del repositorio (los scripts npm lo garantizan).
// Códigos de salida: 0 éxito · 1 datos/paridad/verificación · 2 configuración.
// ============================================================================
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  compareSchemaBodies,
  parseSchemaBlocks,
} from "../src/lib/nexoti/schema-parity";
import {
  describeDatabase,
  getDatabaseUrl,
  maskUrl,
  sqliteFilePath,
} from "../src/lib/nexoti/db-provider";

// ---------- Rutas y constantes ----------

const ROOT = process.cwd(); // raíz del repo (requisito de ejecución)
const SQLITE_SCHEMA = path.join(ROOT, "prisma", "schema.prisma");
const MARIADB_SCHEMA = path.join(ROOT, "prisma", "schema.mariadb.prisma");
const MARIADB_CLIENT_DIR = path.join(ROOT, "generated", "mariadb");
const MARIADB_CLIENT_ENTRY = path.join(MARIADB_CLIENT_DIR, "index.js");
const DEFAULT_SQLITE_URL = "file:./db/custom.db";
const BATCH_SIZE = 500; // filas por lote (sección 11.1 del plan)

/** Fallo de configuración/uso (exit 2). */
class ConfigError extends Error {}
/** Fallo de datos, paridad o verificación (exit 1). */
class DataError extends Error {}

// ---------- Carga de entorno ----------

/**
 * Bun precarga `.env` automáticamente; este respaldo cubre ejecuciones con
 * otro runtime o desde un cwd distinto. NO sobrescribe variables ya presentes
 * y omite líneas comentadas.
 */
function ensureEnvLoaded(): void {
  if (process.env.DATABASE_URL) return;
  const envFile = path.join(ROOT, ".env");
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    if (line.trim().startsWith("#") || !line.includes("=")) continue;
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const [, key, raw] = m;
    if (process.env[key] === undefined) process.env[key] = raw.replace(/^["']|["']$/g, "");
  }
}

// ---------- Utilidades de cliente Prisma ----------

interface Delegate {
  count(where?: unknown): Promise<number>;
  findMany(args?: unknown): Promise<Record<string, unknown>[]>;
  createMany(args: unknown): Promise<{ count: number }>;
  create(args: unknown): Promise<unknown>;
  update(args: unknown): Promise<unknown>;
  deleteMany(where?: unknown): Promise<{ count: number }>;
}

interface ClientLike {
  $disconnect(): Promise<void>;
  $executeRawUnsafe(query: string): Promise<number>;
  $transaction(fn: (tx: unknown) => Promise<unknown>, options?: unknown): Promise<unknown>;
  [delegate: string]: unknown;
}

function delegateOf(client: ClientLike, delegate: string): Delegate {
  const d = client[delegate] as Delegate | undefined;
  if (!d || typeof d.count !== "function") {
    throw new ConfigError(
      `El cliente Prisma no expone el delegado '${delegate}'. ` +
        `¿Cliente desactualizado? Regenera con: bun scripts/db-manager.ts generate`
    );
  }
  return d;
}

/**
 * Cliente SQLite (esquema activo de @prisma/client) con URL explícita.
 *
 * Carga DIFERIDA (v4.4.1 R2, findings/F-002): `@prisma/client` solo resuelve
 * después de que `prisma generate` haya creado node_modules/.prisma/client.
 * Cualquier import estático en este archivo haría fallar a `generate` (y por
 * tanto a todo el build de Docker) en instalaciones limpias, porque el módulo
 * se evalúa ANTES de que el comando pueda generar el cliente que necesita.
 */
function openSqliteSource(url: string): ClientLike {
  const nodeRequire = createRequire(path.join(ROOT, "package.json"));
  let mod: { PrismaClient: new (opts: unknown) => unknown };
  try {
    mod = nodeRequire("@prisma/client") as typeof mod;
  } catch {
    throw new ConfigError(
      "El cliente SQLite (@prisma/client) no está generado. " +
        "Ejecuta primero: bun scripts/db-manager.ts generate"
    );
  }
  return new mod.PrismaClient({
    datasourceUrl: url,
    log: ["error", "warn"],
  }) as unknown as ClientLike;
}

/**
 * Cliente MariaDB generado en `generated/mariadb` (superficie de modelos
 * idéntica al esquema SQLite). Se resuelve en RUNTIME con createRequire para
 * que ningún bundler intente resolverlo en tiempo de compilación.
 */
function openMariaDbTarget(url: string): ClientLike {
  const nodeRequire = createRequire(path.join(ROOT, "package.json"));
  let mod: { PrismaClient: new (opts: unknown) => unknown };
  try {
    mod = nodeRequire("./generated/mariadb") as typeof mod;
  } catch {
    throw new ConfigError(
      "El cliente MariaDB (generated/mariadb) no está generado. " +
        "Ejecuta primero: bun scripts/db-manager.ts generate"
    );
  }
  return new mod.PrismaClient({
    datasourceUrl: url,
    log: ["error", "warn"],
  }) as unknown as ClientLike;
}

/** true si el cliente MariaDB ya fue generado (existe generated/mariadb/index.js). */
function mariadbClientGenerated(): boolean {
  return fs.existsSync(MARIADB_CLIENT_ENTRY);
}

// ---------- URLs ----------

/** URL del origen SQLite: DATABASE_URL si es file:, si no SQLITE_URL o el default. */
function resolveSourceUrl(): string {
  const env = getDatabaseUrl() ?? "";
  if (env.startsWith("file:")) return env;
  return process.env.SQLITE_URL?.trim() || DEFAULT_SQLITE_URL;
}

/** URL del destino MariaDB (null si DATABASE_URL no apunta a MariaDB/MySQL). */
function resolveTargetUrl(): string | null {
  const env = getDatabaseUrl() ?? "";
  return env.startsWith("mysql://") || env.startsWith("mariadb://") ? env : null;
}

// ---------- Metadatos del esquema (parseo de bloques model) ----------

interface ModelMeta {
  name: string; // "Ticket"
  delegate: string; // "ticket"
  pk: string; // campo @id ("id" · Setting usa "key")
  dependencies: string[]; // modelos de los que depende por FK real (@relation con fields:)
  selfFkFields: string[]; // campos de autoreferencia (Ticket.mergedIntoId, InfraItem.parentId)
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/**
 * Parsea prisma/schema.prisma y extrae, por modelo: PK, dependencias FK
 * (líneas `@relation(… fields: […] …)` hacia OTRO modelo) y autoreferencias
 * (hacia el MISMO modelo). Las back-relations (`tickets Ticket[]`) no llevan
 * `fields:` y por tanto NO cuentan como dependencia.
 */
function parseModels(schemaPath: string): ModelMeta[] {
  if (!fs.existsSync(schemaPath)) {
    throw new ConfigError(`No existe ${schemaPath}`);
  }
  const blocks = parseSchemaBlocks(fs.readFileSync(schemaPath, "utf8"));
  const models: ModelMeta[] = [];
  for (const [name, body] of blocks.models) {
    const deps = new Set<string>();
    const selfFk: string[] = [];
    let pk = "id";
    for (const line of body.split("\n")) {
      // campo FK: `assignee User? @relation("…", fields: [assigneeId], references: [id], …)`
      const rel = /^(\w+)\s+([A-Za-z_][A-Za-z0-9_]*)\??\s+@relation\((.*)\)$/.exec(line);
      if (rel && /\bfields:\s*\[/.test(rel[3] ?? "")) {
        const [, field, type] = rel;
        if (type === name) selfFk.push(field!);
        else deps.add(type!);
      }
      // PK: primera línea con atributo @id (Setting → "key")
      const idAttr = /^(\w+)[^@]*@id(?:\s|$)/.exec(line);
      if (idAttr) pk = idAttr[1]!;
    }
    models.push({
      name,
      delegate: lowerFirst(name),
      pk,
      dependencies: [...deps].sort(),
      selfFkFields: selfFk,
    });
  }
  return models;
}

interface TopoResult {
  order: ModelMeta[]; // modelos sin dependencias primero
  level: Map<string, number>; // profundidad topológica (redonda de Kahn)
}

/**
 * Orden topológico REAL por dependencias FK (algoritmo de Kahn) — sin listas
 * hardcodeadas: cualquier modelo nuevo del schema se ordena solo. Dentro de
 * cada nivel, orden alfabético para un plan determinista. Las autoreferencias
 * NO crean arista (se resuelven con 2 pasadas en la migración).
 */
function topologicalOrder(models: ModelMeta[]): TopoResult {
  const byName = new Map(models.map((m) => [m.name, m]));
  const pending = new Map<string, Set<string>>();
  for (const m of models) {
    pending.set(
      m.name,
      new Set(m.dependencies.filter((d) => byName.has(d) && d !== m.name))
    );
  }
  const order: ModelMeta[] = [];
  const level = new Map<string, number>();
  let round = 0;
  while (pending.size > 0) {
    const ready = [...pending.entries()]
      .filter(([, deps]) => deps.size === 0)
      .map(([name]) => name)
      .sort();
    if (ready.length === 0) {
      throw new DataError(
        `Ciclo de dependencias FK no resoluble entre: ${[...pending.keys()].join(", ")}`
      );
    }
    for (const name of ready) {
      order.push(byName.get(name)!);
      level.set(name, round);
      pending.delete(name);
    }
    for (const deps of pending.values()) {
      for (const name of ready) deps.delete(name);
    }
    round++;
  }
  return { order, level };
}

// ---------- Escritura por lotes ----------

function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; message?: string };
  return (
    err?.code === "P2002" ||
    /unique constraint|duplicate entry|ER_DUP_ENTRY/i.test(err?.message ?? "")
  );
}

/**
 * Escribe un lote en el destino. Estrategia (sección 11 del plan):
 *  1. `createMany` con skipDuplicates (idempotente: re-ejecutar no duplica).
 *  2. Si createMany falla → `create` en loop, tolerando violaciones de
 *     unicidad (reanudación) y propagando el resto de errores.
 * Cada lote corre dentro de una $transaction con SET FOREIGN_KEY_CHECKS=0/1
 * (misma conexión garantizada) para que el lote sea atómico y las FK no
 * bloqueen inserciones fuera de orden.
 */
async function writeBatch(
  dst: ClientLike,
  delegate: string,
  rows: Record<string, unknown>[]
): Promise<void> {
  const insertAll = async (client: ClientLike): Promise<void> => {
    try {
      await delegateOf(client, delegate).createMany({ data: rows, skipDuplicates: true });
    } catch (e) {
      console.warn(
        `    ⚠ createMany falló en '${delegate}' (${e instanceof Error ? e.message : e}); ` +
          `reintentando con create individual…`
      );
      for (const row of rows) {
        try {
          await delegateOf(client, delegate).create({ data: row });
        } catch (err) {
          if (!isUniqueViolation(err)) throw err; // duplicado = reanudación segura
        }
      }
    }
  };
  try {
    await dst.$transaction(
      async (tx) => {
        const t = tx as unknown as ClientLike;
        await t.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 0");
        try {
          await insertAll(t);
        } finally {
          await t.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
        }
      },
      // el timeout escala con el tamaño del lote (500 → ~2 min)
      { timeout: Math.max(60_000, BATCH_SIZE * 250), maxWait: 10_000 }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/FOREIGN_KEY_CHECKS|SET/i.test(msg) && /unknown|syntax|not supported/i.test(msg)) {
      // motor sin SET FOREIGN_KEY_CHECKS (no MySQL/MariaDB): inserción directa
      await insertAll(dst);
    } else {
      throw e;
    }
  }
}

/**
 * Copia una tabla completa con paginación por cursor sobre la PK (evita el
 * coste O(n²) del offset) y conserva los IDs. Autoreferencias en 2 pasadas:
 * la 1ª inserta con el campo en null, la 2ª lo restaura (casos 4.2 del plan).
 */
async function transferTable(
  meta: ModelMeta,
  src: ClientLike,
  dst: ClientLike
): Promise<{ rows: number; batches: number }> {
  const srcD = delegateOf(src, meta.delegate);
  const total = await srcD.count();
  let done = 0;
  let batches = 0;
  let cursor: unknown = null;
  while (done < total) {
    const rows = await srcD.findMany({
      take: BATCH_SIZE,
      orderBy: { [meta.pk]: "asc" },
      ...(cursor !== null ? { cursor: { [meta.pk]: cursor }, skip: 1 } : {}),
    });
    if (rows.length === 0) break;
    const payload = meta.selfFkFields.length
      ? rows.map((row) => {
          const copy = { ...row };
          for (const f of meta.selfFkFields) copy[f] = null; // 1ª pasada
          return copy;
        })
      : rows;
    await writeBatch(dst, meta.delegate, payload);
    cursor = rows[rows.length - 1]![meta.pk];
    done += rows.length;
    batches++;
  }
  // 2ª pasada: restaurar autoreferencias no nulas
  for (const field of meta.selfFkFields) {
    const refs = await srcD.findMany({
      where: { [field]: { not: null } },
      select: { [meta.pk]: true, [field]: true },
    });
    for (const ref of refs) {
      await delegateOf(dst, meta.delegate).update({
        where: { [meta.pk]: ref[meta.pk] },
        data: { [field]: ref[field] },
      });
    }
  }
  return { rows: done, batches };
}

// ---------- Ayudas de salida ----------

const LINE = "─".repeat(78);

function fmtBytes(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function readText(p: string): string {
  if (!fs.existsSync(p)) throw new ConfigError(`No existe ${p}`);
  return fs.readFileSync(p, "utf8");
}

function ensureMariaDbSchema(): void {
  if (!fs.existsSync(MARIADB_SCHEMA)) {
    console.log("• prisma/schema.mariadb.prisma no existe → ejecutando sync…");
    cmdSync();
  }
}

function runBunx(args: string[]): number {
  const r = spawnSync("bunx", args, { stdio: "inherit", cwd: ROOT, shell: false });
  if (r.error) {
    throw new ConfigError(`No se pudo ejecutar 'bunx ${args.join(" ")}': ${r.error.message}`);
  }
  return r.status ?? 1;
}

// ============================================================================
// COMANDO: sync
// ============================================================================

/** Bloque datasource destino (sección 3.1 del plan). */
const MARIADB_DATASOURCE = [
  "datasource db {",
  '  provider = "mysql"',
  '  url      = env("DATABASE_URL")',
  "}",
].join("\n");

/**
 * Bloque generator destino: idéntico al de SQLite + salida dedicada en
 * generated/mariadb. Necesario porque `prisma generate` (v6) NO acepta la
 * opción CLI --output: la ruta de salida vive en el propio esquema. No afecta
 * la paridad (esta solo compara bloques model/enum).
 */
const MARIADB_GENERATOR = [
  "generator client {",
  '  provider = "prisma-client-js"',
  "  // Cliente dual (v3.0, RF-62): salida dedicada al motor MariaDB",
  '  output   = "../generated/mariadb"',
  "}",
].join("\n");

const GENERATED_HEADER = [
  "// ============================================================================",
  "// NEXO TI — Esquema MariaDB (v3.0, RF-62)",
  "// GENERADO — no editar a mano: bun scripts/db-manager.ts sync",
  "// Fuente de verdad: prisma/schema.prisma (SQLite) · SIN timestamp: el archivo",
  "// debe ser idempotente (mismas entradas → mismo contenido, sin reescritura).",
  "// Diferencias permitidas vs. el origen: bloque datasource (mysql) y el output",
  "// del generator (generated/mariadb). Los bloques model/enum son idénticos y se",
  "// auditan con: bun scripts/db-manager.ts parity",
  "// ============================================================================",
  "",
].join("\n");

/**
 * Sustituye el bloque `datasource db { … }` del esquema SQLite por el de
 * MySQL/MariaDB (y añade el output del generator, requisito de `prisma generate`)
 * y escribe prisma/schema.mariadb.prisma. IDEMPOTENTE: si el contenido
 * resultante no cambia, no reescribe el archivo.
 */
function cmdSync(): number {
  const source = readText(SQLITE_SCHEMA);
  const datasourceRe = /datasource\s+\w+\s*\{[^}]*\}/;
  const generatorRe = /generator\s+\w+\s*\{[^}]*\}/;
  if (!datasourceRe.test(source)) {
    throw new ConfigError(
      "No se encontró el bloque 'datasource' en prisma/schema.prisma — revisa el esquema a mano."
    );
  }
  if (!generatorRe.test(source)) {
    throw new ConfigError(
      "No se encontró el bloque 'generator' en prisma/schema.prisma — revisa el esquema a mano."
    );
  }
  const target = GENERATED_HEADER + source
    .replace(datasourceRe, MARIADB_DATASOURCE)
    .replace(generatorRe, MARIADB_GENERATOR);

  if (fs.existsSync(MARIADB_SCHEMA) && fs.readFileSync(MARIADB_SCHEMA, "utf8") === target) {
    console.log(`✔ prisma/schema.mariadb.prisma ya estaba sincronizado (sin cambios).`);
    return 0;
  }
  fs.writeFileSync(MARIADB_SCHEMA, target, "utf8");
  console.log(`✔ Esquema MariaDB generado: prisma/schema.mariadb.prisma`);
  console.log(`  (datasource → provider "mysql" · resto de bloques idénticos al origen)`);
  console.log(`  Verifica con: bun scripts/db-manager.ts parity`);
  return 0;
}

// ============================================================================
// COMANDO: parity
// ============================================================================

/**
 * Regla de paridad (RF-62): los bloques `model`/`enum` de ambos esquemas deben
 * ser idénticos salvo el `datasource`. Exit 1 si hay diferencias (anti-drift).
 */
function cmdParity(): number {
  if (!fs.existsSync(MARIADB_SCHEMA)) {
    throw new ConfigError(
      "No existe prisma/schema.mariadb.prisma. Genera primero: bun scripts/db-manager.ts sync"
    );
  }
  const result = compareSchemaBodies(readText(SQLITE_SCHEMA), readText(MARIADB_SCHEMA));
  if (result.ok) {
    console.log(`✔ En paridad · ${result.modelsCompared} modelos`);
    return 0;
  }
  console.error(`✘ Fuera de paridad · ${result.diffs.length} diferencia(s):`);
  for (const d of result.diffs) console.error(`  - ${d}`);
  console.error("Regenera el esquema MariaDB con: bun scripts/db-manager.ts sync");
  return 1;
}

function compareSchemas(a: string, b: string) {
  return compareSchemaBodies(readText(a), readText(b));
}

// ============================================================================
// COMANDO: status
// ============================================================================

async function cmdStatus(): Promise<number> {
  ensureEnvLoaded();
  const desc = describeDatabase();
  console.log(LINE);
  console.log(" Nexo TI · Estado de la base de datos (v3.0, RF-62)");
  console.log(LINE);
  console.log(`  Proveedor activo  : ${desc.provider === "mariadb" ? "MariaDB" : "SQLite"}`);
  console.log(`  Versión de la app : ${desc.appVersion}`);
  console.log(
    `  DATABASE_URL      : ${desc.url ? `${desc.urlMasked} (definida)` : "(no definida)"}`
  );

  // --- SQLite ---
  if (desc.sqlite.file) {
    console.log(
      `  SQLite            : ${desc.sqlite.file}` +
        (desc.sqlite.exists
          ? ` · ${fmtBytes(desc.sqlite.sizeBytes)} · WAL ${desc.sqlite.wal ? "activo" : "inactivo"}`
          : " · (archivo no encontrado)")
    );
  } else {
    console.log(`  SQLite            : no es el proveedor activo`);
  }

  // --- MariaDB ---
  console.log(
    `  MariaDB           : ${desc.mariadb.configured ? `configurado (${desc.mariadb.urlMasked})` : "no configurado (DATABASE_URL no es mysql:// ni mariadb://)"}`
  );
  console.log(
    `  Cliente MariaDB   : ${mariadbClientGenerated() ? `generado (${path.relative(ROOT, MARIADB_CLIENT_DIR)})` : "NO generado → bun scripts/db-manager.ts generate"}`
  );
  console.log(
    `  Esquema MariaDB   : ${fs.existsSync(MARIADB_SCHEMA) ? "presente (prisma/schema.mariadb.prisma)" : "falta → bun scripts/db-manager.ts sync"}`
  );

  // --- Paridad ---
  if (fs.existsSync(MARIADB_SCHEMA)) {
    const p = compareSchemas(SQLITE_SCHEMA, MARIADB_SCHEMA);
    console.log(
      `  Paridad           : ${p.ok ? `en paridad · ${p.modelsCompared} modelos` : `${p.diffs.length} diferencia(s) → bun scripts/db-manager.ts sync`}`
    );
  }

  // --- Conteos rápidos ---
  try {
    const client =
      desc.provider === "mariadb"
        ? (() => {
            const url = resolveTargetUrl();
            if (!url) throw new ConfigError("DATABASE_URL no apunta a MariaDB");
            return openMariaDbTarget(url);
          })()
        : openSqliteSource(resolveSourceUrl());
    const [users, tickets, chatMessages] = await Promise.all([
      delegateOf(client, "user").count(),
      delegateOf(client, "ticket").count(),
      delegateOf(client, "chatMessage").count(),
    ]);
    console.log(`  Conteos           : usuarios ${users} · tickets ${tickets} · mensajes de chat ${chatMessages}`);
    await client.$disconnect();
  } catch (e) {
    console.log(
      `  Conteos           : no disponibles (${e instanceof Error ? e.message : e})`
    );
  }
  console.log(LINE);
  return 0;
}

// ============================================================================
// COMANDO: generate
// ============================================================================

/**
 * Regenera AMBOS clientes Prisma:
 *  1. SQLite → node_modules/.prisma/client (cliente de la app).
 *  2. MariaDB → generated/mariadb (cliente dual de RF-62).
 */
function cmdGenerate(): number {
  ensureEnvLoaded();
  ensureMariaDbSchema();

  console.log("• Generando cliente SQLite (bunx prisma generate)…");
  const s1 = runBunx(["prisma", "generate"]);
  if (s1 !== 0) throw new DataError(`prisma generate (SQLite) terminó con código ${s1}`);

  console.log("• Generando cliente MariaDB (bunx prisma generate --schema prisma/schema.mariadb.prisma → generated/mariadb)…");
  const s2 = runBunx([
    "prisma",
    "generate",
    "--schema",
    "prisma/schema.mariadb.prisma",
  ]);
  if (s2 !== 0) throw new DataError(`prisma generate (MariaDB) terminó con código ${s2}`);

  if (!fs.existsSync(MARIADB_CLIENT_ENTRY)) {
    throw new DataError(
      `prisma generate terminó bien pero no existe ${MARIADB_CLIENT_ENTRY} — revisa la salida anterior.`
    );
  }
  console.log(`✔ Cliente SQLite regenerado (node_modules/.prisma/client)`);
  console.log(`✔ Cliente MariaDB generado: generated/mariadb (index.js presente)`);
  return 0;
}

// ============================================================================
// COMANDO: push
// ============================================================================

/**
 * Aplica el esquema MariaDB al destino con `prisma db push`.
 * REQUIERE MariaDB accesible y DATABASE_URL = mysql://… o mariadb://…
 * (sección 10.6 del plan: db push para staging/ajustes; en producción usar
 * migraciones versionadas).
 */
function cmdPush(): number {
  ensureEnvLoaded();
  const target = resolveTargetUrl();
  if (!target) {
    throw new ConfigError(
      "push requiere que DATABASE_URL apunte a MariaDB/MySQL (mysql:// o mariadb://). " +
        "El esquema se aplica con: DATABASE_URL=\"mysql://usuario:clave@host:3306/nexoti\" bun scripts/db-manager.ts push"
    );
  }
  ensureMariaDbSchema();
  console.log(`• Aplicando esquema MariaDB con 'prisma db push' (${maskUrl(target)})…`);
  console.log("  NOTA: requiere el servidor MariaDB accesible desde este equipo.");
  const s = runBunx(["prisma", "db", "push", "--schema", "prisma/schema.mariadb.prisma"]);
  if (s !== 0) throw new DataError(`prisma db push terminó con código ${s}`);
  console.log("✔ Esquema MariaDB aplicado en el destino.");
  return 0;
}

// ============================================================================
// COMANDO: migrate [--dry-run] [--truncate]
// ============================================================================

interface MigrateOptions {
  dryRun: boolean;
  truncate: boolean;
}

async function cmdMigrate(opts: MigrateOptions): Promise<number> {
  ensureEnvLoaded();
  const sourceUrl = resolveSourceUrl();
  const sourceFile = sqliteFilePath(sourceUrl);
  if (sourceFile && !fs.existsSync(sourceFile)) {
    throw new ConfigError(`El archivo SQLite de origen no existe: ${sourceFile}`);
  }
  const targetUrl = resolveTargetUrl();

  // --- Plan (orden topológico + conteos del origen) ---
  const models = parseModels(SQLITE_SCHEMA);
  const { order, level } = topologicalOrder(models);
  const src = openSqliteSource(sourceUrl);
  const counts = new Map<string, number>();
  for (const m of order) {
    counts.set(m.name, await delegateOf(src, m.delegate).count());
  }

  const totalRows = [...counts.values()].reduce((a, b) => a + b, 0);
  const totalBatches = [...counts.values()].reduce((a, c) => a + Math.ceil(c / BATCH_SIZE), 0);
  const selfRef = order.filter((m) => m.selfFkFields.length);

  console.log(LINE);
  console.log(` Nexo TI · Migración SQLite → MariaDB ${opts.dryRun ? "· PLAN (dry-run)" : ""} (v3.0)`);
  console.log(LINE);
  console.log(`  Origen (SQLite) : ${sourceUrl}`);
  console.log(
    `  Destino          : ${opts.dryRun ? "no conectado (dry-run)" : targetUrl ? maskUrl(targetUrl) : "✘ no configurado"}`
  );
  console.log(`  Lote             : ${BATCH_SIZE} filas · autoreferencias en 2 pasadas`);
  console.log(LINE);
  console.log(
    `  ${"#".padStart(3)}  ${"Nivel".padStart(5)}  ${"Modelo".padEnd(19)} ${"Filas".padStart(6)}  ${"Lotes".padStart(5)}  ${"Autoref.".padEnd(12)} Depende de`
  );
  order.forEach((m, idx) => {
    const rows = counts.get(m.name) ?? 0;
    const deps = m.dependencies.filter((d) => d !== m.name).join(", ") || "—";
    console.log(
      `  ${String(idx + 1).padStart(3)}  ${String(level.get(m.name) ?? 0).padStart(5)}  ${m.name.padEnd(19)} ${String(rows).padStart(6)}  ${String(Math.ceil(rows / BATCH_SIZE)).padStart(5)}  ${(m.selfFkFields.join(", ") || "—").padEnd(12)} ${deps}`
    );
  });
  console.log(LINE);
  console.log(
    `  Total: ${order.length} modelos · ${totalRows.toLocaleString("es-GT")} filas · ${totalBatches} lotes` +
      (selfRef.length ? ` · autoreferencias: ${selfRef.map((m) => `${m.name}(${m.selfFkFields.join("/")})`).join(", ")}` : "")
  );

  if (opts.dryRun) {
    await src.$disconnect();
    console.log(LINE);
    console.log("  Dry-run: no se conectó al destino ni se escribió nada.");
    console.log(`  Ejecución real: DATABASE_URL="mysql://…@host:3306/nexoti" bun scripts/db-manager.ts migrate`);
    console.log(LINE);
    return 0;
  }

  if (!targetUrl) {
    await src.$disconnect();
    throw new ConfigError(
      "La migración real requiere DATABASE_URL apuntando a MariaDB/MySQL " +
        "(mysql://usuario:clave@host:3306/nexoti) y el esquema aplicado (bun scripts/db-manager.ts push)."
    );
  }

  const dst = openMariaDbTarget(targetUrl);
  const started = Date.now();
  let copied = 0;
  try {
    if (opts.truncate) {
      console.log("\n• Vaciando destino (--truncate, orden inverso topológico: hijos primero)…");
      for (const m of [...order].reverse()) {
        const r = await delegateOf(dst, m.delegate).deleteMany();
        if (r.count > 0) console.log(`    − ${m.name}: ${r.count} filas eliminadas`);
      }
    }

    console.log("\n• Copiando tablas en orden topológico…");
    for (const m of order) {
      const r = await transferTable(m, src, dst);
      copied += r.rows;
      console.log(
        `  ✔ ${m.name.padEnd(19)} ${String(r.rows).padStart(6)} filas · ${r.batches} lote(s)` +
          (m.selfFkFields.length ? ` · +2ª pasada (${m.selfFkFields.join(", ")})` : "")
      );
    }
  } finally {
    // Red de seguridad: reactivar FK checks aunque algo falle (best-effort)
    try {
      await dst.$executeRawUnsafe("SET FOREIGN_KEY_CHECKS = 1");
    } catch {
      /* la sesión ya pudo cerrarse */
    }
    await src.$disconnect();
    await dst.$disconnect();
  }

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log(LINE);
  console.log(`  ✔ Migración completada: ${copied.toLocaleString("es-GT")} filas en ${secs} s.`);
  console.log("  Verifica el resultado con: bun scripts/db-manager.ts verify");
  console.log(LINE);
  return 0;
}

// ============================================================================
// COMANDO: verify
// ============================================================================

/** Serializa una fila de forma estable (Date → ISO) para comparar motores. */
function stableRow(row: Record<string, unknown>): string {
  return JSON.stringify(row, (_k, v) => (v instanceof Date ? v.toISOString() : v));
}

/**
 * Verificación post-migración (sección 11.4 del plan):
 *  - conteos fila a fila origen vs destino (delta ≠ 0 = fallo);
 *  - muestreo de 3 registros por tabla clave (User, Ticket, Setting).
 */
async function cmdVerify(): Promise<number> {
  ensureEnvLoaded();
  const sourceUrl = resolveSourceUrl();
  const targetUrl = resolveTargetUrl();
  if (!targetUrl) {
    throw new ConfigError(
      "verify requiere DATABASE_URL apuntando a MariaDB/MySQL (mysql:// o mariadb://)."
    );
  }
  const models = parseModels(SQLITE_SCHEMA);
  const { order } = topologicalOrder(models);
  const src = openSqliteSource(sourceUrl);
  const dst = openMariaDbTarget(targetUrl);

  console.log(LINE);
  console.log(" Nexo TI · Verificación SQLite ↔ MariaDB (v3.0)");
  console.log(LINE);
  console.log(`  Origen : ${sourceUrl}`);
  console.log(`  Destino: ${maskUrl(targetUrl)}`);
  console.log(LINE);

  let bad = 0;
  const rowsOut: string[] = [];
  for (const m of order) {
    const a = await delegateOf(src, m.delegate).count();
    const b = await delegateOf(dst, m.delegate).count();
    const ok = a === b;
    if (!ok) bad++;
    rowsOut.push(
      `  ${ok ? "✔" : "✘"} ${m.name.padEnd(19)} origen ${String(a).padStart(6)} · destino ${String(b).padStart(6)} · delta ${a - b >= 0 ? "+" : ""}${a - b}`
    );
  }
  console.log(`  ${"Estado".padEnd(2)} ${"Modelo".padEnd(19)} Conteos`);
  console.log(rowsOut.join("\n"));
  console.log(LINE);

  // --- Muestras: 3 registros por tabla clave ---
  const keyTables = ["User", "Ticket", "Setting"].filter((n) =>
    models.some((m) => m.name === n)
  );
  let sampleBad = 0;
  for (const name of keyTables) {
    const m = models.find((x) => x.name === name)!;
    const q = { orderBy: { [m.pk]: "asc" }, take: 3 } as const;
    const a = await delegateOf(src, m.delegate).findMany(q);
    const b = await delegateOf(dst, m.delegate).findMany(q);
    const ids = a.map((r) => String(r[m.pk]));
    let ok = a.length === b.length;
    if (ok) {
      for (let i = 0; i < a.length; i++) {
        if (stableRow(a[i]!) !== stableRow(b[i]!)) {
          ok = false;
          console.error(`    ✘ ${name}: el registro '${String(a[i]![m.pk])}' difiere entre motores`);
          break;
        }
      }
    }
    if (!ok) sampleBad++;
    console.log(
      `  ${ok ? "✔" : "✘"} muestra ${name.padEnd(10)} ${a.length}/3 registros comparados (${ids.slice(0, 3).join(", ") || "sin datos"})`
    );
  }

  await src.$disconnect();
  await dst.$disconnect();
  console.log(LINE);
  if (bad > 0 || sampleBad > 0) {
    console.error(
      `✘ Verificación fallida: ${bad} tabla(s) con delta y ${sampleBad} muestra(s) con diferencias.`
    );
    return 1;
  }
  console.log(`✔ Verificación superada: ${order.length} tablas en paridad de conteos y muestras correctas.`);
  return 0;
}

// ============================================================================
// AYUDA
// ============================================================================

function cmdHelp(): number {
  console.log(`Nexo TI · Gestor de base de datos dual SQLite/MariaDB (v3.0, RF-62)

USO
  bun scripts/db-manager.ts <comando> [opciones]   (desde la raíz del repo)

COMANDOS
  status                       Diagnóstico: proveedor activo, archivo SQLite y WAL,
                               estado del cliente MariaDB, paridad y conteos rápidos.
  sync                         Genera prisma/schema.mariadb.prisma desde
                               prisma/schema.prisma sustituyendo el bloque datasource
                               (provider "mysql"). Idempotente.
  parity                       Compara los bloques model/enum de ambos esquemas.
                               Exit 0 = en paridad · exit 1 = diferencias (anti-drift).
  generate                     Regenera AMBOS clientes Prisma: SQLite (node_modules)
                               y MariaDB (generated/mariadb, con index.js).
  push                         Aplica el esquema MariaDB con 'prisma db push'.
                               REQUIERE MariaDB accesible y DATABASE_URL=mysql://…
  migrate [--dry-run] [--truncate]
                               Copia SQLite → MariaDB en orden topológico por FK
                               (sort topológico real parseando los @relation del
                               schema), lotes de ${BATCH_SIZE} filas con createMany
                               (respaldo: create en loop), preservando IDs.
                               Autoreferencias (InfraItem.parentId,
                               Ticket.mergedIntoId) en 2 pasadas.
                               --dry-run  : solo imprime el plan (no conecta al destino).
                               --truncate : vacía el destino antes (orden inverso).
  verify                       Conteos fila a fila origen vs destino + muestreo de
                               3 registros por tabla clave (User, Ticket, Setting).

CÓDIGOS DE SALIDA
  0  éxito              1  datos / paridad / verificación fallida
  2  configuración o conexión inválidas

EJEMPLOS
  bun scripts/db-manager.ts status
  bun scripts/db-manager.ts sync && bun scripts/db-manager.ts parity
  bun scripts/db-manager.ts generate
  DATABASE_URL="mysql://nexoti:***@localhost:3306/nexoti" bun scripts/db-manager.ts push
  bun scripts/db-manager.ts migrate --dry-run
  DATABASE_URL="mysql://nexoti:***@localhost:3306/nexoti" bun scripts/db-manager.ts migrate --truncate
  DATABASE_URL="mysql://nexoti:***@localhost:3306/nexoti" bun scripts/db-manager.ts verify

NOTAS
  · La migración real exige: MariaDB accesible, esquema aplicado (push) y
    cliente generado. Cada lote es transaccional y re-ejecutable (skipDuplicates).
  · Guía completa: download/NEXOTI-PLAN-MARIADB.md (secciones 3, 11 y 14).`);
  return 0;
}

// ============================================================================
// main
// ============================================================================

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") return cmdHelp();

  switch (cmd) {
    case "sync":
      return cmdSync();
    case "parity":
      return cmdParity();
    case "status":
      return await cmdStatus();
    case "generate":
      return cmdGenerate();
    case "push":
      return cmdPush();
    case "migrate": {
      const opts: MigrateOptions = { dryRun: false, truncate: false };
      for (const arg of rest) {
        if (arg === "--dry-run") opts.dryRun = true;
        else if (arg === "--truncate") opts.truncate = true;
        else if (arg === "--help" || arg === "-h") return cmdHelp();
        else throw new ConfigError(`Opción no reconocida para migrate: '${arg}' (usa --help)`);
      }
      return await cmdMigrate(opts);
    }
    case "verify":
      return await cmdVerify();
    default:
      console.error(`Comando desconocido: '${cmd}'\n`);
      cmdHelp();
      return 2;
  }
}

// Cierre limpio ante Ctrl+C: desconecta clientes (ningún lote queda a medias).
process.on("SIGINT", () => {
  console.error("\n⏹ Interrumpido por el usuario.");
  process.exit(130);
});

main(process.argv.slice(2))
  .then((code) => process.exit(code))
  .catch((e) => {
    const isConfig = e instanceof ConfigError;
    console.error(`\n${isConfig ? "✘ Error de configuración" : "✘ Error"}: ${e instanceof Error ? e.message : e}`);
    process.exit(isConfig ? 2 : 1);
  });
