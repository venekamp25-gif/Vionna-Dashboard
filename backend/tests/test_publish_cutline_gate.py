# -*- coding: utf-8 -*-
"""De publiceerweg kan geen verzonnen kleurstaaltje meer wegschrijven.

`theme.cutline` is het KLEUR-staaltje dat een klant aanklikt. Tot nu schreef elk
publiceerpad weg wat het kreeg aangereikt:

* `publish()` haalt de kleuren uit `data.get('colors')`, dus rechtstreeks uit de
  request-body;
* `publish_create_variant()` idem uit `data.get('color')`;
* en de oude UI op `/` vult die body door de kleur te RADEN uit het laatste woord
  van de url van de CONCURRENT (`backend/index.html`, `handle.split('-')`), met
  een filter van twaalf Engelse kledingwoorden als enige controle. Daarom geeft
  `aline-handtasche` daar "Handtasche".

Dat is het mechanisme achter de schade van 22 juni 2026 -- productnamen ("Aline")
en producttype-woorden ("Handtasche") op kleurstaaltjes. De verharding die daarna
kwam zit in `_derive_color_from_handle`, en geen van deze paden roept die aan. De
poort zit daarom op de SCHRIJFACTIE (`_guard_cutline`), waar geen aanroeper
eromheen kan.

Wat de poort NIET doet: weigeren op 'no_colour'. In die groep zitten echte
kleuren die `_COLOR_WORDS` nog niet kent, en een geldige publicatie blokkeren is
schade van zichzelf.
"""
import io
import json
import os

import pytest

import server
from test_cutline_scan import _dashboard_labels   # noqa: F401  (geen tweede parser)


# ── het predikaat van de poort ──────────────────────────────────────────────

# De drie vormen die de poort WEL weigert, met het woord dat in de melding hoort.
GEWEIGERD = [
    ('Handtasche', 'product-type word'),
    ('Rose Sac', 'product-type word'),
    ('Marine Taske', 'product-type word'),
    # sinds 9 dec geweigerd op een BEKEND producttype-woord, niet op 'dat
    # laatste woord ken ik niet' -- zie _CUTLINE_REFUSE in server.py
    ('Navy Tote', 'product-type word'),
    ('Rose Clutch', 'product-type word'),
    ('Rose Cuir', 'product-type word'),
    ('Aline', 'product-name pool'),
    ('Margaux', 'product-name pool'),
]

# Alles hieronder MOET door de poort komen.
DOORGELATEN = [
    # 9 dec: deze acht werden door de poort GEWEIGERD. Gewone tweewoordige
    # kleurnamen, geweigerd omdat het laatste woord in geen lijst stond.
    'Bleu ciel', 'Rouge brique', 'Gris perle', 'Vert bouteille',
    'Bleu canard', 'Bleu nuit', 'Vert sapin', 'Gris souris',
    'Navy', 'Sort', 'Noir', 'Musta',          # gewone kleuren
    'Bleu clair', 'Gris clair', 'Rose vif',   # Frans: modifier ACHTER de kleur
    'Or', 'Vin',                              # te gewoon voor _COLOR_WORDS, wel een label
    'Rust', 'Sauge', 'Tan', 'Blush',          # echte kleuren die de lijst (nog) niet kent
    'Petrol Blomstret', 'Floral Pétrole',     # patroon per variant: door mensen goedgekeurd
    'Leopard', 'Multicolor',
    'Bordeaux', 'Marineblå', 'Viininpunainen',
]


@pytest.mark.parametrize('waarde,reden', GEWEIGERD)
def test_the_gate_refuses_a_swatch_that_is_not_a_colour(waarde, reden):
    melding = server._guard_cutline(waarde)
    assert melding, f'{waarde!r} ging erdoor'
    assert reden in melding, melding
    assert waarde in melding, 'de melding moet de waarde noemen die geweigerd is'
    assert 'photos' in melding, 'de melding moet zeggen wat de operator moet doen'


@pytest.mark.parametrize('kleur', ['Bleu', 'Vert', 'Rouge', 'Gris', 'Jaune',
                                   'Rose', 'Noir', 'Blanc', 'Sort', 'Musta'])
@pytest.mark.parametrize('staart', ['ciel', 'brique', 'perle', 'souris',
                                    'bouteille', 'onbekendwoord', 'xyzzy'])
