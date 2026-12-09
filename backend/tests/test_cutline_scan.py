# -*- coding: utf-8 -*-
"""Een swatch-label moet een KLEUR zijn, en een leesronde moet niets schrijven.

AANLEIDING
Twee keer belandde een producttype-woord op het kleurstaaltje:
  * 22 juni 2026 — "aline-handtasche" gaf cutline "Handtasche". Geen woord erin
    is een kleur. Het klapte ook 7 kleuren op één handle, Shopify zette -1..-4
    erachter, de set leek op duplicaten en 7 echte kleurvarianten zijn bijna
    gearchiveerd. `_FLAGGED_FIXES` is de met de hand gemaakte opruimlijst.
  * 8 december 2026 — "aline-navy-tote" gaf "Navy Tote". `_is_color_kw()` zegt
    ja zodra ÉÉN woord een kleur is, dus "navy" stond garant voor "tote".

De fix van 8 december voorkomt NIEUWE gevallen; wat er al staat vindt alleen
een leesronde. Deze tests pinnen drie dingen vast:
  1. het predikaat vangt beide schadevormen en spaart echte kleuren;
  2. de leesronde schrijft NIETS en raakt het netwerk niet;
  3. een storing wordt geen uitkomst — een halve catalogus mag nooit als
     "niets gevonden" worden gepresenteerd.

Draaien:  python -m pytest backend/tests/test_cutline_scan.py -q
"""
import os
import re

import pytest

import server


# ── Het predikaat ───────────────────────────────────────────────────────────

# Hoogste zekerheid: er staat een PRODUCTTYPE-woord in, uit de lijst
# _HANDLE_NOISE_WORDS die deze repo juist daarvoor onderhoudt. Taal maakt niet
# uit en de plek in de naam ook niet.
TYPE_NOUN = [
    'Navy Handbag', 'Rose Sac', 'Marine Taske', 'Rosa Kjole', 'Sininen Mekko',
    'Navy Bag', 'Rose Robe', 'Noir Sacoche', 'Blue Dress', 'Vert Veste',
    'Musta Laukku', 'Handtasche', 'Sommer', 'Sac', 'Taske',
    'Default Title', 'Product', 'Kopie', 'Copy',
    # Sinds 9 dec: tote, clutch en cuir stonden niet in _HANDLE_NOISE_WORDS,
    # terwijl ze de ENIGE drie staartwoorden in de schadevoorbeelden van deze
    # repo waren. Nu ze er wel in staan, wordt "Navy Tote" geweigerd op een
    # BEKEND producttype-woord in plaats van op "dat laatste woord ken ik niet".
    'Navy Tote', 'Rose Clutch', 'Rose Cuir', 'Tote', 'Clutch',
]

# De 8-december-vorm: een EERDER woord is een kleur en het laatste staat in geen
# van onze lijsten. Let op WAT er in deze groep zit -- dit is met opzet een
# gemengde lijst, want dat is de hele waarheid over deze laag:
#   schade        'Navy Hoodie', 'Noir Blazer'   (producttype dat wij niet kennen)
#   echte kleur   'Bleu ciel', 'Gris perle'      (gewone Franse kleurnaam)
# Niet van elkaar te onderscheiden, want de laag zegt alleen "dit woord ken ik
# niet". Daarom stelt de LEESRONDE hier een vraag en WEIGERT de publiceerpoort
# hier niet -- zie _CUTLINE_REFUSE in server.py en de test hieronder.
TRAILING_NOUN = ['Navy Hoodie', 'Noir Blazer', 'Rose Cardigan',
                 'Bleu ciel', 'Gris perle', 'Vert bouteille', 'Rouge brique']

# Zwakste signaal: geen enkel woord erin is een kleur. Dit kan een verzonnen
# label zijn OF een echte kleur die _COLOR_WORDS niet kent, dus het rapport
# houdt deze groep apart.
NO_COLOUR = ['Margaux', '53cm', 'Aline']

# Echte swatch-labels uit de drie winkels: één woord, twee woorden, en een
# kleur + patroon ("Petrol Blomstret"). Deze mogen NOOIT vallen.
ECHTE_KLEUREN = [
    # DK
    'Sort', 'Hvid', 'Rød', 'Marineblå', 'Lyserød', 'Bordeaux', 'Grå', 'Beige',
    'Petrol Blomstret', 'Sort/Hvid', 'Mørkeblå', 'Multicolor', 'Leopard',
    'Camel', 'Khaki', 'Creme', 'Sand', 'Guld', 'Sølv',
    # FR
    'Noir', 'Blanc', 'Rouge', 'Marine', 'Bleu', 'Vert', 'Taupe', 'Lilas',
    'Floral Pétrole', 'Bleu Marine', 'Rose', 'Écru', 'Kaki', 'Doré',
    'Argenté', 'Noir/Blanc', 'Terracotta',
    # FI
    'Musta', 'Valkoinen', 'Punainen', 'Sininen', 'Vihreä', 'Harmaa',
    'Viininpunainen', 'Petroli Kukkakuvio', 'Vaaleansininen',
    'Laivastonsininen', 'Kulta', 'Hopea', 'Vaaleanpunainen', 'Ruskea',
    'Keltainen', 'Oranssi', 'Turkoosi', 'Leopardi', 'Monivärinen',
    # samengestelde kleuren die de afleiding zelf maakt
    'Royal Blue', 'Dusty Pink', 'Light Grey', 'Dark Green',
]


