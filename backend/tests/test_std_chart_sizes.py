# -*- coding: utf-8 -*-
"""A standard size chart holds the sizes the product is sold in.

Until 6 Dec 2026, 1,391 coats, sweaters, dresses and trousers showed a chart that was
copied from another product: EU sizes 36-58 on products sold in XS-XL, or the length
and inseam of one pair of trousers on every other pair.
"""
import json
import re

import pytest

import server

GUIDE_H = ['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Bryst', 'Talje', 'Hofte']
GUIDE_ROWS = [['32', 'XXS', '4', '75–80', '56–61', '81–86'], ['34', 'XS', '6', '81–87', '62–67', '87–92'],
              ['36', 'S', '8', '88–93', '68–73', '93–99'], ['38', 'M', '10', '94–101', '74–83', '100–109'],
              ['40', 'L', '12', '102–109', '84–94', '110–119'], ['42', 'XL', '14', '110–119', '95–105', '120–129'],
              ['44', 'XXL', '16', '120–129', '106–117', '130–139'], ['46', '3XL', '18', '130–139', '118–129', '140–149']]
EU_H = ['Størrelse', 'Bryst', 'Talje', 'Hofte']
EU_ROWS = [[str(36 + 2 * i), str(86 + 5 * i), str(69 + 5 * i), str(95 + 5 * i)] for i in range(12)]   # 36 … 58
XS_XL = ['XS', 'S', 'M', 'L', 'XL']


def html(headers, rows):
    return server._chart_table_html(headers, rows)


GUIDE = html(GUIDE_H, GUIDE_ROWS)
EU = html(EU_H, EU_ROWS)


def cols(h):
    return server._size_chart_from_html(h)['headers']


class Resp:
    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


_TOK = re.compile(r'"(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_]*|\$[A-Za-z_][A-Za-z0-9_]*|[{}():!\[\],]|-?\d+')


def _selection(toks, i):
    """{response key: (field, sub-selection)} of the selection set that starts at toks[i]."""
    out = {}
    while toks[i] != '}':
        name, i = toks[i], i + 1
        key = name
        if toks[i] == ':':                          # an alias: key: field
            key, name, i = name, toks[i + 1], i + 2
        if toks[i] == '(':                          # arguments are skipped
            depth = 0
            while True:
                depth += {'(': 1, ')': -1}.get(toks[i], 0)
                i += 1
                if depth == 0:
                    break
        sub = None
        if toks[i] == '{':
            sub, i = _selection(toks, i + 1)
        out[key] = (name, sub)
    return out, i + 1


def _node_spec(query):
    toks = _TOK.findall(query)
    i = toks.index('node')
    assert toks[i + 1] == '{'
    return _selection(toks, i + 2)[0]


def _project(value, spec):
    """What Shopify answers: only the selected fields, under their response keys, at every depth."""
    if spec is None:
        return value
    if isinstance(value, list):
        return [_project(v, spec) for v in value]
    if not isinstance(value, dict):
        return value
    return {key: _project(value.get(name), sub) for key, (name, sub) in spec.items()}


def fake_store(monkeypatch, products, written=None):
    """Every query gets all products, as Shopify answers: only with the fields the query
    asks for, nested and aliased ones too (a field the code reads but never asks for is a
    bug); a metafieldsSet lands in `written`."""
    def call(method, url, hdrs, json=None, timeout=45):
        if 'mutation' in json['query']:
            if written is not None:
                written.extend((m['ownerId'], m['value']) for m in json['variables']['mf'])
            return Resp({'data': {'metafieldsSet': {'userErrors': []}}})
        spec = _node_spec(json['query'])
        return Resp({'data': {'products': {'pageInfo': {'hasNextPage': False, 'endCursor': None},
                                           'edges': [{'node': _project(p, spec)} for p in products]}}})
    monkeypatch.setattr(server, '_shopify_call', call)
    monkeypatch.setattr(server, 'shopify_headers', lambda st: {})
    monkeypatch.setattr(server, '_STD_CHART_CACHE', {})


def prod(tags, chart, n=1, name=None, sizes=XS_XL, status='ACTIVE', created='2026-05-01T10:00:00Z', start=0):
    """n different products, or (with a name) n colours of one product."""
    out = []
    for i in range(n):
        k = start + i
        out.append({'id': f'gid://shopify/Product/{k}', 'legacyResourceId': str(k), 'handle': f'{name or "n"}-{k}',
                    'title': name or f'N{k}', 'tags': tags, 'status': status, 'createdAt': created,
                    'options': [{'name': 'Størrelse', 'values': list(sizes)}, {'name': 'Farve', 'values': ['Sort']}],
                    'metafield': {'value': chart} if chart else None})
    return out


# ── reading the sizes ──────────────────────────────────────────────────────────

def test_a_size_is_found_however_it_is_written():
    t = server._sc_size_tokens
    assert {'s', '36', '38'} <= t('S (36/38)') and t('XXL') & t('2XL') and t('XXXL') & t('3XL')
    assert t('xxs') & t('2XS') and t('One Size') & t('one size') and t('S/M') >= {'s', 'm'}
    assert not t('XL') & t('XXL') and not t('S') & t('XS') and not t('L') & t('XL')
    assert t('') == set() and t(None) == set()


