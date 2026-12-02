import { test } from "node:test";
import assert from "node:assert/strict";

import {
  mayFillName,
  nameInText,
  nameLeftovers,
  nameStatusLine,
  replaceName,
  splitName,
  storeName,
  storeNames,
  withPrefix,
  type NameStoreStatus,
} from "../lib/lightNames";

const KNOWN = ["PLUGIFY", "AMBIENTIFY", "SOLARIFY", "CAMPIFY", "LUNIFY"];

test("a name is a prefix plus a word", () => {
  assert.deepEqual(splitName("PLUGIFY Aora"), { prefix: "PLUGIFY", word: "Aora" });
  assert.deepEqual(splitName("SOLARIFY Garden spot"), { prefix: "SOLARIFY", word: "Garden spot" });
  assert.deepEqual(splitName("PLUGIFY™ One"), { prefix: "PLUGIFY", word: "One" });
  assert.deepEqual(splitName("Namlan"), { prefix: "", word: "Namlan" });
  assert.deepEqual(splitName("OLVA"), { prefix: "", word: "OLVA" });
  assert.deepEqual(splitName("  "), { prefix: "", word: "" });
});

test("every store gets the shared name, Germany its own prefix", () => {
  assert.equal(storeName("PLUGIFY Aora", "de"), "PLUGIFY Aora");
  assert.equal(storeName("LUNIFY Boca", "nl"), "LUNIFY Boca");
  assert.equal(storeName("LUNIFY Boca", "de"), "LUMIFY Boca");
  assert.equal(storeName("Namlan", "de"), "Namlan");
  // What the operator typed for a store wins.
  assert.equal(storeName("LUNIFY Boca", "de", { de: " LUNIFY  Bocca " }), "LUNIFY Bocca");
  assert.equal(storeName("LUNIFY Boca", "de", { de: "  " }), "LUMIFY Boca");
  // The server's table wins over ours, but only for its own prefix.
  const map = { prefix: "PLUGIFY", perStore: { nl: "PLUGIFY", de: "STECKIFY", com: "PLUGIFY" } };
  assert.equal(storeName("PLUGIFY Aora", "de", null, map), "STECKIFY Aora");
  assert.equal(storeName("SOLARIFY Leaf", "de", null, map), "SOLARIFY Leaf");
  assert.deepEqual(storeNames("LUNIFY Boca", ["nl", "de"]), { nl: "LUNIFY Boca", de: "LUMIFY Boca" });
  assert.deepEqual(storeNames("  ", ["nl", "de"]), {});
});

test("another prefix on the same word", () => {
  assert.equal(withPrefix("PLUGIFY Aora", "AMBIENTIFY", KNOWN), "AMBIENTIFY Aora");
  assert.equal(withPrefix("PLUGIFY Aora", "", KNOWN), "Aora");
  assert.equal(withPrefix("Aora", "PLUGIFY", KNOWN), "PLUGIFY Aora");
  assert.equal(withPrefix("LUMIFY Boca", "LUNIFY", KNOWN), "LUNIFY Boca");
  // Not one of our prefixes: a word of its own.
  assert.equal(withPrefix("OLVA Leeslamp", "PLUGIFY", KNOWN), "PLUGIFY OLVA Leeslamp");
  // A title is not a lamp name.
  assert.equal(withPrefix("Wall lamp with motion sensor", "PLUGIFY", KNOWN), "Wall lamp with motion sensor");
  assert.equal(withPrefix("", "PLUGIFY", KNOWN), "");
  // A phone makes "Plugify" of it: the same prefix, never twice.
  assert.equal(withPrefix("Plugify Vela", "PLUGIFY", KNOWN), "PLUGIFY Vela");
  assert.equal(withPrefix("Plugify Vela", "AMBIENTIFY", KNOWN), "AMBIENTIFY Vela");
});

test("only an empty, an imported or an automatic name is filled in", () => {
  const d = { productName: "", competitorTitle: "Aoraglow", nameSource: "" };
  assert.equal(mayFillName(d), true);
  assert.equal(mayFillName({ ...d, productName: "Aoraglow", nameSource: "typed" }), true);
  assert.equal(mayFillName({ ...d, productName: "PLUGIFY Luno", nameSource: "auto" }), true);
  assert.equal(mayFillName({ ...d, productName: "PLUGIFY Luno", nameSource: "typed" }), false);
  assert.equal(mayFillName({ ...d, productName: "PLUGIFY Luno", nameSource: "" }), false);
});

// ── the name inside the copy ─────────────────────────────────────────────────

test("only the whole name is found and replaced", () => {
  const text = "De PLUGIFY One is klein. One lamp for one room. PLUGIFY Ones en PLUGIFY One-lamp. (PLUGIFY\nOne)";
  assert.equal(nameInText("PLUGIFY One", text), true);
  assert.equal(nameInText("PLUGIFY On", text), false);
  assert.equal(
    replaceName(text, "PLUGIFY One", "PLUGIFY Velo"),
    "De PLUGIFY Velo is klein. One lamp for one room. PLUGIFY Ones en PLUGIFY Velo-lamp. (PLUGIFY Velo)"
  );
});

