# -*- coding: utf-8 -*-
"""Home Decor: what kind of lamp, how it is powered, in which language, whose name.

venek, 2026-12-02: the product type and the name are filled in from the competitor's
page. What code reads from loose words must be about THE LAMP: 'free of charge',
'USB ports for your phone' and 'remote (batteries not included)' once made wired
lamps "Oplaadbare ...", and that word allows the copy to say it too. Every case here
went wrong, or nearly, in the review of that day."""
import pytest

import server


def read(family, text='', title='', power='unknown', words=(), typed=''):
    return server._light_brief_guard({'family': family, 'type': dict(zip(('nl', 'de', 'com'), words)), 'power': power},
                                     typed, f'{text} {title}', title)


def prefix(b):
    return server._light_prefix_for(b)[0]


# ── the power ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize('family, text, title, want', [
    ('pendant', 'Pendant light in solid oak. Delivered free of charge within 3 days.', '', ('unknown', '', 'Hanglamp', None)),
    ('pendant', 'Pendant light in solid oak. Delivered free of charge with every order.', '', ('unknown', '', 'Hanglamp', None)),
    ('pendant', 'Pendant light in oak. your card is charged when we ship', '', ('unknown', '', 'Hanglamp', None)),
    ('table', 'Table lamp. Shipping charges are calculated at checkout.', '', ('unknown', '', 'Tafellamp', None)),
    ('table', 'Bedside lamp with a cable and two USB ports for charging your phone.', '', ('unknown', '', 'Tafellamp', None)),
    ('table', 'Bedside lamp. Charge your phone wirelessly on the base.', '', ('unknown', '', 'Tafellamp', None)),
    ('table', 'Desk lamp with wireless charging pad. 1.5 m cable.', '', ('unknown', '', 'Tafellamp', None)),
    ('wall', 'Wall light in brass. Comes with a remote control (batteries not included).', '', ('unknown', '', 'Wandlamp', None)),
    ('wall', 'Wall light. Remote control requires 2 AAA batteries.', '', ('unknown', '', 'Wandlamp', None)),
    ('wall', 'Wall light. Needs 2 AAA batteries for the remote control.', '', ('unknown', '', 'Wandlamp', None)),
    ('outdoor', 'Outdoor light for the wall. Unlike solar lights it always works.', '', ('unknown', '', 'Buitenlamp', None)),
    ('wall', 'A wall light in the shape of a solar eclipse.', 'Eclipse', ('unknown', '', 'Wandlamp', None)),
    ('table', 'Table lamp. Geen zonnepaneel nodig.', '', ('unknown', '', 'Tafellamp', None)),
    ('table', 'Weight: 450 g\n3 colour temperatures', '', ('unknown', '', 'Tafellamp', None)),
    ('table', 'Suitable for G9 and E27 bulbs', '', ('mains', '', 'Tafellamp', '')),
    ('wall', 'Battery operated wall light with remote control (batteries not included).', '',
     ('battery', 'battery', 'Draadloze wandlamp', 'LUNIFY')),
    ('wall', 'Works on USB or 3 AA batteries.', '', ('battery', 'battery', 'Draadloze wandlamp', 'LUNIFY')),
    ('table', 'Remote control included • Battery powered: runs for 3 to 6 months on batteries, no outlet hunting', '',
     ('battery', 'battery', 'Draadloze tafellamp', 'AMBIENTIFY')),
    ('table', 'A long battery life, so no worry about recharging. Power: AAA batteries', '',
     ('battery', 'battery', 'Draadloze tafellamp', 'AMBIENTIFY')),
    ('table', 'Charge it via USB-C. Lasts 8 hours.', '', ('rechargeable', 'rechargeable', 'Oplaadbare tafellamp', 'AMBIENTIFY')),
    ('table', 'Gemakkelijk op te laden via USB.', '', ('rechargeable', 'rechargeable', 'Oplaadbare tafellamp', 'AMBIENTIFY')),
    ('table', 'USB-C charging cable included', '', ('rechargeable', 'rechargeable', 'Oplaadbare tafellamp', 'AMBIENTIFY')),
    ('table', 'De lithium batterij is volledig opgeladen in 3 uur', '',
     ('rechargeable', 'rechargeable', 'Oplaadbare tafellamp', 'AMBIENTIFY')),
    ('table', 'Draadloos, met een USB type C-kabel voor opladen, zonder te zoeken naar stopcontacten in de buurt', '',
     ('rechargeable', 'rechargeable', 'Oplaadbare tafellamp', 'AMBIENTIFY')),
    ('table', 'Built-in 2000 mAh', '', ('rechargeable', 'rechargeable', 'Oplaadbare tafellamp', 'AMBIENTIFY')),
    ('outdoor', 'Place it in the garden.', 'Solar Garden Light', ('solar', 'solar', 'Solar tuinlamp', 'SOLARIFY')),
    ('outdoor', 'With a 2 W solar panel on top.', 'Garden Light Elsa', ('solar', 'solar', 'Solar tuinlamp', 'SOLARIFY')),
    ('outdoor', 'Stromversorgung: Solaraufladung', '', ('solar', 'solar', 'Solar tuinlamp', 'SOLARIFY')),
    ('string', 'LED-slinger met zonnelader (2 m)', '', ('solar', 'solar', 'Solar lichtsnoer', 'SOLARIFY')),
])
def test_the_power_comes_from_words_about_the_lamp(family, text, title, want):
    b = read(family, text, title)
    assert (b['power'], b['power_proven'], b['product_types']['nl'], prefix(b)) == want


