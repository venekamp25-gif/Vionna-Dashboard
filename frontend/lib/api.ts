/**
 * API client — talks to the Python Flask backend.
 *
 * Backend URL is configurable via NEXT_PUBLIC_BACKEND_URL env var so we can
 * point at localhost during dev and a real server (DigitalOcean droplet) in prod.
 */
import {
  BODY_TEXT_THIN,
  bodyHtmlText,
  fetchPageHtmlFromBrowser,
  fetchProductJsonFromBrowser,
} from "./browserScrape";
import type { ClaudeCheck } from "./claudeStatus";
import type { BundleTier } from "./lightBundle";
import type { ClaimReport } from "./lightClaims";
import type {
  LightBrief,
  LightBundleRead,
  LightNameIdea,
  LightPageName,
  LightPublishResult,
  LightStoreKey,
  LightTypes,
  ServerContent,
} from "./lightDraft";
import type { LightHints } from "./lightImport";
import type { NameStoreStatus } from "./lightNames";
import type { SsStoreSummary, SsByAction } from "./spyShield";
import type { TypeCheck } from "./typeCheck";

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL?.replace(/\/+$/, "") || "http://localhost:5000";

/** Is deze fout "je sessie is weg" en niet "het netwerk hikte even"?
 *
 *  Een poll-lus moet dat verschil weten. Bij een blip is doorpollen juist goed:
 *  de job loopt server-side door en komt terug. Bij een verlopen sessie is
 *  doorpollen zinloos en vooral STIL — de publiceer-lus zou 25 minuten blijven
 *  draaien op een deur die dicht blijft. `call()` gooit in dat geval exact
 *  SESSION_EXPIRED_MESSAGE, en alleen nadat een verse hermunt óók niet hielp. */
export function isSessionExpired(e: unknown): boolean {
  return e instanceof Error && e.message === SESSION_EXPIRED_MESSAGE;
}

/** Een fout MET de HTTP-status eraan.
 *
 *  Zonder dit is "deze job bestaat niet (meer)" (404) niet te onderscheiden van
 *  "de droplet is even weg" (502/503/504) of "het geheim staat niet op de
 *  machine" (503 van de poort). Een poll-lus moet dat verschil weten: bij een
 *  404 is de job echt klaar of weg en mag hij stoppen, bij de rest is het een
 *  STORING en mag hij nooit "klaar" melden. De melding zelf blijft exact gelijk,
 *  dus bestaande lezers (en tests die op de tekst letten) merken hier niets van. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** De HTTP-status van een fout, of null als die er niet bij zat (netwerkfout). */
export function apiStatus(e: unknown): number | null {
  return e instanceof ApiError ? e.status : null;
}

/** Dezelfde fout die `call()` gooit bij een dode sessie, voor code die het zelf
 *  moet vaststellen zonder een verzoek te doen -- bijvoorbeeld een poll-lus die
 *  op een BEVROREN momentopname kijkt in plaats van op een antwoord. Zo blijft
 *  er een plek die de tekst kent, en herkent isSessionExpired() hem ook. */
export function sessionExpiredError(): ApiError {
  return new ApiError(401, SESSION_EXPIRED_MESSAGE);
}

/** OAuth start URL for connecting / re-authorising a store's Shopify token (#8). */
export function backendAuthUrl(store: string): string {
  return `${BACKEND_URL}/auth/${store}`;
}

// Short-lived token for the droplet's mutation endpoints (publish / backfill).
// Minted server-side by /api/droplet-token so the secret never reaches the
// browser. Cached and reused across a publish run (which fires many per-variant
// calls) and refreshed well before the 5-minute server-side expiry.
let _dropletToken: { value: string; expiresAt: number } | null = null;

// Friendly message shown when the droplet rejects the session token even after a
// fresh re-mint — almost always a stale tab or a logged-out/expired session.
const SESSION_EXPIRED_MESSAGE =
  "Your session has expired or this page is out of date. Please refresh the page (Ctrl+Shift+R), log in again if needed, and try again.";

// One mint at a time: a page that fires two authed calls at once (list +
// listing on open) used to mint twice, serially, before either call left.
// A failed mint is never cached — the next caller tries again.
let _mintInFlight: Promise<string | null> | null = null;

async function getDropletToken(force = false): Promise<string | null> {
  const now = Date.now();
  if (!force && _dropletToken && _dropletToken.expiresAt > now + 30_000) return _dropletToken.value;
  if (_mintInFlight) return _mintInFlight;
  _mintInFlight = mintDropletToken().finally(() => {
    _mintInFlight = null;
  });
  return _mintInFlight;
}

async function mintDropletToken(): Promise<string | null> {
  const now = Date.now();
  try {
    const res = await fetch("/api/droplet-token", { credentials: "include" });
    if (!res.ok) {
      _dropletToken = null;
      return null;
    }
    const { token } = (await res.json()) as { token?: string };
    if (!token) {
      _dropletToken = null;
      return null;
    }
    _dropletToken = { value: token, expiresAt: now + 4 * 60_000 }; // refresh before the 5-min expiry
    return token;
  } catch {
    _dropletToken = null;
    return null;
  }
}

// Transient backend hiccups — the ~2-3s window while the droplet restarts after a
// self-update, or a brief nip.io DNS blip — surface as a thrown network error
// ("Failed to fetch") or a 502/503/504. For idempotent reads (GET) we retry a
// couple of times with a short backoff so the user doesn't see a spurious
// failure. POSTs are NEVER retried on a network error: a half-completed publish
// must not be silently repeated (would risk duplicate products).
const TRANSIENT_READ_RETRIES = 2; // extra attempts on top of the first, GET only
const isTransientStatus = (s: number) => s === 502 || s === 503 || s === 504;

/** The backend's own `{"error": "..."}` message, if the body carries one. */
function serverErrorMessage(body: string): string | null {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    const msg = typeof parsed?.error === "string" ? parsed.error.trim() : "";
    return msg ? msg.slice(0, 300) : null;
  } catch {
    return null;
  }
}

async function call<T>(
  path: string,
  init?: {
    method?: "GET" | "POST";
    body?: unknown;
    signal?: AbortSignal;
    authed?: boolean;
    /** Error codes that carry an ANSWER (a question back to the operator), so the
     *  body is returned instead of thrown away. A 409 "check these specs" that
     *  only became an alert is why a lamp could not be published at all. */
    answerOn?: number[];
  }
): Promise<T> {
  const fetchOnce = (token: string | null) => {
    const headers: Record<string, string> = {};
    if (init?.body) headers["Content-Type"] = "application/json";
    if (token) headers["X-Droplet-Token"] = token;
    return fetch(`${BACKEND_URL}${path}`, {
      method: init?.method ?? "GET",
      headers: Object.keys(headers).length ? headers : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
      credentials: "include",
      signal: init?.signal,
    });
  };

  const isRead = (init?.method ?? "GET") === "GET";

  // Runs fetchOnce, transparently retrying transient failures for reads only.
  const fetchResilient = async (token: string | null): Promise<Response> => {
    const maxExtra = isRead ? TRANSIENT_READ_RETRIES : 0;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxExtra; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
      // a cancelled request (the user kept typing) must not be retried
      if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      try {
        const r = await fetchOnce(token);
        if (isRead && isTransientStatus(r.status)) {
          // Status meegeven: een lus mag een 503 nooit voor "klaar" aanzien.
          lastErr = new ApiError(r.status, `HTTP ${r.status}`);
          continue; // server briefly unavailable (e.g. restarting) — retry
        }
        return r;
      } catch (e) {
        if (init?.signal?.aborted) throw e; // caller cancelled — never retry
        lastErr = e; // network error ("Failed to fetch") — retry (reads only)
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  };

  let res: Response;
  if (init?.authed) {
    res = await fetchResilient(await getDropletToken());
    // A 401 means the gate rejected the token (missing/expired/stale cache).
    // Re-mint a fresh token once and retry before surfacing an error — this
    // transparently recovers an expired session token mid-publish.
    if (res.status === 401) {
      const fresh = await getDropletToken(true);
      if (fresh) res = await fetchResilient(fresh);
    }
    if (res.status === 401) {
      throw new ApiError(401, SESSION_EXPIRED_MESSAGE);
    }
  } else {
    res = await fetchResilient(null);
  }

  if (!res.ok && !init?.answerOn?.includes(res.status)) {
    const text = await res.text().catch(() => "");
    // The backend already translates what it can into a sentence a colleague can
    // act on ("Higgsfield account is out of credits…"). Show THAT, not the JSON
    // envelope around it — during bug #42 the real reason was in the response
    // body the whole time and nobody could read it past the `{"error":"…` blob.
    throw new ApiError(res.status, serverErrorMessage(text) ?? `API ${path} → ${res.status}: ${text.slice(0, 200)}`);
  }
  return res.json() as Promise<T>;
}

/** Haal een bestands-route op MET het droplet-token en geef de bytes aan de
 *  browser als download.
 *
 *  Een `<a download href=...>` kan geen header meesturen. Bij een gepoorte route
 *  betekent dat niet alleen een 401, maar ook een NAVIGATIE weg van de pagina:
 *  de hele werkbank (scan, filters, gekozen type) is dan weg. Daarom halen we
 *  het bestand hier zelf op - zelfde token en zelfde 401-hermunt als `call()` -
 *  en bieden we het aan als blob. Bij een fout gooien we, zodat de knop een
 *  melding kan tonen en de pagina blijft staan. */
async function downloadAuthed(path: string, fallbackName: string): Promise<void> {
  const once = (token: string | null) =>
    fetch(`${BACKEND_URL}${path}`, {
      headers: token ? { "X-Droplet-Token": token } : undefined,
      credentials: "include",
    });

  let res = await once(await getDropletToken());
  if (res.status === 401) {
    const fresh = await getDropletToken(true);
    if (fresh) res = await once(fresh);
  }
  if (res.status === 401) throw new ApiError(401, SESSION_EXPIRED_MESSAGE);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      serverErrorMessage(text) ?? `API ${path} \u2192 ${res.status}: ${text.slice(0, 200)}`
    );
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filenameFromDisposition(res.headers.get("Content-Disposition")) || fallbackName;
  a.click();
  URL.revokeObjectURL(url);
}

/** De bestandsnaam die de server zelf al zet (markt + datum), zodat de download
 *  net zo heet als voorheen. Schuine strepen eruit: een naam uit een header mag
 *  nooit een pad worden. */
function filenameFromDisposition(header: string | null): string | null {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header || "");
  const naam = m?.[1]?.trim();
  if (!naam) return null;
  try {
    return decodeURIComponent(naam).replace(/[/\\]/g, "_");
  } catch {
    return naam.replace(/[/\\]/g, "_");
  }
}

// ── Types matching server.py responses ──

// ── Spy Shield (v1.314.0) ──

/** One order whose session landed on a path that carried a block-tier signal. */
export interface SpyShieldBuyer {
  store: string;
  order_name: string;
  created_at: string;
  landing_site: string;
  matched_reason: string;
  matched_at: string;
  /** ss_mode of the matched record: in "monitor" the buyer saw the normal page
   *  (would have got the 502 in Block); in "block" the block did not stop them. */
  matched_mode?: string;
}

