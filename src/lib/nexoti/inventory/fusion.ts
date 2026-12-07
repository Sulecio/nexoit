/**
 * Nexo TI — Motor de fusión/deduplicación de activos (v5.1, RF-197)
 *
 * Tres operaciones (consumidas por la ingesta /api/agent/report y la cola de
 * revisión /api/inventory/merges):
 *
 *  - findMatch(identity): busca candidatos por identidad fuerte (UUID SMBIOS,
 *    serie, assetTag) y por red (MAC/hostname/IP en NetworkInterface) y puntúa
 *    cada uno con MERGE_RULE_WEIGHTS (§3.3 del blackboard). El score es el
 *    MAYOR peso de las reglas que coincidieron: solo la identidad de fábrica
 *    (uuid 1.0 / serie+marca 0.95 / assetTag 0.95) alcanza la banda de fusión
 *    automática (≥0.90); las señales débiles (MAC 0.7 / hostname 0.6 / IP 0.3
 *    / NetBIOS 0.3) acumulan evidencia en `rules` pero quedan por diseño en la
 *    banda de revisión humana (0.50–0.89) — nunca escalan a fusión automática.
 *
 *  - applyMerge(survivorId, absorbedId, mode, reviewedById?, extra?): aplica la
 *    política de survivorship §3.4 y escribe el MergeLog (state "aplicado",
 *    reversible). El absorbed NO se borra: queda como está y se distingue en
 *    los listados por su MergeLog aplicado no revertido. Con extra.mergeLogId
 *    actualiza el registro sugerido en lugar de crear uno nuevo (aprobación de
 *    la cola de revisión).
 *
 *  - revertMerge(mergeLogId): un-merge — restaura en el survivor los campos
 *    que la fusión tocó (identidad + interfaces de red) a partir de beforeJson,
 *    marca el MergeLog "revertido" y el absorbed vuelve a ser candidato normal
 *    de futuras coincidencias.
 */
import type { Prisma, MergeLog } from "@prisma/client";
import { db } from "@/lib/db";
import { MERGE_RULE_WEIGHTS } from "@/lib/nexoti/constants";

/** Regla de coincidencia que disparó un candidato: clave + peso §3.3. */
export interface MergeRule {
  clave: string;
  peso: number;
}

/** Identidad reportada (payload de agente) que alimenta la búsqueda. */
export interface MatchIdentity {
  uuid?: string | null;
  serialNumber?: string | null;
  manufacturer?: string | null;
  assetTag?: string | null;
  hostname?: string | null;
  /** MACs ya normalizadas (AA:BB:CC:DD:EE:FF, mayúsculas). */
  macs?: string[];
  ips?: string[];
}

/** Mejor candidato encontrado para un reporte entrante. */
export interface MatchResult {
  assetId: string;
  score: number;
  rules: MergeRule[];
}

/**
 * (v5.1, RF-195) Jerarquía de confianza de fuentes para survivorship §3.4:
 * agente > snmp > escáner > importación > manual. Sin fuente = -1 (lo más
 * débil: cualquier fuente reportada la supera).
 */
const SOURCE_RANK: Record<string, number> = {
  agente: 4,
  snmp: 3,
  escaner: 2,
  importacion: 1,
  manual: 0,
};

export function sourceRank(source: string | null | undefined): number {
  return source ? (SOURCE_RANK[source] ?? 0) : -1;
}

/** Comparación case-insensitive de dos strings no vacíos tras trim. */
const eq = (a?: string | null, b?: string | null): boolean => {
  const x = a?.trim().toLowerCase();
  const y = b?.trim().toLowerCase();
  return !!x && !!y && x === y;
};

/** Etiqueta corta del hostname (antes del primer punto — equivalente NetBIOS). */
const shortLabel = (h?: string | null): string => (h ?? "").trim().toLowerCase().split(".")[0] ?? "";

// ---------- findMatch (RF-197) ----------

/**
 * Busca el mejor activo candidato para la identidad reportada.
 * Devuelve null si no hay ningún candidato con al menos una regla coincidente;
 * la decisión de umbrales (≥0.90 auto / ≥0.50 revisión / resto alta nueva)
 * la toma quien llama (ingest.ts), no el motor.
 */
