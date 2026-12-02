"use client";

import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import type { LightStore } from "@/lib/api";


/** One market's generated copy. `unverifiedClaims` are spec claims (IP rating,
 *  wattage, lumen…) our copy makes that the competitor's page never stated —
 *  warn-only, the operator decides. */
export interface LightContent {
  description: string;
  metaDescription: string;
  mTitleSpecs: string;
  unverifiedClaims: string[];
  /** Claims the competitor's page says the OPPOSITE of. */
  conflictingClaims?: string[];
  /** The words each flagged claim stands in. */
  claimWhere?: Record<string, string>;
  sourceSpecs: string[];
  /** The copy came back in the wrong language (a Dutch text in the German card)
   *  even after one retry — warn-only, rewrite. */
  languageMismatch?: boolean;
  /** Lamp-type words of ANOTHER family that survived the retry ("tafellamp" for
   *  a stekkerlamp) — warn-only, rewrite or fix the product type. */
  typeMismatch?: string[];
  /** Power/sensor claims (oplaadbaar, draadloos, sensor, stopcontact) the copy
   *  makes and the source never states, after one retry — warn-only, rewrite. */
  claimMismatch?: string[];
  /** The native-editor pass: what it changed (anglicisms, literal
   *  translations, typos), or why its result was not used. */
  languagePass?: { applied: boolean; changes?: string[]; reason?: string };
}

export const EMPTY_CONTENT: LightContent = {
  description: "",
  metaDescription: "",
  mTitleSpecs: "",
  unverifiedClaims: [],
  sourceSpecs: [],
};

/** What the product IS, read from the competitor's page at import (one LLM
 *  call). Seeds the keyword research and anchors the copy, so a plug-in night
 *  light is never researched or written up as a pendant or table lamp. */
export interface LightBrief {
  family: string;
  family_source?: string;
  type: { nl: string; de: string; com: string };
  /** The model's own type words before the canonical shop words replaced them. */
  type_model?: { nl: string; de: string; com: string };
  /** The word the operator typed when the brief was read ('' when none). */
  type_operator?: string;
  what: string;
  placement: string;
  power: string;
  features: string[];
  search_terms: Partial<Record<LightStore, string[]>>;
  terms_dropped?: string[];
}

/** The variant option's words per market (Kleur/Zwart · Farbe/Schwarz ·
 *  Color/Black), keyed by the competitor's own value. Filled at import from
 *  /api/lighting/option_i18n; the operator may edit them before publishing. */
export type LightOptionI18n = Partial<Record<LightStore, { name: string; values: Record<string, string> }>>;

export interface LightImage {
  url: string;
  selected: boolean;
  /** Option value this image belongs to (from the competitor's variant tagging). */
  value?: string;
}

/** A researched keyword for one market. Same idea as the fashion flow: real
 *  Google volume per market, the operator ticks what the copy may use. */
export interface LightKeyword {
  keyword: string;
  volume: number | null;
  recommended: boolean;
  selected: boolean;
}

export interface LightDraft {
  competitorUrl: string;
  /** Competitor title + description, plain text. The ONLY source a spec claim may come from. */
  sourceText: string;
  competitorTitle: string;
  productName: string;
  productType: string;
  /** The variant axis exactly as the product has it: Kleur / Color / Design /
   *  light colour. NOT hardcoded to "colour" — the live catalogue uses all four. */
  optionName: string;
  optionValues: string[];
  /** The option in each market's own words; null until translated. */
  optionI18n?: LightOptionI18n | null;
  price: string;
  compareAtPrice: string;
  images: LightImage[];
  imagesByValue: Record<string, string[]>;
  selectedStores: LightStore[];
  /** Researched keywords per market; the ticked ones seed the copy. */
  keywords: Partial<Record<LightStore, LightKeyword[]>>;
  content: Partial<Record<LightStore, LightContent>>;
  tags: string[];
  kaching: boolean;
  bundleCollection: string;
  activate: boolean;
  /** Product understanding from the import step; null until read. */
  brief?: LightBrief | null;
  /** Spec claims the operator ticked as checked for THIS lamp (lib/lightClaims
   *  keys): the box goes away and publish does not ask again. */
  checkedClaims: string[];
}

