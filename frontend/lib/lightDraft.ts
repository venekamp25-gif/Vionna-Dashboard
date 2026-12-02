/**
 * Home Decor: the lamp the operator is working on (no React here, so it is tested
 * directly: tests/lightDraft.test.ts). lib/lightProduct.tsx keeps it in the browser.
 */
import { bundleProblems, cleanTiers, exactTiers, houseBundle, lightPriceCents } from "./lightBundle";
import type { BundleMode, BundleTier, CompetitorBundle, KachingRecipe, LightBundle } from "./lightBundle";
import type { ImportedLamp, LightHints } from "./lightImport";
import { sameLamp } from "./lightImport";
import { nameInText, replaceName, storeName, storeNames, type NameRow, type NameStoreStatus, type PrefixMap } from "./lightNames";

export type LightStoreKey = "nl" | "de" | "com";
export const LIGHT_STORES: LightStoreKey[] = ["nl", "de", "com"];
export type LightTypes = Record<LightStoreKey, string>;

/** One market's generated copy. The claims are warn-only: the operator decides. */
export interface LightContent {
  description: string;
  metaDescription: string;
  mTitleSpecs: string;
  /** Spec claims (IP rating, wattage, lumen…) the competitor's page never stated. */
  unverifiedClaims: string[];
  /** Claims the competitor's page says the OPPOSITE of. */
  conflictingClaims?: string[];
  /** The words each flagged claim stands in. */
  claimWhere?: Record<string, string>;
  /** The other shop's own names that stand in this text. */
  sourceNameHits?: string[];
  sourceSpecs: string[];
  /** The copy came back in the wrong language even after one retry. */
  languageMismatch?: boolean;
  /** Lamp-type words of ANOTHER family that survived the retry ("tafellamp" for a
   *  stekkerlamp). */
  typeMismatch?: string[];
  /** Power/sensor claims the source never states, after one retry. */
  claimMismatch?: string[];
  /** Ticked keywords about another kind of lamp, left out of this text. */
  typeDropped?: string[];
  /** The native-editor pass: what it changed, or why its result was not used. */
  languagePass?: { applied: boolean; changes?: string[]; reason?: string };
  /** The operator changed this text by hand: ask before writing it again. */
  edited?: boolean;
  /** The lamp name this text was written with. */
  writtenName?: string;
  /** The name that was replaced in it, to point at what was left behind. */
  oldName?: string;
  /** The product type this text was written for. */
  writtenType?: string;
}

export const EMPTY_CONTENT: LightContent = {
  description: "",
  metaDescription: "",
  mTitleSpecs: "",
  unverifiedClaims: [],
  sourceSpecs: [],
};

/** What the product IS, read from the competitor's page at import (one LLM call).
 *  Seeds the keyword research and anchors the copy, so a plug-in night light is
 *  never researched or written up as a pendant or table lamp. */
export interface LightBrief {
  family: string;
  family_source?: string;
  type: LightTypes;
  /** The model's own type words before the canonical shop words replaced them. */
  type_model?: LightTypes;
  /** The word the operator typed when the brief was read ('' when none). */
  type_operator?: string;
  /** The word per store for Shopify's product type. */
  product_types?: LightTypes;
  what: string;
  placement: string;
  power: string;
  /** The power source the page itself proves ('' = not proven). */
  power_proven?: string;
  features: string[];
  search_terms: Partial<Record<LightStoreKey, string[]>>;
  terms_dropped?: string[];
  /** The other shop's brand and model names: never in our copy. */
  source_names?: string[];
  source_model?: string;
  /** false = Claude did not answer, so only the words on the page were used. */
  checked?: boolean;
  note?: string;
}

/** The variant option's words per market (Kleur/Zwart · Farbe/Schwarz ·
 *  Color/Black), keyed by the competitor's own value. */
export type LightOptionI18n = Partial<Record<LightStoreKey, { name: string; values: Record<string, string> }>>;

export interface LightImage {
  url: string;
  selected: boolean;
}

/** A researched keyword for one market: real Google volume, the operator ticks. */
export interface LightKeyword {
  keyword: string;
  volume: number | null;
  recommended: boolean;
  selected: boolean;
}

export interface LightNameIdea {
  name: string;
  word: string;
  why: string;
  status: "free" | "unknown";
}

/** The other shop's own word for the lamp, with the same prefix. */
export interface LightPageName {
  name: string;
  word: string;
  status: NameStoreStatus["status"];
  taken: NameRow[];
  close: NameRow[];
  warning: string;
}

export interface LightNameIdeas {
  /** What these ideas were made for: another reading of the page = new ideas. */
  key: string;
  /** null = the operator has to pick one first. */
  prefix: string | null;
  why: string;
  rulePrefix: string | null;
  prefixes: string[];
  perStore: Partial<LightTypes>;
  names: LightNameIdea[];
  /** Stores that could not be read, so nothing there is certain. */
  unreadable: string[];
}

