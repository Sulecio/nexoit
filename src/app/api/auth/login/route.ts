// Nexo TI — Autenticación: inicio de sesión · POST /api/auth/login (v4.8)
// - Login dual (RF-60): `identifier` acepta usuario O correo (campo `email`
//   legacy mantenido por compatibilidad); se normaliza a minúsculas
// - Rate limiting en memoria con DOS claves (v5.0.1, RS-08): máx 5 intentos
//   fallidos en 15 min por `ip|identifier` (original) Y por `identifier` solo
//   (inmune a la rotación de IP/X-Forwarded-For — hallazgo H-1)
// - Sesión firmada (HMAC) en cookie HttpOnly `nexoti_session`, SIEMPRE
//   SameSite=Lax (v5.0.1, RS-09)
// - v4.8 (RF-159): política 2FA obligatoria con periodo de gracia — quien no
//   configuró su segundo factor recibe una sesión MARCADA (twoFaPending) o,
//   vencida la gracia, acceso denegado hasta el rescate admin (RF-160)
// - v5.0.1 (RS-12): las cuentas con mustChangePassword reciben la sesión
//   MARCADA con ese claim (el resto de la API responde 403
//   `cambio_password_pendiente` salvo el flujo de cambio de contraseña)
// - Todo intento (fallido o correcto) se registra en la bitácora de auditoría
// - v5.1.3 (RF-208): auto-cura del dataset demo — el sandbox de la plataforma
//   recicle la BD a un snapshot vacío al hibernar; si el login llega con la
//   BD sin usuarios, se re-siembra antes de validar credenciales (solo en
//   desarrollo/demo, jamás en producción)
import { db } from "@/lib/db";
import { SESSION_COOKIE, signSession, verifyPassword } from "@/lib/nexoti/auth";
import { signChallenge } from "@/lib/nexoti/challenge";
import { logAudit } from "@/lib/nexoti/audit";
import { ensureDemoDataIfEmpty } from "@/lib/nexoti/demo-autoheal";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutos

/** Patrón de username válido (RF-60): sin espacios, 3–32 caracteres. */
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;

interface AttemptRecord {
  count: number;
  firstAt: number;
}

/** Contadores de intentos fallidos (nivel módulo: viven mientras vive el proceso). */
const failedAttempts = new Map<string, AttemptRecord>();

/**
 * v5.0.1 (RS-08, H-1): contador ADICIONAL keyed por `identifier` a secas.
 * La clave original `ip|identifier` toma la IP de X-Forwarded-For — cabecera
 * CONTROLABLE por el cliente — por lo que rotarla (curl -H "x-forwarded-for:
 * 1.2.3.4", 5.6.7.8, …) reiniciaba la ventana y permitía fuerza bruta
 * ilimitada por cuenta (verificado en vivo por la auditoría T5002-c). Con el
 * contador por cuenta, el 429 salta aunque el atacante simule venir de mil
 * IPs distintas: la ventana cuenta fallos por IDENTIDAD, no por origen.
 */
const accountAttempts = new Map<string, AttemptRecord>();

/** ¿El registro agotó sus intentos dentro de la ventana vigente? */
function exhausted(record: AttemptRecord | undefined, now: number): boolean {
  return !!record && now - record.firstAt < WINDOW_MS && record.count >= MAX_ATTEMPTS;
}

/**
 * v5.0.1 (RS-08): acumula un fallo en un mapa de intentos, reiniciando la
 * ventana si ya venció (mismo criterio del limitador original por IP).
 */
function bumpAttempt(map: Map<string, AttemptRecord>, key: string, now: number): void {
  const current = map.get(key) ?? { count: 0, firstAt: now };
  if (now - current.firstAt >= WINDOW_MS) {
    current.count = 0;
    current.firstAt = now;
  }
  current.count += 1;
  map.set(key, current);
}

/** Columnas de User que usa el login (findUnique o el SQL crudo de respaldo). */
interface LoginUser {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  username: string | null;
  isRoot: boolean | null;
  mustChangePassword: boolean | null;
  // v4.4.2 (RF-100): cuentas auto-registradas sin correo verificado no entran
  emailVerified?: boolean | null;
  password?: string | null;
  // v4.7 (RF-153): 2FA TOTP — si está activo, el login devuelve un desafío
  totpEnabled?: boolean | null;
  // v4.8 (RF-159/160): momento (epoch-normalizable) del último restablecimiento
  // admin del segundo factor — reinicia la gracia SOLO para este usuario.
  twoFaResetAt?: Date | string | number | null;
}

/** Fila cruda de SQLite para el respaldo (los booleanos llegan como 0/1). */
type RawLoginUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean | number;
  username: string | null;
  isRoot: boolean | number | null;
  mustChangePassword: boolean | number | null;
  emailVerified: boolean | number | null;
  password: string | null;
  totpEnabled: boolean | number | null;
  twoFaResetAt: Date | string | number | null;
};

