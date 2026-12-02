import { test } from "node:test";
import assert from "node:assert/strict";

import {
  briefTypes,
  claimBody,
  draftAfterImport,
  emptyDraft,
  fillTypes,
  hasImport,
  ideasKey,
  isBlank,
  isLive,
  keepTicks,
  listAnd,
  loadDraft,
  mainType,
  mergeOptionWords,
  mergeResult,
  tidyWarnings,
  nameFor,
  packOffer,
  publishBody,
  publishStores,
  stillMissing,
  typeFor,
  typedTypeWord,
  unpublishedCopy,
  unsavedBundle,
  withBundleRead,
  worthALook,
  type LightBrief,
  type LightBundleRead,
  type LightContent,
  type LightDraft,
  type LightStoreKey,
} from "../lib/lightDraft";
import { HOUSE_TIERS, type CompetitorBundle } from "../lib/lightBundle";
import type { ImportedLamp } from "../lib/lightImport";

const BRIEF: LightBrief = {
  family: "plugin",
  type: { nl: "Stekkerlamp", de: "Steckdosenlampe", com: "Plug-in light" },
  type_operator: "",
  what: "Een stekkerlamp.",
  placement: "stopcontact",
  power: "socket",
  features: ["dimbaar"],
  search_terms: { nl: ["stekkerlamp"] },
};

const copy = (description: string, more: Partial<LightContent> = {}): LightContent => ({
  description,
  metaDescription: "",
  mTitleSpecs: "",
  unverifiedClaims: [],
  sourceSpecs: [],
  ...more,
});

const lamp = (more: Partial<ImportedLamp> = {}): ImportedLamp => ({
  url: "https://shop.com/products/glow",
  productId: 7,
  title: "Glow",
  sourceText: "Glow. A lamp.",
  sourceNote: "",
  hints: { vendor: "Shop" },
  optionName: "Color",
  optionValues: ["Black", "White"],
  optionNote: "",
  images: ["https://x/1.jpg", "https://x/2.jpg"],
  droppedPhotos: 0,
  imagesByValue: { Black: ["https://x/1.jpg"] },
  price: "39.00",
  unitPrice: 39,
  quantity: null,
  quantityName: "",
  ...more,
});

// ── loading what the browser kept ────────────────────────────────────────────

/** A draft exactly as v1.331 wrote it. */
const OLD = {
  competitorUrl: "https://shop.com/products/glow",
  sourceText: "Glow. A lamp.",
  competitorTitle: "Glow",
  productName: "PLUGIFY Luno",
  productType: "Stekkerlamp",
  optionName: "Color",
  optionValues: ["Black"],
  optionI18n: { nl: { name: "Kleur", values: { Black: "Zwart" } } },
  price: "39",
  compareAtPrice: "",
  images: [{ url: "https://x/1.jpg", selected: false }],
  imagesByValue: { Black: ["https://x/1.jpg"] },
  selectedStores: ["nl"],
  keywords: { nl: [{ keyword: "stekkerlamp", volume: 100, recommended: true, selected: true }] },
  content: { nl: { description: "Tekst", metaDescription: "", mTitleSpecs: "", unverifiedClaims: ["w30"], sourceSpecs: [] } },
  tags: [],
  kaching: true,
  bundleCollection: "bundel-2",
  activate: true,
  brief: BRIEF,
  checkedClaims: ["w30"],
};

test("a draft of the old version loads: type, name, bundle and store choice", () => {
  const d = loadDraft(JSON.parse(JSON.stringify(OLD)));
  assert.deepEqual(d.productTypes, { nl: "Stekkerlamp", de: "Steckdosenlampe", com: "Plug-in light" });
  // The reading had filled that word in, so the operator did not type it.
  assert.deepEqual(d.typesTyped, {});
  assert.equal(d.nameSource, "typed");
  assert.equal(d.importedUrl, OLD.competitorUrl);
  assert.deepEqual(d.bundle, { mode: "own", tiers: HOUSE_TIERS });
  assert.deepEqual(d.selectedStores, ["nl"]);
  assert.equal(d.images[0].selected, false);
  assert.equal(d.content.nl?.description, "Tekst");
  assert.deepEqual(d.checkedClaims, ["w30"]);
  assert.equal("kaching" in d, false);
  assert.equal("bundleCollection" in d, false);
});

test("a type the operator typed in the old version is still theirs", () => {
  assert.deepEqual(loadDraft({ ...OLD, productType: "Nachtlamp" }).typesTyped, { nl: true });
  assert.deepEqual(loadDraft({ ...OLD, brief: { ...BRIEF, type_operator: "Stekkerlamp" } }).typesTyped, { nl: true });
  assert.equal(typedTypeWord(loadDraft({ ...OLD, productType: "Nachtlamp" })), "Nachtlamp");
});

