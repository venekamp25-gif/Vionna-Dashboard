# -*- coding: utf-8 -*-
"""A standard size chart shows the body, never the measures of one garment.

Until 3 Dec 2026, 446 live coats, sweaters and short dresses showed "neck to hem
145-150 cm". They had no chart of their own and got the most common one of the
store: the chart of a long dress.
"""
import json

import pytest

import server

DRESS = {
    'dk': ['Størrelse', 'Bryst', 'Talje', 'Hofte', 'Hals til kant (for)'],
    'fr': ['Taille', 'Poitrine', 'Tour de taille', 'Bassin', "Gorge à l'ourlet (devant)"],
    'fi': ['Koko', 'Rinta', 'Vyötärö', 'Lantio', 'Kaula-helma (edessä)'],
}
DRESS_ROWS = [['36', '86', '69', '95', '145'], ['38', '89', '72', '98', '145'], ['40', '92', '76', '101', '145'],
              ['58', '142', '129', '151', '150']]
# letter sizes with the girths of a body (EU/UK chart of the stores)
BODY_ROWS = [['34', 'XS', '6', '81–87', '62–67', '87–92', '35'], ['36', 'S', '8', '88–93', '68–73', '93–99', '36'],
             ['38', 'M', '10', '94–98', '74–79', '100–104', '37'], ['40', 'L', '12', '99–104', '80–85', '105–110', '38']]


def html(headers, rows):
    return server._chart_table_html(headers, rows)


def sizes(*first, step=4, n=4):
    """n rows S, M, L, XL: every girth goes up by `step`."""
    return [[lab] + [f'{v + step * i:g}' for v in first] for i, lab in enumerate(('S', 'M', 'L', 'XL', '2XL')[:n])]


def cols(h):
    return server._size_chart_from_html(h)['headers']


def test_the_dress_chart_loses_only_the_neck_to_hem_column():
    for store, headers in DRESS.items():
        out = server._std_chart_body_only(html(headers, DRESS_ROWS))
        assert out == html(headers[:4], [r[:4] for r in DRESS_ROWS]), store


def test_it_is_stable_and_a_body_chart_stays_the_same():
    once = server._std_chart_body_only(html(DRESS['fr'], DRESS_ROWS))
    assert server._std_chart_body_only(once) == once


def test_size_code_columns_stay_and_garment_columns_go():
    for headers, keep in (
            (['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Bryst', 'Talje', 'Hofte', 'Skulder'], 6),
            (['Taille EU', 'Taille', 'Taille UK', 'Poitrine', 'Tour de taille', 'Hanches', 'Épaules'], 6),
            (['EU-koko', 'Koko', 'UK-koko', 'Rinta', 'Vyötärö', 'Lantio', 'Olkapää'], 6)):
        out = server._std_chart_body_only(html(headers, BODY_ROWS))
        assert cols(out) == headers[:keep]
        assert '>35<' not in out
    out = server._std_chart_body_only(html(
        ['Størrelse', 'US', 'Talje', 'Hofte', 'Længde', 'Indvendig benlængde', 'Bottom Length', 'Inseam', 'Ærme'],
        [[r[0], '2'] + r[1:] for r in sizes(66, 91, 103, 73, 103, 73, 60)]))
    assert cols(out) == ['Størrelse', 'US', 'Talje', 'Hofte']


def test_french_taille_is_the_size_or_the_waist():
    second_is_size = html(['EU size', 'Taille', 'UK size', 'Poitrine', 'Tour de taille', 'Hanches', 'Épaule'], BODY_ROWS)
    assert cols(server._std_chart_body_only(second_is_size)) == ['EU size', 'Taille', 'UK size', 'Poitrine', 'Tour de taille', 'Hanches']
    codes = html(['Taille FR', 'Taille', 'Poitrine', 'Tour de taille', 'Hanches'],
                 [['36', '34-36', '86', '68', '92'], ['38', '38-40', '90', '72', '96'], ['40', '42', '94', '76', '100'],
                  ['42', '44', '98', '80', '104']])
    assert cols(server._std_chart_body_only(codes)) == ['Taille FR', 'Taille', 'Poitrine', 'Tour de taille', 'Hanches']
    waist = html(['Taille', 'Poitrine', 'Taille', 'Longueur'], sizes(83, 66, 144))
    assert cols(server._std_chart_body_only(waist)) == ['Taille', 'Poitrine', 'Taille']
    unit = html(['Taille', 'Buste (cm)', 'Taille (cm)', 'Longueur (cm)'], sizes(83, 66, 144))
    assert cols(server._std_chart_body_only(unit)) == ['Taille', 'Buste (cm)', 'Taille (cm)']