/** One store's answer to publishing. */
export interface LightPublishResult {
  product_id?: number;
  handle?: string;
  name?: string;
  admin_url?: string;
  images?: number;
  variants?: number;
  activated?: boolean;
  /** It was already there from an earlier press: no second one was made. */
  reused?: boolean;
  /** An earlier press stopped halfway: this one finished that lamp. */
  finished?: boolean;
  status?: string;
  /** The product page layout ('' = the theme's normal page). */
  layout?: string;
  collections?: string[];
  category?: boolean;
  /** Sales channels the product is now on (Online Store, Shop, Google…). */
  channels?: string[];
  bundle?: { saved: boolean; recipe: KachingRecipe | null; error?: string; note?: string };
  metafield_errors?: string[];
  error?: string;
}

export interface LightDraft {
  /** What stands in the import field. */
  competitorUrl: string;
  /** The page the lamp below came from. */
  importedUrl: string;
  importedId: number | null;
  /** Competitor title + description, plain text. The ONLY source a spec claim may
   *  come from. */
  sourceText: string;
  /** The operator changed that text. */
  sourceTyped: boolean;
  sourceNote: string;
  competitorTitle: string;
  hints: LightHints | null;

  /** The shared lamp name; a store's own name only when it differs. */
  productName: string;
  productNames: Partial<LightTypes>;
  /** 'auto' = filled in by an idea: may be replaced by a better one. */
  nameSource: "auto" | "typed" | "";
  /** The prefix the operator picked ('' = none). undefined/null = the rule decides. */
  namePrefix?: string | null;
  nameIdeas: LightNameIdeas | null;
  namePageIdea: LightPageName | null;

  /** Shopify's product type, per store. The one source of truth for the type. */
  productTypes: LightTypes;
  /** Which of those the operator typed: never overwritten by Re-read. */
  typesTyped: Partial<Record<LightStoreKey, boolean>>;

  /** The variant axis exactly as the lamp has it: Kleur / Color / Design / light
   *  colour. NOT hardcoded to "colour": the live catalogue uses all four. */
  optionName: string;
  optionValues: string[];
  optionNote: string;
  /** The option in each market's own words; null until translated. */
  optionI18n: LightOptionI18n | null;
  /** The operator took the variants out; kept so they can come back. */
  variantsOut: { name: string; values: string[] } | null;

  price: string;
  compareAtPrice: string;

  images: LightImage[];
  /** Photos above the limit that were not imported. */
  droppedPhotos: number;
  imagesByValue: Record<string, string[]>;
  /** The operator linked photos to colours by hand. */
  photoLinksTyped: boolean;

  selectedStores: LightStoreKey[];
  keywords: Partial<Record<LightStoreKey, LightKeyword[]>>;
  content: Partial<Record<LightStoreKey, LightContent>>;
  tags: string[];

  bundle: LightBundle;
  competitorBundle: CompetitorBundle | null;
  competitorBundleNote: string;
  /** We really looked at their page. false = not yet, or it could not be read. */
  competitorBundleChecked: boolean;
  /** The competitor's price of one lamp, to work out their percentages. */
  competitorUnit: number | null;

  activate: boolean;
  /** Product understanding from the import step; null until read. */
  brief: LightBrief | null;
  /** Spec claims the operator ticked as checked for THIS lamp (lib/lightClaims
   *  keys): the box goes away and publish does not ask again. */
  checkedClaims: string[];
  /** What each store answered, so a reload keeps the links and the bundle step. */
  published: Partial<Record<LightStoreKey, LightPublishResult>>;
  /** Publish was sent there and no answer came yet. Also after a reload. */
  sent: LightStoreKey[];
}

const noTypes = (): LightTypes => ({ nl: "", de: "", com: "" });

export function emptyDraft(stores: LightStoreKey[] = LIGHT_STORES): LightDraft {
  return {
    competitorUrl: "",
    importedUrl: "",
    importedId: null,
    sourceText: "",
    sourceTyped: false,
    sourceNote: "",
    competitorTitle: "",
    hints: null,
    productName: "",
    productNames: {},
    nameSource: "",
    namePrefix: null,
    nameIdeas: null,
    namePageIdea: null,
    productTypes: noTypes(),
    typesTyped: {},
    optionName: "",
    optionValues: [],
    optionNote: "",
    optionI18n: null,
    variantsOut: null,
    price: "",
    compareAtPrice: "",
    images: [],
    droppedPhotos: 0,
    imagesByValue: {},
    photoLinksTyped: false,
    selectedStores: [...stores],
    keywords: {},
    content: {},
    tags: [],
    bundle: houseBundle(),
    competitorBundle: null,
    competitorBundleNote: "",
    competitorBundleChecked: false,
    competitorUnit: null,
    activate: false,
    brief: null,
    checkedClaims: [],
    published: {},
    sent: [],
  };
}

