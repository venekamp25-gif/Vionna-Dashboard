# -*- coding: utf-8 -*-
"""Home Decor: a run time or charge time that the source never gave is a claim to check.

2026-12-07: the AMBIENTIFY Sora page (NL, DE and .com in English, French and
Swedish) said the battery lasts 'tot 3 maanden bij gemiddeld gebruik (6-8 uur/dag)'.
No source said it, and the claim check knew no durations, so an invented run time
passed generate, the live check and publish. Durations are now claims like watt and
lumen: 'dur:3mo', 'dur:8h'. Every amount of a range or list counts; minutes, years
and a time of day are no claims.

Review of PR #103 (same day): a shop's delivery time or warranty in the SOURCE must
not verify an invented run time, the brief must not verify one either (it is the
model's reading of the source), and '8+ uur', '8H', '8u', 'achtstündige',
'twenty-four hours', 'huit heures', '8 timmars' and 'om 22:30 uur' must be read right."""
import json

import pytest

import server

NBSP, NNBSP = '\xa0', chr(0x202f)

SORA_NL = ('De lithium batterij is volledig opgeladen in 3 uur, en kan tot 3 maanden meegaan '
           'bij gemiddeld gebruik (6-8uur/dag).')
SORA_SOURCE = 'Wireless LED light bar with a motion sensor. Sticks on with tape, charges by USB-C.'
PLAIN_SOURCE = 'A wireless lamp. Charges by USB-C.'


def durs(text):
    return {c for c in server._light_spec_claims(text) if c.startswith('dur:')}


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
    ('Durée de vie : 20' + NNBSP + '000 heures', {'dur:20000h'}),
    ('livslängd 20' + NBSP + '000 timmar', {'dur:20000h'}),
    ('de 2 000 à 3 000 heures', {'dur:2000h', 'dur:3000h'}),
    ('Autonomie : 11 à 180 heures', {'dur:11h', 'dur:180h'}),
    ('twee weken op één lading', {'dur:2w'}),
    ('30 Tage Geld-zurück-Garantie', {'dur:30d'}),     # our own copy is read as it is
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
    assert durs(text) == want


@pytest.mark.parametrize('text, want', [
    # '+'
    ('8+ uur licht', {'dur:8h'}),
    ('up to 8+ hours of light per charge', {'dur:8h'}),
    ('50.000+ uur', {'dur:50000h'}),
    # '~' joins a range, like '-'
    ('8~10 hours', {'dur:8h', 'dur:10h'}),
    # h / H glued to the number; a glued capital H is hours now (a height is '60 H' or '30L x 60H')
    ('8H', {'dur:8h'}),
    ('3-4H', {'dur:3h', 'dur:4h'}),
    ('Working time: 8H', {'dur:8h'}),
    ('Charging time: 3-4H', {'dur:3h', 'dur:4h'}),
    ('Autonomie: 8H', {'dur:8h'}),
    ('60H', {'dur:60h'}),
    # Dutch 'u' glued to the number
    ('een brandduur van 8u', {'dur:8h'}),
    ('6-8u per dag', {'dur:6h', 'dur:8h'}),
    # mnd / mnd. / mths
    ('Tot 3 mnd op 1 lading', {'dur:3mo'}),
    ('3 mnd. op één lading', {'dur:3mo'}),
    ('lasts 3 mths', {'dur:3mo'}),
    # Swedish genitives
    ('Upp till 8 timmars batteritid', {'dur:8h'}),
    ('30 dagars öppet köp', {'dur:30d'}),
    ('2 veckors drifttid', {'dur:2w'}),
    ('3 månaders batteritid', {'dur:3mo'}),
    # adjectives
    ('eine 8-stündige Leuchtdauer', {'dur:8h'}),
    ('eine achtstündige Leuchtdauer', {'dur:8h'}),
    ('een 8-urige brandduur', {'dur:8h'}),
    ('een 8-uurs brandduur', {'dur:8h'}),
    ('eine 30-tägige Laufzeit', {'dur:30d'}),
    ('een 30-daagse brandduur', {'dur:30d'}),
    ('eine 2-wöchige Laufzeit', {'dur:2w'}),
    ('een 2-weekse brandduur', {'dur:2w'}),
    ('mit 3-monatiger Laufzeit', {'dur:3mo'}),
    ('een 3-maands brandduur', {'dur:3mo'}),
    # 'ca.8': a dot after letters is no decimal
    ('Brandt ca.8 uur op één lading.', {'dur:8h'}),
    # a list gives EVERY member
    ('timer 2/4/6 uur', {'dur:2h', 'dur:4h', 'dur:6h'}),
    ('Timer: 2, 4, 6 of 8 uur', {'dur:2h', 'dur:4h', 'dur:6h', 'dur:8h'}),
    ('Timer: 2H/4H/6H/8H', {'dur:2h', 'dur:4h', 'dur:6h', 'dur:8h'}),
    ('Gaat 3 a 4 uur mee.', {'dur:3h', 'dur:4h'}),
    # number words: French, Swedish, and an English compound is ONE number
    ("Jusqu'à huit heures d'autonomie.", {'dur:8h'}),
    ('upp till åtta timmar', {'dur:8h'}),
    ('twenty-four hours of light', {'dur:24h'}),
    ('twenty four hours of light', {'dur:24h'}),
    ('forty-eight hours of light', {'dur:48h'}),
    ('thirty-six hours', {'dur:36h'}),
    ('twelve to twenty-four hours', {'dur:12h', 'dur:24h'}),
    ('vingt-quatre heures', {'dur:24h'}),
])
def test_every_spelling_of_a_duration_is_read(text, want):
    assert durs(text) == want


