# -*- coding: utf-8 -*-
"""The two publish guards must still be CALLED, not merely exist.

`_guard_accessory_sizes` (accessories are One Size, never XS-XL) and
`_derive_color_from_handle` (never invent a colour) each have their own unit
tests, but those call the helper directly. Nothing checked that the code which
actually writes to Shopify still goes through them -- so a call site could be
deleted with the whole suite green and the bug it exists for would be back in
full.

Measured on origin/main (c901f46), 2026-12-08, by deleting each call site and
running the whole suite: FOUR of the five were unguarded (all 2410 tests stayed
green). The fifth, `_aq_sizes_for_store`, was already covered by
test_after_quotation.py::test_accessory_sizes_become_the_stores_own_one_size,
so it gets no test here -- the four below are the ones that were open.

That matters because of what sits behind each one:

  * `/api/publish` and `/api/publish/create_variant` seed `sizes` from
    `_listing_sizes(data.get('sizes'))`, which falls back to
    LISTING_DEFAULT_SIZES = ['XS','S','M','L','XL'] whenever the caller sends
    no sizes. Without the guard a cat:accessory publishes with
    "Taille: XS-XL" -- the Daphne (sunglasses) and Aline (handbag) failure --
    and the same list goes to `_std_chart_for`, so the accessory gets a
    clothing size chart on top.
  * `_ensure_color_option` turns a derived colour into the Color option every
    variant carries.
  * `_job_cutline` writes the derived colour straight onto `theme.cutline` on
    the live store. That is how the Aline bags all ended up labelled
    "Handtasche" on 2026-06-22, which collapsed 7 colourways onto one handle,
    made Shopify auto-suffix -1..-4 and nearly got 7 real colourways archived.

One test per call site on purpose: the create_variant test does not notice the
twin in /api/publish disappearing, and vice versa.

Everything that would leave the machine is stubbed -- `server.req` (the
`requests` module) is replaced wholesale, so a test can never reach a real
shop.
"""
import pytest

import server

CLOTHING = ['XS', 'S', 'M', 'L', 'XL']


# ─── a requests stand-in, so nothing leaves the machine ─────────────────────

class _Resp:
    def __init__(self, payload=None, status=201):
        self.status_code = status
        self._payload = payload if payload is not None else {}
        self.text = ''

    def json(self):
        return self._payload


class _FakeReq:
    """Records every POST body and answers whatever the publish code needs."""

    def __init__(self):
        self.posts = []

    def post(self, url, **kw):
        self.posts.append((url, kw.get('json')))
        if url.endswith('products.json'):
            return _Resp({'product': {'id': 111, 'handle': 'aline-noir', 'images': []}})
        if url.endswith('custom_collections.json'):
            return _Resp({'custom_collection': {'id': 222, 'handle': 'aline-siblings'}})
        return _Resp({})

    def get(self, url, **kw):
        # Collection probes: "nothing there yet" is the simplest honest answer.
        return _Resp({'custom_collections': [], 'smart_collections': []}, status=200)

    def put(self, url, **kw):
        return _Resp({})

    def delete(self, url, **kw):
        return _Resp({})

    def product_sizes(self):
        """The size option values as they were sent to Shopify."""
        for url, body in self.posts:
            if url.endswith('products.json') and isinstance(body, dict):
                for o in (body.get('product') or {}).get('options') or []:
                    if o.get('name') in ('Taille', 'Størrelse', 'Koko', 'Size'):
                        return o.get('values')
        return None


def _publish_stubs(monkeypatch, store, cat):
    """Everything both publish routes need to reach the size guard, with no
    network and no real Shopify. Returns (fake_requests, captured_kwargs)."""
    fake = _FakeReq()
    captured = []

    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')
    monkeypatch.setattr(server, 'req', fake)
    monkeypatch.setattr(server, 'tokens',
                        {store: {'shop': f'{store}.myshopify.com', 'token': 't'}})
    monkeypatch.setattr(server, '_category_for_publish', lambda data, name, image_url=None: cat)
    monkeypatch.setattr(server, '_publish_tags_for',
                        lambda data, name, c, images=None: ([f'cat:{c}'], None))
    monkeypatch.setattr(server, '_std_chart_for', lambda s, c, **k: ('', None))
    monkeypatch.setattr(server, '_size_chart_html', lambda chart, s: '')
    monkeypatch.setattr(server, '_append_history', lambda entry, portal=None: None)
    monkeypatch.setattr(server, '_attach_images_one_by_one',
                        lambda *a, **k: [])
    monkeypatch.setattr(server, '_shopify_call',
                        lambda method, url, hdrs, **kw: _Resp({}))

    def one(**kw):
        captured.append(kw)
        return {'product_id': 1, 'product_url': 'x', 'handle': 'aline-noir',
                'metafield_errors': [], 'image_errors': [], 'images_attached': 0}
    monkeypatch.setattr(server, '_publish_one_variant', one)
    return fake, captured


# ─── call site 1: /api/publish/create_variant ───────────────────────────────

def test_create_variant_route_still_runs_the_accessory_size_guard(monkeypatch):
    fake, captured = _publish_stubs(monkeypatch, 'fr', 'accessory')
    with server.app.test_client() as c:
        r = c.post('/api/publish/create_variant', json={
            'store': 'fr', 'product_name': 'Aline', 'color': 'Noir',
            'sizes': CLOTHING, 'price': '49.95', 'description': 'Sac a main',
        })
    assert r.status_code == 200, r.get_json()
    assert captured, 'the route never reached _publish_one_variant'
    assert captured[0]['sizes'] == ['Taille unique']


