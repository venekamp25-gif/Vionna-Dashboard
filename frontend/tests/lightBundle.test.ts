import { test } from "node:test";
import assert from "node:assert/strict";

import {
  HOUSE_TIERS,
  bundleProblems,
  bundleRows,
  bundleSummary,
  bundleTotal,
  bundleWarnings,
  cleanTiers,
  exactTiers,
  houseBundle,
  lightPriceCents,
  recipeText,
  sameTiers,
  type BundleTier,
  type KachingRecipe,
  type LightBundle,
} from "../lib/lightBundle";

const own = (tiers: BundleTier[]): LightBundle => ({ mode: "own", tiers });

// ── the price the customer pays ──────────────────────────────────────────────

test("the cart price is Kaching's own, to the cent", () => {
  // Checked against the live shops: the house standard on three real prices.
  const want: Record<number, number[]> = {
    3495: [3495, 4995, 7495, 6995],
    4995: [4995, 7095, 10695, 9995],
    6995: [6995, 9995, 14895, 13995],
  };
  for (const [unit, totals] of Object.entries(want)) {
    const got = [1, 2, 3, 4].map((q) => bundleTotal(Number(unit), HOUSE_TIERS, q));
    assert.deepEqual(got, totals, unit);
  }
});

test("the biggest row that fits decides, also when the rows are not in order", () => {
  const mixed: BundleTier[] = [{ qty: 4, pct: 50 }, { qty: 1, pct: 0 }, { qty: 2, pct: 29 }];
  assert.deepEqual([1, 2, 3, 4].map((q) => bundleTotal(3495, mixed, q)), [3495, 4995, 7495, 6995]);
  assert.deepEqual(mixed.map((t) => t.qty), [4, 1, 2], "the input is not changed");
});

test("below the first row it is the normal price, and never more than that", () => {
  const set: BundleTier[] = [{ qty: 4, pct: 34 }, { qty: 8, pct: 47 }];
  assert.equal(bundleTotal(1995, set, 2), 3990);
  assert.equal(bundleTotal(1995, [], 3), 5985);
  // A tiny discount may not round up to more than the normal price.
  assert.ok(bundleTotal(3495, [{ qty: 2, pct: 0.1 }], 2) <= 6990);
});

test("half percents count", () => {
  // .com CAMPIFY runs 29.5 on 2x: 2 x 34.95 = 69.90, minus 29.5% = 49.28 -> 49.95.
  assert.equal(bundleTotal(3495, [{ qty: 1, pct: 0 }, { qty: 2, pct: 29.5 }], 2), 4995);
  assert.equal(bundleTotal(3995, [{ qty: 1, pct: 0 }, { qty: 3, pct: 33.5 }], 3), 7995);
});

test("one line per row: total, per piece, saved", () => {
  const rows = bundleRows(HOUSE_TIERS, 3495);
  assert.deepEqual(rows.map((r) => r.totalCents), [3495, 4995, 6995]);
  assert.deepEqual(rows.map((r) => r.eachCents), [3495, 2498, 1749]);
  assert.deepEqual(rows.map((r) => r.saveCents), [0, 1995, 6985]);
  assert.deepEqual(rows.map((r) => r.badge), [false, true, false]);
  assert.deepEqual(rows.map((r) => r.preselect), [false, true, false]);
});

test("a row that is still being typed gives no price and keeps its place", () => {
  const rows = bundleRows([{ qty: 4, pct: 50 }, { qty: NaN, pct: 10 }, { qty: 2, pct: NaN }, { qty: 1, pct: 0 }], 3495);
  assert.deepEqual(rows.map((r) => r.qty).filter((q) => !Number.isNaN(q)), [4, 2, 1]);
  assert.equal(rows[0].totalCents, 6995);
  assert.ok(Number.isNaN(rows[1].totalCents));
  assert.ok(Number.isNaN(rows[2].totalCents));
  assert.equal(rows[3].totalCents, 3495);
});

