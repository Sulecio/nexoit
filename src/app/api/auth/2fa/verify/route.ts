// Nexo TI — 2FA: canjear desafío por sesión · POST /api/auth/2fa/verify (v4.7, RF-153)
// Body { challenge, code }. El desafío firmado (emitido por /api/auth/login
// cuando la cuenta tiene TOTP activo) ES la autenticación parcial: no exige
// sesión previa. Acepta el código TOTP de 6 dígitos O un código de respaldo
// (este último se consume de la lista guardada en BD).
// Éxito → MISMA respuesta y cookie que el login (user + token + set-cookie
// nexoti_session). Rate-limit doble (v5.0.1, RS-11): 5 fallos/5 min por
// desafío Y por USUARIO (`user:<id>`) — renovar el desafío re-autenticando
// ya NO reinicia el contador de la cuenta (hallazgo M-6).
// v5.0.1 (RS-12): la sesión emitida hereda el claim mustChangePassword si la
// cuenta lo tiene (el cerrojo de cambio de contraseña aplica igual que en el
// login directo, o el 2FA sería una puerta lateral al hallazgo H-4).
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, bad, serverError } from "@/lib/nexoti/server";
import { SESSION_COOKIE, signSession } from "@/lib/nexoti/auth";
import { logAudit } from "@/lib/nexoti/audit";
import { verifyChallenge } from "@/lib/nexoti/challenge";
import { hashBackupCode, verifyTotpCode } from "@/lib/nexoti/totp";

export const dynamic = "force-dynamic";

const verifySchema = z.object({
  challenge: z.string({ message: "Falta el desafío de autenticación" }).min(10, "Desafío inválido"),
  code: z.string({ message: "Ingresa el código de verificación" }).trim().min(4, "Ingresa el código de verificación"),
});

// ---- Rate-limit en memoria (vive mientras vive el proceso) ----
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 5 * 60_000;
const failCounter = new Map<string, { count: number; firstAt: number }>();

/**
 * v5.0.1 (RS-11, M-6): contador de fallos POR USUARIO (`user:<id>`). El contador
 * por desafío era renovable gratis: cada login correcto emite un desafío NUEVO
 * y los logins exitosos no consumen el limitador, así que un atacante con la
 * contraseña válida podía iterar login→desafío→5 códigos→login→… sin techo
 * global. Este contador solo lo limpia un código CORRECTO — re-autenticar no
 * lo reinicia. Con 5 fallos/5 min por cuenta, la fuerza bruta de TOTP deja de
 * ser viable (≈333 k intentos esperados sin este techo).
 */
const userFailCounter = new Map<string, { count: number; firstAt: number }>();

const userKey = (uid: string): string => `user:${uid}`;

/** Purga oportunista: evita que los Map crezcan sin límite con entradas viejas. */
function purgeStaleFails() {
  if (failCounter.size + userFailCounter.size < 500) return;
  const now = Date.now();
  for (const map of [failCounter, userFailCounter]) {
    for (const [key, entry] of map) {
      if (now - entry.firstAt >= FAIL_WINDOW_MS) map.delete(key);
    }
  }
}

/** Registra un fallo en el mapa dado, reiniciando la ventana si venció. */
function recordFail(map: Map<string, { count: number; firstAt: number }>, key: string) {
  const now = Date.now();
  const entry = map.get(key);
  if (!entry || now - entry.firstAt >= FAIL_WINDOW_MS) {
    map.set(key, { count: 1, firstAt: now });
    purgeStaleFails();
    return;
  }
  entry.count += 1;
}

/** ¿El registro agotó sus fallos dentro de la ventana vigente? */
function failsExhausted(entry: { count: number; firstAt: number } | undefined, now: number): boolean {
  return !!entry && now - entry.firstAt < FAIL_WINDOW_MS && entry.count >= MAX_FAILS;
}

