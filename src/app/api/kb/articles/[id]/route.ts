// Nexo TI — API de artículo KB individual · GET/PATCH/DELETE /api/kb/articles/[id]
// GET soporta ?incrementViews=1 para incrementar el contador de vistas atómicamente
// v5.0.1 (RS-15, M5): un artículo NO publicado (borrador/archivado) fuera del
// personal TI responde 404 (no revelador) — antes el detalle por id devolvía
// el body completo de borradores a cualquier anónimo con el enlace, y tras el
// primer fix a cualquier autenticado. Con sesión de STAFF (admin/agente), el
// borrador es visible (comportamiento de la consola KB del personal).
// PATCH/DELETE siguen siendo solo-admin (requireAdmin, verificado).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, isStaff, requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  title: z.string().min(5, "El título debe tener al menos 5 caracteres").max(140).optional(),
  summary: z.string().max(280).nullish(),
  body: z.string().min(10, "El contenido debe tener al menos 10 caracteres").max(20000).optional(),
  categoryId: z.string().nullish(),
  status: z.enum(["borrador", "publicado"]).optional(),
  featured: z.boolean().optional(),
  tags: z.string().max(280).nullish(),
});

const articleInclude = { category: { select: { id: true, name: true } } };

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const increment = req.nextUrl.searchParams.get("incrementViews") === "1";
    const article = await db.kbArticle.findUnique({ where: { id }, include: articleInclude });
    if (!article) return notFound("Artículo no encontrado");
    // v5.0.1 (RS-15, M5): no publicado fuera del personal TI → 404 no revelador
    // (paridad con la herramienta kb_article_get del MCP, que ya lo hacía). El
    // check corre ANTES del incremento para no contar vistas de contenido invisible.
    const session = getSessionFromRequest(req);
    if (article.status !== "publicado" && !isStaff(session)) {
      return notFound("Artículo no encontrado");
    }
    // Incremento atómico: solo cuando la lectura proviene del portal/visión
    if (increment) {
      const updated = await db.kbArticle.update({
        where: { id },
        data: { views: { increment: 1 } },
        include: articleInclude,
      });
      return ok(updated);
    }
    return ok(article);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.kbArticle.findUnique({ where: { id } });
    if (!existing) return notFound("Artículo no encontrado");
    const { summary, categoryId, tags, ...rest } = parsed.data;
    if (categoryId) {
      const cat = await db.kbCategory.findUnique({ where: { id: categoryId } });
      if (!cat) return bad("La categoría indicada no existe");
    }
    const article = await db.kbArticle.update({
      where: { id },
      data: {
        ...rest,
        ...(summary !== undefined ? { summary: summary || null } : {}),
        ...(categoryId !== undefined ? { categoryId: categoryId || null } : {}),
        ...(tags !== undefined ? { tags: tags || null } : {}),
      },
      include: articleInclude,
    });
    await logActivity({ entity: "kbArticle", entityId: id, entityLabel: article.title, action: "actualizado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "artículo KB",
      entityId: id,
      details: article.title,
    });
    return ok(article);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const existing = await db.kbArticle.findUnique({ where: { id } });
    if (!existing) return notFound("Artículo no encontrado");
    await db.kbArticle.delete({ where: { id } });
    await logActivity({ entity: "kbArticle", entityId: id, entityLabel: existing.title, action: "eliminado" });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "artículo KB",
      entityId: id,
      details: existing.title,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