// ── loading what the browser kept ────────────────────────────────────────────
// A draft can be months old, or half of one: every field is checked, nothing may
// crash the page.

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const perStore = <T>(x: unknown, read: (v: unknown) => T | undefined): Partial<Record<LightStoreKey, T>> => {
  const out: Partial<Record<LightStoreKey, T>> = {};
  if (isObj(x))
    for (const s of LIGHT_STORES) {
      const v = read(x[s]);
      if (v !== undefined) out[s] = v;
    }
  return out;
};
const types = (x: unknown): LightTypes => ({ ...noTypes(), ...perStore(x, (v) => (typeof v === "string" ? v : undefined)) });

export function readStores(x: unknown): LightStoreKey[] {
  return LIGHT_STORES.filter((s) => Array.isArray(x) && x.includes(s));
}

function readTiers(x: unknown): BundleTier[] {
  if (!Array.isArray(x)) return [];
  return x
    .filter((t): t is Obj => isObj(t) && typeof t.qty === "number" && typeof t.pct === "number")
    .map((t) => ({
      qty: t.qty as number,
      pct: t.pct as number,
      ...(t.badge === true ? { badge: true } : {}),
      ...(t.preselect === true ? { preselect: true } : {}),
    }));
}

function readBundle(x: unknown): LightBundle {
  if (!isObj(x) || !["none", "own", "competitor"].includes(str(x.mode))) return houseBundle();
  const tiers = readTiers(x.tiers);
  if (x.mode !== "none" && tiers.length === 0) return houseBundle();
  const k = isObj(x.kept) ? x.kept : {};
  const own = readTiers(k.own);
  const competitor = readTiers(k.competitor);
  const kept = { ...(own.length ? { own } : {}), ...(competitor.length ? { competitor } : {}) };
  return { mode: x.mode as BundleMode, tiers, ...(own.length || competitor.length ? { kept } : {}) };
}

function readCompetitorBundle(x: unknown): CompetitorBundle | null {
  if (!isObj(x)) return null;
  const tiers = readTiers(x.tiers);
  if (!tiers.length) return null;
  const rows = Array.isArray(x.rows)
    ? x.rows
        .filter((r): r is Obj => isObj(r) && typeof r.qty === "number")
        .map((r) => ({ label: str(r.label), qty: r.qty as number, price: num(r.price) }))
    : undefined;
  return { tiers, source: str(x.source), notes: strs(x.notes), ...(rows ? { rows } : {}) };
}

/** What the server read, or what the browser kept, as a brief nothing crashes on. */
export function readBrief(x: unknown): LightBrief | null {
  if (!isObj(x)) return null;
  return {
    ...(x as unknown as LightBrief),
    family: str(x.family),
    type: types(x.type),
    what: str(x.what),
    placement: str(x.placement),
    power: str(x.power),
    features: strs(x.features),
    search_terms: perStore(x.search_terms, (v) => (Array.isArray(v) ? strs(v) : undefined)),
    terms_dropped: strs(x.terms_dropped),
    source_names: strs(x.source_names),
    product_types: isObj(x.product_types) ? types(x.product_types) : undefined,
    note: str(x.note),
    checked: x.checked === false ? false : true,
  };
}

function readContent(x: unknown): LightContent | undefined {
  if (!isObj(x)) return undefined;
  return {
    ...(x as unknown as LightContent),
    description: str(x.description),
    metaDescription: str(x.metaDescription),
    mTitleSpecs: str(x.mTitleSpecs),
    unverifiedClaims: strs(x.unverifiedClaims),
    conflictingClaims: strs(x.conflictingClaims),
    sourceNameHits: strs(x.sourceNameHits),
    sourceSpecs: strs(x.sourceSpecs),
    typeMismatch: strs(x.typeMismatch),
    claimMismatch: strs(x.claimMismatch),
    typeDropped: strs(x.typeDropped),
    claimWhere: isObj(x.claimWhere) ? (x.claimWhere as Record<string, string>) : {},
    writtenName: typeof x.writtenName === "string" ? x.writtenName : undefined,
    oldName: str(x.oldName),
    writtenType: typeof x.writtenType === "string" ? x.writtenType : undefined,
    languagePass: isObj(x.languagePass) ? (x.languagePass as unknown as LightContent["languagePass"]) : undefined,
    edited: x.edited === true,
  };
}

function readIdeas(x: unknown): LightNameIdeas | null {
  if (!isObj(x)) return null;
  return {
    key: str(x.key),
    prefix: typeof x.prefix === "string" ? x.prefix : null,
    why: str(x.why),
    rulePrefix: typeof x.rulePrefix === "string" ? x.rulePrefix : null,
    prefixes: strs(x.prefixes),
    perStore: perStore(x.perStore, (v) => (typeof v === "string" ? v : undefined)),
    names: (Array.isArray(x.names) ? x.names : [])
      .filter((n): n is Obj => isObj(n) && !!str(n.name))
      .map((n) => ({ name: str(n.name), word: str(n.word), why: str(n.why), status: n.status === "free" ? "free" : "unknown" })),
    unreadable: strs(x.unreadable),
  };
}

