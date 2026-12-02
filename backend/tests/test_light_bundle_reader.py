# -*- coding: utf-8 -*-
"""The competitor's bundle, read from the parts of their page.

venek, 2026-12-02: "bundels in kaching overnemen van concurrent of zelf maken". The
numbers are from real lamp pages read that day (shop names left out). Two rules:
the percentage comes from the LIVE price of one piece, never from the shop's own
texts, and a page we could not read is never "they have no bundle"."""
import html
import json

import pytest

import server


class _R:
    def __init__(self, status=200, text='', url=''):
        self.status_code = status
        self.text = text
        self.url = url


def kaching(bars, unit=None, deal=None, pid=11, cfg=None, attrs='', escape=False, variants=None, badges=None, block_pid=None,
            prod=None):
    """A product page with one Kaching deal on it."""
    d = {'id': 'd1', 'versionId': 'v1', 'blockVisibility': 'selected-products', 'selectedProductIds': [pid],
         'dealBars': bars, 'badges': badges or [], **(deal or {})}
    raw = json.dumps(d)
    out = [f'<script id="kaching-bundles-config" type="application/json">'
           f'{json.dumps({"productId": pid, "marketId": 5, "currencyRate": 1, **(cfg or {})})}</script>']
    if unit is not None or variants:
        vs = variants or [{'id': 1, 'price': round(unit * 100)}]
        out.append(f'<script class="kaching-bundles-product" data-main="true" data-product-id="{pid}" type="application/json">'
                   f'{json.dumps({"id": pid, "variants": vs, "selectedVariantId": vs[0]["id"], **(prod or {})})}</script>')
    out.append(f'<script class="kaching-bundles-deal-block-settings" data-product-id="{block_pid or pid}" {attrs}'
               f'type="application/json">{html.escape(raw) if escape else raw}</script>')
    return '<html>' + ''.join(out) + '</html>'


def bar(qty, kind='default', value=None, **kw):
    return {'id': f'b{qty}', 'dealBarType': 'quantity-break', 'quantity': qty, 'discountType': kind,
            'discountValue': value, 'title': f'{qty}x', **kw}


def tiers(got):
    return [(t['qty'], t['pct']) for t in got['tiers']]


# ── Kaching ──────────────────────────────────────────────────────────────────

def test_three_rows_with_a_badge_and_a_chosen_row():
    page = kaching([bar(1), bar(2, 'percentage', 29), bar(4, 'percentage', 50)], unit=34.95,
                   deal={'preselectedDealBarId': 'b2'}, badges=[{'attachedTo': {'dealBarId': 'b2'}}])
    got = server._cb_read(page)
    assert got['status'] == 'found' and got['app'] == 'Kaching'
    assert got['tiers'] == [{'qty': 1, 'pct': 0}, {'qty': 2, 'pct': 29, 'badge': True, 'preselect': True},
                            {'qty': 4, 'pct': 50}]
    assert [(r['qty'], r['price']) for r in got['rows']] == [(1, 34.95), (2, 49.63), (4, 69.9)]


def test_default_means_no_discount_whatever_number_is_left_behind():
    assert tiers(server._cb_read(kaching([bar(1, 'default', 40.99), bar(2, 'percentage', 29)], unit=34.95))) == \
        [(1, 0), (2, 29)]


@pytest.mark.parametrize('unit, bars, want', [
    (39, [(1, 39), (2, 59), (4, 89)], [(1, 0), (2, 24.4), (4, 42.9)]),
    (34.95, [(1, 34.95), (2, 49.95), (4, 99.95)], [(1, 0), (2, 28.5), (4, 28.5)]),
    (89.95, [(1, 89.95), (2, 129.95)], [(1, 0), (2, 27.8)]),
])
def test_a_price_for_the_whole_set_becomes_a_percentage(unit, bars, want):
    assert tiers(server._cb_read(kaching([bar(q, 'specific', v) for q, v in bars], unit=unit))) == want


def test_an_amount_off_every_piece():
    assert tiers(server._cb_read(kaching([bar(1), bar(2, 'amount', 10)], unit=40))) == [(1, 0), (2, 25)]


