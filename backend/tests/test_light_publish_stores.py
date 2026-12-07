# -*- coding: utf-8 -*-
"""Home Decor publish: one lamp, per store its own name, type, layout and bundle.

venek, 2026-12-02: names and types from the page, and the bundle saved so Claude can
put it in Kaching. The rules that must hold: a check writes nothing, a name that is
in use stops everything BEFORE the first write, a second press never makes a second
lamp, and a question is an answer (status 200), never an error code."""
import json

import pytest

import server


class _R:
    def __init__(self, status=200, body=None):
        self.status_code = status
        self._body = body if body is not None else {}
        self.text = json.dumps(self._body)
        self.headers = {}

    def json(self):
        return self._body


SOURCE = 'Meet Nora. A soft lamp for your bedside, rechargeable by USB-C. Nora glows for eight hours.'
BRIEF = {'family': 'table', 'type': {'nl': 'oplaadbare tafellamp'}, 'what': 'Een oplaadbare lamp.', 'power': 'rechargeable',
         'features': [], 'source_names': ['Nora', 'Glowhouse']}
BUNDLE = {'source': 'own', 'tiers': [{'qty': 1, 'pct': 0}, {'qty': 4, 'pct': 50},
                                     {'qty': 2, 'pct': 29, 'badge': True, 'preselect': True}]}
URL = 'https://glowhouse.example/products/nora?variant=1'


@pytest.fixture()
def shop(monkeypatch, tmp_path):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', '')
    monkeypatch.setattr(server, 'LIGHT_TOKENS', {st: {'shop': f'{st}-x.myshopify.com', 'token': 't'}
                                                 for st in ('nl', 'de', 'com')})
    for cache in ('_LIGHT_LAYOUT_CACHE', '_LIGHT_RECENT', '_LIGHT_CATALOG'):
        monkeypatch.setattr(server, cache, {})
    monkeypatch.setattr(server, '_LIGHT_CREATING', set())
    monkeypatch.setattr(server, '_LIGHT_BUSY', {'n': 0})
    log = tmp_path / 'lighting_history.jsonl'
    monkeypatch.setattr(server, 'LIGHTING_HISTORY_PATH', str(log))
    monkeypatch.setitem(server._HISTORY_PATH_BY_PORTAL, server.PORTAL_HOME_DECOR, str(log))
    monkeypatch.setattr(server, '_publish_to_all_channels', lambda store, pid, hdrs: (['Online Store'], []))
    monkeypatch.setattr(server, '_build_image_payload', lambda urls, max_images=10, report=None:
                        [{'attachment': 'eA==', 'filename': 'noraglow-studio.PNG'}])

    s = type('S', (), {})()
    s.existing, s.products, s.images, s.metafields, s.collects, s.recipes, s.categories = {}, [], [], [], [], [], []
    s.layouts = {'kaching-standaard', 'standaard-kaching', 'bestseller-com'}
    s.layouts_by_store = {}             # store -> the layouts of ITS live theme (default: s.layouts)
    s.keeps_layout = True               # False: Shopify makes the lamp without the layout that was sent
    s.themes_status = 200
    s.recipe_error = ''
    s.create_status = {}
    s.log = log
    s.catalog, s.lamps, s.puts = {}, {}, []
    s.lost_answer = set()               # stores where the lamp is made, but the answer never comes
    s.gql_down = False
    s.put_status = 200

    def catalog(store, fields):
        rows = s.catalog.get(store, [])
        if isinstance(rows, Exception):
            raise rows
        return rows
    monkeypatch.setattr(server, '_light_products_all', catalog)

    def find(store, handle, hdrs):
        hit = s.existing.get((store, handle))
        if isinstance(hit, Exception):
            raise hit
        return hit
    monkeypatch.setattr(server, '_find_product_by_handle', find)

    def store_of(url):
        return url.split('//')[1].split('-x.')[0]

    def post(url, headers=None, json=None, timeout=None):
        st = store_of(url)
        if url.endswith('/products.json'):
            status = s.create_status.get(st, 201)
            if status != 201:
                return _R(status, {'errors': 'no'})
            p = json['product']
            s.products.append((st, p))
            pid = 900 + len(s.products)
            s.existing[(st, p['handle'])] = {'id': pid, 'status': 'draft'}
            vals = (p.get('options') or [{}])[0].get('values') or ['Default Title']
            lamp = {'id': pid, 'handle': p['handle'], 'title': p['title'], 'status': 'draft', 'images': [],
                    'template_suffix': p.get('template_suffix') if s.keeps_layout else None,
                    'variants': [{'id': pid * 10 + i, 'option1': v, 'price': p['variants'][0]['price']}
                                 for i, v in enumerate(vals)]}
            s.lamps[pid] = lamp
            if st in s.lost_answer:
                raise TimeoutError('no answer')
            return _R(201, {'product': lamp})
        if url.endswith('/images.json'):
            s.images.append((st, json['image']))
            s.lamps[int(url.split('/products/')[1].split('/')[0])]['images'].append({'id': 5000 + len(s.images)})
            return _R(201, {'image': {'id': 5000 + len(s.images)}})
        if url.endswith('/metafields.json'):
            s.metafields.append((st, json['metafield']))
            return _R(201, {})
        if url.endswith('/collects.json'):
            s.collects.append((st, json['collect']['collection_id']))
            return _R(201, {})
        if url.endswith('/graphql.json'):
            q, v = json['query'], json.get('variables') or {}
            if s.gql_down:
                return _R(500, {})
            if 'kaching_recipe' in q and 'metafield(' in q:
                has = any(m['ownerId'] == v['id'] for _, m in s.recipes)
                return _R(200, {'data': {'product': {'metafield': {'id': 'x'} if has else None}}})
            if 'themes(' in q:
                if s.themes_status != 200:
                    return _R(s.themes_status, {})
                have = s.layouts_by_store.get(st, s.layouts)
                want = [f for f in v['f'] if f.split('product.')[1].rsplit('.', 1)[0] in have and f.endswith('.json')]
                return _R(200, {'data': {'themes': {'nodes': [{'files': {'nodes': [{'filename': f} for f in want]}}]}}})
            if 'metafieldsSet' in q:
                if s.recipe_error:
                    return _R(200, {'data': {'metafieldsSet': {'metafields': [], 'userErrors': [{'message': s.recipe_error}]}}})
                s.recipes.append((st, v['m'][0]))
                return _R(200, {'data': {'metafieldsSet': {'metafields': [{'id': 'x'}], 'userErrors': []}}})
            if 'productUpdate' in q:
                s.categories.append((st, v['i']['category'].rsplit('/', 1)[-1]))
                return _R(200, {'data': {'productUpdate': {'product': {'category': {'id': 'y'}}, 'userErrors': []}}})
            if 'collectionByHandle' in q:
                return _R(200, {'data': {'collectionByHandle': {'id': f'gid://shopify/Collection/{abs(hash(v["h"])) % 10**6}',
                                                               'handle': v['h']}}})
        return _R(404, {})
    monkeypatch.setattr(server.req, 'post', post)

    def put(url, headers=None, json=None, timeout=None):
        s.puts.append((store_of(url), json))
        if s.put_status == 200 and '/products/' in url:
            lamp = s.lamps.get(json['product']['id'])
            if lamp:
                lamp.update(json['product'])
                s.existing[(store_of(url), lamp['handle'])]['status'] = lamp['status']
        return _R(s.put_status, {})
    monkeypatch.setattr(server.req, 'put', put)

    def get(url, headers=None, timeout=None, params=None):
        pid = int(url.rsplit('/', 1)[-1].split('.')[0]) if '/products/' in url else 0
        return _R(200, {'product': s.lamps[pid]}) if pid in s.lamps else _R(404, {})
    monkeypatch.setattr(server.req, 'get', get)

    def run(path='/api/lighting/publish', **extra):
        body = {'stores': ['nl', 'de', 'com'], 'product_name': 'AMBIENTIFY Velora', 'product_type': 'Oplaadbare tafellamp',
                'product_types': {'nl': 'Oplaadbare tafellamp', 'de': 'Akku-Tischlampe', 'com': 'Rechargeable table lamp'},
                'price': '39', 'source_url': URL, 'source_text': SOURCE, 'product_title': 'Nora', 'brief': BRIEF,
                'content': {'nl': {'description': 'De AMBIENTIFY Velora is een zachte lamp.'},
                            'de': {'description': 'Die AMBIENTIFY Velora ist eine sanfte Lampe.'},
                            'com': {'description': 'The AMBIENTIFY Velora is a soft lamp.'}}}
        body.update(extra)
        with server.app.test_client() as c:
            r = c.post(path, json=body)
        s.status = r.status_code
        return r.get_json()
    s.run = run
    s.check = lambda **kw: run('/api/lighting/publish_check', **kw)
    s.by_store = lambda: {st: p for st, p in s.products}
    return s


