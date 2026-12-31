"use client";

import { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import {
  Award,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Mail,
  MapPin,
  Phone,
  Quote,
  Star,
  Users,
} from "lucide-react";
import { defaultProcessSteps, resolvePageLabel, type ToggleablePageId } from "@/lib/mken/pages";
import {
  StorefrontSocialLinks,
  useOptionalStorefront,
  useStorefront,
  type StorefrontServiceOption,
} from "@/components/storefront/StorefrontFrame";
import { getContrastTextColor, readableAccentOnSurface } from "@/lib/mken/theme";
import { WhatsappCta } from "@/components/social/NeonSocialIcons";
import {
  buildContactWhatsappText,
  buildWhatsappClickUrl,
  openWhatsappClick,
} from "@/lib/mken/wa-click";
import { useLanguage } from "@/context/LanguageContext";
import {
  getTenantTranslationEntry,
  resolveAboutTranslations,
  resolveEmailTypeLabel,
  resolveGalleryCaption,
  resolveMerchantText,
} from "@/lib/i18n/tenant-content";
import {
  formatWorkingHoursRows,
  hasAnyConfiguredHours,
  isLodgingTenant,
} from "@/lib/mken/booking-slots";

function SectionTitle({ title, intro }: { title: string; intro?: string }) {
  return (
    <div className="text-center space-y-3 max-w-2xl mx-auto">
      <h2 className="text-2xl sm:text-4xl font-extrabold text-foreground">{title}</h2>
      {intro ? <p className="text-sm text-muted leading-relaxed">{intro}</p> : null}
    </div>
  );
}

function ServiceCard({
  srv,
  accentColor,
  showPrice,
  detailsHref,
  bookLabel,
  showBookButton = true,
  onBook,
}: {
  srv: StorefrontServiceOption;
  accentColor: string;
  showPrice: boolean;
  detailsHref?: string;
  bookLabel?: string;
  showBookButton?: boolean;
  onBook?: () => void;
}) {
  const { t: _t } = useLanguage();
  const storefront =
    typeof useOptionalStorefront === "function" ? useOptionalStorefront() : null;
  const theme = storefront?.theme;
  const hasBrandColors = Boolean(theme?.hasBrandColors);
  const isDarkSurface = Boolean(theme?.isDark || theme?.hasCustomSurface);
  const [imgFailed, setImgFailed] = useState(false);
  const dynamicAccent = accentColor || "#10B981";
  const ctaFg = hasBrandColors && theme ? theme.primaryFg : "#ffffff";
  const readableAccent = theme
    ? readableAccentOnSurface(theme.accentColor, theme.surfaceColor)
    : dynamicAccent;
  return (
    <div
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
        e.currentTarget.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
      }}
      className="h-full bg-white/90 dark:bg-[#141417]/85 backdrop-blur-2xl border-t border-emerald-400/35 border-x border-b border-slate-200/80 dark:border-white/10 hover:border-emerald-500/50 hover:shadow-2xl hover:shadow-emerald-500/15 rounded-3xl overflow-hidden transition-all duration-300 flex flex-col justify-between group shadow-xl shadow-slate-900/[0.03] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.95)] dark:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.15)] spotlight-card"
      style={{
        ...(isDarkSurface
          ? { backgroundColor: "var(--tenant-surface)", borderColor: "var(--tenant-border)" }
          : {}),
        borderTopColor: `${dynamicAccent}55`,
        "--spotlight-color": `${dynamicAccent}18`,
      } as React.CSSProperties}
    >
      <div className="relative z-10">
        <div className="relative h-48 overflow-hidden bg-slate-100 dark:bg-zinc-900">
          {srv.image && !imgFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={srv.image}
              alt={srv.name}
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
          ) : (
            <div className="w-full h-full bg-slate-100 dark:bg-zinc-800/80 flex items-center justify-center text-slate-400">
              <Star className="w-8 h-8 opacity-40" />
            </div>
          )}
          <div
            className="absolute top-3 right-3 bg-white/80 dark:bg-[#09090B]/80 backdrop-blur-xl px-3 py-1 rounded-full text-xs font-bold text-slate-800 dark:text-zinc-200 border border-white/20 shadow-xs"
            style={
              hasBrandColors
                ? {
                    backgroundColor: "var(--tenant-secondary)",
                    color: "var(--tenant-secondary-fg)",
                    borderColor: "transparent",
                  }
                : undefined
            }
          >
            {srv.badge}
          </div>
        </div>
        <div className="p-6 space-y-3 text-start">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-extrabold text-slate-900 dark:text-white leading-snug group-hover:text-[#059669] dark:group-hover:text-emerald-400 transition-colors">{srv.name}</h3>
            {showPrice ? (
              <span
                className="text-sm font-black text-emerald-700 dark:text-emerald-400 shrink-0 font-display"
                style={hasBrandColors ? { color: readableAccent } : undefined}
              >
                {srv.price}
              </span>
            ) : null}
          </div>
          {srv.description ? <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">{srv.description}</p> : null}
          <ul className="space-y-2 text-xs text-slate-600 dark:text-zinc-400">
            {srv.features.slice(0, 5).map((feat) => (
              <li key={feat} className="flex items-center gap-2">
                <CheckCircle2
                  className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                  style={hasBrandColors ? { color: readableAccent } : undefined}
                />
                <span>{feat}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {((showBookButton && Boolean(onBook)) || detailsHref) ? (
        <div className="p-6 pt-0 flex flex-col gap-2 relative z-10">
          {showBookButton && onBook ? (
            <button
              type="button"
              onClick={onBook}
              className="w-full py-3 font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow-lg ring-1 ring-white/20 hover:scale-[1.01] active:scale-95 transition-all cursor-pointer"
              style={{ backgroundColor: hasBrandColors ? "var(--tenant-primary)" : dynamicAccent, color: ctaFg }}
            >
              <CalendarCheck className="w-4 h-4" />
              {bookLabel || _t("ui.s0335")}
            </button>
          ) : null}
          {detailsHref ? (
            <Link href={detailsHref as Route} className="w-full py-2 text-center text-xs font-bold text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-white transition-colors">
              {_t("ui.s0534")}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function AboutBody() {
  const { locale, t: _t } = useLanguage();
  const { storeInfo, pages, accentColor, theme, tenantTranslations } = useStorefront();
  const readableAccent = theme?.hasBrandColors
    ? readableAccentOnSurface(theme.accentColor, theme.surfaceColor)
    : undefined;
  const readablePrimaryOnBg = theme
    ? readableAccentOnSurface(accentColor, theme.backgroundColor)
    : accentColor;
  const enEntry = getTenantTranslationEntry(tenantTranslations, locale);
  const about = resolveAboutTranslations(pages.about, locale, tenantTranslations);
  const story =
    about.story ||
    storeInfo.subtitle ||
    (locale !== "ar" ? enEntry?.description || "" : "") ||
    storeInfo.tagline;
  const pageTitle = locale === "en" ? _t("storefront.nav.about") : resolvePageLabel(pages, "about");
  return (
    <div className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14 text-start">
      <SectionTitle title={`${pageTitle} — ${storeInfo.name}`} intro={story} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {about.vision ? (
          <div className="p-6 rounded-3xl bg-surface/80 border border-line space-y-2">
            <h3 className="text-lg font-extrabold text-foreground">{_t("ui.s0602")}</h3>
            <p className="text-sm text-muted leading-relaxed">{about.vision}</p>
          </div>
        ) : null}
        {about.mission ? (
          <div className="p-6 rounded-3xl bg-surface/80 border border-line space-y-2">
            <h3 className="text-lg font-extrabold text-foreground">{_t("ui.s0608")}</h3>
            <p className="text-sm text-muted leading-relaxed">{about.mission}</p>
          </div>
        ) : null}
      </div>
      {about.values.length > 0 ? (
        <div className="space-y-6">
          <h3 className="text-xl font-extrabold text-foreground">{_t("ui.s1677")}</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {about.values.map((item, idx) => (
              <div key={`${item.title}-${idx}`} className="p-5 rounded-2xl border border-line bg-surface/70">
                <p
                  className="text-sm font-extrabold text-amber-600 dark:text-amber-300"
                  style={readableAccent ? { color: readableAccent } : undefined}
                >
                  {item.title}
                </p>
                {item.text ? <p className="text-xs text-muted mt-2 leading-relaxed">{item.text}</p> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {pages.about.team.length > 0 ? (
        <div className="space-y-6">
          <h3 className="text-xl font-extrabold text-foreground flex items-center gap-2">
            <Users className="w-5 h-5" style={{ color: readablePrimaryOnBg }} />
            {_t("ui.s1636")}
          </h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {pages.about.team.map((person) => (
              <div key={person.name} className="p-4 rounded-2xl border border-line bg-surface/70 text-center">
                {person.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={person.image} alt={person.name} loading="lazy" decoding="async" className="w-20 h-20 object-cover rounded-full mx-auto mb-3" />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-surface-2 mx-auto mb-3" />
                )}
                <p className="text-sm font-bold text-foreground">{person.name}</p>
                <p className="text-[11px] text-muted">{person.role}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {pages.about.credentials.length > 0 ? (
        <div className="space-y-6">
          <h3 className="text-xl font-extrabold text-foreground flex items-center gap-2">
            <Award
              className="w-5 h-5 text-amber-400"
              style={readableAccent ? { color: readableAccent } : undefined}
            />
            {_t("ui.s0493")}
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pages.about.credentials.map((item) => (
              <div key={item.title} className="p-5 rounded-2xl border border-line bg-surface/70">
                <p className="text-sm font-extrabold text-foreground">{item.title}</p>
                {item.text ? <p className="text-xs text-muted mt-2">{item.text}</p> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function groupedServices(
  services: StorefrontServiceOption[],
  otherCategoryLabel: string
): { category: string; items: StorefrontServiceOption[] }[] {
  const groups: { category: string; items: StorefrontServiceOption[] }[] = [];
  const index = new Map<string, number>();
  for (const srv of services) {
    const category = srv.category?.trim() || otherCategoryLabel;
    const existing = index.get(category);
    if (existing === undefined) {
      index.set(category, groups.length);
      groups.push({ category, items: [srv] });
    } else {
      groups[existing].items.push(srv);
    }
  }
  return groups;
}

function ServicesBody() {
  const { locale, t: _t } = useLanguage();
  const { slug, pages, appearance, currentServices, accentColor, theme, openBooking, servicesNavLabel, bookingEnabled } = useStorefront();
  const readableAccent = theme?.hasBrandColors
    ? readableAccentOnSurface(theme.accentColor, theme.surfaceColor)
    : undefined;
  const readablePrimaryOnBg = theme
    ? readableAccentOnSurface(accentColor, theme.backgroundColor)
    : accentColor;
  const rawHeading = appearance?.interfaceCopy?.servicesHeading?.trim() || "";
  const heading =
    rawHeading && !(locale === "en" && rawHeading === "الخدمات المتوفرة")
      ? rawHeading
      : locale === "en"
        ? servicesNavLabel
        : resolvePageLabel(pages, "services", servicesNavLabel);
  const intro = appearance?.interfaceCopy?.servicesIntro || _t("storefront.services.introPage");
  const steps = pages.services.processSteps.length
    ? pages.services.processSteps
    : locale === "en"
      ? [
          { title: _t("storefront.steps.1.title"), text: _t("storefront.steps.1.text") },
          { title: _t("storefront.steps.2.title"), text: _t("storefront.steps.2.text") },
          { title: _t("storefront.steps.3.title"), text: _t("storefront.steps.3.text") },
        ]
      : defaultProcessSteps();
  const otherCategoryLabel = _t("storefront.services.otherCategory");
  const groups = groupedServices(currentServices, otherCategoryLabel);
  const useGroups =
    groups.length > 1 || Boolean(groups[0] && groups[0].category !== otherCategoryLabel);
  return (
    <div className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
      <SectionTitle title={heading} intro={intro} />
      {useGroups
        ? groups.map((group) => (
            <section key={group.category} className="space-y-6">
              <h3 className="text-xl font-extrabold text-foreground text-start">{group.category}</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {group.items.map((srv) => (
                  <ServiceCard
                    key={srv.id}
                    srv={srv}
                    accentColor={accentColor}
                    showPrice={pages.services.showPrices}
                    detailsHref={`/subscriber/${slug}/services/${srv.id}`}
                    showBookButton={bookingEnabled}
                    onBook={bookingEnabled ? () => openBooking(srv) : undefined}
                  />
                ))}
              </div>
            </section>
          ))
        : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              {currentServices.map((srv) => (
                <ServiceCard
                  key={srv.id}
                  srv={srv}
                  accentColor={accentColor}
                  showPrice={pages.services.showPrices}
                  detailsHref={`/subscriber/${slug}/services/${srv.id}`}
                  showBookButton={bookingEnabled}
                  onBook={bookingEnabled ? () => openBooking(srv) : undefined}
                />
              ))}
            </div>
          )}
      <div className="space-y-6">
        <h3 className="text-xl font-extrabold text-foreground text-center">{_t("ui.s0094")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {steps.map((step, index) => (
            <div key={`${step.title}-${index}`} className="p-6 rounded-3xl border border-line bg-surface/80 text-start">
              <span
                className="text-amber-500 dark:text-amber-400 font-black text-lg"
                style={readableAccent ? { color: readableAccent } : undefined}
              >
                {index + 1}
              </span>
              <h4 className="text-sm font-extrabold text-foreground mt-2">{step.title}</h4>
              <p className="text-xs text-muted mt-2 leading-relaxed">{step.text}</p>
            </div>
          ))}
        </div>
      </div>
      {appearance?.interfaceCopy?.servicesFooter ? (
        <p className="text-center text-sm text-muted max-w-2xl mx-auto">{appearance.interfaceCopy.servicesFooter}</p>
      ) : null}
    </div>
  );
}

function WorkBody() {
  const { locale, t: _t } = useLanguage();
  const { pages, storeInfo, isHotel, tenantTranslations } = useStorefront();
  const empty = !pages.work.gallery.length && !pages.work.cases.length && !pages.work.testimonials.length;
  return (
    <div className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
      <SectionTitle
        title={locale === "en" ? _t("storefront.nav.work") : resolvePageLabel(pages, "work")}
        intro={
          isHotel
            ? _t("ui.s1519")
            : _t("ui.s2020")
        }
      />
      {empty ? (
        <p className="text-center text-sm text-muted">{_t("ui.s1479")}</p>
      ) : null}
      {pages.work.gallery.length > 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {pages.work.gallery.map((item, idx) => {
            const caption = resolveGalleryCaption(item.caption, idx, locale, tenantTranslations);
            return (
              <figure key={`${item.image}-${idx}`} className="rounded-2xl overflow-hidden border border-line bg-surface">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={item.image} alt={caption || storeInfo.name} loading="lazy" decoding="async" className="w-full h-44 object-cover" />
                {caption ? <figcaption className="p-3 text-xs text-muted">{caption}</figcaption> : null}
              </figure>
            );
          })}
        </div>
      ) : null}
      {pages.work.cases.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pages.work.cases.map((item) => (
            <article key={item.title} className="p-6 rounded-3xl border border-line bg-surface/80 text-start space-y-2">
              <h3 className="text-lg font-extrabold text-foreground">{item.title}</h3>
              {item.challenge ? <p className="text-xs text-muted"><strong className="text-foreground">{_t("ui.s0523")} </strong>{item.challenge}</p> : null}
              {item.solution ? <p className="text-xs text-muted"><strong className="text-foreground">{_t("ui.s0577")} </strong>{item.solution}</p> : null}
              {item.result ? <p className="text-xs text-emerald-700 dark:text-emerald-300"><strong>{_t("ui.s0785")} </strong>{item.result}</p> : null}
            </article>
          ))}
        </div>
      ) : null}
      {pages.work.testimonials.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {pages.work.testimonials.map((item) => (
            <blockquote key={`${item.name}-${item.text.slice(0, 12)}`} className="p-6 rounded-3xl border border-line bg-surface/80 text-start">
              <Quote className="w-5 h-5 text-amber-500 dark:text-amber-400 mb-2" />
              <p className="text-sm text-foreground leading-relaxed">{item.text}</p>
              <footer className="mt-3 text-xs text-muted flex items-center gap-2">
                <span>{item.name}</span>
                {item.rating ? (
                  <span className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                    <Star className="w-3 h-3 fill-amber-400" />
                    {item.rating}
                  </span>
                ) : null}
              </footer>
            </blockquote>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ContactBody() {
  const { locale, t: _t } = useLanguage();
  const {
    storeInfo,
    pages,
    contactExtras,
    accentColor,
    theme,
    whatsappHref,
    tenantTranslations,
    isHotel,
    storeClient,
    kind,
  } = useStorefront();
  const hasBrandColors = Boolean(theme?.hasBrandColors);
  const contactCtaBg = hasBrandColors ? "var(--tenant-primary)" : accentColor;
  const contactCtaFg = hasBrandColors && theme ? theme.primaryFg : getContrastTextColor(accentColor);
  const readableAccent =
    hasBrandColors && theme
      ? readableAccentOnSurface(theme.accentColor, theme.surfaceColor)
      : undefined;
  const mapLinkAccent =
    hasBrandColors && theme
      ? readableAccentOnSurface(theme.accentColor, theme.backgroundColor)
      : undefined;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");

  const isLodging =
    typeof contactExtras.isLodging === "boolean"
      ? contactExtras.isLodging
      : isHotel ||
        isLodgingTenant({
          tenantType: storeClient?.type,
          storefrontKind: kind,
        });
  const enEntry = getTenantTranslationEntry(tenantTranslations, locale);
  const resolvedHoursNote = resolveMerchantText(pages.contact.hoursNote, locale, enEntry?.hoursNote);
  const workingHoursRows =
    !resolvedHoursNote && hasAnyConfiguredHours(contactExtras.workingHours)
      ? formatWorkingHoursRows(contactExtras.workingHours, locale)
      : [];

  const hours =
    resolvedHoursNote ||
    (workingHoursRows.length === 0 && contactExtras.hoursStart && contactExtras.hoursEnd
      ? _t("storefront.contact.hoursRange", { start: contactExtras.hoursStart, end: contactExtras.hoursEnd })
      : "");
  const hoursHeadingLabel = isLodging ? _t("storefront.contact.checkInTime") : _t("ui.s1447");
  const hoursInlineLabel = isLodging ? `${_t("storefront.contact.checkInTime")}:` : _t("ui.s1447");

  const whatsappEnabled = contactExtras.whatsappEnabled !== false;
  const effectiveWhatsappHref = whatsappEnabled ? whatsappHref : "";

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!whatsappEnabled) return;
    const href = buildWhatsappClickUrl(
      storeInfo.whatsapp,
      buildContactWhatsappText({
        businessName: storeInfo.name,
        name,
        phone,
        email,
        message,
      })
    );
    if (!href) return;
    openWhatsappClick(href);
  };

  const showLocation = contactExtras.showLocation !== false;
  const map = pages.contact.mapEnabled && showLocation ? contactExtras.map : null;

  return (
    <div className="py-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12 text-start">
      <SectionTitle
        title={locale === "en" ? _t("storefront.nav.contactUs") : resolvePageLabel(pages, "contact")}
        intro={
          whatsappEnabled
            ? _t("storefront.contact.intro")
            : _t("storefront.contact.introNoWhatsapp")
        }
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {pages.contact.formEnabled && whatsappEnabled ? (
          <form onSubmit={send} className="p-6 rounded-3xl bg-surface/80 border border-line space-y-4">
            <h3 className="text-lg font-extrabold text-foreground">{_t("ui.s2022")}</h3>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder={_t("ui.s0480")} className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted" />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={_t("ui.s0507")} className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted" />
            <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={_t("ui.s1415")} className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted" />
            <textarea required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={_t("ui.s0608")} className="w-full px-4 py-3 bg-background border border-line rounded-xl text-sm text-foreground placeholder:text-muted" />
            <button
              type="submit"
              className="w-full py-3 font-extrabold rounded-xl cursor-pointer"
              style={{ backgroundColor: contactCtaBg, color: contactCtaFg }}
            >
              {_t("ui.s0226")}
            </button>
          </form>
        ) : (
          <div className="p-6 rounded-3xl bg-surface/80 border border-line text-sm text-muted">
            {whatsappEnabled ? _t("ui.s0794") : _t("storefront.contact.directOnly")}
          </div>
        )}
        <div className="space-y-4">
          <div className="p-6 rounded-3xl bg-surface/80 border border-line space-y-3 text-sm text-muted">
            {showLocation && storeInfo.location ? (
              <p className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-amber-400" style={readableAccent ? { color: readableAccent } : undefined} />
                {storeInfo.location}
              </p>
            ) : null}
            {storeInfo.phone ? (
              <p className="flex items-center gap-2">
                <Phone className="w-4 h-4 text-emerald-400" style={readableAccent ? { color: readableAccent } : undefined} />
                <span dir="ltr">{storeInfo.phone}</span>
              </p>
            ) : null}
            {effectiveWhatsappHref ? (
              <WhatsappCta href={effectiveWhatsappHref} size="md" label={_t("ui.s1831")} />
            ) : null}
            {contactExtras.emails.map((row) => (
              <p key={row.id} className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-sky-400" />
                <a href={`mailto:${row.value}`}>
                  {resolveEmailTypeLabel(row.id || row.name, locale, row.name)}: {row.value}
                </a>
              </p>
            ))}
            {hours ? (
              <p className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                {hoursInlineLabel} {hours}
              </p>
            ) : workingHoursRows.length > 0 ? (
              <div className="space-y-2 pt-1">
                <p className="flex items-center gap-2 text-foreground font-bold text-xs">
                  <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{hoursHeadingLabel}</span>
                </p>
                <div className="space-y-1.5 ps-6 text-xs">
                  {workingHoursRows.map((row) => (
                    <div key={row.daysLabel} className="flex items-center justify-between gap-3">
                      <span>{row.daysLabel}</span>
                      <span className={row.closed ? "font-bold text-rose-600 dark:text-rose-400" : "font-semibold text-foreground"}>
                        {row.hoursLabel}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {contactExtras.social.some((row) => row.id !== "whatsapp" && row.url) ? (
              <div className="pt-2 space-y-2">
                <p className="text-xs font-bold text-foreground">{_t("ui.s0879")}</p>
                <StorefrontSocialLinks items={contactExtras.social} size="md" />
              </div>
            ) : null}
          </div>
          {map ? (
            <div className="space-y-2">
              <iframe
                title={_t("ui.s1963")}
                className="w-full h-64 rounded-3xl border border-line"
                src={`https://maps.google.com/maps?q=${map.lat},${map.lng}&z=16&output=embed`}
                loading="lazy"
              />
              {map.mapsUrl ? (
                <a
                  href={map.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-2 text-sm font-bold text-amber-800 dark:text-amber-300 hover:opacity-80"
                  style={mapLinkAccent ? { color: mapLinkAccent } : undefined}
                >
                  <MapPin className="w-4 h-4" />
                  {_t("ui.s0438")}
                </a>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function StorefrontSitePage({ page }: { page: ToggleablePageId }) {
  if (page === "about") return <AboutBody />;
  if (page === "services") return <ServicesBody />;
  if (page === "work") return <WorkBody />;
  return <ContactBody />;
}

export { ServiceCard };
