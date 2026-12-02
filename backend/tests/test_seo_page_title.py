# -*- coding: utf-8 -*-
"""The colour in a Google title is only shortened when there is really no room.

Catalogue check of 2026-09-30: a fixed 20 characters were kept free for the type
phrase, also when that phrase was much shorter. So colours were cut for nothing and
two sister products got the same title.
"""
import pytest

import server

T = server._seo_page_title


@pytest.mark.parametrize('name, colour, phrase, title', [
    ('Romy', 'valkoinen/vaaleanpunainen', 'Pellavahousut', 'Pellavahousut - Romy valkoinen/vaaleanpunainen'),
    ('Romy', 'valkoinen/musta', 'Pellavahousut', 'Pellavahousut - Romy valkoinen/musta'),
    ('Brigitte', 'Pink/Rød Blomstret', 'Maxikjole', 'Maxikjole - Brigitte Pink/Rød Blomstret'),
    ('Erika', 'Pölyinen Vaaleanpunainen', 'Juhlamekko', 'Juhlamekko - Erika Pölyinen Vaaleanpunainen'),
])
def test_a_short_phrase_leaves_the_colour_whole(name, colour, phrase, title):
    assert len(title) <= server.SEO_TITLE_LIMIT
    assert T(name, colour, phrase) == title


def test_sister_products_never_share_a_title_when_both_fit():
    colours = ['valkoinen/musta', 'valkoinen/vaaleanpunainen', 'valkoinen/sininen']
    assert len({T('Romy', c, 'Pellavahousut') for c in colours}) == len(colours)


@pytest.mark.parametrize('phrase', [
    'Klassinen juhlamekko naisille', 'Elegant midi-kjole med lange ærmer', 'Robe longue cache-cœur fluide',
])
def test_a_long_phrase_gives_way_before_the_colour(phrase):
    t = T('Agathe', 'Vaaleanpunainen', phrase)
    assert t.endswith(' - Agathe Vaaleanpunainen') and len(t) <= server.SEO_TITLE_LIMIT


def test_a_long_phrase_still_keeps_its_search_word():
    # unchanged: here the phrase needs its 20 characters, so the colour gives a word
    t = T('Agathe', 'Sininen Kukkakuvioinen', 'Klassinen juhlamekko naisille')
    assert t.startswith('Klassinen juhlamekko') and t.endswith(' - Agathe Sininen')


@pytest.mark.parametrize('name, colour, phrase', [
    ('Adelheid', 'Laivastonsininen Kukkakuvioinen/Vaaleanpunainen', 'Mekko'),
    ('Maximilienne', 'Tummanvihreä', 'Naisten pitkähihainen paitapusero'),
    ('Ida', '', 'Mekko'), ('', 'Rød', 'Kjole'), ('Ida', 'Rød', ''),
])
def test_never_longer_than_the_limit(name, colour, phrase):
    assert len(T(name, colour, phrase)) <= server.SEO_TITLE_LIMIT
