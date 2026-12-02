# -*- coding: utf-8 -*-
"""Home Decor: "check these specs" is a question, never a wall.

venek, 2026-12-02: "laat me publiceren ook als er specs gechecked moeten worden,
want als ik dat gedaan heb en het dashboard zegt check dit, dan kan ik niet
alsnog publiceren". The server answered with a 409; the dashboard's API helper
throws on every error code, so "publish anyway" could never appear.

Also: generate and publish use ONE judge (_light_claim_check), so a text that was
fine when it was written is not suddenly wrong when it is published."""
import json

import pytest

import server


@pytest.fixture(autouse=True)
def _no_other_lamps(monkeypatch):
    """Publishing compares the name with every lamp in the store (v1.332)."""
    monkeypatch.setattr(server, '_light_products_all', lambda store, fields='': [])


class _R:
    def __init__(self, status=200, body=None):
        self.status_code = status
        self._body = body or {}
        self.text = json.dumps(self._body)

    def json(self):
        return self._body


SOURCE = ('Meet Aoraglow. A soft lamp for your bedside. Tap the base to dim it in three steps. '
          'Rechargeable by USB-C, eight hours of light per charge.')
BRIEF = {'family': 'table', 'type': {'nl': 'oplaadbare tafellamp', 'de': 'Akku-Tischlampe', 'com': 'cordless table lamp'},
         'what': 'Een oplaadbare lamp voor naast je bed.', 'power': 'rechargeable', 'placement': 'nachtkastje',
         'features': ['oplaadbaar via USB-C']}


