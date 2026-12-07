// Nexo TI — API de módulo de texto individual · PATCH/DELETE /api/text-modules/[id]
// (v4.5.0, RF-123) Mantenimiento solo-admin de fragmentos "::keyword":
// actualización parcial (keyword con mismas reglas de slug/unicidad) y borrado.
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, isAdmin, unauthorized, forbidden } from "@/lib/nexoti/auth";

const KEYWORD_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
const KEYWORD_ERROR = "Keyword inválida (2-24 caracteres: letras, números y guiones)";

const updateSchema = z.object({
  title: z.string().min(3, "El título debe tener al menos 3 caracteres").max(80).optional(),
  body: z.string().min(1, "El cuerpo no puede estar vacío").max(8000).optional(),
  keyword: z.string().optional(),
  departmentId: z.string().nullish(),
  helpTopicId: z.string().nullish(),
  active: z.boolean().optional(),
});

/** Slug de keyword: minúsculas, sin acentos, [a-z0-9-], colapsa/recorta guiones, máx 24. */
function slugifyKeyword(source: string): string {
  return source
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");
}

const moduleInclude = {
  department: { select: { id: true, name: true } },
  helpTopic: { select: { id: true, name: true } },
} satisfies Prisma.TextModuleInclude;

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();

    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.textModule.findUnique({ where: { id } });
    if (!existing) return notFound("Módulo de texto no encontrado");

    const data: Prisma.TextModuleUncheckedUpdateInput = {};
    if (parsed.data.title !== undefined) data.title = parsed.data.title;
    if (parsed.data.body !== undefined) data.body = parsed.data.body;
    if (parsed.data.active !== undefined) data.active = parsed.data.active;

    if (parsed.data.keyword !== undefined) {
      // Keyword explícita (vacía = derivar del título actual) → slug → formato
      const keyword = slugifyKeyword(parsed.data.keyword.trim() || existing.title);
      if (!KEYWORD_RE.test(keyword)) return bad(KEYWORD_ERROR);
      const dup = await db.textModule.findUnique({ where: { keyword }, select: { id: true } });
      if (dup && dup.id !== id) {
        return Response.json({ error: "Ya existe un módulo con esa keyword" }, { status: 409 });
      }
      data.keyword = keyword;
    }

    if (parsed.data.departmentId !== undefined) {
      if (parsed.data.departmentId) {
        const dept = await db.department.findUnique({
          where: { id: parsed.data.departmentId },
          select: { id: true },
        });
        if (!dept) return bad("Departamento no encontrado");
      }
      data.departmentId = parsed.data.departmentId; // null = volver a global
    }
    if (parsed.data.helpTopicId !== undefined) {
      if (parsed.data.helpTopicId) {
        const topic = await db.helpTopic.findUnique({
          where: { id: parsed.data.helpTopicId },
          select: { id: true },
        });
        if (!topic) return bad("Tema de ayuda no encontrado");
      }
      data.helpTopicId = parsed.data.helpTopicId; // null = volver a global
    }

    const item = await db.textModule.update({ where: { id }, data, include: moduleInclude });

    await logActivity({ entity: "textModule", entityId: id, entityLabel: item.title, action: "actualizado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "módulo de texto",
      entityId: id,
      details: `::${item.keyword} · ${item.title}`,
    });
    return ok(item);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();

    const { id } = await params;
    const existing = await db.textModule.findUnique({ where: { id } });
    if (!existing) return notFound("Módulo de texto no encontrado");

    await db.textModule.delete({ where: { id } });
    await logActivity({ entity: "textModule", entityId: id, entityLabel: existing.title, action: "eliminado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "módulo de texto",
      entityId: id,
      details: `::${existing.keyword} · ${existing.title}`,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
