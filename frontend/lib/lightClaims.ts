/**
 * Home Decor: which specs in our copy still need a look (no React here, so it is
 * tested directly: tests/lightClaims.test.ts).
 *
 * venek, 2026-12-02: after checking the specs the lamp still could not be
 * published. So a claim the operator ticked as checked stays checked: the box
 * goes away, and publish does not ask about it a second time.
 */

/** One store's findings, exactly as the server reports them. */
export interface ClaimFinding {
  /** The copy says it, the competitor's page does not mention it. */
  unverified: string[];
  /** The competitor's page says the opposite. */
  conflicting: string[];
  /** The words each claim stands in. */
  where?: Record<string, string>;
  /** The other shop's own names that stand in our copy. */
  names?: string[];
}

export type ClaimReport = Record<string, ClaimFinding>;

/** One line in the "check these specs" list. */
export interface ClaimItem {
  /** What gets remembered when the operator ticks it. A contradiction has its
   *  own key: ticking "dimmable" must not also tick "the source says it is not". */
  key: string;
  label: string;
  conflict: boolean;
  /** Not a spec: a name of the other shop in our own text. */
  otherShop: boolean;
  stores: string[];
  where: string;
}

const WORDS: Record<string, string> = {
  dimbaar: "dimmable",
  oplaadbaar: "rechargeable",
  draadloos: "cordless",
  solar: "solar powered",
  sensor: "has a sensor",
  stopcontact: "plugs into a socket",
  waterproof: "waterproof",
};
const NOT_WORDS: Record<string, string> = {
  dimbaar: "not dimmable",
  oplaadbaar: "not rechargeable",
  draadloos: "not cordless",
  solar: "not solar powered",
  sensor: "no sensor",
  stopcontact: "no socket needed",
  waterproof: "not waterproof",
};

/** The server's short code ("w30", "ip44", "not:stopcontact") in plain words. */
export function claimLabel(code: string): string {
  if (code.startsWith("not:")) {
    const c = code.slice(4);
    return NOT_WORDS[c] ?? `not ${claimLabel(c)}`;
  }
  if (WORDS[code]) return WORDS[code];
  // A run time or charge time: "dur:3mo" = 3 months, "dur:8h" = 8 hours.
  const d = /^dur:([\d.]+)(h|d|w|mo)$/.exec(code);
  if (d) {
    const [, value, unit] = d;
    const word = ({ h: "hour", d: "day", w: "week", mo: "month" } as Record<string, string>)[unit];
    return `${value} ${word}${value === "1" ? "" : "s"}`;
  }
  const m = /^(ip|energy|lm|w|k|v)([\d.]+|[a-g]\+*)$/i.exec(code);
  if (m) {
    const [, unit, value] = m;
    switch (unit.toLowerCase()) {
      case "ip":
        return `IP${value}`;
      case "energy":
        return `energy class ${value.toUpperCase()}`;
      case "lm":
        return `${value} lumen`;
      case "w":
        return `${value} W`;
      case "k":
        return `${value} K`;
      case "v":
        return `${value} V`;
    }
  }
  return /^[a-z]{1,2}\d+$/i.test(code) ? `${code.toUpperCase()} fitting` : code;
}

/** One line per claim (not per store): contradictions first, then names of the
 *  other shop, then the rest. */
export function claimItems(report: ClaimReport | null | undefined): ClaimItem[] {
  const items = new Map<string, ClaimItem>();
  const add = (store: string, item: Omit<ClaimItem, "stores">) => {
    const have = items.get(item.key);
    if (have) {
      if (!have.stores.includes(store)) have.stores.push(store);
      if (!have.where) have.where = item.where;
    } else {
      items.set(item.key, { ...item, stores: [store] });
    }
  };
  for (const [store, f] of Object.entries(report ?? {})) {
    for (const c of f?.conflicting ?? [])
      add(store, { key: `x:${c}`, label: claimLabel(c), conflict: true, otherShop: false, where: f.where?.[c] ?? "" });
    for (const c of f?.unverified ?? []) {
      // A contradiction is the stronger finding; one line is enough.
      if (!(f.conflicting ?? []).includes(c))
        add(store, { key: c, label: claimLabel(c), conflict: false, otherShop: false, where: f.where?.[c] ?? "" });
    }
    for (const n of f?.names ?? [])
      add(store, {
        key: `n:${n.toLowerCase()}`,
        label: `the other shop's name: ${n}`,
        conflict: false,
        otherShop: true,
        where: f.where?.[n] ?? "",
      });
  }
  const rank = (i: ClaimItem) => (i.conflict ? 0 : i.otherShop ? 1 : 2);
  return [...items.values()].sort((a, b) => rank(a) - rank(b));
}

/** The lines the operator has not ticked as checked yet. */
export function openClaims(report: ClaimReport | null | undefined, checked: string[] | undefined): ClaimItem[] {
  const done = new Set(checked ?? []);
  return claimItems(report).filter((i) => !done.has(i.key));
}

/** The report as it stands in the draft (per store's own flags). */
export function draftClaimReport(
  stores: string[],
  content: Record<
    string,
    | {
        unverifiedClaims?: string[];
        conflictingClaims?: string[];
        claimWhere?: Record<string, string>;
        sourceNameHits?: string[];
      }
    | undefined
  >
): ClaimReport {
  const out: ClaimReport = {};
  for (const s of stores) {
    const c = content[s];
    const unverified = c?.unverifiedClaims ?? [];
    const conflicting = c?.conflictingClaims ?? [];
    const names = c?.sourceNameHits ?? [];
    if (unverified.length || conflicting.length || names.length)
      out[s] = { unverified, conflicting, where: c?.claimWhere, ...(names.length ? { names } : {}) };
  }
  return out;
}
