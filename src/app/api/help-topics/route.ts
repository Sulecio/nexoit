// Nexo TI — API de temas de ayuda · GET/POST /api/help-topics
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { formFieldSchema } from "./route-helper";
import { requireAdmin } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  description: z.string().max(280).nullish(),
  active: z.boolean().default(true),
  isPublic: z.boolean().default(true),
  departmentId: z.string().nullish(),
  priority: z.enum(["critica", "alta", "media", "baja"]).default("media"),
  slaPlanId: z.string().nullish(),
  autoRespond: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  formFields: z.array(formFieldSchema).max(12).nullish(),
});

export async function GET() {
  try {
    await ensureSeed();
    const data = await db.helpTopic.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        slaPlan: { select: { id: true, name: true, graceHours: true } },
        _count: { select: { tickets: true } },
      },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { formFields, departmentId, slaPlanId, description, ...rest } = parsed.data;
    const topic = await db.helpTopic.create({
      data: {
        ...rest,
        description: description || null,
        departmentId: departmentId || null,
        slaPlanId: slaPlanId || null,
        formFields: formFields && formFields.length > 0 ? JSON.stringify(formFields) : null,
      },
      include: { slaPlan: { select: { id: true, name: true, graceHours: true } }, _count: { select: { tickets: true } } },
    });
    await logActivity({
      entity: "helpTopic",
      entityId: topic.id,
      entityLabel: topic.name,
      action: "creado",
    });
    return ok(topic, 201);
  } catch (e) {
    return serverError(e);
  }
}