@pytest.mark.parametrize('val', TYPE_NOUN)
def test_a_product_type_noun_on_a_swatch_is_near_certain_damage(val):
    assert server._cutline_suspect(val) == 'type_noun'


@pytest.mark.parametrize('val', TRAILING_NOUN)
def test_a_colour_word_may_not_vouch_for_the_noun_behind_it(val):
    assert server._cutline_suspect(val) == 'trailing_noun'


def test_the_gate_refuses_only_what_it_can_point_at():
    """De publiceerpoort mag niet weigeren op een gevolgtrekking uit afwezigheid.

    'trailing_noun' zegt: een eerder woord is een kleur en het laatste staat in
    geen van onze lijsten. Dat is geen bewijs van schade -- op 9 dec 2026 gemeten
    weigerde die laag 9 van 16 gewone tweewoordige kleurnamen ("Bleu ciel",
    "Rouge brique", "Gris perle"). Een publiceerpoort die daarop 400 antwoordt,
    blokkeert correct werk; dezelfde regel als bij een 429 of een lege API.

    De poort weigert dus alleen waar hij naar kan WIJZEN: een bekend
    producttype-woord of een naam uit de productnamenpool. De leesronde en de
    twee plekken die alleen waarschuwen houden alle drie de lagen.
    """
    assert server._CUTLINE_REFUSE == ('type_noun', 'product_name')
    assert 'trailing_noun' not in server._CUTLINE_REFUSE, (
        'trailing_noun is een vraag, geen weigergrond -- zie de docstring')
    assert 'trailing_noun' in server._CUTLINE_NEAR_CERTAIN, (
        'de LEESRONDE moet deze laag juist wel apart melden')
    # en de redenlijst van de poort dekt precies zijn weigergronden
    assert set(server._CUTLINE_REFUSAL) == set(server._CUTLINE_REFUSE)


@pytest.mark.parametrize('val', TRAILING_NOUN)
def test_the_gate_lets_a_trailing_noun_label_through(val):
    """Zowel de schade als de echte kleur in die gemengde groep gaat erdoor.

    Dat is met opzet: het alternatief is "Bleu ciel" weigeren, en een geweigerde
    publicatie is schade van zichzelf. De leesronde pakt deze groep op.
    """
    assert server._guard_cutline(val) is None, (
        f'{val!r} wordt geweigerd, maar deze laag is een vraag')


@pytest.mark.parametrize('val', NO_COLOUR)
def test_a_label_without_any_colour_word_is_only_a_question(val):
    assert server._cutline_suspect(val) == 'no_colour'
    # en dus NIET in de groep die we bijna zeker fout noemen
    assert server._cutline_suspect(val) not in server._CUTLINE_NEAR_CERTAIN


@pytest.mark.parametrize('val', ['Bleu clair', 'Gris clair', 'Vert foret',
                                 'Vert for\u00eat', 'Rose vif'])
def test_a_french_label_puts_its_modifier_last_and_is_still_a_colour(val):
    """Frans en Deens zetten de modifier ACHTER de kleur.

    "Bleu clair" is lichtblauw, geen verzonnen label. Zonder deze uitzondering
    zou de laatste-woord-regel elk van deze vier (alle vier staan in
    frontend/lib/colors.ts) als schade aanwijzen -- en precies op de winkel
    waar de meeste van deze labels staan.
    """
    assert server._cutline_suspect(val) is None


# De twee waarden uit de schade van 22 juni 2026: het product heette Aline en
# zijn eigen naam belandde op het staaltje.
EIGEN_NAAM = ['Aline', 'Margaux']

# Vijf poolnamen die ook een kleur zijn. Zonder de voorwaarde "geen woord erin
# is een kleur" zou de scan deze correcte staaltjes schade noemen.
NAAM_EN_KLEUR = ['Rose', 'Rosa', 'Lila', 'Olive', 'Violet']


@pytest.mark.parametrize('val', EIGEN_NAAM)
def test_the_products_own_name_on_its_swatch_is_near_certain_damage(val):
    pool = {server._deaccent(n) for n in ('Aline', 'Margaux', 'Rose', 'Sigrid')}
    assert server._cutline_suspect(val, pool) == 'product_name'
    assert server._cutline_suspect(val, pool) in server._CUTLINE_NEAR_CERTAIN


@pytest.mark.parametrize('val', EIGEN_NAAM)
def test_without_the_pool_the_same_label_is_only_a_question(val):
    """De trap mag niet stil wegvallen in iets anders.

    Kan de pool niet gelezen worden, dan zakt het label naar 'no_colour' -- een
    vraag, niet een oordeel -- en de job zegt in zijn samenvatting dat deze
    controle is overgeslagen.
    """
    assert server._cutline_suspect(val) == 'no_colour'
    assert server._cutline_suspect(val, set()) == 'no_colour'