test("the competitor's title as the name was never typed", () => {
  assert.equal(loadDraft({ ...OLD, productName: "Glow" }).nameSource, "auto");
  assert.equal(loadDraft({ ...OLD, productName: "" }).nameSource, "");
});

test("an empty old draft ticks all stores, a chosen set is kept", () => {
  assert.deepEqual(loadDraft({ selectedStores: ["nl"] }).selectedStores, ["nl", "de", "com"]);
  assert.deepEqual(loadDraft({ selectedStores: ["nl"] }, ["de"]).selectedStores, ["de"]);
  assert.deepEqual(loadDraft(OLD, ["de"]).selectedStores, ["nl"]);
});

test("rubbish never crashes the page", () => {
  for (const raw of [null, undefined, 1, "x", [], {}, { brief: 1, content: [], images: "x", keywords: { nl: 3 } }])
    assert.equal(loadDraft(raw).productName, "");
  const d = loadDraft({
    brief: { features: "x", search_terms: 4 },
    content: { nl: { description: 5, sourceSpecs: null }, xx: {} },
    images: [null, { url: "a" }, { nope: 1 }],
    imagesByValue: { Black: "x" },
    bundle: { mode: "own", tiers: [{ qty: "2", pct: 3 }, null] },
    competitorBundle: { tiers: [] },
    nameIdeas: { names: [{ name: "" }, { name: "PLUGIFY Luno", status: "weird" }] },
    namePageIdea: { name: "PLUGIFY Glow", status: "weird", taken: "x" },
    published: { nl: { product_id: "x" }, de: { product_id: 4 } },
    selectedStores: ["nl", "dk"],
    sourceText: "x",
  });
  assert.deepEqual(d.brief?.features, []);
  assert.deepEqual(d.brief?.search_terms, {});
  assert.equal(d.content.nl?.description, "");
  assert.deepEqual(d.images, [{ url: "a", selected: true }]);
  assert.deepEqual(d.imagesByValue, { Black: [] });
  assert.deepEqual(d.bundle.tiers, HOUSE_TIERS);
  assert.equal(d.competitorBundle, null);
  assert.deepEqual(d.nameIdeas?.names, [{ name: "PLUGIFY Luno", word: "", why: "", status: "unknown" }]);
  assert.equal(d.namePageIdea?.status, "unknown");
  assert.deepEqual(Object.keys(d.published), ["de"]);
  assert.deepEqual(d.selectedStores, ["nl"]);
});

test("what this version saves comes back the same", () => {
  let d = draftAfterImport(emptyDraft(), lamp());
  d = {
    ...d,
    productName: "LUNIFY Boca",
    nameSource: "auto",
    namePrefix: "",
    productTypes: { nl: "Wandlamp", de: "Wandleuchte", com: "Wall light" },
    typesTyped: { de: true },
    bundle: { mode: "competitor", tiers: [{ qty: 1, pct: 0 }, { qty: 2, pct: 24.4, badge: true, preselect: true }] },
    content: { nl: copy("Tekst", { edited: true, writtenName: "LUNIFY Boca" }) },
    published: { nl: { product_id: 5, name: "LUNIFY Boca" } },
    brief: { ...BRIEF, checked: false, note: "x" },
    competitorBundle: { tiers: [{ qty: 2, pct: 10 }], source: "Kaching", notes: ["n"], rows: [{ label: "2x", qty: 2, price: null }] },
  };
  const back = loadDraft(JSON.parse(JSON.stringify(d)));
  assert.equal(back.namePrefix, "");
  assert.deepEqual(back.typesTyped, { de: true });
  assert.deepEqual(back.bundle, d.bundle);
  assert.equal(back.content.nl?.edited, true);
  assert.equal(back.content.nl?.writtenName, "LUNIFY Boca");
  assert.deepEqual(back.published, d.published);
  assert.equal(back.brief?.checked, false);
  assert.deepEqual(back.competitorBundle, d.competitorBundle);
  assert.deepEqual(loadDraft(JSON.parse(JSON.stringify(back))), back);
});

// ── importing ────────────────────────────────────────────────────────────────

const worked = (): LightDraft => ({
  ...draftAfterImport(emptyDraft(["nl", "de"]), lamp()),
  productName: "PLUGIFY Luno",
  nameSource: "typed",
  productTypes: { nl: "Nachtlamp", de: "", com: "" },
  typesTyped: { nl: true },
  price: "49",
  compareAtPrice: "79",
  brief: BRIEF,
  content: { nl: copy("Tekst") },
  keywords: { nl: [{ keyword: "k", volume: 1, recommended: true, selected: false }] },
  checkedClaims: ["w30"],
  activate: true,
  bundle: { mode: "own", tiers: [{ qty: 1, pct: 0 }, { qty: 3, pct: 40 }] },
  optionI18n: { nl: { name: "Kleur", values: { Black: "Zwart" } } },
});

