"use strict";

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DICT_DIR = path.join(ROOT, "mkn-theme", "src", "lib", "i18n", "dictionaries", "ar");

let cachedArMap = null;

function loadArMap() {
  if (cachedArMap) return cachedArMap;
  cachedArMap = new Map();
  for (const file of fs.readdirSync(DICT_DIR)) {
    if (!file.endsWith(".ts")) continue;
    const src = fs.readFileSync(path.join(DICT_DIR, file), "utf8");
    const re = /"([^"]+)":\s*"((?:\\.|[^"\\])*)"/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      try {
        cachedArMap.set(m[1], JSON.parse(`"${m[2]}"`));
      } catch {
        cachedArMap.set(m[1], m[2]);
      }
    }
  }
  return cachedArMap;
}

/**
 * Expands `_t("key")` and `t("key")` calls in a TSX source string to their
 * Arabic dictionary values so source-level UI assertions continue verifying
 * both key usage in components and Arabic dictionary text.
 */
function resolveUiSource(source) {
  const map = loadArMap();
  return String(source || "").replace(/\b_?t\(\s*"([^"]+)"(?:\s*,[^)]*)?\)/g, (full, key) => {
    const val = map.get(key);
    return val !== undefined ? `${full} ${val}` : full;
  });
}

module.exports = { resolveUiSource };
