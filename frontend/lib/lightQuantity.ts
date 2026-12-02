/**
 * Home Decor: some shops sell "how many" as a variant (no React here, so it is
 * tested directly: tests/lightQuantity.test.ts).
 *
 * "Pack: 2 Pack / 4 Pack / 6 Pack" is a bundle, not a kind of lamp. Imported as
 * variants every row would get the same price (4 lamps for the price of one), so
 * such an option becomes a bundle the operator can take over. Measured on real
 * shops, 2 Dec 2026: Pack, Menge, Aantal.
 *
 * Two proofs are needed: every value must read as a number of pieces, AND the
 * prices must behave like one (more pieces cost more, a piece never costs more).
 * "Set 1 / Set 2", "15 cm / 20 cm" and "3 lampen / 5 lampen" under an option
 * called Model are kinds of lamps: they stay variants.
 */
import type { BundleTier, CompetitorBundle } from "./lightBundle";

/** The cart drawer shows no button above 10 pieces. */
export const QUANTITY_MAX = 10;
/** Shops round their prices: this much dearer per piece is still "not dearer". */
const ROUNDING = 1.02;

export interface QuantityRow {
  /** The shop's own words ("Kaufe 2, erhalte 1 GRATIS dazu"). */
  label: string;
  qty: number;
  price: number;
}

export interface QuantityOption {
  optionName: string;
  /** Place in product.options, counted from 0. */
  optionIndex: number;
  /** All values of the option, as the shop writes them. */
  values: string[];
  tiers: BundleTier[];
  rows: QuantityRow[];
  /** What ONE piece costs. null = they sell no single piece. */
  singlePrice: number | null;
  notes: string[];
}

/** The part of a Shopify product this needs. */
export interface QuantityProduct {
  options?: { name?: string; values?: string[]; position?: number }[] | null;
  variants?:
    | {
        option1?: string | null;
        option2?: string | null;
        option3?: string | null;
        price?: string | number | null;
      }[]
    | null;
}

// Built from text: browsers know \p{L}, the compiler's target does not.
const rx = (pattern: string) => new RegExp(pattern, "iu");
/** Not in the middle of a word or number (also after ü and é). */
const END = "(?![\\p{L}\\p{N}])";

const PIECE_WORDS =
  "(?:packs?|pakk?et(?:ten)?|pakete?|pcs?|pieces?|stuks?|stk|stücke?|st|er[- ]?(?:sets?|packs?)|er|units?|unit\\(s\\)|" +
  "unidad(?:es)?|pz|pezz[oi]|pièces?|piezas?|kpl|kappaletta|box(?:es|en)?|sets?|kits?)";
/** "2 pairs" is four pieces. */
const PAIR_WORDS = "(?:paar|paren|pairs?|paires?|paare)";
const SET_WORDS = "(?:sets?|packs?|pakk?et|paket|kit|bundle|bundel|box)";
const OF_WORDS = "(?:of|van|mit|met|with|aus|von|à|de|di)";
const BUY_WORDS = "(?:buy|koop|kies|neem|kaufen?|kaufe|nimm|achetez|achète|compra)";
const GET_WORDS = "(?:get|krijg|ontvang|erhalten?|erhalte|bekommen?|bekomme|recevez|obtenez|reçois)";
const FREE_WORDS = "(?:gratis|free|kostenlos|geschenkt|offerte?s?|gratuite?s?)";
const LAMP_WORDS =
  "(?:lamp(?:en|s|e)?|leuchten?|licht(?:er|en|jes)?|lichtpunt(?:en)?|lights?|heads?|koppen|köpfe|bulbs?|spots?|strahler|" +
  "arms?|armen|arme|rings?|ringen|lens)";
/** A discount, not a number of pieces ("krijg 10% korting"). */
const NOT_MONEY = "(?!\\s*(?:%|€|\\$|£|euro|percent|procent|prozent|korting|rabatt|off))";

