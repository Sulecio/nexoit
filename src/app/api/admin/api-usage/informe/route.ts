// Nexo TI — Informe mensual de uso de la API (v4.8, RF-166 · v4.9 RF-175/RF-176) · GET /api/admin/api-usage/informe
// Solo administradores (requireAdmin). Agrega el ledger ApiUsageMonthly del
// mes indicado (?mes=YYYY-MM, default el mes en curso UTC) con el costo
// informativo por llamada configurado en /api/settings:
//   api_billing_enabled · api_costo_por_llamada · api_moneda
// Los tokens revocados SE INCLUYEN (su consumo es historial facturable) pero
// se marcan con revocado=true para que la UI los distinga.
// v4.9 (RF-176): añade `endpoints` (agregación por ruta normalizada + método,
// top 10 por llamadas, con errores) y `totalErrores`.
// v4.9 (RF-175): añade `organizaciones` — rollup del consumo del mes por la
// organización del dueño de cada token, con presupuesto mensual y % consumido.
import { NextRequest } from "next/server";
import { db, ok, bad, serverError } from "@/lib/nexoti/server";
import { requireAdmin } from "@/lib/nexoti/auth";

const MES_RE = /^(\d{4})-(\d{2})$/;

/** "YYYY-MM" del mes en curso (UTC). */
function mesActualISO(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Primer día (UTC) del mes "YYYY-MM" — clave de agrupación del ledger. */
function primerDiaMes(mes: string): Date {
  const [y, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1));
}

export async function GET(req: NextRequest) {
  try {
    const guard = requireAdmin(req);
    if (guard instanceof Response) return guard;

    // ?mes=YYYY-MM opcional: default el mes en curso; formato y rango sanos.
    let mes = mesActualISO();
    const param = req.nextUrl.searchParams.get("mes");
    if (param) {
      const m = MES_RE.exec(param);
      const year = m ? Number(m[1]) : NaN;
      const month = m ? Number(m[2]) : NaN;
      if (!m || month < 1 || month > 12 || year < 2020 || year > 2035) {
        return bad("Mes inválido: usa YYYY-MM");
      }
      mes = param;
    }

    const [enabledRow, costoRow, monedaRow, rows, meses, endpointRows] = await Promise.all([
      db.setting.findUnique({ where: { key: "api_billing_enabled" } }),
      db.setting.findUnique({ where: { key: "api_costo_por_llamada" } }),
      db.setting.findUnique({ where: { key: "api_moneda" } }),
      db.apiUsageMonthly.findMany({
        where: { mes: primerDiaMes(mes) },
        include: {
          // v4.9 (RF-175): la organización del dueño alimenta el rollup de
          // presupuesto (organizationId + presupuestoMensual).
          token: {
            include: {
              user: {
                select: {
                  name: true,
                  organizationId: true,
                  organization: { select: { id: true, name: true, presupuestoMensual: true } },
                },
              },
            },
          },
        },
        orderBy: { llamadas: "desc" },
      }),
      db.apiUsageMonthly.findMany({
        distinct: ["mes"],
        select: { mes: true },
        orderBy: { mes: "desc" },
      }),
      // v4.9 (RF-176): consumo y errores por endpoint, agrupado por ruta+método.
      db.apiUsageEndpoint.groupBy({
        by: ["ruta", "metodo"],
        where: { mes: primerDiaMes(mes) },
        _sum: { llamadas: true, errores: true },
      }),
    ]);

    const billingActivo = enabledRow?.value === "true";
    const costoParseado = Number.parseFloat(costoRow?.value ?? "");
    const costoPorLlamada =
      Number.isFinite(costoParseado) && costoParseado >= 0 ? costoParseado : 0;
    const moneda = monedaRow?.value?.trim() || "GTQ";

    const tokens = rows.map((r) => ({
      tokenId: r.tokenId,
      nombre: r.token.name,
      usuario: r.token.user.name,
      llamadas: r.llamadas,
      quotaMonthly: r.token.quotaMonthly,
      costo: Math.round(r.llamadas * costoPorLlamada * 100) / 100,
      revocado: Boolean(r.token.revokedAt),
    }));

    const totalLlamadas = rows.reduce((suma, r) => suma + r.llamadas, 0);
    const totalCosto =
      Math.round(tokens.reduce((suma, t) => suma + t.costo, 0) * 100) / 100;

    // v4.9 (RF-176): top 10 de endpoints por llamadas + total de errores del mes.
    const endpoints = endpointRows
      .map((r) => ({
        ruta: r.ruta,
        metodo: r.metodo,
        llamadas: r._sum.llamadas ?? 0,
        errores: r._sum.errores ?? 0,
      }))
      .sort((a, b) => b.llamadas - a.llamadas || a.ruta.localeCompare(b.ruta))
      .slice(0, 10);
    const totalErrores = endpointRows.reduce((suma, r) => suma + (r._sum.errores ?? 0), 0);

    // v4.9 (RF-175): rollup por organización del dueño del token — solo orgs
    // con consumo > 0; presupuesto null → pct null (sin seguimiento).
    const porOrg = new Map<
      string,
      { orgId: string; nombre: string; llamadas: number; presupuesto: number | null }
    >();
    for (const r of rows) {
      const org = r.token.user.organization;
      if (!org) continue; // tokens de usuarios sin organización
      const acum = porOrg.get(org.id) ?? {
        orgId: org.id,
        nombre: org.name,
        llamadas: 0,
        presupuesto: org.presupuestoMensual,
      };
      acum.llamadas += r.llamadas;
      porOrg.set(org.id, acum);
    }
    const organizaciones = [...porOrg.values()]
      .filter((o) => o.llamadas > 0)
      .map((o) => {
        const costo = Math.round(o.llamadas * costoPorLlamada * 100) / 100;
        const pct =
          o.presupuesto != null && o.presupuesto > 0
            ? Math.round((costo / o.presupuesto) * 100 * 100) / 100
            : null;
        return {
          orgId: o.orgId,
          nombre: o.nombre,
          llamadas: o.llamadas,
          costo,
          presupuesto: o.presupuesto,
          pct,
          excedido: pct != null && pct > 100,
        };
      })
      .sort((a, b) => b.llamadas - a.llamadas);

    return ok({
      mes,
      moneda,
      costoPorLlamada,
      billingActivo,
      totalLlamadas,
      totalCosto,
      tokens,
      mesesDisponibles: meses.map((m) => m.mes.toISOString().slice(0, 7)),
      // v4.9 (RF-176)
      endpoints,
      totalErrores,
      // v4.9 (RF-175)
      organizaciones,
    });
  } catch (e) {
    return serverError(e);
  }
}
