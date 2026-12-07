// Nexo TI — API de gestión de datos demo (solo administradores) · POST /api/admin/data
// Acciones (todas destructivas): además de confirm: "CONFIRMAR" exigen la
// CLAVE MAESTRA de auditoría (RF-49) porque comprometen datos masivamente:
// - reset_demo        → recrea el dataset demo completo + catálogos del sistema
// - wipe_all          → vacía la base de datos (conserva SOLO el root, Setting, Currency y bitácora)
// - keep_categories   → como wipe_all pero conserva las categorías de la KB
// - purge_demo_users  → elimina todos los usuarios excepto el superadministrador root
// El usuario root ("administrador", isRoot) es indeleble en todas las operaciones.
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getSessionFromRequest, unauthorized, forbidden, isAdmin } from "@/lib/nexoti/auth";
import { logAudit, verifyMasterKey } from "@/lib/nexoti/audit";
import { seedDemoData } from "@/lib/nexoti/demo-seed";
import { ensureSeed, resetSeedCache } from "@/lib/nexoti/seed";
import { ensureRootAdmin } from "@/lib/nexoti/root-admin";

const ACTIONS = ["reset_demo", "wipe_all", "keep_categories", "purge_demo_users"] as const;
type Action = (typeof ACTIONS)[number];

/**
 * Borra todos los datos de negocio en orden seguro (hijos primero).
 * Conserva: el usuario root, Setting (personalización), Currency (catálogo) y
 * la bitácora de auditoría. Si keepCategories es true, conserva también KbCategory.
 */
async function wipeBusinessData(keepCategories: boolean): Promise<Record<string, number>> {
  const borrados: Record<string, number> = {};

  borrados["actividad"] = (await db.activityLog.deleteMany()).count;
  borrados["eventos de ticket"] = (await db.ticketEvent.deleteMany()).count;
  borrados["comentarios"] = (await db.ticketComment.deleteMany()).count;
  borrados["tareas de ticket"] = (await db.ticketTask.deleteMany()).count;
  borrados["presencias"] = (await db.ticketPresence.deleteMany()).count;
  borrados["colaboradores"] = (await db.ticketCollaborator.deleteMany()).count;
  // Auto-relación de tickets fusionados: nulizar ANTES de borrar en bloque
  await db.ticket.updateMany({ data: { mergedIntoId: null } });
  borrados["tickets"] = (await db.ticket.deleteMany()).count;
  borrados["tareas"] = (await db.task.deleteMany()).count;
  borrados["proyectos"] = (await db.project.deleteMany()).count;
  borrados["solicitudes de acceso"] = (await db.accessRequest.deleteMany()).count;
  borrados["licencias"] = (await db.license.deleteMany()).count;
  borrados["contratos"] = (await db.contract.deleteMany()).count;
  borrados["proveedores"] = (await db.supplier.deleteMany()).count;
  borrados["infraestructura"] = (await db.infraItem.deleteMany()).count;
  borrados["activos"] = (await db.asset.deleteMany()).count;
  borrados["correos recibidos"] = (await db.emailLog.deleteMany()).count;
  borrados["notificaciones"] = (await db.notificationLog.deleteMany()).count;
  borrados["respuestas guardadas"] = (await db.cannedResponse.deleteMany()).count;
  borrados["filtros de tickets"] = (await db.ticketFilter.deleteMany()).count;
  borrados["bandejas de correo"] = (await db.emailInbox.deleteMany()).count;
  borrados["temas de ayuda"] = (await db.helpTopic.deleteMany()).count;
  borrados["planes SLA"] = (await db.slaPlan.deleteMany()).count;
  borrados["miembros de equipos"] = (await db.teamMember.deleteMany()).count;
  borrados["equipos"] = (await db.team.deleteMany()).count;
  borrados["actualizaciones de incidencias"] = (await db.issueUpdate.deleteMany()).count;
  borrados["incidencias"] = (await db.issue.deleteMany()).count;
  borrados["vistas guardadas"] = (await db.savedView.deleteMany()).count;
  borrados["plantillas de correo"] = (await db.emailTemplate.deleteMany()).count;
  borrados["reglas de baneo"] = (await db.banRule.deleteMany()).count;
  borrados["artículos KB"] = (await db.kbArticle.deleteMany()).count;
  if (!keepCategories) {
    borrados["categorías KB"] = (await db.kbCategory.deleteMany()).count;
  }
  // Nulizar FK de usuarios a organizaciones ANTES de borrarlas
  await db.user.updateMany({ data: { organizationId: null } });
  borrados["organizaciones"] = (await db.organization.deleteMany()).count;
  // El resto de FKs de User son SetNull (o Cascade en TeamMember), gestionadas por el esquema.
  // Solo el root sobrevive al vaciado (los admins demo son datos demo). RF-50.
  borrados["usuarios"] = (await db.user.deleteMany({ where: { isRoot: false } })).count;
  borrados["departamentos"] = (await db.department.deleteMany()).count;
  borrados["sedes"] = (await db.site.deleteMany()).count;
  // Red de seguridad: el root debe existir siempre tras un vaciado
  await ensureRootAdmin();

  return borrados;
}

