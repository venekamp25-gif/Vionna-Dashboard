import { test } from "node:test";
import assert from "node:assert/strict";

import {
  PtRow,
  PtStore,
  PtSummary,
  attentionCount,
  filterRows,
  fmtAge,
  fmtWhen,
  headline,
  needsAttention,
  orderNumber,
} from "../lib/paypalTracking";

const row = (order: string, status: PtRow["status"]): PtRow => ({
  order,
  verzonden: "2026-11-20",
  vervoerder: "YUNEXPRESS",
  status,
  tekst: "",
});

const store = (code: string, rijen: PtRow[], over: Partial<PtStore> = {}): PtStore => {
  const per = { in_paypal: 0, niet_in_paypal: 0, anders: 0, geannuleerd: 0, shopify: 0 };
  for (const r of rijen) per[r.status] += 1;
  return {
    code,
    naam: code === "com" ? ".com" : code.toUpperCase(),
    bijgewerkt: "2026-12-25T13:20:31Z",
    storing: null,
    tellers: {},
    per_status: per,
    weggelaten: 0,
    rijen,
    ...over,
  };
};

const sum = (winkels: PtStore[], over: Record<string, unknown> = {}): PtSummary => ({
  available: true,
  generated_at: "2026-12-25T13:20:31Z",
  age_minutes: 9,
  stale: false,
  dagen: 60,
  uitkomst: "goed",
  winkels,
  ...over,
});

test("only 'in PayPal' needs no attention", () => {
  assert.equal(needsAttention("in_paypal"), false);
  for (const s of ["niet_in_paypal", "anders", "geannuleerd", "shopify"] as const) assert.equal(needsAttention(s), true);
});

test("order numbers sort numerically", () => {
  assert.equal(orderNumber("#2086"), 2086);
  assert.equal(orderNumber("#TLS1043"), 1043);
  assert.equal(orderNumber("geen"), -1);
});

test("the default view shows only what needs attention, red before orange, newest first", () => {
  const de = store("de", [row("#2080", "in_paypal"), row("#2081", "geannuleerd"), row("#2090", "niet_in_paypal"), row("#2085", "shopify"), row("#2079", "anders")]);
  const got = filterRows([de], { view: "attention", store: "all", query: "" }).map((r) => r.order);
  assert.deepEqual(got, ["#2090", "#2079", "#2081", "#2085"]);
});

test("'all' includes the green rows; store and search filter", () => {
  const de = store("de", [row("#2080", "in_paypal"), row("#2090", "niet_in_paypal")]);
  const com = store("com", [row("#1043", "in_paypal")]);
  assert.equal(filterRows([de, com], { view: "all", store: "all", query: "" }).length, 3);
  assert.deepEqual(filterRows([de, com], { view: "all", store: "com", query: "" }).map((r) => r.order), ["#1043"]);
  assert.deepEqual(filterRows([de, com], { view: "all", store: "all", query: "#208" }).map((r) => r.order), ["#2080"]);
  assert.deepEqual(filterRows([de, com], { view: "all", store: "all", query: "1043" })[0].storeName, ".com");
});

test("attention count per store", () => {
  assert.equal(attentionCount(store("de", [row("#1", "in_paypal"), row("#2", "shopify"), row("#3", "anders")])), 2);
});

test("ages read like a person would say them", () => {
  assert.equal(fmtAge(0), "zojuist");
  assert.equal(fmtAge(1), "1 minuut geleden");
  assert.equal(fmtAge(9), "9 minuten geleden");
  assert.equal(fmtAge(130), "2 uur geleden");
  assert.equal(fmtAge(60 * 50), "2 dagen geleden");
});

test("headline: green only when everything is in PayPal and the overview is fresh", () => {
  assert.equal(headline(sum([store("de", [row("#1", "in_paypal")])])).tone, "ok");
  assert.equal(headline(sum([store("de", [])])).tone, "muted");
});

test("headline: never green when missing, old, unreadable or when rows were dropped", () => {
  assert.equal(headline({ available: false, reason: "er is nog geen overzicht" }).tone, "warning");
  assert.equal(headline(sum([store("de", [row("#1", "in_paypal")])], { stale: true, age_minutes: 300 })).tone, "danger");
  assert.equal(headline(sum([store("de", [row("#1", "in_paypal")], { storing: "niet kunnen kijken" })])).tone, "danger");
  assert.equal(headline(sum([store("de", [row("#1", "in_paypal")], { weggelaten: 2 })])).tone, "warning");
});

test("headline: red beats orange", () => {
  const h = headline(sum([store("de", [row("#1", "geannuleerd"), row("#2", "niet_in_paypal")])]));
  assert.equal(h.tone, "danger");
  assert.match(h.text, /^1 tracker staat niet/);
  assert.equal(headline(sum([store("de", [row("#1", "shopify")])])).tone, "warning");
});

