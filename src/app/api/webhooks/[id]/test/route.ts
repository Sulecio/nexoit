// Nexo TI — Ping de prueba de webhook (v4.6.0 · RF-137) · POST /api/webhooks/[id]/test
//
// Envía un payload de prueba { evento: "test", ticket: null } firmado con el
// secret del webhook, con AWAIT y timeout de 10 s, y crea la WebhookDelivery
// con evento "test" para dejar huella del ping. La respuesta de la API es
// SIEMPRE 200 con el resultado ({ ok, status, snippet, firma }): que el
// destino rechace el ping es un resultado válido, no un error de la ruta.
import { NextRequest } from "next/server";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { enviarPruebaWebhook } from "@/lib/nexoti/webhooks";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;

    const existing = await db.webhook.findUnique({ where: { id } });
    if (!existing) return notFound("Webhook no encontrado");

    const resultado = await enviarPruebaWebhook(id);

    logAudit({
      user: session.name,
      role: session.role,
      action: "probar",
      entity: "webhook",
      entityId: id,
      details: `Ping a «${existing.name}» (${existing.url}): ${
        resultado.ok ? `entregado (HTTP ${resultado.status})` : "falló"
      }`,
    });

    return ok(resultado);
  } catch (e) {
    return serverError(e);
  }
}
