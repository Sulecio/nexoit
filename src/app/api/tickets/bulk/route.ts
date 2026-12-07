// Nexo TI — Acciones en lote sobre tickets (v4.6.0 · RF-135) · POST /api/tickets/bulk
// Aplica un repertorio de acciones (en línea o desde una macro) a 1..50 tickets.
// Cada ticket procesa de forma independiente: los inexistentes y los que
// acumulan errores se reportan en `fallidos` sin abortar el resto del lote.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, ok, notFound, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { requireStaff } from "@/lib/nexoti/auth";
import {
  accionesLoteSchema,
  aplicarAccionesLote,
  resumenAcciones,
  type AccionLote,
} from "@/lib/nexoti/bulk-server";

const bulkSchema = z
  .object({
    ids: z
      .array(z.string().min(1))
      .min(1, "Selecciona al menos un ticket")
      .max(50, "El lote admite máximo 50 tickets"),
    macroId: z.string().min(1).optional(),
    acciones: accionesLoteSchema.optional(),
  })
  .refine((v) => (v.macroId ? 1 : 0) + (v.acciones ? 1 : 0) === 1, {
    message: "Indica una macro o acciones en línea",
  });

/** 422: cuerpo sintácticamente presente pero semánticamente inválido. */
function unprocessable(error: string) {
  return NextResponse.json({ error }, { status: 422 });
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const session = guard;

    // Validación completa ANTES de tocar BD (lotes de 51 ids, bodies sin
    // repertorio, etc. se rechazan sin impacto en la base).
    const parsed = bulkSchema.safeParse(await req.json());
    if (!parsed.success) {
      return unprocessable(parsed.error.issues[0]?.message ?? "Datos inválidos");
    }
    const { ids, macroId, acciones } = parsed.data;

    // ---- Resolución del repertorio: macro o acciones en línea ----
    let accionesFinal: AccionLote[] | null = null;
    let origen = "manual";
    if (macroId) {
      const macro = await db.macro.findUnique({ where: { id: macroId } });
      if (!macro) return notFound("Macro no encontrada");
      // El JSON guardado se revalida con el mismo esquema: una macro editada
      // fuera de la API no debe ejecutar basura sobre 50 tickets.
      const parsedAcciones = accionesLoteSchema.safeParse(macro.acciones);
      if (!parsedAcciones.success) {
        return serverError(new Error("Macro corrupta"));
      }
      accionesFinal = parsedAcciones.data;
      origen = `macro:${macro.name}`;
    } else if (acciones) {
      accionesFinal = acciones;
    }
    if (!accionesFinal) {
      return unprocessable("Indica una macro o acciones en línea");
    }

    // ---- Tickets existentes (códigos para eventos, errores y auditoría) ----
    const tickets = await db.ticket.findMany({
      where: { id: { in: ids } },
      select: { id: true, code: true },
    });
    const codeById = new Map(tickets.map((t) => [t.id, t.code]));
    const codes = tickets.map((t) => t.code);

    const ctx = { byUserId: session.id, byName: session.name, origen };
    const resumen = resumenAcciones(accionesFinal);
    let aplicados = 0;
    let fallidos = 0;
    const errores: string[] = [];

    for (const id of ids) {
      const code = codeById.get(id);
      if (!code) {
        fallidos++;
        errores.push(`${id}: ticket no encontrado`);
        continue;
      }
      // Evento resumen del lote al INICIO de la aplicación de este ticket:
      // fromValue = origen ("macro:X" | "manual"), toValue = repertorio corto.
      await db.ticketEvent.create({
        data: {
          ticketId: id,
          type: "lote",
          fromValue: origen,
          toValue: resumen,
          byUserId: ctx.byUserId,
        },
      });
      const resultado = await aplicarAccionesLote(id, accionesFinal, ctx);
      if (resultado.ok) {
        aplicados++;
      } else {
        fallidos++;
        for (const err of resultado.errores) errores.push(`${code}: ${err}`);
      }
    }

    logAudit({
      user: session.name,
      role: session.role,
      action: "lote",
      entity: "tickets",
      entityId: String(ids.length),
      details: codes.join(", ").slice(0, 300),
    });
    return ok({ aplicados, fallidos, errores });
  } catch (e) {
    return serverError(e);
  }
}
