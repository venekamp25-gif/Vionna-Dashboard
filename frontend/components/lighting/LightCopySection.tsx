"use client";

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { api, lightingApi } from "@/lib/api";
import { claimItems, draftClaimReport, openClaims } from "@/lib/lightClaims";
import {
  claimBody,
  claimKey,
  copyText,
  keepTicks,
  listAnd,
  mainType,
  nameFor,
  typeFor,
  type LightKeyword,
  type LightStoreKey,
} from "@/lib/lightDraft";
import { useLightProduct } from "@/lib/lightProduct";
import { LightCopyCard } from "./LightCopyCard";
import { LightKeywords } from "./LightKeywords";
import { BTN, BTN_MAIN, BTN_SMALL, Box, ClaimList, LINK, Section, cleanApiError, storeLabel } from "./lightUi";

const plain = (words: string[]) => listAnd(words.map(storeLabel));

/** "Please check this": what our texts say and their page does not. */
function ClaimsBox() {
  const { draft, patch } = useLightProduct();
  const report = useMemo(
    () => draftClaimReport(draft.selectedStores, draft.content),
    [draft.selectedStores, draft.content]
  );
  const open = openClaims(report, draft.checkedClaims);
  const done = claimItems(report).filter((i) => draft.checkedClaims.includes(i.key));
  const specs = open.some((i) => !i.otherShop);
  const names = open.some((i) => i.otherShop);
  return (
    <div aria-live="polite" className="space-y-4">
      {open.length > 0 && (
        <Box tone="danger">
          <p>
            <strong>Please check this.</strong>{" "}
            {specs && names
              ? "Our text says things their page does not say, and it has a name of the other shop in it."
              : names
                ? "Our text has a name of the other shop in it."
                : "Our text says this, their page does not."}
          </p>
          <ClaimList items={open} />
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <button
              type="button"
              onClick={() => patch((d) => ({ checkedClaims: [...new Set([...d.checkedClaims, ...open.map((i) => i.key)])] }))}
              className={BTN_SMALL}
            >
              I checked it, this is fine
            </button>
            <span className="text-[11px] text-text-dim">Not right? Change the text below. This list follows along.</span>
          </div>
        </Box>
      )}
      {done.length > 0 && (
        <p className="text-[11px] text-text-dim">
          ✓ Checked by you: {done.map((i) => i.label).join(", ")}.{" "}
          <button
            type="button"
            onClick={() => patch((d) => ({ checkedClaims: d.checkedClaims.filter((k) => !done.some((i) => i.key === k)) }))}
            className={LINK}
          >
            Undo
          </button>
        </p>
      )}
    </div>
  );
}

/** Keywords and texts. Every store is written at the same time and on its own: one
 *  that fails never hides the others. */
