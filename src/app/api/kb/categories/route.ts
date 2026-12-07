// Nexo TI — API de categorías de la base de conocimiento · GET/POST /api/kb/categories
// GET ?q= busca por nombre/descripción · incluye conteo de artículos
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity, contains } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  description: z.string().max(280).nullish(),
  icon: z.string().max(40).nullish(),
  isPublic: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

export async function GET(req: NextRequest) {
  try {
    await ensureSeed();
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    const data = await db.kbCategory.findMany({
      where: q ? { OR: [{ name: contains(q) }, { description: contains(q) }] } : {},
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { articles: true } } },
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
    await ensureSeed();
    const session = getSessionFromRequest(req);
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { description, icon, ...rest } = parsed.data;
    const cat = await db.kbCategory.create({
      data: { ...rest, description: description || null, icon: icon || null },
      include: { _count: { select: { articles: true } } },
    });
    await logActivity({ entity: "kbCategory", entityId: cat.id, entityLabel: cat.name, action: "creado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "categoría KB",
      entityId: cat.id,
      details: cat.name,
    });
    return ok(cat, 201);
  } catch (e) {
    return serverError(e);
  }
}
