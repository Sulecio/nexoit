// Nexo TI — API del sistema de ayuda: valoraciones (agregado admin) · GET /api/admin/help/feedback
// (v4.8, RF-161) Solo administradores. Radiografía de las valoraciones de los
// documentos del Centro de ayuda: resumen global (total, comentarios, % útil) y
// detalle por documento (útiles / no útiles / última actividad + los últimos 50
// comentarios de cada uno, con nombre visible — nunca emails). Los títulos
// salen del registro en disco (join en JS); un docId retirado se reporta como
// «Documento eliminado». Orden: documentos con más valoraciones primero.
import { NextRequest } from "next/server";
import { db, ok, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";
import { listarDocs } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

interface ComentarioAgregado {
  nombre: string;
  util: boolean;
  comentario: string;
  createdAt: string;
}

interface DocAgregado {
  docId: string;
  titulo: string;
  utiles: number;
  noUtiles: number;
  /** Número de feedbacks con comentario (columna de la tabla admin). */
  comentarios: number;
  /** Últimos 50 comentarios del documento (los pinta el diálogo «Ver»). */
  listaComentarios: ComentarioAgregado[];
  /** ISO de la valoración más reciente (updatedAt: refleja cambios de voto). */
  ultima: string;
}

export async function GET(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;

    const [filas, docs] = await Promise.all([
      db.helpDocFeedback.findMany({
        include: { user: { select: { name: true } } },
      }),
      listarDocs(),
    ]);
    const titulos = new Map(docs.map((d) => [d.id, d.titulo || d.id]));

    // ---- Agrupación en memoria (docId → contadores + comentarios) ----
    const porDoc = new Map<string, DocAgregado>();
    for (const f of filas) {
      const nombre = f.user?.name?.trim() || "Usuario";
      let g = porDoc.get(f.docId);
      if (!g) {
        g = {
          docId: f.docId,
          titulo: titulos.get(f.docId) ?? "Documento eliminado",
          utiles: 0,
          noUtiles: 0,
          comentarios: 0,
          listaComentarios: [],
          ultima: f.updatedAt.toISOString(),
        };
        porDoc.set(f.docId, g);
      }
      if (f.util) g.utiles += 1;
      else g.noUtiles += 1;
      if (f.updatedAt.toISOString() > g.ultima) g.ultima = f.updatedAt.toISOString();
      if (f.comentario != null) {
        g.comentarios += 1;
        g.listaComentarios.push({
          nombre,
          util: f.util,
          comentario: f.comentario,
          createdAt: f.createdAt.toISOString(),
        });
      }
    }

    const docsAgregados = [...porDoc.values()]
      .map((g) => ({
        ...g,
        // Últimos primero y tope de 50 por documento.
        listaComentarios: g.listaComentarios
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
          .slice(0, 50),
      }))
      .sort((a, b) => b.utiles + b.noUtiles - (a.utiles + a.noUtiles) || a.docId.localeCompare(b.docId, "es"));

    const totalValoraciones = filas.length;
    const totalUtiles = filas.filter((f) => f.util).length;
    return ok({
      resumen: {
        totalValoraciones,
        totalComentarios: docsAgregados.reduce((n, d) => n + d.comentarios, 0),
        pctUtil: totalValoraciones > 0 ? Math.round((100 * totalUtiles) / totalValoraciones) : 0,
      },
      docs: docsAgregados,
    });
  } catch (e) {
    return serverError(e);
  }
}
