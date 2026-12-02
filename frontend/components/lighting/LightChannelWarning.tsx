"use client";

import { useEffect, useRef, useState } from "react";
import { lightingApi } from "@/lib/api";
import { listAnd, type LightStoreKey } from "@/lib/lightDraft";
import { BTN_SMALL, Box, cleanApiError, storeLabel } from "./lightUi";

/** Can each store's app open sales channels? A check that gives no answer shows no
 *  warning: it never blocks anything. */
export function LightChannelWarning({ stores }: { stores: LightStoreKey[] }) {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof lightingApi.channelCheck>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    lightingApi
      .channelCheck()
      .then((r) => alive.current && setInfo(r))
      .catch(() => {});
    return () => {
      alive.current = false;
    };
  }, []);

  /** Also opens every channel at once for the lamps that are already published. */
  const recheck = async () => {
    setBusy(true);
    setNote("");
    try {
      const heal = await lightingApi.channelsHeal();
      const fresh = await lightingApi.channelCheck(true); // not the server's answer of minutes ago
      if (!alive.current) return;
      // No answer about a store that had no permission: not a yes, so its warning stays.
      const unsure = stores.filter((s) => info?.stores?.[s]?.ok === false && fresh.stores?.[s]?.ok == null);
      setInfo({ ...fresh, stores: { ...fresh.stores, ...Object.fromEntries(unsure.map((s) => [s, info?.stores?.[s]])) } });
      const opened = Object.values(heal.report ?? {}).reduce((n, r) => n + (r?.opened ?? 0), 0);
      const blocked = Object.entries(fresh.stores ?? {})
        .filter(([, v]) => v?.ok === false)
        .map(([k]) => storeLabel(k));
      setNote(
        unsure.length
          ? `Could not check ${listAnd(unsure.map(storeLabel))} right now. Try again in a minute.`
          : blocked.length
            ? `${listAnd(blocked)} still has no permission. Approve it in Shopify, then check again.`
            : `Permission is fine. Opened ${opened} ${opened === 1 ? "channel" : "channels"} for lamps from before.`
      );
    } catch (e) {
      if (alive.current) setNote(`Could not check right now (${cleanApiError(e)}). Try again in a minute.`);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const blocked = stores.filter((s) => info?.stores?.[s]?.ok === false);
  if (!blocked.length) return note ? <p role="status" className="text-[11.5px] text-text-dim">{note}</p> : null;
  return (
    <Box tone="warning">
      <strong>Sales channels:</strong> the app for {listAnd(blocked.map(storeLabel))} may not open sales channels yet. The lamp
      is still made, but only on the channels Shopify opens by itself. Fix: give that store&apos;s app the permissions
      read_publications and write_publications in Shopify and approve them. The portal then opens every channel by itself,
      also for lamps from before.
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <button type="button" onClick={() => void recheck()} disabled={busy} className={BTN_SMALL}>
          {busy ? "Checking…" : "I added them, check again"}
        </button>
        <span role="status" className="text-text-dim">
          {note}
        </span>
      </div>
    </Box>
  );
}
