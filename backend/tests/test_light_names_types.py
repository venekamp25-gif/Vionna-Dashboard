# -*- coding: utf-8 -*-
"""Home Decor: the lamp name and the product type come from the page.

venek, 2026-12-02: "product naam genereren op basis van wat staat en type product,
product type veld invullen op basis van competitor beschrijving". A name is the web
address and the SKU, so 'free' means: all three stores were read and none has it."""
import json

import pytest

import server


class _FakeClient:
    """Stands in for Claude. An answer that is an Exception is raised."""
    answers = []
    prompts = []

    def __init__(self, api_key=None, **kw):
        self.messages = self

    def create(self, **kw):
        _FakeClient.prompts.append(kw['messages'][0]['content'])
        a = _FakeClient.answers.pop(0)
        if isinstance(a, Exception):
            raise a
        txt = a if isinstance(a, str) else json.dumps(a)
        return type('M', (), {'content': [type('T', (), {'text': txt})()]})()


@pytest.fixture()
def api(monkeypatch):
    monkeypatch.setattr(server, '_claude_client', lambda *a, **k: _FakeClient())
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')
    monkeypatch.setattr(server.time, 'sleep', lambda s: None)
    monkeypatch.setattr(server, '_LIGHT_CATALOG', {})
    monkeypatch.setattr(server, 'LIGHT_TOKENS', {st: {'shop': f'{st}.myshopify.com', 'token': 't'} for st in ('nl', 'de', 'com')})
    _FakeClient.answers, _FakeClient.prompts = [], []
    shelves = {'nl': [], 'de': [], 'com': []}
    reads = []

    def products(store, fields='id'):
        reads.append(store)
        if isinstance(shelves[store], Exception):
            raise shelves[store]
        return shelves[store]
    monkeypatch.setattr(server, '_light_products_all', products)

    def call(path, **body):
        with server.app.test_client() as c:
            r = c.post(f'/api/lighting/{path}', json=body)
        call.status = r.status_code
        return r.get_json()
    call.shelves, call.reads = shelves, reads
    return call


def on_shelf(*titles):
    return [{'id': i, 'title': t, 'handle': server._light_slug(t), 'status': 'active'} for i, t in enumerate(titles, 1)]


# ── the word per store ───────────────────────────────────────────────────────

def test_every_family_has_a_word_in_every_language():
    assert set(server._LIGHT_TYPE_WORDS) == set(server._LIGHT_TYPE_FAMILIES)
    for fam, rows in server._LIGHT_TYPE_WORDS.items():
        assert '' in rows, f'{fam} has no plain word'
        for power, words in rows.items():
            assert len(words) == 3 and all(w and w == w.strip() and w[0].isupper() for w in words), (fam, power)


@pytest.mark.parametrize('typed, want', [
    ('oplaadbare tafellamp', ('Oplaadbare tafellamp', 'Akku-Tischlampe', 'Rechargeable table lamp')),
    ('Draadloze wandlamp', ('Draadloze wandlamp', 'Kabellose Wandleuchte', 'Cordless wall light')),
    ('Akku-Tischlampe', ('Oplaadbare tafellamp', 'Akku-Tischlampe', 'Rechargeable table lamp')),
    ('wall light', ('Wandlamp', 'Wandleuchte', 'Wall light')),
    ('stekkerlamp', ('Stekkerlamp', 'Steckdosenlampe', 'Plug-in light')),
    ('Steckerlampe', ('Stekkerlamp', 'Steckerlampe', 'Plug-in light')),      # the operator's own word stays
    ('leeslamp', ('Leeslamp', 'Leselampe', 'Reading light')),
])
def test_one_typed_word_becomes_three(api, typed, want):
    got = api('type_words', word=typed)
    assert got['known'] is True and tuple(got['types'][s] for s in ('nl', 'de', 'com')) == want
    assert api.reads == [] and _FakeClient.prompts == [], 'a table look-up, no Claude and no Shopify'


@pytest.mark.parametrize('typed', ['', 'iets anders', 'waterval', 'x' * 500])
def test_a_word_that_is_not_in_the_table(api, typed):
    assert api('type_words', word=typed) == {'known': False}


