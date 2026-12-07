# -*- coding: utf-8 -*-
"""Home Decor: a duration in the competitor's text only verifies a run time in our
copy when the text GIVES it as a run time (PR #103 review, round 2).

Round 1 skipped a source duration in a sentence with a shop word ('Versand',
'Garantie', 'review'). That list leaked in every language: 'Wir versenden innerhalb
von 24 Stunden', 'Try it risk-free for 30 days', 'After 3 months it still works
perfectly!'. Now the rule is the other way round: a run-time word (battery,
charging, burning, lasting, lifespan, timer, sun) within six words, in the same
sentence or bullet and with no shop word in between, or light right after it.

Round 2 also found that blanking the brief's durations in the claim source let a
negation in one feature reach the power word in the next ('Geen boren nodig' +
'8 uur brandtijd' + 'Oplaadbaar via USB-C' = 'not:oplaadbaar'). The claim source is
the same string as on main again; run times come from the source text and the
title only (_LightClaimSource.durations). The inputs below are the reviewers'
repros, word for word."""
import json
import random
import re

import pytest

import server


def durs(text):
    return {c for c in server._light_spec_claims(text) if c.startswith('dur:')}


def unverified_durs(ours, source):
    return [c for c in server._light_unverified_claims(ours, source) if c.startswith('dur:')]


