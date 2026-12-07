// Nexo TI — API de filtros de tickets · GET/POST /api/ticket-filters
// v5.0.1 (RS-13, H-3): los filtros gobiernan el pipeline GLOBAL de correo
// entrante (evaluateTicketFilters puede RECHAZAR correo, reasignar o repriorizar
// tickets ajenos). Antes cualquier sesión —incl. un solicitante auto-registrado
// vía portal público— podía crear/editar/borrar filtros (DoS del canal principal
// con un filtro reject amplio). Ahora: lectura = personal TI (la pestaña de
// administración que los consume es solo-admin, pero requireStaff cubre el
// caso de un consumidor de consola de agente), escritura = SOLO admin.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { ruleSchema, actionsSchema } from "./route-helper";
import { requireStaff, requireAdmin } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  rules: z.array(ruleSchema).min(1, "Agrega al menos una regla").max(10),
  actions: actionsSchema,
});

export async function GET(req: Request) {
  try {
    // v5.0.1 (RS-13): lectura para personal TI (admin/agente).
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.ticketFilter.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    // v5.0.1 (RS-13, H-3): crear filtros es administración del sistema → admin.
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { rules, actions, ...rest } = parsed.data;
    const item = await db.ticketFilter.create({
      data: {
        ...rest,
        rules: JSON.stringify(rules),
        actions: JSON.stringify(actions),
      },
    });
    await logActivity({ entity: "ticketFilter", entityId: item.id, entityLabel: item.name, action: "creado" });
    return ok(item, 201);
  } catch (e) {
    return serverError(e);
  }
}