export interface SpyShieldSummary {
  /** Whether SPY_SHIELD_BEACON_TOKEN exists on the droplet. */
  configured: boolean;
  /** Full beacon URL (carries the token); null when unconfigured or when the
   *  caller came in via X-Notify-Token (master-dashboard needs numbers only). */
  beacon_url: string | null;
  days: number;
  store: string;
  generated_at: string;
  store_names: Record<string, string>;
  stores: Record<string, SsStoreSummary>;
  totals: {
    total: number;
    by_action: SsByAction;
    /** Browser-DAYS: the hash rotates daily, so one browser counts once per day. */
    unique_browsers: number;
    repeat_hits: number;
    pt_alarm: number;
    pt_last_at?: string | null;
    /** True only when preview-theme records are a real share (> 5 % or > 10) AND recent (< 2 days). */
    pt_alarm_active?: boolean;
    block_tier_hits: number;
    utm_hits?: number;
    last_hit_at: string | null;
  };
  buyers_flagged: {
    supported_stores: string[];
    /** null = at least one requested Vionna store could not be checked. */
    count: number | null;
    orders: SpyShieldBuyer[];
    orders_checked: Record<string, number | null>;
    note: string;
    /** Distinct browser hashes behind the matched records — "all N from 1 browser" = look at the raw log first. */
    matched_browsers?: number;
    block_tier_browsers?: number;
  };
  /** Drop counters since server start: token (old/wrong URL pasted somewhere),
   *  off (kill switch), rate_ip / rate_day (flood protection), full (log at
   *  size cap), size / json / shape / error (malformed posts). */
  dropped: Record<string, number>;
  accepted_since_start: number;
  log_full?: boolean;
  limits?: { per_ip_min: number; per_ip_day: number; per_day: number; retention_days: number };
}


/** One variant judged on cost-of-goods versus its CURRENT selling price. */
export interface CogsRow {
  store: string;
  variant_id: string;
  product_id?: string;
  title?: string;
  shopify_title?: string;
  variant_title?: string;
  handle?: string;
  currency?: string | null;
  cost: number;
  price: number;
  /** Basis the ratio was computed on: the realised price where we know it,
   *  otherwise the Shopify list price. */
  net_price: number;
  /** What the percentage was judged on. "realised" means customers actually
   *  paid less than the list price (Kaching bundle at The Light Supplier), so
   *  the list price would flatter the margin. */
  price_basis?: "list" | "realised";
  /** Actually received per unit, revenue-weighted over the sampled orders. */
  realised_price?: number | null;
  realised_orders?: number | null;
  realised_units?: number | null;
  /** The bundle ladder: units bought -> price per unit. Makes the deal visible. */
  staffel?: Record<string, number> | null;
  /** The old ratio, on the list price. Kept alongside so a changed number can
   *  always be explained. */
  pct_list?: number | null;
  /** The purchase price the ratio was computed with. */
  cost_used?: number;
  /** "opgave" = supplied by hand because the source is unreliable for this
   *  product (e.g. one Shopify unit is a 5-pack). Must never read as measured. */
  cost_basis?: "gemeten" | "opgave";
  /** One row per bundle tier: what it costs, what it earns, what it should be. */
  tiers?: CogsTier[];
  /** Which tiers sit above the threshold — the actionable unit. */
  tiers_over?: number[];
  /** Altijd 0: er wordt geen BTW afgedragen (dropshipping). Blijft in de
   *  uitvoer staan zodat er niets hoeft te veranderen; niet gebruiken om
   *  een netto prijs af te leiden. */
  vat: number;
  ratio: number;
  pct: number;
  over: boolean;
  suggested_price?: number | null;
  suggested_pct?: number | null;
  suggested_compare_at?: number | null;
  compare_at?: number | null;
  seen?: number;
  last_order?: string;
  /** 'measured' = a real supplier quote for THIS store. 'estimated_from_fi' =
   *  derived from the Finnish quote for the same product, because DK/FR run
   *  through Fillbox which reports no per-product cost. Never blur the two. */
  cost_source?: "measured" | "estimated_from_fi";
  estimated?: boolean;
  estimate_basis?: string;
}

/** A PRODUCT (all its sizes collapsed). You price a product, not a size — one
 *  dress showed up as 123 separate alerts before this grouping existed. */
export interface CogsProduct extends Omit<CogsRow, "variant_id" | "variant_title"> {
  variants: {
    variant_id: string;
    variant_title?: string;
    price?: number;
    compare_at?: number | null;
  }[];
  variant_count: number;
  /** Lowest price across sizes — the tightest margin, so that is what we judge. */
  price: number;
  price_max?: number;
  price_varies?: boolean;
}

/** One rung of a Kaching bundle ladder, e.g. "4 for 79,95". */
export interface CogsTier {
  units: number;
  price_per_unit: number;
  tier_total: number;
  /** Purchase price per unit for THIS tier — it drops with volume too. */
  cost_per_unit: number;
  /** False when we fell back to the single-unit cost for this tier. */
  cost_measured: boolean;
  pct: number;
  over: boolean;
  /** The supplier's unit does not match Shopify's, so this ratio is unreliable. */
  unit_suspect: boolean;
  /** Only set for a tier that is actually over the threshold. */
  needed_per_unit?: number | null;
  needed_total?: number | null;
}

export interface CogsOverview {
  configured?: boolean;
  error?: string;
  detail?: string;
  scope?: string;
  days?: number;
  counted?: number;
  rows?: CogsRow[];
  /** Variant rows collapsed per product — what the table and Slack use. */
  products?: CogsProduct[];
  alerts?: CogsProduct[];
  unknown_count?: number;
  price_errors?: Record<string, string>;
  /** Tellers, plus `stale`: een TEKST die zegt dat de ophaal niet compleet
   *  of niet vers was. Die moet altijd zichtbaar zijn -- anders leest een
   *  half rapport als een gezond rapport. */
  stats?: Record<string, number | string>;
  estimated_rows?: number;
  /** Stores where a real supplier quote was found. DK/FR run through Fillbox,
   *  which reports no per-product cost, so they are absent here even though
   *  they do appear in `products` with an estimate. */
  stores_with_costs?: string[];
  /** Stores whose Shopify config lives on the report host itself. Prices for the
   *  others are read through the droplet, so this is NOT the list of covered
   *  stores — do not present it as one. */
  stores_configured_here?: string[];
  /** Wanneer deze cijfers zijn uitgerekend. De tab leest een OPSLAG, dus dit is
   *  niet "nu" — daarom staat het altijd op het scherm. */
  generated_at?: string | null;
  age_seconds?: number;
  stale?: boolean;
  /** Er wordt op dit moment in de achtergrond een verse berekening gemaakt. */
  refreshing?: boolean;
  max_age_seconds?: number;
  /** De laatste poging tot bijwerken mislukte; de cijfers hierboven zijn de
   *  laatste die WEL lukten. Twee dingen los van elkaar: hoe oud zijn ze, en
   *  doet het bijwerken het nog. */
  refresh_error?: string | null;
  refresh_error_at?: string | null;
  estimate_info?: {
    fi_reference_items?: number;
    matched?: number;
    note?: string;
    errors?: Record<string, string>;
  };
}

export interface BackendStatus {
  dk: boolean;
  fr: boolean;
  fi: boolean;
  /** There is a Claude key. Whether Claude answers is `claude` (see claudeStatus.ts). */
  anthropic: boolean;
  /** What the daily check found; missing on a server from before v1.334. */
  claude?: ClaudeCheck;
}

export interface ScrapedProduct {
  product?: {
    id?: number;
    title?: string;
    vendor?: string;
    handle?: string;
    /** Competitor's own description HTML (from the Shopify .json). Source of truth
     *  for fabric claims: fabric keywords are only offered/used when the competitor
     *  names that fabric here or in the title. */
    body_html?: string;
    /** The competitor's own product type and tags (Shopify .json) — the import
     *  type check compares them with the title (Carina, v1.324). */
    product_type?: string;
    tags?: string | string[];
    options?: { name: string; values: string[]; position?: number }[];
    variants?: {
      id?: number;
      option1?: string | null;
      option2?: string | null;
      option3?: string | null;
      price: string;
      featured_image?: { id?: number; src?: string; variant_ids?: number[] } | null;
    }[];
    images?: {
      id?: number;
      src: string;
      variant_ids?: number[];
      position?: number;
    }[];
  };
  /** Competitor's size chart scraped from the product page (headers + rows of cm
   *  values), or null when none was found. Headers are localised at publish. */
  size_chart?: SizeChart | null;
  /** 'found' = chart read; 'unread' = a chart clearly EXISTS but we couldn't read
   *  it (unknown app etc.) — worker can flag it; 'none' = genuinely no chart. */
  size_chart_status?: "found" | "unread" | "none";
  /** The product's own text read from its PAGE when the .json body_html was
   *  empty/thin (theme-section shops): meta/og/JSON-LD description + the visible
   *  text of <main> minus nav, footer, other-product cards and widgets. */
  page_text?: string | null;
  /** 'json' = body_html was fine; 'page' = page text filled the gap; otherwise
   *  why the page could not be read ('rate_limited', 'http_403', 'empty'…). */
  page_text_status?: string;
  /** What tipped us off that an unread chart exists (e.g. "SizeFox app"). */
  size_chart_hint?: string | null;
  error?: string;
}

/** A scraped size chart: column headers + measurement rows (e.g. ["XS","92 cm","88 cm"]). */
export interface SizeChart {
  headers: string[];
  rows: string[][];
}

/** Today's size-chart verdict for a competitor page, re-asked for a draft that
 *  still carries the one its own import produced. Same three fields as the
 *  scrape, so a stale verdict can be replaced field for field. */
export interface SizeChartRecheck {
  size_chart: SizeChart | null;
  size_chart_status: "found" | "unread" | "none";
  size_chart_hint: string | null;
}

export interface NamesResponse {
  names: string[];
  error?: string;
  /** False when the store has more products than the endpoint pages through --
   *  the list is then truncated and must not be treated as complete. */
  complete?: boolean;
}

export interface GenerateResponse {
  description?: string;
  meta_description?: string;
  m_title_specs?: string;
  /** Garment-length concepts the copy states that the competitor's source never
   *  did (e.g. ["long"] when the dress is knee-length). Warn-only — the reviewer
   *  decides. Empty/absent when nothing was invented. */
  unverified_length?: string[];
  /** The SEO line still names another type than the one the import settled on
   *  (after one retry) — the category it names. Warn-only. */
  type_mismatch?: string;
  error?: string;
}

export type GenerateField = "description" | "meta_description" | "m_title_specs";

export interface HiggsfieldResponse {
  /** OUR urls (`/api/hf_media/...`), not Higgsfield's. The backend downloads
   *  every result at generation time and serves the bytes itself, because a
   *  Higgsfield CDN URL can be dead by the time we publish — bug #46. */
  urls?: string[];
  prompt_used?: string;
  /** How many images the CLI produced. */
  generated?: number;
  /** How many of those could not be downloaded and were therefore dropped. */
  unreachable?: number;
  /** Reference images the backend could not load and therefore skipped (the
   *  first one — background / our model — is never skipped: the call fails). */
  missing_refs?: string[];
  error?: string;
}

export interface PublishResponse {
  success: boolean;
  collection_id?: number;
  collection_url?: string | null;
  products_created?: number;
  product_ids?: number[];
  product_urls?: string[];
  metafield_errors?: string[];
  error?: string;
}

export interface PublishStartStoreResponse {
  /** Human-readable reason when `error` is "siblings_collision". */
  message?: string;
  collision?: {
    existing_type?: string;
    existing_class?: string;
    incoming_type?: string;
    incoming_class?: string;
    count: number;
  };
  success: boolean;
  collection_id?: number | null;
  actual_handle?: string;
  collection_url?: string | null;
  reused?: boolean;
  error?: string;
}

