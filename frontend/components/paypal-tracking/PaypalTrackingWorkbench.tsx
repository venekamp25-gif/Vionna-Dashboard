"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import {
  PT_LABEL,
  PT_TONE,
  PtStatus,
  PtStore,
  PtSummary,
  PtTone,
  attentionCount,
  filterRows,
  fmtAge,
  fmtWhen,
  headline,
} from "@/lib/paypalTracking";

const TONE_BOX: Record<PtTone, string> = {
  ok: "border-accent/40 bg-accent/10 text-text",
  danger: "border-danger/40 bg-danger/10 text-danger",
  warning: "border-warning/40 bg-warning/10 text-text",
  muted: "border-border bg-bg-elev text-text-dim",
};

const TONE_BADGE: Record<PtTone, string> = {
  ok: "border-accent/40 text-accent",
  danger: "border-danger/50 text-danger",
  warning: "border-warning/60 text-text",
  muted: "border-border text-text-faint",
};

function Tile({ label, value, tone }: { label: string; value: number | string; tone: PtTone }) {
  return (
    <div className={`rounded-lg border p-3 ${TONE_BOX[tone]}`}>
      <div className="text-[10.5px] uppercase tracking-wide opacity-80">{label}</div>
      <div className="text-[20px] font-semibold leading-tight mt-0.5">{value}</div>
    </div>
  );
}