/** A size, a power or a measure: never a number of pieces. */
const MEASURE = rx(
  "\\d\\s*[x×]\\s*\\d|\\d\\s*(?:cm|mm|m|mtr|meters?|ft|inch(?:es)?|watts?|w|volts?|v|kelvin|k|lumens?|lm|mah|ah|kg)" +
    END +
    '|["”″]'
);
const PLUS = rx(`^(\\d{1,2})\\s*\\+\\s*(\\d{1,2})${END}${NOT_MONEY}`);
const BUY_GET = rx(`^${BUY_WORDS}\\s*(\\d{1,2})\\D{0,30}?${GET_WORDS}[^\\d€$£%]{0,12}?(\\d{1,2})${END}${NOT_MONEY}`);
/** "2 kaufen, 1 gratis", "Buy 2 + 1 free" */
const BUY_FREE = rx(
  `^(?:${BUY_WORDS}\\s*)?(\\d{1,2})(?:\\s*(?:kopen|kaufen|halen)\\s*[,+&]?\\s*|\\s*[,+&]\\s*|\\s+)(\\d{1,2})\\s*${FREE_WORDS}${END}`
);
const BUY = rx(`^${BUY_WORDS}\\s*(\\d{1,2})${END}`);
const PAIRS = rx(`^(\\d{1,2})\\s*[- ]?\\s*${PAIR_WORDS}${END}`);
const PIECES = rx(`^(\\d{1,3})\\s*[- ]?\\s*${PIECE_WORDS}${END}`);
const SET_OF = rx(`^${SET_WORDS}\\s*${OF_WORDS}\\s*(\\d{1,3})${END}`);
const TIMES = rx("^(\\d{1,2})\\s*[x×](?!\\s*[\\d.,])");
const LAMPS = rx(`^(\\d{1,2})\\s*${LAMP_WORDS}${END}`);
const BARE = rx("^(\\d{1,2})$");
const LAMP_ANYWHERE = rx(`(?:^|[^\\p{L}])${LAMP_WORDS}${END}`);

/** An option name that may well say "how many". */
const QUANTITY_NAME = rx(
  "aantal|menge|anzahl|stückzahl|quantit|\\bqty\\b|antal|mängd|määrä|cantidad|pack|pakk?et|paket|offer|angebot|aanbod|" +
    "aanbieding|bundle|bundel|kit|\\bsets?\\b|amount|number|pieces|stuks"
);
/** An option name that can only say "how many". */
const COUNT_NAME = rx("^(?:aantal|menge|anzahl|stückzahl|quantit[a-zéäà]*|qty|antal|määrä|cantidad|amount|pieces|stuks|bundle|bundel)$");

export type NameHint = "count" | "maybe" | "no";

/** Does the option's own name say "how many"? */
export function quantityNameHint(name: string | null | undefined): NameHint {
  const n = String(name ?? "").trim();
  if (COUNT_NAME.test(n)) return "count";
  return QUANTITY_NAME.test(n) ? "maybe" : "no";
}

/** How many pieces a value stands for, or null when it is not a number of pieces.
 *  Under a name like "Aantal" a bare "2" and "2 lampen" count as well. */
export function unitsOf(value: string | null | undefined, hint: NameHint = "no"): number | null {
  const v = String(value ?? "")
    .replace(/[  -​]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!v || MEASURE.test(v)) return null;
  let m = PLUS.exec(v) ?? BUY_GET.exec(v) ?? BUY_FREE.exec(v);
  if (m) return sane(Number(m[1]) + Number(m[2]));
  m = PAIRS.exec(v);
  if (m) return sane(Number(m[1]) * 2);
  m = BUY.exec(v) ?? PIECES.exec(v) ?? SET_OF.exec(v) ?? TIMES.exec(v);
  if (!m && hint === "count") m = LAMPS.exec(v) ?? BARE.exec(v);
  return m ? sane(Number(m[1])) : null;
}

const sane = (n: number) => (Number.isInteger(n) && n >= 1 && n <= 100 ? n : null);

/** '34.95' and '34,95' are euros; a whole NUMBER is cents (Shopify's .js answers). */
function euros(price: string | number | null | undefined): number | null {
  if (typeof price === "number") {
    if (!Number.isFinite(price) || price <= 0) return null;
    return Number.isInteger(price) ? price / 100 : price;
  }
  let s = String(price ?? "").replace(/[^0-9.,]/g, "");
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  const n = Number(s);
  return s && Number.isFinite(n) && n > 0 ? n : null;
}