def _nothing_written(s):
    return not (s.products or s.images or s.metafields or s.collects or s.recipes or s.categories or s.puts)


# ── the check: everything there is to ask, nothing written ───────────────────

def test_the_check_asks_everything_at_once_and_writes_nothing(shop):
    shop.existing[('de', 'ambientify-velora')] = {'id': 7, 'status': 'active'}
    r = shop.check(option_name='Pack', option_values=['2 Pack', '4 Pack'],
                   bundle={'source': 'own', 'tiers': [{'qty': 2, 'pct': 20}]},
                   content={'nl': {'description': 'De lamp geeft 30 W, net als Nora.'}})
    assert shop.status == 200 and r['check'] is True
    assert r['claim_report']['nl']['unverified'] == ['w30'] and r['claim_report']['nl']['names'] == ['Nora']
    assert 'Pack' in r['option_ack']
    assert r['name_taken'] == {'de': {'name': 'AMBIENTIFY Velora', 'status': 'active',
                                      'admin_url': 'https://de-x.myshopify.com/admin/products/7'}}
    assert r['bundle_problem'] == 'A bundle needs at least two rows.'
    assert {st: v['state'] for st, v in r['stores'].items()} == {'nl': 'new', 'de': 'taken', 'com': 'new'}
    assert _nothing_written(shop) and not shop.log.exists()


def test_a_clean_lamp_has_nothing_to_ask(shop):
    r = shop.check(bundle=BUNDLE)
    assert (r['claim_report'], r['option_ack'], r['name_taken'], r['bundle_problem'], r['published_before']) == \
        ({}, '', {}, '', [])
    assert _nothing_written(shop)


def test_a_store_we_could_not_look_in_is_unknown_not_free(shop):
    shop.existing[('com', 'ambientify-velora')] = server.HandleCheckFailed('could not check')
    r = shop.check()
    assert r['stores']['com']['state'] == 'unknown' and 'could not check' in r['stores']['com']['error']
    assert not r['name_taken']


def test_a_page_that_was_published_before_is_mentioned(shop):
    shop.run(stores=['nl'])
    r = shop.check(product_name='AMBIENTIFY Mira', source_url='https://www.glowhouse.example/collections/all/products/nora/')
    assert [(b['store'], b['name']) for b in r['published_before']] == [('nl', 'AMBIENTIFY Velora')]
    assert shop.check(source_url='https://glowhouse.example/products/other')['published_before'] == []


# ── names: in use = stop before the first write; a second press = the same lamp ──

def test_a_name_in_use_stops_every_store_before_anything_is_written(shop):
    shop.existing[('com', 'ambientify-velora')] = {'id': 7, 'status': 'active'}
    r = shop.run(bundle=BUNDLE)
    assert shop.status == 200 and r['success'] is False and r['results'] == {}
    assert list(r['name_taken']) == ['com'] and 'Nothing was published' in r['error']
    assert _nothing_written(shop)


def test_only_the_chosen_stores_count(shop):
    shop.existing[('com', 'ambientify-velora')] = {'id': 7, 'status': 'active'}
    assert shop.run(stores=['nl', 'de'])['success'] is True


