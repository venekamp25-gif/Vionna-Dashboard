/**
 * Home Decor: from a competitor's product to what the portal works with (no React
 * here, so it is tested directly: tests/lightImport.test.ts).
 */
import { BODY_TEXT_THIN, bodyHtmlText, productPageUrl } from "./browserScrape";
import type { CompetitorBundle } from "./lightBundle";
import { quantityBundle, quantityOption } from "./lightQuantity";

/** The server uploads at most this many (LIGHT_MAX_IMAGES in backend/server.py). */
export const MAX_PHOTOS = 12;
/** The copy step reads 6,000 characters and the reading step 8,000: keep the whole
 *  page (Aora's dimmer details stood beyond an earlier cut at 4,000). */
const MAX_SOURCE = 12_000;

/** The other shop's own labels: extra words for the reader, never facts. */
export interface LightHints {
  product_type?: string;
  tags?: string | string[];
  handle?: string;
  options?: string[];
  vendor?: string;
  domain?: string;
}

/** The part of a scraped Shopify product this needs. */
export interface ImportProduct {
  id?: number;
  title?: string;
  handle?: string;
  body_html?: string;
  product_type?: string;
  tags?: string | string[];
  vendor?: string;
  options?: { name: string; values: string[]; position?: number }[];
  variants?: {
    id?: number;
    option1?: string | null;
    option2?: string | null;
    option3?: string | null;
    price: string;
    featured_image?: { src?: string } | null;
  }[];
  images?: { src: string; variant_ids?: number[] }[];
  /** How our server got it. Without product data on the page its number is made up. */
  _debug?: { path?: string };
}

export interface ImportedLamp {
  url: string;
  productId: number | null;
  title: string;
  sourceText: string;
  sourceNote: string;
  /** Neither the product data nor the page gave a description. */
  noText?: boolean;
  hints: LightHints;
  optionName: string;
  optionValues: string[];
  optionNote: string;
  /** At most 12, in the shop's own order. */
  images: string[];
  droppedPhotos: number;
  imagesByValue: Record<string, string[]>;
  /** What to fill in as the price. '' = we do not know the price of one lamp. */
  price: string;
  /** The competitor's price of ONE lamp, for working out percentages. */
  unitPrice: number | null;
  /** Their "Pack" option as an offer, when they have one. */
  quantity: CompetitorBundle | null;
  /** The name of that option. '' when there is none. */
  quantityName: string;
  /** Its values, so the operator can use them as variants after all. */
  quantityValues?: string[];
}