export interface HistoryEntry {
  timestamp: string;            // ISO UTC
  store: "dk" | "fr" | "fi";
  product_name: string;
  color: string;
  product_id?: number | null;
  product_url?: string | null;
  /** Competitor URL this product was imported from — internal admin only,
   *  never in the Shopify feed/metafields (Google Merchant policy). */
  source_url?: string | null;
  collection_handle?: string | null;
  image_count?: number;
  metafield_errors?: string[];
}

export interface PublishCreateVariantResponse {
  success: boolean;
  product_id?: number;
  product_url?: string;
  metafield_errors?: string[];
  error?: string;
  /** True only if the product was actually flipped to LIVE (status=active). False when
   *  activate wasn't requested, the flip failed, or the product was reused (retry). */
  activated?: boolean;
  /** True when an existing product at this handle was reused (retry/dedup), not created. */
  reused?: boolean;
}

// ── Keyword / SEO backfill (regenerate copy for already-listed products) ──
export interface BackfillColour {
  id: string;
  handle: string;
  color: string;
  status: string;
}
export interface BackfillGroup {
  /** Grouping key (theme.siblings handle, or title). Stable id for one dress. */
  key: string;
  product_name: string;
  image: string;
  siblings_handle: string;
  /** Every colour-product id of this dress — copy is written to all of them. */
  product_ids: string[];
  colours: BackfillColour[];
  /** True when every colour-product carries the custom.keyword_backfilled marker. */
  handled: boolean;
  /** Date the marker was set (when handled), e.g. "2026-06-19". */
  backfilled_at?: string;
  current: {
    description_html: string;
    description_text: string;
    meta_description: string;
    m_title_specs: string;
  };
}
export interface BackfillListResponse {
  store: "dk" | "fr" | "fi";
  total_products: number;
  total_dresses: number;
  groups: BackfillGroup[];
  error?: string;
}
export interface BackfillApplyResponse {
  store: string;
  applied: number;
  failed: number;
  results: { id: string; ok: boolean; errors: string[] }[];
  error?: string;
}

// ── Catalogue maintenance background jobs ──
export type CatalogJobType =
  | "bold_cleanup"
  | "channels"
  | "cutline"
  | "dedup"
  | "relink"
  | "fix_titles_scan"
  | "fix_titles_apply"
  | "fix_flagged";
export interface CatalogJob {
  id: string;
  type: CatalogJobType;
  store: "dk" | "fr" | "fi";
  status: "running" | "done" | "error";
  total: number | null;
  processed: number;
  changed: number;
  skipped: number;
  errors: string[];
  summary: string;
  started_at: string;
  finished_at: string | null;
  error?: string;
}

