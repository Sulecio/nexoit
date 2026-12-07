// Nexo TI — API de licencias · GET/POST /api/licenses
// GET ?q=&type=&supplierId= → { data, total } · q busca en softwareName, notes
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import {
  db, ok, bad, serverError, logActivity, parseDate, contains, currencyError,
} from "@/lib/nexoti/server";

const LICENSE_TYPE_VALUES = ["por_dispositivo", "por_usuario", "volumen", "open_source"] as const;
// (v4.0) moneda validada contra el catálogo dinámico (currencyError) — no enum fijo

const createSchema = z.object({
  softwareName: z.string().min(2, "El nombre del software debe tener al menos 2 caracteres").max(160),
  type: z.enum(LICENSE_TYPE_VALUES, { message: "Tipo de licencia no válido" }),
  totalSeats: z.number().int("El total de asientos debe ser entero").min(1, "Debe haber al menos 1 asiento"),
  usedSeats: z.number().int("Los asientos usados deben ser enteros").min(0, "Los asientos usados no pueden ser negativos").default(0),
  purchaseDate: z.string().nullish(),
  expiresAt: z.string().nullish(),
  cost: z.number().nonnegative("El costo no puede ser negativo").nullish(),
  currency: z.string().max(10).default("GTQ"), // validada contra catálogo abajo
  supplierId: z.string().nullish(),
  contractId: z.string().nullish(),
  notes: z.string().max(2000).nullish(),
});

const listInclude = {
  supplier: { select: { id: true, name: true } },
  contract: { select: { id: true, name: true } },
} as const;

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const type = sp.get("type");
    const supplierId = sp.get("supplierId");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { softwareName: contains(q) },
                { notes: contains(q) },
              ],
            }
          : {},
        type ? { type } : {},
        supplierId ? { supplierId } : {},
      ],
    };

    const data = await db.license.findMany({
      where,
      // Las más urgentes primero (por vencer / vencidas al inicio)
      orderBy: [{ expiresAt: { sort: "asc", nulls: "last" } }, { softwareName: "asc" }],
      include: listInclude,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    // (v4.0) moneda contra el catálogo dinámico (GTQ, USD, … las activas)
    const curErr = await currencyError(parsed.data.currency);
    if (curErr) return bad(curErr);

    if (parsed.data.usedSeats > parsed.data.totalSeats) {
      return bad("Los asientos usados no pueden exceder el total de asientos");
    }

    const { purchaseDate, expiresAt, cost, supplierId, contractId, notes, ...rest } = parsed.data;

    if (supplierId) {
      const supplier = await db.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier) return bad("El proveedor indicado no existe");
    }
    if (contractId) {
      const contract = await db.contract.findUnique({ where: { id: contractId } });
      if (!contract) return bad("El contrato indicado no existe");
    }

    const license = await db.license.create({
      data: {
        ...rest,
        purchaseDate: parseDate(purchaseDate) ?? null,
        expiresAt: parseDate(expiresAt) ?? null,
        cost: cost ?? null,
        supplierId: supplierId || null,
        contractId: contractId || null,
        notes: notes ?? null,
      },
      include: listInclude,
    });
    await logActivity({
      entity: "license", entityId: license.id, entityLabel: license.softwareName,
      action: "creado", details: parsed.data,
    });
    return ok(license, 201);
  } catch (e) {
    return serverError(e);
  }
}
