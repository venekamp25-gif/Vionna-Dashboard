"use client";

import { claimLabel } from "@/lib/lightClaims";
import { EMPTY_CONTENT, copyText, nameFor, typeFor, type LightContent, type LightStoreKey } from "@/lib/lightDraft";
import { nameInText, nameLeftovers, replaceName } from "@/lib/lightNames";
import { useLightProduct } from "@/lib/lightProduct";
import { BTN_SMALL, LINK, storeFlag, storeLabel, storeLanguage } from "./lightUi";

const AREA =
  "w-full px-3 py-2 rounded-[10px] bg-bg-elev border border-border text-[12px] leading-relaxed focus:outline-none focus:border-accent resize-y read-only:opacity-60";
const LINE =
  "w-full px-3 h-9 rounded-[10px] bg-bg-elev border border-border text-[12px] focus:outline-none focus:border-accent read-only:opacity-60";

/** The lamp got another name after this text was written. */
function NameNotice({ store, content, name }: { store: LightStoreKey; content: LightContent; name: string }) {
  const { patchContent } = useLightProduct();
  const old = content.writtenName && content.writtenName !== name ? content.writtenName : (content.oldName ?? "");
  if (!old || !name || old === name) return null;
  const text = copyText(content);
  const says = replaceName(text, old, name) !== text;
  const left = nameLeftovers(text, old, name);
  if (!says && left.length === 0) return null;
  return (
    <div className="mb-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[11.5px] text-text">
      {says ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span>
            This text still says <strong>{old}</strong>.
          </span>
          <button
            type="button"
            onClick={() =>
              patchContent(store, {
                description: replaceName(content.description, old, name),
                metaDescription: replaceName(content.metaDescription, old, name),
                mTitleSpecs: replaceName(content.mTitleSpecs, old, name),
                writtenName: name,
                oldName: old,
              })
            }
            className={BTN_SMALL}
          >
            Change it to {name}
          </button>
        </div>
      ) : (
        <p>
          The lamp was called {old}. Is this still the old name: {left.map((w) => `"${w}"`).join(", ")}? Then change it in the
          text.{" "}
          <button type="button" onClick={() => patchContent(store, { writtenName: name, oldName: "" })} className={LINK}>
            No, it is fine
          </button>
        </p>
      )}
    </div>
  );
}

/** What went wrong or was left out while writing. */
function Flags({ store, content }: { store: LightStoreKey; content: LightContent }) {
  const { draft } = useLightProduct();
  const type = typeFor(draft, store);
  const red = [
    content.languageMismatch &&
      `This text is not in ${storeLanguage(store)}, even after a second try. Write it again before you publish.`,
    (content.typeMismatch?.length ?? 0) > 0 &&
      // "Or change the product type": done, so the line is gone.
      (content.writtenType ?? type) === type &&
      `The text names another kind of lamp (${content.typeMismatch!.join(", ")}), and the product type is "${type}". Fine if it only compares. Otherwise write it again, or change the product type.`,
    (content.claimMismatch?.length ?? 0) > 0 &&
      `The text says "${content.claimMismatch!.join(", ")}" and their page does not, even after a second try. Write it again, or take it out yourself.`,
  ].filter((x): x is string => !!x);
  const pass = content.languagePass;
  const small = [
    (content.typeDropped?.length ?? 0) > 0 &&
      `Left out, because it is about another kind of lamp: ${content.typeDropped!.join(", ")}. Wrong? Change the product type and write it again.`,
    pass &&
      (pass.applied
        ? pass.changes?.length
          ? `Language check: ${pass.changes.length} small ${pass.changes.length === 1 ? "fix" : "fixes"} (${pass.changes.slice(0, 4).join("; ")}).`
          : "Language check: nothing to fix."
        : `Language check not done (${pass.reason ?? "no reason given"}).`),
    content.sourceSpecs.length > 0 && `Their page says this too, so it is safe: ${content.sourceSpecs.map(claimLabel).join(", ")}.`,
  ].filter((x): x is string => !!x);
  return (
    <>
      {red.map((t) => (
        <p key={t} className="text-[11.5px] text-danger mb-2">
          {t}
        </p>
      ))}
      {small.map((t) => (
        <p key={t} className="text-[10.5px] text-text-faint mb-2">
          {t}
        </p>
      ))}
    </>
  );
}

/** One store's text: write it, read it, change it. */
export function LightCopyCard({
  store,
  busy,
  locked,
  error,
  onWrite,
}: {
  store: LightStoreKey;
  /** This text is being written right now. */
  busy: boolean;
  /** Writing is not possible right now. */
  locked: boolean;
  error: string;
  onWrite: () => void;
}) {
  const { draft, patchContent } = useLightProduct();
  const c = draft.content[store];
  const name = nameFor(draft, store);
  const label = storeLabel(store);
  const edit = (p: Partial<LightContent>) => {
    const next = { ...(c ?? EMPTY_CONTENT), ...p };
    const text = copyText(next);
    const old = next.writtenName ?? "";
    // Typed by hand, or the old name changed by hand in every place: it is a text with THIS name now.
    const says = old !== name && nameInText(name, text) && (!old || replaceName(text, old, name) === text);
    patchContent(store, { ...p, edited: true, ...(says ? { writtenName: name, oldName: old } : {}) });
  };

  return (
    <article id={`light-copy-${store}`} aria-label={`Text for ${label}`} className="rounded-xl border border-border bg-bg-elev-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
        <span className="text-[12px] font-semibold text-text">
          {storeFlag(store)} {label} · {storeLanguage(store)}
        </span>
        <button type="button" onClick={onWrite} disabled={busy || locked} className={`text-[11.5px] ${LINK}`}>
          {busy ? "Writing…" : c ? "Write again" : "Write"}
        </button>
      </div>
      <div aria-live="polite">
        {error && !busy && <p className="text-[11.5px] text-danger mb-2">The text did not work: {error}</p>}
      </div>
      {c ? (
        <>
          {!busy && <NameNotice store={store} content={c} name={name} />}
          {!busy && <Flags store={store} content={c} />}
          <label className="block">
            <span className="text-[11px] text-text-dim">Description</span>
            <textarea
              value={c.description}
              readOnly={busy}
              // The flags are about the text as it was written: a change by hand clears them.
              onChange={(e) =>
                edit({ description: e.target.value, languageMismatch: false, typeMismatch: [], claimMismatch: [] })
              }
              rows={8}
              className={`mt-1 ${AREA}`}
            />
          </label>
          <label className="block mt-2">
            <span className="text-[11px] text-text-dim">Meta description (the text in Google)</span>
            <input
              value={c.metaDescription}
              readOnly={busy}
              onChange={(e) => edit({ metaDescription: e.target.value, typeMismatch: [] })}
              className={`mt-1 ${LINE}`}
            />
          </label>
          <label className="block mt-2">
            <span className="text-[11px] text-text-dim">Google Shopping (stands behind the name)</span>
            <input
              value={c.mTitleSpecs}
              readOnly={busy}
              onChange={(e) => edit({ mTitleSpecs: e.target.value, typeMismatch: [] })}
              className={`mt-1 ${LINE}`}
            />
          </label>
        </>
      ) : (
        !busy && (
          <p className="text-[12px] text-text-dim">
            Not written yet.{" "}
            <button type="button" onClick={() => edit({})} className={LINK}>
              Type it yourself
            </button>
          </p>
        )
      )}
    </article>
  );
}
