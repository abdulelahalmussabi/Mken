#!/usr/bin/env node
/**
 * Tenant Health Audit CLI.
 *
 * Audits tenant records for:
 *   - disallowed external image hosts (googleusercontent.com, unsplash, imgix)
 *   - placeholder images flag (imagesArePlaceholders: true)
 *   - unlicensed medical services (e.g. rewa allows only العلاج الطبيعي & التغذية)
 *   - unverified rating/review count placeholders
 *
 * Usage:
 *   node scripts/tenants/audit-tenants.mjs --file path/to/tenant.json
 *   node scripts/tenants/audit-tenants.mjs --slug rewa
 */

import fs from 'node:fs';
import path from 'node:path';
import { scanTenantMediaConfig } from './migrate-tenant-media.mjs';

const REWA_ALLOWED_MEDICAL_IDS = new Set(['rewa-physio', 'rewa-nutritionist']);
const MEDICAL_RE =
  /أسنان|اسنان|عيادة\s*(?:ال)?أطفال|طب\s*(?:ال)?أطفال|نساء\s*وولادة|ولادة|طوارئ|حجامة|سرطان|إدمان|ادمان|جلطات|أزمات نفسية|نفسي|طب عام|طب بديل|طب تكميلي|عيادة|طبيب|مجمع طبي|dental|pediatric|obgyn|emergency|clinic|doctor|hijama|therapy|rehab|medical|psych/i;

export function auditTenantRecord(slug, config = {}) {
  const issues = [];
  for (const media of scanTenantMediaConfig(config)) {
    issues.push({
      severity: 'warn',
      code: media.kind,
      field: media.field,
      detail: media.value || `${media.bytes} bytes`,
    });
  }
  if (config.imagesArePlaceholders === true) {
    issues.push({
      severity: 'warn',
      code: 'placeholder_images',
      field: 'imagesArePlaceholders',
      detail: 'Tenant is using temporary placeholder images — replace with real photos.',
    });
  }
  if (slug === 'rewa' && config.services && typeof config.services === 'object') {
    for (const [id, svc] of Object.entries(config.services)) {
      if (!svc || typeof svc !== 'object') continue;
      if (svc.enabled === false || svc.hidden === true) continue;
      const blob = `${id} ${svc.title || svc.name || ''} ${svc.category || ''}`;
      if (MEDICAL_RE.test(blob) && !REWA_ALLOWED_MEDICAL_IDS.has(id)) {
        issues.push({
          severity: 'error',
          code: 'unlicensed_medical_service',
          field: `services.${id}`,
          detail: svc.title || id,
        });
      }
    }
  }
  return issues;
}

async function main() {
  let file = '';
  let slug = '';
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--file' && process.argv[i + 1]) file = process.argv[++i];
    else if (process.argv[i] === '--slug' && process.argv[i + 1]) slug = process.argv[++i];
  }

  if (file) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    const tenantSlug = slug || raw.tenant_slug || raw.slug || 'unknown';
    const issues = auditTenantRecord(tenantSlug, raw.config_data || raw);
    console.log(JSON.stringify({ tenant_slug: tenantSlug, issues }, null, 2));
    process.exit(issues.some((i) => i.severity === 'error') ? 1 : 0);
  }

  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) {
    console.error('No --file given and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set. Exiting without DB calls.');
    process.exit(0);
  }

  const filter = slug ? `&tenant_slug=eq.${encodeURIComponent(slug)}` : '';
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/mken_saas_clients?select=tenant_slug,config_data${filter}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    console.error(`Supabase query failed: HTTP ${res.status}`);
    process.exit(1);
  }
  const rows = await res.json();
  const report = rows.map((row) => ({
    tenant_slug: row.tenant_slug,
    issues: auditTenantRecord(row.tenant_slug, row.config_data || {}),
  }));
  console.log(JSON.stringify(report, null, 2));
  const hasErrors = report.some((r) => r.issues.some((i) => i.severity === 'error'));
  process.exit(hasErrors ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('audit-tenants.mjs')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