test("accents are letters, and a $ is a $", () => {
  assert.equal(nameInText("AMBIENTIFY Mushé", "De AMBIENTIFY Mushé."), true);
  assert.equal(replaceName("De AMBIENTIFY Mushé.", "AMBIENTIFY Mushé", "AMBIENTIFY Luno"), "De AMBIENTIFY Luno.");
  assert.equal(nameInText("AMBIENTIFY Mush", "De AMBIENTIFY Mushé."), false);
  assert.equal(replaceName("Aora Aora", "Aora", "A$1"), "A$1 A$1");
  assert.equal(replaceName("a (b) c", "(b)", "d"), "a d c");
});

test("a new name that holds the old one is not doubled", () => {
  assert.equal(replaceName("Luno en PLUGIFY Luno", "Luno", "PLUGIFY Luno"), "PLUGIFY Luno en PLUGIFY Luno");
  assert.equal(replaceName("PLUGIFY Luno is mooi", "PLUGIFY Luno", "Luno"), "Luno is mooi");
  assert.equal(replaceName("x", "", "y"), "x");
  assert.equal(replaceName("x", "x", ""), "x");
});

test("what is left to look at by hand", () => {
  const text = "AMBIENTIFY Bäumleins Licht. Der Bäumlein leuchtet. AMBIENTIFY Bäumlein.";
  assert.deepEqual(nameLeftovers(text, "AMBIENTIFY Bäumlein", "AMBIENTIFY Luno"), ["AMBIENTIFY Bäumleins", "Bäumlein"]);
  const done = replaceName(text, "AMBIENTIFY Bäumlein", "AMBIENTIFY Luno");
  assert.deepEqual(nameLeftovers(done, "AMBIENTIFY Bäumlein", "AMBIENTIFY Luno"), ["AMBIENTIFY Bäumleins", "Bäumlein"]);
  assert.deepEqual(nameLeftovers("Der AMBIENTIFY Luno.", "AMBIENTIFY Bäumlein", "AMBIENTIFY Luno"), []);
  // Same word, other prefix: the word on its own is right.
  assert.deepEqual(nameLeftovers("De Aora is klein.", "PLUGIFY Aora", "AMBIENTIFY Aora"), []);
  // A short word is usually just a word.
  assert.deepEqual(nameLeftovers("One lamp.", "PLUGIFY One", "PLUGIFY Velo"), []);
  assert.deepEqual(nameLeftovers("PLUGIFY Aora", "PLUGIFY Aora", "PLUGIFY Aora"), []);
});

// ── is it free? ──────────────────────────────────────────────────────────────

const label = (s: string) => ({ nl: "Netherlands", de: "Germany", com: "International" })[s] ?? s;
const st = (p: Partial<NameStoreStatus>): NameStoreStatus => ({ name: "PLUGIFY Aora", status: "free", taken: [], close: [], ...p });

test("every answer is one sentence, and 'could not check' is never 'free'", () => {
  assert.deepEqual(nameStatusLine("nl", st({}), label), { tone: "ok", text: "free" });
  assert.deepEqual(nameStatusLine("nl", st({ status: "unknown" }), label), { tone: "dim", text: "could not check" });
  assert.equal(nameStatusLine("nl", null, label).tone, "dim");
  const taken = st({ status: "taken", taken: [{ store: "nl", title: "PLUGIFY Aora", status: "active", id: 7 }] });
  assert.deepEqual(nameStatusLine("nl", taken, label), { tone: "bad", text: 'already used here by "PLUGIFY Aora" (active)' });
  const elsewhere = st({ status: "elsewhere", taken: [{ store: "nl", title: "PLUGIFY Aora", id: 7 }] });
  assert.match(nameStatusLine("de", elsewhere, label).text, /used in Netherlands/);
  const close = st({ status: "close", close: [{ store: "de", title: "AMBIENTIFY Aora", why: "same word" }] });
  assert.deepEqual(nameStatusLine("nl", close, label), {
    tone: "warn",
    text: 'free, but close to "AMBIENTIFY Aora" (same word)',
  });
});

test("the lamp that was just published does not block itself", () => {
  const taken = st({ status: "taken", taken: [{ store: "nl", title: "PLUGIFY Aora", id: 7 }] });
  assert.equal(nameStatusLine("nl", taken, label, [7]).tone, "ok");
  const elsewhere = st({ status: "elsewhere", taken: [{ store: "nl", title: "PLUGIFY Aora", id: 7 }] });
  assert.deepEqual(nameStatusLine("de", elsewhere, label, ["7"]), { tone: "ok", text: "free" });
});