def test_a_second_press_never_makes_a_second_lamp(shop):
    first = shop.run(stores=['nl'])
    again = shop.run(stores=['nl'], bundle=BUNDLE)
    assert again['success'] is True and again['results']['nl']['reused'] is True
    assert again['results']['nl']['product_id'] == first['results']['nl']['product_id']
    assert len(shop.products) == 1
    # ... and the bundle that was chosen in the meantime is still saved on it.
    assert again['results']['nl']['bundle']['saved'] is True and len(shop.recipes) == 1


def test_a_second_press_is_also_recognised_after_a_restart(shop, monkeypatch):
    shop.run(stores=['nl'])
    monkeypatch.setattr(server, '_LIGHT_RECENT', {})           # the memory is gone, the log is not
    assert shop.run(stores=['nl'])['results']['nl']['reused'] is True
    # Another page with the same lamp name is a clash, not a retry.
    assert shop.run(stores=['nl'], source_url='https://other.example/products/x')['name_taken']['nl']


def test_without_a_page_address_the_title_identifies_the_lamp(shop):
    shop.run(stores=['nl'], source_url='')
    assert shop.run(stores=['nl'], source_url='')['results']['nl']['reused'] is True
    assert shop.run(stores=['nl'], source_url='', product_title='Something else')['name_taken']['nl']


def test_a_store_we_could_not_look_in_gets_nothing_the_others_do(shop):
    shop.existing[('de', 'ambientify-velora')] = server.HandleCheckFailed('could not check')
    r = shop.run()
    assert sorted(shop.by_store()) == ['com', 'nl']
    assert 'could not check' in r['results']['de']['error'] and r['success'] is True


def test_the_answer_of_shopify_was_lost_and_a_second_press_finishes_that_lamp(shop):
    """The portal said 'Press Publish again, nothing is made twice', and then refused:
    its own lamp was 'another lamp' (review, 2026-12-02)."""
    shop.lost_answer = {'nl'}
    r = shop.run(stores=['nl'], images=['https://x.example/a.jpg'])
    assert r['success'] is False and 'Press Publish again' in r['results']['nl']['error']
    assert len(shop.products) == 1 and not shop.images
    shop.lost_answer = set()
    assert shop.check(stores=['nl'])['stores']['nl']['state'] == 'retry'
    r = shop.run(stores=['nl'], images=['https://x.example/a.jpg'])
    nl = r['results']['nl']
    assert r['success'] and nl['reused'] and nl['finished'] and nl['product_id'] == 901
    assert len(shop.products) == 1 and len(shop.images) == 1 and nl['images'] == 1
    assert {m['key'] for _, m in shop.metafields} >= {'title_tag'} and shop.categories == [('nl', 'hg-13-5-5')]
    assert json.loads(shop.log.read_text('utf-8').splitlines()[-1])['product_id'] == 901
    # and a third press finds it finished: nothing is put on it twice
    third = shop.run(stores=['nl'], images=['https://x.example/a.jpg'])['results']['nl']
    assert third['reused'] and 'finished' not in third and len(shop.images) == 1


def test_a_lamp_that_is_half_made_keeps_the_photos_it_has(shop):
    shop.run(stores=['nl'], images=['https://x.example/a.jpg', 'https://x.example/b.jpg'])
    shop.log.unlink()                                           # it stopped before the log row
    shop.lamps[901]['images'].pop()
    nl = shop.run(stores=['nl'], images=['https://x.example/a.jpg', 'https://x.example/b.jpg'])['results']['nl']
    assert nl['finished'] and nl['images'] == 1 and len(shop.images) == 2
    assert any('1 of 2 photos' in e for e in nl['metafield_errors'])


def test_a_live_lamp_at_that_address_is_never_ours_after_a_lost_answer(shop):
    shop.lost_answer = {'nl'}
    shop.run(stores=['nl'])
    shop.existing[('nl', 'ambientify-velora')] = {'id': 7, 'status': 'active'}
    assert shop.run(stores=['nl'])['name_taken']['nl']['status'] == 'active'
    assert not shop.recipes


def test_a_restart_in_the_middle_is_survived(shop):
    """The droplet updates itself and restarts. What it remembered is gone; the file is not."""
    shop.lost_answer = {'nl'}
    shop.run(stores=['nl'])
    server._LIGHT_RECENT.clear()
    shop.lost_answer = set()
    assert shop.run(stores=['nl'])['results']['nl']['finished'] and len(shop.products) == 1
    server._LIGHT_RECENT.clear()
    shop.log.unlink()                                           # made, then killed before the log row
    assert shop.run(stores=['nl'])['results']['nl']['finished'] and len(shop.products) == 1


def test_the_started_log_never_holds_the_address_of_the_page(shop):
    shop.run(stores=['nl'])
    text = open(server.LIGHTING_HISTORY_PATH + '.started', encoding='utf-8').read()
    assert 'ambientify-velora' in text and 'glow.example' not in text and 'http' not in text


def test_a_lamp_deleted_a_moment_ago_is_not_taken(shop):
    shop.catalog['nl'] = [{'id': 8, 'title': 'AMBIENTIFY Velora', 'handle': 'velora', 'status': 'draft'}]
    assert 'name_taken' in shop.run(stores=['nl'])
    shop.catalog['nl'] = []
    assert shop.run(stores=['nl'])['success'] is True


@pytest.mark.parametrize('status, ours', [(422, False), (502, True)])
def test_a_clear_no_of_shopify_is_not_remembered(shop, status, ours):
    shop.create_status = {'nl': status}
    shop.run(stores=['nl'])
    shop.existing[('nl', 'ambientify-velora')] = {'id': 901, 'status': 'draft'}
    shop.lamps[901] = {'id': 901, 'handle': 'ambientify-velora', 'title': 'AMBIENTIFY Velora', 'status': 'draft',
                       'variants': [{'id': 1, 'price': '39.95'}], 'images': []}
    shop.create_status = {}
    assert bool(shop.run(stores=['nl']).get('name_taken')) is not ours


