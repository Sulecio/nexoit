// Nexo TI — API de artículos de la base de conocimiento · GET/POST /api/kb/articles
// GET ?q=&categoryId=&status=&featured= · orden: destacados primero, luego recientes
// v5.0.1 (RS-15, M5): control de visibilidad por estado:
//  - SIN sesión: SOLO `status="publicado"` (cualquier ?status= del query se
//    IGNORA) — el portal público es anónimo por diseño y antes exponía
//    borradores completos (verificado en vivo por la auditoría T5002-a).
//  - Con sesión: ?status=publicado se respeta; ?status= NO-publicado solo lo
//    puede filtrar un admin (agente/consola sin filtro ve ambos estados,
//    comportamiento existente de la vista KB del personal).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity, contains } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

const createSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140),
  summary: z.string().max(280).nullish(),
  body: z.string().min(10, "El contenido debe tener al menos 10 caracteres").max(20000),
  categoryId: z.string().nullish(),
  status: z.enum(["borrador", "publicado"]),
  featured: z.boolean().default(false),
  tags: z.string().max(280).nullish(),
});

export async function GET(req: NextRequest) {
  try {
    await ensureSeed();
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const categoryId = sp.get("categoryId");
    const statusParam = sp.get("status");
    const featured = sp.get("featured");
    const limit = Math.min(Number(sp.get("limit")) || 200, 500);

    // ---- v5.0.1 (RS-15, M5): política de estado según sesión ----
    // Anónimo → SIEMPRE solo publicados (el ?status= del query NO se atiende,
    // viniera con «borrador» o cualquier otra cosa). Admin → filtra por el
    // estado que pida. Sesión no-admin → «publicado» se respeta; cualquier
    // otro valor se ignora (queda sin filtro: la consola KB del personal ve
    // publicado+borrador, como siempre ha hecho con «todos»).
    const session = getSessionFromRequest(req);
    let statusFilter: string | null;
    if (!session) {
      statusFilter = "publicado";
    } else if (statusParam === "publicado" || (statusParam && session.role === "admin")) {
      statusFilter = statusParam;
    } else {
      statusFilter = null;
    }

    const data = await db.kbArticle.findMany({
      where: {
        AND: [
          q ? { OR: [{ title: contains(q) }, { summary: contains(q) }, { body: contains(q) }, { tags: contains(q) }] } : {},
          categoryId ? { categoryId } : {},
          statusFilter ? { status: statusFilter } : {},
          featured === "1" || featured === "true" ? { featured: true } : {},
        ],
      },
      orderBy: [{ featured: "desc" }, { updatedAt: "desc" }],
      include: { category: { select: { id: true, name: true } } },
      take: limit,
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
    const { summary, categoryId, tags, ...rest } = parsed.data;
    if (categoryId) {
      const cat = await db.kbCategory.findUnique({ where: { id: categoryId } });
      if (!cat) return bad("La categoría indicada no existe");
    }
    const article = await db.kbArticle.create({
      data: {
        ...rest,
        summary: summary || null,
        categoryId: categoryId || null,
        tags: tags || null,
      },
      include: { category: { select: { id: true, name: true } } },
    });
    await logActivity({ entity: "kbArticle", entityId: article.id, entityLabel: article.title, action: "creado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "artículo KB",
      entityId: article.id,
      details: article.title,
    });
    return ok(article, 201);
  } catch (e) {
    return serverError(e);
  }
}
