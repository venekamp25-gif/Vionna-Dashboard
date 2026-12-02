"use client";

import { LIGHT_STORES, type LightStoreKey } from "@/lib/lightDraft";
import { useLightProduct } from "@/lib/lightProduct";
import { storeFlag, storeLabel } from "./lightUi";

/** Which stores this lamp goes to. Remembered for the next lamp. */
export function LightStorePicker({ connected }: { connected: LightStoreKey[] | null }) {
  const { draft, toggleStore } = useLightProduct();
  return (
    <fieldset id="light-stores" className="min-w-0">
      <legend className="text-[11px] text-text-dim">Stores this lamp goes to</legend>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {LIGHT_STORES.map((s) => {
          const on = draft.selectedStores.includes(s);
          const off = !!connected && !connected.includes(s);
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => toggleStore(s)}
              className={`px-3 min-h-8 py-1 rounded-[10px] border text-[12px] transition ${
                on ? "border-accent bg-accent/10 text-accent" : "border-border text-text-dim hover:border-border-hover"
              }`}
            >
              {on ? "✓ " : ""}
              {storeFlag(s)} {storeLabel(s)}
              {off && <span className="text-text-faint"> (not connected)</span>}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
