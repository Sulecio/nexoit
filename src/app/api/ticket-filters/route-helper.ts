// Nexo TI — Esquemas zod compartidos de filtros de tickets
// (usados por route.ts y [id]/route.ts)
import { z } from "zod";

export const ruleSchema = z.object({
  field: z.enum(["fromEmail", "subject", "body"]),
  op: z.enum(["contiene", "igual", "comienza", "termina", "regex", "no_contiene"]),
  value: z.string().min(1, "El valor de la regla no puede estar vacío").max(200),
});

export const actionsSchema = z.object({
  priority: z.enum(["critica", "alta", "media", "baja"]).optional(),
  departmentId: z.string().nullish(),
  teamId: z.string().nullish(),
  assigneeId: z.string().nullish(),
  helpTopicId: z.string().nullish(),
  reject: z.boolean().optional(),
});
