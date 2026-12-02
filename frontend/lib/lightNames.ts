/**
 * Home Decor: lamp names (no React here, so it is tested directly:
 * tests/lightNames.test.ts).
 *
 * A lamp name is a prefix in capitals plus one word ("PLUGIFY Aora"). It is the
 * same in every store, with one exception: the German menu calls the cordless wall
 * lamps LUMIFY where the Dutch one says LUNIFY (measured 2 Dec 2026).
 */

export type NameStore = "nl" | "de" | "com";

const PREFIX_BY_STORE: Record<string, Partial<Record<NameStore, string>>> = { LUNIFY: { de: "LUMIFY" } };

/** The server's own words for "which prefix does each store use". */
export interface PrefixMap {
  prefix: string | null;
  perStore: Partial<Record<NameStore, string>>;
}

const tidy = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();
const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "PLUGIFY Aora" → PLUGIFY + Aora. "Namlan" → no prefix. */
export function splitName(name: string): { prefix: string; word: string } {
  const words = tidy(name).split(" ");
  if (words.length >= 2 && new RegExp("^[A-ZÀ-Þ]{3,}[™®]?$", "u").test(words[0]))
    return { prefix: words[0].replace(/[™®]/g, ""), word: words.slice(1).join(" ") };
  return { prefix: "", word: tidy(name) };
}

/** The name this store gets: what the operator typed for it, else the shared name
 *  with that store's own prefix. */
export function storeName(
  base: string,
  store: NameStore,
  typed?: Partial<Record<NameStore, string>> | null,
  map?: PrefixMap | null
): string {
  const own = tidy(typed?.[store]);
  if (own) return own;
  const { prefix, word } = splitName(base);
  if (!prefix) return tidy(base);
  const fromServer = map?.prefix === prefix ? tidy(map.perStore?.[store]) : "";
  return `${fromServer || PREFIX_BY_STORE[prefix]?.[store] || prefix} ${word}`;
}

export function storeNames(
  base: string,
  stores: NameStore[],
  typed?: Partial<Record<NameStore, string>> | null,
  map?: PrefixMap | null
): Partial<Record<NameStore, string>> {
  const out: Partial<Record<NameStore, string>> = {};
  for (const s of stores) {
    const n = storeName(base, s, typed, map);
    if (n) out[s] = n;
  }
  return out;
}

/** The operator picked another prefix: "PLUGIFY Aora" → "AMBIENTIFY Aora", or just
 *  "Aora" without one. A long title is not a lamp name and stays as it is. */
export function withPrefix(name: string, prefix: string, known: string[]): string {
  const [old, ...rest] = tidy(name).split(" ");
  const all = [...known, ...Object.values(PREFIX_BY_STORE).flatMap((m) => Object.values(m))];
  // A phone makes "Plugify" of it: the same prefix.
  const bare = rest.length && all.includes(old.replace(/[™®]/g, "").toUpperCase()) ? rest.join(" ") : tidy(name);
  if (!bare || bare.split(" ").length > 2) return tidy(name);
  return prefix ? `${prefix} ${bare}` : bare;
}

/** May this name be filled in by itself? Never over a name the operator typed. */
export function mayFillName(d: { productName: string; competitorTitle: string; nameSource: string }): boolean {
  const n = tidy(d.productName);
  return !n || n === tidy(d.competitorTitle) || d.nameSource === "auto";
}

// ── the name inside a text ───────────────────────────────────────────────────
// Only the whole name counts. Swapping the second word alone turned "One lamp for
// one room" into nonsense, and a plain \b missed "Mushé".

const LETTER = "[\\p{L}\\p{N}]";
const namePattern = (name: string) => tidy(name).split(" ").map(escapeRx).join("\\s+");

/** Does the text say exactly this name? */
export function nameInText(name: string, text: string): boolean {
  return !!tidy(name) && new RegExp(`(?:^|[^\\p{L}\\p{N}])${namePattern(name)}(?!${LETTER})`, "u").test(text || "");
}

