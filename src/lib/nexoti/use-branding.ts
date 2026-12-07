"use client";
// Nexo TI — hook de personalización de marca (branding) para el cliente
// Carga /api/settings al montar (con fallback a defaults) y expone save()
// para que la pestaña de administración persista cambios parciales.
// v4.4.6: también expone la modalidad de acceso del portal (RF-115) — pública
// en el GET porque el portal la necesita antes de iniciar sesión.
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  BRANDING_DEFAULTS, type BrandingSettings,
} from "@/lib/nexoti/branding";
import {
  isPortalAccessMode, PORTAL_ACCESS_DEFAULT, type PortalAccessMode,
} from "@/lib/nexoti/portal-access";

interface SettingsResponse {
  settings: BrandingSettings;
  portal_access_mode?: string;
}

export function useBranding(initial?: BrandingSettings) {
  const [settings, setSettings] = useState<BrandingSettings>(initial ?? BRANDING_DEFAULTS);
  const [loading, setLoading] = useState(!initial);
  const [forbidden, setForbidden] = useState(false);
  const [portalAccessMode, setPortalAccessMode] = useState<PortalAccessMode>(PORTAL_ACCESS_DEFAULT);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/settings");
        if (!res.ok) throw new Error(`Error ${res.status}`);
        const json = (await res.json()) as SettingsResponse;
        if (!cancelled && json.settings) setSettings(json.settings);
        if (!cancelled) setPortalAccessMode(isPortalAccessMode(json.portal_access_mode) ? json.portal_access_mode : PORTAL_ACCESS_DEFAULT);
      } catch {
        // Sin branding persistido o API caída: se queda con los defaults.
        if (!cancelled) setSettings(BRANDING_DEFAULTS);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const save = useCallback(async (partial: Partial<BrandingSettings>): Promise<boolean> => {
    setForbidden(false);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: partial }),
      });
      if (res.status === 403) {
        setForbidden(true);
        toast.error("Requiere sesión de administrador");
        return false;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Error ${res.status}`);
      }
      const json = (await res.json()) as SettingsResponse;
      if (json.settings) setSettings(json.settings);
      toast.success("Personalización guardada");
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo guardar la personalización");
      return false;
    }
  }, []);

  return { settings, loading, save, forbidden, portalAccessMode };
}
