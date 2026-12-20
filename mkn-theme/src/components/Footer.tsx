"use client";

import Link from "next/link";
import { MapPin, Phone, Mail, Sparkles, Heart } from "lucide-react";
import { useOccasion } from "@/context/OccasionContext";
import { useLanguage } from "@/context/LanguageContext";
import NeonSocialRow from "@/components/social/NeonSocialRow";
import { PlatformMark } from "@/components/PlatformMark";

export default function Footer() {
  const { t: _t } = useLanguage();
  const { activeOccasion, occasionDetails, openModal } = useOccasion();
  const { locale, t } = useLanguage();

  return (
    <footer className="bg-[#09090B] border-t border-white/10 pt-16 pb-12 text-zinc-300 text-sm relative overflow-hidden">
      {/* Subtle Frosted Noise Texture */}
      <div className="absolute inset-0 frosted-noise pointer-events-none opacity-40 -z-10" />

      {/* Ambient Emerald Mesh Glow */}
      <div className="ambient-glow-orb-primary -bottom-24 right-1/4 -z-10 opacity-30" />

      {/* Decorative Top Occasion Accent Bar */}
      <div
        className="absolute top-0 inset-x-0 h-1 transition-colors duration-500"
        style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
          {/* Brand Info */}
          <div className="space-y-4">
            <Link href="/" className="flex items-center gap-3">
              <PlatformMark
                className="w-9 h-9"
                fallback={
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-lg text-white shadow-md transition-colors"
                    style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}
                  >
                    {_t("ui.s1792")}
                  </div>
                }
              />
              <span className="font-extrabold text-2xl text-foreground">{t("brand.name")}</span>
            </Link>
            <p className="text-zinc-300 text-sm leading-relaxed">
              {t("brand.platformDesc")}
            </p>
            <div className={`flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-full w-fit border ${occasionDetails.badgeBg}`}>
              <Sparkles className="w-3.5 h-3.5" />
              <span>{occasionDetails.slogan}</span>
            </div>
          </div>

          {/* Quick Links */}
          <div className="space-y-4">
            <h2 className="text-zinc-50 font-bold text-base">{locale === "en" ? "Quick Links" : _t("ui.s1439")}</h2>
            <ul className="space-y-2.5">
              <li>
                <Link href="/" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">
                  {t("nav.home")}
                </Link>
              </li>
              <li>
                <Link href="/#services" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">
                  {t("nav.services")}
                </Link>
              </li>
              <li>
                <button
                  onClick={openModal}
                  className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{locale === "en" ? "Explore Saudi Occasions Pack" : _t("ui.s1352")}</span>
                </button>
              </li>
              <li>
                <Link href="/auth" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">
                  {t("nav.login")} / {t("nav.register")}
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="hover:text-emerald-300 transition-colors">
                  {t("nav.dashboard")}
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="hover:text-emerald-300 transition-colors">
                  {t("nav.pricing")}
                </Link>
              </li>
              <li>
                <Link href="/help" className="hover:text-emerald-300 transition-colors">
                  {t("nav.help")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Services Scope */}
          <div className="space-y-4">
            <h2 className="text-zinc-50 font-bold text-base">{locale === "en" ? "Occasion Services" : _t("ui.s1316")}</h2>
            <ul className="space-y-2.5 text-xs leading-relaxed text-zinc-300">
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}></span>
                {locale === "en" ? "Optimize & verify your Google Maps listing" : _t("ui.s0905")}
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}></span>
                {locale === "en" ? `Seasonal campaigns (${occasionDetails.shortName})` : `حملات العروض الموسمية (${occasionDetails.shortName})`}
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}></span>
                {locale === "en" ? "Review management & higher map visits" : _t("ui.s0203")}
              </li>
              <li className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: activeOccasion === "none" ? "var(--primary-accent)" : occasionDetails.accentColor }}></span>
                {locale === "en" ? "Promo code:" : _t("ui.s1329")} <code className="font-mono text-emerald-400 font-bold ms-1">{occasionDetails.couponCode}</code>
              </li>
            </ul>
          </div>

          {/* Contact Details */}
          <div className="space-y-4">
            <h2 className="text-zinc-50 font-bold text-base">{t("nav.contact")}</h2>
            <div className="space-y-3 text-xs text-zinc-200">
              <div className="flex items-center gap-2.5">
                <MapPin className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden />
                <span>{locale === "en" ? "Kingdom of Saudi Arabia" : _t("ui.s0764")}</span>
              </div>
              <a href="tel:+966543530333" className="flex items-center gap-2.5 hover:text-emerald-300">
                <Phone className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden />
                <span dir="ltr">+966 54 353 0333</span>
              </a>
              <a href="https://wa.me/966543530333" className="flex items-center gap-2.5 hover:text-emerald-300">
                <Phone className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden />
                <span>{t("storefront.cta.whatsapp")} <span dir="ltr">+966 54 353 0333</span></span>
              </a>
              <a href="mailto:info@mken.live" className="flex items-center gap-2.5 hover:text-emerald-300">
                <Mail className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden />
                <span>info@mken.live</span>
              </a>
            </div>
          </div>
        </div>

        {/* Neon Social Media Strip */}
        <div className="py-6 border-t border-line flex flex-col items-center justify-center gap-3">
          <p className="text-xs font-bold text-zinc-200">
            {locale === "en" ? "Follow Makkan on official social channels" : _t("ui.s0878")}
          </p>
          <NeonSocialRow
            socialLinks={{
              x: "https://x.com/mkenalkhayal",
              tiktok: "https://tiktok.com/@mkenalkhayal",
              instagram: "https://instagram.com/mkenalkhayal",
              snapchat: "https://snapchat.com/add/mkenalkhayal",
              whatsapp: "https://wa.me/966543530333",
              youtube: "https://youtube.com/@mkenalkhayal",
            }}
            size="md"
          />
        </div>

        {/* Bottom Bar */}
        <div className="pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-300">
          <p className="flex items-center gap-1">
            <span>© {new Date().getFullYear()} {t("footer.rights")}</span>
            <Heart className="w-3.5 h-3.5 text-rose-500 inline fill-rose-500" />
          </p>
          <div className="flex items-center gap-4 flex-wrap justify-center">
            <a href="https://www.mken.live/privacy" className="hover:text-emerald-300 transition-colors">
              {t("nav.privacy")}
            </a>
            <span>•</span>
            <a href="https://www.mken.live/terms" className="hover:text-emerald-300 transition-colors">
              {t("nav.terms")}
            </a>
            <span>•</span>
            <span>{locale === "en" ? "Active theme:" : _t("ui.s1138")} <strong className="text-emerald-600 dark:text-emerald-400">{occasionDetails.shortName}</strong></span>
            <span>•</span>
            <span>{locale === "en" ? "Saudi Arabia 🇸🇦" : _t("ui.s0639")}</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
