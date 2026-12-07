// Nexo TI — API pública v1: tablero de indicadores · GET /api/v1/dashboard (RF-136)
// Espejo de /api/dashboard con autenticación por token personal (scope
// dashboard:read). Solo personal TI, igual que el interno con requireStaff.
// Devuelve DashboardData (sin parámetros, siempre 200).
import { db, ok, serverError } from "@/lib/nexoti/server";
import { ensureSeed } from "@/lib/nexoti/seed";
import {
  ASSET_TYPES,
  PRIORITIES,
  TICKET_CATEGORIES,
  TICKET_SOURCES,
  TICKET_STATUS,
  isDict,
} from "@/lib/nexoti/constants";
import type { DashboardData } from "@/lib/nexoti/types";
import { requireApiToken } from "@/lib/nexoti/api-auth";

const MS_HOUR = 3_600_000;
const MS_DAY = 86_400_000;

const ACTIVE_TICKET_STATUS: string[] = ["abierto", "en_progreso"];
const OPEN_TICKET_STATUS: string[] = ["abierto", "en_progreso", "pendiente_usuario"];
const DONE_TICKET_STATUS: string[] = ["resuelto", "cerrado"];
const OPEN_TASK_STATUS: string[] = ["pendiente", "en_progreso"];

/** Días restantes a una fecha (negativo = ya vencido). */
function daysLeft(date: Date, now: Date): number {
  return Math.ceil((date.getTime() - now.getTime()) / MS_DAY);
}

