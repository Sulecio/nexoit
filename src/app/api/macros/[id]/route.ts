// Nexo TI — API de macro individual (v4.6.0 · RF-135) · PATCH/DELETE /api/macros/[id]
// Solo admin. PATCH acepta campos opcionales (departmentId null limpia el depto);
// si viene `acciones` se revalida la semántica del repertorio.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin } from "@/lib/nexoti/auth";
import { accionesLoteSchema, validarAccionesLote } from "@/lib/nexoti/bulk-server";

const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener entre 3 y 80 caracteres").max(80).optional(),
  description: z.string().max(300, "La descripción no puede exceder 300 caracteres").nullish(),
  acciones: accionesLoteSchema.optional(),
  departmentId: z.string().nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, description, acciones, departmentId } = parsed.data;

    const existing = await db.macro.findUnique({ where: { id } });
    if (!existing) return notFound("Macro no encontrada");

    if (name && name.trim() !== existing.name) {
      const dup = await db.macro.findUnique({ where: { name: name.trim() } });
      if (dup) {
        return NextResponse.json(
          { error: "Ya existe una macro con ese nombre" },
          { status: 409 }
        );
      }
    }

    if (acciones) {
      const semError = await validarAccionesLote(acciones);
      if (semError) return bad(semError);
    }

    if (departmentId) {
      const depto = await db.department.findUnique({
        where: { id: departmentId },
        select: { id: true },
      });
      if (!depto) return bad("El departamento indicado no existe");
    }

    const macro = await db.macro.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name: name.trim() } : {}),
        ...(description !== undefined ? { description: description ?? null } : {}),
        ...(acciones !== undefined
          ? { acciones: acciones as unknown as Prisma.InputJsonValue }
          : {}),
        ...(departmentId !== undefined ? { departmentId: departmentId ?? null } : {}),
      },
      include: { department: { select: { id: true, name: true } } },
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "actualizar",
      entity: "macro",
      entityId: macro.id,
      details: macro.name,
    });
    return ok(macro);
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
    const existing = await db.macro.findUnique({ where: { id } });
    if (!existing) return notFound("Macro no encontrada");
    await db.macro.delete({ where: { id } });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "eliminar",
      entity: "macro",
      entityId: id,
      details: existing.name,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
