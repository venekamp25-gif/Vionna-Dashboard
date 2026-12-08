# -*- coding: utf-8 -*-
"""Missing tests, part 2: reading the bundle, claims, names."""
import json
import threading

import pytest

import server
from test_light_bundle_reader import api as bundle_api, kaching, bar, _R, tiers  # noqa: F401
from test_light_names_types import api, _FakeClient, COPY, BRIEF, PAGE  # noqa: F401


# a refusal page of a real shop has text on it
@pytest.mark.parametrize('code', [429, 403, 500, 404])
def test_a_refusal_page_with_text_on_it_is_not_no_bundle(bundle_api, code):
    bundle_api.page(_R(code, '<html><body>Too many requests</body></html>'))
    assert bundle_api(url='https://shop.example/products/x')['status'] == 'blocked'


def test_an_offer_that_is_switched_off_is_not_their_bundle():
    off = [{'enabled': False, 'item': {'type': 'product', 'item_id': '77'},
            'discounts': [{'quantity': 1, 'type': 'PER', 'value': 0}, {'quantity': 2, 'type': 'PER', 'value': 30}]}]
    page = f'<script>let s=({json.dumps(off)}); window.FastBundleVolumeOffers=s;</script>'
    assert server._cb_read(page, unit=15, pid='77')['status'] == 'app_present_no_deal'
    off = [{'type': 'quantity-offer', 'isActive': False, 'pIds': ['77'],
            'offers': [{'qty': 1, 'ds': {'t': 'percentage', 'v': 0}}, {'qty': 2, 'ds': {'t': 'percentage', 'v': 3000}}]}]
    page = f'<script>var _RSI_COD_FORM_QUANTIY_OFFERS = {json.dumps(off)}; var x = [1];</script>'
    assert server._cb_read(page, unit=15, pid='77')['status'] == 'app_present_no_deal'


def test_the_type_the_operator_gave_a_store_is_no_unproven_claim(api):
    text = {'de': {'description': 'Die Lampe ist wiederaufladbar und kabellos.'}}
    src = {'source_text': 'A lovely lamp with a soft glow for the dining table and the bedroom.', 'product_title': 'Nora', 'brief': {}}
    assert server._light_claim_report(src, text)['de']['unverified']
    assert 'oplaadbaar' not in str(server._light_claim_report({**src, 'product_types': {'de': 'Akku-Tischlampe'}}, text))
    _FakeClient.answers = [{**COPY, 'description': 'Die AMBIENTIFY Velora ist eine Akku-Tischlampe und wiederaufladbar.'}] * 2
    r = api('generate', store='de', product_name='AMBIENTIFY Velora', product_title='Nora', product_type='',
            product_types={'de': 'Akku-Tischlampe'}, source_text=src['source_text'], brief={}, skip_language_pass=True)
    assert 'oplaadbaar' not in r['unverified_claims']


def test_the_other_shops_name_is_also_asked_without_a_source_text():
    rep = server._light_claim_report({'source_text': '', 'product_title': '', 'brief': {'source_names': ['Glowhouse']}},
                                     {'nl': {'description': 'Een lamp van Glowhouse.'}})
    assert rep['nl']['names'] == ['Glowhouse']


def test_a_store_that_does_not_answer_is_unknown_not_empty(api, monkeypatch):
    stop = threading.Event()

    def products(store, fields='id'):
        if store == 'de':
            stop.wait(3)
        return []
    monkeypatch.setattr(server, '_light_products_all', products)
    real = threading.Thread.join
    monkeypatch.setattr(threading.Thread, 'join', lambda self, t=None: real(self, 0.2 if t == 45 else t))
    before = set(threading.enumerate())
    s = api('name_check', name='AMBIENTIFY Tavi', fresh=True)
    stop.set()
    # The 'de' reader is still running and writes its catalog into
    # server._LIGHT_CATALOG when it wakes up: let it finish HERE, or it lands in
    # the next test's fresh catalog (CI run 47892533805: test_their_own_word_...).
    for t in set(threading.enumerate()) - before:
        real(t, 5)
    assert s['stores']['de']['status'] == 'unknown' and 'no answer' in s['unreadable']['de']


def test_their_own_word_is_not_free_when_a_store_could_not_be_read(api):
    api.shelves['de'] = RuntimeError('HTTP 429')
    _FakeClient.answers = [{'words': [{'word': 'Mira', 'why': 'x'}]}]
    r = api('names', brief={'family': 'table', 'power': 'rechargeable', 'source_model': 'Nora', 'source_names': ['Nora']}, **PAGE)
    assert r['page_name']['status'] == 'unknown'