test("another lamp is a clean slate, only the store choice stays", () => {
  const d = draftAfterImport(worked(), lamp({ url: "https://shop.com/products/other", title: "Other", optionValues: ["Red"] }));
  assert.equal(d.productName, "");
  assert.deepEqual(d.productTypes, { nl: "", de: "", com: "" });
  assert.deepEqual(d.typesTyped, {});
  assert.equal(d.price, "39.00");
  assert.equal(d.compareAtPrice, "");
  assert.equal(d.brief, null);
  assert.deepEqual(d.content, {});
  assert.deepEqual(d.keywords, {});
  assert.deepEqual(d.checkedClaims, []);
  assert.equal(d.activate, false);
  assert.deepEqual(d.bundle.tiers, HOUSE_TIERS);
  assert.equal(d.optionI18n, null);
  assert.deepEqual(d.selectedStores, ["nl", "de"]);
  assert.equal(d.competitorTitle, "Other");
});

test("the same lamp again: what the operator did stays, the page is refreshed", () => {
  const before = worked();
  before.images = [{ url: "https://x/1.jpg", selected: false }, { url: "https://x/2.jpg", selected: true }];
  const d = draftAfterImport(
    before,
    lamp({
      url: "https://www.shop.com/products/glow?utm_source=x",
      sourceText: "Glow. New text.",
      images: ["https://x/1.jpg", "https://x/3.jpg"],
      droppedPhotos: 2,
      price: "45.00",
    })
  );
  assert.equal(d.productName, "PLUGIFY Luno");
  assert.deepEqual(d.typesTyped, { nl: true });
  assert.equal(d.price, "49");
  assert.equal(d.compareAtPrice, "79");
  assert.equal(d.content.nl?.description, "Tekst");
  assert.deepEqual(d.checkedClaims, ["w30"]);
  assert.equal(d.bundle.tiers[1].qty, 3);
  assert.equal(d.sourceText, "Glow. New text.");
  assert.deepEqual(d.images, [
    { url: "https://x/1.jpg", selected: false },
    { url: "https://x/3.jpg", selected: true },
  ]);
  assert.equal(d.droppedPhotos, 2);
  assert.deepEqual(d.optionI18n, { nl: { name: "Kleur", values: { Black: "Zwart" } } });
  assert.equal(d.brief, BRIEF, "the old reading stays until the new one is there");
});

test("a description the operator pasted is not wiped by importing again", () => {
  const before = { ...worked(), sourceText: "My own text", sourceTyped: true };
  const d = draftAfterImport(before, lamp());
  assert.equal(d.sourceText, "My own text");
  assert.equal(d.sourceTyped, true);
  assert.match(d.sourceNote, /it stayed/);
  // Emptied on purpose: the page's text comes back.
  assert.equal(draftAfterImport({ ...before, sourceText: " " }, lamp()).sourceText, "Glow. A lamp.");
  // Another lamp never keeps it.
  assert.equal(draftAfterImport(before, lamp({ url: "https://shop.com/products/other" })).sourceText, "Glow. A lamp.");
});

test("hand-linked photos and taken-out variants survive the same lamp, not another option", () => {
  const linked = { ...worked(), imagesByValue: { White: ["https://x/2.jpg"] }, photoLinksTyped: true };
  assert.deepEqual(draftAfterImport(linked, lamp()).imagesByValue, { White: ["https://x/2.jpg"] });
  assert.deepEqual(draftAfterImport(linked, lamp({ optionValues: ["Black"] })).imagesByValue, { Black: ["https://x/1.jpg"] });
  const out = { ...worked(), optionName: "", optionValues: [], variantsOut: { name: "Color", values: ["Black", "White"] } };
  assert.deepEqual(draftAfterImport(out, lamp()).optionValues, []);
  assert.deepEqual(draftAfterImport(out, lamp({ optionValues: ["Black"] })).optionValues, ["Black"]);
});

test("a price of one lamp is only filled in when there is one", () => {
  assert.equal(draftAfterImport(emptyDraft(), lamp({ price: "" })).price, "");
  assert.equal(draftAfterImport(emptyDraft(), lamp({ price: "34.95" })).price, "34.95");
});

test("copy that no store has yet", () => {
  const d = worked();
  assert.equal(hasImport(d), true);
  assert.deepEqual(unpublishedCopy(d), ["nl"]);
  assert.deepEqual(unpublishedCopy({ ...d, published: { nl: { product_id: 1 } } }), []);
  assert.deepEqual(unpublishedCopy({ ...d, content: { nl: copy("  ") } }), []);
});

test("an empty page is empty, whatever stores are ticked", () => {
  assert.equal(isBlank(emptyDraft()), true);
  assert.equal(isBlank(emptyDraft(["de"])), true);
  assert.equal(isBlank({ ...emptyDraft(), competitorUrl: "x" }), false);
  assert.equal(isBlank(worked()), false);
});

