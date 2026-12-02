"use client";

import { useEffect, useRef, useState } from "react";
import { isMissingRoute, lightingApi } from "@/lib/api";
import {
  LIGHT_STORES,
  briefTypes,
  copyText,
  fillTypes,
  ideasKey,
  listAnd,
  nameFor,
  namesFor,
  prefixMap,
  type LightNameIdeas,
  type LightStoreKey,
} from "@/lib/lightDraft";
import { mayFillName, nameInText, nameStatusLine, splitName, storeName, withPrefix, type NameStoreStatus } from "@/lib/lightNames";
import { useLightProduct } from "@/lib/lightProduct";
import { BTN_SMALL, FIELD, INPUT, LINK, cleanApiError, storeFlag, storeLabel } from "./lightUi";

const TONE = {
  ok: "text-green-600 dark:text-green-400",
  warn: "text-warning",
  bad: "text-danger",
  dim: "text-text-faint",
};

/** A name that is different in one store. Empty = the shared name. */
function StoreNameInput({ store }: { store: LightStoreKey }) {
  const { draft, patch } = useLightProduct();
  const [text, setText] = useState<string | null>(null);
  // What this store gets by itself (Germany says LUMIFY where the others say LUNIFY).
  const own = storeName(draft.productName, store, null, prefixMap(draft));
  const shown = draft.productNames[store] || (own !== draft.productName.trim() ? own : "");
  const save = (value: string) => {
    setText(value);
    patch((d) => {
      const productNames = { ...d.productNames };
      const typed = value.trim();
      if (typed && typed !== own) productNames[store] = value;
      else delete productNames[store];
      return { productNames, ...(typed && typed !== own ? { nameSource: "typed" as const } : {}) };
    });
  };
  return (
    <label className="block">
      <span className="text-[11px] text-text-dim">
        {storeFlag(store)} {storeLabel(store)}
      </span>
      <input
        value={text ?? shown}
        placeholder="same name"
        onChange={(e) => save(e.target.value)}
        onBlur={() => setText(null)}
        className={`mt-1 ${INPUT}`}
      />
    </label>
  );
}

