// Nexo TI — GDPR: exportación de datos personales · GET /api/users/me/export (v4.7)
// Requiere sesión. Reúne TODA la información personal del usuario autenticado
// (cuenta, perfil, contactos, tickets como solicitante, comentarios, preferencias
// y actividad reciente en la bitácora) y la devuelve como JSON descargable.
// NUNCA se incluyen secretos: password, totpSecret, backupCodes, verifyToken,
// resetToken (ni sus expiraciones) quedan fuera del export.
import { NextRequest } from "next/server";
import { db, notFound, serverError } from "@/lib/nexoti/server";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import { logAudit, readAudit } from "@/lib/nexoti/audit";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();

    // ---- Cuenta (lista blanca: cualquier secreto futuro queda fuera) ----
    const user = await db.user.findUnique({
      where: { id: session.id },
      select: {
        id: true,
        username: true,
        name: true,
        email: true,
        role: true,
        position: true,
        phone: true,
        departmentId: true,
        siteId: true,
        organizationId: true,
        active: true,
        isRoot: true,
        mustChangePassword: true,
        emailVerified: true,
        totpEnabled: true,
        createdAt: true,
        updatedAt: true,
        profile: true, // sin secretos: datos personales/laborales 1:1
        contacts: { orderBy: { sortOrder: "asc" } },
      },
    });
    if (!user) return notFound("Usuario no encontrado");

    // ---- Tickets donde es solicitante (solo metadatos + asunto) ----
    const tickets = await db.ticket.findMany({
      where: { requesterId: session.id },
      select: {
        id: true,
        code: true,
        type: true,
        title: true, // «subject» en el brief = campo `title` del schema
        priority: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    // ---- Comentarios de tickets autorados por el usuario ----
    const comentarios = await db.ticketComment.findMany({
      where: { authorId: session.id },
      select: {
        id: true,
        ticketId: true,
        body: true,
        isInternal: true,
        isSystem: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    });

    // ---- Actividad en la bitácora relacionada (aprox.: últimos 200 eventos
    // filtrados por nombre de usuario o correo en detalles) ----
    let actividad: unknown[] = [];
    try {
      const { entries } = readAudit({ limit: 200 });
      actividad = entries.filter(
        (e) => e.user === user.name || (e.details ?? "").toLowerCase().includes(user.email.toLowerCase())
      );
    } catch {
      actividad = [];
    }

    // ---- Preferencias (viven como columnas/JSON dentro del perfil) ----
    let notifyPrefs: unknown = null;
    if (user.profile?.notifyPrefs) {
      try {
        notifyPrefs = JSON.parse(user.profile.notifyPrefs);
      } catch {
        notifyPrefs = null;
      }
    }

    logAudit({
      user: session.name,
      role: session.role,
      action: "exportar_datos",
      entity: "usuario",
      entityId: session.id,
      details: "Exportación GDPR de datos personales (descarga JSON)",
    });

    const exportacion = {
      exportadoEn: new Date().toISOString(),
      usuario: {
        cuenta: {
          id: user.id,
          username: user.username,
          nombre: user.name,
          email: user.email,
          rol: user.role,
          puesto: user.position,
          telefono: user.phone,
          departamentoId: user.departmentId,
          sitioId: user.siteId,
          organizacionId: user.organizationId,
          activo: user.active,
          esRoot: user.isRoot,
          debeCambiarPassword: user.mustChangePassword,
          correoVerificado: user.emailVerified,
          dobleFactorActivo: user.totpEnabled,
          creadoEl: user.createdAt,
          actualizadoEl: user.updatedAt,
        },
        perfil: user.profile,
        contactos: user.contacts,
        ticketsSolicitados: tickets,
        comentarios,
        preferencias: {
          firma: user.profile?.signature ?? null,
          notificaciones: notifyPrefs,
          idiomaCorreos: user.profile?.emailLanguage ?? null,
          idioma: user.profile?.language ?? null,
          zonaHoraria: user.profile?.timezone ?? null,
        },
        actividad,
      },
    };

    // Nombre de archivo seguro: el username ya viene restringido, se sanea por si acaso
    const fileStem = (user.username ?? user.id).replace(/[^a-zA-Z0-9._-]/g, "");
    return new Response(JSON.stringify(exportacion, null, 2), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="nexoti-datos-${fileStem}.json"`,
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