const oneDecimal = (n: number) => Math.round(n * 10) / 10;
const money = (n: number) => n.toFixed(2).replace(".", ",");

type OptionKey = "option1" | "option2" | "option3";

/** The option that is really a number of pieces, or null. */
export function quantityOption(product: QuantityProduct | null | undefined): QuantityOption | null {
  const options = product?.options ?? [];
  const variants = product?.variants ?? [];
  for (let i = 0; i < options.length; i++) {
    const place = options[i]?.position;
    const key = `option${place && place >= 1 && place <= 3 ? place : i + 1}` as OptionKey;
    const name = String(options[i]?.name ?? "").trim();
    const values = [...new Set(variants.map((v) => v?.[key]).filter((x): x is string => !!x))];
    if (values.length < 2) continue;
    const hint = quantityNameHint(name);
    const units = new Map<string, number>();
    for (const v of values) {
      const n = unitsOf(v, hint);
      if (n !== null) units.set(v, n);
    }
    // Every value must be a number of pieces, and the numbers must differ.
    if (units.size !== values.length || new Set(units.values()).size < 2) continue;
    // "3x lampen" under an option called Model is one lamp with three lights.
    if (hint === "no" && values.some((v) => LAMP_ANYWHERE.test(v))) continue;

    const byQty = new Map<number, { label: string; prices: number[] }>();
    for (const v of variants) {
      const label = v?.[key];
      const qty = label ? units.get(label) : undefined;
      const price = euros(v?.price);
      if (!label || qty === undefined || price === null) continue;
      const row = byQty.get(qty) ?? { label, prices: [] };
      row.prices.push(price);
      byQty.set(qty, row);
    }
    const all = [...byQty.entries()]
      .map(([qty, r]) => ({ qty, label: r.label, price: Math.min(...r.prices), mixed: new Set(r.prices).size > 1 }))
      .sort((a, b) => a.qty - b.qty);
    if (all.length < 2) continue;

    // Does the price behave like a number of pieces?
    const base = all[0].price / all[0].qty;
    let last = 0;
    let quantity = true;
    for (const r of all) {
      if (r.price <= last || r.price / r.qty > base * ROUNDING) quantity = false;
      last = r.price;
    }
    if (!quantity) continue;

    const notes: string[] = [];
    if (all[0].qty !== 1)
      notes.push(
        `They sell no single lamp. The percentages are compared with their smallest pack (${all[0].qty} pieces for ${money(all[0].price)}).`
      );
    if (all.some((r) => r.mixed))
      notes.push("Their price is not the same for every other choice (like the colour). The lowest price is used.");
    const fits = all.filter((r) => r.qty <= QUANTITY_MAX);
    const tooBig = all.filter((r) => r.qty > QUANTITY_MAX).map((r) => `${r.qty}x`);
    if (tooBig.length) notes.push(`Left out: ${tooBig.join(", ")}. ${QUANTITY_MAX} pieces is the most here.`);

    return {
      optionName: name,
      optionIndex: i,
      values,
      tiers: fits.map((r) => ({ qty: r.qty, pct: oneDecimal(Math.max(0, 100 * (1 - r.price / (base * r.qty)))) })),
      rows: fits.map((r) => ({ label: r.label, qty: r.qty, price: r.price })),
      singlePrice: all[0].qty === 1 ? all[0].price : null,
      notes,
    };
  }
  return null;
}

/** The same thing as an offer the bundle panel can take over. Without a 1x row
 *  nobody could buy a single lamp, so that row is added (the server does the same
 *  for bundle apps). */
export function quantityBundle(q: QuantityOption): CompetitorBundle {
  const addSingle = q.tiers.length > 0 && !q.tiers.some((t) => t.qty === 1);
  return {
    tiers: addSingle ? [{ qty: 1, pct: 0 }, ...q.tiers] : q.tiers,
    source: q.optionName ? `the ${q.optionName} option` : "an option",
    notes: addSingle ? [...q.notes, "A 1x row at the normal price was added."] : q.notes,
    rows: q.rows.map((r) => ({ label: r.label, qty: r.qty, price: r.price })),
  };
}
