import { test } from "node:test";
import assert from "node:assert/strict";

import { quantityBundle, quantityOption, unitsOf, type QuantityProduct } from "../lib/lightQuantity";

/** options by name, variants as [option1, option2, price] */
function product(names: string[], rows: [string, string | null, string | number][]): QuantityProduct {
  return {
    options: names.map((name, i) => ({ name, position: i + 1 })),
    variants: rows.map(([option1, option2, price]) => ({ option1, option2, price })),
  };
}

// ── reading one value ────────────────────────────────────────────────────────

test("a number of pieces, however the shop writes it", () => {
  const want: Record<string, number> = {
    "2 Pack": 2,
    "20 pack": 20,
    "4-pack": 4,
    "1 stuk": 1,
    "2 stuks": 2,
    "3 Stück": 3,
    "2er Set": 2,
    "4er": 4,
    "2 pcs": 2,
    "5 pieces": 5,
    "2 sets": 2,
    "Set of 2": 2,
    "Set van 4": 4,
    "Pack of 10": 10,
    "Bundel van 3": 3,
    "1x Bäumlein": 1,
    "2x": 2,
    "3 x lamp": 3,
    "1+1 gratis": 2,
    "2 + 2 GRATIS": 4,
    "Buy 2 get 1 free": 3,
    "Koop 2, krijg 1 gratis": 3,
    "Koop 2, krijg er 1 gratis": 3,
    "Kaufe 2, erhalte 1 GRATIS dazu": 3,
    "Kaufe 3, erhalte 2 GRATIS dazu": 5,
    "2 kaufen, 1 gratis": 3,
    "Buy 1": 1,
    "Buy 3 save 20%": 3,
    "Koop 2, krijg 10% korting": 2,
    "2 pairs": 4,
    " 2 stuks ": 2,
  };
  for (const [value, n] of Object.entries(want)) assert.equal(unitsOf(value), n, value);
});

test("sizes, powers and kinds are not a number of pieces", () => {
  for (const value of [
    "15 cm",
    "20cm",
    "Set van 30 cm",
    "2x3",
    "27 x 10 x 35 cm",
    "30 x 9cm 9W",
    "3W",
    "5 watt",
    "12V",
    "3000K",
    "800 lumen",
    '37"',
    "2 m",
    "6 inch",
    "Set 1",
    "Set 2",
    "Pack A",
    "Model 2",
    "Zwart",
    "Svart",
    "Warm white",
    "12 gratis",
    "2",
    "3 lampen",
    "101 pack",
    "0 pack",
    "",
    null,
    undefined,
  ])
    assert.equal(unitsOf(value as string), null, String(value));
});

test("under a name like Aantal a bare number and a number of lamps count too", () => {
  assert.equal(unitsOf("2", "count"), 2);
  assert.equal(unitsOf("4 lampen", "count"), 4);
  assert.equal(unitsOf("2", "maybe"), null);
  assert.equal(unitsOf("15 cm", "count"), null);
});

// ── golden cases from real shops (2 Dec 2026) ────────────────────────────────

const AORA = product(
  ["Pack", "Color"],
  (["Black", "White"] as const).flatMap((c) =>
    [2, 4, 6, 8, 10, 12, 14, 16, 18, 20].map((n): [string, string, string] => [`${n} Pack`, c, `${19 + n * 10}.00`])
  )
);

test("Aora: packs, no single lamp, everything above 10 left out", () => {
  const q = quantityOption(AORA);
  assert.ok(q);
  assert.equal(q.optionName, "Pack");
  assert.equal(q.optionIndex, 0);
  assert.equal(q.values.length, 10);
  assert.deepEqual(q.rows.map((r) => [r.label, r.qty, r.price]), [
    ["2 Pack", 2, 39],
    ["4 Pack", 4, 59],
    ["6 Pack", 6, 79],
    ["8 Pack", 8, 99],
    ["10 Pack", 10, 119],
  ]);
  assert.deepEqual(q.tiers, [
    { qty: 2, pct: 0 },
    { qty: 4, pct: 24.4 },
    { qty: 6, pct: 32.5 },
    { qty: 8, pct: 36.5 },
    { qty: 10, pct: 39 },
  ]);
  // No price of one lamp: nothing may be filled in as THE price.
  assert.equal(q.singlePrice, null);
  assert.ok(q.notes.some((n) => /no single lamp/.test(n) && /2 pieces for 39,00/.test(n)), q.notes.join("\n"));
  assert.ok(q.notes.some((n) => /Left out: 12x, 14x, 16x, 18x, 20x/.test(n)), q.notes.join("\n"));
});