@pytest.mark.parametrize('val', NAAM_EN_KLEUR)
def test_a_pool_name_that_is_also_a_colour_stays_a_good_swatch(val):
    pool = {server._deaccent(n) for n in NAAM_EN_KLEUR + ['Aline', 'Margaux']}
    assert server._cutline_suspect(val, pool) is None, (
        f"{val!r} is een echte kleur die ook een meisjesnaam is")


@pytest.mark.parametrize('val', ['Or', 'Vin'])
def test_the_two_labels_too_ambiguous_to_strip_are_still_colours(val):
    """_COLOR_WORDS laat "or" (goud) en "vin" (wijn) er met opzet uit: als los
    woord in een zin zijn ze geen kleur, dus _strip_color_kws zou echte
    zoekwoorden uit de gedeelde copy snijden. Als swatch-label zijn ze wel een
    kleur, en colors.ts schrijft ze ook zo."""
    assert server._cutline_suspect(val) is None


# Het ontsnappingsluik zelf vastgezet. Zonder dit net is het de makkelijke
# uitweg: wie een nieuw label niet in _COLOR_WORDS wil zetten, zet het hier en
# de ratel hierboven blijft op 0 staan. Een woord toevoegen hoort dus deze lijst
# EN deze test te veranderen, met de reden erbij in server.py.
SWATCH_ONLY = ['or', 'vin', 'sten', 'kivi', 'pierre', 'malva',
               'stribet', 'raye', 'raidallinen']


def test_the_escape_hatch_holds_exactly_these_words():
    """Het patroon zelf uitgelezen, niet alleen bevraagd.

    Een test die per woord uit SWATCH_ONLY vraagt "matcht dit?" bewijst niets
    over wat er NOG in het patroon zit: krimpt de lijst in de test, dan blijft
    hij groen. Een mutatieronde op 9 dec liet precies dat zien. Daarom wordt het
    patroon hier uit elkaar gehaald en letterlijk vergeleken.
    """
    in_patroon = sorted(
        server._CUTLINE_SWATCH_ONLY_WORD.pattern.strip('^$()').split('|'))
    assert in_patroon == sorted(SWATCH_ONLY), (
        f'het ontsnappingsluik bevat nu {in_patroon}, de test verwacht '
        f'{sorted(SWATCH_ONLY)}. Een woord toevoegen hoort met de reden erbij '
        f'in server.py.')
    for vreemd in ('rust', 'sauge', 'blush', 'navy', 'tote', 'kjole', 'orange',
                   'vinrod', 'stribetkjole', 'pierrecardin', ''):
        assert not server._CUTLINE_SWATCH_ONLY_WORD.match(vreemd), vreemd


@pytest.mark.parametrize('woord', SWATCH_ONLY)
def test_an_escape_hatch_word_is_not_a_colour_keyword(woord):
    """Dit is waarom ze hier staan en niet in _COLOR_WORDS.

    Zouden ze in _COLOR_WORDS staan, dan gooide _strip_color_kws echte
    zoekwoorden uit de GEDEELDE copy ("stribet kjole", "collier pierre
    naturelle") en verzon _derive_color_from_handle een kleur uit een handle die
    op zo'n woord eindigt.
    """
    assert not server._is_color_kw(woord), (
        f'{woord!r} staat nu in _COLOR_WORDS -- dan hoort hij uit het '
        f'ontsnappingsluik, niet erin')
    assert server._cutline_suspect(woord) is None, (
        f'{woord!r} wordt niet meer als staaltje-kleur herkend')


@pytest.mark.parametrize('waarde,verwacht', [
    ('Stribet', None),             # heel het staaltje: een geldig patroonlabel
    ('Sort Stribet', None),        # kleur + patroon: ook goed
    ('Or Rose', None),             # rosegoud
    ('Stribet Kjole', 'type_noun'),   # producttype erachter: nog steeds schade
    ('Pierre Sac', 'type_noun'),
    ('Navy Stribet', None),
])
def test_the_escape_hatch_is_matched_per_token(waarde, verwacht):
    assert server._cutline_suspect(waarde) == verwacht


def _hele_labels():
    """Elk label dat translateColor als HEEL antwoord kan teruggeven.

    Stap 1 en 2 van translateColor (colors.ts regel 227) kijken in
    COLOR_TRANSLATIONS en in EXTRA_COLOR. Alleen de eerste tabel toetsen was de
    fout van 9 dec: het gat leek 43 labels, maar met EXTRA_COLOR erbij is het
    124. PATTERN zit hier NIET in, want die waarden komen nooit alleen -- zie
    _samengestelde_labels.
    """
    return sorted(set(_labels_uit('COLOR_TRANSLATIONS')
                      + _labels_uit('EXTRA_COLOR')))


