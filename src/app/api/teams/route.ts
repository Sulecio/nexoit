// Nexo TI — API de equipos de agentes · GET/POST /api/teams
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  notes: z.string().max(280).nullish(),
  active: z.boolean().default(true),
  memberIds: z.array(z.string()).default([]),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.team.findMany({
      orderBy: { name: "asc" },
      include: {
        members: {
          include: { user: { select: { id: true, name: true, email: true, role: true, position: true } } },
        },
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
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { memberIds, notes, ...rest } = parsed.data;
    const team = await db.team.create({
      data: {
        ...rest,
        notes: notes || null,
        ...(memberIds.length > 0
          ? { members: { create: memberIds.map((userId) => ({ userId })) } }
          : {}),
      },
      include: {
        members: { include: { user: { select: { id: true, name: true, email: true, role: true, position: true } } } },
        _count: { select: { tickets: true } },
      },
    });
    await logActivity({ entity: "team", entityId: team.id, entityLabel: team.name, action: "creado" });
    return ok(team, 201);
  } catch (e) {
    return serverError(e);
  }
}
