// Nexo TI — Reporte de rendimiento del equipo de TI (KPIs por agente)
// GET /api/reports/agents?days=30 → { rangeDays, agents, departmentSummary, trend, totals }
// days permite 7 | 30 | 90 | 365 (default 30 ante valor inválido).
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/nexoti/auth";
import { ensureSeed } from "@/lib/nexoti/seed";

export const dynamic = "force-dynamic";

const ALLOWED_DAYS = new Set([7, 30, 90, 365]);
const DEFAULT_DAYS = 30;

const MS_HOUR = 3_600_000;
const MS_DAY = 86_400_000;

const AGENT_ROLES = ["agente", "admin"];
const OPEN_STATUS = new Set(["abierto", "en_progreso", "pendiente_usuario"]);
const DONE_STATUS = ["resuelto", "cerrado"];
const NO_DEPARTMENT = "Sin departamento";

// ---- Tipos ----

interface TicketSlice {
  assigneeId: string | null;
  status: string;
  createdAt: Date;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  closedAt: Date | null;
  slaDueAt: Date | null;
  satisfactionRating: number | null;
  departmentId?: string | null;
}

interface AgentAcc {
  assigned: number;
  open: number;
  resolved: number;
  overdue: number;
  firstResponseSum: number;
  firstResponseCount: number;
  resolutionSum: number;
  resolutionCount: number;
  slaOk: number;
  slaTotal: number;
  csatSum: number;
  csatCount: number;
}

interface DeptAcc {
  tickets: number;
  resolved: number;
  resolutionSum: number;
  resolutionCount: number;
}

interface AgentRow {
  id: string;
  name: string;
  email: string;
  assigned: number;
  open: number;
  resolved: number;
  resolutionRatePct: number;
  avgFirstResponseHs: number | null;
  avgResolutionHs: number | null;
  slaCompliancePct: number | null;
  csatAvg: number | null;
  csatCount: number;
  overdue: number;
}

// ---- Utilidades ----

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function newAcc(): AgentAcc {
  return {
    assigned: 0,
    open: 0,
    resolved: 0,
    overdue: 0,
    firstResponseSum: 0,
    firstResponseCount: 0,
    resolutionSum: 0,
    resolutionCount: 0,
    slaOk: 0,
    slaTotal: 0,
    csatSum: 0,
    csatCount: 0,
  };
}

