"use client";

import { useSyncExternalStore } from "react";
import { api, CatalogJob, CatalogJobType, isSessionExpired } from "./api";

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
    emit();
  } catch (e) {
    if (isSessionExpired(e)) sessionDead = true;
    /* transient — keep the previous snapshot. Sinds /api/catalog_job/list
       gepoort is (7 dec 2026) kan dit ook een dode sessie zijn; de badge blijft
       dan op de laatste stand staan. Dat is te verdragen. Wat NIET te verdragen
       is, is dat waitForJob() hieronder zo'n 401 als "klaar" leest — zie daar. */
  }
}

function loop() {
  void fetchOnce().finally(() => {
    // poll fast while something is running, otherwise go idle (a new start or a
    // fresh subscriber re-kicks it).
    timer = anyRunning() && !sessionDead ? setTimeout(loop, 2500) : null;
  });
}

function kick() {
  // Een nieuwe start is ook een nieuwe kans: na opnieuw inloggen mag de lus
  // weer aan. fetchOnce zet de vlag bij succes zelf uit.
  sessionDead = false;
  if (!timer) timer = setTimeout(loop, 0);
}

/** Start a job and refresh the shared snapshot. */
export async function startCatalogJob(store: "dk" | "fr" | "fi", type: CatalogJobType) {
  const r = await api.catalogJobStart(store, type);
  await fetchOnce();
  kick();
  return r;
}

/** Resolve once the given job id is no longer running (done/error/gone). */
export function waitForJob(id: string): Promise<CatalogJob | null> {
  return new Promise((resolve, reject) => {
    const check = async () => {
      let j: CatalogJob | null = jobs.find((x) => x.id === id) ?? null;
      if (!j) {
        try {
          j = await api.catalogJobStatus(id);
        } catch (e) {
          // Een VERLOPEN SESSIE is niet hetzelfde als een afgeronde job. Sinds
          // /api/catalog_job/status gepoort is (7 dec 2026) geeft dit pad dan
          // 401, en de regel hieronder zou de job als klaar melden terwijl hij
          // nog loopt: de onderhoudsmodal zei "gereed" na nul seconden. Precies
          // de stille valse 200 die die poort moest sluiten. Gooien dus — de
          // modal vangt het en zet het in startError.
          if (isSessionExpired(e)) {
            reject(e);
            return;
          }
          j = null; // 404 (server restarted / unknown) → treat as finished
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
