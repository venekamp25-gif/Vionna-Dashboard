/**
 * Read a competitor's Shopify product from the OPERATOR'S browser.
 *
 * Why: shops rate-limit or block our droplet (a datacenter IP) with HTTP 429 /
 * Cloudflare walls, while the same URL answers a normal browser at once
 * (aorabrand.co, 2026-09-24: 200 from a laptop, 429 for the droplet). Shopify's
 * `/products/<handle>.json` sends `access-control-allow-origin: *`, so the
 * dashboard page itself may fetch it — from the worker's residential IP — and
 * hand the JSON to `/api/scrape_manual`, which validates and normalises it
 * exactly like a pasted one. Zero clicks instead of the 30-second paste.
 *
 * Dependency-free on purpose: the unit tests run on plain node.
 */

export type BrowserFetchResult =
  | { ok: true; json: string; url: string }
  | { ok: false; reason: string; url: string | null };

/** Largest product JSON we accept from the browser (real ones are < 500 KB). */
export const BROWSER_FETCH_MAX_BYTES = 5_000_000;

/**
 * The `/products/<handle>.json` URL for a product page URL, or null when the
 * input is not an http(s) product URL. Mirrors the backend's normalisation:
 * tracking query + fragment dropped, `/collections/x/products/y` → `/products/y`,
 * a locale prefix (`/en-us/products/y`) is kept because the shop serves it.
 */