// ── the competitor's bundle ──────────────────────────────────────────────────

const PACK: CompetitorBundle = {
  tiers: [{ qty: 1, pct: 0 }, { qty: 2, pct: 0 }, { qty: 4, pct: 24.4 }],
  source: "the Pack option",
  notes: [],
};
const read = (more: Partial<LightBundleRead>): LightBundleRead => ({
  status: "no_bundle", app: null, source: "", tiers: [], rows: [], notes: [], note: "", ...more,
});
const FOUND = read({
  status: "found", app: "Kaching", source: "Kaching", tiers: [{ qty: 1, pct: 0 }, { qty: 2, pct: 20 }], notes: ["n"],
});

test("a bundle that was found is offered, never chosen", () => {
  const d = worked();
  const p = withBundleRead(d, FOUND, null);
  assert.deepEqual(p.competitorBundle, { tiers: FOUND.tiers, source: "Kaching", notes: ["n"], rows: [] });
  assert.equal("bundle" in p, false);
  assert.match(withBundleRead(d, FOUND, PACK).competitorBundle!.notes[1], /also sell packs/);
});

test("pack numbers the operator just took over follow a better answer, changed ones stay", () => {
  const d: LightDraft = { ...worked(), competitorBundle: PACK, bundle: { mode: "competitor", tiers: PACK.tiers } };
  assert.deepEqual(withBundleRead(d, FOUND, PACK).bundle?.tiers.map((t) => t.pct), [0, 20]);
  const changed: LightDraft = { ...d, bundle: { mode: "competitor", tiers: [{ qty: 1, pct: 0 }, { qty: 2, pct: 30 }] } };
  assert.equal("bundle" in withBundleRead(changed, FOUND, PACK), false);
});

test("could not read is never 'no bundle'", () => {
  const had: LightDraft = { ...worked(), competitorBundle: { ...PACK, source: "Kaching" } };
  for (const status of ["blocked", "app_unreadable"] as const) {
    const p = withBundleRead(had, read({ status, note: "Could not read." }), null);
    assert.equal("competitorBundle" in p, false);
    assert.equal(p.competitorBundleNote, "Could not read.");
  }
  const none = withBundleRead(had, read({ note: "They have no bundle on this page." }), null);
  assert.equal(none.competitorBundle, null);
  assert.equal(none.competitorBundleNote, "They have no bundle on this page.");
  // No deal on the page, but their pack option is an offer too.
  const pack = withBundleRead(had, read({ note: "They have no bundle on this page." }), PACK);
  assert.equal(pack.competitorBundle, PACK);
  assert.equal(pack.competitorBundleNote, "");
  const other = withBundleRead(had, read({ status: "app_present_no_deal", note: "A.", notes: ["B."] }), null);
  assert.equal(other.competitorBundleNote, "A. B.");
});

test("importing the same lamp again keeps the bundle that was read, until the new answer", () => {
  const had = { ...worked(), competitorBundle: { ...PACK, source: "Kaching" }, competitorBundleNote: "x" };
  assert.equal(draftAfterImport(had, lamp()).competitorBundle?.source, "Kaching");
  assert.equal(draftAfterImport(had, lamp()).competitorBundleNote, "x");
  // Their pack option is read again, so the new one counts.
  const pack = { ...had, competitorBundle: PACK };
  assert.equal(draftAfterImport(pack, lamp()).competitorBundle, null);
  assert.equal(draftAfterImport(pack, lamp({ quantity: PACK })).competitorBundle, PACK);
  const other = draftAfterImport(had, lamp({ url: "https://shop.com/products/other" }));
  assert.equal(other.competitorBundle, null);
  assert.equal(other.competitorBundleNote, "");
});

// ── small helpers ────────────────────────────────────────────────────────────

test("words in a row", () => {
  assert.equal(listAnd([]), "");
  assert.equal(listAnd(["a"]), "a");
  assert.equal(listAnd(["a", "b"]), "a and b");
  assert.equal(listAnd(["a", "b", "c"]), "a, b and c");
});

test("option words the operator typed while they were translated stay", () => {
  const found = {
    nl: { name: "Kleur", values: { Black: "Zwart", White: "Wit" } },
    de: { name: "Farbe", values: { Black: "Schwarz" } },
  };
  assert.deepEqual(mergeOptionWords(found, null), found);
  assert.deepEqual(mergeOptionWords(found, { nl: { name: "", values: { Black: "Antraciet", White: " " } } }).nl, {
    name: "Kleur",
    values: { Black: "Antraciet", White: "Wit" },
  });
  assert.equal(mergeOptionWords(found, { com: { name: "Colour", values: {} } }).com?.name, "Colour");
});

