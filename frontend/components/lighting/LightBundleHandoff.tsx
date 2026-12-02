"use client";

import { useState } from "react";
import { bundleSummary, recipeText } from "@/lib/lightBundle";
import { LIGHT_STORES, isLive, listAnd, type LightDraft } from "@/lib/lightDraft";
import { BTN_MAIN, Box, storeFlag, storeLabel } from "./lightUi";

/** The last step of a bundle. Kaching has no way in for the portal, so Claude makes
 *  the deal there as a draft and a person publishes it. */
export function LightBundleHandoff({ published }: { published: LightDraft["published"] }) {
  const [copied, setCopied] = useState("");
  const [byHand, setByHand] = useState(false);

  const rows = LIGHT_STORES.flatMap((store) => {
    const b = published[store]?.bundle;
    return b?.recipe ? [{ store, recipe: b.recipe, saved: b.saved }] : [];
  });
  const failed = LIGHT_STORES.filter((s) => published[s]?.bundle && !published[s]?.bundle?.recipe);
  if (rows.length === 0) return null;

  const text = recipeText(rows.map((r) => r.recipe));
  const unsaved = rows.filter((r) => !r.saved).map((r) => storeLabel(r.store));
  // The bundle page shows the price inside the bundle. No deal yet = no price.
  const noPrice = rows.map((r) => r.store).filter((s) => s !== "com" && published[s]?.layout !== "");
  const liveNow = noPrice.some((s) => isLive(published[s]!));
  // The normal page (it went live at once): the bundle page has to be chosen by hand.
  const choosePage = rows.map((r) => r.store).filter((s) => s !== "com" && published[s]?.layout === "");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setByHand(false);
    } catch {
      setByHand(true);
    }
  };

  return (
    <Box tone="warning" className="mt-3">
      <p className="text-[13px] font-semibold">Bundle: one step left</p>
      <ul className="mt-1 text-[11.5px] text-text-dim">
        {rows.map((r) => (
          <li key={r.store}>
            {storeFlag(r.store)} {storeLabel(r.store)}: {r.recipe.title}, {bundleSummary(r.recipe.tiers)}
          </li>
        ))}
      </ul>
      <ol className="mt-2 list-decimal pl-5 space-y-0.5">
        <li>Press &ldquo;Copy for Claude&rdquo; and paste it in a chat with Claude.</li>
        <li>Claude makes the bundle in Kaching, as a draft.</li>
        <li>You look at it in Kaching and press Publish there.</li>
        {choosePage.length > 0 && (
          <li>
            For {listAnd(choosePage.map(storeLabel))}: choose the bundle page in Shopify. The card above says which one.
          </li>
        )}
      </ol>
      {noPrice.length > 0 && (
        <p className="mt-2 text-warning">
          Until you press Publish in Kaching, the product page in {listAnd(noPrice.map(storeLabel))} shows no normal price line.{" "}
          {liveNow ? "It is live already, so do this now." : "So do not put the lamp live before that."}
        </p>
      )}
      {unsaved.length > 0 && (
        <p className="mt-2 text-warning">
          For {listAnd(unsaved)} the bundle could not be saved on the product. It is in the text you copy, so paste it now.
        </p>
      )}
      {failed.length > 0 && (
        <p className="mt-2 text-danger">
          For {listAnd(failed.map(storeLabel))} the bundle is missing. Use &ldquo;Do this store again&rdquo; above.
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <button type="button" onClick={() => void copy()} className={BTN_MAIN}>
          Copy for Claude
        </button>
        <span role="status" className="text-[11.5px] text-text-dim">
          {copied === text && !byHand ? "Copied. Paste it in a chat with Claude." : ""}
        </span>
      </div>
      {byHand && (
        <label className="block mt-2">
          <span className="text-[11.5px]">Your browser did not let us copy. Select this text and copy it yourself:</span>
          <textarea
            readOnly
            value={text}
            rows={4}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full mt-1 px-3 py-2 rounded-[10px] bg-bg-elev border border-border text-[11px] font-mono break-all focus:outline-none focus:border-accent"
          />
        </label>
      )}
    </Box>
  );
}
