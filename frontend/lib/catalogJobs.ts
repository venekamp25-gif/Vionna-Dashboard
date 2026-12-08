"use client";

import { useSyncExternalStore } from "react";
import {
  api,
  CatalogJob,
  CatalogJobType,
  apiStatus,
  isSessionExpired,
  sessionExpiredError,
} from "./api";

/**
 * App-wide store for catalogue-maintenance jobs.
 *
 * Lives at module level (not inside the modal) so progress keeps updating even
 * when the maintenance pop-up is closed, and is re-discovered from the backend
 * list endpoint after a full page reload. Both the modal and the header badge
 * subscribe via useCatalogJobs().
 */

let jobs: CatalogJob[] = [];
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
// Sessie weg? Dan stopt de lus. Zonder dit bleef anyRunning() true op een
// bevroren momentopname en pollde deze module elke 2,5 s eeuwig door tegen een
// deur die dicht blijft -- sinds /api/catalog_job/list gepoort is (7 dec 2026).
let sessionDead = false;
// Opeenvolgende MISLUKTE verversingen van de lijst. Een 401 is meteen fataal
// (sessionDead), maar een 502/503/504 of een netwerkfout is een storing: die
// mag even duren -- een zelf-update van de droplet kost ~2-3 s -- en daarna
// moeten we het ZEGGEN. Eeuwig blijven draaien is stil, en "klaar" melden is
// een onwaarheid; dit is de derde weg.
let listMisses = 0;
let lastListError: unknown = null;
// 2,5 s per poging, dus ~2 minuten geduld. Ruim voor een herstart, kort genoeg
// om geen half uur "Working..." te laten staan.
const MAX_MISSES = 48;

function emit() {
  for (const l of listeners) l();
}

function anyRunning() {
  return jobs.some((j) => j.status === "running");
}

async function fetchOnce() {
  try {
    const r = await api.catalogJobList();
    jobs = r.jobs ?? [];
    sessionDead = false;
    listMisses = 0;
    lastListError = null;
    emit();
  } catch (e) {
    lastListError = e;
    if (isSessionExpired(e)) sessionDead = true;
    else listMisses += 1;
    /* transient — keep the previous snapshot. Sinds /api/catalog_job/list
       gepoort is (7 dec 2026) kan dit ook een dode sessie zijn; de badge blijft
       dan op de laatste stand staan. Dat is te verdragen. Wat NIET te verdragen
       is, is dat waitForJob() hieronder zo'n 401 als "klaar" leest, of eeuwig
       blijft wachten op een momentopname die nooit meer verandert — zie daar. */
  }
}

function loop() {
  void fetchOnce().finally(() => {
    // poll fast while something is running, otherwise go idle (a new start or a
    // fresh subscriber re-kicks it). Een dode sessie of een storing die ~2
    // minuten duurt stopt de lus ook: doorgaan tegen een deur die dicht blijft
    // levert niets op en verbergt het probleem achter een draaiend radje.
    timer =
      anyRunning() && !sessionDead && listMisses < MAX_MISSES
        ? setTimeout(loop, 2500)
        : null;
  });
}

function kick() {
  // Een nieuwe start is ook een nieuwe kans: na opnieuw inloggen of na een
  // storing mag de lus weer aan. fetchOnce zet de tellers bij succes zelf terug.
  sessionDead = false;
  listMisses = 0;
  if (!timer) timer = setTimeout(loop, 0);
}

/** Start a job and refresh the shared snapshot. */
export async function startCatalogJob(store: "dk" | "fr" | "fi", type: CatalogJobType) {
  const r = await api.catalogJobStart(store, type);
  await fetchOnce();
  kick();
  return r;
}

/** Resolve once the given job id is no longer running (done/error/gone).
 *
 *  Verwerpt in plaats van op te lossen zodra "klaar" niet meer vast te stellen
 *  is. Drie uitkomsten, nooit twee:
 *    - opgelost met een job of met null  -> de job is echt klaar of echt weg;
 *    - verworpen met de sessie-melding   -> opnieuw inloggen;
 *    - verworpen met de laatste fout     -> storing, stand onbekend.
 */
export function waitForJob(id: string): Promise<CatalogJob | null> {
  return new Promise((resolve, reject) => {
    let misses = 0;
    const check = async () => {
      // De gedeelde momentopname kan BEVROREN zijn. Staat de job daarin op
      // "running" terwijl de lus gestopt is, dan verandert hier nooit meer iets
      // en zou deze belofte voor altijd open blijven: de onderhoudsmodal draait
      // dan eindeloos "Working..." zonder een woord. Dat is de stilste uitkomst
      // van alle drie, dus die kant eerst afsluiten -- en vóór de momentopname
      // gelezen wordt, want juist die liegt in dit geval.
      if (sessionDead) {
        reject(sessionExpiredError());
        return;
      }
      if (listMisses >= MAX_MISSES) {
        reject(
          lastListError instanceof Error
            ? lastListError
            : new Error("Lost contact with the job list — refresh to see where it stands.")
        );
        return;
      }
      let j: CatalogJob | null = jobs.find((x) => x.id === id) ?? null;
      if (!j) {
        try {
          j = await api.catalogJobStatus(id);
          misses = 0;
        } catch (e) {
          // Een VERLOPEN SESSIE is niet hetzelfde als een afgeronde job. Sinds
          // /api/catalog_job/status gepoort is (7 dec 2026) geeft dit pad dan
          // 401, en "klaar" melden zou de stille valse 200 zijn die die poort
          // juist moest sluiten.
          if (isSessionExpired(e)) {
            reject(e);
            return;
          }
          // ALLEEN een 404 is "klaar of weg": de server kent deze job niet
          // (herstart, of opgeruimd). Al het andere -- 502/503/504, een
          // netwerkfout, en de 503 van de poort als het geheim niet op de
          // machine staat -- is een STORING. Die mag nooit als een oordeel
          // landen, dus blijven proberen en het daarna zeggen.
          if (apiStatus(e) === 404) {
            resolve(null);
            return;
          }
          misses += 1;
          if (misses >= MAX_MISSES) {
            reject(e instanceof Error ? e : new Error(String(e)));
            return;
          }
          setTimeout(check, 2000);
          return;
        }
      }
      if (!j || j.status !== "running") {
        resolve(j);
        return;
      }
      setTimeout(check, 2000);
    };
    void check();
  });
}

/** Subscribe to the live job list (re-renders on every update). */
export function useCatalogJobs(): CatalogJob[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      kick(); // ensure a poll cycle is running while anyone is watching
      return () => listeners.delete(cb);
    },
    () => jobs,
    () => jobs
  );
}
