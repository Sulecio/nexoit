// Nexo TI — API de webhook individual (v4.6.0 · RF-137) · PATCH/DELETE /api/webhooks/[id]
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { EVENTOS_WEBHOOK_VALIDOS } from "@/lib/nexoti/automation/types";
import { assertPublicHttpUrl } from "@/lib/nexoti/webhooks";

type Params = { params: Promise<{ id: string }> };

/** 409 con mensaje claro (no existe helper en server.ts para este código). */
function conflict(error: string) {
  return NextResponse.json({ error }, { status: 409 });
}

const urlSchema = z.string().refine(
  (v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  },
  { message: "La URL debe ser válida y usar protocolo http o https" }
);

// El secret NO es editable por PATCH: rotarlo requiere recrear el webhook.
const updateSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80).optional(),
  url: urlSchema.optional(),
  events: z
    .array(z.enum(EVENTOS_WEBHOOK_VALIDOS))
    .min(1, "Selecciona al menos un evento")
    .max(4, "Máximo 4 eventos")
    .optional(),
  enabled: z.boolean().optional(),
  description: z.string().max(300).nullish(),
});

/** PATCH: actualiza campos presentes (nunca el secret). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;

    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { name, url, events, enabled, description } = parsed.data;

    const existing = await db.webhook.findUnique({ where: { id } });
    if (!existing) return notFound("Webhook no encontrado");

    if (name && name !== existing.name) {
      const duplicado = await db.webhook.findFirst({ where: { name } });
      if (duplicado) return conflict(`Ya existe un webhook llamado «${name}»`);
    }

    const data: Prisma.WebhookUpdateInput = {};
    if (name !== undefined) data.name = name;
    // (v5.0.1, RS-18) Misma guarda SSRF del alta cuando se EDITA la URL: la
    // nueva dirección tampoco puede apuntar a la red interna.
    if (url !== undefined) {
      const chequeo = await assertPublicHttpUrl(url);
      if (!chequeo.ok) return bad(chequeo.error);
      data.url = url;
    }
    if (enabled !== undefined) data.enabled = enabled;
    if (description !== undefined) data.description = description ?? null;
    if (events !== undefined) data.events = [...new Set(events)] as unknown as Prisma.InputJsonValue;

    try {
      const webhook = await db.webhook.update({ where: { id }, data });
      logAudit({
        user: session.name,
        role: session.role,
        action: "actualizar",
        entity: "webhook",
        entityId: id,
        details: `Webhook «${webhook.name}» actualizado`,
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

/** DELETE: elimina el webhook (sus entregas van en Cascade). */
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;

    const existing = await db.webhook.findUnique({ where: { id } });
    if (!existing) return notFound("Webhook no encontrado");

    await db.webhook.delete({ where: { id } });
    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "webhook",
      entityId: id,
      details: `Webhook «${existing.name}» eliminado (${existing.url})`,
    });
    return ok({ ok: true, id });
  } catch (e) {
    return serverError(e);
  }
}