def test_another_lamp_on_the_page_proves_nothing():
    b = read('table', 'Tafellamp met snoer. You may also like: Rechargeable wall light, 2000 mAh')
    assert b['power'] != 'rechargeable' and b['power_proven'] == ''


@pytest.mark.parametrize('said, text, want', [
    ('rechargeable', 'USB-C charging, 8 hours of light.', 'rechargeable'),
    ('rechargeable', 'Laadt op via USB-C in 3 uur.', 'rechargeable'),
    ('rechargeable', 'Built-in lithium battery, up to 40 hours.', 'rechargeable'),
    ('rechargeable', 'Akkutischlampe mit 8 Stunden Laufzeit.', 'rechargeable'),
    ('rechargeable', 'Mit wiederaufladbarem Akku', 'rechargeable'),
    ('rechargeable', 'Cordless light, up to 8 hours on one charge', 'cordless'),
    ('cordless', 'Cordless light', 'cordless'),
    ('cordless', 'A light', ''),
    ('rechargeable', 'Werkt op 3 AA-batterijen, niet oplaadbaar', ''),
    ('battery', 'Werkt op 3 AA-batterijen, niet oplaadbaar', 'battery'),
    ('rechargeable', 'Works on 3 AA batteries, not rechargeable', ''),
    ('rechargeable', 'Diese Lampe kommt ohne Akku', ''),
    ('rechargeable', 'Eine akkurate Verarbeitung', ''),
    ('solar', 'A lamp like a solar system', 'solar'),            # the reader says so and the word is there
    ('solar', 'A lamp for the garden', ''),
    ('mains', 'Rechargeable', ''),
])
def test_what_the_reader_says_must_stand_on_the_page(said, text, want):
    assert server._light_proven_power(said, text) == want


def test_a_lamp_outside_the_table_gets_no_power_nobody_proved():
    words = ('oplaadbare sterrenprojector', 'Akku-Sternenprojektor', 'rechargeable star projector')
    b = read('other', 'A star projector for the bedroom', 'Star projector', 'rechargeable', words)
    assert b['product_types'] == {'nl': 'Sterrenprojector', 'de': 'Sternenprojektor', 'com': 'Star projector'}
    assert b['type'] == {'nl': 'sterrenprojector', 'de': 'Sternenprojektor', 'com': 'star projector'}      # the writer's words
    b = read('other', 'A rechargeable star projector for the bedroom', 'Star projector', 'rechargeable', words)
    assert b['product_types'] == {'nl': 'Oplaadbare sterrenprojector', 'de': 'Akku-Sternenprojektor',
                                  'com': 'Rechargeable star projector'}