function readPageIdea(x: unknown): LightPageName | null {
  if (!isObj(x) || !str(x.name)) return null;
  const rows = (v: unknown): NameRow[] => (Array.isArray(v) ? (v.filter(isObj) as unknown as NameRow[]) : []);
  const status = str(x.status);
  return {
    name: str(x.name),
    word: str(x.word),
    status: (["free", "taken", "elsewhere", "close"].includes(status) ? status : "unknown") as LightPageName["status"],
    taken: rows(x.taken),
    close: rows(x.close),
    warning: str(x.warning),
  };
}

/** Whatever the browser kept → a draft this version understands. `stores`: what is
 *  ticked when the draft does not say. Never throws. */
export function loadDraft(raw: unknown, stores: LightStoreKey[] = LIGHT_STORES): LightDraft {
  const d = emptyDraft(stores);
  if (!isObj(raw)) return d;
  const r = raw;
  const brief = readBrief(r.brief);
  const competitorTitle = str(r.competitorTitle);
  const images = (Array.isArray(r.images) ? r.images : [])
    .filter((i): i is Obj => isObj(i) && !!str(i.url))
    .map((i) => ({ url: str(i.url), selected: i.selected !== false }));
  const imported = !!(competitorTitle || str(r.sourceText) || images.length);

  // Before 2 Dec 2026 there was one type (the Dutch word). It was the operator's
  // own when the reading of the page had not filled it in.
  const oldType = str(r.productType).trim();
  const oldTyped =
    !!oldType && (oldType === (brief?.type_operator ?? "").trim() || oldType !== (brief?.type?.nl ?? "").trim());
  const hasTypes = isObj(r.productTypes);

  const productName = str(r.productName);
  // An older draft did not keep which name its texts were written with.
  const content = perStore(r.content, readContent);
  for (const s of LIGHT_STORES) {
    const c = content[s];
    if (c && c.writtenName === undefined && nameInText(productName, copyText(c))) c.writtenName = productName.trim();
  }
  const picked = readStores(r.selectedStores);
  const nameSource =
    r.nameSource === "auto" || r.nameSource === "typed" || r.nameSource === ""
      ? r.nameSource
      : !productName.trim()
        ? ""
        : productName.trim() === competitorTitle.trim()
          ? "auto"
          : "typed";
  return {
    ...d,
    competitorUrl: str(r.competitorUrl),
    importedUrl: str(r.importedUrl) || (imported ? str(r.competitorUrl) : ""),
    importedId: num(r.importedId),
    sourceText: str(r.sourceText),
    sourceTyped: r.sourceTyped === true,
    sourceNote: str(r.sourceNote),
    competitorTitle,
    hints: isObj(r.hints) ? (r.hints as LightHints) : null,
    productName,
    productNames: perStore(r.productNames, (v) => (typeof v === "string" ? v : undefined)),
    nameSource,
    namePrefix: typeof r.namePrefix === "string" ? r.namePrefix : null,
    nameIdeas: readIdeas(r.nameIdeas),
    namePageIdea: readPageIdea(r.namePageIdea),
    productTypes: hasTypes
      ? types(r.productTypes)
      : { nl: oldType || (brief?.type?.nl ?? ""), de: brief?.type?.de ?? "", com: brief?.type?.com ?? "" },
    typesTyped: hasTypes ? perStore(r.typesTyped, (v) => (v === true ? true : undefined)) : oldTyped ? { nl: true } : {},
    optionName: str(r.optionName),
    optionValues: strs(r.optionValues),
    optionNote: str(r.optionNote),
    optionI18n: isObj(r.optionI18n)
      ? perStore(r.optionI18n, (v) =>
          isObj(v) ? { name: str(v.name), values: isObj(v.values) ? (v.values as Record<string, string>) : {} } : undefined
        )
      : null,
    variantsOut: isObj(r.variantsOut) ? { name: str(r.variantsOut.name), values: strs(r.variantsOut.values) } : null,
    price: str(r.price),
    compareAtPrice: str(r.compareAtPrice),
    images,
    droppedPhotos: num(r.droppedPhotos) ?? 0,
    imagesByValue: isObj(r.imagesByValue)
      ? Object.fromEntries(Object.entries(r.imagesByValue).map(([k, v]) => [k, strs(v)]))
      : {},
    photoLinksTyped: r.photoLinksTyped === true,
    // An empty old draft had only NL ticked; that was nobody's choice.
    selectedStores: picked.length && imported ? picked : [...stores],
    keywords: perStore(r.keywords, (v) =>
      Array.isArray(v)
        ? v
            .filter((k): k is Obj => isObj(k) && !!str(k.keyword))
            .map((k) => ({
              keyword: str(k.keyword),
              volume: num(k.volume),
              recommended: k.recommended === true,
              selected: k.selected === true,
            }))
        : undefined
    ),
    content,
    tags: strs(r.tags),
    bundle: readBundle(r.bundle),
    competitorBundle: readCompetitorBundle(r.competitorBundle),
    competitorBundleNote: str(r.competitorBundleNote),
    competitorBundleChecked: r.competitorBundleChecked === true,
    competitorUnit: num(r.competitorUnit),
    activate: r.activate === true,
    brief,
    checkedClaims: strs(r.checkedClaims),
    sent: readStores(r.sent),
    published: perStore(r.published, (v) => (isObj(v) && num(v.product_id) !== null ? (v as LightPublishResult) : undefined)),
  };
}