test("a new keyword search keeps the ticks", () => {
  const k = (keyword: string, selected: boolean) => ({ keyword, volume: 1, recommended: true, selected });
  assert.deepEqual(
    keepTicks([k("Stekkerlamp", false), k("oud", true)], [k("stekkerlamp", true), k("nieuw", true)]).map((x) => x.selected),
    [false, true]
  );
  assert.deepEqual(keepTicks(undefined, [k("a", true)]).map((x) => x.selected), [true]);
});

test("a second press keeps what the first one said", () => {
  const first = {
    product_id: 5, name: "PLUGIFY Luno", images: 8, variants: 2, layout: "kaching-standaard",
    metafield_errors: ["sales channel TikTok: no", "image upload failed: x"],
  };
  const again = { product_id: 5, reused: true, name: "PLUGIFY Luno", channels: ["Shop"], metafield_errors: [] };
  const r = mergeResult(first, again);
  assert.equal(r.images, 8);
  assert.equal(r.layout, "kaching-standaard");
  assert.equal(r.reused, true);
  assert.deepEqual(r.channels, ["Shop"]);
  assert.deepEqual(r.metafield_errors, ["image upload failed: x"]);
  // Another product is another answer.
  assert.equal(mergeResult(first, { product_id: 6, reused: true }).images, undefined);
  assert.equal(mergeResult(undefined, again), again);
});

test("live or draft: what the store says wins over what we asked for", () => {
  assert.equal(isLive({ product_id: 1, status: "active", activated: false }), true);
  assert.equal(isLive({ product_id: 1, status: "draft", activated: true }), false);
  // An answer without a status: what was ticked.
  assert.equal(isLive({ product_id: 1, activated: true }), true);
  assert.equal(isLive({ product_id: 1 }), false);
});

// ── types ────────────────────────────────────────────────────────────────────

test("the reading fills the types, never over a typed one", () => {
  const d = worked();
  const filled = fillTypes(d, { nl: "Stekkerlamp", de: "Steckdosenlampe", com: "" });
  assert.deepEqual(filled, { nl: "Nachtlamp", de: "Steckdosenlampe", com: "" });
  assert.equal(typedTypeWord(d), "Nachtlamp");
  assert.equal(typedTypeWord({ productTypes: { nl: "A", de: "B", com: "" }, typesTyped: { de: true } }), "B");
  assert.equal(typedTypeWord({ productTypes: { nl: "A", de: "", com: "" }, typesTyped: {} }), "");
  assert.equal(mainType({ productTypes: { nl: " ", de: "B", com: "C" } }), "B");
});

test("an older server only knows the reading's own words", () => {
  assert.deepEqual(briefTypes(BRIEF), { nl: "Stekkerlamp", de: "Steckdosenlampe", com: "Plug-in light" });
  assert.deepEqual(briefTypes({ ...BRIEF, product_types: { nl: "A", de: "", com: "C" } }), { nl: "A", de: "Steckdosenlampe", com: "C" });
  assert.deepEqual(briefTypes(null), { nl: "", de: "", com: "" });
});

test("new ideas are only needed for another reading", () => {
  const d = worked();
  assert.equal(ideasKey({ ...d, brief: null }), "");
  assert.equal(ideasKey(d), ideasKey({ ...d, brief: { ...BRIEF, what: "other words" } }));
  assert.notEqual(ideasKey(d), ideasKey({ ...d, brief: { ...BRIEF, power: "solar" } }));
});

// ── what goes to the server ──────────────────────────────────────────────────

test("publishing sends a name and a type per store, and only photos that go up", () => {
  const d: LightDraft = {
    ...worked(),
    productName: " LUNIFY  Boca ",
    productTypes: { nl: " Wandlamp ", de: "Wandleuchte", com: "" },
    content: { nl: copy("NL", { metaDescription: "m", mTitleSpecs: "t" }), de: copy("DE") },
    images: [{ url: "https://x/1.jpg", selected: false }, { url: "https://x/2.jpg", selected: true }],
    imagesByValue: { Black: ["https://x/1.jpg"], White: ["https://x/1.jpg", "https://x/2.jpg"], Gone: ["https://x/2.jpg"] },
  };
  const b = publishBody(d, ["de"]);
  assert.deepEqual(b.stores, ["de"]);
  assert.deepEqual(b.product_names, { de: "LUMIFY Boca" });
  assert.equal(nameFor(d, "nl"), "LUNIFY Boca");
  assert.equal(b.product_type, "Wandlamp");
  assert.deepEqual(b.product_types, { nl: "Wandlamp", de: "Wandleuchte", com: "" });
  assert.deepEqual(b.content, { de: { description: "DE", meta_description: "", m_title_specs: "" } });
  assert.deepEqual(b.images, ["https://x/2.jpg"]);
  assert.deepEqual(b.images_by_value, { White: ["https://x/2.jpg"] });
  assert.equal(b.compare_at_price, "79");
  assert.equal(b.source_url, "https://shop.com/products/glow");
  assert.deepEqual(b.bundle, { source: "own", tiers: [{ qty: 1, pct: 0 }, { qty: 3, pct: 40, badge: true, preselect: true }] });
  for (const gone of ["kaching", "bundle_collection", "template_suffix"]) assert.equal(gone in b, false, gone);
  assert.equal(publishBody({ ...d, bundle: { mode: "none", tiers: [] } }, ["nl"]).bundle, null);
  assert.equal(publishBody({ ...d, compareAtPrice: " " }, ["nl"]).compare_at_price, undefined);
});