def test_a_chart_holds_the_sizes_or_not():
    holds = server._sc_holds_sizes
    assert holds(GUIDE, XS_XL) and holds(GUIDE, ['S', 'M', 'L', 'XL', '2XL', '3XL']) and holds(GUIDE, ['XXXL'])
    assert holds(GUIDE, ['S (36/38)', 'M (38/40)']) and holds(GUIDE, ['36', '38'])           # its EU column
    assert not holds(EU, XS_XL) and not holds(EU, ['S']) and holds(EU, ['36', '40', '58'])
    assert not holds(GUIDE, ['4XL']) and not holds(GUIDE, XS_XL + ['4XL'])
    across = html(['Størrelse', 'XS', 'S', 'M', 'L', 'XL'], [['Bryst', '82', '86', '90', '94', '98']])
    assert holds(across, XS_XL) and not holds(across, ['XXL'])                                # sizes along the top
    assert holds(EU, []) and holds(EU, None) and holds(EU, ['', ' '])                         # sizes unknown
    assert not holds(None, ['S']) and not holds('<p>no table</p>', ['S'])
    assert not holds(html(['Bryst', 'Talje'], [['86', '69'], ['90', '73']]), ['S'])          # no size column


def test_the_size_option_is_read_in_every_store_language():
    of = server._sc_sizes_of
    for name in ('Størrelse', 'Taille', 'Koko', 'Size'):
        assert of([{'name': 'Farve', 'values': ['Sort']}, {'name': name, 'values': [' S ', 'M', '']}]) == ['S', 'M']
    assert of([{'name': 'Couleur', 'values': ['Noir']}]) == [] and of(None) == [] and of(['x', None]) == []


def test_ranges_words_and_commas_are_sizes_too():
    t = server._sc_size_tokens
    assert {'40', '42'} <= t('40-42') and {'40', '42'} <= t('40/42') and {'36', '38'} <= t('36–38')
    assert t('Small') & t('S') and t('lille') & t('S') and t('Medium') & t('M') and t('mellemstor') & t('M')
    assert t('stor') & t('L') and t('ekstra stor') & t('XL') and t('Extra Large') & t('XL') and t('Très grand') & t('XL')
    assert t('X-L') & t('XL') and t('L.') & t('L') and t('35,5') & t('35.5') and t('37½') & t('37.5')
    assert t('EU38') & t('38') and t('EU 38') & t('38') and t('Taille 38') & t('38') and t('M - 38') >= {'m', '38'}
    # a word next to a size is no size of its own: 'Extra Large' holds no 'Large'
    assert not t('Extra Large') & t('Large') and not t('ekstra stor') & t('stor') and not t('Très grand') & t('Grand')
    assert not t('X-L') & t('L') and not t('Small') & t('XS') and not t('40-42') & t('41')
    # the words of the three shops for the sizes at the ends
    for word, size in (('extra grand', 'XL'), ('Extra Grande', 'XL'), ('très petit', 'XS'), ('Petite', 'S'),
                       ('ekstra lille', 'XS'), ('Mellem', 'M'), ('erittäin suuri', 'XL'), ('Erittäin pieni', 'XS')):
        assert t(word) & t(size) and not any(t(word) & t(o) for o in XS_XL if o != size), word
    assert not t('extra grand') & t('grand') and not t('ekstra lille') & t('lille')
    # a FR draft is sold in petit / moyen / grand / extra grand: the trousers chart has them all
    assert server._sc_holds_sizes(GUIDE, ['petit', 'moyen', 'grand', 'extra grand'])
    for word in ('EU', 'Taille', 'Size', 'Størrelse', 'Koko', 'Pointure', '/', '-', 'EU / UK'):
        assert t(word) == set(), word                     # the name of a size system is no size


def test_one_size_and_placeholders_fit_every_chart():
    holds = server._sc_holds_sizes
    for v in ('One Size', 'onesize', 'OS', 'TU', 'T.U.', 'Taille unique', 'Yksi koko', 'En størrelse',
              'Én størrelse', 'Une seule taille', 'Une Seule Taille', 'en størrelse til alle',
              'Taille unique (EU 34-44)', 'Free size', 'Str. One Size', 'Default Title', 'Taille', ''):
        assert holds(EU, [v]) and holds(GUIDE, [v]), v
        assert holds(EU, [v, 'Default Title', ' ']), v                          # a placeholder is no other size
    assert server._sc_wanted_sizes(['One Size', 'Default Title', None, ' ', 'one size']) == []
    # next to other sizes one size is a size of its own: each one needs its row
    assert server._sc_wanted_sizes(['One Size', 'S', 'Default Title', None, ' M ', 'Taille']) == ['One Size', 'S', 'M']
    assert not holds(EU, ['One Size', 'S']) and server._sc_missing_sizes(EU, ['One Size', 'S', '36']) == ['One Size', 'S']
    two = ['One Size (XS-M)', 'One Size (L-XL)']
    assert holds(GUIDE, two) and not holds(EU, two)                             # read as XS-M and L-XL
    assert not holds(GUIDE, ['TU', 'TU+']) and holds(GUIDE, ['Unique S/M', 'Unique L/XL'])
    assert holds(EU, ['TU 36-40', 'TU 42-46']) and not holds(GUIDE, ['TU 48-50', 'TU 52-54'])


