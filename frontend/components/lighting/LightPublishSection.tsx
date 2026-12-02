"use client";

import { useState } from "react";
import { isMissingRoute, lightingApi, type LightNamesTaken, type LightPublishCheck } from "@/lib/api";
import { cleanTiers, exactTiers } from "@/lib/lightBundle";
import { openClaims, type ClaimReport } from "@/lib/lightClaims";
import {
  LIGHT_STORES,
  listAnd,
  mergeResult,
  nameFor,
  publishBody,
  publishStores,
  stillMissing,
  worthALook,
  type LightDraft,
  type LightStoreKey,
} from "@/lib/lightDraft";
import { sameLamp } from "@/lib/lightImport";
import { useLightProduct } from "@/lib/lightProduct";
import { LightBundleHandoff } from "./LightBundleHandoff";
import { LightBundlePanel } from "./LightBundlePanel";
import { LightChannelWarning } from "./LightChannelWarning";
import { LightResultCard, type Run } from "./LightResultCard";
import {
  BTN,
  BTN_MAIN,
  BTN_SMALL,
  Box,
  ClaimList,
  LINK,
  Section,
  TodoList,
  cleanApiError,
  jumpTo,
  storeFlag,
  storeLabel,
} from "./lightUi";

const UPDATING = "The server is being updated. Try again in a few minutes.";
const plain = (stores: string[]) => listAnd(stores.map(storeLabel));
/** Publish was sent, and the page was closed or reloaded before the answer. */
const LEFT: Run = {
  state: "failed",
  error:
    "We never got this store's answer. The lamp may already be there. Keep the name and press Try again: that never makes a second one.",
};

/** What has to be decided before anything is written. */
type Question = {
  /** The lamp it was asked about. Change the lamp and the question is gone. */
  key: string;
  targets: LightStoreKey[];
  optionOk: boolean;
  beforeOk: boolean;
} & (
  | { kind: "name"; taken: LightNamesTaken }
  | { kind: "bundle"; why: string }
  | { kind: "before"; rows: NonNullable<LightPublishCheck["published_before"]> }
  | { kind: "option"; why: string }
  | { kind: "claims"; report: ClaimReport }
);

const bodyKey = (d: LightDraft, targets: LightStoreKey[]) => JSON.stringify(publishBody(d, targets));

/** The first thing to ask, or null: nothing to ask. */
function questionFrom(
  check: LightPublishCheck,
  d: LightDraft,
  targets: LightStoreKey[],
  optionOk: boolean,
  beforeOk: boolean
): Question | null {
  const base = { key: bodyKey(d, targets), targets, optionOk, beforeOk };
  const taken = check.name_taken ?? {};
  if (Object.keys(taken).length) return { ...base, kind: "name", taken };
  if (check.bundle_problem) return { ...base, kind: "bundle", why: check.bundle_problem };
  // The same page under another name makes a second lamp: say it before, not after.
  const twice = (check.published_before ?? []).filter((b) => check.stores?.[b.store as LightStoreKey]?.state === "new");
  if (twice.length && !beforeOk) return { ...base, kind: "before", rows: twice };
  if (check.option_ack && !optionOk) return { ...base, kind: "option", why: check.option_ack };
  if (openClaims(check.claim_report, d.checkedClaims).length > 0)
    return { ...base, kind: "claims", report: check.claim_report ?? {} };
  return null;
}

/** No answer is not the same as "not done". */
function noAnswer(e: unknown): boolean {
  return e instanceof TypeError || e instanceof SyntaxError || /→ 5\d\d:/.test(e instanceof Error ? e.message : String(e));
}

/** Why one store did not get the lamp. */
function failure(e: unknown): string {
  return noAnswer(e)
    ? "The connection broke before the answer came. The lamp may already be there. Keep the name and press Try again: that never makes a second one."
    : cleanApiError(e);
}