export async function POST(req: NextRequest) {
  try {
    const s = getSessionFromRequest(req);
    if (!s) return unauthorized();
    if (!isAdmin(s)) return forbidden();

    const body = (await req.json().catch(() => ({}))) as { action?: string; confirm?: string; masterKey?: string };
    const action = body.action as Action | undefined;
    if (!action || !ACTIONS.includes(action)) {
      return Response.json({ error: "Acción no válida" }, { status: 400 });
    }
    if (body.confirm !== "CONFIRMAR") {
      return Response.json({ error: "Confirmación requerida" }, { status: 400 });
    }
    // RF-49: las operaciones destructivas exigen la clave maestra de auditoría
    if (typeof body.masterKey !== "string" || !verifyMasterKey(body.masterKey)) {
      logAudit({
        user: s.name, role: s.role, action: "clave_maestra_rechazada", entity: "datos_demo",
        details: `Intento de '${action}' con clave maestra inválida`,
      });
      return Response.json(
        { error: "Clave maestra de auditoría incorrecta", needsMasterKey: true },
        { status: 403 }
      );
    }

    if (action === "reset_demo") {
      const { summary } = await seedDemoData();
      // Los catálogos del sistema (orgs, KB, incidencias, plantillas, baneo, vistas)
      // se borran en el proceso: se re-siembra con la caché invalidada.
      resetSeedCache();
      await ensureSeed();
      logAudit({
        user: s.name, role: s.role, action: "restablecer", entity: "datos_demo",
        details: `Datos demo recreados: ${JSON.stringify(summary)}`,
      });
      return Response.json({ ok: true, summary });
    }

    if (action === "wipe_all" || action === "keep_categories") {
      const borrados = await wipeBusinessData(action === "keep_categories");
      logAudit({
        user: s.name, role: s.role,
        action: action === "keep_categories" ? "vaciar_categorias" : "vaciar",
        entity: "datos_demo",
        details: `Base de datos vaciada: ${JSON.stringify(borrados)}`,
      });
      return Response.json({ ok: true, summary: { borrados } });
    }

    // purge_demo_users — solo el root sobrevive (RF-50)
    const removed = (await db.user.deleteMany({ where: { isRoot: false } })).count;
    await ensureRootAdmin();
    logAudit({
      user: s.name, role: s.role, action: "purgar_usuarios", entity: "datos_demo",
      details: `Usuarios eliminados (root preservado): ${removed}`,
    });
    return Response.json({ ok: true, removed });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/admin/data]", msg);
    return Response.json({ error: msg }, { status: 500 });
  }
}