def test_no_row_for_one_piece_gets_one_and_says_so():
    """'2 + 2 gratis' for 39.95 and '4 + 4 gratis' for 79.95 at 39.99 a piece."""
    got = server._cb_read(kaching([bar(4, 'specific', 39.95), bar(8, 'specific', 79.95)], unit=39.99))
    assert tiers(got) == [(1, 0), (4, 75), (8, 75)]
    assert any('1x row' in n for n in got['notes'])


def test_buy_one_get_one():
    got = server._cb_read(kaching([
        {'id': 'a', 'dealBarType': 'bxgy', 'buyQuantity': 1, 'getQuantity': '', 'title': 'Een'},
        {'id': 'b', 'dealBarType': 'bxgy', 'buyQuantity': 2, 'getQuantity': 1, 'getDiscountType': 'percentage',
         'getDiscountValue': 100, 'title': '2+1'}], unit=30))
    assert tiers(got) == [(1, 0), (3, 33.3)] and any('buy 2, get 1' in n for n in got['notes'])


def test_a_row_with_other_products_is_left_out_and_said():
    got = server._cb_read(kaching([bar(1), bar(2, 'percentage', 20), {'id': 'x', 'dealBarType': 'bundle'}], unit=30))
    assert tiers(got) == [(1, 0), (2, 20)] and any('other products' in n for n in got['notes'])


def test_a_discount_kind_we_do_not_know_is_left_out_not_guessed():
    got = server._cb_read(kaching([bar(1), bar(2, 'percentage', 20), bar(3, 'something-new', 5)], unit=30))
    assert tiers(got) == [(1, 0), (2, 20)] and any('Row 3' in n for n in got['notes'])


def test_the_price_of_one_piece_comes_from_the_deal_page_itself():
    """The product .json can be in another currency than the deal (measured: 34.95 there, 39 here)."""
    assert tiers(server._cb_read(kaching([bar(1), bar(2, 'specific', 59)], unit=39), unit=20.0)) == [(1, 0), (2, 24.4)]


def test_without_any_price_a_set_price_cannot_become_a_percentage():
    got = server._cb_read(kaching([bar(1), bar(2, 'specific', 59)]))
    assert got['status'] == 'app_unreadable' and got['tiers'] == []      # there IS an offer, we just cannot use it
    got = server._cb_read(kaching([bar(1), bar(2, 'specific', 59), bar(3, 'percentage', 10)]))
    assert tiers(got) == [(1, 0), (3, 10)] and any('not known' in n for n in got['notes'])


def test_variants_with_different_prices_are_mentioned():
    got = server._cb_read(kaching([bar(1), bar(2, 'percentage', 20)],
                                  variants=[{'id': 1, 'price': 3000}, {'id': 2, 'price': 4000}]))
    assert any('different prices' in n for n in got['notes'])


def test_escaped_json_is_read_too():
    assert tiers(server._cb_read(kaching([bar(1), bar(2, 'percentage', 20, title='2x "duo"')], unit=30, escape=True))) == \
        [(1, 0), (2, 20)]


def test_a_deal_for_another_product_or_country_is_not_taken():
    rows = [bar(1), bar(2, 'percentage', 20)]
    for page in (kaching(rows, unit=30, deal={'selectedProductIds': [99]}),
                 kaching(rows, unit=30, block_pid=99),
                 kaching(rows, unit=30, deal={'marketId': 7}),
                 kaching(rows, unit=30, deal={'excludedMarketIds': [5]}),
                 kaching(rows, unit=30, deal={'blockVisibility': 'excluded-products', 'excludedProductIds': [11]}),
                 kaching(rows, unit=30, prod={'collectionIds': [3]},
                         deal={'blockVisibility': 'excluded-products', 'excludedCollectionIds': [3]}),
                 kaching(rows, unit=30, prod={'collectionIds': []},
                         deal={'blockVisibility': 'selected-collections', 'selectedCollectionIds': [3]})):
        got = server._cb_read(page)
        assert got['status'] == 'app_present_no_deal' and got['app'] == 'Kaching' and got['tiers'] == []


def test_an_empty_deal_is_an_app_without_a_deal():
    page = '<script class="kaching-bundles-deal-block-settings" type="application/json">   </script>'
    got = server._cb_read(page)
    assert got['status'] == 'app_present_no_deal' and 'Kaching' in got['note']


def test_a_deal_that_is_broken_is_said_to_be_unreadable():
    page = '<script class="kaching-bundles-deal-block-settings" type="application/json">{"dealBars": [</script>'
    assert server._cb_read(page)['status'] == 'app_unreadable'