test("the spec check gets the names, so our own name is never 'the other shop's'", () => {
  const b = claimBody(worked(), ["nl"]);
  assert.equal(b.product_name, "PLUGIFY Luno");
  assert.deepEqual(b.product_names, { nl: "PLUGIFY Luno" });
  assert.equal(b.source_text, "Glow. A lamp.");
});

// ── is it ready? ─────────────────────────────────────────────────────────────

const ctx = (connected: LightStoreKey[] | null = ["nl", "de", "com"], writing: LightStoreKey[] = []) => ({
  connected,
  writing,
  label: (s: LightStoreKey) => ({ nl: "Netherlands", de: "Germany", com: "International" })[s],
});
const texts = (items: { text: string }[]) => items.map((i) => i.text);

test("what is still missing, in plain words, with a place to go", () => {
  const d = emptyDraft(["nl"]);
  assert.deepEqual(texts(stillMissing(d, ctx())), ["A product name.", "A price.", "The text for Netherlands."]);
  for (const i of stillMissing(d, ctx())) assert.ok(i.target.startsWith("light-"), i.target);
  assert.deepEqual(texts(stillMissing({ ...d, selectedStores: [] }, ctx())).slice(0, 1), ["Pick at least one store."]);
  assert.match(texts(stillMissing(d, ctx(["de"])))[0], /not connected|connected yet/);
  // Could not ask which stores are connected: that is not "none".
  assert.ok(!texts(stillMissing(d, ctx(null))).some((t) => /connected/.test(t)));
});

test("a ready lamp misses nothing; a broken price or bundle does", () => {
  const d: LightDraft = { ...worked(), selectedStores: ["nl"] };
  assert.deepEqual(stillMissing(d, ctx()), []);
  assert.deepEqual(texts(stillMissing({ ...d, price: "abc" }, ctx())), ['"abc" is not a price.']);
  assert.deepEqual(texts(stillMissing(d, ctx(null, ["nl"]))), ["The text for Netherlands is still being written."]);
  const bad = texts(stillMissing({ ...d, bundle: { mode: "own", tiers: [{ qty: 1, pct: 0 }] } }, ctx()));
  assert.ok(bad.length > 0 && bad.every((t) => t.startsWith("The bundle: ")), bad.join());
  assert.deepEqual(stillMissing({ ...d, bundle: { mode: "none", tiers: [] } }, ctx()), []);
});

test("a ticked store that is not connected is skipped, not forgotten", () => {
  const d: LightDraft = { ...worked(), selectedStores: ["nl", "de"] };
  assert.deepEqual(publishStores(d, ["nl"]), ["nl"]);
  assert.deepEqual(publishStores(d, null), ["nl", "de"]);
  assert.deepEqual(stillMissing(d, ctx(["nl"])), []);
  assert.ok(texts(worthALook(d, ctx(["nl"]))).includes("Germany is not connected, so it is skipped."));
});

test("worth a look: photos, compare-at price, empty type, an old name in the text", () => {
  const d: LightDraft = { ...worked(), selectedStores: ["nl"] };
  assert.deepEqual(worthALook(d, ctx()), []);
  const one = (more: Partial<LightDraft>) => texts(worthALook({ ...d, ...more }, ctx()));
  assert.deepEqual(one({ images: [] }), ["No photo is selected."]);
  // 49 becomes 49,95 for the customer.
  assert.match(one({ compareAtPrice: "49" })[0], /not higher than the price/);
  assert.match(one({ compareAtPrice: "49,95" })[0], /not higher than the price/);
  assert.deepEqual(one({ compareAtPrice: "50" }), []);
  assert.deepEqual(one({ compareAtPrice: "" }), []);
  assert.match(one({ compareAtPrice: "abc" })[0], /not a price/);
  assert.match(one({ productTypes: { nl: "", de: "", com: "" } })[0], /product type for Netherlands is empty/);
  assert.match(one({ content: { nl: copy("De PLUGIFY Oud is mooi", { writtenName: "PLUGIFY Oud" }) } })[0], /still says "PLUGIFY Oud"/);
  assert.deepEqual(one({ content: { nl: copy("De lamp is mooi", { writtenName: "PLUGIFY Oud" }) } }), []);
  // Only the prefix was added, and the text has it already.
  assert.deepEqual(
    one({ productName: "PLUGIFY Luno", productNames: {}, content: { nl: copy("De PLUGIFY Luno is mooi", { writtenName: "Luno" }) } }),
    []
  );
  assert.match(one({ content: { nl: copy("x", { languageMismatch: true }) } })[0], /wrong language/);
});