def test_a_lost_answer_is_remembered_for_two_hours(shop, monkeypatch):
    shop.lost_answer = {'nl'}
    shop.run(stores=['nl'])
    now = server.time.time()
    monkeypatch.setattr(server.time, 'time', lambda: now + 7300)
    assert shop.run(stores=['nl'])['name_taken']['nl']['status'] == 'draft'


def test_a_second_press_tells_what_the_first_one_did(shop):
    first = shop.run(stores=['nl'], images=['https://x.example/a.jpg'], bundle=BUNDLE)['results']['nl']
    row = json.loads(shop.log.read_text('utf-8'))
    shop.log.write_text(json.dumps({**row, 'metafield_errors': ['image upload failed: b.jpg', 'sales channel TikTok: no']})
                        + '\n', 'utf-8')
    again = shop.run(stores=['nl'], images=['https://x.example/a.jpg'], bundle=BUNDLE)['results']['nl']
    assert (again['images'], again['variants'], again['layout']) == (1, 1, first['layout'])
    assert again['metafield_errors'] == ['from the earlier press: image upload failed: b.jpg']


def test_a_lamp_that_cannot_be_read_on_a_second_press_is_left_alone(shop, monkeypatch):
    shop.run(stores=['nl'])
    monkeypatch.setattr(server.req, 'get', lambda *a, **k: _R(503, {}))
    nl = shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']
    assert 'could not be read' in nl['error'] and 'product_id' not in nl and not shop.recipes


def test_a_second_press_with_another_bundle_changes_the_draft(shop):
    shop.run(stores=['nl'])
    nl = shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']
    assert nl['layout'] == 'kaching-standaard' and shop.lamps[901]['template_suffix'] == 'kaching-standaard'
    assert len(shop.recipes) == 1


def test_no_bundle_on_a_second_press_takes_nothing_away_and_says_so(shop):
    shop.run(stores=['nl'], bundle=BUNDLE)
    nl = shop.run(stores=['nl'], bundle=None)['results']['nl']
    assert nl['layout'] == 'kaching-standaard' and 'bundle' not in nl and len(shop.recipes) == 1 and not shop.puts
    (said,) = nl['metafield_errors']
    assert 'still saved on this lamp' in said and 'Choose the normal page' in said
    third = shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']
    assert third['metafield_errors'] == [] and third['bundle']['saved']


def test_a_lamp_that_never_had_a_bundle_gets_no_word_about_it(shop):
    shop.run(stores=['nl'])
    assert shop.run(stores=['nl'], bundle=None)['results']['nl']['metafield_errors'] == []


def test_the_bundle_of_the_second_press_is_named_on_the_third(shop):
    shop.run(stores=['nl'])
    shop.run(stores=['nl'], bundle=BUNDLE)
    assert any('still saved' in e for e in shop.run(stores=['nl'], bundle=None)['results']['nl']['metafield_errors'])


def test_could_not_look_at_the_bundle_of_an_earlier_press_is_said(shop):
    shop.run(stores=['nl'], bundle=BUNDLE)
    shop.gql_down = True
    assert any('could not look whether a bundle' in e
               for e in shop.run(stores=['nl'], bundle=None)['results']['nl']['metafield_errors'])


def test_a_second_press_leaves_the_page_of_a_live_lamp_alone(shop):
    shop.run(stores=['nl'], activate=True)
    nl = shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']
    assert nl['layout'] == '' and nl['activated'] and nl['status'] == 'active'
    assert any('it is live' in e and 'kaching-standaard' in e for e in nl['metafield_errors'])


def test_a_page_someone_chose_in_shopify_stays(shop):
    shop.run(stores=['nl'])
    shop.lamps[901]['template_suffix'] = 'hanglampen'
    assert shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']['layout'] == 'hanglampen'


def test_the_recipe_of_a_second_press_has_the_price_customers_pay(shop):
    shop.run(stores=['nl'], bundle=BUNDLE)
    res = shop.run(stores=['nl'], bundle=BUNDLE, price='59')['results']['nl']['bundle']
    assert res['recipe']['price'] == '39.95' and '39.95' in res['note']
    assert json.loads(shop.recipes[-1][1]['value'])['price'] == '39.95'
    assert 'note' not in shop.run(stores=['nl'], bundle=BUNDLE)['results']['nl']['bundle']


def test_live_on_a_second_press(shop):
    shop.run(stores=['nl', 'com'])
    r = shop.run(stores=['nl', 'com'], activate=True)['results']
    assert r['nl']['activated'] and r['com']['activated'] and shop.lamps[901]['status'] == 'active'
    assert r['nl']['status'] == 'active'


def test_live_on_a_second_press_never_shows_a_page_without_a_price(shop):
    shop.run(stores=['nl', 'com'], bundle=BUNDLE)
    r = shop.run(stores=['nl', 'com'], bundle=BUNDLE, activate=True)['results']
    assert not r['nl']['activated'] and r['nl']['status'] == 'draft'
    assert any('no price' in e for e in r['nl']['metafield_errors'])
    assert r['com']['activated']                                # the .com page has its own price


def test_live_on_a_second_press_that_fails_is_said(shop):
    shop.run(stores=['nl'])
    shop.put_status = 500
    nl = shop.run(stores=['nl'], activate=True)['results']['nl']
    assert not nl['activated'] and any('activate failed' in e for e in nl['metafield_errors'])


def test_the_same_name_at_another_address_is_seen(shop):
    shop.catalog['de'] = [{'id': 8, 'title': 'AMBIENTIFY™ Velora', 'handle': 'velora-akku-tischlampe', 'status': 'active'}]
    r = shop.run()
    assert list(r['name_taken']) == ['de'] and r['name_taken']['de']['status'] == 'active' and _nothing_written(shop)


def test_a_list_of_lamps_that_cannot_be_read_makes_nothing(shop):
    shop.catalog['de'] = RuntimeError('429')
    r = shop.run()
    assert sorted(shop.by_store()) == ['com', 'nl'] and 'could not check' in r['results']['de']['error']


