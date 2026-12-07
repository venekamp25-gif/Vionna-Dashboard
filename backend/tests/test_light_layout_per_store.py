# -*- coding: utf-8 -*-
"""Home Decor: a lamp gets the bundle layout of ITS OWN store, and a layout that the live
theme of that store does not have is said in that store's result, never passed in silence.

AMBIENTIFY Svala, 2 Dec 2026: the portal (then v1.331) put the Dutch 'kaching-standaard'
on the German lamp too. The German theme has no such layout, and Shopify then shows its
normal product page without a word. It was found by hand on 7 Dec."""
import json
import time

import pytest

import server
from test_light_publish_stores import shop, BUNDLE  # noqa: F401

# What each live theme really has (skill kaching-bundels-portaal, step 6).
LIVE_THEMES = {'nl': {'kaching-standaard'}, 'de': {'standaard-kaching'}, 'com': {'bestseller-com'}}


def _layout_warnings(result):
    return [e for e in result['metafield_errors'] if 'live theme' in e or 'did not keep' in e]


def test_every_store_has_its_own_bundle_layout():
    assert server._LIGHT_LAYOUTS == {'nl': 'kaching-standaard', 'de': 'standaard-kaching', 'com': 'bestseller-com'}


@pytest.mark.parametrize('sent', ['kaching-standaard', 'standaard-kaching', 'bestseller-com', 'hanglampen'])
def test_a_layout_word_that_is_sent_never_goes_to_another_store(shop, sent):
    """An older page sends one word for every store. Each store gets its own layout."""
    shop.layouts_by_store = LIVE_THEMES
    r = shop.run(product_types=None, kaching=True, template_suffix=sent)['results']
    assert {st: p.get('template_suffix') for st, p in shop.by_store().items()} == server._LIGHT_LAYOUTS
    assert {st: (res['layout'], res['layout_in_theme']) for st, res in r.items()} == \
        {st: (layout, True) for st, layout in server._LIGHT_LAYOUTS.items()}
    assert not any(_layout_warnings(res) for res in r.values())


def test_a_layout_that_left_the_live_theme_is_said_after_the_write(shop):
    """The look before the write remembers ten minutes. The one after looks again."""
    shop.layouts_by_store = {**LIVE_THEMES, 'de': set()}               # e.g. another theme went live in DE
    server._LIGHT_LAYOUT_CACHE[('de', 'standaard-kaching')] = (time.time(), True)   # seen a minute ago
    de = shop.run(stores=['de'], bundle=BUNDLE)['results']['de']
    assert de['layout'] == 'standaard-kaching' and de['layout_in_theme'] is False
    (said,) = _layout_warnings(de)
    assert said.startswith('the layout "standaard-kaching" is not in the live theme of this store')
    assert 'normal product page' in said
    assert json.loads(shop.log.read_text('utf-8').splitlines()[-1])['layout_in_theme'] is False


def test_could_not_look_in_the_theme_is_said_never_a_quiet_yes(shop):
    shop.themes_status = 403
    r = shop.run(bundle=BUNDLE)['results']
    for st, layout in server._LIGHT_LAYOUTS.items():
        assert (r[st]['layout'], r[st]['layout_in_theme']) == (layout, None)
        (said,) = _layout_warnings(r[st])
        assert said.startswith(f'could not check whether the layout "{layout}" is in the live theme')


def test_a_second_press_says_the_lamp_has_a_layout_its_theme_does_not_have(shop):
    """As AMBIENTIFY Svala in DE. The page stays as it is (it may be live), but it is said."""
    shop.layouts_by_store = LIVE_THEMES
    shop.run(stores=['de'])
    shop.lamps[901]['template_suffix'] = 'kaching-standaard'
    de = shop.run(stores=['de'], bundle=BUNDLE)['results']['de']
    assert de['reused'] and de['layout'] == 'kaching-standaard' and de['layout_in_theme'] is False
    (said,) = _layout_warnings(de)
    assert '"kaching-standaard" is not in the live theme' in said and 'Pick "standaard-kaching"' in said
    assert not any('template_suffix' in (body.get('product') or {}) for _, body in shop.puts)


def test_a_layout_shopify_did_not_keep_is_said(shop):
    shop.keeps_layout = False
    com = shop.run(stores=['com'])['results']['com']
    assert (com['layout'], com['layout_in_theme']) == ('', True)
    assert _layout_warnings(com) == ['Shopify did not keep the layout "bestseller-com": the lamp has the normal product page']
