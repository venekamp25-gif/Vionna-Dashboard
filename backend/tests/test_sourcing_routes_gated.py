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

# De SCHRIJFroutes van dezelfde familie. Eigen lijst, want ze zijn POST-only:
# een GET geeft 405 uit de URL-map en test dan niets. Wat ze konden, anoniem:
#   refresh   startte een APIFY-run -> het enige gat dat direct GELD kostte
#   add       schreef een domein in onze funnel
#   niche     startte een scrape-golf van tot 300 winkels vanaf ONS IP
#   classify  kostte geld EN kon het oordeel over een winkel herschrijven
#   override  zette een handmatige goedkeuring die her-classificatie overleeft
GEPOORT_POST = [
    '/api/wtl_stores/refresh',
    '/api/wtl_stores/add',
    '/api/wtl_stores/niche',
    '/api/wtl_stores/classify',
    '/api/wtl_stores/override',
    # De zesde job-starter van dezelfde familie. Die was al gepoort en de UI
    # stuurde al een token, maar hij stond in geen enkele lijst: het weghalen
    # van die poort liet dus niets omvallen. Een vangnet dat de oudste deur
    # overslaat is geen vangnet.
    '/api/wtl_discover',
]

# De andere helft van die poorten. Deze twee zijn LEESroutes, maar ze geven het
# resultaat van bovenstaande jobs terug: het hele job-record met `result`,
# `summary`, `errors` en bij een discovery-job de live lijst gevonden winkels.
# De job-id's zijn `job_1`, `job_2`, ... (_job_new), en /list gaf de 50 nieuwste
# mét id cadeau. De schrijfroute dichtzetten en dit open laten is een halve fix.
GEPOORT_JOB = [
    '/api/catalog_job/status',
    '/api/catalog_job/list',
]

