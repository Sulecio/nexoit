// Nexo TI — Semilla del catálogo de sistemas operativos (v4.0, RF-68)
//
// Módulo compartido (única fuente de verdad) usado por:
//   1) GET /api/os-catalog — bootstrap idempotente: si la tabla viene vacía
//      se siembra este catálogo antes de responder (el formulario de activos
//      siempre tiene datos disponibles, sin paso manual).
//   2) demo-seed.ts — la semilla demo llama a la misma función para no duplicar.
//
// Los activos NO referencian estos registros por FK: guardan un SNAPSHOT JSON
// (Asset.osInstalls), por lo que editar/eliminar el catálogo no rompe historial.
import { db } from "@/lib/db";

/** Catálogo por defecto de la organización (sortOrder ascendente). */
export const DEFAULT_OS_CATALOG: Array<{ name: string; versions: string[] }> = [
  {
    name: "Windows",
    versions: ["Server 2022", "Server 2019", "Server 2016", "11 Pro", "10 Pro", "8.1", "7"],
  },
  {
    name: "Linux",
    versions: [
      "Ubuntu 24.04 LTS", "Ubuntu 22.04 LTS", "Debian 12", "RHEL 9", "Rocky Linux 9",
      "CentOS 7", "Fedora 40", "openSUSE Leap 15", "Arch Linux",
    ],
  },
  { name: "Android", versions: ["15", "14", "13", "12", "11"] },
  { name: "iOS", versions: ["18", "17", "16", "15"] },
  { name: "iPadOS", versions: ["18", "17", "16"] },
  { name: "macOS", versions: ["Sequoia 15", "Sonoma 14", "Ventura 13", "Monterey 12"] },
  { name: "BSD", versions: ["FreeBSD 14", "FreeBSD 13", "OpenBSD 7", "NetBSD 10"] },
  { name: "ChromeOS", versions: [] },
  { name: "Otro", versions: [] },
];

/**
 * Siembra el catálogo por defecto SI Y SOLO SI la tabla OsFamily está vacía.
 * Idempotente: no sobreescribe las personalizaciones de la organización.
 *
 * @returns true si sembró (primera vez), false si ya había catálogo.
 */
export async function ensureOsCatalogSeeded(): Promise<boolean> {
  const existing = await db.osFamily.count();
  if (existing > 0) return false;

  for (let f = 0; f < DEFAULT_OS_CATALOG.length; f++) {
    const fam = DEFAULT_OS_CATALOG[f]!;
    await db.osFamily.create({
      data: {
        name: fam.name,
        sortOrder: f,
        active: true,
        versions: {
          create: fam.versions.map((name, v) => ({ name, sortOrder: v, active: true })),
        },
      },
    });
  }
  return true;
}

/**
 * Snapshots listos para Asset.osInstalls: busca familia+versión por nombre en el
 * catálogo YA sembrado (usado por la semilla demo para activos realistas).
 */
export async function osSnapshot(
  familyName: string,
  versionName?: string,
): Promise<string | null> {
  const fam = await db.osFamily.findFirst({
    where: { name: familyName },
    include: { versions: { where: versionName ? { name: versionName } : {}, take: 1 } },
  });
  if (!fam) return null;
  const ver = fam.versions[0] ?? null;
  return JSON.stringify([
    {
      familyId: fam.id,
      family: fam.name,
      versionId: ver?.id ?? null,
      version: ver?.name ?? null,
    },
  ]);
}
