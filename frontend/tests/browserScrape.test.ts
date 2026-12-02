import { test } from "node:test";
import assert from "node:assert/strict";
import {
  productJsonUrl,
  looksLikeShopifyProductJson,
  fetchProductJsonFromBrowser,
  bundleScripts,
  looksLikeShopifyPage,
  BUNDLE_SCRIPTS_MAX,
} from "../lib/browserScrape";

const PRODUCT = JSON.stringify({
  product: { title: "Glow", options: [{ name: "Color", values: ["Black"] }], variants: [{ price: "49.00" }] },
});

function fakeFetch(
  handler: (url: string, init?: RequestInit) => Promise<Partial<Response>> | Partial<Response>
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return (await handler(url, init)) as Response;
  }) as typeof fetch;
}

function okResponse(body: string, extra: Partial<Response> = {}): Partial<Response> {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => body,
    ...extra,
  };
}

test("productJsonUrl: tracking query and fragment dropped, .json appended", () => {
  assert.equal(
    productJsonUrl("https://aorabrand.co/products/glow?variant=50518780707028#x"),
    "https://aorabrand.co/products/glow.json"
  );
});

test("productJsonUrl: collection prefix removed, trailing slash and existing .json handled, locale kept", () => {
  assert.equal(productJsonUrl("https://shop.com/collections/lamps/products/aora/"), "https://shop.com/products/aora.json");
  assert.equal(productJsonUrl("https://shop.com/products/aora.json"), "https://shop.com/products/aora.json");
  assert.equal(productJsonUrl("https://shop.com/en-us/products/aora"), "https://shop.com/en-us/products/aora.json");
});

test("productJsonUrl: not a product URL → null", () => {
  assert.equal(productJsonUrl("https://shop.com/collections/lamps"), null);
  assert.equal(productJsonUrl("ftp://shop.com/products/aora"), null);
  assert.equal(productJsonUrl("aora"), null);
  assert.equal(productJsonUrl(""), null);
});

test("looksLikeShopifyProductJson: wrapped and bare shapes pass, prose and HTML fail", () => {
  assert.equal(looksLikeShopifyProductJson(PRODUCT), true);
  assert.equal(looksLikeShopifyProductJson(JSON.stringify({ variants: [] })), true);
  assert.equal(looksLikeShopifyProductJson("<html>Just a moment…</html>"), false);
  assert.equal(looksLikeShopifyProductJson(JSON.stringify({ errors: "Not Found" })), false);
});

test("fetch: a 200 with product JSON comes back ok, fetched cross-origin without cookies", async () => {
  let seen: { url: string; init?: RequestInit } | null = null;
  const r = await fetchProductJsonFromBrowser("https://aorabrand.co/products/glow?variant=1", {
    fetchImpl: fakeFetch((url, init) => {
      seen = { url, init };
      return okResponse(PRODUCT);
    }),
  });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.json, PRODUCT);
  assert.equal(seen!.url, "https://aorabrand.co/products/glow.json");
  assert.equal(seen!.init?.mode, "cors");
  assert.equal(seen!.init?.credentials, "omit");
});