export async function POST(req: NextRequest) {
  try {
    const parsed = verifySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const { challenge, code } = parsed.data;

    // ---- ¿Este desafío ya agotó sus intentos? ----
    const now = Date.now();
    if (failsExhausted(failCounter.get(challenge), now)) {
      return Response.json({ error: "Demasiados intentos. Espera un momento." }, { status: 429 });
    }

    // ---- Desafío válido → usuario con 2FA pendiente de completar ----
    const uid = verifyChallenge(challenge);
    if (!uid) return bad("Desafío inválido o expirado");

    // v5.0.1 (RS-11, M-6): check POR USUARIO ANTES de probar el código. A
    // diferencia del contador por desafío, este NO se reinicia renovando el
    // desafío con un re-login: la ventana cuenta fallos por CUENTA.
    if (failsExhausted(userFailCounter.get(userKey(uid)), Date.now())) {
      return Response.json(
        { error: "Demasiados intentos de código para esta cuenta. Espera unos minutos." },
        { status: 429 }
      );
    }

    const user = await db.user.findUnique({ where: { id: uid } });
    if (!user || user.active === false || !user.totpEnabled || !user.totpSecret) {
      return bad("Desafío inválido o expirado");
    }

    // ---- Vía 1: código TOTP del generador ----
    let viaRespaldo = false;
    let authenticated = verifyTotpCode(user.totpSecret, code);

    // ---- Vía 2: código de respaldo (se consume al usarse) ----
    if (!authenticated) {
      const hashed = hashBackupCode(code);
      let stored: string[] = [];
      try {
        const raw: unknown = user.backupCodes ? JSON.parse(user.backupCodes) : [];
        stored = Array.isArray(raw) ? raw.filter((h): h is string => typeof h === "string") : [];
      } catch {
        stored = [];
      }
      const idx = stored.indexOf(hashed);
      if (idx !== -1) {
        stored.splice(idx, 1);
        await db.user.update({
          where: { id: user.id },
          data: { backupCodes: stored.length > 0 ? JSON.stringify(stored) : null },
        });
        authenticated = true;
        viaRespaldo = true;
      }
    }

    if (!authenticated) {
      // v5.0.1 (RS-11): el fallo cuenta para el desafío Y para la cuenta.
      recordFail(failCounter, challenge);
      recordFail(userFailCounter, userKey(uid));
      return bad("Código incorrecto");
    }

    // Código correcto: ambos contadores quedan limpios (por desafío y por cuenta).
    failCounter.delete(challenge);
    userFailCounter.delete(userKey(uid));

    // RF-50: paridad con el login — advertencia persistente mientras la
    // contraseña siga pendiente de cambiar (el login no llega a este bloque
    // cuando hay 2FA porque devuelve el desafío antes).
    if (user.mustChangePassword) {
      const pendientes = await db.notification.count({
        where: { userId: user.id, type: "seguridad", read: false },
      });
      if (pendientes === 0) {
        await db.notification.create({
          data: {
            userId: user.id,
            type: "seguridad",
            title: "Debes cambiar tu contraseña",
            body: "Por seguridad, cambia tu contraseña antes de continuar usando la plataforma.",
            link: "cambiar-password",
          },
        });
      }
    }

    logAudit({
      user: user.name,
      role: user.role,
      action: viaRespaldo ? "login_2fa_respaldo" : "login_2fa",
      entity: "auth",
      entityId: user.id,
      details: viaRespaldo
        ? "Inicio de sesión con código de respaldo (consumido)"
        : "Inicio de sesión completado con segundo factor TOTP",
    });

    // ---- Sesión + cookie: réplica EXACTA del final de /api/auth/login ----
    const { token, maxAgeSeconds } = signSession({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      // v5.0.1 (RS-12, H-4): paridad con el login — si la cuenta debe rotar su
      // contraseña, la sesión canjeada por el 2FA también viaja MARCADA (el
      // resto de la API responde 403 `cambio_password_pendiente`).
      ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
    });
    // v5.0.1 (RS-09, H-2): SIEMPRE SameSite=Lax (el canal Bearer cubre el
    // iframe del live preview — ver comentario de /api/auth/login).
    const viaHttps = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
    const cookieAttrs = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${viaHttps ? "; Secure" : ""}; Max-Age=${maxAgeSeconds}`;

    const res = new Response(
      JSON.stringify({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          username: user.username ?? null,
          role: user.role,
          isRoot: user.isRoot === true,
          mustChangePassword: user.mustChangePassword === true,
        },
        token,
      }),
      { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
    );
    res.headers.append("set-cookie", cookieAttrs);
    return res;
  } catch (e) {
    return serverError(e);
  }
}