test("headline: never green when the last run did not end well", () => {
  // fourth review 25 Dec: a storing or finding outside the rows (e.g. the ship-date repair) is only in uitkomst
  const allIn = [store("de", [row("#1", "in_paypal")])];
  const storing = headline(sum(allIn, { uitkomst: "storing" }));
  assert.equal(storing.tone, "danger");
  assert.match(storing.text, /niet alles nakijken/);
  const bevinding = headline(sum(allIn, { uitkomst: "bevinding" }));
  assert.equal(bevinding.tone, "warning");
  assert.match(bevinding.text, /Slack/);
  assert.equal(headline(sum(allIn, { uitkomst: null })).tone, "warning");
  assert.equal(headline(sum(allIn, { uitkomst: "iets anders" })).tone, "warning");
  assert.equal(headline(sum(allIn, { uitkomst: "goed" })).tone, "ok");
  const oranje = headline(sum([store("de", [row("#1", "geannuleerd")])], { uitkomst: "bevinding" }));
  assert.equal(oranje.tone, "warning");
  assert.match(oranje.text, /Kijk ook in Slack/);
  assert.doesNotMatch(headline(sum([store("de", [row("#1", "geannuleerd")])])).text, /Slack/);
});

test("headline: never green when a store section had an unknown shape", () => {
  const allIn = [store("de", [row("#1", "in_paypal")])];
  assert.equal(headline(sum(allIn, { onvolledig: 1 })).tone, "warning");
  assert.equal(headline(sum(allIn, { onvolledig: 0 })).tone, "ok");
});

// fifth review 25 Dec (read-only): a missing or not-updated store, a clock in the
// future and a repair storing next to a finding all showed green or hid things.
test("headline: a missing store, an empty overview or a store the last run did not update is never green", () => {
  const allIn = [store("de", [row("#1", "in_paypal")])];
  const mist = headline(sum(allIn, { ontbreekt: [".com"] }));
  assert.equal(mist.tone, "warning");
  assert.match(mist.text, /^Van \.com staat niets in het overzicht/);
  const oud = headline(sum([store("de", [row("#1", "in_paypal")], { niet_in_run: true })]));
  assert.equal(oud.tone, "warning");
  assert.match(oud.text, /^DE is bij de laatste run niet bijgewerkt/);
  assert.equal(headline(sum([])).tone, "warning");
  assert.match(headline(sum([])).text, /nog geen winkel/);
  const metRood = headline(sum([store("de", [row("#1", "niet_in_paypal")])], { ontbreekt: [".com"] }));
  assert.equal(metRood.tone, "danger");
  assert.match(metRood.text, /Daarnaast staat 1 tracker niet \(goed\) in PayPal\.$/);
});

test("headline: an overview from the future is never fresh", () => {
  const h = headline(sum([store("de", [row("#1", "in_paypal")])], { toekomst: true, stale: true }));
  assert.equal(h.tone, "danger");
  assert.match(h.text, /toekomst/);
});

// sixth review 25 Dec (read-only): an old or future overview, a store storing or a
// repair storing hid the red count or a missing store; a store code in storingen
// without its storing text was not counted.
test("headline: every red headline also names a missing store and the red count", () => {
  const rood = [store("de", [row("#1", "niet_in_paypal")])];
  const oud = headline(sum(rood, { stale: true, age_minutes: 300, ontbreekt: [".com"] }));
  assert.equal(oud.tone, "danger");
  assert.match(oud.text, /Van \.com staat niets in het overzicht\. Daarnaast staat 1 tracker niet \(goed\) in PayPal\.$/);
  assert.match(headline(sum(rood, { toekomst: true, stale: true })).text, /Daarnaast staat 1 tracker/);
  const st = headline(sum([store("de", [row("#1", "niet_in_paypal")], { storing: "x" })], { ontbreekt: [".com"] }));
  assert.match(st.text, /^De laatste run kon DE niet lezen; .* Van \.com staat niets in het overzicht\. Daarnaast staat 1/);
  assert.match(headline(sum(rood, { storingen: ["herstel"], ontbreekt: [".com"] })).text, /Van \.com staat niets/);
});

test("headline: a store code in storingen without its storing text still counts as not read", () => {
  const h = headline(sum([store("de", [row("#1", "in_paypal")])], { uitkomst: "bevinding", storingen: ["de"] }));
  assert.equal(h.tone, "danger");
  assert.match(h.text, /^De laatste run kon DE niet lezen; je ziet daar de stand van 25 dec.{0,3}14:20\.$/);
  assert.equal(
    headline(sum([store("de", [row("#1", "in_paypal")])], { storingen: ["nl"] })).text,
    "De laatste run kon NL niet lezen; er is nog geen eerdere stand.",
  );
});

