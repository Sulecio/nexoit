// Nexo TI — API de usuarios (v3.0, RF-61: normalización 4FN) · GET/POST /api/users
// GET: listado con username + perfil 1:1 + contactos multivaluados (ordenados).
// POST: alta con username obligatorio (^[a-z0-9._-]{3,32}$, 400 formato / 409 tomado),
// perfil opcional (User.name se deriva de firstName+lastName) y contactos 1:N.
// Nunca se selecciona ni devuelve el hash de la contraseña.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, ok, bad, serverError, logActivity } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { requireStaff, requireAdmin, hashPassword } from "@/lib/nexoti/auth";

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

const createSchema = z.object({
  username: z.string().min(1, "El usuario es obligatorio"),
  name: z.string().min(2).max(80).optional(),
  email: z.string().email(),
  role: z.enum(["admin", "agente", "solicitante"]).default("solicitante"),
  position: z.string().max(80).nullish(),
  phone: z.string().max(30).nullish(),
  departmentId: z.string().nullish(),
  siteId: z.string().nullish(),
  active: z.boolean().default(true),
  // v2.2: alta con contraseña opcional (si no, el admin la fija después o se
  // genera una); mustChangePassword para forzar el cambio en el primer login
  password: z.string().min(8).max(128).optional(),
  mustChangePassword: z.boolean().optional(),
  // ---- v3.0 (RF-61): perfil 1:1 y contactos multivaluados ----
  profile: profileSchema.optional(),
  contacts: z.array(contactSchema).max(10, "No se permiten más de 10 contactos").optional(),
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

export async function GET(req: NextRequest) {
  try {
    // v4.4.2 (RF-99): listado de usuarios solo para personal TI (antes público).
    const guard = requireStaff(req);
    if (guard instanceof Response) return guard;
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q")?.trim() ?? "";
    const role = sp.get("role");
    const siteId = sp.get("siteId");
    const where = {
      AND: [
        // v3.0: la búsqueda también cubre el username (@ana.reyes)
        q ? { OR: [{ name: { contains: q } }, { username: { contains: q } }, { email: { contains: q } }, { position: { contains: q } }] } : {},
        role ? { role } : {},
        siteId ? { siteId } : {},
      ],
    };
    const data = await db.user.findMany({
      where,
      orderBy: { name: "asc" },
      select: userSelect,
    });
    return ok({ data, total: data.length });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    // v4.4.2 (RF-99): GUARD CRÍTICO — el alta de usuarios es solo para
    // administradores. Antes de este guard, un llamador ANÓNIMO podía crear
    // usuarios con rol admin (la sesión solo se leía para la bitácora).
    const session = requireAdmin(req);
    if (session instanceof Response) return session;
    const body = await req.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const { departmentId, siteId, password, mustChangePassword, profile, contacts, ...rest } = parsed.data;

    // ---- Username (RF-61): obligatorio, minúsculas y sin espacios/caracteres especiales ----
    const username = rest.username.trim().toLowerCase();
    const uErr = usernameError(username);
    if (uErr) return bad(uErr);
    const [emailTaken, usernameTaken] = await Promise.all([
      db.user.findUnique({ where: { email: parsed.data.email } }),
      db.user.findUnique({ where: { username } }),
    ]);
    if (emailTaken) return bad("Ya existe un usuario con ese correo");
    if (usernameTaken) {
      return NextResponse.json({ error: "Ese usuario ya está tomado" }, { status: 409 });
    }

    // ---- Nombre a mostrar: si el perfil trae nombres/apellidos, manda la sincronización
    // 4FN (User.name = firstName + " " + lastName); si no, se usa el campo `name` ----
    const profileHasNames = Boolean(profile?.firstName?.trim() || profile?.lastName?.trim());
    const displayName = profileHasNames
      ? [profile?.firstName?.trim(), profile?.lastName?.trim()].filter(Boolean).join(" ")
      : rest.name?.trim();
    if (!displayName) {
      return bad("Indica el nombre a mostrar o los nombres/apellidos del perfil");
    }

    // ---- Contactos: sin duplicados (type, value) dentro del envío ----
    if (contacts) {
      const seen = new Set(contacts.map((c) => `${c.type}|${c.value.toLowerCase()}`));
      if (seen.size !== contacts.length) {
        return bad("Hay contactos duplicados: no puede repetirse el mismo número con el mismo tipo");
      }
    }

    const user = await db.user.create({
      data: {
        ...rest,
        username,
        name: displayName,
        departmentId: departmentId || null,
        siteId: siteId || null,
        ...(password ? { password: hashPassword(password) } : {}),
        ...(mustChangePassword !== undefined ? { mustChangePassword } : {}),
        // Perfil 1:1 (se crea solo si viene en el alta)
        ...(profile ? {
          profile: {
            create: {
              firstName: profile.firstName?.trim() || null,
              lastName: profile.lastName?.trim() || null,
              jobTitle: profile.jobTitle?.trim() || null,
              employeeCode: profile.employeeCode?.trim() || null,
              extension: profile.extension?.trim() || null,
              officePhone: profile.officePhone?.trim() || null,
              birthDate: toDate(profile.birthDate) ?? null,
              hireDate: toDate(profile.hireDate) ?? null,
              notes: profile.notes?.trim() || null,
            },
          },
        } : {}),
        // Contactos multivaluados 1:N
        ...(contacts && contacts.length > 0 ? {
          contacts: {
            createMany: {
              data: contacts.map((c, i) => ({
                type: c.type,
                value: c.value,
                label: c.label?.trim() || null,
                isPrimary: c.isPrimary,
                isWhatsApp: c.isWhatsApp,
                sortOrder: c.sortOrder ?? i,
              })),
            },
          },
        } : {}),
      },
      select: userSelect,
    });

    await logActivity({
      entity: "user", entityId: user.id, entityLabel: user.name, action: "creado",
      details: { ...parsed.data, password: undefined },
    });
    logAudit({
      user: session.name,
      role: session.role,
      action: "crear",
      entity: "usuario",
      entityId: user.id,
      details: `${user.name} (@${user.username})`,
    });
    return ok(user, 201);
  } catch (e) {
    return serverError(e);
  }
}
