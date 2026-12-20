import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export const metadata: Metadata = marketingPageMeta(
  "/help",
  "المساعدة",
  "كيفية إنشاء حساب تاجر، تأكيد البريد، استعادة كلمة المرور، والتواصل مع مكّن عبر الهاتف وواتساب وinfo@mken.live."
);

const QUESTIONS = [
  {
    q: "كيف أنشئ حساب تاجر؟",
    a: "من صفحة إنشاء الحساب تدخل الاسم الكامل، اسم النشاط، البريد، كلمة المرور، ورقم الجوال. بعد نجاح التسجيل تنتقل لتسجيل الدخول إذا أصبحت الجلسة جاهزة.",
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
    a: "صفحة الأسعار تعرض باقات اشتراك منصة مكّن (التوفيرية، برو، ألترا، وألتيميت) بالريال السعودي مع خيار الاشتراك الشهري والسنوي وإضافة الدومين الخاص.",
  },
];

export default async function HelpPage() {
  const { t: _t } = await getServerI18n();
  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#09090B]">
      <Navbar />
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-16 space-y-10">
        <div className="space-y-3">
          <h1 className="text-3xl sm:text-4xl font-extrabold">{_t("ui.s1861")}</h1>
          <p className="text-slate-700 text-sm leading-relaxed">
            {_t("ui.s0181")}
          </p>
        </div>

        <div className="space-y-4">
          {QUESTIONS.map((item) => (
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