def test_a_colour_plus_an_unknown_word_is_never_refused(kleur, staart):
    """De regel van 9 dec, als eigenschap in plaats van een lijst voorbeelden.

    Een mutatieronde liet zien dat een lijst voorbeelden stil kan krimpen zonder
    dat iets klaagt -- dan bewijst hij niets meer. Dit zegt het algemeen: staat
    er een kleur in het label, dan mag een woord dat wij NIET kennen de
    publicatie niet blokkeren. Wel een woord dat wij wel kennen als
    producttype -- dat is de test eronder.

    Zo werden "Bleu ciel", "Rouge brique" en "Gris perle" geweigerd: niet omdat
    er bewijs van schade was, maar omdat de poort het laatste woord niet kende.
    """
    assert server._guard_cutline('%s %s' % (kleur, staart)) is None, (
        f'{kleur} {staart}: de poort weigert op een woord dat hij niet kent')


@pytest.mark.parametrize('kleur', ['Navy', 'Rose', 'Noir', 'Marine'])
@pytest.mark.parametrize('typewoord', ['Tote', 'Clutch', 'Cuir', 'Sac',
                                       'Taske', 'Kjole', 'Handtasche'])
def test_a_colour_plus_a_known_product_word_is_always_refused(kleur, typewoord):
    """De andere kant van dezelfde regel: hier is er wel bewijs."""
    bad = server._guard_cutline('%s %s' % (kleur, typewoord))
    assert bad and 'product-type word' in bad, (
        f'{kleur} {typewoord}: dit hoort geweigerd te worden op een bekend '
        f'producttype-woord')


@pytest.mark.parametrize('waarde', DOORGELATEN)
def test_the_gate_lets_a_real_colour_through(waarde):
    assert server._guard_cutline(waarde) is None, (
        f'{waarde!r} werd geweigerd, maar dit is een geldig staaltje')


def test_the_gate_never_refuses_a_label_the_dashboard_itself_writes():
    """Het sterkste net: de poort mag nooit een eigen label blokkeren.

    `COLOR_TRANSLATIONS` in `frontend/lib/colors.ts` is de tabel waaruit het
    dashboard zijn cutlines schrijft. Blokkeert de poort daarvan één, dan kan
    venek een geldige kleur niet meer publiceren -- en dat is erger dan de schade
    die we voorkomen. Zelfde net als in de leesronde, nu op de poort.
    """
    fout = [(lab, server._guard_cutline(lab)) for lab in _dashboard_labels()
            if server._guard_cutline(lab)]
    assert not fout, f'de poort blokkeert deze eigen labels: {fout}'


def test_an_unknown_colour_is_a_question_not_a_refusal():
    """'no_colour' is expliciet GEEN weigergrond.

    Een storing of een onbekend woord mag nooit als oordeel landen. Sinds 9 dec
    kent _COLOR_WORDS elk label dat colors.ts schrijft, maar het is daarmee geen
    complete kleurwoordenlijst: dit zijn drie gewone kleurnamen die er niet in
    staan. Het predikaat noemt ze 'no_colour' -- en de poort laat ze door.
    """
    for waarde in ('Indigo', 'Lavender', 'Oxblood'):
        assert server._cutline_suspect(waarde) == 'no_colour', waarde
        assert server._guard_cutline(waarde) is None, waarde


def test_an_empty_swatch_is_not_this_guards_business():
    """De lege waarde heeft al een eigen poort in _publish_one_variant.

    Twee poorten die hetzelfde weigeren geven twee verschillende meldingen voor
    hetzelfde probleem; deze laat de lege waarde dus met opzet door.
    """
    for leeg in ('', '   ', None):
        assert server._guard_cutline(leeg) is None


# ── de schrijfactie zelf ────────────────────────────────────────────────────

class _GeenNetwerk:
    """Elke aanraking van de requests-module is hier een testfout."""

    def __getattr__(self, naam):
        raise AssertionError(f'de poort mag niets versturen (probeerde req.{naam})')


def _variant_kwargs(**extra):
    kw = dict(
        store='dk', product_name='Aline', color='Navy', sizes=['S', 'M'],
        description_html='<p>x</p>', meta_description='m', m_title_specs='s',
        price='299.00', compare_at_price=None, product_type='Dress',
        collection_id=None, actual_handle='aline-siblings',
        hdrs={'X-Shopify-Access-Token': 'test'}, base='https://x.myshopify.com/admin/api/2024-10/',
    )
    kw.update(extra)
    return kw


