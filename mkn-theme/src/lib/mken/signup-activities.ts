import activitiesCatalog from "@/data/catalog/activities.json";

export const OTHER_ACTIVITY_ID = "other";
export const OTHER_ACTIVITY_LABEL = "نشاط آخر";
export const OTHER_ACTIVITY_HINT = "غير مدرج في القائمة";

export type SignupActivity = {
  id: string;
  icon?: string;
  title: string;
  shortTitle?: string;
  tagline?: string;
};

type CatalogActivity = SignupActivity & { id: string };

export function catalogSignupActivities(): SignupActivity[] {
  return (activitiesCatalog as CatalogActivity[])
    .filter((activity) => activity.id && activity.id !== "commerce")
    .map((activity) => ({
      id: activity.id,
      icon: activity.icon,
      title: activity.title,
      shortTitle: activity.shortTitle,
      tagline: activity.tagline,
    }));
}

export function signupActivityOptions(includeOther = true): SignupActivity[] {
  const activities = catalogSignupActivities();
  if (!includeOther) return activities;
  return [
    ...activities,
    {
      id: OTHER_ACTIVITY_ID,
      icon: "✦",
      title: OTHER_ACTIVITY_LABEL,
      tagline: OTHER_ACTIVITY_HINT,
    },
  ];
}

/** Arabic-friendly search key: strips diacritics and unifies alef / taa marbuta / alef maqsura. */
export function normalizeActivitySearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
}

export function filterSignupActivities(options: SignupActivity[], query: string): SignupActivity[] {
  const needle = normalizeActivitySearch(query);
  if (!needle) return options;
  return options.filter((option) => {
    const haystack = normalizeActivitySearch(
      [option.title, option.shortTitle, option.tagline, option.id].filter(Boolean).join(" ")
    );
    return haystack.includes(needle);
  });
}

export function signupActivityLabel(option: SignupActivity): string {
  return `${option.icon ? `${option.icon} ` : ""}${option.title}`.trim();
}