/** "https://www.Shop.com/collections/x/products/Glow?variant=1" → "shop.com/products/Glow" */
export function lampKey(url: string | null | undefined): string {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  const page = productPageUrl(raw);
  if (!page) return raw.replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  const u = new URL(page);
  const handle = u.pathname.replace(/^.*\/products\//, "");
  return `${u.hostname.replace(/^www\./, "")}/products/${handle}`;
}

/** The same lamp on the same shop (tracking codes and language paths do not count). */
export function sameLamp(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = lampKey(a);
  return !!x && x === lampKey(b);
}

function domainOf(url: string): string {
  try {
    return new URL(url.trim()).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** "39,95" → 39.95; nothing usable → Infinity, so it is never the lowest price. */
function euros(price: string | number | null | undefined): number {
  const n = Number(String(price ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : Infinity;
}

const abs = (src: string) => (src.startsWith("//") ? `https:${src}` : src);
const short = (values: string[]) => values.slice(0, 6).join(", ") + (values.length > 6 ? ", …" : "");

/** What our server says when it really saw the page. Anything else: it did not. */
const PAGE_WAS_READ = ["json", "page", "empty"];

export function readImport(
  p: ImportProduct,
  url: string,
  pageText?: string | null,
  pageStatus?: string
): ImportedLamp {
  const title = p.title ?? "";

  // The description: the .json body when the shop filled it, else the text of the
  // product PAGE (theme-section shops leave body_html empty: one shop had the
  // whole story only on the page). A short body is kept in front of it.
  const bodyText = bodyHtmlText(p.body_html ?? "");
  const thin = bodyText.length < BODY_TEXT_THIN;
  const page = (pageText ?? "").trim();
  const fromPage = thin && !!page;
  const desc = fromPage ? [bodyText, page].filter(Boolean).join("\n") : bodyText;
  const sourceText = [title, desc].join(" ").trim().slice(0, MAX_SOURCE);
  const sourceNote = fromPage
    ? "Read from the product page itself. Check it before you go on."
    : thin && pageStatus && !PAGE_WAS_READ.includes(pageStatus)
      ? "Their page could not be read. Press Import again in a minute, or paste their description here and press Re-read."
      : thin
        ? "No description found. Paste the competitor's description here, so the copy has facts to work with, then press Re-read."
        : "";

  // "2 Pack / 4 Pack" is a bundle, never variants: every variant gets one price.
  const quantity = quantityOption(p);
  const options = p.options ?? [];
  const rest = options.filter((_, i) => i !== quantity?.optionIndex);
  // The variant axis exactly as this lamp has it (Kleur, Color, Design, light
  // colour…). With several real options the colour-like one becomes the variants.
  const multi = rest.filter((o) => (o.values ?? []).length > 1);
  const colourish = multi.find((o) => /colou?r|kleur|farbe|finish|design|licht|light|tint|väri|couleur/i.test(o.name ?? ""));
  const opt = colourish ?? multi[0] ?? rest[0];
  const optionName = opt?.name && opt.name !== "Title" ? opt.name : "";
  const optionValues = optionName ? (opt?.values ?? []).filter(Boolean) : [];
  const others = multi.filter((o) => o !== opt);
  const notes: string[] = [];
  if (quantity)
    notes.push(
      `"${quantity.optionName}" (${short(quantity.values)}) is a number of pieces, so it was not imported as variants.` +
        (quantity.tiers.some((t) => t.pct > 0) ? " You can take it over as a bundle in step 3." : "") +
        (quantity.singlePrice === null ? " They sell no single lamp, so fill in the price yourself." : "")
    );
  if (others.length)
    notes.push(
      `Not imported as variants: ${others.map((o) => `${o.name} (${short(o.values ?? [])})`).join("; ")}.` +
        // Only when a price was really filled in.
        (quantity?.singlePrice === null ? "" : " The price is the one of their first variant, so check it.")
    );

  // Every variant gets ONE price here: say it when theirs differ.
  const place = opt?.position ?? options.findIndex((o) => o === opt) + 1;
  const key = `option${place >= 1 && place <= 3 ? place : 1}` as "option1" | "option2" | "option3";
  const priced = optionValues
    .map((v) => [v, Math.min(...(p.variants ?? []).filter((x) => x[key] === v).map((x) => euros(x.price)))] as const)
    .filter(([, n]) => Number.isFinite(n));
  if (new Set(priced.map(([, n]) => n)).size > 1)
    notes.push(
      `Their price is not the same for every ${optionName} (${short(priced.map(([v, n]) => `${v}: ${n.toFixed(2)}`))}). ` +
        "Here all variants get the same price. Check it, take these variants out, or set the price per variant in Shopify after publishing."
    );

  // Photos per value. Two shapes exist and usually only one is filled: the link
  // stands on images[].variant_ids, or on variants[].featured_image.
  const imagesByValue: Record<string, string[]> = {};
  const link = (value: string, src: string) => {
    const list = (imagesByValue[value] ||= []);
    if (!list.includes(src)) list.push(src);
  };
  const valueOfVariant = new Map<number, string>();
  for (const v of p.variants ?? []) {
    const value = (v[key] ?? v.option1 ?? "") as string;
    if (v.id && value) valueOfVariant.set(v.id, value);
  }
  for (const im of p.images ?? [])
    for (const id of im.variant_ids ?? []) {
      const value = valueOfVariant.get(id);
      if (value && im.src) link(value, abs(im.src));
    }
  for (const v of p.variants ?? []) {
    const value = (v[key] ?? v.option1 ?? "") as string;
    const src = v.featured_image?.src;
    if (value && src && !imagesByValue[value]?.length) link(value, abs(src));
  }
  // Photos of values that are no variants here (a pack) would link to nothing.
  for (const value of Object.keys(imagesByValue)) if (!optionValues.includes(value)) delete imagesByValue[value];

  // At most 12, but never at the cost of a colour's own photo.
  const all = [...new Set((p.images ?? []).map((im) => im.src).filter(Boolean).map(abs))];
  const keep = new Set<string>();
  for (const v of optionValues) {
    const own = (imagesByValue[v] ?? []).find((u) => all.includes(u));
    if (own && keep.size < MAX_PHOTOS) keep.add(own);
  }
  for (const u of all) if (keep.size < MAX_PHOTOS) keep.add(u);

  const first = p.variants?.[0]?.price ?? "";
  const firstNumber = Number(String(first).replace(",", "."));
  return {
    url: url.trim(),
    productId: typeof p.id === "number" && p._debug?.path !== "html-jsonld" ? p.id : null,
    title,
    sourceText,
    sourceNote,
    noText: thin && !fromPage,
    hints: {
      product_type: p.product_type || undefined,
      tags: p.tags && p.tags.length ? p.tags : undefined,
      handle: p.handle || undefined,
      options: options
        .filter((o) => o.name && o.name !== "Title")
        .map((o) => `${o.name}: ${(o.values ?? []).slice(0, 12).join(", ")}`),
      vendor: p.vendor || undefined,
      domain: domainOf(url) || undefined,
    },
    optionName,
    optionValues,
    optionNote: notes.join(" "),
    images: all.filter((u) => keep.has(u)),
    droppedPhotos: all.length - keep.size,
    imagesByValue,
    price: quantity ? (quantity.singlePrice === null ? "" : quantity.singlePrice.toFixed(2)) : String(first),
    unitPrice: quantity ? quantity.singlePrice : Number.isFinite(firstNumber) && firstNumber > 0 ? firstNumber : null,
    quantity: quantity ? quantityBundle(quantity) : null,
    quantityName: quantity?.optionName ?? "",
    quantityValues: quantity?.values ?? [],
  };
}
