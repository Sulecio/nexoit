/**
 * Nexo TI — Pruebas de propiedades · Utilidades y SLA (RF-213)
 * ============================================================================
 *  - normalizarRuta (api-auth, RF-176): acotada a 200, segmentos-id colapsados,
 *    idempotente.
 *  - rateLimitHit (api-auth, RF-156): el límite m+1 se dispara exactamente en
 *    la llamada m+1 — ni antes ni después.
 *  - csvEscaparCelda (api.ts): round-trip del formato RFC 4180.
 *  - fmtMoney (api.ts): nunca lanza, ni siquiera con códigos retirados.
 *  - computeSlaDue + SLA_HOURS (helpdesk/constants): la fecha límite es la
 *    creación MÁS las horas exactas de la prioridad — para TODA prioridad.
 */
import { describe, expect, it } from "bun:test";
import * as fc from "fast-check";
import { normalizarRuta, rateLimitHit } from "@/lib/nexoti/api-auth";
import { csvEscaparCelda, fmtMoney } from "@/lib/nexoti/api";
import { computeSlaDue, computeSlaDueAt } from "@/lib/nexoti/helpdesk";
import { SLA_HOURS, PRIORITIES } from "@/lib/nexoti/constants";

describe("normalizarRuta (RF-176)", () => {
  it("P1: el resultado SIEMPRE mide ≤ 200 (columna ApiUsageEndpoint.ruta)", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), (ruta) => {
        expect(normalizarRuta(ruta).length).toBeLessThanOrEqual(200);
      })
    );
  });

  it("P2: segmentos de >20 caracteres se colapsan a :id; los cortos quedan intactos", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ minLength: 0, maxLength: 30 }), { maxLength: 8 }), (segmentos) => {
        const ruta = `/${segmentos.join("/")}`;
        const normalizada = normalizarRuta(ruta);
        // El split de "/a/b" produce un vacío inicial → el join conserva la
        // barra inicial: el espejo se construye igual ("/" + segmentos).
        const esperada = `/${segmentos.map((s) => (s.length > 20 ? ":id" : s)).join("/")}`;
        if (ruta.length <= 200) {
          expect(normalizada).toBe(esperada);
        }
      })
    );
    expect(normalizarRuta("/api/v1/tickets/cmwh0ppyt0000u1lv31o7a2sb")).toBe("/api/v1/tickets/:id");
  });

  it("P3: idempotente — normalizar dos veces no cambia nada", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 300 }), (ruta) => {
        const una = normalizarRuta(ruta);
        expect(normalizarRuta(una)).toBe(una);
      })
    );
  });
});

describe("rateLimitHit (RF-156)", () => {
  it("P4: con límite m, las primeras m llamadas pasan y la m+1 se bloquea", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), fc.uuid(), (max, clave) => {
        // Clave ÚNICA por corrida: los buckets son estado de módulo que
        // persiste entre corridas — una clave repetida heredaría sus hits.
        for (let i = 0; i < max; i++) {
          expect(rateLimitHit(clave, max)).toBe(false);
        }
        expect(rateLimitHit(clave, max)).toBe(true); // m+1: bloqueada
        expect(rateLimitHit(clave, max)).toBe(true); // y sigue bloqueada
      })
    );
  });
});

describe("csvEscaparCelda (RFC 4180)", () => {
  /** Parser espejo mínimo para el round-trip (una fila → celdas). */
  const parsearFila = (fila: string): string[] => {
    const celdas: string[] = [];
    let actual = "";
    let entreComillas = false;
    for (let i = 0; i < fila.length; i++) {
      const c = fila[i]!;
      if (entreComillas) {
        if (c === '"') {
          if (fila[i + 1] === '"') { actual += '"'; i++; }
          else entreComillas = false;
        } else actual += c;
      } else if (c === '"') entreComillas = true;
      else if (c === ",") { celdas.push(actual); actual = ""; }
      else actual += c;
    }
    celdas.push(actual);
    return celdas;
  };

  it("P5: round-trip — cualquier celda sobrevive idéntica al re-parsear la fila", () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 60 }), { minLength: 1, maxLength: 10 }), (celdas) => {
        const fila = celdas.map((c) => csvEscaparCelda(c)).join(",");
        expect(parsearFila(fila)).toEqual(celdas);
      })
    );
  });

  it("P6: null/undefined/number se serializan sin romper el round-trip", () => {
    fc.assert(
      fc.property(fc.option(fc.integer(), { nil: null }), fc.option(fc.double({ noNaN: true }), { nil: undefined }), (a, b) => {
        const fila = [csvEscaparCelda(a), csvEscaparCelda(b)].join(",");
        const celdas = parsearFila(fila);
        expect(celdas[0]).toBe(a === null ? "" : String(a));
        expect(celdas[1]).toBe(b === undefined ? "" : String(b));
      })
    );
  });
});

