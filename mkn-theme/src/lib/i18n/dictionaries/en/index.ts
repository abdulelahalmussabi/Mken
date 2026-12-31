import type { TranslationKey } from "../ar";
import { commonEn } from "./common";
import { publicEn } from "./public";
import { storefrontEn } from "./storefront";
import { adminEn } from "./admin";
import { dashboardEn } from "./dashboard";
import { systemEn } from "./system";
import { uiEn } from "./ui";

export const enDictionary: Record<TranslationKey, string> = {
  ...commonEn,
  ...publicEn,
  ...storefrontEn,
  ...adminEn,
  ...dashboardEn,
  ...systemEn,
  ...uiEn,
};
