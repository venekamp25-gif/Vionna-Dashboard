/**
 * Pure helpers for the PayPal-tracking overview (the TrackiPal replacement).
 * No React, no "@/" imports: this module is unit-tested on plain node
 * (tsconfig.test.json).
 *
 * The coupling runs on the droplet every 2 hours and writes a small overview:
 * per PayPal order of the last 60 days, whether its tracker is in PayPal. The
 * backend (/api/paypal_tracking/summary) only reads that file and drops every
 * field that does not belong (never a tracking number, capture id or customer
 * data). What is left here is the shaping the page needs: labels and tones per
 * status, the "needs attention" filter, the search, and the headline. A missing,
 * unreadable or old overview is never shown as "all good".
 */

export type PtStatus = "in_paypal" | "niet_in_paypal" | "anders" | "geannuleerd" | "shopify";

export const PT_STATUSES: PtStatus[] = ["niet_in_paypal", "anders", "geannuleerd", "shopify", "in_paypal"];

export interface PtRow {
  order: string;
  verzonden: string | null;
  vervoerder: string | null;
  status: PtStatus;
  tekst: string;
}

export interface PtStore {
  code: string;
  naam: string;
  bijgewerkt: string | null;
  storing: string | null;
  /** No storing, yet the last run did not update this store: what is shown is not from now. */
  niet_in_run?: boolean;
  tellers: Partial<Record<"paypal" | "nog_niet_verzonden" | "geannuleerd" | "terugbetaald" | "melding" | "trackers", number>>;
  per_status: Record<PtStatus, number>;
  weggelaten: number;
  rijen: PtRow[];
}

export type PtSummary =
  | { available: false; reason: string }
  | {
      available: true;
      generated_at: string;
      age_minutes: number;
      stale: boolean;
      dagen: number | null;
      /** How the last run ended: only "goed" may give a green headline. */
      uitkomst: "goed" | "bevinding" | "storing" | null;
      /** Store sections with an unknown shape that the backend did not show. */
      onvolledig?: number;
      /** The overview's time lies in the future (a clock is wrong): never fresh. */
      toekomst?: boolean;
      /** What the last run could not check, names only: a store code, "herstel" (the ship-date repair) or "*" (the
       *  whole coupling; the writer does not write that today: a crashed run leaves the old file, which then turns
       *  stale). A finding wins in uitkomst, so a repair storing is only visible here. */
      storingen?: string[];
      /** Stores every run should read but that are not in the overview (names). */
      ontbreekt?: string[];
      winkels: PtStore[];
    };

export type PtTone = "ok" | "danger" | "warning" | "muted";

export const PT_LABEL: Record<PtStatus, string> = {
  in_paypal: "In PayPal",
  niet_in_paypal: "Niet in PayPal",
  anders: "Anders bewaard",
  geannuleerd: "Geannuleerd in PayPal",
  shopify: "Kan niet vanzelf",
};

/** Red = the coupling could not do its job for this tracker; orange = it is
 *  left alone on purpose (cancelled in PayPal) or Shopify lacks what PayPal
 *  needs (a person has to act); green = in PayPal. */
export const PT_TONE: Record<PtStatus, PtTone> = {
  in_paypal: "ok",
  niet_in_paypal: "danger",
  anders: "danger",
  geannuleerd: "warning",
  shopify: "warning",
};

export function needsAttention(status: PtStatus): boolean {
  return status !== "in_paypal";
}

/** "#2086" -> 2086; anything without digits sorts last. */
export function orderNumber(order: string): number {
  const m = order.match(/\d+/g);
  return m ? Number(m.join("")) : -1;
}

export interface PtFilter {
  /** "attention" = everything except "in PayPal" (the default view). */
  view: "attention" | "all";
  store: string; // "all" or a store code
  query: string;
}

export interface PtRowWithStore extends PtRow {
  store: string;
  storeName: string;
}

/** Rows of every store that pass the filter: attention first (red, then
 *  orange), then newest order first. */
