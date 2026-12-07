// Nexo TI — API de bandeja individual · PATCH/DELETE /api/email-inboxes/[id]
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const updateSchema = z.object({
  name: z.string().min(3).max(80).optional(),
  email: z.string().email().optional(),
  protocol: z.enum(["webhook", "imap", "pop3"]).optional(),
  server: z.string().max(120).nullish(),
  port: z.number().int().min(1).max(65535).nullish(),
  username: z.string().max(120).nullish(),
  password: z.string().max(200).nullish(),
  pollMinutes: z.number().int().min(1).max(1440).optional(),
  helpTopicId: z.string().nullish(),
  active: z.boolean().optional(),
  notes: z.string().max(280).nullish(),
  lastFetchNow: z.boolean().optional(), // marcar última sincronización
});

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.emailInbox.findUnique({ where: { id } });
    if (!existing) return notFound("Bandeja no encontrada");
    const { password, helpTopicId, notes, server, username, lastFetchNow, ...rest } = parsed.data;
    const data: Record<string, unknown> = {
      ...rest,
      ...(server !== undefined ? { server: server || null } : {}),
      ...(username !== undefined ? { username: username || null } : {}),
      ...(helpTopicId !== undefined ? { helpTopicId: helpTopicId || null } : {}),
      ...(notes !== undefined ? { notes: notes || null } : {}),
      ...(password ? { passwordEnc: password } : {}),
      ...(lastFetchNow ? { lastFetchAt: new Date() } : {}),
    };
    const item = await db.emailInbox.update({ where: { id }, data });
    await logActivity({ entity: "emailInbox", entityId: id, entityLabel: item.name, action: "actualizado" });
    return ok({ ...item, passwordEnc: undefined, configured: !!item.passwordEnc });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const guard = requireAdmin(_req);
    if (guard instanceof Response) return guard;
    const { id } = await params;
    const existing = await db.emailInbox.findUnique({ where: { id } });
    if (!existing) return notFound("Bandeja no encontrada");
    await db.emailInbox.delete({ where: { id } });
    await logActivity({ entity: "emailInbox", entityId: id, entityLabel: existing.name, action: "eliminado" });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