def test_bassin_is_hips_and_not_a_measure_in_inches():
    assert server._split_label_unit('Bassin') == ('Bassin', '')
    assert server._split_label_unit('BASSIN (CM)') == ('BASSIN', ' (cm)')
    assert server._split_label_unit('Bust in') == ('Bust', ' (in)')
    assert server._split_label_unit('Bust (in.)') == ('Bust', ' (in)')
    assert server._split_label_unit('Længdecm') == ('Længde', ' (cm)')
    assert server._sc_col_kind('Bassin', ['95', '98']) == 'hips'
    assert server._sc_col_kind('Tour de bassin', ['95', '98']) == 'hips'


def test_long_words_in_each_language_are_recognised():
    for headers in (['Koko', 'Rinnanympärys (cm)', 'Vyötärönympärys (cm)', 'Lantionympärys (cm)', 'Pituus (cm)'],
                    ['Størrelse', 'Brystomfang (cm)', 'Taljeomkreds (cm)', 'Hofteomkreds (cm)', 'Længde (cm)'],
                    ['Størrelse', 'Brystomkreds (cm)', 'Livomkreds (cm)', 'Hofteomkreds (cm)', 'Længde (cm)'],
                    ['Størrelse', 'Bryst', 'Liv', 'Hofter', 'Længde'],
                    ['Größe', 'Brustumfang', 'Taillenumfang', 'Hüftumfang', 'Länge'],
                    ['Size', 'Chest', 'Waist', 'Hips', 'Length']):
        out = server._std_chart_body_only(html(headers, sizes(86, 70, 94, 120)))
        assert cols(out) == headers[:4], headers
    # 'livviddemål' is the waist, but 'oliv' or 'olive' is not
    assert server._sc_col_kind('Oliven', ['1', '2']) == 'garment'


@pytest.mark.parametrize('header', [
    "De la gorge à l'ourlet", "De l'épaule à l'ourlet", "Taille à l'ourlet", 'Taille au sol', "Tour de taille à l'ourlet",
    'Hauteur de taille', 'Talje til kant', 'Talje til gulv', 'Hofte til søm', 'Taljehøjde', 'Int. benlængde', 'Brystlængde',
    'Talje (strakt)', 'Vyötärö-helma', 'Vyötäröstä helmaan', 'Vyötärön korkeus', 'Koko pituus', 'Rinta-helma',
    'Waist to hem', 'Waist to floor', 'Hip length', 'US length', 'Size length', 'Waist rise',
    'Skulder til talje', 'Talje til knæ', 'Tour de taille au genou', 'Vyötärö polveen', 'Hip to ankle', 'Taille haute', '',
    'Underbust', 'Upper bust', 'Dessous de poitrine', 'Sous-poitrine', 'Rinnan alta', 'Rinnanalusympärys',
    '½ bryst', 'Halv talje', 'Demi-tour de taille', '1/2 tour de taille', 'Hoftebredde', 'Bust (stretch)'])
def test_a_length_or_half_a_measure_next_to_a_body_word_is_the_garment(header):
    assert server._sc_col_kind(header, ['145', '147']) == 'garment'
    # and it never ends up in a standard chart
    out = server._std_chart_body_only(html(['Size', 'Waist', 'Hips', header], sizes(68, 92, 145)))
    assert cols(out) == ['Size', 'Waist', 'Hips']


@pytest.mark.parametrize('header', [
    'Størrelse', 'Størrelse (EU)', 'EU-Størrelse', 'US-str.', 'International størrelse', 'Taille FR', 'Tailles', 'Taille internationale',
    'Koko', 'UK-koko', 'Koot', 'Kansainvälinen koko', 'Größe', 'EU size', 'US Size.', 'AUS', 'EU/ES', 'US/CA', 'Size guide',
    'Taille française', 'Størrelse (dame)', 'EU-koko (naiset)'])
