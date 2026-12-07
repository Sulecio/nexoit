// Nexo TI — API de respuestas guardadas · GET/POST /api/canned-responses
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireStaff } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

const createSchema = z.object({
  title: z.string().min(3, "El título debe tener al menos 3 caracteres").max(80),
  body: z.string().min(5, "El cuerpo debe tener al menos 5 caracteres").max(4000),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.cannedResponse.findMany({ orderBy: [{ sortOrder: "asc" }, { title: "asc" }] });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const item = await db.cannedResponse.create({ data: parsed.data });
    await logActivity({ entity: "cannedResponse", entityId: item.id, entityLabel: item.title, action: "creado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "respuesta guardada",
      entityId: item.id,
      details: item.title,
    });
    return ok(item, 201);
  } catch (e) {
    return serverError(e);
  }
}
