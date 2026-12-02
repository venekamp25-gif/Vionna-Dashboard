"use client";

import { isLive, tidyWarnings, type LightPublishResult, type LightStoreKey } from "@/lib/lightDraft";
import { BTN_SMALL, LINK, storeFlag, storeLabel } from "./lightUi";

export type Run = {
  state: "waiting" | "publishing" | "failed";
  error?: string;
  /** Published before, but not found in the store any more. */
  gone?: boolean;
};

const count = (n: number | undefined, one: string, more: string) => (n === undefined ? "" : `${n} ${n === 1 ? one : more}`);

/** One store: waiting, publishing, done or failed, and what to do next. */
export function LightResultCard({
  store,
  run,
  result,
  locked,
  onRetry,
  onAgain,
  onRemake,
}: {
  store: LightStoreKey;
  run?: Run;
  result?: LightPublishResult;
  locked: boolean;
  /** Publish this store once more after it failed. null = something is missing first. */
  onRetry: (() => void) | null;
  /** The lamp is there: do the sales channels and the bundle again. */
  onAgain: () => void;
  /** The lamp was deleted in Shopify: make it once more. */
  onRemake: () => void;
}) {
  const failed = run?.state === "failed";
  const r = result;
  const live = !!r && isLive(r);
  const archived = r?.status === "archived";
  // The Dutch and German bundle page shows no price until the bundle is on in Kaching.
  const waitForBundle = !!r?.bundle?.recipe && !!r.layout && store !== "com";
  const warnings = r
    ? tidyWarnings([
        ...(r.metafield_errors ?? []),
        ...(r.bundle?.error ? [`the bundle could not be saved on the product: ${r.bundle.error}`] : []),
        ...(r.bundle?.note ? [r.bundle.note] : []),
      ])
    : [];
  const made = r ? [count(r.variants, "variant", "variants"), count(r.images, "photo", "photos")].filter(Boolean).join(" and ") : "";
  return (
    <div
      className={`rounded-xl border p-3 ${failed ? "border-danger/40 bg-danger/10" : "border-border bg-bg-elev-2"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-[12px] font-semibold text-text min-w-0 break-words">
          {storeFlag(store)} {storeLabel(store)}
          {r?.name ? `: ${r.name}` : ""}
        </span>
        <span className="text-[11.5px] text-text-dim">
          {run?.state === "waiting"
            ? "Waiting…"
            : run?.state === "publishing"
              ? "Publishing…"
              : failed
                ? "Failed"
                : r
                  ? `✓ ${live ? "Live" : archived ? "Archived" : "Draft"}`
                  : ""}
        </span>
      </div>

      {failed && (
        <div className="mt-1.5">
          <p className="text-[11.5px] text-danger break-words">{run?.error}</p>
          {run?.gone ? (
            <button type="button" onClick={onRemake} disabled={locked} className={`mt-2 ${BTN_SMALL}`}>
              It was deleted, make it again
            </button>
          ) : (
            <button
              type="button"
              onClick={r ? onAgain : (onRetry ?? undefined)}
              disabled={locked || (!r && !onRetry)}
              className={`mt-2 ${BTN_SMALL}`}
            >
              Try again
            </button>
          )}
        </div>
      )}

      {r && (
        <div className="mt-1.5 space-y-1 text-[11.5px] text-text-dim">
          <p>
            {r.finished
              ? "The earlier try stopped halfway. That lamp is finished now, so there is only one."
              : r.reused
                ? "It was already there, so no second one was made. Its text, price and photos stayed as they were."
                : "Made."}
            {made ? ` ${made[0].toUpperCase()}${made.slice(1)}.` : ""}
          </p>
          <p>
            <strong className="text-text">Next:</strong>{" "}
            {live
              ? "look at the lamp in the store."
              : archived
                ? "it is archived in Shopify, so customers do not see it. Set it to Active there if you want to sell it."
                : waitForBundle
                  ? "open it in Shopify and look at the photos and the text. Set it to Active when the bundle is on in Kaching."
                  : "open it in Shopify, look at the photos and the text, then set it to Active."}{" "}
            {r.admin_url && (
              <a href={r.admin_url} target="_blank" rel="noopener noreferrer" className={LINK}>
                Open in Shopify ↗
              </a>
            )}
          </p>
          {r.channels && (
            <p className="text-[10.5px] text-text-faint">
              {r.channels.length > 0
                ? `On ${count(r.channels.length, "sales channel", "sales channels")}: ${r.channels.join(", ")}`
                : "On no sales channel yet."}
            </p>
          )}
          {(r.collections ?? []).length > 0 && (
            <p className="text-[10.5px] text-text-faint">Collections: {r.collections!.join(", ")}</p>
          )}
          {r.layout && <p className="text-[10.5px] text-text-faint">Product page layout: {r.layout}</p>}
          {warnings.length > 0 && (
            <ul className="space-y-0.5" aria-label="Please check">
              {warnings.map((e) => (
                <li key={e} className="text-[11px] text-warning break-words">
                  ⚠ {e}
                </li>
              ))}
            </ul>
          )}
          {!failed && (
            <button type="button" onClick={onAgain} disabled={locked} className={`text-[10.5px] text-left ${LINK}`}>
              Do this store again (only the sales channels and the bundle)
            </button>
          )}
        </div>
      )}
    </div>
  );
}
