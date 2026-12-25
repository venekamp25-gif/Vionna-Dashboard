# Vionna Dashboard — working notes for Claude

Product-import tool for the Vionna Shopify stores (Denmark + France). Scrapes a
competitor product, generates per-store content via Claude, makes model photos
via Higgsfield (Nano Banana), and publishes to Shopify with variants, metafields
and sales channels.

- Frontend: Next.js on Netlify — `frontend/` (auto-deploys on push to `main`)
- Backend: Python Flask on a DigitalOcean droplet — `backend/server.py`
  - Public base URL: `https://188-166-11-177.nip.io`
  - Self-updates from `main` automatically (see "Deploy & self-update" below);
    bump `backend/version.txt` for any backend change so the droplet picks it up.
- Repo is PUBLIC — never commit secrets. `.env`, `tokens.json`, `slack_config.json`
  are gitignored and live only on the droplet — as do `spy_shield.jsonl` (visitor
  records of the Spy Shield beacon, see below), `ptest.jsonl` (A/B cart counts)
  and `ptest_drops.json` (its dropped beacons per day).

---

## 🔄 Deploy & self-update (backend, since v1.249.0)

Deploying the backend = push to `main` with a higher `backend/version.txt`.
Nothing else. The droplet installs it itself within ~10 minutes:

- `_self_update_loop` in `backend/server.py` (daemon thread, right after the
  backup loop) checks the local `/api/version` every 10 min and, when
  `update_available`, POSTs `http://127.0.0.1:$PORT/api/update` (PORT default
  5000). That call is genuinely local (no `X-Forwarded-*` headers), so the
  security gate on `/api/update` lets it through tokenless. After the pull the
  process restarts itself.
- There is deliberately **no systemd unit / cron** for updates: the updater
  lives inside `server.py` so it deploys with every update and can never be
  missing from the box. (History: the old `api_update` comment referred to a
  systemd self-updater that was never actually created; when the security
  harding gated `/api/update`, the employee-facing "Install update" banner
  button broke too and the droplet silently sat on v1.244 while `main` was at
  v1.247 — security fixes included. The banner in the legacy `index.html` is
  now informational only.)
- Verify from anywhere: `curl https://188-166-11-177.nip.io/api/version` →
  `"self_update":"active"` means the updater thread is running; after a push,
  `local` should equal `remote` within ~10 min.
- **What it ships** (`_updater_files()`): `backend/index.html`, `server.py`,
  `shipping_check.py`, `frontend/lib/names.ts` and `version.txt` LAST — all
  fetched first, written only when every fetch succeeded. Any repo file
  `server.py` reads at runtime MUST be in that list (test_name_pool checks it):
  until v1.325 names.ts was not, and the droplet counted the name pool on the
  10 June list (279 names) — "1 of 279 free" Slack pings after every deploy
  while 1,003 of 1,425 were free. A names.ts write failure never blocks a code
  deploy (`_UPDATER_OPTIONAL`); `_name_pool_sync()` also repairs it at boot.
  Watch loops keep their "already warned" state ON DISK (the process restarts
  on every deploy): e.g. `backend/name_pool_watch.json`.
- **The RUNNING version's list ships the next release.** A release that adds
  a new local `.py` module or runtime file must go in two steps (first a
  release that adds it to `_updater_files()`, then the one that imports it),
  or the droplet boots without it. Data files (`_UPDATER_OPTIONAL`) may fail
  to fetch or write without blocking the code deploy.
- Kill switch: set `SELF_UPDATE=0` in the droplet's `.env` (or environment).
  Local dev (`start.bat`) and pytest skip the updater automatically
  (`DEV_LOCAL=1` / pytest import guard) — otherwise it would overwrite your
  working tree with the GitHub versions.
- If the droplet ever runs a version older than v1.249.0 (pre-updater), one
  manual kick in the DigitalOcean console is needed:
  `curl -X POST http://127.0.0.1:5000/api/update`
- Known limit (pre-existing): the updater runs inside the Flask process, so if
  the process is down or a bad release crashes on boot, nothing can self-heal —
  that needs the DO console.

---

## 🌐 Scraper egress proxy (since v1.257.0)

