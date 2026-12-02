/**
 * What the portal may say about Claude.
 *
 * "There is a key" said nothing: with a broken key or an empty account the badge
 * stayed green while no text could be made. Once a day the server asks every Claude
 * model one tiny real question; /api/status and /api/health send what it found.
 *
 * Three answers: it works, it does not, not known. Busy or not asked yet is "not
 * known", never a verdict.
 *
 * Dependency-free on purpose: the unit tests run on plain node.
 */

export interface ClaudeCheck {
  /** true = every model answers, false = something does not work, null = not known. */
  ok: boolean | null;
  /** Why, in plain words (no key, no prompt, no cost). */
  detail: string;
  /** When the server last asked (ISO time), or null. */
  checked: string | null;
}

export interface ClaudeVerdict {
  level: "ok" | "warn" | "fail";
  mark: "✓" | "?" | "✕";
  text: string;
}

/** "2 Dec, 14:05" on the operator's own clock, or "". */
function when(iso: string | null): string {
  const t = iso ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return "";
  return t.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** One verdict for the badge, the health popup and the settings page. */
export function claudeVerdict(hasKey: boolean | undefined, check?: ClaudeCheck | null): ClaudeVerdict {
  if (!hasKey) return { level: "fail", mark: "✕", text: "There is no Claude key on the server" };
  // A server from before this check can only tell that there is a key.
  if (!check) return { level: "ok", mark: "✓", text: "There is a key" };
  const said = check.detail ? check.detail[0].toUpperCase() + check.detail.slice(1) : "";
  const time = when(check.checked);
  const text = (said || "No details") + (time ? ` (checked ${time})` : "");
  if (check.ok === true) return { level: "ok", mark: "✓", text };
  if (check.ok === false) return { level: "fail", mark: "✕", text };
  return { level: "warn", mark: "?", text: `Not known. ${text}` };
}
