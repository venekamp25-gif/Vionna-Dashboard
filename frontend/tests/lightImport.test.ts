import { test } from "node:test";
import assert from "node:assert/strict";

import { lampKey, readImport, sameLamp, type ImportProduct } from "../lib/lightImport";

const LONG = "A lamp that plugs straight into the socket. ".repeat(12);
const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ src: `https://cdn.shop.com/${i + 1}.jpg` }));

const AORA: ImportProduct = {
  id: 10283168465108,
  title: "Aoraglow",
  handle: "glow",
  vendor: "Aora",
  product_type: "Night Light",
  tags: "night, light",
  body_html: `<p>${LONG}</p>`,
  options: [
    { name: "Pack", position: 1, values: ["2 Pack", "4 Pack"] },
    { name: "Color", position: 2, values: ["Black", "White"] },
  ],
  variants: [
    { id: 1, option1: "2 Pack", option2: "Black", price: "39.00" },
    { id: 2, option1: "4 Pack", option2: "Black", price: "59.00" },
    { id: 3, option1: "2 Pack", option2: "White", price: "39.00" },
    { id: 4, option1: "4 Pack", option2: "White", price: "59.00" },
  ],
  images: [
    { src: "//cdn.shop.com/a.jpg", variant_ids: [1, 2] },
    { src: "https://cdn.shop.com/b.jpg", variant_ids: [3] },
    { src: "https://cdn.shop.com/c.jpg" },
  ],
};

// ── the same lamp? ───────────────────────────────────────────────────────────

test("tracking codes, collections and language paths are the same lamp", () => {
  const same = [
    "https://glowshop.example/products/glow",
    "https://www.glowshop.example/products/glow?variant=505&utm_source=x#top",
    "https://glowshop.example/collections/all/products/glow/",
    "https://glowshop.example/en-us/products/glow.json",
  ];
  for (const u of same) assert.equal(sameLamp(same[0], u), true, u);
  assert.equal(sameLamp(same[0], "https://glowshop.example/products/glow-2"), false);
  assert.equal(sameLamp(same[0], "https://other.co/products/glow"), false);
  assert.equal(sameLamp("", ""), false);
  assert.equal(sameLamp("not a url", "not a url "), true);
  assert.equal(lampKey(null), "");
});

// ── the Pack option ──────────────────────────────────────────────────────────

test("Aora: the colours become variants, the packs become a bundle, no price is filled in", () => {
  const lamp = readImport(AORA, " https://glowshop.example/products/glow?x=1 ");
  assert.equal(lamp.optionName, "Color");
  assert.deepEqual(lamp.optionValues, ["Black", "White"]);
  assert.equal(lamp.price, "");
  assert.equal(lamp.unitPrice, null);
  assert.equal(lamp.quantityName, "Pack");
  assert.deepEqual(lamp.quantity?.tiers, [{ qty: 1, pct: 0 }, { qty: 2, pct: 0 }, { qty: 4, pct: 24.4 }]);
  assert.match(lamp.optionNote, /"Pack" \(2 Pack, 4 Pack\) is a number of pieces/);
  assert.match(lamp.optionNote, /fill in the price yourself/);
  assert.equal(lamp.productId, 10283168465108);
  assert.equal(lamp.url, "https://glowshop.example/products/glow?x=1");
});

test("the photos follow the colour, also when the colour is the second option", () => {
  const lamp = readImport(AORA, "https://glowshop.example/products/glow");
  assert.deepEqual(lamp.imagesByValue, {
    Black: ["https://cdn.shop.com/a.jpg"],
    White: ["https://cdn.shop.com/b.jpg"],
  });
});

test("a pack with one piece gives the price of one lamp", () => {
  const lamp = readImport(
    {
      title: "Lamp",
      options: [{ name: "Aantal", values: ["1 stuk", "2 stuks"] }],
      variants: [
        { id: 1, option1: "1 stuk", price: "34.95", featured_image: { src: "//x/1.jpg" } },
        { id: 2, option1: "2 stuks", price: "54.95" },
      ],
      images: [{ src: "//x/1.jpg" }],
    },
    "https://shop.com/products/lamp"
  );
  assert.equal(lamp.price, "34.95");
  assert.equal(lamp.unitPrice, 34.95);
  // The only option was the quantity: one product without variants.
  assert.equal(lamp.optionName, "");
  assert.deepEqual(lamp.optionValues, []);
  assert.deepEqual(lamp.imagesByValue, {}, "a pack's photo belongs to no variant");
  assert.ok(!/fill in the price/.test(lamp.optionNote));
});

