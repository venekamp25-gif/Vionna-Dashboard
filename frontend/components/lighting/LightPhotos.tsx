"use client";

import { MAX_PHOTOS } from "@/lib/lightImport";
import { useLightProduct } from "@/lib/lightProduct";

/** The photos that go to the stores. Click one to skip it. */
export function LightPhotos() {
  const { draft, patch } = useLightProduct();
  const chosen = draft.images.filter((i) => i.selected).length;
  if (draft.images.length === 0) return null;
  return (
    <div id="light-photos">
      <span className="text-[11px] text-text-dim">
        Photos ({chosen} of {draft.images.length} selected). Click one to skip it.
      </span>
      <div className="flex flex-wrap gap-2 mt-1.5">
        {draft.images.map((im, n) => (
          <button
            key={im.url}
            type="button"
            aria-pressed={im.selected}
            aria-label={`Photo ${n + 1}${im.selected ? "" : ", skipped"}`}
            onClick={() =>
              patch((d) => ({ images: d.images.map((i) => (i.url === im.url ? { ...i, selected: !i.selected } : i)) }))
            }
            className={`w-16 h-16 rounded-lg overflow-hidden border-2 transition ${
              im.selected ? "border-accent" : "border-border opacity-40"
            }`}
            title={im.selected ? "Selected. Click to skip it." : "Skipped. Click to use it."}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={im.url} alt="" className="w-full h-full object-cover" />
          </button>
        ))}
      </div>
      {draft.droppedPhotos > 0 && (
        <p className="text-[11.5px] text-text-dim mt-1.5">
          {draft.droppedPhotos} more {draft.droppedPhotos === 1 ? "photo was" : "photos were"} left out: {MAX_PHOTOS} is the most.
        </p>
      )}
    </div>
  );
}
