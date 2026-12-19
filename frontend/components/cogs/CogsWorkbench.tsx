"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, CogsOverview, CogsProduct, CogsTier } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import {
  SortDir,
  SortKey,
  sortProducts,
  storeLabel,
  storeSummaries,
} from "@/lib/cogsStores";
import {
  ApplyResult,
  CALC_TIME,
  CogsScope,
  ageLabel,
  answered,
  applyLine,
  createLatest,
  failed,
  firstScreen,
  overviewNotice,
  started,
} from "@/lib/cogsView";

/** Wat elke bundeltrede oplevert en kost.
 *
 *  Nodig omdat een productregel EEN percentage toont, terwijl de tredes ver
 *  uiteen kunnen lopen: los 36% en op de 4-pack 62%. De knop zit bovendien in
 *  Kaching en werkt per trede, dus zonder deze tabel weet je wel dat er iets
 *  mis is maar niet waar je moet zijn. */
function TierTable({
  tiers,
  currency,
  costBasis,
  money,
}: {
  tiers: CogsTier[];
  currency?: string | null;
  costBasis?: "gemeten" | "opgave";
  money: (v: number | null | undefined, cur?: string | null) => string;
}) {
  const suspect = tiers.some((t) => t.unit_suspect);
  return (
    <div className="rounded border border-border bg-bg">
      <table className="w-full text-[11.5px]">
        <thead className="text-text-dim">
          <tr>
            <th className="text-left font-medium px-2.5 py-1.5">Bundle</th>
            <th className="text-right font-medium px-2.5 py-1.5">Pack price</th>
            <th className="text-right font-medium px-2.5 py-1.5">Per unit</th>
            <th className="text-right font-medium px-2.5 py-1.5">Cost/unit</th>
            <th className="text-right font-medium px-2.5 py-1.5">COGS</th>
            <th className="text-right font-medium px-2.5 py-1.5">
              Pack should cost
            </th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((t) => (
            <tr key={t.units} className="border-t border-border">
              <td className="px-2.5 py-1.5">{t.units}×</td>
              <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                {money(t.tier_total, currency)}
              </td>
              <td className="px-2.5 py-1.5 text-right whitespace-nowrap text-text-dim">
                {money(t.price_per_unit, currency)}
              </td>
              <td className="px-2.5 py-1.5 text-right whitespace-nowrap text-text-dim">
                {money(t.cost_per_unit, currency)}
                {/* Geschat en gemeten mogen er niet hetzelfde uitzien. */}
                {!t.cost_measured && (
                  <span
                    className="ml-1 text-warning"
                    title="No cost measured for this tier — the single-unit cost was used instead."
                  >
                    ~
                  </span>
                )}
              </td>
              <td
                className={`px-2.5 py-1.5 text-right font-semibold whitespace-nowrap ${
                  t.over ? "text-danger" : "text-text"
                }`}
              >
                {t.pct.toLocaleString("nl-NL", { maximumFractionDigits: 1 })}%
              </td>
              <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                {t.needed_total != null ? (
                  <span title={`${money(t.needed_per_unit, currency)} per unit`}>
                    {money(t.needed_total, currency)}
                  </span>
                ) : (
                  <span className="text-text-faint">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10.5px] text-text-faint px-2.5 py-1.5 border-t border-border">
        {suspect ? (
          <>
            <strong className="text-warning">
              The supplier&apos;s unit does not match Shopify&apos;s here
            </strong>{" "}
            — the cost per unit could not be established, so no target is
            suggested. Give the real purchase price to fix it.
          </>
        ) : (
          <>
            These are Kaching tiers, so the lever is the tier price, not the
            Shopify price — raising the list price only moves the 1× row.
            {costBasis === "opgave" && (
              <>
                {" "}
                The purchase price here was supplied by hand, not measured.
              </>
            )}
          </>
        )}
      </p>
    </div>
  );
}

/** A column header you can click to sort on. The arrow shows the direction, so
 *  the operator can always see WHY the list is in this order. */
function Th({
  children,
  col,
  sort,
  onSort,
  align = "right",
}: {
  children: React.ReactNode;
  col: SortKey;
  sort: { key: SortKey; dir: SortDir };
  onSort: (k: SortKey) => void;
  align?: "left" | "right";
}) {
  const activeCol = sort.key === col;
  return (
    <th
      className={`font-medium px-3 py-2 ${align === "left" ? "text-left" : "text-right"}`}
      aria-sort={activeCol ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(col)}
        className={`hover:text-text transition-colors ${activeCol ? "text-text" : ""}`}
      >
        {children}
        <span className="ml-1 text-[10px]">
          {activeCol ? (sort.dir === "asc" ? "▲" : "▼") : "·"}
        </span>
      </button>
    </th>
  );
}

/** Margin watch: which products have a supplier cost eating too much of the
 *  selling price, and what price would bring them back to 30-40%.
 *
 *  Store-agnostic on purpose — it sits outside /fashion and /home-decor so it
 *  covers every store in one place, the way the research workbench does.
 *
 *  WARN, NEVER BLOCK: a suggestion is pre-filled but always editable, and
 *  nothing is written until the operator presses Apply on that row. */
export function CogsWorkbench() {
  // Elke periode heeft zijn eigen cijfers en meldingen. 5-dagen-cijfers onder een
  // menu dat al "120 dagen" zegt lezen als 120-dagen-cijfers.
  const [screen, setScreen] = useState(() => firstScreen<CogsOverview>());
  // Weekly werkt weer (2026-08-26). Het viel om doordat gunicorn op Render op
  // zijn STANDAARD --timeout van 30s draaide in plaats van de 120 uit de
  // Procfile: de sweep duurde 72s, dus de worker werd er middenin afgeschoten
  // (SystemExit uit handle_abort, wat langs elke `except Exception` glipt).
  // Opgelost met een gunicorn.conf.py in master-dashboard.
  // De tab opent nog steeds op de lichte scope, puur omdat minuten wachten bij
  // het openen van een tab niemand helpt; weekly is een bewuste keuze.
  const [scope, setScope] = useState<CogsScope>("daily");
  const { data, problem } = screen.windows[scope];
  const notice = overviewNotice(problem);
  const [onlyOver, setOnlyOver] = useState(true);
  // "" = alle winkels. De keuze blijft staan als de scope verandert,
  // zolang de winkel dan nog bestaat (zie de useEffect hieronder).
  const [store, setStore] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({
    key: "pct",
    dir: "desc",
  });
  const [edited, setEdited] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  /** Welke productregels hun bundeltredes tonen. */
  const [openTiers, setOpenTiers] = useState<Record<string, boolean>>({});
  /** Wat de laatste Apply per product deed; de rij telt zelf haar maten. */
  const [done, setDone] = useState<Record<string, ApplyResult | undefined>>({});

  // Anders blijft er "just now" staan op een tab die uren openligt.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Alleen het nieuwste verzoek mag het scherm veranderen. Terug naar 5 dagen
  // terwijl 120 dagen nog laadt is normaal; het late antwoord verving dan de
  // 5-dagen-cijfers.
  const [runLatest] = useState(createLatest);
  const load = useCallback(
    (s: CogsScope, force = false) =>
      runLatest(() => api.cogsOverview(s, force), {
        start: () => setScreen((v) => started(v, force)),
        done: (answer) => setScreen((v) => answered(v, s, answer)),
        fail: (e) => setScreen((v) => failed(v, s, e)),
      }),
    [runLatest]
  );

  useEffect(() => {
    void load(scope);
  }, [scope, load]);

  const products = useMemo(() => data?.products ?? [], [data]);

  // Een tab per winkel, met de winkels die WEL een inkoopprijs opleverden maar
  // geen producten -- anders leest "niets te melden" hetzelfde als "deze winkel
  // is niet gelezen".
  const stores = useMemo(
    () => storeSummaries(products, data?.stores_with_costs ?? []),
    [products, data]
  );

  // Verdwijnt de gekozen winkel na een scope-wissel, val dan terug op alle
  // winkels in plaats van een lege tabel te tonen die er gezond uitziet. Pas
  // oordelen als er cijfers zijn: tijdens het laden is elke lijst nog leeg.
  useEffect(() => {
    if (!data) return;
    if (store && !stores.some((s) => s.store === store)) setStore("");
  }, [data, stores, store]);

  const active = stores.find((s) => s.store === store) ?? null;

  // PRODUCTEN, niet varianten: acht maten van dezelfde jurk is een besluit.
  const rows = useMemo(() => {
    let all = products;
    if (store) all = all.filter((r) => r.store === store);
    if (onlyOver) all = all.filter((r) => r.over);
    return sortProducts(all, sort.key, sort.dir);
  }, [products, store, onlyOver, sort]);

  // Bedragen uit verschillende valuta's naast elkaar zijn niet te vergelijken.
  const mixedCurrency = useMemo(() => {
    const cur = new Set(rows.map((r) => r.currency).filter(Boolean));
    return cur.size > 1;
  }, [rows]);

  const toggleSort = (key: SortKey) =>
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === "desc" ? "asc" : "desc" }
        : // Namen lezen van A naar Z, cijfers met de ergste bovenaan.
          { key, dir: key === "title" || key === "store" ? "asc" : "desc" }
    );

  // Een rij is alles met dezelfde naam in een winkel: zo groepeert het rapport, in
  // elke periode. Daarom blijft Apply op slot als je tijdens het opslaan van periode
  // wisselt, en zie je overal wat er met de prijs is gedaan.
  const keyOf = (r: CogsProduct) =>
    `${r.store}:${(r.title || r.product_id || "").trim().toLowerCase()}`;

  const money = (v: number | null | undefined, cur?: string | null) =>
    v == null
      ? "—"
      : `${v.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ` ${cur}` : ""}`;

  /** Ratio the row WOULD have at the price currently typed in the box, so the
   *  operator sees the effect of their own number, not only of my suggestion. */
  const previewPct = (r: CogsProduct) => {
    const raw = edited[keyOf(r)];
    const p = raw ? Number(raw.replace(",", ".")) : r.suggested_price ?? null;
    if (!p || p <= 0) return null;
    // Altijd de volle prijs: er wordt geen BTW afgedragen (dropshipping).
    // Hier stond een netto-omrekening die op nul stond maar wel kon gaan
    // rekenen zodra `vat` ooit gevuld raakte -- dan zou de preview iets
    // anders tonen dan de bron uitrekent. De bron kent die weg niet meer.
    const basis = p;
    return (r.cost / basis) * 100;
  };

  const apply = async (r: CogsProduct) => {
    const k = keyOf(r);
    const raw = edited[k] ?? String(r.suggested_price ?? "");
    const price = Number(raw.replace(",", "."));
    const report = (result?: Partial<ApplyResult>) =>
      setDone((d) => ({
        ...d,
        [k]: result && {
          price: money(price, r.currency),
          sent: r.variants.map((v) => v.variant_id),
          updated: [],
          error: "failed",
          ...result,
        },
      }));
    if (!price || price <= 0) {
      report({ error: "enter a price first" });
      return;
    }
    // Keep the struck-through price in step: raising only `price` shrinks the
    // discount or makes the badge vanish. Scale it by the same factor.
    let compareAt: number | undefined;
    if (r.compare_at && r.compare_at > r.price) {
      compareAt =
        r.suggested_price && price === r.suggested_price && r.suggested_compare_at
          ? r.suggested_compare_at
          : Math.ceil((r.compare_at / r.price) * price);
    }
    setBusy((b) => ({ ...b, [k]: true }));
    report();
    try {
      // Elke maat krijgt dezelfde prijs — dat is hoe het assortiment is opgezet.
      const res = await api.pricingApply(
        r.store,
        r.variants.map((v) => ({
          variant_id: v.variant_id,
          price,
          compare_at_price: compareAt,
        }))
      );
      report({
        updated: (res.results ?? []).map((v) => v.variant_id),
        error: res.errors?.[0]?.error ?? "failed",
      });
    } catch (e) {
      report({ error: e instanceof Error ? e.message : "failed" });
    } finally {
      setBusy((b) => ({ ...b, [k]: false }));
    }
  };

  // Een blik zonder cijfers haalt de oude niet weg. Dan hoort erbij te staan dat
  // het de oude zijn.
  const kept = data
    ? " — the numbers below are the last ones that did come through."
    : "";

  const alertCount = (store ? products.filter((r) => r.store === store) : products)
    .filter((r) => r.over).length;

  // Opnieuw kijken, niet opnieuw rekenen: de pagina herladen zet je terug op 5
  // dagen, en Recalculate begint weer van voren af aan.
  const checkAgain = (
    <button
      type="button"
      onClick={() => void load(scope)}
      disabled={!!screen.loading}
      className="text-accent hover:underline disabled:opacity-50"
    >
      {screen.loading === "look" ? "Checking…" : "Check again"}
    </button>
  );

  return (
    <div className="min-h-screen bg-bg text-text">
      <div className="sticky top-0 z-10 bg-bg/95 backdrop-blur border-b border-border">
        <div className="max-w-7xl mx-auto px-5 py-3 flex items-center gap-4">
          <Link href="/" className="text-[13px] text-accent hover:underline whitespace-nowrap">
            ← Dashboard
          </Link>
          <div className="flex-1">
            <h1 className="text-[15px] font-semibold">Margin watch</h1>
            <p className="text-[11.5px] text-text-dim">
              {store
                ? `Supplier cost versus the current selling price — ${storeLabel(store)}.`
                : "Supplier cost versus the current selling price, across every store."}
            </p>
          </div>
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as CogsScope)}
            className="text-[12px] bg-surface border border-border rounded px-2 py-1"
          >
            <option value="daily">Just sold (5 days)</option>
            <option value="weekly">
              {`All recently sold (120 days) — can take ${CALC_TIME.weekly}`}
            </option>
          </select>
          {/* De tab leest een opslag, dus "Refresh" moet echt opnieuw laten
              rekenen -- anders zou de knop dezelfde oude cijfers teruggeven en
              lijken alsof er niets aan de hand is. Bij 120 dagen duurt dat
              minuten; vandaar de tekst. */}
          <Button
            variant="secondary"
            onClick={() => void load(scope, true)}
            disabled={!!screen.loading}
            title={`Recalculate from scratch. Takes ${CALC_TIME.daily} for 5 days, ${CALC_TIME.weekly} for 120 days.`}
          >
            {screen.loading === "recalculate" ? "Recalculating…" : "Recalculate"}
          </Button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-5 py-5">
        {/* A link that isn't set up must never look like "nothing to report". */}
        {notice === "not-connected" && (
          <p className="text-[12.5px] rounded-md border border-warning/40 bg-warning/10 px-3 py-2 mb-4">
            <strong>Not connected yet.</strong> {problem?.error}
            {kept ||
              " — until then this page cannot tell you whether any product is over the threshold."}
          </p>
        )}
        {/* Nog geen cijfers omdat de eerste berekening loopt is geen storing. */}
        {notice === "calculating" && (
          <p className="text-[12.5px] rounded-md border border-accent/30 bg-accent/10 px-3 py-2 mb-4">
            <strong>Still calculating.</strong> {problem?.error} {checkAgain}
          </p>
        )}
        {notice === "failed" && (
          <p className="text-[12.5px] rounded-md border border-danger/40 bg-danger/10 text-danger px-3 py-2 mb-4">
            <strong>Could not read the source:</strong> {problem?.error}
            {problem?.detail ? ` — ${problem.detail}` : ""}
            {kept} {checkAgain}
          </p>
        )}

        {/* Verandert er een percentage zonder dat prijs of inkoop wijzigde, dan
            hoort daar een verklaring bij te staan -- niet in een release-notitie
            maar op het scherm zelf. */}
        {rows.some((r) => r.price_basis === "realised") && (
          <p className="text-[11.5px] text-text-dim mb-3">
            Rows marked <em>on what was paid</em> are judged on the price
            customers actually paid, not the price in Shopify. The Light Supplier
            runs Kaching bundle deals, so buying more drops the price per unit and
            the list price flatters the margin. Hover a row to see the ladder and
            how many orders it is based on.{" "}
            <strong>
              Raising the list price is not the only lever here.
            </strong>{" "}
            The suggestion assumes the bundle stays the same percentage of the
            list price, which is what the orders show today — so it can come out
            near double. Tightening the bundle deal itself often costs less
            volume than that.
          </p>
        )}

        {/* Een tab per winkel. De bedragen staan in de valuta van de winkel, dus
            per winkel kijken is hier de normale manier van werken -- niet een
            extra filter bovenop een gemengde lijst. */}
        {/* Een ophaal die maar deels lukte MOET je zien. De cijfers kunnen dan
            te gunstig zijn, want een ontbrekende periode kan juist de laatst
            bekende inkoopprijs bevatten. Zonder deze regel leest een half
            rapport als een gezond rapport. */}
        {/* De cijfers komen uit een opslag. Hoe oud ze zijn hoort dus altijd op
            het scherm: anders leest een uur oud rapport als "zo net gemeten". */}
        {data?.generated_at && (
          <p className="text-[11.5px] text-text-dim mb-3 flex flex-wrap items-center gap-x-2">
            <span>
              Figures from{" "}
              <span title={data.generated_at} className={data.stale ? "text-warning" : ""}>
                {ageLabel(data.generated_at, now)}
              </span>
              .
            </span>
            {data.refreshing && !problem && (
              <span>
                A fresh calculation is running now; that can take {CALC_TIME[scope]}.{" "}
                {checkAgain}
              </span>
            )}
            {!data.refreshing && data.stale && (
              <span>Past its refresh window; press Recalculate for current numbers.</span>
            )}
          </p>
        )}

        {/* Twee verschillende dingen, bewust apart: hoe oud de cijfers zijn, en
            of het BIJWERKEN nog werkt. Een mislukte verversing mag niet
            verstopt raken achter cijfers die er prima uitzien. */}
        {data?.refresh_error && (
          <p className="text-[12.5px] rounded-md border border-warning/40 bg-warning/10 px-3 py-2 mb-4">
            <strong>The last refresh failed.</strong> The numbers below are the
            last ones that did come through. {data.refresh_error}
            {data.refresh_error_at ? ` (${data.refresh_error_at})` : ""}
          </p>
        )}

        {typeof data?.stats?.stale === "string" && (
          <p className="text-[12.5px] rounded-md border border-warning/40 bg-warning/10 px-3 py-2 mb-4">
            <strong>These figures are not complete.</strong> {data.stats.stale}
          </p>
        )}

        {data && stores.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-3" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={store === ""}
              onClick={() => setStore("")}
              className={`text-[12px] rounded-md px-2.5 py-1 border transition-colors ${
                store === ""
                  ? "border-accent bg-accent/10 text-text font-medium"
                  : "border-border text-text-dim hover:text-text"
              }`}
            >
              All stores
              <span className="ml-1.5 text-[11px] text-text-dim">
                {products.filter((r) => r.over).length}/{products.length}
              </span>
            </button>
            {stores.map((s) => (
              <button
                key={s.store}
                type="button"
                role="tab"
                aria-selected={store === s.store}
                onClick={() => setStore(s.store)}
                className={`text-[12px] rounded-md px-2.5 py-1 border transition-colors ${
                  store === s.store
                    ? "border-accent bg-accent/10 text-text font-medium"
                    : "border-border text-text-dim hover:text-text"
                }`}
              >
                {s.label}
                <span
                  className={`ml-1.5 text-[11px] ${
                    s.over > 0 ? "text-danger" : "text-text-dim"
                  }`}
                >
                  {s.over}/{s.total}
                </span>
                {s.allEstimated && (
                  <span
                    className="ml-1 text-[10px] text-warning"
                    title="Every figure for this store is derived from the Finnish quote for the same product."
                  >
                    ~
                  </span>
                )}
                {s.total === 0 && (
                  <span
                    className="ml-1 text-[10px] text-warning"
                    title="A supplier quote came in for this store, but no product could be judged — check rather than assume it is fine."
                  >
                    !
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Silence is not approval: een winkel die wel een inkoopprijs opleverde
            maar geen enkel beoordeeld product moet dat zelf zeggen. */}
        {active && active.total === 0 && (
          <p className="text-[12.5px] rounded-md border border-warning/40 bg-warning/10 px-3 py-2 mb-4">
            <strong>{active.label} produced no judgeable product.</strong> A
            supplier quote did come in for this store, so this is not the same as
            &quot;nothing is over the threshold&quot; — the current selling price
            could not be matched. Worth a look before you treat it as fine.
          </p>
        )}

        {data && (
          <div className="flex flex-wrap items-center gap-4 mb-4 text-[12px] text-text-dim">
            <span>
              <strong className="text-text">{alertCount}</strong> over 40%
              {active ? ` in ${active.label}` : ""}
            </span>
            <span>
              {data.counted ?? 0} variant(s) with a known cost
            </span>
            {(data.estimated_rows ?? 0) > 0 && (
              <span title="DK/FR run through Fillbox, which reports no per-product cost. These use the Finnish quote for the same product — an estimate, not a measurement.">
                {data.estimated_rows} estimated from FI
              </span>
            )}
            {(data.unknown_count ?? 0) > 0 && (
              <span title="Sold, but we could not read a current price for them">
                {data.unknown_count} not judged
              </span>
            )}
            {data.stats?.geen_toewijsbare_quote ? (
              <span title="Orders with several items where the supplier cost could not be attributed to one product — skipped rather than guessed">
                {data.stats.geen_toewijsbare_quote} order line(s) without an
                attributable cost
              </span>
            ) : null}
            <label className="flex items-center gap-1.5 ml-auto cursor-pointer">
              <input
                type="checkbox"
                checked={onlyOver}
                onChange={(e) => setOnlyOver(e.target.checked)}
                className="accent-accent"
              />
              Only show products over 40%
            </label>
          </div>
        )}

        {mixedCurrency && (
          <p className="text-[11.5px] text-text-dim mb-3">
            This view mixes currencies ({[...new Set(rows.map((r) => r.currency).filter(Boolean))].join(", ")}),
            so the money columns are not comparable between rows — only the COGS
            percentage is. Pick a store above to compare amounts.
          </p>
        )}

        {Object.keys(data?.price_errors ?? {}).length > 0 && (
          <p className="text-[11.5px] text-text-dim mb-3">
            Could not read prices for:{" "}
            {Object.entries(data!.price_errors!)
              .map(([s, e]) => `${s.toUpperCase()} (${e})`)
              .join(", ")}
          </p>
        )}

        {screen.loading && !data && !problem ? (
          <p className="text-[12.5px] text-text-faint">
            Loading…
            {scope === "weekly" &&
              ` This can take ${CALC_TIME.weekly}. You can go back to 5 days while it runs.`}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-[12.5px] text-text-faint">
            {data
              ? onlyOver
                ? `No product is over 40% right now${active ? ` in ${active.label}` : ""}.`
                : `Nothing with a known cost in this window${active ? ` for ${active.label}` : ""}.`
              : ""}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-[12.5px]">
              <thead className="bg-surface text-text-dim">
                <tr>
                  <Th sort={sort} onSort={toggleSort} col="title" align="left">
                    Product
                  </Th>
                  {!store && (
                    <Th sort={sort} onSort={toggleSort} col="store" align="left">
                      Store
                    </Th>
                  )}
                  <Th sort={sort} onSort={toggleSort} col="cost">
                    Cost
                  </Th>
                  <Th sort={sort} onSort={toggleSort} col="price">
                    Price
                  </Th>
                  <Th sort={sort} onSort={toggleSort} col="pct">
                    COGS
                  </Th>
                  <th className="text-right font-medium px-3 py-2">New price</th>
                  <th className="text-right font-medium px-3 py-2">Becomes</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.flatMap((r) => {
                  const k = keyOf(r);
                  const preview = previewPct(r);
                  const value = edited[k] ?? (r.suggested_price ?? "").toString();
                  const result = applyLine(done[k], r.variants.map((v) => v.variant_id));
                  return [
                    <tr key={k} className="border-t border-border align-middle">
                      <td className="px-3 py-2">
                        <div className="font-medium flex items-center gap-1.5">
                          {r.shopify_title || r.title}
                          {/* Alleen waar er echt tredes zijn: de meeste
                              producten hebben geen bundel. */}
                          {(r.tiers?.length ?? 0) > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setOpenTiers((s) => ({ ...s, [k]: !s[k] }))
                              }
                              className="text-[11px] text-accent hover:underline"
                              aria-expanded={!!openTiers[k]}
                              title="Show what each bundle tier earns and costs"
                            >
                              {openTiers[k] ? "\u25be" : "\u25b8"} {r.tiers!.length} tiers
                              {(r.tiers_over?.length ?? 0) > 0 && (
                                <span className="text-danger">
                                  {" "}
                                  ({r.tiers_over!.length} over)
                                </span>
                              )}
                            </button>
                          )}
                        </div>
                        <div className="text-[11px] text-text-dim">
                          {r.variant_count > 1 ? `${r.variant_count} sizes` : ""}
                          {r.variant_count > 1 && r.seen ? " · " : ""}
                          {r.seen ? `${r.seen}× sold` : ""}
                          {r.estimated && (
                            <span
                              className="ml-1.5 px-1.5 py-0.5 rounded bg-warning/20 text-warning font-medium"
                              title={r.estimate_basis ?? "Derived from the Finnish quote for the same product"}
                            >
                              estimated
                            </span>
                          )}
                        </div>
                      </td>
                      {!store && (
                        <td className="px-3 py-2 whitespace-nowrap text-text-dim">
                          {storeLabel(r.store)}
                        </td>
                      )}
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {money(r.cost, r.currency)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {money(r.price, r.currency)}
                        {r.price_varies && (
                          <span
                            className="text-[10.5px] text-text-dim"
                            title={`Sizes range up to ${money(r.price_max, r.currency)}. We judge the lowest price — that is the tightest margin.`}
                          >
                            {" "}–{money(r.price_max, r.currency)}
                          </span>
                        )}
                        {r.compare_at ? (
                          <div className="text-[10.5px] text-text-dim line-through">
                            {money(r.compare_at, r.currency)}
                          </div>
                        ) : null}
                        {/* Wat er ECHT binnenkwam. Zonder deze regel verandert
                            het percentage zonder zichtbare reden: bij een
                            bundeldeal betaalt de klant minder dan de lijstprijs,
                            en dan vleit de lijstprijs de marge. */}
                        {r.price_basis === "realised" && r.realised_price != null && (
                          <div
                            className="text-[10.5px] text-warning"
                            title={
                              (r.staffel
                                ? Object.entries(r.staffel)
                                    .map(([n, p]) => `${n}× → ${p}`)
                                    .join("  ·  ") + "  —  "
                                : "") +
                              `measured over ${r.realised_orders ?? "?"} orders`
                            }
                          >
                            actually {money(r.realised_price, r.currency)}
                          </div>
                        )}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${
                          r.over ? "text-danger" : "text-text"
                        }`}
                      >
                        {r.pct.toLocaleString("nl-NL", { maximumFractionDigits: 1 })}%
                        {r.price_basis === "realised" && (
                          <div
                            className="text-[10px] font-normal text-text-dim"
                            title={`On the list price it would read ${r.pct_list ?? "?"}%. Bundle deals mean customers pay less, so the list price flatters the margin.`}
                          >
                            on what was paid
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          value={value}
                          onChange={(e) =>
                            setEdited((s) => ({ ...s, [k]: e.target.value }))
                          }
                          inputMode="decimal"
                          placeholder="—"
                          className="w-24 text-right bg-surface border border-border rounded px-2 py-1"
                        />
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-text-dim">
                        {preview != null
                          ? `${preview.toLocaleString("nl-NL", { maximumFractionDigits: 1 })}%`
                          : "—"}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <Button
                          variant="secondary"
                          onClick={() => void apply(r)}
                          disabled={!!busy[k]}
                        >
                          {busy[k] ? "Saving…" : "Apply"}
                        </Button>
                        {result && (
                          <div
                            className={`text-[10.5px] mt-1 ${
                              result.startsWith("✓") ? "text-text-dim" : "text-danger"
                            }`}
                          >
                            {result}
                          </div>
                        )}
                      </td>
                    </tr>,
                    openTiers[k] && (r.tiers?.length ?? 0) > 1 ? (
                      <tr key={`${k}-tiers`} className="bg-surface/50">
                        <td colSpan={store ? 6 : 7} className="px-3 pb-3 pt-0">
                          <TierTable
                            tiers={r.tiers!}
                            currency={r.currency}
                            costBasis={r.cost_basis}
                            money={money}
                          />
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-[11px] text-text-faint mt-4 max-w-3xl">
          Cost comes from the accepted supplier quote in ServicePoints, matched to
          the exact Shopify variant. Rows marked <em>estimated</em> are Vionna
          DK/FR: those run through Fillbox, which reports no per-product cost, so
          they borrow the Finnish quote for the same product (converted to DKK
          where needed). Treat those as an indication, not a measurement. Percentages are on the gross price (no VAT is
          remitted). Products that have never sold have no quote, so they cannot
          appear here. Raising a price also raises the struck-through was-price by
          the same factor, so the discount stays intact.
        </p>
      </div>
    </div>
  );
}