def test_a_lamp_of_this_page_that_got_another_address_is_a_retry(shop):
    shop.run(stores=['nl'])
    shop.existing.clear()
    shop.lamps[901]['handle'] = 'ambientify-velora-1'
    shop.catalog['nl'] = [{'id': 901, 'title': 'AMBIENTIFY Velora', 'handle': 'ambientify-velora-1', 'status': 'draft'}]
    server._LIGHT_CATALOG.clear()
    nl = shop.run(stores=['nl'])['results']['nl']
    assert nl['reused'] and nl['handle'] == 'ambientify-velora-1' and len(shop.products) == 1


def test_a_store_that_answers_too_late_gets_nothing_and_a_reason(shop, monkeypatch):
    monkeypatch.setattr(server, 'LIGHT_LOOKUP_SECONDS', 0.2)
    real = server._find_product_by_handle

    def slow(store, handle, hdrs):
        if store == 'de':
            server.time.sleep(0.8)
        return real(store, handle, hdrs)
    monkeypatch.setattr(server, '_find_product_by_handle', slow)
    r = shop.run()
    assert sorted(shop.by_store()) == ['com', 'nl']
    assert 'no answer' in r['results']['de']['error'] and r['results']['de']['verify_failed']


def test_a_broken_byte_in_the_log_stops_nothing(shop):
    shop.run(stores=['nl'])
    with open(shop.log, 'ab') as f:
        f.write(b'{"store": "nl", "product_name": "AMBIENTIFY Caf\xc3')
    assert shop.run(stores=['nl'])['results']['nl']['reused'] is True
    assert shop.check(stores=['de'])['success'] is True
    with server.app.test_client() as c:
        assert c.get('/api/history?portal=home_decor').status_code == 200
    assert server._light_channels_heal_once(stores=[]) is not None


def test_two_presses_at_the_same_moment(shop):
    server._LIGHT_CREATING.add(('nl', 'ambientify-velora'))
    r = shop.run(stores=['nl'])
    assert 'right now' in r['results']['nl']['error'] and not shop.products
    assert ('nl', 'ambientify-velora') in server._LIGHT_CREATING, 'the other press still owns it'


def test_a_press_that_looked_just_before_the_other_finished(shop, monkeypatch):
    """Both saw a free address; the second must look again before it creates."""
    shop.run(stores=['nl'])
    real, calls = server._light_publish_lookup, []

    def stale(ctx, rows):
        calls.append(1)
        if len(calls) == 1:
            return {'nl': {'name': 'AMBIENTIFY Velora', 'handle': 'ambientify-velora', 'state': 'new'}}
        return real(ctx, rows)
    monkeypatch.setattr(server, '_light_publish_lookup', stale)
    r = shop.run(stores=['nl'])
    assert r['results']['nl']['reused'] is True and len(shop.products) == 1


# ── per store: name, type, sku ───────────────────────────────────────────────

def test_every_store_gets_its_own_name_and_type_and_the_same_sku(shop):
    shop.run(product_name='LUNIFY Boca', product_names={'de': 'LUMIFY Boca'}, brief={**BRIEF, 'family': 'wall'},
             product_types={'nl': 'Oplaadbare wandlamp', 'de': 'Akku-Wandleuchte', 'com': 'Rechargeable wall light'})
    got = shop.by_store()
    assert {st: p['title'] for st, p in got.items()} == {'nl': 'LUNIFY Boca', 'de': 'LUMIFY Boca', 'com': 'LUNIFY Boca'}
    assert got['de']['handle'] == 'lumify-boca'
    assert {st: p['product_type'] for st, p in got.items()} == \
        {'nl': 'Oplaadbare wandlamp', 'de': 'Akku-Wandleuchte', 'com': 'Rechargeable wall light'}
    assert {p['variants'][0]['sku'] for p in got.values()} == {'TLS-LUNIFYBoca'}


def test_an_old_dashboard_tab_sends_one_type_and_still_works(shop):
    r = shop.run(product_types=None, product_type='Hanglamp', kaching=True, bundle_collection='bundel-2-4')
    assert r['success'] is True
    assert {p['product_type'] for p in shop.by_store().values()} == {'Hanglamp'}
    assert {st: p.get('template_suffix') for st, p in shop.by_store().items()} == server._LIGHT_LAYOUTS
    assert r['results']['nl']['collections'] == ['bundel-2-4'] and 'bundle' not in r['results']['nl']


def test_the_seo_title(shop):
    shop.run()
    tags = {st: m['value'] for st, m in shop.metafields if m['key'] == 'title_tag'}
    assert tags == {'nl': 'Oplaadbare tafellamp - AMBIENTIFY Velora', 'de': 'Akku-Tischlampe - AMBIENTIFY Velora',
                    'com': 'Rechargeable table lamp - AMBIENTIFY Velora'}
    assert len(server._light_seo_title('x' * 50, 'AMBIENTIFY Velora')) <= 60


# ── the layout ───────────────────────────────────────────────────────────────

def test_nl_and_de_get_the_bundle_layout_only_with_a_bundle(shop):
    shop.run()
    assert {st: p.get('template_suffix', '') for st, p in shop.by_store().items()} == \
        {'nl': '', 'de': '', 'com': 'bestseller-com'}


def test_a_lamp_that_goes_live_at_once_never_has_a_page_without_a_price(shop):
    r = shop.run(bundle=BUNDLE, activate=True)['results']
    made = shop.by_store()
    assert 'template_suffix' not in made['nl'] and 'template_suffix' not in made['de']
    assert made['com']['template_suffix'] == 'bestseller-com'
    assert r['nl']['activated'] and r['nl']['layout'] == ''
    assert any('kaching-standaard' in e for e in r['nl']['metafield_errors'])
    assert any('standaard-kaching' in e for e in r['de']['metafield_errors'])
    assert r['com']['metafield_errors'] == [] and len(shop.recipes) == 3


def test_an_old_tab_without_a_bundle_collection_gets_the_normal_page(shop):
    """It ticks 'kaching' by default; the bundle page without a deal has no price."""
    shop.run(product_types=None, kaching=True)
    assert 'template_suffix' not in shop.by_store()['de'] and 'template_suffix' not in shop.by_store()['nl']