def test_sizes_along_the_top_come_from_the_top_and_the_size_rows_only():
    across = html(['Størrelse', 'XS', 'S', 'M', 'L', 'XL'],
                  [['EU', '34', '36', '38', '40', '42'], ['Bryst', '82', '86', '90', '94', '98'],
                   ['Længde', '60', '61', '62', '63', '64']])
    got = server._sc_chart_sizes(across)
    assert {'xs', 's', 'm', 'l', 'xl', '34', '36', '42'} <= got and not got & {'82', '98', '60', '64'}
    assert server._sc_holds_sizes(across, ['36', '38']) and not server._sc_holds_sizes(across, ['60'])
    # French 'Taille' with girths under it is the waist, not a size row
    fr = html(['Taille', 'S', 'M', 'L'], [['Taille', '64', '68', '72'], ['Poitrine', '84', '88', '92']])
    assert server._sc_chart_sizes(fr) == {'s', 'm', 'l'}


def test_a_letter_on_top_of_a_measure_is_no_size():
    # sizes down the first column: 'L' and 'S' on top are the length and the shoulder
    chart = html(['Size', 'L', 'S'], [['XS', '60', '36'], ['M', '64', '38'], ['XL', '68', '40']])
    assert server._sc_chart_sizes(chart) == {'xs', 'm', 'xl'}
    assert server._sc_holds_sizes(chart, ['XS', 'M']) and not server._sc_holds_sizes(chart, ['L'])


def test_a_measure_with_a_unit_is_no_size():
    chart = html(['Taille', 'L (cm)', 'S (cm)'], [['XS', '60', '36'], ['M', '64', '38']])
    assert server._sc_chart_sizes(chart) == {'xs', 'm'}
    assert not server._sc_holds_sizes(chart, ['L']) and not server._sc_holds_sizes(chart, ['S'])


def test_a_header_row_without_the_size_cell_is_read_shifted():
    shifted = ('<table><tr><th>BRYST</th><th>TALJE</th></tr><tr><td>S</td><td>83</td><td>66</td></tr>'
               '<tr><td>M</td><td>88</td><td>70</td></tr></table>')
    assert server._sc_chart_sizes(shifted) == {'s', 'm'}
    assert server._sc_holds_sizes(shifted, ['S', 'M']) and not server._sc_holds_sizes(shifted, ['L'])


def test_shoe_sizes_are_read_under_their_own_header():
    for head in ('Pointure EU', 'Kengännumero EU', 'Skostørrelse', 'EU shoe size'):
        chart = html([head, 'Fodlængde (cm)'], [['36', '23'], ['37', '23,5'], ['38', '24']])
        assert server._sc_chart_sizes(chart) == {'36', '37', '38'}, head
        assert server._sc_holds_sizes(chart, ['36', '37', '38']) and not server._sc_holds_sizes(chart, ['39'])


def test_a_note_row_never_stops_the_reading():
    note = ('<table><tr><th>Størrelse</th><th>Bryst</th><th>Talje</th></tr><tr><td>S</td><td>86</td><td>69</td></tr>'
            '<tr><td colspan="3">Alle mål i cm</td></tr></table>')
    kinds, cells = server._std_pile(note)
    assert kinds == ('size', 'bust', 'waist') and cells[:3] == ('s', '86', '69')
    assert server._std_pile(None) == ((), ()) and server._std_pile('<p>no table</p>') == ((), ())
    assert server._sc_chart_sizes(note) == {'s'}
    # a competitor's note comes padded with empty cells: its words and numbers are no sizes
    padded = html(['Størrelse', 'Bryst', 'Talje'], [['M', '90', '73'], ['L', '94', '77'],
                                                     ['Model is 175 cm and wears size S', '', '']])
    assert server._sc_chart_sizes(padded) == {'m', 'l'} and not server._sc_holds_sizes(padded, ['S'])
    # a size row without its numbers is still a row for the size
    assert server._sc_chart_sizes(html(['Størrelse', 'Bryst'], [['M', '90'], ['4XL', '']])) == {'m', '4xl'}


def test_a_measure_with_a_unit_is_no_size_with_one_size_row_too():
    one_row = html(['Taille', 'L (cm)', 'S (cm)'], [['M', '64', '38']])         # the side/top check cannot help
    assert server._sc_chart_sizes(one_row) == {'m'}
    assert server._sc_holds_sizes(one_row, ['M']) and not server._sc_holds_sizes(one_row, ['L'])


def test_compound_values_the_listing_spelling_does_not_read():
    shoe = html(['Pointure EU', 'Fodlængde (cm)'], [['36', '23'], ['37,5', '24'], ['38,5', '24,5']])
    assert server._sc_holds_sizes(shoe, ['37.5']) and not server._sc_holds_sizes(shoe, ['37'])      # 37,5 is no 37
    half = html(['Pointure', 'Fodlængde (cm)'], [['36½ (UK 3½)', '23'], ['37½ (UK 4½)', '24']])
    assert server._sc_holds_sizes(half, ['37.5'])
    assert server._sc_holds_sizes(EU, ['XL (EU46)', '2XL (EU48)'])
    two = html(EU_H, [['XL', '110', '95', '120'], ['2XL', '120', '106', '130']])
    assert server._sc_holds_sizes(two, ['XXL (EU 44/46)'])


# ── the standard chart ─────────────────────────────────────────────────────────

def test_the_standard_holds_the_product_sizes(monkeypatch):
    # most coat NAMES have the EU 36-58 table, two have the store's size guide
    fake_store(monkeypatch, prod(['cat:outerwear'], EU, 5) + prod(['cat:outerwear'], GUIDE, 2, start=10)
               + prod(['cat:top'], GUIDE, 1, start=20))
    assert server._std_chart_for('dk', 'outerwear') == (EU, 'standard-cat')                  # sizes unknown: as before
    assert server._std_chart_for('dk', 'outerwear', sizes=XS_XL) == (GUIDE, 'standard-cat')
    assert server._std_chart_for('dk', 'outerwear', sizes=['36', '38', '40']) == (EU, 'standard-cat')
    assert server._std_chart_for('dk', 'outerwear', sizes=['4XL']) == (None, None)          # better none than a wrong one
    assert server._std_chart_for('dk', 'dress', sizes=XS_XL) == (GUIDE, 'standard-store')


