# -*- coding: utf-8 -*-
"""A standard size chart shows the body, never the measures of one garment.

2 Dec 2026: 636 live coats, sweaters and short dresses showed "neck to hem
145-150 cm". They had no chart of their own and got the most common one of the
store: the chart of a long dress.
"""
import server

SIZES = ['36', '38', '40']
DRESS = {
    'dk': ['Størrelse', 'Bryst', 'Talje', 'Hofte', 'Hals til kant (for)'],
    'fr': ['Taille', 'Poitrine', 'Tour de taille', 'Bassin', "Gorge à l'ourlet (devant)"],
    'fi': ['Koko', 'Rinta', 'Vyötärö', 'Lantio', 'Kaula-helma (edessä)'],
}
DRESS_ROWS = [['36', '86', '69', '95', '145'], ['38', '89', '72', '98', '145'], ['58', '142', '129', '151', '150']]


def html(headers, rows):
    return server._chart_table_html(headers, rows)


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
        row = ['34', 'XS', '6', '81–87', '62–67', '87–92', '35']
        out = server._std_chart_body_only(html(headers, [row]))
        assert cols(out) == headers[:keep]
        assert '35<' not in out
    out = server._std_chart_body_only(html(
        ['Størrelse', 'US', 'Talje', 'Hofte', 'Længde', 'Indvendig benlængde', 'Bottom Length', 'Inseam', 'Ærme'],
        [['XS', '2', '66', '100', '103', '73', '103', '73', '60']]))
    assert cols(out) == ['Størrelse', 'US', 'Talje', 'Hofte']


def test_french_taille_is_the_size_or_the_waist():
    second_is_size = html(['EU size', 'Taille', 'UK size', 'Poitrine', 'Tour de taille', 'Hanches', 'Épaule'],
                          [['32', 'XXS', '4', '75–80', '56–61', '81–86', '34'], ['34', 'XS', '6', '81–87', '62–67', '87–92', '35']])
    assert cols(server._std_chart_body_only(second_is_size)) == ['EU size', 'Taille', 'UK size', 'Poitrine', 'Tour de taille', 'Hanches']
    codes = html(['Taille FR', 'Taille', 'Poitrine', 'Hanches'], [['36', '34-36', '86', '92'], ['38', '38-40', '90', '96']])
    assert cols(server._std_chart_body_only(codes)) == ['Taille FR', 'Taille', 'Poitrine', 'Hanches']
    waist = html(['Taille', 'Poitrine', 'Taille', 'Longueur'], [['S', '83', '66', '144'], ['M', '87', '70', '146']])
    assert cols(server._std_chart_body_only(waist)) == ['Taille', 'Poitrine', 'Taille']
    unit = html(['Taille', 'Buste (cm)', 'Taille (cm)', 'Longueur (cm)'], [['S', '83', '66', '144']])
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
                    ['Größe', 'Brustumfang', 'Taillenumfang', 'Hüftumfang', 'Länge'],
                    ['Size', 'Chest', 'Waist', 'Hips', 'Length']):
        out = server._std_chart_body_only(html(headers, [['S', '86', '70', '94', '120']]))
        assert cols(out) == headers[:4], headers


def test_a_measure_taken_flat_on_the_garment_is_not_a_body_measure():
    flat = html(['Taille', 'Largeur à plat aisselle à aisselle', 'Largeur de hanches', 'Longueur'], [['S', '44', '48', '62']])
    assert server._std_chart_body_only(flat) is None
    assert server._std_chart_body_only(html(['Koko', 'Rinnan leveys', 'Lantion leveys'], [['S', '44', '48']])) is None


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


def prod(tags, chart, n=1):
    return [{'tags': tags, 'metafield': {'value': chart} if chart else None} for _ in range(n)]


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


def test_too_long_flags_the_wrong_length_and_nothing_else():
    dress = {'headers': DRESS['fr'], 'rows': DRESS_ROWS}
    assert server._sc_too_long(dress, ['cat:outerwear']) == ("Gorge à l'ourlet (devant)", 150.0)
    assert server._sc_too_long(dress, 'cat:knitwear, new') == ("Gorge à l'ourlet (devant)", 150.0)
    assert server._sc_too_long(dress, ['cat:dress', 'len:mini']) and server._sc_too_long(dress, ['cat:dress', 'len:midi'])
    # a long dress, a dress without a length tag, trousers, shoes, unknown: never judged
    for tags in (['cat:dress', 'len:maxi'], ['cat:dress'], ['cat:pants'], ['cat:shoes'], [], None):
        assert server._sc_too_long(dress, tags) is None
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
    assert rep['to_fix'] == 0                    # detection only, the chart is not rewritten here


def test_slack_hears_it_only_when_it_gets_worse(monkeypatch):
    sent = []
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: sent.append(text) or True)
    audit = {'too_long': 2, 'too_long_samples': [{'handle': 'p0', 'header': 'Hals til kant (for)', 'cm': 150.0}]}
    assert server._size_chart_too_long_warn('dk', audit, None) is True
    assert 'DK' in sent[0] and 'p0' in sent[0] and '150 cm' in sent[0]
    assert server._size_chart_too_long_warn('dk', audit, 2) is False
    assert server._size_chart_too_long_warn('dk', audit, 5) is False
    assert server._size_chart_too_long_warn('dk', {'too_long': 0}, 2) is False
    assert server._size_chart_too_long_warn('dk', None, None) is False
    assert server._size_chart_too_long_warn('dk', {'too_long': 3}, 2) is True
    assert len(sent) == 2
    # a broken value never breaks the daily loop
    assert server._size_chart_too_long_warn('dk', {'too_long': 'x'}, 0) is False
