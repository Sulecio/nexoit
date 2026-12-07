// Nexo TI — API de borradores de respuesta · GET/PUT/DELETE /api/tickets/[id]/drafts
// (v4.5.0, RF-121) Borrador personal (autosave por agente) y borradores de
// equipo (uno por equipo del ticket). Scope "personal" opera siempre sobre el
// propio usuario; scope "equipo" exige teamId y membresía (admin exento).
import { NextRequest } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { requireStaff, isAdmin, forbidden } from "@/lib/nexoti/auth";

type Params = { params: Promise<{ id: string }> };

const upsertSchema = z.object({
  scope: z.enum(["personal", "equipo"], { message: "scope debe ser «personal» o «equipo»" }),
  teamId: z.string().nullish(),
  body: z.string().max(32000, "El borrador no puede exceder 32000 caracteres"),
});

/** Resuelve el ticket contenedor (los borradores cuelgan de él por FK). */
async function resolveTicket(id: string) {
  return db.ticket.findUnique({ where: { id }, select: { id: true, code: true } });
}

/**
 * Valida el acceso al borrador de equipo: el equipo debe existir (404) y el
 * usuario debe ser miembro (TeamMember) o admin; si no, 403.
 * Devuelve el teamId validado o una Response de error.
 */
async function resolveTeamAccess(
  teamId: string | null,
  userId: string,
  admin: boolean
): Promise<string | Response> {
  if (!teamId) return bad("El borrador de equipo requiere teamId");
  const team = await db.team.findUnique({ where: { id: teamId }, select: { id: true } });
  if (!team) return notFound("Equipo no encontrado");
  if (!admin) {
    const member = await db.teamMember.findUnique({
      where: { teamId_userId: { teamId, userId } },
      select: { id: true },
    });
    if (!member) return forbidden();
  }
  return teamId;
}

export async function GET(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;
    const ticket = await resolveTicket(id);
    if (!ticket) return notFound("Ticket no encontrado");

    const personal = await db.ticketDraft.findUnique({
      where: { ticketId_ownerKind_ownerId: { ticketId: id, ownerKind: "usuario", ownerId: session.id } },
    });

    // Borradores de equipo del ticket: el agente solo ve los de SUS equipos;
    // el administrador ve todos los de equipo del ticket.
    const where: Prisma.TicketDraftWhereInput = { ticketId: id, ownerKind: "equipo" };
    if (!isAdmin(session)) {
      const memberships = await db.teamMember.findMany({
        where: { userId: session.id },
        select: { teamId: true },
      });
      const teamIds = memberships.map((m) => m.teamId);
      if (teamIds.length === 0) return ok({ personal, equipo: [] });
      where.ownerId = { in: teamIds };
    }
    const equipo = await db.ticketDraft.findMany({ where, orderBy: { updatedAt: "desc" } });

    return ok({ personal, equipo });
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;
    const ticket = await resolveTicket(id);
    if (!ticket) return notFound("Ticket no encontrado");

    const parsed = upsertSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const isTeam = parsed.data.scope === "equipo";
    const ownerId = isTeam
      ? await resolveTeamAccess(parsed.data.teamId?.trim() || null, session.id, isAdmin(session))
      : session.id;
    if (ownerId instanceof Response) return ownerId;
    const ownerKind = isTeam ? "equipo" : "usuario";

    // Body vacío/solo espacios = descartar el borrador (delete idempotente)
    if (!parsed.data.body.trim()) {
      await db.ticketDraft.deleteMany({ where: { ticketId: id, ownerKind, ownerId } });
      return ok({ deleted: true });
    }

    const draft = await db.ticketDraft.upsert({
      where: { ticketId_ownerKind_ownerId: { ticketId: id, ownerKind, ownerId } },
      create: { ticketId: id, ownerKind, ownerId, body: parsed.data.body, updatedByName: session.name },
      update: { body: parsed.data.body, updatedByName: session.name },
    });
    return ok(draft);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    const { id } = await params;
    const ticket = await resolveTicket(id);
    if (!ticket) return notFound("Ticket no encontrado");

    const url = new URL(req.url);
    const scope = url.searchParams.get("scope");
    if (scope !== "personal" && scope !== "equipo") {
      return bad("scope debe ser «personal» o «equipo»");
    }

    const ownerId =
      scope === "equipo"
        ? await resolveTeamAccess(url.searchParams.get("teamId")?.trim() || null, session.id, isAdmin(session))
        : session.id;
    if (ownerId instanceof Response) return ownerId;

    // scope "personal" se almacena como ownerKind "usuario" (mismo mapeo que PUT)
    const ownerKind = scope === "equipo" ? "equipo" : "usuario";
    await db.ticketDraft.deleteMany({ where: { ticketId: id, ownerKind, ownerId } });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