// ── importing ────────────────────────────────────────────────────────────────

export function hasImport(d: LightDraft): boolean {
  return !!(d.competitorTitle || d.sourceText || d.images.length);
}

/** Text somebody (or Claude) wrote and no store has yet. */
export function unpublishedCopy(d: LightDraft): LightStoreKey[] {
  return LIGHT_STORES.filter((s) => !d.published[s] && (d.content[s]?.description ?? "").trim().length > 0);
}

/** Stores whose bundle only stands on this page: it could not be saved on the product. */
export function unsavedBundle(d: LightDraft): LightStoreKey[] {
  return LIGHT_STORES.filter((s) => {
    const b = d.published[s]?.bundle;
    return !!b?.recipe && !b.saved;
  });
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** A freshly read page. Another lamp: a clean slate (only the store choice stays),
 *  because a type or name typed for lamp A used to end up on lamp B. The same lamp:
 *  everything the operator typed stays, the page's own facts are refreshed. */
export function draftAfterImport(d: LightDraft, lamp: ImportedLamp): LightDraft {
  const again = hasImport(d) && sameLamp(d.importedUrl, lamp.url);
  const base = again ? d : emptyDraft(d.selectedStores);
  const typed = again && d.sourceTyped && !!d.sourceText.trim();
  // Their page gave nothing this time: what was read before is still their text.
  const kept = again && !typed && !!lamp.noText && d.sourceText.trim().length > lamp.sourceText.length;
  const before = new Map(base.images.map((i) => [i.url, i.selected]));
  const out = base.variantsOut;
  const stayOut = !!out && out.name === lamp.optionName && sameList(out.values, lamp.optionValues);
  // "It is a number of pieces" can be wrong. Used as variants after all: it stays that way.
  // (A draft of the old screen has no optionNote: there a real pack must still go out.)
  const packs = lamp.quantityValues ?? [];
  const putBack =
    !!lamp.quantityName &&
    !!base.optionNote &&
    base.optionName === lamp.quantityName &&
    sameList(base.optionValues, packs);
  const sameOption = putBack || (base.optionName === lamp.optionName && sameList(base.optionValues, lamp.optionValues));
  const keepLinks = base.photoLinksTyped && (sameOption || stayOut);
  const readBefore = base.competitorBundle && !fromOption(base.competitorBundle) ? base.competitorBundle : null;
  return {
    ...base,
    competitorUrl: lamp.url,
    // The same lamp keeps its first link: a tracking code is not another page.
    importedUrl: again ? d.importedUrl : lamp.url,
    importedId: lamp.productId ?? (again ? d.importedId : null),
    competitorTitle: lamp.title,
    sourceText: typed || kept ? d.sourceText : lamp.sourceText,
    sourceTyped: typed,
    sourceNote: typed
      ? "You changed this text yourself, so it stayed. Empty it and import again to get the page's own text."
      : kept
        ? "Their page could not be read this time, so the text from before stayed."
        : lamp.sourceNote,
    hints: lamp.hints,
    optionName: putBack ? base.optionName : stayOut ? "" : lamp.optionName,
    optionValues: putBack ? base.optionValues : stayOut ? [] : lamp.optionValues,
    variantsOut: putBack
      ? null
      : stayOut
        ? out
        : lamp.quantityName && lamp.optionValues.length === 0
          ? { name: lamp.quantityName, values: packs }
          : null,
    optionNote: lamp.optionNote,
    optionI18n: sameOption || stayOut || base.optionName === lamp.optionName ? base.optionI18n : null,
    price: base.price.trim() ? base.price : lamp.price,
    images: lamp.images.map((url) => ({ url, selected: before.get(url) ?? true })),
    droppedPhotos: lamp.droppedPhotos,
    imagesByValue: keepLinks ? base.imagesByValue : lamp.imagesByValue,
    photoLinksTyped: keepLinks,
    // What was read on their page stays until the new answer is there.
    competitorBundle: readBefore ?? lamp.quantity,
    competitorBundleNote: base.competitorBundleNote,
    competitorUnit: lamp.unitPrice,
  };
}

/** Nothing on the page yet (the store choice does not count). */
export function isBlank(d: LightDraft): boolean {
  return JSON.stringify(d) === JSON.stringify(emptyDraft(d.selectedStores));
}

// ── the competitor's bundle ──────────────────────────────────────────────────

/** What the server answers about the competitor's page. */
export interface LightBundleRead {
  status: "found" | "no_bundle" | "blocked" | "app_present_no_deal" | "app_unreadable";
  app: string | null;
  source: string;
  tiers: BundleTier[];
  rows: { label: string; qty: number; price: number | null }[];
  notes: string[];
  /** One ready sentence for the panel. */
  note: string;
}

/** Made from their own "Pack" option (quantityBundle in lightQuantity). */
const fromOption = (b: CompetitorBundle) => /^(?:the .+|an) option$/i.test(b.source);

/** Their own "Pack" option as an offer, when that is what we have. */
export const packOffer = (d: LightDraft): CompetitorBundle | null =>
  d.competitorBundle && fromOption(d.competitorBundle) ? d.competitorBundle : null;

/** The answer about their bundle, in the draft. "Could not read it" is never "they
 *  have none": then what we already had stays. `quantity`: their own "Pack" option. */
export function withBundleRead(d: LightDraft, r: LightBundleRead, quantity: CompetitorBundle | null): Partial<LightDraft> {
  if (r.status === "found" && r.tiers.length > 0) {
    const next: CompetitorBundle = {
      tiers: r.tiers,
      source: r.source || r.app || "their page",
      notes: [
        ...(r.notes ?? []),
        ...(quantity ? ["They also sell packs, so one piece here can be a pack. Check it on their page."] : []),
      ],
      rows: r.rows ?? [],
    };
    // The operator took over the pack numbers a moment ago, untouched: follow along.
    const follow =
      d.bundle.mode === "competitor" && !!d.competitorBundle && exactTiers(d.bundle.tiers, d.competitorBundle.tiers);
    return {
      competitorBundle: next,
      competitorBundleNote: r.note ?? "",
      competitorBundleChecked: true,
      ...(follow ? { bundle: { ...d.bundle, tiers: cleanTiers(next.tiers) } } : {}),
    };
  }
  const note = [r.note, ...(r.notes ?? [])].filter(Boolean).join(" ");
  if (r.status === "blocked" || r.status === "app_unreadable" || r.status === "found")
    return { competitorBundleNote: note, competitorBundleChecked: false };
  // A real answer: no deal on their page. Their pack option is still an offer.
  return { competitorBundle: quantity, competitorBundleNote: quantity ? "" : note, competitorBundleChecked: true };
}

// ── small helpers for the page ───────────────────────────────────────────────

/** ["a", "b", "c"] → "a, b and c" */
export function listAnd(words: string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** Translated option words, under the ones the operator typed meanwhile. */
export function mergeOptionWords(found: LightOptionI18n, typed: LightOptionI18n | null): LightOptionI18n {
  const out: LightOptionI18n = {};
  for (const s of LIGHT_STORES) {
    const a = found[s];
    const b = typed?.[s];
    if (!a && !b) continue;
    const own = Object.fromEntries(Object.entries(b?.values ?? {}).filter(([, v]) => v.trim()));
    out[s] = { name: b?.name.trim() ? b.name : (a?.name ?? ""), values: { ...(a?.values ?? {}), ...own } };
  }
  return out;
}

/** A new keyword search keeps what the operator ticked and unticked: a tick that is not the advice. */
export function keepTicks(before: LightKeyword[] | undefined, found: LightKeyword[]): LightKeyword[] {
  const touched = (before ?? []).filter((k) => k.selected !== k.recommended);
  const was = new Map(touched.map((k) => [k.keyword.toLowerCase(), k.selected]));
  return found.map((k) => ({ ...k, selected: was.get(k.keyword.toLowerCase()) ?? k.selected }));
}

/** A second press answers less (the lamp was already there): what the first answer
 *  said stays, except the sales channels, which it did again. */
export function mergeResult(before: LightPublishResult | undefined, now: LightPublishResult): LightPublishResult {
  if (!before || !now.reused || before.product_id !== now.product_id) return now;
  const older = (before.metafield_errors ?? []).filter((e) => !/^sales channel/i.test(e));
  return {
    ...before,
    ...now,
    bundle: now.bundle ?? before.bundle,
    metafield_errors: [...new Set([...older, ...(now.metafield_errors ?? [])])],
  };
}

/** The warnings of one store, each said once. About the page layout only the newest counts. */
export function tidyWarnings(list: string[]): string[] {
  const shown = new Map<string, string>();
  for (const w of list) {
    const said = w.replace(/^from the earlier press: /i, "");
    if (!shown.has(said)) shown.set(said, w);
  }
  const page = [...shown.keys()].filter((w) => /choose the layout/i.test(w));
  for (const w of page.slice(0, -1)) shown.delete(w);
  return [...shown.values()];
}

export const isLive = (r: LightPublishResult): boolean => (r.status ? r.status === "active" : !!r.activated);

// ── what the lamp is ─────────────────────────────────────────────────────────

/** The word the OPERATOR typed (Dutch first). Only that word may overrule what
 *  Claude read: a word the reading filled in would lock a wrong family. */
export function typedTypeWord(d: Pick<LightDraft, "productTypes" | "typesTyped">): string {
  for (const s of LIGHT_STORES) if (d.typesTyped[s] && d.productTypes[s].trim()) return d.productTypes[s].trim();
  return "";
}

/** The reading's types in the fields the operator did not type. */
export function fillTypes(
  d: Pick<LightDraft, "productTypes" | "typesTyped">,
  from: Partial<LightTypes> | null | undefined
): LightTypes {
  const out = { ...d.productTypes };
  for (const s of LIGHT_STORES) if (!d.typesTyped[s] && str(from?.[s]).trim()) out[s] = str(from?.[s]).trim();
  return out;
}

/** The reading's own word per store (an older server only knew `type`). */
export function briefTypes(brief: Pick<LightBrief, "type" | "product_types"> | null | undefined): LightTypes {
  const out = noTypes();
  for (const s of LIGHT_STORES) out[s] = str(brief?.product_types?.[s]).trim() || str(brief?.type?.[s]).trim();
  return out;
}

/** The word one store's text is held against. */
export function typeFor(d: Pick<LightDraft, "productTypes" | "brief">, s: LightStoreKey): string {
  return d.productTypes[s].trim() || d.brief?.type?.[s] || "unknown";
}

/** The type as ONE word, for the calls that take one (Dutch first). */
export function mainType(d: Pick<LightDraft, "productTypes">): string {
  for (const s of LIGHT_STORES) if (d.productTypes[s].trim()) return d.productTypes[s].trim();
  return "";
}

const trimmedTypes = (d: Pick<LightDraft, "productTypes">): LightTypes => ({
  nl: d.productTypes.nl.trim(),
  de: d.productTypes.de.trim(),
  com: d.productTypes.com.trim(),
});

// ── names ────────────────────────────────────────────────────────────────────

export function prefixMap(d: Pick<LightDraft, "nameIdeas">): PrefixMap | null {
  return d.nameIdeas ? { prefix: d.nameIdeas.prefix, perStore: d.nameIdeas.perStore } : null;
}

export function nameFor(d: Pick<LightDraft, "productName" | "productNames" | "nameIdeas">, s: LightStoreKey): string {
  return storeName(d.productName, s, d.productNames, prefixMap(d));
}

export function namesFor(
  d: Pick<LightDraft, "productName" | "productNames" | "nameIdeas">,
  stores: LightStoreKey[]
): Partial<LightTypes> {
  return storeNames(d.productName, stores, d.productNames, prefixMap(d));
}

/** What the name ideas depend on. Another answer here means new ideas. */
export function ideasKey(d: Pick<LightDraft, "importedUrl" | "brief">): string {
  const b = d.brief;
  return b ? JSON.stringify([d.importedUrl, b.family, b.power, b.source_names ?? []]) : "";
}

/** All three fields of one market's copy as one text. */
export function copyText(c: LightContent | undefined): string {
  return c ? [c.description, c.metaDescription, c.mTitleSpecs].join("\n") : "";
}

// ── what goes to the server ──────────────────────────────────────────────────

export type ServerContent = Partial<
  Record<LightStoreKey, { description: string; meta_description: string; m_title_specs: string }>
>;

export function serverContent(d: LightDraft, stores: LightStoreKey[]): ServerContent {
  const out: ServerContent = {};
  for (const s of stores) {
    const c = d.content[s];
    if (c) out[s] = { description: c.description, meta_description: c.metaDescription, m_title_specs: c.mTitleSpecs };
  }
  return out;
}

/** What the spec check needs: our text, and everything it is held against. */
export function claimBody(d: LightDraft, stores: LightStoreKey[]) {
  return {
    content: serverContent(d, stores),
    source_text: d.sourceText,
    product_title: d.competitorTitle,
    product_type: d.productTypes.nl.trim(),
    product_types: trimmedTypes(d),
    product_name: d.productName.trim(),
    product_names: namesFor(d, stores),
    brief: d.brief ?? undefined,
  };
}

/** Everything the spec check looks at, as one text: another key, another check. */
export function claimKey(d: LightDraft, stores: LightStoreKey[]): string {
  return JSON.stringify(claimBody(d, stores));
}

/** Everything publish (and its check) needs, for these stores. */
export function publishBody(d: LightDraft, stores: LightStoreKey[]) {
  const photos = d.images.filter((i) => i.selected).map((i) => i.url);
  return {
    ...claimBody(d, stores),
    stores,
    source_url: (d.importedUrl || d.competitorUrl).trim(),
    option_name: d.optionName,
    option_values: d.optionValues,
    option_i18n: d.optionI18n ?? undefined,
    price: d.price,
    compare_at_price: d.compareAtPrice.trim() || undefined,
    images: photos,
    // Only photos that really go up: a skipped one would be asked for a variant.
    images_by_value: Object.fromEntries(
      Object.entries(d.imagesByValue)
        .filter(([value]) => d.optionValues.includes(value))
        .map(([value, urls]) => [value, urls.filter((u) => photos.includes(u))] as const)
        .filter(([, urls]) => urls.length > 0)
    ),
    tags: d.tags,
    bundle:
      d.bundle.mode === "none"
        ? null
        : {
            source: (d.bundle.mode === "competitor" ? "competitor" : "own") as "own" | "competitor",
            tiers: cleanTiers(d.bundle.tiers),
          },
    activate: d.activate,
  };
}

// ── is it ready? ─────────────────────────────────────────────────────────────

export interface TodoItem {
  text: string;
  /** Id of the field it is about, so the line can jump there. */
  target: string;
}

export interface ReadyContext {
  /** Connected stores; null = we could not ask, which is not "none". */
  connected: LightStoreKey[] | null;
  /** Markets whose text is being written right now. */
  writing: LightStoreKey[];
  label: (s: LightStoreKey) => string;
}

/** The ticked stores publishing can go to. */
export function publishStores(d: LightDraft, connected: LightStoreKey[] | null): LightStoreKey[] {
  return LIGHT_STORES.filter((s) => d.selectedStores.includes(s) && (!connected || connected.includes(s)));
}

/** Why it cannot be published yet. Empty = go. */
export function stillMissing(d: LightDraft, ctx: ReadyContext): TodoItem[] {
  const out: TodoItem[] = [];
  const stores = publishStores(d, ctx.connected);
  if (d.selectedStores.length === 0) out.push({ text: "Pick at least one store.", target: "light-stores" });
  else if (stores.length === 0)
    out.push({ text: "None of the ticked stores is connected yet. See the top of the page.", target: "light-connect" });
  if (!d.productName.trim()) out.push({ text: "A product name.", target: "light-name" });
  if (!d.price.trim()) out.push({ text: "A price.", target: "light-price" });
  else if (lightPriceCents(d.price) === null)
    out.push({ text: `"${d.price.trim()}" is not a price.`, target: "light-price" });
  for (const s of stores) {
    if (ctx.writing.includes(s)) out.push({ text: `The text for ${ctx.label(s)} is still being written.`, target: `light-copy-${s}` });
    else if (!(d.content[s]?.description ?? "").trim())
      out.push({ text: `The text for ${ctx.label(s)}.`, target: `light-copy-${s}` });
  }
  for (const p of bundleProblems(d.bundle)) out.push({ text: `The bundle: ${p}`, target: "light-bundle" });
  return out;
}

/** "€ 1.234,50" → 123450. Nothing usable → null. */
function cents(price: string): number | null {
  const whole = lightPriceCents(price);
  if (whole === null) return null;
  const m = /[.,](\d{1,2})\s*$/.exec(price.replace(/[^0-9.,]/g, ""));
  return whole - 95 + (m ? Number(m[1].padEnd(2, "0")) : 0);
}

/** Worth a look, never a wall. */
export function worthALook(d: LightDraft, ctx: ReadyContext): TodoItem[] {
  const out: TodoItem[] = [];
  const stores = publishStores(d, ctx.connected);
  for (const s of d.selectedStores)
    if (ctx.connected && ctx.connected.length > 0 && !ctx.connected.includes(s))
      out.push({ text: `${ctx.label(s)} is not connected, so it is skipped.`, target: "light-connect" });
  if (!d.images.some((i) => i.selected)) out.push({ text: "No photo is selected.", target: "light-photos" });
  const pays = lightPriceCents(d.price);
  const was = d.compareAtPrice.trim() ? cents(d.compareAtPrice) : null;
  if (d.compareAtPrice.trim() && was === null)
    out.push({ text: `"${d.compareAtPrice.trim()}" is not a price, so there will be no compare-at price.`, target: "light-compare" });
  else if (was !== null && pays !== null && was <= pays)
    out.push({ text: "The compare-at price is not higher than the price, so it shows no discount.", target: "light-compare" });
  for (const s of stores) {
    const c = d.content[s];
    if (!d.productTypes[s].trim()) out.push({ text: `The product type for ${ctx.label(s)} is empty.`, target: "light-types" });
    if (c?.languageMismatch) out.push({ text: `The text for ${ctx.label(s)} is in the wrong language.`, target: `light-copy-${s}` });
    const name = nameFor(d, s);
    const text = copyText(c);
    if (c?.writtenName && name && replaceName(text, c.writtenName, name) !== text)
      out.push({ text: `The text for ${ctx.label(s)} still says "${c.writtenName}".`, target: `light-copy-${s}` });
  }
  return out;
}
