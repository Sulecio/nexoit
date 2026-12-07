// Nexo TI — API del sistema de ayuda: guardado de contenido · PUT /api/help/admin/docs/[id]/contenido
// (v4.6, RF-141) Solo admin. Sobrescribe el .md COMPLETO (frontmatter + cuerpo)
// que el editor de documentación envía. Antes de escribir valida el contenido
// con el MISMO rigor que scripts/help-gate.ts (parse + contrato de los 12
// campos), exige que el id del frontmatter coincida con el de la URL y resuelve
// la carpeta destino por prefijo (modulo.* → modulos/, guia.* → guias/).
// Persistencia con escritura atómica (.tmp + rename, patrón de cambiarEstadoDoc):
// EACCES/EROFS/EPERM → 409 { error: "readonly" }. Auditoría HelpDocEvent
// (accion "contenido_actualizado") + log de actividad.
import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, forbidden, logActivity } from "@/lib/nexoti/server";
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

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const guard = requireSession(req);
    if (guard instanceof Response) return guard;
    if (!isAdmin(guard)) return forbidden();
    const session = guard;

    const { id } = await params;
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

    // 3) El id del frontmatter DEBE coincidir con el de la URL.
    const fmId = String(metaCrudo.id);
    if (fmId !== id) {
      return bad(`El id del frontmatter («${fmId}») no coincide con el id de la URL («${id}»).`);
    }

    // 4) Carpeta destino por prefijo.
    const dir = carpetaDeDoc(id);
    if (!dir) {
      return bad('El id debe empezar por "modulo." o "guia." para tener carpeta destino en docs/ayuda.');
    }
    const ruta = path.join(dir, `${id.slice(id.indexOf(".") + 1)}.md`);

    // 5) 404 si el documento no existe (registro + archivo físico).
    const anterior = await obtenerDoc(id);
    if (!anterior || !(await existeArchivo(ruta))) {
      return notFound("Documento de ayuda no encontrado");
    }

    // Meta validada → HelpDocMeta (los tipos están garantizados por el paso 2).
    const meta: HelpDocMeta = {
      id: fmId,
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

    // 6) Escritura atómica (.tmp + rename), patrón de cambiarEstadoDoc.
    try {
      const tmp = `${ruta}.tmp`;
      await fs.writeFile(tmp, contenido, "utf8");
      await fs.rename(tmp, ruta);
    } catch (e) {
      if (esErrnoReadOnly(e)) return Response.json({ error: "readonly" }, { status: 409 });
      throw e;
    }

    // 7) Auditoría: evento del doc + log de actividad. Si el contenido cambió
    //    también el estado, queda registrado en el par anterior/nuevo.
    const cambioEstado = anterior.meta.estado !== meta.estado;
    await db.helpDocEvent.create({
      data: {
        docId: id,
        accion: "contenido_actualizado",
        estadoAnterior: cambioEstado ? anterior.meta.estado : null,
        estadoNuevo: cambioEstado ? meta.estado : null,
        actorId: session.id,
        actorName: session.name, // denormalizado: el historial no necesita join
        detalle: meta.resumen.slice(0, 100),
      },
    });
    await logActivity({
      entity: "helpDoc",
      entityId: id,
      entityLabel: meta.titulo,
      action: "contenido_actualizado",
      details: {
        titulo: meta.titulo,
        estadoAnterior: cambioEstado ? anterior.meta.estado : null,
        estadoNuevo: cambioEstado ? meta.estado : null,
        caracteres: contenido.length,
      },
    });

    return ok({ meta });
  } catch (e) {
    return serverError(e);
  }
}