@pytest.mark.parametrize('power, text, want', [
    ('rechargeable', 'Rechargeable by USB-C, 8 hours.', 'rechargeable'),
    ('rechargeable', 'Akku mit 2000 mAh', 'rechargeable'),
    ('rechargeable', 'Works on 3 AA batteries.', ''),          # a battery is not rechargeable
    ('battery', 'Works on 3 AA batteries.', 'battery'),
    ('rechargeable', 'A lovely cordless lamp.', 'cordless'),   # no wire, and nothing more than that
    ('solar', 'Charges in the sun with its solar panel.', 'solar'),
    ('solar', 'A nice garden lamp.', ''),
    ('rechargeable', 'A nice lamp.', ''),                      # the model says so, the page does not
])
def test_only_what_the_page_says_gets_into_the_type(power, text, want):
    assert server._light_proven_power(power, text) == want


@pytest.mark.parametrize('text, want', [
    ('USB- oder Batteriebetrieb (3x AA, nicht enthalten).', 'battery'), ('Rechargeable by USB-C', 'rechargeable'),
    ('Solar panel on top', 'solar'), ('Steek hem in het stopcontact.', 'socket'), ('E27 fitting', 'mains'),
    ('A nice lamp', 'unknown'), ('', 'unknown'),
])
def test_the_power_the_words_on_the_page_name(text, want):
    assert server._light_power_from_words(text) == want
    b = server._light_brief_guard({'family': 'mood', 'power': 'unknown'}, '', text)
    assert b['power'] == ('unknown' if not text else want)
    # What the reader did see stays.
    assert server._light_brief_guard({'family': 'mood', 'power': 'mains'}, '', text)['power'] == 'mains'


# ── reading the page ─────────────────────────────────────────────────────────

RAW = {'family': 'table', 'type': {'nl': 'tafellamp', 'de': 'Tischlampe', 'com': 'table lamp'}, 'what': 'Een tafellamp.',
       'placement': 'tafel', 'power': 'rechargeable', 'features': ['dimbaar'], 'search_terms': {},
       'names': {'brand': 'Glowhouse', 'model': 'Nora'}}
PAGE = dict(source_text='Meet Nora by Glowhouse. Rechargeable by USB-C, so no cords.', product_title='Nora table lamp')


def test_the_type_field_is_filled_from_the_page(api):
    _FakeClient.answers = [RAW]
    b = api('understand', **PAGE)
    assert b['product_types'] == {'nl': 'Oplaadbare tafellamp', 'de': 'Akku-Tischlampe', 'com': 'Rechargeable table lamp'}
    assert b['power_proven'] == 'rechargeable' and b['checked'] is True and b['note'] == ''
    assert b['source_names'] == ['Nora', 'Glowhouse'] and b['source_model'] == 'Nora'


def test_the_power_is_left_out_when_the_page_does_not_say_it(api):
    _FakeClient.answers = [RAW]
    b = api('understand', source_text='A lovely lamp for the dining table.', product_title='Nora table lamp')
    assert b['product_types']['nl'] == 'Tafellamp' and b['power_proven'] == ''


def test_what_the_operator_typed_stays(api):
    _FakeClient.answers = [RAW]
    b = api('understand', product_type='Akku-Nachttischlampe', **PAGE)
    assert b['product_types']['de'] == 'Akku-Nachttischlampe'


def test_the_shops_own_labels_help(api):
    _FakeClient.answers = [RAW]
    api('understand', hints={'product_type': 'Bedside lamps', 'tags': ['cordless', 'bedroom'], 'handle': 'nora-lamp',
                             'options': ['Color: Black, White'], 'vendor': 'Glowhouse', 'domain': 'www.glowhouse.example'}, **PAGE)
    p = _FakeClient.prompts[0]
    assert 'Bedside lamps' in p and 'cordless, bedroom' in p and 'nora-lamp' in p and 'Color: Black' in p


@pytest.mark.parametrize('hints', [None, 'x', {'tags': 5, 'options': {'a': 1}}, {'vendor': None, 'domain': 5}])
def test_odd_labels_never_break_the_reading(api, hints):
    _FakeClient.answers = [RAW]
    assert api('understand', hints=hints, **PAGE)['ok'] is True


def test_when_claude_does_not_answer_the_words_on_the_page_decide(api):
    _FakeClient.answers = [RuntimeError('overloaded'), RuntimeError('overloaded')]
    b = api('understand', **PAGE)
    assert api.status == 200 and b['checked'] is False and 'did not answer' in b['note']
    assert b['family'] == 'table' and b['product_types']['nl'] == 'Oplaadbare tafellamp'


