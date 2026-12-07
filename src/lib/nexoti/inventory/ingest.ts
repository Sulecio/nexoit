/**
 * Nexo TI — Ingesta de reportes de inventario de agentes (v5.1, RF-195)
 *
 * Define el ESQUEMA CANÓNICO del reporte del agente (Zod) y processReport():
 * la lógica que decide, por cada reporte recibido, el outcome:
 *
 *  - "actualizado": el mejor candidato ES el activo ya vinculado al agente
 *    (agent.assetId) → actualización simple SIN MergeLog (survivorship §3.4
 *    + upserts de hardware/software/red).
 *  - "fusionado": match ≥0.90 (identidad de fábrica) con un activo DISTINTO
 *    del vinculado → fusión automática (fusion.applyMerge modo "auto",
 *    MergeLog aplicado reversible) y el agente queda vinculado al survivor.
 *  - "creado": sin match ≥0.50 → activo nuevo descubierto (status "stock",
 *    lifecycleStage "desplegado", inventorySource "agente"); si el match quedó
 *    en la banda 0.50–0.89 se crea además un MergeLog "sugerido" para la cola
 *    de revisión humana (RF-198).
 *
 * Normalizaciones del esquema: MAC a MAYÚSCULAS con dos puntos, strings con
 * trim, límite total de payload ~512 KB (lo aplica la ruta sobre el body
 * crudo) y software acotado a 1000 ítems.
 */
import { z } from "zod";
import type { AgentRegistry } from "@prisma/client";
import { db } from "@/lib/db";
import { MERGE_THRESHOLDS } from "@/lib/nexoti/constants";
import { nextCode } from "@/lib/nexoti/server";
import { osSnapshot } from "@/lib/nexoti/os-catalog-seed";
import { applyMerge, findMatch, sourceRank, type MergeRule } from "./fusion";

/** Límite total del payload del reporte (aplicado por la ruta al body crudo). */
export const MAX_REPORT_BYTES = 512 * 1024;

// ---------- Esquema canónico (Zod, RF-195) ----------

const texto = (max: number) => z.string().trim().max(max).optional();

export const reportSchema = z.object({
  /** Fecha de recolección ISO 8601 (la clave de idempotencia la incluye). */
  collectedAt: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .refine((v) => Number.isFinite(Date.parse(v)), { message: "collectedAt debe ser una fecha ISO 8601 válida" }),
  agent: z
    .object({
      version: texto(40),
      platform: texto(40),
    })
    .optional(),
  identity: z
    .object({
      uuid: texto(80), // UUID SMBIOS
      serialNumber: texto(80),
      assetTag: texto(80),
      manufacturer: texto(80),
      model: texto(80),
      hostname: texto(160),
    })
    .default({}),
  hardware: z
    .object({
      cpu: z.array(z.object({ name: z.string().trim().min(1).max(160), cores: z.number().int().nonnegative().max(256).optional() })).max(16).optional(),
      ram: z.array(z.object({ name: texto(120), capacityGb: z.number().nonnegative().max(1_000_000).optional() })).max(64).optional(),
      disks: z
        .array(
          z.object({
            name: texto(120),
            model: texto(120),
            serial: texto(120),
            capacityGb: z.number().nonnegative().max(1_000_000).optional(),
          }),
        )
        .max(32)
        .optional(),
      nics: z
        .array(
          z.object({
            mac: z.string().trim().min(1).max(32),
            name: texto(80),
            ips: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
          }),
        )
        .max(32)
        .optional(),
      gpu: z.array(z.object({ name: z.string().trim().min(1).max(160) })).max(16).optional(),
    })
    .optional(),
  os: z
    .object({
      family: texto(80), // Windows | Linux | macOS | …
      version: texto(80),
    })
    .optional(),
  software: z
    .array(z.object({ name: z.string().trim().min(1).max(200), version: texto(80), publisher: texto(120) }))
    .max(1000, { message: "Máximo 1000 ítems de software por reporte" })
    .optional(),
  loggedUser: texto(120),
  uptimeSeconds: z.number().int().nonnegative().max(100_000_000).optional(),
});

export type RawReport = z.infer<typeof reportSchema>;

// ---------- Normalización ----------

/** MAC a MAYÚSCULAS con dos puntos ("aabbcc-ddeeff" → "AA:BB:CC:DD:EE:FF").
 *  Devuelve null si no tiene exactamente 12 dígitos hex. */
