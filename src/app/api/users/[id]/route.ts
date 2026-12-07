// Nexo TI — API usuario individual (v3.0, RF-61: normalización 4FN) · PATCH/DELETE /api/users/[id]
// PATCH (admin): datos, username (validado/único), rol, activo, contraseña (scrypt),
// forzar cambio de password, perfil 1:1 (upsert con sincronización de User.name) y
// contactos multivaluados (estrategia REPLACE: deleteMany + recreate, máx. 10).
// PATCH (auto): name/phone/position propios + profile/contacts (sin privilegios).
// Invariantes del root (isRoot): no eliminable; username/rol/activo no se aplican
// (se ignoran); el correo no puede cambiarse (400).
// DELETE: solo admin; root bloqueado. Todo se audita.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, hashPassword, unauthorized, forbidden, isAdmin } from "@/lib/nexoti/auth";

/** Patrón del identificador de login (RF-60/61): sin espacios ni caracteres especiales */
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

/** Tipos válidos de contacto multivaluado (4FN) */
const CONTACT_TYPES = [
  "celular_personal",
  "celular_corporativo",
  "telefono_oficina",
  "whatsapp",
  "otro",
] as const;

/** Máximo de contactos multivaluados por usuario (RF-61) */
const MAX_CONTACTS = 10;

/** "YYYY-MM-DD" | ISO → Date; "" / null → null; undefined se mantiene */
function toDate(v: string | null | undefined): Date | null | undefined {
  if (v === null || v === "") return null;
  if (v === undefined) return undefined;
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
}

/** Normaliza a minúsculas y valida el username; devuelve error legible o null */
function usernameError(raw: string): string | null {
  const u = raw.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(u)) {
    return "El usuario no debe contener espacios ni caracteres especiales";
  }
  return null;
}

const profileSchema = z.object({
  firstName: z.string().max(80, "Los nombres no pueden exceder 80 caracteres").nullish(),
  lastName: z.string().max(80, "Los apellidos no pueden exceder 80 caracteres").nullish(),
  jobTitle: z.string().max(120).nullish(),
  employeeCode: z.string().max(40).nullish(),
  extension: z.string().max(20).nullish(),
  officePhone: z.string().max(30).nullish(),
  birthDate: z.string().nullish(),
  hireDate: z.string().nullish(),
  notes: z.string().max(1000).nullish(),
});

const contactSchema = z.object({
  type: z.enum(CONTACT_TYPES),
  value: z.string().trim().min(5, "El número de contacto debe tener al menos 5 caracteres").max(20),
  label: z.string().max(60).nullish(),
  isPrimary: z.boolean().default(false),
  isWhatsApp: z.boolean().default(false),
  sortOrder: z.number().int().min(0).optional(),
});

const updateSchema = z.object({
  username: z.string().min(1).optional(),
  name: z.string().min(2).max(80).optional(),
  email: z.string().email().optional(),
  role: z.enum(["admin", "agente", "solicitante"]).optional(),
  position: z.string().max(80).nullish(),
  phone: z.string().max(30).nullish(),
  departmentId: z.string().nullish(),
  siteId: z.string().nullish(),
  organizationId: z.string().nullish(),
  active: z.boolean().optional(),
  // ---- v2.2 ----
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(128).optional(),
  mustChangePassword: z.boolean().optional(),
  // ---- v3.0 (RF-61): perfil 1:1 y contactos multivaluados ----
  profile: profileSchema.optional(),
  contacts: z.array(contactSchema).max(MAX_CONTACTS, `No se permiten más de ${MAX_CONTACTS} contactos`).optional(),
});