@pytest.mark.parametrize('typed, said, want', [
    ('Oplaadbare tafellamp', 'mains', 'rechargeable'), ('Draadloze wandlamp', 'mains', 'cordless'),
    ('Draadloze wandlamp', 'rechargeable', 'rechargeable'), ('Draadloze wandlamp', 'battery', 'battery'),
    ('Solar wandlamp', 'rechargeable', 'solar'), ('Bedrade tafellamp', 'rechargeable', 'mains'),
    ('Kabelgebundene Tischlampe', 'battery', 'mains'), ('Tafellamp', 'mains', 'mains'), ('Wandlamp', 'rechargeable', 'rechargeable'),
    ('Stekkerlamp', 'unknown', 'socket'), ('Oplaadbare sterrenprojector', 'mains', 'rechargeable'),
    ('Sterrenprojector', 'mains', 'mains'), ('Akkurate Tischlampe', 'mains', 'mains'),
])
def test_the_typed_power_wins_from_the_reader(typed, said, want):
    assert read('table', 'x', power=said, typed=typed)['power'] == want                       # Re-read
    assert server._light_brief_as_typed({'family': 'table', 'power': said}, {'nl': typed})['power'] == want     # without it


def test_a_lamp_without_a_cable_has_the_prefix_for_it():
    assert prefix({'family': 'wall', 'power': 'cordless'}) == 'LUNIFY'
    assert prefix({'family': 'table', 'power': 'cordless'}) == 'AMBIENTIFY'
    assert server._light_power_conflict('wandlamp met stekker', 'cordless') is True
    assert server._light_power_conflict('draadloze wandlamp', 'cordless') is False


# ── the kind of lamp ─────────────────────────────────────────────────────────

@pytest.mark.parametrize('family, words, text, power, want', [
    ('table', ('nachtlampje', 'Nachttischlampe', 'bedside lamp'), 'A rechargeable bedside lamp', 'rechargeable',
     ('table', 'Oplaadbare tafellamp', 'Akku-Tischlampe', 'Rechargeable table lamp', 'AMBIENTIFY')),
    ('ceiling', ('plafondlamp met nachtlampje', 'Deckenleuchte mit Nachtlicht', 'ceiling light with night light'), 'A ceiling light',
     'mains', ('ceiling', 'Plafondlamp', 'Deckenleuchte', 'Ceiling light', '')),
    ('night', ('nachtlampje', 'Nachtlicht', 'night light'), 'A rechargeable night light', 'rechargeable',
     ('night', 'Oplaadbaar nachtlampje', 'Akku-Nachtlicht', 'Rechargeable night light', 'AMBIENTIFY')),
    ('portable', ('nachtlampje', 'Nachtlicht', 'night light'), 'A rechargeable night light', 'rechargeable',
     ('night', 'Oplaadbaar nachtlampje', 'Akku-Nachtlicht', 'Rechargeable night light', 'AMBIENTIFY')),
    ('mood', ('nachtlampje', 'Nachtlicht', 'night light'), 'Soft night light. Rechargeable by USB-C, no cords', 'rechargeable',
     ('night', 'Oplaadbaar nachtlampje', 'Akku-Nachtlicht', 'Rechargeable night light', 'AMBIENTIFY')),
    ('plugin', ('nachtlampje', 'Nachtlicht', 'night light'), 'Plug it in the wall socket', 'socket',
     ('plugin', 'Stekkerlamp', 'Steckdosenlampe', 'Plug-in light', 'PLUGIFY')),
    ('other', ('nachtlampje', 'Nachtlicht', 'night light'), 'Plug it in the wall', 'socket',
     ('plugin', 'Stekkerlamp', 'Steckdosenlampe', 'Plug-in light', 'PLUGIFY')),
    ('wall', ('stekker-wandlamp', 'Stecker-Wandleuchte', 'plug-in wall light'), 'turns any outlet into a wall sconce', 'socket',
     ('plugin', 'Stekkerlamp', 'Steckdosenlampe', 'Plug-in light', 'PLUGIFY')),
    ('portable', ('draagbare lamp', 'tragbare Lampe', 'portable light'), 'A rechargeable portable light', 'rechargeable',
     ('portable', 'Oplaadbare lamp', 'Akku-Lampe', 'Rechargeable lamp', 'AMBIENTIFY')),
    ('outdoor', ('buitenlamp', 'Außenleuchte', 'portable light'), 'An outdoor lantern, a portable light', 'unknown',
     ('outdoor', 'Buitenlamp', 'Außenleuchte', 'Outdoor light', None)),
])
def test_the_kind_of_lamp(family, words, text, power, want):
    b = read(family, text, power=power, words=words)
    assert (b['family'], *b['product_types'].values(), prefix(b)) == want