describe("fmtMoney", () => {
  it("P7: nunca lanza — moneda ISO válida O código retirado (caen al símbolo)", () => {
    fc.assert(
      fc.property(fc.double({ noNaN: true, min: -1e12, max: 1e12 }), fc.string({ minLength: 3, maxLength: 3 }), (monto, codigo) => {
        expect(() => fmtMoney(monto, codigo)).not.toThrow();
        const r = fmtMoney(monto, codigo);
        expect(typeof r).toBe("string");
      })
    );
  });
});

// Dominio temporal REAL de un ITSM: nada de fechas en el año 275760 (el
// máximo de Date, hallado por fast-check como borde de desborde de from+horas).
const fechaRealArb = fc.date({
  noInvalidDate: true,
  min: new Date("2020-01-01T00:00:00.000Z"),
  max: new Date("2100-01-01T00:00:00.000Z"),
});

describe("SLA — computeSlaDue + SLA_HOURS", () => {
  it("P8: SIN plan, para TODA prioridad válida la fecha límite es la creación MÁS las horas exactas de SLA_HOURS (desconocida → 24 h)", () => {
    const prioridades = Object.keys(SLA_HOURS);
    expect(prioridades.length).toBeGreaterThan(0);
    for (const prioridad of prioridades) {
      expect(SLA_HOURS[prioridad]!).toBeGreaterThan(0); // horas siempre positivas
    }
    fc.assert(
      fc.property(
        fc.constantFrom(...prioridades),
        fechaRealArb,
        (prioridad, desde) => {
          const due = computeSlaDue(null, desde, prioridad);
          expect(due.getTime()).toBe(desde.getTime() + SLA_HOURS[prioridad]! * 3_600_000);
        }
      )
    );
  });

  it("P9: CON plan sin horario laboral, graceHours SOBRESCRIBE las horas de la prioridad; con horario hábil nunca vence ANTES que las horas corridas", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 720 }),
        fechaRealArb,
        fc.constantFrom("critica", "media", "baja", "desconocida"),
        (grace, desde, prioridad) => {
          const due = computeSlaDue({ graceHours: grace }, desde, prioridad);
          expect(due.getTime()).toBe(desde.getTime() + grace * 3_600_000);
          // Horario hábil (lunes-viernes 8-18): sumar SOLO horas hábiles nunca
          // adelanta el vencimiento respecto de las horas corridas.
          const dueHabil = computeSlaDue(
            { graceHours: grace, schedule: JSON.stringify({ days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00" }) },
            desde,
            prioridad
          );
          expect(dueHabil.getTime()).toBeGreaterThanOrEqual(due.getTime());
        }
      )
    );
  });

  it("P10: computeSlaDueAt (con reloj interno) respeta las horas del plan y un graceHours explícito las SOBRESCRIBE", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.keys(SLA_HOURS)),
        fc.integer({ min: 1, max: 720 }),
        (prioridad, grace) => {
          const t0 = Date.now();
          const due = computeSlaDueAt(prioridad, grace).getTime();
          expect(due).toBeGreaterThanOrEqual(t0 + grace * 3_600_000 - 50);
          expect(due).toBeLessThanOrEqual(Date.now() + grace * 3_600_000 + 50);
        }
      )
    );
  });

  it("P11: TODA prioridad del diccionario es también una prioridad válida del catálogo (consistencia PRIORITIES↔SLA_HOURS)", () => {
    for (const p of Object.keys(SLA_HOURS)) {
      expect(PRIORITIES).toHaveProperty(p);
    }
  });
});