export async function findMatch(identity: MatchIdentity): Promise<MatchResult | null> {
  const macs = (identity.macs ?? []).filter(Boolean);
  const ips = (identity.ips ?? []).filter(Boolean);
  const hostname = identity.hostname?.trim() ?? "";

  // 1) Candidatos por identidad fuerte del propio Asset (uuid / serie / tag).
  //    `contains` en SQLite es LIKE (case-insensitive ASCII): reúne candidatos
  //    de forma amplia y la puntuación exacta se hace en JS con eq().
  const assetOr: Prisma.AssetWhereInput[] = [];
  if (identity.uuid?.trim()) assetOr.push({ uuid: { contains: identity.uuid.trim() } });
  if (identity.serialNumber?.trim()) assetOr.push({ serialNumber: { contains: identity.serialNumber.trim() } });
  if (identity.assetTag?.trim()) assetOr.push({ assetTag: { contains: identity.assetTag.trim() } });

  // 2) Candidatos por red: MAC exacta (normalizada), hostname o IP en las NICs.
  //    ips es un JSON '["a.b.c.d", …]' → se busca el elemento entre comillas.
  const nicOr: Prisma.NetworkInterfaceWhereInput[] = [];
  if (macs.length) nicOr.push({ mac: { in: macs } });
  if (hostname) nicOr.push({ hostname: { contains: hostname } });
  for (const ip of ips.slice(0, 16)) nicOr.push({ ips: { contains: `"${ip}"` } });

  const candidateIds = new Set<string>();
  if (assetOr.length) {
    const rows = await db.asset.findMany({ where: { OR: assetOr }, select: { id: true } });
    rows.forEach((r) => candidateIds.add(r.id));
  }
  if (nicOr.length) {
    const rows = await db.networkInterface.findMany({ where: { OR: nicOr }, select: { id: true, assetId: true } });
    rows.forEach((r) => candidateIds.add(r.assetId));
  }
  if (candidateIds.size === 0) return null;

  // 3) Los activos absorbidos por una fusión VIGENTE (aplicada y no revertida)
  //    dejan de ser candidatos: su identidad ya vive en el survivor. Al
  //    revertir una fusión el absorbed reaparece aquí automáticamente.
  const absorbedIds = await db.mergeLog.findMany({
    where: { state: "aplicado", revertedAt: null },
    select: { absorbedId: true },
  });
  absorbedIds.forEach((m) => candidateIds.delete(m.absorbedId));
  if (candidateIds.size === 0) return null;

  const assets = await db.asset.findMany({
    where: { id: { in: [...candidateIds] } },
    include: { networkInterfaces: true },
  });

  let best: MatchResult | null = null;
  for (const asset of assets) {
    const rules: MergeRule[] = [];

    // UUID SMBIOS: identidad de fábrica (peso máximo).
    if (eq(identity.uuid, asset.uuid)) rules.push({ clave: "uuid", peso: MERGE_RULE_WEIGHTS.uuid });

    // Serie + marca: la serie coincide y la marca no se contradice (falta en
    // alguno de los dos lados o es la misma). Marca distinta = señales
    // contradictorias → la regla no dispara.
    if (eq(identity.serialNumber, asset.serialNumber)) {
      const marcaCompatible =
        !identity.manufacturer?.trim() || !asset.brand?.trim() || eq(identity.manufacturer, asset.brand);
      if (marcaCompatible) rules.push({ clave: "serialBrand", peso: MERGE_RULE_WEIGHTS.serialBrand });
    }

    // Etiqueta física (assetTag).
    if (eq(identity.assetTag, asset.assetTag)) rules.push({ clave: "assetTag", peso: MERGE_RULE_WEIGHTS.assetTag });

    // MAC compartida en las NICs registradas del candidato.
    const nicMacs = asset.networkInterfaces.map((n) => n.mac);
    if (macs.some((m) => nicMacs.includes(m))) rules.push({ clave: "mac", peso: MERGE_RULE_WEIGHTS.mac });

    // Hostname completo (FQDN) en las NICs del candidato.
    let hostnameOk = false;
    if (hostname && asset.networkInterfaces.some((n) => eq(hostname, n.hostname))) {
      rules.push({ clave: "hostname", peso: MERGE_RULE_WEIGHTS.hostname });
      hostnameOk = true;
    }

    // IP reportada presente en las IPs registradas del candidato.
    const ipsSet = new Set<string>();
    asset.networkInterfaces.forEach((n) => {
      try {
        (JSON.parse(n.ips ?? "[]") as unknown[]).forEach((ip) => {
          if (typeof ip === "string") ipsSet.add(ip.trim());
        });
      } catch {
        // ips corruptas en BD: se ignoran para el scoring
      }
    });
    if (ips.some((ip) => ipsSet.has(ip))) rules.push({ clave: "ip", peso: MERGE_RULE_WEIGHTS.ip });

    // Nombre corto (NetBIOS): la etiqueta base del hostname coincide sin ser
    // el hostname completo (p. ej. "SALAJUNTAS" vs "salajuntas.empresa.local").
    if (!hostnameOk) {
      const corto = shortLabel(hostname);
      if (corto && asset.networkInterfaces.some((n) => shortLabel(n.hostname) === corto)) {
        rules.push({ clave: "netbios", peso: MERGE_RULE_WEIGHTS.netbios });
      }
    }

    if (rules.length === 0) continue;
    const score = Math.max(...rules.map((r) => r.peso));
    if (!best || score > best.score) best = { assetId: asset.id, score, rules };
  }
  return best;
}

