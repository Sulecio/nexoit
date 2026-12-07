// Nexo TI — API del sistema de ayuda: documento nuevo · POST /api/help/admin/docs/nuevo
// (v4.6, RF-141) Solo admin. Crea un .md completo en docs/ayuda a partir del
// contenido (frontmatter + cuerpo) que el editor envía con su plantilla
// precargada. Misma validación de contrato que el gate y que la ruta de
// contenido (PUT …/contenido): parse, 12 campos, prefijo con carpeta destino
// (modulo.* → modulos/, guia.* → guias/) y nombre de archivo saneado (solo
// [a-z0-9-]). 409 si ya existe un documento con ese id. Creación con escritura
// atómica (.tmp + rename); EACCES/EROFS/EPERM → 409 { error: "readonly" }.
// Auditoría HelpDocEvent (accion "creado") + log de actividad.
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, forbidden, logActivity } from "@/lib/nexoti/server";
import { requireSession, isAdmin } from "@/lib/nexoti/auth";
import { obtenerDoc } from "@/lib/nexoti/help/registry";
import { parseFrontmatter } from "@/lib/nexoti/help/frontmatter";
import { HELP_MODULOS_DIR, HELP_GUIAS_DIR } from "@/lib/nexoti/help/paths";
import type { HelpDocEstado, HelpDocMeta } from "@/lib/nexoti/help/types";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  contenido: z
    .string()
    .min(30, "El contenido debe tener al menos 30 caracteres")
    .max(65536, "El contenido admite hasta 65536 caracteres (64 KB)"),
});

// ---------- Validación del contrato v451-frontmatter (mismo rigor que el gate) ----------

const CAMPOS_REQUERIDOS = [
  "id", "titulo", "categoria", "tipo", "roles", "versionIntroducida",
  "versionAplicable", "ultimaActualizacion", "estado", "resumen", "palabrasClave",
] as const;
const CAMPOS_CONTRATO = new Set<string>([...CAMPOS_REQUERIDOS, "modulosRelacionados"]);
const ROLES_VALIDOS = new Set(["admin", "agente", "solicitante", "portal"]);
const CATEGORIAS_VALIDAS = new Set([
  "Operación", "Recursos", "Gestión", "Sistema", "Acceso", "Portal", "Guías", "Productividad",
]);
const RE_ID_DOC = /^(modulo|guia|concepto)\.[a-z0-9-]+$/;
const RE_VERSION = /^\d+\.\d+(\.\d+)?$/;
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Valida el meta parseado contra el contrato; devuelve errores legibles. */
function validarMetaContrato(meta: Record<string, unknown>): string[] {
  const errores: string[] = [];
  const faltan = CAMPOS_REQUERIDOS.filter((c) => !(c in meta));
  if (faltan.length > 0) errores.push(`Faltan campos obligatorios: ${faltan.join(", ")}.`);
  const extras = Object.keys(meta).filter((c) => !CAMPOS_CONTRATO.has(c));
  if (extras.length > 0) errores.push(`Claves fuera del contrato: ${extras.join(", ")}.`);

  if ("id" in meta && !RE_ID_DOC.test(String(meta.id ?? ""))) {
    errores.push('El id debe seguir el patrón "modulo.nombre", "guia.nombre" o "concepto.nombre" (minúsculas y guiones).');
  }
  if ("titulo" in meta && String(meta.titulo ?? "").trim().length < 3) {
    errores.push("El título debe tener al menos 3 caracteres.");
  }
  if ("categoria" in meta && !CATEGORIAS_VALIDAS.has(String(meta.categoria ?? ""))) {
    errores.push(`La categoría debe ser una de: ${[...CATEGORIAS_VALIDAS].join(", ")}.`);
  }
  if ("tipo" in meta && meta.tipo !== "usuario" && meta.tipo !== "administracion") {
    errores.push('El tipo debe ser "usuario" o "administracion".');
  }
  if ("modulosRelacionados" in meta && meta.modulosRelacionados !== undefined && !Array.isArray(meta.modulosRelacionados)) {
    errores.push("modulosRelacionados debe ser una lista de ids de módulo.");
  }
  if ("roles" in meta) {
    const roles = meta.roles;
    if (!Array.isArray(roles) || roles.length < 1 || !roles.every((r) => ROLES_VALIDOS.has(String(r)))) {
      errores.push("Los roles deben ser una lista con al menos uno de: admin, agente, solicitante, portal.");
    }
  }
  if ("versionIntroducida" in meta && !RE_VERSION.test(String(meta.versionIntroducida ?? ""))) {
    errores.push("versionIntroducida debe tener el formato X.Y o X.Y.Z (p. ej. 4.6).");
  }
  if ("versionAplicable" in meta && !RE_VERSION.test(String(meta.versionAplicable ?? ""))) {
    errores.push("versionAplicable debe tener el formato X.Y o X.Y.Z (p. ej. 4.6).");
  }
  if ("ultimaActualizacion" in meta && !RE_FECHA.test(String(meta.ultimaActualizacion ?? ""))) {
    errores.push("ultimaActualizacion debe ser una fecha YYYY-MM-DD.");
  }
  if ("estado" in meta && !["borrador", "publicado", "desactualizado"].includes(String(meta.estado))) {
    errores.push('El estado debe ser "borrador", "publicado" o "desactualizado".');
  }
  if ("resumen" in meta && String(meta.resumen ?? "").trim().length < 10) {
    errores.push("El resumen debe tener al menos 10 caracteres.");
  }
  if ("palabrasClave" in meta && !Array.isArray(meta.palabrasClave)) {
    errores.push("palabrasClave debe ser una lista.");
  }
  return errores;
}