def test_a_category_without_a_fitting_chart_borrows_one_that_fits(monkeypatch):
    fake_store(monkeypatch, prod(['cat:knitwear'], EU, 4) + prod(['cat:top'], GUIDE, 1, start=10))
    assert server._std_chart_for('dk', 'knitwear', sizes=XS_XL) == (GUIDE, 'standard-store')
    # shoes never borrow, accessories never get one
    assert server._std_chart_for('dk', 'shoes', sizes=['36']) == (None, None)
    assert server._std_chart_for('dk', 'accessory', sizes=['One Size']) == (None, None)


def test_trousers_and_skirts_get_no_bust(monkeypatch):
    fake_store(monkeypatch, prod(['cat:top'], GUIDE, 3))
    for cat in ('pants', 'skirt'):
        out, source = server._std_chart_for('dk', cat, sizes=XS_XL)
        assert source == 'standard-store' and cols(out) == ['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Talje', 'Hofte']
        assert server._size_chart_from_html(out)['rows'] == [r[:3] + r[4:] for r in GUIDE_ROWS]
    assert server._std_chart_for('dk', 'top', sizes=XS_XL) == (GUIDE, 'standard-cat')
    assert server._std_chart_for('dk', 'dress', sizes=XS_XL) == (GUIDE, 'standard-store')
    assert server._std_chart_for('dk', 'swim', sizes=XS_XL) == (GUIDE, 'standard-store')
    # a trousers chart without bust stays exactly as it is
    no_bust = html(['Størrelse', 'Talje', 'Hofte'], [[r[1], r[4], r[5]] for r in GUIDE_ROWS])
    assert server._std_fit_cat(no_bust, 'pants') == no_bust
    assert server._std_fit_cat(GUIDE, 'pants') != GUIDE and server._std_fit_cat(GUIDE, 'dress') == GUIDE
    for nothing in (None, '', '<p>no table</p>'):
        assert server._std_fit_cat(nothing, 'pants') == nothing


def test_the_ranking_starts_with_the_old_choice():
    other = html(EU_H, [[r[0]] + [str(int(x) + 1) for x in r[1:]] for r in EU_ROWS])
    items = [('top', 'A', EU), ('top', 'B', other), ('top', 'C', GUIDE), ('top', 'A', EU), ('dress', 'D', GUIDE)]
    ranked = server._std_rank(items)
    by_cat, overall, names = server._std_pick(items)
    assert [h for h, _n in ranked['top']] == [EU, other, GUIDE] and ranked['top'][0][1] == 1
    assert by_cat == {'top': EU, 'dress': GUIDE} and overall == GUIDE and names == {'top': 1, 'dress': 1}
    assert [h for h, _n in ranked[None]] == [GUIDE, EU, other]                       # GUIDE: 2 names in the store
    assert server._std_rank([]) == {}


def test_the_daily_fill_gives_each_product_a_chart_with_its_sizes(monkeypatch, tmp_path):
    written = []
    monkeypatch.setattr(server, 'HISTORY_PATH', str(tmp_path / 'none.jsonl'))
    fake_store(monkeypatch, prod(['cat:outerwear'], EU, 5) + prod(['cat:outerwear'], GUIDE, 2, start=10)
               + prod(['cat:outerwear'], None, 1, name='Coat', start=30)
               + prod(['cat:outerwear'], None, 1, name='Numbers', sizes=['36', '38', '40'], start=31)
               + prod(['cat:pants'], None, 1, name='Trousers', start=32)
               + prod(['cat:outerwear'], None, 1, name='Huge', sizes=['5XL'], start=33), written)
    rep = server._size_chart_fill_store('dk')
    got = dict(written)
    assert got['gid://shopify/Product/30'] == GUIDE
    assert got['gid://shopify/Product/31'] == EU
    assert cols(got['gid://shopify/Product/32']) == ['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Talje', 'Hofte']
    assert 'gid://shopify/Product/33' not in got and rep['skipped'] == 1 and rep['written'] == 3


def test_the_daily_fill_lists_live_products_it_leaves_without_a_chart(monkeypatch, tmp_path):
    written = []
    monkeypatch.setattr(server, 'HISTORY_PATH', str(tmp_path / 'none.jsonl'))
    fake_store(monkeypatch, prod(['cat:outerwear'], GUIDE, 3)
               + prod(['cat:outerwear'], None, 1, name='Huge', sizes=['5XL'], start=30)
               + prod(['cat:accessory'], None, 1, name='Bag', sizes=['One Size'], start=31)
               + prod(['cat:dress'], None, 1, name='Wrap', sizes=['One Size'], start=32), written)
    rep = server._size_chart_fill_store('dk')
    assert rep['no_chart'] == 1 and rep['no_chart_items'] == [{'id': '30', 'handle': 'Huge-30', 'sizes': ['5XL']}]
    assert rep['skipped'] == 2 and rep['written'] == 1                         # a bag has no chart on purpose
    assert dict(written) == {'gid://shopify/Product/32': GUIDE}                # one size: the store's guide


