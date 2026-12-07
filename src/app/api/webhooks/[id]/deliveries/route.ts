// Nexo TI — Log de entregas de un webhook (v4.6.0 · RF-137) · GET /api/webhooks/[id]/deliveries
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

type Params = { params: Promise<{ id: string }> };

/** GET /api/webhooks/[id]/deliveries?take=50 — más recientes primero (máx 100). */
export async function GET(req: Request, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;

    const webhook = await db.webhook.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    if (!webhook) return notFound("Webhook no encontrado");

    const url = new URL(req.url);
    const takeRaw = Number(url.searchParams.get("take") ?? 50);
    const take = Number.isFinite(takeRaw) ? Math.min(100, Math.max(1, Math.floor(takeRaw))) : 50;

    const data = await db.webhookDelivery.findMany({
      where: { webhookId: id },
      orderBy: { createdAt: "desc" },
      take,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}
