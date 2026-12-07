// Nexo TI — API de contratos · GET/POST /api/contracts
// GET ?q=&type=&status=&supplierId= → { data, total } · q busca en name, contractNumber
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import {
  db, ok, bad, serverError, logActivity, parseDate, contains, currencyError,
} from "@/lib/nexoti/server";

const CONTRACT_TYPE_VALUES = ["licencia", "soporte", "garantia", "servicio", "internet"] as const;
const CONTRACT_STATUS_VALUES = ["activo", "vencido", "cancelado"] as const;
const BILLING_CYCLE_VALUES = ["unico", "mensual", "anual"] as const;
// (v4.0) moneda validada contra el catálogo dinámico (currencyError) — no enum fijo

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(160),
  type: z.enum(CONTRACT_TYPE_VALUES, { message: "Tipo de contrato no válido" }),
  status: z.enum(CONTRACT_STATUS_VALUES, { message: "Estado no válido" }).default("activo"),
  billingCycle: z.enum(BILLING_CYCLE_VALUES, { message: "Ciclo de facturación no válido" }).default("anual"),
  supplierId: z.string().nullish(),
  contractNumber: z.string().max(60).nullish(),
  startDate: z.string().nullish(),
  endDate: z.string().nullish(),
  nextRenewalAt: z.string().nullish(),
  cost: z.number().positive("El costo debe ser mayor a 0").nullish(),
  currency: z.string().max(10).default("GTQ"), // validada contra catálogo abajo
  autoRenew: z.boolean().default(false),
  notes: z.string().max(2000).nullish(),
});

const listInclude = {
  supplier: { select: { id: true, name: true } },
  _count: { select: { licenses: true } },
} as const;

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const type = sp.get("type");
    const status = sp.get("status");
    const supplierId = sp.get("supplierId");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { name: contains(q) },
                { contractNumber: contains(q) },
              ],
            }
          : {},
        type ? { type } : {},
        status ? { status } : {},
        supplierId ? { supplierId } : {},
      ],
    };

    const data = await db.contract.findMany({
      where,
      // Los más urgentes primero (por vencer / vencidos al inicio)
      orderBy: [{ endDate: { sort: "asc", nulls: "last" } }, { name: "asc" }],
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

    const {
      supplierId, contractNumber, startDate, endDate, nextRenewalAt, cost, notes, ...rest
    } = parsed.data;

    if (supplierId) {
      const supplier = await db.supplier.findUnique({ where: { id: supplierId } });
      if (!supplier) return bad("El proveedor indicado no existe");
    }

    const contract = await db.contract.create({
      data: {
        ...rest,
        supplierId: supplierId || null,
        contractNumber: contractNumber ?? null,
        startDate: parseDate(startDate) ?? null,
        endDate: parseDate(endDate) ?? null,
        nextRenewalAt: parseDate(nextRenewalAt) ?? null,
        cost: cost ?? null,
        notes: notes ?? null,
      },
      include: listInclude,
    });
    await logActivity({
      entity: "contract", entityId: contract.id, entityLabel: contract.name,
      action: "creado", details: parsed.data,
    });
    return ok(contract, 201);
  } catch (e) {
    return serverError(e);
  }
}
