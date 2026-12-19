import { test } from "node:test";
import assert from "node:assert/strict";

import { isColorLike } from "../lib/colors";
import { extractColors } from "../lib/scrape-utils";

// A modifier that is also a colour must not drag a product-type noun along.
//
// extractColors' handle fallback built its two-word candidate ("royal blue")
// and then validated the JOINED string with isColorLike(), which says yes as
// soon as ANY token is a colour word. So a modifier that doubles as a colour --
// "rose", "navy" -- vouched for whatever followed it, and the operator got the
// chip "Navy Tote" / "Rose Clutch" instead of being asked for the colour.
//
// The backend has the identical bug in _derive_color_from_handle, which this
// fallback is mirrored by, and there the value goes straight onto
// theme.cutline on the live store. Both sides are fixed the same way: only
// join when the LAST word is itself a colour.
//
// THE TWO LISTS BELOW ARE THE SAME as in backend/tests/test_handle_color_two_word.py:
// change one, change both.

const INVENTED = [
  "aline-navy-tote",        // EN -- the common case on competitor bag pages
  "aline-rose-clutch",
  "aline-navy-shopper",
  "aline-rose-beutel",      // DE
  "aline-rose-kalbsleder",  // DE -- calfskin
  "sac-rose-cuir",          // FR -- leather
  "borsa-navy-pelle",       // IT -- leather
  "robe-navy-tunique",      // FR
];

const TWO_WORD: [string, string][] = [
  ["aline-light-grey", "Light Grey"],
  ["aline-dark-grey", "Dark Grey"],
  ["aline-deep-blue", "Deep Blue"],
  ["aline-bright-red", "Bright Red"],
  ["aline-hot-pink", "Hot Pink"],
  ["aline-baby-blue", "Baby Blue"],
  ["aline-dusty-pink", "Dusty Pink"],
  ["aline-royal-blue", "Royal Blue"],
  ["aline-navy-blue", "Navy Blue"],
  ["aline-forest-green", "Forest Green"],
  ["aline-burnt-orange", "Burnt Orange"],
  ["aline-rose-gold", "Rose Gold"],
  ["aline-ice-blue", "Ice Blue"],
  ["aline-pastel-pink", "Pastel Pink"],
  ["aline-neon-green", "Neon Green"],
  ["aline-soft-beige", "Soft Beige"],
  ["aline-warm-white", "Warm White"],
  ["aline-cool-grey", "Cool Grey"],
  ["aline-pale-pink", "Pale Pink"],
];

/** A scraped product with nothing but a handle, so the fallback is the only
 *  path that can produce a colour. */
function handleOnly(handle: string) {
  return { handle, title: "", options: [], variants: [], images: [] } as never;
}

test("a colour modifier does not vouch for the word behind it", () => {
  for (const handle of INVENTED) {
    // Returning nothing is the right answer, not a loss: the operator is then
    // asked for the colour instead of being shown an invented one.
    assert.deepEqual(extractColors(handleOnly(handle)), [], handle);
  }
});

test("every real two-word colour still derives", () => {
  for (const [handle, expected] of TWO_WORD) {
    assert.deepEqual(extractColors(handleOnly(handle)), [expected], handle);
  }
});

test("the modifier list is the one the backend has", () => {
  // This list was six words short of _HANDLE_COLOR_MODIFIER, so
  // `aline-pastel-pink` and `aline-pale-pink` BOTH produced the chip "Pink" --
  // two colourways under one name, which is how the Aline set ended up looking
  // like duplicate products. Each of the six must now keep its own name.
  for (const handle of ["aline-pastel-pink", "aline-neon-green", "aline-soft-beige",
    "aline-warm-white", "aline-cool-grey", "aline-pale-pink"]) {
    const got = extractColors(handleOnly(handle));
    assert.equal(got.length, 1, handle);
    assert.equal(got[0].split(" ").length, 2, `${handle} lost its modifier: ${got[0]}`);
  }
});

test("the joined candidate check alone would not have caught it", () => {
  // Why the fix looks at the LAST word rather than the joined candidate. If
  // isColorLike is ever tightened so "Navy Tote" no longer passes, this goes
  // red on a GOOD change: confirm the INVENTED handles above are still
  // refused, then drop this test.
  assert.equal(isColorLike("Navy Tote"), true);   // 'navy' alone is a yes
  assert.equal(isColorLike("Tote"), false);       // the word that must be a colour isn't
  assert.equal(isColorLike("Blue"), true);        // ...and for a real pair it is
});

test("a single colour is untouched by the two-word path", () => {
  assert.deepEqual(extractColors(handleOnly("aline-noir")), ["Noir"]);
  assert.deepEqual(extractColors(handleOnly("aline-tote")), []);
});
