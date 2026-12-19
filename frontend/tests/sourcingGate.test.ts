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

// --- waitForJob: GEDRAG, niet de brontekst ------------------------------------
// De eerste versie van deze twee tests pinde letterlijke regels ("j = null; //
// 404", "anyRunning() && !sessionDead ? setTimeout"). Dat ging twee keer mis:
// ze vielen om toen de code BETER werd, en erger, ze konden groen staan terwijl
// het gedrag fout was -- precies het verwijt dat deze PR aan de oude code maakt.
// Dus nu de echte keten: alleen `fetch` is nep, `call()`, de 401-hermunt,
// ApiError en waitForJob lopen allemaal zelf mee.
function nepFetch(routes: Record<string, () => { status: number; body?: unknown }>) {
  const vorige = globalThis.fetch;
  (globalThis as unknown as { fetch: unknown }).fetch = async (url: unknown) => {
    const u = String(url);
    const sleutel = Object.keys(routes).find((k) => u.includes(k));
    if (!sleutel) throw new Error(`onverwachte fetch in de test: ${u}`);
    const { status, body } = routes[sleutel]();
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body ?? {},
      text: async () => JSON.stringify(body ?? {}),
    };
  };
  return () => {
    (globalThis as unknown as { fetch: unknown }).fetch = vorige;
  };
}

const TOKEN_OK = () => ({ status: 200, body: { token: "t", expires_in: 300 } });
const START_OK = () => ({ status: 200, body: { job_id: "job_1", status: "running" } });

test("a dead session makes waitForJob reject instead of waiting forever", { timeout: 15000 }, async () => {
  // DIT was het gat dat de controleronde vond in mijn eigen fix: de nieuwe
  // reject zat alleen in het pad waar de job NIET in de gedeelde momentopname
  // staat. Stond hij er wel, dan bleef die momentopname bevroren op "running"
  // (de lus was immers gestopt) en wachtte de modal eeuwig, zonder een woord.
  const { startCatalogJob, waitForJob } = await import("../lib/catalogJobs");
  const herstel = nepFetch({
    "/api/droplet-token": TOKEN_OK,
    "/api/catalog_job/start": START_OK,
    "/api/catalog_job/list": () => ({ status: 401, body: { error: "gate" } }),
    "/api/catalog_job/status": () => ({ status: 200, body: { id: "job_1", status: "running" } }),
  });
  try {
    await startCatalogJob("dk", "dedup");
    // kick() geeft de lus nog een kans; die faalt ook en zet de vlag.
    await new Promise((r) => setTimeout(r, 30));
    await assert.rejects(waitForJob("job_1"), /session has expired/i);
  } finally {
    herstel();
  }
});

test("a 404 on the status route still means the job is really gone", { timeout: 15000 }, async () => {
  const { startCatalogJob, waitForJob } = await import("../lib/catalogJobs");
  const herstel = nepFetch({
    "/api/droplet-token": TOKEN_OK,
    "/api/catalog_job/start": START_OK,
    "/api/catalog_job/list": () => ({ status: 200, body: { jobs: [] } }),
    "/api/catalog_job/status": () => ({ status: 404, body: { error: "unknown job id" } }),
  });
  try {
    await startCatalogJob("dk", "dedup"); // lijst lukt -> de vlag staat weer uit
    assert.equal(await waitForJob("job_weg"), null);
  } finally {
    herstel();
  }
});

test("a storing on the status route is never read as a finished job", { timeout: 15000 }, async () => {
  // 503 is wat de poort zelf geeft als DROPLET_TOKEN_SECRET niet op de machine
  // staat, en 502/504 wat een herstart geeft. De oude code las elke fout als
  // "klaar"; mijn eerste fix zonderde alleen 401 uit, dus een 503 meldde nog
  // steeds gereed. Hier zit de storing hem uit en komt de ECHTE stand terug.
  const { startCatalogJob, waitForJob } = await import("../lib/catalogJobs");
  let n = 0;
  const herstel = nepFetch({
    "/api/droplet-token": TOKEN_OK,
    "/api/catalog_job/start": START_OK,
    "/api/catalog_job/list": () => ({ status: 200, body: { jobs: [] } }),
    "/api/catalog_job/status": () =>
      ++n === 1
        ? { status: 503, body: { error: "secret missing" } }
        : { status: 200, body: { id: "job_2", status: "done", summary: "4 fixed" } },
  });
  try {
    await startCatalogJob("dk", "dedup");
    const j = await waitForJob("job_2");
    assert.equal(j?.status, "done", "een 503 mag niet als klaar landen");
    assert.ok(n >= 2, "de storing had opnieuw geprobeerd moeten worden");
  } finally {
    herstel();
  }
});

