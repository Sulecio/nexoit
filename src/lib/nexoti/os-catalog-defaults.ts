// Nexo TI — Catálogo de sistemas operativos por defecto (v4.0, RF-67)
// Sembrado idempotente: solo inserta el catálogo si NO existe ninguna familia.
// Si el administrador ya personalizó el catálogo (añadió/renombró familias o
// versiones) NUNCA se re-siembra encima — la personalización es sagrada.
import { db } from "@/lib/db";

/** Catálogo por defecto: familias con sus versiones en orden de despliegue. */
export const DEFAULT_OS_CATALOG: Array<{ name: string; versions: string[] }> = [
  {
    name: "Windows",
    versions: [
      "11 Pro", "11 Home", "11 Enterprise",
      "10 Pro", "10 Home", "10 Enterprise",
      "Server 2022", "Server 2019", "Server 2016",
    ],
  },
  {
    name: "Linux",
    versions: [
      "Ubuntu 24.04 LTS", "Ubuntu 22.04 LTS", "Debian 12", "Debian 11",
      "RHEL 9", "Rocky Linux 9", "AlmaLinux 9", "CentOS Stream 9",
      "Fedora 40", "openSUSE Leap 15.6", "Arch Linux", "SUSE Linux Enterprise 15",
    ],
  },
  { name: "Android", versions: ["15", "14", "13", "12", "11"] },
  { name: "iOS", versions: ["iOS 18", "iOS 17", "iOS 16", "iPadOS 18", "iPadOS 17"] },
  { name: "macOS", versions: ["Sequoia 15", "Sonoma 14", "Ventura 13", "Monterey 12"] },
  { name: "BSD", versions: ["FreeBSD 14", "FreeBSD 13", "OpenBSD 7.6", "NetBSD 10"] },
  { name: "Otro", versions: ["Otro"] },
];

/**
 * Garantiza que el catálogo de SO exista. Si `osFamily` está vacío siembra
 * DEFAULT_OS_CATALOG (familias y versiones en orden); si ya hay familias,
 * no toca nada (respeta las personalizaciones del administrador).
 */
export async function ensureOsCatalog(): Promise<{ seeded: boolean }> {
  const families = await db.osFamily.count();
  if (families > 0) return { seeded: false };

  for (const [fIdx, fam] of DEFAULT_OS_CATALOG.entries()) {
    const family = await db.osFamily.create({
      data: { name: fam.name, sortOrder: (fIdx + 1) * 10 },
    });
    await db.osVersion.createMany({
      data: fam.versions.map((name, vIdx) => ({
        familyId: family.id,
        name,
        sortOrder: (vIdx + 1) * 10,
      })),
    });
  }
  return { seeded: true };
}
