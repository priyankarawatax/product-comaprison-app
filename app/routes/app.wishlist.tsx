import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useFetcher, useLoaderData } from "react-router";
import { SaveBar, useAppBridge } from "@shopify/app-bridge-react";
import styles from "../styles/wishlist-admin.module.css";
import { authenticate } from "../shopify.server";
import { validateWishlistSettings, type WishlistSettingsDraft } from "../wishlist/config";
import { getWishlistSettings, resetWishlistSettings, saveWishlistSettings, updateWishlistSetupGuide } from "../wishlist/wishlist.server";
import { getWishlistAnalytics } from "../wishlist/analytics.server";
import { getStorePlanAccess } from "../billing/entitlements.server";
import { getWishlistEntitlements, restrictWishlistSettingsUpdate } from "../wishlist/entitlements";
import { getWishlistUsage } from "../wishlist/usage.server";
import db from "../db.server";

type ShopifyPageOption = { id: string; title: string; handle: string };

export async function loader({ request }: LoaderFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  const store = await db.store.findUnique({ where: { shop: session.shop }, select: { id: true } });
  if (!store) throw new Response("Store installation not found. Reopen the app from Shopify admin.", { status: 404 });
  try {
    const endDate = new Date();
    const startDate = new Date(endDate.getTime() - 30 * 86_400_000);
    const pagesPromise = admin.graphql(`#graphql
      query WishlistShopifyPages {
        pages(first: 250, sortKey: TITLE) { nodes { id title handle } }
      }
    `).then(async (response) => {
      const result = await response.json();
      return (result.data?.pages?.nodes || []).filter((page: ShopifyPageOption) => page?.id && page?.title && page?.handle) as ShopifyPageOption[];
    }).catch(() => [] as ShopifyPageOption[]);
    const [settings, planAccess, usage, pages] = await Promise.all([getWishlistSettings(session.shop), getStorePlanAccess(session.shop), getWishlistUsage(session.shop), pagesPromise]);
    const entitlements = getWishlistEntitlements(planAccess.plan);
    const analytics = entitlements.analytics ? await getWishlistAnalytics(session.shop, startDate, endDate) : { summary: { added: 0, removed: 0, netAdds: 0, pageViews: 0, cart: 0 }, products: [] };
    const titles: Record<string, string> = {};
    if (analytics.products.length) {
      try {
        const response = await admin.graphql(`#graphql
          query WishlistAnalyticsProductTitles($ids: [ID!]!) {
            nodes(ids: $ids) { ... on Product { id title } }
          }
        `, { variables: { ids: analytics.products.map((product) => `gid://shopify/Product/${product.productId}`) } });
        const result = await response.json();
        for (const node of result.data?.nodes || []) if (node?.id && node?.title) titles[node.id.split("/").pop()!] = node.title;
      } catch {
        // Product titles are optional; analytics IDs remain usable if Shopify is temporarily unavailable.
      }
    }
    return { settings, pages, plan: planAccess.plan, entitlements, usage, analytics, titles, analyticsStart: startDate.toISOString().slice(0, 10), analyticsEnd: endDate.toISOString().slice(0, 10) };
  } catch (error) {
    console.error("Wishlist admin loader failed", error);
    throw new Response("Wishlist settings are temporarily unavailable. Check pending database migrations and try again.", { status: 503 });
  }
}

export async function action({ request }: ActionFunctionArgs) {
  const { session } = await authenticate.admin(request);
  if (request.method !== "POST") return data({ settings: null, error: "Method not allowed." }, { status: 405 });
  const raw = await request.text();
  if (raw.length > 50_000) return data({ settings: null, error: "Settings are too large." }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return data({ settings: null, error: "Invalid request." }, { status: 400 }); }
  const intent = body && typeof body === "object" && "intent" in body ? String((body as { intent: unknown }).intent) : "save";
  try {
    if (intent === "reset") return { settings: await resetWishlistSettings(session.shop), error: null };
    if (intent === "guide") return { settings: await updateWishlistSetupGuide(session.shop, Boolean((body as { dismissed?: unknown }).dismissed)), error: null };
    const checked = validateWishlistSettings(body);
    if (!checked.data) return data({ settings: null, error: checked.error || "Invalid Wishlist settings." }, { status: 400 });
    const [access, current] = await Promise.all([getStorePlanAccess(session.shop), getWishlistSettings(session.shop)]);
    return { settings: await saveWishlistSettings(session.shop, restrictWishlistSettingsUpdate(checked.data, current, access.plan)), error: null };
  } catch { return data({ settings: null, error: "Could not save Wishlist settings. Your changes are still here; please try again." }, { status: 500 }); }
}

