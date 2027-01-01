import type { Metadata } from "next";
import AdminLayout from "@/components/AdminLayout";
import { noIndexRobots } from "@/lib/mken/seo";
import { getServerI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerI18n({ pathname: "/admin", ignoreAcceptLanguage: true });
  return {
    title: {
      absolute: `${t("admin.title")} | ${t("brand.name")}`,
    },
    robots: noIndexRobots,
    manifest: "/manifest.webmanifest",
  };
}

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return <AdminLayout>{children}</AdminLayout>;
}
