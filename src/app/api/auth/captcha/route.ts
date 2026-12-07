// Nexo TI — Captcha del auto-registro · GET /api/auth/captcha (v4.4.2, RF-100)
// Emite un reto aritmético firmado (HMAC) de un solo uso. Rate-limit por IP.
// Público por diseño (se pide ANTES de registrarse) pero limitado: 30/10 min.
import { NextResponse } from "next/server";
import { issueCaptcha, rateAllow, rateRetryMinutes, clientIpFromReq } from "@/lib/nexoti/register-guard";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ip = clientIpFromReq(req);
  if (!rateAllow(ip, "captcha")) {
    return NextResponse.json(
      { error: `Demasiadas verificaciones solicitadas. Inténtalo de nuevo en ${rateRetryMinutes(ip, "captcha")} min.` },
      { status: 429 }
    );
  }
  const challenge = issueCaptcha();
  return NextResponse.json(challenge, {
    headers: { "Cache-Control": "no-store" },
  });
}
