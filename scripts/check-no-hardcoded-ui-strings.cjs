#!/usr/bin/env node
"use strict";

/**
 * Guardrail: scans ALL TSX pages and components in mkn-theme/src/app and
 * mkn-theme/src/components and fails if any hardcoded Arabic UI string appears
 * in JSX text nodes (or any hardcoded Arabic/English UI literal in strict core
 * surfaces). Automatically covers every new page/component added in the future.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const THEME_SRC = path.join(ROOT, "mkn-theme", "src");

function walkTsx(dir) {
  let out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out = out.concat(walkTsx(full));
    else if (ent.name.endsWith(".tsx")) {
      out.push(path.relative(THEME_SRC, full).replace(/\\/g, "/"));
    }
  }
  return out;
}

// Automatically guard ALL TSX surfaces under app/ and components/ (expanded from 9 -> all 145 TSX files)
const STRICT_GUARDED_FILES = [
  ...walkTsx(path.join(THEME_SRC, "app")),
  ...walkTsx(path.join(THEME_SRC, "components")),
].sort();

// Core surfaces also checked for bare English prose in JSX text
const ENGLISH_STRICT_SURFACES = new Set([
  "components/Navbar.tsx",
  "components/LanguageSwitcher.tsx",
  "components/marketing/PlanPrices.tsx",
  "components/legal/LegalPageShell.tsx",
  "components/admin/StorefrontLanguageSettingsCard.tsx",
  "components/AdminLayout.tsx",
  "app/pricing/page.tsx",
  "app/terms/page.tsx",
  "app/privacy/page.tsx",
]);

const ALLOWED_LITERALS = new Set([
  "•", "/", "|", "—", "-", "×", "✓", "✕", "…",
  "Mken Lite", "SAR", "URL", "OTP", "QR", "ZATCA", "SEO", "Google", "Moyasar", "م", "🔐", "👤",
]);

const ARABIC_RE = /[\u0600-\u06FF]/;
const ENGLISH_WORD_RE = /[A-Za-z]{2,}/;

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function findHardcodedJsxText(source, checkEnglish) {
  const clean = stripComments(source);
  const violations = [];
  const lines = clean.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const re = />([^<>{}]+)</g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const text = m[1].trim();
      if (!text) continue;
      if (ALLOWED_LITERALS.has(text)) continue;
      const hasAr = ARABIC_RE.test(text);
      const hasEn = checkEnglish && ENGLISH_WORD_RE.test(text);
      if (!hasAr && !hasEn) continue;
      if (
        !hasAr &&
        /^[A-Za-z0-9_.,\s|&?()[\]]+$/.test(text) &&
        (line.includes("import ") || line.includes("type ") || line.includes("interface ") || line.includes("export "))
      ) {
        continue;
      }
      violations.push({ line: i + 1, text });
    }
  }
  return violations;
}

let failed = false;
for (const rel of STRICT_GUARDED_FILES) {
  const full = path.join(THEME_SRC, rel);
  if (!fs.existsSync(full)) {
    console.error(`[i18n-guard] Missing guarded file: ${rel}`);
    failed = true;
    continue;
  }
  const source = fs.readFileSync(full, "utf8");
  const violations = findHardcodedJsxText(source, ENGLISH_STRICT_SURFACES.has(rel));
  if (violations.length > 0) {
    failed = true;
    console.error(`[i18n-guard] Hardcoded UI string(s) found in ${rel}:`);
    for (const v of violations) {
      console.error(`  line ${v.line}: ${JSON.stringify(v.text)}`);
    }
  }
}

if (failed) {
  console.error("\nFAIL: Hardcoded UI strings detected in guarded surfaces. Move strings to src/lib/i18n/dictionaries/.");
  process.exit(1);
}

console.log(`PASS: i18n hardcoded-string guard passed (${STRICT_GUARDED_FILES.length} strict guarded surfaces verified).`);