def test_the_search_words_of_a_night_light_stay():
    b = server._light_brief_guard({'family': 'table', 'type': {'nl': 'nachtlampje'}, 'power': 'rechargeable', 'search_terms': {
        'nl': ['nachtlampje', 'bedlampje kind', 'nachtlampje kind', 'hanglamp']}}, '', 'Rechargeable night light', '')
    assert b['search_terms'] == {'nl': ['nachtlampje', 'bedlampje kind', 'nachtlampje kind']} and b['terms_dropped'] == ['hanglamp']


@pytest.mark.parametrize('keyword, kind, other', [
    ('tuinverlichting', 'Solar lichtsnoer', False), ('solar tuinverlichting', 'Solar lichtsnoer', False),
    ('solar lights', 'Solar string lights', False), ('garden lights', 'Solar string lights', False),
    ('outdoor lights', 'String lights', False), ('gartenleuchten', 'Solar-Lichterkette', False),
    ('buitenlamp', 'Campinglamp', False), ('buitenlamp', 'Lichtslinger', False), ('hanglamp', 'Solar lichtsnoer', True),
    ('tafellamp', 'Campinglamp', True), ('buitenlamp', 'Wandlamp', True), ('tuinlamp', 'Spot', True),
    ('nachtlampje', 'Stekkerlamp', False), ('nachtlampje', 'Tafellamp', False), ('nachtlampje', 'Hanglamp', True),
    ('hanglamp', 'Nachtlampje', True), ('wandlamp', 'Nachtlampje', False), ('plug in night light', 'Plug-in lamp', False),
    ('nachtlampje stopcontact', 'Nachtlampje', False), ('nachtlicht steckdose', 'Steckdosenlampe', False),
])
def test_is_this_keyword_about_another_kind_of_lamp(keyword, kind, other):
    assert server._light_type_conflict(keyword, kind) is other


def test_ordinary_words_in_the_copy_are_not_another_lamp():
    found = server._light_type_words_in
    assert found('Mooie tuinverlichting. Deze Gartenleuchte, solar lights.', exclude={'string'}) == []
    assert found('Neem hem mee als campinglamp', exclude={'table'}) == []
    assert found('A comfortable light, an adjustable light', exclude={'ceiling'}) == []


@pytest.mark.parametrize('title, hints, text, want', [
    ('Nora Table Lamp', {'tags': ['night light']}, '', 'table'),
    ('Nora Table Lamp', {'tags': ['Wall light', 'Floor lamp', 'Pendant light']}, '', 'table'),
    ('Nora', {'tags': ['Wall light', 'Floor lamp', 'Pendant light']}, 'A table lamp for your desk', 'table'),
    ('Nora', {'product_type': 'Desk lamps'}, 'A table lamp', 'desk'),
    ('Nora rechargeable lamp', {'product_type': 'Table lamp'}, '', 'table'),
    ('Cordless lamp', {}, '', 'portable'),
])
def test_without_claude_the_title_goes_first_and_the_shops_labels_last(title, hints, text, want):
    assert server._light_brief_from_words(text, title, hints, '')['family'] == want


