// Nexo TI — API de solicitudes de acceso · GET/POST /api/access-requests
// GET ?q=&status=&type=&requesterId= → { data, total }
// Flujo: pendiente → aprobada/rechazada → implementada
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity, contains } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const ACCESS_TYPE_VALUES = ["alta", "modificacion", "baja"] as const;
const ACCESS_STATUS_VALUES = ["pendiente", "aprobada", "rechazada", "implementada"] as const;

// Include estándar: solicitante (con departamento) y aprobador
const listInclude = {
  requester: {
    select: { id: true, name: true, position: true, department: { select: { name: true } } },
  },
  approvedBy: { select: { id: true, name: true } },
} as const;

const createSchema = z.object({
  type: z.enum(ACCESS_TYPE_VALUES),
  systemName: z.string().min(2).max(120),
  justification: z.string().max(2000).nullish(),
  requesterId: z.string().nullish(),
  status: z.enum(ACCESS_STATUS_VALUES).default("pendiente"),
});

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const status = sp.get("status");
    const type = sp.get("type");
    const requesterId = sp.get("requesterId");

    const where = {
      AND: [
        q
          ? { OR: [{ systemName: contains(q) }, { justification: contains(q) }] }
          : {},
        status ? { status } : {},
        type ? { type } : {},
        requesterId ? { requesterId } : {},
      ],
    };

    const data = await db.accessRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: listInclude,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const { requesterId, ...rest } = parsed.data;

    const access = await db.accessRequest.create({
      data: { ...rest, requesterId: requesterId || null },
      include: listInclude,
    });
    await logActivity({
      entity: "access_request", entityId: access.id, entityLabel: access.systemName,
      action: "creado", details: parsed.data,
    });
    return ok(access, 201);
  } catch (e) {
    return serverError(e);
  }
}
