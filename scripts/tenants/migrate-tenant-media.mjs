#!/usr/bin/env node
/**
 * Tenant Media Migration Helper (dry-run by default).
 *
 * Scans a tenant's config_data (from a JSON fixture via --file or live Supabase
 * when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set) and reports:
 *   - dead/disallowed external image hosts (googleusercontent.com, unsplash, imgix)
 *   - oversized inline base64 data:image/* logos/images
 *   - suggested self-hosted /placeholders/* or storage paths
 *
 * Usage:
 *   node scripts/tenants/migrate-tenant-media.mjs --file path/to/tenant.json
 *   node scripts/tenants/migrate-tenant-media.mjs --slug saj
 */

import fs from 'node:fs';
import path from 'node:path';

const DISALLOWED_HOST_RE = /(?:googleusercontent\.com|images\.unsplash\.com|imgix)/i;

function parseArgs(argv) {
  const args = { file: '', slug: '', apply: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--file' && argv[i + 1]) args.file = argv[++i];
    else if (argv[i] === '--slug' && argv[i + 1]) args.slug = argv[++i];
    else if (argv[i] === '--apply') args.apply = true;
  }
  return args;
}

export function scanTenantMediaConfig(config = {}) {
  const findings = [];
  const inspect = (field, value) => {
    if (typeof value !== 'string' || !value.trim()) return;
    const trimmed = value.trim();
    if (DISALLOWED_HOST_RE.test(trimmed)) {
      findings.push({ field, kind: 'disallowed_host', value: trimmed });
    } else if (trimmed.startsWith('data:image/') && trimmed.length > 4096) {
      findings.push({ field, kind: 'inline_base64', bytes: trimmed.length });
    }
  };

  inspect('heroImage', config.heroImage);
  inspect('ogImage', config.ogImage);
  inspect('brand.logo', config.brand?.logo);

  if (config.services && typeof config.services === 'object') {
    for (const [id, svc] of Object.entries(config.services)) {
      if (!svc || typeof svc !== 'object') continue;
      inspect(`services.${id}.heroImage`, svc.heroImage);
      inspect(`services.${id}.image`, svc.image);
    }
  }
  if (Array.isArray(config.pages?.work?.gallery)) {
    config.pages.work.gallery.forEach((item, idx) => {
      inspect(`pages.work.gallery[${idx}].image`, item?.image);
    });
  }
  if (Array.isArray(config.ads?.secondary)) {
    config.ads.secondary.forEach((ad, idx) => {
      inspect(`ads.secondary[${idx}].image`, ad?.image);
    });
  }
  return findings;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.file) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(args.file), 'utf8'));
    const config = raw.config_data || raw;
    const findings = scanTenantMediaConfig(config);
    console.log(JSON.stringify({ mode: args.apply ? 'apply' : 'dry-run', file: args.file, findings }, null, 2));
    return;
  }

  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) {
    console.error('No --file given and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set. Exiting without DB calls.');
    process.exit(0);
  }

  const slugFilter = args.slug ? `&tenant_slug=eq.${encodeURIComponent(args.slug)}` : '';
  const res = await fetch(`${url.replace(/\/$/, '')}/rest/v1/mken_saas_clients?select=tenant_slug,config_data${slugFilter}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    console.error(`Supabase query failed: HTTP ${res.status}`);
    process.exit(1);
  }
  const rows = await res.json();
  const report = rows.map((row) => ({
    tenant_slug: row.tenant_slug,
    findings: scanTenantMediaConfig(row.config_data || {}),
  }));
  console.log(JSON.stringify({ mode: 'dry-run', tenants: report }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('migrate-tenant-media.mjs')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
