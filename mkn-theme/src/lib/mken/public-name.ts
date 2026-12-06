import { DEFAULT_CLIENTS } from "@/data/default-clients";

/** Prefer a human display name. A value equal to the slug is not a name. */
export function publicStoreName(slug: string, ...candidates: Array<string | null | undefined>): string {
  const key = slug.trim().toLowerCase();
  for (const candidate of candidates) {
    const value = (candidate || "").trim();
    if (!value || value.toLowerCase() === key) continue;
    return value;
  }
  const seed = DEFAULT_CLIENTS.find((client) => client.slug === key);
  const seeded = seed?.name?.trim() || "";
  if (seeded && seeded.toLowerCase() !== key) return seeded;
  return seeded || key;
}

/** demo.json already points at this same-origin asset. */
const DEMO_PLACEHOLDER_HERO = /unsplash\.com|photo-1585747860715|photo-1503951914875/i;

export function publicHeroSrc(slug: string, image: string | null | undefined): string {
  const value = (image || "").trim();
  if (slug.trim().toLowerCase() === "demo" && (!value || DEMO_PLACEHOLDER_HERO.test(value))) {
    return "/assets/mken-hero.png";
  }
  return value;
}
