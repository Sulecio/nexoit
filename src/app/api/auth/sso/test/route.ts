// Nexo TI — SSO/OIDC: prueba de conectividad · POST /api/auth/sso/test (v4.7)
// Requiere sesión de administrador. Body { issuer } → consulta
// {issuer}/.well-known/openid-configuration (timeout 8 s) y reporta si el
// proveedor responde y qué endpoints anuncia. SIEMPRE responde 200: el
// resultado (incluso el error) es un dato para la UI de configuración.
import { NextRequest } from "next/server";
import { z } from "zod";
import { ok, bad, forbidden, serverError } from "@/lib/nexoti/server";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";

export const dynamic = "force-dynamic";

/** Timeout del descubrimiento OIDC. */
const DISCOVERY_TIMEOUT_MS = 8_000;

const testSchema = z.object({
  issuer: z
    .string({ message: "Ingresa la URL base del proveedor" })
    .trim()
    .min(1, "Ingresa la URL base del proveedor"),
});

export async function POST(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    if (!isAdmin(guard)) return forbidden();

    const parsed = testSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const issuer = parsed.data.issuer.replace(/\/+$/, "");

    // Validación de URL absoluta http/https ANTES de salir a red
    let url: URL;
    try {
      url = new URL(issuer);
    } catch {
      return ok({ ok: false, error: "URL inválida" });
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return ok({ ok: false, error: "La URL debe iniciar con http:// o https://" });
    }

    try {
      const res = await fetch(`${issuer}/.well-known/openid-configuration`, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      });
      if (!res.ok) {
        return ok({ ok: false, error: `El proveedor respondió HTTP ${res.status}` });
      }
      const data = (await res.json().catch(() => null)) as {
        authorization_endpoint?: unknown;
        token_endpoint?: unknown;
      } | null;
      if (!data) {
        return ok({ ok: false, error: "El proveedor no devolvió un documento OIDC válido" });
      }
      return ok({
        ok: true,
        authorization_endpoint: typeof data.authorization_endpoint === "string" ? data.authorization_endpoint : null,
        token_endpoint: typeof data.token_endpoint === "string" ? data.token_endpoint : null,
      });
    } catch (e) {
      const reason = e instanceof Error && e.name === "TimeoutError" ? "Tiempo de espera agotado (8 s)" : e instanceof Error ? e.message : "No se pudo contactar al proveedor";
      return ok({ ok: false, error: reason });
    }
  } catch (e) {
    return serverError(e);
  }
}
