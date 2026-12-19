/**
 * What the margin watch may put on screen, kept free of React so it can be
 * unit-tested directly (`npm test` in frontend/).
 *
 * Three rules live here, because all of them are about never showing figures
 * (or an alarm) that do not belong to what the operator is looking at:
 *
 * 1. Only the newest request may change the screen. The 120-day view can take
 *    minutes, so switching back to 5 days while it loads is normal, and the
 *    late answer used to replace the 5-day figures under a menu that still
 *    said "5 days".
 * 2. Every window keeps its own figures and its own notice, and a look that
 *    brings no figures never takes good ones away.
 * 3. "The first calculation is still running" is not a failure. The report
 *    sends it as `error` because there are no figures yet, together with
 *    `refreshing: true`.
 */

export type CogsScope = "daily" | "weekly";

/**
 * How long a calculation takes, per window. One place, so the menu, the button
 * and the waiting text cannot drift apart. Measured: 8 to 18 seconds for 5 days
 * and just under 2 minutes for 120 days (19 Dec 2026), and it takes longer when
 * ServicePoints is slow.
 */
export const CALC_TIME: Record<CogsScope, string> = {
  daily: "about 20 seconds",
  weekly: "2 to 3 minutes",
};

/**
 * "3 min ago": easier to judge than a timestamp. Counted from the moment of the
 * calculation, not from the age the answer came in with: figures that stay on
 * screen after a failed look keep getting older.
 */
export function ageLabel(generatedAt: string | null | undefined, now: number): string {
  const seconds = (now - Date.parse(generatedAt ?? "")) / 1000;
  if (Number.isNaN(seconds)) return "an unknown moment";
  if (seconds < 90) return "just now";
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min ago`;
  const hrs = Math.round(min / 60);
  if (hrs < 48) return `${hrs} hour${hrs === 1 ? "" : "s"} ago`;
  return `${Math.round(hrs / 24)} days ago`;
}

export interface LatestHandlers<T> {
  /** Right before the request goes out. */
  start: () => void;
  done: (value: T) => void;
  fail: (error: unknown) => void;
}

/**
 * Returns a function that runs a request and reports back only while it is the
 * newest one. An older request that answers (or fails) later does nothing at
 * all: no figures, no error, and it does not end the loading state either,
 * because the newest request is still under way.
 */
export function createLatest() {
  let newest = 0;
  return async function run<T>(
    request: () => Promise<T>,
    on: LatestHandlers<T>
  ): Promise<void> {
    const mine = ++newest;
    on.start();
    try {
      const value = await request();
      if (mine === newest) on.done(value);
    } catch (e) {
      if (mine === newest) on.fail(e);
    }
  };
}

/** The part of the report (CogsOverview in lib/api.ts) that decides the notice. */
export interface OverviewState {
  configured?: boolean;
  error?: string;
  detail?: string;
  refreshing?: boolean;
}

export type OverviewNotice = "none" | "not-connected" | "calculating" | "failed";

/**
 * Which notice an answer asks for. Not connected, still calculating and could
 * not be read are three different things and must never look the same.
 */
export function overviewNotice(answer: OverviewState | null): OverviewNotice {
  if (!answer) return "none";
  if (answer.configured === false) return "not-connected";
  if (!answer.error) return "none";
  return answer.refreshing ? "calculating" : "failed";
}

/** What one window has on screen. */
export interface WindowState<T> {
  /** The last figures that came in. Never an answer without figures. */
  data: T | null;
  /** The latest answer, if that one brought no figures. */
  problem: OverviewState | null;
}

export interface MarginScreen<T> {
  windows: Record<CogsScope, WindowState<T>>;
  /** "look" reads what is stored, "recalculate" has it worked out again. */
  loading: false | "look" | "recalculate";
}

/** The page starts by looking, so it says "Loading…" from the first paint. */
export function firstScreen<T>(): MarginScreen<T> {
  const empty = { data: null, problem: null };
  return { windows: { daily: empty, weekly: empty }, loading: "look" };
}

/** A request goes out. What is on screen stays until the answer is in. */
export function started<T>(screen: MarginScreen<T>, force: boolean): MarginScreen<T> {
  return { ...screen, loading: force ? "recalculate" : "look" };
}

/** The newest request answered: new figures, or a notice above the old ones. */
export function answered<T extends OverviewState>(
  screen: MarginScreen<T>,
  scope: CogsScope,
  answer: T
): MarginScreen<T> {
  return settle(
    screen,
    scope,
    overviewNotice(answer) === "none"
      ? { data: answer, problem: null }
      : { data: screen.windows[scope].data, problem: answer }
  );
}

/** The newest request did not get through at all. */
export function failed<T>(
  screen: MarginScreen<T>,
  scope: CogsScope,
  error: unknown
): MarginScreen<T> {
  const text = error instanceof Error ? error.message : "could not load";
  return settle(screen, scope, {
    data: screen.windows[scope].data,
    problem: { error: text },
  });
}

/** What the last Apply on a product did, in whichever window it was pressed. */
export interface ApplyResult {
  /** The new price the way it is shown, e.g. "49,95 EUR". */
  price: string;
  /** Variant ids that were asked to change, and those that did. */
  sent: string[];
  updated: string[];
  /** Why, for those that did not. */
  error: string;
}

/**
 * The line under Apply, counted against the sizes of the row it stands in. The
 * same lamp can have one size in the 5-day table and three in the 120-day one,
 * where "1/1 sizes" would read as if all three were done.
 */
export function applyLine(result: ApplyResult | undefined, sizes: string[]): string {
  if (!result) return "";
  const sent = sizes.filter((id) => result.sent.includes(id)).length;
  const updated = sizes.filter((id) => result.updated.includes(id)).length;
  if (updated) {
    return (
      `✓ ${updated}/${sizes.length} sizes now ${result.price}` +
      (sent > updated ? ` — ${sent - updated} failed` : "")
    );
  }
  return sent ? `✕ ${result.error}` : "";
}

function settle<T>(
  screen: MarginScreen<T>,
  scope: CogsScope,
  next: WindowState<T>
): MarginScreen<T> {
  return { windows: { ...screen.windows, [scope]: next }, loading: false };
}
