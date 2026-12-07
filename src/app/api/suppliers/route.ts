// Nexo TI — API de proveedores · GET/POST /api/suppliers
// GET ?q=&type= → { data, total } · q busca en name, contactName, email
import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";
import {
  db, ok, bad, serverError, logActivity, contains,
} from "@/lib/nexoti/server";

const SUPPLIER_TYPE_VALUES = ["hardware", "software", "internet", "servicios"] as const;

const createSchema = z.object({
  name: z.string().min(2, "El nombre debe tener al menos 2 caracteres").max(120),
  type: z.enum(SUPPLIER_TYPE_VALUES, { message: "Tipo de proveedor no válido" }),
  contactName: z.string().max(120).nullish(),
  email: z.string().max(160).nullish(),
  phone: z.string().max(40).nullish(),
  notes: z.string().max(2000).nullish(),
  active: z.boolean().default(true),
});

const listInclude = {
  _count: { select: { contracts: true, licenses: true } },
} as const;

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const type = sp.get("type");

    const where = {
      AND: [
        q
          ? {
              OR: [
                { name: contains(q) },
                { contactName: contains(q) },
                { email: contains(q) },
              ],
            }
          : {},
        type ? { type } : {},
      ],
    };

    const data = await db.supplier.findMany({
      where,
      orderBy: { name: "asc" },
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

    const { contactName, email, phone, notes, ...rest } = parsed.data;

    const supplier = await db.supplier.create({
      data: {
        ...rest,
        contactName: contactName ?? null,
        email: email ?? null,
        phone: phone ?? null,
        notes: notes ?? null,
      },
      include: listInclude,
    });
    await logActivity({
      entity: "supplier", entityId: supplier.id, entityLabel: supplier.name,
      action: "creado", details: parsed.data,
    });
    return ok(supplier, 201);
  } catch (e) {
    return serverError(e);
  }
}
