/**
 * Home Decor: the bundle ("buy more, save more") the operator picks for a lamp
 * (no React here, so it is tested directly: tests/lightBundle.test.ts).
 *
 * venek, 2026-12-02: take over the competitor's bundle or make your own, so that
 * Claude can enter it in Kaching. The portal keeps only the numbers. The Dutch,
 * German and English bundle texts come along when Claude copies an existing deal.
 */

/** One row of the offer: buy `qty`, get `pct` percent off. */
export interface BundleTier {
  qty: number;
  pct: number;
  /** Carries the "most chosen" badge. */
  badge?: boolean;
  /** Is selected when the product page opens. */
  preselect?: boolean;
}

export type BundleMode = "none" | "own" | "competitor";

export interface LightBundle {
  mode: BundleMode;
  tiers: BundleTier[];
  /** The rows of the choices you are not looking at now: never lost, also not on reload. */
  kept?: { own?: BundleTier[]; competitor?: BundleTier[] };
}

/** What the competitor's page offers, already turned into percentages. */
export interface CompetitorBundle {
  tiers: BundleTier[];
  /** Where it was read ("Kaching", "the Pack option"…). */
  source: string;
  notes: string[];
  rows?: { label: string; qty: number; price?: number | null }[];
}

/** One store's recipe, as it is saved on the product and pasted to Claude. */
export interface KachingRecipe {
  v: 1;
  store: string;
  product_gid: string;
  title: string;
  handle?: string;
  source: "own" | "competitor";
  discount_name: string;
  block_title: string;
  price?: string;
  tiers: BundleTier[];
  created: string;
}

const MAX_QTY = 10; // the cart drawer shows no button above 10 pieces
const MAX_PCT = 90;
const HIGH_PCT = 55;

/** What the own deals use: 12 of the 39 live ones are exactly this. */
export const HOUSE_TIERS: BundleTier[] = [
  { qty: 1, pct: 0 },
  { qty: 2, pct: 29, badge: true, preselect: true },
  { qty: 4, pct: 50 },
];

export function houseBundle(): LightBundle {
  return { mode: "own", tiers: HOUSE_TIERS.map((t) => ({ ...t })) };
}

const isQty = (n: number) => Number.isInteger(n) && n >= 1;
const isPct = (n: number) => Number.isFinite(n) && n >= 0;
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** The rows a price can be worked out for, small to big. Never changes the input. */
function usable(tiers: BundleTier[]): BundleTier[] {
  return (tiers ?? []).filter((t) => t && isQty(t.qty) && isPct(t.pct)).sort((a, b) => a.qty - b.qty);
}

/** Tidy rows: whole pieces 1 to 10, discount 0 to 90 with one decimal, small to
 *  big, no quantity twice (the last one wins), and exactly one "most chosen" and
 *  one "selected first". Those stay where the operator put them; nobody chose
 *  one yet: the first row with a discount. A row that cannot exist is left out. */
export function cleanTiers(tiers: BundleTier[]): BundleTier[] {
  const byQty = new Map<number, BundleTier>();
  for (const t of tiers ?? []) {
    const qty = Math.round(Number(t?.qty));
    if (!(qty >= 1 && qty <= MAX_QTY)) continue;
    const raw = Number(t.pct);
    const pct = Number.isFinite(raw) ? oneDecimal(Math.min(MAX_PCT, Math.max(0, raw))) : 0;
    byQty.set(qty, { qty, pct, badge: !!t.badge, preselect: !!t.preselect });
  }
  const rows = [...byQty.values()].sort((a, b) => a.qty - b.qty);
  const firstOff = rows.findIndex((t) => t.pct > 0);
  const spot = (flag: "badge" | "preselect") => {
    if (firstOff < 0) return -1;
    const chosen = rows.findIndex((t) => t[flag]);
    return chosen >= 0 ? chosen : firstOff;
  };
  const badgeAt = spot("badge");
  const preselectAt = spot("preselect");
  return rows.map((t, i) => {
    const out: BundleTier = { qty: t.qty, pct: t.pct };
    if (i === badgeAt) out.badge = true;
    if (i === preselectAt) out.preselect = true;
    return out;
  });
}

/** The price the server will write, in cents: the whole euros plus ,95. Same
 *  reading of "€ 1.234,50" / "39" / "39.95" as _parse_money_amount + _light_price
 *  in backend/server.py. */
export function lightPriceCents(price: string): number | null {
  let s = String(price ?? "").replace(/[^0-9.,]/g, "");
  if (!/[0-9]/.test(s)) return null;
  if (s.includes(",") && s.includes(".")) {
    // Both present: the right-most one is the decimal point.
    const dec = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
    const thousands = dec === "," ? "." : ",";
    s = s.split(thousands).join("").split(dec).join(".");
  } else if (s.includes(",")) {
    const last = s.slice(s.lastIndexOf(",") + 1);
    s = s.split(",").join(last.length <= 2 ? "." : "");
  }
  const amount = Number(s);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.trunc(amount) * 100 + 95;
}

/** What the customer pays for `q` pieces, in cents: Kaching's own rounding, as
 *  measured on all 51 live offers. The discount of the biggest row that fits,
 *  rounded up to whole euros minus 5 cents, never above the normal price. */