def test_an_old_tab_with_a_bundle_collection_keeps_its_page(shop):
    shop.run(product_types=None, kaching=True, bundle_collection='bundels')
    assert shop.by_store()['nl']['template_suffix'] == 'kaching-standaard'


def test_an_old_tab_is_not_asked_a_question_it_has_no_button_for(shop):
    body = dict(stores=['nl'], option_name='Pack', option_values=['2 Pack', '4 Pack'])
    assert shop.run(product_types=None, **body)['success'] is True
    r = shop.run(**{**body, 'stores': ['de']})
    assert r['needs_option_ack'] is True and len(shop.products) == 1


# ── the words the operator typed ─────────────────────────────────────────────

def test_the_typed_kind_decides_the_category_and_the_menu(shop):
    shop.run(stores=['nl'], product_name='Namlan', product_types={'nl': 'Hanglamp'}, product_type='Hanglamp',
             brief={**BRIEF, 'power': 'mains'})
    assert shop.categories == [('nl', 'hg-13-9-5')] and len(shop.collects) == 2


def test_a_word_typed_for_one_store_decides_for_that_store(shop):
    shop.run(stores=['nl', 'de'], product_types={'nl': 'Tafellamp', 'de': 'Wandleuchte'}, brief={**BRIEF, 'power': 'mains'})
    assert dict(shop.categories) == {'nl': 'hg-13-5-5', 'de': 'hg-13-9-4'}


def test_wired_typed_in_one_box_counts_for_every_store(shop):
    shop.run(stores=['nl', 'com'], product_name='Namlan', brief={**BRIEF, 'power': 'rechargeable'},
             product_types={'nl': 'Bedrade tafellamp', 'com': 'Table lamp'})
    assert len(shop.collects) == 4                              # two wired collections in each store


def test_what_the_reading_filled_in_never_moves_a_lamp():
    """Every word of the table keeps the kind it stands for, in every language."""
    for fam, words in server._LIGHT_TYPE_WORDS.items():
        for power in ('mains', 'rechargeable', 'battery', 'solar', 'socket', 'unknown'):
            row = server._light_type_row(fam, power) or {}
            for st, word in row.items():
                got = server._light_brief_as_typed({'family': fam, 'power': power}, {st: word})
                # A night light that takes its power from the socket plugs in.
                want = 'plugin' if (fam, power) == ('night', 'socket') else fam
                assert got['family'] == want, (fam, power, st, word, got)


@pytest.mark.parametrize('typed, family, power, want_family, want_power', [
    ('Hanglamp', 'table', 'mains', 'pendant', 'mains'),
    ('Oplaadbare lamp', 'wall', 'rechargeable', 'wall', 'rechargeable'),      # says nothing about where it goes
    ('Draadloze lamp', 'pendant', 'battery', 'pendant', 'battery'),
    ('Solarlamp', 'portable', 'solar', 'portable', 'solar'),                  # its own word
    ('Oplaadbare tafellamp', 'table', 'mains', 'table', 'rechargeable'),
    ('Stekkerlamp', 'wall', 'unknown', 'plugin', 'socket'),
    ('Nachtlampje', 'plugin', 'socket', 'plugin', 'socket'),
    ('Nachtlampje', 'table', 'rechargeable', 'night', 'rechargeable'),
    ('Sterrenprojector', 'mood', 'socket', 'mood', 'socket'),
    ('', 'table', 'mains', 'table', 'mains'),
])
def test_the_brief_follows_the_typed_word(typed, family, power, want_family, want_power):
    b = server._light_brief_as_typed({'family': family, 'power': power}, {'nl': typed})
    assert (b['family'], b['power']) == (want_family, want_power)


def test_an_empty_box_never_gets_a_word_in_another_language(shop):
    shop.run(product_types={'nl': 'Tafellamp', 'de': '', 'com': ''})
    assert {st: p['product_type'] for st, p in shop.products} == {'nl': 'Tafellamp', 'de': 'Tischlampe', 'com': 'Table lamp'}
    shop.run(product_name='AMBIENTIFY Mira', product_types={'nl': 'Sterrenprojector'})
    made = {st: p['product_type'] for st, p in shop.products[3:]}
    assert made == {'nl': 'Sterrenprojector', 'de': '', 'com': ''}
    titles = {st: m['value'] for st, m in shop.metafields if m['key'] == 'title_tag'}
    assert titles == {'nl': 'Sterrenprojector - AMBIENTIFY Mira', 'de': 'AMBIENTIFY Mira', 'com': 'AMBIENTIFY Mira'}


def test_an_old_tab_gets_the_google_title_in_the_language_of_the_store(shop):
    shop.run(product_types=None, product_type='Oplaadbare tafellamp')
    assert {p['product_type'] for _, p in shop.products} == {'Oplaadbare tafellamp'}         # as before
    titles = {st: m['value'] for st, m in shop.metafields if m['key'] == 'title_tag'}
    assert titles == {'nl': 'Oplaadbare tafellamp - AMBIENTIFY Velora', 'de': 'Akku-Tischlampe - AMBIENTIFY Velora',
                      'com': 'Rechargeable table lamp - AMBIENTIFY Velora'}


def test_the_quantity_words_do_not_take_over_a_colour_or_a_size():
    c = server._light_opt_concept
    assert [c(x) for x in ('Farbe & Menge', 'Paketgröße', 'Kleur bundel', 'Menge', 'Bundel', 'Deal', 'Aantal', 'Pack')] == \
        ['colour', 'size', 'colour', 'quantity', 'quantity', 'quantity', 'quantity', 'quantity']


def test_with_a_bundle_every_store_has_its_own_layout(shop):
    r = shop.run(bundle=BUNDLE)
    assert {st: p.get('template_suffix') for st, p in shop.by_store().items()} == server._LIGHT_LAYOUTS
    assert r['results']['de']['layout'] == 'standaard-kaching'