def test_when_the_page_names_no_lamp_either_it_is_an_error_not_a_guess(api):
    _FakeClient.answers = [RuntimeError('overloaded'), RuntimeError('overloaded')]
    r = api('understand', source_text='Nice thing.', product_title='Nora')
    assert api.status == 502 and 'overloaded' in r['error']


def test_one_bad_answer_is_asked_again(api):
    _FakeClient.answers = ['sorry, no', RAW]
    assert api('understand', **PAGE)['checked'] is True and len(_FakeClient.prompts) == 2


def test_a_claude_that_hangs_does_not_hang_the_portal(api, monkeypatch):
    import threading
    stop = threading.Event()

    class Slow:
        def __init__(self):
            self.messages = self

        def create(self, **kw):
            stop.wait(20)
            raise RuntimeError('late')
    monkeypatch.setattr(server, '_claude_client', lambda *a, **k: Slow())
    try:
        with pytest.raises(TimeoutError):
            server._light_ask_json('x', 'claude-haiku-4-5-20251001', 10, seconds=0.3)
    finally:
        stop.set()


# ── the other shop's own names ───────────────────────────────────────────────

def test_only_names_that_stand_on_the_page_count():
    b = {'names': {'brand': 'Lumora', 'model': 'Nora'}}
    assert server._light_source_names(b, {}, 'Meet Nora.', 'Nora lamp') == ['Nora']


@pytest.mark.parametrize('given, is_model, want', [
    ('Stekkerlamp met bewegingssensor', True, ''),       # a description, seen from Claude on a real page
    ('Bäumlein LED Kirschblütenbaum', True, 'Bäumlein'),
    ('OLVA™ Stekkerlamp', True, 'OLVA'), ('Nora by Glowhouse', True, 'Nora'), ('2x Bexley', True, 'Bexley'),
    ('Aurora Borealis Lamp', True, 'Aurora Borealis'), ('Nachtlampje', True, ''), ('LED', True, ''), (None, True, ''),
    ('a very long description', True, ''),
    ('Olva NL', False, 'Olva'), ('Lichtwald', False, 'Lichtwald'), ('House of Lamps', False, 'House of Lamps'),
    ('Light Company', False, ''), ('Lamp & Co', False, ''), ('Moon Valley', False, 'Moon Valley'),
])
def test_a_name_is_a_name_not_a_description(given, is_model, want):
    assert server._light_name_core(given, is_model) == want


def test_our_own_shop_is_not_another_shop():
    assert server._light_source_names({}, {'vendor': 'The Light Supplier NL', 'domain': 'thelightsupplier.nl'}, 'x', 'x') == []


def test_the_lamp_word_of_their_title_is_found_when_the_reader_missed_it(api):
    _FakeClient.answers = [{**RAW, 'names': {'brand': 'OLVA', 'model': 'Stekkerlamp met bewegingssensor'}}]
    b = api('understand', source_text='De OLVA stekkerlamp met bewegingssensor.', product_title='OLVA™ Stekkerlamp met bewegingssensor')
    assert b['source_names'] == ['OLVA'] and b['source_model'] == 'OLVA'


@pytest.mark.parametrize('names, hints, want', [
    ({'model': 'Table Lamp', 'brand': 'LED'}, {}, []),                       # ordinary lamp words are no name
    ({'model': 'A very long description of a lamp'}, {}, []),
    ({}, {'vendor': 'Glowhouse', 'domain': 'https://www.glowhouse.example/products/x'}, ['Glowhouse']),
    ({}, {'domain': 'shop.glowhouse.co.uk'}, ['glowhouse']),
    ({}, {'domain': 'abc-123.myshopify.com'}, []),
    ({}, {'vendor': 'Home Decor', 'domain': 'lamp.example'}, []),
])
def test_names_from_the_shop(names, hints, want):
    assert server._light_source_names({'names': names}, hints, 'x', 'A very long description of a lamp') == want