def _samengestelde_labels():
    """De labels die translateColor zelf SAMENSTELT: kleur + patroonwoord.

    Stap 3 (colors.ts regel 249) plakt een waarde uit de PATTERN-tabel achter
    een kleur: "Sort Blonde", "Noir Dentelle", "Musta Pitsi", "Noir a Pois".
    Dit is de vorm die niemand had getoetst, en waarop het predikaat 121 van de
    200 combinaties bijna zeker fout noemde.
    """
    uit = []
    for kleur in ('Sort', 'Noir', 'Musta'):
        for patroon in sorted(set(_labels_uit('PATTERN'))):
            uit.append('%s %s' % (kleur, patroon))
    return uit


def test_the_gate_never_refuses_a_whole_label_the_dashboard_can_write():
    """Nu over BEIDE hele-label-tabellen, niet alleen de eerste."""
    pool = {server._deaccent(n) for n in (server._name_pool_names() or [])}
    labels = _hele_labels()
    # De waarde van dit net zit in de BREEDTE van zijn populatie. Een
    # mutatieronde op 9 dec liet zien dat de oogst stil kon versmallen naar een
    # enkele tabel zonder dat iets klaagde -- precies de fout die deze commit
    # repareert. Daarom staan hier twee labels die ALLEEN in EXTRA_COLOR
    # bestaan: komt de oogst daar niet meer, dan valt deze test om.
    assert len(labels) > 200, f'maar {len(labels)} labels geoogst -- oogst stuk?'
    for ijkpunt in ('Abrikos', 'Pudderrosa'):
        assert ijkpunt in labels, (
            f'{ijkpunt!r} komt uit EXTRA_COLOR en zit niet in de oogst -- dit '
            f'net meet dan maar een deel van wat het dashboard schrijft')
    fout = [(lab, server._cutline_suspect(lab, pool)) for lab in labels
            if server._cutline_suspect(lab, pool) in server._CUTLINE_NEAR_CERTAIN]
    assert not fout, (
        f"deze labels schrijft het dashboard zelf, maar de poort zou ze "
        f"weigeren: {fout}")


def test_the_gate_never_refuses_a_label_the_dashboard_composes():
    """Het net dat op 9 dec 121 fouten vond.

    "Blanc casse", "Bleu poudre" en "Vert armee" misten in
    _CUTLINE_POST_MODIFIER; elke kleur-plus-patroon-combinatie miste in
    _CUTLINE_PATTERN_WORD. Allemaal labels die het dashboard zelf maakt, en de
    publiceerpoort zou ze alle 121 hebben geweigerd.
    """
    pool = {server._deaccent(n) for n in (server._name_pool_names() or [])}
    labels = _samengestelde_labels()
    assert len(labels) > 100, f'maar {len(labels)} combinaties -- oogst stuk?'
    for ijkpunt in ('Sort Blonde', 'Noir Dentelle', 'Musta Pitsi'):
        assert ijkpunt in labels, (
            f'{ijkpunt!r} zit niet in de oogst -- dit net meet dan niet meer de '
            f'vorm die op 9 dec 121 valse weigeringen gaf')
    fout = [(lab, server._cutline_suspect(lab, pool)) for lab in labels
            if server._cutline_suspect(lab, pool) in server._CUTLINE_NEAR_CERTAIN]
    assert not fout, (
        f"deze labels stelt het dashboard zelf samen, maar de poort zou ze "
        f"weigeren: {fout[:12]} ({len(fout)} in totaal)")


@pytest.mark.parametrize('waarde,verwacht', [
    # een patroonwoord ALLEEN noemt een materiaal in plaats van een kleur en
    # blijft dus een vraag -- het excuus geldt alleen als staart achter een kleur
    ('Satin', 'type_noun'),
    ('Dentelle', 'no_colour'),
    # en de poort blijft bijten op echte schade -- sinds 9 dec via een BEKEND
    # producttype-woord, niet via "dat laatste woord ken ik niet"
    ('Rose Cuir', 'type_noun'),
    ('Navy Tote', 'type_noun'),
    ('Marine Taske', 'type_noun'),
])
def test_a_pattern_word_is_only_excused_as_a_tail(waarde, verwacht):
    assert server._cutline_suspect(waarde) == verwacht


@pytest.mark.parametrize('val', ECHTE_KLEUREN)
def test_a_real_swatch_label_is_left_alone(val):
    assert server._cutline_suspect(val) is None, (
        f"{val!r} is een echt kleurstaaltje; als dit valt staat het woord niet "
        f"in _COLOR_WORDS en gaat de leesronde valse treffers geven -- en laat "
        f"_strip_color_kws het kleurwoord in de GEDEELDE copy staan")


@pytest.mark.parametrize('val', ['', '   ', None])
def test_an_empty_label_is_not_suspect(val):
    # Lege cutlines vullen is het werk van de 'cutline'-job, niet van de scan.
    assert server._cutline_suspect(val) is None


def _dashboard_labels():
    """Elke cutline die het dashboard ZELF wegschrijft.

    COLOR_TRANSLATIONS in frontend/lib/colors.ts is de lijst waaruit de
    kleurchips en dus de cutlines komen. Die lijst is daarmee de enige
    gezaghebbende bron van "zo ziet een goed swatch-label eruit" -- veel beter
    dan een met de hand verzonnen testlijstje, dat precies de woorden bevat die
    de schrijver al kende. Mijn eerste schatting van de valse-trefferkans was
    3 op 65; tegen deze lijst gemeten was het 45 op 131.
    """
    return _labels_uit('COLOR_TRANSLATIONS')