def test_without_claude_a_loose_word_is_not_a_lamp():
    assert server._light_brief_from_words('A comfortable light for your reading corner. Battery powered.', 'x', {}, '') is None


# ── one typed word, three languages ──────────────────────────────────────────

@pytest.mark.parametrize('typed, want', [
    ('Oplaadbaar nachtlampje', ('Oplaadbaar nachtlampje', 'Akku-Nachtlicht', 'Rechargeable night light')),
    ('Akku-Nachtlicht', ('Oplaadbaar nachtlampje', 'Akku-Nachtlicht', 'Rechargeable night light')),
    ('Nachtlampje met stekker', ('Nachtlampje met stekker', 'Steckdosenlampe', 'Plug-in light')),
    ('Nachtlicht für die Steckdose', ('Stekkerlamp', 'Nachtlicht für die Steckdose', 'Plug-in light')),
    ('Plug-in night light', ('Stekkerlamp', 'Steckdosenlampe', 'Plug-in night light')),
    ('Plafondlamp met nachtlicht', ('Plafondlamp met nachtlicht', 'Deckenleuchte', 'Ceiling light')),
    ('Portable lamp', ('Draagbare lamp', 'Tragbare Lampe', 'Portable lamp')),
    ('Tragbare Lampe', ('Draagbare lamp', 'Tragbare Lampe', 'Portable lamp')),
    ('Akku-Leuchte', ('Oplaadbare lamp', 'Akku-Leuchte', 'Rechargeable lamp')),
    ('LED-Streifen', ('Ledstrip', 'LED-Streifen', 'LED strip')), ('Hängeleuchte', ('Hanglamp', 'Hängeleuchte', 'Pendant light')),
    ('Bureaulamp met draadloze oplader', ('Bureaulamp met draadloze oplader', 'Schreibtischlampe', 'Desk lamp')),
    ('Wireless charging desk lamp', ('Bureaulamp', 'Schreibtischlampe', 'Wireless charging desk lamp')),
    ('Tafellamp met draadloze afstandsbediening', ('Tafellamp met draadloze afstandsbediening', 'Tischlampe', 'Table lamp')),
    ('Zonnebloem tafellamp', ('Zonnebloem tafellamp', 'Tischlampe', 'Table lamp')),
    ('Wandlamp niet oplaadbaar', ('Wandlamp niet oplaadbaar', 'Wandleuchte', 'Wall light')),
    ('tafellamp zonder batterijen', ('Tafellamp zonder batterijen', 'Tischlampe', 'Table lamp')),
    ('Tafellamp met accu', ('Tafellamp met accu', 'Akku-Tischlampe', 'Rechargeable table lamp')),
    ('Aufladbare Tischlampe', ('Oplaadbare tafellamp', 'Aufladbare Tischlampe', 'Rechargeable table lamp')),
    ('herlaadbare tafellamp', ('Herlaadbare tafellamp', 'Akku-Tischlampe', 'Rechargeable table lamp')),
    ('schnurlose Tischlampe', ('Draadloze tafellamp', 'Schnurlose Tischlampe', 'Cordless table lamp')),
    ('kabellose tischlampe', ('Draadloze tafellamp', 'Kabellose Tischlampe', 'Cordless table lamp')),
    ('Akkurate Tischlampe', ('Tafellamp', 'Akkurate Tischlampe', 'Table lamp')),
    ('Outdoor wandlamp', ('Outdoor wandlamp', 'Wandleuchte', 'Wall light')),
    ('Outdoor Wandleuchte', ('Wandlamp', 'Outdoor Wandleuchte', 'Wall light')),
    ('Portable tafellamp', ('Portable tafellamp', 'Tischlampe', 'Table lamp')),
    ('bedside lamp', ('Tafellamp', 'Tischlampe', 'Bedside lamp')), ('hanging lamp', ('Hanglamp', 'Pendelleuchte', 'Hanging lamp')),
    ('camping lantern', ('Campinglamp', 'Campinglampe', 'Camping lantern')),
    ('Tischlampen', ('Tafellamp', 'Tischlampen', 'Table lamp')), ('Stehlampen', ('Vloerlamp', 'Stehlampen', 'Floor lamp')),
    ('Stimmungslicht', ('Sfeerlamp', 'Stimmungslicht', 'Mood lamp')), ('Tafellampen', ('Tafellampen', 'Tischlampe', 'Table lamp')),
    ('Steckerlicht', ('Stekkerlamp', 'Steckerlicht', 'Plug-in light')), ('book lamp', ('Leeslamp', 'Leselampe', 'Book lamp')),
    ('lichtsnoer op batterijen', ('Lichtsnoer op batterijen', 'Batterie-Lichterkette', 'Battery string lights')),
    ('staande lamp', ('Staande lamp', 'Stehlampe', 'Floor lamp')), ('Spot', ('Spot', 'Strahler', 'Spotlight')),
    ('Chandelier', ('Kroonluchter', 'Kronleuchter', 'Chandelier')),
])
def test_one_typed_word_fills_the_other_languages(typed, want):
    assert tuple(server._light_types_from_word(typed)['types'].values()) == want


