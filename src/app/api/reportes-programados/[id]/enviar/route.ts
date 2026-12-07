// Nexo TI — Envío inmediato de reporte · POST /api/reportes-programados/[id]/enviar
// (v4.6.0 · RF-139) Genera y envía el reporte AHORA (sin esperar nextRunAt,
// sin importar `enabled`) y marca lastRunAt. nextRunAt NO se toca: la cadencia
// programada se conserva.
import { NextRequest } from "next/server";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureSeed } from "@/lib/nexoti/seed";
import { generarYEnviarReporte } from "@/lib/nexoti/reportes";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();
    const { id } = await params;

    const reporte = await db.scheduledReport.findUnique({ where: { id } });
    if (!reporte) return notFound("Reporte programado no encontrado");

    const resultado = await generarYEnviarReporte(reporte);
    await db.scheduledReport.update({ where: { id }, data: { lastRunAt: new Date() } });

    logAudit({
      user: session.name,
      role: session.role,
      action: "exportar",
      entity: "reporte_programado",
      entityId: id,
      details: `Reporte «${reporte.name}» enviado manualmente: ${resultado.enviados} correo(s), ${resultado.simulados} simulado(s)`,
    });

    return ok({ ok: true, enviados: resultado.enviados, simulados: resultado.simulados });
  } catch (e) {
    return serverError(e);
  }
}
