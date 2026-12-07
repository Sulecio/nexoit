// Nexo TI — API de vistas guardadas (osTicket 2.0 View Builder) · GET/POST /api/views
// GET ?entity= (default ticket) · compartidas primero
// v5.0.1 (RS-14, M-3): POST estampa el dueño (userId de la sesión) — sin ello,
// las vistas nuevas nacerían huérfanas y sus propios creadores no podrían
// editarlas/borrarlas bajo el check de propiedad de /api/views/[id].
// GET se mantiene como estaba (lectura compartida, isShared primero).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { requireSession } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";
import { TICKET_COLUMNS } from "@/lib/nexoti/constants";

const ALLOWED_COLUMNS = Object.keys(TICKET_COLUMNS);
const ALLOWED_SORT = [...ALLOWED_COLUMNS, "updatedAt"];

const columnsSchema = z.union([
  z.string(),
  z.array(z.string()).min(1, "Selecciona al menos una columna"),
]);

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  entity: z.string().max(40).default("ticket"),
  filters: z.union([z.string(), z.record(z.string(), z.unknown())]),
  columns: columnsSchema,
  sortBy: z.string().max(40).default("createdAt"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  isShared: z.boolean().default(true),
});

/** Normaliza columns a JSON string validando el subconjunto permitido */
function normalizeColumns(
  columns: string | string[]
): { ok: true; value: string } | { ok: false; error: string } {
  const list = Array.isArray(columns)
    ? columns
    : (() => {
        try {
          const parsed = JSON.parse(columns);
          return Array.isArray(parsed) ? (parsed as string[]) : null;
        } catch {
          return null;
        }
      })();
  if (!list) return { ok: false, error: "Las columnas deben ser una lista JSON" };
  const invalid = list.filter((c) => !ALLOWED_COLUMNS.includes(c));
  if (invalid.length > 0) {
    return { ok: false, error: `Columnas no permitidas: ${invalid.join(", ")}` };
  }
  return { ok: true, value: JSON.stringify(list) };
}

/** Normaliza filters a JSON string */
function normalizeFilters(filters: string | Record<string, unknown>): string {
  if (typeof filters === "string") return filters;
  return JSON.stringify(filters);
}

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const entity = req.nextUrl.searchParams.get("entity")?.trim() || "ticket";
    const data = await db.savedView.findMany({
      where: { entity },
      orderBy: [{ isShared: "desc" }, { updatedAt: "desc" }],
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const session = guard;
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const cols = normalizeColumns(parsed.data.columns);
    if (!cols.ok) return bad(cols.error);
    if (!ALLOWED_SORT.includes(parsed.data.sortBy)) {
      return bad(`Campo de orden no permitido: ${parsed.data.sortBy}`);
    }
    const view = await db.savedView.create({
      data: {
        name: parsed.data.name,
        entity: parsed.data.entity,
        filters: normalizeFilters(parsed.data.filters),
        columns: cols.value,
        sortBy: parsed.data.sortBy,
        sortDir: parsed.data.sortDir,
        isShared: parsed.data.isShared,
        // v5.0.1 (RS-14): dueño de la vista — único (junto a admin) que podrá
        // mutarla vía PATCH/DELETE /api/views/[id].
        userId: session.id,
      },
    });
    await logActivity({ entity: "savedView", entityId: view.id, entityLabel: view.name, action: "creado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "crear",
      entity: "vista guardada",
      entityId: view.id,
      details: view.name,
    });
    return ok(view, 201);
  } catch (e) {
    return serverError(e);
  }
}
