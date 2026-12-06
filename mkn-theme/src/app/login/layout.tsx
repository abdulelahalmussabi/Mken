import type { Metadata } from "next";
import { marketingPageMeta } from "@/lib/mken/seo";

export const metadata: Metadata = marketingPageMeta(
  "/login",
  "تسجيل الدخول",
  "ادخل إلى حساب التاجر في مكّن بالبريد وكلمة المرور أو عبر Google وApple لإدارة الطلبات."
);

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