def test_a_layout_that_is_not_in_the_theme_is_left_out_and_said(shop):
    shop.layouts.discard('standaard-kaching')
    r = shop.run(bundle=BUNDLE)
    assert 'template_suffix' not in shop.by_store()['de']
    assert any('standaard-kaching' in e for e in r['results']['de']['metafield_errors'])


def test_could_not_look_in_the_theme_is_not_a_no(shop):
    shop.themes_status = 403
    shop.run(bundle=BUNDLE)
    assert shop.by_store()['nl']['template_suffix'] == 'kaching-standaard'


# ── the bundle recipe ────────────────────────────────────────────────────────

def test_the_recipe_on_the_product(shop):
    r = shop.run(bundle={**BUNDLE, 'source': 'competitor'})
    assert len(shop.recipes) == 3
    for st, mf in shop.recipes:
        assert (mf['namespace'], mf['key'], mf['type']) == ('tls_portal', 'kaching_recipe', 'json')
        rec = json.loads(mf['value'])
        pid = r['results'][st]['product_id']
        assert mf['ownerId'] == rec['product_gid'] == f'gid://shopify/Product/{pid}'
        assert set(rec) == {'v', 'store', 'product_gid', 'title', 'handle', 'source', 'discount_name', 'block_title',
                            'price', 'tiers', 'created'}
        assert (rec['v'], rec['store'], rec['title'], rec['handle'], rec['source'], rec['price'], rec['block_title']) == \
            (1, st, 'AMBIENTIFY Velora', 'ambientify-velora', 'competitor', '39.95', '')
        assert rec['discount_name'] == {'nl': 'BUNDEL-DEAL', 'de': 'Bundle-Rabatt', 'com': 'Bundle sale'}[st]
        assert rec['tiers'] == [{'qty': 1, 'pct': 0}, {'qty': 2, 'pct': 29, 'badge': True, 'preselect': True},
                                {'qty': 4, 'pct': 50}]
        # Never where it came from, never a purchase price.
        assert 'glowhouse' not in mf['value'].lower() and 'http' not in mf['value']
        assert r['results'][st]['bundle'] == {'saved': True, 'recipe': rec}


def test_a_recipe_that_could_not_be_saved_is_still_handed_over(shop):
    shop.recipe_error = 'Owner is not allowed'
    r = shop.run(stores=['nl'], bundle=BUNDLE)
    b = r['results']['nl']['bundle']
    assert r['success'] is True and b['saved'] is False and 'not allowed' in b['error'] and b['recipe']['store'] == 'nl'


@pytest.mark.parametrize('tiers, why', [
    ([{'qty': 2, 'pct': 20}], 'two rows'),
    ([{'qty': 1, 'pct': 0}, {'qty': 2, 'pct': 0}], 'discount'),
    ([{'qty': 1, 'pct': 0}, {'qty': 11, 'pct': 20}], '1 to 10'),
    ([{'qty': 1, 'pct': 0}, {'qty': 2, 'pct': 95}], '0 to 90'),
    ([{'qty': 2, 'pct': 10}, {'qty': 2, 'pct': 20}], 'twice'),
    ([{'qty': True, 'pct': 0}, {'qty': 2, 'pct': 20}], '1 to 10'),
    ([{'qty': 1, 'pct': 0}, {'qty': 2, 'pct': float('nan')}], '0 to 90'),
    ([{'qty': '2', 'pct': 20}, 'x'], '1 to 10'),
])
def test_a_bundle_that_cannot_be_is_stopped_before_anything_is_written(shop, tiers, why):
    r = shop.run(bundle={'source': 'own', 'tiers': tiers})
    assert shop.status == 200 and r['success'] is False and why in r['bundle_problem'] and _nothing_written(shop)


def test_only_one_row_is_the_most_chosen_and_the_discount_has_one_decimal():
    b, why = server._light_bundle_clean({'source': 'x', 'tiers': [
        {'qty': 3, 'pct': 33.333, 'badge': True}, {'qty': 1, 'pct': 0, 'badge': True, 'preselect': True}]})
    assert why == '' and b == {'source': 'own', 'tiers': [{'qty': 1, 'pct': 0, 'badge': True, 'preselect': True},
                                                          {'qty': 3, 'pct': 33.3}]}
    assert server._light_bundle_clean(None) == (None, '')


# ── quantities are not variants ──────────────────────────────────────────────

@pytest.mark.parametrize('v', ['2 Pack', '4 pcs', '3 stuks', '1x Bäumlein', 'Kaufe 2, erhalte 1 GRATIS dazu',
                               'Buy 2 get 1 free', 'Koop 2 krijg 1 gratis', '2 + 2 gratis', 'Set of 3', '2er Set'])
def test_values_that_are_a_number_of_pieces(v):
    assert server._light_is_count_value(v)


@pytest.mark.parametrize('v', ['Zwart', '30 cm', '2x3 m', '5 W', 'Set 1', '2700K', 'E27', 'ø30', '3 lampen - 37"',
                               'Warm wit', '12V', 'Set of 30 cm'])
def test_values_that_are_a_kind_of_lamp(v):
    assert not server._light_is_count_value(v)


def test_quantities_as_variants_is_a_question_and_the_operator_decides(shop):
    kw = dict(option_name='Menge', option_values=['1x Bäumlein', 'Kaufe 2, erhalte 1 GRATIS dazu'])
    r = shop.run(**kw)
    assert shop.status == 200 and r['needs_option_ack'] is True and 'Menge' in r['option_why'] and _nothing_written(shop)
    assert shop.run(ack_option=True, **kw)['success'] is True


# ── photos, collections, category ────────────────────────────────────────────

def test_photos_get_our_name_and_a_description(shop):
    shop.run(stores=['de'], option_name='Color', option_values=['Black', 'White'],
             option_i18n={'de': {'name': 'Farbe', 'values': {'Black': 'Schwarz', 'White': 'Weiß'}}},
             images=['https://x.example/nora-1.png', 'https://x.example/nora-2.png', 'https://x.example/nora-3.png'],
             images_by_value={'Black': ['https://x.example/nora-2.png', 'https://x.example/nora-3.png'],
                              'White': ['https://x.example/nora-3.png']})
    assert [i['filename'] for _, i in shop.images] == [f'ambientify-velora-{n}.png' for n in (1, 2, 3)]
    assert [i['alt'] for _, i in shop.images] == ['Akku-Tischlampe AMBIENTIFY Velora',
                                                  'Akku-Tischlampe AMBIENTIFY Velora - Schwarz',
                                                  'Akku-Tischlampe AMBIENTIFY Velora']     # two colours = no colour


