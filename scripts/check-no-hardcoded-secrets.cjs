#!/usr/bin/env node
'use strict';

/**
 * CI security gate: fails if hardcoded passwords, private keys, leaked fallback
 * secrets, or JWT tokens appear in source, scripts, tests, migrations, or config templates.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGET_DIRS = [
  'scripts',
  'tests',
  'db',
  'deploy',
  '.github',
  'mkn-theme/src',
  'mkn-theme/scripts',
  'mkn-theme/public/js'
];
const TARGET_FILES = ['.env.example', 'mkn-theme/.env.example', 'DEPLOYMENT.md', 'LICENSING.md'];

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.vercel', 'dist', 'build', 'ssl']);
const SCAN_EXTS = new Set([
  '.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx',
  '.sql', '.sh', '.ps1', '.yml', '.yaml', '.json', '.md', '.example'
]);

// Build legacy literal patterns without embedding raw leaked values in source.
const LEGACY_ADMIN_PASS = String.fromCharCode(65, 97, 35, 51, 50, 49, 51, 50, 49);
const LEGACY_PIN = 'mken' + '2026';
const LEGACY_STAFF_FALLBACK = 'mken-' + 'queue-staff';
const LEGACY_SESSION_FALLBACK = 'mken-saas-platform-' + 'secure-default-session-secret-2026';
const LEGACY_HMAC_FALLBACK = 'mken-onprem-license-' + 'hmac-fallback';
const LEGACY_TOKEN_FALLBACK = 'mken-security-master-' + 'key-saudi-2026';
const LEGACY_OAUTH_FALLBACK = 'mken-oauth-state-' + 'hmac-key-2026';
const LEGACY_HIS_FALLBACK = 'mken-his-webhook-' + 'sync-key';
const LEGACY_PREVIEW_FALLBACK = 'mken-' + 'preview';
const LEGACY_ADS_FALLBACK = 'mken-' + 'ads';
const LEGACY_GBP_FALLBACK = 'mken-gbp-' + 'oauth';

const RULES = [
  {
    name: 'Private Key PEM Block',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/
  },
  {
    name: 'Hardcoded Legacy Password',
    regex: new RegExp(LEGACY_ADMIN_PASS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  },
  {
    name: 'Hardcoded Legacy ADMIN_PIN',
    regex: new RegExp(LEGACY_PIN)
  },
  {
    name: 'Hardcoded Secret Fallback Literal',
    regex: new RegExp(
      `(?:${[
        LEGACY_STAFF_FALLBACK,
        LEGACY_SESSION_FALLBACK,
        LEGACY_HMAC_FALLBACK,
        LEGACY_TOKEN_FALLBACK,
        LEGACY_OAUTH_FALLBACK,
        LEGACY_HIS_FALLBACK
      ].join('|')})|['"\`](?:${[
        LEGACY_PREVIEW_FALLBACK,
        LEGACY_ADS_FALLBACK,
        LEGACY_GBP_FALLBACK
      ].join('|')})['"\`]`
    )
  },
  {
    name: 'Hardcoded Env Secret Fallback',
    regex: /process\.env\.(?:ADMIN_PIN|MKEN_ADMIN_PASSWORD|REWAQ_ADMIN_PASSWORD|MAHROUSA_ADMIN_PASSWORD|QUEUE_STAFF_SECRET|ADMIN_SESSION_SECRET|SESSION_SECRET|LICENSE_PRIVATE_KEY|LICENSE_PUBLIC_KEY|MKEN_LICENSE_PRIVATE_KEY|MKEN_LICENSE_PUBLIC_KEY|LICENSE_HMAC_SECRET|TOKEN_ENCRYPTION_KEY|HIS_WEBHOOK_API_KEY)[^\n;]*\|\|\s*['"`][^'"`]+['"`]/
  },
  {
    name: 'Hardcoded Password Assignment',
    regex: /\b(?:const|let|var)\s+(?:defaultPassword|password|targetPassword|adminPassword)\s*=\s*['"][^'"]{4,}['"]/
  },
  {
    name: 'Embedded JWT Secret/Token',
    regex: /eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}/
  }
];

function collectFiles(dirAbs, out) {
  if (!fs.existsSync(dirAbs)) return;
  for (const ent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    if (ent.name.startsWith('.env') && ent.name !== '.env.example' && ent.name !== '.env.onprem.example') continue;
    const full = path.join(dirAbs, ent.name);
    if (ent.isDirectory()) {
      collectFiles(full, out);
    } else if (ent.name !== 'package-lock.json' && (SCAN_EXTS.has(path.extname(ent.name).toLowerCase()) || ent.name.startsWith('.env.'))) {
      out.push(full);
    }
  }
}

const files = [];
for (const dirRel of TARGET_DIRS) collectFiles(path.join(ROOT, dirRel), files);
for (const fileRel of TARGET_FILES) {
  const full = path.join(ROOT, fileRel);
  if (fs.existsSync(full)) files.push(full);
}

const selfPath = path.resolve(__filename);

async function main() {
  const findings = [];
  const targets = files.filter((full) => path.resolve(full) !== selfPath);
  const CONCURRENCY = 16;

  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const batch = targets.slice(i, i + CONCURRENCY);
    const contents = await Promise.all(
      batch.map((full) => fs.promises.readFile(full, 'utf8'))
    );

    contents.forEach((content, batchIdx) => {
      const rel = path.relative(ROOT, batch[batchIdx]).replace(/\\/g, '/');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        for (const rule of RULES) {
          if (rule.regex.test(line)) {
            findings.push(`${rel}:${idx + 1} [${rule.name}]`);
          }
        }
      });
    });
  }

  if (findings.length > 0) {
    console.error('❌ Hardcoded secret/password check FAILED:');
    for (const item of findings) {
      console.error('  - ' + item);
    }
    process.exit(1);
  }

  console.log(`✅ Hardcoded secret check passed (${files.length} files scanned).`);
}

main().catch((err) => {
  console.error('❌ Hardcoded secret check error:', err);
  process.exit(1);
});