def test_a_size_column_holds_size_words_only(header):
    assert server._sc_col_kind(header, ['36', '38']) == 'size'


def test_a_measure_taken_flat_on_the_garment_is_not_a_body_measure():
    flat = html(['Taille', 'Largeur à plat aisselle à aisselle', 'Largeur de hanches', 'Longueur'], sizes(44, 48, 62))
    assert server._std_chart_body_only(flat) is None
    assert server._std_chart_body_only(html(['Koko', 'Rinnan leveys', 'Lantion leveys'], sizes(44, 48))) is None


@pytest.mark.parametrize('what, headers, rows', [
    ('wide trousers FR (Romy): hips 40 over the waist', ['Taille', 'Tour de hanches (cm)', 'Tour de taille (cm)'], sizes(104, 64)),
    ('trousers DK/FI (10 names): 34 over', ['Størrelse', 'US', 'Talje', 'Hofte'], [[r[0], '4'] + r[1:] for r in sizes(70, 104)]),
    ('one knit: bust 7 over the waist', ['Taille', 'US', 'Poitrine', 'Tour de taille'], [[r[0], '4'] + r[1:] for r in sizes(66, 59)]),
    ('one dress: hips 10 over the waist', ['Taille', 'Poitrine (cm)', 'Tour de taille (cm)', 'Tour de hanche (cm)'], sizes(90, 70, 80)),
    ('one dress: bust 54 over the waist', ['Taille', 'Poitrine', 'Tour de taille', 'Hanches'], sizes(124, 70, 95)),
    ('in inches', ['Size', 'Bust', 'Waist', 'Hips'], sizes(33, 26, 36, step=2)),
    ('a shifted row (Mira)', ['Størrelse', 'Talje', 'Hofte', 'Bukselængde', ''],
     [['', 'S', '68', '101', '105'], ['', 'M', '72', '105', '106'], ['', 'L', '76', '109', '107'], ['', 'XL', '80', '113', '108']]),
    ('a girth without a number', ['Størrelse', 'Bryst', 'Talje', 'Hofte'], sizes(86, 69, 95)[:3] + [['XL', '98', '-', '107']]),
    ('trousers measured flat: hips 20 over the waist', ['Størrelse', 'Talje', 'Hofte'], sizes(32, 52)),
    ('cm and inches in one table', ['Size', 'Bust', 'Waist', 'Hips'], sizes(86, 69, 95, n=3) + sizes(34, 27, 37, step=2, n=3)),
    ('the same size four times', ['Størrelse', 'Talje', 'Hofte'], [['S', '68', '92'], ['S', '72', '96'], ['S', '76', '100'], ['S', '80', '104']]),
    ('a typing error in one row', ['Størrelse', 'Talje', 'Hofte'], sizes(68, 92)[:3] + [['XL', '80', '9,5']]),
    ('one row that cannot be', ['Størrelse', 'Talje', 'Hofte'], sizes(68, 92)[:3] + [['XL', '80', '140']]),
    ('one row with the hips under the waist', ['Størrelse', 'Talje', 'Hofte'], sizes(68, 92)[:3] + [['XL', '80', '70']]),
    ('trousers: 32 over the waist', ['Størrelse', 'Talje', 'Hofte'], sizes(70, 102)),
    ('no size column', ['Bryst', 'Talje', 'Hofte'], [r[1:] for r in sizes(86, 69, 95)]),
    ('a row without a size', ['Størrelse', 'Talje', 'Hofte'], sizes(68, 92) + [['', '84', '108']]),
    ('the waist twice', ['Størrelse', 'Talje', 'Talje', 'Hofte'], sizes(68, 70, 92)),
    ('no waist', ['Størrelse', 'Bryst', 'Hofte'], sizes(86, 95)),
    ('three sizes', ['Størrelse', 'Bryst', 'Talje', 'Hofte'], sizes(86, 69, 95, n=3)),
])
def test_one_garment_is_not_a_body(what, headers, rows):
    assert server._std_chart_body_only(html(headers, rows)) is None, what


