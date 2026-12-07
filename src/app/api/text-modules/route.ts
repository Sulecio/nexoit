// Nexo TI — API de módulos de texto · GET/POST /api/text-modules
// (v4.5.0, RF-123) Fragmentos "::keyword" insertables en los compositores de
// ticket y chat. Visibilidad: global (sin depto/tema), por departamento o por
// tema de ayuda. Solo el administrador los gestiona; el agente consulta los
// activos visibles para su departamento (o globales).
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireStaff, isAdmin, unauthorized, forbidden } from "@/lib/nexoti/auth";

const KEYWORD_RE = /^[a-z0-9][a-z0-9-]{1,23}$/;
const KEYWORD_ERROR = "Keyword inválida (2-24 caracteres: letras, números y guiones)";

const createSchema = z.object({
  title: z.string().min(3, "El título debe tener al menos 3 caracteres").max(80),
  body: z.string().min(1, "El cuerpo no puede estar vacío").max(8000),
  keyword: z.string().optional(),
  departmentId: z.string().nullish(),
  helpTopicId: z.string().nullish(),
  active: z.boolean().default(true),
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

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const helpTopicId = new URL(req.url).searchParams.get("helpTopicId");

    // Agente: módulos activos, visibles para SU departamento (o globales) y de
    // tema global salvo que se filtre por tema (helpTopicId null O = query).
    // Admin: todos (incluye inactivos); el filtro de tema solo aplica si se pide.
    const filters: Prisma.TextModuleWhereInput[] = [];
    if (!isAdmin(session)) {
      const me = await db.user.findUnique({
        where: { id: session.id },
        select: { departmentId: true },
      });
      const deptOr: Prisma.TextModuleWhereInput[] = [{ departmentId: null }];
      if (me?.departmentId) deptOr.push({ departmentId: me.departmentId });
      filters.push({ active: true }, { OR: deptOr });
      // Sin query de tema, la rama "helpTopicId = query" no aplica: solo globales
      const topicOr: Prisma.TextModuleWhereInput[] = [{ helpTopicId: null }];
      if (helpTopicId) topicOr.push({ helpTopicId });
      filters.push({ OR: topicOr });
    } else if (helpTopicId) {
      filters.push({ OR: [{ helpTopicId: null }, { helpTopicId }] });
    }

    const where: Prisma.TextModuleWhereInput = filters.length ? { AND: filters } : {};
    const data = await db.textModule.findMany({
      where,
      include: moduleInclude,
      orderBy: { keyword: "asc" },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // Keyword explícita (vacía = derivar del título) → slug → formato 2-24
    const source = parsed.data.keyword?.trim() || parsed.data.title;
    const keyword = slugifyKeyword(source);
    if (!KEYWORD_RE.test(keyword)) return bad(KEYWORD_ERROR);

    const dup = await db.textModule.findUnique({ where: { keyword }, select: { id: true } });
    if (dup) return Response.json({ error: "Ya existe un módulo con esa keyword" }, { status: 409 });

    if (parsed.data.departmentId) {
      const dept = await db.department.findUnique({
        where: { id: parsed.data.departmentId },
        select: { id: true },
      });
      if (!dept) return bad("Departamento no encontrado");
    }
    if (parsed.data.helpTopicId) {
      const topic = await db.helpTopic.findUnique({
        where: { id: parsed.data.helpTopicId },
        select: { id: true },
      });
      if (!topic) return bad("Tema de ayuda no encontrado");
    }

    const item = await db.textModule.create({
      data: {
        keyword,
        title: parsed.data.title,
        body: parsed.data.body,
        departmentId: parsed.data.departmentId ?? null,
        helpTopicId: parsed.data.helpTopicId ?? null,
        active: parsed.data.active,
        createdById: session.id,
      },
      include: moduleInclude,
    });

    await logActivity({ entity: "textModule", entityId: item.id, entityLabel: item.title, action: "creado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "crear",
      entity: "módulo de texto",
      entityId: item.id,
      details: `::${item.keyword} · ${item.title}`,
    });
    return ok(item, 201);
  } catch (e) {
    return serverError(e);
  }
}
