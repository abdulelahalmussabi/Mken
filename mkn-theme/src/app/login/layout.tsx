import type { Metadata } from "next";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getServerI18n();
  return marketingPageMeta(
    "/login",
    locale === "en" ? "Sign In" : "تسجيل الدخول",
    locale === "en"
      ? "Sign in to your Makkan merchant account with email and password or via Google and Apple to manage orders."
      : "ادخل إلى حساب التاجر في مكّن بالبريد وكلمة المرور أو عبر Google وApple لإدارة الطلبات.",
    locale
  );
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