def test_the_deal_of_this_lamp_goes_before_one_for_the_whole_shop():
    shopwide = kaching([bar(1), bar(2, 'percentage', 5)], unit=30, deal={'id': 'all', 'blockVisibility': 'all-products'})
    own = kaching([bar(1), bar(2, 'percentage', 20)], unit=30, deal={'id': 'own'})
    here = kaching([bar(1), bar(2, 'percentage', 30)], unit=30, deal={'id': 'nl', 'marketId': 5})
    assert tiers(server._cb_read(shopwide + own)) == [(1, 0), (2, 20)]
    assert tiers(server._cb_read(own + shopwide)) == [(1, 0), (2, 20)]
    assert tiers(server._cb_read(own + here)) == [(1, 0), (2, 30)]


def test_buy_one_get_one_without_the_get_fields_is_free():
    """Kaching leaves them out when nobody touched them. An empty value is something else."""
    row = {'id': 'b', 'dealBarType': 'bxgy', 'buyQuantity': 1, 'getQuantity': 1, 'title': '1+1'}
    one = {'id': 'a', 'dealBarType': 'bxgy', 'buyQuantity': 1, 'getQuantity': '', 'title': 'Een'}
    assert tiers(server._cb_read(kaching([one, row], unit=30))) == [(1, 0), (2, 50)]
    assert server._cb_read(kaching([one, {**row, 'getDiscountType': 'default'}], unit=30))['status'] == 'app_present_no_deal'


def test_an_amount_in_another_currency_is_changed_into_the_one_on_the_page():
    """59 euro in the deal, the page shows dollars (1 euro = 1.10 dollar): 64.90 for two."""
    rows = [bar(1), bar(2, 'specific', 59)]
    plain = kaching(rows, unit=42.9, cfg={'currencyRate': 1.1})
    assert tiers(server._cb_read(plain)) == [(1, 0), (2, 24.4)]
    same = kaching(rows, unit=39, cfg={'currencyRate': 1.1, 'marketCurrencyCode': 'EUR'},
                   deal={'currency': {'currencyCode': 'EUR', 'currencyRate': 1}})
    assert tiers(server._cb_read(same)) == [(1, 0), (2, 24.4)]
    other = kaching(rows, unit=42.9, cfg={'currencyRate': 1.1, 'marketCurrencyCode': 'USD'},
                    deal={'currency': {'currencyCode': 'EUR', 'currencyRate': 1}})
    assert tiers(server._cb_read(other)) == [(1, 0), (2, 24.4)]
    # a percentage is the same in every currency
    assert tiers(server._cb_read(kaching([bar(1), bar(2, 'percentage', 20)], unit=42.9, cfg={'currencyRate': 1.1}))) == \
        [(1, 0), (2, 20)]


def test_an_offer_we_had_to_leave_out_is_not_no_bundle():
    for bars in ([bar(1), {'id': 'x', 'dealBarType': 'bundle'}],            # a set with other lamps
                 [bar(1), bar(2, 'something-new', 5)],                      # a kind we do not know
                 [bar(1), bar(12, 'percentage', 50)],                       # more than the cart can do
                 [bar(1), bar(2, 'percentage', 99)]):                       # cannot be right
        got = server._cb_read(kaching(bars, unit=30))
        assert got['status'] == 'app_unreadable' and got['tiers'] == [] and got['app'] == 'Kaching', bars


def test_a_discount_on_one_piece_alone_is_not_a_bundle():
    got = server._cb_read(kaching([bar(1, 'percentage', 10)], unit=30))
    assert got['status'] != 'found' and got['tiers'] == []


def test_a_deal_that_is_cut_off_is_not_no_bundle():
    page = kaching([bar(1), bar(2, 'percentage', 20)], unit=30)
    cut = page[:page.index('"dealBars"') + 30]
    assert server._cb_read(cut)['status'] == 'app_unreadable'


def test_a_broken_page_cannot_keep_the_server_busy():
    start = server.time.time()
    server._cb_read('<script ' * 60000)
    server._cb_read('<script class="' + 'a ' * 200000)
    assert server.time.time() - start < 5