/** ¿El error es un FS montado en solo lectura? (patrón de cambiarEstadoDoc). */
function esErrnoReadOnly(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === "EACCES" || code === "EROFS" || code === "EPERM";
}

/** Existencia del .md en disco (fs.promises no expone exists). */
async function existeArchivo(ruta: string): Promise<boolean> {
  try {
    await fs.stat(ruta);
    return true;
  } catch {
    return false; // ENOENT y demás: no existe
  }
}

/** Carpeta destino por prefijo del id; null si el prefijo no tiene carpeta. */
function carpetaDeDoc(id: string): string | null {
  if (id.startsWith("modulo.")) return HELP_MODULOS_DIR;
  if (id.startsWith("guia.")) return HELP_GUIAS_DIR;
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    if (!isAdmin(guard)) return forbidden();
    const session = guard;

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { contenido } = parsed.data;

    // 1) Frontmatter parseable (parseFrontmatter lanza con mensaje descriptivo).
    let metaCrudo: Record<string, unknown>;
    try {
      metaCrudo = parseFrontmatter(contenido).meta;
    } catch (e) {
      return bad(e instanceof Error ? e.message : "frontmatter inválido");
    }

    // 2) Contrato de los 12 campos (mismo rigor que el gate).
    const errores = validarMetaContrato(metaCrudo);
    if (errores.length > 0) return bad(errores.join(" "));

    // 3) Carpeta destino por prefijo + nombre de archivo saneado.
    const id = String(metaCrudo.id);
    const dir = carpetaDeDoc(id);
    if (!dir) {
      return bad('El id debe empezar por "modulo." o "guia." para tener carpeta destino en docs/ayuda.');
    }
    const nombreSaneado = id.slice(id.indexOf(".") + 1).replace(/[^a-z0-9-]/g, ""); // solo [a-z0-9-]
    const ruta = path.join(dir, `${nombreSaneado}.md`);

    // 4) 409 si ya existe un documento con ese id (registro o archivo huérfano).
    const existente = await obtenerDoc(id);
    if (existente || (await existeArchivo(ruta))) {
      return Response.json(
        { error: `Ya existe un documento de ayuda con el id «${id}».` },
        { status: 409 },
      );
    }

    // Meta validada → HelpDocMeta (los tipos están garantizados por el paso 2).
    const meta: HelpDocMeta = {
      id,
      titulo: String(metaCrudo.titulo),
      categoria: String(metaCrudo.categoria),
      tipo: metaCrudo.tipo === "administracion" ? "administracion" : "usuario",
      modulosRelacionados: Array.isArray(metaCrudo.modulosRelacionados)
        ? metaCrudo.modulosRelacionados.map((m) => String(m))
        : [],
      roles: (metaCrudo.roles as unknown[]).map((r) => String(r)),
      versionIntroducida: String(metaCrudo.versionIntroducida),
      versionAplicable: String(metaCrudo.versionAplicable),
      ultimaActualizacion: String(metaCrudo.ultimaActualizacion),
      estado: metaCrudo.estado as HelpDocEstado,
      resumen: String(metaCrudo.resumen),
      palabrasClave: Array.isArray(metaCrudo.palabrasClave)
        ? metaCrudo.palabrasClave.map((k) => String(k))
        : [],
    };

    // 5) Creación con escritura atómica (.tmp + rename), patrón de cambiarEstadoDoc.
    try {
      const tmp = `${ruta}.tmp`;
      await fs.writeFile(tmp, contenido, "utf8");
      await fs.rename(tmp, ruta);
    } catch (e) {
      if (esErrnoReadOnly(e)) return Response.json({ error: "readonly" }, { status: 409 });
      throw e;
    }

    // 6) Auditoría: evento del doc + log de actividad.
    await db.helpDocEvent.create({
      data: {
        docId: id,
        accion: "creado",
        estadoAnterior: null,
        estadoNuevo: meta.estado,
        actorId: session.id,
        actorName: session.name, // denormalizado: el historial no necesita join
        detalle: meta.resumen.slice(0, 100),
      },
    });
    await logActivity({
      entity: "helpDoc",
      entityId: id,
      entityLabel: meta.titulo,
      action: "creado",
      details: {
        titulo: meta.titulo,
        estado: meta.estado,
        categoria: meta.categoria,
        caracteres: contenido.length,
      },
    });

    return ok({ meta });
  } catch (e) {
    return serverError(e);
  }
}
