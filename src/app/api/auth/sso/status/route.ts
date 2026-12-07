// Nexo TI — SSO/OIDC: estado público · GET /api/auth/sso/status (v4.7)
// PÚBLICO (sin sesión): la pantalla de login lo consulta para decidir si pinta
// el botón "Iniciar sesión con <nombre>". Solo expone si está activo y el
// nombre visible — JAMÁS issuer, client_id ni client_secret.
import { db, ok, serverError } from "@/lib/nexoti/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [enabledRow, nombreRow] = await Promise.all([
      db.setting.findUnique({ where: { key: "sso_enabled" } }),
      db.setting.findUnique({ where: { key: "sso_nombre" } }),
    ]);
    const enabled = (enabledRow?.value ?? "").trim().toLowerCase() === "true";
    const nombre = nombreRow?.value?.trim() ?? "";
    return ok({ enabled, nombre: enabled && nombre ? nombre : null });
  } catch (e) {
    return serverError(e);
  }
}