/** Mes abreviado es-MX: "ene", "feb", ... "dic" */
function monthShort(d: Date): string {
  return d.toLocaleDateString("es-MX", { month: "short" }).replace(/\./g, "");
}

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const guard = await requireApiToken(req, "dashboard:read");
    if (guard instanceof Response) return guard;
    if (guard.role === "solicitante") {
      return Response.json(
        { error: "Requiere personal TI (administrador o agente)" },
        { status: 403 }
      );
    }
    await ensureSeed();
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const in7d = new Date(todayStart.getTime() + 7 * MS_DAY);
    const in60d = new Date(todayStart.getTime() + 60 * MS_DAY);
    const in90d = new Date(todayStart.getTime() + 90 * MS_DAY);
    const fourYearsAgo = new Date(now.getFullYear() - 4, now.getMonth(), now.getDate());
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      ticketStatus,
      ticketPriority,
      ticketSite,
      ticketCategory,
      vencidos,
      criticosAbiertos,
      agentes,
      agenteAbiertos,
      agenteResueltos,
      respuestaTickets,
      resueltosTickets,
      ticketsRecientes,
      assetStatus,
      assetType,
      assetSite,
      porRenovar,
      infraStatus,
      certificadosPorVencer,
      infraCriticos,
      tareasPendientes,
      tareasVencidas,
      recurrentesPendientes,
      completadasMes,
      projectStatus,
      proyectosEnRiesgo,
      progresoPromedio,
      accesosPendientes,
      sumaMensual,
      sumaAnual,
      sumaLicencias,
      contratosProx,
      licenciasProx,
      certificadosProx,
      actividad,
      recurrentesHechas,
      recurrentesTotal,
      sedes,
      ticketSource,
      satisfaccion,
      resueltosSla,
      escaladosAbiertos,
      sinAsignar,
      emailStatuses,
      emailsHoy,
    ] = await Promise.all([
      // ---- Tickets ----
      db.ticket.groupBy({ by: ["status"], _count: { _all: true } }),
      db.ticket.groupBy({ by: ["priority"], _count: { _all: true } }),
      db.ticket.groupBy({ by: ["siteId"], _count: { _all: true } }),
      db.ticket.groupBy({ by: ["category"], _count: { _all: true } }),
      db.ticket.count({ where: { status: { in: OPEN_TICKET_STATUS }, slaDueAt: { lt: now } } }),
      db.ticket.count({ where: { priority: "critica", status: { in: ACTIVE_TICKET_STATUS } } }),
      db.user.findMany({
        where: { role: "agente" },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      db.ticket.groupBy({
        by: ["assigneeId"],
        where: { status: { in: OPEN_TICKET_STATUS } },
        _count: { _all: true },
      }),
      db.ticket.groupBy({
        by: ["assigneeId"],
        where: { status: { in: DONE_TICKET_STATUS } },
        _count: { _all: true },
      }),
      db.ticket.findMany({
        where: { firstResponseAt: { not: null } },
        select: { createdAt: true, firstResponseAt: true },
      }),
      db.ticket.findMany({
        where: { resolvedAt: { not: null } },
        select: { createdAt: true, resolvedAt: true },
      }),
      db.ticket.findMany({ where: { createdAt: { gte: sixMonthsAgo } }, select: { createdAt: true } }),
      // ---- Activos ----
      db.asset.groupBy({ by: ["status"], _count: { _all: true } }),
      db.asset.groupBy({ by: ["type"], _count: { _all: true } }),
      db.asset.groupBy({ by: ["siteId"], _count: { _all: true } }),
      db.asset.count({ where: { purchaseDate: { lt: fourYearsAgo } } }),
      // ---- Infraestructura ----
      db.infraItem.groupBy({ by: ["status"], _count: { _all: true } }),
      db.infraItem.count({ where: { certificateExpiresAt: { gte: todayStart, lte: in60d } } }),
      db.infraItem.count({ where: { criticality: "critica" } }),
      // ---- Tareas ----
      db.task.count({ where: { status: { in: OPEN_TASK_STATUS } } }),
      db.task.count({ where: { status: { in: OPEN_TASK_STATUS }, dueDate: { lt: todayStart } } }),
      db.task.count({ where: { recurrence: { not: "unica" }, status: { in: OPEN_TASK_STATUS } } }),
      db.task.count({ where: { completedAt: { gte: startOfMonth } } }),
      // ---- Proyectos ----
      db.project.groupBy({ by: ["status"], _count: { _all: true } }),
      db.project.count({ where: { status: "activo", endDate: { lt: in7d } } }),
      db.project.aggregate({ _avg: { progress: true }, where: { status: "activo" } }),
      // ---- Accesos ----
      db.accessRequest.count({ where: { status: "pendiente" } }),
      // ---- Costos ----
      db.contract.aggregate({ _sum: { cost: true }, where: { billingCycle: "mensual" } }),
      db.contract.aggregate({ _sum: { cost: true }, where: { billingCycle: "anual" } }),
      db.license.aggregate({ _sum: { cost: true } }),
      // ---- Vencimientos (≤ 90 días, asc por fecha = asc por daysLeft) ----
      db.contract.findMany({
        where: { endDate: { lte: in90d } },
        orderBy: { endDate: "asc" },
        take: 10,
        select: { id: true, name: true, endDate: true, status: true },
      }),
      db.license.findMany({
        where: { expiresAt: { lte: in90d } },
        orderBy: { expiresAt: "asc" },
        take: 10,
        select: { id: true, softwareName: true, expiresAt: true },
      }),
      db.infraItem.findMany({
        where: { certificateExpiresAt: { lte: in90d } },
        orderBy: { certificateExpiresAt: "asc" },
        take: 10,
        select: { id: true, name: true, certificateExpiresAt: true },
      }),
      // ---- Actividad ----
      db.activityLog.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { byUser: true } }),
      db.task.count({ where: { recurrence: { not: "unica" }, status: "hecha" } }),
      db.task.count({ where: { recurrence: { not: "unica" } } }),
      db.site.findMany({ select: { id: true, name: true } }),
      // ---- Mesa de servicio ----
      db.ticket.groupBy({ by: ["source"], _count: { _all: true } }),
      db.ticket.aggregate({
        _avg: { satisfactionRating: true },
        _count: { _all: true },
        where: { satisfactionRating: { not: null } },
      }),
      db.ticket.findMany({
        where: { resolvedAt: { not: null }, slaDueAt: { not: null } },
        select: { resolvedAt: true, slaDueAt: true },
      }),
      db.ticket.count({ where: { escalated: true, status: { in: OPEN_TICKET_STATUS } } }),
      db.ticket.count({ where: { assigneeId: null, status: { in: OPEN_TICKET_STATUS } } }),
      db.emailLog.groupBy({ by: ["status"], _count: { _all: true } }),
      db.emailLog.count({ where: { createdAt: { gte: todayStart } } }),
    ]);

    // ---- Sedes: id → nombre ----
    const siteName = new Map(sedes.map((s) => [s.id, s.name]));
    const nombreSede = (siteId: string | null): string =>
      (siteId ? siteName.get(siteId) : undefined) ?? "Sin sede";

    // ---- Tickets ----
    const ticketByStatus = new Map(ticketStatus.map((g) => [g.status, g._count._all]));
    const ticketByPriority = new Map(ticketPriority.map((g) => [g.priority, g._count._all]));
    const totalTickets = ticketStatus.reduce((sum, g) => sum + g._count._all, 0);

    const porEstado = Object.entries(TICKET_STATUS)
      .map(([value, name]) => ({ name, value: ticketByStatus.get(value) ?? 0 }))
      .filter((d) => d.value > 0);

    const porPrioridad = Object.entries(PRIORITIES)
      .map(([value, name]) => ({ name, value: ticketByPriority.get(value) ?? 0 }))
      .filter((d) => d.value > 0);

    const porSedeTickets = ticketSite
      .map((g) => ({ name: nombreSede(g.siteId), value: g._count._all }))
      .sort((a, b) => b.value - a.value);

    const porCategoria = ticketCategory
      .flatMap((g) =>
        g.category && isDict(TICKET_CATEGORIES, g.category)
          ? [{ name: TICKET_CATEGORIES[g.category], value: g._count._all }]
          : []
      )
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    const abiertosPorAgente = new Map(agenteAbiertos.map((g) => [g.assigneeId ?? "", g._count._all]));
    const resueltosPorAgente = new Map(agenteResueltos.map((g) => [g.assigneeId ?? "", g._count._all]));
    const cargaAgentes = agentes
      .map((u) => ({
        name: u.name,
        abiertos: abiertosPorAgente.get(u.id) ?? 0,
        resueltos: resueltosPorAgente.get(u.id) ?? 0,
      }))
      .sort((a, b) => b.abiertos - a.abiertos || b.resueltos - a.resueltos || a.name.localeCompare(b.name));

    const mediaHoras = (pares: { inicio: Date; fin: Date }[]): number | null => {
      if (pares.length === 0) return null;
      const total = pares.reduce((sum, p) => sum + (p.fin.getTime() - p.inicio.getTime()), 0);
      return Math.round((total / pares.length / MS_HOUR) * 10) / 10;
    };

    const tiempoMedioRespuestaHrs = mediaHoras(
      respuestaTickets.flatMap((t) =>
        t.firstResponseAt ? [{ inicio: t.createdAt, fin: t.firstResponseAt }] : []
      )
    );
    const tiempoMedioResolucionHrs = mediaHoras(
      resueltosTickets.flatMap((t) =>
        t.resolvedAt ? [{ inicio: t.createdAt, fin: t.resolvedAt }] : []
      )
    );

    // Tickets creados por mes (últimos 6 meses, etiquetas es-MX abreviadas)
    const anioBase = sixMonthsAgo.getFullYear();
    const mesBase = sixMonthsAgo.getMonth();
    const creadosPorMes = Array.from({ length: 6 }, (_, i) => ({
      name: monthShort(new Date(anioBase, mesBase + i, 1)),
      value: 0,
    }));
    for (const t of ticketsRecientes) {
      const f = new Date(t.createdAt);
      const idx = (f.getFullYear() - anioBase) * 12 + (f.getMonth() - mesBase);
      if (idx >= 0 && idx < creadosPorMes.length) creadosPorMes[idx].value += 1;
    }

    // ---- Mesa de servicio: fuentes, satisfacción y cumplimiento SLA ----
    const porFuente = Object.entries(TICKET_SOURCES)
      .map(([value, name]) => ({
        name,
        value: ticketSource.find((g) => g.source === value)?._count._all ?? 0,
      }))
      .filter((d) => d.value > 0);

    const satisfaccionPromedio =
      satisfaccion._avg.satisfactionRating !== null
        ? Math.round(satisfaccion._avg.satisfactionRating * 10) / 10
        : null;

    const resueltosConSla = resueltosSla.filter((t) => t.resolvedAt! <= t.slaDueAt!).length;
    const slaCumplimiento =
      resueltosSla.length > 0
        ? Math.round((resueltosConSla / resueltosSla.length) * 100)
        : null;

    const emailByStatus = new Map(emailStatuses.map((g) => [g.status, g._count._all]));

    // ---- Activos ----
    const assetByStatus = new Map(assetStatus.map((g) => [g.status, g._count._all]));
    const totalAssets = assetStatus.reduce((sum, g) => sum + g._count._all, 0);
    const porTipo = assetType
      .flatMap((g) =>
        isDict(ASSET_TYPES, g.type) ? [{ name: ASSET_TYPES[g.type], value: g._count._all }] : []
      )
      .sort((a, b) => b.value - a.value);
    const porSedeAssets = assetSite
      .map((g) => ({ name: nombreSede(g.siteId), value: g._count._all }))
      .sort((a, b) => b.value - a.value);

    // ---- Infraestructura ----
    const infraByStatus = new Map(infraStatus.map((g) => [g.status, g._count._all]));
    const totalInfra = infraStatus.reduce((sum, g) => sum + g._count._all, 0);

    // ---- Proyectos ----
    const projectByStatus = new Map(projectStatus.map((g) => [g.status, g._count._all]));

    // ---- Vencimientos serializados ----
    const vencContratos = contratosProx.flatMap((c) =>
      c.endDate
        ? {
            id: c.id,
            name: c.name,
            endDate: c.endDate.toISOString(),
            daysLeft: daysLeft(c.endDate, now),
            status: c.status,
          }
        : []
    );
    const vencLicencias = licenciasProx.flatMap((l) =>
      l.expiresAt
        ? {
            id: l.id,
            softwareName: l.softwareName,
            expiresAt: l.expiresAt.toISOString(),
            daysLeft: daysLeft(l.expiresAt, now),
          }
        : []
    );
    const vencCertificados = certificadosProx.flatMap((c) =>
      c.certificateExpiresAt
        ? {
            id: c.id,
            name: c.name,
            certificateExpiresAt: c.certificateExpiresAt.toISOString(),
            daysLeft: daysLeft(c.certificateExpiresAt, now),
          }
        : []
    );

    const dashboard: DashboardData = {
      tickets: {
        total: totalTickets,
        abiertos: ticketByStatus.get("abierto") ?? 0,
        enProgreso: ticketByStatus.get("en_progreso") ?? 0,
        pendientesUsuario: ticketByStatus.get("pendiente_usuario") ?? 0,
        resueltos: ticketByStatus.get("resuelto") ?? 0,
        cerrados: ticketByStatus.get("cerrado") ?? 0,
        vencidos,
        criticosAbiertos,
        porEstado,
        porPrioridad,
        porSede: porSedeTickets,
        porCategoria,
        porFuente,
        cargaAgentes,
        tiempoMedioRespuestaHrs,
        tiempoMedioResolucionHrs,
        creadosPorMes,
        satisfaccionPromedio,
        satisfaccionTotal: satisfaccion._count._all,
        slaCumplimiento,
        escalados: escaladosAbiertos,
        sinAsignar,
      },
      emails: {
        recibidos: emailStatuses.reduce((s, g) => s + g._count._all, 0),
        procesados: emailByStatus.get("procesado") ?? 0,
        rechazados: emailByStatus.get("rechazado") ?? 0,
        duplicados: emailByStatus.get("duplicado") ?? 0,
        errores: emailByStatus.get("error") ?? 0,
        hoy: emailsHoy,
      },
      assets: {
        total: totalAssets,
        enUso: assetByStatus.get("en_uso") ?? 0,
        stock: assetByStatus.get("stock") ?? 0,
        mantenimiento: assetByStatus.get("mantenimiento") ?? 0,
        porTipo,
        porSede: porSedeAssets,
        porRenovar,
      },
      infra: {
        total: totalInfra,
        caidos: infraByStatus.get("caido") ?? 0,
        degradados: infraByStatus.get("degradado") ?? 0,
        certificadosPorVencer,
        criticos: infraCriticos,
      },
      tareas: {
        pendientes: tareasPendientes,
        vencidas: tareasVencidas,
        recurrentesPendientes,
        completadasMes,
      },
      proyectos: {
        activos: projectByStatus.get("activo") ?? 0,
        completados: projectByStatus.get("completado") ?? 0,
        enRiesgo: proyectosEnRiesgo,
        promedioProgreso: Math.round(progresoPromedio._avg.progress ?? 0),
      },
      accesos: { pendientes: accesosPendientes },
      costos: {
        mensualContratos: sumaMensual._sum.cost ?? 0,
        anualContratos: sumaAnual._sum.cost ?? 0,
        anualLicencias: sumaLicencias._sum.cost ?? 0,
        porSede: [],
      },
      vencimientos: {
        contratos: vencContratos,
        licencias: vencLicencias,
        certificados: vencCertificados,
      },
      actividad: actividad.map((a) => ({
        id: a.id,
        entity: a.entity,
        entityId: a.entityId,
        entityLabel: a.entityLabel,
        action: a.action,
        details: a.details,
        byUser: a.byUser
          ? {
              id: a.byUser.id,
              name: a.byUser.name,
              email: a.byUser.email,
              role: a.byUser.role,
              position: a.byUser.position,
              phone: a.byUser.phone,
              departmentId: a.byUser.departmentId,
              siteId: a.byUser.siteId,
              active: a.byUser.active,
              createdAt: a.byUser.createdAt.toISOString(),
              updatedAt: a.byUser.updatedAt.toISOString(),
            }
          : null,
        createdAt: a.createdAt.toISOString(),
      })),
      mantenimientosCumplimiento:
        recurrentesTotal > 0 ? Math.round((recurrentesHechas / recurrentesTotal) * 100) : 0,
    };

    return ok(dashboard);
  } catch (e) {
    return serverError(e);
  }
}
