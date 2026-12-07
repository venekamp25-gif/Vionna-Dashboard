"""De Meta-leesroutes zijn niet langer open voor het internet (7 dec 2026).

Hoe dit gevonden werd: de winninghunter-research-scraper kreeg al weken 502 van
`/api/meta/campaigns`. Bij het naplopen bleek de oorzaak een dode Meta-token op
de droplet ("Error validating access token: The session has been invalidated
because the user changed their password"). Maar bij diezelfde controle bleek iets
dat erger was dan de 502: vijf leesroutes stonden ZONDER poort open voor iedereen
met de URL.

Van het open internet gemeten, zonder enige inlog:

    /api/meta/check              200   ad-account-id + page-id + welke secrets staan
    /api/meta/inspect            200
    /api/meta/campaigns          502   campagnenamen en -statussen
    /api/meta/campaign_insights  200   spend en purchase-ROAS per campagne
    /api/meta/storefront_test    200
    /api/meta/lifestyle_debug    401   deze was wél dicht

De schrijfroutes (create_draft, fix_links) stonden al achter
`@require_droplet_token`; alleen de leesroutes waren vergeten. Dat viel niet op
omdat de dode token elke aanroep liet mislukken: er kwamen foutmeldingen uit in
plaats van cijfers. De storing was per ongeluk de enige bescherming, en zou
verdwijnen op het moment dat de token vernieuwd werd. Daarom geldt de afspraak
"eerst de poort, dan de token".

Wat hier wordt vastgelegd:
  1. Alle vijf de routes weigeren een externe aanroep zonder geldig sessietoken.
  2. Met een geldig token komen ze er wél door — een poort die alles weigert is
     geen poort maar een storing.
  3. `/api/meta/campaign_insights` geeft bij een mislukte meting 502, niet 200
     met een lege lijst. Dat laatste las de research-sheet als "gemeten, geen
     campagnes", en zo stond de ROAS-terugkoppeling weken stil zonder signaal.
  4. Geen enkele /api/meta-route is nog ongepoort — nieuwe routes erbij vallen
     hier dus automatisch door de mand.
"""
import base64
import hashlib
import hmac
import json
import pathlib
import re
import time

import pytest

import server

# Wat Caddy aan elke aanvraag van buiten toevoegt. Caddy zelf verbindt vanaf
# 127.0.0.1, dus deze headers zijn het enige dat "de wereld" onderscheidt van
# iemand met SSH op de droplet.
EXTERN = {'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https'}

GEHEIM = 'test-secret-for-the-meta-routes'

OPEN_ROUTES = (
    '/api/meta/check',
    '/api/meta/inspect',
    '/api/meta/campaigns',
    '/api/meta/campaign_insights',
    '/api/meta/storefront_test',
)