Competitor shops rate-limit the droplet's **datacentre IP**, not our code — the
recurring "the dashboard can't read the competitor" reports (#28, #32, #34) are
all this. Measured while #34 was open: murci.co.uk answered 429 to the droplet
and 200 to the same requests from another IP; identical bestseller scans took
123s on the droplet vs ~5s elsewhere.

`_scrape_get` therefore sends every competitor request through a proxy with
residential IPs when one is configured.

**Configure it in the dashboard** (since v1.259.0): Settings → *Scraper proxy —
competitor access*. Paste the provider's gateway URL, press **Save and test**.
The backend writes it to `.env`, applies it to the running process (no restart —
`_scraper_proxies` reads `os.getenv` per request) and then proves it works by
comparing our egress IP with and without the proxy. If the IP does *not* change
it says so: `_scrape_request` falls back to a direct connection on proxy
failure, so a wrong password otherwise looks exactly like success.

Behind the form, the same two `.env` keys as before (gitignored — the URL holds
credentials, never commit it). Editing them by hand still works:

```
SCRAPER_PROXY_URL=http://user:pass@gateway.provider.net:port
SCRAPER_PROXY=0        # kill switch — direct traffic again (restart to apply)
```

`POST /api/save_scraper_proxy` is token-gated and only ever writes those two
keys (`_ENV_ALLOWED_KEYS`); it rejects a URL containing whitespace, a malformed
port, or a non-http(s) scheme, and never logs or returns the value.
`GET /api/scraper_proxy_status` is the non-secret view — unlike `/api/health` it
tells "no URL set" apart from "kill switch on".

- Unset = direct traffic, exactly as before. The code ships inert until the key
  is set, so deploying it changes nothing on its own.
- Asset CDNs (`cdn.*`), localhost and **our own public host** always go direct:
  images are most of the bytes, aren't what gets rate-limited, and residential
  proxies bill per GB. (Our own host matters since v1.279.0 — publish downloads
  generated photos from `/api/hf_media`, see below.)
- A proxy that is down falls back to a direct request (logged) rather than
  taking the scraper with it.
- Verify from anywhere: `curl https://188-166-11-177.nip.io/api/health` →
  `"scraper_proxy":true`. Then
  `curl "https://188-166-11-177.nip.io/api/bestseller_scan?domain=murci.co.uk"`
  should return `ok:true` instead of the 429 "blocked" message.

---

## 🛡️ Spy Shield beacon (since v1.314.0, hardened in v1.315.0, derived default token in v1.316.0)

- **Derived default token (v1.316.0):** when `.env` has no `SPY_SHIELD_BEACON_TOKEN`,
  the droplet accepts `sha256('spy-shield-beacon:' + <DK admin token>)[:32]` (one-way,
  reveals nothing about the admin token). The owner computes the same URL on his
  laptop with `~/Documents/spy-shield/install.py --beacon-url` — no dashboard login
  needed to configure the six themes. Rotate in the tab pins an explicit token that
  wins over the derived one; rotating the DK admin token changes the derived URL
  (re-paste or Rotate). `SPY_SHIELD_BEACON_DERIVE=0` disables the derivation.

"Spy Shield" is a theme snippet (repo `vionna-store-themes`) that shows a fake
"502 Bad Gateway" to competitor-research traffic (PPSpy, Koala, WinningHunter,
…) on the six stores. Every decision it takes sends ONE small JSON record via
`navigator.sendBeacon` to a beacon URL set in the theme settings. The theme
**refuses Block mode while that URL field is empty** ("never block blind"), so
this backend is the prerequisite for ever switching a store to Block.

- **Route:** `POST /api/spy_shield/<token>` — **ungated by design** (storefront
  browsers post to it; there is no session). What keeps it safe instead:
  the path token is compared constant-time against `SPY_SHIELD_BEACON_TOKEN`
  (wrong or missing → still 204, counted as rejected: no oracle); body ≤ 2 KB;
  JSON object with `event:"spy_shield"` and `ss_action` ∈ allow/monitor/block;
  field whitelist (`_SS_FIELDS`) with per-field truncation, 0/1 coercion and a
  UTF-8 check (a lone-surrogate escape is rejected as `shape` before it costs
  budget); rate limit **30/min and 300/day per IP** and 20 000/day globally
  (silent drop — the per-IP daily cap is what stops one source from eating the
  whole day budget); **append-only** to `backend/spy_shield.jsonl` (ASCII-only
  lines) and **no other side effect** (no Slack, no PR, no shop call — "no
  auto-actions ever"). Every branch answers `204` with an empty body; the
  handler is wrapped so `handle_error` can never turn a crash into a JSON 500.
  Kill switch: `SPY_SHIELD_BEACON=0` in `.env`.
- **The token is public by design.** The theme prints the beacon URL in the
  source of every storefront page, so `SPY_SHIELD_BEACON_TOKEN` is spam-gating,
  not authentication: it only keeps random scanners out; the rate limits and
  the append-only/no-side-effect route are the actual protection. Never reuse
  it for anything else. Consequence: **anyone with the URL can forge a record**
  (a red "Buyers in flagged sessions" tile, an `ss_pt` alarm). The tab therefore
  shows how many browsers are behind a red tile and the checklist says: open
  the order / read the raw log before acting, never act on one red tile.
- **Client IP** = the LAST `X-Forwarded-For` hop (the one Caddy appended), and
  only when the request came in over loopback (= via Caddy); otherwise
  `remote_addr`. A first hop is poster-controlled and is ignored. To make
  "every request passes Caddy" true, **Flask binds to `127.0.0.1` since v1.315**
  (`BIND_HOST` in `.env` overrides; Caddy and the self-updater both talk to
  127.0.0.1 already). Werkzeug's access log skips `/api/spy_shield/` lines.
- **Privacy:** the raw IP and the user-agent are never stored. The record
  carries `browser_key = sha256(daily_salt + ip + ua[:120])`, `daily_salt =
  sha256(DROPLET_TOKEN_SECRET + YYYY-MM-DD)`. The salt must come from
  `DROPLET_TOKEN_SECRET` (always set on the droplet — the gates fail closed
  without it); on a box without it a random per-process salt is used, **never
  the beacon token** (that is public, so the key would be recomputable). The
  key rotates daily, so "unique browsers" are **browser-days**.
- **Token:** `SPY_SHIELD_BEACON_TOKEN` in the droplet's `.env`, minted from the
  dashboard: `POST /api/spy_shield/setup` (gated, body `{"rotate": bool}`) writes
  it through `_env_write` (it is on `_ENV_ALLOWED_KEYS`), applies it to
  `os.environ` live (no restart) and returns only `beacon_url`
  (`https://188-166-11-177.nip.io/api/spy_shield/<token>`). **Rotating does NOT
  downgrade the themes:** the theme only refuses Block when the URL field is
  empty, so a store left in Block with the old URL keeps serving 502s while
  every beacon is dropped as `token` — blocking blind. Set the stores to
  Monitor before rotating and re-paste right away; the tab shows a warning
  banner while `dropped.token` keeps rising.
- **Log:** `backend/spy_shield.jsonl` (gitignored, droplet-only, in the daily
  backup list of `_run_backup`). One line per record: `ts`, `day` (UTC),
  `store` (dk/fr/fi/nl/com/de/unknown from `shop.permanent_domain`),
  `browser_key` + the whitelisted `ss_*` fields. **Bounded:** `_ss_prune`
  rewrites it once a day (temp file + `os.replace` under `_SS_LOCK`) keeping 90
  days, and above 100 MB new records are dropped as `full`. The prune runs from
  the digest tick, never from the beacon route.
- **Reading it:** the Tools menu entry **"Spy Shield"** opens `/spy-shield`
  (full-screen page like Margin watch) which calls
  `GET /api/spy_shield/summary?days=7|14|30&store=all|dk|…` (gated: session
  token OR `X-Notify-Token` = `NOTIFY_SECRET`, so master-dashboard can pull the
  digest line server-to-server — that caller gets `beacon_url: null`, the
  write token is dashboard-session information). A period of N days = today +
  N-1 UTC days. Per store: hits × reason × action, `block_tier_hits` (the
  "Would-be blocks" tile: what WOULD get the 502 — in Monitor `by_action.block`
  stays 0), browser-days, `utm_hits`, `first_hit_at` + `active_days` (the
  14-clean-days rule per store), `pt_alarm` + `pt_alarm_active` (records from a
  preview theme count as an alarm only when > 5 % or > 10 AND newer than 2
  days — venek's own duplicate-theme tests must not paint the tab red for
  weeks), daily counts, last 20 hits (never `browser_key`), and
  **`buyers_flagged`**: Vionna orders (DK/FR/FI, via `tokens.json`) whose
  `landing_site` path matches a block-tier record of the same store within
  ±60 min — by page and time, not by cookie, so a coincidence is possible;
  `matched_browsers` says how many browsers are behind the matches. That
  counter must be 0 before a store goes to Block; `null` means orders could
  not be read (no token / no `read_orders`) — not proof of 0 (orange tile).
  Orders are cached per (store, window) for 30 min; a failed read only 60 s.
  Light Supplier is not wired up (their tokens are in `LIGHT_TOKENS` /
  `_shop_entry`, `read_orders` unverified) — the tab says so.
- **Daily Slack line (stopgap):** `_spy_shield_digest_tick` posts one line at
  ~09:05 **droplet-local time (UTC → 11:05 NL in summer)** via the bug-report
  webhook (`_slack_webhook_url`), only when there are records; the posted day
  is persisted in `backend/spy_shield_digest.json` so a self-update restart
  cannot post twice. Since v1.325 it says what the numbers are: real coverage
  ("data sinds 28-09, N dagen" instead of a bare "14d"), would-be blocks as
  RECORDS / BROWSERS (~2 records per page view: head/late + final), per store
  on would-be blocks, how many orders the buyer check covered, operator tests
  (`sim:*`) counted apart, and a "KLAAR VOOR DK: ja/nee" verdict (≥14 days,
  ≥1 checked DK order with 0 matches, only tool reasons). Plus warnings for an
  active `ss_pt` alarm, dropped records and `token` drops. NOTE:
  `tools_set_settings.py block` flips ALL 6 stores and rotates the owner key —
  switch DK alone in the theme editor instead.
  The real dagbericht is composed in master-dashboard; once it pulls the
  summary with `X-Notify-Token`, disable this loop with `SPY_SHIELD_DIGEST=0`.
  Guarded like the other loops (skipped under pytest / DEV_LOCAL).
- **Verify:** `curl -X POST -d '{}' https://188-166-11-177.nip.io/api/spy_shield/wrong`
  → `204` and nothing appended. Tests: `backend/tests/test_spy_shield.py` +
  `test_spy_shield_review.py` (the v1.314 review findings as regression tests).

---

## 🧪 Ptest beacon — A/B cart counter for the TLS cart drawer (since v1.326.0)

The protection-price A/B test (TLS NL + DE, own cart drawer, code in
`~/Documents/upcart-vervanger/ptest/`) needs carts per group, which Shopify
can't split. The drawer sends at most TWO beacons per cart
(`navigator.sendBeacon`, text/plain JSON) to `POST /api/ptest/<token>`:
`{"event":"ptest","ss_store":"ced027-2","group":"A","step":"cart","v":"1.0.0"}`
— `step` `cart` at group assignment, `checkout` at the first checkout click in
the drawer; `group` A (€2,95) / B (€4,95) / `off` (own devices, `?ptest=off`) /
`ch` (Switzerland, not in the test); `ss_store` = first label of
`shop.permanent_domain`, like Spy Shield.

- **Same safety set-up as the Spy Shield beacon** (section above): ungated by
  design, the SAME public token (`_ss_token()` — so the drawer URL is the Spy
  Shield beacon URL with `/api/spy_shield/` → `/api/ptest/`), constant-time
  compare, every outcome `204` with an empty body (wrapped against crashes),
  body ≤ 1 KB, field whitelist, an unknown `group`/`step` is dropped as `shape`;
  `v` is kept only as a version string (`[0-9A-Za-z._+-]`, ≤ 16), else `''` —
  no free poster text ever reaches the log or a Slack line.
  OWN rate limits, counters and lock (`_PTEST_RATE`/`_PTEST_LOCK`: 6/min +
  30/day per IP = at most 15 forged carts per IP per day, 10 000/day globally —
  normal is ~150-200 records/day), so a flood on one beacon never eats the
  other's budget. A rate drop is group-neutral (the drawer draws A/B
  independently of the IP). Kill switch `PTEST_BEACON=0`.
- **Log:** `backend/ptest.jsonl` (gitignored, droplet-only, in `_run_backup`).
  One line per beacon: `ts`, `day`, `store` (nl/de/… via `_SS_STORES`, else
  `unknown`), `group`, `step`, `v` — **no IP, no UA, no browser_key**. Hard cap
  20 MB (drop as `full`); `_ptest_prune` keeps 120 days (+1 UTC day, so the
  oldest Amsterdam day of `?days=120` is whole) and runs at most once per UTC
  day from the summary — or at once when the log is full: then it also trims
  the oldest lines to 80% of the cap (self-heal after a flood, recorded as
  `trimmed`). Never from the beacon route, and deliberately not from the Spy
  Shield digest loop (that one goes off with `SPY_SHIELD_DIGEST=0`).
- **Drop history:** `backend/ptest_drops.json` (gitignored, in `_run_backup`) =
  dropped beacons per UTC day and reason, since `since`. A new (day, reason) is
  written at once, more counts at most once a minute — so a restart (every
  merge self-updates) never hides that beacons were lost. `dropped` in the
  summary is still since the last restart only.
- **Reading it:** `GET /api/ptest/summary` (gated like the Spy Shield summary:
  session token or `X-Notify-Token`, which gets `beacon_url: null`). Window in
  **Amsterdam time**, same input as `ptest/analyse.py`: `?since=` / `?aa_until=`
  / `?until=` (`2026-11-15`, `15-11-2026`, `2026-11-15T09:00`; until/aa_until =
  before that moment), defaults from `.env` `PTEST_SINCE` / `PTEST_AA_UNTIL` /
  `PTEST_UNTIL` (a query param wins, `?since=` = no bound; a broken date → 400,
  never ignored); without since `?days=60` (max 120); `?v=1.2.0,1.2.1` counts
  only those drawer versions. `daily` = rows per Amsterdam day × period (`aa` /
  `test`) × store × group. `totals` (per store), `totals_test` (nl+de only) and
  `comparison` (B vs A: `abandon_rate_a/_b`, `diff` with `diff_90` —
  Wilson/Newcombe like analyse.py — `more_abandoned` A/B/null, and the 50/50
  split check `share_b` / `split_ok`) cover the TEST period; `aa` = the same for
  the A/A trial. `complete` is false — and `warnings` (Dutch, own text only)
  say why — when beacons were dropped in the window, the drop history does not
  cover it, or the log was full/trimmed; warnings also flag no start date,
  records outside nl/de, a drawer version change and a lopsided split.
  Orders and abandoned checkouts per group come from Shopify (`_ptest`
  attribute, `ptest/analyse.py`), not from here; a checkout that bypasses the
  drawer counts as abandoned here (for A and B alike). The token is public:
  counts can be forged — compare with the orders before concluding anything.
- **Verify:** `curl -X POST -d '{}' https://188-166-11-177.nip.io/api/ptest/wrong`
  → `204` and nothing appended (a `token` drop in `ptest_drops.json`). Werkzeug's
  access log hides only `POST /api/ptest/` (the gated summary stays visible).
  Tests: `backend/tests/test_ptest_beacon.py`.

---

## 📦 PayPal-tracking overview (since v1.345.0)

`/paypal-tracking` shows, per PayPal order of the last 60 days, whether its
tracker is in PayPal: the dashboard of the TrackiPal replacement (venek, 25 Dec
2026: "wat er wel of niet goed verstuurd is"). The coupling itself is **not in
this repo**: it runs on this droplet from `/opt/paypal-tracking`
(`paypalsync.timer`, every 2 h at :20 NL; source in `~/Documents/paypal-tracking`).
After each fixed run it writes `/opt/paypal-tracking/log/overzicht.json`; this
backend only reads that file and never calls PayPal.

- **Route:** `GET /api/paypal_tracking/summary`, gated by the session token only
  (`@require_droplet_token`, never `X-Notify-Token`). Path override:
  `PAYPAL_OVERZICHT_PATH`; size cap 2 MB. `vionna-backend` runs as root, so it
  can read the root-only log folder.
- **Never a number:** a row carries only order name, ship day, carrier, status and
  a fixed Dutch text. The route re-checks every field against an allow-list and
  regexes, scrubs any long digit-bearing token from texts (`_pp_tekst`) and counts
  dropped rows in `weggelaten`. Never add tracking numbers, capture ids or customer
  data: every portal login sees this page (the employee too).
- **Never "all good" by accident:** no file, an unreadable file or an unknown
  `versie` → `available: false` with a reason; older than 270 min (two missed
  runs) or more than 10 min in the future → `stale: true` (`toekomst` for the
  latter) and the page turns red; a store the coupling could not read keeps its
  previous section with `storing` set. The headline is green only when, on top
  of that, `uitkomst` is `goed`, `storingen` (names only, e.g. `herstel`) is
  empty, DE and .com are both there (`ontbreekt`) and were updated by the last
  run (`niet_in_run`; a store time after the file counts as not updated), and
  nothing was left out (`weggelaten`, `onvolledig`). The first problem leads
  the headline and every other problem follows as its own sentence, ending with
  the red count; a store is named once.
- **Statuses:** `in_paypal` (also "other carrier", left alone like TrackiPal),
  `niet_in_paypal` and `anders` (red: not or differently in PayPal; `anders`
  means a brake on that store), `geannuleerd` (cancelled in PayPal, left alone)
  and `shopify` (a report: Shopify lacks what PayPal needs) are orange.
- **Files:** `_paypal_overzicht()` in `server.py` + `backend/tests/test_paypal_overzicht.py`;
  `frontend/lib/paypalTracking.ts` (pure, `tests/paypalTracking.test.ts`),
  `components/paypal-tracking/PaypalTrackingWorkbench.tsx`,
  `app/(protected)/paypal-tracking/page.tsx`. Links: portal home and the Home Decor header.
- **Changing the file format:** change the coupling (`bewaar_overzicht` in
  `paypalsync.py`) and this route together, and bump `versie`.

---

## 🔎 Import type check (since v1.324.0)

Carina (30 Sep 2026): the competitor page's TITLE and description said
moccasins, but its own product_type ("Dress Pants Women"), tags, XS–XL sizes
and photos said trousers. The import took the title → 24 listings live as
shoes in three languages, and keywords, copy, SEO title, sub-tag and chart were
all written FROM that wrong type (so no later check on our own copy can see it).

The type is now decided ONCE at import (`POST /api/resolve_type`, gated;
`_resolve_type` in server.py, `lib/typeCheck.ts`, `GenerateStep.checkType`):
- `_garment_cat` = one lexicon (EN/FR/DK/FI/NL/DE) for titles, product types,
  tags and keywords. Order matters (dress/skirt/pants before shoes, shoes before
  knitwear/tops, accessories last via `_nb_category`); DK/FI compounds match
  word-final. Table test: `backend/tests/test_type_check.py`.
- Hard conflict = title vs the competitor's own product_type (tags only when
  one of those is silent), or "shoes" sold in XS–XL / a Pointure option on a
  garment. Overlaps (knit dress typed Knitwear, shorts typed Pants, shirt
  jacket) are soft (`_GT_SOFT_PAIRS`). The DESCRIPTION never decides alone
  (prose is noisy: "egenskaber", "garde-robe"): with no type in title / type /
  tags the photos decide and the description only backs them. Measured on
  9,406 competitor products: 0.56% hard conflicts + ~12% naming no type → a
  photo check on ~1 in 8 imports (3–5 s, ~1–2 ct). Even-only numeric sizes
  (36/38/40) count as clothing, like XS–XL. Photo URLs: public hosts only.
