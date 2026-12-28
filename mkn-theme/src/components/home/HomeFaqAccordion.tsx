"use client";

import { useState } from "react";
import Link from "next/link";
import { HelpCircle, Plus, X, ArrowLeft } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import type { TranslationKey } from "@/lib/i18n";

export interface FaqItemSpec {
  id: string;
  questionKey: TranslationKey;
  answerKey: TranslationKey;
}

export const HOME_FAQ_ITEMS: readonly FaqItemSpec[] = [
  { id: "create-account", questionKey: "public.faq.q1", answerKey: "public.faq.a1" },
  { id: "web-page-plan", questionKey: "public.faq.q2", answerKey: "public.faq.a2" },
  { id: "pricing", questionKey: "public.faq.q3", answerKey: "public.faq.a3" },
  { id: "refund-policy", questionKey: "public.faq.q4", answerKey: "public.faq.a4" },
  { id: "email-confirmation", questionKey: "public.faq.q5", answerKey: "public.faq.a5" },
  { id: "forgot-password", questionKey: "public.faq.q6", answerKey: "public.faq.a6" },
] as const;

export function nextFaqOpenId(currentId: string | null, clickedId: string): string | null {
  return currentId === clickedId ? null : clickedId;
}

export function HomeFaqAccordion() {
  const { dir, t } = useLanguage();
  const [openId, setOpenId] = useState<string | null>(HOME_FAQ_ITEMS[0].id);

  const toggleItem = (id: string) => {
    setOpenId((current) => nextFaqOpenId(current, id));
  };

  return (
    <section
      id="faq"
      dir={dir}
      aria-labelledby="home-faq-heading"
      className="relative z-10 py-20 bg-white dark:bg-[#09090B] text-[#09090B] dark:text-white border-b border-slate-200 dark:border-white/10"
    >
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="text-center space-y-4 max-w-2xl mx-auto">
          <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300 px-3.5 py-1.5 rounded-full bg-emerald-100 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30">
            <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
            {t("public.faq.badge")}
          </p>
          <h2
            id="home-faq-heading"
            className="text-3xl sm:text-4xl font-extrabold text-[#09090B] dark:text-white leading-[1.35]"
          >
            {t("public.faq.heading")}
          </h2>
          <p className="text-slate-600 dark:text-zinc-300 text-sm leading-relaxed">
            {t("public.faq.subheading")}
          </p>
        </div>

        <div className="space-y-3" data-testid="home-faq-accordion">
          {HOME_FAQ_ITEMS.map((item) => {
            const isOpen = openId === item.id;
            const triggerId = `faq-trigger-${item.id}`;
            const panelId = `faq-panel-${item.id}`;

            return (
              <div
                key={item.id}
                data-faq-item={item.id}
                data-state={isOpen ? "open" : "closed"}
                className={`rounded-2xl border transition-colors duration-200 motion-reduce:transition-none ${
                  isOpen
                    ? "border-emerald-500/50 bg-emerald-50/40 dark:bg-white/[0.06] shadow-sm dark:shadow-lg dark:shadow-black/30"
                    : "border-slate-200 dark:border-white/10 bg-slate-50/60 dark:bg-white/[0.03] hover:border-slate-300 dark:hover:border-white/20"
                }`}
              >
                <h3 className="m-0">
                  <button
                    id={triggerId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => toggleItem(item.id)}
                    className="w-full flex items-center justify-between gap-4 px-5 py-4 sm:px-6 sm:py-5 text-start cursor-pointer rounded-2xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#09090B]"
                  >
                    <span className="text-sm sm:text-base font-extrabold text-[#09090B] dark:text-zinc-50 leading-snug">
                      {t(item.questionKey)}
                    </span>
                    <span
                      data-faq-icon={isOpen ? "close" : "plus"}
                      aria-hidden="true"
                      className={`inline-flex items-center justify-center w-8 h-8 shrink-0 rounded-full border transition-all duration-200 motion-reduce:transition-none ${
                        isOpen
                          ? "bg-emerald-600 border-emerald-600 text-white"
                          : "bg-white dark:bg-white/[0.06] border-slate-200 dark:border-white/15 text-slate-700 dark:text-zinc-300"
                      }`}
                    >
                      {isOpen ? (
                        <X className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Plus className="w-4 h-4" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                </h3>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  hidden={!isOpen}
                  className="px-5 pb-5 sm:px-6 sm:pb-6 pt-0"
                >
                  <p className="text-sm text-slate-700 dark:text-zinc-300 leading-relaxed border-t border-slate-200/80 dark:border-white/10 pt-4">
                    {t(item.answerKey)}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="text-center pt-2">
          <Link
            href="/help"
            className="inline-flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 underline underline-offset-4 transition-colors"
          >
            <span>{t("public.faq.moreHelp")}</span>
            <ArrowLeft className="w-4 h-4 ltr:rotate-180" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