// seventh review 25 Dec (read-only): a store storing hid a stuck repair or coupling,
// a store could be named twice, and left-out parts hid behind another message.
test("headline: next to a store storing, a stuck repair and a stuck coupling are named too", () => {
  const h = headline(sum([store("de", [row("#1", "niet_in_paypal")], { storing: "x" })], {
    uitkomst: "storing",
    storingen: ["de", "herstel", "*"],
  }));
  assert.equal(h.tone, "danger");
  assert.match(h.text, /^De laatste run kon DE niet lezen; je ziet daar de stand van 25 dec.{0,3}14:20\. /);
  assert.match(h.text, / De koppeling liep bij de laatste run vast \(zie Slack\)\. /);
  assert.match(h.text, / Het herstel van de verzenddag liep bij de laatste run vast op een storing \(zie Slack\)\. /);
  assert.match(h.text, /Daarnaast staat 1 tracker niet \(goed\) in PayPal\.$/);
  const oud = headline(sum([store("de", [row("#1", "in_paypal")])], { stale: true, age_minutes: 300, storingen: ["herstel"] }));
  assert.match(oud.text, /^Het overzicht is van .* Het herstel van de verzenddag liep bij de laatste run vast/);
});

test("headline: a store is named once, also when it is both not read and missing or not updated", () => {
  const h = headline(sum([store("com", [row("#1", "in_paypal")])], { storingen: ["de"], ontbreekt: ["DE"] }));
  assert.equal(h.text, "De laatste run kon DE niet lezen; er is nog geen eerdere stand.");
  const b = headline(sum([store("de", [row("#1", "in_paypal")], { niet_in_run: true })], { storingen: ["de"] }));
  assert.equal(b.text.match(/DE/g)?.length, 1);
});

test("headline: left-out parts are also named next to a missing store or a red count", () => {
  const mist = headline(sum([store("de", [row("#1", "in_paypal")], { weggelaten: 2 })], { ontbreekt: [".com"] }));
  assert.equal(mist.tone, "warning");
  assert.equal(
    mist.text,
    "Van .com staat niets in het overzicht (kijk in Slack). Een deel van het overzicht (2x) had een onbekende vorm en staat hier niet.",
  );
  const rood = headline(sum([store("de", [row("#1", "niet_in_paypal")], { weggelaten: 1 })]));
  assert.equal(
    rood.text,
    "1 tracker staat niet (goed) in PayPal. Een deel van het overzicht (1x) had een onbekende vorm en staat hier niet.",
  );
});

test("headline: a repair storing or a stuck coupling shows, also next to a finding, and keeps the red count", () => {
  const allIn = [store("de", [row("#1", "in_paypal")])];
  const herstel = headline(sum(allIn, { uitkomst: "bevinding", storingen: ["herstel"] }));
  assert.equal(herstel.tone, "danger");
  assert.match(herstel.text, /^Het herstel van de verzenddag liep bij de laatste run vast op een storing \(zie Slack\)\.$/);
  assert.match(headline(sum(allIn, { uitkomst: "bevinding", storingen: ["*"] })).text, /^De koppeling liep bij de laatste run vast/);
  const rood = headline(sum([store("de", [row("#1", "anders"), row("#2", "niet_in_paypal")])], { storingen: ["herstel"] }));
  assert.match(rood.text, /Daarnaast staan 2 trackers niet \(goed\) in PayPal\.$/);
  assert.match(headline(sum(allIn, { uitkomst: "storing" })).text, /niet alles nakijken/);
});

test("headline: a store storing says from when the shown state is, and keeps the red count", () => {
  const met = headline(sum([store("de", [row("#1", "niet_in_paypal")], { storing: "niet kunnen kijken" })]));
  assert.equal(met.tone, "danger");
  assert.match(met.text, /^De laatste run kon DE niet lezen; je ziet daar de stand van 25 dec.{0,3}14:20\./);
  assert.match(met.text, /Daarnaast staat 1 tracker niet \(goed\) in PayPal\.$/);
  const zonder = headline(sum([store("de", [], { storing: "niet kunnen kijken", bijgewerkt: null })]));
  assert.match(zonder.text, /er is nog geen eerdere stand\.$/);
  const twee = headline(sum([store("de", [], { storing: "x" }), store("com", [], { storing: "y" })]));
  assert.match(twee.text, /^De laatste run kon DE en \.com niet lezen; hieronder staat per winkel van wanneer de stand is\.$/);
});

test("headline: left-out parts are counted in one plain sentence; a missing overview reads as a sentence", () => {
  const h = headline(sum([store("de", [row("#1", "in_paypal")], { weggelaten: 2 })], { onvolledig: 1 }));
  assert.equal(h.text, "Een deel van het overzicht (3x) had een onbekende vorm en staat hier niet.");
  assert.equal(headline({ available: false, reason: "er is nog geen overzicht" }).text, "Er is nog geen overzicht.");
  assert.equal(
    headline({ available: false, reason: "Er is nog geen overzicht: de koppeling schrijft het na de eerstvolgende vaste run." }).text,
    "Er is nog geen overzicht: de koppeling schrijft het na de eerstvolgende vaste run.",
  );
});

test("times read in Dutch time, whatever the computer's zone", () => {
  assert.match(fmtWhen("2026-12-25T13:20:31Z"), /^25 dec.{0,3}14:20$/);
  assert.equal(fmtWhen("kapot"), "onbekend");
});
