import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  CALC_TIME,
  CogsScope,
  OverviewState,
  ageLabel,
  answered,
  applyLine,
  createLatest,
  failed,
  firstScreen,
  overviewNotice,
  started,
} from "../lib/cogsView";

// ── A late 120-day answer replaced the 5-day figures ────────────────────────
// The margin watch did `setData(await api.cogsOverview(...))` without checking
// whether that request was still the one on screen. Opening 120 days and going
// back to 5 days while it loaded put the 120-day figures under "5 days".

type Answer = OverviewState & { figures?: string };

/** A request whose answer the test decides on, so the order is under control. */
function pending() {
  let resolve!: (v: Answer) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<Answer>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The page without React: the same functions, in the same places. */
function page() {
  const run = createLatest();
  let screen = firstScreen<Answer>();
  return {
    load: (scope: CogsScope, request: Promise<Answer>, force = false) =>
      run(() => request, {
        start: () => {
          screen = started(screen, force);
        },
        done: (answer) => {
          screen = answered(screen, scope, answer);
        },
        fail: (e) => {
          screen = failed(screen, scope, e);
        },
      }),
    loading: () => screen.loading,
    /** [figures, notice, text of the notice] as the operator sees them. */
    shows: (scope: CogsScope) => {
      const { data, problem } = screen.windows[scope];
      return [data?.figures ?? "", overviewNotice(problem), problem?.error ?? ""];
    },
  };
}

const FIVE: Answer = { figures: "5 days" };
const ALL: Answer = { figures: "120 days" };
const EMPTY = ["", "none", ""];

test("a late answer never replaces the figures of a newer request", async () => {
  const p = page();
  const slow = pending();
  const first = p.load("weekly", slow.promise);
  await p.load("daily", Promise.resolve(FIVE));

  slow.resolve(ALL);
  await first;
  assert.deepEqual(p.shows("daily"), ["5 days", "none", ""]);
  assert.deepEqual(p.shows("weekly"), EMPTY);
  assert.equal(p.loading(), false);
});

test("an older request that answers first neither shows up nor ends the loading state", async () => {
  const p = page();
  const older = pending();
  const newest = pending();
  const first = p.load("daily", older.promise);
  const second = p.load("weekly", newest.promise, true);

  older.resolve(FIVE);
  await first;
  assert.deepEqual(p.shows("daily"), EMPTY);
  assert.equal(p.loading(), "recalculate");

  newest.resolve(ALL);
  await second;
  assert.deepEqual(p.shows("weekly"), ["120 days", "none", ""]);
  assert.equal(p.loading(), false);
});

test("an older request that fails late raises no error and wipes nothing", async () => {
  const p = page();
  const older = pending();
  const first = p.load("weekly", older.promise);
  await p.load("daily", Promise.resolve(FIVE));

  older.reject(new Error("timed out"));
  await first;
  assert.deepEqual(p.shows("daily"), ["5 days", "none", ""]);
  assert.deepEqual(p.shows("weekly"), EMPTY);
});

// ── Every window keeps its own figures ──────────────────────────────────────

test("going back to a window shows its own figures while it looks again", async () => {
  const p = page();
  await p.load("daily", Promise.resolve(FIVE));
  await p.load("weekly", Promise.resolve(ALL));
  void p.load("daily", pending().promise);
  assert.deepEqual(p.shows("daily"), ["5 days", "none", ""]);
  assert.deepEqual(p.shows("weekly"), ["120 days", "none", ""]);
});

test("a look that brings no figures never takes good ones away", async () => {
  const p = page();
  await p.load("weekly", Promise.resolve(ALL));

  await p.load("weekly", Promise.reject(new Error("offline")));
  assert.deepEqual(p.shows("weekly"), ["120 days", "failed", "offline"]);
  await p.load("weekly", Promise.resolve({ configured: true, error: "HTTP 502" }), true);
  assert.deepEqual(p.shows("weekly"), ["120 days", "failed", "HTTP 502"]);
  await p.load("weekly", Promise.resolve({ configured: true, error: "first run", refreshing: true }));
  assert.deepEqual(p.shows("weekly"), ["120 days", "calculating", "first run"]);
  assert.deepEqual(p.shows("daily"), EMPTY); // the notice stays with its window

  await p.load("weekly", Promise.resolve({ figures: "new" }));
  assert.deepEqual(p.shows("weekly"), ["new", "none", ""]);
});

test("a first look that fails says so, and the next one clears it", async () => {
  const p = page();
  assert.equal(p.loading(), "look"); // "Loading…" from the first paint
  await p.load("daily", Promise.reject("no Error object"));
  assert.deepEqual(p.shows("daily"), ["", "failed", "could not load"]);
  assert.equal(p.loading(), false);

  const retry = pending();
  const again = p.load("daily", retry.promise);
  assert.equal(p.loading(), "look");
  assert.deepEqual(p.shows("daily"), ["", "failed", "could not load"]); // until the answer is in
  retry.resolve(FIVE);
  await again;
  assert.deepEqual(p.shows("daily"), ["5 days", "none", ""]);
});

// ── "Still calculating" was shown as a read failure ─────────────────────────

test("a first calculation that is still running is not a failure", () => {
  assert.equal(overviewNotice({ configured: true, error: "De eerste berekening loopt nog", refreshing: true }), "calculating");
  assert.equal(overviewNotice({ configured: true, error: "bron onbereikbaar" }), "failed");
  assert.equal(overviewNotice({ configured: true, error: "bron onbereikbaar", refreshing: false }), "failed");
});

test("a link that is not set up keeps its own notice, whatever else comes along", () => {
  assert.equal(overviewNotice({ configured: false, error: "no secret" }), "not-connected");
  assert.equal(overviewNotice({ configured: false, error: "no secret", refreshing: true }), "not-connected");
  assert.equal(overviewNotice({ configured: false }), "not-connected");
});

test("figures that are being refreshed in the background need no notice", () => {
  assert.equal(overviewNotice(null), "none");
  assert.equal(overviewNotice({ configured: true }), "none");
  assert.equal(overviewNotice({ configured: true, refreshing: true }), "none");
});

// ── Old figures that stay on screen ─────────────────────────────────────────

test("the age counts from the calculation, not from the moment the answer came in", () => {
  const made = "2026-12-19T09:00:00+00:00";
  const at = (time: string) => ageLabel(made, Date.parse(`2026-12-${time}:00+00:00`));
  assert.equal(at("19T09:01"), "just now");
  assert.equal(at("19T09:20"), "20 min ago");
  assert.equal(at("19T10:00"), "1 hour ago");
  assert.equal(at("19T18:00"), "9 hours ago");
  assert.equal(at("22T09:00"), "3 days ago");
  assert.equal(at("19T08:59"), "just now"); // a clock that runs behind
  assert.equal(ageLabel(null, 0), "an unknown moment");
});

test("the result of Apply is counted against the sizes in the row it stands in", () => {
  const one = { price: "49,95 EUR", sent: ["a"], updated: ["a"], error: "failed" };
  assert.equal(applyLine(undefined, ["a"]), "");
  assert.equal(applyLine(one, ["a"]), "✓ 1/1 sizes now 49,95 EUR");
  assert.equal(applyLine(one, ["a", "b", "c"]), "✓ 1/3 sizes now 49,95 EUR");
  assert.equal(applyLine(one, ["b"]), ""); // that Apply did not touch this row

  const mixed = { price: "54,95 EUR", sent: ["a", "b", "c"], updated: ["a", "b"], error: "HTTP 422" };
  assert.equal(applyLine(mixed, ["a", "b", "c"]), "✓ 2/3 sizes now 54,95 EUR — 1 failed");
  assert.equal(applyLine(mixed, ["a"]), "✓ 1/1 sizes now 54,95 EUR");
  assert.equal(applyLine(mixed, ["c"]), "✕ HTTP 422");
});

// ── Wiring ──────────────────────────────────────────────────────────────────
// The component cannot be imported here (plain node cannot read JSX), so the
// parts the helpers cannot enforce are asserted against the source, with every
// run of whitespace read as one space. Compiled output lands in
// .tsbuild/tests/, so two levels up is frontend/.
const SRC = fs
  .readFileSync(path.join(__dirname, "..", "..", "components", "cogs", "CogsWorkbench.tsx"), "utf8")
  .replace(/\s+/g, " ");

const times = (text: string) => SRC.split(text).length - 1;

test("the component drives the page through these functions, and nowhere else", () => {
  assert.equal(times("api.cogsOverview("), 1);
  assert.equal(times("setScreen("), 3);
  assert.ok(
    SRC.includes(
      "runLatest(() => api.cogsOverview(s, force), { " +
        "start: () => setScreen((v) => started(v, force)), " +
        "done: (answer) => setScreen((v) => answered(v, s, answer)), " +
        "fail: (e) => setScreen((v) => failed(v, s, e)), })"
    )
  );
  assert.ok(
    SRC.includes("const { data, problem } = screen.windows[scope]; const notice = overviewNotice(problem);")
  );
});

test("every notice sits behind its own state, and the last two offer another look", () => {
  const box = (notice: string) =>
    SRC.split(`{notice === "${notice}" && (`)[1]?.split("</p>")[0] ?? "";
  assert.match(box("not-connected"), /Not connected yet\./);
  assert.match(box("calculating"), /Still calculating\..*\{checkAgain\}/);
  assert.match(box("failed"), /Could not read the source:.*\{checkAgain\}/);
  for (const text of ["Not connected yet.", "Still calculating.", "Could not read the source:"]) {
    assert.equal(times(text), 1, text);
  }
  // under a notice the old figures no longer claim that a calculation is running
  assert.ok(SRC.includes("{data.refreshing && !problem && ("));
  // they only point at the numbers below when there are any
  assert.ok(SRC.includes('const kept = data ? " — the numbers below are the last ones that did come through." : "";'));
  assert.match(box("failed"), /\{kept\} \{checkAgain\}/);
  assert.match(box("not-connected"), /\{kept \|\| " — until then this page cannot tell you/);
});

test("figures and notices stay on screen during another look", () => {
  for (const condition of [
    "{screen.loading && !data && !problem ? (",
    ") : rows.length === 0 ? (",
    "{data?.generated_at && (",
    "{data && stores.length > 1 && (",
    "{data && ( <div",
  ]) {
    assert.equal(times(condition), 1, condition);
  }
  // the age keeps running, also when nothing else happens
  assert.ok(SRC.includes("{ageLabel(data.generated_at, now)}"));
  assert.ok(SRC.includes("setInterval(() => setNow(Date.now()), 60_000)"));
});

test("a look does not call itself a recalculation", () => {
  assert.ok(SRC.includes('{screen.loading === "recalculate" ? "Recalculating…" : "Recalculate"}'));
  assert.ok(SRC.includes('{screen.loading === "look" ? "Checking…" : "Check again"}'));
  assert.ok(SRC.includes("onClick={() => void load(scope, true)}")); // Recalculate
  assert.ok(SRC.includes("onClick={() => void load(scope)}")); // Check again
});

test("the chosen store survives a period switch, and so does what Apply did", () => {
  assert.ok(
    SRC.includes('if (!data) return; if (store && !stores.some((s) => s.store === store)) setStore("");')
  );
  // no figures means no tabs, so the heading must follow the choice itself
  assert.ok(SRC.includes("{store ? `Supplier cost versus the current selling price — ${storeLabel(store)}.`"));
  // the same row in every period: the lock holds there too, and each row counts its own sizes
  assert.ok(
    SRC.includes('const keyOf = (r: CogsProduct) => `${r.store}:${(r.title || r.product_id || "").trim().toLowerCase()}`;')
  );
  assert.ok(SRC.includes("applyLine(done[k], r.variants.map((v) => v.variant_id))"));
  assert.ok(SRC.includes("disabled={!!busy[k]}"));
  assert.ok(SRC.includes("updated: (res.results ?? []).map((v) => v.variant_id),"));
});

test("the waiting times on screen come from one place", () => {
  assert.deepEqual(CALC_TIME, { daily: "about 20 seconds", weekly: "2 to 3 minutes" });
  assert.doesNotMatch(SRC, /~?75 ?s\b|\b18s for\b|reload in a minute/);
  assert.ok(SRC.includes("All recently sold (120 days) — can take ${CALC_TIME.weekly}"));
  assert.ok(SRC.includes("Takes ${CALC_TIME.daily} for 5 days, ${CALC_TIME.weekly} for 120 days."));
  assert.ok(SRC.includes("that can take {CALC_TIME[scope]}."));
  assert.ok(SRC.includes("This can take ${CALC_TIME.weekly}."));
});
