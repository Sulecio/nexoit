// Nexo TI — API de bandejas de correo · GET/POST /api/email-inboxes
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import { requireAdmin, requireStaff } from "@/lib/nexoti/auth";

const createSchema = z.object({
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(80),
  email: z.string().email("Correo de bandeja inválido"),
  protocol: z.enum(["webhook", "imap", "pop3"]).default("webhook"),
  server: z.string().max(120).nullish(),
  port: z.number().int().min(1).max(65535).nullish(),
  username: z.string().max(120).nullish(),
  password: z.string().max(200).nullish(),
  pollMinutes: z.number().int().min(1).max(1440).default(5),
  helpTopicId: z.string().nullish(),
  active: z.boolean().default(true),
  notes: z.string().max(280).nullish(),
});

export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();
    const data = await db.emailInbox.findMany({
      orderBy: { createdAt: "asc" },
      include: { helpTopic: { select: { id: true, name: true } } },
    });
    return ok({ data: data.map(({ passwordEnc, ...d }) => ({ ...d, configured: !!passwordEnc })), total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;
    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { password, helpTopicId, notes, server, username, ...rest } = parsed.data;
    const item = await db.emailInbox.create({
      data: {
        ...rest,
        server: server || null,
        username: username || null,
        passwordEnc: password || null,
        helpTopicId: helpTopicId || null,
        notes: notes || null,
      },
    });
    await logActivity({ entity: "emailInbox", entityId: item.id, entityLabel: item.name, action: "creado" });
    return ok({ ...item, passwordEnc: undefined, configured: !!item.passwordEnc }, 201);
  } catch (e) {
    return serverError(e);
  }
}
