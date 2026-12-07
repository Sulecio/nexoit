// Nexo TI — API de organizaciones (estilo osTicket orgs) · GET/POST /api/organizations
// GET ?q= busca por nombre/cuenta/identificación tributaria · incluye direcciones y conteos
// (v4.1.1, RF-76) datos normalizados: taxId/país/contacto + direcciones multivaluadas (4FN)
import { NextRequest } from "next/server";
import { db, ok, bad, serverError, logActivity, contains } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, unauthorized, requireStaff } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";
import {
  normOrgAddress,
  orgAddressesInclude,
  orgCreateSchema,
} from "@/lib/nexoti/org-schema";

export async function GET(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
    const data = await db.organization.findMany({
      where: q
        ? {
            OR: [
              { name: contains(q) },
              { account: contains(q) },
              { taxId: contains(q) },
              { notes: contains(q) },
            ],
          }
        : {},
      orderBy: { name: "asc" },
      include: {
        ...orgAddressesInclude,
        _count: { select: { users: true, tickets: true } },
      },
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
    await ensureSeed();
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const parsed = orgCreateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { account, notes, taxId, country, phone, email, website, addresses, ...rest } =
      parsed.data;
    const org = await db.organization.create({
      data: {
        ...rest,
        account: account?.trim() || null,
        notes: notes?.trim() || null,
        taxId: taxId?.trim() || null,
        country: country ? country.toUpperCase() : null,
        phone: phone?.trim() || null,
        email: email?.trim() || null,
        website: website?.trim() || null,
        ...(addresses.length > 0 ? { addresses: { create: addresses.map(normOrgAddress) } } : {}),
      },
      include: {
        ...orgAddressesInclude,
        _count: { select: { users: true, tickets: true } },
      },
    });
    await logActivity({ entity: "organization", entityId: org.id, entityLabel: org.name, action: "creado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "crear",
      entity: "organización",
      entityId: org.id,
      details: `${org.name}${org.taxId ? ` (${org.taxId})` : ""}`,
    });
    return ok(org, 201);
  } catch (e) {
    return serverError(e);
  }
}
