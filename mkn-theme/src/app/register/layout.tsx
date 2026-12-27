import type { Metadata } from "next";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getServerI18n();
  return marketingPageMeta(
    "/register",
    locale === "en" ? "Create Account" : "إنشاء حساب",
    locale === "en"
      ? "Create a Makkan merchant account with your name, business name, email, and mobile number to start right away."
      : "أنشئ حساب تاجر في مكّن بالاسم واسم النشاط والبريد ورقم الجوال. إذا طُلب تأكيد البريد، افتح الرابط ثم سجّل الدخول.",
    locale
  );
}

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
