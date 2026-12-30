"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "@/context/AdminContext";
import { useAdminTenant } from "@/components/AdminPageTabs";
import { LivePreviewEditor } from "@/components/preview/LivePreviewEditor";
import {
  normalizeTenantTheme,
  resolveTenantTheme,
  type TenantThemeConfig,
} from "@/lib/mken/theme";

export default function InterfaceTitlesPage() {
  const { tenant, query } = useAdminTenant();
  const { clients, updateClient } = useAdmin();
  const client = clients.find((c) => c.slug === tenant);
  const [savedTheme, setSavedTheme] = useState<TenantThemeConfig | undefined>(undefined);
  const [themeLoadedFor, setThemeLoadedFor] = useState<string>("");

  useEffect(() => {
    if (!tenant) {
      setSavedTheme(undefined);
      setThemeLoadedFor("");
      return;
    }
    let cancelled = false;
    fetch(`/api/settings${query}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (data?.success && data.settings?.theme) {
          setSavedTheme(normalizeTenantTheme(data.settings.theme));
        } else {
          setSavedTheme(undefined);
        }
        setThemeLoadedFor(tenant);
      })
      .catch(() => {
        if (!cancelled) {
          setSavedTheme(undefined);
          setThemeLoadedFor(tenant);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tenant, query]);

  const resolvedSaved = resolveTenantTheme({
    theme: savedTheme,
    customThemes: client?.customThemes,
    forceId: client?.theme,
  });

  const initialAccentColor = resolvedSaved.hasBrandColors
    ? resolvedSaved.primaryColor
    : "#f59e0b";
  const initialSecondaryColor = resolvedSaved.hasBrandColors
    ? resolvedSaved.secondaryColor
    : "#10b981";

  const handleSaveToServer = async (data: {
    name: string;
    tagline: string;
    subtitle: string;
    accentColor: string;
    secondaryColor: string;
  }) => {
    if (!tenant) return { success: false, message: "لم يتم تحديد المنشأة" };

    const clientRes = await updateClient(tenant, {
      name: data.name,
      tagline: data.tagline,
      subtitle: data.subtitle,
    });
    if (!clientRes.success) return clientRes;

    try {
      const settingsRes = await fetch(`/api/settings${query}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: {
            primaryColor: data.accentColor,
            secondaryColor: data.secondaryColor,
          },
        }),
      });
      const settingsJson = await settingsRes.json();
      if (!settingsRes.ok || !settingsJson?.success) {
        return {
          success: false,
          message: settingsJson?.message || "تعذّر حفظ ألوان العلامة التجارية",
        };
      }
      if (settingsJson.settings?.theme) {
        setSavedTheme(normalizeTenantTheme(settingsJson.settings.theme));
      }
      return { success: true };
    } catch {
      return { success: false, message: "تعذّر الاتصال بالخادم لحفظ الألوان" };
    }
  };

  return (
    <div className="space-y-4">
      <LivePreviewEditor
        key={`${tenant || "demo"}-${themeLoadedFor === tenant ? "t1" : "t0"}-${client ? "c1" : "c0"}`}
        tenantSlug={tenant || "demo"}
        initialName={client?.name || ""}
        initialTagline={client?.tagline || ""}
        initialSubtitle={client?.subtitle || ""}
        initialAccentColor={initialAccentColor}
        initialSecondaryColor={initialSecondaryColor}
        onSaveToServer={handleSaveToServer}
      />
    </div>
  );
}
