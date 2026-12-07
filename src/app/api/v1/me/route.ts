// Nexo TI — API pública v1: identidad del token · GET /api/v1/me
// Acepta cualquier token válido (sin scope específico). Útil para verificar
// credenciales y ver caducidad/último uso antes de operar.
import { db, ok, serverError } from "@/lib/nexoti/server";
import { requireAnyApiToken } from "@/lib/nexoti/api-auth";

export async function GET(req: Request) {
  try {
    const guard = await requireAnyApiToken(req);
    if (guard instanceof Response) return guard;

    // El guard solo arrastra id/prefijo del token: /me completa la ficha
    // (scopes, caducidad, último uso) directo de la base de datos.
    const token = await db.apiToken.findUnique({
      where: { id: guard.token.id },
      select: { prefix: true, scopes: true, expiresAt: true, lastUsedAt: true },
    });
    if (!token) {
      return Response.json({ error: "Token inválido" }, { status: 401 });
    }
    return ok({
      user: { id: guard.id, name: guard.name, email: guard.email, role: guard.role },
      token: {
        prefix: token.prefix,
        scopes: token.scopes,
        expiresAt: token.expiresAt,
        lastUsedAt: token.lastUsedAt,
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
