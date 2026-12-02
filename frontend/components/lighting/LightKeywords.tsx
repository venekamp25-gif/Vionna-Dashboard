"use client";

import { useLightProduct } from "@/lib/lightProduct";
import { storeFlag, storeLabel } from "./lightUi";

/** The keywords per store. The ticked ones go into the text. */
export function LightKeywords() {
  const { draft, toggleKeyword } = useLightProduct();
  const stores = draft.selectedStores.filter((s) => (draft.keywords[s] ?? []).length > 0);
  if (stores.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-bg-elev-2 p-4">
      <p className="text-[11.5px] text-text-dim leading-relaxed">
        What people search for, with the searches per month. Ticked words go into the text. ★ = our advice. Colours are
        fine here: &ldquo;zwarte hanglamp&rdquo; is something people really search for.
      </p>
      <div className="mt-3 space-y-3">
        {stores.map((s) => {
          const kws = draft.keywords[s] ?? [];
          return (
            <div key={s} role="group" aria-label={`Keywords for ${storeLabel(s)}`}>
              <div className="text-[11px] text-text-faint mb-1.5">
                {storeFlag(s)} {storeLabel(s)} · {kws.filter((k) => k.selected).length} of {kws.length} ticked
              </div>
              <div className="flex flex-wrap gap-1.5">
                {kws.map((k) => (
                  <button
                    key={k.keyword}
                    type="button"
                    aria-pressed={k.selected}
                    onClick={() => toggleKeyword(s, k.keyword)}
                    title={k.volume != null ? `${k.volume.toLocaleString("en-US")} searches a month` : "Searches a month: not known"}
                    className={`px-2 py-1 rounded-lg border text-[11.5px] text-left transition ${
                      k.selected ? "border-accent bg-accent/10 text-accent" : "border-border text-text-dim hover:border-border-hover"
                    }`}
                  >
                    {k.recommended && <span className="mr-1">★</span>}
                    {k.keyword}
                    {k.volume != null && (
                      <span className="ml-1.5 text-text-faint tabular-nums">{k.volume.toLocaleString("en-US")}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
