// Nexo TI — Tokens de API: revocación (RF-136) y límites de uso (RF-156).
// DELETE /api/tokens/[id] → revocación lógica: marca revokedAt (borrado
//   físico NUNCA: el historial de auditoría conserva la identidad del token
//   por su prefijo). Dueño del token o administrador.
// PATCH  /api/tokens/[id] → ajusta el límite por minuto y la cuota mensual
//   (v4.7, RF-156). Mismo guard que DELETE; 409 si el token está revocado.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, forbidden, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";

type Params = { params: Promise<{ id: string }> };

// v4.7 (RF-156): límites de uso — undefined = no tocar, null = volver al
// valor global (120/min) o dejar el token sin cuota mensual.
const limitsSchema = z.object({
  rateLimitPerMin: z
    .number({ message: "El límite por minuto debe ser un número" })
    .int("El límite por minuto debe ser un número entero")
    .min(1, "El límite por minuto debe estar entre 1 y 600")
    .max(600, "El límite por minuto debe estar entre 1 y 600")
    .nullable()
    .optional(),
  quotaMonthly: z
    .number({ message: "La cuota mensual debe ser un número" })
    .int("La cuota mensual debe ser un número entero")
    .min(1, "La cuota mensual debe ser de al menos 1 llamada")
    .nullable()
    .optional(),
});

// v4.7 (RF-156): ajusta los límites de uso de un token ACTIVO (no revocado).
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;

    const token = await db.apiToken.findUnique({ where: { id } });
    if (!token) return notFound("Token no encontrado");
    if (token.userId !== guard.id && !isAdmin(guard)) {
      return forbidden("Solo el dueño del token o un administrador pueden editar sus límites");
    }
    if (token.revokedAt) {
      return Response.json(
        { error: "El token está revocado: no se pueden editar sus límites" },
        { status: 409 }
      );
    }

    const parsed = limitsSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // undefined conserva el valor actual; null limpia (global / sin cuota).
    const rateLimitPerMin = parsed.data.rateLimitPerMin === undefined
      ? token.rateLimitPerMin
      : parsed.data.rateLimitPerMin;
    const quotaMonthly = parsed.data.quotaMonthly === undefined
      ? token.quotaMonthly
      : parsed.data.quotaMonthly;

    const updated = await db.apiToken.update({
      where: { id },
      data: { rateLimitPerMin, quotaMonthly },
      select: { id: true, rateLimitPerMin: true, quotaMonthly: true },
    });

    const fmtLimite = (v: number | null) => (v === null ? "global" : `${v}/min`);
    const fmtCuota = (v: number | null) => (v === null ? "ilimitada" : `${v}`);
    logAudit({
      user: guard.name,
      role: guard.role,
      action: "cuota_actualizada",
      entity: "apiToken",
      entityId: token.prefix,
      details: `límite/min ${fmtLimite(token.rateLimitPerMin)} → ${fmtLimite(rateLimitPerMin)}; `
        + `cuota ${fmtCuota(token.quotaMonthly)} → ${fmtCuota(quotaMonthly)}`,
    });
    return ok(updated);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;

    const token = await db.apiToken.findUnique({ where: { id } });
    if (!token) return notFound("Token no encontrado");
    if (token.userId !== guard.id && !isAdmin(guard)) {
      return forbidden("Solo el dueño del token o un administrador pueden revocarlo");
    }
    if (token.revokedAt) {
      return Response.json({ error: "El token ya está revocado" }, { status: 409 });
    }

    await db.apiToken.update({ where: { id }, data: { revokedAt: new Date() } });
    logAudit({
      user: guard.name,
      role: guard.role,
      action: "revocar",
      entity: "apiToken",
      entityId: token.prefix,
      details: token.name,
    });
    return ok({ id, revokedAt: new Date().toISOString() });
  } catch (e) {
    return serverError(e);
  }
}
