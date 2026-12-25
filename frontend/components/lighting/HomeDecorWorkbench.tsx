"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LogoutButton } from "@/components/LogoutButton";
import { BuildStamp } from "@/components/BuildStamp";
import { ManualPasteModal } from "@/components/steps/ManualPasteModal";
import { lightingApi, type LightStatusResponse } from "@/lib/api";
import { lightPriceCents } from "@/lib/lightBundle";
import {
  LIGHT_STORES,
  hasImport,
  isBlank,
  listAnd,
  unpublishedCopy,
  unsavedBundle,
  type LightStoreKey,
} from "@/lib/lightDraft";
import { useLightProduct } from "@/lib/lightProduct";
import { LightBriefPanel } from "./LightBriefPanel";
import { LightCopySection } from "./LightCopySection";
import { LightNameField } from "./LightNameField";
import { LightPhotos } from "./LightPhotos";
import { LightPublishSection } from "./LightPublishSection";
import { LightStoreConnect } from "./LightStoreConnect";
import { LightStorePicker } from "./LightStorePicker";
import { LightTypeFields } from "./LightTypeFields";
import { LightVariants } from "./LightVariants";
import { LightWhatToList } from "./LightWhatToList";
import { useLightImport } from "./useLightImport";
import { BTN, BTN_MAIN, FIELD, INPUT, LINK, Section, storeFlag, storeLabel } from "./lightUi";

/** "49" → "€ 49,95": what the stores will show. */
function priceHint(price: string): string {
  const cents = lightPriceCents(price);
  if (cents === null) return price.trim() ? "This is not a price." : "Always ends in ,95.";
  return `Becomes € ${(cents / 100).toFixed(2).replace(".", ",")}`;
}

