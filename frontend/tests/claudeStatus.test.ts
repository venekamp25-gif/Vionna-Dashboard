import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { claudeVerdict } from "../lib/claudeStatus";

const CHECKED = "2026-12-02T13:05:00.123456Z"; // what Python writes

test("the verdict is what the daily check found, not that a key exists", () => {
  const works = claudeVerdict(true, { ok: true, detail: "every model answers", checked: CHECKED });
  assert.equal(works.level, "ok");
  assert.equal(works.mark, "✓");
  assert.match(works.text, /^Every model answers \(checked 2 Dec.{1,4}\d\d:05\)$/);

  const broken = claudeVerdict(true, { ok: false, detail: "Claude does not accept our key", checked: CHECKED });
  assert.equal(broken.level, "fail");
  assert.equal(broken.mark, "✕");
  assert.match(broken.text, /^Claude does not accept our key /);
});

test("busy or not asked yet is not known: never green, never red", () => {
  for (const check of [
    { ok: null, detail: "not checked yet", checked: null },
    { ok: null, detail: "could not check: claude-sonnet-4-6", checked: CHECKED },
    { ok: null, detail: "", checked: "nonsense" },
  ]) {
    const v = claudeVerdict(true, check);
    assert.equal(v.level, "warn");
    assert.equal(v.mark, "?");
    assert.match(v.text, /^Not known\. /);
    assert.doesNotMatch(v.text, /Invalid Date/);
  }
});

test("no key is red, also when an old check said it was fine", () => {
  assert.equal(claudeVerdict(false, { ok: true, detail: "every model answers", checked: CHECKED }).level, "fail");
  assert.equal(claudeVerdict(undefined).level, "fail");
});

test("a server from before the check still shows its key", () => {
  assert.deepEqual(claudeVerdict(true), { level: "ok", mark: "✓", text: "There is a key" });
  assert.equal(claudeVerdict(true, null).level, "ok");
});

// ── wiring (the components cannot be imported here: no bundler, no JSX) ──
const ROOT = path.join(__dirname, "..", "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("every place that says something about Claude uses the verdict", () => {
  for (const f of [
    "components/BackendStatusBadge.tsx",
    "components/HealthCheckModal.tsx",
    "components/SettingsModal.tsx",
  ]) {
    const src = read(f);
    assert.match(src, /claudeVerdict\(/, f);
    // `anthropic` only says that a key exists: it goes into the verdict, nowhere else.
    const uses = src.match(/\.anthropic\b/g) ?? [];
    assert.equal(uses.length, (src.match(/claudeVerdict\([^)]*\.anthropic\b/g) ?? []).length, f);
  }
});

test("the colour call sends the session token", () => {
  const src = read("lib/api.ts");
  const at = src.indexOf('"/api/translate_colors"');
  assert.notEqual(at, -1);
  assert.match(src.slice(at, at + 120), /authed: true/);
});

test("colours Claude could not translate are said, not hidden", () => {
  for (const f of ["components/steps/GenerateStep.tsx", "components/review/ProductInfoCard.tsx"]) {
    const src = read(f);
    const at = src.indexOf("api.translateColors(");
    assert.notEqual(at, -1, f);
    assert.match(src.slice(at, at + 420), /catch \(e\) \{\s*colorsNote = /, f);
  }
  assert.match(read("components/review/ProductInfoCard.tsx"), /contentByStore\[s\]\?\.colorsNote/);
});
