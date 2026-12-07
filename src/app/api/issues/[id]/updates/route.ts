// Nexo TI — API de actualizaciones de un issue · POST /api/issues/[id]/updates
// Agrega una actualización al historial; si status="resuelto" fija resolvedAt
// y en cualquier caso sincroniza el estado del issue.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  status: z.enum(["investigando", "identificado", "monitoreando", "resuelto"]),
  message: z.string().min(3, "El mensaje debe tener al menos 3 caracteres").max(2000),
});

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const issue = await db.issue.findUnique({ where: { id } });
    if (!issue) return notFound("Incidencia no encontrada");

    const update = await db.issueUpdate.create({
      data: { issueId: id, status: parsed.data.status, message: parsed.data.message },
    });
    await db.issue.update({
      where: { id },
      data: {
        status: parsed.data.status,
        resolvedAt: parsed.data.status === "resuelto" ? issue.resolvedAt ?? new Date() : null,
      },
    });
    return ok(update, 201);
  } catch (e) {
    return serverError(e);
  }
}
