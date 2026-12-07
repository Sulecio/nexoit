"use client";

/**
 * Nexo TI — Hook de sesión para componentes cliente (v4.8)
 *
 * - login(): POST /api/auth/login con `identifier` (usuario O correo, RF-60).
 *   Si la cuenta tiene 2FA activo, el backend responde 200 con un desafío
 *   PENDIENTE (RF-153) en lugar del usuario: loginRequest devuelve Pending2FA
 *   y la UI pide el código (verify2FA lo canjea por la sesión completa).
 *   Sin 2FA: guarda el token Bearer (localStorage) y devuelve el usuario. La
 *   cookie firmada la setea el servidor en paralelo.
 *   v4.8 (RF-159): bajo política obligatoria y dentro de gracia el login
 *   devuelve user+token VÁLIDOS más `twoFaPending: true` — el token se guarda
 *   igual y el flag viaja en el usuario de sesión (page.tsx lo bloquea con el
 *   cerrojo TwoFaPendingGate hasta completar la configuración).
 * - verify2FA(): POST /api/auth/2fa/verify con { challenge, code } → misma
 *   respuesta que el login de éxito (user + token + cookie del servidor).
 * - refresh(): GET /api/auth/me — funciona con cookie o con token Bearer
 *   (el parche de fetch lo adjunta automáticamente; ver auth-client.ts).
 *   Mapea `twoFaPending` y `politica2fa` a la sesión (v4.8).
 * - logout(): POST /api/auth/logout + limpieza del token local.
 *
 * El parche global de fetch se instala al importar este módulo (idempotente),
 * garantizando que TODA petición /api/ posterior lleve la sesión en el
 * live preview embebido, donde las cookies pueden ser descartadas.
 */
import { useCallback, useEffect, useState } from "react";
import { installFetchAuth, setAuthToken } from "@/lib/nexoti/auth-client";

// Instalar antes del primer render/effect de cualquier componente que use APIs.
installFetchAuth();

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  username?: string | null; // identificador de ingreso (v3.0 RF-60)
  role: string; // admin | agente | solicitante
  isRoot?: boolean; // superadministrador indeleble (v2.2)
  mustChangePassword?: boolean; // forzar cambio en el próximo ingreso (v2.2)
  // v4.8 (RF-159): la sesión quedó MARCADA como pendiente de configurar el
  // segundo factor (política obligatoria dentro del periodo de gracia). El
  // resto de la API responde 403 «two_fa_pending» salvo el flujo de 2FA.
  twoFaPending?: boolean;
}

/**
 * (v4.8, RF-159) Sesión expuesta a la UI: el usuario más el contexto que NO es
 * propiedad de la cuenta — la política 2FA organizacional vigente leída de
 * /api/auth/me ("opcional" | "recomendado" | "obligatorio"). Solo refresh()
 * la rellena (el login no la devuelve), así que puede faltar durante el
 * instante entre login y el primer refresh.
 */
export type AuthSession = AuthUser & { politica2fa?: string };

/**
 * (v4.7, RF-153) Respuesta intermedia del login cuando la cuenta tiene doble
 * factor activo: el backend devuelve 200 con el desafío firmado y SIN
 * user/token. La UI debe pedir el código y canjearlo con verify2FA().
 */
export interface Pending2FA {
  requires2fa: true;
  challenge: string;
}

/** Guarda de tipo: el resultado de loginRequest es usuario o desafío 2FA. */
export function isPending2FA(
  result: AuthUser | Pending2FA
): result is Pending2FA {
  return (result as Pending2FA).requires2fa === true;
}

/**
 * Inicio de sesión reutilizable (nivel módulo, sin hook): hace POST con
 * `identifier` (usuario o correo, RF-60). Con 2FA activo devuelve el desafío
 * pendiente SIN guardar token ni sesión (RF-153); sin 2FA guarda el token
 * Bearer y devuelve el usuario (incluye flags isRoot/mustChangePassword y
 * username). La usan useAuth().login, LoginScreen y PortalAuthDialog.
 */