/**
 * v4.8 (RF-159): normaliza un DateTime de SQLite crudo (Date | ISO | epoch ms)
 * a epoch ms. Devuelve 0 si es nulo o irreconocible (sin gracia individual).
 */
function toEpochMs(v: Date | string | number | null | undefined): number {
  if (v == null) return 0;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  const parsed = Date.parse(v);
  if (Number.isFinite(parsed)) return parsed;
  const asNum = Number(v);
  return Number.isFinite(asNum) ? asNum : 0;
}

function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const ip = fwd.split(",")[0]?.trim();
    if (ip) return ip;
  }
  return "local";
}

export async function POST(req: Request) {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "Solicitud inválida: se esperaba JSON" }, { status: 400 });
    }
    // RF-60: `identifier` = usuario o correo; `email` se sigue aceptando por
    // compatibilidad con clientes anteriores a v3.0.
    const { identifier, email, password } = (body ?? {}) as {
      identifier?: unknown;
      email?: unknown;
      password?: unknown;
    };
    const rawIdentifier =
      typeof identifier === "string" && identifier.trim()
        ? identifier
        : typeof email === "string"
          ? email
          : "";
    const idNorm = rawIdentifier.trim().toLowerCase();
    const pass = typeof password === "string" ? password : "";

    if (!idNorm || !pass) {
      return Response.json({ error: "Ingresa tu usuario o correo y contraseña" }, { status: 400 });
    }
    // Sin "@" se trata como username; con "@" como correo (siempre en minúsculas).
    const isEmail = idNorm.includes("@");

    // ---- Rate limiting (v5.0.1, RS-08): DOS claves, ambas se aplican ----
    // 1. `ip|identifier` (RF-60, original): contiene el abuso concentrado
    //    desde una misma IP (proxy legítimo incluido).
    // 2. `identifier` a secas: INMUNE a la rotación de IP/XFF (H-1) — sin
    //    esta segunda clave, el limitador era bypasseable con una cabecera.
    // Si CUALQUIERA de las dos agotó sus intentos → 429.
    const key = `${getClientIp(req)}|${idNorm}`;
    const accountKey = idNorm;
    const now = Date.now();
    if (exhausted(failedAttempts.get(key), now) || exhausted(accountAttempts.get(accountKey), now)) {
      const remainingMin = Math.max(1, Math.ceil((WINDOW_MS - (now - (failedAttempts.get(key)?.firstAt ?? accountAttempts.get(accountKey)?.firstAt ?? now))) / 60_000));
      return Response.json(
        { error: `Demasiados intentos. Espera ${remainingMin} minutos.` },
        { status: 429 }
      );
    }

    /** Registra el fallo en AMBOS mapas (RS-08) + bitácora con el identifier
     *  usado y responde el 401 neutro, sin revelar qué falló. */
    const fail = (details: string): Response => {
      bumpAttempt(failedAttempts, key, now);
      bumpAttempt(accountAttempts, accountKey, now);
      logAudit({
        user: idNorm,
        role: "anónimo",
        action: "login_fallido",
        entity: "auth",
        details,
      });
      return Response.json({ error: "Usuario/correo o contraseña incorrectos" }, { status: 401 });
    };

    /** v5.0.1 (RS-08): limpia AMBOS contadores — la contraseña fue válida
     *  (login exitoso, desafío 2FA emitido o gracia vencida), así que los
     *  fallos previos de esa cuenta/IP ya no deben contar. */
    const clearAttempts = (): void => {
      failedAttempts.delete(key);
      accountAttempts.delete(accountKey);
    };

    // ---- Validación de formato (RF-60): sin "@" debe ser un username válido ----
    // Se responde el mismo 401 neutro para no delatar la causa del rechazo.
    if (!isEmail && !USERNAME_RE.test(idNorm)) {
      return fail("identificador con formato inválido");
    }

    // ---- v5.1.3 (RF-208): auto-cura de la BD demo ----
    // El sandbox que aloja la demo hiberna entre sesiones y restaura la BD
    // desde un snapshot vacío; sin esto, el usuario ve un 401 «credenciales
    // incorrectas» aunque sean correctas. Coste normal: un COUNT (~ms).
    await ensureDemoDataIfEmpty();

    // ---- Credenciales (RF-60): por correo si trae "@", por usuario si no ----
    // Nota de resiliencia: si el dev server arrancó antes de regenerar el cliente
    // Prisma (columnas añadidas al schema con el server corriendo, p. ej.
    // `password` o `username`), el singleton en memoria puede rechazar el
    // findUnique o no devolver el hash. En ese caso se recupera con SQL crudo
    // parametrizado; con el cliente ya actualizado este bloque jamás se ejecuta.
    let user: LoginUser | null = null;
    try {
      const found = isEmail
        ? await db.user.findUnique({ where: { email: idNorm } })
        : await db.user.findUnique({ where: { username: idNorm } });
      user = found;
    } catch {
      user = null; // columna desconocida para el cliente en memoria → vía cruda
    }
    let storedHash: string | null | undefined = user?.password;
    if (!user || !("password" in user) || !("totpEnabled" in user) || !("twoFaResetAt" in user)) {
      // v4.7: también se cae aquí si el cliente en memoria es anterior al 2FA
      // (v4.8: o anterior a twoFaResetAt)
      const rows = isEmail
        ? await db.$queryRaw<RawLoginUser[]>`SELECT "id", "name", "email", "role", "active", "username", "isRoot", "mustChangePassword", "emailVerified", "password", "totpEnabled", "twoFaResetAt" FROM "User" WHERE "email" = ${idNorm} LIMIT 1`
        : await db.$queryRaw<RawLoginUser[]>`SELECT "id", "name", "email", "role", "active", "username", "isRoot", "mustChangePassword", "emailVerified", "password", "totpEnabled", "twoFaResetAt" FROM "User" WHERE "username" = ${idNorm} LIMIT 1`;
      const raw = rows[0];
      if (raw) {
        // SQLite crudo entrega los booleanos como 0/1 → se normalizan
        user = {
          id: raw.id,
          name: raw.name,
          email: raw.email,
          role: raw.role,
          active: raw.active === true || raw.active === 1,
          username: raw.username ?? null,
          isRoot: raw.isRoot === true || raw.isRoot === 1,
          mustChangePassword: raw.mustChangePassword === true || raw.mustChangePassword === 1,
          emailVerified: raw.emailVerified === true || raw.emailVerified === 1,
          password: raw.password ?? null,
          totpEnabled: raw.totpEnabled === true || raw.totpEnabled === 1,
          twoFaResetAt: raw.twoFaResetAt ?? null,
        };
        storedHash = user.password;
      }
    }
    const ok = user && user.active !== false && verifyPassword(pass, storedHash);

    if (!ok) {
      return fail("credenciales inválidas");
    }
    // Estrechamiento de tipos: a partir de aquí `user` existe (ok lo garantiza)
    if (!user) {
      return fail("credenciales inválidas");
    }

    // ---- v4.4.2 (RF-100): cuentas auto-registradas pendientes de verificación ----
    // El correo no se confirma hasta visitar el enlace enviado (solo cuando el
    // registro se hizo con SMTP activo). 403 diferenciado para que la UI pueda
    // mostrar el aviso correcto (y un reintento tras verificar no cuenta como
    // intento fallido del rate-limit).
    if (user.emailVerified === false) {
      return Response.json(
        {
          error:
            "Tu correo aún no está verificado. Abre el enlace que te enviamos al registrarte " +
            "(revisa tu carpeta de spam) y vuelve a iniciar sesión.",
          code: "verifica_correo",
        },
        { status: 403 }
      );
    }

    // ---- v4.7 (RF-153): 2FA TOTP — la contraseña fue correcta pero la cuenta
    // tiene doble factor activo → NO se emite sesión: se devuelve un desafío
    // efímero firmado (5 min) que /api/auth/2fa/verify canjeará por la sesión
    // real al presentar el código. El rate-limit de fallos se limpia porque la
    // contraseña SÍ era válida.
    if (user.totpEnabled === true) {
      clearAttempts();
      return Response.json(
        { requires2fa: true, challenge: signChallenge(user.id) },
        { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
      );
    }

    // ---- v4.8 (RF-159): política 2FA obligatoria — imposición dura con gracia ----
    // La contraseña ya fue validada y la cuenta no tiene segundo factor activo
    // (totpEnabled) ni es la cuenta raíz: antes de emitir la sesión se aplica
    // la política organizacional. Dentro de la gracia se emite una sesión
    // MARCADA (claim twoFaPending: el resto de la API la bloquea salvo el
    // flujo de configuración del propio 2FA); vencida la gracia se deniega el
    // acceso por completo hasta que un administrador lo restablezca (RF-160,
    // POST /api/auth/2fa/admin-reset, que reinicia la gracia individual).
    // EXENCIÓN ROOT: la cuenta raíz nunca se bloquea ni se marca — si la
    // política pudiera dejar al root fuera, un despliegue con 2FA obligatorio
    // dejaría la instancia sin ningún administrador capaz de rescatarla.
    let twoFaPending = false;
    // (totpEnabled ya se descartó arriba: la rama del desafío retornó antes)
    if (user.isRoot !== true) {
      const [politicaRow, graciaRow, desdeRow] = await Promise.all([
        db.setting.findUnique({ where: { key: "politica_2fa" } }),
        db.setting.findUnique({ where: { key: "politica_2fa_gracia_dias" } }),
        db.setting.findUnique({ where: { key: "politica_2fa_desde" } }),
      ]);
      if (politicaRow?.value === "obligatorio") {
        const gracia = parseInt(graciaRow?.value ?? "", 10);
        const graciaDias = Number.isFinite(gracia) && gracia >= 0 && gracia <= 90 ? gracia : 7;
        const desdeMs = desdeRow?.value ? Date.parse(desdeRow.value) : NaN;
        // La gracia corre desde la activación de la política (politica_2fa_desde)
        // o desde el último rescate individual (twoFaResetAt, RF-160), lo que
        // sea MÁS RECIENTE: max(desde ?? ahora, reset).
        const baseGracia = Math.max(
          Number.isFinite(desdeMs) ? desdeMs : Date.now(),
          toEpochMs(user.twoFaResetAt)
        );
        const deadline = baseGracia + graciaDias * 86_400_000;
        if (Date.now() > deadline) {
          // Contraseña correcta pero gracia vencida: se limpian los contadores
          // de fallos (mismo criterio que el flujo 2FA — la contraseña SÍ era
          // válida) y se deniega SIN sesión ni cookie.
          clearAttempts();
          logAudit({
            user: user.name,
            role: user.role,
            action: "login_bloqueado_2fa",
            entity: "auth",
            entityId: user.id,
            details: `Acceso denegado: periodo de gracia de la política 2FA obligatoria vencido (identifier: ${idNorm})`,
          });
          return Response.json(
            {
              error:
                "El período de gracia para configurar la verificación en dos pasos ha vencido. " +
                "Contacte a un administrador para restablecer su acceso.",
              code: "two_fa_gracia_vencida",
            },
            { status: 403 }
          );
        }
        twoFaPending = true;
      }
    }

    // ---- Éxito: resetear contadores, firmar sesión, cookie HttpOnly ----
    clearAttempts();
    logAudit({
      user: user.name,
      role: user.role,
      action: "login",
      entity: "auth",
      details: `Inicio de sesión correcto (identifier: ${idNorm})${
        twoFaPending ? " — 2FA pendiente de configurar (política obligatoria)" : ""
      }`,
    });

    // RF-50: advertencia persistente mientras la contraseña esté por cambiar
    // (primer ingreso del root o contraseña forzada por un admin)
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

    const { token, maxAgeSeconds } = signSession({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      // v4.8 (RF-159): el claim marca la sesión como pendiente de configurar
      // el segundo factor. Sin política obligatoria el payload es idéntico al
      // de v4.7 (el campo solo viaja cuando es true).
      ...(twoFaPending ? { twoFaPending: true } : {}),
      // v5.0.1 (RS-12, H-4): el claim marca la sesión como pendiente de rotar
      // la contraseña (root con clave de fábrica o cambio forzado por admin).
      // El resto de la API responde 403 `cambio_password_pendiente` salvo
      // /api/auth/me, /api/auth/logout y /api/auth/change-password.
      ...(user.mustChangePassword ? { mustChangePassword: true } : {}),
    });

    // Cookie (v5.0.1, RS-09, H-2): SIEMPRE `SameSite=Lax`. La rama anterior
    // `SameSite=None; Secure` para HTTPS tras el gateway exponía toda mutación
    // a CSRF (la auditoría T5002-c creó recursos cross-site con cookie
    // ambiental). El iframe del live preview —la razón de ser de None— queda
    // cubierto por el canal Bearer de auth-client.ts (token en localStorage
    // adjunto a todo /api/*), así que ya no hay motivo para relajar el atributo.
    // `Secure` solo cuando el tráfico llega por HTTPS (x-forwarded-proto del
    // gateway) — bajo HTTP local el flag invalidaría la cookie.
    const viaHttps = (req.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
    const cookieAttrs = `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax${viaHttps ? "; Secure" : ""}; Max-Age=${maxAgeSeconds}`;

    const res = new Response(
      JSON.stringify({
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          username: user.username ?? null, // identificador de ingreso (RF-60)
          role: user.role,
          isRoot: user.isRoot === true,
          mustChangePassword: user.mustChangePassword === true,
        },
        // Token para el canal Bearer (live preview embebido, donde la cookie
        // puede ser descartada por el navegador). El cliente lo guarda en localStorage.
        token,
        // v4.8 (RF-159): presente solo cuando la sesión quedó marcada como
        // pendiente de configurar 2FA (política obligatoria dentro de gracia).
        ...(twoFaPending ? { twoFaPending: true } : {}),
      }),
      { status: 200, headers: { "content-type": "application/json; charset=utf-8" } }
    );
    res.headers.append("set-cookie", cookieAttrs);
    return res;
  } catch (e) {
    console.error("[auth/login] error:", e);
    return Response.json({ error: "Error interno al iniciar sesión" }, { status: 500 });
  }
}