def _colors_ts():
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    return open(os.path.join(root, 'frontend', 'lib', 'colors.ts'),
                encoding='utf-8').read()


def _labels_uit(tabel):
    """De labels uit EEN tabel in colors.ts, alle drie de talen."""
    src = _colors_ts()
    i = src.index(tabel)
    blok = src[i:src.index('\n};', i)]
    labels = []
    for taal in ('dk', 'fr', 'fi'):
        m = re.search(r'\b%s:\s*\{(.*?)\n  \},' % taal, blok, re.S)
        assert m, f'taalblok {taal} niet gevonden in {tabel}'
        labels += [lab for _eng, lab in
                   re.findall(r'"([^"]+)":\s*"([^"]+)"', m.group(1))]
    assert labels, f'{tabel} leverde niets op -- is colors.ts verbouwd?'
    assert len(labels) > 100, f'maar {len(labels)} labels gevonden -- parser stuk?'
    return sorted(set(labels))


def test_no_label_the_dashboard_writes_is_called_near_certain_damage():
    """Het belangrijkste net van deze bundel.

    Als de scan een label aanwijst dat het dashboard zelf als kleur wegschrijft,
    stuurt hij venek naar een product waar niets mis is. In de groep "bijna
    zeker fout" mag dat NOOIT gebeuren; daar moet hij op kunnen vertrouwen.
    """
    # Met de ECHTE namenpool erbij, want dat is wat de job ook doet: 1.425
    # namen waarvan er vijf ook een kleur zijn.
    pool = {server._deaccent(n) for n in server._name_pool_names()}
    assert len(pool) > 1000, f'namenpool niet gelezen ({len(pool)} namen)'
    fout = [(lab, server._cutline_suspect(lab, pool)) for lab in _dashboard_labels()
            if server._cutline_suspect(lab, pool) in server._CUTLINE_NEAR_CERTAIN]
    assert not fout, (
        f"de scan noemt deze eigen labels bijna zeker fout: {fout}")


# Hoeveel labels van het dashboard zijn vandaag niet in _COLOR_WORDS te vinden.
# Dit getal mag alleen OMLAAG. Gaat het omhoog, dan is er een vertaling
# toegevoegd zonder het kleurwoord erbij, en dat gat doet twee dingen tegelijk:
# de scan stelt een vraag over een goed label, en _strip_color_kws laat datzelfde
# kleurwoord in de GEDEELDE productcopy staan -- waar het fout is op elke andere
# kleurvariant. Dat laatste is de hardste regel van dit project.
LABELS_NOG_ONBEKEND = 81


def test_the_gap_between_the_two_colour_vocabularies_does_not_grow():
    labels = _hele_labels()
    onbekend = [lab for lab in labels
                if server._cutline_suspect(lab) == 'no_colour']
    assert len(onbekend) <= LABELS_NOG_ONBEKEND, (
        f"{len(onbekend)} van de {len(labels)} labels uit colors.ts staan niet in "
        f"_COLOR_WORDS (was {LABELS_NOG_ONBEKEND}). Nieuw erbij: "
        f"{sorted(onbekend)}. Zet het kleurwoord erbij in _COLOR_WORDS, of "
        f"verlaag dit getal als je er juist een hebt opgelost.")
    if len(onbekend) < LABELS_NOG_ONBEKEND:
        raise AssertionError(
            f"mooi: nog maar {len(onbekend)} onbekende labels (was "
            f"{LABELS_NOG_ONBEKEND}). Zet LABELS_NOG_ONBEKEND op "
            f"{len(onbekend)} zodat het niet terug kan kruipen.")


def test_every_hand_reviewed_cutline_still_reads_as_a_colour():
    """Het zelfonderhoudende net.

    De cutline-waarden in `_FLAGGED_FIXES` zijn op 27 juni 2026 met de hand
    tegen de PRODUCTFOTO'S gecontroleerd, dus ze zijn per definitie goed. Valt
    hier ooit één van, dan kent `_COLOR_WORDS` het woord niet -- precies zo zijn
    "Lilas" (FR), "Vaaleansininen" en "Laivastonsininen" (FI) gevonden. Dat gat
    heeft twee gevolgen tegelijk: de leesronde wijst een goed staaltje aan, en
    `_strip_color_kws` laat datzelfde kleurwoord in de gedeelde productcopy
    staan -- waar het fout is op elke andere kleurvariant.
    """
    waarden = sorted({v for (_st, _pid, act, v) in server._FLAGGED_FIXES
                      if act == 'cutline' and v})
    assert waarden, 'geen cutline-waarden in _FLAGGED_FIXES -- is de lijst leeg?'
    gevallen = [(v, server._cutline_suspect(v)) for v in waarden
                if server._cutline_suspect(v)]
    assert not gevallen, (
        f"deze met de hand goedgekeurde swatch-labels worden niet als kleur "
        f"herkend: {gevallen}")