export function filterRows(stores: PtStore[], f: PtFilter): PtRowWithStore[] {
  const q = f.query.trim().replace(/^#/, "").toLowerCase();
  const out: PtRowWithStore[] = [];
  for (const s of stores) {
    if (f.store !== "all" && s.code !== f.store) continue;
    for (const r of s.rijen) {
      if (f.view === "attention" && !needsAttention(r.status)) continue;
      if (q && !r.order.replace(/^#/, "").toLowerCase().includes(q)) continue;
      out.push({ ...r, store: s.code, storeName: s.naam });
    }
  }
  const rank = (st: PtStatus) => PT_STATUSES.indexOf(st);
  return out.sort((a, b) => rank(a.status) - rank(b.status) || orderNumber(b.order) - orderNumber(a.order));
}

export function attentionCount(s: PtStore): number {
  return PT_STATUSES.filter(needsAttention).reduce((n, st) => n + (s.per_status[st] || 0), 0);
}

export function fmtAge(minutes: number): string {
  if (minutes < 1) return "zojuist";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minuut" : "minuten"} geleden`;
  const h = Math.floor(minutes / 60);
  if (h < 48) return `${h} uur geleden`;
  return `${Math.floor(h / 24)} dagen geleden`;
}

/** A moment as people in the shop read it: Dutch, in Dutch time (also for
 *  someone who opens the page elsewhere). */
export function fmtWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "onbekend";
  return d.toLocaleString("nl-NL", {
    timeZone: "Europe/Amsterdam",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface PtHeadline {
  tone: PtTone;
  text: string;
}

const PT_WINKELNAAM: Record<string, string> = { de: "DE", com: ".com", nl: "NL" };

/** One sentence at the top of the page, plus extra sentences when more is off.
 *  Never green when the overview is old or from the future, when a store could
 *  not be read, is missing or was not updated by the last run, when rows or
 *  stores were left out, or when the last run did not end well (a storing or a
 *  finding outside the rows, for example in the ship-date repair, is only in
 *  uitkomst and storingen). The first problem leads; every other problem that
 *  is found follows as its own sentence (a store not read, a stuck coupling or
 *  repair, a missing or not-updated store, left-out parts, then the count of
 *  red trackers), so one message never hides another. A store is named once. */
export function headline(sum: PtSummary): PtHeadline {
  if (!sum.available) {
    const r = sum.reason.trim();
    return { tone: "warning", text: r.charAt(0).toUpperCase() + r.slice(1) + (/[.!?]$/.test(r) ? "" : ".") };
  }
  const rood = sum.winkels.reduce((n, w) => n + (w.per_status.niet_in_paypal || 0) + (w.per_status.anders || 0), 0);
  const oranje = sum.winkels.reduce((n, w) => n + (w.per_status.geannuleerd || 0) + (w.per_status.shopify || 0), 0);
  const weg = sum.winkels.reduce((n, w) => n + (w.weggelaten || 0), 0) + (sum.onvolledig || 0);
  const st = sum.storingen || [];
  const storing = sum.winkels.filter((w) => w.storing);
  // a store the last run could not read, also without its own storing text (defence in depth)
  const stil = st.filter((s) => s !== "*" && s !== "herstel" && !storing.some((w) => w.code === s));
  const nietGelezen = [
    ...storing.map((w) => ({ naam: w.naam, w })),
    ...stil.map((s) => ({ naam: PT_WINKELNAAM[s] || s, w: sum.winkels.find((x) => x.code === s) || null })),
  ];
  const namenNietGelezen = nietGelezen.map((g) => g.naam);
  const ontbreekt = (sum.ontbreekt || []).filter((n) => !namenNietGelezen.includes(n));
  const oud = sum.winkels.filter((w) => w.niet_in_run && !stil.includes(w.code));

  let zinNietGelezen = "";
  if (nietGelezen.length) {
    const metStand = nietGelezen.filter((g) => g.w && g.w.bijgewerkt);
    const stand = !metStand.length
      ? "er is nog geen eerdere stand"
      : nietGelezen.length === 1
        ? `je ziet daar de stand van ${fmtWhen(metStand[0].w?.bijgewerkt ?? "")}`
        : "hieronder staat per winkel van wanneer de stand is";
    zinNietGelezen = `De laatste run kon ${namenNietGelezen.join(" en ")} niet lezen; ${stand}.`;
  }
  const zinVast = st.includes("*") ? "De koppeling liep bij de laatste run vast (zie Slack)." : "";
  const zinHerstel = st.includes("herstel")
    ? "Het herstel van de verzenddag liep bij de laatste run vast op een storing (zie Slack)."
    : "";
  const delen = [
    ...(ontbreekt.length ? [`van ${ontbreekt.join(" en ")} staat niets in het overzicht`] : []),
    ...(!ontbreekt.length && !sum.winkels.length && !nietGelezen.length ? ["er staat nog geen winkel in het overzicht"] : []),
    ...(oud.length
      ? [`${oud.map((w) => w.naam).join(" en ")} ${oud.length === 1 ? "is" : "zijn"} bij de laatste run niet bijgewerkt`]
      : []),
  ];
  const kern = delen.join("; ");
  const zinOntbreekt = kern ? kern.charAt(0).toUpperCase() + kern.slice(1) : "";
  const zinWeg = weg ? `Een deel van het overzicht (${weg}x) had een onbekende vorm en staat hier niet.` : "";
  const zinRood = rood ? `Daarnaast ${rood === 1 ? "staat 1 tracker" : `staan ${rood} trackers`} niet (goed) in PayPal.` : "";
  const erbij = (...zinnen: string[]) => zinnen.filter(Boolean).map((z) => ` ${z}`).join("");
  const metPunt = zinOntbreekt ? `${zinOntbreekt}.` : "";
  const rest = [zinNietGelezen, zinVast, zinHerstel, metPunt, zinWeg, zinRood];
  const meldRood = (hoofd: string, ...na: string[]): PtHeadline => ({ tone: "danger", text: hoofd + erbij(...na) });

  if (sum.toekomst)
    return meldRood("De tijd in het overzicht ligt in de toekomst: de klok van de server klopt niet. Kijk in Slack.", ...rest);
  if (sum.stale)
    return meldRood(`Het overzicht is van ${fmtAge(sum.age_minutes)}: de laatste runs werkten het niet bij. Kijk in Slack wat er is.`, ...rest);
  if (zinNietGelezen) return meldRood(zinNietGelezen, ...rest.slice(1));
  if (zinVast) return meldRood(zinVast, ...rest.slice(2));
  if (zinHerstel) return meldRood(zinHerstel, ...rest.slice(3));
  if (sum.uitkomst === "storing")
    return meldRood("De laatste run kon niet alles nakijken (zie Slack). Hieronder staat wat hij wel las.", ...rest.slice(3));
  if (zinOntbreekt)
    return { tone: rood ? "danger" : "warning", text: `${zinOntbreekt} (kijk in Slack).${erbij(zinWeg, zinRood)}` };
  if (rood)
    return { tone: "danger", text: `${rood} ${rood === 1 ? "tracker staat" : "trackers staan"} niet (goed) in PayPal.${erbij(zinWeg)}` };
  if (weg) return { tone: "warning", text: zinWeg };
  const ookSlack = sum.uitkomst === "goed" ? "" : " Kijk ook in Slack.";
  if (oranje)
    return {
      tone: "warning",
      text: `Alles wat kan staat in PayPal; ${oranje} ${oranje === 1 ? "bestelling vraagt" : "bestellingen vragen"} iets van jullie.${ookSlack}`,
    };
  if (sum.uitkomst !== "goed")
    return {
      tone: "warning",
      text:
        sum.uitkomst === "bevinding"
          ? "De laatste run vond iets om na te kijken: zie het bericht in Slack."
          : "De uitkomst van de laatste run is onbekend: kijk in Slack.",
    };
  const totaal = sum.winkels.reduce((n, w) => n + (w.per_status.in_paypal || 0), 0);
  if (!totaal) return { tone: "muted", text: "Er zijn geen verzonden PayPal-bestellingen in deze periode." };
  return { tone: "ok", text: `Alles staat in PayPal (${totaal} ${totaal === 1 ? "tracker" : "trackers"}).` };
}