@pytest.mark.parametrize('name, brief, want', [
    ('AMBIENTIFY Velora', {'power': 'rechargeable', 'family': 'table'}, {'de': ['tls-2-0']}),
    ('CAMPIFY Luna', {'family': 'camping'}, {'nl': ['campify'], 'de': ['campify™'], 'com': ['campify']}),
    ('LUNIFY Boca', {'family': 'wall'}, {'nl': ['lunify'], 'de': ['lumify™'], 'com': ['lunify']}),
    ('LUMIFY Boca', {'family': 'wall'}, {'nl': ['lunify'], 'de': ['lumify™'], 'com': ['lunify']}),
    ('PLUGIFY Aora', {'family': 'plugin'}, {}),                # fills itself from the name
    ('Namlan', {'power': 'mains', 'family': 'table'},
     {'nl': ['bedrade-tafellampen', 'bedrade-verlichting'], 'com': ['bedrade-tafellampen', 'bedrade-verlichting']}),
    ('Skovlys', {'power': 'socket', 'family': 'pendant'},
     {'nl': ['hanglampen', 'bedrade-verlichting'], 'com': ['hanglampen', 'bedrade-verlichting']}),
    ('Skovlys', {'power': 'rechargeable', 'family': 'table'}, {}),
])
def test_the_menu_collections_that_are_filled_by_hand(name, brief, want):
    got = {st: server._light_collections_for(st, name, brief) for st in ('nl', 'de', 'com')}
    assert {k: v for k, v in got.items() if v} == want


def test_the_lamp_lands_in_its_collection_and_a_missing_one_is_said(shop, monkeypatch):
    r = shop.run()
    assert r['results']['de']['collections'] == ['tls-2-0'] and [st for st, _ in shop.collects] == ['de']
    monkeypatch.setattr(server, '_probe_collection_by_handle', lambda *a: (None, None))
    r = shop.run(product_name='AMBIENTIFY Mira', stores=['de'])
    assert any('tls-2-0' in e for e in r['results']['de']['metafield_errors'])


def test_the_shopify_category(shop, monkeypatch):
    shop.run(stores=['nl'])
    assert shop.categories == [('nl', 'hg-13-5-5')]
    assert set(server._LIGHT_CATEGORY) == set(server._LIGHT_TYPE_FAMILIES)
    monkeypatch.setattr(server, '_light_gql', lambda *a, **k: (None, 'HTTP 500'))
    r = shop.run(stores=['nl'], product_name='AMBIENTIFY Mira')
    assert r['success'] and any('category' in e for e in r['results']['nl']['metafield_errors'])


# ── when it goes wrong ───────────────────────────────────────────────────────

def test_every_store_failed_is_an_answer_with_reasons(shop):
    shop.create_status.update(nl=422, de=422, com=422)
    r = shop.run()
    assert shop.status == 200 and r['success'] is False
    assert all('422' in v['error'] for v in r['results'].values()) and 'nl:' in r['error']


def test_a_crash_in_one_store_does_not_stop_the_others(shop, monkeypatch):
    real = server._light_publish_store

    def boom(store, ctx, row):
        if store == 'de':
            raise ValueError('x')
        return real(store, ctx, row)
    monkeypatch.setattr(server, '_light_publish_store', boom)
    r = shop.run()
    assert r['success'] and 'Press Publish again' in r['results']['de']['error']
    assert r['results']['com']['product_id'] and server._LIGHT_BUSY['n'] == 0 and not server._LIGHT_CREATING


def test_a_restart_waits_while_a_lamp_is_being_published(shop, monkeypatch):
    seen = []
    monkeypatch.setattr(server, '_publish_to_all_channels',
                        lambda *a: (seen.append(server._LIGHT_BUSY['n']), (['Online Store'], []))[1])
    shop.run(stores=['nl'])
    assert seen == [1] and server._LIGHT_BUSY['n'] == 0


def test_the_name_is_taken_at_once_after_publishing(shop):
    server._LIGHT_CATALOG['nl'] = (0, [])
    shop.run(stores=['nl'])
    assert 'nl' not in server._LIGHT_CATALOG


def test_the_log_keeps_the_page_and_the_bundle(shop):
    shop.run(stores=['nl'], bundle=BUNDLE)
    row = json.loads(shop.log.read_text(encoding='utf-8').strip())
    assert row['source_url'] == URL and row['source_title'] == 'Nora' and row['bundle']['tiers'][1]['pct'] == 29
    assert row['portal'] == 'home-decor'


# ── the other shop's names ───────────────────────────────────────────────────

def test_the_other_shops_name_in_our_text_is_a_question(shop):
    c = {'nl': {'description': 'De Nora lamp van Glowhouse is zacht.'}}
    r = shop.run(stores=['nl'], content=c)
    assert r['needs_claim_ack'] and r['claim_report']['nl']['names'] == ['Nora', 'Glowhouse'] and _nothing_written(shop)
    assert 'name of the other shop' in r['error']
    assert shop.run(stores=['nl'], content=c, ack_claims=True)['success'] is True


def test_our_own_name_may_contain_their_word(shop):
    r = shop.run(stores=['nl'], product_name='PLUGIFY Nora', content={'nl': {'description': 'De PLUGIFY Nora is zacht.'}})
    assert r['success'] is True


def test_the_type_word_of_every_store_is_never_a_claim(shop):
    """The DE text must say 'Akku-Tischlampe'; that word may not become a question."""
    r = shop.run(stores=['de'], brief={}, source_text='A soft lamp for the hallway.',
                 content={'de': {'description': 'Die AMBIENTIFY Velora ist eine Akku-Tischlampe.'}})
    assert r['success'] is True