@pytest.mark.parametrize('text, want', [
    # a number after a code is an amount ('8' is no tail of 'IP44'); only three digits are a thousands tail
    ('IP44 8 uur licht', {'ip44', 'dur:8h'}),
    ('IP65 12 uur brandduur', {'ip65', 'dur:12h'}),
    ('IP44 8 Std. Leuchtdauer', {'ip44', 'dur:8h'}),
])
def test_a_duration_after_a_code_is_read_and_the_code_too(text, want):
    assert server._light_spec_claims(text) == want


@pytest.mark.parametrize('text', [
    'In 5 minuten geïnstalleerd, zonder boren.',          # minutes: installation, not a run time
    'In weniger als 5 Minuten montiert.',
    'Met 2 jaar garantie.',                               # years: a warranty
    'Op een dag wil je meer licht.',                      # 'een' is no number here
    'Hij gaat om 8 uur aan en om 23 uur weer uit.',       # a time of day
    'Lieferzeit 2-4 Werktage.',                           # 'Werktage' is no unit of its own
    'Perfect voor het weekend en elke dag.',
    'Maße: 30L x 60H cm, Höhe 60 H.',                     # a dimension and a spaced capital H are a height
    'E27-fitting, GU10, 12 V, 7 W, IP44, 2700 K.',
    # a clock time is no duration (review: 'om 22:30 uur' was dur:30h, '22:00' dur:0h)
    'De timer zet hem om 22:30 uur uit.',
    'De timer zet hem om 22:00 uur uit.',
    'Van 18.00 tot 23.00 uur brandt hij.',
    'Hij brandt tot 23.00 uur.',
    'Brandt vanaf 18:00 uur.',
    'om 9.30 uur',
    # 'eighth' is no 'eight h', and the 'acht' of 'Nachtlicht' is no eight
    'Costs one eighth of the price.',
    'Ein Nachtlicht für die ganze Nacht.',
])
def test_no_duration_where_there_is_none(text):
    assert not durs(text)


def test_half_an_hour_is_no_list_of_one_and_two_hours():
    assert not durs('Laadtijd 1/2 uur.') & {'dur:1h', 'dur:2h'}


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