def test_real_body_charts_of_the_stores_are_accepted():
    # the real XXS-3XL chart (tops and knitwear): its gaps differ from row to row
    eu = ['EU-størrelse', 'Størrelse', 'UK-størrelse', 'Bryst', 'Talje', 'Hofte']
    real = [['32', 'XXS', '4', '75–80', '56–61', '81–86'], ['34', 'XS', '6', '81–87', '62–67', '87–92'],
            ['36', 'S', '8', '88–93', '68–73', '93–99'], ['38', 'M', '10', '94–101', '74–83', '100–109'],
            ['40', 'L', '12', '102–109', '84–94', '110–119'], ['42', 'XL', '14', '110–119', '95–105', '120–129'],
            ['44', 'XXL', '16', '120–129', '106–117', '130–139'], ['46', '3XL', '18', '130–139', '118–129', '140–149']]
    assert server._std_chart_body_only(html(eu, real)) == html(eu, real)
    for rows in (sizes(85, 65, 88), sizes(91, 76, 102), sizes(84, 69, 97), sizes(89, 72, 98)):
        assert server._std_chart_body_only(html(['Størrelse', 'Bryst', 'Talje', 'Hofte'], rows))
    assert server._std_chart_body_only(html(['Størrelse', 'Talje', 'Hofte'], sizes(71.5, 95)))      # a skirt
    assert server._std_chart_body_only(html(['Størrelse', 'Bryst', 'Talje'], sizes(89, 71)))


def test_a_chart_nobody_else_can_use_is_no_standard():
    # one garment's own measures (knitwear FI: 76 products)
    assert server._std_chart_body_only(html(['Koko', 'US', 'Olkapää', 'Rinta', 'Pituus'], [['XS', '2', '25.5', '80', '51']])) is None
    # waist and length only (trousers FR)
    assert server._std_chart_body_only(html(['Taille', 'Longueur', 'Tour de taille'], [['6', '105', '66']])) is None
    # header does not line up with the rows
    assert server._std_chart_body_only(html(['BRYST (CM)', 'TALJE (CM)', 'LÆNGDE (CM)', 'SKULDER (CM)'],
                                            [['S', '83', '66', '144', '37,5']])) is None
    # no size column, transposed, empty
    assert server._std_chart_body_only(html(['Bryst', 'Talje', 'Hofte'], [['86', '69', '95']])) is None
    assert server._std_chart_body_only(html(['Mål', 'S', 'M', 'L'], [['Bryst', '86', '90', '94']])) is None
    for nothing in (None, '', '<p>no table</p>', '<table></table>'):
        assert server._std_chart_body_only(nothing) is None


class Resp:
    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


def fake_store(monkeypatch, products):
    def call(method, url, hdrs, json=None, timeout=45):
        return Resp({'data': {'products': {'pageInfo': {'hasNextPage': False, 'endCursor': None},
                                           'edges': [{'node': p} for p in products]}}})
    monkeypatch.setattr(server, '_shopify_call', call)
    monkeypatch.setattr(server, 'shopify_headers', lambda st: {})
    monkeypatch.setattr(server, '_STD_CHART_CACHE', {})


def prod(tags, chart, n=1, name=None):
    """n different products, or (with a name) n colours of one product."""
    return [{'title': name or f'N{i}', 'tags': tags, 'metafield': {'value': chart} if chart else None} for i in range(n)]


def test_the_standard_of_every_category_is_body_only(monkeypatch):
    dress = html(DRESS['dk'], DRESS_ROWS)
    body = html(DRESS['dk'][:4], [r[:4] for r in DRESS_ROWS])
    shoe = html(['EU', 'UK', 'US', 'Fodlængde (cm)'], [['35', '2.5', '5', '22.1'], ['36', '3.5', '6', '22.7']])
    garment = html(['Størrelse', 'US', 'Skulder', 'Bryst', 'Længde'], [['XS', '2', '25.5', '80', '51']])
    fake_store(monkeypatch, prod(['cat:dress', 'len:maxi'], dress, 9) + prod(['cat:outerwear'], dress, 4)
               + prod(['cat:outerwear'], body, 1) + prod(['cat:knitwear'], garment, 7) + prod(['cat:shoes'], shoe, 3)
               + prod(['cat:top'], None, 2))
    assert server._std_chart_for('dk', 'dress') == (body, 'standard-cat')
    assert server._std_chart_for('dk', 'outerwear') == (body, 'standard-cat')
    # a garment's own measures are no standard: the general body chart instead
    assert server._std_chart_for('dk', 'knitwear') == (body, 'standard-store')
    assert server._std_chart_for('dk', 'top') == (body, 'standard-store')
    # shoes keep their own chart (foot length), accessories never get a body chart
    assert server._std_chart_for('dk', 'shoes') == (shoe, 'standard-cat')
    assert server._std_chart_for('dk', 'accessory') == (None, None)