@pytest.mark.parametrize('text, names, own, want', [
    ('De Nora lamp', ['Nora'], [], ['Nora']),
    ('de LunaGlowy straalt', ['lunaglowy'], [], ['lunaglowy']),
    ('Warme glow', ['Glow'], [], []),                        # an ordinary word without a capital
    ('De Glow straalt', ['Glow'], [], ['Glow']),
    ('Norah', ['Nora'], [], []),                             # part of a longer word
    ('PLUGIFY Aora', ['Aora'], ['PLUGIFY Aora'], []),        # our own name
    ('Moon  Glow', ['Moon Glow'], [], ['Moon Glow']),
    ('moon-glow', ['Moon Glow'], [], ['Moon Glow']),
    ('', ['Nora'], [], []),
])
def test_finding_the_other_shops_name_in_our_text(text, names, own, want):
    assert server._light_source_name_hits(text, names, own) == want


# ── the prefix follows from the lamp ─────────────────────────────────────────

@pytest.mark.parametrize('family, power, want', [
    ('plugin', 'socket', 'PLUGIFY'), ('plugin', 'rechargeable', 'PLUGIFY'), ('camping', 'rechargeable', 'CAMPIFY'),
    ('outdoor', 'solar', 'SOLARIFY'), ('table', 'solar', 'SOLARIFY'), ('wall', 'rechargeable', 'LUNIFY'),
    ('wall', 'battery', 'LUNIFY'), ('table', 'rechargeable', 'AMBIENTIFY'), ('portable', 'unknown', 'AMBIENTIFY'),
    ('pendant', 'mains', ''), ('wall', 'mains', ''), ('table', 'socket', ''), ('table', 'unknown', None), ('other', '', None),
])
def test_which_prefix(family, power, want):
    assert server._light_prefix_for({'family': family, 'power': power})[0] == want


def test_the_german_menu_spells_the_wall_lamps_differently():
    assert server._light_prefixes_per_store('LUNIFY') == {'nl': 'LUNIFY', 'de': 'LUMIFY', 'com': 'LUNIFY'}
    assert set(server._light_prefixes_per_store('PLUGIFY').values()) == {'PLUGIFY'}


# ── name ideas ───────────────────────────────────────────────────────────────

BRIEF = {'family': 'table', 'power': 'rechargeable', 'what': 'Een oplaadbare tafellamp.', 'features': ['dimbaar'],
         'source_names': ['Nora'], 'source_model': 'Nora'}


def ideas(*words):
    return {'words': [{'word': w, 'why': 'soft and round'} for w in words]}


def test_five_names_that_are_free_in_all_three_stores(api):
    api.shelves['de'] = on_shelf('AMBIENTIFY Velora')
    _FakeClient.answers = [ideas('Velora', 'Mira', 'Solen', 'Tavi', 'Nivo', 'Orelle', 'Lissa')]
    r = api('names', brief=BRIEF, **PAGE)
    assert [n['name'] for n in r['names']] == ['AMBIENTIFY ' + w for w in ('Mira', 'Solen', 'Tavi', 'Nivo', 'Orelle')]
    assert {n['status'] for n in r['names']} == {'free'} and r['names'][0]['why'] == 'soft and round'
    assert r['rejected'] == {'Velora': 'already used'} and r['prefix'] == 'AMBIENTIFY' and r['unreadable'] == {}


@pytest.mark.parametrize('word, why', [
    ('Norah', 'too close to the other shop'), ('Nora', 'too close to the other shop'), ('Sora', 'too close to the other shop'),
    ('Nachtlamp', 'not one word'), ('Glowify', 'a lamp word'), ('Two', 'not one word'), ('Moonlamp', 'a lamp word'),
    ('Zwei Wort', 'not one word'), ('Höhle', 'not one word'), ('Ab', 'not one word'), ('Superlongword', 'not one word'),
    ('Decor', 'a lamp word'),
])
def test_words_that_are_thrown_out(api, word, why):
    _FakeClient.answers = [ideas(word, 'Tavi')]
    r = api('names', brief=BRIEF, **PAGE)
    assert [n['word'] for n in r['names']] == ['Tavi'] and r['rejected'][word].startswith(why)


def test_a_word_used_under_another_prefix_is_used(api):
    api.shelves['com'] = on_shelf('PLUGIFY Tavi')
    _FakeClient.answers = [ideas('Tavi', 'Mira')]
    assert [n['word'] for n in api('names', brief=BRIEF, **PAGE)['names']] == ['Mira']