# ── De leesronde zelf ───────────────────────────────────────────────────────

class _Resp:
    def __init__(self, payload, status=200, text=''):
        self.status_code = status
        self._payload = payload
        self.text = text
        self.headers = {}

    def json(self):
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


class _GeenNetwerk:
    """Elke aanraking van de requests-module is hier een testfout.

    Geleerd op 8 december: een routetest die alleen `_shopify_call` stubde deed
    alsnog een ECHTE POST naar fr.myshopify.com, omdat die route zijn payload
    zelf bouwde en `req.post` direct aanriep.
    """

    def __getattr__(self, naam):
        raise AssertionError(
            f'de leesronde mag het netwerk niet raken (probeerde req.{naam})')


class _FakeShopify:
    """Stub voor `_shopify_call`: houdt elke aanroep bij, antwoordt uit geheugen."""

    def __init__(self, nodes, count=None, fail_page=None, pages=None):
        self.nodes = nodes
        self.count = count
        self.fail_page = fail_page
        self.pages = pages          # None = alles in één pagina
        self.calls = []
        self._page = 0

    def __call__(self, method, url, hdrs, **kw):
        self.calls.append((method.lower(), url))
        if 'products/count.json' in url:
            if self.count is None:
                raise RuntimeError('count niet beschikbaar')
            return _Resp({'count': self.count})
        if url.endswith('graphql.json'):
            self._page += 1
            if self.fail_page == self._page:
                return _Resp({}, status=502, text='bad gateway')
            groepen = self.pages if self.pages is not None else [self.nodes]
            idx = self._page - 1
            batch = groepen[idx] if idx < len(groepen) else []
            return _Resp({'data': {'products': {
                'pageInfo': {'hasNextPage': idx + 1 < len(groepen),
                             'endCursor': f'c{self._page}'},
                'edges': [{'node': n} for n in batch],
            }}})
        raise AssertionError(f'onverwachte aanroep: {method} {url}')

    def writes(self):
        """Elke aanroep die iets had kunnen WIJZIGEN."""
        return [(m, u) for (m, u) in self.calls
                if m in ('put', 'delete')
                or (m == 'post' and not u.endswith('graphql.json'))]


def _node(pid, handle, cutline, status='ACTIVE'):
    return {'id': f'gid://shopify/Product/{pid}', 'handle': handle,
            'status': status,
            'cutline': {'value': cutline} if cutline is not None else None}


def _run(monkeypatch, fake):
    monkeypatch.setattr(server, '_shopify_call', fake)
    monkeypatch.setattr(server, 'req', _GeenNetwerk())
    jid = server._job_new('cutline_scan', 'fr')
    server._job_cutline_scan(jid, 'fr', {'X-Shopify-Access-Token': 'test'})
    return server._JOBS[jid]


def test_the_scan_finds_both_damage_shapes_and_names_the_handle(monkeypatch):
    fake = _FakeShopify([
        _node(1, 'aline-navy-tote', 'Navy Tote'),        # 8 dec-vorm
        _node(2, 'aline-handtasche', 'Handtasche'),      # 22 juni-vorm
        _node(3, 'aline-noir', 'Noir'),                  # goed
        _node(4, 'robe-royal-blue', 'Royal Blue'),       # goed, twee woorden
        _node(5, 'top-nieuw', ''),                       # leeg = niet de scan
    ], count=5)
    job = _run(monkeypatch, fake)

    assert '2 swatch label(s) do not read as a colour' in job['summary']
    assert 'ALMOST CERTAINLY WRONG (2)' in job['summary']
    assert 'WORTH A LOOK' not in job['summary']
    assert 'aline-navy-tote' in job['summary']
    assert 'aline-handtasche' in job['summary']
    # de goede labels en het lege mogen niet in het rapport staan
    assert 'aline-noir' not in job['summary']
    assert 'robe-royal-blue' not in job['summary']
    assert 'top-nieuw' not in job['summary']


def test_the_scan_writes_nothing(monkeypatch):
    fake = _FakeShopify([
        _node(1, 'aline-navy-tote', 'Navy Tote'),
        _node(2, 'aline-handtasche', 'Handtasche'),
    ], count=2)
    job = _run(monkeypatch, fake)

    assert fake.writes() == [], (
        f"een leesronde mag niets wijzigen, maar deed: {fake.writes()}")
    # 'changed' betekent "heeft iets geschreven" en moet dus 0 blijven.
    assert job['changed'] == 0
    assert 'no changes made' in job['summary']


def test_a_clean_store_says_so_without_hedging(monkeypatch):
    fake = _FakeShopify([
        _node(1, 'aline-noir', 'Noir'),
        _node(2, 'robe-dusty-pink', 'Dusty Pink'),
        _node(3, 'kjole-petrol-blomstret', 'Petrol Blomstret'),
    ], count=3)
    job = _run(monkeypatch, fake)

    assert 'every swatch label on this store reads as a colour' in job['summary']
    assert 'INCOMPLETE' not in job['summary']
    assert job['skipped'] == 3


