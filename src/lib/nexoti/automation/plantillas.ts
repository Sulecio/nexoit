/**
 * Nexo TI — Plantillas de reglas de automatización (v4.9.0 · RF-157/RF-172)
 *
 * Recetas listas para usar como punto de partida al crear una regla: el
 * diálogo de Administración → Automatización las ofrece en un desplegable
 * SOLO en creación (nunca en edición) y las aplica como prefill — tras
 * aplicarlas el usuario puede seguir editando todo antes de guardar.
 *
 * CONTRATO:
 *  - `acciones` usa la forma serializada del contrato (la misma que produce
 *    `serializarAccion` en la UI): «notificar_rol» lleva su { roles, mensaje }
 *    como JSON string.
 *  - Los valores de catálogo (agente, tema, departamento) van vacíos "": el
 *    usuario elige el suyo antes de guardar; la validación del formulario ya
 *    le obliga a completarlos, así que la plantilla nunca guarda "a ciegas".
 *  - Los enums usan los id EXACTOS de automation/types y constants
 *    (prioridad «critica», estado «resuelto»…): no existe «urgente».
 */
import type {
  AccionAutomatizacion,
  CondicionAutomatizacion,
  EventoTicket,
} from "@/lib/nexoti/automation/types";

/** Una receta reutilizable: datos iniciales de una regla nueva. */
export interface PlantillaRegla {
  /** Identificador estable (valor del Select, kebab-case, no vacío). */
  id: string;
  /** Nombre de la regla resultante (se copia al campo «Nombre»). */
  nombre: string;
  /** Una línea en español que resume qué hace (ayuda contextual del diálogo). */
  descripcion: string;
  trigger: EventoTicket;
  /** Puede ser []: sin condiciones la regla se aplica siempre. */
  condiciones: CondicionAutomatizacion[];
  /** Forma serializada (serializarAccion-compatible). */
  acciones: AccionAutomatizacion[];
}

/**
 * Catálogo de plantillas (RF-157). El orden es el del desplegable; los ids
 * de condición/acción son los reales de CAMPOS_CONDICION / TipoAccion.
 */
export const PLANTILLAS_REGLA: PlantillaRegla[] = [
  {
    id: "autoasignar-tema",
    nombre: "Autoasignar por tema",
    descripcion: "Asigna cada ticket nuevo de un tema de ayuda al agente que definas.",
    trigger: "ticket_creado",
    condiciones: [{ campo: "tema", op: "es", valor: "" }],
    acciones: [{ tipo: "asignar", valor: "" }],
  },
  {
    // La prioridad máxima del sistema es «critica» (no existe «urgente»).
    // «escalar» con valor vacío conserva la prioridad actual al ejecutarse,
    // pero el formulario pide elegir una antes de guardar.
    id: "escalar-urgentes",
    nombre: "Escalar tickets urgentes",
    descripcion: "Escala los tickets que llegan con prioridad crítica para darles visibilidad.",
    trigger: "ticket_creado",
    condiciones: [{ campo: "prioridad", op: "es", valor: "critica" }],
    acciones: [{ tipo: "escalar", valor: "" }],
  },
  {
    // Equipo vacío = pool global; el usuario elige equipo o lo deja global.
    id: "round-robin-equipo",
    nombre: "Round-robin por equipo",
    descripcion: "Reparte equitativamente los tickets nuevos de un departamento entre el personal.",
    trigger: "ticket_creado",
    condiciones: [{ campo: "departamento", op: "es", valor: "" }],
    acciones: [{ tipo: "asignar_round_robin", valor: "" }],
  },
  {
    id: "nota-bienvenida",
    nombre: "Nota de bienvenida interna",
    descripcion: "Deja una nota interna de acuse de recibo en cada ticket creado.",
    trigger: "ticket_creado",
    condiciones: [],
    acciones: [{ tipo: "nota_interna", valor: "Ticket recibido. Lo revisaremos en breve." }],
  },
  {
    id: "avisar-admin-sla",
    nombre: "Avisar a administración en SLA vencido",
    descripcion: "Notifica a los administradores cuando el SLA de un ticket vence.",
    trigger: "sla_vencido",
    condiciones: [],
    acciones: [
      {
        tipo: "notificar_rol",
        valor: JSON.stringify({ roles: ["admin"], mensaje: "SLA vencido: revisar el ticket" }),
      },
    ],
  },
  {
    id: "notificar-cierre",
    nombre: "Notificar cierre al solicitante",
    descripcion: "Avisa a agentes y administradores cuando un ticket pasa a resuelto.",
    trigger: "ticket_actualizado",
    condiciones: [{ campo: "estado", op: "es", valor: "resuelto" }],
    acciones: [
      {
        tipo: "notificar_rol",
        valor: JSON.stringify({
          roles: ["agente", "admin"],
          mensaje: "Ticket resuelto: notificar al solicitante",
        }),
      },
    ],
  },
  {
    // (RF-172) pausa automática del SLA: congela el vencimiento mientras el
    // ticket espera al usuario; la regla gemela de reanudación se crea
    // editando esta plantilla (acción «reanudar_sla», estado ≠ pendiente).
    id: "pausar-sla-pendiente",
    nombre: "Pausar SLA con el usuario",
    descripcion: "Pausa el SLA cuando el ticket pasa a pendiente del usuario (esperando respuesta)",
    trigger: "ticket_actualizado",
    condiciones: [{ campo: "estado", op: "es", valor: "pendiente_usuario" }],
    acciones: [{ tipo: "pausar_sla", valor: "Esperando al usuario" }],
  },
];