- On conflict ONE vision call (sonnet-4-6, 2–4 photos of different colours, NO
  competitor text: "the item that changes colour is the product"). The photos
  win only when a competitor field backs them; otherwise — or when the call
  fails (429/timeout = BLOCKED, never agreement) — the operator picks in
  `TypeChoiceModal` before anything is researched or written.
- Everything follows the settled type: keyword seeds (type rule) and
  `_fashion_type_conflict` drops other-family keywords; `/api/generate` gets a
  type line, never the misleading title/description (fabric/length guards stay
  on), and retries once when m_title_specs names another type (`type_mismatch`
  flag otherwise); sizes via `competitorSizes(nbCategory(productType))`;
  publish sends `category` (`_category_for_publish` honours it unless the
  operator re-typed product_type). Taxonomy memo keyed on (family, category).
- Verified live 30 Sep: Dejana → trousers, Tatjana (title boots) → jacket,
  meshki Maddi (typed Tops) → shoes; ~3–5 s per checked import.
- Plural-only garments get a grammar hint in the copy prompt
  (`_TYPE_GRAMMAR_HINT`: DK "et par bukser/sko", FI "housut/kengät") — the
  Carina repair first came back as "Carina er en bukser".
- The live repair of 30 Sep (Carina 24, Stella FI 7, Virginie 24 type/chart,
  Gaia DK 1) is backed up per product in `~/Documents/type-fix-2026-09-30/`.
