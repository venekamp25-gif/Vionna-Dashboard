"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  EMPTY_CONTENT,
  LIGHT_STORES,
  emptyDraft,
  hasImport,
  loadDraft,
  readStores,
  type LightContent,
  type LightDraft,
  type LightKeyword,
  type LightStoreKey,
} from "./lightDraft";

/** Own storage key — the fashion draft is keyed per user only (server-side
 *  drafts/<email>.json), so sharing it would let whichever portal closed last
 *  overwrite the other's work. */
const LIGHT_DRAFT_KEY = "home_decor_draft_v1";
/** The store choice outlives a lamp: it has its own key. */
const LIGHT_STORES_KEY = "home_decor_stores_v1";

type Change = Partial<LightDraft> | ((d: LightDraft) => Partial<LightDraft>);

interface Ctx {
  draft: LightDraft;
  /** The saved draft has been loaded. Before that, nothing may be asked or saved. */
  ready: boolean;
  /** false = this browser could not keep the draft (full or private mode). */
  saved: boolean;
  /** Another tab opened another lamp: this tab does not save any more. */
  otherLamp: boolean;
  /** The operator goes on in this tab: what stands here is saved again. */
  saveHere: () => void;
  /** The newest draft, also inside an async function that started earlier. */
  current: () => LightDraft;
  /** Merge fields into the draft. Pass a function to read the LIVE draft at apply
   *  time: an answer that comes back later must not overwrite what the operator
   *  typed in the meantime. */
  patch: (p: Change) => void;
  /** Update ONE market's copy (several markets are written at the same time). */
  patchContent: (store: LightStoreKey, p: Partial<LightContent>) => void;
  setKeywords: (store: LightStoreKey, kws: LightKeyword[]) => void;
  /** Tick/untick one keyword for one market. */
  toggleKeyword: (store: LightStoreKey, keyword: string) => void;
  /** Tick/untick a store; remembered for the next lamp. */
  toggleStore: (store: LightStoreKey) => void;
  reset: () => void;
}

const LightProductContext = createContext<Ctx | null>(null);

function rememberedStores(): LightStoreKey[] {
  try {
    const found = readStores(JSON.parse(localStorage.getItem(LIGHT_STORES_KEY) ?? "null"));
    if (found.length) return found;
  } catch {
    /* private mode, or somebody changed it: all stores */
  }
  return LIGHT_STORES;
}

export function LightProductProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<LightDraft>(() => emptyDraft());
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(true);
  const [otherLamp, setOtherLamp] = useState(false);
  const stopped = useRef(false);
  const live = useRef(draft);
  /** What another tab saved: shown here, never saved back. A set, because two saves can
   *  arrive together: with only the newest one remembered, the older one was saved over it. */
  const fromOther = useRef(new WeakSet<LightDraft>());

  const update = useCallback((change: (d: LightDraft) => LightDraft) => {
    live.current = change(live.current);
    setDraft(live.current);
  }, []);

  useEffect(() => {
    const stores = rememberedStores();
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem(LIGHT_DRAFT_KEY) ?? "null");
    } catch {
      /* a broken draft: start clean instead of crashing the portal */
    }
    update(() => loadDraft(raw, stores));
    setReady(true);
  }, [update]);

  // Only after loading: before that this would save an empty lamp over the real one.
  useEffect(() => {
    if (!ready || stopped.current || fromOther.current.has(draft)) return;
    try {
      localStorage.setItem(LIGHT_DRAFT_KEY, JSON.stringify(draft));
      setSaved(true);
    } catch {
      setSaved(false); // full or private mode: say it, never break the page
    }
  }, [draft, ready]);

  // The same lamp in two tabs: one letter in the old tab used to save its old copy
  // over the new work. So a tab follows what the other one saved.
  useEffect(() => {
    const other = (e: StorageEvent) => {
      if (stopped.current || e.key !== LIGHT_DRAFT_KEY || !e.newValue) return;
      let next: LightDraft;
      try {
        next = loadDraft(JSON.parse(e.newValue), rememberedStores());
      } catch {
        return;
      }
      // Another lamp there: this tab must not save this one over it. (No lamp here: just follow.)
      if (next.importedUrl !== live.current.importedUrl && hasImport(live.current)) {
        stopped.current = true;
        setOtherLamp(true);
        return;
      }
      fromOther.current.add(next);
      update(() => next);
    };
    window.addEventListener("storage", other);
    return () => window.removeEventListener("storage", other);
  }, [update]);

  const actions = useMemo(
    () => ({
      current: () => live.current,
      patch: (p: Change) => update((d) => ({ ...d, ...(typeof p === "function" ? p(d) : p) })),
      patchContent: (store: LightStoreKey, p: Partial<LightContent>) =>
        update((d) => ({
          ...d,
          content: { ...d.content, [store]: { ...(d.content[store] ?? EMPTY_CONTENT), ...p } },
        })),
      setKeywords: (store: LightStoreKey, kws: LightKeyword[]) =>
        update((d) => ({ ...d, keywords: { ...d.keywords, [store]: kws } })),
      toggleKeyword: (store: LightStoreKey, keyword: string) =>
        update((d) => ({
          ...d,
          keywords: {
            ...d.keywords,
            [store]: (d.keywords[store] ?? []).map((k) => (k.keyword === keyword ? { ...k, selected: !k.selected } : k)),
          },
        })),
      toggleStore: (store: LightStoreKey) =>
        update((d) => {
          const selectedStores = LIGHT_STORES.filter((s) => d.selectedStores.includes(s) !== (s === store));
          try {
            localStorage.setItem(LIGHT_STORES_KEY, JSON.stringify(selectedStores));
          } catch {
            /* not remembered: all stores next time */
          }
          return { ...d, selectedStores };
        }),
      reset: () => update(() => emptyDraft(rememberedStores())),
      saveHere: () => {
        stopped.current = false;
        setOtherLamp(false);
        update((d) => ({ ...d }));
      },
    }),
    [update]
  );

  return (
    <LightProductContext.Provider value={{ draft, ready, saved, otherLamp, ...actions }}>
      {children}
    </LightProductContext.Provider>
  );
}

export function useLightProduct(): Ctx {
  const ctx = useContext(LightProductContext);
  if (!ctx) throw new Error("useLightProduct must be used inside LightProductProvider");
  return ctx;
}