@pytest.mark.parametrize('ours, source, want', [
    ('Brandt tot 8 uur.', "Jusqu'à huit heures d'autonomie.", []),
    ('Brandt tot 8 uur.', 'Upp till 8 timmars batteritid.', []),
    ('Brandt tot 8 uur.', 'Autonomie: 8H', []),
    ('Lasts twenty-four hours on a charge.', 'Lasts 24 hours on a charge.', []),
    ('Lasts forty-eight hours on a charge.', 'Up to 8 hours of light per charge.', ['dur:48h']),
    ('Gaat 6 tot 8 uur mee.', 'Working time: 6~8 hours.', []),
    ('Gaat 3 tot 4 uur mee.', 'Charging time: 3-4H', []),
    ('Timer van 2, 4 of 6 uur.', 'Timer: 2H/4H/6H.', []),
    ('Timer van 2, 4 of 6 uur.', 'Timer: 2/4/6 hours.', []),
    ('Up to 8+ hours of light per charge.', PLAIN_SOURCE, ['dur:8h']),
    ('Eine 8-stündige Leuchtdauer.', PLAIN_SOURCE, ['dur:8h']),
    ('Een 8-urige brandduur.', PLAIN_SOURCE, ['dur:8h']),
    ('Oplaadbaar, IP44 8 uur brandtijd.', 'Rechargeable, IP44.', ['dur:8h']),
    ('De timer zet hem om 22:30 uur uit.', 'Timer function.', []),
])
def test_both_sides_read_the_same_spelling(ours, source, want):
    assert [c for c in server._light_unverified_claims(ours, source) if c.startswith('dur:')] == want


# ── the source's shop talk is no run time (review finding 1) ────────────────

@pytest.mark.parametrize('ours, source, want', [
    ('Brandt tot 48 uur en gaat tot 30 dagen mee op één lading.',
     'A light bar for your stairs. In 24 bis 48 Stunden versandfertig. 30 Tage Geld-zurück-Garantie.',
     ['dur:30d', 'dur:48h']),
    ('Gaat tot 24 maanden mee op één lading.', '24 Monate Garantie.', ['dur:24mo']),
    ('Brandt tot 24 uur op één lading.', 'Versand innerhalb von 24 Stunden.', ['dur:24h']),
    ('Gaat tot 14 dagen mee op één lading.', '14 Tage Widerrufsrecht.', ['dur:14d']),
    ('Tot 3 maanden licht op één lading.', 'Kundenbewertung: Ich habe die Lampe seit 3 Monaten.', ['dur:3mo']),
    ('Gaat tot 5 dagen mee op één lading.', 'Livraison en 3 à 5 jours ouvrés.', ['dur:5d']),
    ('Gaat 100 dagen mee op één lading.', '100 dagen proefperiode.', ['dur:100d']),
    ('Brandt tot 24 uur.', 'Wij leveren binnen 24 uur.', ['dur:24h']),
    ('Brandt tot 7 dagen.', 'Our customer service team is available 7 days a week.', ['dur:7d']),
    # 'ca.' and the dot of '4.95' do not end the sentence
    ('Gaat 3 dagen mee.', 'Versand ca. 3 Tage.', ['dur:3d']),
    ('Brandt tot 24 uur.', 'Versandkosten 4.95 EUR, in 24 Stunden bei Ihnen.', ['dur:24h']),
])
def test_a_shop_time_in_the_source_does_not_verify_a_run_time(ours, source, want):
    assert server._light_unverified_claims(ours, source) == want


@pytest.mark.parametrize('ours, source', [
    # a lamp sentence next to a shop sentence still counts
    ('Brandt tot 48 uur.', 'Leuchtet bis zu 48 Stunden. Versand in 24 Stunden.'),
    # the verbs a lamp uses too, when the sentence names the light
    ('Brandt tot 20 uur.', 'Bulbs that deliver a continuous glow for up to 20 hours.'),
    ('Brandt tot 12 uur.', 'Der Akku liefert bis zu 12 Stunden Licht.'),
    ('Brandt tot 8 uur.', 'De accu levert tot 8 uur licht.'),
    # what is in the box is no shop talk (live TLS spec table, 7 Dec 2026)
    ('Gaat 20.000 uur mee.', 'Lebensdauer: 20.000 Stunden Abmessungen: Gewicht: 450 g Was ist im Lieferumfang'),
    ('Brandt tot 12 uur.', '(im Lieferumfang enthalten) Betriebsdauer: bis zu 12 Stunden mit einer vollen Batterie'),
    # a shop word further back, not between the run-time word and the duration, is no veto
    ('Brandt tot 8 uur.', 'Kostenloser Versand, und dann noch eine sehr lange Beschreibung der Lampe ohne einen '
                          'einzigen Punkt, mit einem Akku für 8 Stunden'),
])
def test_a_run_time_next_to_shop_words_still_counts(ours, source):
    assert server._light_unverified_claims(ours, source) == []


