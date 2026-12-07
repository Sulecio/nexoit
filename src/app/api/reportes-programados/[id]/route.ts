// Nexo TI — API de reporte programado individual (v4.6.0 · RF-139) · PATCH/DELETE /api/reportes-programados/[id]
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureSeed } from "@/lib/nexoti/seed";
import { proximoEnvio } from "@/lib/nexoti/jobs";

type Params = { params: Promise<{ id: string }> };

/** 409 con mensaje claro (no existe helper en server.ts para este código). */
function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

// Espejo parcial del esquema de POST: todo opcional para PATCH.
const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80).optional(),
  reportType: z.enum(["resumen", "agentes", "sla", "backlog"]).optional(),
  frecuencia: z.enum(["diaria", "semanal", "mensual"]).optional(),
  hora: z
    .number()
    .int("La hora debe ser un entero 0-23")
    .min(0, "La hora debe estar entre 0 y 23")
    .max(23, "La hora debe estar entre 0 y 23")
    .optional(),
  destinatarios: z
    .array(z.string().email("Correo de destinatario inválido"))
    .min(1, "Se necesita al menos un destinatario")
    .max(10, "Máximo 10 destinatarios")
    .optional(),
  enabled: z.boolean().optional(),
});

/** PATCH: actualiza campos presentes; recalcula nextRunAt si cambia hora/frecuencia. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();
    const { id } = await params;

    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, reportType, frecuencia, hora, destinatarios, enabled } = parsed.data;

    const existing = await db.scheduledReport.findUnique({ where: { id } });
    if (!existing) return notFound("Reporte programado no encontrado");

    if (name && name !== existing.name) {
      const duplicado = await db.scheduledReport.findUnique({ where: { name } });
      if (duplicado) return conflict(`Ya existe un reporte programado llamado «${name}»`);
    }

    const data: Prisma.ScheduledReportUpdateInput = {};
    if (name !== undefined) data.name = name;
    if (reportType !== undefined) data.reportType = reportType;
    if (frecuencia !== undefined) data.frecuencia = frecuencia;
    if (hora !== undefined) data.hora = hora;
    if (destinatarios !== undefined) data.destinatarios = destinatarios as unknown as Prisma.InputJsonValue;
    if (enabled !== undefined) data.enabled = enabled;

    // Mismo criterio que POST: la programación se recalcula desde ahora.
    if (hora !== undefined || frecuencia !== undefined) {
      const frec = frecuencia ?? existing.frecuencia;
      const frecValida: "diaria" | "semanal" | "mensual" =
        frec === "semanal" || frec === "mensual" ? frec : "diaria"; // valor corrupto en BD → diaria
      data.nextRunAt = proximoEnvio(hora ?? existing.hora, frecValida);
    }

    try {
      const reporte = await db.scheduledReport.update({ where: { id }, data });

      logAudit({
        user: session.name,
        role: session.role,
        action: "actualizar",
        entity: "reporte_programado",
        entityId: id,
        details: `Reporte «${reporte.name}» actualizado${enabled !== undefined ? ` (enabled=${enabled})` : ""}`,
      });

      return ok({ data: reporte });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return conflict(`Ya existe un reporte programado llamado «${name}»`);
      }
      throw e;
    }
  } catch (e) {
    return serverError(e);
  }
}

/** DELETE: elimina el reporte programado. */
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();
    const { id } = await params;

    const existing = await db.scheduledReport.findUnique({ where: { id } });
    if (!existing) return notFound("Reporte programado no encontrado");

    await db.scheduledReport.delete({ where: { id } });

    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "reporte_programado",
      entityId: id,
      details: `Reporte «${existing.name}» eliminado`,
    });

    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
