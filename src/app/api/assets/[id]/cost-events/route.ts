// Nexo TI — Eventos de costo del activo · GET/POST /api/assets/[id]/cost-events
// (v5.1, RF-192) CRUD de CostEvent. El dinero es dato sensible: todo el
// endpoint requiere administrador (patrón de permiso fino documentado en
// blackboard §1.7 — no existe superficie de scopes por permiso aún).
// TCO y valor en libros se CALCULAN en /financials; aquí solo la verdad cruda.
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/nexoti/auth";
import { db, ok, bad, notFound, serverError, logActivity, parseDate, currencyError } from "@/lib/nexoti/server";
import { COST_EVENT_TYPES } from "@/lib/nexoti/constants";

const KIND_VALUES = Object.keys(COST_EVENT_TYPES) as [string, ...string[]];

const createSchema = z.object({
  kind: z.enum(KIND_VALUES),
  amount: z.number().positive(),
  currency: z.string().max(10).default("GTQ"),
  date: z.string().nullish(),
  supplierId: z.string().nullish(),
  reference: z.string().max(120).nullish(),
  notes: z.string().max(500).nullish(),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const asset = await db.asset.findUnique({ where: { id }, select: { id: true, code: true } });
    if (!asset) return notFound("Activo no encontrado");
    const eventos = await db.costEvent.findMany({
      where: { assetId: id },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: {
        id: true, kind: true, amount: true, currency: true, date: true,
        reference: true, notes: true, createdAt: true,
        supplier: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });
    return ok({ data: eventos, total: eventos.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const asset = await db.asset.findUnique({ where: { id }, select: { id: true, code: true } });
    if (!asset) return notFound("Activo no encontrado");

    const { kind, amount, currency, date, supplierId, reference, notes } = parsed.data;
    const curErr = await currencyError(currency);
    if (curErr) return bad(curErr);
    if (supplierId) {
      const sup = await db.supplier.findUnique({ where: { id: supplierId }, select: { id: true } });
      if (!sup) return bad("El proveedor indicado no existe");
    }

    const evento = await db.costEvent.create({
      data: {
        assetId: id,
        kind,
        amount,
        currency,
        date: parseDate(date) ?? new Date(),
        supplierId: supplierId || null,
        reference: reference || null,
        notes: notes || null,
        createdById: guard.id,
      },
      select: {
        id: true, kind: true, amount: true, currency: true, date: true,
        reference: true, notes: true, createdAt: true,
        supplier: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
      },
    });

    await logActivity({
      entity: "asset", entityId: id, entityLabel: asset.code,
      action: `costo:${kind}`, details: { amount, currency, referencia: reference ?? null },
    });
    return ok(evento, 201);
  } catch (e) {
    return serverError(e);
  }
}
