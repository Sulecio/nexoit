// Nexo TI — API del sistema de ayuda: panel de administración · GET /api/help/admin/overview
// (v4.5.1, RF-127 · v4.6, RF-140) Radiografía del sistema de ayuda para el
// panel admin: versión de la app, cobertura del mapa, contadores por estado/tipo,
// docs con bandera "desactualizado" (versionAplicable < versionApp),
// funcionalidades documentadas y cobertura de funcionalidades POR MÓDULO
// (coberturaFuncionalidad: funcionalidades totales vs. con documentadoEn no
// nulo, desde el mismo mapaFuncional() que ya lee la ruta). Todo en cero/vacío
// si aún no hay mapa (T701) ni docs (T703).
import { NextRequest } from "next/server";
import { ok, serverError, forbidden } from "@/lib/nexoti/server";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";
import { listarDocs, mapaFuncional, versionApp, compararVersiones } from "@/lib/nexoti/help/registry";
import type { HelpOverview } from "@/lib/nexoti/help/types";

/** (RF-140) Cobertura de funcionalidades por módulo del mapa funcional. */
interface CoberturaFuncionalidadModulo {
  moduloId: string;
  nombre: string;
  total: number;
  documentadas: number;
}

interface CoberturaFuncionalidad {
  porModulo: CoberturaFuncionalidadModulo[];
  total: number;
  documentadas: number;
}

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    if (!isAdmin(guard)) return forbidden();

    const [version, docs, mapa] = await Promise.all([
      versionApp(),
      listarDocs(),
      mapaFuncional(),
    ]);

    const modulos = mapa?.modulos ?? [];
    const sinDoc: string[] = [];
    let documentados = 0;
    for (const m of modulos) {
      // Las pseudo-entradas guia.* del mapa no exigen doc modulo.<id>
      if (m.id.startsWith("guia.")) continue;
      const doc = docs.find((d) => d.id === `modulo.${m.id}`);
      if (!doc) sinDoc.push(m.id);
      else if (doc.estado === "publicado") documentados++;
    }

    const porEstado = { publicado: 0, borrador: 0, desactualizado: 0 };
    const porTipo = { usuario: 0, administracion: 0 };
    const docsOverview: HelpOverview["docs"] = docs.map((meta) => {
      porEstado[meta.estado] += 1;
      porTipo[meta.tipo] += 1;
      return {
        ...meta,
        desactualizado:
          meta.estado === "desactualizado" ||
          (meta.versionAplicable !== "" && compararVersiones(meta.versionAplicable, version) < 0),
      };
    });

    let totalFunc = 0;
    let funcDocumentadas = 0;
    const porModulo: CoberturaFuncionalidadModulo[] = [];
    for (const m of modulos) {
      let totalModulo = 0;
      let documentadasModulo = 0;
      for (const f of m.funcionalidades ?? []) {
        totalFunc++;
        totalModulo++;
        if (f.documentadoEn) {
          funcDocumentadas++;
          documentadasModulo++;
        }
      }
      porModulo.push({
        moduloId: m.id,
        nombre: m.nombre,
        total: totalModulo,
        documentadas: documentadasModulo,
      });
    }

    const overview: HelpOverview & { coberturaFuncionalidad: CoberturaFuncionalidad } = {
      versionApp: version,
      totalModulos: modulos.length,
      documentados,
      sinDoc,
      porEstado,
      porTipo,
      docs: docsOverview,
      funcionalidades: { total: totalFunc, documentadas: funcDocumentadas },
      coberturaFuncionalidad: {
        porModulo,
        total: totalFunc,
        documentadas: funcDocumentadas,
      },
    };
    return ok(overview);
  } catch (e) {
    return serverError(e);
  }
}
