/**
 * Nexo TI — Esquemas compartidos de Organizaciones (v4.1.1, RF-76)
 *
 * Contrato zod único para POST /api/organizations y PATCH /api/organizations/[id]:
 * datos normalizados — identificación tributaria con país (etiqueta dinámica en
 * la UI: NIT/CIF/RFC/RUC…), contacto y direcciones multivaluadas (tabla propia
 * OrgAddress, 4FN). Aquí también viven los `include` de Prisma y el normalizador
 * para que lista y detalle devuelvan exactamente la misma forma.
 */
import { z } from "zod";
import type { Prisma } from "@prisma/client";

/** Dirección de la organización: hecho multivaluado en tabla propia (4FN). */
export const orgAddressSchema = z.object({
  label: z.string().min(1, "La dirección necesita una etiqueta (Matriz, Sucursal…)").max(60),
  line1: z.string().min(1, "La dirección necesita al menos la primera línea").max(160),
  line2: z.string().max(160).nullish(),
  city: z.string().max(80).nullish(),
  state: z.string().max(80).nullish(),
  postalCode: z.string().max(20).nullish(),
  country: z.string().length(2, "El país de la dirección debe ser un código de 2 letras (GT, MX…)").nullish(),
  isDefault: z.boolean().default(false),
});

/** Campos editables de la organización (base compartida create/update). */
const orgBase = {
  name: z.string().min(3, "El nombre debe tener al menos 3 caracteres").max(120),
  account: z.string().max(40).nullish(),
  taxId: z.string().max(40, "La identificación tributaria no puede exceder 40 caracteres").nullish(),
  country: z.string().length(2, "El país debe ser un código de 2 letras (GT, MX, ES…)").nullish(),
  phone: z.string().max(40).nullish(),
  email: z.string().max(120).nullish(),
  // (v5.0.1, RS-23) Stored-XSS: un <a href> de React NO sanea javascript:/data:,
  // así que el sitio web se valida como URL absoluta con protocolo http/https
  // (rechaza javascript:, data:, vbscript:…). Vacío = sin sitio web (la ruta lo
  // normaliza a null). Defensa en profundidad: orgs-view.tsx además solo
  // enlaza valores http(s) al renderizar (datos legacy previos a esta regla).
  website: z
    .string()
    .trim()
    .max(160, "El sitio web no puede exceder 160 caracteres")
    .refine(
      (v) => {
        if (!v) return true; // vacío → sin sitio web
        try {
          const u = new URL(v);
          return u.protocol === "http:" || u.protocol === "https:";
        } catch {
          return false;
        }
      },
      { message: "El sitio web debe ser una URL válida que inicie con http:// o https://" }
    )
    .nullish(),
  notes: z.string().max(1000).nullish(),
  // v4.9 (RF-175): presupuesto mensual de consumo de API — null = sin
  // seguimiento (la org no entra al rollup de presupuesto del informe).
  presupuestoMensual: z
    .number({ message: "El presupuesto mensual debe ser un número" })
    .min(0, "El presupuesto mensual no puede ser negativo")
    .nullish(),
};

export const orgCreateSchema = z.object(orgBase).extend({
  active: z.boolean().default(true),
  addresses: z.array(orgAddressSchema).max(10, "Máximo 10 direcciones por organización").default([]),
});

export const orgUpdateSchema = z
  .object(orgBase)
  .partial()
  .extend({
    active: z.boolean().optional(),
    addresses: z.array(orgAddressSchema).max(10, "Máximo 10 direcciones por organización").optional(),
  });

export type OrgAddressInput = z.infer<typeof orgAddressSchema>;

/** `include` de Prisma: direcciones (la principal primero) — forma estable lista/detalle. */
export const orgAddressesInclude: Pick<Prisma.OrganizationInclude, "addresses"> = {
  addresses: { orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }] },
};

/** Normaliza una dirección al forma de BD: recorta y vacía → null. */
export function normOrgAddress(a: OrgAddressInput) {
  return {
    label: a.label.trim(),
    line1: a.line1.trim(),
    line2: a.line2?.trim() || null,
    city: a.city?.trim() || null,
    state: a.state?.trim() || null,
    postalCode: a.postalCode?.trim() || null,
    country: a.country ? a.country.toUpperCase() : null,
    isDefault: a.isDefault,
  };
}