// ── reading the price field ──────────────────────────────────────────────────

test("the price field is read exactly like the server reads it", () => {
  const want: Record<string, number | null> = {
    "39": 3995,
    "39.95": 3995,
    "39,95": 3995,
    "€ 39,00": 3995,
    "€ 1.234,50": 123495,
    "1,234.50": 123495,
    "1,234": 123495,
    "349,00 DKK": 34995,
    "5,077.25": 507795,
    "1,234,567": 123456795,
    "49.": 4995,
    ".5": 95,
    // Only dots: the dot IS the decimal point, so this is 1 euro 29 (server rule).
    "1.295": 195,
    "Rs. 1.234,50": 123495, // the dot after "Rs" goes with the thousands dot
    "": null,
    "   ": null,
    kr: null,
    "0": null,
    "0,00": null,
    "1.2.3": null,
    "1,23,45": null,
  };
  for (const [text, cents] of Object.entries(want)) {
    assert.equal(lightPriceCents(text), cents, JSON.stringify(text));
  }
  assert.equal(lightPriceCents(undefined as unknown as string), null);
});

// ── tidying what was typed or read ───────────────────────────────────────────

test("the house standard is already tidy", () => {
  assert.deepEqual(cleanTiers(HOUSE_TIERS), HOUSE_TIERS);
  assert.deepEqual(houseBundle(), { mode: "own", tiers: HOUSE_TIERS });
});

test("the house standard is a fresh copy every time", () => {
  const a = houseBundle();
  a.tiers[1].pct = 5;
  a.tiers.pop();
  assert.deepEqual(houseBundle().tiers, [
    { qty: 1, pct: 0 },
    { qty: 2, pct: 29, badge: true, preselect: true },
    { qty: 4, pct: 50 },
  ]);
});

test("rows are sorted, whole, inside the limits, and not doubled", () => {
  assert.deepEqual(
    cleanTiers([
      { qty: 4, pct: 50.06 },
      { qty: 1, pct: -3 },
      { qty: 2, pct: 20 },
      { qty: 2, pct: 33.33 }, // the last 2x wins
      { qty: 6, pct: 120 },
    ]),
    [
      { qty: 1, pct: 0 },
      { qty: 2, pct: 33.3, badge: true, preselect: true },
      { qty: 4, pct: 50.1 },
      { qty: 6, pct: 90 },
    ]
  );
});

test("a row that cannot exist is left out, an unreadable discount is no discount", () => {
  assert.deepEqual(
    cleanTiers([
      { qty: 0, pct: 10 },
      { qty: 12, pct: 40 },
      { qty: NaN, pct: 10 },
      { qty: 3, pct: NaN },
      { qty: 2, pct: 25 },
    ]),
    [
      { qty: 2, pct: 25, badge: true, preselect: true },
      { qty: 3, pct: 0 },
    ]
  );
  assert.deepEqual(cleanTiers([]), []);
  assert.deepEqual(cleanTiers(undefined as unknown as BundleTier[]), []);
});

test("badge and first choice stay where the operator put them, one of each", () => {
  // DE campify: preselect on 1x, badge on 4x.
  const odd: BundleTier[] = [
    { qty: 1, pct: 0, preselect: true },
    { qty: 2, pct: 29 },
    { qty: 4, pct: 43, badge: true },
  ];
  assert.deepEqual(cleanTiers(odd), odd);
  // Two of each: one is kept.
  const twice = cleanTiers([
    { qty: 1, pct: 0 },
    { qty: 2, pct: 29, badge: true, preselect: true },
    { qty: 4, pct: 50, badge: true, preselect: true },
  ]);
  assert.equal(twice.filter((t) => t.badge).length, 1);
  assert.equal(twice.filter((t) => t.preselect).length, 1);
  // Nobody chose: the first row with a discount.
  assert.deepEqual(cleanTiers([{ qty: 1, pct: 13 }, { qty: 2, pct: 25 }])[0], { qty: 1, pct: 13, badge: true, preselect: true });
  // The row that had them is gone: they move to the first discount.
  assert.deepEqual(cleanTiers([{ qty: 1, pct: 0 }, { qty: 4, pct: 50 }])[1], { qty: 4, pct: 50, badge: true, preselect: true });
  // No discount at all: nothing to point at.
  assert.deepEqual(cleanTiers([{ qty: 1, pct: 0, badge: true }, { qty: 2, pct: 0, preselect: true }]), [
    { qty: 1, pct: 0 },
    { qty: 2, pct: 0 },
  ]);
});

