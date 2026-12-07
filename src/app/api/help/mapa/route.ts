// Nexo TI — API del sistema de ayuda: mapa funcional · GET /api/help/mapa
// (v4.5.1, RF-127) Mapa completo (docs/ayuda/_data/mapa-funcional.json).
// Sin mapa aún (T701 en paralelo) → { mapa: null }, nunca un error.
import { NextRequest } from "next/server";
import { ok, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";
import { mapaFuncional } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;

    const mapa = await mapaFuncional();
    return ok({ mapa });
  } catch (e) {
    return serverError(e);
  }
}
