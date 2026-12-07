// Nexo TI — Endpoints de medición de velocidad (v4.1.1, RF-77)
// · GET  /api/diagnostics/speed?bytes=N  → N bytes aleatorios (no comprimibles,
//   no almacenable en caché) para medir BAJADA.
// · POST /api/diagnostics/speed           → sumidero de subida: lee y descarta
//   el cuerpo para medir SUBIDA.
// Patrón autohospedado (LibreSpeed): mide la ruta REAL navegador↔servidor que
// usa la plataforma, sin depender de servicios externos. Solo personal TI.
import { NextRequest } from "next/server";
import { ok, forbidden, bad, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 32 * 1024 * 1024; // 32 MB por bloque
const DEFAULT_BYTES = 2 * 1024 * 1024;

/** Bloque pseudo-aleatorio (no comprimible) del tamaño pedido. */
function makeBuffer(bytes: number): Buffer {
  // Semilla aleatoria de 4 KB replicada: rápido de generar, resistente a gzip
  const seed = Buffer.allocUnsafe(Math.min(4096, bytes));
  for (let i = 0; i < seed.length; i += 6) seed.writeUInt32LE((Math.random() * 0xffffffff) >>> 0, i);
  const out = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i += seed.length) {
    seed.copy(out, i, 0, Math.min(seed.length, bytes - i));
  }
  return out;
}

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (session.role === "solicitante") return forbidden("Medición exclusiva del personal de TI");
    const raw = Number(req.nextUrl.searchParams.get("bytes") ?? DEFAULT_BYTES);
    if (!Number.isFinite(raw) || raw < 1024 || raw > MAX_BYTES) {
      return bad(`bytes debe estar entre 1 KB y ${MAX_BYTES / 1024 / 1024} MB`);
    }
    const bytes = Math.floor(raw);
    const buf = makeBuffer(bytes);
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes),
        "Cache-Control": "no-store, no-transform",
        "Content-Encoding": "identity",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (session.role === "solicitante") return forbidden("Medición exclusiva del personal de TI");
    // Drenar el cuerpo completo = la subida se mide de verdad
    const buf = await req.arrayBuffer();
    return ok({ received: buf.byteLength });
  } catch (e) {
    return serverError(e);
  }
}