def test_two_deals_on_one_lamp_are_mentioned():
    one = kaching([bar(1), bar(2, 'percentage', 20)], unit=30)
    two = kaching([bar(1), bar(3, 'percentage', 30)], unit=30, deal={'id': 'd2'})
    got = server._cb_read(one + two)
    assert tiers(got) == [(1, 0), (2, 20)] and any('2 of their deals' in n for n in got['notes'])
    # The same deal twice in the page is one deal.
    assert not server._cb_read(one + one)['notes']


def test_a_running_price_test_is_mentioned():
    got = server._cb_read(kaching([bar(1), bar(2, 'percentage', 20)], unit=30, cfg={'abTestsRunning': True}))
    assert any('testing' in n for n in got['notes'])


def test_only_rows_without_a_discount_is_no_deal():
    assert server._cb_read(kaching([bar(1), bar(2)], unit=30))['status'] == 'app_present_no_deal'


@pytest.mark.parametrize('rows, left_out', [
    ([bar(1), bar(2, 'percentage', 20), bar(12, 'percentage', 50)], '12x left out'),
    ([bar(1), bar(2, 'percentage', 20), bar(3, 'specific', 200)], '3x left out: it costs more'),
    ([bar(1), bar(2, 'percentage', 20), bar(3, 'percentage', 99)], '3x left out: 99%'),
    ([bar(1), bar(2, 'percentage', 20), bar(2, 'percentage', 30)], 'two rows with 2x'),
])
def test_rows_we_cannot_use_are_left_out_and_named(rows, left_out):
    got = server._cb_read(kaching(rows, unit=30))
    assert tiers(got) == [(1, 0), (2, 20)] and any(left_out in n for n in got['notes'])


# ── the other apps ───────────────────────────────────────────────────────────

def _releasit(offers):
    return f'<script>var _RSI_COD_FORM_QUANTIY_OFFERS = {json.dumps(offers)}; var x = [1];</script>'


def test_releasit():
    offer = {'type': 'quantity-offer', 'isActive': True, 'pIds': ['77'], 'offers': [
        {'qty': 1, 'ds': {'t': 'percentage', 'v': 0}, 'title': '1 lamp'},
        {'qty': 2, 'ds': {'t': 'fixed', 'v': 2000}, 'title': '2 [lamps]'},
        {'qty': 4, 'ds': {'t': 'fixed', 'v': 7096}, 'title': '4 lamps', 'bestDealBadge': {'show': True}, 'pres': True}]}
    other = {**offer, 'pIds': ['88'], 'offers': [{'qty': 2, 'ds': {'t': 'percentage', 'v': 2500}}]}
    got = server._cb_read(_releasit([other, {**offer, 'isActive': False}, offer]), unit=34.99, pid='77')
    assert tiers(got) == [(1, 0), (2, 28.6), (4, 50.7)] and got['app'] == 'Releasit'
    assert got['tiers'][2]['badge'] is True and got['tiers'][2]['preselect'] is True
    assert tiers(server._cb_read(_releasit([other]), unit=34.99, pid='88')) == [(1, 0), (2, 25)]
    assert server._cb_read(_releasit([other]), unit=34.99, pid='77')['status'] == 'app_present_no_deal'


def test_the_number_on_the_page_goes_before_the_one_we_were_sent():
    """Without the product data the import makes a number up; their page has the real one."""
    rows = [bar(1), bar(2, 'percentage', 20)]
    assert tiers(server._cb_read(kaching(rows, unit=30), pid='99999')) == [(1, 0), (2, 20)]
    offer = {'type': 'quantity-offer', 'isActive': True, 'pIds': ['77'], 'offers': [
        {'qty': 1, 'ds': {'t': 'percentage', 'v': 0}}, {'qty': 2, 'ds': {'t': 'percentage', 'v': 2500}}]}
    page = '<script>var meta = {"page":{"pageType":"product","rtyp":"product","rid":77}};</script>' + _releasit([offer])
    assert tiers(server._cb_read(page, unit=30, pid='99999')) == [(1, 0), (2, 25)]


