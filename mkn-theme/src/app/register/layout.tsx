import type { Metadata } from "next";
import { marketingPageMeta } from "@/lib/mken/seo";

export const metadata: Metadata = marketingPageMeta(
  "/register",
  "إنشاء حساب",
  "أنشئ حساب تاجر في مكّن بالاسم واسم النشاط والبريد ورقم الجوال. إذا طُلب تأكيد البريد، افتح الرابط ثم سجّل الدخول."
);

export default function RegisterLayout({ children }: { children: React.ReactNode }) {
  return children;
}