test("tidying does not change the list it was given", () => {
  const given: BundleTier[] = [{ qty: 4, pct: 50.06, badge: true }, { qty: 2, pct: 20 }];
  cleanTiers(given);
  assert.deepEqual(given, [{ qty: 4, pct: 50.06, badge: true }, { qty: 2, pct: 20 }]);
});

// ── problems (blocking) ──────────────────────────────────────────────────────

test("a good bundle has no problems, and no bundle never has one", () => {
  assert.deepEqual(bundleProblems(houseBundle()), []);
  assert.deepEqual(bundleProblems({ mode: "none", tiers: [] }), []);
  assert.deepEqual(bundleProblems({ mode: "none", tiers: [{ qty: NaN, pct: NaN }] }), []);
  // SOLARIFY ONE sells sets only (4x and 8x): allowed.
  assert.deepEqual(bundleProblems(own([{ qty: 4, pct: 34 }, { qty: 8, pct: 47 }])), []);
});

test("what cannot be saved is said in words", () => {
  assert.match(bundleProblems(own([])).join(" "), /at least two rows/);
  assert.match(bundleProblems(own([{ qty: 2, pct: 29 }])).join(" "), /at least two rows/);
  assert.match(bundleProblems(own([{ qty: 1, pct: 0 }, { qty: 2, pct: 0 }])).join(" "), /No row has a discount/);
  assert.match(bundleProblems(own([{ qty: 1, pct: 0 }, { qty: 12, pct: 40 }])).join(" "), /12x is too many/);
  assert.match(bundleProblems(own([{ qty: 1, pct: 0 }, { qty: 2, pct: 95 }])).join(" "), /95% off is too much/);
  assert.match(bundleProblems(own([{ qty: 1, pct: 0 }, { qty: 2, pct: 10 }, { qty: 2, pct: 20 }])).join(" "), /2x is in the list twice/);
  for (const bad of [{ qty: NaN, pct: 10 }, { qty: 2, pct: NaN }, { qty: 2.5, pct: 10 }, { qty: 0, pct: 10 }, { qty: 2, pct: -1 }])
    assert.match(bundleProblems(own([{ qty: 1, pct: 0 }, { qty: 4, pct: 50 }, bad])).join(" "), /Fill in the pieces/);
});

test("a discount that goes down is a warning, not a problem", () => {
  const down = own([{ qty: 1, pct: 0 }, { qty: 2, pct: 30 }, { qty: 4, pct: 20 }]);
  assert.deepEqual(bundleProblems(down), []);
  assert.match(bundleWarnings(down, 3495).join(" "), /4x has a smaller discount than 2x/);
});

// ── warnings (never blocking) ────────────────────────────────────────────────

test("the house standard gives no warnings on a normal price", () => {
  assert.deepEqual(bundleWarnings(houseBundle(), 3495), []);
  assert.deepEqual(bundleWarnings(houseBundle(), 4995), []);
  assert.deepEqual(bundleWarnings({ mode: "none", tiers: [] }, null), []);
});

