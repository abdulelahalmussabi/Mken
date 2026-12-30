import Link from "next/link";
import type { Route } from "next";
import { getServerI18n } from "@/lib/i18n/server";

export default async function SubscriberNotFound() {
  const { t: _t } = await getServerI18n();
  return (
    <div className="min-h-[50vh] flex flex-col items-center justify-center gap-3 text-foreground px-6 text-center">
      <p className="text-lg font-extrabold">{_t("ui.s2038")}</p>
      <p className="text-sm text-muted">{_t("ui.s1387")}</p>
      <Link href={"/" as Route} className="text-amber-600 dark:text-amber-400 text-sm font-bold">
        {_t("ui.s0687")}
      </Link>
    </div>
  );
}
