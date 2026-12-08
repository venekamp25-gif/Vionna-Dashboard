// De UI mag zich niet buitensluiten als de sourcing-routes dichtgaan
// (7 dec 2026).
//
// AANLEIDING
// Negen LEESroutes en vijf SCHRIJFroutes van de store-finder stonden open voor
// het hele internet. Ze zitten nu achter de sessiepoort. Een poort heeft twee
// kanten die stil fout kunnen gaan, en die zijn hier vastgezet:
//
//  1. de UI die haar eigen token vergeet. Dan geeft de pagina 401 en is het
//     lek "gefixt" door de functie te slopen. Dat gebeurde bijna: history,
//     wtl_stores, bestseller_scan, known_competitors en bestseller_movers
//     misten alle vijf `authed: true`.
//  2. een poll-lus die een dichte deur voor een netwerkhikje aanziet. De
//     publiceer-lus pollde 600 x 2,5 s = 25 minuten "Working…" zonder één
//     woord, en de traffic-refresh 5 minuten. Een storing hoort hoorbaar te
//     zijn — dat is de huisregel van dit project.
//
// Dit zijn broncontroles: een JSX-component is niet te importeren in deze
// node-tests. De backend-kant staat in
// backend/tests/test_sourcing_routes_gated.py.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");
const api = readFileSync(join(root, "lib", "api.ts"), "utf8");
const wb = readFileSync(join(root, "components", "research", "WhatToListWorkbench.tsx"), "utf8");
const publishStep = readFileSync(join(root, "components", "steps", "PublishStep.tsx"), "utf8");

/** Elke route die achter de poort staat en die de UI zelf aanroept. Komt er een
 *  route bij, zet hem hier EN in GEPOORT in test_sourcing_routes_gated.py. */
const GATED = [
  // leesroutes
  "/api/history",
  "/api/wtl_export",
  "/api/wtl_stores",
  "/api/known_competitors",
  "/api/bestseller_movers",
  "/api/bestseller_scan",
  // schrijfroutes
  "/api/wtl_stores/refresh",
  "/api/wtl_stores/add",
  "/api/wtl_stores/niche",
  "/api/wtl_stores/classify",
  "/api/wtl_stores/override",
  "/api/wtl_stores/mark",
  "/api/wtl_stores/opened",
  "/api/wtl_discover",
  // en de andere helft: de job waar die schrijfroutes op uitkomen
  "/api/catalog_job/start",
  "/api/catalog_job/status",
  "/api/catalog_job/list",
];

/** api.ts in stukken, één per aanroep. Zowel `call(` als `downloadAuthed(` zijn
 *  grenzen: een download stuurt zijn token niet via `authed: true` maar doordat
 *  hij door die helper gaat. Zonder die tweede grens valt het pad-literal van
 *  een download in het stuk van de call ervoor en leest deze test het als
 *  ongeautoriseerd. */
function chunks(text: string): string[] {
  const out: string[] = [];
  const re = /\b(?:call|downloadAuthed)[<(]/g;
  const starts: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) starts.push(m.index);
  starts.push(text.length);
  for (let i = 0; i < starts.length - 1; i++) out.push(text.slice(starts[i], starts[i + 1]));
  return out;
}

test("the UI sends a session token to every gated sourcing route", () => {
  const stukken = chunks(api);
  const zonder: string[] = [];
  for (const pad of GATED) {
    // grens erachter, anders matcht /api/wtl_stores ook in /api/wtl_stores/add
    const pat = new RegExp(
      "[\"`]" + pad.replace(/[/]/g, "\\/") + "(?=[\"`?]|\\$\\{|\\s*\\+)"
    );
    for (const s of stukken) {
      if (!pat.test(s)) continue;
      const stuurtToken = s.startsWith("downloadAuthed") || s.includes("authed: true");
      if (!stuurtToken) zonder.push(pad);
    }
  }
  assert.deepEqual(
    [...new Set(zonder)],
    [],
    "deze gepoorte routes worden zonder token aangeroepen — de pagina geeft dan 401"
  );
});

test("every gated route in the list is actually called somewhere in api.ts", () => {
  // Tegenproef: een lijst met paden die niet meer bestaan bewijst niets, en zou
  // de test hierboven stil leegmaken.
  const ontbreekt = GATED.filter((pad) => !api.includes(pad));
  assert.deepEqual(ontbreekt, [], "deze paden staan niet (meer) in api.ts");
});

test("a dead session stops a poll loop instead of waiting it out", () => {
  assert.match(api, /export function isSessionExpired/);
  // de werkbank polt via één helper die alleen op een dode sessie doorgooit
  assert.match(wb, /const pollJob = \(id: string\) =>/);
  assert.match(wb, /if \(isSessionExpired\(e\)\) throw e;/);
  // alle vier lussen gaan erdoor, geen enkele nog rechtstreeks
  assert.equal((wb.match(/await pollJob\(start\.job_id\)/g) ?? []).length, 4);
  // precies één keer: in de helper. Een lus die metaJobStatus rechtstreeks
  // aanroept doet er zijn eigen .catch(() => null) bij en slikt dan ook de 401.
  assert.equal(
    (wb.match(/api\.metaJobStatus\(/g) ?? []).length,
    1,
    "metaJobStatus hoort alleen nog in de pollJob-helper te staan"
  );
});

test("the publish poller stops on an expired session instead of 25 minutes of Working", () => {
  assert.match(publishStep, /if \(isSessionExpired\(e\)\) \{/);
  // en het blijft een BLIP overslaan: de job loopt server-side door
  assert.match(publishStep, /continue; \/\/ transient network blip/);
});

test("the traffic refresh has its own message instead of a silent reload", () => {
  assert.match(wb, /const \[trafficMsg, setTrafficMsg\] = useState<string \| null>\(null\)/);
  assert.match(wb, /\{trafficMsg && <p/);
  // de oude stille catch is weg
  assert.doesNotMatch(wb, /\/\* stores list simply stays as-is \*\//);
});

test("the CSV downloads are not plain links to a gated route", () => {
  // Een <a href> stuurt geen header mee: dat was niet alleen 401 maar ook een
  // navigatie weg van de werkbank, dus scan en filters kwijt.
  assert.ok(!api.includes("wtlExportUrl"), "wtlExportUrl bouwt een kale URL");
  assert.ok(!wb.includes("wtlExportUrl"));
  assert.match(wb, /downloadWtlExport/);
});
