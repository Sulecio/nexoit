// Nexo TI — API del sistema de ayuda: valoraciones de documentos · POST/GET /api/help/feedback
// (v4.8, RF-161) «¿Te sirvió?» al final de cada documento del Centro de ayuda.
//   · POST (sesión): upsert de HelpDocFeedback por (docId, userId) — el voto
//     es mudable y el comentario (≤1000, opcional) viaja en la misma pasada.
//     404 si el docId no existe en el registro en disco.
//   · GET ?docId= (sesión): resumen público del documento (útiles / no útiles),
//     voto+comentario propios y los últimos 50 comentarios con nombre visible
//     (nunca emails: privacidad interna; usuario borrado → «Usuario»).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireSession } from "@/lib/nexoti/auth";
import { obtenerDoc } from "@/lib/nexoti/help/registry";

export const dynamic = "force-dynamic";

const postSchema = z.object({
  docId: z.string().min(1, "Falta el identificador del documento").max(120),
  util: z.boolean(),
  comentario: z
    .string()
    .max(1000, "El comentario no puede superar 1000 caracteres")
    .optional()
    .nullable(),
});

export async function POST(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const parsed = postSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { docId, util } = parsed.data;
    const comentario = parsed.data.comentario?.trim() || null;

    if (!(await obtenerDoc(docId))) return notFound("Documento no encontrado");

    await db.helpDocFeedback.upsert({
      where: { docId_userId: { docId, userId: session.id } },
      update: { util, comentario },
      create: { docId, util, comentario, userId: session.id },
    });
    return ok({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    const docId = new URL(req.url).searchParams.get("docId")?.trim() ?? "";
    if (!docId) return bad("Falta el parámetro docId");
    if (!(await obtenerDoc(docId))) return notFound("Documento no encontrado");

    const filas = await db.helpDocFeedback.findMany({
      where: { docId },
      include: { user: { select: { name: true } } },
    });

    const utiles = filas.filter((f) => f.util).length;
    const noUtiles = filas.length - utiles;
    const propio = filas.find((f) => f.userId === session.id) ?? null;
    const comentarios = filas
      .filter((f) => f.comentario != null)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 50)
      .map((f) => ({
        nombre: f.user?.name?.trim() || "Usuario",
        util: f.util,
        comentario: f.comentario as string,
        createdAt: f.createdAt.toISOString(),
      }));

    return ok({
      utiles,
      noUtiles,
      propio: propio ? { util: propio.util, comentario: propio.comentario } : null,
      comentarios,
    });
  } catch (e) {
    return serverError(e);
  }
}
