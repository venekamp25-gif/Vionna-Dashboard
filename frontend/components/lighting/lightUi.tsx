"use client";

import type { ReactNode } from "react";
import { LIGHT_STORE_CONFIG } from "@/lib/api";
import type { ClaimItem } from "@/lib/lightClaims";
import type { LightStoreKey, TodoItem } from "@/lib/lightDraft";

// Small parts the Home Decor page shares.

/** The bare look, for a field that sits in a row and sets its own width. */
export const FIELD =
  "min-w-0 rounded-[10px] bg-bg-elev-2 border border-border text-[13px] focus:outline-none focus:border-accent";
export const INPUT = `w-full px-3 h-9 ${FIELD}`;
export const BTN =
  "px-3 min-h-8 py-1 rounded-[10px] border border-border text-[12px] text-text-dim hover:border-accent hover:text-accent disabled:opacity-40 disabled:hover:border-border disabled:hover:text-text-dim transition";
export const BTN_SMALL =
  "px-3 min-h-7 py-0.5 rounded-lg border border-border bg-bg-elev text-[11.5px] text-text hover:border-accent disabled:opacity-50 transition";
export const BTN_MAIN =
  "px-4 min-h-10 py-1.5 rounded-[10px] bg-accent text-on-accent text-[13px] font-medium disabled:opacity-40 hover:opacity-90 transition";
export const LINK = "text-accent hover:underline disabled:opacity-40 disabled:no-underline";

export const storeLabel = (s: string) => LIGHT_STORE_CONFIG[s as LightStoreKey]?.label ?? s;
export const storeFlag = (s: string) => LIGHT_STORE_CONFIG[s as LightStoreKey]?.flag ?? "";
export const storeLanguage = (s: LightStoreKey) => LIGHT_STORE_CONFIG[s].language;

/** The server's own sentence, not the technical wrapper around it. */
export function cleanApiError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (
    e instanceof SyntaxError ||
    /^(failed to fetch|load failed|network ?error|the network connection was lost|the internet connection appears|the request timed out)/i.test(
      msg.trim()
    )
  )
    return "No answer from our server. Check your internet. If that works, the server is being updated: try again in a few minutes.";
  const m = msg.match(/^API \S+ → (\d+): ([\s\S]*)$/);
  if (!m) return msg;
  try {
    const body = JSON.parse(m[2]) as { error?: string };
    if (body && typeof body.error === "string" && body.error)
      return body.error.replace(/\s*\(HTTPS?ConnectionPool\([^)]*\):[^)]*\)/, "");
  } catch {
    /* cut off, or a web page: say it in plain words */
  }
  if (["502", "503", "504"].includes(m[1])) return "Our server is restarting. Try again in a minute.";
  return /^\s*</.test(m[2]) || !m[2].trim() ? `Our server answered with error ${m[1]}.` : m[2];
}

/** Scroll to a field and put the cursor in it. */
export function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  const field = el.matches("input,textarea,select,button")
    ? el
    : (el.querySelector<HTMLElement>("input:not([type=checkbox]),textarea") ??
      el.querySelector<HTMLElement>("select,button:not(:disabled)"));
  field?.focus({ preventScroll: true });
}

export function Section({
  step,
  title,
  hint,
  children,
  done,
}: {
  step: number;
  title: string;
  hint: string;
  children: ReactNode;
  done?: boolean;
}) {
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-bg-elev p-4 sm:p-6 lg:p-7">
      <div className="flex items-start gap-3 mb-5">
        <span
          aria-hidden="true"
          className={`shrink-0 w-7 h-7 rounded-full grid place-items-center text-[12px] font-bold border ${
            done ? "bg-accent text-on-accent border-accent" : "bg-bg-elev-2 text-text-dim border-border"
          }`}
        >
          {done ? "✓" : step}
        </span>
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-text tracking-tight">{title}</h2>
          <p className="text-[12px] text-text-dim mt-0.5 leading-relaxed max-w-2xl">{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

export type Tone = "danger" | "warning" | "plain";

const TONES: Record<Tone, string> = {
  danger: "border-danger/40 bg-danger/10",
  warning: "border-warning/40 bg-warning/10",
  plain: "border-border bg-bg-elev-2",
};

export function Box({ tone = "plain", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border px-3.5 py-3 text-[12px] text-text leading-relaxed ${TONES[tone]} ${className}`}>
      {children}
    </div>
  );
}

/** What has to be checked, one line each: what, in which store, and the words it
 *  stands in, so checking is reading one sentence. */
export function ClaimList({ items }: { items: ClaimItem[] }) {
  return (
    <ul className="mt-2 space-y-1.5">
      {items.map((i) => (
        <li key={i.key} className="text-[11.5px] text-text leading-relaxed">
          <strong>{i.label}</strong>
          <span className="text-text-dim"> · {i.stores.map(storeLabel).join(", ")}</span>
          {i.conflict && <span className="text-danger"> · the competitor says the opposite</span>}
          {i.where && <span className="block text-[11px] text-text-dim">&ldquo;{i.where}&rdquo;</span>}
        </li>
      ))}
    </ul>
  );
}

/** Lines that jump to the field they are about. */
export function TodoList({ items }: { items: TodoItem[] }) {
  return (
    <ul className="mt-1.5 space-y-1">
      {items.map((i) => (
        <li key={`${i.target}-${i.text}`} className="text-[12px]">
          <button type="button" onClick={() => jumpTo(i.target)} className="text-left text-text hover:text-accent hover:underline">
            • {i.text}
          </button>
        </li>
      ))}
    </ul>
  );
}