const readToggle = (value: unknown, current: boolean) => typeof value === "boolean" ? value : !current;
function Switches({ values, onChange, guestFeatures }: { values: Pick<WishlistSettingsDraft["general"], "showOnProductCards" | "showOnProductPages" | "allowGuests" | "allowCustomers" | "mergeAfterLogin">; onChange: (key: keyof typeof values, value: boolean) => void; guestFeatures: boolean }) {
  const labels: Record<string, string> = { showOnProductCards: "Show Wishlist icon on product cards", showOnProductPages: "Show Wishlist icon on product detail pages", allowGuests: "Allow guest users to use Wishlist", allowCustomers: "Allow logged-in customers to save Wishlist items", mergeAfterLogin: "Merge guest Wishlist with customer Wishlist after login" };
  const keys: Array<keyof typeof values> = ["showOnProductCards", "showOnProductPages", "allowGuests", "allowCustomers", "mergeAfterLogin"];
  return <s-stack gap="base">{keys.map((key) => { const locked = !guestFeatures && (key === "allowGuests" || key === "mergeAfterLogin"); return <s-switch key={key} label={`${labels[key]}${locked ? " · Growth" : ""}`} checked={values[key]} disabled={locked} onChange={(event) => onChange(key, readToggle(event.currentTarget.checked, values[key]))} />; })}</s-stack>;
}

