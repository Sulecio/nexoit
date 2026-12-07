// Nexo TI — API de colaboradores CC de un ticket (osTicket collaborators)
// GET lista · POST {name,email} upsert por ticketId+email · DELETE ?email=
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(2, "El nombre debe tener al menos 2 caracteres").max(120),
  email: z.string().email("Correo electrónico inválido").max(160),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    const data = await db.ticketCollaborator.findMany({
      where: { ticketId: id },
      orderBy: { createdAt: "asc" },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true, code: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    const email = parsed.data.email.toLowerCase().trim();
    // Upsert por (ticketId, email): actualiza el nombre si ya existía
    const collaborator = await db.ticketCollaborator.upsert({
      where: { ticketId_email: { ticketId: id, email } },
      create: { ticketId: id, name: parsed.data.name.trim(), email },
      update: { name: parsed.data.name.trim() },
    });
    await db.ticketEvent.create({
      data: { ticketId: id, type: "correo", toValue: `CC agregado: ${collaborator.name} <${email}>` },
    });
    await logActivity({
      entity: "ticket",
      entityId: id,
      entityLabel: ticket.code,
      action: "colaborador",
      details: { email, nombre: collaborator.name },
    });
    return ok(collaborator, 201);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const email = req.nextUrl.searchParams.get("email")?.toLowerCase().trim() ?? "";
    if (!email) return bad("Falta el correo del colaborador (?email=)");
    const ticket = await db.ticket.findUnique({ where: { id }, select: { id: true } });
    if (!ticket) return notFound("Ticket no encontrado");
    const existing = await db.ticketCollaborator.findUnique({
      where: { ticketId_email: { ticketId: id, email } },
    });
    if (!existing) return notFound("Colaborador no encontrado en este ticket");
    await db.ticketCollaborator.delete({ where: { id: existing.id } });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
