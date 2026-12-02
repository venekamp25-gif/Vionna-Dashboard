"use client";

import { useEffect, useRef, useState } from "react";
import {
  HOUSE_TIERS,
  bundleProblems,
  bundleRows,
  bundleSummary,
  bundleWarnings,
  cleanTiers,
  exactTiers,
  lightPriceCents,
  sameTiers,
  type BundleMode,
  type BundleTier,
  type CompetitorBundle,
  type LightBundle,
} from "@/lib/lightBundle";

const MAX_ROWS = 6;
const MAX_QTY = 10;

/** "€ 1.234,95" */
function euro(cents: number): string {
  if (!Number.isFinite(cents)) return "–";
  const [whole, rest] = (Math.round(cents) / 100).toFixed(2).split(".");
  return `€ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${rest}`;
}

const houseRows = (): BundleTier[] => HOUSE_TIERS.map((t) => ({ ...t }));

/** "2", "2x" → 2. Nothing usable → null. */
function parseQty(text: string): number | null {
  const m = /^\s*(\d{1,3})\s*x?\s*$/i.exec(text);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 ? n : null;
}

/** "29", "29,5", "29,", "29 %" → a number. Nothing usable → null. */
function parsePct(text: string): number | null {
  const t = text.replace(/%/g, "").replace(",", ".").trim();
  return /^(\d{1,3}(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : null;
}

const showQty = (n: number) => (Number.isFinite(n) ? String(n) : "");
const showPct = (n: number) => (Number.isFinite(n) ? String(Math.round(n * 10) / 10).replace(".", ",") : "");

/** The next row an operator would want: 1, 2, 4, 6, 8, 10. The discount follows
 *  the house standard while the other rows do too, and otherwise repeats the
 *  biggest one so far: a new row never gives away more by itself. */
function nextRow(tiers: BundleTier[]): BundleTier {
  const taken = tiers.map((t) => t.qty);
  const top = Math.max(0, ...taken);
  const qty =
    [1, 2, 4, 6, 8, MAX_QTY].find((q) => q > top) ??
    Array.from({ length: MAX_QTY }, (_, i) => i + 1).find((q) => !taken.includes(q)) ??
    MAX_QTY;
  if (qty === 1) return { qty, pct: 0 };
  const lower = tiers.filter((t) => t.qty < qty);
  const house = (q: number) => HOUSE_TIERS.find((h) => h.qty === q)?.pct;
  const asHouse = lower.every((t) => t.pct === house(t.qty));
  return { qty, pct: (asHouse ? house(qty) : undefined) ?? Math.max(0, ...lower.map((t) => t.pct)) };
}

/** A number field that does not fight the operator: the text stays exactly as
 *  typed ("29,", or empty) and is only tidied when they leave the field. */
function NumberCell({
  value,
  show,
  parse,
  label,
  suffix,
  onType,
  onDone,
}: {
  value: number;
  show: (n: number) => string;
  parse: (text: string) => number | null;
  label: string;
  suffix: string;
  /** A usable number while typing: the prices follow, the text does not move. */
  onType: (n: number) => void;
  /** Left the field after typing. `n` null = nothing usable was typed. */
  onDone: (n: number | null, before: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  // What stood here before: wiping "29" passes through "2", and an emptied field
  // must go back to 29, not to 2.
  const before = useRef(value);
  return (
    <span className="inline-flex items-center gap-1">
      <input
        value={text ?? show(value)}
        inputMode="decimal"
        autoComplete="off"
        aria-label={label}
        onFocus={(e) => {
          before.current = value;
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = parse(e.target.value);
          if (n !== null) onType(n);
        }}
        onBlur={() => {
          if (text === null) return;
          setText(null);
          onDone(parse(text), before.current);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          e.currentTarget.blur();
        }}
        className="w-14 px-2 h-8 rounded-lg bg-bg-elev border border-border text-[12px] text-right tabular-nums focus:outline-none focus:border-accent"
      />
      <span className="text-[11.5px] text-text-dim">{suffix}</span>
    </span>
  );
}

function Choice({
  on,
  disabled,
  title,
  sub,
  onClick,
}: {
  on: boolean;
  disabled?: boolean;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={`text-left px-3 py-2 rounded-[10px] border transition disabled:opacity-40 disabled:cursor-not-allowed ${
        on ? "border-accent bg-accent/10" : "border-border bg-bg-elev hover:border-border-hover"
      }`}
    >
      <span className={`block text-[12px] font-medium ${on ? "text-accent" : "text-text"}`}>{title}</span>
      <span className="block text-[11px] text-text-dim mt-0.5 leading-snug">{sub}</span>
    </button>
  );
}

function Flag({ on, label, row, onClick }: { on: boolean; label: string; row: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`${label}: ${row}`}
      onClick={onClick}
      className={`px-2 h-7 rounded-lg border text-[11px] whitespace-nowrap transition ${
        on ? "border-accent bg-accent/10 text-accent" : "border-border text-text-dim hover:border-border-hover"
      }`}
    >
      {label}
    </button>
  );
}

/** Pick the bundle for this lamp: the competitor's, your own, or none. Only the
 *  numbers; Claude enters them in Kaching as a draft. */
export function LightBundlePanel({
  bundle,
  onChange,
  competitor,
  competitorLoading,
  competitorNote,
  competitorChecked,
  onRetry,
  price,
}: {
  bundle: LightBundle;
  onChange: (b: LightBundle) => void;
  competitor: CompetitorBundle | null;
  competitorLoading: boolean;
  competitorNote: string;
  /** false = not looked yet, or it could not be read: never "they have none". */
  competitorChecked: boolean;
  /** Look at their page once more. null = there is no link to it. */
  onRetry: (() => void) | null;
  price: string;
}) {
  // Why a field changed back by itself.
  const [note, setNote] = useState("");

  // Leaving a field and leaving the table happen in one moment, before the new
  // rows come back as a prop. So the newest rows are kept here as well.
  const latest = useRef(bundle);
  useEffect(() => {
    latest.current = bundle;
  }, [bundle]);
  const send = (b: LightBundle) => {
    latest.current = b;
    onChange(b);
  };
  const setRows = (tiers: BundleTier[]) => send({ ...latest.current, tiers });

  const theirs = competitor ? cleanTiers(competitor.tiers) : [];
  const canTake = theirs.some((t) => t.pct > 0);
  const tooBig = (competitor?.tiers ?? []).filter((t) => t.qty > MAX_QTY).map((t) => `${t.qty}x`);
  const mine = bundle.mode === "own" ? bundle.tiers : (bundle.kept?.own ?? HOUSE_TIERS);
  // Their rows as you have them, if you took them over.
  const taken = bundle.mode === "competitor" ? bundle.tiers : bundle.kept?.competitor;
  const unit = lightPriceCents(price);
  const rows = unit === null ? null : bundleRows(bundle.tiers, unit);

  // The rows of the choice you leave are kept with it. `rows`: start again from these.
  const choose = (mode: BundleMode, rows?: BundleTier[]) => {
    const now = latest.current;
    if (mode === now.mode && !rows) return;
    setNote("");
    const kept = { ...now.kept };
    if (now.mode !== "none") kept[now.mode] = now.tiers;
    if (kept.competitor && exactTiers(kept.competitor, theirs)) delete kept.competitor; // untouched: follows their page
    const next = mode === "none" ? now.tiers : (kept[mode] ?? (mode === "competitor" ? theirs : houseRows()));
    send({ mode, tiers: rows ?? cleanTiers(next), kept });
  };

  // Inside the table nothing changes place: press Tab after the pieces and you
  // are still on the same row. Sorting and tidying wait until you leave it.
  const patch = (i: number, part: Partial<BundleTier>) =>
    setRows(latest.current.tiers.map((t, n) => (n === i ? { ...t, ...part } : t)));
  const typed = (i: number, part: Partial<BundleTier>) => {
    setNote("");
    patch(i, part);
  };
  const tidy = () => {
    const tidied = cleanTiers(latest.current.tiers);
    if (JSON.stringify(tidied) !== JSON.stringify(latest.current.tiers)) setRows(tidied);
  };
  const qtyDone = (i: number, n: number | null, before: number) => {
    const qty = n === null ? before : Math.min(MAX_QTY, n);
    const taken = latest.current.tiers.some((t, k) => k !== i && t.qty === qty);
    patch(i, { qty: taken ? before : qty });
    if (taken) setNote(`There is already a ${qty}x row, so this one stays ${showQty(before)}x.`);
    else if (n !== null && n > MAX_QTY) setNote(`${MAX_QTY} pieces is the most, so ${n} became ${MAX_QTY}.`);
  };
  const pctDone = (i: number, n: number | null, before: number) => {
    const pct = n === null ? before : cleanTiers([{ qty: 1, pct: n }])[0].pct;
    patch(i, { pct });
    if (n !== null && n > pct + 0.1) setNote(`${showPct(pct)}% is the most, so ${showPct(n)}% became ${showPct(pct)}%.`);
  };
  const only = (i: number, flag: "badge" | "preselect") =>
    setRows(latest.current.tiers.map((t, n) => ({ ...t, [flag]: n === i })));

  const extraNotes = [
    ...(competitor?.notes ?? []),
    ...(tooBig.length ? [`Left out: ${tooBig.join(", ")}. ${MAX_QTY} pieces is the most here.`] : []),
  ];

  return (
    <div className="rounded-xl border border-border bg-bg-elev-2 p-4">
      <h3 className="text-[12.5px] font-semibold text-text">Bundle</h3>
      <p className="text-[11px] text-text-dim mt-0.5 leading-relaxed max-w-2xl">
        Customers see &ldquo;buy more, save more&rdquo; on the product page. Pick the numbers here, Claude enters them in
        Kaching as a draft, and you press Publish in Kaching.
      </p>

      <div role="group" aria-label="Which bundle" className="mt-3 grid gap-2 sm:grid-cols-3">
        <Choice
          on={bundle.mode === "competitor"}
          disabled={!canTake && !taken}
          title="Take over theirs"
          sub={
            canTake
              ? `${bundleSummary(theirs)}${competitor?.source ? ` (${competitor.source})` : ""}`
              : taken
                ? bundleSummary(taken)
                : competitorLoading
                  ? "One moment…"
                  : competitorChecked
                    ? "Nothing to take over"
                    : "Could not check"
          }
          onClick={() => choose("competitor")}
        />
        <Choice
          on={bundle.mode === "own"}
          title="My own"
          sub={
            sameTiers(mine, HOUSE_TIERS)
              ? `House standard: ${bundleSummary(HOUSE_TIERS)}`
              : bundleSummary(mine) || "No discount yet"
          }
          onClick={() => choose("own")}
        />
        <Choice
          on={bundle.mode === "none"}
          title="No bundle"
          sub="The page shows the normal price only"
          onClick={() => choose("none")}
        />
      </div>

      {competitorLoading ? (
        <p className="text-[11px] text-text-dim mt-2">Reading the competitor&apos;s bundle…</p>
      ) : (
        (competitorNote || !competitorChecked) && (
          <p className="text-[11px] text-text-dim mt-2">
            {competitorNote ||
              (onRetry
                ? "We did not look at their bundle yet."
                : "There is no link to their page, so we could not look at their bundle.")}{" "}
            {!competitorChecked && onRetry && (
              <button type="button" onClick={onRetry} className="text-accent hover:underline">
                Try again
              </button>
            )}
          </p>
        )
      )}
      {extraNotes.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {extraNotes.map((n, i) => (
            <li key={`${i}-${n}`} className="text-[10.5px] text-text-faint leading-relaxed">
              {n}
            </li>
          ))}
        </ul>
      )}

      {bundle.mode !== "none" && (
        <div className="mt-3">
          <div
            className="overflow-x-auto"
            onBlur={(e) => {
              // Still in the table, or only looking at another window for a moment.
              const here = (el: Element | null) => !!el && e.currentTarget.contains(el);
              if (!here(e.relatedTarget) && !here(document.activeElement)) tidy();
            }}
          >
            <table className="w-full min-w-[560px] border-collapse">
              <thead>
                <tr className="text-left text-[10.5px] text-text-faint">
                  <th scope="col" className="font-normal pb-1.5 pr-3">Pieces</th>
                  <th scope="col" className="font-normal pb-1.5 pr-3">Discount</th>
                  <th scope="col" className="font-normal pb-1.5 pr-3">Customer pays</th>
                  <th scope="col" className="font-normal pb-1.5 pr-3">Per piece</th>
                  <th scope="col" className="font-normal pb-1.5 pr-3">On the page</th>
                  <th scope="col" aria-label="Remove" className="pb-1.5" />
                </tr>
              </thead>
              <tbody>
                {bundle.tiers.map((t, i) => {
                  const r = rows?.[i];
                  const name = `${showQty(t.qty) || "?"}x`;
                  return (
                    <tr key={i} className="border-t border-border align-middle">
                      <td className="py-1.5 pr-3">
                        <NumberCell
                          value={t.qty}
                          show={showQty}
                          parse={parseQty}
                          label={`Row ${i + 1}: pieces (1 to ${MAX_QTY})`}
                          suffix="x"
                          onType={(qty) => typed(i, { qty })}
                          onDone={(n, before) => qtyDone(i, n, before)}
                        />
                      </td>
                      <td className="py-1.5 pr-3">
                        <NumberCell
                          value={t.pct}
                          show={showPct}
                          parse={parsePct}
                          label={`Row ${i + 1}: discount in percent (0 to 90)`}
                          suffix="%"
                          onType={(pct) => typed(i, { pct })}
                          onDone={(n, before) => pctDone(i, n, before)}
                        />
                      </td>
                      <td className="py-1.5 pr-3 text-[12px] text-text tabular-nums whitespace-nowrap">
                        {r ? euro(r.totalCents) : "–"}
                        {r && r.saveCents > 0 && (
                          <span className="block text-[10.5px] text-text-faint">saves {euro(r.saveCents)}</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-[12px] text-text-dim tabular-nums whitespace-nowrap">
                        {r ? euro(r.eachCents) : "–"}
                      </td>
                      <td className="py-1.5 pr-3">
                        <span className="inline-flex gap-1.5">
                          <Flag on={!!t.badge} label="most chosen" row={name} onClick={() => only(i, "badge")} />
                          <Flag on={!!t.preselect} label="selected first" row={name} onClick={() => only(i, "preselect")} />
                        </span>
                      </td>
                      <td className="py-1.5 text-right">
                        <button
                          type="button"
                          aria-label={`Remove the ${name} row`}
                          title="Remove this row"
                          disabled={bundle.tiers.length <= 1}
                          onClick={() => {
                            setNote("");
                            setRows(cleanTiers(latest.current.tiers.filter((_, n) => n !== i)));
                          }}
                          className="w-7 h-7 rounded-lg border border-border text-[13px] text-text-dim hover:border-danger hover:text-danger disabled:opacity-40 transition"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={bundle.tiers.length >= MAX_ROWS}
              title={bundle.tiers.length >= MAX_ROWS ? `${MAX_ROWS} rows is the most` : "Add a row"}
              onClick={() => {
                setNote("");
                const tiers = cleanTiers(latest.current.tiers);
                setRows(cleanTiers([...tiers, nextRow(tiers)]));
              }}
              className="px-3 h-7 rounded-lg border border-border bg-bg-elev text-[11.5px] text-text hover:border-accent disabled:opacity-40 transition"
            >
              + Row
            </button>
            <button
              type="button"
              disabled={bundle.mode === "own" && JSON.stringify(bundle.tiers) === JSON.stringify(HOUSE_TIERS)}
              onClick={() => choose("own", houseRows())}
              className="text-[11.5px] text-accent hover:underline disabled:opacity-40 disabled:no-underline"
            >
              Back to the house standard (2x 29%, 4x 50%)
            </button>
            {bundle.mode === "competitor" && canTake && !exactTiers(bundle.tiers, theirs) && (
              <button
                type="button"
                onClick={() => choose("competitor", theirs)}
                className="text-[11.5px] text-accent hover:underline"
              >
                Back to their numbers
              </button>
            )}
          </div>

          {note && (
            <p role="status" className="text-[11.5px] text-text-dim mt-2">
              {note}
            </p>
          )}
          {bundleProblems(bundle).map((p) => (
            <p key={p} className="text-[11.5px] text-danger mt-2">
              {p}
            </p>
          ))}
          {bundleWarnings(bundle, unit).map((w) => (
            <p key={w} className="text-[11.5px] text-warning mt-2">
              {w}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
