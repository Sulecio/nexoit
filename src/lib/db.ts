import { PrismaClient } from "@prisma/client";
import { createRequire } from "module";
import path from "node:path";
import { getDatabaseProvider, maskUrl, getDatabaseUrl } from "./nexoti/db-provider";
import { projectRoot } from "./nexoti/paths";

// Prisma singleton (dev): si el cliente global quedó obsoleto tras regenerar el
// schema (`prisma db push` con el dev server corriendo), se purga la copia vieja
// de la caché de require de Node y se recarga el cliente recién generado.
//
// Soporte dual de base de datos (v3.0, RF-62): DATABASE_URL decide el motor:
//  - `file:…`                    → SQLite (cliente @prisma/client de siempre)
//  - `mysql://` / `mariadb://`   → MariaDB (cliente generado en generated/mariadb)
// Ambos clientes comparten esquema y, por tanto, superficie de modelos idéntica.
type PrismaClientConstructor = new (options: { log: PrismaLogConfig }) => PrismaClient;

/**
 * Nivel de log de Prisma (v4.4.2): en producción SOLO errores/advertencias —
 * el log de queries inundaba el stdout del contenedor (los `docker compose
 * logs` del usuario eran 100 % prisma:query). Para depurar consultas define
 * NEXOTI_LOG_QUERIES=1 en el entorno.
 */
export type PrismaLogConfig = Array<"query" | "info" | "warn" | "error">;
const prismaLogConfig: PrismaLogConfig =
  process.env.NEXOTI_LOG_QUERIES === "1" ? ["query", "warn", "error"] : ["warn", "error"];

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/** true si el cliente ya conoce los modelos actuales (Organization, Issue, KbArticle, Setting,
 *  User.password y, desde v4.2 RF-81, TaskDependency/Gantt-CPM) */
const supportsCurrentModels = (client: PrismaClient): boolean => {
  const delegate = client as unknown as Record<string, unknown>;
  return (
    delegate.organization !== undefined &&
    delegate.issue !== undefined &&
    delegate.kbArticle !== undefined &&
    delegate.setting !== undefined &&
    delegate.banRule !== undefined &&
    delegate.cannedResponse !== undefined &&
    // v4.2 (RF-81): sin taskDependency el cliente es anterior al schema Gantt/CPM
    // → purgar y recargar (el dev server puede llevar un singleton pre-generate)
    delegate.taskDependency !== undefined
  );
};

/**
 * Cliente MariaDB (v3.0, RF-62): se resuelve en RUNTIME con createRequire para
 * que el bundler de Next NUNCA intente resolver `generated/mariadb` en tiempo
 * de compilación (la carpeta puede no existir en builds SQLite-only). El cast
 * `as unknown as PrismaClient` es seguro: el esquema es idéntico al de SQLite,
 * solo cambia el proveedor del datasource.
 */
function createMariaDbClient(): PrismaClient {
  const cached = globalForPrisma.prisma;
  if (cached && supportsCurrentModels(cached)) return cached;

  // v4.4.4 (RF-104): ancla de resolución por NEXOTI_ROOT. Antes el ancla era
  // `<cwd>/package.json`: en el contenedor el cwd de la app standalone es
  // /app/app (sin acceso directo a /app/generated si el symlink falla en
  // silencio) y en la raíz /app ni siquiera existe package.json. createRequire
  // acepta anclas inexistentes (resolución perezosa): lo relevante es que
  // ./index.js se resuelva dentro de <raíz>/generated/mariadb, que la imagen
  // copia explícitamente y el db-manager genera en desarrollo.
  const nodeRequire = createRequire(
    path.join(projectRoot(), "generated", "mariadb", "index.js")
  );
  let mod: { PrismaClient: PrismaClientConstructor };
  try {
    mod = nodeRequire("./index.js") as typeof mod;
  } catch {
    // Error de arranque con instrucción clara (fail fast: no hay cliente dual)
    throw new Error(
      "[db] DATABASE_URL apunta a MariaDB/MySQL pero el cliente MariaDB no está " +
        "generado (falta generated/mariadb). Genera ambos clientes con:\n" +
        "    bun scripts/db-manager.ts generate"
    );
  }
  const client = new mod.PrismaClient({ log: prismaLogConfig }) as unknown as PrismaClient;
  console.info(`[db] Proveedor MariaDB activo · ${maskUrl(getDatabaseUrl())}`);
  return client;
}

function createDb(): PrismaClient {
  // ---- Motor dual (v3.0, RF-62): MariaDB cuando DATABASE_URL lo indica ----
  if (getDatabaseProvider() === "mariadb") {
    const client = createMariaDbClient();
    if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = client;
    return client;
  }

  // ---- SQLite: flujo histórico intacto ----
  const cached = globalForPrisma.prisma;
  if (cached) {
    if (supportsCurrentModels(cached)) return cached;
    // Cliente obsoleto (schema regenerado en caliente): purgar y recargar
    try {
      const nodeRequire = createRequire(`${process.cwd()}/package.json`);
      const cache = nodeRequire.cache as unknown as Record<string, unknown> | undefined;
      if (cache) {
        for (const key of Object.keys(cache)) {
          if (key.includes(".prisma") || key.includes("@prisma")) {
            delete cache[key];
          }
        }
      }
      const mod = nodeRequire("@prisma/client") as unknown as {
        PrismaClient: PrismaClientConstructor;
      };
      return new mod.PrismaClient({ log: prismaLogConfig });
    } catch {
      // si la recarga falla, se cae al constructor importado (comportamiento clásico)
    }
  }
  return new PrismaClient({ log: prismaLogConfig });
}

export const db = createDb();

/** Proveedor activo ("sqlite" | "mariadb") para diagnósticos y la API admin (v3.0). */
export const dbProvider = getDatabaseProvider();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db

// v5.1.5 (RF-211): PRAGMAs de rendimiento para SQLite. ANTES el archivo
// corría en modo "delete" (rollback journal): cada escritura bloquea a TODAS
// las lecturas — y la demo escribe constantemente (presence cada 15 s,
// notificaciones, telemetría de tokens, jobs cada 60 s). WAL desacopla
// lecturas de escrituras; synchronous=NORMAL es el valor recomendado con
// WAL (Prisma usa una única conexión con SQLite, así que ambos aplican al
// proceso entero). journal_mode=WAL queda grabado en el archivo (persistente);
// best-effort: si el motor lo rechaza, solo queda un aviso en consola.
if (dbProvider === "sqlite") {
  void (async () => {
    try {
      // $queryRawUnsafe (no $executeRawUnsafe): `PRAGMA journal_mode` DEVUELVE
      // una fila con el modo resultante y execute la rechaza con P2010.
      await db.$queryRawUnsafe("PRAGMA journal_mode=WAL;");
      await db.$queryRawUnsafe("PRAGMA synchronous=NORMAL;");
    } catch (err) {
      console.warn("[db] no se pudieron aplicar los PRAGMA de rendimiento:", err);
    }
  })();
}
