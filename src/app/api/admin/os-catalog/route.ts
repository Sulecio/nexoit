// Nexo TI — API del catálogo de sistemas operativos (v4.0, RF-67) · GET/POST /api/admin/os-catalog
// GET  (cualquier sesión autenticada) → familias con versiones y conteo de uso
//        por versión (para advertir en el admin antes de borrar).
// POST (solo admin) { action: "backfill" } → empareja el campo legacy
//        `specifications.SO` de los activos (p. ej. "Windows 11 Pro") con
//        "Familia + Versión" del catálogo, escribiendo el snapshot JSON en
//        Asset.osInstalls de los que matcheen.
// v4.7 (F-001): el conteo de uso y el backfill ya NO usan una tabla AssetOs
//        (eliminada del modelo): se calculan/escriben sobre el snapshot JSON
//        que cada activo guarda en Asset.osInstalls.
import { NextRequest } from "next/server";
import { z } from "zod";
import {
  db, ok, bad, serverError, logActivity,
} from "@/lib/nexoti/server";
import { getSessionFromRequest, isAdmin, unauthorized } from "@/lib/nexoti/auth";
import { ensureOsCatalog } from "@/lib/nexoti/os-catalog-defaults";
import { parseOsSnapshot, type OsInstallSnapshot } from "@/lib/nexoti/asset-os";

const backfillSchema = z.object({
  action: z.literal("backfill"),
});

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  try {
    await ensureOsCatalog();
    const families = await db.osFamily.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: {
        versions: {
          orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        },
      },
    });
    // v4.7 (F-001): uso por versión contado sobre el snapshot JSON Asset.osInstalls
    // (antes _count de la relación inexistente `assets` en OsVersion).
    const installedAssets = await db.asset.findMany({
      where: { osInstalls: { not: null } },
      select: { osInstalls: true },
    });
    const usageByVersion = new Map<string, number>();
    for (const asset of installedAssets) {
      for (const inst of parseOsSnapshot(asset.osInstalls)) {
        usageByVersion.set(inst.versionId, (usageByVersion.get(inst.versionId) ?? 0) + 1);
      }
    }
    return ok({
      data: families.map((f) => ({
        id: f.id, name: f.name, sortOrder: f.sortOrder, active: f.active,
        versions: f.versions.map((v) => ({
          id: v.id, name: v.name, sortOrder: v.sortOrder, active: v.active,
          _count: { assets: usageByVersion.get(v.id) ?? 0 },
        })),
      })),
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) return unauthorized();
  if (!isAdmin(session)) {
    return Response.json({ error: "Requiere rol de administrador" }, { status: 403 });
  }
  try {
    const parsed = backfillSchema.safeParse(await req.json());
    if (!parsed.success) return bad("Acción no válida");
    await ensureOsCatalog();

    // Catálogo completo en memoria: mapa "Familia Versión" → snapshot a instalar
    const families = await db.osFamily.findMany({
      include: { versions: { select: { id: true, name: true } } },
    });
    const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
    // (a) coincidencia exacta "familia versión" concatenada
    const exact = new Map<string, OsInstallSnapshot>();
    // (b) por familia: nombre normalizado de versión → snapshot
    const byFamily = new Map<string, Map<string, OsInstallSnapshot>>();
    for (const f of families) {
      const versions = new Map<string, OsInstallSnapshot>();
      for (const v of f.versions) {
        const snapshot: OsInstallSnapshot = { familyId: f.id, family: f.name, versionId: v.id, version: v.name };
        exact.set(norm(`${f.name} ${v.name}`), snapshot);
        versions.set(norm(v.name), snapshot);
      }
      byFamily.set(norm(f.name), versions);
    }

    // Activos con specifications.SO y sin SO del catálogo (legado por emparejar)
    const assets = await db.asset.findMany({
      where: { specifications: { not: null } },
      select: { id: true, specifications: true, osInstalls: true },
    });
    let totalRevisados = 0;
    let matched = 0;
    const toInstall: Array<{ assetId: string; install: OsInstallSnapshot }> = [];
    for (const asset of assets) {
      if (parseOsSnapshot(asset.osInstalls).length > 0) continue; // ya tiene SO del catálogo
      let so: unknown;
      try {
        so = (JSON.parse(asset.specifications ?? "{}") as Record<string, unknown>).SO;
      } catch {
        continue; // specifications no es JSON válido → nada que emparejar
      }
      if (typeof so !== "string" || !so.trim()) continue;
      totalRevisados++;
      const soNorm = norm(so);
      // (a) exacta concatenada · (b) startsWith familia + resto como versión
      // (c) solo familia → no se inventa versión: se queda sin emparejar
      let install: OsInstallSnapshot | undefined = exact.get(soNorm);
      if (!install) {
        for (const [famName, versions] of byFamily) {
          if (soNorm.startsWith(`${famName} `)) {
            install = versions.get(soNorm.slice(famName.length + 1));
            if (install) break;
          }
        }
      }
      if (install) {
        toInstall.push({ assetId: asset.id, install });
        matched++;
      }
    }

    if (toInstall.length > 0) {
      // v4.7 (F-001): ya no existe db.assetOs.createMany — el emparejamiento
      // escribe el snapshot JSON en Asset.osInstalls. Transacción para conservar
      // la atomicidad que tenía createMany: cada activo revisado aportaba como
      // máximo un emparejamiento (los que ya tienen SO quedan fuera).
      await db.$transaction(
        toInstall.map(({ assetId, install }) =>
          db.asset.update({
            where: { id: assetId },
            data: { osInstalls: JSON.stringify([install]) },
          })
        )
      );
    }
    await logActivity({
      entity: "os-catalog", entityId: "backfill", entityLabel: "Catálogo de SO",
      action: "backfill",
      details: { emparejados: matched, revisados: totalRevisados },
      byUserId: session.id,
    });
    return ok({ matched, totalRevisados });
  } catch (e) {
    return serverError(e);
  }
}
