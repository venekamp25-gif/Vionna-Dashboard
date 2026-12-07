"""De sourcing-kaart mag niet anoniem te lezen zijn (7 dec 2026).

AANLEIDING
`/api/history` gaf aan ELKE bezoeker 3.935 publicatie-regels terug, met per
regel `source_url`: de concurrentpagina waar dat product vandaan komt. Dat is de
complete sourcing-kaart van de winkel, en het breekt de eigen regel dat de
Source URL backend-only blijft — precies de reden dat hij niet in het metafield
en niet in de Google-feed staat. Zelf gemeten op 7 dec:

    GET /api/history?limit=2   ->  200, total 3935, source_url gevuld
    GET /api/deletion_log      ->  200

`/api/export_data` bevat dezelfde publicatie-geschiedenis en zat al achter de
poort. Dit was dus een vergeten voordeur, geen keuze.

WAAROM EEN EIGEN TESTBESTAND
De vangnetten in test_meta_routes_gated.py werken op de prefix `/api/meta/`.
Deze routes hebben geen gemeenschappelijke prefix, dus de enige manier om ze
vast te zetten is een expliciete lijst. Die lijst staat hieronder in
GEPOORT — komt er een route bij die dezelfde data teruggeeft, zet hem erin.

WAT HIER WORDT VASTGELEGD
 1. zonder token, met rommeltoken en met verlopen token: 401;
 2. met een geldig token: géén 401 (een poort die alles weigert is een storing,
    geen poort);
 3. de decorator staat er nog, en staat AANGESLOTEN onder @app.route. Dat
    laatste is geen muggenzifterij: test_de_ui_stuurt_een_token_naar_elke_
    gepoorte_route leest de aaneengesloten @-regels onder @app.route, dus een
    commentaarregel ertussen laat deze route als ONGEPOORT lezen en het
    frontend-vangnet slaat hem dan stil over.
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

# Wat Caddy aan elke aanvraag van buiten plakt. Meesturen op elke call, zodat we
# niet per ongeluk de lokale-ontsnapping testen in plaats van de poort.
EXTERN = {'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https'}

GEHEIM = 'test-secret-for-the-sourcing-routes'

# De routes die de sourcing-kaart teruggeven. Elke regel is een route die
# anoniem te lezen was tot 7 dec 2026.
GEPOORT = [
    # de twee waarmee dit begon
    '/api/history',
    '/api/deletion_log',
    # dezelfde kaart, langs zeven andere voordeuren. Allemaal zelf gemeten op
    # 7 dec 2026, allemaal 200 zonder token:
    '/api/wtl_export',          # 138 regels CSV, met Product-URL + 'al geimporteerd'
    '/api/wtl_stores',          # 586 KB: elke concurrentwinkel met score en traffic
    '/api/known_competitors',   # de lijst zelf (13,6 KB)
    '/api/known_sources',       # 3,2 KB - en de POST was een anonieme SCHRIJF
    '/api/bestseller_movers',   # 14,7 KB: stijgers bij de winkels die wij volgen
    '/api/bestseller_scan',     # bestsellers + `also_at` = onze andere bronnen
    '/api/blocked_sources',     # welke winkels we afkeurden, en waarom
]

# Met een geldig token mogen we deze ook echt UITVOEREN in een testronde: ze
# lezen een bestand of weigeren op een ontbrekende parameter. De rest gaat het
# net op (SimilarWeb, een scan, een self-call naar de eigen poort) en dat hoort
# niet in een test. Voor die routes is de 401-kant plus de decorator-controle
# het bewijs - de poort is voor alle routes dezelfde functie.
UITVOERBAAR = [
    '/api/history',
    '/api/deletion_log',
    '/api/known_competitors',
    '/api/known_sources',
    '/api/blocked_sources',
]


@pytest.fixture()
def app(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', GEHEIM)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    server.app.config['TESTING'] = True
    return server.app.test_client()


def _token(ttl=600):
    """Zelfde vorm als _mint_droplet_token, maar met instelbare houdbaarheid."""
    def seg(d):
        return base64.urlsafe_b64encode(
            json.dumps(d, separators=(',', ':')).encode()).rstrip(b'=').decode()

    romp = f"{seg({'alg': 'HS256', 'typ': 'JWT'})}.{seg({'exp': int(time.time()) + ttl, 'iss': 'test'})}"
    sig = base64.urlsafe_b64encode(
        hmac.new(GEHEIM.encode(), romp.encode(), hashlib.sha256).digest()
    ).rstrip(b'=').decode()
    return f'{romp}.{sig}'


@pytest.mark.parametrize('route', GEPOORT)
def test_zonder_token_401(app, route):
    assert app.get(route, headers=EXTERN).status_code == 401


@pytest.mark.parametrize('route', GEPOORT)
def test_met_rommeltoken_401(app, route):
    kop = dict(EXTERN, **{'X-Droplet-Token': 'niet.een.token'})
    assert app.get(route, headers=kop).status_code == 401


@pytest.mark.parametrize('route', GEPOORT)
def test_met_verlopen_token_401(app, route):
    kop = dict(EXTERN, **{'X-Droplet-Token': _token(ttl=-60)})
    assert app.get(route, headers=kop).status_code == 401


@pytest.mark.parametrize('route', UITVOERBAAR)
def test_met_geldig_token_geen_401(app, route):
    """Tegenproef: een poort die ALLES weigert is een storing, geen poort."""
    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    assert app.get(route, headers=kop).status_code != 401


def _decorators_onder(bron, route):
    """De aaneengesloten @-regels direct onder @app.route('<route>')."""
    regels = bron.splitlines()
    for i, regel in enumerate(regels):
        m = re.match(r"@app\.route\('([^']+)'", regel.strip())
        if not m or m.group(1) != route:
            continue
        decs, j = [], i + 1
        while j < len(regels) and regels[j].strip().startswith('@'):
            decs.append(regels[j].strip())
            j += 1
        return decs
    return None


@pytest.mark.parametrize('route', GEPOORT)
def test_de_poort_staat_aangesloten_onder_de_route(route):
    """Vangnet tegen twee manieren om dit per ongeluk terug te draaien.

    (1) de decorator weghalen, en (2) er een commentaarregel tussen zetten.
    Dat tweede is verraderlijk: de route blijft dan gepoort, maar het
    frontend-vangnet in test_meta_routes_gated.py leest hem als ongepoort en
    slaat hem over — dan kan de UI zich alsnog ongemerkt buitensluiten.
    """
    bron = pathlib.Path(server.__file__).read_text(encoding='utf-8')
    decs = _decorators_onder(bron, route)
    assert decs is not None, f'{route} bestaat niet meer in server.py'
    assert any('require_droplet_token' in d for d in decs), (
        f'{route} staat weer open, of de decorator staat niet aangesloten '
        f'onder @app.route (gevonden: {decs})')


def test_de_frontend_stuurt_een_token_naar_deze_routes():
    """Dezelfde controle als voor de Meta-routes, nu voor deze lijst.

    `api.history` in frontend/lib/api.ts gaf geen `authed: true` mee. Met de
    poort erop zou de Publish history-modal 401 hebben gegeven — en de
    dubbel-publiceer-waarschuwing in stap Review hangt aan dezelfde aanroep,
    dus die zou stil verdwijnen. Een poort hoort de buitenwereld buiten te
    sluiten, niet de eigenaar.
    """
    api = pathlib.Path(server.__file__).parents[1] / 'frontend' / 'lib' / 'api.ts'
    if not api.exists():
        pytest.skip('frontend/lib/api.ts niet aanwezig')
    tekst = api.read_text(encoding='utf-8')
    # Twee manieren waarop de UI een gepoorte route aanroept: `call(...)` met
    # `authed: true`, en `downloadAuthed(...)` voor een bestand (een <a href>
    # kan geen header meesturen). Beide zijn grenzen, want anders valt het
    # pad-literal van de download in het stuk van de call ervoor.
    grens = ([m.start() for m in re.finditer(r'\b(?:call|downloadAuthed)[<(]', tekst)]
             + [len(tekst)])
    stukken = [tekst[grens[k]:grens[k + 1]] for k in range(len(grens) - 1)]

    zonder = []
    for pad in GEPOORT:
        pat = re.compile(r'["`]' + re.escape(pad) + r'(?=["`?]|\$\{|\s*\+)')
        for s in stukken:
            if not pat.search(s):
                continue
            stuurt_token = s.startswith('downloadAuthed') or 'authed: true' in s
            if not stuurt_token:
                zonder.append(pad)
    assert not zonder, ('de UI roept deze gepoorte routes aan zonder token: '
                        + ', '.join(sorted(set(zonder))))


def test_de_csv_knoppen_zijn_geen_link_meer():
    """Een `<a href>` naar een gepoorte route is erger dan een foutmelding.

    De browser stuurt bij een gewone link geen `X-Droplet-Token` mee. De
    download zou dus 401 geven EN de tab zou wegnavigeren van de werkbank:
    scan, filters en gekozen type kwijt, zonder dat iemand ziet waarom. Daarom
    gaat /api/wtl_export door `downloadAuthed` (fetch + blob) en bestaat de
    oude URL-bouwer niet meer.
    """
    wortel = pathlib.Path(server.__file__).parents[1] / 'frontend'
    api = wortel / 'lib' / 'api.ts'
    wb = wortel / 'components' / 'research' / 'WhatToListWorkbench.tsx'
    if not api.exists() or not wb.exists():
        pytest.skip('frontend niet aanwezig')

    api_tekst = api.read_text(encoding='utf-8')
    assert 'wtlExportUrl' not in api_tekst, (
        'wtlExportUrl is terug: dat bouwt een kale URL voor een gepoorte route')
    # Niet "staat het woord downloadAuthed ergens in dit bestand" — dat is ook
    # waar zolang de functie bestaat maar niemand hem meer gebruikt. Het pad
    # zelf moet erin gaan, dus kijken we vlak VOOR het pad-literal.
    i = api_tekst.find('"/api/wtl_export"')
    assert i != -1, 'het pad /api/wtl_export staat niet meer in api.ts'
    assert 'downloadAuthed(' in api_tekst[max(0, i - 200):i], (
        'het pad van /api/wtl_export gaat niet door downloadAuthed — dan is het '
        'weer een kale URL zonder token')

    wb_tekst = wb.read_text(encoding='utf-8')
    assert 'wtlExportUrl' not in wb_tekst
    assert 'downloadWtlExport' in wb_tekst, (
        'de werkbank downloadt de CSV niet meer via de gepoorte helper')


def test_de_csv_export_stuurt_een_token_naar_zijn_eigen_wtl_stores():
    """De stille 200 waar deze hele ronde om begon, maar binnenin.

    /api/wtl_export haalt zijn winkels op via een HTTP-self-call naar
    /api/wtl_stores. Nu die route gepoort is, krijgt die self-call zonder token
    een 401 - en dan zou de CSV niet FOUT geven maar LEEG zijn. Een kop vol
    kolommen en nul regels, en niemand die het merkt.
    """
    bron = pathlib.Path(server.__file__).read_text(encoding='utf-8')
    i = bron.find("/api/wtl_stores', params=")
    assert i != -1, 'de self-call naar /api/wtl_stores is veranderd van vorm'
    statement = bron[i:i + 260]
    assert '_self_headers()' in statement, (
        'de self-call van /api/wtl_export stuurt geen token mee: de CSV wordt '
        'dan stil leeg in plaats van een fout')


def test_health_blijft_open_maar_geeft_geen_concurrentnamen(monkeypatch):
    """/api/health MOET open blijven - een health-check die een token nodig
    heeft kan niet melden dat het token stuk is. Maar `proxy_hosts` noemt de
    concurrentwinkels die wij scrapen (en die ons weigerden), en dat is
    dezelfde kaart. Dus: het aantal open, de namen achter de poort."""
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', GEHEIM)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    monkeypatch.setattr(server, '_proxy_health_snapshot', lambda: {
        'proxy_failing': False,
        'proxy_hosts': ['dure-concurrent.example', 'nog-een.example'],
        'proxy_hosts_count': 2,
        'proxy_requests': 7,
    })
    client = server.app.test_client()

    anoniem = client.get('/api/health', headers=EXTERN)
    assert anoniem.status_code == 200, 'de health-check mag niet dichtgaan'
    body = anoniem.get_json()
    assert body['proxy_hosts'] == []
    assert body['proxy_hosts_count'] == 2, 'het aantal mag open blijven'

    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    mijn = client.get('/api/health', headers=kop).get_json()
    assert mijn['proxy_hosts'] == ['dure-concurrent.example', 'nog-een.example']
