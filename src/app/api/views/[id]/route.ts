// Nexo TI — API de vista guardada individual · PATCH/DELETE /api/views/[id]
// v5.0.1 (RS-14, M-3): las vistas son un recurso CON DUEÑO (SavedView.userId).
// Antes cualquier sesión podía renombrar/borrar las vistas que el personal TI
// usa en su consola (verificado en vivo: un agente borró la vista de otro).
// Ahora PATCH/DELETE exigen dueño (view.userId === session.id) O admin; las
// vistas globales/compartidas sin dueño (las del seed, userId=null) solo son
// mutables por admin. GET se mantiene como estaba (lectura compartida).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { requireSession, isAdmin, type SessionUser } from "@/lib/nexoti/auth";
import { TICKET_COLUMNS } from "@/lib/nexoti/constants";

const ALLOWED_COLUMNS = Object.keys(TICKET_COLUMNS);
const ALLOWED_SORT = [...ALLOWED_COLUMNS, "updatedAt"];

const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80).optional(),
  entity: z.string().max(40).optional(),
  filters: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  columns: z.union([z.string(), z.array(z.string()).min(1)]).optional(),
  sortBy: z.string().max(40).optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  isShared: z.boolean().optional(),
});

type Params = { params: Promise<{ id: string }> };

/**
 * v5.0.1 (RS-14, M-3): 403 si la sesión no es dueña de la vista (ni admin).
 * Las vistas del seed (userId=null, compartidas/globales) solo las muta admin.
 */
function notOwner(view: { userId: string | null }, session: SessionUser): boolean {
  return view.userId !== session.id && !isAdmin(session);
}

const FORBIDDEN_VIEW = (): Response =>
  Response.json(
    { error: "Solo el dueño de la vista o un administrador puede modificarla" },
    { status: 403 }
  );

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.savedView.findUnique({ where: { id } });
    if (!existing) return notFound("Vista no encontrada");
    // v5.0.1 (RS-14): dueño o admin — antes el guard dejaba pasar a cualquiera.
    if (notOwner(existing, session)) {
      logAudit({
        user: session.name,
        role: session.role,
        action: "acceso_denegado",
        entity: "vista guardada",
        entityId: id,
        details: `Intento de PATCH sobre vista ajena (dueño: ${existing.userId ?? "global"})`,
      });
      return FORBIDDEN_VIEW();
    }
    const d = parsed.data;

    const data: Record<string, unknown> = {};
    if (d.name !== undefined) data.name = d.name;
    if (d.entity !== undefined) data.entity = d.entity;
    if (d.filters !== undefined) {
      data.filters = typeof d.filters === "string" ? d.filters : JSON.stringify(d.filters);
    }
    if (d.columns !== undefined) {
      const list = Array.isArray(d.columns)
        ? d.columns
        : (() => {
            try {
              const c = JSON.parse(d.columns);
              return Array.isArray(c) ? (c as string[]) : null;
            } catch {
              return null;
            }
          })();
      if (!list) return bad("Las columnas deben ser una lista JSON");
      const invalid = list.filter((c) => !ALLOWED_COLUMNS.includes(c));
      if (invalid.length > 0) return bad(`Columnas no permitidas: ${invalid.join(", ")}`);
      data.columns = JSON.stringify(list);
    }
    if (d.sortBy !== undefined) {
      if (!ALLOWED_SORT.includes(d.sortBy)) return bad(`Campo de orden no permitido: ${d.sortBy}`);
      data.sortBy = d.sortBy;
    }
    if (d.sortDir !== undefined) data.sortDir = d.sortDir;
    if (d.isShared !== undefined) data.isShared = d.isShared;

    const view = await db.savedView.update({ where: { id }, data });
    await logActivity({ entity: "savedView", entityId: id, entityLabel: view.name, action: "actualizado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "vista guardada",
      entityId: id,
      details: view.name,
    });
    return ok(view);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;
    const existing = await db.savedView.findUnique({ where: { id } });
    if (!existing) return notFound("Vista no encontrada");
    // v5.0.1 (RS-14): dueño o admin — antes el guard dejaba pasar a cualquiera.
    if (notOwner(existing, session)) {
      logAudit({
        user: session.name,
        role: session.role,
        action: "acceso_denegado",
        entity: "vista guardada",
        entityId: id,
        details: `Intento de DELETE sobre vista ajena (dueño: ${existing.userId ?? "global"})`,
      });
      return FORBIDDEN_VIEW();
    }
    await db.savedView.delete({ where: { id } });
    await logActivity({ entity: "savedView", entityId: id, entityLabel: existing.name, action: "eliminado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "vista guardada",
      entityId: id,
      details: existing.name,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