test("fetch: the shop rate-limiting the browser too is reported, not thrown", async () => {
  const r = await fetchProductJsonFromBrowser("https://shop.com/products/x", {
    fetchImpl: fakeFetch(() => ({ ok: false, status: 429, headers: new Headers(), text: async () => "" })),
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /429/);
});

test("fetch: a bot-check HTML page is not accepted as a product", async () => {
  const r = await fetchProductJsonFromBrowser("https://shop.com/products/x", {
    fetchImpl: fakeFetch(() => okResponse("<html>Checking your browser…</html>")),
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /not a Shopify product JSON/);
});

test("fetch: a network / CORS failure is reported with the browser's message", async () => {
  const r = await fetchProductJsonFromBrowser("https://shop.com/products/x", {
    fetchImpl: fakeFetch(() => {
      throw new TypeError("Failed to fetch");
    }),
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /Failed to fetch/);
});

test("fetch: an oversized answer is refused", async () => {
  const r = await fetchProductJsonFromBrowser("https://shop.com/products/x", {
    fetchImpl: fakeFetch(() => okResponse("x".repeat(10), { headers: new Headers({ "content-length": "9000000" }) })),
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /too large/);
});

test("fetch: a hung request gives up after the timeout", async () => {
  const r = await fetchProductJsonFromBrowser("https://shop.com/products/x", {
    timeoutMs: 20,
    fetchImpl: fakeFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    ),
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /no answer within/);
});

test("fetch: a non-product URL never hits the network", async () => {
  let called = false;
  const r = await fetchProductJsonFromBrowser("https://shop.com/collections/all", {
    fetchImpl: fakeFetch(() => {
      called = true;
      return okResponse(PRODUCT);
    }),
  });
  assert.equal(r.ok, false);
  assert.equal(called, false);
});

test("fetch: a locale-prefixed .json that 404s is retried without the prefix", async () => {
  const seen: string[] = [];
  const r = await fetchProductJsonFromBrowser("https://shop.com/en-us/products/aora", {
    fetchImpl: fakeFetch((url) => {
      seen.push(url);
      if (url.includes("/en-us/")) return { ok: false, status: 404, headers: new Headers(), text: async () => "" };
      return okResponse(PRODUCT);
    }),
  });
  assert.equal(r.ok, true);
  assert.deepEqual(seen, ["https://shop.com/en-us/products/aora.json", "https://shop.com/products/aora.json"]);
});

// ── the parts of the page the bundle reader needs ────────────────────────────

const DEAL = (id: string, body: string) =>
  `<script class="kaching-bundles-deal-block-settings" data-product-id="${id}" type="application/json">${body}</script>`;

test("bundleScripts: Kaching's deal, settings and product come along with their attributes", () => {
  const parts = bundleScripts(`<html><head><script>var theme = 1;</script>
    <script id="kaching-bundles-config" type="application/json">{"productId":11,"marketId":"5"}</script>
    ${DEAL("22", '{"id":"other"}')}
    ${DEAL("11", '{"id":"mine","dealBars":[]}')}
    <script class="kaching-bundles-product" data-product-id="22" type="application/json">{"variants":[]}</script>
    <script class="kaching-bundles-product" data-product-id="11" data-main="true" type="application/json">{"variants":[1]}</script>
    </head><body><p>Lamp</p></body></html>`);
  const all = parts.join("\n");
  assert.match(all, /id="kaching-bundles-config"/);
  assert.match(all, /data-product-id="11" data-main="true"/);
  assert.match(all, /data-product-id="22"/);
  assert.ok(!all.includes("var theme"), "nothing else of the page");
  assert.ok(!all.includes("<p>Lamp"));
  // This lamp's own deal stands first.
  assert.ok(all.indexOf('"mine"') < all.indexOf('"other"'));
});

test("bundleScripts: Fast Bundle, Releasit and the marks of other apps", () => {
  const fast = '<script>(function(){let s=([{"enabled":true}]);window.FastBundleVolumeOffers=s;})()</script>';
  const rsi = '<script>var _RSI_COD_FORM_QUANTIY_OFFERS = [{"isActive":true}];</script>';
  const all = bundleScripts(`<html>${fast}${rsi}<script>window.FastBundleConf={"a":1}</script>
    <script src="https://widebundle.com/scripttag.js"></script>
    <!-- BEGIN app block: shopify://apps/bundler-bundles-app/blocks/x -->
    <div id="bundle-volume-discounts"></div><i class="foxkit-upsell-bundles-1"></i>
    <!-- shopify://apps/pumper-bundles/ --><!-- shopify://apps/selleasy-upsell/ -->
    <script>Shopify.shop = "lamp-shop.myshopify.com";</script></html>`).join("\n");
  assert.ok(all.includes(fast));
  assert.ok(all.includes(rsi));
  for (const mark of [
    "wideBundle_targetProduct",
    "shopify://apps/bundler-bundles-app/",
    "shopify://apps/pumper-bundles/",
    'id="bundle-volume-discounts"',
    "foxkit-upsell-bundles-",
    "shopify://apps/selleasy",
    "shopify://apps/fast-bundle-upsell/",
    'Shopify.shop = "lamp-shop.myshopify.com"',
  ])
    assert.ok(all.includes(mark), mark);
});

test("bundleScripts: a key of the other shop never comes along", () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const shapes = [
    `{"storefrontAccessToken":"${secret}","marketId":"5"}`,
    `{"storefrontAccessToken" : "${secret}"}`,
    `{&quot;storefrontAccessToken&quot;:&quot;${secret}&quot;}`,
    `{\\"storefrontAccessToken\\":\\"${secret}\\"}`,
    `window.x={storefrontAccessToken:'${secret}'}`,
    `{"storefront_access_token":"${secret}"}`,
    `{"X-Shopify-Storefront-Access-Token":"${secret}"}`,
    `{"accessToken":"${secret}","apiKey":"${secret}","clientSecret":"${secret}"}`,
    `storefrontAccessToken = "${secret}"`,
    "var t = 'shpat_" + secret + "'",
  ];
  for (const s of shapes) {
    const html =
      `<script id="kaching-bundles-config" type="application/json">${s}</script>` +
      DEAL("1", s) +
      `<script>window.FastBundleConf=${s}</script><script>window.FastBundleVolumeOffers=1;${s}</script>`;
    const all = bundleScripts(html).join("\n");
    assert.ok(all.length > 50, s);
    assert.ok(!all.includes(secret), s);
  }
  // The rest stays readable JSON.
  const [cfg] = bundleScripts(
    `<script id="kaching-bundles-config">{"storefrontAccessToken":"${secret}","marketId":"5","n":null}</script>`
  );
  assert.deepEqual(JSON.parse(cfg.replace(/<[^>]+>/g, "")), { storefrontAccessToken: "", marketId: "5", n: null });
});

test("bundleScripts: nothing about a bundle, nothing sent", () => {
  assert.deepEqual(bundleScripts("<html><script>var a = 1</script><p>Lamp</p></html>"), []);
  assert.deepEqual(bundleScripts(""), []);
});

test("bundleScripts: never more than the limit, and what is left out reads as unreadable", () => {
  const big = DEAL("11", `{"x":"${"a".repeat(BUNDLE_SCRIPTS_MAX)}"}`);
  const small = '<script id="kaching-bundles-config">{"productId":11}</script>';
  const parts = bundleScripts(`<html>${small}${big}${DEAL("11", '{"id":"fits"}')}</html>`);
  const all = parts.join("\n");
  assert.ok(all.length <= BUNDLE_SCRIPTS_MAX, String(all.length));
  assert.ok(all.includes('"fits"'));
  assert.ok(all.includes('<script class="kaching-bundles-deal-block-settings">{</script>'));
});

test("bundleScripts: a page full of one long word is read quickly", () => {
  const started = Date.now();
  bundleScripts(`<script>window.FastBundleConf="${"token".repeat(200_000)}"</script>`);
  bundleScripts(`<script>window.FastBundleConf="${"A".repeat(1_000_000)}"</script>`);
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
});

test("looksLikeShopifyPage: a bot check is not the shop's page", () => {
  assert.equal(looksLikeShopifyPage('<html><script>Shopify.shop = "x.myshopify.com";</script></html>'), true);
  assert.equal(looksLikeShopifyPage('<html><img src="https://cdn.shopify.com/a.jpg"></html>'), true);
  assert.equal(looksLikeShopifyPage("<html><title>Just a moment...</title></html>"), false);
  assert.equal(looksLikeShopifyPage(""), false);
});