def test_a_live_shoe_without_a_chart_is_reported(monkeypatch, tmp_path):
    """Shoes never borrow a clothing chart: a shoe no shoe chart fits is listed, not skipped like a bag."""
    monkeypatch.setattr(server, 'HISTORY_PATH', str(tmp_path / 'none.jsonl'))
    fake_store(monkeypatch, prod(['cat:dress'], GUIDE, 3)
               + prod(['cat:shoes'], None, 1, name='Boot', sizes=['37', '38'], start=30))
    rep = server._size_chart_fill_store('dk')
    assert rep['no_chart_items'] == [{'id': '30', 'handle': 'Boot-30', 'sizes': ['37', '38']}]


def _standard_scan_fails(monkeypatch):
    real = server._shopify_call

    def call(method, url, hdrs, json=None, timeout=45):
        if 'legacyResourceId' not in json['query']:                  # the scan of the store's charts
            raise ConnectionError('dns')
        return real(method, url, hdrs, json=json, timeout=timeout)
    monkeypatch.setattr(server, '_shopify_call', call)
    return real


def test_no_verdict_without_the_standard(monkeypatch, tmp_path):
    """Right after a restart nothing is cached. When the scan of the store's charts fails, its
    products are not 'without a fitting chart': the run fails and is tried again."""
    monkeypatch.setattr(server, 'HISTORY_PATH', str(tmp_path / 'none.jsonl'))
    fake_store(monkeypatch, prod(['cat:outerwear'], GUIDE, 3) + prod(['cat:outerwear'], None, 1, name='Coat', start=30))
    real = _standard_scan_fails(monkeypatch)
    with pytest.raises(RuntimeError, match='standard'):
        server._size_chart_fill_store('dk')
    monkeypatch.setattr(server, '_shopify_call', real)                     # the next try works
    rep = server._size_chart_fill_store('dk')
    assert rep['written'] == 1 and rep['no_chart_items'] == []


def manual_fill(monkeypatch, products, **body):
    written = []
    fake_store(monkeypatch, products, written)
    monkeypatch.setitem(server.tokens, 'dk', {'access_token': 't'})
    view = server.api_fill_missing_size_charts
    view = getattr(view, '__wrapped__', view)
    with server.app.test_request_context(json=dict(body, store='dk')):
        out = server.app.make_response(view())
    return out.get_json(), out.status_code, dict(written)


def test_the_manual_fill_route_gives_each_product_a_chart_with_its_sizes(monkeypatch):
    known = prod(['cat:outerwear'], EU, 5) + prod(['cat:outerwear'], GUIDE, 2, start=10)
    gaps = (prod(['cat:outerwear'], None, 1, name='Coat', start=30)
            + prod(['cat:outerwear'], None, 1, name='Numbers', sizes=['36', '38'], start=31)
            + prod(['cat:skirt'], None, 1, name='Skirt', start=32)
            + prod(['cat:outerwear'], None, 1, name='Huge', sizes=['5XL'], start=33))
    out, status, got = manual_fill(monkeypatch, known + gaps, aliases={'skirt': 'outerwear'})
    assert status == 200 and got['gid://shopify/Product/30'] == GUIDE and got['gid://shopify/Product/31'] == EU
    assert out['sources'] == {'outerwear': 5}                                  # names behind the #1 chart
    assert cols(got['gid://shopify/Product/32']) == ['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Talje', 'Hofte']
    assert 'gid://shopify/Product/33' not in got and out['report']['outerwear']['no_source'] == 1
    # a chart that comes with the request is used only where it has the sizes
    out, status, got = manual_fill(monkeypatch, gaps[:2], provided={'outerwear': EU})
    assert status == 200 and got == {'gid://shopify/Product/31': EU}


def test_the_manual_route_keeps_the_bust_off_trousers_and_the_own_chart_first(monkeypatch):
    out, status, got = manual_fill(monkeypatch, prod(['cat:outerwear'], GUIDE, 3)
                                   + prod(['cat:pants'], None, 1, name='Trousers', start=30), provided={'pants': GUIDE})
    assert status == 200
    assert cols(got['gid://shopify/Product/30']) == ['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Talje', 'Hofte']
    # a skirt chart of its own beats the one the alias borrows
    skirt = html(['Størrelse', 'Talje', 'Hofte'], [[r[1], r[4], r[5]] for r in GUIDE_ROWS])
    out, status, got = manual_fill(monkeypatch, prod(['cat:skirt'], skirt, 3) + prod(['cat:outerwear'], GUIDE, 3, start=10)
                                   + prod(['cat:skirt'], None, 1, name='Skirt', start=30), aliases={'skirt': 'outerwear'})
    assert status == 200 and got['gid://shopify/Product/30'] == skirt