export function normalizeMac(raw: string): string | null {
  const hex = raw.replace(/[^0-9a-fA-F]/g, "").toUpperCase();
  if (hex.length !== 12) return null;
  return (hex.match(/.{2}/g) ?? []).join(":");
}

/** NIC canónica tras normalizar MAC/ips y descartar MACs ilegibles. */
export interface CanonicalNic {
  mac: string;
  name?: string;
  ips: string[];
}

/** Reporte canónico ya normalizado (lo que consume processReport). */
export interface CanonicalReport {
  collectedAt: string; // ISO normalizado (clave de idempotencia)
  agentVersion?: string;
  agentPlatform?: string;
  identity: {
    uuid?: string;
    serialNumber?: string;
    assetTag?: string;
    manufacturer?: string;
    model?: string;
    hostname?: string;
  };
  hardware: {
    cpu: Array<{ name: string; cores?: number }>;
    ram: Array<{ name?: string; capacityGb?: number }>;
    disks: Array<{ name?: string; model?: string; serial?: string; capacityGb?: number }>;
    nics: CanonicalNic[];
    gpu: Array<{ name: string }>;
  };
  os?: { family?: string; version?: string };
  software: Array<{ name: string; version?: string; publisher?: string }>;
  loggedUser?: string;
  uptimeSeconds?: number;
}

const limpio = (v?: string | null): string | undefined => {
  const t = v?.trim();
  return t ? t : undefined;
};

/** Normaliza el reporte validado: MACs canónicas, dedupe, ISO estable. */
export function normalizeReport(raw: RawReport): CanonicalReport {
  const nics: CanonicalNic[] = [];
  const vistas = new Set<string>();
  for (const nic of raw.hardware?.nics ?? []) {
    const mac = normalizeMac(nic.mac);
    if (!mac || vistas.has(mac)) continue; // MAC ilegible o duplicada → fuera
    vistas.add(mac);
    nics.push({
      mac,
      name: limpio(nic.name),
      ips: (nic.ips ?? []).map((ip) => ip.trim()).filter(Boolean),
    });
  }
  return {
    collectedAt: new Date(raw.collectedAt).toISOString(),
    agentVersion: limpio(raw.agent?.version),
    agentPlatform: limpio(raw.agent?.platform),
    identity: {
      uuid: limpio(raw.identity.uuid),
      serialNumber: limpio(raw.identity.serialNumber),
      assetTag: limpio(raw.identity.assetTag),
      manufacturer: limpio(raw.identity.manufacturer),
      model: limpio(raw.identity.model),
      hostname: limpio(raw.identity.hostname),
    },
    hardware: {
      cpu: (raw.hardware?.cpu ?? []).map((c) => ({ name: c.name, cores: c.cores })),
      ram: (raw.hardware?.ram ?? []).map((r) => ({ name: limpio(r.name), capacityGb: r.capacityGb })),
      disks: (raw.hardware?.disks ?? []).map((d) => ({
        name: limpio(d.name), model: limpio(d.model), serial: limpio(d.serial), capacityGb: d.capacityGb,
      })),
      nics,
      gpu: (raw.hardware?.gpu ?? []).map((g) => ({ name: g.name })),
    },
    os: raw.os ? { family: limpio(raw.os.family), version: limpio(raw.os.version) } : undefined,
    software: (raw.software ?? []).map((s) => ({
      name: s.name, version: limpio(s.version), publisher: limpio(s.publisher),
    })),
    loggedUser: limpio(raw.loggedUser),
    uptimeSeconds: raw.uptimeSeconds,
  };
}

// ---------- processReport (RF-195) ----------

export interface ProcessReportResult {
  outcome: "creado" | "fusionado" | "actualizado";
  assetId: string;
  score?: number;
  rules?: MergeRule[];
  mergeLogId?: string;
}

/** Fecha "vista" para lastSeenAt: nunca futura (tolera desfase de reloj). */
const visto = (collectedAt: string): Date => {
  const d = new Date(collectedAt);
  return d.getTime() > Date.now() ? new Date() : d;
};

/** Traduce la familia de SO reportada al catálogo (p. ej. "Ubuntu" → "Linux"). */
const FAMILIA_OS_MAP: Record<string, string> = {
  ubuntu: "Linux", debian: "Linux", fedora: "Linux", centos: "Linux", rhel: "Linux",
  redhat: "Linux", suse: "Linux", arch: "Linux", manjaro: "Linux", "linux mint": "Linux",
  windows: "Windows", microsoft_windows: "Windows", macos: "macOS", darwin: "macOS",
};