def test_an_archived_product_is_reported_but_counted_apart(monkeypatch):
    # Een gearchiveerd product staat niet in de winkel, dus het misleidt geen
    # klant -- maar het komt terug zodra iemand het weer activeert.
    fake = _FakeShopify([
        _node(1, 'aline-navy-tote', 'Navy Tote', status='ARCHIVED'),
        _node(2, 'aline-handtasche', 'Handtasche', status='ACTIVE'),
    ], count=2)
    job = _run(monkeypatch, fake)

    assert '1 of them sit on a product a customer can reach' in job['summary']
    assert '[archived]' in job['summary']


def test_a_find_is_reported_even_when_every_hit_is_archived(monkeypatch):
    """Gevonden door de mutatieronde: dit net ontbrak.

    Zet de melding achter "en er is er minstens een bereikbaar", en een winkel
    waar alle schade toevallig gearchiveerd is krijgt "every swatch label reads
    as a colour" -- een platte onwaarheid over producten die terugkomen zodra
    iemand ze activeert. De opruiming van juni 2026 heeft juist veel van deze
    producten gearchiveerd, dus dit is geen bedacht geval.
    """
    fake = _FakeShopify([
        _node(1, 'aline-navy-tote', 'Navy Tote', status='ARCHIVED'),
        _node(2, 'aline-handtasche', 'Handtasche', status='ARCHIVED'),
    ], count=2)
    job = _run(monkeypatch, fake)

    assert '2 swatch label(s) do not read as a colour' in job['summary']
    assert '0 of them sit on a product a customer can reach' in job['summary']
    assert 'every swatch label' not in job['summary']
    assert 'aline-navy-tote' in job['summary']


def test_the_scan_finds_a_product_wearing_its_own_name(monkeypatch):
    fake = _FakeShopify([_node(1, 'aline-1', 'Aline'),
                         _node(2, 'aline-noir', 'Noir')], count=2)
    monkeypatch.setattr(server, '_name_pool_names', lambda *a, **k: ['Aline', 'Sigrid'])
    job = _run(monkeypatch, fake)

    assert 'ALMOST CERTAINLY WRONG (1)' in job['summary']
    assert 'aline-1' in job['summary']
    assert 'NOTE' not in job['summary']


def test_an_unreadable_name_pool_is_reported_not_swallowed(monkeypatch):
    """Een overgeslagen controle is geen schone uitslag.

    _name_pool_names() geeft [] terug als names.ts onleesbaar is en print alleen
    een regel in de log. Dan is de productnaam-trap stil weg, en zou "niets
    bijna zeker fout" een halve meting zijn die als hele leest.
    """
    fake = _FakeShopify([_node(1, 'aline-1', 'Aline')], count=1)
    monkeypatch.setattr(server, '_name_pool_names', lambda *a, **k: [])
    job = _run(monkeypatch, fake)

    assert job['summary'].startswith('NOTE')
    assert 'names.ts' in job['summary']
    # en het label is gezakt naar de vragengroep, niet verdwenen
    assert 'WORTH A LOOK (1)' in job['summary']
    assert 'aline-1' in job['summary']


def test_a_short_read_is_never_presented_as_a_clean_store(monkeypatch):
    """Storing is geen oordeel.

    De winkel zegt 500 producten; er komen er 2 door. "Niets gevonden" over de
    overige 498 zou een leugen zijn, en precies de fout die de ROAS-terugkoppeling
    weken stil kon houden: een storing die als uitkomst werd gelezen.
    """
    fake = _FakeShopify([
        _node(1, 'aline-noir', 'Noir'),
        _node(2, 'robe-dusty-pink', 'Dusty Pink'),
    ], count=500)
    job = _run(monkeypatch, fake)

    assert job['summary'].startswith('INCOMPLETE')
    assert 'only 2 of 500' in job['summary']


def test_a_store_that_will_not_say_how_many_products_it_has_still_scans(monkeypatch):
    # _store_product_count geeft None als de telling faalt. Dan is er geen
    # tweede controle mogelijk, maar de scan zelf moet wel doorgaan -- en mag
    # niet onterecht INCOMPLETE roepen.
    fake = _FakeShopify([_node(1, 'aline-navy-tote', 'Navy Tote')], count=None)
    job = _run(monkeypatch, fake)

    assert 'INCOMPLETE' not in job['summary']
    assert 'aline-navy-tote' in job['summary']


def test_the_scan_says_how_many_it_left_out_of_a_long_list(monkeypatch):
    nodes = [_node(i, f'aline-navy-tote-{i}', 'Navy Tote') for i in range(40)]
    fake = _FakeShopify(nodes, count=40)
    job = _run(monkeypatch, fake)

    assert '40 swatch label(s) do not read as a colour' in job['summary']
    # Geen stille afkapping: het rapport zegt zelf wat er niet in staat.
    assert '+25 more of these not listed' in job['summary']


# ── De paginator mag een storing niet als einde lezen ───────────────────────

