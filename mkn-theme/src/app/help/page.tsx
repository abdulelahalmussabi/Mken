import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { marketingPageMeta } from "@/lib/mken/seo";
import { SAVER_PRICE_DISPLAY_AR, SAVER_PRICE_DISPLAY_EN } from "@/lib/mken/plans";
import { getServerI18n } from "@/lib/i18n/server";

type HelpPageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

export async function generateMetadata({ searchParams }: HelpPageProps): Promise<Metadata> {
  const sp = searchParams ? await searchParams : undefined;
  const queryLocale = typeof sp?.lang === "string" ? sp.lang : Array.isArray(sp?.lang) ? sp.lang[0] : undefined;
  const { locale } = await getServerI18n({ queryLocale });
  return marketingPageMeta(
    "/help",
    locale === "en" ? "Help Center" : "المساعدة",
    locale === "en"
      ? "How to create a merchant account, choose a plan, confirm your email, reset your password, and contact Mken."
      : "كيفية إنشاء حساب تاجر، اختيار الباقة المناسبة، تأكيد البريد، استعادة كلمة المرور، والتواصل مع مكّن عبر الهاتف وواتساب وinfo@mken.live.",
    locale
  );
}

const QUESTIONS_AR = [
  {
    q: "كيف أنشئ حساب تاجر؟",
    a: "من صفحة إنشاء الحساب تدخل الاسم الكامل، اسم النشاط، البريد، كلمة المرور، ورقم الجوال. بعد نجاح التسجيل تنتقل لتسجيل الدخول إذا أصبحت الجلسة جاهزة.",
  },
  {
    q: "ما هي باقة «صفحة ويب» وماذا تشمل؟",
    a: `باقة «صفحة ويب» بسعر ${SAVER_PRICE_DISPLAY_AR}، وهي صفحة تعريفية دون أي خدمات إضافية على نطاق فرعي mken.live (اسم النشاط، الشعار، الغلاف، النبذة، معرض الصور، قائمة خدمات/منتجات للعرض فقط، ساعات العمل، رابط خرائط Google، وأزرار تواصل كروابط مباشرة). لا تشمل الحجز الإلكتروني أو الطابور أو الفواتير أو المتجر أو أتمتة واتساب، ويمكنك الترقية في أي وقت مع الاحتفاظ بكامل محتوى صفحتك.`,
  },
  {
    q: "ما هي سياسة الاسترداد؟",
    a: "استرداد كامل خلال 7 أيام من الاشتراك الأول في حال عدم الاستخدام، باستثناء الدومين الخاص المُفعّل أو الطلبات المخصصة.",
  },
  {
    q: "كيف أؤكد البريد الإلكتروني؟",
    a: "إذا كان التأكيد مطلوباً، تصلك رسالة فيها رابط. افتح الرابط ثم ارجع لتسجيل الدخول. محاولة الدخول قبل التأكيد تطلب فتح رسالة التأكيد أولاً.",
  },
  {
    q: "نسيت كلمة المرور؟",
    a: "من صفحة استعادة كلمة المرور أدخل البريد. إذا كان مسجلاً تصلك رسالة فيها رابط التعيين. الصفحة تعرض رسالة محايدة تطلب مراجعة الوارد والبريد غير الهام.",
  },
  {
    q: "أين أجد الأسعار؟",
    a: `صفحة الأسعار تعرض باقات اشتراك منصة مكّن: باقة «صفحة ويب» (صفحة تعريفية دون أي خدمات إضافية — ${SAVER_PRICE_DISPLAY_AR})، وبرو، وألترا، وألتيميت بالريال السعودي مع إضافة الدومين الخاص.`,
  },
];

const QUESTIONS_EN = [
  {
    q: "How do I create a merchant account?",
    a: "On the registration page, enter your full name, business name, business type, email, password, and mobile number. Once registered, you can sign in to your dashboard.",
  },
  {
    q: "What does the Web Page plan include?",
    a: `The Web Page plan is ${SAVER_PRICE_DISPLAY_EN}, and provides a public profile page with no additional services on a mken.live subdomain (business name, logo, cover media, about text, photo gallery, display-only services/products list with optional prices, working hours, Google Maps link, and plain contact links). It does not include booking, queue, invoicing, online orders/POS, or WhatsApp automation. You can upgrade anytime while keeping all your page content.`,
  },
  {
    q: "What is the refund policy?",
    a: "Full refund within 7 days of first subscription if unused, except activated custom domain or custom request.",
  },
  {
    q: "How do I confirm my email address?",
    a: "If confirmation is required, check your inbox for the verification link, open it, and then sign in.",
  },
  {
    q: "Forgot your password?",
    a: "Enter your email on the forgot-password page. If registered, you will receive a reset link in your inbox or spam folder.",
  },
  {
    q: "Where can I view plans and pricing?",
    a: `The Pricing page lists all Mken plans: Web Page (Profile page, no additional services — ${SAVER_PRICE_DISPLAY_EN}), Pro, Ultra, and Ultimate in SAR, plus the optional custom domain add-on.`,
  },
];

export default async function HelpPage({ searchParams }: HelpPageProps) {
  const sp = searchParams ? await searchParams : undefined;
  const queryLocale = typeof sp?.lang === "string" ? sp.lang : Array.isArray(sp?.lang) ? sp.lang[0] : undefined;
  const { locale, dir, t: _t } = await getServerI18n({ queryLocale });
  const questions = locale === "en" ? QUESTIONS_EN : QUESTIONS_AR;

  return (
    <div dir={dir} className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#09090B]">
      <Navbar />
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-16 space-y-10">
        <div className="space-y-3">
          <h1 className="text-3xl sm:text-4xl font-extrabold">{_t("ui.s1861")}</h1>
          <p className="text-slate-700 text-sm leading-relaxed">
            {_t("ui.s0181")}
          </p>
        </div>

        <div className="space-y-4">
          {questions.map((item) => (
            <article key={item.q} className="rounded-3xl border border-slate-200 bg-white p-6 space-y-2">
              <h2 className="text-lg font-extrabold">{item.q}</h2>
              <p className="text-sm text-slate-700 leading-relaxed">{item.a}</p>
            </article>
          ))}
        </div>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 space-y-3">
          <h2 className="text-lg font-extrabold">{_t("ui.s0545")}</h2>
          <ul className="space-y-2 text-sm">
            <li>
              <Link className="font-bold text-emerald-800 underline" href="/register">
                {_t("ui.s0298")}
              </Link>
              {" · "}
              <Link className="font-bold text-emerald-800 underline" href="/login">
                {_t("ui.s0919")}
              </Link>
              {" · "}
              <Link className="font-bold text-emerald-800 underline" href="/forgot-password">
                {_t("ui.s0386")}
              </Link>
              {" · "}
              <Link className="font-bold text-emerald-800 underline" href="/pricing">
                {_t("ui.s0449")}
              </Link>
            </li>
            <li>
              {_t("ui.s2033")}{" "}
              <a className="font-bold text-emerald-800 underline" href="tel:+966543530333">
                <span dir="ltr">+966 54 353 0333</span>
              </a>
            </li>
            <li>
              {_t("ui.s2055")}{" "}
              <a className="font-bold text-emerald-800 underline" href="https://wa.me/966543530333">
                <span dir="ltr">+966 54 353 0333</span>
              </a>
            </li>
            <li>
              {_t("ui.s0835")}{" "}
              <a className="font-bold text-emerald-800 underline" href="mailto:info@mken.live">
                info@mken.live
              </a>
            </li>
          </ul>
        </section>
      </main>
      <Footer />
    </div>
  );
}
