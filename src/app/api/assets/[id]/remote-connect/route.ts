// Nexo TI — Conexión remota al activo · POST /api/assets/[id]/remote-connect
// (v5.1, RF-201 + RF-202) Audita la intención de conexión (RemoteConnectionLog:
// userId de sesión, tool del activo, origin, result "iniciada") y devuelve el
// deep link si la herramienta lo soporta (REMOTE_DEEP_LINKS):
//   - rustdesk → rustdesk://connection/new/<ID> · anydesk → anydesk://<ID>
//   - teamviewer / otro → SIN deepLink confiable: la UI hace "Copiar ID".
//
// BÓVEDA (RF-203): si el activo tiene remotePasswordEnc y la herramienta es
// rustdesk, la contraseña se descifra AQUÍ (server-side, vault.ts AES-256-GCM)
// y se agrega ?password=<pwd> al deep link (formato §3.6 del blackboard). El
// resto de herramientas NO recibe contraseña en URL (AnyDesk no la soporta y
// TeamViewer/otro ni siquiera tienen deep link). El valor cifrado NUNCA se
// expone fuera del enlace que abre el cliente local del técnico.
//
// Permiso: sesión de personal TI (requireStaff — mismo gate que ver activos;
// no existe permiso fino `activo.conectar_remoto`, ver blackboard §1.7).
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireStaff } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { REMOTE_DEEP_LINKS, REMOTE_ID_PATTERNS } from "@/lib/nexoti/constants";
import { decryptVault } from "@/lib/nexoti/vault";

const originSchema = z.object({
  origin: z.enum(["deep_link", "web"]).default("deep_link"),
});

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const parsed = originSchema.safeParse(body);
    if (!parsed.success) return bad("origin debe ser «deep_link» o «web»");

    const asset = await db.asset.findUnique({
      where: { id },
      select: {
        id: true, code: true,
        remoteTool: true, remoteId: true, remoteToolNote: true, remotePasswordEnc: true,
      },
    });
    if (!asset) return notFound("Activo no encontrado");
    if (!asset.remoteId?.trim()) {
      return bad("El activo no tiene ID de conexión remota configurado (remoteId)");
    }

    const tool = asset.remoteTool ?? "otro";
    const remoteId = asset.remoteId.trim();

    // (RF-202) Auditoría ANTES de responder: la intención de conexión queda
    // registrada aunque el cliente final no pueda abrir el deep link.
    const conexion = await db.remoteConnectionLog.create({
      data: {
        assetId: id,
        userId: guard.id,
        tool,
        origin: parsed.data.origin,
        result: "iniciada",
      },
    });

    // (RF-201) Deep link solo para herramientas con protocolo confiable.
    const generador = REMOTE_DEEP_LINKS[tool];
    let deepLink = generador ? generador(remoteId) : null;

    // (v5.1, RF-203) Bóveda → ?password= SOLO en el deep link de RustDesk.
    // Descifrado tolerante: payload corrupto/clave rotada → null → el enlace
    // sale sin contraseña y el técnico la escribe en su cliente.
    if (deepLink && asset.remotePasswordEnc && tool === "rustdesk") {
      const pwd = decryptVault(asset.remotePasswordEnc);
      if (pwd) deepLink = `${deepLink}?password=${encodeURIComponent(pwd)}`;
    }

    // Aviso suave de formato de ID (no bloquea; spec §3.6).
    const patron = REMOTE_ID_PATTERNS[tool];
    const idAdvertencia =
      patron && !patron.pattern.test(remoteId)
        ? `El ID no coincide con el formato esperado de ${tool} (${patron.hint}) — verifícalo antes de conectarte`
        : null;

    await logActivity({
      entity: "asset", entityId: id, entityLabel: asset.code,
      action: "conexion_remota", details: { tool, origin: parsed.data.origin, remoteId },
    });

    return ok({
      deepLink,               // string | null (teamviewer/otro → null → "Copiar ID")
      remoteId,
      tool,
      toolNote: asset.remoteToolNote ?? null, // etiqueta libre cuando tool = "otro"
      hasPassword: Boolean(asset.remotePasswordEnc), // true si hay bóveda; valor NUNCA expuesto
      idAdvertencia,          // aviso suave de formato, null si el ID calza
      connectionId: conexion.id,
    });
  } catch (e) {
    return serverError(e);
  }
}