export function productJsonUrl(originalUrl: string): string | null {
  let u: URL;
  try {
    u = new URL((originalUrl || "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  let path = u.pathname.replace(/\/+$/, "");
  path = path.replace(/^\/collections\/[^/]+\/products\//, "/products/");
  if (!/\/products\/[^/]+$/.test(path.replace(/\.json$/, ""))) return null;
  if (!path.endsWith(".json")) path += ".json";
  u.pathname = path;
  u.search = "";
  u.hash = "";
  return u.toString();
}

/** True when the text parses as a Shopify product JSON (wrapped or bare). */
export function looksLikeShopifyProductJson(text: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object") return false;
  const obj = parsed as Record<string, unknown>;
  const base = (obj.product && typeof obj.product === "object" ? obj.product : obj) as Record<string, unknown>;
  return Array.isArray(base.variants) || Array.isArray(base.options);
}

/** Plain text of a Shopify body_html, to judge whether the .json said anything. */
export function bodyHtmlText(bodyHtml: string | null | undefined): string {
  return (bodyHtml || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&amp;|&#\d+;|&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Below this many characters the .json told us nothing about the product:
 *  the shop keeps its description in theme sections, so the PAGE is the source. */
export const BODY_TEXT_THIN = 200;

/** The product page's own URL (query/fragment dropped), or null. */
export function productPageUrl(originalUrl: string): string | null {
  const j = productJsonUrl(originalUrl);
  return j ? j.replace(/\.json$/, "") : null;
}

export type BrowserHtmlResult = { ok: true; html: string; url: string } | { ok: false; reason: string; url: string | null };

/**
 * Fetch the product PAGE (html) from this browser, for shops whose .json has
 * no description. Shopify serves the page cross-origin as well. Never throws.
 */
export async function fetchPageHtmlFromBrowser(
  originalUrl: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}
): Promise<BrowserHtmlResult> {
  const url = productPageUrl(originalUrl);
  if (!url) return { ok: false, reason: "this is not a /products/<handle> URL", url: null };
  const fetchImpl = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!fetchImpl) return { ok: false, reason: "no fetch available in this browser", url };
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000) : null;
  try {
    const res = await fetchImpl(url, {
      mode: "cors",
      credentials: "omit",
      headers: { Accept: "text/html" },
      signal: ctrl?.signal,
    });
    if (!res.ok) return { ok: false, reason: `the shop answered your browser with HTTP ${res.status}`, url };
    if (res.redirected && res.url && !/\/products\//.test(res.url))
      return { ok: false, reason: "the shop sent your browser to another page", url };
    const html = await res.text();
    if (html.length > 3_000_000) return { ok: false, reason: "the page is too large to read", url };
    if (!/<(?:html|body|main)\b/i.test(html)) return { ok: false, reason: "the answer was not a web page", url };
    return { ok: true, html, url };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: ctrl?.signal.aborted ? "no answer within 20 seconds" : msg || "blocked", url };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A page of a Shopify shop, not a bot check or a login page: "no bundle" may
 *  only be said about a page that really was the shop's. */
export function looksLikeShopifyPage(html: string): boolean {
  return /Shopify\.shop\s*=|cdn\.shopify\.com|ShopifyAnalytics|shopify:\/\/apps\//i.test(html || "");
}

/** The bundle reader gets at most this many characters. */
export const BUNDLE_SCRIPTS_MAX = 1_200_000;

/** "This bundle app is on the page", with the short text the server looks for.
 *  Same marks as _CB_APPS in backend/server.py. */
const BUNDLE_MARKS: [RegExp, string][] = [
  [/shopify:\/\/apps\/kaching-bundles\//i, "shopify://apps/kaching-bundles/"],
  [/shopify:\/\/apps\/fast-bundle-upsell\/|FastBundleConf/i, "shopify://apps/fast-bundle-upsell/"],
  [/widebundle\.com\/scripttag|wideBundle_targetProduct/i, "wideBundle_targetProduct"],
  [/shopify:\/\/apps\/bundler-bundles-app\/|cdn-bundler\.nice-team\.net/i, "shopify://apps/bundler-bundles-app/"],
  [/shopify:\/\/apps\/pumper-bundles\/|profit-pumper-bundles-/i, "shopify://apps/pumper-bundles/"],
  [/id="bundle-volume-discounts"/i, 'id="bundle-volume-discounts"'],
  [/foxkit-upsell-bundles-/i, "foxkit-upsell-bundles-"],
  [/lb-upsell|shopify:\/\/apps\/selleasy/i, "shopify://apps/selleasy"],
  [/rebolt[_-]?bundles/i, "rebolt-bundles"],
  [/zoorix/i, "zoorix"],
];

/** Keys like storefrontAccessToken, X-Shopify-Storefront-Access-Token, apiKey:
 *  in JSON, in JSON inside a string, HTML-escaped, or as plain JavaScript. */
const SECRET_VALUE =
  /((?:token|secret|api[_-]?key)[\w-]{0,40}(?:\\*["']|&quot;|&#34;|&#x22;)?\s*[:=]\s*(?:\\*["']|&quot;|&#34;|&#x22;))[^"'\\&<>]{1,600}/gi;

/** The other shop's keys are not ours to send anywhere. The value goes, the rest
 *  stays readable. */
function withoutSecrets(text: string): string {
  return text.replace(SECRET_VALUE, "$1").replace(/\bshp(?:at|ss|ca|pa|ua)_[A-Za-z0-9]+/g, "");
}

/**
 * The parts of a competitor's page that say what their bundle is, so the server
 * does not need the whole page (our server often gets a 429 where this browser
 * reads it). Never a key of the other shop. An empty list means: read, and there
 * is nothing about a bundle on it.
 *
 * A part that does not fit is replaced by a stub the server cannot read: then it
 * says "cannot be read" instead of "no bundle".
 */
export function bundleScripts(html: string): string[] {
  const page = html || "";
  const deals: { attrs: string; body: string }[] = [];
  const config: string[] = [];
  const products: { main: boolean; tag: string; attrs: string }[] = [];
  const offers: { tag: string; stub: string }[] = [];
  const extra: string[] = [];
  for (const m of page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const [tag, attrs, body] = m;
    if (/\bkaching-bundles-deal-block-settings\b/.test(attrs)) deals.push({ attrs, body });
    else if (/\bid="kaching-bundles-config"/.test(attrs)) config.push(tag);
    else if (/\bkaching-bundles-product\b/.test(attrs))
      products.push({ main: /data-main="true"/.test(attrs), tag, attrs });
    else if (body.includes("FastBundleVolumeOffers")) offers.push({ tag, stub: "window.FastBundleVolumeOffers=" });
    else if (body.includes("_RSI_COD_FORM_QUANTIY_OFFERS"))
      offers.push({ tag, stub: "_RSI_COD_FORM_QUANTIY_OFFERS = null" });
    else if (body.includes("window.FastBundleConf")) extra.push(tag);
  }

  const idOf = (attrs: string) => /data-product-id="([^"]*)"/.exec(attrs)?.[1] ?? "";
  const mainTag = products.find((p) => p.main);
  const mine = mainTag ? idOf(mainTag.attrs) : (/"productId"\s*:\s*"?(\d+)/.exec(config.join(" "))?.[1] ?? "");
  // This lamp's own deal first: a page can carry the deals of twenty other lamps.
  const rank = (attrs: string) => (!mine || idOf(attrs) === mine ? 0 : idOf(attrs) ? 2 : 1);
  deals.sort((a, b) => rank(a.attrs) - rank(b.attrs));
  products.sort((a, b) => Number(b.main) - Number(a.main));

  const out: string[] = [];
  const stubs: string[] = [];
  const marks = BUNDLE_MARKS.filter(([re]) => re.test(page)).map(([, text]) => text);
  const shop = /Shopify\.shop\s*=\s*"([a-z0-9-]+\.myshopify\.com)"/i.exec(page)?.[1];
  let left = BUNDLE_SCRIPTS_MAX - 2_000; // room for the marks and the stubs
  const add = (part: string, stub: string) => {
    const text = withoutSecrets(part);
    if (text.length <= left) {
      left -= text.length;
      out.push(text);
    } else if (stub && !stubs.includes(stub)) stubs.push(stub);
  };
  const unreadableDeal = '<script class="kaching-bundles-deal-block-settings">{</script>';
  for (const c of config) add(c, "");
  for (const p of products.filter((x) => x.main)) add(p.tag, "");
  for (const x of deals) add(`<script${x.attrs}>${x.body}</script>`, rank(x.attrs) === 2 ? "" : unreadableDeal);
  for (const o of offers) add(o.tag, o.stub);
  for (const p of products.filter((x) => !x.main)) add(p.tag, "");
  for (const e of extra) add(e, "");
  return [...out, ...marks, ...(shop ? [`Shopify.shop = "${shop}"`] : []), ...stubs];
}

/**
 * Fetch the product JSON from this browser. Never throws: a blocked, timed-out
 * or non-JSON answer comes back as `{ok:false, reason}` so the caller can fall
 * through to the manual paste with a true sentence about why.
 */
export async function fetchProductJsonFromBrowser(
  originalUrl: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; noLocaleRetry?: boolean } = {}
): Promise<BrowserFetchResult> {
  const url = productJsonUrl(originalUrl);
  if (!url) return { ok: false, reason: "this is not a /products/<handle> URL", url: null };
  const fetchImpl = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!fetchImpl) return { ok: false, reason: "no fetch available in this browser", url };
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000) : null;
  try {
    const res = await fetchImpl(url, {
      mode: "cors",
      credentials: "omit",
      headers: { Accept: "application/json" },
      signal: ctrl?.signal,
    });
    if (res.status === 404 && !opts.noLocaleRetry) {
      // Some shops 404 the .json under a locale prefix (/en-us/products/x.json)
      // but serve it without — the same fallback the server has.
      const stripped = url.replace(/^(https?:\/\/[^/]+)\/[a-z]{2}(?:-[a-z]{2})?\/products\//i, "$1/products/");
      if (stripped !== url) return fetchProductJsonFromBrowser(stripped, { ...opts, noLocaleRetry: true });
    }
    if (!res.ok) {
      return {
        ok: false,
        reason:
          res.status === 429
            ? "the shop rate-limits your browser too (HTTP 429)"
            : res.status === 404
              ? "the shop has switched off its product JSON (HTTP 404)"
              : `the shop answered your browser with HTTP ${res.status}`,
        url,
      };
    }
    const len = Number(res.headers?.get?.("content-length") ?? 0);
    if (len > BROWSER_FETCH_MAX_BYTES) {
      return { ok: false, reason: `the answer is too large (${len} bytes) to be one product`, url };
    }
    const text = await res.text();
    if (text.length > BROWSER_FETCH_MAX_BYTES) {
      return { ok: false, reason: `the answer is too large (${text.length} bytes) to be one product`, url };
    }
    if (!looksLikeShopifyProductJson(text)) {
      return { ok: false, reason: "the answer was not a Shopify product JSON (a bot check or a login page?)", url };
    }
    return { ok: true, json: text, url };
  } catch (e) {
    const aborted = ctrl?.signal.aborted;
    const msg = e instanceof Error ? e.message : String(e);
    return {
      ok: false,
      reason: aborted
        ? "your browser got no answer within 15 seconds"
        : `your browser could not read it (${msg || "blocked by the shop or by CORS"})`,
      url,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