/** Select común (v3.0): username + perfil + contactos ordenados, jamás el password */
const userSelect = {
  id: true, name: true, username: true, email: true, role: true, position: true, phone: true,
  active: true, isRoot: true, mustChangePassword: true, createdAt: true,
  departmentId: true, siteId: true, organizationId: true,
  department: { select: { name: true } },
  site: { select: { name: true } },
  profile: {
    select: {
      firstName: true, lastName: true, jobTitle: true, employeeCode: true, extension: true,
      officePhone: true, birthDate: true, hireDate: true, notes: true,
    },
  },
  contacts: {
    orderBy: { sortOrder: "asc" as const },
    select: {
      id: true, type: true, value: true, label: true, isPrimary: true, isWhatsApp: true, sortOrder: true,
    },
  },
  _count: { select: { assignedAssets: true, ticketsAssigned: true, tasksAssigned: true } },
};

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const { id } = await params;
    const body = await req.json();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");
    const existing = await db.user.findUnique({
      where: { id },
      include: { profile: { select: { firstName: true, lastName: true } } },
    });
    if (!existing) return notFound("Usuario no encontrado");

    const isSelf = session.id === id;
    const admin = isAdmin(session);

    // ---- Autorización: admin total; usuario normal solo auto-edición básica ----
    // v3.0: el propio usuario también puede mantener su perfil y sus contactos.
    if (!admin && !isSelf) return forbidden();
    if (!admin) {
      const allowed: (keyof typeof parsed.data)[] = ["name", "phone", "position", "profile", "contacts"];
      const attempted = Object.keys(parsed.data) as (keyof typeof parsed.data)[];
      const illegal = attempted.filter((k) => !allowed.includes(k));
      if (illegal.length > 0) {
        return forbidden();
      }
    }

    // ---- Invariantes del root (RF-50): username/rol/activo no se aplican (se ignoran) ----
    const targetIsRoot = existing.isRoot === true;
    if (targetIsRoot && parsed.data.email !== undefined && parsed.data.email !== existing.email) {
      return bad("El correo del usuario administrador (root) no puede cambiarse");
    }
    // Solo el root (o el propio usuario mediante /api/auth/change-password) gestiona su contraseña
    if (parsed.data.password !== undefined && targetIsRoot && !isSelf) {
      return bad("La contraseña del administrador (root) solo la cambia él mismo");
    }

    // ---- Campos escalares del User (profile/contacts/username se tratan aparte) ----
    const {
      departmentId, siteId, organizationId, password, mustChangePassword, profile, contacts,
      username: rawUsername, ...rest
    } = parsed.data;
    if (targetIsRoot) {
      // El root es inmutable en username/rol/activo: los cambios se ignoran
      delete rest.role;
      delete rest.active;
    }
    const data: Record<string, unknown> = { ...rest };

    // ---- Username (RF-61): minúsculas, sin espacios, único (409 si está tomado) ----
    if (rawUsername !== undefined && !targetIsRoot) {
      const normalized = rawUsername.trim().toLowerCase();
      const uErr = usernameError(normalized);
      if (uErr) return bad(uErr);
      if (normalized !== existing.username) {
        const taken = await db.user.findUnique({ where: { username: normalized } });
        if (taken) {
          return NextResponse.json({ error: "Ese usuario ya está tomado" }, { status: 409 });
        }
      }
      data.username = normalized;
    }

    // ---- Validaciones previas de contactos (estrategia REPLACE, RF-61) ----
    if (contacts) {
      if (contacts.length > MAX_CONTACTS) {
        return bad(`No se permiten más de ${MAX_CONTACTS} contactos`);
      }
      const seen = new Set(contacts.map((c) => `${c.type}|${c.value.toLowerCase()}`));
      if (seen.size !== contacts.length) {
        return bad("Hay contactos duplicados: no puede repetirse el mismo número con el mismo tipo");
      }
    }

    if (departmentId !== undefined) data.departmentId = departmentId || null;
    if (siteId !== undefined) data.siteId = siteId || null;
    if (organizationId !== undefined) data.organizationId = organizationId || null;
    if (password !== undefined) {
      data.password = hashPassword(password);
      // Un admin que fija una contraseña nueva puede forzar su cambio en el próximo login
      if (mustChangePassword !== undefined) data.mustChangePassword = mustChangePassword;
      else data.mustChangePassword = false;
    } else if (mustChangePassword !== undefined) {
      data.mustChangePassword = mustChangePassword;
    }

    // ---- Perfil 1:1 (upsert) y sincronización User.name = firstName + " " + lastName ----
    if (profile) {
      const touchesNames = profile.firstName !== undefined || profile.lastName !== undefined;
      if (touchesNames) {
        const first = typeof profile.firstName === "string" ? (profile.firstName.trim() || null) : existing.profile?.firstName ?? null;
        const last = typeof profile.lastName === "string" ? (profile.lastName.trim() || null) : existing.profile?.lastName ?? null;
        const synced = [first, last].filter(Boolean).join(" ");
        // La sincronización 4FN del perfil tiene prioridad sobre `name` explícito
        if (synced) data.name = synced;
      }
      const clean = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);
      const profileData = {
        firstName: clean(profile.firstName),
        lastName: clean(profile.lastName),
        jobTitle: clean(profile.jobTitle),
        employeeCode: clean(profile.employeeCode),
        extension: clean(profile.extension),
        officePhone: clean(profile.officePhone),
        birthDate: toDate(profile.birthDate),
        hireDate: toDate(profile.hireDate),
        notes: clean(profile.notes),
      };
      await db.userProfile.upsert({
        where: { userId: id },
        update: profileData, // Prisma ignora los undefined
        create: { userId: id, ...profileData },
      });
    }

    // ---- Actualización del usuario ----
    if (Object.keys(data).length > 0) {
      await db.user.update({ where: { id }, data });
    }

    // ---- Contactos multivaluados: REPLACE (deleteMany + recreate) ----
    if (contacts) {
      await db.$transaction([
        db.userContact.deleteMany({ where: { userId: id } }),
        ...(contacts.length > 0
          ? [db.userContact.createMany({
              data: contacts.map((c, i) => ({
                userId: id,
                type: c.type,
                value: c.value,
                label: c.label?.trim() || null,
                isPrimary: c.isPrimary,
                isWhatsApp: c.isWhatsApp,
                sortOrder: c.sortOrder ?? i,
              })),
            })]
          : []),
      ]);
    }

    const user = await db.user.findUnique({ where: { id }, select: userSelect });
    await logActivity({
      entity: "user", entityId: id, entityLabel: user?.name ?? existing.name, action: "actualizado",
      details: {
        campos: Object.keys(parsed.data).filter((k) => k !== "password"),
        password: password ? "cambiada" : undefined,
        contactos: contacts ? contacts.length : undefined,
      },
    });
    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "usuario",
      entityId: id,
      details: `${user?.name ?? existing.name}${password ? " (contraseña establecida por admin)" : ""}`,
    });
    // Nunca devolver el hash (el select ya lo excluye)
    return ok(user);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    if (!isAdmin(session)) return forbidden();
    const { id } = await params;
    const existing = await db.user.findUnique({ where: { id } });
    if (!existing) return notFound("Usuario no encontrado");

    // ---- El root es indeleble (RF-50) ----
    if (existing.isRoot) {
      return bad("El usuario administrador (root) no puede eliminarse. Es la cuenta de rescate del sistema.");
    }
    if (id === session.id) {
      return bad("No puedes eliminar tu propia cuenta mientras la usas");
    }

    await db.user.delete({ where: { id } });
    await logActivity({ entity: "user", entityId: id, entityLabel: existing.name, action: "eliminado" });
    logAudit({
      user: session.name,
      role: session.role,
      action: "eliminar",
      entity: "usuario",
      entityId: id,
      details: existing.name,
    });
    return ok({ deleted: true });
  } catch (e) {
    return serverError(e);
  }
}
