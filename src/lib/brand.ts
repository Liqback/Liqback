/**
 * The product's name, in one place (renamed from Airbag on Dec 7 2026). Copy that builds the name into a
 * sentence imports it from here; so do the page title, the link previews, the manifest, the logo's wordmark and
 * the share cards. Pure constants and one pure function: safe to import from the site, the keeper and scripts.
 *
 * Internal identifiers keep the old name on purpose (localStorage keys such as the burner wallet's, request
 * headers the keeper reads, globalThis slots, file and component names, the keeper's Fly host): renaming one
 * would cost a visitor their test wallet or break the deployed keeper. scripts/check-brand.sh lists them.
 */

/** The name, as written in a sentence. */
export const BRAND_NAME = "Liqback";
/** The wordmark beside the logo: the header, the link previews, the share cards. */
export const WORDMARK = "LIQBACK";
/** The name wherever it stands on its own: the manifest, the footer, og:site_name, the README's H1. */
export const BRAND_LONG = `${BRAND_NAME} for Phoenix`;
/** The same, for the venue of the position on screen (the hero and the footer): "Liqback for Hyperliquid". */
export const brandFor = (venueName: string): string => `${BRAND_NAME} for ${venueName}`;
/** What it is, after the name. */
export const BRAND_WHAT = "liquidation cover for Phoenix perps";
/** The tagline. */
export const BRAND_TAGLINE = `${BRAND_NAME}, ${BRAND_WHAT}.`;
/** The page title, and the alt text of the link-preview picture. */
export const PAGE_TITLE = `${BRAND_NAME} — ${BRAND_WHAT}`;

/** The site, on Liqback's own domain since Dec 8 2026. Canonical links, og:url and every absolute link use it. */
export const SITE_URL = "https://liqback.fun";
export const SITE_HOST = new URL(SITE_URL).host;
/**
 * The other hosts the production site answers on, each serving the same site with no redirect: the www name,
 * the Vercel address it used until Dec 8 2026, and the host it was first deployed on.
 */
export const OTHER_SITE_HOSTS: readonly string[] = ["www.liqback.fun", "liqback.vercel.app", "airbag-seven.vercel.app"];
/** Every host the production site answers on. */
export const SITE_HOSTS: readonly string[] = [SITE_HOST, ...OTHER_SITE_HOSTS];

/** The X account (twitter:site). */
export const X_HANDLE = "@LiqbackTrade";
/** The X account's page, linked from every page's footer. */
export const X_URL = `https://x.com/${X_HANDLE.slice(1)}`;
/** The GitHub repository, owner/name. */
export const REPO = "Liqback/Liqback";

const OLD_NAME = /\b(A|a)n\s+Airbag\b|\bAirbag\b|\bAIRBAG\b/g;

/**
 * Text the site shows but did not write, in today's name: what the deployed keeper answers (its refusals, its
 * health alerts, its log lines) and names already on chain still say "Airbag", and neither is changed at the
 * source. Whole words only, so an identifier (`airbag.tour.v1`, `x-airbag-proxy`, `__airbagStore`, a host or a
 * file name) passes through untouched. Use it where such text is rendered, never on data that is parsed.
 */
export function displayBrand(text: string): string;
export function displayBrand(text: null | undefined): null | undefined;
export function displayBrand(text: string | null | undefined): string | null | undefined;
export function displayBrand(text: string | null | undefined): string | null | undefined {
  if (!text) return text;
  return text.replace(OLD_NAME, (m, article: string | undefined) => {
    if (article) return `${article} ${BRAND_NAME}`;
    return m === "AIRBAG" ? WORDMARK : BRAND_NAME;
  });
}

/**
 * `displayBrand` over every string value of a JSON answer (the keeper's, on its way through the site's proxy):
 * keys, numbers and the shape are left as they are. Addresses, signatures, pool names (`ABG:…`) and hosts hold
 * no whole word "Airbag", so they come back identical.
 */
export function displayBrandDeep<T>(value: T): T {
  if (typeof value === "string") return displayBrand(value) as T;
  if (Array.isArray(value)) return value.map((v) => displayBrandDeep(v)) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = displayBrandDeep(v);
    return out as T;
  }
  return value;
}
