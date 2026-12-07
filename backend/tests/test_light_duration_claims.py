# -*- coding: utf-8 -*-
"""Home Decor: a run time or charge time that the source never gave is a claim to check.

2026-12-07: the AMBIENTIFY Sora page (NL, DE and .com in English, French and
Swedish) said the battery lasts 'tot 3 maanden bij gemiddeld gebruik (6-8 uur/dag)'.
No source said it, and the claim check knew no durations, so an invented run time
passed generate, the live check and publish. Durations are now claims like watt and
lumen: 'dur:3mo', 'dur:8h'. A range gives both ends; minutes and years are no claims."""
import json

import pytest

import server

SORA_NL = ('De lithium batterij is volledig opgeladen in 3 uur, en kan tot 3 maanden meegaan '
           'bij gemiddeld gebruik (6-8uur/dag).')
SORA_SOURCE = 'Wireless LED light bar with a motion sensor. Sticks on with tape, charges by USB-C.'


# ── what counts as a duration ────────────────────────────────────────────────

@pytest.mark.parametrize('text, want', [
    ('kan tot 3 maanden meegaan', {'dur:3mo'}),
    ('hält bis zu 3 Monate', {'dur:3mo'}),
    ('can last up to 3 months', {'dur:3mo'}),
    ("offre jusqu'à 3 mois d'autonomie", {'dur:3mo'}),
    ('räcker i upp till 3 månader', {'dur:3mo'}),
    ('fully charged in 3 hours', {'dur:3h'}),
    ('in 3 Stunden vollständig aufgeladen', {'dur:3h'}),
    ('bis zu 8 Std. Licht', {'dur:8h'}),
    ("8h d'autonomie", {'dur:8h'}),
    ('fulladdat på 3 timmar', {'dur:3h'}),
    ('eight hours of light per charge', {'dur:8h'}),
    ('drei Monate Laufzeit', {'dur:3mo'}),
    ('in 1,5 uur opgeladen', {'dur:1.5h'}),
    ('50.000 uur levensduur', {'dur:50000h'}),
    ('50,000 hours of LED life', {'dur:50000h'}),
    # French and Swedish thousands: a (narrow) space, never 'dur:0h' (live .com fr page, 7 Dec 2026)
    ('Durée de vie : 20 000 heures', {'dur:20000h'}),
    ('Durée de vie : 20 000 heures', {'dur:20000h'}),
    ('livslängd 20 000 timmar', {'dur:20000h'}),
    ('de 2 000 à 3 000 heures', {'dur:2000h', 'dur:3000h'}),
    ('Autonomie : 11 à 180 heures', {'dur:11h', 'dur:180h'}),
    ('twee weken op één lading', {'dur:2w'}),
    ('30 Tage Geld-zurück-Garantie', {'dur:30d'}),
    # a range gives BOTH ends, in every language
    ('Die Batterielaufzeit beträgt 3-6 Monate (je nach Nutzung)', {'dur:3mo', 'dur:6mo'}),
    ('op batterijen (3-6 maanden)', {'dur:3mo', 'dur:6mo'}),
    ('runs for 3 to 6 months on batteries', {'dur:3mo', 'dur:6mo'}),
    ("3 à 6 mois d'autonomie sur piles", {'dur:3mo', 'dur:6mo'}),
    ('lyser i 3 till 6 månader', {'dur:3mo', 'dur:6mo'}),
    ('tussen 3 en 6 maanden', {'dur:3mo', 'dur:6mo'}),
    ('durchschnittliche Nutzung (6–8 Stunden/Tag)', {'dur:6h', 'dur:8h'}),
    (SORA_NL, {'dur:3h', 'dur:3mo', 'dur:6h', 'dur:8h'}),
])
def test_a_duration_is_a_claim_with_value_and_unit(text, want):
    assert {c for c in server._light_spec_claims(text) if c.startswith('dur:')} == want


@pytest.mark.parametrize('text', [
    'In 5 minuten geïnstalleerd, zonder boren.',          # minutes: installation, not a run time
    'In weniger als 5 Minuten montiert.',
    'Met 2 jaar garantie.',                               # years: a warranty
    'Op een dag wil je meer licht.',                      # 'een' is no number here
    'Hij gaat om 8 uur aan en om 23 uur weer uit.',       # a time of day
    'Lieferzeit 2-4 Werktage.',                           # 'Werktage' is no unit of its own
    'Perfect voor het weekend en elke dag.',
    'Maße: 30L x 60H cm, Höhe 60H.',                      # 'H' is a height, not hours
    'E27-fitting, GU10, 12 V, 7 W, IP44, 2700 K.',
])
def test_no_duration_where_there_is_none(text):
    assert not [c for c in server._light_spec_claims(text) if c.startswith('dur:')]


@pytest.mark.parametrize('text, want', [
    ('40 W x 60 H cm', set()),                                       # a dimension is no wattage
    ('Werkt op 230V, 50 Hz.', set()),                                 # mains is a constant
    ('7W, IP44, 2700K, E27 en dimbaar.', {'w7', 'ip44', 'k2700', 'e27', 'dimbaar'}),
    ('Two watts, 800 lumen, energy class A.', {'w2', 'lm800', 'energya'}),
    ('Niet dimbaar. Oplaadbaar via USB-C.', {'not:dimbaar', 'oplaadbaar'}),
])
def test_the_old_specs_read_as_before(text, want):
    assert server._light_spec_claims(text) == want