export default function Wishlist() {
  const initial = useLoaderData<typeof loader>(); const fetcher = useFetcher<typeof action>(); const shopify = useAppBridge();
  const [draft, setDraft] = useState(initial.settings); const [baseline, setBaseline] = useState(initial.settings); const applied = useRef<unknown>(null);
  type SettingsTab = "general" | "button" | "page" | "analytics";
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");
  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: "general", label: "General settings" },
    { id: "button", label: "Wishlist button" },
    { id: "page", label: "Wishlist page" },
    { id: "analytics", label: "Analytics" },
  ];
  const tabDetails: Record<SettingsTab, { eyebrow: string; description: string; icon: string }> = {
    general: { eyebrow: "Wishlist setup", description: "Choose where Wishlist appears and who can save products.", icon: "⚙" },
    button: { eyebrow: "Storefront appearance", description: "Set the Wishlist button style and where it appears on product cards.", icon: "♡" },
    page: { eyebrow: "Storefront appearance", description: "Choose which product details and actions customers see on the Wishlist page.", icon: "▤" },
    analytics: { eyebrow: "Last 30 days", description: "Track how customers save, remove and purchase products from Wishlist.", icon: "↗" },
  };
  const pageToggleLabels = { showImage: "Show image", showTitle: "Show title", showPrice: "Show price", showAvailability: "Show availability", showAddToCart: "Show Add to Cart", showRemove: "Show remove button", showContinueShopping: "Show Continue Shopping" } as const;
  const saving = fetcher.state !== "idle"; const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  useEffect(() => { if (fetcher.state === "idle" && fetcher.data?.settings && applied.current !== fetcher.data) { applied.current = fetcher.data; setDraft(fetcher.data.settings); setBaseline(fetcher.data.settings); shopify.toast.show("Wishlist settings saved"); } }, [fetcher.data, fetcher.state, shopify]);
  const submit = (value: unknown) => void fetcher.submit(JSON.stringify(value), { method: "post", encType: "application/json" });
  const patch = <K extends keyof WishlistSettingsDraft>(key: K, value: WishlistSettingsDraft[K]) => setDraft((old) => ({ ...old, [key]: value }));
  const patchSection = <K extends "general" | "button" | "page" | "text">(key: K, value: Partial<WishlistSettingsDraft[K]>) => setDraft((old) => ({ ...old, [key]: { ...old[key], ...value } }));
  const option = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (m) => m.toUpperCase());
  return <s-page heading="Wishlist" inlineSize="large"><s-section heading=""><s-heading fontSize="large-300">Wishlist settings</s-heading><s-paragraph>Allow customers to save their favorite products and return to purchase them later.</s-paragraph></s-section>
    {initial.plan === "free" && initial.usage.limit !== null && <s-section heading="Plan and usage"><s-stack gap="base"><s-stack direction="inline" gap="base" alignItems="center"><s-badge tone="info">Free plan</s-badge><s-text>{initial.usage.used.toLocaleString()} of {initial.usage.limit.toLocaleString()} saves used · {initial.usage.remaining?.toLocaleString()} remaining</s-text></s-stack><progress aria-label="Monthly Wishlist saves used" max={initial.usage.limit} value={initial.usage.used} style={{ width: "100%" }} /><s-text color="subdued">Resets {initial.usage.resetDate} in your store timezone.</s-text><s-banner tone="info" heading="Need guest Wishlists or unlimited saves?">Upgrade to Growth for unlimited saves, guest Wishlists, merge after login, Add to Cart, and advanced customization. <s-link href="/app/billing">View plans</s-link></s-banner></s-stack></s-section>}
    <SaveBar id="wishlist-save-bar" open={dirty || saving}><button variant="primary" disabled={saving} onClick={() => submit(draft)}>Save</button><button disabled={saving} onClick={() => setDraft(baseline)}>Discard</button></SaveBar>
    {fetcher.data?.error && <s-banner tone="critical">{fetcher.data.error}</s-banner>}
    <div className={styles.settingsLayout}>
      <nav className={styles.sidebar} aria-label="Wishlist settings sections"><p className={styles.sidebarLabel}>Wishlist settings</p><div className={styles.menu} role="tablist">{tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} aria-current={activeTab === tab.id ? "page" : undefined} aria-controls="wishlist-settings-panel" className={styles.menuButton} onClick={() => setActiveTab(tab.id)}><span className={styles.menuIcon} aria-hidden="true">{tabDetails[tab.id].icon}</span><span className={styles.menuLabel}>{tab.label}</span><span className={styles.menuChevron} aria-hidden="true">›</span></button>)}</div></nav>
      <main id="wishlist-settings-panel" className={styles.panel} role="tabpanel" aria-label={tabs.find((tab) => tab.id === activeTab)?.label}>
        <header className={styles.panelHeader}><p className={styles.panelEyebrow}>{tabDetails[activeTab].eyebrow}</p><h2 className={styles.panelTitle}>{tabs.find((tab) => tab.id === activeTab)?.label}</h2><p className={styles.panelDescription}>{tabDetails[activeTab].description}</p></header>
        <div className={styles.panelBody}>
      {activeTab === "general" && <s-stack gap="large"><s-section heading=""><s-stack gap="base">{!initial.entitlements.guests && <s-banner tone="info">Guest Wishlists and merge after login require Growth. <s-link href="/app/billing">Upgrade</s-link></s-banner>}<s-switch label="Enable Wishlist functionality" checked={draft.enabled} onChange={(e) => patch("enabled", readToggle(e.currentTarget.checked, draft.enabled))} /><Switches values={draft.general} guestFeatures={initial.entitlements.guests} onChange={(key, value) => patchSection("general", { [key]: value })} /><s-switch label="Show floating Wishlist icon" checked={draft.general.floatingWishlist} onChange={(e) => patchSection("general", { floatingWishlist: readToggle(e.currentTarget.checked, draft.general.floatingWishlist) })} /><s-select label="Floating icon position" value={draft.general.floatingWishlistPosition} onChange={(e) => patchSection("general", { floatingWishlistPosition: e.currentTarget.value as WishlistSettingsDraft["general"]["floatingWishlistPosition"] })}>{["left", "center", "right"].map((v) => <s-option key={v} value={v}>{option(v)}</s-option>)}</s-select></s-stack></s-section><s-section heading="Reset Wishlist settings"><s-stack gap="base"><s-paragraph>Restore the default dark Wishlist design and all default Wishlist options.</s-paragraph><s-box><s-button tone="critical" variant="secondary" disabled={saving} onClick={() => { if (window.confirm("Reset all Wishlist settings to their defaults?")) submit({ intent: "reset" }); }}>Reset to defaults</s-button></s-box></s-stack></s-section></s-stack>}
      {activeTab === "button" && <s-section heading=""><s-stack gap="base">{!initial.entitlements.advancedCustomization && <s-banner tone="info">Advanced button styling requires Growth. <s-link href="/app/billing">Upgrade</s-link></s-banner>}<s-grid gridTemplateColumns="repeat(2,minmax(0,1fr))" gap="base">
      <s-select label="Button type" value={draft.button.type} onChange={(e) => patchSection("button", { type: e.currentTarget.value as WishlistSettingsDraft["button"]["type"] })}>{["icon", "text", "icon_text"].map((v) => <s-option key={v} value={v}>{option(v)}</s-option>)}</s-select>
      <s-number-field label="Border radius" value={String(draft.button.borderRadius)} min={0} max={40} disabled={!initial.entitlements.advancedCustomization} onChange={(e) => patchSection("button", { borderRadius: Number(e.currentTarget.value) })} />
      <s-number-field label="Icon size" value={String(draft.button.iconSize)} min={12} max={48} disabled={!initial.entitlements.advancedCustomization} onChange={(e) => patchSection("button", { iconSize: Number(e.currentTarget.value) })} />
      <s-number-field label="Padding" value={String(draft.button.padding)} min={4} max={32} disabled={!initial.entitlements.advancedCustomization} onChange={(e) => patchSection("button", { padding: Number(e.currentTarget.value) })} />
      <s-color-field label="Heart icon color" value={draft.button.defaultIconColor} disabled={!initial.entitlements.advancedCustomization} onInput={(e) => patchSection("button", { defaultIconColor: e.currentTarget.value })} />
      <s-color-field label="Heart background color" value={draft.button.iconBackgroundColor} disabled={!initial.entitlements.advancedCustomization} onInput={(e) => patchSection("button", { iconBackgroundColor: e.currentTarget.value })} />
      <s-select label="Position on product cards" value={draft.button.cardPosition} disabled={!initial.entitlements.advancedCustomization} onChange={(e) => patchSection("button", { cardPosition: e.currentTarget.value as WishlistSettingsDraft["button"]["cardPosition"] })}>{["top_left", "top_right", "bottom_left", "bottom_right"].map((v) => <s-option key={v} value={v}>{option(v)}</s-option>)}</s-select>
      </s-grid></s-stack></s-section>}
      {activeTab === "page" && <s-section heading="">{!initial.entitlements.advancedCustomization && <s-banner tone="info">Advanced Wishlist page customization and Add to Cart require Growth. <s-link href="/app/billing">Upgrade</s-link></s-banner>}<s-grid gridTemplateColumns="repeat(2,minmax(0,1fr))" gap="large" alignItems="start">
        <s-stack gap="base"><s-heading>Wishlist page destination</s-heading><s-select label="Page shown when customers open Wishlist" value={draft.page.source === "app" ? "app" : draft.page.customPageId} onChange={(e) => { const value = e.currentTarget.value; if (value === "app") { patchSection("page", { source: "app", customPageId: "", customPageHandle: "", customPageTitle: "" }); return; } const page = initial.pages.find((item) => item.id === value); if (page) patchSection("page", { source: "custom", customPageId: page.id, customPageHandle: page.handle, customPageTitle: page.title }); }}><s-option value="app">Pickwise Wishlist page (default)</s-option>{draft.page.source === "custom" && draft.page.customPageId && !initial.pages.some((page) => page.id === draft.page.customPageId) && <s-option value={draft.page.customPageId}>{draft.page.customPageTitle}</s-option>}{initial.pages.map((page) => <s-option key={page.id} value={page.id}>{page.title}</s-option>)}</s-select>{!initial.pages.length && <s-banner tone="info">No Shopify pages could be loaded. Create a page in Shopify or reload this screen, then select it here.</s-banner>}{draft.page.source === "custom" && <s-banner tone="info" heading="Use the theme’s product-card design">In the Theme Editor, open the selected page template and add the “Wishlist products renderer” app block. Enter the theme’s existing grid and product-card CSS classes in the block settings. Without the block, the default Pickwise grid is used. Keep the Pickwise Wishlist app embed enabled.</s-banner>}<s-text-field label="Wishlist page title" value={draft.page.title} maxLength={120} onInput={(e) => patchSection("page", { title: e.currentTarget.value })} /><s-select label="Products per row on desktop" value={String(draft.page.productsPerRow)} onChange={(e) => patchSection("page", { productsPerRow: Number(e.currentTarget.value) as 2 | 3 | 4 | 5 })}>{[2,3,4,5].map((v) => <s-option key={v} value={String(v)}>{v}</s-option>)}</s-select><s-heading>Wishlist page colors</s-heading><s-color-field label="Page background color" value={draft.page.backgroundColor} onInput={(e) => patchSection("page", { backgroundColor: e.currentTarget.value })} /><s-color-field label="Heading color" value={draft.page.headingColor} onInput={(e) => patchSection("page", { headingColor: e.currentTarget.value })} /><s-color-field label="Body text color" value={draft.page.textColor} onInput={(e) => patchSection("page", { textColor: e.currentTarget.value })} /><s-color-field label="Accent color" value={draft.page.accentColor} onInput={(e) => patchSection("page", { accentColor: e.currentTarget.value })} /><s-color-field label="Button background color" value={draft.page.buttonBackgroundColor} onInput={(e) => patchSection("page", { buttonBackgroundColor: e.currentTarget.value })} /><s-color-field label="Button text color" value={draft.page.buttonTextColor} onInput={(e) => patchSection("page", { buttonTextColor: e.currentTarget.value })} /></s-stack>
        <s-stack gap="base"><s-heading>Show on Wishlist page</s-heading>{(Object.keys(pageToggleLabels) as Array<keyof typeof pageToggleLabels>).map((key) => <s-switch key={key} label={pageToggleLabels[key]} checked={draft.page[key]} onChange={(e) => patchSection("page", { [key]: readToggle(e.currentTarget.checked, draft.page[key]) } as Partial<WishlistSettingsDraft["page"]>)} />)}</s-stack>
      </s-grid></s-section>}
      {activeTab === "analytics" && (!initial.entitlements.analytics ? <s-banner tone="info" heading="Wishlist analytics requires Pro">Upgrade to Pro to see Wishlist activity and most wishlisted products. <s-link href="/app/billing">View Pro</s-link></s-banner> : <s-stack gap="large">
        <s-text color="subdued">{initial.analyticsStart} – {initial.analyticsEnd} (UTC). Storefront events appear after refreshing this admin page.</s-text>
        <s-grid gridTemplateColumns="repeat(auto-fit,minmax(170px,1fr))" gap="base">
          {[
            ["Added to Wishlist", initial.analytics.summary.added, "Customer add actions"],
            ["Removed", initial.analytics.summary.removed, "Customer remove actions"],
            ["Net additions", initial.analytics.summary.netAdds, "Adds minus removals"],
            ["Wishlist page views", initial.analytics.summary.pageViews, "Wishlist page opens"],
            ["Add to Cart", initial.analytics.summary.cart, "Clicks from Wishlist"],
          ].map(([label, value, detail]) => <s-box key={String(label)} padding="base" borderWidth="base" borderRadius="base"><s-stack gap="small"><s-text color="subdued">{label}</s-text><s-heading fontSize="large-400">{Number(value).toLocaleString()}</s-heading><s-text color="subdued">{detail}</s-text></s-stack></s-box>)}
        </s-grid>
        <s-section heading="Top wishlisted products">
          {initial.analytics.products.length ? <s-table><s-table-header-row><s-table-header>Product</s-table-header><s-table-header format="numeric">Added</s-table-header><s-table-header format="numeric">Removed</s-table-header><s-table-header format="numeric">Add to Cart</s-table-header></s-table-header-row><s-table-body>{initial.analytics.products.map((product, index) => <s-table-row key={product.productId}><s-table-cell><s-stack direction="inline" gap="small" alignItems="center"><s-badge>#{index + 1}</s-badge><s-text>{initial.titles[product.productId] || `Product #${product.productId}`}</s-text></s-stack></s-table-cell><s-table-cell>{product.added.toLocaleString()}</s-table-cell><s-table-cell>{product.removed.toLocaleString()}</s-table-cell><s-table-cell>{product.cart.toLocaleString()}</s-table-cell></s-table-row>)}</s-table-body></s-table> : <s-box padding="large" background="subdued" borderRadius="base"><s-paragraph>No Wishlist activity has been recorded yet.</s-paragraph></s-box>}
        </s-section>
      </s-stack>)}
        </div>
      </main>
    </div>
  </s-page>;
}