@pytest.mark.parametrize('waarde,_reden', GEWEIGERD)
def test_nothing_is_created_when_the_swatch_is_refused(monkeypatch, waarde, _reden):
    """De weigering komt VOOR de eerste aanroep naar Shopify.

    Halverwege stoppen laat een product zonder metafields achter -- precies hoe de
    -1 duplicaten ontstonden. Dus: geen enkele netwerkaanraking.
    """
    monkeypatch.setattr(server, 'req', _GeenNetwerk())
    monkeypatch.setattr(server, '_shopify_call',
                        lambda *a, **k: pytest.fail('er werd toch gepubliceerd'))
    monkeypatch.setattr(server, '_find_product_by_handle',
                        lambda *a, **k: pytest.fail('er werd toch een handle gecontroleerd'))

    res = server._publish_one_variant(**_variant_kwargs(color=waarde))

    assert res.get('error'), res
    assert 'Nothing was created' in res['error'], res['error']
    assert res['images_attached'] is None


def test_a_good_colour_is_not_stopped_by_this_guard(monkeypatch):
    """Een poort die alles weigert is geen poort, die is stuk.

    Met een geldige kleur hoort de functie door te lopen tot de handle-controle --
    de eerstvolgende stap. Die laten we hier falen, zodat we zien dat de poort
    niet degene was die tegenhield.
    """
    monkeypatch.setattr(server, 'req', _GeenNetwerk())

    def _tot_hier(*a, **k):
        raise server.HandleCheckFailed('tot hier gekomen')

    monkeypatch.setattr(server, '_find_product_by_handle', _tot_hier)
    res = server._publish_one_variant(**_variant_kwargs(color='Bleu clair'))

    assert 'tot hier gekomen' in (res.get('error') or ''), res


# ── de route ────────────────────────────────────────────────────────────────