@pytest.mark.parametrize('typed', ['colour changing lamp', 'comfortable light', 'adjustable light', 'suitable lamp'])
def test_the_end_of_an_ordinary_word_is_not_a_lamp(typed):
    assert server._light_types_from_word(typed) is None


def test_the_box_it_was_typed_in_decides_the_language():
    for box, i in (('nl', 0), ('de', 1), ('com', 2)):
        assert tuple(server._light_types_from_word('Outdoor wandlamp', box)['types'].values())[i] == 'Outdoor wandlamp'


def test_the_table_can_read_every_word_it_writes():
    for fam, rows in server._LIGHT_TYPE_WORDS.items():
        for words in rows.values():
            for st, w in zip(('nl', 'de', 'com'), words):
                got = server._light_types_from_word(w, st)
                assert got and got['types'][st] == w, (fam, st, w, got)


# ── the other shop's name ────────────────────────────────────────────────────

@pytest.mark.parametrize('name, want', [
    ('AuraLight', 'AuraLight'), ('NovaLamp', 'NovaLamp'), ('The Nora', 'Nora'), ('De Nora', 'Nora'), ('LED Nora', 'Nora'),
    ('My Nora', 'Nora'), ('SolarLight Pro', 'SolarLight Pro'), ('Nora Cordless Table Lamp', 'Nora'),
    ('OLVA™ Stekkerlamp met bewegingssensor', 'OLVA'), ('Stekkerlamp met bewegingssensor', ''), ('2x Bexley', 'Bexley'),
    ('LED', ''), ('Nachtlampje', ''), ('Crystal Lamp', ''), ('Modern Minimalist Lamp', ''),
])
def test_the_name_of_their_lamp(name, want):
    assert server._light_name_core(name, True) == want


@pytest.mark.parametrize('vendor, domain, want', [
    ('Tafellampen', 'wandlamp.example', []), ('', 'nachtlamp.example', []), ('', 'tischlampe.example', []), ('', 'gezellig.example', []),
    ('Lampenwonder', 'www.lampenwonder.example', ['Lampenwonder']), ('', 'lampenwonder.example', ['lampenwonder']),
    ('Glowhouse', 'glowhouse.example', ['Glowhouse']),
])
def test_a_plain_lamp_word_is_nobodys_name(vendor, domain, want):
    assert server._light_source_names({'names': {}}, {'vendor': vendor, 'domain': domain}, 'x', 'y') == want


def test_a_name_with_pro_behind_it_is_also_found_without():
    names = server._light_source_names({'names': {'model': 'Nora Pro', 'brand': 'Cozyhome'}}, {}, 'De Nora Pro van Cozyhome', 'Nora Pro')
    assert names == ['Nora Pro', 'Nora', 'Cozyhome']
    assert server._light_source_name_hits('De Nora staat overal mooi', names) == ['Nora']
