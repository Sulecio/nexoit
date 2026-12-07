// Nexo TI — Servido de imágenes y documentos · GET /api/files/[id]
// (v4.1, RF-72/73; v4.4.6 RF-117: doble raíz images|files)
// Lectura por URL no adivinable (cuid 25 chars): posesión del URL = acceso,
// el mismo modelo de las URLs firmadas de S3/CDN — necesario para que las
// imágenes de artículos KB y los adjuntos de tickets del portal se vean sin
// sesión (ver ADR). El contenido es INMUTABLE para un id (direccionado por
// sha256): ETag + 304 + Cache-Control 1 año → el navegador nunca vuelve a
// pedirlo. Los documentos de riesgo (doc/xls) se sirven como attachment para
// que el navegador no los ejecute; pdf/txt/csv/log e imágenes van inline.
import { NextRequest, NextResponse } from "next/server";
import { db, notFound, serverError } from "@/lib/nexoti/server";
import { readStoredImage, readStoredFile } from "@/lib/nexoti/uploads";

type Params = { params: Promise<{ id: string }> };

/** MIME que el navegador puede mostrar inline sin riesgo de ejecución. */
const INLINE_SAFE = new Set([
  "application/pdf",
  "text/plain",
  "text/csv",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const row = await db.upload.findUnique({ where: { id } });
    if (!row) return notFound("Archivo no encontrado");

    const variant = req.nextUrl.searchParams.get("variant");
    const isThumb = variant === "thumb";
    const isGeneric = row.storage === "files";

    // Documentos genéricos (v4.4.6): sin miniaturas, disposición según riesgo
    if (isGeneric) {
      const data = await readStoredFile(row.path);
      if (!data) return notFound("Archivo no disponible en almacenamiento");
      const etag = `"${row.sha256}"`;
      if (req.headers.get("if-none-match") === etag) {
        return new NextResponse(null, { status: 304, headers: { ETag: etag } });
      }
      const inline = INLINE_SAFE.has(row.mime);
      return new NextResponse(new Uint8Array(data), {
        status: 200,
        headers: {
          "Content-Type": row.mime,
          "Content-Length": String(data.length),
          "Cache-Control": "public, max-age=31536000, immutable",
          ETag: etag,
          "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${row.filename}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // Imágenes (pipeline sharp): miniatura opcional
    const rel = isThumb ? (row.thumbPath ?? row.path) : row.path;
    const data = await readStoredImage(rel);
    if (!data) return notFound("Archivo no disponible en almacenamiento");

    const etag = `"${row.sha256}${isThumb ? "-t" : ""}"`;
    if (req.headers.get("if-none-match") === etag) {
      return new NextResponse(null, { status: 304, headers: { ETag: etag } });
    }

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": isThumb && row.thumbPath ? "image/webp" : row.mime,
        "Content-Length": String(data.length),
        "Cache-Control": "public, max-age=31536000, immutable",
        ETag: etag,
        "Content-Disposition": `inline; filename="${row.filename}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