def _paginate(monkeypatch, fake):
    monkeypatch.setattr(server, '_shopify_call', fake)
    return list(server._paginate_gql_products('fr', 'id handle', {}))


def test_a_failed_page_raises_instead_of_ending_the_walk(monkeypatch):
    """Dit is de bron onder "0 gevonden" terwijl er niet gekeken is.

    De lus stopte stil bij een pagina zonder `data`: `hasNextPage` las falsy,
    de generator eindigde halverwege de catalogus en de aanroeper rapporteerde
    een schone uitslag over de helft ervan.
    """
    fake = _FakeShopify([], pages=[[_node(1, 'a', 'Noir')], [_node(2, 'b', 'Rouge')]],
                        fail_page=2)
    with pytest.raises(RuntimeError) as exc:
        _paginate(monkeypatch, fake)
    assert '502' in str(exc.value)


def test_a_graphql_answer_without_data_raises(monkeypatch):
    # Shopify antwoordt een afgeknepen GraphQL-query met HTTP 200 + 'errors'
    # en zonder 'data' -- de gevaarlijkste vorm, want de status is 200.
    def fake(method, url, hdrs, **kw):
        return _Resp({'errors': [{'message': 'Throttled'}]})
    with pytest.raises(RuntimeError) as exc:
        _paginate(monkeypatch, fake)
    assert 'no data' in str(exc.value).lower()
    assert 'Throttled' in str(exc.value)


def test_a_body_that_is_not_json_raises(monkeypatch):
    def fake(method, url, hdrs, **kw):
        return _Resp(ValueError('Expecting value'), text='<html>502</html>')
    with pytest.raises(RuntimeError) as exc:
        _paginate(monkeypatch, fake)
    assert 'not JSON' in str(exc.value)


def test_a_whole_catalogue_still_pages_through(monkeypatch):
    # De gelukkige weg mag niet veranderd zijn: twee pagina's, alles erdoor.
    fake = _FakeShopify([], pages=[[_node(1, 'a', 'Noir')], [_node(2, 'b', 'Rouge')]])
    nodes = _paginate(monkeypatch, fake)
    assert [n['handle'] for n in nodes] == ['a', 'b']


# ── Bereikbaarheid: de poort en de knop ─────────────────────────────────────

def test_the_scan_is_registered_as_a_job_type():
    assert server._JOB_TYPES.get('cutline_scan') is server._job_cutline_scan


def test_the_job_route_stays_behind_the_droplet_gate(monkeypatch):
    # Zonder geheim en zonder DEV_LOCAL is de poort fail-closed (503), nooit open.
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    client = server.app.test_client()
    r = client.post('/api/catalog_job/start',
                    json={'store': 'fr', 'job_type': 'cutline_scan'})
    assert r.status_code == 503


def test_a_valid_session_token_gets_through_the_gate(monkeypatch):
    """Een poort die ALLES weigert is geen poort, die is stuk.

    Met een geldig token hoort de route aan de winkel-controle toe te komen. In
    de testomgeving is geen winkel ingesteld, dus het antwoord is dan die
    melding -- en niet die van de poort. De twee zijn allebei een 401, dus de
    TEKST is het bewijs; op de statuscode alleen zou deze test niets zeggen.
    """
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', 'test-secret-for-the-scan')
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    monkeypatch.setattr(server, 'req', _GeenNetwerk())
    vooraf = set(server._JOBS)

    client = server.app.test_client()
    r = client.post('/api/catalog_job/start',
                    json={'store': 'fr', 'job_type': 'cutline_scan'},
                    headers={'X-Droplet-Token': server._mint_droplet_token()})

    assert r.status_code == 401
    melding = (r.get_json() or {}).get('error', '')
    assert 'Not authenticated for FR store' in melding, melding
    assert 'session token' not in melding, 'de poort weigerde een geldig token'
    # En er is niets gestart: zonder winkel hoort er geen job te bestaan, dus
    # ook geen achtergrondthread die het echte Shopify zou bellen.
    assert set(server._JOBS) == vooraf


def test_an_expired_or_forged_token_is_refused(monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', 'test-secret-for-the-scan')
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    client = server.app.test_client()
    r = client.post('/api/catalog_job/start',
                    json={'store': 'fr', 'job_type': 'cutline_scan'},
                    headers={'X-Droplet-Token': 'niet.een.token'})
    assert r.status_code == 401
    assert 'session token' in (r.get_json() or {}).get('error', '')


def test_the_dashboard_can_actually_start_it():
    """Een job die de UI niet kent, kan venek niet starten.

    De knop en het jobtype staan in de frontend; raakt die uit de pas met de
    backend, dan bestaat de leesronde alleen op papier.
    """
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    api = open(os.path.join(root, 'frontend', 'lib', 'api.ts'),
               encoding='utf-8').read()
    modal = open(os.path.join(root, 'frontend', 'components',
                              'CatalogMaintenanceModal.tsx'), encoding='utf-8').read()
    assert '"cutline_scan"' in api, 'cutline_scan mist in CatalogJobType'
    assert 'type: "cutline_scan"' in modal, 'geen knop voor cutline_scan in de modal'
