#!/usr/bin/env bun
// ============================================================================
// Nexo TI — Inicializador de BD para despliegue Docker (v4.4, RF-87)
// ============================================================================
// Lo ejecuta el servicio one-shot `nexoti-init` (docker compose) DESPUÉS de
// `prisma db push`. Decide qué sembrar según el estado real de la BD:
//
//   SEED_DEMO=true (default) → BD vacía: dataset demo completo (idéntico a
//                              «Administración → Datos → Restablecer demo»);
//                              BD con usuarios: NO toca los datos, solo
//                              reafirma catálogos del sistema (idempotente).
//   SEED_DEMO=false          → modo producción: SOLO root administrador
//                              (admin, cambio de contraseña forzado al primer
//                              inicio) + catálogos del sistema. Sin datos demo.
//
// Uso manual: docker compose run --rm nexoti-init
// ============================================================================
import { db } from "../src/lib/db";
import { seedDemoData } from "../src/lib/nexoti/demo-seed";
import { ensureSeed } from "../src/lib/nexoti/seed";
import { ensureRootAdmin } from "../src/lib/nexoti/root-admin";

async function main(): Promise<void> {
  const seedDemo = process.env.SEED_DEMO !== "false";
  const users = await db.user.count();

  if (!seedDemo) {
    console.log("[init] SEED_DEMO=false → modo producción (root + catálogos, sin datos demo)");
    await ensureRootAdmin();
    await ensureSeed();
  } else if (users === 0) {
    console.log("[init] BD vacía → sembrando dataset demo completo…");
    const { summary } = await seedDemoData();
    console.log("[init] resumen:", JSON.stringify(summary));
    await ensureSeed();
  } else {
    console.log(`[init] BD existente con ${users} usuarios → datos preservados (seed demo omitido)`);
    await ensureSeed();
  }

  const totalUsers = await db.user.count();
  const totalTickets = await db.ticket.count();
  console.log(`[init] BD lista: ${totalUsers} usuarios · ${totalTickets} tickets`);

  if (seedDemo && users === 0) {
    console.log(
      "[init] Credenciales demo: admin/admin (root, fuerza cambio de contraseña) · " +
        "miguel.torres/NexoAdmin2025! · carlos.mendoza/NexoAgente2025! · ana.reyes/NexoCliente2025!",
    );
  }

  await db.$disconnect();
}

main().catch((error) => {
  console.error("[init] FALLO:", error);
  process.exit(1);
});
