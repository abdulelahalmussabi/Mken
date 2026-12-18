/**
 * Platform-host path aliases. Tenant hosts must not use these:
 * `/contact` on a tenant host stays the facility page.
 */
export function platformAliasRedirect(pathname: string): string | null {
  const alias = pathname.replace(/\/+$/, "") || "/";
  if (alias === "/faq" || alias === "/contact") return "/help";
  if (alias === "/plans" || alias === "/subscribe") return "/pricing";
  if (alias === "/signup" || alias === "/trial" || alias === "/start") return "/register";
  return null;
}
