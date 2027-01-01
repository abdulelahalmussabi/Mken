import { DEFAULT_CLIENTS } from "@/data/default-clients";

/** Prefer a human display name. A value equal to the slug is not a name. */
export function publicStoreName(slug: string, ...candidates: Array<unknown>): string {
  const key = typeof slug === "string" ? slug.trim().toLowerCase() : "";
  for (const candidate of candidates) {
    const value = typeof candidate === "string" ? candidate.trim() : "";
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

export function publicHeroSrc(slug: string, image: unknown): string {
  const value = typeof image === "string" ? image.trim() : "";
  const cleanSlug = typeof slug === "string" ? slug.trim().toLowerCase() : "";
  if (cleanSlug === "demo" && (!value || DEMO_PLACEHOLDER_HERO.test(value))) {
    return "/assets/mken-hero.png";
  }
  return value;
}