def test_offers_for_more_lamps_and_no_number_is_not_guessed():
    offer = {'type': 'quantity-offer', 'isActive': True, 'pIds': ['77'], 'offers': [
        {'qty': 1, 'ds': {'t': 'percentage', 'v': 0}}, {'qty': 2, 'ds': {'t': 'percentage', 'v': 2500}}]}
    two = server._cb_read(_releasit([offer, {**offer, 'pIds': ['88']}]), unit=30)
    assert two['status'] == 'app_unreadable' and any('which one' in n for n in two['notes'])
    one = server._cb_read(_releasit([offer]), unit=30)
    assert tiers(one) == [(1, 0), (2, 25)] and any('Check on their page' in n for n in one['notes'])
    fast = [{'enabled': True, 'item': {'type': 'product', 'item_id': str(i)}, 'discounts': [
        {'quantity': 1, 'type': 'PER', 'value': 0}, {'quantity': 2, 'type': 'PER', 'value': 10}]} for i in (1, 2)]
    page = f'<script>let s=({json.dumps(fast)}); window.FastBundleVolumeOffers=s;</script>'
    assert server._cb_read(page, unit=30)['status'] == 'app_unreadable'


def test_a_discount_kind_of_another_app_we_do_not_know_is_left_out():
    offer = {'type': 'quantity-offer', 'isActive': True, 'pIds': ['77'], 'offers': [
        {'qty': 1, 'ds': {'t': 'none', 'v': 0}}, {'qty': 2, 'ds': {'t': 'percentage', 'v': 2500}},
        {'qty': 3, 'ds': {'t': 'price', 'v': 5900}}]}
    got = server._cb_read(_releasit([offer]), unit=30, pid='77')
    assert tiers(got) == [(1, 0), (2, 25)] and any('3x could not be read' in n for n in got['notes'])


def test_an_empty_list_of_fast_bundle_loads_later():
    page = '<script>let s=([]); window.FastBundleVolumeOffers=s;</script>'
    assert server._cb_read(page, unit=30, pid='1')['status'] == 'app_unreadable'


def test_fast_bundle_takes_its_amount_off_the_total():
    offers = [{'enabled': True, 'item': {'type': 'product', 'item_id': '77'}, 'discounts': [
        {'quantity': 1, 'type': 'FIX', 'value': 0, 'description': 'Buy 1', 'is_default': True},
        {'quantity': 2, 'type': 'PER', 'value': 10, 'description': 'Buy 2'},
        {'quantity': 3, 'type': 'FIX', 'value': 10, 'description': 'Buy 3+', 'badge': 'Most popular'}]}]
    page = f'<script>let s=({json.dumps(offers)}); window.FastBundleVolumeOffers=s;</script>'
    got = server._cb_read(page, unit=15, pid='77')
    assert tiers(got) == [(1, 0), (2, 10), (3, 22.2)] and got['tiers'][2]['badge'] is True
    assert got['tiers'][0]['preselect'] is True
    assert server._cb_read(page, unit=15, pid='78')['status'] == 'app_present_no_deal'


@pytest.mark.parametrize('mark, app', [
    ('<script src="https://cdn.widebundle.com/scripttag.js"></script>', 'Wide Bundles'),
    ('<!-- BEGIN app block: shopify://apps/bundler-bundles-app/blocks/x -->', 'Bundler'),
    ('<div id="bundle-volume-discounts"></div>', 'Vitals'),
    ('<script src="/apps/rebolt-bundles/x.js"></script>', 'Rebolt'),
    ('<div class="zoorix-cart"></div>', 'Zoorix'),
])
def test_an_app_that_loads_its_offer_later_is_named(mark, app):
    got = server._cb_read(mark)
    assert got['status'] == 'app_unreadable' and got['app'] == app and 'fill in the rows yourself' in got['note']


def test_kaching_without_a_deal_next_to_another_app():
    page = '<script class="kaching-bundles-deal-block-settings" type="application/json"></script>' \
           '<div id="bundle-volume-discounts"></div>'
    got = server._cb_read(page)
    assert (got['status'], got['app']) == ('app_unreadable', 'Vitals')


@pytest.mark.parametrize('page', ['', '<html><body>Vitals are important. Bundle of joy.</body></html>',
                                  '<p>2x for 49.95</p>'])
def test_a_page_without_any_bundle_app(page):
    got = server._cb_read(page)
    assert got['status'] == 'no_bundle' and got['tiers'] == [] and got['app'] is None
    assert 'theme is not seen' in got['note']                       # what we cannot see is said