test("no price yet, no 1x row, a big discount", () => {
  assert.match(bundleWarnings(houseBundle(), null).join(" "), /Fill in the price/);
  assert.match(bundleWarnings(own([{ qty: 2, pct: 15 }, { qty: 4, pct: 29 }]), 3495).join(" "), /no 1x row/);
  assert.match(
    bundleWarnings(own([{ qty: 1, pct: 0 }, { qty: 8, pct: 59.9 }]), 3495).join(" "),
    /8x at 59\.9% off: check your purchase price/
  );
  assert.deepEqual(bundleWarnings(own([{ qty: 1, pct: 0 }, { qty: 8, pct: 55 }]), 3495), []);
});

test("only ROWS are compared: 4x cheaper than 3x is normal here", () => {
  // 3 pieces cost 74.95 and 4 pieces 69.95, but 3 is not a row.
  assert.deepEqual(bundleWarnings(houseBundle(), 3495), []);
  // With 3x as a row it is worth saying.
  const w = bundleWarnings(own([{ qty: 1, pct: 0 }, { qty: 3, pct: 29 }, { qty: 4, pct: 50 }]), 3495);
  assert.match(w.join(" "), /4x costs the same as 3x, or less/);
});

test("rows that are still being typed are skipped, not reported as cheaper", () => {
  const w = bundleWarnings(own([{ qty: 1, pct: 0 }, { qty: NaN, pct: 50 }, { qty: 2, pct: 29 }]), 3495);
  assert.deepEqual(w, []);
});

// ── small helpers ────────────────────────────────────────────────────────────

test("the summary names the discounts only", () => {
  assert.equal(bundleSummary(HOUSE_TIERS), "2x −29% · 4x −50%");
  assert.equal(bundleSummary([{ qty: 4, pct: 38 }, { qty: 1, pct: 13 }, { qty: 2, pct: 33.5 }]), "1x −13% · 2x −33.5% · 4x −38%");
  assert.equal(bundleSummary([{ qty: 1, pct: 0 }]), "");
  assert.equal(bundleSummary([]), "");
});

test("the same offer is the same offer, whatever the order or the badge", () => {
  assert.ok(sameTiers(HOUSE_TIERS, [{ qty: 4, pct: 50, badge: true }, { qty: 1, pct: 0 }, { qty: 2, pct: 29 }]));
  assert.ok(!sameTiers(HOUSE_TIERS, [{ qty: 1, pct: 0 }, { qty: 2, pct: 29 }]));
  assert.ok(!sameTiers(HOUSE_TIERS, [{ qty: 1, pct: 0 }, { qty: 2, pct: 28 }, { qty: 4, pct: 50 }]));
  assert.ok(sameTiers([], []));
});

test("the block for Claude: a fixed first line, then one recipe per line", () => {
  const recipe = (store: string): KachingRecipe => ({
    v: 1,
    store,
    product_gid: "gid://shopify/Product/123",
    title: "PLUGIFY Vela",
    source: "own",
    discount_name: "BUNDEL-DEAL",
    block_title: "",
    tiers: HOUSE_TIERS,
    created: "2026-12-02T12:00:00Z",
  });
  const lines = recipeText([recipe("nl"), recipe("de")]).split("\n");
  assert.equal(lines[0], "KACHING-RECEPT v1 (uit het portaal). Gebruik de skill kaching-bundels-portaal.");
  assert.equal(lines.length, 3);
  assert.deepEqual(JSON.parse(lines[1]), recipe("nl"));
  assert.equal(JSON.parse(lines[2]).store, "de");
  assert.equal(recipeText([]).split("\n").length, 1);
});

test("exactly the same rows: the badge and the first choice count too", () => {
  const moved = HOUSE_TIERS.map((t) => ({ qty: t.qty, pct: t.pct, ...(t.qty === 4 ? { badge: true, preselect: true } : {}) }));
  assert.equal(sameTiers(HOUSE_TIERS, moved), true);
  assert.equal(exactTiers(HOUSE_TIERS, moved), false);
  assert.equal(exactTiers(HOUSE_TIERS, [...HOUSE_TIERS].reverse()), true, "the order does not count");
  assert.equal(exactTiers([], []), true);
});
