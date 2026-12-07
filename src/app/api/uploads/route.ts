// Nexo TI — Subida de imágenes · POST /api/uploads (v4.1, RF-72/73)
// multipart/form-data { file } → validación magic-bytes → storeUpload
// (pipeline sharp 1600px + miniatura 320 webp + dedupe sha256).
// Solo staff (agente/admin): los solicitantes no suben imágenes.
import { NextRequest } from "next/server";
import { ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { db } from "@/lib/nexoti/server";
import { getSessionFromRequest } from "@/lib/nexoti/auth";
import { MAX_IMAGE_BYTES, detectImageMime, storeUpload } from "@/lib/nexoti/uploads";

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) {
      return Response.json({ error: "No autenticado" }, { status: 401 });
    }
    if (session.role === "solicitante") {
      return Response.json(
        { error: "Solo agentes y administradores pueden subir imágenes" },
        { status: 403 }
      );
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return bad("Adjunta un archivo en el campo «file»");
    if (file.size === 0) return bad("El archivo está vacío");
    if (file.size > MAX_IMAGE_BYTES) return bad("La imagen supera el límite de 5 MB");

    const buf = Buffer.from(await file.arrayBuffer());
    const mime = detectImageMime(buf); // magic bytes: el Content-Type NO se confía
    if (!mime) return bad("Formato no soportado: solo PNG, JPEG, WebP o GIF");

    const stored = await storeUpload({
      buf,
      mime,
      filename: file.name,
      uploadedById: session.id,
    });

    await logActivity({
      entity: "upload",
      entityId: stored.id,
      entityLabel: stored.filename,
      action: stored.deduped ? "re-subida (dedupe sha256)" : "subida",
      details: { mime, size: stored.size, width: stored.width, height: stored.height },
      byUserId: session.id,
    });

    return ok(stored, 201);
  } catch (e) {
    return serverError(e);
  }
}
