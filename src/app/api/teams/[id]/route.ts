// Nexo TI — API de equipo individual · PATCH/DELETE /api/teams/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(3).max(80).optional(),
  notes: z.string().max(280).nullish(),
  active: z.boolean().optional(),
  memberIds: z.array(z.string()).optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.team.findUnique({ where: { id } });
    if (!existing) return notFound("Equipo no encontrado");
    const { memberIds, notes, ...rest } = parsed.data;
    const data: Record<string, unknown> = { ...rest };
    if (notes !== undefined) data.notes = notes || null;
    if (memberIds !== undefined) {
      data.members = {
        deleteMany: {},
        create: memberIds.map((userId) => ({ userId })),
      };
    }
    const team = await db.team.update({
      where: { id },
      data,
      include: {
        members: { include: { user: { select: { id: true, name: true, email: true, role: true, position: true } } } },
        _count: { select: { tickets: true } },
      },
    });
    await logActivity({ entity: "team", entityId: id, entityLabel: team.name, action: "actualizado" });
    return ok(team);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.team.findUnique({
      where: { id },
      include: { _count: { select: { tickets: true } } },
    });
    if (!existing) return notFound("Equipo no encontrado");
    if (existing._count.tickets > 0) {
      await db.team.update({ where: { id }, data: { active: false } });
      return ok({
        deleted: false,
        deactivated: true,
        reason: `El equipo tiene ${existing._count.tickets} ticket(s) asignados; se desactivó para preservar el historial.`,
      });
    }
    await db.team.delete({ where: { id } });
    await logActivity({ entity: "team", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
