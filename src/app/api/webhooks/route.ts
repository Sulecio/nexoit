// Nexo TI — API de webhooks salientes (v4.6.0 · RF-137) · GET/POST /api/webhooks
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { EVENTOS_WEBHOOK_VALIDOS } from "@/lib/nexoti/automation/types";
import { assertPublicHttpUrl } from "@/lib/nexoti/webhooks";

/** 409 con mensaje claro (no existe helper en server.ts para este código). */
function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  url: z.string().refine(
    (v) => {
      try {
        const u = new URL(v);
        return u.protocol === "http:" || u.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "La URL debe ser válida y usar protocolo http o https" }
  ),
  events: z
    .array(z.enum(EVENTOS_WEBHOOK_VALIDOS))
    .min(1, "Selecciona al menos un evento")
    .max(4, "Máximo 4 eventos"),
  enabled: z.boolean().optional(),
  description: z.string().max(300).nullish(),
});

/** GET: lista de webhooks + resumen de entregas pendientes/fallidas (groupBy). */
export async function GET(req: Request) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;

    const webhooks = await db.webhook.findMany({
      orderBy: { createdAt: "desc" },
    });

    // Conteo barato en una sola consulta: pendientes y fallidas por webhook.
    const conteos = await db.webhookDelivery.groupBy({
      by: ["webhookId", "status"],
      where: { status: { in: ["pendiente", "fallido"] } },
      _count: { _all: true },
    });
    const pendientes = new Map<string, number>();
    const fallidas = new Map<string, number>();
    for (const fila of conteos) {
      const destino = fila.status === "pendiente" ? pendientes : fallidas;
      destino.set(fila.webhookId, (destino.get(fila.webhookId) ?? 0) + fila._count._all);
    }

    const data = webhooks.map((w) => ({
      ...w,
      pendientes: pendientes.get(w.id) ?? 0,
      fallidas: fallidas.get(w.id) ?? 0,
    }));
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

/** POST: crea un webhook con secret autogenerado (32 hex, mostrado al admin). */
export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, url, events, enabled, description } = parsed.data;

    // (v5.0.1, RS-18) Guarda SSRF en el ALTA: además del protocolo http(s) que
    // valida zod, la URL no puede apuntar a la red interna (IP literal
    // privada/reservada, localhost, *.local/*.internal o dominio que resuelva
    // por DNS a una IP privada). La entrega revalida antes de cada envío.
    const chequeo = await assertPublicHttpUrl(url);
    if (!chequeo.ok) return bad(chequeo.error);

    const duplicado = await db.webhook.findFirst({ where: { name } });
    if (duplicado) {
      return conflict(`Ya existe un webhook llamado «${name}»`);
    }

    const secret = randomBytes(16).toString("hex");
    const eventos = [...new Set(events)]; // sin duplicados

    try {
      const webhook = await db.webhook.create({
        data: {
          name,
          url,
          secret,
          events: eventos as unknown as Prisma.InputJsonValue,
          enabled: enabled ?? true,
          description: description ?? null,
          createdById: session.id,
        },
      });
      logAudit({
        user: session.name,
        role: session.role,
        action: "crear",
        entity: "webhook",
        entityId: webhook.id,
        details: `Webhook «${webhook.name}» → ${webhook.url} [${eventos.join(", ")}]`,
      });
      return ok({ data: webhook });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return conflict(`Ya existe un webhook llamado «${name}»`);
      }
      throw e;
    }
  } catch (e) {
    return serverError(e);
  }
}