export const EMPTY_DRAFT: LightDraft = {
  competitorUrl: "",
  sourceText: "",
  competitorTitle: "",
  productName: "",
  productType: "",
  optionName: "",
  optionValues: [],
  optionI18n: null,
  price: "",
  compareAtPrice: "",
  images: [],
  imagesByValue: {},
  selectedStores: ["nl"],
  keywords: {},
  content: {},
  tags: [],
  kaching: true,
  bundleCollection: "",
  activate: false,
  brief: null,
  checkedClaims: [],
};

/** Own storage key — the fashion draft is keyed per user only (server-side
 *  drafts/<email>.json), so sharing it would let whichever portal closed last
 *  overwrite the other's work. */
const LIGHT_DRAFT_KEY = "home_decor_draft_v1";

interface Ctx {
  draft: LightDraft;
  /** Merge fields into the draft. Pass a function to read the LIVE draft at
   *  apply time — an async result (the import-time brief) must not overwrite
   *  what the operator typed while the call was in flight. */
  patch: (p: Partial<LightDraft> | ((d: LightDraft) => Partial<LightDraft>)) => void;
  /** Update ONE market's copy. Must be functional: callers generate several
   *  markets in an await-loop, and a `{...draft.content}` spread built from the
   *  render-time draft would drop every market but the last — silently, since
   *  the only symptom is a publish button that stays greyed out. */
  patchContent: (store: LightStore, p: Partial<LightContent>) => void;
  /** Replace one market's keyword list. Functional for the same reason as
   *  patchContent: research runs per market in an await-loop. */
  setKeywords: (store: LightStore, kws: LightKeyword[]) => void;
  /** Tick/untick one keyword for one market. */
  toggleKeyword: (store: LightStore, keyword: string) => void;
  reset: () => void;
}

const LightProductContext = createContext<Ctx | null>(null);

export function LightProductProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<LightDraft>(EMPTY_DRAFT);
  const loaded = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LIGHT_DRAFT_KEY);
      if (raw) setDraft({ ...EMPTY_DRAFT, ...(JSON.parse(raw) as Partial<LightDraft>) });
    } catch {
      /* corrupt draft — start clean rather than crash the portal */
    }
    loaded.current = true;
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      localStorage.setItem(LIGHT_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* quota / private mode — losing the draft beats breaking the page */
    }
  }, [draft]);

  const patch = (p: Partial<LightDraft> | ((d: LightDraft) => Partial<LightDraft>)) =>
    setDraft((d) => ({ ...d, ...(typeof p === "function" ? p(d) : p) }));
  const patchContent = (store: LightStore, p: Partial<LightContent>) =>
    setDraft((d) => ({
      ...d,
      content: { ...d.content, [store]: { ...(d.content[store] ?? EMPTY_CONTENT), ...p } },
    }));
  const setKeywords = (store: LightStore, kws: LightKeyword[]) =>
    setDraft((d) => ({ ...d, keywords: { ...d.keywords, [store]: kws } }));
  const toggleKeyword = (store: LightStore, keyword: string) =>
    setDraft((d) => ({
      ...d,
      keywords: {
        ...d.keywords,
        [store]: (d.keywords[store] ?? []).map((k) =>
          k.keyword === keyword ? { ...k, selected: !k.selected } : k
        ),
      },
    }));

  const reset = () => {
    setDraft(EMPTY_DRAFT);
    try {
      localStorage.removeItem(LIGHT_DRAFT_KEY);
    } catch {
      /* no-op */
    }
  };

  return (
    <LightProductContext.Provider
      value={{ draft, patch, patchContent, setKeywords, toggleKeyword, reset }}
    >
      {children}
    </LightProductContext.Provider>
  );
}

export function useLightProduct(): Ctx {
  const ctx = useContext(LightProductContext);
  if (!ctx) throw new Error("useLightProduct must be used inside LightProductProvider");
  return ctx;
}
