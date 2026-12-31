import { cookies, headers } from "next/headers";
import {
  LOCALE_COOKIE,
  LOCALE_HEADER,
  PATHNAME_HEADER,
  isAdminRoutePath,
  localeDir,
  resolveLocale,
  createTranslator,
  type Direction,
  type Locale,
  type TenantI18nConfig,
} from "./index";

export async function getServerLocale(opts?: {
  queryLocale?: string | null;
  accountLocale?: string | null;
  tenantI18n?: TenantI18nConfig | null;
  pathname?: string | null;
  ignoreAcceptLanguage?: boolean;
}): Promise<Locale> {
  const hdrs = await headers();
  const cookieStore = await cookies();
  const headerLocale = hdrs.get(LOCALE_HEADER);
  const queryHeaderLocale = hdrs.get("x-mken-query-locale");
  const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value ?? null;
  const acceptLanguage = hdrs.get("accept-language");
  const pathname = opts?.pathname ?? hdrs.get(PATHNAME_HEADER) ?? null;
  const ignoreAcceptLanguage =
    Boolean(opts?.ignoreAcceptLanguage) || isAdminRoutePath(pathname);

  return resolveLocale({
    queryLocale: opts?.queryLocale ?? queryHeaderLocale ?? null,
    accountLocale: opts?.accountLocale ?? null,
    cookieLocale: cookieLocale ?? (ignoreAcceptLanguage ? null : headerLocale),
    merchantDefaultLocale: opts?.tenantI18n?.defaultLocale ?? null,
    enabledLocales: opts?.tenantI18n?.enabledLocales ?? null,
    acceptLanguage,
    pathname,
    ignoreAcceptLanguage,
  });
}

export async function getServerI18n(opts?: {
  queryLocale?: string | null;
  accountLocale?: string | null;
  tenantI18n?: TenantI18nConfig | null;
  pathname?: string | null;
  ignoreAcceptLanguage?: boolean;
}): Promise<{ locale: Locale; dir: Direction; t: ReturnType<typeof createTranslator> }> {
  const locale = await getServerLocale(opts);
  return {
    locale,
    dir: localeDir(locale),
    t: createTranslator(locale),
  };
}

/**
 * Resolves locale for API routes and server handlers from a standard Request object.
 */
export function getRequestLocale(
  request: Request,
  opts?: {
    accountLocale?: string | null;
    tenantI18n?: TenantI18nConfig | null;
    ignoreAcceptLanguage?: boolean;
  }
): Locale {
  let queryLocale: string | null = null;
  let pathname: string | null = null;
  try {
    const parsed = new URL(request.url);
    queryLocale = parsed.searchParams.get("lang");
    pathname = parsed.pathname;
  } catch {
    // ignore invalid URL
  }
  const cookieHeader = request.headers.get("cookie") || "";
  const match = cookieHeader.match(/(?:^|;\s*)mkn_lang=([^;]+)/);
  const cookieLocale = match ? decodeURIComponent(match[1]) : null;
  const headerLocale = request.headers.get(LOCALE_HEADER);
  const acceptLanguage = request.headers.get("accept-language");
  const ignoreAcceptLanguage =
    Boolean(opts?.ignoreAcceptLanguage) || isAdminRoutePath(pathname);

  return resolveLocale({
    queryLocale,
    accountLocale: opts?.accountLocale ?? null,
    cookieLocale: cookieLocale ?? (ignoreAcceptLanguage ? null : headerLocale),
    merchantDefaultLocale: opts?.tenantI18n?.defaultLocale ?? null,
    enabledLocales: opts?.tenantI18n?.enabledLocales ?? null,
    acceptLanguage,
    pathname,
    ignoreAcceptLanguage,
  });
}
