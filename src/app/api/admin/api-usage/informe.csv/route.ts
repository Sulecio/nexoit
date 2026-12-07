// Nexo TI — Informe mensual de uso de la API en CSV (v4.9, RF-176) · GET /api/admin/api-usage/informe.csv
// Misma fuente de datos y validación que /api/admin/api-usage/informe
// (?mes=YYYY-MM, default el mes en curso UTC, guard admin), pero devuelve un
// archivo CSV descargable (BOM UTF-8 para Excel) con tres secciones:
//   ## Tokens         — consumo por token (igual que el JSON)
//   ## Endpoints      — top 20 por llamadas (ruta normalizada + método + errores)
//   ## Organizaciones — rollup por organización con presupuesto y % consumido
// Escapado CSV estándar: campos con coma, comillas o salto de línea se envuelven
// en comillas dobles duplicando las comillas internas (RFC 4180).
import { NextRequest } from "next/server";
import { db, bad, serverError } from "@/lib/nexoti/server";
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

/**
 * (v5.0.1, RS-21) Mitigación estándar CSV-injection (Excel/LibreOffice):
 * si el valor stringificado empieza con =, +, -, @, tab o CR se le antepone
 * un apóstrofo para que la hoja de cálculo lo trate como texto y no como
 * fórmula (=HYPERLINK, =cmd|'…', DDE…). Los valores vienen de nombres de
 * tokens/usuarios/organizaciones, varios auto-registrables.
 */
function csvSafe(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/** Escapa un campo CSV (RFC 4180): , " \n → comillas dobles con "" interno.
 *  Aplica primero csvSafe (anti formula-injection) y luego el quoted-printable. */
function csvCampo(valor: string | number | boolean | null | undefined): string {
  const s = csvSafe(
    valor == null
      ? ""
      : typeof valor === "boolean"
        ? valor
          ? "true"
          : "false"
        : String(valor)
  );
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Une una fila de campos en una línea CSV. */
function csvFila(campos: (string | number | boolean | null | undefined)[]): string {
  return campos.map(csvCampo).join(",");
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

    const [enabledRow, costoRow, monedaRow, rows, endpointRows] = await Promise.all([
      db.setting.findUnique({ where: { key: "api_billing_enabled" } }),
      db.setting.findUnique({ where: { key: "api_costo_por_llamada" } }),
      db.setting.findUnique({ where: { key: "api_moneda" } }),
      db.apiUsageMonthly.findMany({
        where: { mes: primerDiaMes(mes) },
        include: {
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

    const totalLlamadas = rows.reduce((suma, r) => suma + r.llamadas, 0);
    const totalCosto =
      Math.round(rows.reduce((suma, r) => suma + r.llamadas * costoPorLlamada, 0) * 100) / 100;

    const lineas: string[] = [];
    lineas.push(`# Informe de uso NEXOTI — mes ${mes}`);
    lineas.push(
      `# moneda: ${moneda}, costo por llamada: ${costoPorLlamada}, `
        + `facturación activa: ${billingActivo ? "sí" : "no"}, `
        + `total llamadas: ${totalLlamadas}, total costo: ${totalCosto}`
    );

    // --- Sección Tokens ---
    lineas.push("## Tokens");
    lineas.push(csvFila(["token", "usuario", "llamadas", "cuota", "costo_estimado", "revocado"]));
    for (const r of rows) {
      lineas.push(
        csvFila([
          r.token.name,
          r.token.user.name,
          r.llamadas,
          r.token.quotaMonthly ?? "",
          Math.round(r.llamadas * costoPorLlamada * 100) / 100,
          Boolean(r.token.revokedAt),
        ])
      );
    }

    // --- Sección Endpoints (top 20 por llamadas) ---
    const endpoints = endpointRows
      .map((r) => ({
        ruta: r.ruta,
        metodo: r.metodo,
        llamadas: r._sum.llamadas ?? 0,
        errores: r._sum.errores ?? 0,
      }))
      .sort((a, b) => b.llamadas - a.llamadas || a.ruta.localeCompare(b.ruta))
      .slice(0, 20);
    lineas.push("## Endpoints");
    lineas.push(csvFila(["ruta", "metodo", "llamadas", "errores"]));
    for (const e of endpoints) {
      lineas.push(csvFila([e.ruta, e.metodo, e.llamadas, e.errores]));
    }

    // --- Sección Organizaciones (rollup de presupuesto, RF-175) ---
    const porOrg = new Map<
      string,
      { nombre: string; llamadas: number; presupuesto: number | null }
    >();
    for (const r of rows) {
      const org = r.token.user.organization;
      if (!org) continue;
      const acum = porOrg.get(org.id) ?? {
        nombre: org.name,
        llamadas: 0,
        presupuesto: org.presupuestoMensual,
      };
      acum.llamadas += r.llamadas;
      porOrg.set(org.id, acum);
    }
    lineas.push("## Organizaciones");
    lineas.push(csvFila(["nombre", "llamadas", "costo", "presupuesto", "porcentaje"]));
    for (const o of [...porOrg.values()].filter((x) => x.llamadas > 0).sort((a, b) => b.llamadas - a.llamadas)) {
      const costo = Math.round(o.llamadas * costoPorLlamada * 100) / 100;
      const pct =
        o.presupuesto != null && o.presupuesto > 0
          ? Math.round((costo / o.presupuesto) * 100 * 100) / 100
          : null;
      lineas.push(csvFila([o.nombre, o.llamadas, costo, o.presupuesto, pct]));
    }

    const csv = "\uFEFF" + lineas.join("\n") + "\n";
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nexoti-informe-uso-${mes}.csv"`,
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