test("Bäumlein: one, buy 2 get 1, buy 3 get 2", () => {
  const q = quantityOption(
    product(["Menge"], [
      ["1x Bäumlein", null, "39.95"],
      ["Kaufe 2, erhalte 1 GRATIS dazu", null, "79.95"],
      ["Kaufe 3, erhalte 2 GRATIS dazu", null, "119.95"],
    ])
  );
  assert.ok(q);
  assert.deepEqual(q.rows.map((r) => [r.qty, r.price]), [[1, 39.95], [3, 79.95], [5, 119.95]]);
  assert.deepEqual(q.tiers, [{ qty: 1, pct: 0 }, { qty: 3, pct: 33.3 }, { qty: 5, pct: 39.9 }]);
  assert.equal(q.singlePrice, 39.95);
  assert.deepEqual(q.notes, []);
});

test("Aantal next to a colour, prices in cents", () => {
  const q = quantityOption(
    product(["Aantal", "Kleur"], [
      ["1 stuk", "Wit", 3495],
      ["1 stuk", "Zwart", 3495],
      ["2 stuks", "Wit", 5495],
      ["2 stuks", "Zwart", 5495],
    ])
  );
  assert.ok(q);
  assert.equal(q.singlePrice, 34.95);
  assert.deepEqual(q.tiers, [{ qty: 1, pct: 0 }, { qty: 2, pct: 21.4 }]);
});

test("the quantity may be the second option", () => {
  const q = quantityOption({
    options: [{ name: "Color" }, { name: "Quantity" }],
    variants: [
      { option1: "Black", option2: "1", price: "20.00" },
      { option1: "Black", option2: "2", price: "35.00" },
    ],
  });
  assert.equal(q?.optionIndex, 1);
  assert.deepEqual(q?.tiers, [{ qty: 1, pct: 0 }, { qty: 2, pct: 12.5 }]);
});

// ── what must stay variants ──────────────────────────────────────────────────

test("colours, sizes, designs and lamp heads are not a quantity", () => {
  const cases: [string, QuantityProduct][] = [
    ["OLVA Väri", product(["Väri"], [["Svart", null, "39.95"], ["Hvit", null, "39.95"], ["Rosa", null, "39.95"]])],
    ["sizes", product(["Maat"], [["15 cm", null, "29.95"], ["20 cm", null, "39.95"]])],
    ["bare sets", product(["Variant"], [["Set 1", null, "29.95"], ["Set 2", null, "39.95"]])],
    ["lamp heads", product(["Model"], [["3 lampen", null, "59.00"], ["5 lampen", null, "89.00"]])],
    ["lamp heads, written with x", product(["Model"], [["3x lampen", null, "59.00"], ["5x lampen", null, "89.00"]])],
    ["a chandelier's lights", product(["Number of lights"], [["3 lights", null, "59.00"], ["5 lights", null, "89.00"]])],
    ["a size in the pack", product(["Maat"], [["2 pack 30 cm", null, "59.00"], ["4 pack 30 cm", null, "89.00"]])],
    ["not every value is a count", product(["Pack"], [["1 Pack", null, "20"], ["2 Pack", null, "35"], ["Deluxe", null, "60"]])],
    ["same count everywhere", product(["Kleur"], [["1+1 gratis", null, "59.00"], ["1 + 1 gratis", null, "59.00"]])],
    ["the price does not rise", product(["Pack"], [["1 Pack", null, "39.95"], ["2 Pack", null, "39.95"]])],
    ["a piece gets dearer", product(["Pack"], [["1 Pack", null, "20.00"], ["2 Pack", null, "45.00"]])],
    ["no prices", product(["Pack"], [["1 Pack", null, ""], ["2 Pack", null, ""]])],
    ["one value", product(["Pack"], [["1 Pack", null, "20.00"]])],
    ["nothing at all", {}],
  ];
  for (const [what, p] of cases) assert.equal(quantityOption(p), null, what);
  assert.equal(quantityOption(null), null);
  assert.equal(quantityOption({ options: null, variants: null }), null);
});

test("a price that differs per colour uses the lowest one and says so", () => {
  const q = quantityOption(
    product(["Aantal", "Kleur"], [
      ["1 stuk", "Wit", "20.00"],
      ["1 stuk", "Goud", "25.00"],
      ["2 stuks", "Wit", "30.00"],
      ["2 stuks", "Goud", "40.00"],
    ])
  );
  assert.deepEqual(q?.rows.map((r) => r.price), [20, 30]);
  assert.ok(q?.notes.some((n) => /lowest price/.test(n)));
});

// ── what the bundle panel gets ───────────────────────────────────────────────

test("as an offer to take over: a 1x row is added when they sell no single lamp", () => {
  const aora = quantityBundle(quantityOption(AORA)!);
  assert.deepEqual(aora.tiers.slice(0, 2), [{ qty: 1, pct: 0 }, { qty: 2, pct: 0 }]);
  assert.equal(aora.source, "the Pack option");
  assert.ok(aora.notes.some((n) => /1x row/.test(n)));

  const own = quantityBundle(
    quantityOption(product(["Aantal"], [["1 stuk", null, "34.95"], ["2 stuks", null, "54.95"]]))!
  );
  assert.deepEqual(own.tiers, [{ qty: 1, pct: 0 }, { qty: 2, pct: 21.4 }]);
  assert.deepEqual(own.notes, []);
});
