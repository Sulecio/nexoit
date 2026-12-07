#!/usr/bin/env bun
// ============================================================================
// Nexo TI — Script de recuperación de BD (v4.1.1)
// ============================================================================
// Recrea el dataset completo tras una corrupción física del archivo SQLite
// (SQLITE_CORRUPT "malformed database schema"). Secuencia idéntica a la acción
// `reset_demo` de POST /api/admin/data, sin requerir sesión/clave maestra:
//
//   1. seedDemoData()  → dataset demo completo (usuarios, tickets, activos…)
//                        incluye internamente cleanAll + ensureRootAdmin +
//                        ensureOsCatalogSeeded.
//   2. ensureSeed()    → catálogos del sistema (monedas, KB, plantillas…).
//
// Uso: bun scripts/reseed.ts   (SIEMPRE tras `bun run db:push` con BD vacía)
// ============================================================================
import { seedDemoData } from "../src/lib/nexoti/demo-seed";
import { ensureSeed } from "../src/lib/nexoti/seed";
import { db } from "../src/lib/db";

async function main(): Promise<void> {
  console.log("[reseed] 1/2 · seedDemoData (dataset demo + root + catálogo SO)…");
  const { summary } = await seedDemoData();
  console.log("[reseed]    resumen:", JSON.stringify(summary));

  console.log("[reseed] 2/2 · ensureSeed (catálogos del sistema)…");
  await ensureSeed();

  const users = await db.user.count();
  const tickets = await db.ticket.count();
  const assets = await db.asset.count();
  const orgs = await db.organization.count();
  const osFamilies = await db.osFamily.count();
  console.log(
    `[reseed] OK — usuarios: ${users} · tickets: ${tickets} · activos: ${assets} · ` +
    `organizaciones: ${orgs} · familias SO: ${osFamilies}`,
  );
  await db.$disconnect();
  process.exit(0);
}

main().catch((e: unknown) => {
  console.error("[reseed] FALLO:", e);
  process.exit(1);
});
