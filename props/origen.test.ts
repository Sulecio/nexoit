/**
 * Nexo TI — Pruebas de propiedades · Política anti-CSRF (RF-206 + RF-207)
 * ============================================================================
 * Cada error real corregido por esos RF queda convertido en una PROPIEDAD
 * verificada con entradas generadas (fast-check):
 *
 *  - RF-206 (v5.1.1 «Origen no permitido» tras gateway doble): deriva de
 *    puertos, allowlist de operaciones y Origin null solo sin cookies.
 *  - RF-207 (v5.1.2 «Origen no permitido» pese a RF-206, porque el proxy
 *    REESCRIBÍA el Host): atestación Sec-Fetch-Site: same-origin.
 *
 * El núcleo puro vive en src/lib/nexoti/origin-policy.ts (extraído 1:1 del
 * middleware en v5.1.5/RF-213 para poder verificarlo aquí).
 *
 * Ejecución: bun test props/ (requiere solo el código fuente, sin servidor).
 */
import { describe, expect, it } from "bun:test";
import * as fc from "fast-check";
import {
  evaluarOrigen,
  headerHosts,
  stripPort,
  type PeticionOrigen,
} from "@/lib/nexoti/origin-policy";

// ---------- Generadores ----------

/** Metodos HTTP generados (con mayúsculas/minúsculas mezcladas). */
const metodoArb = fc
  .constantFrom("get", "Get", "GET", "head", "HEAD", "options", "OPTIONS", "delete", "DELETE", "post", "POST", "patch", "PATCH", "put", "PUT");

/** Hosts válidos: dominios con puerto opcional. */
const hostArb = fc
  .tuple(
    fc.domain(), // fast-check: dominio válido (no IP)
    fc.option(fc.integer({ min: 1, max: 65535 }), { nil: undefined })
  )
  .map(([dominio, puerto]) => (puerto === undefined ? dominio : `${dominio}:${puerto}`));

/** Origin completo (esquema + host) — el navegador SIEMPRE lo manda así. */
const originArb = fc
  .tuple(fc.constantFrom("http", "https"), hostArb)
  .map(([esquema, host]) => `${esquema}://${host}`);

/** Cabeceras de atestación que el navegador puede enviar (o no). */
const secFetchArb = fc.constantFrom("same-origin", "same-site", "cross-site", "none", null);

/** Entrada completa generada. */
const peticionArb = fc.record({
  metodo: metodoArb,
  origin: fc.option(originArb, { nil: null }),
  secFetchSite: secFetchArb,
  host: fc.option(hostArb, { nil: null }),
  xForwardedHost: fc.option(hostArb, { nil: null }),
  cookie: fc.option(fc.string({ minLength: 1 }), { nil: null }),
  origenesPermitidos: fc.array(hostArb, { maxLength: 3 }),
});

const LECTURA = new Set(["GET", "HEAD", "OPTIONS"]);