export function LightCopySection({
  reading,
  publishing,
  writing,
  setWriting,
}: {
  reading: boolean;
  publishing: boolean;
  writing: LightStoreKey[];
  setWriting: Dispatch<SetStateAction<LightStoreKey[]>>;
}) {
  const { draft, ready, current, patch, patchContent, setKeywords } = useLightProduct();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      // Another lamp: an answer that is still on its way belongs to the old one.
      alive.current = false;
      setWriting([]);
    };
  }, [setWriting]);

  const [searching, setSearching] = useState(false);
  /** "Keywords + texts" is running: first one, then the other. */
  const [both, setBoth] = useState(false);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Partial<Record<LightStoreKey, string>>>({});
  const stores = draft.selectedStores;
  const busy = both || searching || writing.length > 0;

  // ── keywords ───────────────────────────────────────────────────────────────
  /** Real Google searches per store. The seeds come from what the lamp IS, never
   *  from its name: "AMBIENTIFY Bottle" is a brand and nobody searches for it. */
  const findKeywords = async () => {
    const d = current();
    const wanted = d.selectedStores;
    if (!wanted.length) return;
    setSearching(true);
    setNote("");
    try {
      const r = await api.researchKeywords({
        stores: wanted,
        product_name: d.productName,
        competitor_title: d.competitorTitle,
        // The type keeps a "Stekkerlamp" from being looked up as a "hanglamp".
        category: mainType(d),
        description: d.sourceText,
        seed_terms: d.brief?.search_terms ?? undefined,
        // No "oplaadbare lamp" for a lamp that plugs in, however popular.
        power: d.brief?.power || undefined,
      });
      if (!alive.current) return;
      if (!r.configured) {
        setNote(r.message || "The keyword search is not switched on yet.");
        return;
      }
      const none: LightStoreKey[] = [];
      for (const s of wanted) {
        const found: LightKeyword[] = (r.results?.[s]?.keywords ?? [])
          .filter((k) => k.keyword)
          .map((k) => ({
            keyword: k.keyword,
            volume: k.volume ?? null,
            recommended: !!k.recommended,
            selected: !!k.recommended,
          }));
        if (found.length) setKeywords(s, keepTicks(current().keywords[s], found));
        else none.push(s);
      }
      if (none.length) {
        const kept = none.some((s) => (current().keywords[s] ?? []).length > 0);
        setNote(
          `No keywords for ${plain(none)}: too few people search for this kind of lamp, or the search gave no answer.` +
            (kept ? " The list from before stayed." : "") +
            " You can still write the text."
        );
      }
    } catch (e) {
      if (alive.current) setNote(`The keyword search did not work (${cleanApiError(e)}). You can still write the texts.`);
    } finally {
      if (alive.current) setSearching(false);
    }
  };

  // ── texts ──────────────────────────────────────────────────────────────────
  const seq = useRef<Partial<Record<LightStoreKey, number>>>({});
  const write = async (store: LightStoreKey) => {
    const d = current();
    const mine = (seq.current[store] ?? 0) + 1;
    seq.current[store] = mine;
    const late = () => !alive.current || seq.current[store] !== mine;
    const name = nameFor(d, store);
    // The text gets this name in it: from now on no idea may replace it.
    patch((x) => (x.nameSource === "auto" ? { nameSource: "typed" } : {}));
    setWriting((w) => (w.includes(store) ? w : [...w, store]));
    setErrors((x) => ({ ...x, [store]: "" }));
    try {
      const r = await lightingApi.generate({
        store,
        product_name: name,
        product_title: d.competitorTitle,
        product_type: mainType(d),
        product_types: d.productTypes,
        brief: d.brief ?? undefined,
        source_text: d.sourceText,
        keywords: (d.keywords[store] ?? []).filter((k) => k.selected).map((k) => k.keyword),
      });
      if (late()) return;
      if (r.error) throw new Error(r.error);
      if (!r.description?.trim()) throw new Error("Claude gave no text back. Press Write again.");
      patchContent(store, {
        description: r.description,
        metaDescription: r.meta_description ?? "",
        mTitleSpecs: r.m_title_specs ?? "",
        unverifiedClaims: r.unverified_claims ?? [],
        conflictingClaims: r.conflicting_claims ?? [],
        claimWhere: r.claim_where ?? {},
        sourceNameHits: r.source_name_hits ?? [],
        sourceSpecs: r.source_specs ?? [],
        languageMismatch: !!r.language_mismatch,
        typeMismatch: r.type_mismatch ?? [],
        claimMismatch: r.claim_mismatch ?? [],
        typeDropped: r.type_dropped ?? [],
        languagePass: r.language_pass,
        edited: false,
        writtenName: name,
        writtenType: typeFor(d, store),
        oldName: "",
      });
    } catch (e) {
      const said = cleanApiError(e).replace("Press Generate again", "Press Write again");
      const next = /again/i.test(said) ? said : `${said.replace(/[.\s]+$/, "")}. Press Write again.`;
      if (!late()) setErrors((x) => ({ ...x, [store]: next }));
    } finally {
      if (!late()) setWriting((w) => w.filter((s) => s !== store));
    }
  };

  /** Never over a text somebody changed by hand without asking. */
  const mayWrite = (wanted: LightStoreKey[]): LightStoreKey[] => {
    const content = current().content;
    const own = wanted.filter((s) => content[s]?.edited && copyText(content[s]).trim());
    if (!own.length) return wanted;
    const rest = wanted.filter((s) => !own.includes(s));
    if (confirm(`You changed the text for ${plain(own)} yourself. Write a new text over it?` +
        (rest.length ? `\n\nCancel = keep it and only write ${plain(rest)}.` : "")))
      return wanted;
    return rest;
  };
  const writeAll = (wanted: LightStoreKey[]) => Promise.all(wanted.map(write));

  const startWriting = () => {
    const wanted = mayWrite(current().selectedStores);
    if (wanted.length) void writeAll(wanted);
  };
  const startBoth = async () => {
    const wanted = mayWrite(current().selectedStores);
    if (!wanted.length) return;
    setBoth(true);
    // These texts are replaced from now on: their cards are closed and publishing waits.
    setWriting(wanted);
    try {
      await findKeywords(); // its failure never stops the texts
      if (!alive.current) return;
      const go = wanted.filter((s) => current().selectedStores.includes(s));
      setWriting(go);
      await writeAll(go);
    } finally {
      if (alive.current) setBoth(false);
    }
  };

  // ── the spec check follows the text ────────────────────────────────────────
  // No Claude call, no cost. An answer that does not come leaves the box as it was.
  const claimSeq = useRef(0);
  const written = stores.filter((s) => copyText(draft.content[s]).trim());
  const claims = written.length ? claimKey(draft, written) : "";
  useEffect(() => {
    const mine = ++claimSeq.current;
    if (!ready || !claims) return;
    const t = setTimeout(async () => {
      try {
        const r = await lightingApi.claimCheck(claimBody(current(), written));
        if (!alive.current || mine !== claimSeq.current || r.error || !r.report) return;
        for (const s of written)
          patchContent(s, {
            unverifiedClaims: r.report[s]?.unverified ?? [],
            conflictingClaims: r.report[s]?.conflicting ?? [],
            claimWhere: r.report[s]?.where ?? {},
            sourceNameHits: r.report[s]?.names ?? [],
          });
      } catch {
        /* could not check: what the last check found stays */
      }
    }, 900);
    return () => clearTimeout(t);
    // `claims` holds everything the check looks at; the rest is read when it fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, claims]);

  const why = publishing
    ? "One moment: the lamp is being published."
    : reading
      ? "One moment: the page is still being read."
      : stores.length === 0
        ? "Pick at least one store first (step 1)."
        : !draft.sourceText.trim()
          ? "There is no description yet. Paste it in step 1."
          : "";
  const whyNoText = why || (!draft.productName.trim() ? "Give the lamp a name first (step 1). The name goes into the text." : "");
  const state = searching
    ? "Finding out what people search for…"
    : writing.length
      ? `Writing the text for ${plain(writing)}…`
      : "";

  return (
    <Section
      step={2}
      done={stores.length > 0 && stores.every((s) => (draft.content[s]?.description ?? "").trim())}
      title="Write the texts"
      hint="Every store gets its own text in its own language. With keywords first, the text is built around what people really search for."
    >
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void startBoth()} disabled={busy || !!whyNoText} className={BTN_MAIN}>
          {both ? (searching ? "Finding keywords…" : "Writing…") : "Keywords + texts"}
        </button>
        <button type="button" onClick={() => void findKeywords()} disabled={busy || !!why} className={BTN}>
          Only keywords
        </button>
        <button type="button" onClick={startWriting} disabled={busy || !!whyNoText} className={BTN}>
          Only texts
        </button>
      </div>
      <div aria-live="polite">
        {!busy && whyNoText && <p className="text-[11.5px] text-warning mt-2">{whyNoText}</p>}
        {state && <p className="text-[11.5px] text-text-dim mt-2">{state}</p>}
        {note && !searching && <p className="text-[11.5px] text-text-dim mt-2">{note}</p>}
      </div>

      <div className="mt-4 space-y-4">
        <LightKeywords />
        <ClaimsBox />
        {stores.map((s) => (
          <LightCopyCard
            key={s}
            store={s}
            busy={writing.includes(s)}
            locked={both || searching || !!whyNoText}
            error={errors[s] ?? ""}
            onWrite={() => {
              if (mayWrite([s]).length) void write(s);
            }}
          />
        ))}
      </div>
    </Section>
  );
}