// ---------- applyMerge (RF-197, survivorship §3.4) ----------

/** Respaldo previo del survivor para el un-merge (solo lo que la fusión toca). */
interface MergeBeforeJson {
  /** v5.1: uuid que el absorbed cedió al survivor — se devuelve al revertir. */
  cededUuid?: string | null;
  identity: {
    uuid: string | null;
    serialNumber: string | null;
    assetTag: string | null;
    brand: string | null;
    model: string | null;
  };
  nics: Array<{
    mac: string;
    name: string | null;
    ips: string | null;
    hostname: string | null;
    lastSeenAt: string;
  }>;
  software: Array<{
    name: string;
    version: string | null;
    publisher: string | null;
    firstSeenAt: string;
    lastSeenAt: string;
    uninstalledAt: string | null;
  }>;
  components: Array<{ kind: string; name: string; detail: string | null; serial: string | null }>;
}

const buildBeforeJson = (
  survivor: Prisma.AssetGetPayload<{ include: { networkInterfaces: true; softwareInstalled: true; components: true } }>,
): MergeBeforeJson => ({
  identity: {
    uuid: survivor.uuid,
    serialNumber: survivor.serialNumber,
    assetTag: survivor.assetTag,
    brand: survivor.brand,
    model: survivor.model,
  },
  nics: survivor.networkInterfaces.map((n) => ({
    mac: n.mac,
    name: n.name,
    ips: n.ips,
    hostname: n.hostname,
    lastSeenAt: n.lastSeenAt.toISOString(),
  })),
  software: survivor.softwareInstalled.map((s) => ({
    name: s.name,
    version: s.version,
    publisher: s.publisher,
    firstSeenAt: s.firstSeenAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    uninstalledAt: s.uninstalledAt ? s.uninstalledAt.toISOString() : null,
  })),
  components: survivor.components.map((c) => ({
    kind: c.kind,
    name: c.name,
    detail: c.detail,
    serial: c.serial,
  })),
});

/**
 * Aplica la fusión absorbed → survivor con la política de survivorship §3.4:
 *
 *  - Identidad (uuid/serie/tag/marca/modelo): solo si el survivor NO la tiene
 *    o la fuente del absorbed es más confiable (agente > snmp > escáner >
 *    importación > manual). Nota: `uuid` es @unique — cuando el survivor la
 *    adopta, el absorbed se la CEDE (queda null con nota): es la única forma
 *    de respetar la unicidad sin borrar al absorbed.
 *  - Volátiles (hostname/IPs): siempre los del absorbed (upsert de NICs por MAC).
 *  - Financieros (costo/factura/proveedor/depreciación/arrendamiento): NUNCA
 *    se sobrescriben — la ingesta automática no toca dinero.
 *  - Estructurado: componentes del absorbed que el survivor no tenga se copian
 *    (por kind+nombre+serie); software con upsert por nombre (firstSeenAt
 *    conserva el más antiguo, lastSeenAt ahora, revive si estaba desinstalado);
 *    NICs con upsert por MAC.
 *
 * El absorbed NO se borra. Devuelve el MergeLog escrito/actualizado.
 */