/** Fecha de resolución efectiva: resolvedAt, o closedAt si resolvedAt es null */
function effectiveResolvedAt(t: TicketSlice): Date | null {
  return t.resolvedAt ?? t.closedAt;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Clave local YYYY-MM-DD para agrupar por día */
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// ---- Handler ----

export async function GET(request: Request) {
  try {
    // v4.4.2 (RF-99): reporte gerencial de desempeño del equipo — SOLO
    // administradores. Antes era público y exponía nombres, correos y KPIs de
    // todo el personal TI sin siquiera iniciar sesión.
    const guard = requireAdmin(request);
    if (guard instanceof Response) return guard;

    await ensureSeed();

    const url = new URL(request.url);
    const rawDays = Number(url.searchParams.get("days") ?? DEFAULT_DAYS);
    const days = ALLOWED_DAYS.has(rawDays) ? rawDays : DEFAULT_DAYS;

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    // Rango de `days` días calendario (incluye hoy completo)
    const rangeStart = new Date(todayStart.getTime() - (days - 1) * MS_DAY);

    const [users, departments, created, resolvedTickets] = await Promise.all([
      db.user.findMany({
        where: { role: { in: AGENT_ROLES } },
        select: { id: true, name: true, email: true, active: true },
        orderBy: { name: "asc" },
      }),
      db.department.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
      // Tickets creados dentro del rango (asignados, tendencia y departamentos)
      db.ticket.findMany({
        where: { createdAt: { gte: rangeStart } },
        select: {
          assigneeId: true,
          status: true,
          createdAt: true,
          firstResponseAt: true,
          resolvedAt: true,
          closedAt: true,
          slaDueAt: true,
          satisfactionRating: true,
          departmentId: true,
        },
      }),
      // Tickets resueltos dentro del rango (pueden haberse creado antes del rango)
      db.ticket.findMany({
        where: { status: { in: DONE_STATUS }, resolvedAt: { gte: rangeStart, lte: now } },
        select: {
          assigneeId: true,
          status: true,
          createdAt: true,
          firstResponseAt: true,
          resolvedAt: true,
          closedAt: true,
          slaDueAt: true,
          satisfactionRating: true,
        },
      }),
    ]);

    const deptById = new Map(departments.map((d) => [d.id, d.name]));
    const deptName = (id: string | null): string =>
      (id ? deptById.get(id) : undefined) ?? NO_DEPARTMENT;

    // ---- Acumuladores por agente ----
    const accById = new Map<string, AgentAcc>();
    const ensureAcc = (id: string): AgentAcc => {
      let a = accById.get(id);
      if (!a) {
        a = newAcc();
        accById.set(id, a);
      }
      return a;
    };
    const seenAssignee = new Set<string>();

    for (const t of created) {
      if (!t.assigneeId) continue;
      seenAssignee.add(t.assigneeId);
      const a = ensureAcc(t.assigneeId);
      a.assigned += 1;
      if (OPEN_STATUS.has(t.status)) {
        a.open += 1;
        if (t.slaDueAt && t.slaDueAt.getTime() < now.getTime()) a.overdue += 1;
      }
      if (t.firstResponseAt) {
        a.firstResponseSum += (t.firstResponseAt.getTime() - t.createdAt.getTime()) / MS_HOUR;
        a.firstResponseCount += 1;
      }
    }

    for (const t of resolvedTickets) {
      if (!t.assigneeId) continue;
      seenAssignee.add(t.assigneeId);
      const a = ensureAcc(t.assigneeId);
      a.resolved += 1;
      const fin = effectiveResolvedAt(t);
      if (fin) {
        a.resolutionSum += (fin.getTime() - t.createdAt.getTime()) / MS_HOUR;
        a.resolutionCount += 1;
        if (t.slaDueAt) {
          a.slaTotal += 1;
          if (fin.getTime() <= t.slaDueAt.getTime()) a.slaOk += 1;
        }
      }
      if (t.satisfactionRating !== null) {
        a.csatSum += t.satisfactionRating;
        a.csatCount += 1;
      }
    }

    // ---- Filas por agente (activos siempre; inactivos solo si tienen tickets en el rango) ----
    const agents: AgentRow[] = users
      .filter((u) => u.active || seenAssignee.has(u.id))
      .map((u) => {
        const a = accById.get(u.id);
        const assigned = a?.assigned ?? 0;
        const resolved = a?.resolved ?? 0;
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          assigned,
          open: a?.open ?? 0,
          resolved,
          resolutionRatePct: assigned > 0 ? round1((resolved / assigned) * 100) : 0,
          avgFirstResponseHs:
            a && a.firstResponseCount > 0
              ? round1(a.firstResponseSum / a.firstResponseCount)
              : null,
          avgResolutionHs:
            a && a.resolutionCount > 0 ? round1(a.resolutionSum / a.resolutionCount) : null,
          slaCompliancePct:
            a && a.slaTotal > 0 ? round1((a.slaOk / a.slaTotal) * 100) : null,
          csatAvg: a && a.csatCount > 0 ? round1(a.csatSum / a.csatCount) : null,
          csatCount: a?.csatCount ?? 0,
          overdue: a?.overdue ?? 0,
        };
      })
      .sort((x, y) => y.resolved - x.resolved || y.assigned - x.assigned || x.name.localeCompare(y.name));

    // ---- Totales del equipo (agregado de los agentes incluidos) ----
    const includedIds = new Set(agents.map((a) => a.id));
    const totalsAcc = { resolutionSum: 0, resolutionCount: 0, slaOk: 0, slaTotal: 0, csatSum: 0, csatCount: 0 };
    for (const [id, a] of accById) {
      if (!includedIds.has(id)) continue;
      totalsAcc.resolutionSum += a.resolutionSum;
      totalsAcc.resolutionCount += a.resolutionCount;
      totalsAcc.slaOk += a.slaOk;
      totalsAcc.slaTotal += a.slaTotal;
      totalsAcc.csatSum += a.csatSum;
      totalsAcc.csatCount += a.csatCount;
    }
    const totals = {
      tickets: agents.reduce((s, a) => s + a.assigned, 0),
      resolved: agents.reduce((s, a) => s + a.resolved, 0),
      avgResolutionHs:
        totalsAcc.resolutionCount > 0
          ? round1(totalsAcc.resolutionSum / totalsAcc.resolutionCount)
          : null,
      slaCompliancePct:
        totalsAcc.slaTotal > 0 ? round1((totalsAcc.slaOk / totalsAcc.slaTotal) * 100) : null,
      csatAvg: totalsAcc.csatCount > 0 ? round1(totalsAcc.csatSum / totalsAcc.csatCount) : null,
    };

    // ---- Resumen por departamento (tickets creados en el rango) ----
    const deptAcc = new Map<string, DeptAcc>();
    const ensureDept = (name: string): DeptAcc => {
      let d = deptAcc.get(name);
      if (!d) {
        d = { tickets: 0, resolved: 0, resolutionSum: 0, resolutionCount: 0 };
        deptAcc.set(name, d);
      }
      return d;
    };
    for (const t of created) {
      const d = ensureDept(deptName(t.departmentId ?? null));
      d.tickets += 1;
      const fin = effectiveResolvedAt(t);
      if (fin && DONE_STATUS.includes(t.status)) {
        d.resolved += 1;
        d.resolutionSum += (fin.getTime() - t.createdAt.getTime()) / MS_HOUR;
        d.resolutionCount += 1;
      }
    }
    const departmentSummary = Array.from(deptAcc.entries())
      .map(([name, d]) => ({
        name,
        tickets: d.tickets,
        resolved: d.resolved,
        avgResolutionHs: d.resolutionCount > 0 ? round1(d.resolutionSum / d.resolutionCount) : null,
      }))
      .sort((a, b) => b.tickets - a.tickets || a.name.localeCompare(b.name));

    // ---- Tendencia diaria: creados vs resueltos ----
    const trend: { date: string; created: number; resolved: number }[] = [];
    const trendIndex = new Map<string, number>();
    for (let i = 0; i < days; i++) {
      const key = dayKey(new Date(rangeStart.getTime() + i * MS_DAY));
      trendIndex.set(key, i);
      trend.push({ date: key, created: 0, resolved: 0 });
    }
    for (const t of created) {
      const i = trendIndex.get(dayKey(t.createdAt));
      if (i !== undefined) trend[i].created += 1;
    }
    for (const t of resolvedTickets) {
      const fin = effectiveResolvedAt(t);
      if (!fin) continue;
      const i = trendIndex.get(dayKey(fin));
      if (i !== undefined) trend[i].resolved += 1;
    }

    return Response.json({ rangeDays: days, agents, departmentSummary, trend, totals });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error interno";
    console.error("[api/reports/agents]", msg);
    return Response.json({ error: msg }, { status: 500 });
  }
}
