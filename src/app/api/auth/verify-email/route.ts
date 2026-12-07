// Nexo TI — Verificación de correo del auto-registro · POST /api/auth/verify-email
// (v4.4.2, RF-100) Confirma la cuenta con el token del enlace recibido por
// correo (24 h de vigencia). Público: se invoca desde el enlace del portal.
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/nexoti/audit";

export const dynamic = "force-dynamic";

const verifySchema = z.object({
  token: z.string().min(20, "Enlace de verificación inválido").max(128),
});

export async function POST(req: Request) {
  try {
    const parsed = verifySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos" }, { status: 400 });
    }
    const user = await db.user.findUnique({
      where: { verifyToken: parsed.data.token },
      select: { id: true, name: true, email: true, verifyTokenExpires: true },
    });
    if (!user || !user.verifyTokenExpires || user.verifyTokenExpires.getTime() < Date.now()) {
      return NextResponse.json(
        { error: "El enlace de verificación es inválido o ya expiró. Regístrate de nuevo o pide uno nuevo." },
        { status: 400 }
      );
    }
    await db.user.update({
      where: { id: user.id },
      data: { emailVerified: true, verifyToken: null, verifyTokenExpires: null },
    });
    logAudit({
      user: user.name,
      role: "solicitante (auto-registro)",
      action: "verificar",
      entity: "usuario",
      entityId: user.id,
      details: `${user.email} confirmó su correo`,
    });
    return NextResponse.json({ ok: true, message: "Correo verificado. Ya puedes iniciar sesión." });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "No se pudo verificar el correo" },
      { status: 500 }
    );
  }
}