export async function applyMerge(
  survivorId: string,
  absorbedId: string,
  mode: "auto" | "manual",
  reviewedById?: string | null,
  extra?: { score?: number; rules?: MergeRule[]; mergeLogId?: string },
): Promise<MergeLog> {
  if (survivorId === absorbedId) {
    throw new Error("El survivor y el absorbido no pueden ser el mismo activo");
  }
  return db.$transaction(async (tx) => {
    const survivor = await tx.asset.findUnique({
      where: { id: survivorId },
      include: { networkInterfaces: true, softwareInstalled: true, components: true },
    });
    const absorbed = await tx.asset.findUnique({
      where: { id: absorbedId },
      include: { networkInterfaces: true, softwareInstalled: true, components: true },
    });
    if (!survivor) throw new Error("El activo survivor no existe");
    if (!absorbed) throw new Error("El activo absorbido no existe");

    const beforeJson = buildBeforeJson(survivor);

    // ---- Survivorship: identidad ----
    const entrante = sourceRank(absorbed.inventorySource);
    const actual = sourceRank(survivor.inventorySource);
    const gana = (nuevo: string | null | undefined, previo: string | null | undefined) =>
      !!nuevo?.trim() && (!previo?.trim() || entrante > actual);

    const data: Prisma.AssetUncheckedUpdateInput = {};
    if (gana(absorbed.uuid, survivor.uuid)) data.uuid = absorbed.uuid!.trim();
    if (gana(absorbed.serialNumber, survivor.serialNumber)) data.serialNumber = absorbed.serialNumber!.trim();
    if (gana(absorbed.assetTag, survivor.assetTag)) data.assetTag = absorbed.assetTag!.trim();
    if (gana(absorbed.brand, survivor.brand)) data.brand = absorbed.brand!.trim();
    if (gana(absorbed.model, survivor.model)) data.model = absorbed.model!.trim();
    // Frescura consolidada: el survivor hereda el último inventario y la fuente
    // más confiable de los dos (los financieros quedan intactos por diseño).
    const newest =
      !survivor.lastInventoryAt || (absorbed.lastInventoryAt && absorbed.lastInventoryAt > survivor.lastInventoryAt)
        ? absorbed.lastInventoryAt
        : survivor.lastInventoryAt;
    if (newest) data.lastInventoryAt = newest;
    if (entrante > actual && absorbed.inventorySource) data.inventorySource = absorbed.inventorySource;

    if (Object.keys(data).length > 0) {
      // Cesión de UUID (única en BD): si el survivor va a adoptar el uuid del
      // absorbed, este último lo libera PRIMERO — el @unique se valida en el
      // momento del update del survivor, no al final de la transacción. El
      // absorbed sigue existiendo (marcado por su MergeLog aplicado).
      const cedeUuid = typeof data.uuid === "string" && data.uuid === (absorbed.uuid ?? "").trim();
      if (cedeUuid) {
        // El respaldo registra el uuid cedido para que el un-merge pueda
        // devolvérselo al absorbed (reversibilidad completa, RF-197).
        beforeJson.cededUuid = absorbed.uuid!.trim();
        await tx.asset.update({
          where: { id: absorbedId },
          data: {
            uuid: null,
            notes: `${absorbed.notes ? `${absorbed.notes}\n` : ""}[Fusionado en ${survivor.code} — UUID cedido al survivor]`,
          },
        });
      }
      await tx.asset.update({ where: { id: survivorId }, data });
    }

    // ---- Estructurado: componentes (solo los que falten) ----
    const compKey = (kind: string, name: string, serial: string | null) =>
      `${kind}|${name.trim().toLowerCase()}|${(serial ?? "").trim().toLowerCase()}`;
    const survivorComps = new Set(survivor.components.map((c) => compKey(c.kind, c.name, c.serial)));
    for (const c of absorbed.components) {
      if (!survivorComps.has(compKey(c.kind, c.name, c.serial))) {
        await tx.assetComponent.create({
          data: { assetId: survivorId, kind: c.kind, name: c.name, detail: c.detail, serial: c.serial },
        });
      }
    }

    // ---- Estructurado: software (upsert por nombre) ----
    const ahora = new Date();
    const porNombre = new Map(survivor.softwareInstalled.map((s) => [s.name.trim().toLowerCase(), s]));
    for (const s of absorbed.softwareInstalled) {
      const existente = porNombre.get(s.name.trim().toLowerCase());
      if (existente) {
        await tx.softwareInstallation.update({
          where: { id: existente.id },
          data: {
            version: s.version ?? existente.version,
            publisher: s.publisher ?? existente.publisher,
            // firstSeenAt conserva el más antiguo de los dos
            firstSeenAt: existente.firstSeenAt < s.firstSeenAt ? existente.firstSeenAt : s.firstSeenAt,
            lastSeenAt: ahora,
            uninstalledAt: null, // el absorbed lo reporta instalado → revive
          },
        });
      } else {
        await tx.softwareInstallation.create({
          data: {
            assetId: survivorId, name: s.name, version: s.version, publisher: s.publisher,
            firstSeenAt: s.firstSeenAt, lastSeenAt: ahora, uninstalledAt: null,
          },
        });
      }
    }

    // ---- Volátiles: NICs (upsert por MAC, siempre los datos del absorbed) ----
    for (const n of absorbed.networkInterfaces) {
      await tx.networkInterface.upsert({
        where: { assetId_mac: { assetId: survivorId, mac: n.mac } },
        update: { name: n.name, ips: n.ips, hostname: n.hostname, lastSeenAt: ahora },
        create: { assetId: survivorId, mac: n.mac, name: n.name, ips: n.ips, hostname: n.hostname, lastSeenAt: ahora },
      });
    }

    // ---- MergeLog: nuevo registro o actualización del sugerido ----
    if (extra?.mergeLogId) {
      return tx.mergeLog.update({
        where: { id: extra.mergeLogId },
        data: {
          state: "aplicado",
          mode,
          reviewedById: reviewedById ?? null,
          beforeJson: JSON.stringify(beforeJson),
          revertedAt: null,
          ...(extra.score !== undefined ? { score: extra.score } : {}),
          ...(extra.rules ? { rules: JSON.stringify(extra.rules) } : {}),
        },
      });
    }
    return tx.mergeLog.create({
      data: {
        survivorId,
        absorbedId,
        score: extra?.score ?? 0,
        rules: JSON.stringify(extra?.rules ?? []),
        mode,
        reviewedById: reviewedById ?? null,
        state: "aplicado",
        beforeJson: JSON.stringify(beforeJson),
      },
    });
  });
}

