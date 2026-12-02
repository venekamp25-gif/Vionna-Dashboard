"use client";

import { LIGHT_STORES } from "@/lib/lightDraft";
import { useLightProduct } from "@/lib/lightProduct";

const POWER: Record<string, string> = {
  socket: "plugs into a socket",
  rechargeable: "rechargeable",
  cordless: "no cable (battery or rechargeable, not clear which)",
  mains: "wired",
  battery: "batteries",
  solar: "solar",
  unknown: "not clear",
};

/** Only for these does our text need the page's own proof. */
const NEEDS_PROOF = ["rechargeable", "battery", "cordless", "solar"];

/** What we think this lamp is, read from the other shop's page. */
export function LightBriefPanel({ reading, error }: { reading: boolean; error: string }) {
  const { draft } = useLightProduct();
  const b = draft.brief;
  if (!reading && !error && !b) return null;
  return (
    <div aria-live="polite" className="rounded-xl border border-border bg-bg-elev-2 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-[11px] font-semibold text-text-dim uppercase tracking-wide">What this lamp is</span>
        <span className="text-[10.5px] text-text-faint">read from their page</span>
      </div>
      {reading && <p className="text-[12px] text-text-dim mt-2">Reading their page…</p>}
      {error && !reading && (
        <p className="text-[12px] text-danger mt-2">
          Could not read what it is ({error}). Press Re-read, or fill in the product type and the name yourself.
        </p>
      )}
      {b && !reading && (
        <div className="mt-2 space-y-1.5 text-[12px] text-text break-words">
          {b.checked === false && b.note && <p className="text-warning">{b.note}</p>}
          {b.what && <p>{b.what}</p>}
          {(b.power || b.placement) && (
            <p className="text-text-dim">
              {b.power && (
                <>
                  <strong className="text-text">Power:</strong> {POWER[b.power] ?? b.power}
                  {b.power_proven === "" && NEEDS_PROOF.includes(b.power) && " (their page does not say it clearly)"}
                </>
              )}
              {b.power && b.placement && " · "}
              {b.placement && (
                <>
                  <strong className="text-text">Place:</strong> {b.placement}
                </>
              )}
            </p>
          )}
          {b.features.length > 0 && (
            <p className="text-text-dim">
              <strong className="text-text">Features:</strong> {b.features.join(" · ")}
            </p>
          )}
          {(b.source_names?.length ?? 0) > 0 && (
            <p className="text-text-dim">
              <strong className="text-text">Their own names, never in our text:</strong> {b.source_names!.join(", ")}
            </p>
          )}
          {Object.keys(b.search_terms ?? {}).length > 0 && (
            <p className="text-text-faint text-[11px]">
              Words to search with:{" "}
              {LIGHT_STORES.filter((s) => (b.search_terms[s]?.length ?? 0) > 0)
                .map((s) => `${s.toUpperCase()}: ${b.search_terms[s]!.join(", ")}`)
                .join(" · ")}
            </p>
          )}
          {(b.terms_dropped?.length ?? 0) > 0 && (
            <p className="text-text-faint text-[11px]">Left out, another kind of lamp: {b.terms_dropped!.join(", ")}</p>
          )}
        </div>
      )}
    </div>
  );
}