- Also fixed here: the blog scheduler, the WTL traffic/classify loops and the
  deletion watchdog started on EVERY import of server.py (local scripts, tests)
  — now behind `_background_loops_allowed()` like the other write loops.

---

## 🤖 Claude models: one door (since v1.331.0, safety net finished in v1.334.0)

30 Nov 2026 Anthropic switched off `claude-sonnet-4-5`. Ten call sites used it,
so every product text for every store failed for two days, and nobody was told
(hotfix v1.329).

- EVERY Claude call goes through `_claude_client()` (top of server.py, right
  after the key). Never write `anthropic.Anthropic(...)` at a call site:
  `test_no_call_goes_around_the_door` fails. `shipping_check.py` gets the same
  door through `CLIENT_FACTORY`; After Quotation (raw HTTP) uses the same chain.
- A model that answers **404** is gone: the next model of `_LLM_CHAINS` answers
  the same request, and Slack hears about it once. Any other error (429, 529,
  timeout, 400) stays the caller's, exactly as before: busy is never "gone".
- **Read every answer with `_llm_text(msg)`.** It takes the text blocks only (a
  thinking block may come first) and raises `ClaudeNoText` on a refusal, a
  cut-off (`max_tokens`) or an empty answer. Those used to look like a finished,
  empty text. `test_every_answer_is_read_in_one_place` fails on `content[0]`.
- **Time limit:** one try of a short answer gets 45 s, a long text more
  (`_llm_seconds`), and there is ONE retry. Once a call of a web request waited
  in vain, the next calls of that request get one try of half the time, so the
  waiting never adds up. The blog engine is not a web request.
- Small jobs run on `claude-haiku-5-5`. `claude-haiku-4-5` is past its date
  (15 Oct 2026) and only stands in. Haiku 5.5 needs ~30% more tokens for the same
  text (never cap below 150) and refuses `temperature`, `top_p` and `top_k`.
- New model in the code? Add it to `_LLM_CHAINS`, and give every model that
  thinks by default its off-switch in `_LLM_THINKING_OFF`. The words differ per
  model (measured live): `disabled` for sonnet-5 / haiku-5-5 / opus-5,
  `between_tools` for sonnet-5-5 (which also refuses a forced tool).
  `claude-opus-5-5` cannot switch thinking off, so it cannot be a stand-in: the
  pinned SDK (0.40.0) crashes on a thinking block.
- `_llm_watch_loop` asks every model in `_LLM_CHAINS` one tiny REAL question a
  day, so a broken key or an empty account shows too. `ok` is true, false or null.
  429, timeout and 5xx are null: not known, never "gone". Not true? It asks again
  every hour. It also warns before and after a date in `_LLM_NOT_BEFORE`.
- The portal's Claude badge shows that answer (`/api/status` → `claude`, read by
  `frontend/lib/claudeStatus.ts`). `anthropic: true` only means: there is a key.
- A Slack warning counts as sent only after Slack says ok (`_blog_slack` is True).
  Until then it waits in `llm_watch.json` (`_unsent`) for the next check.
- See it: `/api/health` → `claude_models`; `/api/selftest?what=claude` makes two
  tiny real calls (cached 10 min) and says which model answered.
- Switched off in another repo? Same model names live in `master-dashboard`,
  `winninghunter-scraper` and `gmc-compliance`.

---

## 💡 Home Decor portal: names, types, bundles, publishing (since v1.332.0)

The lamp portal (`/home-decor`, stores nl / de / com of The Light Supplier).
Routes: `/api/lighting/*`, all code in server.py. Rules that must stay true:

- **A question to the operator is never an error code.** Unproven specs, a
  quantity used as a variant, a name in use, a bundle that cannot be: all are
  answered with **200** plus what to decide, and nothing is written. A 409 was
  thrown away by the portal's fetch helper, so venek could not publish at all
  (fixed in v1.330). `needs_claim_ack`, `needs_option_ack`, `name_taken`,
  `bundle_problem`.
