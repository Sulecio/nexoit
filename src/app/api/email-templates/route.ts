// Nexo TI — API de plantillas de correo editables · GET/POST /api/email-templates
// Estilo osTicket: asunto y cuerpo con variables {{ticket.code}}, {{user.name}}...
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";
import { EMAIL_TEMPLATE_TYPES } from "@/lib/nexoti/constants";

const createSchema = z.object({
  type: z.enum(["autorespuesta", "asignacion", "estado", "sla_vencido", "encuesta"]),
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  subject: z.string().min(3, "El asunto debe tener al menos 3 caracteres").max(200),
  body: z.string().min(10, "El cuerpo debe tener al menos 10 caracteres").max(8000),
  active: z.boolean().default(true),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.emailTemplate.findMany({ orderBy: { type: "asc" } });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const session = getSessionFromRequest(req);
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const exists = await db.emailTemplate.findUnique({ where: { type: parsed.data.type } });
    if (exists) {
      return bad(`Ya existe una plantilla de tipo "${EMAIL_TEMPLATE_TYPES[parsed.data.type]}"`);
    }
    const tpl = await db.emailTemplate.create({ data: parsed.data });
    await logActivity({ entity: "emailTemplate", entityId: tpl.id, entityLabel: tpl.name, action: "creado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "plantilla de correo",
      entityId: tpl.id,
      details: tpl.name,
    });
    return ok(tpl, 201);
  } catch (e) {
    return serverError(e);
  }
}