def test_every_product_name_has_one_vote(monkeypatch):
    one = html(['Størrelse', 'Bryst', 'Talje', 'Hofte'], sizes(85, 65, 88))
    two = html(['Størrelse', 'Bryst', 'Talje', 'Hofte'], sizes(91, 76, 102))
    fake_store(monkeypatch, prod(['cat:top'], one, 8, name='Romy') + prod(['cat:top'], two, 2))
    assert server._std_chart_for('dk', 'top') == (two, 'standard-cat')
    by_cat, overall, votes = server._std_pick([('top', 'Romy', one)] * 8 + [('top', 'A', two), ('top', 'B', two)])
    assert by_cat == {'top': two} and overall == two and votes == {'top': 2}
    # the same number of names: the one with the most colours
    assert server._std_pick([('top', 'A', two), ('top', 'Romy', one), ('top', 'Romy', one)])[0] == {'top': one}
    # shoes: the most common chart, as it always was
    s1, s2 = html(['EU', 'Fodlængde (cm)'], [['36', '22.7']]), html(['EU', 'Fodlængde'], [['36', '22.5 9']])
    assert server._std_pick([('shoes', 'A', s1)] * 5 + [('shoes', 'B', s2), ('shoes', 'C', s2)])[0] == {'shoes': s1}
    assert server._std_pick([]) == ({}, None, {})
    assert server._std_pick([('top', None, None), ('shoes', 'X', '  ')]) == ({}, None, {})


def test_the_same_numbers_are_one_pile_with_the_headers_most_colours_have():
    local = html(['EU-størrelse', 'Bryst', 'Talje', 'Hofte'], sizes(85, 65, 88))
    english = html(['EU size', 'Bust', 'Waist', 'Hips'], sizes(85, 65, 88))
    other = html(['Størrelse', 'Bryst', 'Talje', 'Hofte'], sizes(91, 76, 102))
    items = [('top', 'A', local)] * 2 + [('top', 'B', english)] + [('top', 'C', other)] * 4
    assert server._std_pick(items) == ({'top': local}, local, {'top': 2})
    assert server._std_pick(items[::-1]) == ({'top': local}, local, {'top': 2})      # the order does not matter
    items = [('top', 'A', local)] + [('top', 'B', english)] * 2
    assert server._std_pick(items) == ({'top': english}, english, {'top': 2})        # nor does the alphabet


def test_what_is_the_same_chart():
    eu, rows = ['Størrelse', 'Talje', 'Hofte'], [['S', '67.5', '91-95'], ['M', '71.5', '95-99']]
    same = server._std_pile(html(eu, rows))
    assert server._std_pile(html(eu, [['S', '67,5', '91–95'], ['m', '71,5', '95 — 99']])) == same
    assert server._std_pile(html(eu, [['S', '67.5', '91-95'], ['M', '71.5', '95-98']])) != same
    # bust and hips with the same numbers are two charts
    assert server._std_pile(html(['Størrelse', 'Talje', 'Bryst'], rows)) != same


def test_clothing_is_no_shoe_standard_and_accessories_set_none():
    dress, shoe = html(DRESS['dk'], DRESS_ROWS), html(['EU', 'Fodlængde (cm)'], [['36', '22.7'], ['37', '23.3']])
    belt = html(['Størrelse', 'Talje', 'Hofte'], sizes(68, 92))
    items = [('shoes', 'Dress with the wrong tag', dress)] * 5 + [('shoes', 'Boot', shoe), ('accessory', 'Belt', belt), ('bag', 'Bag', belt)]
    assert server._std_pick(items) == ({'shoes': shoe}, None, {'shoes': 1})
    # a bag without a waist or hips column is no standard either
    bag = html(['Størrelse', 'Højde', 'Bredde'], [['One Size', '25', '30']])
    assert server._std_pick([('bag', 'A', bag), ('accessory', 'B', bag), ('jewelry', 'C', bag)]) == ({}, None, {})
    for label in ('Skulder', 'Ærmelængde', "Gorge à l'ourlet"):                                   # a top tagged as shoes
        assert server._std_shoe_chart(html(['Størrelse', label], [['S', '37']])) is None
    boot = html(['EU', 'Fodlængde (cm)', 'Ankelomkreds (cm)', 'Skafthøjde (cm)'], [['36', '22.7', '24', '30']])
    assert server._std_shoe_chart(boot) == boot
    assert server._std_shoe_chart(html(['EU', '36', '37'], [['Bryst', '86', '90']])) is None     # sizes along the top
    for nothing in (None, '', '<p>no table</p>'):
        assert server._std_shoe_chart(nothing) is None