# ── the check: only what the source says itself ─────────────────────────────

def test_a_run_time_the_source_never_gave_is_unverified():
    assert 'dur:3mo' in server._light_unverified_claims('De lamp kan tot 3 maanden meegaan.', SORA_SOURCE)


def test_a_range_in_the_source_verifies_the_same_range_in_another_language():
    src = 'Die Batterielaufzeit beträgt 3-6 Monate (je nach Nutzung).'
    assert server._light_unverified_claims('Twee voedingsopties: via USB of op batterijen (3-6 maanden).', src) == []
    # ... and one end of it too
    assert server._light_unverified_claims('Gaat tot 6 maanden mee op batterijen.', src) == []


def test_a_charge_time_the_source_gives_is_verified():
    assert server._light_unverified_claims('In 3 uur volledig opgeladen.', 'Fully charged in 3 hours.') == []
    assert server._light_unverified_claims('In 4 uur volledig opgeladen.', 'Fully charged in 3 hours.') == ['dur:4h']


def test_durations_only_in_the_source_make_no_claim_in_our_copy():
    src = 'Lieferung in 24 Stunden. 30 Tage Geld-zurück-Garantie. Installed in 5 minutes.'
    assert server._light_unverified_claims('Plak hem op en klaar: in 5 minuten geïnstalleerd.', src) == []


def test_the_claim_check_reports_it_with_the_words_it_stands_in():
    source = server._light_claim_source(SORA_SOURCE, 'Sensor light bar', 'Wandlamp', {})
    report = server._light_claim_check(SORA_NL, source, socket_product=False)
    assert {'dur:3mo', 'dur:6h', 'dur:8h', 'dur:3h'} <= set(report['unverified'])
    assert '3 maanden' in report['where']['dur:3mo']
    assert report['conflicting'] == []


def test_a_duration_is_no_power_claim():
    """Power claims get the correction retry; a duration is a question for the operator."""
    durs = {c for c in server._light_spec_claims(SORA_NL) if c.startswith('dur:')}
    assert durs and not durs & server._LIGHT_POWER_CLAIMS


# ── the routes: live check, publish check, generate ──────────────────────────

@pytest.fixture()
def open_routes(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')


def test_the_live_check_asks_about_an_invented_run_time(open_routes):
    body = {'content': {'nl': {'description': SORA_NL, 'meta_description': '', 'm_title_specs': ''}},
            'source_text': SORA_SOURCE, 'product_title': 'Sensor light bar', 'product_type': 'Wandlamp',
            'brief': {}}
    with server.app.test_client() as c:
        report = c.post('/api/lighting/claim_check', json=body).get_json()['report']
    assert 'dur:3mo' in report['nl']['unverified']
    body['source_text'] = SORA_SOURCE + ' Fully charged in 3 hours, lasts up to 3 months at 6-8 hours a day.'
    with server.app.test_client() as c:
        report = c.post('/api/lighting/claim_check', json=body).get_json()['report']
    assert not [x for x in (report.get('nl') or {}).get('unverified', []) if x.startswith('dur:')]


def test_generate_flags_it_and_its_prompt_is_unchanged(open_routes, monkeypatch):
    """A shop's delivery time and money-back days are no lamp specs: the prompt still
    says the source names NO specs, and the invented run time is reported."""
    import anthropic

    prompts = []

    class Msg:
        def __init__(self, txt):
            self.content = [type('B', (), {'text': txt})()]

    class Fake:
        def __init__(self, **k):
            self.messages = self

        def create(self, **k):
            prompts.append(json.dumps(k, default=str, ensure_ascii=False))
            # no power words: those would start the correction retry, which is not tested here
            return Msg(json.dumps({'description': 'Een lichtbalk voor je trap. Gaat tot 3 maanden mee '
                                                  'bij 6-8 uur per dag.',
                                   'meta_description': 'Lichtbalk', 'm_title_specs': 'Wandlamp'}))
    monkeypatch.setattr(anthropic, 'Anthropic', Fake)
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    src = 'A light bar for your stairs. In 24 bis 48 Stunden versandfertig. 30 Tage Geld-zurück-Garantie.'
    with server.app.test_client() as c:
        g = c.post('/api/lighting/generate', json={
            'store': 'nl', 'product_name': 'AMBIENTIFY Sora', 'product_title': 'Light bar', 'product_type': '',
            'source_text': src, 'brief': {}, 'keywords': [], 'skip_language_pass': True}).get_json()
    assert prompts and 'De bron noemt GEEN technische specificaties' in prompts[0]
    assert 'dur:' not in prompts[0]
    assert 'dur:3mo' in g['unverified_claims'] and 'dur:3mo' in g['claim_where']
    assert not any(c.startswith('dur:') for c in g.get('source_specs') or [])
