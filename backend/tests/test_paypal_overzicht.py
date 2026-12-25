"""Het overzicht van de PayPal-koppeling (de TrackiPal-vervanger) in het portaal.

venek, 25 dec 2026: "een soort dashboard of spreadsheet ... waarbij ik overzicht heb
met wat er wel of niet goed verstuurd is". De koppeling draait als eigen dienst op
de droplet en schrijft na elke vaste run /opt/paypal-tracking/log/overzicht.json.
Deze route leest alleen dat bestand.

Wat hier wordt vastgelegd:
  1. Alleen met een sessietoken van het portaal (ook niet met X-Notify-Token).
  2. Geen overzicht, een onleesbaar of een vreemd overzicht is nooit "alles goed":
     available=false met een reden.
  3. Een oud overzicht (de koppeling liep een tijd niet) heet 'stale'.
  4. Alleen de velden die erin horen komen mee; een trackingnummer of betaalnummer
     nooit, ook niet als het bestand ze wel zou bevatten. Rijen die niet kloppen
     worden geteld ('weggelaten'), niet stil weggegooid.
"""
import base64
import datetime
import hashlib
import hmac
import json
import time

import pytest

import server

EXTERN = {'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https'}
GEHEIM = 'test-secret-for-the-paypal-overview'
ROUTE = '/api/paypal_tracking/summary'
NU = datetime.datetime(2026, 12, 25, 13, 30, tzinfo=datetime.timezone.utc)


@pytest.fixture
def app(monkeypatch, tmp_path):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', GEHEIM)
    monkeypatch.setattr(server, 'PAYPAL_OVERZICHT_PATH', str(tmp_path / 'overzicht.json'))
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    monkeypatch.setenv('NOTIFY_SECRET', 'cron-secret')
    server.app.config['TESTING'] = True
    return server.app.test_client()


def _token(ttl=600):
    def seg(b):
        return base64.urlsafe_b64encode(b).rstrip(b'=').decode()
    h = seg(json.dumps({'alg': 'HS256', 'typ': 'JWT'}, separators=(',', ':')).encode())
    p = seg(json.dumps({'exp': int(time.time()) + ttl, 'iss': 'test'}, separators=(',', ':')).encode())
    sig = seg(hmac.new(GEHEIM.encode(), f'{h}.{p}'.encode(), hashlib.sha256).digest())
    return f'{h}.{p}.{sig}'


def _schrijf(doc):
    with open(server.PAYPAL_OVERZICHT_PATH, 'w', encoding='utf-8') as f:
        f.write(doc if isinstance(doc, str) else json.dumps(doc))


def _doc(**over):
    doc = {
        'versie': 1, 'gemaakt': '2026-12-25T13:20:31Z', 'dagen': 60, 'uitkomst': 'bevinding',
        'winkels': {
            'de': {'bijgewerkt': '2026-12-25T13:20:31Z', 'storing': None,
                   'tellers': {'paypal': 4, 'nog_niet_verzonden': 1, 'geannuleerd': 0, 'terugbetaald': 0},
                   'rijen': [
                       {'order': '#2090', 'verzonden': None, 'vervoerder': None, 'status': 'shopify',
                        'tekst': 'verzonden zonder trackingnummer'},
                       {'order': '#2088', 'verzonden': '2026-11-20', 'vervoerder': 'YUNEXPRESS', 'status': 'in_paypal',
                        'tekst': 'staat in PayPal'},
                       {'order': '#2086', 'verzonden': '2026-11-19', 'vervoerder': 'DHL', 'status': 'niet_in_paypal',
                        'tekst': 'na het zetten niet in PayPal te zien'},
                   ]},
            'com': {'bijgewerkt': '2026-12-25T13:20:31Z', 'storing': None, 'tellers': {'paypal': 1},
                    'rijen': [{'order': '#1043', 'verzonden': '2026-12-01', 'vervoerder': 'YUNEXPRESS',
                               'status': 'geannuleerd', 'tekst': 'staat in PayPal op geannuleerd'}]},
        },
    }
    doc.update(over)
    return doc


