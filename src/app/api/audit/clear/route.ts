/**
 * Nexo TI — Vaciado de bitácora de auditoría (v2.1)
 * POST /api/audit/clear — solo administradores, requiere clave maestra.
 */
import { NextRequest } from "next/server";
import { clearAudit, logAudit, verifyMasterKey } from "@/lib/nexoti/audit";
import { forbidden, getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) return forbidden();

  let key = "";
  try {
    const body = (await req.json()) as { key?: string };
    key = typeof body.key === "string" ? body.key : "";
  } catch {
    key = "";
  }
  if (!verifyMasterKey(key)) {
    return Response.json({ error: "Clave maestra incorrecta" }, { status: 403 });
  }

  const removed = clearAudit();
  logAudit({
    user: session.name,
    role: session.role,
    action: "vaciar",
    entity: "auditoría",
    details: `${removed} registros eliminados`,
  });
  return Response.json({ ok: true, removed });
}
