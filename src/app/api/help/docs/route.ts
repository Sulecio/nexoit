// Nexo TI — API del sistema de ayuda: documentos · GET /api/help/docs
// (v4.5.1, RF-127 · v4.7, RF-152) Listado y búsqueda del registro en disco
// (docs/ayuda). Query params opcionales: q (búsqueda con scoring
// multi-término), modulo, tipo, estado, categoria. Con `q` cada doc llega
// ampliado con `score` (número) y `fragmento` (extracto) — RF-152; sin `q`, el
// listado filtrado sin campos extra. Sesión requerida. Sin documentos aún
// (T703 en paralelo) → { docs: [] } — nunca un error.
import { NextRequest } from "next/server";
import { z } from "zod";
import { ok, bad, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";
import { buscarDocs } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  q: z.string().trim().max(120).optional(),
  modulo: z.string().trim().max(60).optional(),
  tipo: z.enum(["usuario", "administracion"]).optional(),
  estado: z.enum(["borrador", "publicado", "desactualizado"]).optional(),
  categoria: z.string().trim().max(40).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;

    const parsed = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Filtros inválidos");
    const { q, ...filtros } = parsed.data;

    // Con q vacía buscarDocs degenera en el listado filtrado (mismo contrato);
    // con q devuelve cada meta ampliado con score/fragmento (RF-152), que ok()
    // serializa tal cual (ok acepta unknown: passthrough sin pérdida).
    const docs = await buscarDocs(q ?? "", filtros);
    return ok({ docs });
  } catch (e) {
    return serverError(e);
  }
}
