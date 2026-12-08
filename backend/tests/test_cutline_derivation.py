"""_derive_color_from_handle must never invent a colour.

The Aline handbags (FR, 2026-06-22) all published with cutline "Handtasche":
the derivation took the last handle token on faith, and _HANDLE_NOISE_WORDS
only listed ENGLISH product-type nouns while the source store was German. That
one wrong value both mislabelled every swatch and collapsed all 7 colourways
onto the handle "aline", so Shopify auto-suffixed -1..-4 and the set looked
like duplicate products -- which nearly got 7 real colourways archived.
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from server import _derive_color_from_handle  # noqa: E402


@pytest.mark.parametrize("handle", [
    # The exact handles that caused the mess, in the store's own languages.
    "aline-handtasche",
    "daphne-sonnenbrille",
    "henriette-abend",
    "flora-sommer",
    "lara-akzenten",
    "margaux-bandana",
    "lucie-chaussures",
    "emma-kjole",
    "sofia-mekko",
])
def test_product_type_noun_is_never_a_colour(handle):
    assert _derive_color_from_handle(handle) is None


@pytest.mark.parametrize("handle", [
    "aline",                   # bare product name -- no colour to be had
    "margaux-margaux",         # the product name repeated
    "aline-copy",              # Shopify duplicate leftover
    "aline-copy-1",
])
def test_non_colour_leftovers_are_rejected(handle):
    assert _derive_color_from_handle(handle) is None


def test_size_token_is_not_a_colour():
    # "margaux-53cm" resolved to cutline "53cm" on the live FR store.
    assert _derive_color_from_handle("margaux-53cm") is None


@pytest.mark.parametrize("handle,expected", [
    ("aline-noir", "Noir"),
    ("aline-bordeaux", "Bordeaux"),
    ("robe-blanche", "Blanche"),
    ("emma-musta", "Musta"),           # Danish/Finnish black
    ("kjole-hvid", "Hvid"),
    ("jurk-zwart", "Zwart"),
    ("aline-sarcelle", "Sarcelle"),    # real swatch already live on FR
    ("scarf-leopard", "Leopard"),
    ("top-royal-blue", "Royal Blue"),  # two-word colours still work
    ("dress-dusty-pink", "Dusty Pink"),
])
def test_real_colours_still_derive(handle, expected):
    assert _derive_color_from_handle(handle) == expected


@pytest.mark.parametrize("handle,expected", [
    ("aline-noir-handtasche", "Noir"),   # German type noun trails the colour
    ("robe-noire-sac", "Noire"),         # French type nouns on both sides
])
def test_type_noun_does_not_shadow_a_real_colour(handle, expected):
    # The colour is present, a type noun just trails it. Stripping the noun
    # should recover the colour rather than give up on the product.
    assert _derive_color_from_handle(handle) == expected


@pytest.mark.parametrize("handle,expected", [
    ("robe-noir-38", "Noir"),            # a bare number must not take the slot
    ("aline-noir-m", "Noir"),            # nor a single character
    ("top-royal-blue-2", "Royal Blue"),  # same, with a two-word colour
])
def test_a_trailing_size_token_does_not_push_the_colour_out(handle, expected):
    """Closes two holes a mutation run found on 2026-12-08.

    Deleting `not t.isdigit()` from the token filter, or loosening
    `len(t) > 1`, left all 35 tests above green -- yet either change makes a
    real colour stop deriving: the size token lands in the last slot, isn't a
    colour word, and the function gives up. That is still the SAFE direction
    (it never invents a colour), but it loses a colour the handle really
    carries, and the publish guard then asks the operator for something the
    handle already said. So both filters get their own net.
    """
    assert _derive_color_from_handle(handle) == expected


@pytest.mark.parametrize("handle,expected", [
    # One noun per source language. The Aline bug WAS this list being
    # English-only while the source store was German, so a language quietly
    # dropping out of _HANDLE_NOISE_WORDS is the exact failure to guard. The
    # tests above pin only "handtasche" and "sac" of its 136 words.
    ("aline-sonnenbrille", None),   # DE
    ("aline-chemisier", None),      # FR
    ("aline-solbriller", None),     # DK
    ("aline-zonnebril", None),      # NL
    ("aline-aurinkolasit", None),   # FI
    ("aline-trousers", None),       # EN
    ("aline-bandana", None),
    ("aline-stoevler", None),
])
def test_a_type_noun_in_any_source_language_is_never_a_colour(handle, expected):
    assert _derive_color_from_handle(handle) == expected


@pytest.mark.parametrize("handle", [
    "aline-noir-sonnenbrille",
    "aline-noir-chemisier",
    "aline-noir-solbriller",
    "aline-noir-zonnebril",
    "aline-noir-aurinkolasit",
    "aline-noir-trousers",
    "aline-noir-bandana",
    "aline-noir-stoevler",
])
def test_a_type_noun_in_any_source_language_does_not_shadow_the_colour(handle):
    # Same eight nouns, now trailing a real colour: stripping the noun has to
    # recover "Noir" rather than give up on the product.
    assert _derive_color_from_handle(handle) == "Noir"


@pytest.mark.parametrize("handle,expected", [
    # All 19 words in _HANDLE_COLOR_MODIFIER. Only 'royal' and 'dusty' were
    # pinned, and losing one is not a harmless miss: "light-grey" and
    # "dark-grey" would BOTH derive "Grey", so two colourways collapse onto one
    # handle -- Shopify then auto-suffixes -1/-2 and the set reads as duplicate
    # products. That is the Aline failure, by a different route.
    ("top-light-grey", "Light Grey"),
    ("top-dark-grey", "Dark Grey"),
    ("top-deep-blue", "Deep Blue"),
    ("top-bright-red", "Bright Red"),
    ("top-hot-pink", "Hot Pink"),
    ("top-baby-blue", "Baby Blue"),
    ("top-dusty-pink", "Dusty Pink"),
    ("top-royal-blue", "Royal Blue"),
    ("top-navy-blue", "Navy Blue"),
    ("top-forest-green", "Forest Green"),
    ("top-burnt-orange", "Burnt Orange"),
    ("top-rose-gold", "Rose Gold"),
    ("top-ice-blue", "Ice Blue"),
    ("top-pastel-pink", "Pastel Pink"),
    ("top-neon-green", "Neon Green"),
    ("top-soft-beige", "Soft Beige"),
    ("top-warm-white", "Warm White"),
    ("top-cool-grey", "Cool Grey"),
    ("top-pale-pink", "Pale Pink"),
])
def test_every_colour_modifier_keeps_its_two_word_colour(handle, expected):
    assert _derive_color_from_handle(handle) == expected


def test_empty_and_junk():
    assert _derive_color_from_handle("") is None
    assert _derive_color_from_handle(None) is None
    assert _derive_color_from_handle("-") is None