@pytest.fixture()
def pub(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', '')
    monkeypatch.setattr(server, 'LIGHT_TOKENS', {'nl': {'shop': 'nl-x.myshopify.com', 'token': 't1'}})
    monkeypatch.setattr(server, '_find_product_by_handle', lambda store, handle, hdrs: None)
    monkeypatch.setattr(server, '_publish_to_all_channels', lambda store, pid, hdrs: (['Online Store'], []))
    seen = {'products': [], 'history': []}
    monkeypatch.setattr(server, '_append_history', lambda entry, portal=None: seen['history'].append(entry))

    def post(url, headers=None, json=None, timeout=None):
        if url.endswith('/products.json'):
            seen['products'].append(json['product'])
            return _R(201, {'product': {'id': 900, 'variants': [{'id': 1, 'option1': 'Default Title'}]}})
        return _R(201, {})
    monkeypatch.setattr(server.req, 'post', post)
    monkeypatch.setattr(server.req, 'put', lambda *a, **k: _R(200, {}))

    def run(text, path='/api/lighting/publish', **extra):
        body = {'stores': ['nl'], 'product_name': 'AMBIENTIFY Lumo', 'product_type': '', 'price': '39',
                'source_text': SOURCE, 'product_title': 'Aoraglow', 'brief': BRIEF,
                'content': {'nl': {'description': text, 'meta_description': '', 'm_title_specs': 'Tafellamp'}}}
        body.update(extra)
        with server.app.test_client() as c:
            r = c.post(path, json=body)
        return r
    run.seen = seen
    return run


BAD = 'De AMBIENTIFY Lumo geeft 30 W warm licht en is spatwaterdicht volgens IP44.'


def test_the_question_is_an_answer_not_an_error(pub):
    r = pub(BAD)
    body = r.get_json()
    # Any other status code is thrown away by the dashboard's call() helper.
    assert r.status_code == 200
    assert body['success'] is False and body['needs_claim_ack'] is True
    assert body['claim_report']['nl']['unverified'] == ['ip44', 'w30']
    assert '30 W' in body['claim_report']['nl']['where']['w30']
    assert 'IP44' in body['claim_report']['nl']['where']['ip44']
    assert not pub.seen['products'], 'nothing may be created before the operator answered'


def test_after_the_check_it_publishes_and_the_decision_is_kept(pub):
    body = pub(BAD, ack_claims=True).get_json()
    assert body['success'] is True and not body['results']['nl'].get('error')
    assert len(pub.seen['products']) == 1
    assert pub.seen['history'][0]['claims_acknowledged'] is True


def test_a_clean_text_publishes_at_once(pub):
    body = pub('De AMBIENTIFY Lumo is een zachte lamp voor naast je bed.').get_json()
    assert body['success'] is True and not body.get('needs_claim_ack')
    assert pub.seen['history'][0]['claims_acknowledged'] is False


def test_only_the_stores_you_publish_to_are_checked(pub):
    content = {'nl': {'description': 'Een zachte lamp.'}, 'de': {'description': 'Die Lampe hat 30 W.'}}
    assert pub('', content=content).get_json()['success'] is True


# ── no false alarms: what the source says in its own words counts ────────────

def test_what_the_source_shows_is_not_an_unverified_claim(pub):
    """My own test run on 2026-12-02: 'dimbaar' and 'draadloos' were flagged while
    the source says "dim it in three steps" and "rechargeable"."""
    txt = 'De AMBIENTIFY Lumo is dimbaar, oplaadbaar en draadloos: zet hem neer waar jij wilt.'
    assert pub(txt).get_json()['success'] is True


@pytest.mark.parametrize('src', [
    'Tap the base to dim it in three steps.', 'Dim the light to your mood.', 'Touch dimming built in.',
    'Three brightness levels.', 'Adjustable brightness from 10 to 100%.', 'Slide to dim.',
    'Drie helderheidsstanden.', 'Met instelbare helderheid.', 'Je kunt hem dimmen.', 'De helderheid is traploos regelbaar.',
    'Drei Helligkeitsstufen.', 'Die Helligkeit ist stufenlos regelbar.', 'Lässt sich dimmen.',
])
def test_the_source_says_dimmable_in_other_words(src):
    assert 'dimbaar' in server._light_spec_claims(src)
    assert server._light_unverified_claims('Deze lamp is dimbaar.', src) == []


@pytest.mark.parametrize('src', [
    'Perfect for a dim room.', 'Even in dim light it looks good.', 'The dim corner of your hall.',
    'A brighter home, a dimmer, softer glow.', 'Sie steht im dunklen Zimmer.', 'Een donkere kamer wordt warm.',
])
def test_a_dim_room_is_not_a_dimmable_lamp(src):
    assert 'dimbaar' not in server._light_spec_claims(src)


def test_a_source_that_denies_it_is_still_a_contradiction(pub):
    body = pub('De lamp is dimbaar.', source_text='Not dimmable. Rechargeable.', brief={}).get_json()
    assert body['needs_claim_ack'] and body['claim_report']['nl']['conflicting'] == ['dimbaar']


def test_the_type_we_must_use_is_never_a_claim_to_check(pub):
    """The copy is ORDERED to say 'stekkerlamp'; publish did not know the type."""
    txt = 'De PLUGIFY Aora is een stekkerlamp voor in je hal.'
    src = 'A warm wall sconce for the hallway.'
    assert pub(txt, source_text=src, brief={}, product_type='Stekkerlamp').get_json()['success'] is True
    # ... and without that type it is a claim the source never made.
    assert pub(txt, source_text=src, brief={}, product_type='').get_json()['needs_claim_ack'] is True


def test_no_outlet_needed_is_fine_for_a_rechargeable_lamp_only(pub):
    txt = 'Geen stopcontact nodig, gewoon neerzetten.'
    src = 'Rechargeable lamp. Charge it at any outlet in two hours.'
    assert pub(txt, source_text=src, brief=BRIEF).get_json()['success'] is True
    body = pub(txt, source_text='Plug it in any outlet.', brief={'power': 'socket'}, product_type='Stekkerlamp').get_json()
    assert body['claim_report']['nl']['conflicting'] == ['not:stopcontact']


def test_a_model_guess_about_power_does_not_verify_a_claim(pub):
    """The brief says rechargeable, the source says nothing about power at all."""
    txt = 'Deze lamp is oplaadbaar.'
    body = pub(txt, source_text='A soft lamp for your bedside.',
               brief={'power': 'rechargeable', 'what': 'Een lamp.', 'features': [], 'type': {}}).get_json()
    assert body['needs_claim_ack'] and 'oplaadbaar' in body['claim_report']['nl']['unverified']


# ── the live check while the operator edits ──────────────────────────────────

def test_live_check_gives_the_same_report_as_publish(pub):
    live = pub(BAD, path='/api/lighting/claim_check').get_json()['report']
    assert live == pub(BAD).get_json()['claim_report']
    assert pub('Een zachte lamp.', path='/api/lighting/claim_check').get_json()['report'] == {}


def test_live_check_survives_odd_input(pub):
    for extra in ({'content': None}, {'content': []}, {'content': {'nl': None}}, {'brief': 'x'},
                  {'source_text': None}, {'content': {'nl': {'description': 5}}}):
        assert pub(BAD, path='/api/lighting/claim_check', **extra).status_code == 200


def test_live_check_is_behind_the_login(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', 'secret')
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    with server.app.test_client() as c:
        assert c.post('/api/lighting/claim_check', json={}).status_code == 401


def test_generate_and_publish_agree(pub, monkeypatch):
    """One text, two moments, one verdict."""
    import anthropic

    class Msg:
        def __init__(self, txt):
            self.content = [type('B', (), {'text': txt})()]

    class Fake:
        def __init__(self, **k):
            self.messages = self

        def create(self, **k):
            return Msg(json.dumps({'description': BAD + ' Dimbaar, oplaadbaar en draadloos.',
                                   'meta_description': 'Tafellamp', 'm_title_specs': 'Tafellamp'}))
    monkeypatch.setattr(anthropic, 'Anthropic', Fake)
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    with server.app.test_client() as c:
        g = c.post('/api/lighting/generate', json={
            'store': 'nl', 'product_name': 'AMBIENTIFY Lumo', 'product_title': 'Aoraglow', 'product_type': '',
            'source_text': SOURCE, 'brief': BRIEF, 'keywords': [], 'skip_language_pass': True}).get_json()
    assert g['unverified_claims'] == ['ip44', 'w30'] and set(g['claim_where']) == {'ip44', 'w30'}
    p = pub('', content={'nl': {k: g[k] for k in ('description', 'meta_description', 'm_title_specs')}}).get_json()
    assert p['claim_report']['nl']['unverified'] == g['unverified_claims']
