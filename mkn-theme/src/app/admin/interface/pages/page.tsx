"use client";

import { useCallback, useEffect, useState } from "react";
import { EyeOff, FileText, Pencil, Save } from "lucide-react";
import { ADMIN_INPUT, useAdminTenant } from "@/components/AdminPageTabs";
import { MediaUploadButton } from "@/components/admin/MediaUploadButton";
import { useApp } from "@/context/AppContext";
import {
  STOREFRONT_PAGE_IDS,
  STOREFRONT_PAGE_META,
  emptyPages,
  isToggleablePageId,
  normalizeHexColor,
  normalizeLogoGlowMode,
  resolvePageLabel,
  type HeroStyle,
  type LogoGlowMode,
  type StorefrontPageId,
  type StorefrontPagesPublic,
  type ToggleablePageId,
} from "@/lib/mken/pages";
import { useLanguage } from "@/context/LanguageContext";

function Toggle({
  on,
  onChange,
  disabled,
}: {
  on: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onChange}
      disabled={disabled}
      role="switch"
      aria-checked={on}
      className={`relative w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${
        on ? "bg-emerald-500/80" : "bg-slate-700"
      }`}
    >
      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on ? "right-0.5" : "right-5"}`} />
    </button>
  );
}

function linesOf<T extends object>(items: T[], keys: (keyof T)[]): string {
  return items.map((item) => keys.map((key) => String(item[key] ?? "")).join(" | ")).join("\n");
}

function parseLines(text: string, keys: string[]): Array<Record<string, string>> {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split("|").map((part) => part.trim());
      const row: Record<string, string> = {};
      keys.forEach((key, index) => {
        row[key] = parts[index] || "";
      });
      return row;
    });
}

export default function InterfacePagesPage() {
  const { t: _t } = useLanguage();
  const { tenant, query } = useAdminTenant();
  const { showToast } = useApp();
  const [pages, setPages] = useState<StorefrontPagesPublic>(emptyPages());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [error, setError] = useState("");
  const [heroStyle, setHeroStyle] = useState<HeroStyle>("card");
  const [logoGlowMode, setLogoGlowMode] = useState<LogoGlowMode>("auto");
  const [logoGlowColor, setLogoGlowColor] = useState("#ffffff");
  const [heroVideoUrl, setHeroVideoUrl] = useState("");
  const [heroPosterUrl, setHeroPosterUrl] = useState("");
  const [heroVideoMobileUrl, setHeroVideoMobileUrl] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaHref, setCtaHref] = useState("");
  const [featuredIds, setFeaturedIds] = useState("");
  const [statsText, setStatsText] = useState("");
  const [partnersText, setPartnersText] = useState("");
  const [story, setStory] = useState("");
  const [vision, setVision] = useState("");
  const [mission, setMission] = useState("");
  const [valuesText, setValuesText] = useState("");
  const [teamText, setTeamText] = useState("");
  const [credentialsText, setCredentialsText] = useState("");
  const [stepsText, setStepsText] = useState("");
  const [showPrices, setShowPrices] = useState(true);
  const [galleryText, setGalleryText] = useState("");
  const [casesText, setCasesText] = useState("");
  const [testimonialsText, setTestimonialsText] = useState("");
  const [formEnabled, setFormEnabled] = useState(true);
  const [mapEnabled, setMapEnabled] = useState(true);
  const [hoursNote, setHoursNote] = useState("");
  const [labelDrafts, setLabelDrafts] = useState<Record<StorefrontPageId, string>>(emptyPages().labels);

  const hydrate = (data: StorefrontPagesPublic) => {
    setPages(data);
    setHeroStyle(data.home.heroStyle === "fullbleed" ? "fullbleed" : "card");
    setLogoGlowMode(normalizeLogoGlowMode(data.home.logoGlowMode));
    setLogoGlowColor(normalizeHexColor(data.home.logoGlowColor) || "#ffffff");
    setHeroVideoUrl(data.home.heroVideoUrl);
    setHeroPosterUrl(data.home.heroPosterUrl);
    setHeroVideoMobileUrl(data.home.heroVideoMobileUrl);
    setCtaLabel(data.home.ctaLabel);
    setCtaHref(data.home.ctaHref);
    setFeaturedIds(data.home.featuredServiceIds.join("\n"));
    setStatsText(linesOf(data.home.stats, ["value", "label"]));
    setPartnersText(linesOf(data.home.partners, ["name", "image"]));
    setStory(data.about.story);
    setVision(data.about.vision);
    setMission(data.about.mission);
    setValuesText(linesOf(data.about.values, ["title", "text"]));
    setTeamText(linesOf(data.about.team, ["name", "role", "image"]));
    setCredentialsText(linesOf(data.about.credentials, ["title", "text"]));
    setStepsText(linesOf(data.services.processSteps, ["title", "text"]));
    setShowPrices(data.services.showPrices);
    setGalleryText(linesOf(data.work.gallery, ["image", "caption"]));
    setCasesText(linesOf(data.work.cases, ["title", "challenge", "solution", "result"]));
    setTestimonialsText(linesOf(data.work.testimonials, ["name", "text", "rating"]));
    setFormEnabled(data.contact.formEnabled);
    setMapEnabled(data.contact.mapEnabled);
    setHoursNote(data.contact.hoursNote);
    const nextLabels = emptyPages().labels;
    for (const id of STOREFRONT_PAGE_IDS) {
      nextLabels[id] = data.labels?.[id]?.trim() || STOREFRONT_PAGE_META[id].label;
    }
    setLabelDrafts(nextLabels);
  };

  const load = useCallback(async () => {
    if (!tenant) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/pages${query}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.message || "تعذّر تحميل الصفحات");
        return;
      }
      hydrate(data.pages);
    } catch {
      setError(_t("ui.s0948"));
    } finally {
      setLoading(false);
    }
  }, [tenant, query]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  const put = async (payload: unknown, message: string, key: string) => {
    setSaving(key);
    try {
      const res = await fetch(`/api/pages${query}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast(data.message || "تعذّر الحفظ", "error");
        return;
      }
      hydrate(data.pages);
      showToast(message, "success");
    } catch {
      showToast(_t("ui.s0948"), "error");
    } finally {
      setSaving("");
    }
  };

  const togglePage = async (id: ToggleablePageId, next: boolean) => {
    const name = resolvePageLabel({ labels: labelDrafts }, id);
    await put({ enabled: { [id]: next } }, next ? `تم فتح صفحة ${name}` : `تم إغلاق صفحة ${name}`, `toggle-${id}`);
  };

  const labelsPayload = () => {
    const labels = emptyPages().labels;
    for (const id of STOREFRONT_PAGE_IDS) {
      const value = (labelDrafts[id] || "").trim();
      labels[id] = value === STOREFRONT_PAGE_META[id].label ? "" : value;
    }
    return labels;
  };

  return (
    <div className="space-y-6">
      <div className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-5">
        <div className="flex items-center gap-2">
          <FileText className="w-5 h-5 text-amber-400" />
          <div>
            <h1 className="text-lg font-extrabold text-white">{_t("ui.s1507")}</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {_t("ui.s0434")}
            </p>
          </div>
        </div>

        {loading ? (
          <div className="h-32 rounded-2xl bg-slate-950 border border-slate-800 animate-pulse" />
        ) : error ? (
          <p className="text-sm text-rose-300 font-bold">{error}</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put({ labels: labelsPayload() }, _t("ui.s1059"), "labels");
            }}
            className="space-y-3"
          >
            {STOREFRONT_PAGE_IDS.map((id) => {
              const meta = STOREFRONT_PAGE_META[id];
              const on = pages.enabled[id];
              const locked = meta.locked;
              return (
                <div
                  key={id}
                  className="flex items-center justify-between gap-4 p-4 rounded-2xl bg-slate-950 border border-slate-800"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[10px] font-bold text-amber-400/90 mb-1.5">{_t("ui.s0405")}</p>
                    <div className="flex items-center gap-2">
                      <Pencil className="w-4 h-4 text-amber-400 shrink-0" />
                      <input
                        className="w-full flex-1 min-w-0 px-3 py-2 bg-slate-900 border border-amber-500/40 rounded-xl text-sm font-extrabold text-white text-start focus:outline-none focus:border-amber-500"
                        value={labelDrafts[id]}
                        onChange={(e) => setLabelDrafts((prev) => ({ ...prev, [id]: e.target.value }))}
                        placeholder={meta.label}
                        maxLength={40}
                        aria-label={`اسم قائمة ${meta.label}`}
                      />
                      {locked ? <span className="text-[10px] text-slate-500 shrink-0">{_t("ui.s1340")}</span> : null}
                      {!on && !locked ? (
                        <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 shrink-0">
                          <EyeOff className="w-3 h-3" /> {_t("ui.s1904")}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">{meta.description}</p>
                  </div>
                  <Toggle
                    on={on}
                    disabled={locked || saving === `toggle-${id}`}
                    onChange={() => {
                      if (!isToggleablePageId(id)) return;
                      void togglePage(id, !on);
                    }}
                  />
                </div>
              );
            })}
            <button
              type="submit"
              disabled={saving === "labels"}
              className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {_t("ui.s1265")}
            </button>
          </form>
        )}
      </div>

      {!loading && !error ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  home: {
                    heroStyle,
                    logoGlowMode,
                    logoGlowColor:
                      logoGlowMode === "custom"
                        ? logoGlowColor.trim()
                        : normalizeHexColor(logoGlowColor),
                    heroVideoUrl,
                    heroPosterUrl,
                    heroVideoMobileUrl,
                    ctaLabel,
                    ctaHref,
                    featuredServiceIds: featuredIds.split("\n").map((id) => id.trim()).filter(Boolean),
                    stats: parseLines(statsText, ["value", "label"]).map((row) => ({
                      value: row.value,
                      label: row.label,
                    })),
                    partners: parseLines(partnersText, ["name", "image"]).map((row) => ({
                      name: row.name,
                      image: row.image,
                    })),
                  },
                },
                _t("ui.s1075"),
                "home"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1838")}</h2>
            <label className="block text-xs font-bold text-slate-300" htmlFor="home-hero-style">{_t("ui.s2021")}</label>
            <select
              id="home-hero-style"
              className={ADMIN_INPUT}
              value={heroStyle}
              onChange={(e) => setHeroStyle(e.target.value === "fullbleed" ? "fullbleed" : "card")}
            >
              <option value="card">{_t("ui.s0842")}</option>
              <option value="fullbleed">{_t("ui.s1335")}</option>
            </select>
            <div className="space-y-2 rounded-2xl bg-slate-950/70 border border-slate-800 p-4">
              <label className="block text-xs font-bold text-slate-300" htmlFor="home-logo-glow-mode">
                {_t("admin.pages.logoGlowLabel")}
              </label>
              <select
                id="home-logo-glow-mode"
                className={ADMIN_INPUT}
                value={logoGlowMode}
                onChange={(e) => {
                  const next = normalizeLogoGlowMode(e.target.value);
                  setLogoGlowMode(next);
                  if (next === "custom" && !normalizeHexColor(logoGlowColor)) {
                    setLogoGlowColor("#ffffff");
                  }
                }}
              >
                <option value="auto">{_t("admin.pages.logoGlowAuto")}</option>
                <option value="off">{_t("admin.pages.logoGlowOff")}</option>
                <option value="custom">{_t("admin.pages.logoGlowCustom")}</option>
              </select>
              {logoGlowMode === "custom" ? (
                <div className="space-y-1.5 pt-1">
                  <label className="block text-xs font-bold text-slate-300" htmlFor="home-logo-glow-color-text">
                    {_t("admin.pages.logoGlowColorLabel")}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="home-logo-glow-color-picker"
                      type="color"
                      aria-label={_t("admin.pages.logoGlowColorLabel")}
                      className="h-10 w-12 shrink-0 cursor-pointer rounded-xl border border-slate-700 bg-slate-900 p-1"
                      value={normalizeHexColor(logoGlowColor) || "#ffffff"}
                      onChange={(e) => setLogoGlowColor(e.target.value)}
                    />
                    <input
                      id="home-logo-glow-color-text"
                      type="text"
                      dir="ltr"
                      maxLength={7}
                      placeholder="#FFFFFF"
                      className={`${ADMIN_INPUT} flex-1 font-mono`}
                      value={logoGlowColor}
                      onChange={(e) => setLogoGlowColor(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
              <p className="text-[11px] text-slate-400">
                {_t("admin.pages.logoGlowHint")}
              </p>
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1378")}</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${ADMIN_INPUT} flex-1 min-w-[220px]`}
                dir="ltr"
                value={heroVideoUrl}
                onChange={(e) => setHeroVideoUrl(e.target.value)}
                placeholder={_t("ui.s0052")}
              />
              <MediaUploadButton
                tenantSlug={tenant}
                accept="video"
                slot="hero-video"
                disabled={saving === "home"}
                onUploaded={(url) => setHeroVideoUrl(url)}
              />
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1526")}</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${ADMIN_INPUT} flex-1 min-w-[220px]`}
                dir="ltr"
                value={heroPosterUrl}
                onChange={(e) => setHeroPosterUrl(e.target.value)}
                placeholder={_t("ui.s0053")}
              />
              <MediaUploadButton
                tenantSlug={tenant}
                accept="image"
                slot="hero-poster"
                disabled={saving === "home"}
                onUploaded={(url) => setHeroPosterUrl(url)}
              />
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1651")}</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${ADMIN_INPUT} flex-1 min-w-[220px]`}
                dir="ltr"
                value={heroVideoMobileUrl}
                onChange={(e) => setHeroVideoMobileUrl(e.target.value)}
                placeholder={_t("ui.s0051")}
              />
              <MediaUploadButton
                tenantSlug={tenant}
                accept="video"
                slot="hero-video-mobile"
                disabled={saving === "home"}
                onUploaded={(url) => setHeroVideoMobileUrl(url)}
              />
            </div>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s2002")}</label>
            <input className={ADMIN_INPUT} value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder={_t("ui.s0329")} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1369")}</label>
            <input className={ADMIN_INPUT} value={ctaHref} onChange={(e) => setCtaHref(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1897")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={featuredIds} onChange={(e) => setFeaturedIds(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0466")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={statsText} onChange={(e) => setStatsText(e.target.value)} placeholder={_t("ui.s0030")} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0646")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={partnersText} onChange={(e) => setPartnersText(e.target.value)} />
            <button disabled={saving === "home"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1279")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  about: {
                    story,
                    vision,
                    mission,
                    values: parseLines(valuesText, ["title", "text"]).map((row) => ({ title: row.title, text: row.text })),
                    team: parseLines(teamText, ["name", "role", "image"]).map((row) => ({
                      name: row.name,
                      role: row.role,
                      image: row.image,
                    })),
                    credentials: parseLines(credentialsText, ["title", "text"]).map((row) => ({
                      title: row.title,
                      text: row.text,
                    })),
                  },
                },
                _t("ui.s1074"),
                "about"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1839")}</h2>
            <textarea className={ADMIN_INPUT} rows={4} value={story} onChange={(e) => setStory(e.target.value)} placeholder={_t("ui.s1666")} />
            <textarea className={ADMIN_INPUT} rows={3} value={vision} onChange={(e) => setVision(e.target.value)} placeholder={_t("ui.s0602")} />
            <textarea className={ADMIN_INPUT} rows={3} value={mission} onChange={(e) => setMission(e.target.value)} placeholder={_t("ui.s0608")} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0701")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={valuesText} onChange={(e) => setValuesText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0696")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={teamText} onChange={(e) => setTeamText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0494")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={credentialsText} onChange={(e) => setCredentialsText(e.target.value)} />
            <button disabled={saving === "about"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1299")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  services: {
                    showPrices,
                    processSteps: parseLines(stepsText, ["title", "text"]).map((row) => ({
                      title: row.title,
                      text: row.text,
                    })),
                  },
                },
                _t("ui.s1073"),
                "services"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1837")}</h2>
            <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
              {_t("ui.s0260")}
              <Toggle on={showPrices} onChange={() => setShowPrices(!showPrices)} />
            </label>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1333")}</label>
            <textarea className={ADMIN_INPUT} rows={4} value={stepsText} onChange={(e) => setStepsText(e.target.value)} placeholder={_t("ui.s0426")} />
            <p className="text-[11px] text-slate-500">{_t("ui.s0992")}</p>
            <button disabled={saving === "services"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1277")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                {
                  work: {
                    gallery: parseLines(galleryText, ["image", "caption"]).map((row) => ({
                      image: row.image,
                      caption: row.caption,
                    })),
                    cases: parseLines(casesText, ["title", "challenge", "solution", "result"]).map((row) => ({
                      title: row.title,
                      challenge: row.challenge,
                      solution: row.solution,
                      result: row.result,
                    })),
                    testimonials: parseLines(testimonialsText, ["name", "text", "rating"]).map((row) => ({
                      name: row.name,
                      text: row.text,
                      rating: row.rating,
                    })),
                  },
                },
                _t("ui.s1071"),
                "work"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1835")}</h2>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block text-xs font-bold text-slate-300">{_t("ui.s0758")}</label>
              <MediaUploadButton
                tenantSlug={tenant}
                accept="image"
                slot="gallery"
                disabled={saving === "work"}
                onUploaded={(url) =>
                  setGalleryText((prev) =>
                    prev.trim() ? `${prev.trim()}\n${url} | ` : `${url} | `
                  )
                }
              />
            </div>
            <textarea className={ADMIN_INPUT} rows={3} value={galleryText} onChange={(e) => setGalleryText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1351")}</label>
            <textarea className={ADMIN_INPUT} rows={4} value={casesText} onChange={(e) => setCasesText(e.target.value)} />
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s0093")}</label>
            <textarea className={ADMIN_INPUT} rows={3} value={testimonialsText} onChange={(e) => setTestimonialsText(e.target.value)} />
            <button disabled={saving === "work"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1266")}
            </button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void put(
                { contact: { formEnabled, mapEnabled, hoursNote } },
                _t("ui.s1072"),
                "contact"
              );
            }}
            className="p-6 rounded-3xl bg-slate-900/80 border border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-extrabold text-white">{_t("ui.s1836")}</h2>
            <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
              {_t("ui.s2022")}
              <Toggle on={formEnabled} onChange={() => setFormEnabled(!formEnabled)} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm text-slate-200">
              {_t("ui.s1324")}
              <Toggle on={mapEnabled} onChange={() => setMapEnabled(!mapEnabled)} />
            </label>
            <label className="block text-xs font-bold text-slate-300">{_t("ui.s1933")}</label>
            <textarea className={ADMIN_INPUT} rows={2} value={hoursNote} onChange={(e) => setHoursNote(e.target.value)} placeholder={_t("ui.s0625")} />
            <p className="text-[11px] text-slate-500">{_t("ui.s0798")}</p>
            <button disabled={saving === "contact"} className="inline-flex items-center gap-2 px-5 py-3 bg-amber-500 text-slate-950 font-extrabold text-sm rounded-xl disabled:opacity-50">
              <Save className="w-4 h-4" />
              {_t("ui.s1268")}
            </button>
          </form>
        </>
      ) : null}
    </div>
  );
}
