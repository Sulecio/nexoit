// Nexo TI — API de monedas · GET/POST /api/currencies
// GET  → monedas activas primero (para selects) con conteos de uso
// POST → agrega una moneda del catálogo mundial
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

const createSchema = z.object({
  code: z.string().regex(/^[A-Za-z]{3}$/, "El código debe tener 3 letras (ISO 4217)"),
  name: z.string().min(2, "El nombre es obligatorio").max(60),
  symbol: z.string().min(1, "El símbolo es obligatorio").max(8),
  rate: z.number().positive().default(1),
  decimals: z.number().int().min(0).max(4).default(2),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const [currencies, assetUses, contractUses, licenseUses] = await Promise.all([
      db.currency.findMany({ orderBy: [{ active: "desc" }, { sortOrder: "asc" }, { code: "asc" }] }),
      db.asset.groupBy({ by: ["currency"], _count: { _all: true } }),
      db.contract.groupBy({ by: ["currency"], _count: { _all: true } }),
      db.license.groupBy({ by: ["currency"], _count: { _all: true } }),
    ]);
    const usage: Record<string, number> = {};
    for (const g of [...assetUses, ...contractUses, ...licenseUses]) {
      usage[g.currency] = (usage[g.currency] ?? 0) + g._count._all;
    }
    return ok({
      data: currencies.map((c) => ({ ...c, usage: usage[c.code] ?? 0 })),
      total: currencies.length,
      defaultCode: currencies.find((c) => c.isDefault)?.code ?? "GTQ",
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const session = getSessionFromRequest(req);
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const code = parsed.data.code.toUpperCase();
    const existing = await db.currency.findUnique({ where: { code } });
    if (existing) {
      if (existing.active) return bad(`La moneda ${code} ya existe y está activa`);
      // reactivar
      const updated = await db.currency.update({
        where: { code },
        data: { active: true, name: parsed.data.name, symbol: parsed.data.symbol, rate: parsed.data.rate, decimals: parsed.data.decimals },
      });
      logAudit({
        user: session?.name ?? "sistema",
        role: session?.role ?? "sistema",
        action: "actualizar",
        entity: "moneda",
        entityId: code,
        details: `${code} reactivada`,
      });
      return ok(updated, 201);
    }
    const count = await db.currency.count();
    const currency = await db.currency.create({
      data: {
        code,
        name: parsed.data.name,
        symbol: parsed.data.symbol,
        rate: parsed.data.rate,
        decimals: parsed.data.decimals,
        sortOrder: count + 10,
      },
    });
    await logActivity({
      entity: "currency",
      entityId: currency.id,
      entityLabel: `${code} · ${currency.name}`,
      action: "creado",
      details: { code, name: currency.name },
    });
    logAudit({
      user: session?.name ?? "sistema",
      role: session?.role ?? "sistema",
      action: "crear",
      entity: "moneda",
      entityId: code,
      details: `${code} · ${currency.name}`,
    });
    return ok(currency, 201);
  } catch (e) {
    return serverError(e);
  }
}