test("an older draft still knows which name its text was written with", () => {
  const load = (content: Partial<Record<LightStoreKey, LightContent>>) =>
    loadDraft({ productName: " PLUGIFY Luno ", content }).content;
  const c = load({ nl: copy("De PLUGIFY Luno is mooi"), de: copy("Eine Lampe"), com: copy("The PLUGIFY Luno", { writtenName: "PLUGIFY Old" }) });
  assert.equal(c.nl?.writtenName, "PLUGIFY Luno");
  assert.equal(c.de?.writtenName, undefined);
  assert.equal(c.com?.writtenName, "PLUGIFY Old");
  assert.equal(load({ nl: copy("x", { writtenName: 5 as unknown as string }) }).nl?.writtenName, undefined);
});

// ── what the review found (2 Dec 2026) ───────────────────────────────────────

const packLamp = (more: Partial<ImportedLamp> = {}) =>
  lamp({
    optionName: "",
    optionValues: [],
    optionNote: '"Fassung" (1x E27, 3x E27) is a number of pieces, so it was not imported as variants.',
    quantityName: "Fassung",
    quantityValues: ["1x E27", "3x E27"],
    imagesByValue: {},
    ...more,
  });

test("'a number of pieces' can be wrong: the values can be used as variants and stay that way", () => {
  const first = draftAfterImport(emptyDraft(), packLamp());
  assert.deepEqual(first.optionValues, []);
  assert.deepEqual(first.variantsOut, { name: "Fassung", values: ["1x E27", "3x E27"] });
  const used = { ...first, optionName: "Fassung", optionValues: ["1x E27", "3x E27"], variantsOut: null };
  const again = draftAfterImport(used, packLamp());
  assert.deepEqual([again.optionName, again.optionValues, again.variantsOut], ["Fassung", ["1x E27", "3x E27"], null]);
  // A draft of the old screen had a real pack as variants and no note: that must still go out.
  const old = draftAfterImport({ ...used, optionNote: "" }, packLamp());
  assert.deepEqual([old.optionName, old.optionValues], ["", []]);
  assert.deepEqual(old.variantsOut, { name: "Fassung", values: ["1x E27", "3x E27"] });
  // Colours stay variants next to a pack.
  const both = draftAfterImport(emptyDraft(), packLamp({ optionName: "Color", optionValues: ["Black"] }));
  assert.deepEqual([both.optionValues, both.variantsOut], [["Black"], null]);
});

test("their page gave nothing this time: the text from before stays", () => {
  const before = { ...worked(), sourceText: "Glow. A long text about the lamp." };
  const d = draftAfterImport(before, lamp({ sourceText: "Glow.", noText: true, sourceNote: "Their page could not be read." }));
  assert.equal(d.sourceText, "Glow. A long text about the lamp.");
  assert.match(d.sourceNote, /could not be read this time/);
  // Another lamp never gets it.
  const other = draftAfterImport(before, lamp({ url: "https://shop.com/products/other", sourceText: "X", noText: true }));
  assert.equal(other.sourceText, "X");
});

test("the same lamp keeps its first link and its product number", () => {
  const before = { ...worked(), importedId: 7 };
  const d = draftAfterImport(before, lamp({ url: "https://shop.com/products/glow?utm_source=x", productId: null }));
  assert.equal(d.importedUrl, before.importedUrl);
  assert.equal(d.importedId, 7);
});

test("photos linked by hand survive taking the variants out", () => {
  const out = {
    ...worked(),
    optionName: "",
    optionValues: [],
    variantsOut: { name: "Color", values: ["Black", "White"] },
    imagesByValue: { White: ["https://x/2.jpg"] },
    photoLinksTyped: true,
  };
  assert.deepEqual(draftAfterImport(out, lamp()).imagesByValue, { White: ["https://x/2.jpg"] });
});

test("only a real look at their page counts as checked", () => {
  const d = worked();
  assert.equal(emptyDraft().competitorBundleChecked, false);
  assert.equal(withBundleRead(d, FOUND, null).competitorBundleChecked, true);
  assert.equal(withBundleRead(d, read({}), null).competitorBundleChecked, true);
  assert.equal(withBundleRead(d, read({ status: "app_present_no_deal" }), null).competitorBundleChecked, true);
  for (const status of ["blocked", "app_unreadable"] as const)
    assert.equal(withBundleRead(d, read({ status }), null).competitorBundleChecked, false);
  // "Found" without rows is not an answer.
  assert.equal(withBundleRead(d, { ...FOUND, tiers: [] }, null).competitorBundleChecked, false);
  // A draft from before this was kept asks once more.
  assert.equal(loadDraft({ ...JSON.parse(JSON.stringify(OLD)) }).competitorBundleChecked, false);
  assert.equal(loadDraft(JSON.parse(JSON.stringify({ ...d, competitorBundleChecked: true }))).competitorBundleChecked, true);
  assert.equal(packOffer({ ...d, competitorBundle: PACK }), PACK);
  assert.equal(packOffer({ ...d, competitorBundle: { ...PACK, source: "Kaching" } }), null);
  assert.equal(packOffer({ ...d, competitorBundle: null }), null);
});