// ── ordinary options ─────────────────────────────────────────────────────────

test("a normal lamp: first price, colour as variants, the other option named", () => {
  const lamp = readImport(
    {
      title: "Lamp",
      options: [
        { name: "Size", values: ["20 cm", "30 cm"] },
        { name: "Kleur", values: ["Zwart", "Goud"] },
      ],
      variants: [
        { id: 1, option1: "20 cm", option2: "Zwart", price: "49.00" },
        { id: 2, option1: "30 cm", option2: "Goud", price: "79.00" },
      ],
      images: [],
    },
    "https://shop.com/products/lamp"
  );
  assert.equal(lamp.optionName, "Kleur");
  assert.equal(lamp.price, "49.00");
  assert.equal(lamp.unitPrice, 49);
  assert.equal(lamp.quantity, null);
  assert.match(lamp.optionNote, /Not imported as variants: Size \(20 cm, 30 cm\)/);
});

test("no options at all, and a half empty product, do not crash", () => {
  const plain = readImport(
    { title: "Lamp", options: [{ name: "Title", values: ["Default Title"] }], variants: [{ option1: "Default Title", price: "49.00" }] },
    "https://shop.com/products/lamp"
  );
  assert.equal(plain.optionName, "");
  assert.deepEqual(plain.optionValues, []);
  assert.equal(plain.optionNote, "");
  const bare = readImport({}, "shop");
  assert.equal(bare.price, "");
  assert.equal(bare.unitPrice, null);
  assert.deepEqual(bare.images, []);
  assert.deepEqual(bare.hints.options, []);
  assert.equal(bare.hints.domain, undefined);
});

// ── the text ─────────────────────────────────────────────────────────────────

test("the description comes from the product, else from the page, else nobody has it", () => {
  const url = "https://shop.com/products/lamp";
  const own = readImport({ title: "Lamp", body_html: `<p>${LONG}</p>` }, url, "page text");
  assert.ok(own.sourceText.startsWith("Lamp A lamp that plugs"));
  assert.ok(!own.sourceText.includes("page text"));
  assert.equal(own.sourceNote, "");
  const page = readImport({ title: "Lamp", body_html: "<p>Short.</p>" }, url, "page text");
  assert.equal(page.sourceText, "Lamp Short.\npage text");
  assert.match(page.sourceNote, /page itself/);
  const none = readImport({ title: "Lamp", body_html: "" }, url, null);
  assert.equal(none.sourceText, "Lamp");
  assert.match(none.sourceNote, /^No description found/);
  assert.equal(readImport({ title: "L", body_html: "x ".repeat(20_000) }, url).sourceText.length, 12_000);
});

test("the shop's own labels come along as hints", () => {
  assert.deepEqual(readImport(AORA, "https://www.glowshop.example/products/glow").hints, {
    product_type: "Night Light",
    tags: "night, light",
    handle: "glow",
    options: ["Pack: 2 Pack, 4 Pack", "Color: Black, White"],
    vendor: "Aora",
    domain: "glowshop.example",
  });
});

// ── photos ───────────────────────────────────────────────────────────────────

test("at most 12 photos, and the number that was left out", () => {
  const lamp = readImport({ images: photos(15) }, "https://shop.com/products/lamp");
  assert.equal(lamp.images.length, 12);
  assert.equal(lamp.images[0], "https://cdn.shop.com/1.jpg");
  assert.equal(lamp.droppedPhotos, 3);
  assert.equal(readImport({ images: photos(3) }, "x").droppedPhotos, 0);
});