- **A failure is never a "no".** Could not read = `blocked` / `unknown`, never
  "no bundle", "free" or "not found".
- `POST /publish_check` takes the same body as `/publish` and writes nothing. It
  has its own address on purpose: an old server answers 404 instead of
  publishing.
- **A second press never makes a second lamp.** The same lamp is recognised by
  its competitor page (log + memory), looked up again just before creating. A
  name that another lamp has stops every store before the first write. The
  look-up compares web addresses AND titles, with a fresh list of the store.
- **A lamp that stopped halfway is finished, not made again.** Just before the
  create a line goes to `lighting_history.jsonl.started` (a hash, never the page
  address). So a press whose answer never came is recognised after a restart.
  No log row for it yet = the second press finishes the lamp (`finished`). Is
  there a row: only channels, layout, bundle and "put it live" are done again.
- The portal publishes one request per store. A restart (self-update) waits
  while a lamp is being published (`_LIGHT_BUSY`).
- **Product type** = a word per store from `_LIGHT_TYPE_WORDS` (family x power
  that the page itself proves). The word the operator types wins: it also
  decides the category, the menu collection and the prefix. Kind of lamp = the
  store's own word, power = the same in every store.
- **Power has two word lists.** `_LIGHT_RECHARGE_RE` confirms what Claude read;
  `_LIGHT_SURE_RES` is sure on its own. Loose words ("free of charge", "USB ports
  for your phone", "remote, batteries not included") once made a wired lamp
  "Oplaadbare ...", and then the text may say so too. `cordless` = no cable, but
  not clear whether it is batteries or rechargeable. Unproven = not in the word.
- `night` (nachtlampje) is a family of its own; with a plug it is a Stekkerlamp.
- **Name** = prefix by lamp kind (`_light_prefix_for`; the German menu says
  LUMIFY where the others say LUNIFY) + one word from Claude. "Free" = all three
  stores were read and none has it.
- **The other shop's names** (`source_names`) are forbidden in the prompt and
  reported when they still stand in a text.
- **A run time or charge time is a claim** (since v1.337), like watt and lumen:
  `dur:<n><h|d|w|mo>` ('tot 3 maanden', 'bis zu 8 Std.', 'fully charged in 3
  hours') must stand in the source TEXT or the product TITLE, else the operator
  is asked. The brief and the type words never verify one (they are the model's
  reading): `_light_claim_source` returns the same string as before, so every
  other claim still leans on the brief, and only its `.durations` (source text +
  title, `_LightClaimSource`) verify a run time. Never blank the brief: a
  negation then reaches the next feature ('Geen boren nodig' + '8 uur brandtijd'
  + 'Oplaadbaar via USB-C' = not:oplaadbaar). In the source a duration only
  counts as a run time (`_light_dur_is_run_time`, an ALLOW-list; shop-word lists
  leaked in every language): a battery, charge ('free of charge' is none),
  burn/shine, run/last, lifespan, timer or sun word
  within six WORDS in the same sentence or bullet (body_html arrives flattened,
  so not the sentence), with no shop word between them or right before that
  word; or light right after it ('8 uur licht', '8 hours of light'). Days, weeks
  or months after 'after/nach/na' or before 'ago/geleden' never count. A title
  counts as it is unless it talks shop ('24h Versand'). Our own copy is read as
  it is. Every amount of a range or list counts ('6-8 uur', 'timer 2/4/6 uur');
  '8+ uur', '8H', '6-8u', 'achtstündige', 'twenty-four hours' (24) are read; a
  time of day ('om 22:30 uur', '18.00-23.00 uur'), minutes and years are no
  claims. Durations stay out of the generate prompt's spec list. (The Sora page
  said '3 maanden bij 6-8 uur/dag' in five languages; no source said it.)
- **Bundle**: `/bundle_read` turns Kaching, Fast Bundle and Releasit deals into
  pieces + percent, worked out from the live price of one piece. The chosen
  bundle is saved as metafield `tls_portal.kaching_recipe` (json). Kaching has no
  API: the Claude skill `kaching-bundels-portaal` reads it and makes a DRAFT in
  Kaching; the owner publishes. Never a web address or a purchase price in it.
- NL and DE get the bundle layout only with a bundle, .com always has its own
  (`_LIGHT_LAYOUTS`). That layout shows NO price until the deal is on in Kaching.
  So a lamp with a bundle that goes live at once keeps the normal page there, and
  a draft with the bundle layout is never put live by a second press.
- **Every store has its own layout word** (NL `kaching-standaard`, DE
  `standaard-kaching`, .com `bestseller-com`); each exists only in the live theme of
  its own store. Shopify takes any word without a sound and shows its normal product
  page. Until v1.332 every store got the Dutch one: AMBIENTIFY Svala stood on the
  normal page in DE from 2 to 7 Dec 2026. Since v1.336 a `template_suffix` that a
  request sends is never written (an older page's word only means "the bundle
  page"), and after the write the layout the lamp HAS is looked up fresh in the
  live (MAIN) theme of its store, also on a second press (`_light_layout_verify`).
  Not there or could not look: said in that store's result (`layout_in_theme`
  false / null + a warning), never changed by itself.
- **A bundle page that cannot be read is never "no bundle".** `no_bundle` only
  when it was the whole product page of a Shopify shop; a cut-off deal, an app
  that loads later or a deal of another product = `app_unreadable`.

---

## 📰 Blog engine — reliability rules (v1.325.0)

The scheduler posts Tue/Fri per store (`_blog_scheduler_loop`). Two silent
failures found 30 Sep 2026:
- **DK posted nothing from 8 Sep:** the monthly "bestsellers" topic always
  comes first and the writer always slugs it to the same handle, which a July
  article already had → Shopify 422 "handle has already been taken", every
  slot. Now the handle is made unique against the live blog BEFORE the body is
  assembled (`_blog_unique_handle`: keep / transliterated re-slug / -2, -3 …),
  a 422 on the handle retries once, a refused create falls through to the next
  candidate topic, and bestsellers articles carry the tag `vionna-bestsellers`
  so the monthly due-check also sees ones created outside the history file.
- **FI "writer failed":** the article came back as HTML inside JSON — cut off
  by `max_tokens=4500` (Finnish ≈ 4.8 tokens/word) or broken by an unescaped
  quote. The writer (and editor) now return through a FORCED TOOL call (the API
  parses it), with a per-language budget, one retry on any failure, and the
  real reason in the error ("writer failed: <reason> (topic …)"). NOTE: forced
  `tool_choice` works on claude-sonnet-4-6 but returns 400 on some newer
  models — changing the blog model string needs a check of every tool call.
- Every failure is appended to `backend/blog_failures.jsonl` (NOT the history
  file: `_blog_store_posted_on` would count it as posted); `/api/blog/status`
  shows `recent_failures` and per store `last_article_at` / `missed_slots` /
  `last_error`; Slack alerts on the first failure with the reason and escalates
  at ≥ 2 missed slots.

---

## 🧾 After Quotation (since v1.321.0)

Fashion listings are made BEFORE the supplier quote: placeholder XS–XL and the
competitor's chart (measured 29 Sep 2026: 49 DK shoe listings sold XS–XL
against an EU 35–42 chart). Tools menu → **"After quotation"** opens
`/after-quotation`: search a listing, upload/paste what the supplier sent (AI
pre-fills the form), check sizes / size chart / colours / photos / material
facts, preview per store, apply. Code: server.py section "AFTER QUOTATION"
(`_aq_*`, routes `/api/aq/*`, all gated), `components/after-quotation/`,
`lib/afterQuotation.ts`.