def manual_fill(monkeypatch, products, **body):
    """(answer, status, the charts that were written) of the manual fill route."""
    for i, p in enumerate(products):
        p['id'] = f'gid://shopify/Product/{i}'
    fake_store(monkeypatch, products)
    monkeypatch.setitem(server.tokens, 'dk', {'access_token': 't'})
    seen, real = [], server._shopify_call

    def call(method, url, hdrs, json=None, timeout=45):
        if 'mutation' in json['query']:
            seen.extend(m['value'] for m in json['variables']['mf'])
            return Resp({'data': {'metafieldsSet': {'userErrors': []}}})
        return real(method, url, hdrs, json=json, timeout=timeout)
    monkeypatch.setattr(server, '_shopify_call', call)
    view = server.api_fill_missing_size_charts
    view = getattr(view, '__wrapped__', view)
    with server.app.test_request_context(json=dict(body, store='dk')):
        out = server.app.make_response(view())
    return out.get_json(), out.status_code, seen


def test_the_manual_fill_route_uses_the_same_standard(monkeypatch):
    """It took the raw most common chart: a short dress or a coat got 145 cm again."""
    dress = html(DRESS['dk'], DRESS_ROWS)
    body = html(DRESS['dk'][:4], [r[:4] for r in DRESS_ROWS])
    ps = prod(['cat:dress', 'len:maxi'], dress, 9) + prod(['cat:dress', 'len:mini'], None, 2) + prod(['cat:outerwear'], None, 1)
    out, status, seen = manual_fill(monkeypatch, ps, aliases={'outerwear': 'dress'})
    assert status == 200 and seen == [body, body, body]
    assert out['written'] == 3 and out['sources'] == {'dress': 9}


def test_the_manual_fill_route_never_takes_a_garment_chart_from_its_options(monkeypatch):
    dress = html(DRESS['dk'], DRESS_ROWS)
    body = html(DRESS['dk'][:4], [r[:4] for r in DRESS_ROWS])
    shoe = html(['EU', 'Fodlængde (cm)'], [['36', '22.7'], ['37', '23.3']])
    gaps = lambda: prod(['cat:outerwear'], None, 1) + prod(['cat:shoes'], None, 1)          # noqa: E731
    # a chart that comes with the request: clothing keeps the body only, shoes stay as they are
    assert manual_fill(monkeypatch, gaps(), provided={'outerwear': dress, 'shoes': shoe})[1:] == (200, [body, shoe])
    out, status, seen = manual_fill(monkeypatch, gaps(), provided={'outerwear': html(['Størrelse', 'Længde'], sizes(145))})
    assert status == 400 and 'outerwear' in out['error'] and not seen
    # borrowing: never from or for shoes
    known = prod(['cat:dress', 'len:maxi'], dress, 2) + prod(['cat:shoes'], shoe, 2)
    assert manual_fill(monkeypatch, known + prod(['cat:outerwear'], None, 1), aliases={'outerwear': 'shoes'})[2] == []
    assert manual_fill(monkeypatch, known + prod(['cat:bag'], None, 1), aliases={'bag': 'dress'})[2] == []