/** The same text with the new name. Where the new name already stands, nothing
 *  changes (so "Luno" → "PLUGIFY Luno" never becomes "PLUGIFY PLUGIFY Luno"). */
export function replaceName(text: string, from: string, to: string): string {
  const a = tidy(from);
  const b = tidy(to);
  if (!a || !b || a === b) return text;
  const swap = (part: string) =>
    part.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${namePattern(a)}(?!${LETTER})`, "gu"), (_m, before: string) => before + b);
  if (!nameInText(a, b)) return swap(text);
  // The new name holds the old one: leave the places that already have it alone.
  const keep = new RegExp(`(${namePattern(b)})(?!${LETTER})`, "gu");
  return text
    .split(keep)
    .map((part, i) => (i % 2 ? part : swap(part)))
    .join("");
}

/** What a replacement leaves behind and a person should look at: the name with
 *  something glued to it ("Bäumleins"), and the second word on its own. */
export function nameLeftovers(text: string, old: string, now: string): string[] {
  const name = tidy(old);
  if (!name || name === tidy(now)) return [];
  const out = new Set<string>();
  const glued = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${namePattern(name)}${LETTER}+)`, "gu");
  for (const m of (text || "").matchAll(glued)) out.add(tidy(m[1]));
  const { word } = splitName(name);
  if (word !== name && word.length >= 4 && !nameInText(word, now)) {
    const alone = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${namePattern(word)}${LETTER}*)`, "gu");
    // Where the whole old name still stands, the button takes care of it.
    const rest = replaceName(text || "", name, "\u0001");
    for (const m of rest.matchAll(alone)) if (![...out].some((x) => x.endsWith(tidy(m[1])))) out.add(tidy(m[1]));
  }
  return [...out].slice(0, 4);
}

// ── is the name free? ────────────────────────────────────────────────────────

export interface NameRow {
  store: string;
  title: string;
  status?: string;
  id?: number | string | null;
  why?: string;
}

export interface NameStoreStatus {
  name: string;
  status: "free" | "taken" | "elsewhere" | "close" | "unknown";
  taken: NameRow[];
  close: NameRow[];
}

export interface NameStatusLine {
  tone: "ok" | "warn" | "bad" | "dim";
  text: string;
}

/** One store's answer as a sentence. `own`: the ids of this very lamp, published a
 *  moment ago, so it does not block itself. */
export function nameStatusLine(
  store: string,
  s: NameStoreStatus | null | undefined,
  label: (store: string) => string,
  own: (string | number | null | undefined)[] = []
): NameStatusLine {
  if (!s) return { tone: "dim", text: "not checked yet" };
  const mine = new Set(own.filter((x) => x !== null && x !== undefined).map(String));
  const others = (s.taken ?? []).filter((t) => !mine.has(String(t.id)));
  const self = (s.taken ?? []).some((t) => t.store === store && mine.has(String(t.id)));
  if (self) return { tone: "ok", text: "this lamp, already published here" };
  switch (s.status) {
    case "taken": {
      const t = others.find((x) => x.store === store) ?? others[0];
      return { tone: "bad", text: `already used here${t ? ` by "${t.title}"${t.status ? ` (${t.status})` : ""}` : ""}` };
    }
    case "elsewhere": {
      if (others.length === 0) return { tone: "ok", text: "free" };
      const where = [...new Set(others.map((t) => label(t.store)))].join(" and ");
      return { tone: "warn", text: `free here, but used in ${where}: only fine if it is the same lamp` };
    }
    case "close": {
      const c = s.close?.[0];
      return { tone: "warn", text: `free, but close to "${c?.title ?? "another lamp"}"${c?.why ? ` (${c.why})` : ""}` };
    }
    case "free":
      return { tone: "ok", text: "free" };
    default:
      return { tone: "dim", text: "could not check" };
  }
}