describe("RF-206/RF-207 — política de origen (propiedades)", () => {
  it("P1: toda lectura (GET/HEAD/OPTIONS, en cualquier casing) pasa sin importar el resto de cabeceras", () => {
    fc.assert(
      fc.property(peticionArb, (p) => {
        const metodo = p.metodo.toUpperCase();
        fc.pre(LECTURA.has(metodo));
        expect(evaluarOrigen(p)).toEqual({ permitir: true });
      })
    );
  });

  it("P2 (RF-207): la atestación same-origin del navegador pasa CUALQUIER mutación, incluso con Origin extranjero", () => {
    // Este es EXACTAMENTE el caso real del usuario: proxy que reescribe Host
    // (origin=preview-chat… vs host=ws-bdd…) + Sec-Fetch-Site: same-origin.
    fc.assert(
      fc.property(peticionArb, (p) => {
        const metodo = p.metodo.toUpperCase();
        fc.pre(!LECTURA.has(metodo));
        fc.pre(p.origin !== null);
        expect(evaluarOrigen({ ...p, secFetchSite: "same-origin" })).toEqual({ permitir: true });
      })
    );
  });

  it("P3: sin cabecera Origin (curl / servidor-a-servidor) toda mutación pasa — sin cookies ambientales no hay CSRF", () => {
    fc.assert(
      fc.property(peticionArb, (p) => {
        const metodo = p.metodo.toUpperCase();
        fc.pre(!LECTURA.has(metodo));
        expect(evaluarOrigen({ ...p, origin: null })).toEqual({ permitir: true });
      })
    );
  });

  it("P4 (RF-206): Origin null pasa SOLO sin cookies; con cookies se rechaza siempre", () => {
    fc.assert(
      fc.property(peticionArb, fc.string({ minLength: 1 }), (p, cookies) => {
        const metodo = p.metodo.toUpperCase();
        fc.pre(!LECTURA.has(metodo));
        fc.pre(p.secFetchSite !== "same-origin");
        // Sin cookies (iframe sandboxeada legítima): pasa.
        expect(evaluarOrigen({ ...p, origin: "null", cookie: null })).toEqual({ permitir: true });
        expect(evaluarOrigen({ ...p, origin: "null", cookie: "" })).toEqual({ permitir: true });
        // Con cookies: rechazo — el vector CSRF exige credenciales ambientales.
        const d = evaluarOrigen({ ...p, origin: "null", cookie: cookies });
        expect(d).toEqual({ permitir: false, motivo: "origen null con cookies" });
      })
    );
  });

  it("P5: Origin cuyo host coincide con el Host de la petición pasa (esquema y casing irrelevantes)", () => {
    fc.assert(
      fc.property(fc.domain(), fc.integer({ min: 1, max: 65535 }), fc.constantFrom("http", "https"), (dominio, puerto, esquemaOrigen) => {
        const p: PeticionOrigen = {
          metodo: "POST",
          origin: `${esquemaOrigen}://${dominio}:${puerto}`,
          secFetchSite: "cross-site", // sin atestación: fuerza el camino por Host
          host: `${dominio}:${puerto}`, // mismo host, quizá con otro casing abajo
          xForwardedHost: null,
          cookie: null,
          origenesPermitidos: [],
        };
        expect(evaluarOrigen(p)).toEqual({ permitir: true });
        // Case-insensitive en ambos sentidos.
        expect(evaluarOrigen({ ...p, host: `${dominio.toUpperCase()}:${puerto}` })).toEqual({ permitir: true });
        // El gateway puede terminar TLS: http local ⇄ https del navegador.
        expect(evaluarOrigen({ ...p, origin: `https://${dominio}:${puerto}` })).toEqual({ permitir: true });
      })
    );
  });

  it("P6 (invariante anti-CSRF central): Origin extranjero SIN atestación y SIN cookies-null se rechaza SIEMPRE", () => {
    fc.assert(
      fc.property(fc.domain(), fc.domain(), fc.integer({ min: 1, max: 65535 }), fc.integer({ min: 1, max: 65535 }), (hostLocal, hostExtranjero, puertoLocal, puertoExtranjero) => {
        fc.pre(hostLocal !== hostExtranjero);
        const p: PeticionOrigen = {
          metodo: "POST",
          origin: `https://${hostExtranjero}:${puertoExtranjero}`,
          secFetchSite: "cross-site",
          host: `${hostLocal}:${puertoLocal}`,
          xForwardedHost: `${hostLocal}:${puertoLocal}`,
          cookie: "sesion=ambiental",
          origenesPermitidos: [hostLocal],
        };
        expect(evaluarOrigen(p)).toEqual({ permitir: false, motivo: "host de origen distinto" });
      })
    );
  });

  it("P7 (RF-206): deriva de puertos tras gateway doble — mismo hostname, puerto distinto, pasa", () => {
    fc.assert(
      fc.property(fc.domain(), fc.integer({ min: 1, max: 65535 }), fc.integer({ min: 1, max: 65535 }), (dominio, puertoNavegador, puertoGateway) => {
        fc.pre(puertoNavegador !== puertoGateway);
        const p: PeticionOrigen = {
          metodo: "POST",
          origin: `https://${dominio}:${puertoNavegador}`, // 443 implícito del navegador
          secFetchSite: null,
          host: `${dominio}:${puertoGateway}`, // :81 del gateway interno
          xForwardedHost: null,
          cookie: "nexoti_session=xyz",
          origenesPermitidos: [],
        };
        expect(evaluarOrigen(p)).toEqual({ permitir: true });
      })
    );
  });

  it("P8 (RF-206): cada entrada de ORIGENES_PERMITIDOS (host o URL completa) autoriza su Origin", () => {
    fc.assert(
      fc.property(fc.domain(), fc.integer({ min: 1, max: 65535 }), fc.constantFrom("host", "url"), (dominio, puerto, forma) => {
        const entrada = forma === "host" ? dominio : `https://${dominio}:${puerto}`;
        const p: PeticionOrigen = {
          metodo: "POST",
          origin: `https://${dominio}:${puerto}`,
          secFetchSite: "cross-site",
          host: `otro-dominio-interno.local:3000`,
          xForwardedHost: null,
          cookie: null,
          origenesPermitidos: [entrada],
        };
        expect(evaluarOrigen(p)).toEqual({ permitir: true });
      })
    );
  });

  it("P9: Origin que no parsea a host se rechaza (malformado o vacío) — nunca lanza y nunca pasa", () => {
    // Nota (contraejemplo de especificación, no de seguridad): cadenas como
    // "A: " SÍ son URL válidas para el estándar WHATWG (esquema "a", path
    // opaco " ") pero su host es VACÍO — el caso cae en «origen vacío», no en
    // «origen malformado». Ambos son rechazos fail-closed: la invariante de
    // seguridad es el rechazo, no el motivo exacto.
    fc.assert(
      fc.property(
        fc.string({ minLength: 1 }).filter((s) => s !== "null" && !/^https?:\/\//.test(s)),
        fc.option(fc.string({ minLength: 1 }), { nil: null }),
        (malformado, cookie) => {
          const p: PeticionOrigen = {
            metodo: "POST",
            origin: malformado,
            secFetchSite: null,
            host: "app.local:3000",
            xForwardedHost: null,
            cookie,
            origenesPermitidos: [],
          };
          const d = evaluarOrigen(p);
          expect(d.permitir).toBe(false);
          if (!d.permitir) {
            expect(["origen malformado", "origen vacío"]).toContain(d.motivo);
          }
        }
      )
    );
  });

  it("P10 (fail-closed): una mutación SOLO pasa por una de las 4 vías legítimas (lectura, atestación, sin-origen, host conocido)", () => {
    fc.assert(
      fc.property(peticionArb, (p) => {
        const d = evaluarOrigen(p);
        if (d.permitir) {
          const metodo = p.metodo.toUpperCase();
          const esLectura = LECTURA.has(metodo);
          const atestacion = p.secFetchSite === "same-origin";
          const sinOrigin = p.origin === null;
          const originNullSinCookies = p.origin === "null" && !(p.cookie && p.cookie.trim().length > 0);
          let hostConocido = false;
          if (p.origin && p.origin !== "null") {
            try {
              const originHost = new URL(p.origin).host.toLowerCase();
              const permitidos = new Set<string>([
                ...headerHosts(p.host),
                ...headerHosts(p.xForwardedHost),
                ...p.origenesPermitidos,
              ]);
              hostConocido =
                permitidos.size > 0 &&
                (permitidos.has(originHost) ||
                  Array.from(permitidos).some((h) => stripPort(h) === stripPort(originHost)));
            } catch {
              hostConocido = false;
            }
          }
          expect(esLectura || atestacion || sinOrigin || originNullSinCookies || hostConocido).toBe(true);
        }
      })
    );
  });
});

// ---------- Helpers puros (usados por P10 y por su propia corrección) ----------

describe("helpers de host (RF-206)", () => {
  it("P11: stripPort quita SOLO el sufijo :puerto y preserva IPv6 entre corchetes", () => {
    fc.assert(
      fc.property(fc.domain(), fc.integer({ min: 1, max: 65535 }), (dominio, puerto) => {
        expect(stripPort(`${dominio}:${puerto}`)).toBe(dominio);
        expect(stripPort(dominio)).toBe(dominio); // sin puerto: intacto
      })
    );
    // IPv6 CON corchetes (formato de Origin/Host): el puerto se quita, la
    // dirección queda íntegra.
    expect(stripPort("[2001:db8::1]:8443")).toBe("[2001:db8::1]");
    expect(stripPort("[::1]")).toBe("[::1]");
  });

  it("P12: headerHosts parte CSV, recorta espacios, ignora vacíos y normaliza a minúsculas", () => {
    fc.assert(
      fc.property(fc.array(fc.domain(), { minLength: 1, maxLength: 5 }), (dominios) => {
        const csv = dominios.map((d, i) => (i % 2 === 0 ? ` ${d.toUpperCase()} ` : d)).join(",");
        const hosts = headerHosts(csv);
        expect(hosts).toEqual(dominios.map((d) => d.toLowerCase()));
      })
    );
    expect(headerHosts(null)).toEqual([]);
    expect(headerHosts("  ,,  ")).toEqual([]);
  });
});
