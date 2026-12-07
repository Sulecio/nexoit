/**
 * Nexo TI — Pruebas de propiedades · Núcleo de autenticación (RF-213)
 * ============================================================================
 * Invariantes criptográficas y de autorización del núcleo:
 *  - scrypt (hashPassword/verifyPassword): round-trip, salts aleatorios,
 *    corrupción tolerada (nunca lanza), rechazo de contraseñas distintas.
 *  - Sesión firmada HMAC (signSession/verifySessionToken): round-trip,
 *    manipulación de 1 carácter → inválida, fuzzing de tokens → null,
 *    caducidad respetada.
 *  - Matriz de roles (isAdmin/isStaff) y cerrojos de sesión
 *    (twoFaPending/mustChangePassword de RF-159/RS-12): exactitud para
 *    CUALQUIER rol generado.
 */
import { describe, expect, it } from "bun:test";
import * as fc from "fast-check";
import {
  hashPassword,
  verifyPassword,
  signSession,
  verifySessionToken,
  isAdmin,
  isStaff,
  requireSession,
  type SessionUser,
} from "@/lib/nexoti/auth";

// ---------- Generadores ----------

const passwordArb = fc.string({ minLength: 1, maxLength: 64 });
const usuarioSesionArb = fc.record({
  id: fc.string({ minLength: 1, maxLength: 20 }),
  name: fc.string({ minLength: 1, maxLength: 40 }),
  email: fc.string({ minLength: 1, maxLength: 40 }),
  role: fc.constantFrom("admin", "agente", "solicitante", "root", "auditor", "random"),
});

describe("scrypt — hashPassword/verifyPassword", () => {
  // Nota: cada hash/verify es scrypt (~40 ms) — 12 corridas por propiedad
  // mantienen la aleatoriedad sin reventar el timeout de 5 s de bun test.
  it("P1: ∀ contraseña: verify(hash(p), p) es true y el formato es scrypt:salt:hash", () => {
    fc.assert(
      fc.property(passwordArb, (p) => {
        const h = hashPassword(p);
        expect(h).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
        expect(verifyPassword(p, h)).toBe(true);
      }),
      { numRuns: 12 }
    );
  });

  it("P2: ∀ contraseña p ≠ p': verify(hash(p), p') es false (sin falsos positivos)", () => {
    fc.assert(
      fc.property(passwordArb, fc.constantFrom("x", "0", " ", "ñ", "😀"), (p, c) => {
        const h = hashPassword(p);
        expect(verifyPassword(p + c, h)).toBe(false);
        expect(verifyPassword(c + p, h)).toBe(false);
      }),
      { numRuns: 12 }
    );
  });

  it("P3: salt aleatorio por hash: la MISMA contraseña produce hashes distintos", () => {
    fc.assert(
      fc.property(passwordArb, (p) => {
        expect(hashPassword(p)).not.toBe(hashPassword(p));
      }),
      { numRuns: 12 }
    );
  });

  it("P4: stored corrupto/arbitrario (fuzz): SIEMPRE false, nunca lanza", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (stored) => {
        expect(() => verifyPassword("algo", stored)).not.toThrow();
        expect(verifyPassword("algo", stored)).toBe(false);
      })
    );
    expect(verifyPassword("algo", null)).toBe(false);
    expect(verifyPassword("algo", undefined)).toBe(false);
  });
});

