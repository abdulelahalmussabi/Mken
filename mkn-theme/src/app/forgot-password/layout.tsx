import type { Metadata } from "next";
import { marketingPageMeta } from "@/lib/mken/seo";

export const metadata: Metadata = marketingPageMeta(
  "/forgot-password",
  "استعادة كلمة المرور",
  "أدخل بريد حساب مكّن لإرسال رابط إعادة تعيين كلمة المرور، ثم راجع الوارد والبريد غير الهام."
);

export default function ForgotPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}
