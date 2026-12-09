# Tenant Onboarding & Media Runbook

## 1. Adding a New Tenant (e.g. `ronaq`, `saj`, `rewa`)
1. Create an idempotent SQL migration under `supabase/migrations/` inserting/updating `public.mken_saas_clients` with:
   - `tenant_slug` (and `slug`, `name`, `business_name`, `type`, `google_place_id`).
   - Verified Google Business data (`mapsUrl`, `serviceArea.center`, `location`, `locationConfig.primaryLocation`, `booking.workingHours`).
   - Never fabricate ratings, review counts, or testimonials. Only store real verified numbers.
2. Never put tenant-specific production overrides (social handles, emails, themes) in `mkn-theme/src/data/default-clients.ts`; database values must always be the source of truth.
3. Only enable social links explicitly toggled on (`enabled: true`) in `config_data.social`.

## 2. Custom Domain Binding (`mken_tenant_domains`)
1. Insert a `pending_dns` row into `public.mken_tenant_domains` for the custom hostname(s) (e.g. `ronaq.store`, `www.ronaq.store`).
2. Add known production hostnames to `KNOWN_CUSTOM_HOSTS` in `mkn-theme/src/lib/mken/tenant-host.ts`.
3. Once DNS and Vercel SSL are verified, transition the row to `status = 'active'` (e.g. `www.rewa.care` for `rewa`).
4. `proxy.ts` automatically issues a single `308` redirect from `{slug}.mken.live` to the active custom domain while preserving path and query string.

## 3. Licensed Medical Services Policy
- Tenants offering healthcare services must only enable licensed specialties.
- For `rewa`, **only** `rewa-physio` (العلاج الطبيعي) and `rewa-nutritionist` (التغذية العلاجية) are licensed. All other medical services must stay `enabled: false` / `hidden: true` (never deleted, so changes remain reversible).
- Non-medical resort services (apartments, cafe, events, sports clubs) must not make medical claims.
- Run `node scripts/tenants/audit-tenants.mjs --slug rewa` or `npm run test:tenants-saj-rewa` to verify compliance.

## 4. Media & Placeholder Hygiene
- Never use `lh3.googleusercontent.com`, `images.unsplash.com`, or `imgix` URLs as `og:image`.
- When real tenant photos are not yet available, serve self-hosted placeholders from `mkn-theme/public/placeholders/` and set `config_data.imagesArePlaceholders = true` so the health audit tracks them for replacement.
- Run `node scripts/tenants/migrate-tenant-media.mjs --slug <slug>` (dry-run) to inspect media URLs and inline base64 logos.
- Base64 logos are served via `/api/brand-icon/<slug>` with `X-Content-Type-Options: nosniff` and SVG CSP `default-src 'none'; style-src 'unsafe-inline'`.
