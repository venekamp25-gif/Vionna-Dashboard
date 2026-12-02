"use client";

import { useState } from "react";
import type { LightDraft, LightStoreKey } from "@/lib/lightDraft";
import { useLightProduct } from "@/lib/lightProduct";
import { BTN_SMALL, storeFlag, storeLabel } from "./lightUi";

/** The photo of one colour: the first linked photo that really goes up. */
function photoOf(d: LightDraft, value: string): { url: string; skipped: boolean } | null {
  const linked = d.imagesByValue[value] ?? [];
  const up = linked.find((u) => d.images.some((i) => i.url === u && i.selected));
  if (up) return { url: up, skipped: false };
  const skipped = linked.find((u) => d.images.some((i) => i.url === u));
  return skipped ? { url: skipped, skipped: true } : null;
}

/** One colour: its photo, and a click to link another one. */
function ValuePhoto({ value, open, onToggle }: { value: string; open: boolean; onToggle: () => void }) {
  const { draft, patch } = useLightProduct();
  const photo = photoOf(draft, value);
  const photos = draft.images.filter((i) => i.selected);
  const link = (url: string) =>
    patch((d) => {
      const now = photoOf(d, value);
      const linked = d.imagesByValue[value] ?? [];
      const on = !!now && !now.skipped && now.url === url;
      return {
        imagesByValue: { ...d.imagesByValue, [value]: on ? [] : [url, ...linked.filter((u) => u !== url)] },
        photoLinksTyped: true,
      };
    });
  return (
    <li className="rounded-lg border border-border bg-bg-elev p-2">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="w-10 h-10 shrink-0 rounded-md overflow-hidden border border-border bg-bg-elev-2 grid place-items-center">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo.url} alt={`Photo of ${value}`} className={`w-full h-full object-cover ${photo.skipped ? "opacity-40" : ""}`} />
          ) : (
            <span aria-hidden="true" className="text-text-faint text-[11px]">
              –
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1 basis-24">
          <span className="block text-[12px] text-text break-words">{value}</span>
          <span className="block text-[10.5px] text-text-faint">
            {!photo ? "shows the main photo" : photo.skipped ? "its photo is skipped, so it shows the main photo" : "own photo"}
          </span>
        </span>
        <button type="button" aria-expanded={open} disabled={photos.length === 0} onClick={onToggle} className={BTN_SMALL}>
          {open ? "Done" : photo ? "Other photo" : "Pick a photo"}
        </button>
      </div>
      {open && (
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={`Photo for ${value}`}>
          {photos.map((p, n) => {
            const on = !!photo && !photo.skipped && photo.url === p.url;
            return (
              <button
                key={p.url}
                type="button"
                aria-pressed={on}
                aria-label={`Photo ${n + 1}${on ? ", linked: click to take it off" : ""}`}
                onClick={() => link(p.url)}
                className={`w-12 h-12 rounded-md overflow-hidden border-2 transition ${on ? "border-accent" : "border-border hover:border-border-hover"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt="" className="w-full h-full object-cover" />
              </button>
            );
          })}
        </div>
      )}
    </li>
  );
}

/** The option in each store's own words. */
function OptionWords({ store }: { store: LightStoreKey }) {
  const { draft, patch } = useLightProduct();
  const words = draft.optionI18n?.[store];
  const change = (part: { name?: string; value?: [string, string] }) =>
    patch((d) => {
      const all = d.optionI18n ?? {};
      const mine = all[store] ?? { name: "", values: {} };
      const next = {
        name: part.name ?? mine.name,
        values: part.value ? { ...mine.values, [part.value[0]]: part.value[1] } : mine.values,
      };
      return { optionI18n: { ...all, [store]: next } };
    });
  const cell =
    "w-28 max-w-full px-2 h-7 rounded-lg bg-bg-elev border border-border text-[11.5px] focus:outline-none focus:border-accent";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-28 shrink-0 text-[11px] text-text-dim">
        {storeFlag(store)} {storeLabel(store)}
      </span>
      <input
        value={words?.name ?? ""}
        placeholder={draft.optionName}
        onChange={(e) => change({ name: e.target.value })}
        aria-label={`Option name for ${storeLabel(store)}`}
        className={`${cell} font-medium`}
      />
      {draft.optionValues.map((v) => (
        <input
          key={v}
          value={words?.values?.[v] ?? ""}
          placeholder={v}
          onChange={(e) => change({ value: [v, e.target.value] })}
          aria-label={`${v} for ${storeLabel(store)}`}
          className={cell}
        />
      ))}
    </div>
  );
}

export function LightVariants({ translating }: { translating: boolean }) {
  const { draft, patch } = useLightProduct();
  const [open, setOpen] = useState<string | null>(null);
  const values = draft.optionValues;
  const out = draft.variantsOut;

  return (
    <div id="light-variants">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-text-dim">
          Variants{values.length > 0 ? `: option "${draft.optionName}"` : ""}
        </span>
        {values.length > 0 && (
          <button
            type="button"
            onClick={() =>
              patch((d) => ({ variantsOut: { name: d.optionName, values: d.optionValues }, optionName: "", optionValues: [] }))
            }
            className="text-[11px] text-text-dim hover:text-text hover:underline"
          >
            Take these variants out
          </button>
        )}
      </div>

      {/* Put back as variants: "was not imported" is not true any more. */}
      {draft.optionNote && !(draft.optionName && draft.optionNote.startsWith(`"${draft.optionName}" (`)) && (
        <p className="text-[11.5px] text-warning mt-1.5">{draft.optionNote}</p>
      )}

      {values.length === 0 ? (
        <p className="text-[12px] text-text-dim mt-1.5">
          {out ? (
            <>
              Not used as variants: {out.values.join(", ")}. It is published as one lamp.{" "}
              <button
                type="button"
                onClick={() =>
                  patch((d) =>
                    d.variantsOut ? { optionName: d.variantsOut.name, optionValues: d.variantsOut.values, variantsOut: null } : {}
                  )
                }
                className="text-accent hover:underline"
              >
                Use them as variants (all get the same price)
              </button>
            </>
          ) : (
            "No variants: it is published as one lamp."
          )}
        </p>
      ) : (
        <>
          <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
            {values.map((v) => (
              <ValuePhoto key={v} value={v} open={open === v} onToggle={() => setOpen(open === v ? null : v)} />
            ))}
          </ul>
          {draft.selectedStores.length > 0 && (
            <div className="mt-2.5 rounded-xl border border-border bg-bg-elev-2 p-3 space-y-2">
              <p aria-live="polite" className="text-[11px] text-text-dim">
                {translating
                  ? "Translating the words for each store…"
                  : draft.optionI18n
                    ? "What customers see in each store. Change a word if you use another one." +
                      (draft.selectedStores.some((s) => values.some((v) => !draft.optionI18n?.[s]?.values?.[v]?.trim()))
                        ? " An empty box is not translated yet: type the word, or the server tries again when you publish."
                        : "")
                    : "Not translated yet. The server translates them when you publish."}
              </p>
              {draft.selectedStores.map((s) => (
                <OptionWords key={s} store={s} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