@pytest.fixture
def app(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', GEHEIM)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    server.app.config['TESTING'] = True
    return server.app.test_client()


def _token(ttl=600):
    """Zelfde vorm als _verify_droplet_token verwacht."""
    def seg(b):
        return base64.urlsafe_b64encode(b).rstrip(b'=').decode()
    h = seg(json.dumps({'alg': 'HS256', 'typ': 'JWT'}, separators=(',', ':')).encode())
    p = seg(json.dumps({'exp': int(time.time()) + ttl, 'iss': 'test'},
                       separators=(',', ':')).encode())
    sig = seg(hmac.new(GEHEIM.encode(), f'{h}.{p}'.encode(), hashlib.sha256).digest())
    return f'{h}.{p}.{sig}'


# ── 1. dicht voor de buitenwereld ─────────────────────────────────────────
@pytest.mark.parametrize('route', OPEN_ROUTES)
def test_zonder_token_geweigerd(app, route):
    r = app.get(route, headers=EXTERN)
    assert r.status_code == 401, (
        f"{route} liet een aanvraag zonder token door met {r.status_code}")


@pytest.mark.parametrize('route', OPEN_ROUTES)
def test_met_rommeltoken_geweigerd(app, route):
    r = app.get(route, headers={**EXTERN, 'X-Droplet-Token': 'niet.een.token'})
    assert r.status_code == 401


@pytest.mark.parametrize('route', OPEN_ROUTES)
def test_verlopen_token_geweigerd(app, route):
    r = app.get(route, headers={**EXTERN, 'X-Droplet-Token': _token(ttl=-60)})
    assert r.status_code == 401


# ── 2. maar niet dicht voor wie wél mag ───────────────────────────────────
@pytest.mark.parametrize('route', OPEN_ROUTES)
def test_met_geldig_token_geen_401(app, route):
    """De poort mag de route niet onbruikbaar maken. Wat erachter gebeurt mag
    alles zijn (400 zonder Meta-config, 502 bij een Graph-fout, 200 met data) —
    zolang het geen 401 is."""
    r = app.get(route, headers={**EXTERN, 'X-Droplet-Token': _token()})
    assert r.status_code != 401, f"{route} weigert een geldig token"


# ── 3. een mislukte meting is geen lege uitkomst ──────────────────────────
def test_insights_geeft_502_bij_graph_fout(app, monkeypatch):
    """Dit is de bug die de ROAS-terugkoppeling weken stil hield: een dode token
    gaf HTTP 200 met {'insights': [], 'count': 0}, en de research-sheet las dat
    als "gemeten, geen campagnes"."""
    monkeypatch.setattr(server, 'META_ACCESS_TOKEN', 'dood-maar-gezet')
    monkeypatch.setattr(server, '_meta_acct', lambda: 'act_123')
    monkeypatch.setattr(server, '_meta_get', lambda *a, **k: {
        'error': {'message': 'Error validating access token: The session has been '
                             'invalidated because the user changed their password.'}})
    r = app.get('/api/meta/campaign_insights',
                headers={**EXTERN, 'X-Droplet-Token': _token()})
    assert r.status_code == 502, (
        f"een dode token hoort 502 te geven, niet {r.status_code}")
    body = r.get_json() or {}
    assert 'access token' in (body.get('error') or '').lower()
    assert 'insights' not in body, "geen lege lijst meesturen bij een storing"


def test_insights_geeft_wel_data_als_graph_werkt(app, monkeypatch):
    """Tegenproef: de 502 hierboven mag niet elke aanroep raken."""
    monkeypatch.setattr(server, 'META_ACCESS_TOKEN', 'werkend')
    monkeypatch.setattr(server, '_meta_acct', lambda: 'act_123')

    def _get(pad, params=None, **k):
        if pad.endswith('/campaigns'):
            return {'data': [{'id': '1'}]}
        return {'data': [{'campaign_name': 'TEST', 'spend': '12.34',
                          'purchase_roas': [{'value': '2.5'}]}]}

    monkeypatch.setattr(server, '_meta_get', _get)
    r = app.get('/api/meta/campaign_insights',
                headers={**EXTERN, 'X-Droplet-Token': _token()})
    assert r.status_code == 200
    rij = (r.get_json() or {}).get('insights', [{}])[0]
    assert rij.get('roas') == 2.5 and rij.get('spend') == '12.34'


# ── 4. en zo blijft het ───────────────────────────────────────────────────
def test_de_ui_stuurt_een_token_naar_elke_gepoorte_route():
    """Een poort dichtzetten kan het dashboard zelf buitensluiten.

    `metaCheck` en `metaCampaigns` in frontend/lib/api.ts riepen hun route aan
    zonder `authed: true`, dus zonder sessietoken. Met de poort erop zou de
    Meta-knop in het dashboard 401 hebben gegeven — de poort had dan niet de
    buitenwereld buitengesloten maar de eigenaar.

    Deze test loopt alle 100+ gepoorte routes na en vergelijkt ze met de
    aanroepen in de frontend. Wie een route poort zonder de UI bij te werken,
    hoort dat hier te zien en niet pas in de browser.
    """
    be = pathlib.Path(server.__file__).read_text(encoding='utf-8').splitlines()
    gepoort = []
    for i, regel in enumerate(be):
        m = re.match(r"@app\.route\('([^']+)'", regel.strip())
        if not m:
            continue
        j, decs = i + 1, []
        while j < len(be) and be[j].strip().startswith('@'):
            decs.append(be[j].strip())
            j += 1
        if any('require_droplet_token' in d for d in decs):
            gepoort.append(m.group(1))
    assert gepoort, "geen gepoorte routes gevonden — leest deze test wel server.py?"

    api = pathlib.Path(server.__file__).parents[1] / 'frontend' / 'lib' / 'api.ts'
    if not api.exists():                       # backend alleen uitgecheckt
        pytest.skip('frontend/lib/api.ts niet aanwezig')
    tekst = api.read_text(encoding='utf-8')
    # per call(...)-aanroep kijken: de opties van de volgende aanroep mogen
    # niet voor deze meetellen
    grens = [m.start() for m in re.finditer(r'\bcall[<(]', tekst)] + [len(tekst)]
    stukken = [tekst[grens[k]:grens[k + 1]] for k in range(len(grens) - 1)]

    zonder = []
    for pad in sorted(set(gepoort)):
        # exact pad: "/api/x", `/api/x?...`, `/api/x${id}` — geen prefix-match,
        # anders leest /api/scrape ook /api/scraper_proxy_status mee
        pat = re.compile(r'["`]' + re.escape(pad) + r'(?=["`?]|\$\{)')
        for s in stukken:
            if pat.search(s) and 'authed: true' not in s:
                zonder.append(pad)
    assert not zonder, ("de UI roept deze gepoorte routes aan zonder token "
                        "(zet `authed: true` in de call): " + ", ".join(zonder))


def test_geen_enkele_meta_route_staat_nog_open():
    """Vangnet voor de toekomst: een nieuwe /api/meta-route zonder poort laat
    deze test falen. Zo hoeft niemand te onthouden dat dit een keer misging."""
    bron = open(server.__file__, encoding='utf-8').read().splitlines()
    ongepoort = []
    for i, regel in enumerate(bron):
        m = re.match(r"@app\.route\('(/api/meta/[^']*)'", regel.strip())
        if not m:
            continue
        decorators = []
        j = i + 1
        while j < len(bron) and bron[j].strip().startswith('@'):
            decorators.append(bron[j].strip())
            j += 1
        if not any('require' in d for d in decorators):
            ongepoort.append(m.group(1))
    assert not ongepoort, (
        "deze /api/meta-routes hebben geen poort: " + ", ".join(ongepoort))