function StoreBlock({ s }: { s: PtStore }) {
  const n = (st: PtStatus) => s.per_status[st] || 0;
  const t = s.tellers;
  return (
    <section className="rounded-xl border border-border bg-bg-elev p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h2 className="text-[15px] font-semibold">{s.naam}</h2>
        <p className="text-[11.5px] text-text-dim">
          {t.paypal !== undefined && <>{t.paypal} PayPal-bestellingen</>}
          {t.nog_niet_verzonden ? <> · {t.nog_niet_verzonden} nog niet verzonden</> : null}
          {t.terugbetaald ? <> · {t.terugbetaald} terugbetaald</> : null}
          {t.geannuleerd ? <> · {t.geannuleerd} geannuleerd in Shopify</> : null}
          {" · "}
          {s.bijgewerkt ? <>bijgewerkt {fmtWhen(s.bijgewerkt)}</> : <>nog nooit bijgewerkt</>}
        </p>
      </div>
      {s.storing && (
        <p className="text-[12px] rounded-md border border-danger/40 bg-danger/10 text-danger px-3 py-2 mb-3">
          De laatste run kon {s.naam} niet lezen ({s.storing}).{" "}
          {s.bijgewerkt ? `Hieronder staat de stand van ${fmtWhen(s.bijgewerkt)}.` : "Er is nog geen eerdere stand."}
        </p>
      )}
      {!s.storing && s.niet_in_run && (
        <p className="text-[12px] rounded-md border border-warning/60 bg-warning/10 text-text px-3 py-2 mb-3">
          De laatste run werkte {s.naam} niet bij.{" "}
          {s.bijgewerkt ? `Hieronder staat de stand van ${fmtWhen(s.bijgewerkt)}.` : "Er is nog geen stand."}
        </p>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <Tile label={PT_LABEL.in_paypal} value={n("in_paypal")} tone="ok" />
        <Tile label={PT_LABEL.niet_in_paypal} value={n("niet_in_paypal")} tone={n("niet_in_paypal") ? "danger" : "muted"} />
        <Tile label={PT_LABEL.anders} value={n("anders")} tone={n("anders") ? "danger" : "muted"} />
        <Tile label={PT_LABEL.geannuleerd} value={n("geannuleerd")} tone={n("geannuleerd") ? "warning" : "muted"} />
        <Tile label={PT_LABEL.shopify} value={n("shopify")} tone={n("shopify") ? "warning" : "muted"} />
      </div>
      {s.weggelaten > 0 && (
        <p className="text-[11.5px] text-text-dim mt-2">
          Een deel van deze winkel ({s.weggelaten}x) had een onbekende vorm en staat hier niet.
        </p>
      )}
    </section>
  );
}

export function PaypalTrackingWorkbench() {
  const [data, setData] = useState<PtSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<"attention" | "all">("attention");
  const [store, setStore] = useState("all");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      setData(await api.paypalTrackingSummary());
    } catch (e) {
      const msg = e instanceof Error ? e.message : "kon niet laden";
      // the frontend can be live before the droplet updated itself (±10 min after a merge)
      setErr(/→ 404/.test(msg) ? "De server kent deze pagina nog niet: de update komt binnen ±10 minuten. Probeer het straks opnieuw." : msg);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const winkels = useMemo(() => (data && data.available ? data.winkels : []), [data]);
  const rows = useMemo(() => filterRows(winkels, { view, store, query }), [winkels, view, store, query]);
  const kop = data ? headline(data) : null;
  const aandacht = winkels.reduce((n, w) => n + attentionCount(w), 0);

  return (
    <div className="min-h-screen bg-bg text-text">
      <div className="sticky top-0 z-10 bg-bg/95 backdrop-blur border-b border-border">
        <div className="max-w-7xl mx-auto px-5 py-3 flex flex-wrap items-center gap-4">
          <Link href="/" className="text-[13px] text-accent hover:underline whitespace-nowrap">
            ← Dashboard
          </Link>
          <div className="flex-1 min-w-[260px]">
            <h1 className="text-[15px] font-semibold">PayPal-tracking</h1>
            <p className="text-[11.5px] text-text-dim">
              Wat de koppeling (de vervanger van TrackiPal) in PayPal zette, per bestelling van de laatste 60 dagen.
              De koppeling draait elke 2 uur; deze pagina leest alleen wat die schreef.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            {loading ? "Laden…" : "Vernieuwen"}
          </Button>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-5 py-5 space-y-4">
        {err && (
          <p className="text-[12.5px] rounded-md border border-danger/40 bg-danger/10 text-danger px-3 py-2">{err}</p>
        )}

        {kop && (
          <div className={`rounded-md border px-4 py-3 text-[13.5px] font-medium ${TONE_BOX[kop.tone]}`}>
            {kop.text}
            {data && data.available && (
              <span className="block text-[11.5px] font-normal opacity-80 mt-0.5">
                Bijgewerkt: {fmtWhen(data.generated_at)} ({data.toekomst ? "de klok van de server klopt niet" : fmtAge(data.age_minutes)})
              </span>
            )}
          </div>
        )}

        {winkels.map((w) => (
          <StoreBlock key={w.code} s={w} />
        ))}

        {data && data.available && (
          <section className="rounded-xl border border-border bg-bg-elev p-4">
            <div className="flex flex-wrap items-center gap-3 mb-3">
              <div className="inline-flex rounded-md border border-border overflow-hidden text-[12px]">
                <button
                  type="button"
                  onClick={() => setView("attention")}
                  className={`px-3 py-1.5 ${view === "attention" ? "bg-surface font-semibold" : "text-text-dim"}`}
                >
                  Vraagt aandacht ({aandacht})
                </button>
                <button
                  type="button"
                  onClick={() => setView("all")}
                  className={`px-3 py-1.5 border-l border-border ${view === "all" ? "bg-surface font-semibold" : "text-text-dim"}`}
                >
                  Alles
                </button>
              </div>
              <select
                value={store}
                onChange={(e) => setStore(e.target.value)}
                className="text-[12px] bg-surface border border-border rounded px-2 py-1"
              >
                <option value="all">Alle winkels</option>
                {winkels.map((w) => (
                  <option key={w.code} value={w.code}>
                    {w.naam}
                  </option>
                ))}
              </select>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Zoek een bestelnummer"
                className="text-[12px] bg-surface border border-border rounded px-2 py-1 w-48"
              />
              <span className="text-[11.5px] text-text-faint ml-auto">{rows.length} regels</span>
            </div>

            {rows.length === 0 ? (
              <p className="text-[12.5px] text-text-dim py-6 text-center">
                {view === "attention" && !query ? "Niets dat aandacht vraagt." : "Geen bestelling gevonden."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-text-faint border-b border-border">
                      <th className="py-2 pr-3 font-medium">Winkel</th>
                      <th className="py-2 pr-3 font-medium">Bestelling</th>
                      <th className="py-2 pr-3 font-medium">Verzonden</th>
                      <th className="py-2 pr-3 font-medium">Vervoerder</th>
                      <th className="py-2 pr-3 font-medium">Stand</th>
                      <th className="py-2 font-medium">Toelichting</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 500).map((r, i) => (
                      <tr key={`${r.store}-${r.order}-${i}`} className="border-b border-border/60 align-top">
                        <td className="py-2 pr-3 whitespace-nowrap">{r.storeName}</td>
                        <td className="py-2 pr-3 whitespace-nowrap font-medium">{r.order}</td>
                        <td className="py-2 pr-3 whitespace-nowrap text-text-dim">{r.verzonden ?? (r.status === "shopify" ? "—" : "de laatste 2 dagen")}</td>
                        <td className="py-2 pr-3 whitespace-nowrap text-text-dim">{r.vervoerder ?? "—"}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] ${TONE_BADGE[PT_TONE[r.status]]}`}>
                            {PT_LABEL[r.status]}
                          </span>
                        </td>
                        <td className="py-2 text-text-dim">{r.tekst}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {rows.length > 500 && (
                  <p className="text-[11.5px] text-text-faint mt-2">
                    De eerste 500 van {rows.length} regels; zoek op een bestelnummer of kies een winkel om de rest te zien.
                  </p>
                )}
              </div>
            )}
            <p className="text-[11px] text-text-faint mt-3">
              Geen trackingnummers, betaalnummers of klantgegevens op deze pagina: zoek een bestelling op in Shopify.
              Rood: de koppeling kreeg hem niet (goed) in PayPal. Oranje: bewust met rust gelaten of Shopify mist iets,
              daar moet iemand naar kijken. Problemen komen ook gewoon in Slack.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