def test_create_variant_route_leaves_a_garment_alone(monkeypatch):
    # The guard must be CALLED, not always collapse: a dress keeps XS-XL.
    fake, captured = _publish_stubs(monkeypatch, 'fr', 'dress')
    with server.app.test_client() as c:
        r = c.post('/api/publish/create_variant', json={
            'store': 'fr', 'product_name': 'Carina', 'color': 'Noir',
            'sizes': CLOTHING, 'price': '49.95', 'description': 'Robe',
        })
    assert r.status_code == 200, r.get_json()
    assert captured[0]['sizes'] == CLOTHING


# ─── call site 2: /api/publish (the twin, which publishes inline) ───────────

def test_publish_route_still_runs_the_accessory_size_guard(monkeypatch):
    fake, _ = _publish_stubs(monkeypatch, 'fr', 'accessory')
    with server.app.test_client() as c:
        r = c.post('/api/publish', json={
            'store': 'fr', 'product_name': 'Aline', 'colors': ['Noir'],
            'sizes': CLOTHING, 'price': '49.95', 'description': 'Sac a main',
        })
    assert r.status_code == 200, r.get_json()
    # This route builds the Shopify payload itself, so the proof is the option
    # values it actually sent.
    assert fake.product_sizes() == ['Taille unique']


def test_publish_route_leaves_a_garment_alone(monkeypatch):
    fake, _ = _publish_stubs(monkeypatch, 'fr', 'dress')
    with server.app.test_client() as c:
        r = c.post('/api/publish', json={
            'store': 'fr', 'product_name': 'Carina', 'colors': ['Noir'],
            'sizes': CLOTHING, 'price': '49.95', 'description': 'Robe',
        })
    assert r.status_code == 200, r.get_json()
    assert fake.product_sizes() == CLOTHING


# ─── call site 3: _ensure_color_option ──────────────────────────────────────

def _bare(handle):
    """A scraped product with no Color option, so the handle fallback is the
    only thing that can produce one."""
    return {'handle': handle,
            'options': [{'name': 'SIZE', 'position': 1, 'values': ['S', 'M']}],
            'variants': [{'option1': 'S', 'option2': None, 'option3': None}]}


def test_ensure_color_option_still_asks_the_deriver():
    got = server._ensure_color_option(_bare('aline-noir'))
    assert got['options'][0] == {'name': 'Color', 'position': 1, 'values': ['Noir']}
    assert got['variants'][0]['option1'] == 'Noir'


@pytest.mark.parametrize('handle', ['aline-handtasche', 'aline', 'margaux-53cm'])
def test_ensure_color_option_invents_nothing_when_the_deriver_refuses(handle):
    # A product-type noun, a bare product name and a size are not colours: no
    # Color option may appear at all.
    got = server._ensure_color_option(_bare(handle))
    assert [o['name'] for o in got['options']] == ['SIZE']
    assert got['variants'][0]['option1'] == 'S'


# ─── call site 4: _job_cutline (writes to the live store) ───────────────────

def _run_cutline(monkeypatch, handles):
    """Drive _job_cutline over products with no cutline yet, and return
    {handle: value} for every metafield write it attempted."""
    written = {}
    nodes = [{'id': f'gid://shopify/Product/{i}', 'handle': h, 'status': 'ACTIVE',
              'cutline': None} for i, h in enumerate(handles, start=1)]
    by_id = {str(i): h for i, h in enumerate(handles, start=1)}

    monkeypatch.setattr(server, '_store_product_count', lambda s, h: len(nodes))
    monkeypatch.setattr(server, '_paginate_gql_products', lambda s, f, h: iter(nodes))
    monkeypatch.setattr(server, '_job_set', lambda *a, **k: None)
    monkeypatch.setattr(server, '_job_inc', lambda *a, **k: None)
    monkeypatch.setattr(server, '_job_summary', lambda *a, **k: None)
    monkeypatch.setattr(server, '_job_error', lambda *a, **k: None)
    # The job reads its own counters out of _JOBS for the closing summary.
    monkeypatch.setitem(server._JOBS, 'wiring-test',
                        {'changed': 0, 'skipped': 0, 'processed': 0})

    def call(method, url, hdrs, **kw):
        num = url.rsplit('/products/', 1)[-1].split('/')[0]
        written[by_id[num]] = kw['json']['metafield']['value']
        return _Resp({}, status=201)
    monkeypatch.setattr(server, '_shopify_call', call)

    server._job_cutline('wiring-test', 'fr', {})
    return written


def test_cutline_job_still_asks_the_deriver(monkeypatch):
    written = _run_cutline(monkeypatch, ['aline-noir', 'top-royal-blue'])
    assert written == {'aline-noir': 'Noir', 'top-royal-blue': 'Royal Blue'}


def test_cutline_job_writes_nothing_when_the_deriver_refuses(monkeypatch):
    # This is the Aline failure: without the deriver these three would have
    # been labelled "Handtasche", "Aline" and "53cm" on the live store.
    assert _run_cutline(monkeypatch, ['aline-handtasche', 'aline', 'margaux-53cm']) == {}
