// Nexo TI — API de diagnóstico de base de datos dual (v3.0, RF-62) · GET /api/admin/database
// Solo administradores: estado del soporte dual SQLite/MariaDB —
// proveedor activo, archivo SQLite y WAL, configuración de MariaDB, cliente
// generado, paridad de esquemas (misma lógica que el CLI db-manager.ts) y
// conteos rápidos. Es 100 % de LECTURA: la migración se ejecuta desde CLI.
import { NextRequest } from "next/server";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { db, dbProvider } from "@/lib/db";
import { getSessionFromRequest, unauthorized, forbidden, isAdmin } from "@/lib/nexoti/auth";
import { describeDatabase } from "@/lib/nexoti/db-provider";
import { compareSchemaBodies } from "@/lib/nexoti/schema-parity";
import { projectRoot } from "@/lib/nexoti/paths";

// v4.4.4 (RF-104): raíz por NEXOTI_ROOT — en Docker el cwd standalone es
// /app/app y los esquemas/cliente dual viven en /app (prisma/ y generated/).
const ROOT = projectRoot();
const SQLITE_SCHEMA = path.join(ROOT, "prisma", "schema.prisma");
const MARIADB_SCHEMA = path.join(ROOT, "prisma", "schema.mariadb.prisma");
const MARIADB_CLIENT_ENTRY = path.join(ROOT, "generated", "mariadb", "index.js");

/** Máximo de diferencias de paridad que se devuelven (evita respuestas gigantes). */
const MAX_PARITY_DIFFS = 20;

interface ParityInfo {
  ok: boolean;
  modelsCompared: number;
  diffs: string[];
}

/**
 * Paridad de esquemas leída de disco (bloques model/enum idénticos salvo el
 * datasource). Misma función compartida que usa scripts/db-manager.ts parity.
 */
function readParity(): ParityInfo {
  if (!existsSync(MARIADB_SCHEMA)) {
    return {
      ok: false,
      modelsCompared: 0,
      diffs: [
        "prisma/schema.mariadb.prisma no existe — genera primero: bun scripts/db-manager.ts sync",
      ],
    };
  }
  const source = readFileSync(SQLITE_SCHEMA, "utf8");
  const target = readFileSync(MARIADB_SCHEMA, "utf8");
  const result = compareSchemaBodies(source, target);
  return {
    ok: result.ok,
    modelsCompared: result.modelsCompared,
    diffs: result.diffs.slice(0, MAX_PARITY_DIFFS),
  };
}

export async function GET(req: NextRequest) {
  try {
    const s = getSessionFromRequest(req);
    if (!s) return unauthorized();
    if (!isAdmin(s)) return forbidden();

    const desc = describeDatabase();
    const parity = readParity();

    // Conteos rápidos con el proveedor activo (sea SQLite o MariaDB)
    const [users, tickets, chatMessages] = await Promise.all([
      db.user.count(),
      db.ticket.count(),
      db.chatMessage.count(),
    ]);

    return Response.json({
      provider: dbProvider,
      appVersion: desc.appVersion,
      sqlite: {
        file: desc.sqlite.file,
        sizeBytes: desc.sqlite.exists ? statSync(desc.sqlite.file!).size : null,
        wal: desc.sqlite.wal,
      },
      mariadb: {
        configured: desc.mariadb.configured,
        urlMasked: desc.mariadb.urlMasked,
        clientGenerated: existsSync(MARIADB_CLIENT_ENTRY),
      },
      parity,
      counts: { users, tickets, chatMessages },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/admin/database]", msg);
    return Response.json({ error: msg }, { status: 500 });
  }
}
