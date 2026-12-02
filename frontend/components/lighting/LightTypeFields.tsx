"use client";

import { useEffect, useRef, useState } from "react";
import { lightingApi } from "@/lib/api";
import { LIGHT_STORES, briefTypes, fillTypes, type LightStoreKey } from "@/lib/lightDraft";
import { useLightProduct } from "@/lib/lightProduct";
import { INPUT, LINK, storeFlag, storeLabel } from "./lightUi";

const PLACEHOLDER: Record<LightStoreKey, string> = { nl: "Dutch word", de: "German word", com: "English word" };

/** The product type per store. Filled in from the page; a typed word stays, and the
 *  Dutch word brings the other two along. */
export function LightTypeFields({ reading, onReread }: { reading: boolean; onReread: () => void }) {
  const { draft, current, patch } = useLightProduct();
  const [note, setNote] = useState("");
  /** What kind of lamp the typed word means. */
  const [family, setFamily] = useState("");
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      seq.current++;
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const lookUp = (value: string) => {
    if (timer.current) clearTimeout(timer.current);
    const mine = ++seq.current;
    const word = value.trim();
    setNote("");
    setFamily("");
    if (word.length < 3) return;
    timer.current = setTimeout(async () => {
      try {
        const r = await lightingApi.typeWords(word, "nl");
        if (mine !== seq.current) return;
        if (r.known && r.types) {
          patch((d) => ({ productTypes: fillTypes(d, r.types) }));
          setFamily(r.family ?? "");
        } else {
          setNote("We do not know this word. Check the German and the English word yourself.");
        }
      } catch {
        if (mine === seq.current)
          setNote("Could not look up the German and the English word. Check them yourself, or type the Dutch word again.");
      }
    }, 500);
  };

  const type = (s: LightStoreKey, value: string) => {
    patch((d) => {
      const typesTyped = { ...d.typesTyped };
      if (value.trim()) typesTyped[s] = true;
      else delete typesTyped[s];
      return { productTypes: { ...d.productTypes, [s]: value }, typesTyped };
    });
    if (s === "nl") lookUp(value);
  };

  /** An emptied field gets the word back that belongs there. */
  const leave = (s: LightStoreKey) => {
    const d = current();
    if (d.productTypes[s].trim()) return;
    if (s !== "nl" && d.typesTyped.nl) lookUp(d.productTypes.nl);
    else patch((x) => ({ productTypes: fillTypes(x, briefTypes(x.brief)) }));
  };

  const otherKind = !!family && !!draft.brief?.family && draft.brief.family !== "other" && family !== draft.brief.family;

  return (
    <fieldset id="light-types" className="min-w-0">
      <legend className="text-[11px] text-text-dim">Product type per store (as it stands in Shopify)</legend>
      <div className="mt-1 grid gap-2 sm:grid-cols-3">
        {LIGHT_STORES.map((s) => (
          <label key={s} className="flex items-center gap-2 min-w-0">
            <span aria-hidden="true" className="shrink-0 text-[13px]">
              {storeFlag(s)}
            </span>
            <input
              aria-label={`Product type for ${storeLabel(s)}`}
              value={draft.productTypes[s]}
              onChange={(e) => type(s, e.target.value)}
              onBlur={() => leave(s)}
              placeholder={PLACEHOLDER[s]}
              autoComplete="off"
              className={`${INPUT} placeholder:italic placeholder:text-text-faint`}
            />
          </label>
        ))}
      </div>
      <div aria-live="polite">
        {note && <p className="text-[11.5px] text-warning mt-1.5">{note}</p>}
        {otherKind && (
          <p className="text-[11.5px] text-warning mt-1.5">
            This is another kind of lamp than we read on the page. Let it be read again, so the keywords, names and texts
            follow your word.{" "}
            <button type="button" disabled={reading} onClick={onReread} className={LINK}>
              {reading ? "Reading…" : "Re-read"}
            </button>
          </p>
        )}
      </div>
    </fieldset>
  );
}
