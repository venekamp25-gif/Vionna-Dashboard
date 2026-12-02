"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, isMissingRoute, lightingApi, type ScrapedProduct } from "@/lib/api";
import { bundleScripts, fetchPageHtmlFromBrowser, looksLikeShopifyPage } from "@/lib/browserScrape";
import { classifyScrapeError, isShopRefusal } from "@/lib/scrapeError";
import type { CompetitorBundle } from "@/lib/lightBundle";
import {
  LIGHT_STORES,
  briefTypes,
  copyText,
  draftAfterImport,
  fillTypes,
  hasImport,
  listAnd,
  mergeOptionWords,
  packOffer,
  readBrief,
  typedTypeWord,
  unpublishedCopy,
  unsavedBundle,
  withBundleRead,
  type LightDraft,
  type LightOptionI18n,
  type LightStoreKey,
} from "@/lib/lightDraft";
import { lampKey, readImport, sameLamp } from "@/lib/lightImport";
import { useLightProduct } from "@/lib/lightProduct";
import { cleanApiError, storeLabel } from "./lightUi";

type Product = NonNullable<ScrapedProduct["product"]>;

/** What another lamp would throw away: another answer = something was written since. */
const atRisk = (d: LightDraft) => JSON.stringify([LIGHT_STORES.map((s) => copyText(d.content[s])), unsavedBundle(d)]);

/**
 * Importing a lamp and everything that follows by itself: reading what it is, the
 * option words per store, and the competitor's bundle. An answer that comes back
 * for an earlier lamp (or after "Start over") is dropped.
 */
