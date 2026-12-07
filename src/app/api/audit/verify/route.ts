/**
 * Nexo TI — Verificación de clave maestra de auditoría (v2.1)
 * POST /api/audit/verify — solo administradores. La clave jamás se registra.
 */
import { NextRequest } from "next/server";
import { verifyMasterKey } from "@/lib/nexoti/audit";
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
  return Response.json({ ok: verifyMasterKey(key) });
}
