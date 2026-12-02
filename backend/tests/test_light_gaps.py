# -*- coding: utf-8 -*-
"""Tests that are missing: each one fails on a mutation that no lamp test catches."""
import json
import time as _time

import pytest

import server
from test_light_publish_stores import shop, BUNDLE, _R, _nothing_written  # noqa: F401


# 1. who may call it
@pytest.mark.parametrize('path', ['publish', 'publish_check', 'bundle_read', 'names', 'name_check', 'type_words',
                                  'understand', 'generate', 'claim_check'])
def test_lamp_routes_need_the_login(monkeypatch, path):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', 'x' * 40)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    with server.app.test_client() as c:
        assert c.post(f'/api/lighting/{path}', json={}).status_code == 401


# 2. a draft stays a draft
def test_a_lamp_stays_a_draft_unless_the_operator_says_so(shop):
    r = shop.run(stores=['nl'])
    assert shop.by_store()['nl']['status'] == 'draft' and shop.puts == []
    assert r['results']['nl']['activated'] is False
    r = shop.run(stores=['de'], product_name='AMBIENTIFY Mira', activate=True)
    assert shop.by_store()['de']['status'] == 'draft'            # first a draft, live at the very end
    assert [(st, b['product']['status']) for st, b in shop.puts] == [('de', 'active')]
    assert r['results']['de']['activated'] is True


# 3. the second look, just before creating
@pytest.mark.parametrize('second, says', [(server.HandleCheckFailed('could not check'), 'could not check'),
                                          ({'id': 7, 'status': 'active'}, 'just taken')])
def test_the_second_look_can_fail_or_find_another_lamp(shop, monkeypatch, second, says):
    server._LIGHT_RECENT[('made', 'nl', 'ambientify-velora')] = True
    answers = [None, second]

    def find(store, handle, hdrs):
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a
    monkeypatch.setattr(server, '_find_product_by_handle', find)
    r = shop.run(stores=['nl'])
    assert says in r['results']['nl']['error'] and _nothing_written(shop)


# 4. could not look = nothing is made
def test_no_token_or_a_crash_while_looking_makes_nothing(shop, monkeypatch):
    shop.existing[('nl', 'ambientify-velora')] = ValueError('half an answer')
    server.LIGHT_TOKENS['de'] = {'shop': 'de-x.myshopify.com', 'token': ''}
    r = shop.run()
    assert sorted(shop.by_store()) == ['com']
    assert 'could not check' in r['results']['nl']['error'] and 'token' in r['results']['de']['error']


def test_a_name_without_letters_makes_nothing(shop):
    r = shop.run(stores=['nl'], product_name='!!!', product_names=None)
    assert 'no letters' in r['results']['nl']['error'] and _nothing_written(shop)


# 5. the second press
def test_a_second_press_opens_the_sales_channels_and_says_which_refuse(shop, monkeypatch):
    shop.run(stores=['nl'])
    calls = []
    monkeypatch.setattr(server, '_publish_to_all_channels', lambda store, pid, hdrs:
                        (calls.append((store, pid)), (['Online Store'], ['TikTok: refused']))[1])
    r = shop.run(stores=['nl'])['results']['nl']
    assert calls == [('nl', r['product_id'])] and r['channels'] == ['Online Store']
    assert r['metafield_errors'] == ['sales channel TikTok: refused']


def test_a_reused_lamp_is_not_listed_as_published_before(shop):
    shop.run(stores=['nl'])
    assert shop.check(stores=['nl'])['published_before'] == []


# 6. what is sent to Shopify
def test_the_collection_gets_the_number_not_the_handle(shop):
    shop.run(stores=['de'])
    assert shop.collects == [('de', abs(hash('tls-2-0')) % 10**6)]


def test_one_variant_price_old_price_and_no_tax(shop):
    shop.run(stores=['nl'], compare_at_price='59,95')
    v = shop.by_store()['nl']['variants'][0]
    assert (v['price'], v['compare_at_price'], v['taxable']) == ('39.95', '59.95', False)


def test_another_web_address_is_said_and_stands_in_the_recipe(shop, monkeypatch):
    real = server.req.post

    def post(url, headers=None, json=None, timeout=None):
        r = real(url, headers=headers, json=json, timeout=timeout)
        if url.endswith('/products.json'):
            r._body['product']['handle'] = json['product']['handle'] + '-1'
        return r
    monkeypatch.setattr(server.req, 'post', post)
    r = shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']
    assert r['handle'] == r['bundle']['recipe']['handle'] == 'ambientify-velora-1'
    assert any('ambientify-velora-1' in e for e in r['metafield_errors'])


# 7. the layout
def test_could_not_look_is_not_remembered_as_a_no(shop):
    shop.themes_status = 403
    shop.run(stores=['nl'], bundle=BUNDLE)
    shop.run(stores=['de'], bundle=BUNDLE)
    r = shop.run(stores=['nl'], bundle=BUNDLE, product_name='AMBIENTIFY Mira')
    assert r['results']['nl']['layout'] == 'kaching-standaard'


def test_a_layout_that_was_added_is_found_after_ten_minutes(shop, monkeypatch):
    shop.layouts.discard('standaard-kaching')
    assert shop.run(stores=['de'], bundle=BUNDLE)['results']['de']['layout'] == ''
    shop.layouts.add('standaard-kaching')
    now = _time.time()
    monkeypatch.setattr(server.time, 'time', lambda: now + 601)
    r = shop.run(stores=['de'], bundle=BUNDLE, product_name='AMBIENTIFY Mira')
    assert r['results']['de']['layout'] == 'standaard-kaching'


# 8. photos: never a silent cut
def test_a_photo_that_is_left_out_is_said(shop, monkeypatch):
    monkeypatch.setattr(server, '_build_image_payload', lambda urls, max_images=10, report=None:
                        [] if 'bad' in urls[0] else [{'attachment': 'eA==', 'filename': 'a.png'}])
    r = shop.run(stores=['nl'], images=['https://x.example/bad.png']
                 + [f'https://x.example/{n}.png' for n in range(server.LIGHT_MAX_IMAGES + 2)])['results']['nl']
    assert any('only the first' in e for e in r['metafield_errors'])
    assert any('unreadable' in e for e in r['metafield_errors'])
    assert r['images'] == server.LIGHT_MAX_IMAGES - 1


# 9. a restart does not wait for ever
def test_a_restart_waits_five_minutes_at_most(monkeypatch):
    import subprocess
    import threading
    slept, done = [], threading.Event()
    monkeypatch.setattr(server, '_LIGHT_BUSY', {'n': 1})          # a press that hangs

    def sleep(s):
        slept.append(s)
        if sum(slept) > 600:
            done.set()
            raise SystemExit
    monkeypatch.setattr(server.time, 'sleep', sleep)
    monkeypatch.setattr(subprocess, 'Popen', lambda *a, **k: None)
    monkeypatch.setattr(server.os, '_exit', lambda code: (_ for _ in ()).throw(SystemExit) if done.set() else done.set())
    server._schedule_restart()
    assert done.wait(5) and sum(slept) <= 310