export async function loginRequest(
  identifier: string,
  password: string
): Promise<AuthUser | Pending2FA> {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: identifier.trim(), password }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    user?: AuthUser;
    token?: string;
    error?: string;
    code?: string;
    requires2fa?: boolean;
    challenge?: string;
    twoFaPending?: boolean;
  };
  // RF-153: la cuenta tiene doble factor → devolver el desafío tal cual.
  // Ni token ni sesión: la autenticación aún está incompleta.
  if (res.ok && data.requires2fa && data.challenge) {
    return { requires2fa: true, challenge: data.challenge };
  }
  if (!res.ok || !data.user) {
    // v4.8 (RF-159): el `code` del backend viaja pegado al Error para que la
    // UI distinga casos como la gracia vencida (two_fa_gracia_vencida) del
    // 401 neutro de credenciales incorrectas.
    const err = new Error(
      data.error || "No se pudo iniciar sesión. Inténtalo de nuevo."
    ) as Error & { code?: string };
    if (data.code) err.code = data.code;
    throw err;
  }
  // Canal Bearer: el token sobrevive al contexto de iframe del live preview.
  if (data.token) setAuthToken(data.token);
  // v4.8 (RF-159): login DENTRO de gracia con política obligatoria → el token
  // (ya guardado arriba) es una sesión VÁLIDA pero MARCADA. Ojo: no confundir
  // con Pending2FA (requires2fa+challenge, el desafío PRE-sesión de RF-153):
  // aquí hay usuario y token; solo se copia el flag raíz al objeto de sesión.
  return data.twoFaPending === true ? { ...data.user, twoFaPending: true } : data.user;
}

/**
 * (v4.7, RF-153) Segundo paso del login con doble factor: canjea el desafío
 * firmado + el código TOTP (o de respaldo) por la sesión completa. Mismo
 * post-proceso que el login de éxito: guarda el token Bearer y devuelve el
 * usuario (la cookie la setea el servidor en la misma respuesta).
 */
export async function verify2FA(challenge: string, code: string): Promise<AuthUser> {
  const res = await fetch("/api/auth/2fa/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challenge, code: code.trim() }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    user?: AuthUser;
    token?: string;
    error?: string;
  };
  if (!res.ok || !data.user) {
    throw new Error(data.error || "No se pudo verificar el código. Inténtalo de nuevo.");
  }
  // Canal Bearer: mismo criterio que loginRequest en el login de éxito.
  if (data.token) setAuthToken(data.token);
  return data.user;
}

export function useAuth(): {
  session: AuthSession | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<AuthUser | Pending2FA>;
  logout: () => Promise<void>;
} {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        // 401 u otro error → sin sesión
        setSession(null);
        return;
      }
      const data = (await res.json()) as {
        user?: AuthUser;
        twoFaPending?: boolean;
        politica2fa?: string;
      };
      // v4.8 (RF-159): el claim twoFaPending y la política vigente viajan a
      // nivel raíz de la respuesta — se funden con el usuario de sesión para
      // que el gate de page.tsx y los avisos de la UI los vean directos.
      setSession(
        data.user
          ? {
              ...data.user,
              ...(data.twoFaPending === true ? { twoFaPending: true } : {}),
              ...(typeof data.politica2fa === "string" ? { politica2fa: data.politica2fa } : {}),
            }
          : null
      );
    } catch {
      // red caída / server no disponible → sin sesión
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const login = useCallback(
    async (identifier: string, password: string): Promise<AuthUser | Pending2FA> => {
      const result = await loginRequest(identifier, password);
      // RF-153: si la cuenta exige doble factor NO hay sesión todavía — se
      // devuelve el desafío para que la UI pida el código (verify2FA).
      if (isPending2FA(result)) return result;
      setSession(result);
      return result;
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // aunque falle la petición, la sesión local se descarta
    } finally {
      // Limpiar SIEMPRE el token local (canal Bearer) junto con la cookie
      setAuthToken(null);
      setSession(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { session, loading, refresh, login, logout };
}

/** Cuentas de demostración (semilla) para probar los roles (v3.0 RF-60: se
 *  muestra usuario y correo — ambos sirven para iniciar sesión; el root "admin"
 *  entra con "admin"/"admin" y luego se le fuerza el cambio de contraseña). */
export const DEMO_CREDENTIALS = [
  { role: "Root", username: "admin", email: "administrador@empresa.com", password: "admin" },
  { role: "Administrador", username: "miguel.torres", email: "miguel.torres@empresa.com", password: "NexoAdmin2025!" },
  { role: "Agente", username: "carlos.mendoza", email: "carlos.mendoza@empresa.com", password: "NexoAgente2025!" },
  { role: "Cliente", username: "ana.reyes", email: "ana.reyes@empresa.com", password: "NexoCliente2025!" },
];