// ---------- revertMerge (un-merge, RF-197/198) ----------

/**
 * Revierte una fusión aplicada: restaura en el survivor la identidad y las
 * interfaces de red que tenía ANTES (beforeJson), marca el MergeLog
 * "revertido" con revertedAt y el absorbed vuelve a ser candidato normal en
 * findMatch. El software/componentes que la fusión AÑADIÓ al survivor se
 * conservan (la fusión nunca elimina filas estructuradas — solo suma), por lo
 * que revertir identidad + red deshace la consolidación sin perder historial.
 */
export async function revertMerge(mergeLogId: string): Promise<MergeLog> {
  return db.$transaction(async (tx) => {
    const log = await tx.mergeLog.findUnique({ where: { id: mergeLogId } });
    if (!log) throw new Error("Registro de fusión no encontrado");
    if (log.state !== "aplicado") {
      throw new Error("Solo se puede revertir una fusión en estado aplicado");
    }
    let before: MergeBeforeJson;
    try {
      before = JSON.parse(log.beforeJson) as MergeBeforeJson;
    } catch {
      throw new Error("La fusión no tiene respaldo previo legible (beforeJson corrupto)");
    }

    const survivor = await tx.asset.findUnique({ where: { id: log.survivorId } });
    if (!survivor) throw new Error("El activo survivor ya no existe");

    // Identidad restaurada tal cual estaba antes de fusionar.
    await tx.asset.update({
      where: { id: log.survivorId },
      data: {
        uuid: before.identity.uuid ?? null,
        serialNumber: before.identity.serialNumber ?? null,
        assetTag: before.identity.assetTag ?? null,
        brand: before.identity.brand ?? null,
        model: before.identity.model ?? null,
      },
    });

    // Devolución del uuid cedido: si la fusión le quitó el uuid al absorbed
    // (cedido al survivor, que ya lo liberó al restaurar su identidad previa),
    // el un-merge se lo devuelve — siempre en ese orden para respetar el @unique.
    if (before.cededUuid) {
      const absorbed = await tx.asset.findUnique({ where: { id: log.absorbedId } });
      if (absorbed && !absorbed.uuid) {
        await tx.asset.update({ where: { id: log.absorbedId }, data: { uuid: before.cededUuid } });
      }
    }

    // NICs: fuera las que agregó la fusión, restauradas las preexistentes.
    const antesPorMac = new Map(before.nics.map((n) => [n.mac, n]));
    const actuales = await tx.networkInterface.findMany({ where: { assetId: log.survivorId } });
    for (const n of actuales) {
      const previa = antesPorMac.get(n.mac);
      if (!previa) {
        await tx.networkInterface.delete({ where: { id: n.id } });
      } else {
        await tx.networkInterface.update({
          where: { id: n.id },
          data: { name: previa.name, ips: previa.ips, hostname: previa.hostname },
        });
      }
    }

    return tx.mergeLog.update({
      where: { id: mergeLogId },
      data: { state: "revertido", revertedAt: new Date() },
    });
  });
}
