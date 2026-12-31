import { commonAr } from "./common";
import { publicAr } from "./public";
import { storefrontAr } from "./storefront";
import { adminAr } from "./admin";
import { dashboardAr } from "./dashboard";
import { systemAr } from "./system";
import { uiAr } from "./ui";

export const arDictionary = {
  ...commonAr,
  ...publicAr,
  ...storefrontAr,
  ...adminAr,
  ...dashboardAr,
  ...systemAr,
  ...uiAr,
} as const;

export type TranslationKey = keyof typeof arDictionary;
