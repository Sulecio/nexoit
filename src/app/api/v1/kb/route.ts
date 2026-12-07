// Nexo TI — API pública v1: base de conocimiento · GET /api/v1/kb (RF-136)
// Artículos PUBLICADOS con filtro q opcional y select ligero para
// integraciones (chatbots, portales externos, búsquedas).
import { NextRequest } from "next/server";
import { db, ok, serverError, contains } from "@/lib/nexoti/server";
import { requireApiToken } from "@/lib/nexoti/api-auth";

export async function GET(req: NextRequest) {
  try {
    const guard = await requireApiToken(req, "kb:read");
    if (guard instanceof Response) return guard;

    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const categoryId = sp.get("categoryId");
    const limit = Math.min(Number(sp.get("limit")) || 200, 500);

    const data = await db.kbArticle.findMany({
      where: {
        status: "publicado",
        AND: [
          q ? { OR: [{ title: contains(q) }, { summary: contains(q) }, { body: contains(q) }, { tags: contains(q) }] } : {},
          categoryId ? { categoryId } : {},
        ],
      },
      orderBy: [{ featured: "desc" }, { updatedAt: "desc" }],
      select: {
        id: true,
        title: true,
        summary: true,
        category: { select: { id: true, name: true } },
        tags: true,
        featured: true,
        updatedAt: true,
      },
      take: limit,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}