test("a colour's own photo is kept, also when it is the last one", () => {
  const images = photos(14) as { src: string; variant_ids?: number[] }[];
  images[13].variant_ids = [2];
  const lamp = readImport(
    {
      options: [{ name: "Color", values: ["Black", "White"] }],
      variants: [
        { id: 1, option1: "Black", price: "10" },
        { id: 2, option1: "White", price: "10" },
      ],
      images,
    },
    "https://shop.com/products/lamp"
  );
  assert.equal(lamp.images.length, 12);
  assert.ok(lamp.images.includes("https://cdn.shop.com/14.jpg"));
  assert.equal(lamp.droppedPhotos, 2);
  assert.deepEqual(lamp.imagesByValue, { White: ["https://cdn.shop.com/14.jpg"] });
});

test("the same photo twice is one photo", () => {
  const lamp = readImport({ images: [{ src: "//x/1.jpg" }, { src: "https://x/1.jpg" }] }, "y");
  assert.deepEqual(lamp.images, ["https://x/1.jpg"]);
  assert.equal(lamp.droppedPhotos, 0);
});

// ── what the review found (2 Dec 2026) ───────────────────────────────────────

const sized = (prices: string[]): ImportProduct => ({
  title: "Lamp",
  body_html: `<p>${LONG}</p>`,
  options: [{ name: "Size", values: ["15 cm", "30 cm", "60 cm"] }],
  variants: ["15 cm", "30 cm", "60 cm"].map((option1, i) => ({ id: i + 1, option1, price: prices[i] })),
  images: [],
});

test("variants with different prices get one price here, so it is said", () => {
  const lamp = readImport(sized(["29,95", "59.95", "119.95"]), "https://shop.com/products/lamp");
  assert.match(lamp.optionNote, /not the same for every Size \(15 cm: 29.95, 30 cm: 59.95, 60 cm: 119.95\)/);
  assert.match(lamp.optionNote, /set the price per variant in Shopify/);
  assert.equal(readImport(sized(["29.95", "29.95", "29.95"]), "https://shop.com/products/lamp").optionNote, "");
  // No usable price at all is not "a different price".
  assert.equal(readImport(sized(["", "0", "x"]), "https://shop.com/products/lamp").optionNote, "");
});

test("a colour next to a pack: the pack's price is not a price per colour", () => {
  assert.ok(!/not the same for every/.test(readImport(AORA, "https://glowshop.example/products/glow").optionNote));
});

test("a page that could not be read is not a page without a description", () => {
  const url = "https://shop.com/products/lamp";
  const bare: ImportProduct = { title: "Lamp", body_html: "" };
  for (const status of ["rate_limited", "unreachable", "http_503", "unavailable"]) {
    const lamp = readImport(bare, url, null, status);
    assert.match(lamp.sourceNote, /^Their page could not be read\. Press Import again/, status);
    assert.equal(lamp.noText, true);
  }
  for (const status of ["json", "page", "empty", undefined])
    assert.match(readImport(bare, url, null, status).sourceNote, /^No description found/, String(status));
  const page = readImport(bare, url, "Their own page text.", "page");
  assert.match(page.sourceNote, /page itself/);
  assert.equal(page.noText, false);
});

test("a product number that our server made up is not used", () => {
  const p: ImportProduct = { id: 5, title: "Lamp", body_html: `<p>${LONG}</p>` };
  assert.equal(readImport(p, "https://shop.com/products/lamp").productId, 5);
  assert.equal(readImport({ ...p, _debug: { path: "html-jsonld" } }, "https://shop.com/products/lamp").productId, null);
});

test("lamps with 1, 2 or 3 heads can be used as variants after all", () => {
  const lamp = readImport(
    {
      title: "Lamp",
      body_html: `<p>${LONG}</p>`,
      options: [{ name: "Fassung", values: ["1x E27", "3x E27"] }],
      variants: [
        { id: 1, option1: "1x E27", price: "39.95" },
        { id: 2, option1: "3x E27", price: "89.95" },
      ],
    },
    "https://shop.com/products/lamp"
  );
  assert.equal(lamp.quantityName, "Fassung");
  assert.deepEqual(lamp.quantityValues, ["1x E27", "3x E27"]);
  assert.match(lamp.optionNote, /was not imported as variants\. You can take it over as a bundle/);
  assert.deepEqual(readImport(sized(["1", "2", "3"]), "x").quantityValues, []);
});