def test_too_long_flags_the_wrong_length_and_nothing_else():
    dress = {'headers': DRESS['fr'], 'rows': DRESS_ROWS}
    assert server._sc_too_long(dress, ['cat:outerwear']) == ("Gorge à l'ourlet (devant)", 150.0)
    assert server._sc_too_long(dress, 'cat:knitwear, new') == ("Gorge à l'ourlet (devant)", 150.0)
    assert server._sc_too_long(dress, ['cat:dress', 'len:mini']) and server._sc_too_long(dress, ['cat:dress', 'len:midi'])
    assert server._sc_too_long(dress, ['cat:pants']) == ("Gorge à l'ourlet (devant)", 150.0)
    # a long dress, a dress without a length tag, shoes, accessories, unknown: never judged
    for tags in (['cat:dress', 'len:maxi'], ['cat:dress'], ['cat:shoes'], ['cat:accessory'], [], None):
        assert server._sc_too_long(dress, tags) is None
    # a long coat can be 135 cm, a top cannot
    coat = {'headers': ['Størrelse', 'Længde'], 'rows': [['S', '132'], ['XL', '135']]}
    assert server._sc_too_long(coat, ['cat:outerwear']) is None
    assert server._sc_too_long(coat, ['cat:top']) == ('Længde', 135.0)
    # sizes along the top (the numbers are girths) and a width are no length
    across = {'headers': ['Mål', 'S', 'M', '36/38', '4XL'], 'rows': [['Bryst', '86', '90', '140', '150']]}
    assert server._sc_too_long(across, ['cat:top']) is None
    across = {'headers': ['Mål', 'S (36-38)', 'XL–XXL', '3XL (52-54)'], 'rows': [['Bryst', '88', '136', '140']]}
    assert server._sc_too_long(across, ['cat:top']) is None
    for label in ('Largeur poitrine', 'Hem width', 'Helman leveys', "Largeur de l'ourlet", 'Talje (strakt)', 'Bust (stretch)',
                  'Rinta (venytettynä)', 'Dessous de poitrine'):
        wide = {'headers': ['Taille', label], 'rows': [['4XL', '140']]}
        assert server._sc_too_long(wide, ['cat:top']) is None, label
    for label in ('Længde (strakt)', 'Longueur à plat'):                                          # but a length is a length
        assert server._sc_too_long({'headers': ['Taille', label], 'rows': [['S', '140']]}, ['cat:top']) == (label, 140.0)
    # the source's own midi dress (Karin: 122.5-130.5 cm) and body girths of 130+ are fine
    karin = {'headers': ['Størrelse', 'US', 'Bryst', 'Talje', 'Længde'], 'rows': [['XL', '12', '106', '88', '130.5']]}
    assert server._sc_too_long(karin, ['cat:dress', 'len:midi']) is None
    body = {'headers': ['Koko', 'Rinta', 'Vyötärö', 'Lantio'], 'rows': [['58', '142', '129', '151']]}
    assert server._sc_too_long(body, ['cat:outerwear']) is None
    person = {'headers': ['Størrelse', 'Højde (cm)', 'Bryst'], 'rows': [['S', '155-165', '86']]}
    assert server._sc_too_long(person, ['cat:top']) is None
    assert server._sc_too_long(None, ['cat:top']) is None


def test_the_daily_audit_counts_live_products_only(monkeypatch):
    dress = html(DRESS['dk'], DRESS_ROWS)
    ps = []
    for i, (status, tags) in enumerate((('ACTIVE', ['cat:outerwear']), ('DRAFT', ['cat:outerwear']),
                                        ('ARCHIVED', ['cat:outerwear']), ('ACTIVE', ['cat:dress', 'len:maxi']),
                                        ('ACTIVE', ['cat:dress', 'len:mini']))):
        ps.append({'id': f'gid://shopify/Product/{i}', 'legacyResourceId': str(i), 'handle': f'p{i}', 'title': 'P',
                   'status': status, 'tags': tags, 'metafield': {'value': dress}})
    fake_store(monkeypatch, ps)
    rep = server._size_chart_unit_audit('dk', apply=False)
    assert rep['too_long'] == 2
    assert [x['handle'] for x in rep['too_long_samples']] == ['p0', 'p4']
    assert [x['id'] for x in rep['too_long_items']] == ['0', '4']
    assert rep['to_fix'] == 0                    # detection only, the chart is not rewritten here


