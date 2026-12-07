/**
 * Nexo TI — Seed de datos demo realistas multi-sede (wrapper CLI).
 * Ejecutar: bun db/seed.ts
 * La lógica vive en src/lib/nexoti/demo-seed.ts (reutilizada por /api/admin/data).
 */
import { seedDemoData } from "../src/lib/nexoti/demo-seed";

seedDemoData()
  .then(({ summary }) => {
    console.log("SEED COMPLETO:", summary);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