def test_two_ideas_that_look_alike_are_one(api):
    _FakeClient.answers = [ideas('Mira', 'Mirra', 'Tavi')]
    assert [n['word'] for n in api('names', brief=BRIEF, **PAGE)['names']] == ['Mira', 'Tavi']


def test_more_ideas_leaves_out_the_ones_already_shown(api):
    _FakeClient.answers = [ideas('Mira', 'Tavi')]
    r = api('names', brief=BRIEF, exclude=['Mira'], **PAGE)
    assert [n['word'] for n in r['names']] == ['Tavi'] and 'mira' in _FakeClient.prompts[0]


def test_a_store_that_could_not_be_read_makes_a_name_unknown_never_free(api):
    api.shelves['de'] = RuntimeError('429')
    _FakeClient.answers = [ideas('Mira')]
    r = api('names', brief=BRIEF, **PAGE)
    assert r['names'][0]['status'] == 'unknown' and '429' in r['unreadable']['de']


def test_a_store_that_is_not_connected_is_also_unknown(api, monkeypatch):
    monkeypatch.setattr(server, 'LIGHT_TOKENS', {'nl': {}, 'com': {}})
    _FakeClient.answers = [ideas('Mira')]
    r = api('names', brief=BRIEF, **PAGE)
    assert r['names'][0]['status'] == 'unknown' and 'not connected' in r['unreadable']['de']


def test_when_the_power_is_not_known_the_operator_picks_first(api):
    r = api('names', brief={'family': 'table', 'power': 'unknown'}, **PAGE)
    assert r['prefix'] is None and r['names'] == [] and 'PLUGIFY' in r['prefixes'] and _FakeClient.prompts == []
    _FakeClient.answers = [ideas('Mira')]
    r = api('names', brief={'family': 'table', 'power': 'unknown'}, prefix='AMBIENTIFY', **PAGE)
    assert r['names'][0]['name'] == 'AMBIENTIFY Mira'


def test_a_wired_lamp_has_no_prefix(api):
    _FakeClient.answers = [ideas('Skovlys')]
    r = api('names', brief={'family': 'pendant', 'power': 'mains'}, **PAGE)
    assert r['prefix'] == '' and r['names'][0]['name'] == 'Skovlys'


def test_the_word_of_the_page_is_offered_with_a_warning(api):
    _FakeClient.answers = [ideas('Mira')]
    r = api('names', brief=BRIEF, **PAGE)
    assert r['page_name']['name'] == 'AMBIENTIFY Nora' and r['page_name']['status'] == 'free'
    assert "other shop's own word" in r['page_name']['warning']


def test_no_answer_is_an_error_not_an_empty_list(api):
    _FakeClient.answers = [RuntimeError('overloaded'), RuntimeError('overloaded')]
    r = api('names', brief=BRIEF, **PAGE)
    assert api.status == 502 and 'overloaded' in r['error']


@pytest.mark.parametrize('answer', [{}, {'words': 'Mira'}, {'words': [None, 5, {'word': None}, 'Mira']}])
def test_odd_answers_never_break_it(api, answer):
    _FakeClient.answers = [answer]
    r = api('names', brief=BRIEF, **PAGE)
    assert api.status == 200 and [n['word'] for n in r['names']] in ([], ['Mira'])


def test_a_strange_prefix_is_refused(api):
    api('names', brief=BRIEF, prefix='<b>', **PAGE)
    assert api.status == 400


# ── is this name free? ───────────────────────────────────────────────────────

def test_taken_here_elsewhere_close_and_unknown(api):
    api.shelves['nl'] = on_shelf('AMBIENTIFY Velora', 'PLUGIFY Aora')
    api.shelves['com'] = RuntimeError('500')
    s = api('name_check', name='AMBIENTIFY Velora')['stores']
    assert (s['nl']['status'], s['de']['status'], s['com']['status']) == ('taken', 'elsewhere', 'unknown')
    s = api('name_check', name='AMBIENTIFY Aora')['stores']
    assert s['nl']['status'] == 'close' and s['nl']['close'][0]['title'] == 'PLUGIFY Aora'
    s = api('name_check', name='AMBIENTIFY Tavi')['stores']
    assert (s['nl']['status'], s['de']['status'], s['com']['status']) == ('free', 'free', 'unknown')


