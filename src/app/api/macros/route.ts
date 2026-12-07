// Nexo TI — API de macros de lote (v4.6.0 · RF-135) · GET/POST /api/macros
// GET  lista macros (todo el personal TI; el departmentId es informativo en UI)
// POST crea macro (solo admin) con repertorio validado semánticamente
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import { accionesLoteSchema, validarAccionesLote } from "@/lib/nexoti/bulk-server";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener entre 3 y 80 caracteres").max(80),
  description: z.string().max(300, "La descripción no puede exceder 300 caracteres").nullish(),
  acciones: accionesLoteSchema,
  departmentId: z.string().nullish(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.macro.findMany({
      orderBy: { name: "asc" },
      include: { department: { select: { id: true, name: true } } },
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
    const session = getSessionFromRequest(req);
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // Nombre único (índice unique del modelo → 409 explícito y legible)
    const name = parsed.data.name.trim();
    const dup = await db.macro.findUnique({ where: { name } });
    if (dup) {
      return NextResponse.json(
        { error: "Ya existe una macro con ese nombre" },
        { status: 409 }
      );
    }

    // Semántica del repertorio: igual que en la ejecución del lote (enums
    // válidos, agente staff activo, equipo existente) — se validan ANTES de
    // guardar para que la macro no nazca corrupta.
    const semError = await validarAccionesLote(parsed.data.acciones);
    if (semError) return bad(semError);

    if (parsed.data.departmentId) {
      const depto = await db.department.findUnique({
        where: { id: parsed.data.departmentId },
        select: { id: true },
      });
      if (!depto) return bad("El departamento indicado no existe");
    }

    const macro = await db.macro.create({
      data: {
        name,
        description: parsed.data.description ?? null,
        acciones: parsed.data.acciones as unknown as Prisma.InputJsonValue,
        departmentId: parsed.data.departmentId ?? null,
        createdById: session?.id ?? null,
      },
      include: { department: { select: { id: true, name: true } } },
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "macro",
      entityId: macro.id,
      details: macro.name,
    });
    // La matriz de aceptación del RF-135 especifica 200 (no 201) para el alta.
    return ok(macro);
  } catch (e) {
    return serverError(e);
  }
}