async function osInstallsDeReporte(report: CanonicalReport): Promise<string | null> {
  const familia = report.os?.family?.trim();
  if (!familia) return null;
  const mapeada = FAMILIA_OS_MAP[familia.toLowerCase()] ?? familia;
  const version = report.os?.version?.trim() || undefined;
  return osSnapshot(mapeada, version); // null si el catálogo no conoce la familia
}

/** Crea un activo nuevo a partir del reporte (descubrimiento por agente).
 *  Si el UUID ya lo ocupa otro activo (p. ej. el survivor de una fusión
 *  previa), se omite para no violar el @unique — la identidad queda trazada
 *  en el MergeLog. Devuelve el activo creado SIN vincular aún al agente. */
async function crearActivoDescubierto(agent: AgentRegistry, report: CanonicalReport) {
  const code = await nextCode("AST", "asset");
  const seenAt = visto(report.collectedAt);

  let uuid = report.identity.uuid ?? null;
  if (uuid) {
    const ocupado = await db.asset.findFirst({ where: { uuid }, select: { id: true } });
    if (ocupado) uuid = null;
  }

  return db.asset.create({
    data: {
      code,
      // El agente propio corre en equipos de cómputo generales; si el hallazgo
      // es otro dispositivo, la ficha se reclasifica a mano (RF-195).
      type: "computadora",
      brand: report.identity.manufacturer ?? null,
      model: report.identity.model ?? null,
      serialNumber: report.identity.serialNumber ?? null,
      assetTag: report.identity.assetTag ?? null,
      uuid,
      status: "stock",
      lifecycleStage: "desplegado",
      inventorySource: "agente",
      lastInventoryAt: new Date(report.collectedAt),
      notes: `[Descubierto por agente ${agent.name}]`,
      osInstalls: await osInstallsDeReporte(report),
      components: {
        create: [
          ...report.hardware.cpu.map((c) => ({
            kind: "cpu", name: c.name,
            detail: c.cores !== undefined ? JSON.stringify({ cores: c.cores }) : null,
          })),
          ...report.hardware.ram.map((r) => ({
            kind: "ram", name: r.name ?? "Módulo de memoria",
            detail: r.capacityGb !== undefined ? JSON.stringify({ capacidadGb: r.capacityGb }) : null,
          })),
          ...report.hardware.disks.map((d) => ({
            kind: "disk", name: d.model ?? d.name ?? "Disco",
            serial: d.serial ?? null,
            detail: d.capacityGb !== undefined ? JSON.stringify({ capacidadGb: d.capacityGb }) : null,
          })),
          ...report.hardware.gpu.map((g) => ({ kind: "gpu", name: g.name, detail: null })),
        ],
      },
      softwareInstalled: {
        create: report.software.map((s) => ({
          name: s.name, version: s.version ?? null, publisher: s.publisher ?? null,
          firstSeenAt: seenAt, lastSeenAt: seenAt,
        })),
      },
      networkInterfaces: {
        create: report.hardware.nics.map((n) => ({
          mac: n.mac, name: n.name ?? null,
          ips: n.ips.length ? JSON.stringify(n.ips) : null,
          hostname: report.identity.hostname ?? null, lastSeenAt: seenAt,
        })),
      },
    },
  });
}

/** Actualiza el activo vinculado con el reporte (outcome "actualizado"):
 *  survivorship §3.4 + upserts estructurados. SIN MergeLog. */