export function useLightImport() {
  const { ready, current, patch, reset } = useLightProduct();
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  /** The paste dialog helps when the shop refuses our server. */
  const [paste, setPaste] = useState<{ offer: boolean; open: boolean; reason: "block" | "rate-limit" }>({
    offer: false,
    open: false,
    reason: "rate-limit",
  });
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState("");
  const [translating, setTranslating] = useState(false);
  const [bundleLoading, setBundleLoading] = useState(false);
  /** Another number = another lamp: parts of the page that remember things start again. */
  const [lampId, setLampId] = useState(0);
  const seq = useRef({ import: 0, read: 0, option: 0, bundle: 0 });
  /** The lamp the operator already said "throw this one away" for. */
  const agreed = useRef("");

  /** Everything that is still on its way belongs to the previous lamp. */
  const newLamp = useCallback(() => {
    const s = seq.current;
    s.read++;
    s.option++;
    s.bundle++;
    setReading(false);
    setReadError("");
    setTranslating(false);
    setBundleLoading(false);
    setLampId((n) => n + 1);
  }, []);

  /** What the lamp IS: type per store, power, features, search words. Never blocks
   *  the import. Again from "Re-read" after the description was changed. */
  const readProduct = useCallback(async () => {
    const d = current();
    if (!d.sourceText.trim() && !d.competitorTitle.trim()) return;
    const mine = ++seq.current.read;
    setReadError("");
    setReading(true);
    try {
      const r = await lightingApi.understand({
        source_text: d.sourceText,
        product_title: d.competitorTitle,
        product_type: typedTypeWord(d),
        hints: d.hints ?? undefined,
      });
      if (mine !== seq.current.read) return;
      if (r.error || !r.ok) throw new Error(r.error || "no answer");
      const brief = readBrief(r);
      // Only the words on the page, because Claude did not answer: never over a real reading.
      const had = current().brief;
      if (brief?.checked === false && had && had.checked !== false)
        throw new Error("Claude did not answer, so what was read before stayed");
      patch((x) => {
        // A Dutch word typed while the page was being read brought the other two along: those stay.
        const late = !!x.typesTyped.nl && (!d.typesTyped.nl || x.productTypes.nl.trim() !== d.productTypes.nl.trim());
        const keep = (s: LightStoreKey) => !!x.typesTyped[s] || (late && !!x.productTypes[s].trim());
        const typesTyped = { nl: keep("nl"), de: keep("de"), com: keep("com") };
        return { brief, productTypes: fillTypes({ productTypes: x.productTypes, typesTyped }, briefTypes(brief)) };
      });
    } catch (e) {
      if (mine === seq.current.read) setReadError(cleanApiError(e).replace(/^Could not read the product:\s*/i, ""));
    } finally {
      if (mine === seq.current.read) setReading(false);
    }
  }, [current, patch]);

  /** The option in each market's own words (Kleur/Zwart, Farbe/Schwarz). Without an
   *  answer the server translates each market when you publish. */
  const translateOption = useCallback(async () => {
    const d = current();
    const mine = ++seq.current.option;
    setTranslating(false);
    // Once more while a word is still open; typed words win (mergeOptionWords).
    const full = LIGHT_STORES.every((s) => d.optionValues.every((v) => d.optionI18n?.[s]?.values?.[v]?.trim()));
    if (!d.optionValues.length || full) return;
    setTranslating(true);
    try {
      const r = await lightingApi.optionI18n({ option_name: d.optionName, values: d.optionValues });
      if (mine !== seq.current.option || r.error) return;
      const found: LightOptionI18n = {};
      for (const s of LIGHT_STORES) {
        const e = r[s];
        // Not translated = left open, so the server tries again when you publish.
        if (e?.name && e.values)
          found[s] = {
            name: e.name,
            values: Object.fromEntries(Object.entries(e.values).filter(([v]) => !r.untranslated?.includes(v))),
          };
      }
      patch((x) => ({ optionI18n: mergeOptionWords(found, x.optionI18n) }));
    } catch {
      /* the server translates at publish anyway */
    } finally {
      if (mine === seq.current.option) setTranslating(false);
    }
  }, [current, patch]);

  /** Their bundle. The page is read in this browser (shops refuse our server) and
   *  only the bundle parts go to the server. Never blocks the import. */
  const readBundle = useCallback(
    async (quantity: CompetitorBundle | null) => {
      const d = current();
      if (!d.importedUrl) return;
      const mine = ++seq.current.bundle;
      setBundleLoading(true);
      try {
        const page = await fetchPageHtmlFromBrowser(d.importedUrl);
        if (mine !== seq.current.bundle) return;
        const r = await lightingApi.bundleRead({
          url: d.importedUrl,
          unit: d.competitorUnit,
          product_id: d.importedId,
          ...(page.ok && looksLikeShopifyPage(page.html)
            ? { scripts: bundleScripts(page.html) }
            : { browser_note: page.ok ? "the answer was not the shop's page" : page.reason }),
        });
        if (mine !== seq.current.bundle) return;
        if (r.error || !r.status) throw new Error(r.error || "no answer");
        patch((x) => withBundleRead(x, r, quantity));
      } catch (e) {
        if (mine === seq.current.bundle)
          patch({
            competitorBundleChecked: false,
            competitorBundleNote:
              (isMissingRoute(e)
                ? "The server is being updated, so we could not check for a bundle."
                : "Could not check for a bundle right now.") +
              " Try again in a few minutes, or look at their page and fill in the rows yourself.",
          });
      } finally {
        if (mine === seq.current.bundle) setBundleLoading(false);
      }
    },
    [current, patch]
  );

  /** Another lamp throws this one away: ask when there is text no store has yet. */
  const mayReplace = useCallback(
    (url: string): boolean => {
      const d = current();
      if (hasImport(d) && sameLamp(d.importedUrl, url)) return true;
      const lost = unpublishedCopy(d);
      const loose = unsavedBundle(d);
      const ok =
        (loose.length === 0 ||
          confirm(
            `The bundle for ${listAnd(loose.map(storeLabel))} is not saved on the product. Press "Copy for Claude" first. ` +
              "Import another lamp without it?"
          )) &&
        (lost.length === 0 ||
          confirm(
            `The text for ${listAnd(lost.map(storeLabel))} is not published yet. ` +
              "Import another lamp and throw this one away?"
          ));
      // Only a real yes counts, and only for what stood there then.
      agreed.current = ok && lost.length + loose.length > 0 ? lampKey(url) + atRisk(d) : "";
      return ok;
    },
    [current]
  );

  /** We HAVE the product, whichever way it came in: our server, this browser, or a
   *  manual paste. */
  const take = useCallback(
    (p: Product, url: string, pageText?: string | null, pageStatus?: string) => {
      const lamp = readImport(p, url, pageText, pageStatus);
      const before = current();
      agreed.current = "";
      if (!(hasImport(before) && sameLamp(before.importedUrl, url))) newLamp();
      // The link field keeps what stands in it by now.
      patch((d) => ({ ...draftAfterImport(d, lamp), competitorUrl: d.competitorUrl.trim() || lamp.url }));
      void readProduct();
      void translateOption();
      void readBundle(lamp.quantity);
    },
    [current, newLamp, patch, readProduct, translateOption, readBundle]
  );

  /** Publishing started: the lamp that is still being read stays out. */
  const stopImport = () => {
    if (!importing) return;
    seq.current.import++;
    agreed.current = ""; // published instead: the earlier yes is over
    setImporting(false);
    setNote("The other lamp was not loaded, because you published this one. Press Import to read it.");
  };

  const runImport = async () => {
    const field = current().competitorUrl;
    // A shared text ("Look at this lamp https://…"): only the link in it.
    const url = (/https?:\/\/[^\s"'<>]+/i.exec(field)?.[0].replace(/[.,;)]+$/, "") ?? field).trim();
    if (!url || importing || !mayReplace(url)) return;
    patch({ competitorUrl: url }); // the paste dialog gets the clean link too
    const mine = ++seq.current.import;
    const late = () => mine !== seq.current.import;
    const texts = () => JSON.stringify(LIGHT_STORES.map((s) => copyText(current().content[s])));
    const textsBefore = texts();
    setImporting(true);
    setError("");
    setNote("");
    setPaste((x) => ({ ...x, offer: false, open: false }));
    try {
      let p: Product;
      let pageText: string | null | undefined;
      let pageStatus: string | undefined;
      try {
        const res = await api.scrape(url);
        if (res.error || !res.product) throw new Error(res.error || "Nothing came back");
        p = res.product;
        pageText = res.page_text;
        pageStatus = res.page_text_status;
      } catch (e) {
        if (late()) return;
        const raw = e instanceof Error ? e.message : String(e);
        const failure = classifyScrapeError(raw);
        if (failure !== "other") setPaste({ offer: true, open: false, reason: failure });
        // Only a shop that refuses OUR server: a restart or a timeout is not
        // "this shop blocks us".
        if (failure === "other" || !isShopRefusal(raw)) throw e;
        // The shop refuses our server's address, not the product: the same page
        // opens in a normal browser. So read it from THIS browser.
        const why = failure === "rate-limit" ? "this shop limits our server" : "this shop blocks our server";
        setNote(`Reading it from your browser, because ${why}…`);
        const own = await api.scrapeFromBrowser(url);
        if (late()) return;
        if (own.error || !own.product) {
          setNote("");
          throw new Error(
            `${cleanApiError(e)} Reading it from your browser did not work either (${own.error || "no product came back"}). ` +
              'Use "Paste it by hand" below.'
          );
        }
        p = own.product;
        pageText = own.page_text;
        pageStatus = own.page_text_status;
        setNote(`Read from your browser, because ${why}.`);
      }
      if (late()) return;
      setPaste((x) => ({ ...x, offer: false }));
      if (texts() !== textsBefore && !sameLamp(current().importedUrl, url))
        throw new Error("A text changed while we were reading, so this lamp stayed. Press Import again to go to the other one.");
      take(p, url, pageText, pageStatus);
    } catch (e) {
      if (!late()) setError(cleanApiError(e));
    } finally {
      if (!late()) setImporting(false);
    }
  };

  const openPaste = () => setPaste((x) => ({ ...x, open: true }));
  const closePaste = () => setPaste((x) => ({ ...x, open: false }));
  const takePasted = (p: Product) => {
    const url = current().competitorUrl.trim();
    if ((!url || agreed.current !== lampKey(url) + atRisk(current())) && !mayReplace(url)) return; // Cancel: the pasted text stays
    closePaste();
    seq.current.import++; // the try from this browser may still be running
    setImporting(false);
    setError("");
    setPaste((x) => ({ ...x, offer: false }));
    setNote("Pasted by hand, because this shop refuses our server.");
    take(p, url, null, "unavailable");
  };

  const startOver = useCallback(() => {
    seq.current.import++;
    setImporting(false);
    setError("");
    setNote("");
    setPaste((x) => ({ ...x, offer: false, open: false }));
    newLamp();
    reset();
  }, [newLamp, reset]);

  // The page was reloaded before the answers came: ask once more.
  const resumed = useRef(false);
  useEffect(() => {
    if (!ready || resumed.current) return;
    resumed.current = true;
    const d = current();
    if (!hasImport(d)) return;
    if (d.sourceText.trim() && !d.brief) void readProduct();
    void translateOption();
    if (!d.competitorBundleChecked) void readBundle(packOffer(d));
  }, [ready, current, readProduct, translateOption, readBundle]);

  return {
    importing,
    error,
    note,
    paste,
    reading,
    readError,
    translating,
    bundleLoading,
    lampId,
    runImport,
    stopImport,
    readProduct,
    retryBundle: () => void readBundle(packOffer(current())),
    openPaste,
    closePaste,
    takePasted,
    startOver,
  };
}
