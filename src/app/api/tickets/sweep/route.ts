// Nexo TI — Barrido de SLA · POST /api/tickets/sweep
// Ejecutado por el email-gateway cada minuto: marca tickets vencidos,
// escala prioridad y notifica (automatización estilo osTicket cron).
import { ok, serverError } from "@/lib/nexoti/server";
import { sweepSla } from "@/lib/nexoti/helpdesk";
import { ensureSeed } from "@/lib/nexoti/seed";
import { requireStaff } from "@/lib/nexoti/auth";

export async function POST(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const result = await sweepSla();
    return ok(result);
  } catch (e) {
    return serverError(e);
  }
}
