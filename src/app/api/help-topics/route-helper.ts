// Nexo TI — esquemas zod compartidos entre rutas de help-topics
import { z } from "zod";

export const formFieldSchema = z.object({
  key: z.string().min(1).max(40),
  label: z.string().min(1).max(80),
  type: z.enum(["text", "textarea", "select", "number", "date"]),
  required: z.boolean().default(false),
  options: z.array(z.string().max(60)).default([]),
});
