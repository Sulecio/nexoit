// Nexo TI — API de preferencias del usuario autenticado · GET/PUT /api/users/me/preferences
// (v4.5.0, RF-122) Firma insertable en respuestas, granularidad de
// notificaciones (JSON en profile.notifyPrefs) e idioma de correos.
// Cualquier usuario autenticado (incluye solicitante) gestiona SUS preferencias.
import { NextRequest } from "next/server";
import { z } from "zod";
import { db, ok, bad, notFound, serverError } from "@/lib/nexoti/server";
import { logAudit } from "@/lib/nexoti/audit";
import { getSessionFromRequest, unauthorized } from "@/lib/nexoti/auth";
import type { UserPreferences } from "@/lib/nexoti/types";

const updateSchema = z.object({
  signature: z.string().max(500, "La firma no puede exceder 500 caracteres").nullable().optional(),
  notifyPrefs: z
    .object({
      asignacion: z.boolean(),
      comentarios: z.boolean(),
      escala: z.boolean(),
      resumen: z.boolean(),
      usarFirma: z.boolean(),
    })
    .partial()
    .nullable()
    .optional(),
  emailLanguage: z.enum(["es", "en"], { message: "Idioma de correos inválido (es|en)" }).nullable().optional(),
});

/** notifyPrefs vive como String JSON en el perfil: parseo tolerante (null si ausente/inválido). */
function parseNotifyPrefs(raw: string | null | undefined): UserPreferences["notifyPrefs"] {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as UserPreferences["notifyPrefs"];
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();
    const user = await db.user.findUnique({ where: { id: session.id }, include: { profile: true } });
    if (!user) return notFound("Usuario no encontrado");
    return ok({
      signature: user.profile?.signature ?? null,
      notifyPrefs: parseNotifyPrefs(user.profile?.notifyPrefs),
      emailLanguage: user.profile?.emailLanguage ?? null,
      language: user.profile?.language ?? "es",
      timezone: user.profile?.timezone ?? "America/Guatemala",
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = getSessionFromRequest(req);
    if (!session) return unauthorized();

    const parsed = updateSchema.safeParse(await req.json());
    if (!parsed.success) return bad(parsed.error.issues[0]?.message ?? "Datos inválidos");

    const user = await db.user.findUnique({ where: { id: session.id }, select: { id: true } });
    if (!user) return notFound("Usuario no encontrado");

    const { signature, notifyPrefs, emailLanguage } = parsed.data;
    // notifyPrefs se persiste como String JSON (null limpia; undefined no toca)
    const notifyPrefsStr =
      notifyPrefs === undefined ? undefined : notifyPrefs === null ? null : JSON.stringify(notifyPrefs);

    const profile = await db.userProfile.upsert({
      where: { userId: session.id },
      create: {
        userId: session.id,
        signature: signature ?? null,
        notifyPrefs: notifyPrefsStr ?? null,
        emailLanguage: emailLanguage ?? null,
        // language/timezone toman los defaults del modelo ("es" / "America/Guatemala")
      },
      update: {
        ...(signature !== undefined ? { signature } : {}),
        ...(notifyPrefsStr !== undefined ? { notifyPrefs: notifyPrefsStr } : {}),
        ...(emailLanguage !== undefined ? { emailLanguage } : {}),
      },
    });

    const campos = [
      signature !== undefined ? "firma" : null,
      notifyPrefs !== undefined ? "notificaciones" : null,
      emailLanguage !== undefined ? "idioma de correos" : null,
    ].filter(Boolean);
    logAudit({
      user: session.name,
      role: session.role,
      action: "actualizar",
      entity: "preferencias",
      entityId: session.id,
      details: campos.length ? `Campos: ${campos.join(", ")}` : "Sin cambios",
    });

    return ok({
      signature: profile.signature,
      notifyPrefs: parseNotifyPrefs(profile.notifyPrefs),
      emailLanguage: profile.emailLanguage,
      language: profile.language,
      timezone: profile.timezone,
    });
  } catch (e) {
    return serverError(e);
  }
}
