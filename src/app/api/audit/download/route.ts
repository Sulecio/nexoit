/**
 * Nexo TI — Descarga de bitácora de auditoría (v2.1)
 * POST /api/audit/download — solo administradores, requiere clave maestra.
 */
import { NextRequest } from "next/server";
import { auditFileBuffer, logAudit, verifyMasterKey } from "@/lib/nexoti/audit";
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

  const buf = auditFileBuffer();
  logAudit({
    user: session.name,
    role: session.role,
    action: "exportar",
    entity: "auditoría",
    details: "Descarga de bitácora JSON",
  });
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="nexoti-auditoria.json"',
    },
  });
}
