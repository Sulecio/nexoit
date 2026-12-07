// Nexo TI — API del sistema de ayuda: glosario · GET /api/help/glosario
// (v4.5.1, RF-127) Términos de docs/ayuda/_data/glosario.json, filtrables
// por módulo del mapa (?modulo=tickets). Sin glosario aún → { terminos: [] }.
import { NextRequest } from "next/server";
import { z } from "zod";
import { ok, bad, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";
import { glosario } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  modulo: z.string().trim().max(60).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;

    const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Filtros inválidos");

    const terminos = await glosario(parsed.data.modulo || null);
    return ok({ terminos });
  } catch (e) {
    return serverError(e);
  }
}
