/**
 * Nexo TI — Cambio de clave maestra de auditoría (v2.2) · POST /api/audit/change-master-key
 * Solo administradores. Exige la clave ACTUAL correcta y una nueva de ≥8 caracteres.
 * La rotación se audita (sin registrar jamás las claves).
 */
import { NextRequest } from "next/server";
import { changeMasterKey, logAudit } from "@/lib/nexoti/audit";
import { forbidden, getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) return forbidden();

  let currentKey = "";
  let newKey = "";
  try {
    const body = (await req.json()) as { currentKey?: string; newKey?: string };
    currentKey = typeof body.currentKey === "string" ? body.currentKey : "";
    newKey = typeof body.newKey === "string" ? body.newKey : "";
  } catch {
    currentKey = "";
  }

  if (!currentKey || !newKey) {
    return Response.json({ error: "Debes indicar la clave actual y la nueva clave" }, { status: 400 });
  }
  if (newKey.length < 8) {
    return Response.json(
      { error: "La nueva clave debe tener al menos 8 caracteres" },
      { status: 400 }
    );
  }
  if (newKey === currentKey) {
    return Response.json({ error: "La nueva clave debe ser distinta de la actual" }, { status: 400 });
  }

  const changed = changeMasterKey(currentKey, newKey);
  if (!changed) {
    return Response.json({ error: "La clave actual no es correcta" }, { status: 403 });
  }

  logAudit({
    user: session.name,
    role: session.role,
    action: "cambiar_clave_maestra",
    entity: "seguridad",
    details: "Clave maestra de auditoría rotada (valores no registrados)",
  });
  return Response.json({ ok: true });
}
