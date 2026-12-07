// Nexo TI — Ejecución de trabajos programados · POST /api/jobs/run (v4.6.0 · RF-142)
//
// Origen aceptado (en orden de preferencia):
//   1. Token de API personal con alcance "jobs:run" (Authorization: Bearer nexoti_...)
//   2. Token de servicio del archivo db/security/jobs-token (email-gateway / cron)
//   3. Sesión de personal TI (admin o agente) por cookie o Bearer de sesión
//
// La autenticación por token de servicio permite que el mini-servicio
// email-gateway dispare el orquestador cada minuto sin credenciales de usuario.
import { ok, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";
import { requireApiToken, verifyServiceToken } from "@/lib/nexoti/api-auth";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureSeed } from "@/lib/nexoti/seed";
import { runScheduledJobs } from "@/lib/nexoti/jobs";

export async function POST(req: Request) {
  try {
    // El bootstrap asegura db/security/jobs-token ANTES de validar: en un
    // arranque frío el gateway podría llegar antes que cualquier otra ruta.
    await ensureSeed();

    let auditor = { user: "sistema", role: "sistema" };

    const authHeader = req.headers.get("authorization") ?? "";
    if (authHeader.startsWith("Bearer nexoti_")) {
      // Token de API personal: exige el alcance jobs:run (401/403/429 si falla).
      const guard = await requireApiToken(req, "jobs:run");
      if (guard instanceof Response) return guard;
      auditor = { user: guard.name, role: `${guard.role}+api` };
    } else if (verifyServiceToken(req)) {
      // Token de servicio (gateway): verificado timing-safe contra el archivo.
    } else {
      const guard = requireStaff(req);
      if (guard instanceof Response) return guard;
      auditor = { user: guard.name, role: guard.role };
    }

    const result = await runScheduledJobs();

    logAudit({
      user: auditor.user,
      role: auditor.role,
      action: "jobs",
      entity: "sistema",
      details:
        `sla escalados: ${result.sla.escalados}; auto-cierre: ${result.autocierre.cerrados} ` +
        `(${result.autocierre.avisados} avisos); recurrencias: ${result.recurrencias.creados}; ` +
        `reportes: ${result.reportes.enviados}; webhooks: ${result.webhooks.reintentados}` +
        (result.errores.length > 0 ? `; errores: ${result.errores.join(" | ")}` : ""),
    });

    return ok(result);
  } catch (e) {
    return serverError(e);
  }
}
