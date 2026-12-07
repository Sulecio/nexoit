/**
 * Nexo TI — Contrato del motor de automatización (v4.9.0 · RF-134/RF-172)
 *
 * CONTRATO CONGELADO: otros squads (UI de Administración → Automatización,
 * integración de rutas de tickets en T808) importan estos tipos. Cualquier
 * cambio de forma debe versionarse, no romperse.
 *
 * v4.9.0 (RF-172): se AÑADEN los miembros «pausar_sla» y «reanudar_sla» a
 * TipoAccion/TIPOS_ACCION_VALIDOS (cambio aditivo: las acciones existentes
 * conservan su forma { tipo, valor }).
 *
 * Una AutomationRule (prisma) guarda `conditions` y `actions` como Json con
 * exactamente la forma de CondicionAutomatizacion[] / AccionAutomatizacion[].
 */

/** Eventos internos que disparan la evaluación de reglas. */
export type EventoTicket =
  | "ticket_creado"
  | "ticket_actualizado"
  | "comentario_agregado"
  | "sla_vencido";

/** Repertorio de acciones que el motor sabe ejecutar. */
export type TipoAccion =
  | "prioridad" // valor: critica | alta | media | baja
  | "estado" // valor: abierto | en_progreso | pendiente_usuario | resuelto | cerrado | cancelado
  | "asignar" // valor: userId de un agente/admin activo
  | "equipo" // valor: teamId
  | "asignar_round_robin" // valor: teamId (vacío → pool global)
  | "escalar" // valor: prioridad destino (opcional, inválido = conserva la actual)
  | "nota_interna" // valor: texto de la nota (≤1000)
  | "notificar_rol" // valor: JSON string { roles: string[], mensaje: string }
  | "pausar_sla" // (RF-172) valor: motivo de la pausa (≤200, no vacío)
  | "reanudar_sla"; // (RF-172) sin valor (vacío permitido): reanuda la pausa activa

/** Una acción atómica: qué hacer y con qué valor. */
export interface AccionAutomatizacion {
  tipo: TipoAccion;
  valor: string;
}

/** Operadores de comparación soportados por las condiciones. */
export type OpCondicion = "es" | "no_es" | "contiene";

/** Una condición sobre un campo del ticket: todas deben cumplirse (AND). */
export interface CondicionAutomatizacion {
  campo: string; // ver CAMPOS_CONDICION
  op: OpCondicion;
  valor: string;
}

/**
 * Catálogo de campos evaluables (etiqueta en español para la UI). Es la fuente
 * de verdad del enum `campo` aceptado por la API y del mapa CAMPO_A_PRISMA.
 */
export const CAMPOS_CONDICION: { campo: string; etiqueta: string }[] = [
  { campo: "estado", etiqueta: "Estado" },
  { campo: "prioridad", etiqueta: "Prioridad" },
  { campo: "tipo", etiqueta: "Tipo" },
  { campo: "categoria", etiqueta: "Categoría" },
  { campo: "canal", etiqueta: "Canal de entrada" },
  { campo: "tema", etiqueta: "Tema de ayuda" },
  { campo: "departamento", etiqueta: "Departamento" },
  { campo: "sede", etiqueta: "Sede" },
  { campo: "equipo", etiqueta: "Equipo" },
  { campo: "organizacion", etiqueta: "Organización" },
];

/** Lista plana de campos válidos (para zod y validaciones internas). */
export const CAMPOS_VALIDOS = CAMPOS_CONDICION.map((c) => c.campo);

/**
 * Mapeo campo de condición → campo Prisma del Ticket. Los campos por relación
 * (tema, departamento, sede, equipo, organización) apuntan a la FK y el motor
 * resuelve además el NOMBRE de la entidad para que la condición sea expresable
 * en términos humanos ("equipo es Soporte Nivel 1") o por id.
 */
export const CAMPO_A_PRISMA: Record<string, string> = {
  estado: "status",
  prioridad: "priority",
  tipo: "type",
  categoria: "category",
  canal: "source",
  tema: "helpTopicId",
  departamento: "departmentId",
  sede: "siteId",
  equipo: "teamId",
  organizacion: "organizationId",
};

/** Valores válidos de prioridad del ticket (enums String del schema). */
export const PRIORIDADES_TICKET = ["critica", "alta", "media", "baja"] as const;

/** Valores válidos de estado del ticket (enums String del schema). */
export const ESTADOS_TICKET = [
  "abierto",
  "en_progreso",
  "pendiente_usuario",
  "resuelto",
  "cerrado",
  "cancelado",
] as const;

/** Valores válidos de tipo del ticket. */
export const TIPOS_TICKET = ["incidente", "solicitud", "cambio"] as const;

/** Triggers válidos de una regla (espejo de EventoTicket para zod). */
export const TRIGGERS_VALIDOS = [
  "ticket_creado",
  "ticket_actualizado",
  "comentario_agregado",
  "sla_vencido",
] as const;

/** Tipos de acción válidos (espejo de TipoAccion para zod). */
export const TIPOS_ACCION_VALIDOS = [
  "prioridad",
  "estado",
  "asignar",
  "equipo",
  "asignar_round_robin",
  "escalar",
  "nota_interna",
  "notificar_rol",
  "pausar_sla",
  "reanudar_sla",
] as const;

/**
 * (RF-137) Eventos que viajan a los webhooks salientes. Distinta taxonomía
 * que EventoTicket: nomenclatura <recurso>.<verbo> estilo GitHub/OsTicket.
 */
export type EventoWebhook =
  | "ticket.created"
  | "ticket.updated"
  | "ticket.commented"
  | "ticket.escalated";

/** Eventos de webhook aceptados al crear/editar un webhook (máx 4). */
export const EVENTOS_WEBHOOK_VALIDOS = [
  "ticket.created",
  "ticket.updated",
  "ticket.commented",
  "ticket.escalated",
] as const;