- **Model it relies on:** one product = one colour in one store; title = name
  (same in DK/FR/FI); size is the ONLY option; colour in `theme.cutline`, handle,
  SKU and `global.title_tag`. A family = `theme.siblings` (same handle in every
  store). Colours are lined up across stores by colour concept, then by creation
  order (`_aq_rows`, `match: colour|order` — the page marks order matches ≈).
- **Writes:** sizes = ONE product PUT with the full variant list — a size that
  stays keeps its variant id (orders + COGS matching stay attached), a new size
  copies price/compare-at/tax/inventory settings; verified by reading back.
  Rename = cutline + title_tag + SKUs, **never the handle** (ads/links keep
  working). Hide = status draft, never delete. New colour = `_publish_one_variant`
  with the family's own copy/tags/price/siblings collection + uploaded photos.
  Descriptions = model-edited HTML (`_aq_clean_html`), only when ticked.
- **Safety:** apply re-reads Shopify and refuses when the listing's signature
  (`_aq_state_sig`) moved since the preview; every touched product is written to
  `backend/aq_backups/<id>.json` BEFORE the first write, and the backup records
  per product WHAT the apply wrote (`writes`). `POST /api/aq/undo` restores only
  those fields and only where Shopify still holds what was written (a field
  changed since — by hand, a later apply, the chart self-heal, margin watch — is
  left alone and named in the log); changes are undone newest first. Recreated
  variants get new ids; new colours go to draft. Log: `backend/aq_history.jsonl`
  (an `apply` line right after the backup + `apply_done` at the end — no done
  line = `interrupted`, still undoable). Both gitignored, droplet-only, in
  `_run_backup`; the self-updater waits for a running apply before restarting.
  Jobs live in `_AQ_JOBS` with random ids behind the gated `/api/aq/job` — NOT
  in `_JOBS` (the catalogue-job status route is open).
- **Refuses (plan errors):** a colour group mixing products (`theme.siblings`
  shared by e.g. a blouse and a jacket — 13 of 860 groups on 29 Sep), products
  with ≠ 1 option, two variants with the same size, unsafe colour names.
- **Untrusted input:** supplier files and model output. Description HTML goes
  through `_aq_clean_html` (allow-list parser, no attributes except a safe
  `<a href>`); .xlsx via a streaming stdlib parser with caps; per-route body
  limits (`_AQ_BODY_LIMITS`, no-length bodies refused).
- **Index (v1.322):** `_aq_index` = all active+draft products per store (GraphQL,
  250 per page) + archived ones on the side (their orders count), served
  stale-while-revalidate (10 min), saved to `backend/aq_index_<store>.json`
  (gitignored) so a deploy restart serves the list in ~0.2 s instead of ~12 s;
  warmed 3 s after start. A write is patched in BY ID (`_aq_index_patch` —
  Shopify's product search lags writes) and replayed into builds for 180 s;
  a build that suddenly finds < half the products is refused (last good copy).
  Summaries are built once per data version (`_aq_summaries`); a search only
  filters (1–2 ms, was 2.3 s — `_color_concept` is memoised).
- **Page:** downloads the slim list once (`GET /api/aq/list`, gzipped) and
  filters in the browser while typing; links/ids/competitor URLs go to
  `/api/aq/search` (cancellable). Last list cached in localStorage for an
  instant open. Default view **Recommended** = colour groups whose first order
  just came in (newest first; "first order known" first), then the rest of
  Needs attention.
- **Orders:** `backend/aq_orders.json` (gitignored, in `_run_backup`) — per
  order: created, cancelled, test, product ids (currentQuantity > 0). No
  customer data. The app has `read_orders` but not `read_all_orders`, so
  Shopify shows 60 days: `tracking_since` = first sync − 59 d; a first order is
  only "known" when every colour (archived too) was created after that.
  Incremental sync every 10 min (updated_at cursor), full window daily; a
  failing store backs off and is reported, never shown as "no orders".
- **Shopify pacing (all callers):** `_shopify_call` paces per shop, GraphQL on
  its cost budget from `extensions.cost.throttleStatus` (it used to force a
  global 0.55 s gap after every GraphQL call). JSON under `/api/` is gzipped;
  CORS preflights cached 2 h.
- **Sizes from competitors (v1.323):** a new listing takes the competitor's
  sizes (`lib/competitorSizes.ts`, server twin `_competitor_sizes` — the SAME
  case table runs in `backend/tests/test_listing_sizes.py` and
  `frontend/tests/competitorSizes.test.ts`; 0 differences on 28,218 sample
  cases). Bare numbers are converted only when the shop is UK (.co.uk / "UK")
  or AU (.com.au / "AU"; AU shoes 5 = EU 36); otherwise XS–XL with a note —
  the same "8" is a UK S, a US M and an AU shoe 38. A letter carrying an EU
  number in a list of numbers keeps the NUMBER ("Lady S (46)" = 46). 1XL/0XL
  and 3XS are sizes of their own, never merged. Accessories = One Size, but the
  competitor's real sizes stay restorable ("↺ Competitor sizes" never restores
  a fallback). An explicitly empty size list is refused at publish.
  The **Sizes from competitors** tab backfills listings still on XS–XL: check
  (dry run) → tick → apply through the normal apply (backup + undo). A group is
  only proposed when EVERY colour and store is on XS–XL (else `mixed`);
  unreadable competitor sizes are `unreadable`, never "already right"; rows
  with sales, or sales we can't see (listed before `tracking_since`), start
  unticked. Apply skips a group when its quotation was applied since the check,
  any colour's sizes or the colour list changed (per-product `snapshot`), or a
  store can't be read — and schedules ONE index rebuild per store at the end.
- **Tests:** `backend/tests/test_after_quotation.py`, `test_listing_sizes.py`,
  `frontend/tests/afterQuotation.test.ts`, `competitorSizes.test.ts`.

---

## 🔐 Shopify OAuth callback (hardened in v1.327.0)

`/auth/<store>` (the "Authorize DK/FR/FI" links in the legacy `index.html`) and
`/callback` are the only way the fashion stores get a token into `tokens.json`.
Until v1.327.0 `/callback` trusted the `shop` query value: `/auth/dk` followed by
`/callback?shop=<any host>` POSTed the DK client_secret to that host and wrote
the host plus a fake token into `tokens.json` (rated CRITICAL by the audits of
31 Aug, 15 Sep, 10 and 16 Nov 2026; `shopify_url()` prefers the tokens.json shop).

Rules now, all enforced in `callback()` and covered by `test_oauth_callback.py`:
- `shop` must be a `*.myshopify.com` domain AND exactly the configured domain of
  one store (`SHOPIFY_<X>_DOMAIN`); with a session from `/auth/<store>` it must be
  that store. The value is never echoed back (that was a reflected-XSS spot).
