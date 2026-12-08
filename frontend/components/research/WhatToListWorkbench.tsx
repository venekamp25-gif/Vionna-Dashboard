"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, DiscoverLive, isSessionExpired, WtlStore, WtlStoresResponse } from "@/lib/api";
import { StoreKey, STORE_CONFIG, STORE_KEYS } from "@/lib/store";
import { Button } from "@/components/ui/Button";

type TypeRow = NonNullable<Awaited<ReturnType<typeof api.whatToList>>["types"]>[number];
type Seasonality = TypeRow["seasonality"];

type StoreResult = {
  count?: number;
  types?: TypeRow[];
  recentTotal?: number;
  recentWindowDays?: number;
  cacheAgeSeconds?: number;
  fromCache?: boolean;
  /** false = the brand/menswear cleaner fell open; the keyword pills are raw. */
  cleanOk?: boolean;
  cleanWhy?: string;
  audienceDropped?: number;
  error?: string;
  notConfigured?: boolean;
};

function agoText(seconds: number): string {
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_FULL = ["", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function monthNum(name?: string): number {
  return name ? MONTHS.indexOf(name) + 1 : 0;
}

type Bucket = "now" | "soon" | "evergreen" | "off";

function bucketOf(s: Seasonality): Bucket {
  if (!s?.seasonal || !s.peak_month || !s.push_from_month) return "evergreen";
  const now = new Date().getMonth() + 1;
  const push = monthNum(s.push_from_month);
  const peak = monthNum(s.peak_month);
  if (!push || !peak) return "evergreen";
  const inWindow = push <= peak ? now >= push && now <= peak : now >= push || now <= peak;
  if (inWindow) return "now";
  return ((push - now) + 12) % 12 <= 2 ? "soon" : "off";
}

function seasonText(s: Seasonality): string {
  if (s?.seasonal && s.peak_month) return `peak ${s.peak_month} → start ${s.push_from_month}`;
  if (s?.trend && s.trend !== "flat") return s.trend === "rising" ? "↑ rising demand" : "↓ falling demand";
  return "in demand all year";
}

/** The reasoning behind a recommendation: when to push it, and how saturated the
 *  category already is (total live + how many added in the last 45 days). */
function why(t: TypeRow): { season: string; tone: string; stock: string } {
  const b = (t.bucket ?? bucketOf(t.seasonality)) as Bucket;
  const s = t.seasonality;
  const season =
    b === "now"
      ? `in season now${s?.peak_month ? ` (peak ${s.peak_month})` : ""}`
      : b === "soon"
        ? `season starts ${s?.push_from_month ?? "soon"}${s?.peak_month ? ` → peak ${s.peak_month}` : ""}`
        : b === "evergreen"
          ? "in demand all year"
          : `out of season${s?.peak_month ? ` (peak ${s.peak_month})` : ""}`;
  const tone = b === "now" ? "text-green-600 dark:text-green-400" : b === "soon" ? "text-amber-500" : "text-text-dim";
  const live = (t.total_live ?? 0).toLocaleString("en-US");
  const r = t.recent_listed ?? 0;
  const stock = `${live} live · ${r === 0 ? "none added recently" : `${r} added in last 45d`}`;
  return { season, tone, stock };
}

const BUCKETS: { key: Bucket; title: string; tone: string }[] = [
  { key: "now", title: "🟢 In season now", tone: "text-green-600 dark:text-green-400" },
  { key: "soon", title: "🟡 Coming up", tone: "text-amber-500" },
  { key: "evergreen", title: "⚪ Evergreen", tone: "text-text-dim" },
  { key: "off", title: "⚫ Off-season", tone: "text-text-faint" },
];

/** Section shell: numbered step, title, one-line explanation, optional action row —
 *  every step gets the same calm, spacious card so the page reads top-to-bottom. */
function Section({
  id,
  step,
  title,
  intro,
  children,
}: {
  id?: string;
  step?: string;
  title: string;
  intro: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="bg-bg-elev border border-border rounded-2xl p-6 lg:p-8">
      <div className="flex items-start gap-4 mb-6">
        {step && (
          <div className="shrink-0 w-9 h-9 rounded-full bg-[var(--accent-soft)] text-accent text-[15px] font-bold flex items-center justify-center">
            {step}
          </div>
        )}
        <div>
          <h2 className="text-[16px] font-semibold text-text">{title}</h2>
          <p className="text-[12.5px] text-text-dim mt-1 leading-relaxed max-w-3xl">{intro}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

/**
 * Full-screen "What to list" research workbench (own browser tab).
 * The complete flow, one calm section per step:
 * ① product types (season + catalogue gaps) → ② stores (local traffic) →
 * ③ products (their bestsellers) → Import (opens the dashboard prefilled).
 */
export function WhatToListWorkbench() {
  // Alle markten standaard aan: je wilt weten wat je in ELKE winkel kunt listen,
  // niet alleen in Denemarken.
  const [selectedStores, setSelectedStores] = useState<StoreKey[]>(["dk", "fr", "fi"]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Partial<Record<StoreKey, StoreResult>> | null>(null);
  // Markets whose what-to-list call is still running (results land per market).
  const [pendingStores, setPendingStores] = useState<StoreKey[]>([]);
  const [viewStore, setViewStore] = useState<StoreKey>("dk");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [showMethod, setShowMethod] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [competitorDomain, setCompetitorDomain] = useState("");
  const [scan, setScan] = useState<Awaited<ReturnType<typeof api.bestsellerScan>> | null>(null);
  const [scanning, setScanning] = useState(false);
  const [movers, setMovers] = useState<Awaited<ReturnType<typeof api.bestsellerMovers>> | null>(null);
  const [moversLoading, setMoversLoading] = useState(false);
  const [moversErr, setMoversErr] = useState<string | null>(null);

  const [funnelType, setFunnelType] = useState<TypeRow | null>(null);
  const [wtlStores, setWtlStores] = useState<Awaited<ReturnType<typeof api.wtlStores>> | null>(null);
  const [storesLoading, setStoresLoading] = useState(false);
  // Waarom er geen lijst is. Zonder dit onderscheid toonde een 401 op het
  // gepoorte /api/wtl_stores (7 dec 2026) de tekst "No known competitor stores
  // yet" -- een STORING als OORDEEL, en nog een vertrouwenwekkend oordeel ook:
  // je zou een winkel gaan toevoegen die er al lang in staat.
  const [storesErr, setStoresErr] = useState<string | null>(null);
  // Sommige markten mislukt en andere niet? Dan is de lijst niet fout maar
  // INCOMPLEET, en dat moet erbij staan voor je 'm als volledig leest.
  const [storesPartial, setStoresPartial] = useState<string | null>(null);
  // UIT by default: dit is de SOURCING-lat (>=50k lokale bezoekers). Die eist in
  // DK ~77k bezoekers om de omzetdrempel te halen — per definitie een gevestigd
  // merk. Als weergavefilter verborg hij precies de dropshippers die je zoekt.
  const [onlyEnough, setOnlyEnough] = useState(false);
  // Worklist controls. Both filters default OFF — warn-never-block: nothing is
  // hidden unless the operator asks for it.
  const [storeSort, setStoreSort] = useState<"score" | "new" | "stale">("score");
  const [hideEmpty, setHideEmpty] = useState(false);
  // AAN by default (venek 2026-07-21): stores je al wegklikte ("Later" /
  // "Not for us") horen niet steeds terug te komen; untick de checkbox om ze
  // terug te zien (nooit verwijderd, alleen verborgen).
  const [hideMarked, setHideMarked] = useState(true);
  const [onlyDropshippers, setOnlyDropshippers] = useState(true);
  const [trafficRefreshing, setTrafficRefreshing] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [discoverMsg, setDiscoverMsg] = useState<string | null>(null);
  // De CSV's gaan sinds de poort van 7 dec via een fetch-met-token in plaats van
  // een <a href>. Daarom hebben ze hier een eigen bezig/fout-staat nodig: een
  // mislukte download is nu een melding op de pagina, geen lege tab.
  const [csvBusy, setCsvBusy] = useState<"stores" | "products" | "bestsellers" | null>(null);
  // De traffic-refresh had geen eigen melding; zie refreshTraffic.
  const [trafficMsg, setTrafficMsg] = useState<string | null>(null);

  const [csvMsg, setCsvMsg] = useState<string | null>(null);

  const downloadCsv = async (
    what: "stores" | "products" | "bestsellers",
    opts?: { category?: string; onlyOk?: boolean; domain?: string },
  ) => {
    setCsvBusy(what);
    setCsvMsg(null);
    try {
      await api.downloadWtlExport(what, funnelMarket, opts);
    } catch (e) {
      setCsvMsg(`✕ CSV mislukt: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setCsvBusy(null);
    }
  };

  // Live progress of a discovery run: found stores appear here one by one while
  // the job runs (the old version showed nothing for up to 10 minutes).
  const [discoverLive, setDiscoverLive] = useState<DiscoverLive | null>(null);
  const [discoverPhase, setDiscoverPhase] = useState<string | null>(null);
  // ON by default: a store the niche check says is NOT womenswear (home, sport,
  // beauty…) is hidden. Unchecked stores stay visible — unknown ≠ no.
  const [hideNonFashion, setHideNonFashion] = useState(true);
  // ON by default (venek 2026-09-29: "only stores with real traffic and products"):
  // a store you never imported from whose MEASURED traffic is under the discovery
  // bar is hidden. Not measured yet = stays visible (unknown ≠ no).
  const [hideSmall, setHideSmall] = useState(true);
  const [nicheChecking, setNicheChecking] = useState(false);
  const [nicheMsg, setNicheMsg] = useState<string | null>(null);
  const [addDomain, setAddDomain] = useState("");
  const [addMsg, setAddMsg] = useState<string | null>(null);
  const [scanStore, setScanStore] = useState<WtlStore | null>(null);
  const [onlyType, setOnlyType] = useState(true);

  const moversStore = selectedStores[0] ?? "dk";
  useEffect(() => {
    setMoversLoading(true);
    api.bestsellerMovers(moversStore)
      .then((r) => {
        setMovers(r);
        setMoversErr(null);
      })
      // Ook hier: /api/bestseller_movers is sinds 7 dec gepoort, dus "kon niet"
      // kan "log opnieuw in" betekenen. Dat staat er dan.
      .catch((e: unknown) => {
        setMovers(null);
        setMoversErr(e instanceof Error ? e.message : null);
      })
      .finally(() => setMoversLoading(false));
  }, [moversStore]);

  const funnelMarket: StoreKey = results ? viewStore : (selectedStores[0] ?? "dk");
  // Welke markten toont de stores-stap? Standaard alle drie — je wilt weten wat
  // er te halen valt in élke winkel, niet alleen in Denemarken.
  const [storeMarkets, setStoreMarkets] = useState<StoreKey[]>(["dk", "fr", "fi"]);
  const storeMarketsKey = storeMarkets.join(",");

  /** Haalt de gekozen markten op en voegt ze samen op domein. Dezelfde winkel
   *  kan in meerdere landen bestaan met eigen lokale bezoekersaantallen; we
   *  tonen 'm één keer, op zijn STERKSTE markt, met de andere als chip. */
  // Overlapping loads (a background refresh racing a click) must not let an
  // OLDER response overwrite a newer one: only the latest call may commit.
  const loadSeq = useRef(0);
  const loadStores = useCallback(async (markets: StoreKey[], opts?: { quiet?: boolean }) => {
    const seq = ++loadSeq.current;
    // quiet = background refresh (a discovery run just added a store): keep the
    // list on screen instead of flashing it to "Loading stores…" every poll.
    if (!opts?.quiet) setStoresLoading(true);
    const fouten: unknown[] = [];
    try {
      const per = await Promise.all(
        markets.map((m) =>
          api
            .wtlStores(m)
            .then((r) => ({ m, r }))
            .catch((e: unknown) => {
              fouten.push(e);
              return null;
            })
        )
      );
      if (seq !== loadSeq.current) return; // a newer load is in flight or done
      const ok = per.filter(Boolean) as { m: StoreKey; r: WtlStoresResponse }[];
      if (ok.length === 0) {
        setWtlStores(null);
        setStoresPartial(null);
        // Geen enkele markt antwoordde: zeg WAT er mis is. isSessionExpired
        // geeft de "ververs en log opnieuw in"-tekst; anders de melding van de
        // server zelf, want die is al in mensentaal.
        const e = fouten[0];
        setStoresErr(
          e instanceof Error
            ? e.message
            : "Could not load the competitor stores. Try reloading this page."
        );
        return;
      }
      setStoresErr(null);
      setStoresPartial(
        fouten.length > 0
          ? `${fouten.length} of ${markets.length} markets did not answer — this list is incomplete.`
          : null
      );
      const byDomain = new Map<string, WtlStore & { _market: StoreKey; _also: StoreKey[] }>();
      for (const { m, r } of ok) {
        for (const st of r.stores ?? []) {
          const prev = byDomain.get(st.domain);
          if (!prev) {
            byDomain.set(st.domain, { ...st, _market: m, _also: [] });
          } else if (st.score > prev.score) {
            // sterkere markt wint; de vorige wordt een 'ook in'-chip
            byDomain.set(st.domain, {
              ...st,
              _market: m,
              _also: [...prev._also, prev._market].filter((x) => x !== m),
            });
          } else if (!prev._also.includes(m)) {
            prev._also.push(m);
          }
        }
      }
      const base = ok[0].r;
      setWtlStores({
        ...base,
        country: markets.length > 1 ? "its market" : base.country,
        traffic_missing: ok.reduce((n, x) => n + (x.r.traffic_missing ?? 0), 0),
        verdicts_missing: ok.reduce((n, x) => n + (x.r.verdicts_missing ?? 0), 0),
        stores: [...byDomain.values()],
      });
    } finally {
      setStoresLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStores(storeMarkets);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeMarketsKey]);

  const scrollToId = (id: string) =>
    window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);

  const canRun = selectedStores.length > 0 && !busy;

  const toggleStore = (s: StoreKey) => {
    if (busy) return; // a mid-run toggle would wipe the markets that already landed
    setSelectedStores((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));
    if (results) {
      setResults(null);
      setError(null);
    }
  };

  const run = async (force = false) => {
    if (selectedStores.length === 0) return;
    setBusy(true);
    setError(null);
    setResults(null);
    setShowAll(false);
    setPendingStores(selectedStores);
    try {
      // Each market lands as soon as ITS call returns — DK no longer waits for
      // the slowest of FR/FI before anything is shown.
      let first = true;
      await Promise.all(
        selectedStores.map(async (s) => {
          let v: StoreResult;
          try {
            const r = await api.whatToList({ store: s, force });
            v = !r.configured
              ? { notConfigured: true }
              : {
                  count: r.count ?? 0,
                  types: r.types ?? [],
                  recentTotal: r.recent_total,
                  recentWindowDays: r.recent_window_days,
                  fromCache: r.from_cache,
                  cacheAgeSeconds: r.cache_age_seconds,
                  cleanOk: r.clean_ok,
                  cleanWhy: r.clean_why,
                  audienceDropped: r.audience_dropped,
                };
          } catch (e) {
            v = { error: e instanceof Error ? e.message : "failed" };
          }
          setResults((prev) => ({ ...(prev ?? {}), [s]: v }));
          setPendingStores((prev) => prev.filter((x) => x !== s));
          if (first) {
            first = false;
            setViewStore(s);
          }
        })
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Research failed");
    } finally {
      setBusy(false);
    }
  };

  /** Eén poll-ronde op een achtergrondjob.
   *
   *  null = even geen contact (blip, of de server is herstart) — de lussen
   *  hieronder tellen die missers en melden het na vijf. Een VERLOPEN SESSIE
   *  gooit wel door: dan heeft wachten geen zin en moet je het zien, want
   *  /api/catalog_job/status is sinds 7 dec gepoort. Zonder dit onderscheid
   *  bleef de traffic-lus vijf minuten stil draaien op een 401. */
  const pollJob = (id: string) =>
    api.metaJobStatus(id).catch((e: unknown) => {
      if (isSessionExpired(e)) throw e;
      return null;
    });

  const refreshTraffic = async () => {
    setTrafficRefreshing(true);
    setTrafficMsg(null);
    try {
      const start = await api.wtlStoresRefresh();
      if (!start.job_id) throw new Error(start.error || "could not start");
      // Deze lus was de enige zonder missers-teller: hij draaide 120 x 2,5 s =
      // vijf minuten stil door en laadde daarna gewoon de lijst opnieuw. Met de
      // poort op de job-status (7 dec) zou een dode sessie precies dat worden:
      // vijf minuten spinner en geen woord. Nu vijf missers en een melding.
      let misses = 0;
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        const j = await pollJob(start.job_id);
        if (!j) {
          if (++misses >= 5) {
            setTrafficMsg("\u26a0 Lost contact with the job (server restarted?) — press Refresh traffic again");
            return;
          }
          continue;
        }
        misses = 0;
        if (j.status !== "running") break;
      }
      await loadStores(storeMarkets);
    } catch (e) {
      setTrafficMsg(`\u2715 ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTrafficRefreshing(false);
    }
  };

  const [classifying, setClassifying] = useState(false);
  const [classifyMsg, setClassifyMsg] = useState<string | null>(null);
  /** Dropship-check for stores without a fresh verdict (shipping policy + brand signals). */
  const classifyStores = async () => {
    setClassifying(true);
    setClassifyMsg(null);
    try {
      const start = await api.wtlStoresClassify(10);
      if (!start.job_id) throw new Error(start.error || "could not start");
      let summary = "";
      let status = "";
      let finished = false;
      let misses = 0;
      for (let i = 0; i < 400; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const j = await pollJob(start.job_id);
        if (!j) {
          if (++misses >= 5) {
            setClassifyMsg("⚠ Lost contact with the job (server restarted?) — press Verify again");
            return;
          }
          continue;
        }
        misses = 0;
        if (j.status !== "running") {
          summary = j.summary || j.errors?.[0] || "";
          status = j.status || "";
          finished = true;
          break;
        }
      }
      // Only claim success once the job actually reported completion. The loop
      // caps at 20 min; a job still running past that must NOT read as "✓ done"
      // (that would show a green tick for an unfinished run). The backend flags a
      // round that resolved nothing as "warning" — surface that too.
      if (!finished) {
        setClassifyMsg("⏳ Still running — check back in a minute");
      } else if (status === "error") {
        setClassifyMsg(`⚠ ${summary || "verification failed"}`);
      } else {
        setClassifyMsg(
          summary ? `${status === "warning" ? "⚠" : "✓"} ${summary}` : "✓ done",
        );
      }
      await loadStores(storeMarkets);
    } catch (e) {
      setClassifyMsg(e instanceof Error ? e.message : "failed");
    } finally {
      setClassifying(false);
    }
  };

  /** Hunt for UNKNOWN local womenswear stores, server-side: stores similar to
   *  your proven sources (DataForSEO) + rotating Google searches → one
   *  products.json check per candidate → dropship gate. Found stores stream
   *  into `discoverLive` while the job runs; the stores list reloads as they
   *  get added. */
  const discoverStores = async () => {
    setDiscovering(true);
    setDiscoverMsg(null);
    setDiscoverLive(null);
    setDiscoverPhase("starting…");
    try {
      const start = await api.wtlDiscover(storeMarkets);
      if (!start.job_id) throw new Error(start.error || "could not start");
      let summary = "";
      let finished = false;
      let failed = false;
      let lastAdded = 0;
      // Up to 40 min (the dropship gate is ~1 min per found store, 4 in
      // parallel). Poll every 2.5 s; the list below fills as rows arrive.
      let misses = 0;
      for (let i = 0; i < 960; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        const j = await pollJob(start.job_id);
        if (!j) {
          // A blip is fine; a job the server no longer knows (restart) is not —
          // don't sit on "Discovering…" for 40 minutes.
          if (++misses >= 5) {
            setDiscoverMsg("⚠ Lost contact with the job (server restarted?) — press Discover again");
            return;
          }
          continue;
        }
        misses = 0;
        if (j.live) setDiscoverLive(j.live);
        setDiscoverPhase(j.phase ?? null);
        const added = (j.live?.found ?? []).filter((r) => r.status.startsWith("added")).length;
        if (added > lastAdded) {
          lastAdded = added;
          void loadStores(storeMarkets, { quiet: true }); // new store → show it, without flashing the list
        }
        if (j.status !== "running") {
          summary = j.summary || j.errors?.[0] || "";
          finished = true;
          failed = j.status === "error";
          break;
        }
      }
      setDiscoverMsg(
        !finished
          ? "⏳ Still running — found stores keep appearing in the list"
          : failed
            ? `⚠ ${summary || "discovery failed"}`
            : summary
              ? `✓ ${summary}`
              : "✓ done"
      );
      await loadStores(storeMarkets);
    } catch (e) {
      setDiscoverMsg(e instanceof Error ? e.message : "failed");
    } finally {
      setDiscovering(false);
      setDiscoverPhase(null);
    }
  };

  /** Niche check (womenswear or not) for stores without a fresh verdict — one
   *  products.json call per store, a few minutes for the whole pool. */
  const checkNiche = async () => {
    setNicheChecking(true);
    setNicheMsg(null);
    try {
      const start = await api.wtlStoresNiche(150);
      if (!start.job_id) throw new Error(start.error || "could not start");
      let summary = "";
      let finished = false;
      let failed = false;
      let misses = 0;
      for (let i = 0; i < 240; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        const j = await pollJob(start.job_id);
        if (!j) {
          if (++misses >= 5) {
            setNicheMsg("⚠ Lost contact with the job (server restarted?) — press Check niche again");
            return;
          }
          continue;
        }
        misses = 0;
        if (j.status !== "running") {
          summary = j.summary || j.errors?.[0] || "";
          finished = true;
          failed = j.status === "error";
          break;
        }
      }
      setNicheMsg(
        !finished
          ? "⏳ Still running — reload in a minute"
          : failed
            ? `⚠ ${summary || "niche check failed"}`
            : `✓ ${summary || "done"}`
      );
      await loadStores(storeMarkets);
    } catch (e) {
      setNicheMsg(e instanceof Error ? e.message : "failed");
    } finally {
      setNicheChecking(false);
    }
  };

  const addStore = async () => {
    const d = addDomain.trim();
    if (!d) return;
    setAddMsg(null);
    try {
      const r = await api.wtlStoreAdd(d);
      if (r.error) {
        setAddMsg(r.error);
        return;
      }
      setAddDomain("");
      // The store IS added in every case — a warning only qualifies it.
      setAddMsg(
        r.warning
          ? `✓ ${r.domain} added — ⚠ ${r.warning}`
          : `✓ ${r.domain} added${r.niche?.status === "yes" ? " (womenswear ✓)" : ""} — press "Update traffic" to fetch its visitors`
      );
      await loadStores(storeMarkets);
    } catch (e) {
      setAddMsg(e instanceof Error ? e.message : "failed");
    }
  };

  /** Hand-off to the dashboard: open it in a new tab with the URL prefilled. */
  const importProduct = (url: string) => {
    // /fashion, NOT "/" — "/" is the portal picker; InputStep reads ?import= there.
    window.open(`/fashion?import=${encodeURIComponent(url)}`, "_blank");
  };

  /** Mark a store (or clear it). Warn-never-block: a marked store is dimmed and
   *  sorted down, never removed. */
  const markStore = async (domain: string, mark: "skip" | "later" | null) => {
    try {
      await api.wtlStoreMark(domain, mark, mark === "later" ? { days: 14 } : undefined);
      await loadStores(storeMarkets);
    } catch (e) {
      alert(`Could not save that: ${e instanceof Error ? e.message : e}`);
    }
  };

  const runScan = async (domain?: string, force = false, fromStore?: WtlStore) => {
    const d = (domain ?? competitorDomain).trim();
    if (!d) return;
    if (domain) setCompetitorDomain(domain);
    setScanStore(fromStore ?? (wtlStores?.stores ?? []).find((s) => s.domain === d) ?? null);
    setScanning(true);
    setScan(null);
    scrollToId("step-products");
    // Stamp "looked at" up front: last_import only moves on a PUBLISH, so a visit
    // that finds nothing would otherwise leave no trace and the store keeps
    // resurfacing. Fire-and-forget — never let this block the scan.
    void api.wtlStoreOpened(d).catch(() => {});
    try {
      setScan(await api.bestsellerScan(d, force));
      // The scan just refreshed the cache, so the worklist counts changed.
      void loadStores(storeMarkets);
    } catch (e) {
      setScan({ ok: false, blocked: e instanceof Error ? e.message : "scan failed" });
    } finally {
      setScanning(false);
    }
  };

  const copyText = (text: string, tag: string) => {
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    setCopied(tag);
    window.setTimeout(() => setCopied((c) => (c === tag ? null : c)), 1200);
  };

  const resultStores = results ? (STORE_KEYS.filter((s) => results[s]) as StoreKey[]) : [];
  const active = results?.[viewStore];
  const allTypes = active?.types ?? [];
  const recommended = allTypes.filter((t) => t.recommended);
  const fmt = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-US");

  const grouped: Record<Bucket, TypeRow[]> = { now: [], soon: [], evergreen: [], off: [] };
  allTypes.forEach((t) => grouped[(t.bucket ?? bucketOf(t.seasonality)) as Bucket].push(t));

  const bestsellerUrl = (() => {
    const d = competitorDomain.trim();
    if (!d) return "";
    const host = d.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/\/+$/, "");
    if (!host || !host.includes(".")) return "";
    return `https://${host}/collections/all?q=&sort_by=best-selling`;
  })();

  const keywordPills = (t: TypeRow) => (
    <div className="flex flex-wrap gap-1.5 mt-2.5">
      {t.keywords.map((k, i) => (
        <button
          key={i}
          type="button"
          title={`${fmt(k.volume)}/mo — click to copy`}
          onClick={() => copyText(k.keyword, `${t.seed}:${k.keyword}`)}
          className="group inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-border bg-bg-elev-2 text-[11px] text-text-dim hover:border-accent transition"
        >
          <span>{k.keyword}</span>
          <span className="text-text-faint tabular-nums">{fmt(k.volume)}</span>
          <span className="text-text-faint opacity-0 group-hover:opacity-100">
            {copied === `${t.seed}:${k.keyword}` ? "✓" : "⧉"}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen">
      {/* Sticky top bar */}
      <div className="sticky top-0 z-40 bg-bg/90 backdrop-blur border-b border-border">
        <div className="max-w-7xl mx-auto px-6 lg:px-10 h-14 flex items-center gap-4">
          <span className="text-[15px] font-semibold text-text">🔎 Product research</span>
          <nav className="hidden md:flex items-center gap-1 text-[12px] text-text-dim">
            {[
              ["step-types", "① Product types"],
              ["step-stores", "② Stores"],
              ["step-products", "③ Products"],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => scrollToId(id)}
                className="px-2.5 py-1 rounded-md hover:bg-bg-elev-2 hover:text-text transition"
              >
                {label}
              </button>
            ))}
          </nav>
          <span className="flex-1" />
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-text-faint mr-1">Market:</span>
            {STORE_KEYS.map((s) => {
              const on = selectedStores.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => toggleStore(s)}
                  aria-pressed={on}
                  className={`px-2.5 h-8 rounded-[10px] text-[12px] border transition ${
                    on ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-border text-text-dim hover:border-border-hover"
                  }`}
                >
                  {STORE_CONFIG[s].label.replace("Store ", "")}
                </button>
              );
            })}
          </div>
          <a href="/" className="text-[12px] text-accent hover:underline whitespace-nowrap">
            ← Dashboard
          </a>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 lg:px-10 py-8 space-y-8">
        {/* Intro / run */}
        <section className="bg-bg-elev border border-border rounded-2xl p-6 lg:p-8">
          <div className="flex flex-col lg:flex-row lg:items-center gap-5">
            <div className="flex-1">
              <h1 className="text-[19px] font-semibold text-text">What to list</h1>
              <p className="text-[13px] text-text-dim mt-1.5 leading-relaxed max-w-3xl">
                The full research flow in one place: <strong>① product types</strong> (season + your catalogue gaps) →{" "}
                <strong>② stores</strong> (competitors with real local traffic) → <strong>③ products</strong> (their
                bestsellers) → <strong>Import</strong>. Pick your market top-right and start below.{" "}
                <button type="button" onClick={() => setShowMethod((v) => !v)} className="text-accent hover:underline">
                  {showMethod ? "Hide the method ▲" : "Show the full method ▼"}
                </button>
              </p>
            </div>
            <div className="shrink-0 flex flex-col items-start lg:items-end gap-2">
              <Button variant="primary" onClick={() => void run()} disabled={!canRun}>
                {busy ? "Working…" : `Recommend what to list${selectedStores.length > 1 ? ` (${selectedStores.length})` : ""}`}
              </Button>
              <p className="text-[11px] text-text-faint max-w-[260px] lg:text-right">
                ~15–25s and ~$0.25 research budget per market. Saved for 12 hours — reopening is free.
              </p>
            </div>
          </div>

          {showMethod && (
            <div className="mt-5 text-[12.5px] text-text-dim leading-relaxed bg-bg-elev-2 rounded-[12px] px-5 py-4 border border-border space-y-1.5 max-w-3xl">
              <div className="font-semibold text-text">The product-research method (5 steps)</div>
              <ol className="list-decimal list-inside space-y-1.5">
                <li>
                  <strong>Find high-volume keywords</strong> — 20,000+ monthly searches.{" "}
                  <span className="text-accent">✔ Automatic.</span>
                </li>
                <li>
                  <strong>Check the season</strong> — Google-Trends-style curves; start ~5 weeks before the uptrend.{" "}
                  <span className="text-accent">✔ Automatic.</span>
                </li>
                <li>
                  <strong>Find big competitors</strong> — stores with 50,000+ visitors/month.{" "}
                  <span className="text-accent">✔ Step ② below.</span>
                </li>
                <li>
                  <strong>Check their bestsellers</strong> — page 1 of their best-selling collection.{" "}
                  <span className="text-accent">✔ Step ③ below.</span>
                </li>
                <li>
                  <strong>Import the winner</strong> — one click, the import screen opens prefilled.
                </li>
              </ol>
            </div>
          )}
        </section>

        {/* ① Product types */}
        <Section
          id="step-types"
          step="①"
          title="Product types — what to list next"
          intro={
            <>
              Ranked for the season that&apos;s coming up and what you haven&apos;t listed much lately. Each card names
              a product type (local search word in brackets); the keywords under it show why. Press{" "}
              <strong>Find stores →</strong> on a type to continue the flow.
            </>
          }
        >
          {error && <p className="text-[13px] text-danger">{error}</p>}
          {busy && pendingStores.length > 0 && (
            <p className="text-[13px] text-text-faint">
              Checking {pendingStores.map((s) => STORE_CONFIG[s].label).join(", ")} — demand, season and recent
              listings… each market shows up as soon as it is done.
            </p>
          )}
          {!results && !busy && !error && (
            <p className="text-[13px] text-text-faint">
              No research yet — press <strong>Recommend what to list</strong> at the top.
            </p>
          )}

          {results && resultStores.length > 0 && (
            <>
              {resultStores.length > 1 && (
                <div className="flex items-center gap-1 mb-5 border-b border-border">
                  {resultStores.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setViewStore(s)}
                      className={`px-3.5 py-2 text-[12.5px] -mb-px border-b-2 transition ${
                        viewStore === s ? "border-accent text-accent" : "border-transparent text-text-dim hover:text-text"
                      }`}
                    >
                      {STORE_CONFIG[s].label}
                    </button>
                  ))}
                </div>
              )}

              {active?.notConfigured ? (
                <p className="text-[13px] text-danger">
                  DataForSEO isn&apos;t set up yet — add your API credentials in Settings to use this.
                </p>
              ) : active?.error ? (
                <p className="text-[13px] text-danger">{active.error}</p>
              ) : active ? (
                <div className="space-y-5">
                  <div className="flex items-center gap-3 flex-wrap text-[12px] text-text-dim">
                    <span>
                      Today is <strong className="text-text">{MONTH_FULL[new Date().getMonth() + 1]}</strong> · ranked
                      for <strong className="text-text">{STORE_CONFIG[viewStore].label}</strong>
                      {typeof active.recentTotal === "number" && (
                        <> · last {active.recentWindowDays ?? 45} days: {active.recentTotal} products listed</>
                      )}
                    </span>
                    <span className="text-text-faint">
                      {active.fromCache && typeof active.cacheAgeSeconds === "number"
                        ? `Saved result · updated ${agoText(active.cacheAgeSeconds)}`
                        : "Fresh scan · just updated"}
                    </span>
                    <button
                      type="button"
                      onClick={() => void run(true)}
                      disabled={busy}
                      className="text-[11px] text-accent hover:underline disabled:opacity-50"
                      title="Run a new paid scan for the selected market(s)"
                    >
                      ↻ Refresh
                    </button>
                  </div>

                  {active.cleanOk === false && (
                    <p className="text-[11.5px] text-amber-600 dark:text-amber-400 mb-3 leading-relaxed">
                      ⚠ The brand / menswear filter could not run for this market ({active.cleanWhy || "unknown"}),
                      so the keyword pills below are unfiltered — brand names and men&apos;s items may be in. Press
                      ↻ Refresh to retry.
                    </p>
                  )}
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    {recommended.map((t, i) => {
                      const w = why(t);
                      return (
                        <div key={t.seed} className="rounded-[14px] border border-border bg-bg-elev-2 px-5 py-4 flex gap-4">
                          <div className="shrink-0 w-7 h-7 rounded-full bg-[var(--accent-soft)] text-accent text-[13px] font-semibold flex items-center justify-center mt-0.5">
                            {i + 1}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-baseline gap-2 flex-wrap">
                              <span className="text-[14px] font-semibold text-text">{t.label}</span>
                              <span className="text-[11px] text-text-faint">({t.seed})</span>
                              <span className="text-[11px] text-text-dim tabular-nums">· up to {fmt(t.volume)}/mo</span>
                              {t.meets_doc_volume && (
                                <span
                                  className="text-[10px] font-semibold text-green-600 dark:text-green-400"
                                  title="Meets the research doc's step-1 bar: ≥ 20,000 monthly searches"
                                >
                                  ✓ 20k+
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] mt-1 flex items-center gap-1.5 flex-wrap">
                              <span className={w.tone}>● {w.season}</span>
                              <span className="text-text-faint">·</span>
                              <span className="text-text-faint">{w.stock}</span>
                            </div>
                            {keywordPills(t)}
                          </div>
                          <div className="shrink-0 self-center">
                            <Button
                              variant={funnelType?.seed === t.seed ? "primary" : "secondary"}
                              size="sm"
                              onClick={() => {
                                setFunnelType(t);
                                setOnlyType(true);
                                scrollToId("step-stores");
                              }}
                              title="Step 2: see which competitor stores in this market have enough local traffic — then open their bestsellers for this type"
                            >
                              Find stores →
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <p className="text-[11.5px] text-text-faint leading-relaxed max-w-3xl">
                    Ranked by demand + season timing, minus how saturated the category already is (total products live
                    + how many you added in the last 45 days). Keyword numbers are monthly searches.
                  </p>

                  <div className="border-t border-border pt-4">
                    <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[12px] text-accent hover:underline">
                      {showAll ? "Hide all types by season ▲" : `Show all ${allTypes.length} types by season ▼`}
                    </button>
                    {showAll && (
                      <div className="space-y-4 mt-4">
                        {BUCKETS.map(({ key, title, tone }) => {
                          const list = grouped[key];
                          if (list.length === 0) return null;
                          return (
                            <div key={key}>
                              <h3 className={`text-[12px] font-semibold ${tone} mb-2`}>
                                {title} <span className="text-text-faint font-normal">({list.length})</span>
                              </h3>
                              <div className="flex flex-wrap gap-1.5">
                                {list.map((t) => (
                                  <span
                                    key={t.seed}
                                    title={`${seasonText(t.seasonality)} · ${t.total_live ?? 0} live · ${t.recent_listed ?? 0} added in last 45d`}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-border bg-bg-elev-2 text-[11px] text-text-dim"
                                  >
                                    {t.recommended && <span className="text-amber-500">★</span>}
                                    <span className="text-text">{t.label}</span>
                                    <span className="text-text-faint">({t.seed})</span>
                                    <span className="text-text-faint tabular-nums">{fmt(t.volume)}</span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </Section>

        {/* Trending at competitors */}
        <Section
          title="📈 Trending at your competitors"
          intro={
            <>
              Products that are <strong>new</strong> on a known competitor&apos;s bestseller page or{" "}
              <strong>climbed 5+ spots</strong> in the last week — strong signals they&apos;re selling right now.
              Ranked like the recommendation above; products you already imported are hidden.
            </>
          }
        >
          {moversLoading ? (
            <p className="text-[12px] text-text-faint">Checking competitor bestseller pages… (~10s)</p>
          ) : !movers ? (
            <p className="text-[12px] text-text-faint">
              {moversErr ?? "Couldn't check right now — try reloading this page."}
            </p>
          ) : movers.movers.length === 0 ? (
            <p className="text-[12px] text-text-faint">
              No new risers this week ({movers.checked} stores checked).
              {movers.baseline.length > 0 && (
                <> First baseline saved for {movers.baseline.length} store{movers.baseline.length === 1 ? "" : "s"} — risers show up from next week.</>
              )}
            </p>
          ) : (
            (() => {
              const order: string[] = [];
              const byCat: Record<string, typeof movers.movers> = {};
              movers.movers.forEach((m) => {
                if (!byCat[m.category]) {
                  byCat[m.category] = [];
                  order.push(m.category);
                }
                byCat[m.category].push(m);
              });
              const seasonLabel: Record<string, { text: string; tone: string }> = {
                now: { text: "● in season now", tone: "text-green-600 dark:text-green-400" },
                soon: { text: "● season coming up", tone: "text-amber-500" },
                evergreen: { text: "in demand all year", tone: "text-text-dim" },
                off: { text: "off-season", tone: "text-text-faint" },
              };
              return (
                <div className="space-y-5">
                  {order.map((cat) => {
                    const ctx = movers.category_context?.[cat];
                    const season = ctx?.bucket ? seasonLabel[ctx.bucket] : null;
                    return (
                      <div key={cat}>
                        <div className="flex items-baseline gap-2 flex-wrap mb-2">
                          <span className="text-[13px] font-semibold text-text capitalize">{cat}</span>
                          {season && <span className={`text-[11px] ${season.tone}`}>{season.text}</span>}
                          {ctx && (
                            <span className="text-[11px] text-text-faint">
                              {ctx.live} live · {ctx.recent === 0 ? "none added" : `${ctx.recent} added`} in last 45d
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-3">
                          {byCat[cat].map((m) => (
                            <a
                              key={`${m.domain}:${m.handle}`}
                              href={m.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`${m.title} — ${m.signal === "new" ? `new at #${m.position}` : `#${m.old_position} → #${m.position}`} at ${m.domain}`}
                              className="rounded-[12px] border border-border bg-bg-elev-2 overflow-hidden hover:border-accent transition group relative"
                            >
                              <span
                                className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                  m.signal === "new" ? "bg-accent text-on-accent" : "bg-amber-500 text-white"
                                }`}
                              >
                                {m.signal === "new" ? `NEW #${m.position}` : `↑ +${(m.old_position ?? 0) - m.position} → #${m.position}`}
                              </span>
                              {m.image ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={m.image} alt="" className="w-full h-32 object-cover" loading="lazy" />
                              ) : (
                                <div className="w-full h-32 bg-bg-elev" />
                              )}
                              <div className="px-2.5 py-2">
                                <div className="text-[11px] text-text truncate group-hover:text-accent">{m.title}</div>
                                <div className="text-[10px] text-text-faint truncate">{m.domain}</div>
                              </div>
                            </a>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {movers.season_source !== "what_to_list" && (
                    <p className="text-[11px] text-text-faint">
                      Tip: run <strong>Recommend what to list</strong> first — then this ranking also uses each
                      type&apos;s season timing (now it only uses your catalogue gaps).
                    </p>
                  )}
                </div>
              );
            })()
          )}
        </Section>

        {/* ② Stores */}
        <Section
          id="step-stores"
          step="②"
          title={`Stores — competitors with real traffic in ${STORE_CONFIG[funnelMarket].label}`}
          intro={
            <>
              Competitor stores ranked by a <strong>0-100 score</strong>: SimilarWeb visitors{" "}
              <strong>inside this market&apos;s country</strong>
              {wtlStores?.country ? ` (${wtlStores.country})` : ""} as the backbone, plus bonuses for a rising trend,
              proven import source and a truly local player. The research bar: <strong>≥ 50,000 local visitors/month</strong>.
              Every store also gets the import-gate&apos;s <strong>dropship-verdict</strong> (shipping policy +
              brand signals) — big traffic does NOT mean it&apos;s a dropshipper. Pick a store to open its
              bestsellers{funnelType ? " for your chosen type" : ""}.
            </>
          }
        >
          {funnelType && (
            <div className="mb-4">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-accent/50 bg-[var(--accent-soft)] text-[12px] text-accent">
                Looking for: <strong>{funnelType.label}</strong>
                <button type="button" onClick={() => setFunnelType(null)} className="hover:text-text" title="Clear the chosen type">
                  ✕
                </button>
              </span>
            </div>
          )}

          <div className="flex items-center gap-x-4 gap-y-2 flex-wrap mb-4 text-[11.5px]">
            <label className="flex items-center gap-1.5 text-text-dim cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyEnough}
                onChange={(e) => setOnlyEnough(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Only stores with enough local traffic (≥{((wtlStores?.min_local ?? 50000) / 1000).toFixed(0)}k/mo)
            </label>
            <label className="flex items-center gap-1.5 text-text-dim cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideEmpty}
                onChange={(e) => setHideEmpty(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span title="Only hides stores we actually scanned and found nothing new in. Never-scanned stores always stay visible.">
                Hide stores with nothing new
              </span>
            </label>
            <label className="flex items-center gap-1.5 text-text-dim cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideMarked}
                onChange={(e) => setHideMarked(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              Hide marked
            </label>
            <label className="flex items-center gap-1.5 text-text-dim cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyDropshippers}
                onChange={(e) => setOnlyDropshippers(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span title="Hides stores the import-gate PROVED are not dropshippers (own stock / real brand). Stores that haven't been checked yet stay visible with a 'not checked' chip — press “🛡 Verify dropshippers” to classify them.">
                Hide proven brands
              </span>
            </label>
            <label className="flex items-center gap-1.5 text-text-dim cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideNonFashion}
                onChange={(e) => setHideNonFashion(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span title="Hides stores whose catalogue sample PROVED they don't sell womenswear (home, sport, beauty, menswear…). Unchecked stores stay visible with a 'niche not checked' chip — press “🧵 Check niche” to classify them.">
                Hide non-fashion
              </span>
            </label>
            <label className="flex items-center gap-1.5 text-text-dim cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideSmall}
                onChange={(e) => setHideSmall(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              <span
                title={`Hides stores you never imported from whose measured SimilarWeb traffic is under ${(
                  wtlStores?.gd_min_visits ?? 3000
                ).toLocaleString("en")} visits/month (or who are unknown to SimilarWeb). Stores without a traffic measurement yet stay visible — press “Update traffic”. Stores you imported from always stay.`}
              >
                Hide small stores
              </span>
            </label>
            <span className="flex items-center gap-1 text-text-dim">
              Markets
              {(["dk", "fr", "fi"] as StoreKey[]).map((m) => {
                const on = storeMarkets.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      setStoreMarkets((prev) =>
                        prev.includes(m)
                          ? prev.length > 1
                            ? prev.filter((x) => x !== m)
                            : prev
                          : [...prev, m]
                      )
                    }
                    className={`px-1.5 h-6 rounded-md border text-[11px] transition ${
                      on
                        ? "border-accent bg-accent/10 text-accent"
                        : "border-border text-text-faint hover:border-border-hover"
                    }`}
                    title={`${STORE_CONFIG[m].label} — click to ${on ? "hide" : "show"}`}
                  >
                    {STORE_CONFIG[m].label}
                  </button>
                );
              })}
            </span>
            <label className="flex items-center gap-1.5 text-text-dim">
              Sort
              <select
                value={storeSort}
                onChange={(e) => setStoreSort(e.target.value as "score" | "new" | "stale")}
                className="h-7 px-1.5 rounded-md bg-bg-elev-2 border border-border text-[11.5px] text-text focus:outline-none focus:border-accent"
              >
                <option value="score">Score</option>
                <option value="new">Most new products</option>
                <option value="stale">Longest untouched</option>
              </select>
            </label>
            <span className="flex-1" />
            {wtlStores && wtlStores.traffic_missing > 0 && (
              <span className="text-text-faint">{wtlStores.traffic_missing} without traffic data yet</span>
            )}
            {wtlStores?.apify_configured && (
              <>
                <button
                  type="button"
                  onClick={() => void refreshTraffic()}
                  disabled={trafficRefreshing}
                  className="text-accent hover:underline disabled:opacity-50"
                  title="Fetch fresh SimilarWeb numbers for stores whose data is missing or older than a week (~1-3 min)"
                >
                  {trafficRefreshing ? "Updating traffic… (~2 min)" : "↻ Update traffic"}
                </button>
                <button
                  type="button"
                  onClick={() => void discoverStores()}
                  disabled={discovering}
                  className="text-accent hover:underline disabled:opacity-50"
                  title="Hunt for local womenswear stores we DON'T know yet: stores similar to your proven sources (DataForSEO) + rotating Google searches → one catalogue check per candidate (Shopify + locality + womenswear) → dropship gate. Found stores appear below as they pass, usually within a minute; the full run takes longer because the dropship check is ~1 min per store."
                >
                  {discovering ? "Discovering… (first results in ~1 min)" : "🔍 Discover new stores"}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void classifyStores()}
              disabled={classifying}
              className="text-accent hover:underline disabled:opacity-50"
              title="Run the import-gate check (shipping policy + brand signals) for stores that haven't been verified yet — the verdict chip appears on each card. Slow (~1 min per store), runs in the background."
            >
              {classifying
                ? "Verifying dropshippers…"
                : `🛡 Verify dropshippers${(wtlStores?.verdicts_missing ?? 0) > 0 ? ` (${wtlStores?.verdicts_missing})` : ""}`}
            </button>
            <button
              type="button"
              onClick={() => void checkNiche()}
              disabled={nicheChecking}
              className="text-accent hover:underline disabled:opacity-50"
              title="Check what each unchecked store actually sells (one catalogue sample per store): womenswear, or home / sport / beauty / menswear… Non-fashion stores get a red chip and are hidden by the “hide non-fashion” filter. A few minutes for the whole list, runs in the background."
            >
              {nicheChecking
                ? "Checking niche…"
                : `🧵 Check niche${(wtlStores?.niche_missing ?? 0) > 0 ? ` (${wtlStores?.niche_missing})` : ""}`}
            </button>
            <button
              type="button"
              onClick={() => void downloadCsv("stores", { onlyOk: false })}
              disabled={csvBusy !== null}
              className="text-accent hover:underline disabled:opacity-50"
              title="Download the full ranked store list (score, exact local/total visits, trend) as a CSV for Excel / Google Sheets"
            >
              {csvBusy === "stores" ? "Downloading…" : "⬇ Stores CSV"}
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadCsv("products", {
                  category: funnelType?.category ?? undefined,
                  onlyOk: onlyEnough,
                })
              }
              disabled={csvBusy !== null}
              className="text-accent hover:underline disabled:opacity-50"
              title={`Download the WORK LIST: every qualifying store × its bestsellers${funnelType ? ` (only ${funnelType.label})` : ""} — empty Status column, already-imported flags and product URLs. First download can take ~1 min.`}
            >
              {csvBusy === "products" ? "Downloading…" : "⬇ Work list CSV"}
            </button>
          </div>

          {trafficMsg && <p className="text-[11.5px] text-red-400 mb-3">{trafficMsg}</p>}
          {csvMsg && <p className="text-[11.5px] text-red-400 mb-3">{csvMsg}</p>}
          {discoverMsg && <p className="text-[11.5px] text-text-dim mb-3">{discoverMsg}</p>}
          {nicheMsg && <p className="text-[11.5px] text-text-dim mb-3">{nicheMsg}</p>}
          {(discovering || discoverLive) && (
            <div className="mb-4 rounded-[12px] border border-border bg-bg-elev-2 px-4 py-3">
              <div className="flex items-baseline gap-2 flex-wrap text-[11.5px] text-text-dim">
                <strong className="text-text">
                  {discovering ? "Discovering…" : "Last discovery run"}
                </strong>
                {discovering && discoverPhase && <span>· {discoverPhase}</span>}
                {discoverLive && (
                  <span>
                    · {discoverLive.candidates} new candidates checked
                    {discoverLive.known_or_seen > 0 && <> · {discoverLive.known_or_seen} results already known</>}
                    {Object.keys(discoverLive.sources).length > 0 && (
                      <>
                        {" "}
                        · from{" "}
                        {Object.entries(discoverLive.sources)
                          .map(([k, n]) => `${k === "competitors" ? "similar stores" : "Google"} ${n}`)
                          .join(", ")}
                      </>
                    )}
                  </span>
                )}
              </div>
              {discoverLive && discoverLive.found.length === 0 ? (
                <p className="text-[11.5px] text-text-faint mt-1.5">
                  {discovering
                    ? "Checking candidates — a store appears here the moment it passes the Shopify, catalogue (60+ products), locality and womenswear checks, then gets its traffic measured."
                    : "No new womenswear stores with real traffic and a real catalogue passed the checks this run."}
                </p>
              ) : discoverLive ? (
                <ul className="mt-2 space-y-1">
                  {discoverLive.found.map((r) => {
                    const tone =
                      r.status === "added"
                        ? "text-green-600 dark:text-green-400"
                        : r.status === "added_unverified"
                          ? "text-amber-500"
                          : r.status === "checking" || r.status === "checking_traffic"
                            ? "text-text-dim"
                            : "text-text-faint line-through";
                    const label =
                      r.status === "checking_traffic"
                        ? "checking traffic…"
                        : r.status === "checking"
                        ? `${r.visits ? `${r.visits.toLocaleString("en")} visits/mo · ` : ""}checking shipping policy…`
                        : r.status === "added"
                          ? `added ✓ dropshipper${r.overlap_matches ? " (supplier-catalog overlap)" : ""}${
                              r.visits ? ` · ${r.visits.toLocaleString("en")} visits/mo` : ""
                            }`
                          : r.status === "added_unverified"
                            ? "added — dropship status unconfirmed"
                            : r.status === "rejected"
                              ? `rejected: ${r.reason ?? "brand / own stock"}`
                              : r.status === "gated"
                                ? `not added: ${r.reason ?? "cap"}`
                                : `error: ${r.reason ?? ""}`;
                    return (
                      <li key={`${r.domain}|${r.market}`} className="text-[11.5px] flex items-baseline gap-2 flex-wrap">
                        <a
                          href={`https://${r.domain}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-accent hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {r.domain}
                        </a>
                        <span className="text-text-faint uppercase text-[10px]">{r.market}</span>
                        <span className={tone}>{label}</span>
                        {r.niche?.reason && (
                          <span className="text-text-faint" title={r.niche.reason}>
                            · {r.niche.reason}
                          </span>
                        )}
                        <span className="text-text-faint" title={`Found via: ${r.term}`}>
                          · {r.source === "competitors" ? "similar to a known store" : "Google"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          )}
          {classifyMsg && <p className="text-[11.5px] text-text-dim mb-3">{classifyMsg}</p>}

          {storesPartial && <p className="text-[11.5px] text-amber-400 mb-2">{storesPartial}</p>}
          {storesLoading ? (
            <p className="text-[12px] text-text-faint">Loading stores…</p>
          ) : storesErr ? (
            <p className="text-[12px] text-amber-400">{storesErr}</p>
          ) : !wtlStores || wtlStores.stores.length === 0 ? (
            <p className="text-[12px] text-text-faint">No known competitor stores yet — add one below.</p>
          ) : (
            (() => {
              // A store counts as a confirmed dropshipper once its verdict says so, or an
              // employee found its products on AliExpress despite a different verdict.
              const isDropshipper = (s: WtlStore) =>
                s.verdict?.override === "ali-verified" || s.verdict?.label === "Dropshipper";
              // "Alleen dropshippers" verbergt BEWEZEN niet-dropshippers, niet het
              // ongecontroleerde. Anders verdwijnen 24 winkels die misschien juist
              // wél goed zijn — je ziet ze met een 'niet gecheckt'-chip.
              const isConfirmedNotDropshipper = (s: WtlStore) =>
                !isDropshipper(s) &&
                (s.verdict?.label === "Eigen voorraad" || s.verdict?.label === "Mogelijk eigen merk");
              // Small = never imported from AND traffic measured (a cache entry exists)
              // below the discovery bar — incl. 0 = unknown to SimilarWeb. A store
              // without any measurement yet is NOT small: we just don't know.
              const minVisits = wtlStores.gd_min_visits ?? 3000;
              const isMeasuredSmall = (s: WtlStore) =>
                s.products === 0 && s.traffic_age_days !== null && s.total_visits < minVisits;
              const passesBase = (s: WtlStore) =>
                // Both opt-in. "0 new" only hides stores we ACTUALLY scanned —
                // never-scanned ones (bs_new_count === null) always stay visible.
                (!hideEmpty || s.bs_new_count === null || s.bs_new_count > 0) &&
                (!hideMarked || !s.mark) &&
                (!onlyDropshippers || !isConfirmedNotDropshipper(s)) &&
                // Only a PROVEN non-fashion store is hidden; unchecked/unknown stays.
                (!hideNonFashion || s.niche?.status !== "no") &&
                (!hideSmall || !isMeasuredSmall(s));
              const sortStores = (arr: WtlStore[]) =>
                arr.slice().sort((a, b) => {
                  // Marked stores always sink, whatever the sort.
                  const am = a.mark ? 1 : 0;
                  const bm = b.mark ? 1 : 0;
                  if (am !== bm) return am - bm;
                  if (storeSort === "new") {
                    // Unscanned sort as -1: below stores with real finds, above
                    // stores proven empty — they're an unknown, not a dead end.
                    const av = a.bs_new_count ?? -1;
                    const bv = b.bs_new_count ?? -1;
                    if (av !== bv) return bv - av;
                    return b.score - a.score;
                  }
                  if (storeSort === "stale") {
                    const at = a.last_opened_at ? Date.parse(a.last_opened_at) : 0;
                    const bt = b.last_opened_at ? Date.parse(b.last_opened_at) : 0;
                    if (at !== bt) return at - bt; // longest-unopened first
                    return b.score - a.score;
                  }
                  return 0; // 'score' = keep the backend order
                });
              // The ≥50k traffic bar is a brand-detector: dropshippers are small
              // stores that almost never clear it, so "enough traffic" ∩ "hide
              // proven brands" collapses to the 2-3 big outliers. Never leave the
              // operator staring at 2 cards — if the traffic gate would gut the
              // list below this floor, drop it (keep the number as a per-store
              // badge) and rank everything by score instead.
              const MIN_VISIBLE = 12;
              const withTraffic = sortStores(
                wtlStores.stores.filter((s) => passesBase(s) && (!onlyEnough || s.market_ok)),
              );
              const trafficRelaxed = onlyEnough && withTraffic.length < MIN_VISIBLE;
              const visible = trafficRelaxed
                ? sortStores(wtlStores.stores.filter(passesBase))
                : withTraffic;
              if (visible.length === 0)
                return (
                  <p className="text-[12px] text-text-faint">
                    {onlyDropshippers
                      ? "No confirmed dropshippers yet — press “🛡 Verify dropshippers” to classify more stores, or untick "
                      : "No stores clear the local-traffic bar"}
                    {!onlyDropshippers && wtlStores.traffic_missing > 0
                      ? " (some have no data yet — press “Update traffic”)"
                      : ""}
                    {!onlyDropshippers && " — untick "}
                    the filter to see all {wtlStores.stores.length}, or press “Discover new stores”.
                  </p>
                );
              const n = (v: number) => v.toLocaleString("en-US");
              const scoreTone = (sc: number) =>
                sc >= 60
                  ? "bg-green-600/15 text-green-600 dark:text-green-400 border-green-600/40"
                  : sc >= 30
                    ? "bg-amber-500/15 text-amber-500 border-amber-500/40"
                    : "bg-bg-elev text-text-faint border-border";
              const scoreWhy = (s: WtlStore) => {
                const p = s.score_parts ?? {};
                const bits = [`local traffic ${Math.round((p.local_traffic ?? 0) * 100)}`];
                if (p.trend) bits.push(`${p.trend > 0 ? "+" : ""}${Math.round(p.trend * 100)} trend`);
                if (p.proven_source) bits.push(`+${Math.round(p.proven_source * 100)} proven source`);
                if (p.local_player) bits.push(`+${Math.round(p.local_player * 100)} local player`);
                return `Score ${s.score}/100 = ${bits.join(" · ")}. Highest score = mine this store first.`;
              };
              const totalNew = visible.reduce((sum, s) => sum + (s.bs_new_count ?? 0), 0);
              const unscanned = visible.filter((s) => !s.bs_scanned).length;
              return (
                <>
                <div className="flex items-baseline gap-2 mb-2 text-[11.5px] text-text-faint">
                  <span>
                    {visible.length} of {wtlStores.stores.length} stores
                    {totalNew > 0 && <> · <strong className="text-accent">{totalNew} products still to mine</strong></>}
                    {unscanned > 0 && <> · {unscanned} not scanned yet</>}
                  </span>
                  <span className="flex-1" />
                  <span>
                    sorted by{" "}
                    {storeSort === "new" ? "most new" : storeSort === "stale" ? "longest untouched" : "score"}
                  </span>
                </div>
                {trafficRelaxed && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mb-2 leading-relaxed">
                    Only {withTraffic.length} store{withTraffic.length === 1 ? "" : "s"} clear the ≥
                    {((wtlStores?.min_local ?? 50000) / 1000).toFixed(0)}k traffic bar — and dropshippers are
                    usually small, so that bar hides exactly the ones you want. Showing all candidates ranked by
                    score instead; each store still shows its traffic number.
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 max-h-[560px] overflow-y-auto pr-1">
                  {visible.map((s) => (
                    <button
                      key={s.domain}
                      type="button"
                      onClick={() => void runScan(s.domain, false, s)}
                      className={`rounded-[12px] border border-border bg-bg-elev-2 px-4 py-3.5 text-left hover:border-accent transition group ${
                        s.mark || s.bs_new_count === 0 ? "opacity-60 hover:opacity-100" : ""
                      }`}
                      title={`Open ${s.domain}'s bestsellers (step 3)`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-md border text-[12px] font-bold tabular-nums ${scoreTone(s.score)}`}
                          title={scoreWhy(s)}
                        >
                          {s.score}
                        </span>
                        <span className="text-[13px] font-semibold text-text truncate group-hover:text-accent">
                          {s.domain.replace(/^www\./, "")}
                        </span>
                        <span className="flex-1" />
                        {s.has_traffic_data ? (
                          <span
                            className={`text-[11.5px] font-semibold tabular-nums ${
                              s.market_ok ? "text-green-600 dark:text-green-400" : "text-text-dim"
                            }`}
                            title={`Exactly ${n(s.local_visits)} visits/month from ${wtlStores.country} (${n(s.total_visits)} total × ${Math.round(s.local_share * 100)}% ${wtlStores.country}-share)`}
                          >
                            {n(s.local_visits)}/mo in{" "}
                            {STORE_CONFIG[(s as WtlStore & { _market?: StoreKey })._market ?? funnelMarket]?.label ??
                              wtlStores.country}
                          </span>
                        ) : (
                          <span className="text-[11px] text-text-faint" title="SimilarWeb has no data (yet) — press “Update traffic”, or the store is too small">
                            no traffic data
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        {(() => {
                          const v = s.verdict;
                          const ali = v?.override === "ali-verified";
                          const warned = v && (v.label === "Eigen voorraad" || v.label === "Mogelijk eigen merk");
                          const cls = ali
                            ? "bg-green-600/15 text-green-600 dark:text-green-400 border-green-600/40"
                            : !v
                              ? "bg-bg-elev text-text-faint border-border"
                              : v.label === "Dropshipper"
                                ? "bg-green-600/15 text-green-600 dark:text-green-400 border-green-600/40"
                                : v.label === "Mogelijk eigen merk"
                                  ? "bg-amber-500/15 text-amber-500 border-amber-500/40"
                                  : v.label === "Eigen voorraad"
                                    ? "bg-danger/15 text-danger border-danger/40"
                                    : "bg-bg-elev text-text-dim border-border";
                          const txt = ali
                            ? "✓ source ok — on AliExpress"
                            : !v
                              ? "shipping not verified"
                              : v.label === "Dropshipper"
                                ? "✓ dropshipper"
                                : v.label === "Mogelijk eigen merk"
                                  ? "⚠ possible real brand"
                                  : v.label === "Eigen voorraad"
                                    ? "⚠ own stock — check AliExpress"
                                    : "? shipping unknown";
                          const overlap =
                            v && (v.overlap_matches ?? 0) > 0
                              ? ` Hint (NO proof): ${v.overlap_matches} of their bestsellers are also sold by other known stores — a typical supplier-catalog pattern. Still verify on AliExpress yourself (🔍 on a product card) before marking.`
                              : "";
                          return (
                            <>
                              <span
                                className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${cls}`}
                                title={
                                  ali
                                    ? `Marked by an employee: products found on AliExpress, so this store is a usable source even with fast shipping (original verdict: ${v?.label ?? "?"}).${overlap}`
                                    : v
                                      ? `Import-gate verdict: ${v.label}${v.detail ? ` — ${v.detail}` : ""} (confidence: ${v.confidence}). Fast shipping alone doesn't disqualify a store — if you find its products on AliExpress, mark it OK.${overlap} Warn-only: you decide.`
                                      : "Not checked against its shipping policy yet — press “🛡 Verify dropshippers”. Warn-only: you decide."
                                }
                              >
                                {txt}
                              </span>
                              {(warned || ali) && (
                                <span
                                  role="button"
                                  tabIndex={0}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const next = ali ? null : ("ali-verified" as const);
                                    if (
                                      next &&
                                      !confirm(
                                        `Mark ${s.domain.replace(/^www\./, "")} as a VERIFIED source?\n\nOnly do this after actually finding their products on AliExpress.`
                                      )
                                    )
                                      return;
                                    // Dit ving de fout eerst met een LEGE
                                    // catch: een mislukte klik deed zichtbaar
                                    // niets. Met de poort op deze route
                                    // (7 dec) zou een dode sessie precies dat
                                    // worden — de chip verandert niet en
                                    // niemand weet waarom.
                                    setAddMsg(null);
                                    void api
                                      .wtlStoreOverride(s.domain, next)
                                      .then(() => loadStores(storeMarkets))
                                      .catch((err: unknown) =>
                                        setAddMsg(
                                          `\u2715 ${s.domain}: ${
                                            err instanceof Error ? err.message : String(err)
                                          }`,
                                        ),
                                      );
                                  }}
                                  onKeyDown={(e) => e.stopPropagation()}
                                  className="text-[10px] text-accent hover:underline cursor-pointer"
                                  title={
                                    ali
                                      ? "Remove the AliExpress-verified mark"
                                      : "Found their products on AliExpress? Click to mark this store as a usable source (remembered for everyone)."
                                  }
                                >
                                  {ali ? "unmark" : "found on AliExpress →"}
                                </span>
                              )}
                            </>
                          );
                        })()}
                      </div>
                      {(() => {
                        const nc = s.niche;
                        const cls = !nc
                          ? "bg-bg-elev text-text-faint border-border"
                          : nc.status === "yes"
                            ? "bg-green-600/15 text-green-600 dark:text-green-400 border-green-600/40"
                            : nc.status === "no"
                              ? "bg-danger/15 text-danger border-danger/40"
                              : "bg-bg-elev text-text-dim border-border";
                        const txt = !nc
                          ? "niche not checked"
                          : nc.status === "yes"
                            ? `womenswear${nc.unverified ? " (unconfirmed)" : ""}`
                            : nc.status === "no"
                              ? `not fashion — ${nc.kind ?? "other"}`
                              : "niche unknown";
                        return (
                          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold border ${cls}`}
                              title={
                                nc
                                  ? `What this store sells, from a sample of its catalogue: ${nc.reason ?? ""}${
                                      typeof nc.fashion_share === "number"
                                        ? ` (${Math.round(nc.fashion_share * 100)}% fashion)`
                                        : ""
                                    }. Warn-only: you decide.`
                                  : "Not checked yet — press “🧵 Check niche”. Unknown is never treated as “not fashion”."
                              }
                            >
                              {txt}
                            </span>
                          </div>
                        );
                      })()}
                      <div className="text-[10.5px] text-text-faint mt-1 tabular-nums">
                        {s.has_traffic_data && <>total {n(s.total_visits)}/mo · {Math.round(s.local_share * 100)}% local</>}
                        {s.trend_pct !== null && s.trend_pct !== undefined && (
                          <span
                            className={
                              s.trend_pct >= 15
                                ? " text-green-600 dark:text-green-400"
                                : s.trend_pct <= -15
                                  ? " text-danger"
                                  : ""
                            }
                            title="Total visits vs the previous month"
                          >
                            {" "}· {s.trend_pct >= 0 ? "↑ +" : "↓ "}{s.trend_pct}% m/m
                          </span>
                        )}
                        {s.has_traffic_data && " · "}
                        {s.products > 0 ? `${s.products} imported before` : "never imported"}
                        {s.last_import ? ` · last ${s.last_import}` : ""}
                        <span className="text-accent opacity-0 group-hover:opacity-100"> · View bestsellers →</span>
                      </div>

                      {/* Worklist row: what's left here + the manual marks. */}
                      <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                        {(() => {
                          // THREE distinct states. Never render "0 new" for a store we
                          // never scanned — that would read as "mined dry" and make the
                          // operator skip a virgin store.
                          if (!s.bs_scanned)
                            return (
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded border border-border text-text-faint"
                                title="No bestseller scan cached yet — open it to find out what's here. (The list never scans by itself; that's what caused rate-limiting before.)"
                              >
                                not scanned yet
                              </span>
                            );
                          const age = s.bs_age_seconds ?? 0;
                          const ago =
                            age < 3600
                              ? `${Math.max(1, Math.round(age / 60))}m ago`
                              : age < 86400
                                ? `${Math.round(age / 3600)}h ago`
                                : `${Math.round(age / 86400)}d ago`;
                          const fresh = (s.bs_new_count ?? 0) > 0;
                          return (
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                                fresh
                                  ? "bg-green-600/15 text-green-600 dark:text-green-400 border-green-600/40"
                                  : "border-border text-text-faint"
                              }`}
                              title={
                                fresh
                                  ? `${s.bs_new_count} of ${s.bs_total} bestsellers here are not in your catalogue yet. Scanned ${ago}${s.bs_stale ? " — older than a day, so this may have drifted" : ""}.`
                                  : `All ${s.bs_total} cached bestsellers are already imported. Scanned ${ago}${s.bs_stale ? " — older than a day, they may have restocked since" : ""}.`
                              }
                            >
                              {fresh ? `${s.bs_new_count} new` : "0 new"}
                              <span className="font-normal opacity-70"> · {ago}</span>
                              {s.bs_stale && <span className="font-normal opacity-70"> ·⚠</span>}
                            </span>
                          );
                        })()}

                        {s.mark && (
                          <span
                            className="text-[10px] px-1.5 py-0.5 rounded border border-border text-text-faint"
                            title={
                              s.mark === "skip"
                                ? "Marked as not for us"
                                : `Snoozed${s.snooze_until ? ` until ${s.snooze_until.slice(0, 10)}` : ""}`
                            }
                          >
                            {s.mark === "skip" ? "✕ not for us" : "⏳ later"}
                          </span>
                        )}

                        <span className="flex-1" />

                        {/* stopPropagation on BOTH handlers, or marking fires the
                            card's runScan and yanks the page down to step ③.
                            role=button spans (not <button>) — the card itself is a
                            <button> and nesting buttons is invalid HTML. */}
                        {s.mark ? (
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              void markStore(s.domain, null);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            className="text-[11px] font-medium px-2 py-1 rounded-md border border-accent/50 text-accent hover:bg-[var(--accent-soft)] cursor-pointer whitespace-nowrap"
                            title="Bring this store back into the active list"
                          >
                            ↩ Undo
                          </span>
                        ) : (
                          <>
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                void markStore(s.domain, "later");
                              }}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="text-[11px] font-medium px-2 py-1 rounded-md border border-amber-500/50 text-amber-600 dark:text-amber-400 hover:bg-amber-500/15 cursor-pointer whitespace-nowrap"
                              title="Nothing here right now — snooze it for 2 weeks, then it comes back automatically"
                            >
                              ⏳ Later
                            </span>
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (!confirm(`Mark ${s.domain.replace(/^www\./, "")} as NOT for us?\n\nIt stays in the list, just dimmed and sorted to the bottom. You can undo it any time.`))
                                  return;
                                void markStore(s.domain, "skip");
                              }}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="text-[11px] font-medium px-2 py-1 rounded-md border border-danger/50 text-danger hover:bg-danger/15 cursor-pointer whitespace-nowrap"
                              title="Wrong style or wrong prices — keep this store out of the way"
                            >
                              ✕ Not for us
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
                </>
              );
            })()
          )}

          <div className="flex items-center gap-2 mt-5 max-w-xl">
            <input
              type="text"
              value={addDomain}
              onChange={(e) => setAddDomain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addStore();
              }}
              placeholder="Add a store… e.g. maisonelorie.fr"
              className="flex-1 px-3 h-9 rounded-[10px] bg-bg-elev-2 border border-border text-[12px] focus:outline-none focus:border-accent"
            />
            <Button variant="secondary" size="sm" onClick={() => void addStore()} disabled={!addDomain.trim()}>
              + Add
            </Button>
          </div>
          {addMsg && <p className="text-[11.5px] mt-2 text-text-dim">{addMsg}</p>}
        </Section>

        {/* ③ Products */}
        <Section
          id="step-products"
          step="③"
          title="Products — competitor bestsellers"
          intro={
            <>
              Pick a store above (or type any competitor domain) and it reads their <strong>best-selling</strong> page:
              their current winners in sales order. <strong>Import →</strong> opens the dashboard&apos;s import screen
              prefilled — the normal checks (shipping, brand, price) still run there.
            </>
          }
        >
          <div className="flex items-center gap-2 flex-wrap mb-4 max-w-3xl">
            <input
              type="text"
              value={competitorDomain}
              onChange={(e) => setCompetitorDomain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void runScan();
              }}
              placeholder="e.g. noirlndn.com"
              className="flex-1 min-w-[220px] px-3 h-9 rounded-[10px] bg-bg-elev-2 border border-border text-[12px] focus:outline-none focus:border-accent"
            />
            <Button variant="primary" size="sm" onClick={() => void runScan()} disabled={!competitorDomain.trim() || scanning}>
              {scanning ? "Scanning…" : "Scan"}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => bestsellerUrl && copyText(bestsellerUrl, "url")} disabled={!bestsellerUrl}>
              {copied === "url" ? "✓ Copied" : "Copy URL"}
            </Button>
            <a
              href={bestsellerUrl || undefined}
              target="_blank"
              rel="noopener noreferrer"
              className={`text-[12px] px-3 h-9 inline-flex items-center rounded-[10px] border transition ${
                bestsellerUrl ? "border-accent text-accent hover:bg-[var(--accent-soft)]" : "border-border text-text-faint pointer-events-none opacity-50"
              }`}
            >
              Open ↗
            </a>
            {scan && scan.ok && (
              <button
                type="button"
                onClick={() => void downloadCsv("bestsellers", { domain: scan.domain })}
                disabled={csvBusy !== null}
                className="text-[12px] px-3 h-9 inline-flex items-center rounded-[10px] border border-accent text-accent hover:bg-[var(--accent-soft)] transition disabled:opacity-50"
                title="Download this store's full bestseller list as a CSV (position, title, type, price, already-imported, URL) — same format as the stores export"
              >
                {csvBusy === "bestsellers" ? "Downloading…" : "⬇ Bestsellers CSV"}
              </button>
            )}
          </div>

          {scanning && <p className="text-[12px] text-text-faint">Reading their bestseller page… (~5–10s)</p>}

          {!scan && !scanning && (
            <p className="text-[12px] text-text-faint">
              No store scanned yet — pick one in step ② or type a domain above.
            </p>
          )}

          {scan && !scanning && !scan.ok && (
            <div className="rounded-[12px] border border-warning/40 bg-warning/10 px-4 py-3 text-[12px] text-text max-w-3xl">
              ⚠ Can&apos;t scan this store: {scan.blocked ?? scan.error ?? "unknown error"}.
              {bestsellerUrl && (
                <>
                  {" "}Try <a className="text-accent hover:underline" href={bestsellerUrl} target="_blank" rel="noopener noreferrer">opening it in your browser ↗</a> instead.
                </>
              )}
            </div>
          )}

          {scan && !scanning && scan.ok && (
            <div className="space-y-4">
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-[12.5px] text-text">
                  <strong>{scan.domain?.replace(/^www\./, "")}</strong> — top {scan.count}:{" "}
                  <strong>
                    {Object.entries(scan.by_category ?? {})
                      .map(([c, cnt]) => `${cnt}× ${c}`)
                      .join(" · ")}
                  </strong>
                </span>
                <span className="text-[11px] text-text-faint">
                  {scan.from_cache ? `saved ${Math.round((scan.cache_age_seconds ?? 0) / 3600)}h ago ·` : ""}
                </span>
                <button type="button" onClick={() => void runScan(undefined, true)} className="text-[11px] text-accent hover:underline">
                  ↻ Rescan
                </button>
              </div>
              {scan.dropped && Object.keys(scan.dropped).length > 0 && (
                <p
                  className="text-[11.5px] text-text-faint -mt-2"
                  title={`Left out: ${(scan.dropped_examples ?? []).join(" · ")}`}
                >
                  {Object.values(scan.dropped).reduce((a, b) => a + b, 0)} non-fashion item
                  {Object.values(scan.dropped).reduce((a, b) => a + b, 0) === 1 ? "" : "s"} hidden (
                  {Object.entries(scan.dropped)
                    .map(([c, n]) => `${c} ${n}`)
                    .join(", ")}
                  ) — this store sells more than womenswear.
                </p>
              )}

              {recommended.length > 0 && (
                <p className="text-[11.5px] text-text-dim leading-relaxed max-w-3xl">
                  Vs your recommendation:{" "}
                  {recommended.slice(0, 3).map((t, i) => {
                    const cnt = (scan.by_category ?? {})[t.category ?? ""] ?? 0;
                    return (
                      <span key={t.seed}>
                        {i > 0 && " · "}
                        <strong>{t.label}</strong>:{" "}
                        {cnt > 0 ? (
                          <span className="text-green-600 dark:text-green-400">{cnt} in their top {scan.count} ✓</span>
                        ) : (
                          <span className="text-text-faint">none in their top {scan.count}</span>
                        )}
                      </span>
                    );
                  })}
                </p>
              )}

              {(() => {
                const all = scan.products ?? [];
                const typeCat = funnelType?.category ?? null;
                const matching = typeCat ? all.filter((p) => p.category === typeCat) : all;
                const products = onlyType && typeCat ? matching : all;
                const imported = new Set(scanStore?.imported_handles ?? []);
                return (
                  <>
                    {typeCat && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setOnlyType(true)}
                          className={`px-3 h-8 rounded-full text-[11.5px] border transition ${
                            onlyType ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-border text-text-dim"
                          }`}
                        >
                          Only {funnelType?.label} ({matching.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setOnlyType(false)}
                          className={`px-3 h-8 rounded-full text-[11.5px] border transition ${
                            !onlyType ? "border-accent text-accent bg-[var(--accent-soft)]" : "border-border text-text-dim"
                          }`}
                        >
                          All types ({all.length})
                        </button>
                      </div>
                    )}
                    {products.length === 0 ? (
                      <p className="text-[12px] text-text-faint">
                        No {funnelType?.label} in their top {scan.count} — try another store, or show all types.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                        {products.map((p) => {
                          const done = imported.has(p.handle);
                          return (
                            <div
                              key={p.handle}
                              className={`rounded-[12px] border bg-bg-elev-2 overflow-hidden transition group relative ${
                                done ? "border-border opacity-60" : "border-border hover:border-accent"
                              }`}
                            >
                              {done && (
                                <span className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-bg-elev text-text-dim border border-border">
                                  ✓ already imported
                                </span>
                              )}
                              {p.image ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={p.image} alt="" className="w-full h-36 object-cover" loading="lazy" />
                              ) : (
                                <div className="w-full h-36 bg-bg-elev" />
                              )}
                              <div className="px-2.5 py-2">
                                <div className="text-[11.5px] text-text truncate" title={p.title}>
                                  <span className="text-text-faint">#{p.position}</span> {p.title}
                                </div>
                                <div className="text-[10.5px] text-text-faint">
                                  {p.category}
                                  {p.published_at ? ` · since ${p.published_at}` : ""}
                                </div>
                                {(p.price_ok === false || (p.also_at?.length ?? 0) > 0) && (
                                  <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                                    {p.price_ok === false && (
                                      <span
                                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-500 border border-amber-500/40"
                                        title={`≈ €${p.price_eur ?? "?"} — under the €25 minimum (too little margin)`}
                                      >
                                        &lt; €25
                                      </span>
                                    )}
                                    {(p.also_at?.length ?? 0) > 0 && (
                                      <span
                                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-green-600/15 text-green-600 dark:text-green-400 border border-green-600/40"
                                        title={`Also a bestseller at: ${(p.also_at ?? []).join(", ")} — multiple stores pushing the same product is a strong winner signal`}
                                      >
                                        🔥 also at {p.also_at?.length}
                                      </span>
                                    )}
                                  </div>
                                )}
                                <div className="flex items-center gap-1 mt-2">
                                  <button
                                    type="button"
                                    onClick={() => importProduct(p.url)}
                                    disabled={done}
                                    className="flex-1 h-8 rounded-[8px] bg-accent text-on-accent text-[11.5px] font-semibold hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed"
                                    title="Open the dashboard's import screen with this product's URL prefilled"
                                  >
                                    Import →
                                  </button>
                                  <a
                                    href={p.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="h-8 px-2.5 inline-flex items-center rounded-[8px] border border-border text-[11.5px] text-text-dim hover:border-accent hover:text-accent"
                                    title="Open the product on the competitor's site"
                                  >
                                    ↗
                                  </a>
                                  {p.image && (
                                    <a
                                      href={`https://lens.google.com/uploadbyurl?url=${encodeURIComponent(p.image)}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="h-8 px-2.5 inline-flex items-center rounded-[8px] border border-border text-[11.5px] text-text-dim hover:border-accent hover:text-accent"
                                      title="Quick AliExpress check: opens this photo in Google Lens — if AliExpress/1688 listings show up in the matches, the product is supplier-catalog (then mark the store 'found on AliExpress' in step ②). The system can't verify this automatically; you look, you decide."
                                    >
                                      🔍
                                    </a>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