def test_our_own_copy_is_read_as_it_is():
    """Only the source side skips shop sentences: our copy never gets a free pass."""
    assert {'dur:24h', 'dur:48h'} <= durs('In 24 bis 48 Stunden versandfertig.')


def test_the_claim_check_reports_it_with_the_words_it_stands_in():
    source = server._light_claim_source(SORA_SOURCE, 'Sensor light bar', 'Wandlamp', {})
    report = server._light_claim_check(SORA_NL, source, socket_product=False)
    assert {'dur:3mo', 'dur:6h', 'dur:8h', 'dur:3h'} <= set(report['unverified'])
    assert '3 maanden' in report['where']['dur:3mo']
    assert report['conflicting'] == []


def test_a_duration_is_no_power_claim():
    """Power claims get the correction retry; a duration is a question for the operator."""
    d = durs(SORA_NL)
    assert d and not d & server._LIGHT_POWER_CLAIMS


# ── only the source text and the title verify a run time (review finding 2) ──

def test_the_brief_does_not_verify_a_run_time():
    brief = {'features': ['batterij gaat tot 3 maanden mee'], 'what': 'Lichtbalk die 8 uur brandt',
             'type': {'nl': 'Wandlamp 12 uur', 'de': '', 'com': ''}}
    source = server._light_claim_source(SORA_SOURCE, 'Sensor light bar', 'Wandlamp 6H', brief)
    # the brief stays in the claim source for every other claim (review round 2)
    assert 'batterij gaat tot 3 maanden mee' in source and 'Wandlamp 6H' in source
    for text, claim in (('De lamp gaat tot 3 maanden mee op een lading.', 'dur:3mo'),
                        ('Brandt 8 uur.', 'dur:8h'), ('Brandt 12 uur.', 'dur:12h'), ('Brandt 6 uur.', 'dur:6h')):
        assert server._light_claim_check(text, source, socket_product=False)['unverified'] == [claim]


def test_the_brief_still_verifies_what_is_no_duration():
    source = server._light_claim_source(SORA_SOURCE, 'Sensor light bar', 'Wandlamp',
                                        {'features': ['dimbaar in drie standen']})
    assert server._light_unverified_claims('Dimbaar in drie standen.', source) == []


def test_the_title_verifies_a_run_time():
    source = server._light_claim_source(SORA_SOURCE, 'Sensor light bar 8H', 'Wandlamp', {})
    assert server._light_unverified_claims('Brandt tot 8 uur.', source) == []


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


def test_the_live_check_does_not_take_a_run_time_from_the_brief(open_routes):
    body = {'content': {'nl': {'description': 'De lamp gaat tot 3 maanden mee op een lading.',
                               'meta_description': '', 'm_title_specs': ''}},
            'source_text': SORA_SOURCE, 'product_title': 'Sensor light bar', 'product_type': 'Wandlamp',
            'brief': {'features': ['batterij gaat tot 3 maanden mee']}}
    with server.app.test_client() as c:
        report = c.post('/api/lighting/claim_check', json=body).get_json()['report']
    assert 'dur:3mo' in report['nl']['unverified']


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
            return Msg(json.dumps({'description': 'Een lichtbalk voor je trap. Brandt tot 48 uur en gaat tot '
                                                  '30 dagen mee bij 6-8 uur per dag.',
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
    # the shop's '48 Stunden versandfertig' and '30 Tage Geld-zurück' verify nothing
    assert {'dur:48h', 'dur:30d'} <= set(g['unverified_claims']) and 'dur:48h' in g['claim_where']
    assert not any(c.startswith('dur:') for c in g.get('source_specs') or [])
