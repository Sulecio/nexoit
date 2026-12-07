/**
 * Nexo TI — Superadministrador root (v2.2)
 *
 * Usuario "administrador" indeleble del sistema (análogo a root):
 * - Email: administrador@empresa.com · password inicial: "admin"
 * - isRoot=true: ninguna operación de borrado de datos lo elimina; su rol,
 *   su estado activo y su flag isRoot son inmutables por API.
 * - Primer ingreso: mustChangePassword=true → diálogo no cerrable hasta
 *   cambiar la contraseña + notificación de advertencia persistente.
 *
 * ensureRootAdmin() es idempotente y NO sobrescribe una contraseña ya cambiada:
 * si el usuario existe, solo garantiza los flags de protección.
 */
import { db } from "@/lib/db";
import { hashPassword } from "@/lib/nexoti/auth";

export const ROOT_EMAIL = "administrador@empresa.com";
export const ROOT_NAME = "Administrador";
export const ROOT_USERNAME = "admin"; // v3.0: el root inicia sesión con "admin" o su correo

/** Crea (o repara) el usuario root. Devuelve true si lo creó de cero. */
export async function ensureRootAdmin(): Promise<boolean> {
  const existing = await db.user.findUnique({
    where: { email: ROOT_EMAIL },
    include: { profile: true },
  });
  if (existing) {
    // Reparar flags sin tocar password/rol: el root debe ser siempre admin+root+activo
    // v3.0: también repara su username de acceso
    if (
      !existing.isRoot ||
      !existing.active ||
      existing.role !== "admin" ||
      existing.username !== ROOT_USERNAME
    ) {
      await db.user.update({
        where: { id: existing.id },
        data: { isRoot: true, active: true, role: "admin", username: ROOT_USERNAME },
      });
    }
    // v3.0: garantizar también el perfil 1:1 del root
    if (!existing.profile) {
      await db.userProfile.create({
        data: {
          userId: existing.id,
          firstName: "Administrador",
          lastName: "del Sistema",
          jobTitle: "Superadministrador",
          notes: "Cuenta root indeleble creada por la instalación.",
        },
      });
    }
    return false;
  }
  await db.user.create({
    data: {
      name: ROOT_NAME,
      email: ROOT_EMAIL,
      username: ROOT_USERNAME,
      password: hashPassword("admin"),
      role: "admin",
      position: "Superadministrador",
      isRoot: true,
      mustChangePassword: true,
      active: true,
      profile: {
        create: {
          firstName: "Administrador",
          lastName: "del Sistema",
          jobTitle: "Superadministrador",
          notes: "Cuenta root indeleble creada por la instalación.",
        },
      },
    },
  });
  return true;
}
