import activitiesCatalog from "@/data/catalog/activities.json";

export interface SignupActivityOption {
  id: string;
  icon?: string;
  title: string;
  shortTitle?: string;
  tagline?: string;
}

export const OTHER_ACTIVITY_ID = "other";

export const OTHER_ACTIVITY_OPTION: SignupActivityOption = {
  id: OTHER_ACTIVITY_ID,
  icon: "✨",
  title: "نشاط آخر",
  shortTitle: "أخرى",
  tagline: "نشاط تجاري غير مدرج في القائمة",
};

const CATALOG_SIGNUP_ACTIVITIES: SignupActivityOption[] = (
  activitiesCatalog as SignupActivityOption[]
).filter((activity) => activity.id !== "commerce");

export const SIGNUP_ACTIVITIES: SignupActivityOption[] = [
  ...CATALOG_SIGNUP_ACTIVITIES,
  OTHER_ACTIVITY_OPTION,
];

export function normalizeActivitySearch(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064B-\u065F\u0670]/g, "");
}

export function filterSignupActivities(
  query: string,
  options: SignupActivityOption[] = SIGNUP_ACTIVITIES
): SignupActivityOption[] {
  const normalized = normalizeActivitySearch(query);
  if (!normalized) return options;

  const matches = options.filter((option) => {
    const haystack = normalizeActivitySearch(
      [option.title, option.shortTitle || "", option.tagline || "", option.id].join(" ")
    );
    return haystack.includes(normalized);
  });

  if (matches.length > 0) return matches;

  const otherOption = options.find((opt) => opt.id === OTHER_ACTIVITY_ID);
  return otherOption ? [otherOption] : [];
}

export function findSignupActivity(
  id: string,
  options: SignupActivityOption[] = SIGNUP_ACTIVITIES
): SignupActivityOption | undefined {
  return options.find((opt) => opt.id === id);
}