async function actualizarActivo(assetId: string, report: CanonicalReport): Promise<void> {
  const asset = await db.asset.findUnique({ where: { id: assetId } });
  if (!asset) return;
  const seenAt = visto(report.collectedAt);
  const entrante = sourceRank("agente"); // la ingesta de agente es la fuente más confiable
  const actual = sourceRank(asset.inventorySource);
  const gana = (nuevo?: string | null, previo?: string | null) =>
    !!nuevo?.trim() && (!previo?.trim() || entrante > actual);

  // ---- Identidad: solo si falta o la fuente agente es más confiable ----
  const data: Record<string, unknown> = {};
  if (report.identity.uuid && gana(report.identity.uuid, asset.uuid)) {
    const ocupado = await db.asset.findFirst({ where: { uuid: report.identity.uuid, NOT: { id: assetId } }, select: { id: true } });
    if (!ocupado) data.uuid = report.identity.uuid.trim();
  }
  if (gana(report.identity.serialNumber, asset.serialNumber)) data.serialNumber = report.identity.serialNumber!.trim();
  if (gana(report.identity.assetTag, asset.assetTag)) data.assetTag = report.identity.assetTag!.trim();
  if (gana(report.identity.manufacturer, asset.brand)) data.brand = report.identity.manufacturer!.trim();
  if (gana(report.identity.model, asset.model)) data.model = report.identity.model!.trim();

  const osJson = await osInstallsDeReporte(report);
  if (osJson) data.osInstalls = osJson;
  data.lastInventoryAt = new Date(report.collectedAt);
  data.inventorySource = "agente";
  await db.asset.update({ where: { id: assetId }, data });

  // ---- Hardware: reemplazo por snapshot de las clases reportadas ----
  // (los kinds ausentes del reporte no se tocan — recolección parcial válida)
  const kindsPresentes = new Set<string>();
  if (report.hardware.cpu.length) kindsPresentes.add("cpu");
  if (report.hardware.ram.length) kindsPresentes.add("ram");
  if (report.hardware.disks.length) kindsPresentes.add("disk");
  if (report.hardware.gpu.length) kindsPresentes.add("gpu");
  if (kindsPresentes.size > 0) {
    await db.assetComponent.deleteMany({ where: { assetId, kind: { in: [...kindsPresentes] } } });
    const filas = [
      ...report.hardware.cpu.map((c) => ({ assetId, kind: "cpu", name: c.name, detail: c.cores !== undefined ? JSON.stringify({ cores: c.cores }) : null, serial: null })),
      ...report.hardware.ram.map((r) => ({ assetId, kind: "ram", name: r.name ?? "Módulo de memoria", detail: r.capacityGb !== undefined ? JSON.stringify({ capacidadGb: r.capacityGb }) : null, serial: null })),
      ...report.hardware.disks.map((d) => ({ assetId, kind: "disk", name: d.model ?? d.name ?? "Disco", detail: d.capacityGb !== undefined ? JSON.stringify({ capacidadGb: d.capacityGb }) : null, serial: d.serial ?? null })),
      ...report.hardware.gpu.map((g) => ({ assetId, kind: "gpu", name: g.name, detail: null, serial: null })),
    ];
    for (const fila of filas) await db.assetComponent.create({ data: fila });
  }

  // ---- Software: upsert por nombre; el que desapareció queda uninstalledAt ----
  if (report.software.length > 0) {
    const existentes = await db.softwareInstallation.findMany({ where: { assetId } });
    const porNombre = new Map(existentes.map((s) => [s.name.trim().toLowerCase(), s]));
    const reportadas = new Set(report.software.map((s) => s.name.trim().toLowerCase()));
    for (const s of report.software) {
      const key = s.name.trim().toLowerCase();
      const existente = porNombre.get(key);
      if (existente) {
        await db.softwareInstallation.update({
          where: { id: existente.id },
          data: { version: s.version ?? existente.version, publisher: s.publisher ?? existente.publisher, lastSeenAt: seenAt, uninstalledAt: null },
        });
      } else {
        await db.softwareInstallation.create({
          data: { assetId, name: s.name, version: s.version ?? null, publisher: s.publisher ?? null, firstSeenAt: seenAt, lastSeenAt: seenAt },
        });
      }
    }
    // Software que estaba instalado y ya no se reporta → marca de desinstalado
    for (const e of existentes) {
      if (!reportadas.has(e.name.trim().toLowerCase()) && !e.uninstalledAt) {
        await db.softwareInstallation.update({ where: { id: e.id }, data: { uninstalledAt: seenAt } });
      }
    }
  }

  // ---- Red: upsert de NICs por MAC (volátiles siempre nuevos) ----
  for (const n of report.hardware.nics) {
    await db.networkInterface.upsert({
      where: { assetId_mac: { assetId, mac: n.mac } },
      update: {
        name: n.name ?? null,
        ips: n.ips.length ? JSON.stringify(n.ips) : null,
        hostname: report.identity.hostname ?? null,
        lastSeenAt: seenAt,
      },
      create: {
        assetId, mac: n.mac, name: n.name ?? null,
        ips: n.ips.length ? JSON.stringify(n.ips) : null,
        hostname: report.identity.hostname ?? null, lastSeenAt: seenAt,
      },
    });
  }
}

