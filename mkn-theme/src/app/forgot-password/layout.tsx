import type { Metadata } from "next";
import { marketingPageMeta } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getServerI18n();
  return marketingPageMeta(
    "/forgot-password",
    locale === "en" ? "Reset Password" : "استعادة كلمة المرور",
    locale === "en"
      ? "Enter your Makkan account email to receive a password reset link, then check your inbox or spam folder."
      : "أدخل بريد حساب مكّن لإرسال رابط إعادة تعيين كلمة المرور، ثم راجع الوارد والبريد غير الهام.",
    locale
  );
}

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