- The query must carry Shopify's `hmac`, made with that store's client secret
  (`_shopify_hmac_ok`, known-answer test = the example in Shopify's docs).
  Duplicate parameters are refused.
- State: required to match whenever `/auth` set one (also when the query has no
  `state`). The session is a signed cookie, so a state cannot be revoked; the
  one-time guarantee is Shopify's single-use `code`.
- A failed check logs only parameter NAMES; a failed token exchange logs the HTTP
  status and Shopify's error text (no secrets). Shopify not answering = 502.
- Rotating a client secret: put the new value in the droplet `.env` BEFORE
  re-authorizing, or every callback fails the HMAC check (403).
- The token exchange always goes to the configured domain, and `tokens.json`
  stores the configured domain, never the query value.
- Do not put `/auth/<store>` behind `@require_droplet_token`: it is opened by a
  plain browser link, which cannot send the header. It only redirects to the
  configured shop, so it leaks nothing; the HMAC is what makes `/callback` safe.

---

## 🔐 Bug queue gate (v1.328.0)

Until v1.327.0 every bug-queue route was open, on a URL that is hardcoded in
this PUBLIC repo. A stranger could file a bug (Slack ping, and — whenever
`ROUTINE_FIRE_URL` is set — the hands-off routine fired with the stranger's
text in its prompt; that routine merges its own PRs), queue a plan that reaches
the routine as "approved verbatim by the CEO", plant a link that the stall
watcher posted to Slack as "Open PR", close bugs, and download every screenshot
by counting ids. `ROUTINE_FIRE_URL` was kept empty from 3 Oct 2026 for exactly
this reason. Rules now (`test_bug_queue_gate.py` walks the real route table,
so a new `/api/bug_reports*` or `/api/plans*` route that is left open fails CI):

| Route | Who gets in | Decorator |
|---|---|---|
| `POST /api/bug_reports` (file a bug) | session token only (`api.reportBug` sends it) | `require_droplet_token` |
| `POST /api/bug_reports/<id>/pr`, `/<id>/resolve` | `X-Bug-Token` of the bug in the path, a session token, or a genuinely local call | `require_bug_callback_access` |
| `POST /api/plans` | `X-Bug-Token` of the `bug_id` in the body (that bug must be open), a session token, or a local call | `require_plan_filing_access` |
| `GET /api/bug_reports`, `GET /api/plans` | session token or a genuinely local call — never a bug token | `require_team_access` |
| `GET /api/bug_reports/<id>/screenshot` | its signed `?sig=` link, a session token, or a local call | `require_bug_screenshot_access` |
| `/api/plans/<id>/approve`, `/reject` | session token only (unchanged) | `require_droplet_token` |

- **`X-Bug-Token`** = `_bug_cap('callback', entry)`: an HMAC of the entry's id
  AND `created_at` under a subkey of `DROPLET_TOKEN_SECRET`. It opens exactly
  the three callback routes for that one entry (a second test sweep asserts
  this route by route), never a route that returns the whole queue, and it can
  never pass as a session token. Because `created_at` is in it, an id that gets
  handed out again (queue file lost or restored from an old backup) does not
  inherit old tokens or old Slack links. `_fire_routine` and `plans_approve`
  put it in the fire text with ready-made curl lines (`_bug_callback_lines`);
  a plan goes as `--data-binary @plan.json`, built with a JSON encoder, never
  hand-quoted in bash. The routine still never holds a session token (see
  "Self-test endpoints").
- A wrong `X-Bug-Token` (or screenshot `sig`) gets its own 401 that says so,
  not the session-token text; a token with a plan body that is not a JSON
  object with a numeric `bug_id` gets a 400 that says so.
- A per-bug capability must never open a route that returns more than that one
  bug, wherever the bug id would come from (body, query string, a header): until
  the review of v1.328.0 a GET with the JSON body `{"bug_id": 5}` plus bug 5's
  token read the whole queue.
- **Plans remember where they came from:** `filed_via` (`bug-token`, `session`
  or `local`) and `bug_created_at`. `plans_approve` refuses (409) a pending plan
  without `filed_via` — it was filed while the route was open — and hands out
  callbacks only when the queue entry with that id still has the same
  `created_at` and is still open. `plans.jsonl` is in the daily backup next to `bug_reports.jsonl`.
- **Screenshot links** carry `?sig=_bug_cap('screenshot', entry)`: Slack's
  image fetcher and a plain browser can open them; ids are no longer enough.
  Links in Slack messages from before v1.328.0 have no `sig` and now answer
  401. `_SignedLinkLogFilter` blanks the `sig` in werkzeug's request log;
  `__main__` installs it through `_install_request_log_filters()`.
- **Genuinely local** = `_is_genuinely_local()`: a direct call on the droplet
  with no `X-Forwarded-*` headers. Caddy adds those to every internet request,
  so this means "something running on the droplet" — in practice the laptop's
  "bug" flow over SSH. The open routes that fetch a caller's URL only issue
  GETs, and nothing on the queue changes on a GET; a future open route that
  POSTs to a caller's URL, or echoes back what it fetched, would break this.
- `/pr` builds the link from the number; a caller's `pr_url` is ignored, and the
  stall ping also rebuilds it from the number (old entries may carry one). The
  watcher warns once and stops chasing a registered PR whose branch lives
  outside the repo the PR was opened on (compared by repo id, so a rename or
  transfer is no fork; `head.repo = null` = a deleted fork). It only says "just
  needs the Merge click" when GitHub reports `mergeable_state: clean`.
- No `DROPLET_TOKEN_SECRET` = no capabilities: internet calls get 503 like
  every gated route; a call on the droplet itself still gets in everywhere
  except filing a bug and approving or rejecting a plan (session-token only:
  503 without the secret, unless `DEV_LOCAL=1`).
- Rotating `DROPLET_TOKEN_SECRET`: it must be the same in the droplet `.env`
  and on Netlify — set Netlify first, then the droplet. A rotation also
  invalidates every handed-out `X-Bug-Token` and screenshot link; those need
  no extra step.
- When the routine is switched back on (`ROUTINE_FIRE_URL` in the droplet
  `.env`), check that its instructions on claude.ai use the callback lines from
  the fire text, header included (a call without it now gets 401), and reject
  any pending plan without `filed_via`.

---

## 🐛 Codeword: "bug"

When the user says **"bug"** (also accept "bugs", "/bug", "fix bugs", "work the
bug queue"), run this flow without asking for clarification first:

1. **Fetch the open queue.** Since v1.328.0 the queue is not public any more
   (see "Bug queue gate" above); the laptop reads it over SSH, on the droplet
   itself. `<droplet-ssh>` = the SSH command for the droplet; it is kept out of
   this public repo and lives on the laptop only — read it from
   `~/.claude/vionna-droplet-access.md` first.
   ```bash
   <droplet-ssh> 'curl -sS "http://127.0.0.1:5000/api/bug_reports?status=open"'
   ```
2. **If that works and `open_count > 0`:** summarise each open bug (id, title,
   reporter, store, page_url, and its `screenshot_url` if it has one — a signed
   link that opens in a browser), then start fixing them — lowest id first —
   unless the user named a specific one. Never paste a `screenshot_url` into a
   commit, PR or comment: the repo is public.
3. **If it does NOT work** (only the laptop has the SSH key and the imported
   file; cloud / mobile sessions get no further than a 401 from the public
   URL): say so in one line
   and ask the user to paste the bug text from the `#bugs-report` Slack message,
   then fix from that.
4. **After fixing each bug:**
   - **Local laptop session:** open a PR and merge it once CI is green (`main`
     refuses direct pushes; Netlify + droplet auto-deploy; bump
     `backend/version.txt` if backend changed), then mark it resolved:
     ```bash
     <droplet-ssh> 'curl -sS -X POST http://127.0.0.1:5000/api/bug_reports/<id>/resolve'
     ```
   - **Cloud / web session:** open a PR (ready for review, **not** a draft — a
     draft cannot auto-merge), turn on **auto-merge (squash)**, and let CI be the
     gate. Read back whether auto-merge actually got enabled; if it didn't, wait
     for CI and merge yourself once green. A cloud session cannot mark the bug
     resolved (no SSH key, no session token): say which id is done so the user
     can.
5. **If GitHub Actions gives no verdict** (it stopped assigning runners entirely
   on 2026-08-06 — `runner_id: 0`, jobs cancelled after ~15 min queued), run
   `bash scripts/ci-local.sh`. It runs exactly what `ci.yml` runs and prints a
   pass/fail verdict. Say in the PR that the verdict is local, and why. Never
   present a local run as if CI had passed.
6. CI is the gate that makes this safe, not a human read-through: `.github/
   workflows/ci.yml` runs the backend tests + an import smoke test on the file the
   droplet executes, plus the same `next build` Netlify publishes. Never merge
   red, and never disable a check to get to green.
7. Still require a human for: anything that spends money, anything that writes to
   Shopify with live tokens, and any change whose *cause* lies outside the code
   (empty API balance, expired key, shop down) — those go through
   **Plans** (see below), not a PR.

Notes:
- The bug queue + Slack ping are handled entirely by the droplet; Claude does NOT
  need any Slack access — only the GitHub repo + (on the laptop) SSH to the droplet.
- Data-mutation tasks that need live Shopify tokens (`tokens.json`) only work from
  the laptop, not cloud sessions.

---

## 🖼️ Generated photos live on OUR disk (since v1.279.0)

`/api/higgsfield` no longer hands back a Higgsfield CDN URL. It downloads every
result while the generation is fresh, stores the bytes in `backend/hf_media/`
(gitignored) and returns `https://…/api/hf_media/hf_<sha1>.<ext>`.

Why: on 2026-08-26 every object Higgsfield produced answered **403 from the
first second** — older objects in the same bucket, same user prefix, still
answered 200, so nothing expired. The dashboard kept those URLs in the draft,
publish tried to download them hours later, failed, fell back to `{'src': url}`,
and Shopify accepted that with a 201 before failing the identical fetch itself.
Nine products created with zero photos and no error anywhere (bug #46; #43/#44/
#45 are the same import).

- A result that can't be downloaded is **dropped at generation**, never handed
  to the frontend as a selectable tile. All of them undownloadable ⇒ HTTP 502
  with a real message, not a green "4 images".
- Names are content-addressed (sha1 of the bytes), so a re-roll of an identical
  result costs no extra disk and the serve route can validate the name against
  one regex — nothing else on the droplet is reachable through it.
- The serve route is **ungated on purpose**: Shopify's own image fetcher and the
  Meta-ads job read these URLs and neither can carry a session token. They are
  model photos we generated ourselves; nothing there is secret.
- Fetched **direct**, never through the scraper proxy — that proxy is for
  competitor shops that rate-limit our datacentre IP and it bills per GB, and
  these files are 5-9 MB each.
- Retention: `HF_MEDIA_RETENTION_DAYS` (default 30), pruned on every generation.
  Deliberately **not** in `_run_backup`'s file list — 14 day-folders of photos
  would fill the droplet. A draft published within the window keeps working; an
  abandoned one loses its photos, later and on purpose.
- Verify from anywhere: `curl https://188-166-11-177.nip.io/api/health` →
  `"hf_media":{"files":N,"mb":X,"retention_days":30}`.

Two things nearby changed with it:
- `/api/selftest?what=higgsfield` now **downloads** the image it generated. It
  used to check only that a URL came back, so it reported `ok:true` straight
  through this outage. New failure reason: `unreachable_output`.
- `/api/retry_fix` re-attaches photos to a product that has **none**, from
  `images_by_product` ({product_id: [url, …]}) the frontend sends along. Before,
  it touched sales channels only — which is why "Retry fix" could never repair
  the "No images attached" it was being offered for.

---

## 🔎 Self-test endpoints — how the routine verifies its own fix

Everything behind `@require_droplet_token` is unreachable from a cloud session,
so the routine could fix a bug and then not be able to measure whether the fix
worked. Bug #31 stayed open for exactly that reason while the code was already
correct and the DataForSEO account healthy.

`GET /api/selftest?what=keywords|scraper_proxy|higgsfield|claude` — ungated, read-only, returns an
**outcome only**:

```
curl "https://188-166-11-177.nip.io/api/selftest?what=keywords"
# {"ok":true,"found":12,"min_volume":1800,"store":"dk","product_type":"dress"}
curl "https://188-166-11-177.nip.io/api/selftest?what=scraper_proxy"
# {"ok":true,"message":"The proxy is carrying our competitor traffic."}
```

- Never returns keyword text, the proxy URL, our egress IPs, or raw exception
  text (a `requests` ProxyError can carry the proxy URL, credentials included).
  That is why it builds its own message instead of echoing the probe's.
- Cached 120s (`_SELFTEST_TTL`) so a retry loop can't burn DataForSEO credits.
- `?what=keywords` stops **before** the LLM cleaning step that
  `/api/keyword_research_niche` runs. That's deliberate: `found > 0` here but
  nothing in the UI means the cleaner is eating the results, not the API.
- `ok:false` **with** `error` = upstream failure; `ok:false` **without** = the
  market genuinely has nothing above the threshold. Conflating those two is what
  bug #31 was reported for.

Other ungated checks worth knowing: `/api/health`, `/api/version`,
`/api/scraper_proxy_status`, `/api/keyword_research_status?probe=1` (calls
DataForSEO and reports account + balance), and `/api/bestseller_scan?domain=X`
(the real end-to-end proof that competitor access works).

Deliberately **not** done: handing the routine a session token. It reads
untrusted input — scraped competitor HTML and bug reports typed by others — so a
credential it holds is something a prompt injection can try to aim. These
endpoints have nothing worth stealing. `/api/plans/<id>/approve` must never
become reachable to the routine either; it would let it approve its own plans.
What it does get (v1.328.0) is the `X-Bug-Token` of the one bug it was fired
for: register that bug's PR, file a plan for it, mark it resolved — nothing else
(see "Bug queue gate").

---

## 📋 Plans: the approval loop for feature requests

The hands-off pipeline distinguishes two kinds of reports:
- **Clear code bug** → the fix routine repairs it directly (PR + auto-merge on
  green CI). No human in the loop.
- **Feature request / judgement call** → the routine must NOT build. It POSTs a
  plan to `POST /api/plans` (`{bug_id, title, summary, plan}`, with the
  `X-Bug-Token` header from its fire text — without it: 401); the droplet
  Slack-pings the CEO with the summary. The CEO approves/rejects in the
  dashboard (**Tools → Plans**). Approving (token-gated) fires the routine again
  with the plan text in "APPROVED PLAN" mode — it then builds exactly that plan,
  opens a PR with auto-merge, and resolves the bug.
- Plan storage: `backend/plans.jsonl` (gitignored, droplet-only).
- The routine's cloud environment needs network access to the droplet
  (`188-166-11-177.nip.io`) for the plan POST + resolve calls; if unreachable (or
  answered 401) it falls back to a draft PR describing the plan.