/**
 * Procesa un reporte canónico de agente y decide el outcome (RF-195):
 * actualizado / fusionado / creado. Los umbrales vienen de MERGE_THRESHOLDS
 * (auto 0.90 · revisión 0.50). Actualiza siempre agent.lastSeenAt/lastReportAt
 * /version/platform y el lastInventoryAt/inventorySource del activo resultante.
 */
export async function processReport(
  agent: AgentRegistry,
  report: CanonicalReport,
): Promise<ProcessReportResult> {
  const match = await findMatch({
    uuid: report.identity.uuid,
    serialNumber: report.identity.serialNumber,
    manufacturer: report.identity.manufacturer,
    assetTag: report.identity.assetTag,
    hostname: report.identity.hostname,
    macs: report.hardware.nics.map((n) => n.mac),
    ips: report.hardware.nics.flatMap((n) => n.ips),
  });

  const ahora = new Date();
  const tocarAgente = async (assetIdVinculado: string) => {
    await db.agentRegistry.update({
      where: { id: agent.id },
      data: {
        assetId: assetIdVinculado,
        lastSeenAt: ahora,
        lastReportAt: ahora,
        version: report.agentVersion ?? agent.version,
        platform: report.agentPlatform ?? agent.platform,
      },
    });
  };

  // ---- CASO CRÍTICO: el mejor match ES el activo vinculado al agente →
  // actualización simple, SIN MergeLog (el agente reporta sobre lo suyo).
  if (match && match.assetId === agent.assetId) {
    await actualizarActivo(match.assetId, report);
    await tocarAgente(match.assetId);
    return { outcome: "actualizado", assetId: match.assetId, score: match.score, rules: match.rules };
  }

  // ---- Match ≥0.90 con OTRO activo → fusión automática (RF-197) ----
  if (match && match.score >= MERGE_THRESHOLDS.auto) {
    const descubierto = await crearActivoDescubierto(agent, report);
    const mergeLog = await applyMerge(match.assetId, descubierto.id, "auto", null, {
      score: match.score,
      rules: match.rules,
    });
    // El agente pasa a reportar sobre el survivor desde el próximo ciclo.
    await db.asset.update({
      where: { id: match.assetId },
      data: { lastInventoryAt: new Date(report.collectedAt), inventorySource: "agente" },
    });
    await tocarAgente(match.assetId);
    return {
      outcome: "fusionado", assetId: match.assetId,
      score: match.score, rules: match.rules, mergeLogId: mergeLog.id,
    };
  }

  // ---- Sin match suficiente → activo nuevo (RF-195 descubrimiento).
  // Banda 0.50–0.89: además se sugiere la fusión para revisión humana (RF-198).
  const descubierto = await crearActivoDescubierto(agent, report);
  if (match && match.score >= MERGE_THRESHOLDS.review) {
    const survivor = await db.asset.findUnique({
      where: { id: match.assetId },
      include: { networkInterfaces: true, softwareInstalled: true, components: true },
    });
    if (survivor) {
      await db.mergeLog.create({
        data: {
          survivorId: match.assetId,
          absorbedId: descubierto.id,
          score: match.score,
          rules: JSON.stringify(match.rules),
          mode: "auto",
          state: "sugerido",
          // Respaldo del survivor al momento de la sugerencia: al aprobar se
          // recalcula fresco dentro de applyMerge.
          beforeJson: JSON.stringify({
            identity: {
              uuid: survivor.uuid, serialNumber: survivor.serialNumber, assetTag: survivor.assetTag,
              brand: survivor.brand, model: survivor.model,
            },
            nics: survivor.networkInterfaces.map((n) => ({
              mac: n.mac, name: n.name, ips: n.ips, hostname: n.hostname, lastSeenAt: n.lastSeenAt.toISOString(),
            })),
            software: survivor.softwareInstalled.map((s) => ({
              name: s.name, version: s.version, publisher: s.publisher,
              firstSeenAt: s.firstSeenAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString(),
              uninstalledAt: s.uninstalledAt ? s.uninstalledAt.toISOString() : null,
            })),
            components: survivor.components.map((c) => ({ kind: c.kind, name: c.name, detail: c.detail, serial: c.serial })),
          }),
        },
      });
    }
  }
  await tocarAgente(descubierto.id);
  return {
    outcome: "creado", assetId: descubierto.id,
    ...(match ? { score: match.score, rules: match.rules } : {}),
  };
}
