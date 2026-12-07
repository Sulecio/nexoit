/**
 * Nexo TI — Notificaciones internas (v4.5.0 · RF-52 + RF-122)
 *
 * Capa server-side para crear notificaciones in-app (campana del topbar)
 * y, opcionalmente, disparar un correo al agente (Setting notify_agents_email).
 * Los triggers viven en las rutas de tickets (nuevo/asignación/transferencia/
 * escalado/comentario/resolución), en el login (advertencia de contraseña) y
 * en el motor de alertas de proyecto (notify-scan).
 *
 * v4.5.0 (RF-122) — Granularidad por usuario: antes de crear notificaciones se
 * respeta UserProfile.notifyPrefs (JSON {asignacion, comentarios, escala,
 * resumen, usarFirma}). Solo se filtran los tipos operativos mapeados a una
 * categoría (comentario/asignación/escalado); seguridad, sistema y críticos
 * pasan SIEMPRE. Preferencia ausente/nula/inválida = true (cero regresión).
 */
import { db } from "@/lib/db";
import { sendMail } from "@/lib/nexoti/mailer";

export type NotificationType =
  | "ticket_nuevo"
  | "ticket_asignado"
  | "ticket_transferido"
  | "ticket_escalado"
  | "ticket_comentario"
  | "ticket_resuelto"
  | "encuesta_pendiente"
  | "seguridad"
  | "sistema"
  // Motor de alertas de proyecto (v4.3, notify-scan) — críticas, sin filtro
  | "tarea_critica_retrasada"
  | "hito_proximo"
  // Alertas de inventario (v5.1, RF-191): garantía/arrendamiento por vencer,
  // inventario desactualizado. Críticas de difusión — sin filtro de preferencias
  | "activo_alerta";

export interface NotifyPayload {
  type: NotificationType;
  title: string;
  body?: string;
  link?: string; // destino interno, p.ej. "tickets:TKT-0012"
}

/**
 * v4.5.0 (RF-122): preferencias de notificación por usuario. Se persisten como
 * JSON en UserProfile.notifyPrefs (mismo shape que valida la API
 * /api/users/me/preferences). Todos los campos opcionales: ausente = default true.
 */
export interface NotifyPrefs {
  asignacion?: boolean;
  comentarios?: boolean;
  escala?: boolean;
  resumen?: boolean;
  usarFirma?: boolean;
}

/**
 * Categoría de preferencia que gobierna cada tipo de notificación.
 * Los tipos ABSENTES del mapa (seguridad, sistema, encuesta, ticket_nuevo,
 * ticket_resuelto, alertas de proyecto) NO se filtran: son críticos o de
 * difusión, y el usuario debe recibirlos siempre.
 */
const TYPE_TO_PREF: Partial<Record<NotificationType, keyof NotifyPrefs>> = {
  // Comentarios / nueva actividad en tickets que ya atiendo
  ticket_comentario: "comentarios",
  // Asignación y re-enrutamiento (la transferencia cambia quién atiende)
  ticket_asignado: "asignacion",
  ticket_transferido: "asignacion",
  // Escalamiento / SLA vencido
  ticket_escalado: "escala",
};

/** Parsea el JSON de preferencias; inválido/ausente = {} (todas default true). */
function parseNotifyPrefs(raw: string | null | undefined): NotifyPrefs {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const src = parsed as Record<string, unknown>;
    const out: NotifyPrefs = {};
    for (const key of ["asignacion", "comentarios", "escala", "resumen", "usarFirma"] as const) {
      if (typeof src[key] === "boolean") out[key] = src[key] as boolean;
    }
    return out;
  } catch {
    return {}; // JSON corrupto = comportamiento por defecto, nunca rompe
  }
}

/**
 * (RF-122) ¿El usuario acepta notificaciones de la categoría `kind`?
 * Default true: perfil sin preferencias, campo ausente o JSON inválido.
 * Nunca lanza — una preferencia rota no debe bloquear la notificación.
 */
async function userAcceptsNotify(userId: string, kind: keyof NotifyPrefs): Promise<boolean> {
  try {
    const profile = await db.userProfile.findUnique({
      where: { userId },
      select: { notifyPrefs: true },
    });
    return parseNotifyPrefs(profile?.notifyPrefs)[kind] !== false;
  } catch {
    return true;
  }
}

/**
 * (RF-122) Filtra un lote de usuarios por preferencia en UNA sola consulta
 * (findMany del lote, nunca N queries). Devuelve el lote intacto ante
 * cualquier fallo de lectura: preferencias es un filtro, no un gate crítico.
 */