/** The lamp's name: ideas, the prefix, and whether it is free in every store. */
export function LightNameField({ reading }: { reading: boolean }) {
  const { draft, ready, current, patch } = useLightProduct();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // ── ideas ──────────────────────────────────────────────────────────────────
  const [thinking, setThinking] = useState(false);
  const [ideaError, setIdeaError] = useState("");
  const [ideaNote, setIdeaNote] = useState("");
  const ideaSeq = useRef(0);
  /** Every word that was shown, so "More ideas" brings new ones. */
  const seen = useRef<string[]>([]);
  const ideas = draft.nameIdeas;

  const loadIdeas = async (opts: { more?: boolean; prefix?: string } = {}) => {
    const d = current();
    if (!d.brief) return;
    const mine = ++ideaSeq.current;
    const late = () => !alive.current || mine !== ideaSeq.current;
    const key = ideasKey(d);
    const prefix = opts.prefix ?? d.namePrefix;
    setThinking(true);
    setIdeaError("");
    setIdeaNote("");
    try {
      const r = await lightingApi.names({
        product_title: d.competitorTitle,
        source_text: d.sourceText,
        // The types as they stand in the fields: those are what it is sold as.
        brief: { ...d.brief, product_types: fillTypes({ productTypes: briefTypes(d.brief), typesTyped: {} }, d.productTypes) },
        product_types: d.productTypes,
        hints: d.hints ?? undefined,
        ...(typeof prefix === "string" ? { prefix } : {}),
        ...(opts.more ? { exclude: [...new Set([...seen.current, ...(d.nameIdeas?.names ?? []).map((n) => n.word)])].slice(-60) } : {}),
      });
      if (late()) return;
      if (r.error) throw new Error(r.error);
      const names = r.names ?? [];
      if (opts.more && names.length === 0) {
        setIdeaNote("No new ideas this time. Try again, or type a name yourself.");
        return;
      }
      seen.current = [...seen.current, ...names.map((n) => n.word)];
      const found: LightNameIdeas = {
        key,
        prefix: r.prefix ?? null,
        why: r.prefix_why ?? "",
        rulePrefix: r.rule_prefix ?? null,
        prefixes: r.prefixes ?? [],
        perStore: r.prefix_per_store ?? {},
        names,
        unreadable: Object.keys(r.unreadable ?? {}),
      };
      patch((x) => {
        const first = names[0]?.name;
        // Never over a typed name, never under a finished text, and never after the lamp went to a store.
        const free = opts.more ? !x.productName.trim() : mayFillName(x);
        const inText = !!x.productName.trim() && LIGHT_STORES.some((s) => copyText(x.content[s]).trim());
        const fill = !!first && free && !inText && Object.keys(x.published).length === 0;
        return {
          nameIdeas: found,
          namePageIdea: r.page_name ?? null,
          ...(fill ? { productName: first, nameSource: "auto" as const } : {}),
        };
      });
    } catch (e) {
      if (late()) return;
      // An older server has no ideas yet: the operator types a name.
      if (!isMissingRoute(e)) setIdeaError(cleanApiError(e));
    } finally {
      if (!late()) setThinking(false);
    }
  };

  // The ideas follow the reading of the page: another reading, other ideas.
  const key = ideasKey(draft);
  const haveKey = ideas?.key;
  const asked = useRef("");
  useEffect(() => {
    if (!ready || reading || !key || haveKey === key || asked.current === key) return;
    asked.current = key;
    void loadIdeas();
    // loadIdeas reads the newest draft itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, reading, key, haveKey]);

  const pickPrefix = (prefix: string) => {
    patch((d) => {
      const own = !!d.productName.trim() && d.productName.trim() !== d.competitorTitle.trim();
      return {
        namePrefix: prefix,
        ...(own ? { productName: withPrefix(d.productName, prefix, d.nameIdeas?.prefixes ?? []) } : {}),
      };
    });
    void loadIdeas({ prefix });
  };
  const pickName = (name: string) => patch({ productName: name, nameSource: "typed", productNames: {} });

  // ── is it free? ────────────────────────────────────────────────────────────
  type Check = { key: string; stores: Partial<Record<LightStoreKey, NameStoreStatus>>; error: string };
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);
  const checkSeq = useRef(0);
  const base = draft.productName.trim();
  const nameKey = JSON.stringify([base, namesFor(draft, LIGHT_STORES)]);

  const runCheck = async (fresh: boolean) => {
    const d = current();
    const name = d.productName.trim();
    if (!name) return;
    const names = namesFor(d, LIGHT_STORES);
    const mine = ++checkSeq.current;
    const late = () => !alive.current || mine !== checkSeq.current;
    setChecking(true);
    try {
      const r = await lightingApi.nameCheck({ name, names, ...(fresh ? { fresh } : {}) });
      if (late()) return;
      if (r.error) throw new Error(r.error);
      setCheck({ key: JSON.stringify([name, names]), stores: r.stores ?? {}, error: "" });
    } catch (e) {
      if (late()) return;
      setCheck(isMissingRoute(e) ? null : { key: JSON.stringify([name, names]), stores: {}, error: cleanApiError(e) });
    } finally {
      if (!late()) setChecking(false);
    }
  };

  useEffect(() => {
    checkSeq.current++; // an answer that is still on its way is about another name
    setChecking(false);
    if (!ready || !base) return;
    const t = setTimeout(() => void runCheck(false), 500);
    return () => clearTimeout(t);
    // nameKey holds every name that is checked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, nameKey]);

  const fits = check?.key === nameKey ? check : null;
  const ownIds = LIGHT_STORES.map((s) => draft.published[s]?.product_id);
  const stores = draft.selectedStores.length ? draft.selectedStores : LIGHT_STORES;
  const page = draft.namePageIdea;
  const foreign = [
    ...new Set(
      (draft.brief?.source_names ?? []).filter((n) => n.trim().length >= 3 && nameInText(n.toLowerCase(), base.toLowerCase()))
    ),
  ];
  const isTitle = !!base && base === draft.competitorTitle.trim();
  const picked = typeof draft.namePrefix === "string" ? draft.namePrefix : (ideas?.prefix ?? null);
  const prefixes = ideas ? [...new Set([...ideas.prefixes, ...(picked ? [picked] : [])])] : [];
  const anyOwn = LIGHT_STORES.some((s) => base && nameFor(draft, s) !== base);
  // A word typed next to the prefix box does not get that prefix by itself.
  const full =
    base && picked && !isTitle && splitName(base).prefix !== picked && !picked.startsWith(base.toUpperCase())
      ? withPrefix(base, picked, prefixes)
      : base;

  return (
    <div id="light-name" className="rounded-xl border border-border bg-bg-elev-2 p-3.5">
      <label htmlFor="light-name-input" className="text-[11px] text-text-dim">
        Product name (the same in every store)
      </label>
      <div className="mt-1 flex flex-wrap gap-2">
        {ideas && (
          <select
            aria-label="Prefix"
            value={picked ?? "?"}
            onChange={(e) => pickPrefix(e.target.value)}
            className={`h-9 px-2 max-w-full bg-bg-elev ${FIELD}`}
          >
            {picked === null && (
              <option value="?" disabled>
                Pick a prefix…
              </option>
            )}
            {prefixes.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
            <option value="">No prefix</option>
          </select>
        )}
        <input
          id="light-name-input"
          value={draft.productName}
          onChange={(e) => patch({ productName: e.target.value, nameSource: e.target.value.trim() ? "typed" : "" })}
          placeholder={ideas?.names.length ? "Pick an idea or type a name" : "Type a name"}
          autoComplete="off"
          className={`flex-1 basis-48 px-3 h-9 bg-bg-elev ${FIELD}`}
        />
      </div>

      {ideas && (
        <p className="text-[11px] text-text-dim mt-1.5">
          {picked === null
            ? `${ideas.why ? `${ideas.why[0].toUpperCase()}${ideas.why.slice(1)}` : "The prefix is not clear"}, so pick a prefix first. Then the ideas come.`
            : ideas.rulePrefix !== null && picked !== ideas.rulePrefix
              ? `Your choice. By itself it would be ${ideas.rulePrefix || "no prefix"}: ${ideas.why}.`
              : ideas.why
                ? `${picked || "No prefix"}: ${ideas.why}.`
                : ""}
        </p>
      )}
      {full !== base && (
        <p className="text-[11.5px] text-warning mt-1.5">
          The name does not start with {picked}.{" "}
          <button type="button" onClick={() => patch({ productName: full, nameSource: "typed" })} className={LINK}>
            Make it {full}
          </button>
        </p>
      )}
      {(foreign.length > 0 || isTitle) && (
        <p className="text-[11.5px] text-warning mt-1.5">
          {foreign.length > 0
            ? `"${foreign[0]}" is a name of the other shop. Better pick another word.`
            : "This is the other shop's own title. Better pick another name."}
        </p>
      )}

      <div aria-live="polite" className="mt-2">
        {thinking && <p className="text-[11.5px] text-text-dim">Thinking of names…</p>}
        {!thinking && !ideas && reading && <p className="text-[11.5px] text-text-dim">Name ideas come when the page has been read.</p>}
        {ideaError && !thinking && (
          <p className="text-[11.5px] text-text-dim">
            No name ideas right now ({ideaError}).{" "}
            <button type="button" onClick={() => void loadIdeas()} className={LINK}>
              Try again
            </button>
          </p>
        )}
        {ideaNote && !thinking && <p className="text-[11.5px] text-text-dim">{ideaNote}</p>}
      </div>

      {ideas && (ideas.names.length > 0 || page) && (
        <div className={`mt-2 flex flex-wrap gap-1.5 ${thinking ? "opacity-50" : ""}`}>
          {ideas.names.map((n) => (
            <button
              key={n.name}
              type="button"
              aria-pressed={base === n.name}
              onClick={() => pickName(n.name)}
              className={`text-left px-2.5 py-1.5 rounded-lg border transition ${
                base === n.name ? "border-accent bg-accent/10" : "border-border bg-bg-elev hover:border-border-hover"
              }`}
            >
              <span className={`block text-[12px] font-medium ${base === n.name ? "text-accent" : "text-text"}`}>{n.name}</span>
              {(n.why || n.status === "unknown") && (
                <span className="block text-[10.5px] text-text-dim">
                  {[n.why, n.status === "unknown" ? "not checked in every store" : ""].filter(Boolean).join(" · ")}
                </span>
              )}
            </button>
          ))}
          {page && (
            <button
              type="button"
              aria-pressed={base === page.name}
              onClick={() => pickName(page.name)}
              className={`text-left px-2.5 py-1.5 rounded-lg border border-dashed transition ${
                base === page.name ? "border-warning bg-warning/10" : "border-warning/40 bg-bg-elev hover:border-warning"
              }`}
            >
              <span className="block text-[12px] font-medium text-text">{page.name}</span>
              <span className="block text-[10.5px] text-warning">
                {[
                  page.warning,
                  page.status === "taken"
                    ? `already used${page.taken[0]?.title ? ` by "${page.taken[0].title}"` : ""}`
                    : page.status === "close"
                      ? `close to "${page.close[0]?.title ?? "another lamp"}"`
                      : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          )}
        </div>
      )}
      {ideas && picked !== null && (
        <button type="button" disabled={thinking} onClick={() => void loadIdeas({ more: true })} className={`mt-2 ${BTN_SMALL}`}>
          {ideas.names.length > 0 ? "More ideas" : "Give ideas"}
        </button>
      )}
      {ideas && ideas.unreadable.length > 0 && (
        <p className="text-[11px] text-text-dim mt-1.5">
          Could not read {listAnd(ideas.unreadable.map(storeLabel))}, so it is not certain that these names are free.
        </p>
      )}

      {base && (
        <div className="mt-3 border-t border-border pt-2.5">
          <div aria-live="polite">
            {fits && !fits.error ? (
              <ul className="space-y-0.5">
                {stores.map((s) => {
                  const line = nameStatusLine(s, fits.stores[s], storeLabel, ownIds);
                  const name = nameFor(draft, s);
                  return (
                    <li key={s} className="text-[11.5px] text-text-dim">
                      {storeFlag(s)} {storeLabel(s)}
                      {name !== base && <strong className="text-text"> {name}</strong>}:{" "}
                      <span className={TONE[line.tone]}>{line.text}</span>
                    </li>
                  );
                })}
              </ul>
            ) : fits ? (
              <p className="text-[11.5px] text-text-dim">Could not check if the name is free ({fits.error}).</p>
            ) : (
              checking && <p className="text-[11.5px] text-text-dim">Checking if the name is free…</p>
            )}
          </div>
          {fits && (
            <button type="button" disabled={checking} onClick={() => void runCheck(true)} className={`mt-1 text-[11px] ${LINK}`}>
              {checking ? "Checking…" : "Check again"}
            </button>
          )}
          <details className="mt-1.5">
            <summary className="text-[11px] text-text-dim cursor-pointer hover:text-text">
              {anyOwn ? "Not the same name in every store" : "Another name in one store?"}
            </summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {LIGHT_STORES.map((s) => (
                <StoreNameInput key={s} store={s} />
              ))}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
