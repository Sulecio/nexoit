// Nexo TI — Acción sobre una fusión sugerida/aplicada (v5.1, RF-197/198)
// PATCH /api/inventory/merges/[id] (admin/root) { action } →
//  - "aprobar":  aplica la fusión del par sugerido con modo "manual" y el
//                revisor de sesión (fusion.applyMerge sobre survivor+absorbed),
//                actualizando EL MISMO registro a "aplicado" (no crea otro).
//  - "rechazar": marca el MergeLog "rechazado" (el activo descubierto queda
//                como activo normal, sin fusionar).
//  - "revertir": un-merge (fusion.revertMerge) — restaura el beforeJson del
//                survivor y el absorbed vuelve a ser candidato normal.
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { applyMerge, revertMerge } from "@/lib/nexoti/inventory/fusion";

const actionSchema = z.object({
  action: z.enum(["aprobar", "rechazar", "revertir"]),
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = actionSchema.safeParse(body);
    if (!parsed.success) return bad("Acción no válida: se espera aprobar | rechazar | revertir");

    const log = await db.mergeLog.findUnique({
      where: { id },
      include: {
        survivor: { select: { id: true, code: true } },
        absorbed: { select: { id: true, code: true } },
      },
    });
    if (!log) return notFound("Registro de fusión no encontrado");

    try {
      if (parsed.data.action === "aprobar") {
        if (log.state !== "sugerido") {
          return bad(`Solo se puede aprobar una fusión sugerida (estado actual: ${log.state})`);
        }
        // Aplica el par del MergeLog y ACTUALIZA el mismo registro (no crea uno
        // nuevo): score/rules originales se conservan, beforeJson se refresca
        // con el estado previo real del survivor al momento de aprobar.
        const aplicado = await applyMerge(log.survivorId, log.absorbedId, "manual", session.id, {
          mergeLogId: log.id,
        });
        await logActivity({
          entity: "merge", entityId: log.id,
          entityLabel: `${log.survivor.code} ← ${log.absorbed.code}`,
          action: "fusion_aprobada", details: { score: log.score }, byUserId: session.id,
        });
        return ok(aplicado);
      }

      if (parsed.data.action === "rechazar") {
        if (log.state !== "sugerido") {
          return bad(`Solo se puede rechazar una fusión sugerida (estado actual: ${log.state})`);
        }
        const rechazado = await db.mergeLog.update({
          where: { id: log.id },
          data: { state: "rechazado", reviewedById: session.id },
        });
        await logActivity({
          entity: "merge", entityId: log.id,
          entityLabel: `${log.survivor.code} ← ${log.absorbed.code}`,
          action: "fusion_rechazada", details: { score: log.score }, byUserId: session.id,
        });
        return ok(rechazado);
      }

      // revertir (un-merge)
      if (log.state !== "aplicado") {
        return bad(`Solo se puede revertir una fusión aplicada (estado actual: ${log.state})`);
      }
      const revertido = await revertMerge(log.id);
      await logActivity({
        entity: "merge", entityId: log.id,
        entityLabel: `${log.survivor.code} ← ${log.absorbed.code}`,
        action: "fusion_revertida", byUserId: session.id,
      });
      return ok(revertido);
    } catch (e) {
      // Errores de negocio del motor de fusión (par inexistente, beforeJson
      // corrupto…): 400 con el mensaje claro, no 500.
      return bad(e instanceof Error ? e.message : "No se pudo ejecutar la acción de fusión");
    }
  } catch (e) {
    return serverError(e);
  }
}