def test_the_web_address_counts_not_only_the_title(api):
    api.shelves['de'] = [{'id': 1, 'title': 'Alte Lampe', 'handle': 'ambientify-velora', 'status': 'archived'}]
    assert api('name_check', name='AMBIENTIFY Vélora')['stores']['de']['status'] == 'taken'


def test_each_store_can_have_its_own_name(api):
    api.shelves['de'] = on_shelf('LUMIFY Boca')
    s = api('name_check', name='LUNIFY Boca', names={'de': 'LUMIFY Boca'})['stores']
    assert s['de']['status'] == 'taken' and s['de']['name'] == 'LUMIFY Boca' and s['nl']['status'] == 'close'


def test_the_shelves_are_read_once_unless_asked_again(api):
    api('name_check', name='AMBIENTIFY Tavi')
    api('name_check', name='AMBIENTIFY Mira')
    assert sorted(api.reads) == ['com', 'de', 'nl']
    api('name_check', name='AMBIENTIFY Mira', fresh=True)
    assert len(api.reads) == 6


def test_no_name_is_an_error(api):
    api('name_check')
    assert api.status == 400


# ── the texts ────────────────────────────────────────────────────────────────

COPY = {'description': 'Die AMBIENTIFY Velora ist eine Akku-Tischlampe.', 'meta_description': 'x', 'm_title_specs': ''}


def gen(api, **kw):
    return api('generate', **{**dict(store='de', product_name='AMBIENTIFY Velora', product_title='Nora',
                                     product_type='Oplaadbare tafellamp',
                                     product_types={'nl': 'Oplaadbare tafellamp', 'de': 'Akku-Tischlampe',
                                                    'com': 'Rechargeable table lamp'},
                                     source_text=PAGE['source_text'], brief=BRIEF, skip_language_pass=True), **kw})


def test_the_text_is_asked_for_with_the_word_of_that_store(api):
    _FakeClient.answers = [COPY]
    r = gen(api)
    assert 'Akku-Tischlampe' in _FakeClient.prompts[0] and r['source_name_hits'] == []


def test_the_writer_is_told_not_to_use_the_other_shops_name_and_it_is_checked(api):
    _FakeClient.answers = [{**COPY, 'description': 'Die Nora Lampe ist eine Akku-Tischlampe.'}]
    r = gen(api)
    assert 'Noem NOOIT een naam van de andere winkel: Nora' in _FakeClient.prompts[0] and r['source_name_hits'] == ['Nora']


def test_our_own_name_is_not_forbidden(api):
    _FakeClient.answers = [COPY]
    gen(api, product_name='AMBIENTIFY Nora')
    assert 'Noem NOOIT een naam' not in _FakeClient.prompts[0]


def test_an_empty_text_is_an_error_not_an_empty_card(api):
    _FakeClient.answers = [{'description': '  ', 'meta_description': '', 'm_title_specs': ''}] * 3
    r = gen(api)
    assert api.status == 502 and 'no text' in r['error']


@pytest.mark.parametrize('ip, told', [('IP44', True), ('IP54', True), ('IP65', False), ('', False)])
def test_splash_proof_is_not_waterproof(api, ip, told):
    _FakeClient.answers = [COPY]
    gen(api, source_text=PAGE['source_text'] + f' {ip}')
    assert ('spatwaterdicht' in _FakeClient.prompts[0]) is told


# ── a restart waits ──────────────────────────────────────────────────────────

def test_a_restart_waits_for_a_lamp_that_is_being_published(monkeypatch):
    done, slept = [], []
    monkeypatch.setattr(server.subprocess, 'Popen', lambda *a, **k: done.append(1))
    monkeypatch.setattr(server.os, '_exit', lambda code: None)
    busy = {'n': 1}
    monkeypatch.setattr(server, '_LIGHT_BUSY', busy)

    def sleep(s):
        slept.append(s)
        if len(slept) == 4:
            assert not done, 'restarted in the middle of a lamp'
            busy['n'] = 0
    monkeypatch.setattr(server.time, 'sleep', sleep)

    class Now:
        def __init__(self, target=None, **kw):
            self.target = target

        def start(self):
            self.target()
    monkeypatch.setattr(server.threading, 'Thread', Now)
    server._schedule_restart()
    assert done == [1]