_ECHT = server._paypal_overzicht        # één keer bewaard: zo mag een test ook twee keer lezen


def _lees(app, monkeypatch, nu=NU):
    monkeypatch.setattr(server, '_paypal_overzicht', lambda: _ECHT(nu))
    r = app.get(ROUTE, headers={**EXTERN, 'X-Droplet-Token': _token()})
    assert r.status_code == 200, r.status_code
    return r.get_json()


# ── 1. dicht voor wie niet mag ────────────────────────────────────────────
def test_zonder_token_geweigerd(app):
    _schrijf(_doc())
    assert app.get(ROUTE, headers=EXTERN).status_code == 401


def test_rommel_of_verlopen_token_geweigerd(app):
    _schrijf(_doc())
    for tok in ('niet.een.token', _token(ttl=-60)):
        assert app.get(ROUTE, headers={**EXTERN, 'X-Droplet-Token': tok}).status_code == 401


def test_notify_token_opent_hem_niet(app):
    _schrijf(_doc())
    r = app.get(ROUTE, headers={**EXTERN, 'X-Notify-Token': 'cron-secret'})
    assert r.status_code == 401


def test_zonder_secret_dicht(app, monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', '')
    _schrijf(_doc())
    assert app.get(ROUTE, headers=EXTERN).status_code == 503


# ── 2. geen, kapot of vreemd overzicht: nooit "alles goed" ────────────────
def test_geen_overzicht(app, monkeypatch):
    d = _lees(app, monkeypatch)
    assert d['available'] is False and 'nog geen overzicht' in d['reason']
    assert 'winkels' not in d


@pytest.mark.parametrize('inhoud, reden', [
    ('{kapot', 'onleesbaar'),
    (json.dumps([1, 2]), 'onbekende vorm'),
    (json.dumps({'versie': 2, 'gemaakt': '2026-12-25T13:20:31Z', 'winkels': {}}), 'onbekende vorm'),
    (json.dumps({'versie': 1, 'gemaakt': 'gisteren', 'winkels': {}}), 'geen leesbare tijd'),
    (json.dumps({'versie': 1, 'gemaakt': '2026-12-25T13:20:31', 'winkels': {}}), 'geen leesbare tijd'),
])
def test_kapot_of_vreemd(app, monkeypatch, inhoud, reden):
    _schrijf(inhoud)
    d = _lees(app, monkeypatch)
    assert d['available'] is False and reden in d['reason']


def test_te_groot_wordt_niet_gelezen(app, monkeypatch):
    monkeypatch.setattr(server, 'PAYPAL_OVERZICHT_MAX_BYTES', 50)
    _schrijf(_doc())
    d = _lees(app, monkeypatch)
    assert d['available'] is False and 'groter dan verwacht' in d['reason']


# ── 3. oud is oud ─────────────────────────────────────────────────────────
def test_vers_overzicht(app, monkeypatch):
    _schrijf(_doc())
    d = _lees(app, monkeypatch)
    assert d['available'] is True and d['stale'] is False and d['age_minutes'] == 9
    assert d['generated_at'] == '2026-12-25T13:20:31Z' and d['uitkomst'] == 'bevinding' and d['dagen'] == 60
    assert d['onvolledig'] == 0 and all(w['weggelaten'] == 0 for w in d['winkels'])
    assert d['toekomst'] is False and d['ontbreekt'] == [] and d['storingen'] == []
    assert [w['niet_in_run'] for w in d['winkels']] == [False, False]


def test_oud_overzicht(app, monkeypatch):
    _schrijf(_doc(gemaakt='2026-12-25T08:50:00Z'))
    d = _lees(app, monkeypatch)
    assert d['available'] is True and d['stale'] is True and d['age_minutes'] == 280


# ── 4. alleen wat erin hoort ──────────────────────────────────────────────
def test_rijen_en_tellingen(app, monkeypatch):
    _schrijf(_doc())
    d = _lees(app, monkeypatch)
    de, com = d['winkels']
    assert (de['code'], de['naam'], com['code'], com['naam']) == ('de', 'DE', 'com', '.com')
    assert [r['order'] for r in de['rijen']] == ['#2090', '#2088', '#2086']
    assert de['per_status'] == {'in_paypal': 1, 'niet_in_paypal': 1, 'anders': 0, 'geannuleerd': 0, 'shopify': 1}
    assert com['per_status']['geannuleerd'] == 1
    assert de['tellers'] == {'paypal': 4, 'nog_niet_verzonden': 1, 'geannuleerd': 0, 'terugbetaald': 0}
    assert de['weggelaten'] == 0 and de['storing'] is None


def test_nummers_komen_nooit_mee(app, monkeypatch):
    doc = _doc()
    rij = doc['winkels']['de']['rijen'][1]
    rij.update(tracking_number='YT2412345678901234', transaction_id='8AB12345CD678901E',
               tekst='staat in PayPal (YT2412345678901234, betaling 8AB12345CD678901E)')
    doc['winkels']['de']['rijen'].append({'order': 'YT2412345678901234', 'status': 'in_paypal'})   # geen bestelnummer
    doc['winkels']['de']['rijen'].append({'order': '#2001', 'status': 'verzonnen'})                # onbekende stand
    doc['winkels']['de']['rijen'].append('rommel')
    doc['winkels']['de']['storing'] = 'PayPal gaf geen antwoord bij 8AB12345CD678901E'
    doc['winkels']['de']['tellers']['klant'] = 3
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    tekst = json.dumps(d)
    assert 'YT2412345678901234' not in tekst and '8AB12345CD678901E' not in tekst
    de = d['winkels'][0]
    assert set(de['rijen'][1]) == {'order', 'verzonden', 'vervoerder', 'status', 'tekst'}
    assert de['weggelaten'] == 3                       # geteld, niet stil weg
    assert 'klant' not in de['tellers']
    assert de['storing'].startswith('PayPal gaf geen antwoord')


def test_vreemde_velden_in_een_rij_worden_leeg(app, monkeypatch):
    doc = _doc()
    doc['winkels']['de']['rijen'][1].update(verzonden='20 november', vervoerder='<script>')
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    r = d['winkels'][0]['rijen'][1]
    assert (r['verzonden'], r['vervoerder']) == (None, None)


def test_storing_bij_een_winkel_komt_mee(app, monkeypatch):
    doc = _doc(uitkomst='storing')
    doc['winkels']['com']['storing'] = 'Shopify gaf geen enkele bestelling in 60 dagen'
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    assert d['uitkomst'] == 'storing'
    assert d['winkels'][1]['storing'] == 'Shopify gaf geen enkele bestelling in 60 dagen'


def test_onbekende_winkel_komt_niet_mee(app, monkeypatch):
    doc = _doc()
    doc['winkels']['xx'] = {'rijen': [{'order': '#1', 'status': 'in_paypal'}]}
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    assert [w['code'] for w in d['winkels']] == ['de', 'com']
    assert d['onvolledig'] == 1                        # niet stil: de pagina is dan nooit groen


def test_vreemde_winkel_en_rijen_worden_geteld(app, monkeypatch):
    """Vierde controleronde 25 dec: een winkel die geen object is, of rijen die geen lijst zijn, telden niet mee; dan
    kon de kop 'Alles staat in PayPal' zeggen."""
    doc = _doc()
    doc['winkels']['nl'] = 'kapot'
    doc['winkels']['com']['rijen'] = 'kapot'
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    assert d['onvolledig'] == 1
    com = [w for w in d['winkels'] if w['code'] == 'com'][0]
    assert com['weggelaten'] == 1 and com['rijen'] == []


def test_vervoerder_met_een_nummer_komt_niet_mee(app, monkeypatch):
    """De vervoerder komt uit een vrij veld in Shopify: een nummer erin komt nooit op de pagina (vierde controleronde)."""
    doc = _doc()
    rijen = doc['winkels']['de']['rijen']
    rijen[0]['vervoerder'] = 'DHL 1234567890ABC'
    rijen[1]['vervoerder'] = 'Post 12345'
    rijen[2]['vervoerder'] = 'DHL 2-Mann'
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    tekst = json.dumps(d)
    assert '1234567890' not in tekst and '12345' not in tekst
    assert [r['vervoerder'] for r in d['winkels'][0]['rijen']] == [None, None, 'DHL 2-Mann']


# ── 5. vijfde controleronde 25 dec (alleen lezen): nooit groen als een winkel ontbreekt of oud is, een storing van het
#       herstel apart, geen fout 500 op een vreemde tijd of diepe JSON, en het wegpoetsen van nummers is lineair ───────
def test_ontbrekende_winkel_wordt_genoemd(app, monkeypatch):
    doc = _doc()
    del doc['winkels']['com']
    _schrijf(doc)
    assert _lees(app, monkeypatch)['ontbreekt'] == ['.com']
    _schrijf(_doc(winkels={}))
    d = _lees(app, monkeypatch)
    assert d['available'] is True and d['winkels'] == [] and d['ontbreekt'] == ['DE', '.com']


def test_winkel_niet_in_de_laatste_run(app, monkeypatch):
    """Een winkel zonder storing die de laatste run niet bijwerkte (bijvoorbeeld een run met alleen --store de): wat je
    daar ziet is niet van nu. Met een storing zegt de storing het al."""
    doc = _doc()
    doc['winkels']['com']['bijgewerkt'] = '2026-12-25T11:20:31Z'
    _schrijf(doc)
    assert [w['niet_in_run'] for w in _lees(app, monkeypatch)['winkels']] == [False, True]
    doc['winkels']['com']['bijgewerkt'] = None
    _schrijf(doc)
    assert [w['niet_in_run'] for w in _lees(app, monkeypatch)['winkels']] == [False, True]
    # zevende ronde: een winkeltijd anderhalf uur ná het bestand is niet na te gaan; binnen de marge wel goed
    doc['winkels']['com']['bijgewerkt'] = '2026-12-25T14:50:31Z'
    _schrijf(doc)
    assert [w['niet_in_run'] for w in _lees(app, monkeypatch)['winkels']] == [False, True]
    doc['winkels']['com']['bijgewerkt'] = '2026-12-25T13:22:31Z'
    _schrijf(doc)
    assert [w['niet_in_run'] for w in _lees(app, monkeypatch)['winkels']] == [False, False]
    doc['winkels']['com'].update(bijgewerkt='2026-12-25T11:20:31Z', storing='deze run niet gelezen')
    _schrijf(doc)
    assert [w['niet_in_run'] for w in _lees(app, monkeypatch)['winkels']] == [False, False]
    # zesde ronde: een winkel die de vaste run niet leest (NL uit een losse run) blijft niet elke run oranje
    doc['winkels']['com'].update(storing=None, bijgewerkt='2026-12-25T13:20:31Z')
    doc['winkels']['nl'] = {'bijgewerkt': '2026-12-20T09:00:00Z', 'storing': None, 'tellers': {}, 'rijen': []}
    _schrijf(doc)
    assert [(w['code'], w['niet_in_run']) for w in _lees(app, monkeypatch)['winkels']] == [
        ('de', False), ('com', False), ('nl', False)]


def test_storingen_alleen_bekende_namen(app, monkeypatch):
    """Een bevinding gaat in 'uitkomst' voor: de koppeling noemt wat de run niet kon nakijken (het herstel) apart, alleen
    de naam. Iets anders dan een bekende naam komt nooit mee; een vreemde vorm telt als onvolledig."""
    _schrijf(_doc(storingen=['herstel', 'kapot', {'x': 1}, '*', 'de', 'YT2412345678901234']))
    d = _lees(app, monkeypatch)
    assert d['storingen'] == ['de', 'herstel', '*'] and d['onvolledig'] == 0
    _schrijf(_doc(storingen='herstel'))
    d = _lees(app, monkeypatch)
    assert d['storingen'] == [] and d['onvolledig'] == 1


def test_tijd_uit_de_toekomst_is_nooit_vers(app, monkeypatch):
    _schrijf(_doc(gemaakt='2026-12-25T15:00:00Z'))           # anderhalf uur na NU: een klok klopt niet
    d = _lees(app, monkeypatch)
    assert d['available'] is True and d['toekomst'] is True and d['stale'] is True and d['age_minutes'] == 0
    _schrijf(_doc(gemaakt='2026-12-25T13:35:00Z'))           # 5 minuten: gewone klokverschillen
    d = _lees(app, monkeypatch)
    assert d['toekomst'] is False and d['stale'] is False


@pytest.mark.parametrize('inhoud, reden', [
    (json.dumps({'versie': 1, 'gemaakt': '9999-12-31T23:00:00-05:00', 'winkels': {}}), 'geen leesbare tijd'),
    ('[' * 100000, 'onleesbaar'),
], ids=['jaar-9999-met-zone', 'diep-genest'])
def test_vreemde_tijd_of_diepe_json_is_geen_fout(app, monkeypatch, inhoud, reden):
    _schrijf(inhoud)
    d = _lees(app, monkeypatch)
    assert d['available'] is False and reden in d['reason']


def test_vreemde_tijd_bij_een_winkel_is_geen_fout(app, monkeypatch):
    doc = _doc()
    doc['winkels']['de']['bijgewerkt'] = '9999-12-31T23:00:00-05:00'
    doc['winkels']['com']['bijgewerkt'] = '2026-12-25T14:20:31+01:00'
    _schrijf(doc)
    de, com = _lees(app, monkeypatch)['winkels']
    assert (de['bijgewerkt'], de['niet_in_run']) == (None, True)
    assert (com['bijgewerkt'], com['niet_in_run']) == ('2026-12-25T13:20:31Z', False)      # altijd in UTC


def test_nummers_wegpoetsen_per_reeks_en_snel():
    """Zelfde uitkomst als de oude regex (een reeks van 10 of meer letters en cijfers met een cijfer erin) bij gewone
    (ASCII-)letters en cijfers, maar lineair: een lange reeks zonder cijfer duurde met de oude regex minuten."""
    gevallen = {
        'abc 123456789 x': 'abc 123456789 x',
        '1234567890': '…',
        'ABCDEFGHIJ': 'ABCDEFGHIJ',
        'ab-1234567890ABC-cd': 'ab-…-cd',
        'staat in PayPal (YT2412345678901234, betaling 8AB12345CD678901E)': 'staat in PayPal (…, betaling …)',
        'Ärger 1234567890': 'Ärger …',
    }
    for invoer, uit in gevallen.items():
        assert server._pp_tekst(invoer) == uit, invoer
    begin = time.monotonic()
    assert server._pp_tekst('a' * 200000) == 'a' * 300
    assert time.monotonic() - begin < 5


def test_vervoerder_met_accent_mag(app, monkeypatch):
    doc = _doc()
    rijen = doc['winkels']['de']['rijen']
    rijen[0]['vervoerder'] = 'Österreichische Post'
    rijen[1]['vervoerder'] = 'Zustellung durch Händler'
    rijen[2]['vervoerder'] = 'DHL 1234'
    _schrijf(doc)
    d = _lees(app, monkeypatch)
    assert [r['vervoerder'] for r in d['winkels'][0]['rijen']] == ['Österreichische Post', 'Zustellung durch Händler', None]
    assert server._pp_vervoerder('Post<x>') is None and server._pp_vervoerder('x' * 41) is None
    # zesde ronde: een lang woord van alleen hoofdletters heeft de vorm van een nummer; PayPal's codes blijven
    for v, uit in (('XKQPWZMTRYBNLFGHDSJAKEQWR', None), ('Post ABCDEFGHIJKLMN', None), ('ABCDEFGHIJKLM', 'ABCDEFGHIJKLM'),
                   ('POSTNL_INTERNATIONAL', 'POSTNL_INTERNATIONAL'), ('FOUR_PX_EXPRESS', 'FOUR_PX_EXPRESS'),
                   ('Paketdienstleister', 'Paketdienstleister')):
        assert server._pp_vervoerder(v) == uit, v
