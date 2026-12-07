// Nexo TI — API de tickets recurrentes (v4.6.0 · RF-138) · GET/POST /api/recurrencias
// Plantillas que el trabajo programado (runScheduledJobs) convierte en tickets
// según su frecuencia. Solo personal TI (la consola las administra).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { requireStaff } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureSeed } from "@/lib/nexoti/seed";

const createSchema = z.object({
  title: z.string().min(3, "El título debe tener al menos 3 caracteres").max(140),
  description: z.string().max(2000, "La descripción no puede exceder 2000 caracteres").nullish(),
  type: z.enum(["incidente", "solicitud", "cambio"]),
  category: z
    .enum(["hardware", "software", "red", "correo", "sap", "acceso", "impresion", "otro"])
    .nullish(),
  priority: z.enum(["critica", "alta", "media", "baja"]),
  requesterId: z.string().min(1, "El solicitante es obligatorio"),
  helpTopicId: z.string().nullish(),
  siteId: z.string().nullish(),
  departmentId: z.string().nullish(),
  frecuencia: z.enum(["semanal", "quincenal", "mensual", "trimestral", "anual"]),
  nextRunAt: z.coerce.date({ message: "nextRunAt debe ser una fecha válida" }),
});

/** GET: lista de recurrencias ordenadas por próxima ejecución. */
export async function GET(req: Request) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    await ensureSeed();

    const data = await db.ticketRecurrence.findMany({
      orderBy: { nextRunAt: "asc" },
      include: { requester: { select: { name: true } } },
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

/** POST: crea una recurrencia validando referencias (solicitante y FKs). */
export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;
    await ensureSeed();

    const parsed = createSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { title, description, type, category, priority, requesterId, helpTopicId, siteId, departmentId, frecuencia, nextRunAt } =
      parsed.data;

    const solicitante = await db.user.findUnique({ where: { id: requesterId }, select: { id: true } });
    if (!solicitante) return bad("El solicitante indicado no existe");

    if (helpTopicId) {
      const tema = await db.helpTopic.findUnique({ where: { id: helpTopicId }, select: { id: true } });
      if (!tema) return bad("El tema de ayuda indicado no existe");
    }
    if (siteId) {
      const sede = await db.site.findUnique({ where: { id: siteId }, select: { id: true } });
      if (!sede) return bad("La sede indicada no existe");
    }
    if (departmentId) {
      const depto = await db.department.findUnique({ where: { id: departmentId }, select: { id: true } });
      if (!depto) return bad("El departamento indicado no existe");
    }

    const recurrencia = await db.ticketRecurrence.create({
      data: {
        title,
        description: description ?? null,
        type,
        category: category ?? null,
        priority,
        requesterId,
        helpTopicId: helpTopicId ?? null,
        siteId: siteId ?? null,
        departmentId: departmentId ?? null,
        frecuencia,
        nextRunAt,
        activo: true,
        createdById: session.id,
      },
    });

    logAudit({
      user: session.name,
      role: session.role,
      action: "crear",
      entity: "recurrencia",
      entityId: recurrencia.id,
      details: `Recurrencia «${recurrencia.title}» (${recurrencia.frecuencia}) creada`,
    });

    return ok({ data: recurrencia });
  } catch (e) {
    return serverError(e);
  }
}