test("the job badge stops polling a closed door instead of forever", () => {
  // Deze blijft een broncontrole (de lus-timer is van buiten niet te zien),
  // maar nu op de VOORWAARDEN en niet op de opmaak van een enkele regel.
  const jobs = readFileSync(join(root, "lib", "catalogJobs.ts"), "utf8");
  const lus = jobs.slice(jobs.indexOf("function loop()"), jobs.indexOf("function kick()"));
  assert.ok(lus.length > 0, "function loop() is verdwenen");
  assert.match(lus, /!sessionDead/, "een dode sessie moet de lus stoppen");
  assert.match(lus, /listMisses < MAX_MISSES/, "een lange storing moet de lus ook stoppen");
  assert.match(jobs, /if \(isSessionExpired\(e\)\) sessionDead = true;/);
  // en na opnieuw inloggen mag hij weer aan
  assert.match(jobs, /function kick\(\) \{[\s\S]{0,320}sessionDead = false;/);
});

// --- een storing mag nooit als UITKOMST op het scherm komen -------------------
// Drie plekken slikten hun fout en toonden de leegte als een meting. Alle drie
// bellen een route die 7 dec 2026 achter de poort ging, dus alle drie konden
// vanaf dat moment stil het verkeerde zeggen.

test("a publish history that did not load never reads as 'not a duplicate'", () => {
  // DE ERNSTIGSTE van de drie. useRecentHistory bestaat om te waarschuwen dat
  // je deze naam net al publiceerde. Met `.catch(() => {})` bleef de lijst leeg
  // bij een 401 op het nu gepoorte /api/history, gaf findRecentDuplicate null,
  // en viel de waarschuwing stil weg. Dezelfde regel als bij de namenlijst:
  // onbekend is niet uniek.
  const hook = readFileSync(join(root, "lib", "useRecentHistory.ts"), "utf8");
  assert.match(hook, /unavailable/, "de hook moet een storing kunnen melden");
  assert.doesNotMatch(
    hook,
    /\.catch\(\(\) => \{\}\)/,
    "een lege catch maakt 'niet geladen' hier gelijk aan 'geen dubbele'"
  );
  assert.match(hook, /setUnavailable\(true\)/);
  assert.match(hook, /return \{ entries, loading, unavailable \}/);

  // en de kant die de medewerker ziet
  const review = readFileSync(join(root, "components", "steps", "ReviewStep.tsx"), "utf8");
  assert.match(review, /unavailable: historyUnavailable/);
  assert.match(
    review,
    /if \(historyUnavailable\) \{[\s\S]{0,420}duplicate-unchecked/,
    "ReviewStep moet het zeggen in de checklist, niet alleen weten"
  );
});

test("a gate error on the stores list is not shown as 'no stores yet'", () => {
  // `.catch(() => null)` op elke markt + "No known competitor stores yet" =
  // een storing als oordeel, en nog een geloofwaardig oordeel ook: je zou een
  // winkel gaan toevoegen die er al in staat.
  assert.match(wb, /const \[storesErr, setStoresErr\]/);
  assert.match(wb, /fouten\.push\(e\)/, "de fout moet bewaard worden, niet weggegooid");
  assert.match(
    wb,
    /storesErr \? \(/,
    "de leegstaat moet eerst naar de fout kijken voor hij 'nog geen winkels' zegt"
  );
  // en een DEEL dat niet antwoordde maakt de lijst incompleet, geen volledige
  assert.match(wb, /markets did not answer/);
});

test("a gate error on the risers panel says which error", () => {
  assert.match(wb, /const \[moversErr, setMoversErr\]/);
  assert.match(wb, /setMoversErr\(e instanceof Error \? e\.message : null\)/);
  assert.match(wb, /\{moversErr \?\? "Couldn't check right now/);
});

test("a storing never resolves as a verdict in the job poller", () => {
  // Het tegengif in code: alleen een 404 betekent "klaar of weg". Dit is de
  // regel die bij de eerste fix ontbrak, waardoor een 503 van de poort zelf
  // nog steeds "gereed" meldde. Het GEDRAG staat hierboven in een echte test;
  // deze zet de bedoeling vast zodat niemand hem per ongeluk verruimt.
  const jobs = readFileSync(join(root, "lib", "catalogJobs.ts"), "utf8");
  assert.match(jobs, /apiStatus\(e\) === 404/);
  assert.doesNotMatch(
    jobs,
    /j = null; \/\/ 404/,
    "de oude 'elke fout is klaar'-regel mag niet terugkomen"
  );
});

test("a failed AliExpress-override says so instead of doing nothing visible", () => {
  // Was `.catch(() => {})`: de chip veranderde niet en niemand wist waarom.
  // Scope op de override-aanroep zelf: de ÉNE andere stille catch in dit
  // bestand is `wtlStoreOpened` — een "bekeken"-stempel dat met opzet
  // fire-and-forget is en de scan niet mag blokkeren.
  const ov = wb.slice(wb.indexOf("wtlStoreOverride(s.domain, next)"));
  assert.ok(ov.length > 0, "de override-aanroep is verdwenen");
  assert.match(ov.slice(0, 400), /\.catch\(\(err: unknown\) =>/);
  assert.doesNotMatch(ov.slice(0, 400), /\.catch\(\(\) => \{\}\)/);
  assert.equal(
    (wb.match(/\.catch\(\(\) => \{\}\)/g) ?? []).length,
    1,
    "er is een stille catch bijgekomen; alleen wtlStoreOpened mag dat"
  );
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