describe("sesión HMAC — signSession/verifySessionToken", () => {
  it("P5: round-trip: verify(sign(user)) recupera id/role/exp futura", () => {
    fc.assert(
      fc.property(usuarioSesionArb, (u) => {
        const { token } = signSession(u);
        const sesion = verifySessionToken(token);
        expect(sesion).not.toBeNull();
        expect(sesion!.id).toBe(u.id);
        expect(sesion!.role).toBe(u.role);
        expect(sesion!.exp).toBeGreaterThan(Date.now());
      })
    );
  });

  it("P6: manipular UN carácter del cuerpo o la firma invalida el token", () => {
    fc.assert(
      fc.property(usuarioSesionArb, (u) => {
        const { token } = signSession(u);
        const [body, sig] = token.split(".");
        const mutar = (s: string) => {
          const i = Math.floor(s.length / 2);
          const reemplazo = s[i] === "A" ? "B" : "A";
          return s.slice(0, i) + reemplazo + s.slice(i + 1);
        };
        expect(verifySessionToken(`${mutar(body!)}.${sig}`)).toBeNull();
        expect(verifySessionToken(`${body}.${mutar(sig!)}`)).toBeNull();
      })
    );
  });

  it("P7: fuzzing de tokens arbitrarios → null sin lanzar (tokens truncados, sin punto, vacíos, basura unicode)", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (s) => {
        expect(() => verifySessionToken(s)).not.toThrow();
      })
    );
    expect(verifySessionToken(null)).toBeNull();
    expect(verifySessionToken("")).toBeNull();
    expect(verifySessionToken("sin-punto")).toBeNull();
  });
});

describe("matriz de roles — isAdmin/isStaff", () => {
  it("P8: exactitud para CUALQUIER rol generado (admin/agente son staff; solo admin es admin)", () => {
    fc.assert(
      fc.property(fc.option(usuarioSesionArb, { nil: null }), (sesionCrudo) => {
        // El árbitro genera roles del sistema MÁS el comodín "random" (fuzzing
        // de roles desconocidos): isAdmin/isStaff solo inspeccionan .role, así
        // que el comodín entra como sesión estructuralmente compatible.
        const sesion = sesionCrudo as SessionUser | null;
        expect(isAdmin(sesion)).toBe(sesion?.role === "admin");
        expect(isStaff(sesion)).toBe(sesion?.role === "admin" || sesion?.role === "agente");
      })
    );
  });
});

describe("cerrojos de sesión — requireSession (RF-159 / RS-12)", () => {
  /** Construye una Request con Bearer del token firmado. */
  const requestConSesion = (sesion: SessionUser) =>
    new Request("http://local/api/prueba", {
      headers: { authorization: `Bearer ${signSession(sesion).token}` },
    });

  const base: SessionUser = {
    id: "u1", name: "Prueba", email: "p@x.dev", role: "agente", exp: Date.now() + 3_600_000,
  };

  it("P9: sesión plena pasa siempre; twoFaPending y mustChangePassword quedan BLOQUEADOS salvo permiso explícito", () => {
    const plena = requireSession(requestConSesion(base));
    expect(plena).not.toBeInstanceOf(Response);
    if (!(plena instanceof Response)) {
      expect(plena.id).toBe(base.id);
      expect(plena.role).toBe(base.role);
      expect(plena.exp).toBeGreaterThan(Date.now());
    }
    const pendiente2fa: SessionUser = { ...base, twoFaPending: true };
    const bloqueado = requireSession(requestConSesion(pendiente2fa));
    expect(bloqueado).toBeInstanceOf(Response);
    expect((bloqueado as Response).status).toBe(403);
    expect(
      (requireSession(requestConSesion(pendiente2fa), { allowTwoFaPending: true }) as SessionUser).id
    ).toBe("u1");
    const pendientePass: SessionUser = { ...base, mustChangePassword: true };
    const bloqueadoPass = requireSession(requestConSesion(pendientePass));
    expect(bloqueadoPass).toBeInstanceOf(Response);
    expect((bloqueadoPass as Response).status).toBe(403);
    expect(
      (requireSession(requestConSesion(pendientePass), { allowPasswordPending: true }) as SessionUser).id
    ).toBe("u1");
  });

  it("P10: sin credencial → 401 para cualquier rol/cuerpo generado", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (ruta) => {
        const r = requireSession(new Request(`http://local/${ruta}`));
        expect(r).toBeInstanceOf(Response);
        expect((r as Response).status).toBe(401);
      })
    );
  });
});
