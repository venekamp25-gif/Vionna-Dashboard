import { test } from "node:test";
import assert from "node:assert/strict";

import { claimItems, claimLabel, draftClaimReport, openClaims } from "../lib/lightClaims";

test("the server's codes read as plain words", () => {
  const want: Record<string, string> = {
    w30: "30 W",
    "w2.5": "2.5 W",
    ip44: "IP44",
    lm800: "800 lumen",
    k2700: "2700 K",
    v12: "12 V",
    e27: "E27 fitting",
    gu10: "GU10 fitting",
    g9: "G9 fitting",
    energyd: "energy class D",
    "energya++": "energy class A++",
    dimbaar: "dimmable",
    oplaadbaar: "rechargeable",
    stopcontact: "plugs into a socket",
    "not:stopcontact": "no socket needed",
    "not:dimbaar": "not dimmable",
    "not:w30": "not 30 W",
    "dur:3mo": "3 months",
    "dur:8h": "8 hours",
    "dur:1.5h": "1.5 hours",
    "dur:1d": "1 day",
    "dur:2w": "2 weeks",
    "dur:50000h": "50000 hours",
    "something-new": "something-new",
  };
  for (const [code, label] of Object.entries(want)) assert.equal(claimLabel(code), label, code);
});

const REPORT = {
  nl: { unverified: ["w30", "ip44"], conflicting: [], where: { w30: "geeft 30 W warm licht", ip44: "volgens IP44" } },
  de: { unverified: ["w30"], conflicting: ["dimbaar"], where: { dimbaar: "die Lampe ist dimmbar" } },
};

test("one line per claim, with its stores, contradictions first", () => {
  const items = claimItems(REPORT);
  assert.deepEqual(items.map((i) => i.key), ["x:dimbaar", "w30", "ip44"]);
  assert.deepEqual(items[1].stores, ["nl", "de"]);
  assert.equal(items[1].where, "geeft 30 W warm licht");
  assert.equal(items[0].conflict, true);
  assert.deepEqual(claimItems(null), []);
  assert.deepEqual(claimItems({}), []);
});

test("a checked claim is not asked again, a contradiction is its own question", () => {
  assert.deepEqual(openClaims(REPORT, []).length, 3);
  assert.deepEqual(openClaims(REPORT, ["w30", "ip44", "x:dimbaar"]), []);
  // Ticking "dimmable" as unmentioned does not tick "the source says it is NOT".
  assert.deepEqual(openClaims(REPORT, ["w30", "ip44", "dimbaar"]).map((i) => i.key), ["x:dimbaar"]);
  // A new claim after an edit IS asked.
  const edited = { nl: { unverified: ["w30", "lm800"], conflicting: [] } };
  assert.deepEqual(openClaims(edited, ["w30"]).map((i) => i.key), ["lm800"]);
  assert.deepEqual(openClaims(REPORT, undefined).length, 3);
});

test("a claim that is both unmentioned and denied is one line", () => {
  const items = claimItems({ nl: { unverified: ["dimbaar"], conflicting: ["dimbaar"] } });
  assert.deepEqual(items.map((i) => i.key), ["x:dimbaar"]);
});

test("the draft's own flags make the same report (old drafts without the new fields too)", () => {
  const report = draftClaimReport(["nl", "de", "com"], {
    nl: { unverifiedClaims: ["w30"], conflictingClaims: ["dimbaar"], claimWhere: { w30: "30 W" } },
    de: { unverifiedClaims: [] },
  });
  assert.deepEqual(report, { nl: { unverified: ["w30"], conflicting: ["dimbaar"], where: { w30: "30 W" } } });
  assert.deepEqual(draftClaimReport(["nl"], { nl: { unverifiedClaims: ["w30"] } }), {
    nl: { unverified: ["w30"], conflicting: [], where: undefined },
  });
});

// ── the other shop's own names in our text ───────────────────────────────────

const WITH_NAMES = {
  nl: { unverified: ["w30"], conflicting: ["dimbaar"], names: ["Aoraglow"] },
  de: { unverified: [], conflicting: [], names: ["Aoraglow", "Olva Nordic"] },
};

test("a name of the other shop is one line, with the stores it stands in", () => {
  const items = claimItems(WITH_NAMES);
  assert.deepEqual(items.map((i) => i.key), ["x:dimbaar", "n:aoraglow", "n:olva nordic", "w30"]);
  assert.equal(items[1].label, "the other shop's name: Aoraglow");
  assert.deepEqual(items[1].stores, ["nl", "de"]);
  assert.equal(items[1].otherShop, true);
  assert.equal(items[1].conflict, false);
  assert.equal(items[0].otherShop, false);
});

test("a checked name stays checked, in any spelling, and is not a spec", () => {
  assert.deepEqual(openClaims(WITH_NAMES, ["x:dimbaar", "w30", "n:aoraglow"]).map((i) => i.key), ["n:olva nordic"]);
  assert.deepEqual(openClaims({ nl: { unverified: [], conflicting: [], names: ["AORAGLOW"] } }, ["n:aoraglow"]), []);
  // A server that sends no names, or null, changes nothing.
  assert.deepEqual(claimItems({ nl: { unverified: [], conflicting: [], names: undefined } }), []);
});

test("the draft's names make it into the report, also without any spec", () => {
  assert.deepEqual(draftClaimReport(["nl", "de"], { nl: { sourceNameHits: ["Aoraglow"] }, de: { sourceNameHits: [] } }), {
    nl: { unverified: [], conflicting: [], where: undefined, names: ["Aoraglow"] },
  });
});