// ── Public API ──
export const api = {
  status: () => call<BackendStatus>("/api/status"),

  /** Classify the source store of a product URL (dropshipper / own-stock / unknown)
   *  by parsing its shipping policy. Used to warn at the import step. */
  classifyShipping: (url: string) =>
    call<{
      label: "Dropshipper" | "Eigen voorraad" | "Mogelijk eigen merk" | "Onbekend";
      detail: string;                                   // "7-14d"
      source:
        | "structured" | "policy" | "policy-js" | "llm" | "llm-sonnet" | "vision"
        | "manual-blocklist" | "brand-signals" | "none";
      confidence: "high" | "medium" | "low" | "none";
      /** SimilarWeb market-size gate (DSA rule: visits × 2% × AOV ≥ €300k/mo).
       *  null when the check itself couldn't run (no token / actor error). */
      traffic?: {
        visits: number;
        est_monthly_eur: number;
        market_ok: boolean;
        threshold_eur: number;
      } | null;
      /** €25-minimum check (scraper rule): price in EUR (null = unknown) + pass flag. */
      price_eur?: number | null;
      price_ok?: boolean;
      min_price_eur?: number;
      error?: string;
    }>(`/api/classify_shipping?url=${encodeURIComponent(url)}`),

  /** Post-publish verification: re-read created products and confirm images /
   *  cutline / sales channels / variants. Also used by the catalog-audit panel. */
  verifyProducts: (store: "dk" | "fr" | "fi", product_ids: (number | string)[]) =>
    call<{
      products: {
        id: string; title: string; status: string;
        images: number; cutline: string; channels: number; variants: number;
        issues: { level: "warn" | "fail"; msg: string }[];
      }[];
      error?: string;
    }>("/api/verify_products", { method: "POST", body: { store, product_ids } }),

  /** Re-attempt the auto-fixable post-publish issues. Gated.
   *
   *  Re-publishes to the sales channels, and — when `images_by_product` is
   *  supplied — re-attaches photos to any of those products that has none.
   *  Without the URLs the backend has nothing to attach, which is why this
   *  button used to be a dead end for "No images attached" (#43/#44/#45). */
  retryFix: (
    store: "dk" | "fr" | "fi",
    product_ids: (number | string)[],
    images_by_product?: Record<string, string[]>
  ) =>
    call<{
      success: boolean;
      fixed: number;
      images_attached?: number;
      errors: string[];
      error?: string;
    }>("/api/retry_fix", {
      method: "POST",
      body: { store, product_ids, images_by_product },
      authed: true,
    }),

  /** Catalogue audit (#2): scan a store for missing cutlines / images, duplicate
   *  products, and active-but-off-channel products. */
  auditCatalog: (store: "dk" | "fr" | "fi") =>
    call<{
      store: string;
      total: number;
      missing_cutline: { count: number; samples: string[] };
      no_images: { count: number; samples: string[] };
      not_on_channels: { count: number; samples: string[] };
      duplicates: { count: number; groups: { base: string; handles: string[] }[] };
      error?: string;
    }>(`/api/audit?store=${store}`),

  /** System health for the admin panel (#7): version, per-store auth, keys, backups. */
  health: () =>
    call<{
      version: string;
      stores: Record<"dk" | "fr" | "fi", boolean>;
      anthropic: boolean;
      claude_models?: ClaudeCheck;
      higgsfield_cli: boolean;
      /** Installed CLI version — "" when the binary is missing or silent. */
      higgsfield_cli_version?: string;
      /** Would a generation succeed RIGHT NOW? A present CLI is not enough — it
       *  also needs a live session and a selected workspace, and both have
       *  failed silently before (2026-08-22: 8 blank errors, a day lost). */
      higgsfield_ready?: boolean | null;
      /** Plain-language reason when higgsfield_ready is false. */
      higgsfield_reason?: string | null;
      /** Last MEASURED generate (/api/selftest?what=higgsfield); health never starts one. */
      higgsfield_generate?: {
        status: "ok" | "failing" | "unknown";
        reason: string;
        checked_seconds_ago: number | null;
      };
      backups: { count: number; last: string };
    }>("/api/health"),

  /** Trigger an on-demand local backup snapshot (#9). */
  backupNow: () =>
    call<{ success: boolean; path: string }>("/api/backup_now", { method: "POST", authed: true }),

  /** Download an off-droplet data backup (publish history + bug reports) (#9). */
  exportData: () =>
    call<{ exported_at: string; publish_history: unknown[]; bug_reports: unknown[] }>(
      "/api/export_data",
      { authed: true }
    ),

  scrape: (url: string) =>
    call<ScrapedProduct>("/api/scrape", { method: "POST", body: { url }, authed: true }),

  /**
   * Manual-paste fallback for shops whose Cloudflare / WAF blocks our scraper.
   * The user opens /products/<handle>.json in their own browser, copies the JSON,
   * and pastes it here. Same product shape as /api/scrape — minus sibling-discovery
   * (which would need the HTML page).
   */
  scrapeManual: (rawJson: string, source: "paste" | "browser" = "paste", html?: string) =>
    call<ScrapedProduct & { source?: string }>(
      "/api/scrape_manual",
      { method: "POST", body: { json: rawJson, source, ...(html ? { html } : {}) }, authed: true }
    ),

  /**
   * Zero-click fallback when a shop refuses our server (429 / anti-bot wall):
   * fetch the product .json from THIS browser (the worker's residential IP,
   * which the shop answers) and validate it through /api/scrape_manual. Never
   * throws: `{product}` on success, `{error}` with the reason otherwise so the
   * caller can fall through to the manual paste with a true sentence.
   */
  scrapeFromBrowser: async (url: string): Promise<ScrapedProduct & { source?: string }> => {
    const r = await fetchProductJsonFromBrowser(url);
    if (!r.ok) return { error: r.reason };
    // Theme-section shops keep the description on the PAGE, not in the .json
    // (aorabrand.co). Shopify serves the page cross-origin too, so read it as
    // well when the .json body is thin — best effort, never a reason to fail.
    let html: string | undefined;
    try {
      const parsed = JSON.parse(r.json) as { product?: { body_html?: string }; body_html?: string };
      const bodyHtml = parsed?.product?.body_html ?? parsed?.body_html ?? "";
      if (bodyHtmlText(bodyHtml).length < BODY_TEXT_THIN) {
        const h = await fetchPageHtmlFromBrowser(url);
        if (h.ok) html = h.html;
      }
    } catch {
      /* the server validates the JSON; a page we could not read just means no page text */
    }
    try {
      const m = await api.scrapeManual(r.json, "browser", html);
      if (m.error || !m.product) return { error: m.error || "the server rejected the product JSON" };
      return m;
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  },

  /**
   * Re-ask the backend what it makes of a competitor page's size chart NOW.
   * A draft stores the verdict from the moment it was imported, so a reader
   * shipped since then never reaches it — the review step would go on offering
   * "Notify" for a chart the current code can read, or knows isn't there (bug #58).
   */
  sizeChartRecheck: (url: string) =>
    call<SizeChartRecheck>(
      "/api/size_chart_recheck",
      { method: "POST", body: { url }, authed: true }
    ),

  names: (store: "dk" | "fr" | "fi") =>
    call<NamesResponse>("/api/names", { method: "POST", body: { store }, authed: true }),

  generate: (params: {
    store: "dk" | "fr" | "fi";
    product_name: string;
    product_title: string;
    keywords: string[];
    /** Regenerate only this one field. When omitted, all three fields are generated. */
    only_field?: GenerateField;
    /** Existing values for the OTHER fields, so partial regenerations stay consistent. */
    current_description?: string;
    current_meta_description?: string;
    current_m_title_specs?: string;
    /**
     * Optional list of full product descriptions the user marked as tone references —
     * Claude uses them as style anchors (length, voice, bullet structure).
     */
    tone_references?: string[];
    /** Competitor's own product info (title + description, plain text). When sent,
     *  the backend strips fabric keywords the competitor never mentions — never
     *  claim cashmere when the dress is wool/polyester. */
    source_text?: string;
    /** The type the import settled on (v1.324): the copy is always about it. */
    product_type?: string;
    garment_category?: string | null;
    /** Competitor fields that described ANOTHER product — never shown to the writer. */
    type_source_misleading?: string[];
  }) => call<GenerateResponse>("/api/generate", { method: "POST", body: params, authed: true }),

  /** Import type check (v1.324): what IS this product? The competitor's own
   *  title / product type / tags / sizes, and its photos when those disagree. */
  resolveType: (params: {
    title?: string;
    handle?: string;
    description?: string;
    product_type?: string;
    tags?: string | string[];
    options?: { name: string; values: string[] }[];
    images: string[];
    guess: string;
  }, signal?: AbortSignal) => call<TypeCheck>("/api/resolve_type", { method: "POST", body: params, authed: true, signal }),

  /** Translate colour-variant names into a store's language. Dedicated (not folded
   *  into /api/generate) so the model returns them reliably. Response `colors` is
   *  always the same length + order as the request, falling back to the input value
   *  for any colour it couldn't place. Throws (with the reason) when Claude gave no
   *  usable answer. */
  translateColors: (params: { store: "dk" | "fr" | "fi"; colors: string[] }) =>
    call<{ colors: string[]; error?: string }>("/api/translate_colors", {
      method: "POST",
      body: params,
      authed: true,
    }),

  /** Auto keyword research (DataForSEO) per market, from the product. Derives
   *  local-language seeds (Claude) → keyword ideas + monthly search volume per
   *  store. DORMANT until DATAFORSEO_LOGIN/PASSWORD are set on the server →
   *  returns { configured: false } and callers keep the manual/legacy keywords. */
  researchKeywords: (params: {
    /** Fashion markets (dk/fr/fi) or Home Decor markets (nl/de/com). The backend
     *  branches the seed + cleaner prompts on the market's vertical — mixing the
     *  two in one call would frame lamps as womenswear. */
    stores: ("dk" | "fr" | "fi" | LightStore)[];
    product_name: string;
    competitor_title: string;
    /** Fashion: the category the import settled on (dress, pants…); Home Decor: the lamp type. */
    category?: string;
    /** Fashion: the product-type word ("trousers") the seeds are anchored on. */
    product_type?: string;
    description?: string;
    /** Seeds per market from the import-time understanding (Home Decor). When
     *  given, these replace the LLM-derived seeds for that market: they come
     *  from the competitor's own text, so they describe THIS product. */
    seed_terms?: Partial<Record<string, string[]>>;
    /** Home Decor: the product's power source from the brief ('socket',
     *  'rechargeable', …). Keywords claiming another one are dropped. */
    power?: string;
    min_volume?: number;
    limit?: number;
  }) =>
    call<{
      configured: boolean;
      message?: string;
      seeds?: Partial<Record<"dk" | "fr" | "fi" | LightStore, string[]>>;
      results?: Partial<
        Record<
          "dk" | "fr" | "fi" | LightStore,
          {
            seeds: string[];
            min_volume?: number;
            recommended_count?: number;
            keywords: {
              keyword: string;
              volume: number | null;
              cpc: number | null;
              competition: string | null;
              intent: string | null;
              recommended?: boolean;
              score?: number;
              seasonality?: {
                peak_month?: string;
                trough_month?: string;
                push_from_month?: string;
                trend?: string;
                seasonal?: boolean;
              } | null;
            }[];
          }
        >
      >;
    }>("/api/research_keywords", { method: "POST", body: params, authed: true }),

  /** Standalone niche keyword research (the DSA strategy): trending high-volume
   *  fashion keywords for a market, with seasonality. Gated (costs API credits). */
  keywordResearchNiche: (params: {
    store: "dk" | "fr" | "fi";
    product_type?: string;
    min_volume?: number;
    target_count?: number;
  }) =>
    call<{
      configured: boolean;
      store?: string;
      product_type?: string;
      seeds?: string[];
      min_volume?: number;
      found?: number;
      recommended_count?: number;
      keywords?: {
        keyword: string;
        volume: number | null;
        cpc: number | null;
        competition: string | null;
        intent: string | null;
        seed?: string;
        recommended?: boolean;
        score?: number;
        seasonality: {
          peak_month?: string;
          trough_month?: string;
          push_from_month?: string;
          trend?: string;
          seasonal?: boolean;
        } | null;
      }[];
      /** Per-seed upstream failures (bad credentials, no balance, rate limit).
       *  The backend has always returned these; showing them is what stops a
       *  dead DataForSEO account from reading as "no keywords found". */
      errors?: { error?: string; code?: number | string | null }[];
    }>("/api/keyword_research_niche", { method: "POST", body: params, authed: true }),

  /** "What to list": product-TYPE view for a market — each type has an English
   *  label + localized term + demand/season + its top keywords. Gated. */
  whatToList: (params: { store: "dk" | "fr" | "fi" | LightStore; per_type?: number; force?: boolean }) =>
    call<{
      configured: boolean;
      store?: string;
      per_type?: number;
      count?: number;
      from_cache?: boolean;
      cached_at?: string;
      cache_age_seconds?: number;
      recent_total?: number;
      recent_window_days?: number;
      recent_counts?: Record<string, number>;
      live_counts?: Record<string, number>;
      /** Keywords dropped by the deterministic men/kids guard. */
      audience_dropped?: number;
      /** false = the brand/menswear LLM cleaner fell open; this list is RAW. */
      clean_ok?: boolean;
      clean_why?: string;
      types?: {
        seed: string;
        label: string;
        volume: number | null;
        intent: string | null;
        recommended?: boolean;
        /** Meets the DSA-doc step-1 bar: >= 20k monthly searches. */
        meets_doc_volume?: boolean;
        score?: number;
        category?: string | null;
        recent_listed?: number;
        total_live?: number;
        bucket?: "now" | "soon" | "evergreen" | "off";
        seasonality?: {
          peak_month?: string;
          trough_month?: string;
          push_from_month?: string;
          trend?: string;
          seasonal?: boolean;
        } | null;
        keywords: {
          keyword: string;
          volume: number | null;
          intent: string | null;
          seasonality?: {
            peak_month?: string;
            trough_month?: string;
            push_from_month?: string;
            trend?: string;
            seasonal?: boolean;
          } | null;
        }[];
      }[];
    }>("/api/what_to_list", { method: "POST", body: params, authed: true }),

  /** Whether DataForSEO keyword research is configured on the server (non-secret). */
  keywordResearchStatus: () =>
    call<{ configured: boolean; login_hint?: string }>("/api/keyword_research_status", {
      method: "GET",
    }),

  /** Save DataForSEO API credentials to the server .env (gated). The values are
   *  written server-side and never returned; only { ok, configured } comes back. */
  saveDataforseoCredentials: (params: { login: string; password: string }) =>
    call<{ ok?: boolean; configured?: boolean; error?: string }>(
      "/api/save_dataforseo_credentials",
      { method: "POST", body: params, authed: true }
    ),

  /** Scraper-proxy config as the server sees it. Never includes the URL itself —
   *  it carries credentials. Unlike /api/health this tells "no URL set" apart
   *  from "kill switch on". */
  scraperProxyStatus: () =>
    call<{
      configured: boolean;
      enabled: boolean;
      kill_switch: boolean;
      host_hint?: string;
      active: boolean;
      /** Verdict of the LAST real competitor request that used the proxy. True
       *  means traffic is silently going direct right now. */
      proxy_failing?: boolean;
      proxy_failures?: number;
      proxy_requests?: number;
      proxy_last_reason?: string | null;
    }>("/api/scraper_proxy_status", { method: "GET" }),

  /** Save (or clear, with an empty proxy_url) the scraper proxy. Written to the
   *  server .env and applied live — no restart. The URL is never returned. */
  saveScraperProxy: (params: { proxy_url: string; enabled?: boolean }) =>
    call<{
      ok?: boolean;
      configured?: boolean;
      enabled?: boolean;
      host_hint?: string;
      verified?: boolean;
      message?: string;
      error_detail?: string;
      error?: string;
    }>("/api/save_scraper_proxy", { method: "POST", body: params, authed: true }),

  /** Re-run the egress check against the stored proxy. The usual failures are
   *  fixed at the provider, so you want to re-test without re-pasting. */
  testScraperProxy: () =>
    call<{
      ok?: boolean;
      verified?: boolean;
      proxy_ip?: string;
      direct_ip?: string;
      message?: string;
      error_detail?: string;
      error?: string;
    }>("/api/test_scraper_proxy", { method: "POST", authed: true }),

  higgsfield: (params: {
    prompt_type: number;
    product_type: string;
    image_urls: string[];
    count?: number;
    color?: string;
  }) => call<HiggsfieldResponse>("/api/higgsfield", { method: "POST", body: params, authed: true }),

  publish: (params: {
    store: "dk" | "fr" | "fi";
    product_name: string;
    description: string;
    meta_description: string;
    m_title_specs: string;
    price: string;
    compare_at_price?: string | null;
    product_type: string;
    colors: string[];
    siblings_handle: string;
    images?: string[];
    images_by_color?: Record<string, string[]>;
  }) => call<PublishResponse>("/api/publish", { method: "POST", body: params, authed: true }),

  publishStartStore: (params: {
    store: "dk" | "fr" | "fi";
    product_name: string;
    siblings_handle: string;
    /** Lets the backend refuse a siblings collection that already holds a
     *  DIFFERENT garment under this name (409 siblings_collision). */
    product_type?: string;
    /** Operator override: share the collection anyway. */
    force?: boolean;
  }) => call<PublishStartStoreResponse>("/api/publish/start_store", { method: "POST", body: params, authed: true }),

  /** Scan a competitor's best-selling page: ordered top products with type/price/
   *  age + per-category counts. Cached 12h server-side; force=1 rescans. */
  bestsellerScan: (domain: string, force = false) =>
    call<{
      ok: boolean;
      domain?: string;
      url?: string;
      blocked?: string;
      error?: string;
      from_cache?: boolean;
      cache_age_seconds?: number;
      count?: number;
      by_category?: Record<string, number>;
      /** Non-fashion items the scan left OUT (beauty, home, hosiery…), by bucket,
       *  with a few example titles — so "top 19" never silently contains lipstick. */
      dropped?: Record<string, number>;
      dropped_examples?: string[];
      fashion_share?: number | null;
      products?: {
        position: number;
        handle: string;
        title: string;
        url: string;
        image: string | null;
        price: string | null;
        product_type: string;
        published_at: string;
        category: string;
        /** Rough EUR price (TLD currency); null = unknown. price_ok=false → under the €25 minimum. */
        price_eur?: number | null;
        price_ok?: boolean;
        /** Same product is a bestseller at these OTHER scanned stores (multi-store heat signal). */
        also_at?: string[];
      }[];
    }>(`/api/bestseller_scan?domain=${encodeURIComponent(domain)}${force ? "&force=1" : ""}`, {
      authed: true,
    }),

  /** Competitor domains we've imported from before (publish history), most-used first. */
  knownCompetitors: () =>
    call<{ competitors: { domain: string; products: number; last_import: string }[] }>(
      "/api/known_competitors",
      { authed: true },
    ),

  /** What-to-list funnel step 2: competitor stores with LOCAL SimilarWeb traffic
   *  for a market (cached droplet-side, refreshed weekly / via wtlStoresRefresh). */
  // ── Margin watch (COGS) ──
  // The maths runs on master-dashboard (that is where the ServicePoints key
  // lives); the droplet fetches it server-side so the shared secret never
  // reaches the browser. `configured:false` means the link is not set up yet —
  // show that, never an empty table, or "nothing over the threshold" would be
  // indistinguishable from "we could not look".
  cogsOverview: (scope: "daily" | "weekly" = "daily", force = false) =>
    call<CogsOverview>(
      `/api/cogs/overview?scope=${scope}${force ? "&refresh=1" : ""}`,
      { authed: true }
    ),

  // ── Spy Shield ──
  // The beacon log lives on the droplet (backend/spy_shield.jsonl); the summary
  // is the only way to read it and it never carries a browser_key. The beacon
  // URL (with its write token) is NOT a secret: the theme prints it in the
  // source of every storefront page, so it only keeps random scanners out —
  // the per-IP/global rate limits and the append-only, side-effect-free route
  // are the actual protection. That is also why a red tile can be forged by
  // anyone with the URL: the tab shows browser concentration and tells the
  // operator to check the order/raw log before acting.
  spyShieldSummary: (days: 7 | 14 | 30 = 14, store = "all") =>
    call<SpyShieldSummary>(`/api/spy_shield/summary?days=${days}&store=${encodeURIComponent(store)}`, {
      authed: true,
    }),

  /** Mint the beacon token (first time) or rotate it. Rotating invalidates the
   *  URL pasted in all six themes — the page confirms before calling this. */
  spyShieldSetup: (rotate = false) =>
    call<{ ok?: boolean; configured?: boolean; rotated?: boolean; beacon_url?: string | null; error?: string }>(
      "/api/spy_shield/setup",
      { method: "POST", body: { rotate }, authed: true }
    ),

  /** Write new prices. Always send compare_at_price when the product carries a
   *  struck-through price, otherwise the discount badge breaks. */
  pricingApply: (
    store: string,
    updates: { variant_id: string; price: number; compare_at_price?: number }[]
  ) =>
    call<{
      store: string;
      updated: number;
      failed: number;
      results?: { variant_id: string; price?: string; compare_at_price?: string }[];
      errors?: { variant_id: string; error: string }[];
    }>("/api/pricing/apply", { method: "POST", body: { store, updates }, authed: true }),

  wtlStores: (store: "dk" | "fr" | "fi") =>
    call<WtlStoresResponse>(`/api/wtl_stores?store=${store}`, { authed: true }),

  /** Kick a background SimilarWeb refresh over stale store domains (poll via metaJobStatus). */
  wtlStoresRefresh: (force = false) =>
    call<{ job_id?: string; status?: string; error?: string }>("/api/wtl_stores/refresh", {
      method: "POST",
      body: { force },
      authed: true,
    }),

  /** Add a competitor store (domain or URL) to the funnel's store list. The
   *  backend niche-checks it on the spot; a non-fashion store is still added
   *  (warn, never block) but comes back with a `warning`. */
  wtlStoreAdd: (domain: string) =>
    call<{ ok?: boolean; domain?: string; error?: string; niche?: WtlNiche | null; warning?: string | null }>(
      "/api/wtl_stores/add",
      { method: "POST", body: { domain }, authed: true }
    ),

  /** Kick the niche-check job (womenswear or not) for stores without a fresh verdict. */
  wtlStoresNiche: (max = 150) =>
    call<{ job_id?: string; status?: string; error?: string }>("/api/wtl_stores/niche", {
      method: "POST",
      body: { max },
      authed: true,
    }),

  /** Mark a store: 'skip' (not for us), 'later' (snooze `days`, default 14), or
   *  null to clear. Warn-never-block — a marked store is dimmed, never hidden. */
  wtlStoreMark: (domain: string, mark: "skip" | "later" | null, opts?: { note?: string; days?: number }) =>
    call<{ ok?: boolean; mark?: string | null; snooze_until?: string | null; error?: string }>(
      "/api/wtl_stores/mark",
      { method: "POST", body: { domain, mark, ...(opts ?? {}) }, authed: true }
    ),

  /** Stamp "I just looked at this store" — last_import only moves on a publish,
   *  so without this a fruitless visit leaves no trace. Fire-and-forget. */
  wtlStoreOpened: (domain: string) =>
    call<{ ok?: boolean; last_opened_at?: string }>("/api/wtl_stores/opened", {
      method: "POST",
      body: { domain },
      authed: true,
    }),

  /** Manual sourcing judgement: mark/unmark a store as AliExpress-verified source. */
  wtlStoreOverride: (domain: string, override: "ali-verified" | null) =>
    call<{ ok?: boolean; override?: string | null; error?: string }>("/api/wtl_stores/override", {
      method: "POST",
      body: { domain, override },
      authed: true,
    }),

  /** Kick the dropship-check job (shipping policy + brand signals) for unchecked stores. */
  wtlStoresClassify: (max = 10) =>
    call<{ job_id?: string; status?: string; error?: string }>("/api/wtl_stores/classify", {
      method: "POST",
      body: { max },
      authed: true,
    }),

  /** Kick a background Google-discovery run (hunt unknown local fashion stores). */
  wtlDiscover: (markets: ("dk" | "fr" | "fi")[]) =>
    call<{ job_id?: string; status?: string; error?: string }>("/api/wtl_discover", {
      method: "POST",
      body: { markets },
      authed: true,
    }),

  /** Download een van de funnel-CSV's (stores / werklijst / bestsellers van een
   *  winkel).
   *
   *  Dit was een `href`. /api/wtl_export staat sinds 7 dec achter de poort en
   *  een link kan geen token meesturen, dus gaat het bestand nu door
   *  `downloadAuthed`: de pagina blijft staan en een fout wordt een melding in
   *  plaats van een lege tab. Gooit bij een fout. */
  downloadWtlExport: (
    what: "stores" | "products" | "bestsellers",
    store: "dk" | "fr" | "fi",
    opts?: { category?: string; onlyOk?: boolean; domain?: string }
  ) =>
    downloadAuthed(
      "/api/wtl_export" +
        `?what=${what}&store=${store}` +
        (opts?.category ? `&category=${encodeURIComponent(opts.category)}` : "") +
        (opts?.domain ? `&domain=${encodeURIComponent(opts.domain)}` : "") +
        (opts?.onlyOk === false ? "&only_ok=0" : ""),
      `wtl_${what}_${store}.csv`
    ),

  /** Risers + new entrants on known competitors' bestseller pages vs ~a week ago
   *  (droplet-side weekly snapshots; skips products we already imported). Ranked
   *  with the SAME scoring as What-to-list (season + catalogue gap) for `store`. */
  bestsellerMovers: (store: "dk" | "fr" | "fi" = "dk") =>
    call<{
      movers: {
        domain: string;
        signal: "new" | "riser";
        position: number;
        old_position: number | null;
        handle: string;
        title: string;
        url: string;
        image: string | null;
        price: string | null;
        published_at: string;
        category: string;
        score?: number;
        cat_bucket?: "now" | "soon" | "evergreen" | "off" | null;
        cat_recent?: number;
        cat_live?: number;
      }[];
      baseline: string[];
      store?: string;
      season_source?: "what_to_list" | "live_counts" | "none";
      category_context?: Record<string, { bucket: string | null; recent: number; live: number }>;
      checked: number;
      window_days: number;
    }>(`/api/bestseller_movers?store=${store}`, { authed: true }),

  reportBug: (params: {
    title: string;
    description: string;
    page_url?: string;
    reporter_email?: string;
    store?: "dk" | "fr" | "fi";
    screenshot?: string;   // data URL
    /** Snapshot of the current import so import bugs are reproducible. */
    diagnostics?: {
      competitor_url: string | null;
      detected_colors: string[];
      color_count: number;
      sizes: string[];
      selected_stores: string[];
      product_name: string | null;
    };
  }) =>
    // authed since v1.328.0: filing a bug pings Slack and can fire the auto-fix
    // routine, so the droplet no longer takes it from strangers.
    call<{ success: boolean; id?: number; error?: string }>("/api/bug_reports", {
      method: "POST",
      body: params,
      authed: true,
    }),

  backfillSalesChannels: (store: "dk" | "fr" | "fi") =>
    call<{
      store: string;
      targets: string[];
      successes: number;
      failures_count: number;
      failures: { product_id?: number; title?: string; errors?: string[] }[];
      first_failure_error?: string | null;
      error_summary?: Record<string, number>;
      samples_published?: { id: number; title: string; status: string }[];
      error?: string;
      available_publications?: string[];
    }>(`/api/backfill_sales_channels?store=${store}`, { method: "POST", authed: true }),

  recentDescriptions: (params: { store: "dk" | "fr" | "fi"; limit?: number }) => {
    const qs = new URLSearchParams();
    qs.set("store", params.store);
    if (params.limit) qs.set("limit", String(params.limit));
    return call<{
      store: "dk" | "fr" | "fi";
      items: { title: string; handle: string; created_at: string; description: string }[];
      error?: string;
    }>(`/api/recent_descriptions?${qs.toString()}`);
  },

  history: (params?: { limit?: number; store?: "dk" | "fr" | "fi"; product?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.store) qs.set("store", params.store);
    if (params?.product) qs.set("product", params.product);
    const q = qs.toString() ? `?${qs.toString()}` : "";
    // Het pad staat BEWUST in de call en niet in een `const path` erboven:
    // test_de_ui_stuurt_een_token_naar_elke_gepoorte_route knipt dit bestand in
    // stukken op `call<` en eist het pad-literal en `authed: true` in HETZELFDE
    // stuk. Boven de call valt het literal in het vorige stuk en slaat dat
    // vangnet deze route stil over — precies het soort stilte waar het voor is.
    return call<{ entries: HistoryEntry[]; total: number; error?: string }>(
      "/api/history" + q,
      { authed: true },
    );
  },

  publishCreateVariant: (params: {
    store: "dk" | "fr" | "fi";
    product_name: string;
    color: string;
    sizes?: string[];
    /** where the sizes came from (competitor / converted-uk / one-size /
     *  default / shoe-default / manual) — logged with the publish */
    sizes_source?: string | null;
    description: string;
    meta_description: string;
    m_title_specs: string;
    price: string;
    compare_at_price?: string | null;
    product_type: string;
    /** The category the import settled on (v1.324) — the publish uses it instead of
     *  classifying our own copy again (which only repeats a wrong import). */
    category?: string | null;
    images: string[];
    collection_id?: number | null;
    actual_handle: string;
    /** Competitor source URL this product was imported from — logged in publish history. */
    competitorUrl?: string;
    /** Scraped competitor size chart — appended (localised) to the description. */
    size_chart?: SizeChart | null;
    /** Publish LIVE (status=active) instead of draft. Set when "Prepare Meta Ads" is ticked. */
    activate?: boolean;
  }) => call<PublishCreateVariantResponse>("/api/publish/create_variant", { method: "POST", body: params, authed: true }),

  /** Keyword backfill: list a store's products grouped per dress, with current
   *  SEO copy, so keywords can be filled in + copy regenerated for products that
   *  were imported before keyword research. ACTIVE only unless includeDrafts. */
  backfillProducts: (store: "dk" | "fr" | "fi", includeDrafts = false) =>
    call<BackfillListResponse>(
      `/api/backfill/products?store=${store}${includeDrafts ? "&include_drafts=1" : ""}`
    ),

  /** Write regenerated copy to every colour-product of one dress. Pass plain-text
   *  `description` (converted to body_html server-side) OR raw `description_html`
   *  (used to revert to the exact original body). Mutation-gated. */
  backfillApply: (params: {
    store: "dk" | "fr" | "fi";
    product_ids: string[];
    description?: string;
    description_html?: string;
    meta_description?: string;
    m_title_specs?: string;
    /** Tag the product as handled (default true). Pass false to un-mark, e.g. on revert. */
    set_handled?: boolean;
  }) => call<BackfillApplyResponse>("/api/backfill/apply", { method: "POST", body: params, authed: true }),

  /** Start a long-running catalogue-maintenance job (runs in a backend thread so
   *  it can't time out). Returns a job id to poll with catalogJobStatus. */
  catalogJobStart: (store: "dk" | "fr" | "fi", job_type: CatalogJobType) =>
    call<{ job_id: string; status: string; error?: string }>("/api/catalog_job/start", {
      method: "POST",
      body: { store, job_type },
      authed: true,
    }),

  /** Poll a running maintenance job for progress.
   *  authed: gepoort sinds 7 dec 2026. Het job-record is het resultaat van
   *  de jobs hierboven (gevonden winkels, samenvattingen) en de id's zijn
   *  `job_1`, `job_2`, ... — dus zonder poort las je de uitkomst alsnog. */
  catalogJobStatus: (id: string) =>
    call<CatalogJob>(`/api/catalog_job/status?id=${encodeURIComponent(id)}`, {
      authed: true,
    }),

  /** All maintenance jobs (newest first), optionally for one store — lets the UI
   *  re-discover running jobs after the modal closes or the page reloads. */
  catalogJobList: (store?: "dk" | "fr" | "fi") =>
    call<{ jobs: CatalogJob[]; error?: string }>(
      `/api/catalog_job/list${store ? `?store=${store}` : ""}`,
      { authed: true },
    ),

  /** Read-only: confirm Meta config + that the token reaches the ad account + page.
   *  authed: this route is gated since 7 Dec 2026 — it was reachable from the open
   *  internet and gave away the ad-account id, the page id and which secrets are set. */
  metaCheck: () => call<MetaCheckResponse>("/api/meta/check", { authed: true }),

  /** Create PAUSED Meta draft campaigns — one per store, with one Flexible ad per colour
   *  variant + per-store ad copy. Gated (session token). Back-compatible with the old
   *  item-level single-colour shape (product_url + image_urls/image_url). */
  metaCreateDraft: (params: {
    product_name: string;
    items: {
      store: string;
      primary_text?: string;
      headline?: string;
      description?: string;
      colors?: { product_url: string; image_urls: string[] }[];
      product_url?: string;
      image_urls?: string[];
      image_url?: string;
    }[];
  }) =>
    call<MetaCreateDraftResponse>("/api/meta/create_draft", {
      method: "POST",
      body: params,
      authed: true,
    }),

  /** Translate the Dutch ad-copy template into fluent ad copy per store-language. */
  generateAdCopy: (params: {
    stores: string[];
    product_name: string;
    product_url: string;
    template?: string;
  }) => call<AdCopyResponse>("/api/generate_ad_copy", { method: "POST", body: params, authed: true }),

  /** Start the background Meta-draft job (generation + copy + ad creation, paced server-side).
   *  Returns a job_id to poll with metaJobStatus. Gated (session token). */
  metaCreateDraftJob: (params: {
    product_name: string;
    product_type?: string;
    stores: string[];
    color_keys: string[];
    images_by_color: Record<string, string[]>;
    url_by_store_color: Record<string, string[]>;
    /** Per store: localised colour labels aligned with color_keys — so the ad link matches
     *  the real Shopify handle (built from the localised label, e.g. Finnish "musta"). */
    color_labels_by_store?: Record<string, string[]>;
    lifestyle_per_color?: number;
    template?: string;
  }) =>
    call<{ job_id?: string; status?: string; error?: string }>("/api/meta/create_draft_job", {
      method: "POST",
      body: params,
      authed: true,
    }),

  /** Poll a Meta-draft background job (reuses the catalog-job status route). */
  metaJobStatus: (id: string) =>
    call<MetaDraftJob>(`/api/catalog_job/status?id=${encodeURIComponent(id)}`, {
      authed: true,
    }),

  /** Read-only: recent Meta campaigns (id/name/status) — for the link-repair picker.
   *  authed: gated since 7 Dec 2026 (campaign names and statuses were public). */
  metaCampaigns: () =>
    call<{ campaigns: { id: string; name: string; status: string }[]; count: number }>(
      "/api/meta/campaigns",
      { authed: true }
    ),

  /** Repair an existing campaign's ad destination links to the REAL per-store product handle.
   *  dry_run (default true) previews without changing anything. Gated. */
  metaFixLinks: (params: {
    campaign_id: string;
    store?: string;
    product_name?: string;
    dry_run?: boolean;
  }) => call<MetaFixLinksResponse>("/api/meta/fix_links", { method: "POST", body: params, authed: true }),
};

/** Niche verdict: is this a WOMEN'S FASHION store? From one products.json
 *  sample + the bucketer (LLM only for ties). 'unknown' = could not read the
 *  catalogue (transient) — never treat it as 'no'. */
export interface WtlNiche {
  status: "yes" | "no" | "unknown";
  /** For a 'no': what it sells instead (home, beauty, sport, menswear, jewelry…). */
  kind: string | null;
  reason: string | null;
  fashion_share: number | null;
  /** 'yes' without proof (tie the LLM couldn't break) — shown, flagged. */
  unverified: boolean;
  fresh: boolean;
}

/** One row of a running discovery job: a store that passed the Shopify +
 *  catalogue-size + locality + womenswear checks. `status` moves through the
 *  traffic check (checking_traffic) and the dropship gate (checking). */
export interface DiscoverFoundRow {
  domain: string;
  market: string;
  term: string;
  source: "competitors" | "google";
  status: "checking_traffic" | "checking" | "added" | "added_unverified" | "rejected" | "gated" | "error";
  niche: WtlNiche | null;
  /** "60+" once the one extra products.json page proved a real catalogue. */
  catalogue?: number | string;
  verdict?: string;
  verdict_detail?: string;
  unverified?: boolean;
  reason?: string | null;
  overlap_matches?: number;
  visits?: number;
}
export interface DiscoverLive {
  found: DiscoverFoundRow[];
  sources: Record<string, number>;
  results: number;
  known_or_seen: number;
  candidates: number;
}

/** One competitor store in the What-to-list funnel (step 2). */
/** One market's store list. The stores step merges several of these — a store
 *  can exist in more than one market with its own local visitor count. */
export interface WtlStoresResponse {
  store: string;
  country: string;
  min_local: number;
  /** Discovery's admission bar (SimilarWeb total visits/month, catalogue size).
   *  The stores list hides never-used stores measured below it. */
  gd_min_visits?: number;
  gd_min_products?: number;
  traffic_missing: number;
  verdicts_missing: number;
  /** Stores without a fresh niche verdict (womenswear or not). */
  niche_missing?: number;
  /** Split out of verdicts_missing: "never looked at" is a different problem from
   *  "looked at, found nothing" — merged into one number, a stalled queue hides. */
  never_checked?: number;
  unknown_count?: number;
  apify_configured: boolean;
  stores: WtlStore[];
}

export interface WtlStore {
  domain: string;
  products: number;
  last_import: string | null;
  imported_handles: string[];
  total_visits: number;
  /** SimilarWeb visits attributed to the market's country (total × country share). */
  local_visits: number;
  local_share: number;
  traffic_age_days: number | null;
  has_traffic_data: boolean;
  /** Chronological total-visit history (per month) and month-over-month change. */
  monthly_total: number[];
  trend_pct: number | null;
  /** 0-100 mine-this-store-first score (local traffic + trend/proven/local bonuses). */
  score: number;
  score_parts: Record<string, number>;
  /** Worklist signals, read from the CACHED bestseller scan only — this endpoint
   *  never makes an outbound request. `bs_scanned: false` means we have no scan
   *  yet, and then bs_new_count is null — NEVER 0, because "never scanned" must
   *  not read as "mined dry". */
  bs_scanned: boolean;
  /** Bestsellers here you have NOT imported yet. null = never scanned. */
  bs_new_count: number | null;
  bs_total: number | null;
  bs_age_seconds: number | null;
  /** Cached scan is older than its TTL — the count may have drifted. */
  bs_stale: boolean;
  /** Manual judgement the system can't make: 'skip' = not for us,
   *  'later' = snoozed until snooze_until. Never hides the store. */
  mark: "skip" | "later" | null;
  mark_note: string | null;
  snooze_until: string | null;
  /** Last time someone opened this store in the funnel — moves even when the
   *  visit produced nothing to import (last_import only moves on publish). */
  last_opened_at: string | null;
  /** Cached dropship-verdict from the import-gate check (shipping policy + brand
   *  signals); null = not checked yet. Warn-only — the employee decides. */
  verdict: {
    label: string;
    detail: string;
    confidence: string;
    fresh: boolean;
    /** Manual employee judgement: products FOUND on AliExpress → usable source
     *  despite fast/own-stock shipping. Survives re-checks. */
    override?: "ali-verified" | null;
    /** Supplier-catalog evidence: N of their bestsellers also at other known stores. */
    overlap_matches?: number | null;
    overlap_of?: number | null;
  } | null;
  /** Womenswear or not; null = not checked yet (never read as 'no'). */
  niche: WtlNiche | null;
  market_ok: boolean;
}

export interface MetaFixLinkRow {
  ad_id: string;
  ad_name: string;
  old_link: string;
  new_link: string;
  colour: string | null;
  match: string;
  verified_200: boolean;
  status: string;
  new_ad_id?: string;
  old_paused?: boolean;
}
export interface MetaFixLinksResponse {
  campaign_id?: string;
  campaign_name?: string;
  store?: string;
  product_name?: string;
  dry_run?: boolean;
  fixed?: number;
  manual?: number;
  real_handles?: string[];
  ads?: MetaFixLinkRow[];
  error?: string;
}

export interface MetaDraftResult {
  store: string;
  country: string | null;
  campaign_id: string | null;
  adset_id: string | null;
  creative_ids: string[];
  ad_ids: string[];
  error: string | null;
}
export interface MetaCreateDraftResponse {
  pixel_used?: string | null;
  results?: MetaDraftResult[];
  error?: string;
}
export interface AdCopyEntry {
  primary_text?: string;
  headline?: string;
  description?: string;
  error?: string;
}
export interface MetaDraftJob {
  id: string;
  status: "running" | "done" | "error";
  phase?: string;
  total: number | null;
  processed: number;
  summary: string;
  errors: string[];
  /** Discovery jobs: the stores found SO FAR, updated while the job runs. */
  live?: DiscoverLive;
  result?: MetaDraftResult[];
  pixel_used?: string | null;
  error?: string;
}
/** Keyed by store ("dk"|"fr"|"fi"); may also carry a top-level `error`. */
export type AdCopyResponse = Record<string, AdCopyEntry | string | undefined>;
export interface MetaCheckResponse {
  config?: Record<string, unknown>;
  account?: { name?: string; account_status?: number } | null;
  page?: { name?: string; id?: string } | null;
  errors?: string[];
  error?: string;
}

export const BACKEND = BACKEND_URL;

// ── Auth: who's logged in (served by Next.js, not the Python backend) ──

/**
 * Soft-redirect to /login when the user's session is gone. Used by
 * fetchCurrentUser (the only call that can return 401) so an expired
 * cookie mid-session shows the login page instead of a silently broken UI.
 *
 * Uses a window-scoped guard so a burst of failing calls (e.g. several
 * components fetching /api/me on mount) only triggers ONE redirect.
 */
function redirectToLoginOnce() {
  if (typeof window === "undefined") return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const w = window as any;
  if (w.__vionna_redirecting_to_login) return;
  if (window.location.pathname === "/login") return;
  w.__vionna_redirecting_to_login = true;
  // Preserve where we were so the user can resume after re-login
  const ret = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `/login?return=${ret}`;
}

export async function fetchCurrentUser(): Promise<{ email: string | null }> {
  try {
    const res = await fetch("/api/me", { credentials: "include", cache: "no-store" });
    if (res.status === 401) {
      redirectToLoginOnce();
      return { email: null };
    }
    if (!res.ok) return { email: null };
    return (await res.json()) as { email: string | null };
  } catch {
    return { email: null };
  }
}

// ── Per-user drafts (server-side, keyed by email) ──

export interface DraftLoadResponse<T = unknown> {
  draft: (T & { _saved_at?: string }) | null;
  saved_at?: string;
  error?: string;
}

export const draftsApi = {
  load: <T = unknown>(owner: string) =>
    call<DraftLoadResponse<T>>(`/api/drafts?owner=${encodeURIComponent(owner)}`),

  save: <T = unknown>(owner: string, draft: T) =>
    call<{ success: boolean; saved_at: string; error?: string }>(
      `/api/drafts?owner=${encodeURIComponent(owner)}`,
      { method: "POST", body: draft as unknown }
    ),

  clear: (owner: string) =>
    fetch(`${BACKEND_URL}/api/drafts?owner=${encodeURIComponent(owner)}`, {
      method: "DELETE",
      credentials: "include",
    }).catch(() => {}),
};

/** One re-openable past product in the history (metadata only — full data fetched on open). */
export interface ProductSnapshotMeta {
  id: string;
  name: string;
  saved_at: string;
  stores: string[];
  color_count: number;
}

export const snapshotsApi = {
  list: (owner: string) =>
    call<{ snapshots: ProductSnapshotMeta[]; error?: string }>(
      `/api/product_snapshots?owner=${encodeURIComponent(owner)}`
    ),
  save: <T = unknown>(owner: string, data: T) =>
    call<{ success: boolean; id: string; error?: string }>(
      `/api/product_snapshots?owner=${encodeURIComponent(owner)}`,
      { method: "POST", body: data as unknown }
    ),
  get: <T = unknown>(owner: string, id: string) =>
    call<{ snapshot: T | null; error?: string }>(
      `/api/product_snapshots/${encodeURIComponent(id)}?owner=${encodeURIComponent(owner)}`
    ),
};

/** A pending change-plan awaiting the CEO's approval (bug → plan → akkoord → auto-fix). */
export interface PlanEntry {
  id: number;
  bug_id: number | null;
  title: string;
  summary: string;
  plan: string;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  decided_at: string | null;
}

export const plansApi = {
  list: (all = false) =>
    call<{ entries: PlanEntry[]; pending_count: number }>(
      `/api/plans${all ? "?status=all" : ""}`, { authed: true }
    ),
  approve: (id: number) =>
    call<{ success?: boolean; status?: string; error?: string }>(
      `/api/plans/${id}/approve`, { method: "POST", authed: true }
    ),
  reject: (id: number) =>
    call<{ success?: boolean; status?: string; error?: string }>(
      `/api/plans/${id}/reject`, { method: "POST", authed: true }
    ),
};

// ─────────────────────────────────────────────────────────────────────────────
// HOME DECOR (lighting) — The Light Supplier NL / DE / .com
// Separate from the fashion API on purpose: a lamp is ONE product with its own
// variants (no colour-sibling duplicates), it has no sizes or size chart, and
// its copy rules are inverted (colour keywords are wanted, specs are guarded).
// ─────────────────────────────────────────────────────────────────────────────

export type LightStore = LightStoreKey;

export const LIGHT_STORE_CONFIG: Record<LightStore, { label: string; language: string; flag: string }> = {
  nl: { label: "Netherlands", language: "Dutch", flag: "🇳🇱" },
  de: { label: "Germany", language: "German", flag: "🇩🇪" },
  com: { label: "International", language: "English", flag: "🌍" },
};

export interface LightStatusResponse {
  stores: Record<LightStore, {
    /** A credential is PRESENT — says nothing about whether it works. */
    configured: boolean;
    shop: string | null;
    auth: string | null;
    language: string;
    /** Only with probe=1: the store actually answered a read-only call. */
    connected?: boolean;
    /** Shop name on success, or why it failed. */
    detail?: string;
  }>;
  ready: LightStore[];
  connected: LightStore[] | null;
  probed: boolean;
  brand: string;
  error?: string;
}

/** One store's credentials, exactly as lightsupplier-sync/tokens.json holds them:
 *  a fixed token (NL/.com) or a Dev-Dashboard app that mints one (DE). */
export interface LightCredentialEntry {
  shop: string;
  token?: string;
  client_id?: string;
  client_secret?: string;
  auth?: string;
}

export interface LightCredentialsResponse {
  ok?: boolean;
  saved?: LightStore[];
  problems?: string[];
  results?: Record<string, { connected: boolean; detail: string }>;
  error?: string;
}

export interface LightGenerateResponse {
  description?: string;
  meta_description?: string;
  m_title_specs?: string;
  /** Spec claims our copy makes that the competitor's page never stated
   *  (IP rating, wattage, lumen, kelvin, cap, dimmable). Warn-only. */
  unverified_claims?: string[];
  /** Claims the source says the OPPOSITE of ("not dimmable" → we say dimmable). */
  conflicting_claims?: string[];
  /** The words each flagged claim stands in, so the operator sees what to check. */
  claim_where?: Record<string, string>;
  /** Spec claims the source itself states — these are safe to use. */
  source_specs?: string[];
  /** The other shop's own names that stand in this text. */
  source_name_hits?: string[];
  /** Ticked keywords about a DIFFERENT lamp type than `product_type` — left out
   *  of the copy ("hanglamp" for a stekkerlamp). */
  type_dropped?: string[];
  /** Still in the wrong language after one retry (a Dutch text for DE). */
  language_mismatch?: boolean;
  /** Lamp-type words of another family still in the copy after one retry. */
  type_mismatch?: string[];
  /** Power/sensor claims the copy makes that the source never states (after one retry). */
  claim_mismatch?: string[];
  /** Native-editor pass: applied + what changed, or why it was rejected. */
  language_pass?: { applied: boolean; changes?: string[]; reason?: string };
  error?: string;
}

/** The import-time product understanding (see LightBrief in lightDraft.ts). */
export type LightUnderstandResponse = Partial<LightBrief> & { ok?: boolean; error?: string };

export type { LightPublishResult };

/** Everything publish and its check take (publishBody in lightDraft.ts). */
export interface LightPublishParams {
  stores: LightStore[];
  product_name: string;
  product_names?: Partial<LightTypes>;
  product_type?: string;
  product_types?: Partial<LightTypes>;
  source_url?: string;
  /** The variant axis as the product really has it: Kleur / Color / Design / light colour. */
  option_name?: string;
  option_values?: string[];
  /** The option in each market's own words, as shown/edited at import.
   *  The server translates any market this does not cover. */
  option_i18n?: Partial<Record<LightStore, { name: string; values: Record<string, string> }>>;
  price: string;
  compare_at_price?: string;
  images?: string[];
  images_by_value?: Record<string, string[]>;
  content: ServerContent;
  /** Competitor's own text — the server re-checks the ACTUAL copy against it,
   *  because the generate-time check says nothing about text edited afterwards. */
  source_text?: string;
  product_title?: string;
  /** The import-time understanding: the same one the copy was written from. */
  brief?: LightUnderstandResponse | null;
  tags?: string[];
  /** The bundle the operator picked. null = none. */
  bundle?: { source: "own" | "competitor"; tiers: BundleTier[] } | null;
  activate?: boolean;
}

/** A lamp name another lamp already has, per store. */
export type LightNamesTaken = Partial<Record<LightStore, { name: string; status: string; admin_url: string }>>;

export interface LightPublishCheck {
  success: boolean;
  check?: boolean;
  claim_report?: ClaimReport;
  /** '' = nothing to ask about the variants. */
  option_ack?: string;
  name_taken?: LightNamesTaken;
  stores?: Partial<
    Record<LightStore, { name: string; handle: string; state: "new" | "retry" | "taken" | "unknown"; error?: string }>
  >;
  bundle_problem?: string;
  /** Lamps made from this same page earlier. */
  published_before?: { store: LightStore; name: string; date: string; admin_url: string; product_id?: number }[];
  error?: string;
}

/** The server does not know this address: it is still the old version (an update
 *  is on its way), so nothing was done. */
export function isMissingRoute(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /→ 404:|404 Not Found|requested URL was not found/i.test(msg);
}

export const lightingApi = {
  /** Which lighting stores are wired up. Never returns a token.
   *  `probe` additionally TESTS each store with a read-only call — "configured"
   *  alone only means a value is present. */
  status: (probe = false) =>
    call<LightStatusResponse>(`/api/lighting/status${probe ? "?probe=1" : ""}`),

  /** Save The Light Supplier's Shopify credentials on the server (gated).
   *  The values go straight to your own droplet over HTTPS and are never stored
   *  in the browser, logged, or returned. */
  saveCredentials: (stores: Partial<Record<LightStore, LightCredentialEntry>>) =>
    call<LightCredentialsResponse>("/api/lighting/credentials", {
      method: "POST",
      body: { stores },
      authed: true,
    }),

  /** The variant option name + values in each market's own words (Kleur/Zwart,
   *  Farbe/Schwarz, Color/Black). Unknown words come back unchanged and are
   *  listed in `untranslated` — never an error. */
  optionI18n: (params: { option_name: string; values: string[] }) =>
    call<
      Partial<Record<LightStore, { name: string; values: Record<string, string> }>> & {
        untranslated?: string[];
        notes?: string[];
        error?: string;
      }
    >("/api/lighting/option_i18n", { method: "POST", body: params, authed: true }),

  /** Per store: can the app open sales channels (read/write_publications)?
   *  ok=null means it could not be checked — not a "no". */
  channelCheck: (fresh = false) =>
    call<{ stores: Partial<Record<LightStore, { ok: boolean | null; missing: string[]; detail: string }>>; error?: string }>(
      `/api/lighting/channel_check${fresh ? "?fresh=1" : ""}`,
      { authed: true }
    ),

  /** Open every sales channel for every lamp the portal ever published, now
   *  (runs every 6 h on its own too). Stores without the permission are skipped
   *  with the reason. */
  channelsHeal: () =>
    call<{
      report: Partial<Record<LightStore, { products?: number; opened?: number; gone?: number; skipped?: string; errors?: string[] }>>;
      error?: string;
    }>("/api/lighting/channels_heal", { method: "POST", authed: true }),

  /** Read the competitor's title + description and say what the product IS
   *  (type per market, power, placement, features, search terms). One LLM call. */
  understand: (params: {
    source_text: string;
    product_title: string;
    /** Only a word the operator typed: it overrules what Claude reads. */
    product_type?: string;
    hints?: LightHints;
  }) => call<LightUnderstandResponse>("/api/lighting/understand", { method: "POST", body: params, authed: true }),

  /** The operator typed a lamp word: the same lamp in the other two languages
   *  (a word table, no Claude call). */
  typeWords: (word: string, store: LightStore) =>
    call<{ known: boolean; types?: LightTypes; family?: string; power?: string }>("/api/lighting/type_words", {
      method: "POST",
      // The field it was typed in says the language: "Outdoor wandlamp" is Dutch.
      body: { word, store },
      authed: true,
    }),

  /** Name ideas. `prefix` left out = the rule decides; '' = no prefix. A null
   *  prefix in the answer: the operator picks one first. `exclude` = words. */
  names: (params: {
    product_title: string;
    source_text: string;
    brief: LightUnderstandResponse | null;
    /** The words in the type fields: a typed word decides the prefix. */
    product_types?: Partial<LightTypes>;
    hints?: LightHints;
    prefix?: string;
    exclude?: string[];
  }) =>
    call<{
      prefix?: string | null;
      prefix_why?: string;
      rule_prefix?: string | null;
      prefixes?: string[];
      prefix_per_store?: Partial<LightTypes>;
      names?: LightNameIdea[];
      page_name?: LightPageName | null;
      rejected?: Record<string, string>;
      /** Store → why it could not be read. */
      unreadable?: Record<string, string>;
      error?: string;
    }>("/api/lighting/names", { method: "POST", body: params, authed: true }),

  /** Is this lamp name free? `fresh` reads the stores again. */
  nameCheck: (params: { name: string; names?: Partial<LightTypes>; fresh?: boolean }) =>
    call<{
      stores?: Partial<Record<LightStore, NameStoreStatus>>;
      unreadable?: Record<string, string>;
      error?: string;
    }>("/api/lighting/name_check", { method: "POST", body: params, authed: true }),

  /** The competitor's bundle. `scripts`: the parts of the page this browser read
   *  (an empty list = read, nothing there); left out = the server tries itself. */
  bundleRead: (params: {
    url: string;
    scripts?: string[];
    unit?: number | null;
    product_id?: number | null;
    browser_note?: string;
  }) =>
    call<LightBundleRead & { error?: string }>("/api/lighting/bundle_read", { method: "POST", body: params, authed: true }),

  generate: (params: {
    store: LightStore;
    product_name: string;
    product_title: string;
    /** The lamp TYPE the operator typed ("Stekkerlamp"). Anchors the copy and
     *  filters ticked keywords about another type; `type_dropped` reports them. */
    product_type?: string;
    /** The type per store, as it stands in the type fields. */
    product_types?: Partial<LightTypes>;
    /** The import-time understanding — goes into the prompt so the writer
     *  knows what the product is, in which language and of which type. */
    brief?: LightUnderstandResponse | null;
    /** Competitor's own title + description — the ONLY source a spec claim may come from. */
    source_text: string;
    keywords?: string[];
    only_field?: "description" | "meta_description" | "m_title_specs";
  }) => call<LightGenerateResponse>("/api/lighting/generate", { method: "POST", body: params, authed: true }),

  /** Everything there is to ask before publishing. Writes nothing. */
  publishCheck: (params: LightPublishParams) =>
    call<LightPublishCheck>("/api/lighting/publish_check", { method: "POST", body: params, authed: true }),

  publish: (
    params: LightPublishParams & {
      /** Publish despite unverified spec claims (warn-never-block; logged). */
      ack_claims?: boolean;
      /** Publish despite a number of pieces used as variants. */
      ack_option?: boolean;
    }
  ) =>
    call<{
      success: boolean;
      results?: Partial<Record<LightStore, LightPublishResult>>;
      /** Questions, not refusals: nothing was written. */
      needs_claim_ack?: boolean;
      claim_report?: ClaimReport;
      needs_option_ack?: boolean;
      option_why?: string;
      name_taken?: LightNamesTaken;
      bundle_problem?: string;
      error?: string;
    }>("/api/lighting/publish", { method: "POST", body: params, authed: true, answerOn: [409] }),

  /** The spec check on the text as it stands now (no Claude call, no cost), so
   *  the "check these specs" box follows what the operator types. */
  claimCheck: (params: {
    content: ServerContent;
    source_text: string;
    product_title: string;
    product_type?: string;
    product_types?: Partial<LightTypes>;
    product_name?: string;
    product_names?: Partial<LightTypes>;
    brief?: LightUnderstandResponse | null;
  }) =>
    call<{ report: ClaimReport; error?: string }>("/api/lighting/claim_check", {
      method: "POST",
      body: params,
      authed: true,
    }),
};

// ── After Quotation ──────────────────────────────────────────────────────────
// Correct fashion listings once the supplier's quote is in (server.py, the
// "AFTER QUOTATION" section). Every call is authed: the page reads supplier
// material and writes to the live stores.

export type AqStoreKey = "dk" | "fr" | "fi";

export interface AqFlag {
  code: string;
  hard: boolean;
  text: string;
}

export interface AqFamilySummary {
  orders?: import("./afterQuotation").AqOrders | null;
  key: string;
  name: string;
  cat: string;
  type: string;
  image: string;
  created: string;
  stores: Partial<Record<AqStoreKey, number>>;
  active: number;
  total: number;
  sizes: string[];
  colours: { row_id: string; labels: Partial<Record<AqStoreKey, string>>; status: Partial<Record<AqStoreKey, string>> }[];
  flags: AqFlag[];
  processed: string | null;
}

export interface AqSearchResponse {
  families: AqFamilySummary[];
  total: number;
  store_errors: Partial<Record<AqStoreKey, string>>;
  indexed: Partial<Record<AqStoreKey, number>>;
}

export interface AqCell {
  id: number;
  handle: string;
  status: string;
  colour: string;
  sizes: string[];
  options_count: number;
  price: string | null;
  compare_at: string | null;
  images: string[];
  image_count: number;
  has_chart: boolean;
  title_tag: string;
  admin_url: string;
  /** How this store's product was lined up with the row: base / colour / order. */
  match: "base" | "colour" | "order";
}

export interface AqHistoryRow {
  type: "apply";
  key: string;
  name: string;
  user: string;
  backup_id: string;
  counts: Record<string, number>;
  summary: Partial<Record<AqStoreKey, string[]>>;
  errors: string[];
  ts: string;
  finished_ts?: string | null;
  /** interrupted = the process stopped halfway (backup + Undo still there). */
  status: "running" | "done" | "partial" | "interrupted" | "error";
  undone: boolean;
}

export interface AqFamily {
  key: string;
  name: string;
  cat: string;
  type: string;
  rows: { row_id: string; concept: string; cells: Partial<Record<AqStoreKey, AqCell>> }[];
  stores: Partial<
    Record<
      AqStoreKey,
      {
        description: string;
        description_shared: boolean;
        chart: { headers: string[]; rows: string[][] } | null;
        size_option: string;
        count: number;
      }
    >
  >;
  store_errors: Partial<Record<AqStoreKey, string>>;
  flags: AqFlag[];
  sig: string;
  history: AqHistoryRow[];
}

export interface AqExtracted {
  colours: { supplier_name: string; english: string; labels: Record<AqStoreKey, string>; row_id: string | null }[];
  sizes: string[];
  size_chart: { headers: string[]; rows: string[][] } | null;
  chart_unit: string | null;
  models: { name: string; details: string }[];
  material: string | null;
  facts: string[];
  price: { amount: number; currency: string } | null;
  notes: string[];
  confidence: "high" | "medium" | "low";
}

export interface AqUpload {
  name: string;
  /** data: URL */
  data: string;
}

/** What the operator confirmed. `images` are data URLs on apply, and only a
 *  COUNT on preview (the plan never needs the bytes). */
export interface AqTarget {
  stores: AqStoreKey[];
  sizes: string[] | null;
  size_chart: { headers: string[]; rows: string[][] } | null;
  colours: { row_id: string; action: "keep" | "rename" | "drop"; labels?: Partial<Record<AqStoreKey, string>> }[];
  new_colours: { labels: Partial<Record<AqStoreKey, string>>; images: string[] | number; activate: boolean }[];
  photos: { row_id: string; mode: "append" | "front"; images: string[] | number }[];
  descriptions: Partial<Record<AqStoreKey, string>>;
  supplier_note?: string;
}

export interface AqOp {
  op: "variants" | "rename" | "chart" | "description" | "photos" | "draft" | "add_colour";
  store: AqStoreKey;
  product_id?: number;
  product_ids?: number[];
  row_id?: string;
  text: string;
}

export interface AqPlan {
  ops: AqOp[];
  errors: string[];
  warnings: string[];
  counts: Record<string, number>;
  products: number;
  sig: string;
}

export interface AqJob {
  id: string;
  kind: "apply" | "undo" | "size_check" | "size_apply";
  status: "running" | "done" | "partial" | "error";
  step: string;
  done: number;
  total: number;
  log: { store: string; text: string; ok: boolean }[];
  errors: string[];
  result: { backup_id: string; errors: string[] } | null;
  backup_id?: string;
}

export interface AqCopy {
  before: string;
  after: string;
  changes: string[];
  warnings: string[];
}

export interface AqOrdersMeta {
  synced_at: string | null;
  /** orders are on file from here on (Shopify shows only the last 60 days) */
  tracking_since: string | null;
  error: string | null;
}

export interface AqListResponse {
  families: import("./afterQuotation").AqListEntry[];
  store_errors: Partial<Record<AqStoreKey, string>>;
  orders_meta: Partial<Record<AqStoreKey, AqOrdersMeta>>;
  indexed: Partial<Record<AqStoreKey, number>>;
  generated_at: string;
}

export const aqApi = {
  /** Every colour group, slim — the page filters it while you type. */
  list: (refresh = false) => call<AqListResponse>(`/api/aq/list${refresh ? "?refresh=1" : ""}`, { authed: true }),
  /** Server search: links, product ids, competitor URLs. */
  search: (q: string, view: "recommended" | "attention" | "recent" | "done", refresh = false, signal?: AbortSignal) =>
    call<AqSearchResponse>(
      `/api/aq/search?q=${encodeURIComponent(q)}&view=${view}${refresh ? "&refresh=1" : ""}`,
      { authed: true, signal }
    ),
  family: (key: string, refresh = false) =>
    call<AqFamily>(`/api/aq/family?key=${encodeURIComponent(key)}${refresh ? "&refresh=1" : ""}`, { authed: true }),
  extract: (params: {
    files: AqUpload[];
    text: string;
    context: {
      name: string;
      cat: string;
      sizes: string[];
      rows: { row_id: string; labels: Partial<Record<AqStoreKey, string>> }[];
    };
  }) =>
    call<{ extracted: AqExtracted; files_used: string[]; files_skipped: string[] }>("/api/aq/extract", {
      method: "POST",
      body: params,
      authed: true,
    }),
  copy: (params: {
    key: string;
    stores: AqStoreKey[];
    material: string;
    facts: string[];
    models: { name: string; details: string }[];
  }) =>
    call<{ copy: Partial<Record<AqStoreKey, AqCopy>>; errors: Partial<Record<AqStoreKey, string>> }>("/api/aq/copy", {
      method: "POST",
      body: params,
      authed: true,
    }),
  plan: (key: string, target: AqTarget) =>
    call<AqPlan>("/api/aq/plan", { method: "POST", body: { key, target }, authed: true }),
  apply: (key: string, target: AqTarget, sig: string) =>
    call<{ job_id: string }>("/api/aq/apply", { method: "POST", body: { key, target, sig }, authed: true }),
  undo: (backupId: string) =>
    call<{ job_id: string }>("/api/aq/undo", { method: "POST", body: { backup_id: backupId }, authed: true }),
  job: (id: string) => call<AqJob>(`/api/aq/job?id=${encodeURIComponent(id)}`, { authed: true }),
  history: (key?: string) =>
    call<{ history: AqHistoryRow[] }>(`/api/aq/history${key ? `?key=${encodeURIComponent(key)}` : ""}`, {
      authed: true,
    }),
};

// ── After Quotation: sizes from competitors (backfill, v1.323) ────────────────

export interface AqSizeRow {
  key: string;
  name: string;
  cat: string;
  image: string;
  current: string[];
  proposed: string[] | null;
  /** competitor | converted-uk | one-size | default | shoe-default */
  source: string | null;
  note: string | null;
  competitor_url: string | null;
  /** orders on file for this colour group — sold groups start unticked */
  orders: number;
  /** false = listed before the ~60 days of orders we read: sales unknown, starts unticked */
  orders_known?: boolean;
  stores: AqStoreKey[];
  raw?: string[];
  /** change | unreadable | mixed | same | no_source | gone | failed */
  status: string;
}

export interface AqSizeReport {
  generated_at: string | null;
  rows: AqSizeRow[];
  counts: Record<string, number>;
}

export const aqSizesApi = {
  check: () => call<{ job_id: string }>("/api/aq/size_backfill/check", { method: "POST", body: {}, authed: true }),
  report: () => call<AqSizeReport>("/api/aq/size_backfill/report", { authed: true }),
  apply: (keys: string[]) =>
    call<{ job_id: string }>("/api/aq/size_backfill/apply", { method: "POST", body: { keys }, authed: true }),
};
