/**
 * Nexo TI — API de bitácora de auditoría (v2.1)
 * GET /api/audit — listado paginado con filtros (requiere sesión).
 */
import { NextRequest } from "next/server";
import { auditStats, readAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, unauthorized, requireAdmin } from "@/lib/nexoti/auth";

export async function GET(req: NextRequest) {
  const guard = requireAdmin(req);
  if (guard instanceof Response) return guard;

  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();

  const sp = req.nextUrl.searchParams;
  const limit = Math.min(200, Math.max(1, Number(sp.get("limit")) || 50));
  const offset = Math.max(0, Number(sp.get("offset")) || 0);
  const q = sp.get("q") ?? undefined;
  const action = sp.get("action") ?? undefined;

  const { entries, total } = readAudit({ limit, offset, q, action });
  const stats = auditStats();
  return Response.json({ entries, total, stats });
}
