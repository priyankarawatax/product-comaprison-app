import { getPlanEntitlements, type PlanKey } from "../billing/entitlements";
import { defaultWishlistSettings, type WishlistSettingsDraft } from "./config";

export type WishlistEntitlements = {
  monthlySaveLimit: number | null;
  guests: boolean;
  guestMerge: boolean;
  addToCart: boolean;
  advancedCustomization: boolean;
  analytics: boolean;
};

export function getWishlistEntitlements(plan: PlanKey): WishlistEntitlements {
  const value = getPlanEntitlements(plan);
  return { monthlySaveLimit: value.wishlistMonthlySaveLimit, guests: value.wishlistGuests, guestMerge: value.wishlistGuestMerge, addToCart: value.wishlistAddToCart, advancedCustomization: value.wishlistAdvancedCustomization, analytics: value.wishlistAnalytics };
}

export function effectiveWishlistSettings(value: WishlistSettingsDraft, plan: PlanKey) {
  const access = getWishlistEntitlements(plan);
  const pageColors = { backgroundColor: value.page.backgroundColor, headingColor: value.page.headingColor, textColor: value.page.textColor, accentColor: value.page.accentColor, buttonBackgroundColor: value.page.buttonBackgroundColor, buttonTextColor: value.page.buttonTextColor };
  const pageSource = { source: value.page.source, customPageId: value.page.customPageId, customPageHandle: value.page.customPageHandle, customPageTitle: value.page.customPageTitle };
  return {
    ...value,
    general: { ...value.general, allowGuests: access.guests && value.general.allowGuests, mergeAfterLogin: access.guestMerge && value.general.mergeAfterLogin },
    button: access.advancedCustomization ? value.button : { ...defaultWishlistSettings.button, type: value.button.type, iconStyle: value.button.iconStyle },
    page: { ...(access.advancedCustomization ? value.page : { ...defaultWishlistSettings.page, title: value.page.title, ...pageColors, ...pageSource }), showAddToCart: access.addToCart && value.page.showAddToCart },
  };
}

export function restrictWishlistSettingsUpdate(next: WishlistSettingsDraft, current: WishlistSettingsDraft, plan: PlanKey) {
  const access = getWishlistEntitlements(plan);
  if (access.advancedCustomization) return next;
  return { ...next, general: { ...next.general, allowGuests: current.general.allowGuests, mergeAfterLogin: current.general.mergeAfterLogin }, button: { ...current.button, type: next.button.type, iconStyle: next.button.iconStyle }, page: { ...current.page, source: next.page.source, customPageId: next.page.customPageId, customPageHandle: next.page.customPageHandle, customPageTitle: next.page.customPageTitle, title: next.page.title, backgroundColor: next.page.backgroundColor, headingColor: next.page.headingColor, textColor: next.page.textColor, accentColor: next.page.accentColor, buttonBackgroundColor: next.page.buttonBackgroundColor, buttonTextColor: next.page.buttonTextColor, showAddToCart: current.page.showAddToCart } };
}
