// Nexo TI — Bóveda de contraseña remota · PUT/DELETE /api/assets/[id]/remote-vault
// (v5.1, RF-203) Guarda o elimina la contraseña OPCIONAL de acceso remoto del
// activo, cifrada con AES-256-GCM (lib/nexoti/vault.ts). SOLO administrador
// (patrón de rol del repo: no existe permiso fino, blackboard §1.7).
//
// NO existe GET: el valor JAMÁS se expone por API. El técnico lo confirma al
// conectarse — remote-connect lo descifra server-side y lo inyecta como
// ?password= SOLO en el deep link de RustDesk.
//
// PUT    { password } → cifra y guarda en asset.remotePasswordEnc → { ok: true }
// DELETE              → limpia la bóveda (null)                → { ok: true }
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { encryptVault } from "@/lib/nexoti/vault";

const putSchema = z.object({
  // Vacío NO permitido aquí: para no almacenar se usa DELETE (así un PUT
  // parcial nunca borra la bóveda por accidente).
  password: z.string().min(1, "La contraseña no puede estar vacía").max(256),
});

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json().catch(() => null);
    const parsed = putSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const asset = await db.asset.findUnique({ where: { id }, select: { id: true, code: true } });
    if (!asset) return notFound("Activo no encontrado");

    await db.asset.update({
      where: { id },
      data: { remotePasswordEnc: encryptVault(parsed.data.password) },
    });
    // La auditoría registra la ACCIÓN, nunca el secreto ni su payload.
    await logActivity({
      entity: "asset", entityId: id, entityLabel: asset.code,
      action: "boveda_remota:guardada",
    });
    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const asset = await db.asset.findUnique({ where: { id }, select: { id: true, code: true } });
    if (!asset) return notFound("Activo no encontrado");

    await db.asset.update({ where: { id }, data: { remotePasswordEnc: null } });
    await logActivity({
      entity: "asset", entityId: id, entityLabel: asset.code,
      action: "boveda_remota:eliminada",
    });
    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