def test_publish_gives_the_standard_the_sizes_of_the_new_product(monkeypatch):
    seen = {}
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')
    monkeypatch.setattr(server, 'tokens', {'dk': {'shop': 'dk.myshopify.com', 'token': 't'}})
    monkeypatch.setattr(server, '_category_for_publish', lambda data, name, image_url=None: 'outerwear')
    monkeypatch.setattr(server, '_publish_tags_for', lambda data, name, c, images=None: ([f'cat:{c}'], None))
    monkeypatch.setattr(server, '_size_chart_html', lambda chart, s: '')
    monkeypatch.setattr(server, '_std_chart_for', lambda s, c, **k: seen.update(store=s, cat=c, **k) or (GUIDE, 'standard-cat'))
    captured = {}

    def one(**kw):
        captured.update(kw)
        return {'product_id': 1, 'product_url': 'x', 'metafield_errors': [], 'image_errors': [], 'images_attached': 0}
    monkeypatch.setattr(server, '_publish_one_variant', one)
    monkeypatch.setattr(server, '_append_history', lambda entry, portal=None: None)
    with server.app.test_client() as c:
        c.post('/api/publish/create_variant', json={'store': 'dk', 'product_name': 'Carina', 'color': 'Sort',
                                                     'sizes': ['S', 'M', 'L'], 'sizes_source': 'competitor', 'price': '49'})
    assert seen == {'store': 'dk', 'cat': 'outerwear', 'sizes': ['S', 'M', 'L']}
    assert captured.get('size_chart_html') == GUIDE or GUIDE in json.dumps(captured, ensure_ascii=False)


# ── the daily check ────────────────────────────────────────────────────────────

def test_the_daily_check_finds_copied_charts_without_the_sizes(monkeypatch):
    ps = (prod(['cat:outerwear'], EU, 1, name='A', created='2026-04-01T10:00:00Z')
          + prod(['cat:outerwear'], EU, 2, name='B', created='2026-05-01T10:00:00Z', start=1)
          + prod(['cat:dress'], EU, 1, name='C', created='2026-06-01T10:00:00Z', start=3)
          + prod(['cat:dress'], EU, 1, name='D', sizes=['36', '38'], created='2026-06-02T10:00:00Z', start=4)
          + prod(['cat:dress'], EU, 1, name='E', status='DRAFT', created='2026-06-03T10:00:00Z', start=5)
          + prod(['cat:shoes'], EU, 1, name='F', created='2026-06-04T10:00:00Z', start=6))
    # one import batch: three names on one day share their shop's own chart
    s_xl = html(EU_H, [[lab] + r[1:] for lab, r in zip(('S', 'M', 'L', 'XL'), EU_ROWS)])
    ps += (prod(['cat:swim'], s_xl, 1, name='G', created='2026-06-21T10:00:00Z', start=7)
           + prod(['cat:swim'], s_xl, 1, name='H', created='2026-06-21T11:00:00Z', start=8)
           + prod(['cat:swim'], s_xl, 1, name='I', created='2026-06-23T11:00:00Z', start=9))
    # one product's own chart without XS: not judged here
    ps += prod(['cat:dress'], html(EU_H, [['S', '86', '69', '95'], ['M', '90', '73', '99']]), 3, name='J', start=10)
    fake_store(monkeypatch, ps)
    rep = server._size_chart_unit_audit('dk', apply=False)
    assert [x['id'] for x in rep['size_mismatch_items']] == ['0', '1', '2', '3'] and rep['size_mismatch'] == 4
    assert rep['size_mismatch_items'][0] == {'id': '0', 'handle': 'A-0', 'sizes': XS_XL}
    assert rep['to_fix'] == 0                                 # detection only, nothing is rewritten here


def test_one_odd_chart_never_stops_the_daily_check(monkeypatch):
    odd = html(['Størrelse', 'Bryst'], [['S', '86'], ['M', '90']])
    real = server._std_pile

    def pile(chart):
        if chart == odd:
            raise ValueError('odd chart')
        return real(chart)
    monkeypatch.setattr(server, '_std_pile', pile)
    fake_store(monkeypatch, prod(['cat:dress'], EU, 1, name='A', created='2026-04-01T10:00:00Z')
               + prod(['cat:dress'], EU, 1, name='B', created='2026-05-01T10:00:00Z', start=1)
               + prod(['cat:dress'], EU, 1, name='C', created='2026-06-01T10:00:00Z', start=2)
               + prod(['cat:dress'], odd, 1, name='D', start=3))
    rep = server._size_chart_unit_audit('dk', apply=False)
    assert [x['id'] for x in rep['size_mismatch_items']] == ['0', '1', '2']


def test_a_chart_whose_sizes_cannot_be_read_is_no_copy_without_sizes():
    bare = html(['Bryst', 'Talje'], [['86', '69'], ['90', '73']])
    live = [{'id': str(i), 'handle': f'p{i}', 'name': f'n{i}', 'created': f'2026-0{i + 1}-01', 'chart': bare,
             'sizes': XS_XL, 'cells': ('86', '69', '90', '73')} for i in range(4)]
    assert server._sc_copied_without_sizes(live) == []
    live = [dict(p, chart=EU) for p in live]
    assert [p['id'] for p in server._sc_copied_without_sizes(live)] == ['0', '1', '2', '3']


def test_two_names_or_no_dates_are_no_copy():
    one = {'chart': EU, 'sizes': XS_XL, 'cells': ('x',)}
    two_names = [dict(one, id='1', handle='a', name='a', created='2026-01-01'),
                 dict(one, id='2', handle='b', name='b', created='2026-06-01'),
                 dict(one, id='3', handle='b2', name='b', created='2026-06-01')]
    assert server._sc_copied_without_sizes(two_names) == []
    no_dates = [dict(one, id=str(i), handle=str(i), name=str(i), created='') for i in range(4)]
    assert server._sc_copied_without_sizes(no_dates) == []
    assert server._sc_copied_without_sizes(None) == [] and server._sc_copied_without_sizes([dict(one, cells=())]) == []