export function HomeDecorWorkbench() {
  const { draft, saved, otherLamp, saveHere, current, patch } = useLightProduct();
  const imp = useLightImport();
  const [status, setStatus] = useState<LightStatusResponse | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  /** Stores whose text is being written right now. */
  const [writing, setWriting] = useState<LightStoreKey[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [researchMarket, setResearchMarket] = useState<LightStoreKey>("nl");

  useEffect(() => {
    lightingApi
      .status()
      .then(setStatus)
      .catch(() => setStatusFailed(true));
  }, []);
  const askAgain = () => {
    setStatusFailed(false);
    lightingApi
      .status()
      .then(setStatus)
      .catch(() => setStatusFailed(true));
  };

  // Not being able to ASK is not the same as "not connected": publishing then just
  // tries, and the server says what is wrong.
  const connected = status ? status.ready : null;
  const imported = hasImport(draft);

  /** The other tab's lamp comes here: ask when a text on this page is in no store yet. */
  const showOther = () => {
    const lost = unpublishedCopy(current());
    if (
      !lost.length ||
      confirm(
        `The text for ${listAnd(lost.map(storeLabel))} is not published yet. Throw this lamp away and show the other tab?`
      )
    )
      location.reload();
  };

  /** `done`: every store has the lamp, so only ask when a text would be lost. */
  const startOver = (done: boolean) => {
    const lost = unpublishedCopy(current());
    const loose = unsavedBundle(current());
    if (
      loose.length &&
      !confirm(
        `The bundle for ${listAnd(loose.map(storeLabel))} is not saved on the product. Press "Copy for Claude" first. Go on without it?`
      )
    )
      return;
    const question = lost.length
      ? `The text for ${listAnd(lost.map(storeLabel))} is not published yet. Throw this lamp away and start over?`
      : done || loose.length
        ? ""
        : "Clear this lamp and start over?";
    if (!question || confirm(question)) imp.startOver();
  };

  return (
    <div
      style={{
        ["--accent" as string]: "#f59e0b",
        ["--accent-hover" as string]: "#d97706",
        ["--accent-soft" as string]: "rgba(245,158,11,0.13)",
        ["--accent-glow" as string]: "rgba(245,158,11,0.35)",
        ["--on-accent" as string]: "#0b0f14",
      }}
    >
      <header className="min-h-15 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 sm:px-6 lg:px-10 py-2 border-b border-border bg-bg-elev sticky top-0 z-40 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 min-w-0">
          <Logo label="HOME DECOR" sub="Listing Dashboard" />
          <Link href="/" className="text-[12px] text-text-faint hover:text-text transition-colors">
            ← All portals
          </Link>
          <a href="/paypal-tracking" target="_blank" rel="noopener" className="text-[12px] text-text-faint hover:text-text transition-colors">
            PayPal-tracking ↗
          </a>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {!isBlank(draft) && (
            <button
              type="button"
              onClick={() => startOver(false)}
              disabled={publishing}
              className="text-[12px] text-text-faint hover:text-danger disabled:opacity-40 transition-colors"
            >
              Start over
            </button>
          )}
          <BuildStamp />
          <ThemeToggle />
          <LogoutButton />
        </div>
        {otherLamp ? (
          <p role="alert" className="basis-full text-[12px] text-warning">
            Something else is open in another tab, so this tab does not save any more.{" "}
            <button type="button" onClick={showOther} className={LINK}>
              Show that instead
            </button>{" "}
            <button
              type="button"
              onClick={() => {
                if (confirm("From now on this lamp is saved, and what is in the other tab is not. Go on with this one?")) saveHere();
              }}
              className={LINK}
            >
              Go on with this one
            </button>
          </p>
        ) : (
          !saved && (
            <p role="alert" className="basis-full text-[12px] text-danger">
              This browser cannot save your work. Publish before you close or reload this page.
            </p>
          )
        )}
      </header>

      <main className="w-full max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-5">
        <div id="light-connect">
          {status ? (
            <LightStoreConnect status={status} onChanged={setStatus} />
          ) : (
            <p role="status" className="text-[12px] text-text-dim">
              {statusFailed ? (
                <>
                  Could not ask which stores are connected. You can go on.{" "}
                  <button type="button" onClick={askAgain} className={LINK}>
                    Ask again
                  </button>
                </>
              ) : (
                "Looking which stores are connected…"
              )}
            </p>
          )}
        </div>

        {/* Optional starting point */}
        <details className="rounded-2xl border border-border bg-bg-elev overflow-hidden group">
          <summary className="px-4 sm:px-6 lg:px-7 py-4 cursor-pointer list-none flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-text tracking-tight">Not sure what to list?</h2>
              <p className="text-[12px] text-text-dim mt-0.5">
                See which kinds of lamps people search for right now, per store.
              </p>
            </div>
            <span aria-hidden="true" className="text-text-faint text-[12px] group-open:rotate-180 transition-transform">
              ▾
            </span>
          </summary>
          <div className="px-4 sm:px-6 lg:px-7 pb-6">
            <div className="flex flex-wrap gap-1.5 mb-4">
              {LIGHT_STORES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={researchMarket === s}
                  onClick={() => setResearchMarket(s)}
                  className={`px-2.5 min-h-7 rounded-lg border text-[11.5px] transition ${
                    researchMarket === s
                      ? "border-accent bg-accent/10 text-accent"
                      : "border-border text-text-dim hover:border-border-hover"
                  }`}
                >
                  {storeFlag(s)} {storeLabel(s)}
                </button>
              ))}
            </div>
            <LightWhatToList market={researchMarket} />
          </div>
        </details>

        <Section
          step={1}
          done={imported}
          title="Import a lamp"
          hint="Paste the link to the lamp in the other shop. We read the text, colours, price, photos and bundle, and work out what kind of lamp it is."
        >
          <label htmlFor="light-url" className="text-[11px] text-text-dim">
            Link to the lamp in the other shop
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <input
              id="light-url"
              type="url"
              inputMode="url"
              value={draft.competitorUrl}
              onChange={(e) => patch({ competitorUrl: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !publishing) void imp.runImport();
              }}
              placeholder="https://their-shop.com/products/…"
              autoComplete="off"
              className={`flex-1 basis-56 px-3 h-10 ${FIELD}`}
            />
            <button
              type="button"
              onClick={() => void imp.runImport()}
              disabled={imp.importing || publishing || !draft.competitorUrl.trim()}
              className={BTN_MAIN}
            >
              {imp.importing ? "Reading…" : "Import"}
            </button>
          </div>
          <div aria-live="polite">
            {imp.error && <p className="text-[12px] text-danger mt-2 break-words">{imp.error}</p>}
            {imp.note && !imp.error && <p className="text-[12px] text-text-dim mt-2">{imp.note}</p>}
          </div>
          {imp.paste.offer && (
            <button type="button" onClick={imp.openPaste} disabled={publishing} className={`mt-2 ${BTN}`}>
              Paste it by hand
            </button>
          )}
          {imp.paste.open && (
            <ManualPasteModal
              open
              originalUrl={draft.competitorUrl}
              reason={imp.paste.reason}
              onClose={imp.closePaste}
              onSuccess={imp.takePasted}
            />
          )}

          {imported && (
            <div className="mt-5 space-y-5">
              <LightStorePicker connected={connected} />

              <LightBriefPanel reading={imp.reading} error={imp.readError} />

              <div>
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <label htmlFor="light-source" className="text-[11px] text-text-dim">
                    Their description. Our text may only say what stands here.
                  </label>
                  <button
                    type="button"
                    onClick={() => void imp.readProduct()}
                    disabled={imp.reading || !draft.sourceText.trim()}
                    className={`text-[11px] ${LINK}`}
                  >
                    {imp.reading ? "Reading…" : "↻ Re-read"}
                  </button>
                </div>
                <textarea
                  id="light-source"
                  value={draft.sourceText}
                  onChange={(e) => patch({ sourceText: e.target.value, sourceTyped: true, sourceNote: "" })}
                  rows={4}
                  spellCheck={false}
                  className="w-full mt-1 px-3 py-2 rounded-[10px] bg-bg-elev-2 border border-border text-[12px] leading-relaxed focus:outline-none focus:border-accent resize-y"
                />
                {draft.sourceNote && (
                  <p
                    className={`text-[11.5px] mt-1.5 ${/^(No description|Their page could not be read\.)/.test(draft.sourceNote) ? "text-danger" : "text-text-dim"}`}
                  >
                    {draft.sourceNote}
                  </p>
                )}
              </div>

              <LightTypeFields key={`types-${imp.lampId}`} reading={imp.reading} onReread={() => void imp.readProduct()} />

              <LightNameField key={`name-${imp.lampId}`} reading={imp.reading} />

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="text-[11px] text-text-dim">Price of one lamp</span>
                  <input
                    id="light-price"
                    value={draft.price}
                    onChange={(e) => patch({ price: e.target.value })}
                    inputMode="decimal"
                    placeholder="for example 49"
                    autoComplete="off"
                    className={`mt-1 ${INPUT} placeholder:italic placeholder:text-text-faint`}
                  />
                  <span className="block text-[11px] text-text-dim mt-1">{priceHint(draft.price)}</span>
                </label>
                <label className="block">
                  <span className="text-[11px] text-text-dim">Compare-at price (the crossed-out price, not needed)</span>
                  <input
                    id="light-compare"
                    value={draft.compareAtPrice}
                    onChange={(e) => patch({ compareAtPrice: e.target.value })}
                    inputMode="decimal"
                    placeholder="for example 79.95"
                    autoComplete="off"
                    className={`mt-1 ${INPUT} placeholder:italic placeholder:text-text-faint`}
                  />
                </label>
              </div>

              <LightVariants key={`variants-${imp.lampId}`} translating={imp.translating} />
              <LightPhotos />
            </div>
          )}
        </Section>

        {imported && (
          <>
            <LightCopySection
              key={`copy-${imp.lampId}`}
              reading={imp.reading}
              publishing={publishing}
              writing={writing}
              setWriting={setWriting}
            />
            <LightPublishSection
              key={`publish-${imp.lampId}`}
              connected={connected}
              writing={writing}
              publishing={publishing}
              setPublishing={(on) => {
                if (on) imp.stopImport();
                setPublishing(on);
              }}
              bundleLoading={imp.bundleLoading}
              onRetryBundle={imp.retryBundle}
              onNextLamp={() => startOver(true)}
            />
          </>
        )}
      </main>
    </div>
  );
}
