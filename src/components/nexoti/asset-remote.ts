"use client";
// Nexo TI — utilidades de acceso remoto del activo (v5.1, RF-200/201/202/203)
// Compartido por la lista (assets-view) y la ficha (asset-detail-tabs):
// el flujo "Conectar" y el "Copiar ID", con los toasts explicando qué pasó.
import { toast } from "sonner";
import { apiPost } from "@/lib/nexoti/api";
import { REMOTE_TOOLS, label } from "@/lib/nexoti/constants";
import type { Asset } from "@/lib/nexoti/types";

/** Respuesta de POST /api/assets/[id]/remote-connect (fuente de verdad: la ruta). */
export interface RemoteConnectResult {
  deepLink: string | null; // rustdesk/anydesk → enlace; teamviewer/otro → null
  remoteId: string;
  tool: string;
  toolNote: string | null; // etiqueta libre cuando tool = "otro"
  hasPassword: boolean; // bóveda activa (el valor JAMÁS viaja)
  idAdvertencia: string | null; // validación suave de formato del ID
  connectionId: string;
}

/**
 * (v5.1) Fila de activo tal como la devuelve GET /api/assets: extiende Asset
 * con los indicadores derivados que añadió la propia ruta (el secreto cifrado
 * y el include crudo de fusión no viajan al cliente).
 */
export type AssetRow = Asset & {
  hasRemotePassword?: boolean;
  mergedIntoCode?: string | null;
};

/** Copia texto al portapapeles con respaldo para contextos no seguros. */
export async function copiarAlPortapapeles(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * "Conectar" (RF-201): POST remote-connect → si hay deep link lo abre (el
 * navegador muestra el diálogo del protocolo); si no (TeamViewer/otro), copia
 * el ID al portapapeles con toast explicando dónde pegarlo. La advertencia
 * suave de formato (idAdvertencia) se muestra como warning, nunca bloquea.
 */
export async function conectarActivoRemoto(
  asset: Pick<Asset, "id" | "code" | "remoteId" | "remoteTool">,
  opts?: { onConectado?: () => void },
): Promise<void> {
  if (!asset.remoteId?.trim()) {
    toast.error("El activo no tiene ID remoto configurado");
    return;
  }
  try {
    const res = await apiPost<RemoteConnectResult>(`/api/assets/${asset.id}/remote-connect`, {});
    if (res.idAdvertencia) toast.warning(res.idAdvertencia);
    if (res.deepLink) {
      // Protocolo personalizado: window.open dispara el diálogo "¿Abrir …?";
      // si el navegador lo bloquea, se navega en la misma pestaña.
      const w = window.open(res.deepLink, "_blank");
      if (!w) window.location.href = res.deepLink;
      toast.success(`Abriendo ${label(REMOTE_TOOLS, res.tool)}…`, {
        description: `ID ${res.remoteId}${res.hasPassword ? " · con contraseña de la bóveda" : ""}`,
      });
    } else {
      const copiado = await copiarAlPortapapeles(res.remoteId);
      if (copiado) {
        toast.info(`ID copiado: pégalo en tu cliente de ${label(REMOTE_TOOLS, res.tool)}`, {
          description: `${label(REMOTE_TOOLS, res.tool)} no admite enlace directo desde el navegador.`,
        });
      } else {
        toast.error(`No se pudo copiar el ID (${res.remoteId}). Cópialo manualmente.`);
      }
    }
    opts?.onConectado?.();
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "No se pudo iniciar la conexión remota");
  }
}

/** "Copiar ID" (RF-200): copia el remoteId con feedback en toast. */
export async function copiarIdRemoto(asset: Pick<Asset, "id" | "code" | "remoteId">): Promise<void> {
  if (!asset.remoteId?.trim()) {
    toast.error("El activo no tiene ID remoto configurado");
    return;
  }
  const ok = await copiarAlPortapapeles(asset.remoteId.trim());
  if (ok) toast.success("ID remoto copiado al portapapeles");
  else toast.error("No se pudo copiar el ID");
}