async function filterByNotifyPrefs(userIds: string[], kind: keyof NotifyPrefs): Promise<string[]> {
  try {
    const profiles = await db.userProfile.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, notifyPrefs: true },
    });
    const prefsByUser = new Map(profiles.map((p) => [p.userId, parseNotifyPrefs(p.notifyPrefs)]));
    return userIds.filter((id) => prefsByUser.get(id)?.[kind] !== false);
  } catch {
    return userIds;
  }
}

/** ¿Está activado el correo a agentes? (Setting, default false) */
async function agentEmailEnabled(): Promise<boolean> {
  try {
    const row = await db.setting.findUnique({ where: { key: "notify_agents_email" } });
    return row?.value === "true";
  } catch {
    return false;
  }
}

/**
 * Crea una notificación in-app para varios usuarios (deduplicando ids) y,
 * si el correo a agentes está activo y el tipo es operativo, les envía email.
 * v4.5.0 (RF-122): los tipos operativos mapeados en TYPE_TO_PREF se filtran
 * ANTES de crear las notificaciones según las preferencias de cada usuario.
 * Nunca lanza: una notificación rota no debe interrumpir la operación principal.
 */
export async function notifyUsers(userIds: (string | null | undefined)[], payload: NotifyPayload): Promise<void> {
  try {
    let ids = [...new Set(userIds.filter((u): u is string => !!u))];
    if (ids.length === 0) return;
    // Granularidad (RF-122): categoría del tipo → filtrado por usuario en lote.
    // Tipos sin categoría (seguridad/sistema/críticos/difusión) pasan siempre.
    const kind = TYPE_TO_PREF[payload.type];
    if (kind) ids = await filterByNotifyPrefs(ids, kind);
    if (ids.length === 0) return;
    await db.notification.createMany({
      data: ids.map((userId) => ({
        userId,
        type: payload.type,
        title: payload.title,
        body: payload.body ?? null,
        link: payload.link ?? null,
      })),
    });

    // Correo opcional a los destinatarios con email (solo tipos operativos)
    const emailWorthy: NotificationType[] = [
      "ticket_nuevo", "ticket_asignado", "ticket_transferido", "ticket_escalado", "ticket_comentario",
    ];
    if (emailWorthy.includes(payload.type) && (await agentEmailEnabled())) {
      const users = await db.user.findMany({
        where: { id: { in: ids }, active: true },
        select: { email: true, name: true },
      });
      for (const u of users) {
        if (!u.email) continue;
        void sendMail({
          to: u.email,
          subject: payload.title,
          text: `${payload.body ?? payload.title}\n\nRevisa la consola de Nexo TI para más detalle.`,
        });
      }
    }
  } catch (err) {
    console.error("[notify] no se pudo notificar:", err);
  }
}

/**
 * Notifica a todos los usuarios activos con los roles indicados (admin/agente).
 * v4.5.0 (RF-122): el broadcast de roles SÍ lleva tipos filtrables (p. ej.
 * ticket_escalado hacia admins en el barrido SLA), así que el filtrado por
 * preferencia se aplica igualmente — delega en notifyUsers, que resuelve el
 * lote completo con una sola consulta de perfiles.
 */
export async function notifyRoles(roles: string[], payload: NotifyPayload, excludeUserIds: (string | null | undefined)[] = []): Promise<void> {
  try {
    const exclude = new Set(excludeUserIds.filter((u): u is string => !!u));
    const users = await db.user.findMany({
      where: { role: { in: roles }, active: true },
      select: { id: true },
    });
    await notifyUsers(
      users.map((u) => u.id).filter((id) => !exclude.has(id)),
      payload
    );
  } catch (err) {
    console.error("[notifyRoles] error:", err);
  }
}

/** Notifica al solicitante de un ticket (si tiene cuenta de usuario) — p.ej. resolución + encuesta. */
export async function notifyRequesterUser(requesterId: string | null | undefined, payload: NotifyPayload): Promise<void> {
  // El solicitante SIEMPRE recibe la resolución/encuesta de su propio ticket:
  // pasa por notifyUsers, pero esos tipos no están en TYPE_TO_PREF (sin filtro).
  await notifyUsers([requesterId], payload);
}

// Re-export para consumidores que necesiten consultar la preferencia puntual
// de un usuario (p. ej. el resumen diario futuro de RF-122).
export { userAcceptsNotify };