def test_colours_are_no_names_and_a_later_colour_stretches_no_batch(monkeypatch):
    # one name in three colours, added over three weeks, with its own chart: no copy
    s_xl = html(EU_H, [[lab] + r[1:] for lab, r in zip(('S', 'M', 'L', 'XL'), EU_ROWS)])
    fake_store(monkeypatch, prod(['cat:dress'], s_xl, 1, name='Romy', created='2026-05-01T10:00:00Z')
               + prod(['cat:dress'], s_xl, 1, name='Romy', created='2026-05-12T10:00:00Z', start=1)
               + prod(['cat:dress'], s_xl, 1, name='Romy', created='2026-05-20T10:00:00Z', start=2))
    assert server._size_chart_unit_audit('dk', apply=False)['size_mismatch_items'] == []
    # x, y and z came in one batch; x got a new colour three weeks later: still one batch
    cells = server._std_pile(EU)[1]
    live = [dict(id=i, handle=h, name=n, created=c, chart=EU, sizes=XS_XL, cells=cells) for i, h, n, c in (
        ('1', 'x-sort', 'x', '2026-06-01T10:00:00Z'), ('2', 'x-bla', 'x', '2026-06-20T10:00:00Z'),
        ('3', 'y', 'y', '2026-06-01T11:00:00Z'), ('4', 'z', 'z', '2026-06-02T10:00:00Z'))]
    assert server._sc_copied_without_sizes(live) == []


def test_slack_hears_every_copied_chart_once(monkeypatch):
    sent, ok = [], [True]
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or ok[0])
    warn = server._size_chart_mismatch_warn

    def audit(*ids):
        return {'size_mismatch_items': [{'id': i, 'handle': f'p{i}', 'sizes': XS_XL} for i in ids]}
    assert warn('fr', audit('1', '2'), None) == ['1', '2']
    assert 'FR' in sent[0] and '2 live' in sent[0] and 'p1 (sold XS/S/M/L/XL)' in sent[0]
    assert warn('fr', audit('1', '2'), ['1', '2']) == ['1', '2'] and len(sent) == 1        # the same ones: silence
    assert warn('fr', audit('2'), ['1', '2']) == ['2'] and warn('fr', audit(), ['2']) == []
    assert warn('fr', audit('1', '3'), ['1']) == ['1', '3'] and '1 live' in sent[1] and 'p3' in sent[1]
    ok[0] = False                                                                          # Slack is down
    assert warn('fr', audit('1', '3', '4'), ['1', '3']) == ['1', '3']
    assert warn('fr', {'size_mismatch_items': 'x'}, ['1']) == ['1'] and warn('fr', None, 5) == []


class Stop(Exception):
    pass


def test_the_daily_loop_remembers_who_was_told(monkeypatch, tmp_path):
    path = tmp_path / 'fill.json'
    sent, day = [], {}
    monkeypatch.setattr(server, 'SC_FILL_STATE_PATH', str(path))
    monkeypatch.setattr(server, 'tokens', {'dk': {'access_token': 't'}})
    monkeypatch.setattr(server, '_std_chart_for', lambda *a, **k: (None, None))
    monkeypatch.setattr(server, '_size_chart_fill_store', lambda store: {'gaps': 0})

    def audit(store, **k):
        if day['fail']:
            raise RuntimeError('network')
        return {'too_long_items': [], 'errors': [], 'size_mismatch': day['n'],
                'size_mismatch_items': [{'id': str(i), 'handle': f'p{i}', 'sizes': XS_XL} for i in range(day['n'])]}

    def sleep(sec):
        if sec >= 3600:
            raise Stop
    monkeypatch.setattr(server, '_size_chart_unit_audit', audit)
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or True)
    monkeypatch.setattr(server.time, 'sleep', sleep)
    seen = []
    for n, fail in ((2, 0), (2, 0), (2, 1), (3, 0)):
        day.update(n=n, fail=fail)
        with pytest.raises(Stop):
            server._size_chart_fill_loop()
        st = json.loads(path.read_text(encoding='utf-8'))['dk']
        seen.append((len(sent), len(st['size_mismatch_told']), (st.get('unit_audit') or {}).get('size_mismatch')))
    assert seen == [(1, 2, 2), (1, 2, 2), (1, 2, None), (2, 3, 3)]


def test_slack_hears_once_about_live_products_without_a_chart(monkeypatch):
    sent, ok = [], [True]
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or ok[0])
    warn = server._size_chart_nochart_warn

    def fill(*ids):
        return {'no_chart_items': [{'id': i, 'handle': f'p{i}', 'sizes': ['5XL']} for i in ids]}
    assert warn('fi', fill('1'), None) == ['1']
    assert 'FI' in sent[0] and 'no size chart' in sent[0] and 'p1 (sold 5XL)' in sent[0]
    assert warn('fi', fill('1'), ['1']) == ['1'] and len(sent) == 1                    # the same one: silence
    ok[0] = False                                                                      # Slack is down
    assert warn('fi', fill('1', '2'), ['1']) == ['1'] and len(sent) == 2
    ok[0] = True                                                                       # the next day
    assert warn('fi', fill('1', '2'), ['1']) == ['1', '2'] and 'p2' in sent[2] and 'p1' not in sent[2]
    assert warn('fi', {}, ['1']) == [] and warn('fi', None, None) == []