def _door_de_poort(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', 'test-secret-for-the-gate')
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    monkeypatch.setattr(server, 'tokens', {'dk': {'shop': 'dk.myshopify.com', 'token': 't'}})
    monkeypatch.setattr(server, 'req', _GeenNetwerk())
    return {'X-Droplet-Token': server._mint_droplet_token()}


def test_the_publish_route_refuses_before_it_publishes_anything(monkeypatch):
    hdrs = _door_de_poort(monkeypatch)
    monkeypatch.setattr(server, '_shopify_call',
                        lambda *a, **k: pytest.fail('er werd toch gepubliceerd'))

    client = server.app.test_client()
    r = client.post('/api/publish', headers=hdrs, json={
        'store': 'dk', 'price': '299.00', 'product_name': 'Aline',
        'colors': ['Navy', 'Handtasche'], 'sizes': ['S', 'M'],
    })

    assert r.status_code == 400, r.get_data(as_text=True)[:300]
    melding = (r.get_json() or {}).get('error', '')
    assert 'Handtasche' in melding and 'Nothing was published' in melding, melding


def test_the_publish_route_still_works_with_a_real_colour(monkeypatch):
    """Dezelfde route met een geldige kleur mag niet op de poort stuklopen.

    Verder komt hij in de testomgeving niet (geen Shopify), dus we toetsen alleen
    dat het antwoord NIET de melding van de poort is.
    """
    hdrs = _door_de_poort(monkeypatch)
    monkeypatch.setattr(server, '_shopify_call', lambda *a, **k: None)

    client = server.app.test_client()
    r = client.post('/api/publish', headers=hdrs, json={
        'store': 'dk', 'price': '299.00', 'product_name': 'Aline',
        'colors': ['Marineblå'], 'sizes': ['S', 'M'],
    })

    body = r.get_data(as_text=True)
    assert 'does not read as a colour' not in body
    assert 'Nothing was published' not in body


def test_the_route_stays_behind_the_droplet_gate(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    client = server.app.test_client()
    r = client.post('/api/publish', json={'store': 'dk', 'colors': ['Handtasche']})
    assert r.status_code == 503


# ── bestaande schade valt op zonder dat iemand de leesronde start ───────────

class _Antwoord:
    def __init__(self, payload):
        self.status_code = 200
        self._p = payload
        self.text = json.dumps(payload)

    def json(self):
        return self._p


class _AlleenGraphQL:
    """req waarvan alleen .post bestaat -- /api/verify_products gebruikt req.post
    rechtstreeks, niet _shopify_call. Elke andere aanraking is een testfout."""

    def __init__(self, cutline):
        self._cut = cutline

    def post(self, *_a, **_k):
        return _Antwoord({'data': {'nodes': [{
            'id': 'gid://shopify/Product/1', 'title': 'Aline',
            'status': 'ACTIVE', 'descriptionHtml': '<p>x</p>',
            'images': {'nodes': [{'id': 'i1'}]},
            'variantsCount': {'count': 2},
            'resourcePublicationsCount': {'count': 1},
            'cutline': {'value': self._cut},
            'siblings': {'value': 'aline-siblings'},
        }]}})

    def __getattr__(self, naam):
        raise AssertionError(f'deze route hoort alleen req.post te doen (probeerde req.{naam})')


@pytest.mark.parametrize('cutline,verwacht', [
    ('Handtasche', True),
    ('Navy Tote', True),
    ('Aline', True),
    ('Marineblå', False),
    ('Sauge', False),          # onbekend woord: geen melding, dat is een vraag
    ('Petrol Blomstret', False),
])
def test_the_product_audit_flags_a_swatch_that_is_not_a_colour(monkeypatch, cutline, verwacht):
    """Bestaande schade valt op zonder dat iemand de leesronde start.

    `/api/verify_products` voedt het catalogus-auditpaneel en waarschuwde al bij
    een ONTBREKENDE cutline. Een cutline die geen kleur is hoort daar net zo goed
    bij: dan ziet venek het per product in de UI, in plaats van alleen wanneer
    hij de leesronde aanzet.
    """
    monkeypatch.setattr(server, 'tokens', {'dk': {'shop': 'dk.myshopify.com', 'token': 't'}})
    monkeypatch.setattr(server, 'req', _AlleenGraphQL(cutline))

    client = server.app.test_client()
    r = client.post('/api/verify_products',
                    json={'store': 'dk', 'product_ids': [1]})

    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    body = r.get_data(as_text=True)
    assert 'Aline' in body, 'het product kwam niet eens terug: ' + body[:200]
    gemeld = 'does not read as a colour' in body
    assert gemeld is verwacht, body[:400]
    if gemeld:
        issues = (r.get_json()['products'][0] or {}).get('issues') or []
        regel = next(i for i in issues if 'does not read as a colour' in i['msg'])
        assert regel['level'] == 'warn', 'een melding mag nooit een fail zijn'
        assert cutline in regel['msg'], regel

# ── de oude UI ──────────────────────────────────────────────────────────────

def test_the_old_ui_still_marks_a_guessed_colour_as_a_guess():
    """Wat deze test WEL en NIET bewijst.

    `backend/index.html` is de oude losse pagina: geen buildstap, geen
    JS-testrunner, en tot nu nooit getoetst. Deze test leest dus de BRONTEKST, en
    dat is een zwakkere soort test -- hij kan omvallen door een opmaakwijziging
    die niets kapotmaakt. Hij staat er omdat de mutatieronde aantoonde dat de
    markering anders stil kan verdwijnen: `colorsAreAGuess = true` weghalen liet
    de hele suite groen.

    Daarom pint hij een RELATIE en geen regel: de vlag moet gezet worden in de
    tak die de kleur uit de url raadt, EN gebruikt worden in de chip die de
    operator ziet. Verdwijnt een van de twee, dan valt deze test. Hoe de rest van
    die regels eruitziet, maakt hem niet uit.

    Wat de echte bescherming is, staat hierboven: `_guard_cutline` op de
    schrijfactie. Die is wel echt getoetst, inclusief mutatieronde.
    """
    pad = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                       'index.html')
    html = io.open(pad, encoding='utf-8').read()

    # de tak die raadt bestaat nog, en zet de vlag
    raad = html.split("const handle = product.handle || '';", 1)
    assert len(raad) == 2, 'de kleurgok uit de handle is verdwenen -- is dit nog dezelfde pagina?'
    na_de_gok = raad[1][:600]
    assert 'colorsAreAGuess = true' in na_de_gok, (
        'de tak die de kleur uit de url raadt markeert hem niet meer als gok')

    # en de chip die de operator ziet gebruikt die vlag
    chip = html.split("colorChips').innerHTML", 1)
    assert len(chip) == 2, 'de kleurchips worden niet meer zo gerenderd'
    assert 'colorsAreAGuess' in chip[1][:900], (
        'de chip zegt niet meer dat de waarde geraden is')

    # een echte kleur-optie is nooit een gok
    assert 'let colorsAreAGuess = false' in html, (
        'de vlag hoort op false te beginnen, anders is elke kleur een gok')