test("the rows of the other choice are kept, also after a reload", () => {
  const mine = [{ qty: 1, pct: 0 }, { qty: 3, pct: 35, badge: true, preselect: true }];
  const bundle = { mode: "competitor" as const, tiers: PACK.tiers, kept: { own: mine } };
  const back = loadDraft(JSON.parse(JSON.stringify({ ...worked(), bundle }))).bundle;
  assert.deepEqual(back.kept, { own: mine });
  assert.equal("kept" in loadDraft(JSON.parse(JSON.stringify(worked()))).bundle, false);
  // Their better answer replaces their rows, not mine.
  const d: LightDraft = { ...worked(), competitorBundle: PACK, bundle };
  assert.deepEqual(withBundleRead(d, FOUND, PACK).bundle?.kept, { own: mine });
  // A badge that was moved is a change of the operator, so their answer does not replace it.
  const moved: LightDraft = { ...d, bundle: { mode: "competitor", tiers: PACK.tiers.map((t, i) => ({ ...t, badge: i === 1 })) } };
  assert.equal("bundle" in withBundleRead(moved, FOUND, PACK), false);
});

test("a store that was sent and did not answer stays known after a reload", () => {
  assert.deepEqual(emptyDraft().sent, []);
  assert.deepEqual(loadDraft(JSON.parse(JSON.stringify(OLD))).sent, []);
  assert.deepEqual(loadDraft(JSON.parse(JSON.stringify({ ...worked(), sent: ["de", "xx"] }))).sent, ["de"]);
  assert.deepEqual(draftAfterImport({ ...worked(), sent: ["de"] }, lamp()).sent, ["de"], "the same lamp again");
  assert.deepEqual(draftAfterImport({ ...worked(), sent: ["de"] }, lamp({ url: "https://shop.com/products/other" })).sent, []);
});

test("a bundle that only stands on this page is asked about", () => {
  const recipe = { v: 1, tiers: [] } as unknown as NonNullable<NonNullable<LightDraft["published"]["nl"]>["bundle"]>["recipe"];
  const d = worked();
  assert.deepEqual(unsavedBundle(d), []);
  const p = (saved: boolean) => ({ product_id: 1, bundle: { saved, recipe } });
  assert.deepEqual(unsavedBundle({ ...d, published: { nl: p(false), de: p(true), com: { product_id: 2 } } }), ["nl"]);
});

test("a keyword that only followed the advice follows the new advice", () => {
  const k = (keyword: string, recommended: boolean, selected: boolean) => ({ keyword, volume: 1, recommended, selected });
  const ticks = (was: ReturnType<typeof k>[], found: ReturnType<typeof k>[]) => keepTicks(was, found).map((x) => x.selected);
  assert.deepEqual(ticks([k("a", false, false)], [k("a", true, true)]), [true]);
  assert.deepEqual(ticks([k("a", false, true)], [k("A", false, false)]), [true], "ticked by hand");
  assert.deepEqual(ticks([k("a", true, false)], [k("a", true, true)]), [false], "unticked by hand");
});

test("a text is held against the word in the field, else the reading's word", () => {
  const d = { productTypes: { nl: " Wandlamp ", de: "", com: "" }, brief: BRIEF };
  assert.equal(typeFor(d, "nl"), "Wandlamp");
  assert.equal(typeFor(d, "de"), "Steckdosenlampe");
  assert.equal(typeFor({ ...d, brief: null }, "de"), "unknown");
});

test("warnings of one store are said once, and only the newest line about the page layout", () => {
  const live = 'live at once, so it has the normal page. Choose the layout "kaching-standaard" in Shopify';
  const again = 'it is live, so its page stays as it is. When the bundle is on in Kaching, choose the layout "kaching-standaard" in Shopify';
  assert.deepEqual(tidyWarnings([live, `from the earlier press: ${live}`, again]), [again]);
  assert.deepEqual(tidyWarnings(["photo 3 failed", "from the earlier press: photo 3 failed", "sales channel Shop: no"]), [
    "photo 3 failed",
    "sales channel Shop: no",
  ]);
  assert.deepEqual(tidyWarnings(["from the earlier press: photo 3 failed"]), ["from the earlier press: photo 3 failed"]);
  assert.deepEqual(tidyWarnings([]), []);
});
