// Nexo TI — Auto-cura del dataset demo · v5.1.3 (RF-208)
// ============================================================================
// PROBLEMA REAL QUE RESUELVE: el sandbox de la plataforma que aloja la demo
// HIBERNA entre sesiones de uso y, al despertar, RESTaura db/custom.db desde
// un snapshot con el esquema vacío (0 usuarios) — verificado con evidencia
// el 2026-11-27: el archivo vuelve a un estado anterior con ctime preservado
// (reversión a nivel de almacenamiento, no un borrado visible), de modo que
// una re-siembra manual queda deshecha en cuanto la sesión vuelve a hibernar.
// Síntoma para el usuario: 401 «Usuario/correo o contraseña incorrectos» con
// credenciales demo correctas (las cuentas ya no existen en la BD).
//
// SOLUCIÓN: el endpoint de login auto-detecta la BD vacía y re-siembra el
// dataset demo en la MISMA petición. Así la demo se cura sola en el primer
// intento de acceso, sin importar cuántas veces la plataforma recicle la BD.
//
// SEGURIDAD:
// - Solo actúa cuando `User` tiene 0 filas: JAMÁS toca una BD con datos.
// - Deshabilitado en producción (NODE_ENV=production): allí una BD vacía es
//   un problema de despliegue que debe verse y resolverse con el flujo real
//   (ensureRootAdmin + alta manual), no curarse en silencio con cuentas demo.
// - Lock en memoria: si llegan varios logins concurrentes a una BD vacía,
//   solo una re-siembra corre; el resto espera a la misma promesa.
// ============================================================================
import { db } from "@/lib/db";
import { seedDemoData } from "./demo-seed";
import { ensureSeed } from "./seed";

/** Re-siembra en curso (nivel módulo: vive mientras vive el proceso). */
let inflight: Promise<void> | null = null;

/**
 * RF-208: garantiza que exista el dataset demo ANTES de validar credenciales.
 * Coste en el caso común (BD con datos): un COUNT (~1–5 ms). Coste tras un
 * reciclaje del sandbox: la re-siembra completa (~2–4 s) solo en esa primera
 * petición. Cualquier fallo se traga y se deja que el flujo normal del login
 * responda con su 401/500 habituales — el auto-cura nunca empeora el error.
 */
export async function ensureDemoDataIfEmpty(): Promise<void> {
  if (process.env.NODE_ENV === "production") return;
  try {
    if ((await db.user.count()) > 0) return;
  } catch {
    // Esquema inaccesible o roto: nada que sembrar — el login reportará.
    return;
  }
  if (!inflight) {
    inflight = (async () => {
      // Doble check dentro del lock: otra petición pudo completar la siembra.
      if ((await db.user.count()) > 0) return;
      console.info(
        "[demo-autoheal] BD sin usuarios (sandbox reciclado tras hibernación) — re-sembrando dataset demo…",
      );
      await seedDemoData();
      await ensureSeed();
      console.info("[demo-autoheal] dataset demo restaurado (login puede continuar)");
    })()
      .catch((e: unknown) => {
        // Se registra pero NO se propaga: el login sigue su curso y responde
        // con el 401 neutro de siempre si las credenciales no cuadran.
        console.error("[demo-autoheal] falló la re-siembra:", e);
      })
      .finally(() => {
        inflight = null;
      });
  }
  await inflight;
}
