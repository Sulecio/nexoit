// Nexo TI — API "Acerca de" (v3.0, RF-64)
// GET /api/about — información de producto y del sistema que alimenta el
// diálogo "Acerca de" corporativo. Requiere sesión (401 sin ella) porque
// expone conteos internos y detalles del entorno de ejecución.
//
// Respuesta:
//   {
//     version, name, tagline, author, website,
//     dbProvider: "sqlite" | "mariadb",
//     environment,
//     counts: { usuarios, tickets, activos, articulosKB, canalesChat },
//     uptimeSeconds, nodeVersion
//   }
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import {
  APP_AUTHOR,
  APP_NAME,
  APP_TAGLINE,
  APP_VERSION,
  APP_WEBSITE,
} from "@/lib/nexoti/version";

/**
 * Proveedor de base de datos activo ("sqlite" | "mariadb").
 *
 * NOTA (v3.0): la fuente canónica es `getDatabaseProvider()` de
 * `@/lib/nexoti/db-provider` (módulo dual SQLite/MariaDB, T41 en paralelo).
 * Si ese módulo todavía no aterriza en el árbol, se infiere aquí mismo a
 * partir de process.env.DATABASE_URL con la MISMA firma y semántica para no
 * bloquear la compilación. Cuando db-provider.ts exista, este helper local
 * puede sustituirse por el import compartido sin tocar a los consumidores.
 */
function getDatabaseProvider(): "sqlite" | "mariadb" {
  const url = (process.env.DATABASE_URL ?? "").trim();
  if (/^(mysql|mariadb):\/\//i.test(url)) return "mariadb";
  // "file:/…" (o vacío) → SQLite, proveedor por defecto del proyecto
  return "sqlite";
}

// Siempre dinámico: uptime y conteos cambian entre peticiones.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();

  try {
    const [usuarios, tickets, activos, articulosKB, canalesChat] = await Promise.all([
      db.user.count(),
      db.ticket.count(),
      db.asset.count(),
      db.kbArticle.count(),
      db.chatChannel.count(),
    ]);

    return Response.json({
      version: APP_VERSION,
      name: APP_NAME,
      tagline: APP_TAGLINE,
      author: APP_AUTHOR,
      website: APP_WEBSITE,
      dbProvider: getDatabaseProvider(),
      environment: process.env.NODE_ENV,
      counts: { usuarios, tickets, activos, articulosKB, canalesChat },
      uptimeSeconds: Math.round(process.uptime()),
      nodeVersion: process.version,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/about]", msg);
    return Response.json(
      { error: "No se pudo cargar la información del sistema" },
      { status: 500 }
    );
  }
}