export function LightPublishSection({
  connected,
  writing,
  publishing,
  setPublishing,
  bundleLoading,
  onRetryBundle,
  onNextLamp,
}: {
  /** null = we could not ask. */
  connected: LightStoreKey[] | null;
  writing: LightStoreKey[];
  publishing: boolean;
  setPublishing: (on: boolean) => void;
  bundleLoading: boolean;
  onRetryBundle: () => void;
  onNextLamp: () => void;
}) {
  const { draft, current, patch } = useLightProduct();
  const [runs, setRuns] = useState<Partial<Record<LightStoreKey, Run>>>({});
  const [ask, setAsk] = useState<Question | null>(null);
  // Sent before this page was opened: another tab that is busy now is not that.
  const [left] = useState(draft.sent);
  const [error, setError] = useState("");
  const [before, setBefore] = useState<NonNullable<LightPublishCheck["published_before"]>>([]);

  const setRun = (stores: LightStoreKey[], run: Run | null) =>
    setRuns((r) => {
      const next = { ...r };
      for (const s of stores) {
        if (run) next[s] = run;
        else delete next[s];
      }
      return next;
    });

  /** One request per store, so a slow or broken store never hides the others. */
  const sendOne = async (s: LightStoreKey, d: LightDraft, acks: { ack_claims: boolean; ack_option: boolean }) => {
    // Another lamp can be on the page by the time the answer comes.
    const mine = (x: LightDraft) => x.importedUrl === d.importedUrl || sameLamp(x.importedUrl, d.importedUrl);
    const others = (x: LightDraft) => x.sent.filter((k) => k !== s);
    setRun([s], { state: "publishing" });
    patch((x) => (x.published[s] ? {} : { sent: [...others(x), s] }));
    try {
      const r = await lightingApi.publish({ ...publishBody(d, [s]), ...acks });
      const res = r.results?.[s];
      if (!res?.product_id)
        throw new Error(
          res?.error ||
            (r.name_taken?.[s] && "This name is already used by another lamp here. Change the name and try again.") ||
            (r.needs_claim_ack && "There is something new to check in this text. Press Try again.") ||
            r.option_why ||
            r.bundle_problem ||
            r.error ||
            "This store gave no answer. Try again is safe: it never makes a second lamp."
        );
      patch((x) =>
        mine(x) ? { published: { ...x.published, [s]: mergeResult(x.published[s], res) }, sent: others(x) } : {}
      );
      setRun([s], null);
    } catch (e) {
      // No answer: it stays marked as sent, so a reload still says that the lamp may be there.
      if (!noAnswer(e)) patch((x) => (mine(x) ? { sent: others(x) } : {}));
      setRun([s], { state: "failed", error: failure(e) });
    }
  };

  /** Ask first (that writes nothing), then publish every store at the same time. */
  const publish = async (targets: LightStoreKey[], optionOk = false, beforeOk = false) => {
    if (publishing || targets.length === 0) return;
    const d = current();
    setPublishing(true);
    setError("");
    setAsk(null);
    setRun(targets, { state: "waiting" });
    try {
      const check = await lightingApi.publishCheck(publishBody(d, targets));
      if (!check.success) throw new Error(check.error || "The server gave no answer.");
      // Changed while we were checking: what stands here now was not checked.
      const now = current();
      const unticked = targets.some((s) => d.selectedStores.includes(s) && !now.selectedStores.includes(s));
      if (unticked || bodyKey(now, targets) !== bodyKey(d, targets)) {
        setRun(targets, null);
        setError("Something changed while we were checking, so nothing was published. Press Publish again.");
        return;
      }
      setBefore(check.published_before ?? []);
      const question = questionFrom(check, d, targets, optionOk, beforeOk);
      if (question) {
        setRun(targets, null);
        setAsk(question);
        return;
      }
      const acks = {
        // Nothing is open any more: everything on the list was ticked as checked.
        ack_claims: Object.keys(check.claim_report ?? {}).length > 0,
        ack_option: !!check.option_ack,
      };
      await Promise.all(targets.map((s) => sendOne(s, d, acks)));
    } catch (e) {
      setRun(targets, null);
      setError(isMissingRoute(e) ? UPDATING : `Nothing was published. ${cleanApiError(e)}`);
    } finally {
      setPublishing(false);
    }
  };

  /** The lamp is in this store: only its sales channels and bundle are done again. */
  const again = async (s: LightStoreKey) => {
    if (publishing) return;
    const now = current();
    const name = now.published[s]?.name;
    // Only the sales channels and the bundle: a draft stays a draft, also with "live" ticked for another store.
    const d = { ...now, activate: false, productNames: name ? { ...now.productNames, [s]: name } : now.productNames };
    setPublishing(true);
    setError("");
    setAsk(null);
    setRun([s], { state: "waiting" });
    try {
      const check = await lightingApi.publishCheck(publishBody(d, [s]));
      if (!check.success) throw new Error(check.error || "The server gave no answer.");
      const state = check.stores?.[s];
      if (check.bundle_problem) throw new Error(check.bundle_problem);
      if (state?.state === "retry") {
        // Its text and variants stay as they are, so there is nothing to ask about them.
        await sendOne(s, d, { ack_claims: true, ack_option: true });
      } else if (state?.state === "new") {
        // Renamed in Shopify looks the same as deleted, so a person decides.
        setRun([s], {
          state: "failed",
          gone: true,
          error: `"${state.name}" was not found in this store. Did you give it another name in Shopify? Then leave it like this.`,
        });
      } else {
        throw new Error(
          state?.error ||
            (state?.state === "taken"
              ? `The store has another lamp called "${state.name}" now. Look at it in Shopify.`
              : "Could not look in this store. Try again in a minute.")
        );
      }
    } catch (e) {
      setRun([s], { state: "failed", error: isMissingRoute(e) ? UPDATING : failure(e) });
    } finally {
      setPublishing(false);
    }
  };

  const remake = (s: LightStoreKey) => {
    patch((x) => {
      const published = { ...x.published };
      delete published[s];
      // This press asks for the lamp in this store, so it is ticked again.
      return { published, selectedStores: LIGHT_STORES.filter((k) => k === s || x.selectedStores.includes(k)) };
    });
    void publish([s], false, true);
  };

  const ctx = { connected, writing, label: storeLabel };
  const inStore = LIGHT_STORES.filter((s) => draft.published[s]?.product_id);
  const targets = publishStores(draft, connected).filter((s) => !inStore.includes(s));
  const missing = targets.length > 0 || inStore.length === 0 ? stillMissing(draft, ctx) : [];
  const look = targets.length > 0 ? worthALook(draft, ctx) : [];
  // A store that was unticked after the question gets no lamp from it either.
  const question =
    ask && ask.targets.every((s) => draft.selectedStores.includes(s)) && ask.key === bodyKey(draft, ask.targets) ? ask : null;
  const toCheck = question?.kind === "claims" ? openClaims(question.report, draft.checkedClaims) : [];
  const runOf = (s: LightStoreKey): Run | undefined =>
    runs[s] ?? (!publishing && left.includes(s) && draft.sent.includes(s) && !draft.published[s] ? LEFT : undefined);
  const cards = LIGHT_STORES.filter((s) => inStore.includes(s) || (runOf(s) && draft.selectedStores.includes(s)));
  const allDone = targets.length === 0 && inStore.length > 0;
  // The check is over: what is changed from here on does not reach the stores.
  const sending = LIGHT_STORES.some((s) => runs[s]?.state === "publishing");
  const renamed = inStore.filter((s) => draft.published[s]?.name && nameFor(draft, s) !== draft.published[s]?.name);
  const tiers = draft.bundle.mode === "none" ? null : cleanTiers(draft.bundle.tiers);
  const otherBundle = tiers
    ? inStore.filter((s) => {
        const recipe = draft.published[s]?.bundle?.recipe;
        return !recipe || !exactTiers(recipe.tiers, tiers);
      })
    : [];
  // "No bundle" after publishing does not reach the store: the bundle is still saved there.
  const stillSaved = tiers ? [] : inStore.filter((s) => draft.published[s]?.bundle?.recipe);
  // Live at once with a bundle: the Dutch and German lamp starts on the normal page, because
  // the bundle page shows no price until the bundle is on in Kaching.
  const normalPage = draft.activate && tiers ? targets.filter((s) => s !== "com") : [];
  // The lamp on this page itself is not "before".
  const earlier = before.filter(
    (b) => !b.product_id || draft.published[b.store as LightStoreKey]?.product_id !== b.product_id
  );

  return (
    <Section
      step={3}
      done={allDone}
      title="Bundle and publish"
      hint="Makes one product per store, as a draft. Nothing goes live unless you tick the box below."
    >
      <div className="space-y-4">
        <div id="light-bundle">
          <LightBundlePanel
            bundle={draft.bundle}
            onChange={(bundle) => patch({ bundle })}
            competitor={draft.competitorBundle}
            competitorLoading={bundleLoading}
            competitorNote={draft.competitorBundleNote}
            competitorChecked={draft.competitorBundleChecked}
            onRetry={draft.importedUrl ? onRetryBundle : null}
            price={draft.price}
          />
        </div>

        {targets.length > 0 && (
          <div>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.activate}
                disabled={sending}
                onChange={(e) => patch({ activate: e.target.checked })}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span className="text-[12.5px] text-text">
                Publish live right away
                <span className="block text-[11px] text-text-dim mt-0.5">
                  Off = it becomes a draft, so you can look at it in Shopify first. That is the safe choice.
                </span>
              </span>
            </label>
            {normalPage.length > 0 && (
              <p className="text-[11.5px] text-warning mt-1.5">
                With a bundle, a draft is easier: then the lamp gets the bundle page by itself. Live at once in{" "}
                {plain(normalPage)} means: first the normal page, and you choose the bundle page in Shopify when the bundle is on
                in Kaching.
              </p>
            )}
          </div>
        )}

        <LightChannelWarning stores={draft.selectedStores} />

        {look.length > 0 && (
          <Box tone="warning">
            <strong>Worth a look</strong> (you can still publish)
            <TodoList items={look} />
          </Box>
        )}

        <div aria-live="polite" className="space-y-3">
          {question?.kind === "name" && (
            <Box tone="danger">
              <p>
                <strong>This name is already used by another lamp.</strong> Nothing was published.
              </p>
              <ul className="mt-1.5 space-y-1">
                {Object.entries(question.taken).map(([s, t]) => (
                  <li key={s}>
                    {storeFlag(s)} {storeLabel(s)}: <strong>{t.name}</strong>
                    {t.status ? ` (${t.status})` : ""}{" "}
                    {t.admin_url && (
                      <a href={t.admin_url} target="_blank" rel="noopener noreferrer" className={LINK}>
                        Open in Shopify ↗
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => jumpTo("light-name")} className={`mt-2.5 ${BTN_SMALL}`}>
                Pick another name
              </button>
            </Box>
          )}
          {question?.kind === "bundle" && (
            <Box tone="danger">
              <p>
                <strong>The bundle:</strong> {question.why} Nothing was published.
              </p>
              <button type="button" onClick={() => jumpTo("light-bundle")} className={`mt-2.5 ${BTN_SMALL}`}>
                Change the bundle
              </button>
            </Box>
          )}
          {question?.kind === "before" && (
            <Box tone="warning">
              <p>
                <strong>You made a lamp from this same page before</strong> (see the line below). Nothing was published. Is that
                lamp still in the store? Then this makes a second one.
              </p>
              <button
                type="button"
                disabled={publishing}
                onClick={() => void publish(question.targets, question.optionOk, true)}
                className={`mt-2.5 ${BTN_SMALL}`}
              >
                Publish anyway
              </button>
            </Box>
          )}
          {question?.kind === "option" && (
            <Box tone="warning">
              <p>
                <strong>One question before it goes to the store.</strong> {question.why}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <button
                  type="button"
                  onClick={() =>
                    patch((d) => ({
                      variantsOut: { name: d.optionName, values: d.optionValues },
                      optionName: "",
                      optionValues: [],
                    }))
                  }
                  className={BTN_SMALL}
                >
                  Take these variants out
                </button>
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => void publish(question.targets, true, question.beforeOk)}
                  className={BTN_SMALL}
                >
                  Publish anyway
                </button>
              </div>
            </Box>
          )}
          {question?.kind === "claims" && (
            <Box tone="warning">
              <p>
                <strong>One check before it goes to the store.</strong>{" "}
                {toCheck.length > 0 ? "Please look at this in our text:" : "You checked everything on the list."}
              </p>
              <ClaimList items={toCheck} />
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => {
                    patch((d) => ({ checkedClaims: [...new Set([...d.checkedClaims, ...toCheck.map((i) => i.key)])] }));
                    void publish(question.targets, question.optionOk, question.beforeOk);
                  }}
                  className={BTN_MAIN}
                >
                  I checked it — publish
                </button>
                <button type="button" onClick={() => setAsk(null)} className="text-[11.5px] text-text-dim hover:text-text">
                  Not yet, I want to change the text
                </button>
              </div>
            </Box>
          )}

          {error && (
            <Box tone="danger">
              <p className="text-danger break-words">{error}</p>
            </Box>
          )}

          {earlier.length > 0 && (
            <p className="text-[11.5px] text-text-dim">
              Made from this same page before:{" "}
              {earlier.map((b, i) => (
                <span key={`${b.store}-${b.admin_url}-${i}`}>
                  {i > 0 && ", "}
                  {b.admin_url ? (
                    <a href={b.admin_url} target="_blank" rel="noopener noreferrer" className={LINK}>
                      {b.name || "a lamp"}
                    </a>
                  ) : (
                    b.name || "a lamp"
                  )}{" "}
                  ({storeLabel(b.store)}
                  {b.date ? `, ${b.date}` : ""})
                </span>
              ))}
              .
            </p>
          )}

          {missing.length > 0 ? (
            <Box>
              <strong>Still missing</strong>
              <TodoList items={missing} />
            </Box>
          ) : (
            targets.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                {/* Never a bare onClick={publish}: the click event would become the list of stores. */}
                <button type="button" onClick={() => void publish(targets)} disabled={publishing} className={BTN_MAIN}>
                  {publishing
                    ? "Publishing…"
                    : `Publish ${draft.activate ? "live" : "as a draft"} in ${targets.length} ${targets.length === 1 ? "store" : "stores"}`}
                </button>
                <span className="text-[11.5px] text-text-dim">
                  {sending ? "What you change now is not sent along." : plain(targets)}
                </span>
              </div>
            )
          )}

          {cards.length > 0 && (
            <div className="space-y-2">
              {cards.map((s) => (
                <LightResultCard
                  key={s}
                  store={s}
                  run={runOf(s)}
                  result={draft.published[s]}
                  locked={publishing}
                  onRetry={missing.length ? null : () => void publish([s])}
                  onAgain={() => void again(s)}
                  onRemake={() => remake(s)}
                />
              ))}
            </div>
          )}
        </div>

        {renamed.length > 0 && (
          <p className="text-[11.5px] text-warning">
            {renamed.map((s) => `${storeLabel(s)} already has it as "${draft.published[s]?.name}".`).join(" ")} Change the name
            in Shopify.
          </p>
        )}
        {otherBundle.length > 0 && inStore.length > 0 && (
          <p className="text-[11.5px] text-warning">
            {plain(otherBundle)} {otherBundle.length === 1 ? "does" : "do"} not have this bundle yet. Press &ldquo;Do this store
            again&rdquo; there to save it.
          </p>
        )}

        {stillSaved.length > 0 && (
          <p className="text-[11.5px] text-warning">
            You chose no bundle, but the lamp in {plain(stillSaved)} still has one. Press &ldquo;Do this store again&rdquo; there:
            the card then says what to change in Shopify. Is the bundle in Kaching already? Throw it away there too.
          </p>
        )}

        <LightBundleHandoff published={draft.published} />

        {inStore.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {allDone && (
              <button type="button" onClick={onNextLamp} disabled={publishing} className={BTN}>
                Start the next lamp
              </button>
            )}
            <span className="text-[11px] text-text-faint">
              Something to change in a published lamp? Do that in Shopify. Changes here do not reach it any more.
            </span>
          </div>
        )}
      </div>
    </Section>
  );
}
