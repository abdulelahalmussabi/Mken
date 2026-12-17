import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { marketingPageMeta } from "@/lib/mken/seo";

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

export default function HelpPage() {
  return (
    <div dir="rtl" className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#09090B]">
      <Navbar />
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-16 space-y-10">
        <div className="space-y-3">
          <h1 className="text-3xl sm:text-4xl font-extrabold">مساعدة مكّن</h1>
          <p className="text-slate-700 text-sm leading-relaxed">
            إجابات عن التسجيل والدخول والتواصل. لا نعرض هنا إجراءات غير موجودة في المنصة.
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
          <h2 className="text-lg font-extrabold">التواصل</h2>
          <ul className="space-y-2 text-sm">
            <li>
              <Link className="font-bold text-emerald-800 underline" href="/register">
                إنشاء حساب
              </Link>
              {" · "}
              <Link className="font-bold text-emerald-800 underline" href="/login">
                تسجيل الدخول
              </Link>
              {" · "}
              <Link className="font-bold text-emerald-800 underline" href="/forgot-password">
                استعادة كلمة المرور
              </Link>
              {" · "}
              <Link className="font-bold text-emerald-800 underline" href="/pricing">
                الأسعار
              </Link>
            </li>
            <li>
              هاتف:{" "}
              <a className="font-bold text-emerald-800 underline" href="tel:+966543530333">
                <span dir="ltr">+966 54 353 0333</span>
              </a>
            </li>
            <li>
              واتساب:{" "}
              <a className="font-bold text-emerald-800 underline" href="https://wa.me/966543530333">
                <span dir="ltr">+966 54 353 0333</span>
              </a>
            </li>
            <li>
              بريد:{" "}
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
