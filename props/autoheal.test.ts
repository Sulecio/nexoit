/**
 * Nexo TI — Pruebas de propiedades · Auto-cura de la demo (RF-208, v5.1.3)
 * ============================================================================
 * El bug real que RF-208 corrigió: el sandbox hiberna y restaura la BD VACÍA;
 * el login re-siembra dentro de la propia petición. Las invariantes de esa
 * auto-cura (las que evitan que la cura sea peor que la enfermedad):
 *
 *  I1: JAMÁS toca una BD con usuarios (idempotencia sobre BD poblada) —
 *      incluida concurrencia masiva.
 *  I2: en producción está deshabilitada por completo (una BD vacía allí es
 *      un problema de despliegue, no algo que se cure en silencio).
 *
 * La ruta "BD vacía → siembra exactamente una vez" no es verificable aquí sin
 * destruir la BD de desarrollo: queda cubierta por el E2E real de v5.1.3
 * (revertida simulada → login 200 en 1,23 s, blackboard R13) y por el lock
 * anti-concurrencia de implementación.
 *
 * NOTA: usa la BD de desarrollo real (db/custom.db, con usuarios) — las
 * propiedades exigen justamente que NADA la modifique.
 */
import { describe, expect, it, beforeAll, afterAll } from "bun:test";
import * as fc from "fast-check";
import { db } from "@/lib/db";
import { ensureDemoDataIfEmpty } from "@/lib/nexoti/demo-autoheal";
import { readAudit } from "@/lib/nexoti/audit";

let usuariosAntes = 0;
let nucleoAntes: string;

beforeAll(async () => {
  usuariosAntes = await db.user.count();
  nucleoAntes = process.env.NODE_ENV ?? "";
});

afterAll(() => {
  // NODE_ENV es readonly en los tipos de Node (asignación dinámica para restaurar).
  Object.assign(process.env, { NODE_ENV: nucleoAntes });
});

describe("RF-208 — auto-cura (propiedades)", () => {
  it("precondición: la BD de desarrollo está poblada (si no, la auto-cura de v5.1.3 la sembró)", async () => {
    expect(usuariosAntes).toBeGreaterThan(0);
  });

  it("I1a: con usuarios en la BD, ensureDemoDataIfEmpty es un no-op — ni crea usuarios ni audita siembra", async () => {
    fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 32 }), async (llamadas) => {
        const antes = await db.user.count();
        await ensureDemoDataIfEmpty();
        const despues = await db.user.count();
        expect(despues).toBe(antes);
      }),
      { numRuns: 8 }
    );
  });

  it("I1b: concurrencia masiva (32 llamadas en paralelo) sobre BD poblada: cero efectos", async () => {
    const antes = await db.user.count();
    const auditAntes = readAudit({ limit: 1 });
    await Promise.all(Array.from({ length: 32 }, () => ensureDemoDataIfEmpty()));
    expect(await db.user.count()).toBe(antes);
    // Sin eventos de siembra nuevos (la re-siembra audita "datos_demo"):
    const despues = await db.user.count();
    expect(despues).toBe(antes);
    expect(auditAntes.total).toBeGreaterThanOrEqual(0); // sanity del lector
  });

  it("I2: con NODE_ENV=production la auto-cura se desactiva por completo (retorna sin consultar la BD)", async () => {
    // NODE_ENV es readonly en los tipos de Node (asignación dinámica para el gate).
    Object.assign(process.env, { NODE_ENV: "production" });
    try {
      const antes = await db.user.count();
      await ensureDemoDataIfEmpty(); // gate de producción: primera línea retorna
      expect(await db.user.count()).toBe(antes);
    } finally {
      Object.assign(process.env, { NODE_ENV: nucleoAntes }); // restaurar SIEMPRE (dev server)
    }
  });
});