# Veilig om met een geldig token ECHT uit te voeren: ze vallen op de validatie
# van de body (of op een ontbrekende APIFY_TOKEN) voordat er iets gebeurt.
# niche en classify staan er BEWUST niet bij: die starten een achtergrondthread
# die honderden concurrentwinkels gaat bevragen, en dat hoort niet in een
# testronde te gebeuren. Voor die twee is het bewijs de 401-kant (de poort loopt
# voor de handler) plus de decorator-controle; het is dezelfde functie.
UITVOERBAAR_POST = [
    '/api/wtl_stores/refresh',
    '/api/wtl_stores/add',
    '/api/wtl_stores/override',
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


@pytest.mark.parametrize('route', GEPOORT + GEPOORT_POST + GEPOORT_JOB)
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
    for pad in GEPOORT + GEPOORT_POST + GEPOORT_JOB:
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


# Routes die OPEN blijven maar wel de proxy-snapshot teruggeven. Alle drie
# splatten `**_proxy_health_snapshot()` of lezen er een veld uit, en daar zit
# `proxy_hosts` in: de concurrentwinkels die ons weigerden en nu over de
# betaalde proxy gaan. De eerste versie van deze fix dekte alleen /api/health
# en vergat de andere twee -- daarom staat de redactie nu in de HELPER.
PROXY_DEUREN = ['/api/health', '/api/scraper_proxy_status']


@pytest.fixture()
def een_proxy_host(monkeypatch):
    """Zet één echte host in de proxy-administratie, zodat de ECHTE
    _proxy_health_snapshot() hem moet redigeren. Niet de helper mocken: dan
    test je de mock in plaats van de redactie."""
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', GEHEIM)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    with server._PROXY_HOSTS_LOCK:
        server._proxy_hosts['dure-concurrent.example'] = time.monotonic() + 600
    try:
        yield 'dure-concurrent.example'
    finally:
        with server._PROXY_HOSTS_LOCK:
            server._proxy_hosts.pop('dure-concurrent.example', None)


@pytest.mark.parametrize('route', PROXY_DEUREN)
def test_een_open_route_geeft_geen_concurrentnamen(een_proxy_host, route):
    """Deze routes MOETEN open blijven - een health-check die een token nodig
    heeft kan niet melden dat het token stuk is. Maar de namen zijn dezelfde
    sourcing-kaart. Dus: het aantal open, de namen achter de poort."""
    client = server.app.test_client()

    anoniem = client.get(route, headers=EXTERN)
    assert anoniem.status_code == 200, f'{route} mag niet dichtgaan'
    body = anoniem.get_json()
    assert body['proxy_hosts'] == [], f'{route} geeft de namen weg'
    assert body['proxy_hosts_count'] == 1, 'het aantal mag open blijven'

    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    mijn = client.get(route, headers=kop).get_json()
    assert mijn['proxy_hosts'] == [een_proxy_host], (
        f'{route} sluit de eigenaar buiten van zijn eigen diagnose')


def test_de_namen_komen_uit_precies_een_plek():
    """Het echte vangnet: een VIERDE deur.

    Zolang `proxy_hosts` maar op één plek in server.py geproduceerd wordt, erft
    elke deur de redactie -- ook een nieuwe. Produceert iemand hem ergens
    anders opnieuw, dan valt deze test om en is dat precies het moment om te
    kijken waarom.

    LET OP, en dit was een echt gat in de eerste versie van deze test: hij keek
    alleen naar regels met `'proxy_hosts':` (een dict-sleutel) en zag dus geen
    TOEWIJZING `out['proxy_hosts'] = ...`. Juist zo'n toewijzing staat er sinds
    de selftest-cache gerepareerd is. Beide vormen worden nu geteld.
    """
    bron = pathlib.Path(server.__file__).read_text(encoding='utf-8')
    regels = [r.strip() for r in bron.splitlines()
              if "'proxy_hosts':" in r or "['proxy_hosts'] =" in r]

    # Twee soorten regels zijn goed: DE producent (die de redactie doet) en een
    # doorgeefluik dat de al geredigeerde waarde uit de helper leest. Een regel
    # die de lijst ZELF opbouwt is de nieuwe deur waar het hier om gaat.
    producenten = [r for r in regels if '_caller_has_droplet_token()' in r]
    doorgeefluiken = [r for r in regels
                      if "_proxy_health_snapshot()['proxy_hosts']" in r]
    rest = [r for r in regels if r not in producenten and r not in doorgeefluiken]

    assert len(producenten) == 1, (
        'de redactie hoort op precies één plek te staan, gevonden: %s'
        % [p[:70] for p in producenten])
    assert not rest, (
        'deze regel(s) maken proxy_hosts zonder de redactie: %s'
        % [r[:70] for r in rest])


@pytest.fixture()
def selftest_proxy_deur(monkeypatch, een_proxy_host):
    """De DERDE deur: /api/selftest?what=scraper_proxy.

    Alleen de probe wordt vervangen -- die gaat echt het internet op. De
    redactie, de cache en _proxy_health_snapshot() zijn de echte code, want
    juist hun samenspel ging hier mis. De probe geeft de 'inconclusive'-vorm
    terug (geen verified, geen proxy_ip): dat is de enige tak die de snapshot
    uitsplat, en precies het geval dat in de code-commentaar beschreven staat.
    """
    monkeypatch.setattr(server, '_scraper_proxy_probe', lambda: {'error_detail': None})
    server._SELFTEST_CACHE.pop('scraper_proxy', None)
    try:
        yield een_proxy_host
    finally:
        server._SELFTEST_CACHE.pop('scraper_proxy', None)


def test_de_selftest_cache_geeft_de_namen_niet_door_aan_een_vreemde(selftest_proxy_deur):
    """De cache is gesleuteld op ?what= en op NIETS anders.

    Dus: de eigenaar vraagt zijn diagnose op (met token, dus MET namen), en
    binnen de TTL vraagt een willekeurige bezoeker dezelfde open URL op. Zonder
    de reparatie kreeg die de concurrentnamen zo uit de cache terug -- de
    sourcing-kaart, langs de deur die deze PR juist dichtzette.
    """
    client = server.app.test_client()
    pad = '/api/selftest?what=scraper_proxy'

    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    mijn = client.get(pad, headers=kop).get_json()
    assert mijn['proxy_hosts'] == [selftest_proxy_deur], (
        'de eigenaar hoort zijn eigen diagnose wel te zien')

    vreemde = client.get(pad, headers=EXTERN).get_json()
    assert vreemde.get('from_cache') is True, 'de cache moet hier aan het werk zijn'
    assert vreemde['proxy_hosts'] == [], 'de cache lekt de namen aan een vreemde'
    assert vreemde['proxy_hosts_count'] == 1, 'het aantal mag open blijven'


def test_de_selftest_cache_maakt_de_eigen_diagnose_niet_leeg(selftest_proxy_deur):
    """En dezelfde fout de andere kant op, die stiller is.

    Klopt er eerst een anonieme bezoeker, dan stond de LEGE lijst in de cache en
    las de eigenaar daarna "geen enkele winkel op de betaalde route" terwijl de
    teller 1 zei. Een gecachet niet-antwoord dat als oordeel landt -- precies
    wat in dit project nooit mag.
    """
    client = server.app.test_client()
    pad = '/api/selftest?what=scraper_proxy'

    vreemde = client.get(pad, headers=EXTERN).get_json()
    assert vreemde['proxy_hosts'] == []

    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    mijn = client.get(pad, headers=kop).get_json()
    assert mijn.get('from_cache') is True, 'de cache moet hier aan het werk zijn'
    assert mijn['proxy_hosts'] == [selftest_proxy_deur], (
        'de cache van een vreemde maakt de eigen diagnose leeg')


def test_de_cache_zelf_bewaart_de_namen_niet(selftest_proxy_deur):
    """De kern van de reparatie, los van de routes: wat per BELLER verschilt
    hoort niet in een cache die op ?what= gesleuteld is."""
    client = server.app.test_client()
    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    client.get('/api/selftest?what=scraper_proxy', headers=kop)

    bewaard = server._SELFTEST_CACHE['scraper_proxy']['result']
    assert 'proxy_hosts' not in bewaard, (
        'de namen staan in de cache en komen er dus bij de volgende beller uit')
    assert bewaard['proxy_hosts_count'] == 1, 'het aantal mag wel bewaard worden'


def test_de_redactie_valt_niet_om_buiten_een_request():
    """_proxy_health_snapshot() wordt ook vanuit achtergrondcode gelezen. Daar
    is er geen request, en `request.headers` gooit dan. Zonder deze vangst zou
    de snapshot de hele scraper-diagnose kunnen slopen."""
    assert server._caller_has_droplet_token() is False
    snap = server._proxy_health_snapshot()
    assert snap['proxy_hosts'] == [] and 'proxy_hosts_count' in snap


# ── de schrijfroutes (7 dec 2026) ─────────────────────────────────────────
# Een POST die geld kost of een oordeel herschrijft, open voor iedereen met de
# URL. Erger dan de leesroutes: een lezer kopieert onze research, een schrijver
# verbrandt Apify-credits, start een scrape-golf vanaf ons IP of markeert een
# winkel permanent als goedgekeurde bron.

@pytest.mark.parametrize('route', GEPOORT_POST)
@pytest.mark.parametrize('kop_extra,waarom', [
    ({}, 'zonder token'),
    ({'X-Droplet-Token': 'niet.een.token'}, 'met rommeltoken'),
])
def test_een_schrijfroute_weigert_zonder_geldig_token(app, route, kop_extra, waarom):
    kop = dict(EXTERN, **kop_extra)
    r = app.post(route, headers=kop, json={})
    assert r.status_code == 401, f'{route} liet een POST door {waarom}'


@pytest.mark.parametrize('route', GEPOORT_POST)
def test_een_schrijfroute_weigert_een_verlopen_token(app, route):
    kop = dict(EXTERN, **{'X-Droplet-Token': _token(ttl=-60)})
    assert app.post(route, headers=kop, json={}).status_code == 401


@pytest.mark.parametrize('route', GEPOORT_POST)
def test_de_poort_loopt_voor_de_handler(app, route):
    """Belangrijk voor niche en classify: de 401 moet komen VOORDAT de route een
    achtergrondjob start. Daarom sturen we een body mee die de handler zou
    accepteren -- krijgen we dan nog 401, dan is de handler nooit gelopen.
    """
    body = {'domain': 'voorbeeld-concurrent.example', 'max': 1, 'force': True,
            'override': 'ali-verified'}
    assert app.post(route, headers=EXTERN, json=body).status_code == 401


@pytest.mark.parametrize('route', UITVOERBAAR_POST)
def test_met_geldig_token_geen_401_op_de_schrijfroutes(app, route):
    """Tegenproef. Een lege body geeft hier 400 (of 409 bij een bezette lock) --
    alles behalve 401, want dat zou betekenen dat de poort ook ons buitensluit.
    """
    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    assert app.post(route, headers=kop, json={}).status_code != 401


@pytest.mark.parametrize('route', GEPOORT_JOB)
def test_de_job_poll_routes_zijn_ook_dicht(app, route):
    """Zonder deze twee was het halve werk: de job-id's zijn `job_1`, `job_2`,
    ... en /api/catalog_job/list gaf de 50 nieuwste jobs mét id en samenvatting.
    Je kon dus de uitkomst van een gepoorte job alsnog uitlezen.
    """
    assert app.get(route + '?id=job_1', headers=EXTERN).status_code == 401
    kop = dict(EXTERN, **{'X-Droplet-Token': _token()})
    assert app.get(route + '?id=job_1', headers=kop).status_code != 401


def test_de_job_ids_zijn_oplopend_en_dus_te_raden():
    """Waarom die poort nodig is, vastgelegd. Zou _job_new ooit een random id
    gaan maken, dan is deze test het signaal dat de reden is veranderd -- niet
    dat de poort weg mag.
    """
    bron = pathlib.Path(server.__file__).read_text(encoding='utf-8')
    i = bron.find('def _job_new(')
    assert i != -1
    blok = bron[i:i + 400]
    assert "_JOB_COUNTER[0] += 1" in blok and "f'job_{_JOB_COUNTER[0]}'" in blok, (
        'de job-id is veranderd; herlees waarom catalog_job/status gepoort is')


def test_elke_schrijfroute_van_de_store_finder_staat_in_de_lijst():
    """Vangnet tegen een NIEUWE open schrijfroute in deze familie.

    Dit is het gat dat zich twee keer opende: iemand voegt een
    /api/wtl_stores/<iets> POST toe en de poort wordt vergeten. De test leest
    server.py en eist dat elke wtl_stores-schrijfroute ofwel gepoort is, ofwel
    hierboven in GEPOORT_POST staat (en dus getest wordt).
    """
    bron = pathlib.Path(server.__file__).read_text(encoding='utf-8')
    regels = bron.splitlines()
    ongepoort = []
    for i, regel in enumerate(regels):
        m = re.match(r"@app\.route\('(/api/wtl_stores/[^']+)'(.*)", regel.strip())
        if not m or 'POST' not in m.group(2):
            continue
        decs, j = [], i + 1
        while j < len(regels) and regels[j].strip().startswith('@'):
            decs.append(regels[j].strip())
            j += 1
        if not any('require_' in d for d in decs):
            ongepoort.append(m.group(1))
    assert not ongepoort, (
        'nieuwe schrijfroute(s) in de store-finder zonder poort: '
        + ', '.join(ongepoort))


def test_health_meldt_of_de_poort_kan_werken(monkeypatch):
    """Het verschil tussen 503 en 401, van buiten te zien.

    Zonder geheim op de droplet geven alle gepoorte routes 503; met een
    verlopen sessie geven ze 401. Van buiten zijn die twee niet te
    onderscheiden, en de medewerker krijgt in beide gevallen "log opnieuw in" --
    terwijl het in het eerste geval een serverfout is die niemand ziet. Dit
    veld is een BOOLEAN; de waarde van het geheim staat er nooit in.
    """
    client = server.app.test_client()

    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', GEHEIM)
    body = client.get('/api/health', headers=EXTERN).get_json()
    assert body['droplet_gate'] is True
    assert GEHEIM not in json.dumps(body), 'het geheim zelf mag er nooit in'

    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', '')
    assert client.get('/api/health', headers=EXTERN).get_json()['droplet_gate'] is False