def test_half_a_scan_is_no_result_on_any_route(monkeypatch):
    monkeypatch.setattr(server, 'shopify_headers', lambda st: {})
    monkeypatch.setitem(server.tokens, 'dk', {'access_token': 't'})
    view = server.api_fill_missing_size_charts
    view = getattr(view, '__wrapped__', view)
    for body in ({}, {'data': None}, {'data': {'products': None}}):
        monkeypatch.setattr(server, '_shopify_call', lambda *a, **k: Resp(body))
        for scan in (lambda: server._size_chart_unit_audit('dk', apply=False), lambda: server._std_charts_compute('dk'),
                     lambda: server._size_chart_fill_store('dk')):
            with pytest.raises(RuntimeError):
                scan()
        with server.app.test_request_context(json={'store': 'dk'}):
            assert server.app.make_response(view()).status_code == 502


def test_slack_hears_every_product_once(monkeypatch):
    sent, ok = [], [True]
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or ok[0])
    warn = server._size_chart_too_long_warn

    def audit(*ids):
        return {'too_long_items': [{'id': i, 'handle': f'p{i}', 'header': 'Hals til kant (for)', 'cm': 150.0} for i in ids]}
    assert warn('dk', audit('1', '2'), None) == ['1', '2']
    assert 'DK' in sent[0] and '2 live' in sent[0] and 'p1' in sent[0] and '150 cm' in sent[0]
    assert warn('dk', audit('1', '2'), ['1', '2']) == ['1', '2']               # the same ones: silence
    assert warn('dk', audit('2'), ['1', '2']) == ['2']                         # one was fixed
    assert warn('dk', audit(), ['2']) == [] and warn('dk', {}, ['2']) == [] and warn('dk', None, None) == []
    assert len(sent) == 1
    # one fixed and one new: as many as before, but the new one is told
    assert warn('dk', audit('1', '3'), ['1', '2']) == ['1', '3']
    assert len(sent) == 2 and 'p3' in sent[1] and 'p1' not in sent[1] and '1 live' in sent[1]
    ok[0] = False                                                              # Slack is down: not told yet
    assert warn('dk', audit('1', '3', '4'), ['1', '3']) == ['1', '3']
    # a broken value never breaks the daily loop
    assert warn('dk', {'too_long_items': 'x'}, ['1']) == ['1']
    assert warn('dk', {'too_long_items': [{'handle': 'no id'}]}, ['1']) == ['1']
    assert warn('dk', audit(), 5) == []


class Stop(Exception):
    pass


def test_the_daily_loop_warns_once_and_loses_nothing(monkeypatch, tmp_path):
    """ok, ok, audit fails, ok, store fails, ok, Slack down, ok: 1 message for the 2 wrong
    products, and the third one is told as soon as Slack works again."""
    path = tmp_path / 'fill.json'
    sent, day = [], {}
    monkeypatch.setattr(server, 'SC_FILL_STATE_PATH', str(path))
    monkeypatch.setattr(server, 'tokens', {'dk': {'access_token': 't'}})
    monkeypatch.setattr(server, '_std_chart_for', lambda *a, **k: (None, None))

    def fill(store):
        if day['fill']:
            raise RuntimeError('network')
        return {'gaps': 0}

    def audit(store, **k):
        if day['audit']:
            raise RuntimeError('network')
        return {'too_long': day['n'], 'too_long_samples': [], 'errors': [],
                'too_long_items': [{'id': str(i), 'handle': f'p{i}', 'header': 'h', 'cm': 150} for i in range(day['n'])]}

    def slack(text, blocks=None):
        if day['slack_down']:
            return False
        sent.append(text)
        return True

    def sleep(sec):
        if sec >= 3600:
            raise Stop
    monkeypatch.setattr(server, '_size_chart_fill_store', fill)
    monkeypatch.setattr(server, '_size_chart_unit_audit', audit)
    monkeypatch.setattr(server, '_blog_slack', slack)
    monkeypatch.setattr(server.time, 'sleep', sleep)
    told = []
    for n, f, a, down in ((2, 0, 0, 0), (2, 0, 0, 0), (2, 0, 1, 0), (2, 0, 0, 0), (2, 1, 0, 0), (2, 0, 0, 0),
                          (3, 0, 0, 1), (3, 0, 0, 0)):
        day.update(n=n, fill=f, audit=a, slack_down=down)
        with pytest.raises(Stop):
            server._size_chart_fill_loop()
        told.append((len(sent), len(json.loads(path.read_text(encoding='utf-8'))['dk']['too_long_told'])))
    assert told == [(1, 2), (1, 2), (1, 2), (1, 2), (1, 2), (1, 2), (1, 2), (2, 3)]