export function bundleTotal(unitCents: number, tiers: BundleTier[], q: number): number {
  let pct: number | null = null;
  for (const t of usable(tiers)) if (t.qty <= q) pct = t.pct;
  if (pct === null) return unitCents * q;
  const num = unitCents * q * (100000 - Math.round(pct * 1000));
  const whole = Math.floor(num / 10000000) + (num % 10000000 ? 1 : 0);
  return Math.min(whole * 100 - 5, unitCents * q);
}

/** One line per row, in the order given (the panel shows rows while the operator
 *  is still typing, so nothing may jump). An unfinished row gives NaN. */
export function bundleRows(
  tiers: BundleTier[],
  unitCents: number
): { qty: number; pct: number; totalCents: number; eachCents: number; saveCents: number; badge: boolean; preselect: boolean }[] {
  return (tiers ?? []).map((t) => {
    const ok = isQty(t.qty) && isPct(t.pct);
    const totalCents = ok ? bundleTotal(unitCents, tiers, t.qty) : NaN;
    return {
      qty: t.qty,
      pct: t.pct,
      totalCents,
      eachCents: Math.round(totalCents / t.qty),
      saveCents: unitCents * t.qty - totalCents,
      badge: !!t.badge,
      preselect: !!t.preselect,
    };
  });
}

/** Why this bundle cannot be saved yet. Empty = fine. */
export function bundleProblems(b: LightBundle): string[] {
  if (!b || b.mode === "none") return [];
  const rows = b.tiers ?? [];
  const out: string[] = [];
  if (rows.length < 2) out.push("Add at least two rows: one single lamp and one with a discount.");
  if (rows.some((t) => !isQty(t.qty) || !isPct(t.pct))) out.push("Fill in the pieces and the discount on every row.");
  for (const t of rows) {
    if (isQty(t.qty) && t.qty > MAX_QTY) out.push(`${t.qty}x is too many: ${MAX_QTY} pieces is the most.`);
    if (isPct(t.pct) && t.pct > MAX_PCT) out.push(`${shownPct(t.pct)}% off is too much: ${MAX_PCT}% is the most.`);
  }
  const twice = rows.map((t) => t.qty).filter((q, i, all) => isQty(q) && all.indexOf(q) !== i);
  for (const q of new Set(twice)) out.push(`${q}x is in the list twice.`);
  if (rows.length > 0 && !rows.some((t) => t.pct > 0)) out.push("No row has a discount yet.");
  return out;
}

/** Worth a look, never a wall. Rows are only compared with each other: "4 costs
 *  less than 3" is normal here when 3 is not a row. */
export function bundleWarnings(b: LightBundle, unitCents: number | null): string[] {
  if (!b || b.mode === "none") return [];
  const rows = usable(b.tiers);
  const out: string[] = [];
  if (unitCents === null) out.push("Fill in the price above to see what customers pay.");
  if (rows.length > 0 && rows[0].qty > 1) out.push("There is no 1x row: customers cannot pick a single lamp.");
  for (let i = 1; i < rows.length; i++) {
    const small = rows[i - 1];
    const big = rows[i];
    if (big.qty === small.qty) continue; // a problem, not a warning
    if (big.pct < small.pct) out.push(`${big.qty}x has a smaller discount than ${small.qty}x.`);
    if (unitCents !== null && bundleTotal(unitCents, rows, big.qty) <= bundleTotal(unitCents, rows, small.qty))
      out.push(`${big.qty}x costs the same as ${small.qty}x, or less.`);
  }
  for (const t of rows)
    if (t.pct > HIGH_PCT) out.push(`${t.qty}x at ${shownPct(t.pct)}% off: check your purchase price.`);
  return out;
}

function shownPct(pct: number): string {
  return String(oneDecimal(pct));
}

/** "2x −29% · 4x −50%"; rows without a discount are left out. */
export function bundleSummary(tiers: BundleTier[]): string {
  return usable(tiers)
    .filter((t) => t.pct > 0)
    .map((t) => `${t.qty}x −${shownPct(t.pct)}%`)
    .join(" · ");
}

/** The same offer: same pieces, same discounts. Badge and selection do not count. */
export function sameTiers(a: BundleTier[], b: BundleTier[]): boolean {
  const x = [...(a ?? [])].sort((p, q) => p.qty - q.qty);
  const y = [...(b ?? [])].sort((p, q) => p.qty - q.qty);
  return x.length === y.length && x.every((t, i) => t.qty === y[i].qty && t.pct === y[i].pct);
}

/** Exactly the same rows: the badge and the selection count too. */
export function exactTiers(a: BundleTier[], b: BundleTier[]): boolean {
  return JSON.stringify(cleanTiers(a)) === JSON.stringify(cleanTiers(b));
}

/** The block the operator pastes to Claude: one recipe per store. */
export function recipeText(recipes: KachingRecipe[]): string {
  return [
    "KACHING-RECEPT v1 (uit het portaal). Gebruik de skill kaching-bundels-portaal.",
    ...(recipes ?? []).map((r) => JSON.stringify(r)),
  ].join("\n");
}
