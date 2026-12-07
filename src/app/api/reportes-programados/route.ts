// Nexo TI — API de reportes programados (v4.6.0 · RF-139) · GET/POST /api/reportes-programados
// Envíos periódicos por correo de los informes de la mesa. Solo administradores
// (la lista de destinatarios es información sensible de la organización).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureSeed } from "@/lib/nexoti/seed";
import { proximoEnvio } from "@/lib/nexoti/jobs";

/** 409 con mensaje claro (no existe helper en server.ts para este código). */
function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  reportType: z.enum(["resumen", "agentes", "sla", "backlog"]),
  frecuencia: z.enum(["diaria", "semanal", "mensual"]),
  hora: z.number().int("La hora debe ser un entero 0-23").min(0, "La hora debe estar entre 0 y 23").max(23, "La hora debe estar entre 0 y 23"),
  destinatarios: z
    .array(z.string().email("Correo de destinatario inválido"))
    .min(1, "Se necesita al menos un destinatario")
    .max(10, "Máximo 10 destinatarios"),
  enabled: z.boolean().optional(),
});

/** GET: lista de reportes programados por próxima ejecución. */
export async function GET(req: Request) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();

    const data = await db.scheduledReport.findMany({ orderBy: { nextRunAt: "asc" } });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

/** POST: crea un reporte programado (name único, nextRunAt = próxima hora). */
export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, reportType, frecuencia, hora, destinatarios, enabled } = parsed.data;

    const duplicado = await db.scheduledReport.findUnique({ where: { name } });
    if (duplicado) return conflict(`Ya existe un reporte programado llamado «${name}»`);

    const reporte = await db.scheduledReport.create({
      data: {
        name,
        reportType,
        frecuencia,
        hora,
        destinatarios: destinatarios as unknown as Prisma.InputJsonValue,
        enabled: enabled ?? true,
        // Próxima ocurrencia de la hora (hoy si aún no llega, si no mañana)
        // ajustada por frecuencia (semanal +7 d, mensual +1 mes).
        nextRunAt: proximoEnvio(hora, frecuencia),
        createdById: session.id,
      },
    });

    logAudit({
      user: session.name,
      role: session.role,
      action: "crear",
      entity: "reporte_programado",
      entityId: reporte.id,
      details: `Reporte «${reporte.name}» (${reporte.reportType}/${reporte.frecuencia} a las ${reporte.hora}:00) creado`,
    });

    return ok({ data: reporte });
  } catch (e) {
    return serverError(e);
  }
}