@pytest.fixture()
def open_routes(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')


def claim_check_route(content, source_text, title, ptype='', brief=None):
    body = {'content': content, 'source_text': source_text, 'product_title': title, 'product_type': ptype,
            'brief': brief or {}}
    with server.app.test_client() as c:
        r = c.post('/api/lighting/claim_check', json=body)
    assert r.status_code == 200
    return r.get_json()['report']


# ── a real run time in the source still verifies ours ───────────────────────

@pytest.mark.parametrize('source, ours', [
    ('Battery life: up to 8 hours', 'Brandt tot 8 uur.'),
    ('Charging time: 3-4H', 'In 3 tot 4 uur opgeladen.'),
    ('Working time: 8H', 'Brandt tot 8 uur.'),
    ('Laufzeit bis zu 12 Std.', 'Brandt tot 12 uur.'),
    ('Leuchtdauer 8 Stunden', 'Brandt tot 8 uur.'),
    ('Lebensdauer: 20.000 Stunden', 'Gaat 20.000 uur mee.'),
    ('brandt tot 8 uur', 'Leuchtet bis zu 8 Stunden.'),
    ('Oplaadtijd 3 uur', 'In 3 Stunden aufgeladen.'),
    ('8 uur licht op een volle accu', 'Up to 8 hours of light.'),
    ('timer 2/4/6 uur', 'Timer van 2, 4 of 6 uur.'),
    ('autonomie de 8h', 'Brandt tot 8 uur.'),
    ('batteritid upp till 8 timmar', 'Brandt tot 8 uur.'),
    ('Akku: 8 Stunden Leuchtdauer, 2 Jahre Garantie', 'Brandt tot 8 uur.'),
    ('Lieferumfang: Akku mit bis zu 12 Stunden Laufzeit', 'Brandt tot 12 uur.'),
])
def test_a_run_time_the_source_gives_as_one_verifies_ours(source, ours):
    assert durs(ours)
    assert unverified_durs(ours, source) == []


@pytest.mark.parametrize('source', [
    # a lamp uses these words too (round-2 low finding): every duration still counts
    'The built-in battery delivers up to 8 hours on a single charge.',
    'The 2000 mAh battery delivers up to 10 hours of use.',
    'Der Akku liefert bis zu 12 Stunden Betriebszeit.',
    'De accu levert tot 8 uur gebruik op één lading.',
    'The 2000 mAh battery guarantees up to 8 hours of light.',
    "La batterie garantit jusqu'à 8 heures d'autonomie.",
    'Die Akkus garantieren bis zu 8 Stunden Licht.',
    'Support timer function: 2H/4H/6H/8H',
    'Leverbaar in zwart en wit, brandt tot 8 uur op één lading.',
    'Lieferbar in Schwarz und Weiß, leuchtet bis zu 8 Stunden.',
    'Available in black and white, glows for up to 8 hours and ships in a gift box.',
    'Fully charged in 3 hours, returns to your last brightness setting.',
])
def test_a_lamp_sentence_with_a_word_that_also_means_shop_still_counts(source):
    assert durs(source) and server._light_source_durations(source) == durs(source)


# ── shop talk in the source verifies nothing (review round 2) ────────────────

OURS_24H = 'Brandt tot 24 uur op één lading.'
OURS_3D = 'Brandt tot 3 dagen op één lading.'
OURS_48H = 'Brandt tot 48 uur op één lading.'


@pytest.mark.parametrize('ours, source', [
    (OURS_24H, 'Wir versenden innerhalb von 24 Stunden.'),
    (OURS_24H, 'Bestellt vor 14 Uhr, versendet in 24h.'),
    (OURS_24H, 'Versendung innerhalb von 24 Stunden.'),
    (OURS_24H, 'Envoi sous 24h.'),
    (OURS_48H, 'Envoyé sous 48h.'),
    (OURS_24H, 'Vi skickar inom 24 timmar.'),
    (OURS_3D, 'Wird innerhalb von 2-3 Tagen zugestellt.'),
    (OURS_3D, 'Hemleverans inom 3 dagar.'),
    ('Brandt tot 2 dagen op één lading.', 'Expressleverans 1-2 dagar.'),
    (OURS_48H, 'Vandaag besteld, binnen 48 uur in huis!'),
    ('Brandt tot 4 dagen op één lading.', 'Binnen 2-4 dagen in huis.'),
    ('Lasts up to 5 days on one charge.', 'Arrives in 3-5 days.'),
    (OURS_24H, 'Wij leveren je nieuwe lichtbalk binnen 24 uur.'),
    ('Leuchtet bis zu 3 Tage.', 'Wir liefern deine Lichterkette in 2-3 Tagen.'),
    ('Glows for up to 48 hours.', 'We deliver your string lights within 48 hours.'),
    ('Lasts up to 5 days on one charge.', 'Fast shipping\nArrives in 3-5 days'),
    ('Leuchtet bis zu 4 Tage.', 'Schneller Versand\nIn 2-4 Tagen bei dir'),
    ('Brandt tot 4 dagen op één lading.', 'Snelle levering\nBinnen 2-4 dagen in huis'),
    (OURS_48H, 'Gratis verzending! Binnen 48 uur bij jou.'),
    ('Leuchtet bis zu 24 Stunden.', 'Kabellose Akku-Tischleuchte. Wir versenden innerhalb von 24 Stunden.'),
    (OURS_24H, 'Wir versandfertig innerhalb von 24 Stunden.'),
    (OURS_24H, 'Verzending binnen 24 uur.'),
    (OURS_24H, 'A wireless lamp. Charges by USB-C.'),
])
def test_a_delivery_time_does_not_verify_a_run_time(ours, source):
    assert unverified_durs(ours, source) == sorted(durs(ours))


@pytest.mark.parametrize('source', [
    'Versandfertig in 24 Stunden.', 'Lieferzeit 1-3 Tage.', 'Wir verschicken innerhalb von 24 Stunden.',
    'Ships within 24 hours.', 'Binnen 24 uur verzonden.', 'Lieferung in 2-4 Tagen.',
    'Wir versenden alle Bestellungen innerhalb von 24 Stunden.',
    'Bestellungen werden innerhalb von 24 Stunden versendet.',
    'Versendet innerhalb von 24h.',
    'Binnen 48 uur in huis.',
    'Free Shipping\nArrives in 3-5 days',
    'Kostenloser Versand\nIn 2-4 Tagen bei dir',
    'Receive it within 48 hours.',
    'Lieferzeit: 2-4 Werktage', 'Binnen 1-3 werkdagen in huis', 'Arrives in 3-5 business days',
])
def test_a_delivery_sentence_gives_no_run_time(source):
    assert server._light_source_durations(source) == set()


OURS_24MO = 'Gaat tot 24 maanden mee op één lading.'
OURS_30D = 'Gaat tot 30 dagen mee op één lading.'
OURS_30D_EN = 'Lasts up to 30 days on one charge.'


@pytest.mark.parametrize('ours, source', [
    (OURS_24MO, '24 Monate Gewährleistung.'),
    (OURS_24MO, '24 Monate Garantie.'),
    (OURS_30D, '30 Tage kostenlos testen.'),
    (OURS_30D, '30 Tage testen ohne Risiko.'),
    (OURS_30D, '30 Tage Umtauschrecht.'),
    (OURS_30D_EN, 'Try it for 30 days.'),
    (OURS_30D_EN, 'Try it risk-free for 30 days.'),
    (OURS_30D_EN, '30 days to try it at home.'),
    (OURS_30D_EN, 'Not happy? Send it back within 30 days.'),
    (OURS_30D_EN, '30-day exchange policy.'),
    (OURS_30D, 'Probeer hem 30 dagen zonder risico.'),
    (OURS_30D, '30 dagen gratis uitproberen.'),
    (OURS_30D, 'Over 30 dagen terug te sturen.'),
    (OURS_30D, '30 dagen omruilen.'),
    (OURS_30D_EN, "30 jours pour l'essayer."),
    (OURS_30D_EN, 'Testez-la pendant 30 jours.'),
    (OURS_30D_EN, 'Testa i 30 dagar.'),
    (OURS_30D_EN, '30 dagars bytesrätt.'),
    (OURS_30D_EN, '30-day money-back guarantee.'),
    (OURS_30D_EN, '30 day returns.'),
    (OURS_30D_EN, '30-day free trial.'),
    (OURS_30D, '30 dagen bedenktijd.'),
    (OURS_30D, '30 dagen retour.'),
    (OURS_30D_EN, 'Sensor light. 30 days.'),
])
def test_a_trial_exchange_or_warranty_period_does_not_verify_a_run_time(ours, source):
    assert unverified_durs(ours, source) == sorted(durs(ours))


REVIEW_BASE = 'Wireless LED light bar with a motion sensor. Sticks on with tape, charges by USB-C. '


@pytest.mark.parametrize('ours, sentence', [
    ('Tot 3 maanden licht op één lading.', 'Nach 3 Monaten immer noch begeistert! - Anna K.'),
    ('Tot 3 maanden licht op één lading.', 'After 3 months it still works perfectly! - Sarah'),
    ('Tot 3 maanden licht op één lading.', 'Na 3 maanden nog steeds blij mee! - Sanne'),
    ('Tot 3 maanden licht op één lading.', 'Ich nutze sie jetzt 3 Monate jeden Abend.'),
    ('Tot 3 maanden licht op één lading.', 'Ich habe sie seit nun schon 3 Monaten.'),
    ('Tot 3 maanden licht op één lading.', 'Kundenstimmen: "Nach 3 Monaten immer noch wie neu."'),
    ('Tot 3 maanden licht op één lading.', 'Testimonials: "Still perfect after 3 months."'),
    ('Tot 3 maanden licht op één lading.', 'Après 3 mois, toujours aussi contente !'),
    ('Tot 3 maanden licht op één lading.', 'Efter 3 månader fungerar den fortfarande perfekt.'),
    ('Tot 3 maanden licht op één lading.', 'Seit 3 Monaten im Einsatz, top!'),
    ('Tot 3 maanden licht op één lading.', 'I have had it for 3 months, review by Sarah'),
    ('Tot 3 maanden licht op één lading.', '30 Tage Geld-zurück-Garantie'),
    ('Gaat 2 weken mee.', '★★★★★ nach 2 Wochen immer noch top'),
    ('Brandt tot 24 uur.', 'Wir antworten innerhalb von 24 Stunden.'),
    ('Brandt tot 24 uur.', 'We reply within 24 hours.'),
    ('Brandt tot 24 uur.', 'Wij reageren binnen 24 uur op je bericht.'),
    ('Brandt tot 24 uur.', 'Vi svarar inom 24 timmar.'),
    ('Brandt tot 24 uur.', 'Nous répondons sous 24h.'),
    ('Brandt tot 24 uur.', 'Angebot endet in 24 Stunden!'),
    ('Brandt tot 24 uur.', 'Sale ends in 24 hours!'),
    ('Brandt tot 24 uur.', 'Actie eindigt over 24 uur!'),
    ('Brandt tot 24 uur.', 'Versand innerhalb von 24 Stunden.'),
    ('Brandt tot 24 uur.', 'Our customer service replies within 24 hours.'),
    ('Gaat 7 dagen mee.', 'Wir sind 7 Tage die Woche für dich da.'),
    ('Gaat 7 dagen mee.', 'Kundensupport 7 Tage die Woche.'),
])
def test_a_review_a_reply_time_or_a_countdown_does_not_verify_a_run_time(ours, sentence):
    assert unverified_durs(ours, REVIEW_BASE + sentence) == sorted(durs(ours))


def test_a_review_through_the_claim_check():
    brief = {'power': 'rechargeable', 'features': []}
    source = server._light_claim_source(REVIEW_BASE + 'After 3 months it still works perfectly! - Sarah',
                                        'LED Light Bar', 'Wandlamp', brief)
    assert 'dur:3mo' in server._light_claim_check('Tot 3 maanden licht op één lading.', source, False)['unverified']


def test_a_trial_through_the_claim_check_and_the_report():
    src = 'Sensor Light Bar. Motion sensor, USB-C. Try it risk-free for 30 days.'
    source = server._light_claim_source(src, 'Sensor Light Bar', '', {})
    assert 'dur:30d' in server._light_claim_check(OURS_30D_EN, source, False)['unverified']
    report = server._light_claim_report({'source_text': src, 'product_title': 'Sensor Light Bar', 'brief': {},
                                         'product_type': ''}, {'com': {'description': OURS_30D_EN}})
    assert 'dur:30d' in report['com']['unverified']


@pytest.mark.parametrize('src', [
    'Wireless LED light bar with a motion sensor. Rechargeable via USB-C. Would you like to make a return? No problem. '
    'You have 30 days from the day you receive your item to send it back. Visit our Returns page for all the details.',
    'Sensor Light Bar. Rechargeable, motion sensor, USB-C. Try it risk-free for 30 days.',
    'Kabellose LED-Lichtleiste mit Bewegungsmelder. Wiederaufladbar per USB-C. 30 Tage kostenlos testen.',
    'Draadloze ledlichtbalk met bewegingssensor. Oplaadbaar via USB-C. 30 dagen gratis uitproberen.',
    'Wireless LED light bar with a motion sensor. Rechargeable via USB-C.',
])
def test_a_send_back_or_trial_sentence_next_to_a_rechargeable_lamp_verifies_nothing(src):
    ours = {'com': 'Lasts up to 30 days on one charge.', 'nl': 'Gaat tot 30 dagen mee op één lading.',
            'de': 'Hält bis zu 30 Tage mit einer Akkuladung.'}
    report = server._light_claim_report({'source_text': src, 'product_title': 'Sensor Light Bar', 'brief': {},
                                         'product_type': ''}, {st: {'description': t} for st, t in ours.items()})
    for st in ours:
        assert 'dur:30d' in report[st]['unverified'], st


@pytest.mark.parametrize('src, ours', [
    ('Kabellose Akku-Tischleuchte. Wir versenden innerhalb von 24 Stunden.', OURS_24H),
    ('Kabellose Akku-Tischleuchte. Versand innerhalb von 24 Stunden.', OURS_24H),
    ('Kabellose Akku-Tischleuchte.', OURS_24H),
    ('Wireless lamp.\nFast shipping\nArrives in 3-5 days', 'Lasts up to 5 days on one charge.'),
    ('Draadloze lamp.\nSnelle levering\nBinnen 2-4 dagen in huis', 'Brandt tot 4 dagen op één lading.'),
    ('Wij leveren je nieuwe lichtbalk binnen 24 uur.', OURS_24H),
])
def test_the_live_check_asks_about_a_run_time_next_to_shop_talk(open_routes, src, ours):
    report = claim_check_route({'nl': {'description': ours, 'meta_description': '', 'm_title_specs': ''}},
                               src, 'Akku Tischleuchte', 'Tafellamp')
    assert [c for c in report['nl']['unverified'] if c.startswith('dur:')] == sorted(durs(ours))


TESTIMONIAL_PAGE = '''<!doctype html><html><head>
<meta name="description" content="Kabellose LED-Lichtleiste mit Bewegungssensor.">
</head><body>
<header><nav>Menu</nav></header>
<main id="MainContent">
<section id="shopify-section-template--1__main" class="shopify-section section">
  <h1>LED Lichtleiste</h1>
  <div class="product__description rte"><p>Kabellose LED-Lichtleiste mit Bewegungssensor.</p></div>
  <ul><li>Bewegungssensor</li><li>Aufladbar per USB-C</li><li>Magnetische Montage</li></ul>
</section>
<section id="shopify-section-template--1__testimonials_Xy12" class="shopify-section">
  <h2>Das sagen unsere Kunden</h2>
  <div class="testimonial"><p>★★★★★</p><p>Nach 3 Monaten immer noch begeistert!</p><p>- Anna K., verifizierte Käuferin</p></div>
  <div class="testimonial"><p>★★★★★</p><p>Endlich Licht im Flur, super einfach montiert.</p><p>- Jonas</p></div>
</section>
<section id="shopify-section-template--1__faq_Ab34" class="shopify-section">
  <h2>Häufige Fragen</h2>
  <details><summary>Kann ich euch erreichen?</summary><p>Wir antworten innerhalb von 24 Stunden.</p></details>
</section>
</main>
<footer>Kundenservice: Mo-Fr</footer>
</body></html>'''
TESTIMONIAL_BRIEF = {'power': 'rechargeable', 'type': {'nl': 'wandlamp', 'de': 'Wandleuchte', 'com': 'wall light'},
                     'features': ['bewegingssensor', 'oplaadbaar via USB-C']}
TESTIMONIAL_COPY = {
    'nl': {'description': 'Draadloze ledlichtbalk met bewegingssensor. Tot 3 maanden licht op één lading.'},
    'de': {'description': 'Kabellose LED-Lichtleiste mit Bewegungssensor. Leuchtet bis zu 24 Stunden.'},
    'com': {'description': 'Wireless LED light bar with a motion sensor. Charges over USB-C.'},
}


def test_a_testimonial_and_an_faq_on_the_page_verify_nothing(open_routes):
    """A theme-section page (thin body_html): its page text is the source."""
    page = server._page_text_from_html(TESTIMONIAL_PAGE, handle='led-lichtleiste')
    body = server._body_html_text('<p>Kabellose LED-Lichtleiste mit Bewegungssensor.</p>')
    source_text = ' '.join(['LED Lichtleiste', '\n'.join([body, page])]).strip()     # = lightImport.readImport
    data = {'source_text': source_text, 'product_title': 'LED Lichtleiste', 'product_type': 'Wandlamp',
            'brief': TESTIMONIAL_BRIEF}
    report = server._light_claim_report(data, TESTIMONIAL_COPY)
    assert 'dur:3mo' in report['nl']['unverified'] and 'dur:24h' in report['de']['unverified']
    with server.app.test_client() as c:
        route = c.post('/api/lighting/claim_check', json=dict(data, content=TESTIMONIAL_COPY)).get_json()['report']
    assert 'dur:3mo' in route['nl']['unverified'] and 'dur:24h' in route['de']['unverified']


def body_html_text(h):
    """= frontend/lib/browserScrape.ts bodyHtmlText: every tag a space, whitespace collapsed"""
    h = re.sub(r'<[^>]+>', ' ', h or '')
    h = re.sub(r'&nbsp;|&amp;|&#\d+;|&[a-z]+;', ' ', h, flags=re.I)
    return re.sub(r'\s+', ' ', h).strip()


@pytest.mark.parametrize('body_html', [
    '<p>Kabellose LED-Lichtleiste mit Bewegungssensor. Aufladbar per USB-C, magnetische Montage, '
    'warmweißes Licht für Flur, Treppe und Schrank.</p><h3>Was unsere Kunden sagen</h3>'
    '<p>⭐⭐⭐⭐⭐ „Nach 3 Monaten immer noch begeistert!“ – Anna K.</p>',
    '<p>Kabellose LED-Lichtleiste mit Bewegungssensor. Aufladbar per USB-C, magnetische Montage, '
    'warmweißes Licht für Flur, Treppe, Schrank und Kinderzimmer.</p><h3>FAQ</h3><p><b>Fragen?</b> '
    'Wir antworten innerhalb von 24 Stunden.</p>',
    '<p>Kabellose LED-Lichtleiste mit Bewegungssensor. Aufladbar per USB-C, '
    'magnetische Montage, warmweißes Licht für Flur, Treppe und Schrank.</p>'
    '<h3>Kundenbewertungen</h3><p>⭐⭐⭐⭐⭐ „Nach 3 Monaten immer noch begeistert!“ – Anna K.</p>',
])
def test_a_testimonial_or_an_faq_in_a_flattened_body_verifies_nothing(body_html):
    """The .json path: body_html of 200 characters or more, flattened."""
    b = body_html_text(body_html)
    assert len(b) >= 200
    copy = {'nl': {'description': 'Draadloze ledlichtbalk. Tot 3 maanden licht op één lading.'},
            'de': {'description': 'Kabellose LED-Lichtleiste. Leuchtet bis zu 24 Stunden.'}}
    report = server._light_claim_report({'source_text': 'LED Lichtleiste ' + b, 'product_title': 'LED Lichtleiste',
                                         'product_type': 'Wandlamp', 'brief': {'power': 'rechargeable'}}, copy)
    assert 'dur:3mo' in report['nl']['unverified'] and 'dur:24h' in report['de']['unverified']


# ── a flattened body: a run-time bullet next to a shop bullet still counts ────

def flat_source(title, body_html, page_text=None):
    """= frontend/lib/lightImport.ts readImport: title + bodyHtmlText, or the page text for a thin body"""
    body = body_html_text(body_html)
    page = (page_text or '').strip()
    desc = '\n'.join(x for x in [body, page] if x) if len(body) < 200 and page else body
    return ' '.join([title, desc]).strip()[:12000]


NL_USPS = ['✔ Tot 10 uur licht op één lading', '✔ In 3 uur opgeladen via USB-C', '✔ Gratis verzending',
           '✔ 30 dagen bedenktijd']
FLAT_ONE_LINERS = [
    ('de', 'Akku: 8 Stunden Leuchtdauer, 2 Jahre Garantie', 'Leuchtet bis zu 8 Stunden.'),
    ('com', 'battery lasts up to 8 hours and ships free', 'The battery lasts up to 8 hours.'),
    ('nl', 'Laadtijd 3 uur, levering in 1-2 werkdagen', 'In 3 uur opgeladen.'),
    ('de', 'Leuchtet bis zu 10 Stunden – Versand aus DE', 'Leuchtet bis zu 10 Stunden.'),
    ('com', 'Autonomie : 8 heures Garantie : 2 ans', 'Lights up for 8 hours.'),
    ('com', 'Batteritid: 8 timmar Garanti: 2 år', 'Lights up for 8 hours.'),
]


@pytest.mark.parametrize('store, title, body_html, copy, page_text', [
    ('de', 'Akku Tischleuchte Nora',
     '<p>Die kabellose Akku-Tischleuchte bringt warmes Licht auf jeden Tisch, drinnen und draußen. '
     'Mit Touch-Dimmer und USB-C-Anschluss.</p>'
     '<table><tbody>'
     '<tr><td>Leuchtdauer</td><td>bis zu 12 Stunden</td></tr>'
     '<tr><td>Ladezeit</td><td>ca. 3 Stunden</td></tr>'
     '<tr><td>Schutzart</td><td>IP44</td></tr>'
     '<tr><td>Garantie</td><td>2 Jahre</td></tr>'
     '</tbody></table>',
     'Leuchtet bis zu 12 Stunden, in 3 Stunden geladen.', None),
    ('com', 'Cordless Table Lamp',
     '<p>A cordless table lamp that brings a warm glow to any table, inside or out on the terrace, '
     'without a cable in sight.</p>'
     '<ul><li>Cordless: up to 8 hours of light on a single charge</li>'
     '<li>Dimmable: 3 brightness levels</li>'
     '<li>Free shipping</li><li>30-day returns</li></ul>',
     'Up to 8 hours of light on a single charge.', None),
    ('com', 'Cordless Table Lamp',
     '<p>A cordless table lamp that brings a warm glow to any table, inside or out on the terrace, '
     'without a cable in sight.</p>'
     '<p><strong>Specifications</strong></p>'
     '<ul><li>Charging time: 4 hours</li><li>Working time: 8-12 hours</li>'
     '<li>Colour temperature: 3000K</li><li>Warranty: 1 year</li></ul>',
     'Charges in 4 hours and gives 8-12 hours of light.', None),
    ('nl', 'Oplaadbare tafellamp',
     '<p>Een draadloze tafellamp met warm licht, voor binnen en buiten op het terras, zonder snoer in zicht. '
     'Met touch-dimmer.</p>' + ''.join('<p>' + x + '</p>' for x in NL_USPS),
     'Tot 10 uur licht op één lading, in 3 uur opgeladen.', None),
    ('nl', 'Oplaadbare tafellamp', '<p>Kort.</p>', 'Tot 10 uur licht op één lading, in 3 uur opgeladen.',
     'Een draadloze tafellamp met warm licht, voor binnen en buiten op het terras, zonder snoer in zicht.\n'
     + '\n'.join(NL_USPS)),
] + [(st, 'Lamp', '<p>A cordless lamp that brings a warm glow to any table, inside or out on the terrace, '
                  'without a cable in sight. ' + line + '</p>', copy, None) for st, line, copy in FLAT_ONE_LINERS])
def test_a_faithful_run_time_next_to_a_shop_bullet_gets_no_question(open_routes, store, title, body_html, copy,
                                                                     page_text):
    report = claim_check_route({store: {'description': copy, 'meta_description': '', 'm_title_specs': ''}},
                               flat_source(title, body_html, page_text), title)
    assert not [c for c in (report.get(store) or {}).get('unverified', []) if c.startswith('dur:')]


@pytest.mark.parametrize('source', [
    'Leuchtet bis zu 48 Stunden. Versand in 24 Stunden.',
    body_html_text('<ul><li>Leuchtet bis zu 48 Stunden</li><li>Versand in 24 Stunden</li></ul>'),
    body_html_text('<table><tr><td>Leuchtdauer</td><td>bis zu 48 Stunden</td></tr>'
                   '<tr><td>Versand</td><td>24 Stunden</td></tr></table>'),
    body_html_text('<p>Leuchtet bis zu 48 Stunden</p><p>Versand in 24 Stunden</p>'),
    body_html_text('<p>• Leuchtet bis zu 48 Stunden</p><p>• Versand in 24 Stunden</p>'),
])
def test_a_run_time_row_before_a_shipping_row_still_counts_and_the_shipping_row_does_not(source):
    assert server._light_unverified_claims('Brandt tot 48 uur.', source) == []
    assert unverified_durs('Brandt tot 24 uur.', source) == ['dur:24h']


# ── the brief: every claim but a run time exactly as on main (review round 2) ─

def main_claim_source(source_text, product_title='', product_type='', brief=None):
    """_light_claim_source as it is on main (before PR #103), word for word."""
    brief = brief if isinstance(brief, dict) else {}
    types = brief.get('type') if isinstance(brief.get('type'), dict) else {}
    source_text, product_title = str(source_text or ''), str(product_title or '')
    src_power = server._light_spec_claims(source_text + ' ' + product_title) & server._LIGHT_POWER_CLAIMS
    brief_power = ({'socket': 'stopcontact', 'mains': 'stopcontact', 'rechargeable': 'oplaadbaar',
                    'battery': 'oplaadbaar', 'solar': 'solar'}.get(str(brief.get('power') or '').lower(), '')
                   if src_power else '')
    feats = brief.get('features') if isinstance(brief.get('features'), list) else []
    out = ' '.join([source_text, product_title, str(product_type or ''),
                    ' '.join(str(types.get(k) or '') for k in ('nl', 'de', 'com')),
                    str(brief.get('what') or ''), ' '.join(str(f) for f in feats), brief_power])
    if server._light_spec_claims(out) & {'oplaadbaar', 'solar'}:
        out += ' draadloos'
    return out


SRC_EN = ('Rechargeable LED sensor light. No drilling needed: it sticks on with tape. '
          'Up to 8 hours of light per charge, charges by USB-C.')
SRC_NL_WEAK = ('Sfeervolle LED-wandlamp voor de trap. Laad hem op via USB-C en hij geeft tot 8 uur licht. '
               'Geen boren nodig: plak hem op met tape.')
OURS_POWER_NL = 'Een oplaadbare lamp met sensor, draadloos op te hangen. Brandt tot 8 uur.'


@pytest.mark.parametrize('src, title, what, feats', [
    (SRC_EN, 'Sensor light', 'Een oplaadbare wandlamp.', ['Geen boren nodig', '8 uur brandtijd', 'Oplaadbaar via USB-C']),
    (SRC_EN, 'Sensor light', 'Een oplaadbare wandlamp.', ['Zonder snoer', '8 uur licht', 'Draadloos te plaatsen']),
    (SRC_EN, 'Sensor light', 'Een oplaadbare wandlamp.', ['Geen boren nodig', 'Tot 8 uur licht', 'Oplaadbaar via USB-C']),
    (SRC_EN, 'Sensor light', 'Een oplaadbare wandlamp.',
     ['Geen boren nodig', '8 uur brandtijd per lading', 'Oplaadbaar via USB-C']),
    (SRC_NL_WEAK, 'LED wall light', 'Een LED-wandlamp voor de trap.',
     ['Geen boren nodig', '8 uur brandtijd', 'Oplaadbaar via USB-C']),
    (SRC_EN, 'Sensor light', 'Een oplaadbare wandlamp.', ['Geen kabels', 'Tot 8 uur', 'Oplaadbaar']),
])
def test_a_run_time_feature_between_a_negation_and_a_power_word_contradicts_nothing(src, title, what, feats):
    brief = {'power': 'rechargeable', 'features': feats, 'what': what}
    source = server._light_claim_source(src, title, 'Wandlamp', brief)
    assert str(source) == main_claim_source(src, title, 'Wandlamp', brief)
    assert not [c for c in server._light_spec_claims(source) if c.startswith('not:')]
    data = {'source_text': src, 'product_title': title, 'product_type': 'Wandlamp', 'brief': brief}
    report = server._light_claim_report(data, {'nl': {'description': OURS_POWER_NL}}).get('nl') or {}
    assert report.get('conflicting', []) == []


SRC_TRAILING = ('Rechargeable LED wall light with motion sensor. Charges by USB-C. No drilling needed, '
                'it sticks on with tape. Up to 8 hours of light per charge.')


@pytest.mark.parametrize('feats', [
    ['Bewegingssensor', 'Oplaadbaar via USB-C', 'Geen boren nodig', '8 uur brandtijd'],
    ['Bewegingssensor', 'Oplaadbaar via USB-C', 'Zonder boren', 'Tot 8 uur brandtijd'],
    ['Bewegingssensor', 'Oplaadbaar via USB-C', 'Geen boren nodig', 'Tot 8 uur brandtijd'],
    ['Bewegingssensor', 'Oplaadbaar via USB-C', 'Geen boren nodig', '8 uur brandtijd per lading'],
])
def test_a_trailing_run_time_feature_before_the_power_word_contradicts_nothing(feats):
    data = {'source_text': SRC_TRAILING, 'product_title': 'LED wall light', 'product_type': 'Wandlamp',
            'brief': {'power': 'rechargeable', 'features': feats, 'what': 'Een oplaadbare wandlamp met sensor.'}}
    ours = {'nl': {'description': 'Een oplaadbare LED-wandlamp met bewegingssensor. Laad hem op via USB-C. '
                                  'Plak hem op, zonder boren. Hij brandt tot 8 uur.'},
            'de': {'description': 'Eine wiederaufladbare LED-Wandleuchte mit Bewegungsmelder.'},
            'com': {'description': 'A rechargeable LED wall light with a motion sensor.'}}
    report = server._light_claim_report(data, ours)
    assert all(not (v or {}).get('conflicting') for v in report.values())
    assert not (report.get('nl') or {}).get('unverified')       # '8 hours of light' verifies 'brandt tot 8 uur'


@pytest.mark.parametrize('src, feats', [
    (SRC_NL_WEAK, ['Geen boren nodig', '8 uur brandtijd', 'Oplaadbaar via USB-C']),
    (SRC_NL_WEAK, ['Oplaadbaar via USB-C', '8 uur brandtijd', 'Geen boren nodig']),
    ('Rechargeable LED wall light for the stairs. No drilling needed: it sticks on with tape. '
     'Up to 8 hours of light per charge, charges by USB-C.', ['Geen boren nodig', '8 uur brandtijd', 'Oplaadbaar via USB-C']),
])
def test_generate_keeps_a_true_power_word_with_a_run_time_feature(open_routes, monkeypatch, src, feats):
    """No correction retry that tells the writer to drop 'oplaadbaar' (it obeys)."""
    import anthropic

    first = {'description': 'Een oplaadbare LED-wandlamp voor de trap. Plak hem op met tape, zonder boren. '
                            'Laad hem op via USB-C en hij brandt tot 8 uur.',
             'meta_description': 'Oplaadbare LED-wandlamp voor de trap.', 'm_title_specs': 'LED-wandlamp'}
    obeyed = {'description': 'Een LED-wandlamp voor de trap. Plak hem op met tape, zonder boren. Hij brandt tot 8 uur.',
              'meta_description': 'LED-wandlamp voor de trap.', 'm_title_specs': 'LED-wandlamp'}
    calls = []

    class Msg:
        stop_reason = 'end_turn'

        def __init__(self, txt):
            self.content = [type('B', (), {'type': 'text', 'text': txt})()]

    class Fake:
        def __init__(self, **k):
            self.messages = self

        def with_options(self, **k):
            return self

        def create(self, **k):
            p = k['messages'][0]['content']
            calls.append(p)
            return Msg(json.dumps(obeyed if 'CORRECTIE' in p else first))

    monkeypatch.setattr(anthropic, 'Anthropic', Fake)
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    with server.app.test_client() as c:
        g = c.post('/api/lighting/generate', json={
            'store': 'nl', 'product_name': 'Lumo', 'product_title': 'LED wall light', 'product_type': 'Wandlamp',
            'source_text': src, 'brief': {'family': 'wall', 'power': 'rechargeable', 'features': feats,
                                          'what': 'Een LED-wandlamp voor de trap.'},
            'keywords': [], 'skip_language_pass': True}).get_json()
    assert len(calls) == 1 and 'oplaadbare' in g['description']
    assert g['conflicting_claims'] == [] and not g.get('claim_mismatch')


NEGATIONS = ['Geen boren nodig', 'Geen stopcontact nodig', 'Zonder kabels', 'Geen snoeren', 'Geen kabels nodig',
             'Geen installatie nodig', 'Zonder boren te monteren', 'Geen elektricien nodig', 'Zonder gereedschap',
             'Geen gedoe met kabels', 'Geen gaten boren', 'Niet dimbaar', 'Kein Akku nötig', 'No batteries needed']
RUN_TIMES = ['8 uur brandtijd', 'Tot 8 uur brandtijd', '8 uur licht', 'Tot 8 uur licht', 'Brandduur tot 8 uur',
             'Oplaadtijd 3 uur', '8 uur', 'Tot 10 uur', 'Brandt tot 8 uur', '8 uur op één lading',
             'Tot 3 maanden op één lading', 'Volledig opgeladen in 3 uur', 'Brandtijd 6-8 uur', 'Timer van 6 uur',
             '8H', 'bis zu 12 Std.', '30 dagen niet goed, geld terug']
SPECS = ['Oplaadbaar via USB-C', 'Oplaadbare batterij', 'Draadloos', 'Draadloos te plaatsen', 'Bewegingssensor',
         'Dimbaar in 3 standen', 'Dimbaar', 'Waterdicht IP65', 'Schemersensor', 'USB-C oplaadbaar',
         'Met bewegingssensor', 'Ingebouwde accu', 'Accu van 2000 mAh', 'Sensor schakelt automatisch', 'Stekkerlamp',
         'Warm wit licht', '2700K', 'E27-fitting', '7 W', 'Solar']
SOURCES = ['LED wall light.', 'Rechargeable LED wall light.', 'Solar LED wall light.',
           'Plug-in LED wall light, plugs into a wall socket.', SRC_EN, SRC_NL_WEAK]


def test_any_brief_keeps_every_claim_but_a_run_time_as_on_main():
    """Seeded random briefs: the claim source is main's string, so every claim but
    a run time is main's, in the claim source and in the check of our copy."""
    rnd = random.Random(103)
    copies = [OURS_POWER_NL, 'Dimbaar en waterdicht, IP65, 7 W.', 'Geen stopcontact nodig: oplaadbaar en draadloos.',
              'Brandt tot 8 uur, in 3 uur opgeladen.']
    for _ in range(400):
        feats = rnd.sample(NEGATIONS + RUN_TIMES + SPECS, rnd.randint(0, 6))
        brief = {'features': feats, 'what': rnd.choice(['', 'Een wandlamp.', 'Een oplaadbare wandlamp, 8 uur licht.']),
                 'power': rnd.choice(['', 'rechargeable', 'solar', 'socket', 'battery']),
                 'type': {'nl': rnd.choice(['Wandlamp', 'Wandlamp 6H', '']), 'de': '', 'com': ''}}
        src, title = rnd.choice(SOURCES), rnd.choice(['Sensor light', 'LED wall light 8H', ''])
        ptype = rnd.choice(['', 'Wandlamp', 'Wandlamp 12 uur'])
        source = server._light_claim_source(src, title, ptype, brief)
        main = main_claim_source(src, title, ptype, brief)
        assert str(source) == main, brief
        for copy in copies:
            got = server._light_claim_check(copy, source, False) or {}
            ref_unv = [c for c in server._light_unverified_claims(copy, main) if not c.startswith('dur:')]
            ref_conf = [c for c in server._light_spec_conflicts(copy, main) if c != 'not:stopcontact']
            assert [c for c in got.get('unverified', []) if not c.startswith('dur:')] == ref_unv
            assert got.get('conflicting', []) == ref_conf


# ── review round 3: 'free of charge' and 'levertijd' ─────────────────────────

@pytest.mark.parametrize('source', [
    'Returns are free of charge within 30 days.',
    'Return it within 30 days, free of charge.',
    'You can return the product free of charge within 30 days.',
    'Delivery takes 2-4 days and is free of charge.',
    'Shipping is free of charge and takes 2-4 days.',
    'Retours à notre charge sous 30 jours.',
    'Returns within 30 days at no extra charge.',
    'Free returns within 30 days.',
])
def test_free_of_charge_is_no_battery_word(source):
    assert server._light_source_durations(source) == set()


@pytest.mark.parametrize('source, want', [
    ('Up to 10 hours of light on one charge.', {'dur:10h'}),
    ('Lasts up to 12 hours per charge.', {'dur:12h'}),
    ('Charging time: 3-4H', {'dur:3h', 'dur:4h'}),
    ('Temps de charge : 3 heures', {'dur:3h'}),
    ('La recharge prend environ 4 à 5 heures.', {'dur:4h', 'dur:5h'}),
    ('Up to 8 hours without charging.', {'dur:8h'}),
])
def test_charge_in_its_battery_sense_still_counts(source, want):
    assert server._light_source_durations(source) == want


def test_a_free_of_charge_returns_block_on_the_page_verifies_nothing():
    page = ('Motion Sensor Light Bar\n€24.95\nAdd to cart\nWireless LED light bar with a motion sensor. Rechargeable '
            'via USB-C.\nShipping & Returns\nWe ship within 24 hours. Returns are free of charge within 30 days.')
    report = server._light_claim_report(
        {'source_text': page, 'product_title': 'Motion Sensor Light Bar', 'product_type': '',
         'brief': {'power': 'rechargeable'}},
        {'com': {'description': 'Lasts up to 30 days on one charge.'}})
    assert 'dur:30d' in (report.get('com') or {}).get('unverified', [])


@pytest.mark.parametrize('source, want', [
    ('Brandtijd: tot 8 uur Levertijd: 24 uur', {'dur:8h'}),
    ('Oplaadbaar via USB-C, levertijd 2-4 dagen.', set()),
    ('Accu 1800 mAh Laadtijd 3 uur Brandtijd tot 8 uur Levertijd 2-4 dagen', {'dur:3h', 'dur:8h'}),
])
def test_levertijd_is_shop_talk(source, want):
    assert server._light_source_durations(source) == want


# ── review round 3: every rule of _light_dur_is_run_time has a test that pins it ──

def test_a_title_that_talks_shop_verifies_no_run_time():
    report = server._light_claim_report(
        {'source_text': 'Kabellose LED-Lichtleiste mit Bewegungsmelder, magnetische Montage.',
         'product_title': 'LED Lichtleiste 24h Versand', 'product_type': '', 'brief': {}},
        {'de': {'description': 'Leuchtet bis zu 24 Stunden.'}})
    assert 'dur:24h' in (report.get('de') or {}).get('unverified', [])


@pytest.mark.parametrize('source, want', [
    # days, weeks and months after 'after/na' or before 'ago' are how long someone had it
    ('Na 3 maanden brandt hij nog steeds elke avond.', set()),
    ('Battery bought 3 months ago, still fine.', set()),
    # light right after the duration, but a shop word in between
    ('Free shipping. 30 days return Lighting for every room.', set()),
    ('30 dagen retour verlichting voor elke kamer.', set()),
    # a shop word right before the run-time word
    ('Delivery duration: 3-5 days', set()),
    # the run-time word more than six words away
    ('Akku-Tischleuchte aus Eichenholz mit warmem Licht für Terrasse und Garten 30 Tage', set()),
    # light right after the duration, nothing else
    ('Geniet van 8 uur licht.', {'dur:8h'}),
])
def test_each_run_time_rule_is_pinned(source, want):
    assert server._light_source_durations(source) == want