@pytest.mark.parametrize('page', [
    '<script class="kaching-bundles-deal-block-settings">[1, 2]</script>',
    '<script class="kaching-bundles-deal-block-settings">{"dealBars": "x", "badges": 5}</script>',
    '<script>var _RSI_COD_FORM_QUANTIY_OFFERS = [{"type": "quantity-offer", "isActive": true, "offers": 5}]</script>',
    '<script>let s=([{"enabled": true, "item": 5, "discounts": [5]}]); window.FastBundleVolumeOffers=s;</script>',
    '<script>var _RSI_COD_FORM_QUANTIY_OFFERS = [[[[</script>',
])
def test_odd_data_never_breaks_the_reader(page):
    got = server._cb_read(page, unit=10, pid='1')
    assert got['status'] in ('app_unreadable', 'app_present_no_deal') and got['tiers'] == []


# ── the route ────────────────────────────────────────────────────────────────

@pytest.fixture()
def api(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')
    asked = []

    def get(answer):
        def f(url, **kw):
            asked.append(url)
            if isinstance(answer, Exception):
                raise answer
            return answer
        monkeypatch.setattr(server, '_scrape_get', f)

    def call(**body):
        with server.app.test_client() as c:
            r = c.post('/api/lighting/bundle_read', json=body)
        assert r.status_code == 200
        return r.get_json()
    call.asked, call.page = asked, get
    return call


def test_the_parts_the_browser_read_are_used_and_our_server_is_left_alone(api):
    page = kaching([bar(1), bar(2, 'specific', 59)], unit=39)
    got = api(url='https://shop.example/products/x', scripts=[page[:400], page[400:]][:1] + [page])
    assert tiers(got) == [(1, 0), (2, 24.4)] and api.asked == []


def test_a_page_the_browser_read_without_a_bundle(api):
    assert api(url='https://shop.example/products/x', scripts=[])['status'] == 'no_bundle' and api.asked == []


def test_our_server_tries_when_the_browser_could_not(api):
    api.page(_R(200, kaching([bar(1), bar(2, 'percentage', 20)], unit=30)))
    assert tiers(api(url='https://shop.example/products/x')) == [(1, 0), (2, 20)] and len(api.asked) == 1


@pytest.mark.parametrize('answer', [_R(429), _R(403), _R(500), _R(200, '  '), TimeoutError('timed out'),
                                    ConnectionError('no route')])
def test_a_page_we_could_not_read_is_never_no_bundle(api, answer):
    api.page(answer)
    got = api(url='https://shop.example/products/x')
    assert got['status'] == 'blocked' and 'do not know' in got['note'] and got['tiers'] == []


SHOP = '<script>Shopify.shop = "x"; var s = "https://cdn.shopify.com/x.js"</script>'
URL = 'https://shop.example/products/x'


@pytest.mark.parametrize('page, end, status', [
    (SHOP, URL, 'no_bundle'),
    (SHOP, 'https://www.shop.example/nl/products/x', 'no_bundle'),
    (SHOP, 'https://shop.example/', 'blocked'),                             # sent to the home page
    (SHOP, 'https://shop.example/password', 'blocked'),
    ('<html>Checking your browser</html>', URL, 'blocked'),                 # not the shop at all
    (SHOP + ' ' * 100, URL, 'no_bundle'),
])
def test_no_counts_only_when_this_was_the_whole_page_of_the_lamp(api, page, end, status):
    api.page(_R(200, page, end))
    assert api(url=URL)['status'] == status


def test_a_page_that_is_too_large_to_read_is_not_no_bundle(api, monkeypatch):
    monkeypatch.setattr(server, '_CB_MAX_HTML', 200)
    api.page(_R(200, SHOP + 'x' * 500, URL))
    assert api(url=URL)['status'] == 'blocked'


def test_no_address(api):
    assert api(url='')['status'] == 'blocked' and api(url='file:///etc/passwd')['status'] == 'blocked'
    assert api.asked == []


def test_the_old_route_for_a_tab_that_is_still_open(monkeypatch, api):
    api.page(_R(200, kaching([bar(1), bar(2, 'percentage', 20)], unit=30)))
    with server.app.test_client() as c:
        r = c.get('/api/lighting/bundle_suggest?url=https://shop.example/products/x').get_json()
        assert r['detected'] == [{'qty': 2, 'discount': 20, 'type': 'percentage'}] and r['suggestion'] is None
        api.page(_R(429))
        r = c.get('/api/lighting/bundle_suggest?url=https://shop.example/products/x')
        assert r.status_code == 502