def test_the_daily_loop_remembers_who_heard_about_a_missing_chart(monkeypatch, tmp_path):
    path = tmp_path / 'fill.json'
    sent, day = [], {}
    monkeypatch.setattr(server, 'SC_FILL_STATE_PATH', str(path))
    monkeypatch.setattr(server, 'tokens', {'dk': {'access_token': 't'}})
    monkeypatch.setattr(server, '_std_chart_for', lambda *a, **k: (None, None))

    def fill(store):
        if day['fail']:
            raise RuntimeError('network')
        return {'gaps': day['n'], 'skipped': day['n'],
                'no_chart_items': [{'id': str(i), 'handle': f'p{i}', 'sizes': ['5XL']} for i in range(day['n'])]}

    def sleep(sec):
        if sec >= 3600:
            raise Stop
    monkeypatch.setattr(server, '_size_chart_fill_store', fill)
    monkeypatch.setattr(server, '_size_chart_unit_audit', lambda store, **k: {
        'too_long_items': [], 'errors': [], 'size_mismatch': 0, 'size_mismatch_items': []})
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or True)
    monkeypatch.setattr(server.time, 'sleep', sleep)
    seen = []
    for n, fail in ((1, 0), (1, 0), (1, 1), (2, 0)):
        day.update(n=n, fail=fail)
        with pytest.raises(Stop):
            server._size_chart_fill_loop()
        st = json.loads(path.read_text(encoding='utf-8'))['dk']
        seen.append((len(sent), st['no_chart_told'], len(st.get('no_chart_samples') or []), 'no_chart_items' in st))
    # told once; a failed day keeps the memory; the full list never lands in the state file
    assert seen == [(1, ['0'], 1, False), (1, ['0'], 1, False), (1, ['0'], 0, False), (2, ['0', '1'], 2, False)]


def _quiet_loop(monkeypatch, tmp_path, sent):
    path = tmp_path / 'fill.json'
    monkeypatch.setattr(server, 'SC_FILL_STATE_PATH', str(path))
    monkeypatch.setattr(server, 'tokens', {'dk': {'access_token': 't'}})
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or True)

    def sleep(sec):
        if sec >= 3600:
            raise Stop
    monkeypatch.setattr(server.time, 'sleep', sleep)
    return path


def test_a_failed_fill_day_keeps_who_heard_about_a_copied_chart(monkeypatch, tmp_path):
    sent, day = [], {}
    path = _quiet_loop(monkeypatch, tmp_path, sent)
    monkeypatch.setattr(server, '_std_chart_for', lambda *a, **k: (None, None))

    def fill(store):
        if day['fail']:
            raise RuntimeError('network')                         # all three attempts of the day
        return {'gaps': 0}
    monkeypatch.setattr(server, '_size_chart_fill_store', fill)
    monkeypatch.setattr(server, '_size_chart_unit_audit', lambda store, **k: {
        'too_long_items': [], 'errors': [], 'size_mismatch': 2,
        'size_mismatch_items': [{'id': str(i), 'handle': f'p{i}', 'sizes': XS_XL} for i in range(2)]})
    seen = []
    for fail in (0, 1, 0):
        day['fail'] = fail
        with pytest.raises(Stop):
            server._size_chart_fill_loop()
        seen.append((len(sent), json.loads(path.read_text(encoding='utf-8'))['dk'].get('size_mismatch_told')))
    assert seen == [(1, ['0', '1'])] * 3


def test_a_failed_scan_of_the_standard_tells_slack_nothing(monkeypatch, tmp_path):
    sent = []
    path = _quiet_loop(monkeypatch, tmp_path, sent)
    monkeypatch.setattr(server, 'HISTORY_PATH', str(tmp_path / 'none.jsonl'))
    fake_store(monkeypatch, prod(['cat:outerwear'], GUIDE, 3) + prod(['cat:outerwear'], None, 1, name='Coat', start=30))
    _standard_scan_fails(monkeypatch)
    monkeypatch.setattr(server, '_size_chart_unit_audit', lambda store, **k: {
        'too_long_items': [], 'errors': [], 'size_mismatch': 0, 'size_mismatch_items': []})
    with pytest.raises(Stop):
        server._size_chart_fill_loop()
    st = json.loads(path.read_text(encoding='utf-8'))['dk']
    assert sent == [] and 'standard' in st['error'] and st['attempts'] == 3 and st['no_chart_told'] == []


def test_a_restart_during_the_audit_repeats_no_ping(monkeypatch, tmp_path):
    """The no-chart ping goes out after the long audit, right before the state is saved."""
    sent, day = [], {}
    path = _quiet_loop(monkeypatch, tmp_path, sent)
    monkeypatch.setattr(server, '_std_chart_for', lambda *a, **k: (None, None))
    monkeypatch.setattr(server, '_size_chart_fill_store', lambda store: {
        'gaps': 1, 'skipped': 1, 'no_chart_items': [{'id': '7', 'handle': 'p7', 'sizes': ['5XL']}]})

    class Gone(BaseException):                    # the process ends: no 'except Exception' sees it
        pass

    def audit(store, **k):
        if day['restart']:
            raise Gone
        return {'too_long_items': [], 'errors': [], 'size_mismatch': 0, 'size_mismatch_items': []}
    monkeypatch.setattr(server, '_size_chart_unit_audit', audit)
    day['restart'] = True
    with pytest.raises(Gone):
        server._size_chart_fill_loop()
    assert sent == []                                              # nothing went out before the save
    day['restart'] = False
    for _ in range(2):
        with pytest.raises(Stop):
            server._size_chart_fill_loop()
    assert len(sent) == 1 and json.loads(path.read_text(encoding='utf-8'))['dk']['no_chart_told'] == ['7']
