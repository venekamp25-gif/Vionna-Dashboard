"""Regression test for the accessory size-guard (user rule 2026-07-16).

Accessories (cat:accessory) must never inherit the clothing size default
XS/S/M/L/XL — that put "Taille: XS–XL" on sunglasses (Daphne) and handbags
(Aline). `_guard_accessory_sizes` collapses pure clothing alpha-sizes on
accessories to a single localized One Size, and leaves everything else alone.
"""
import pytest

import server


def test_accessory_clothing_sizes_collapse_to_localized_one_size():
    assert server._guard_accessory_sizes('dk', 'accessory', ['XS', 'S', 'M', 'L', 'XL']) == (['One Size'], True)
    assert server._guard_accessory_sizes('fr', 'accessory', ['XS', 'S', 'M', 'L', 'XL']) == (['Taille unique'], True)
    assert server._guard_accessory_sizes('fi', 'accessory', ['XS', 'S', 'M', 'L', 'XL']) == (['Yksi koko'], True)


@pytest.mark.parametrize("sizes", [
    # What _listing_norm_size actually HANDS the guard: it maps XXL -> '2XL'
    # and XXXL -> '3XL', so '2XL' is the spelling that really arrives from a
    # competitor selling XS-XXL. The test above only ever feeds XS-XL, which
    # is 7 of the 29 entries in _CLOTHING_ALPHA_SIZES -- drop the other 22 and
    # a handbag publishes as "Taille: XS, S, M, L, XL, 2XL".
    ['XS', 'S', 'M', 'L', 'XL', '2XL'],
    ['S', 'M', 'L', 'XL', '2XL', '3XL'],
    ['XXS', 'XS', 'S', 'M', 'L', 'XL'],
    # Combined letter sizes are the typical bag/scarf sizing.
    ['S/M', 'M/L'],
    ['XS/S', 'L/XL'],
    # A single clothing size is still a clothing size.
    ['M'],
])
def test_accessory_extended_combined_and_single_sizes_collapse(sizes):
    assert server._guard_accessory_sizes('fr', 'accessory', sizes) == (['Taille unique'], True)


def test_accessory_small_medium_also_collapses():
    # Jill-style bag sizing (Small/Medium) is still clothing-alpha → One Size.
    assert server._guard_accessory_sizes('dk', 'accessory', ['Medium', 'Small']) == (['One Size'], True)


def test_accessory_case_and_whitespace_insensitive():
    assert server._guard_accessory_sizes('fr', 'accessory', [' xs ', 's', 'M ']) == (['Taille unique'], True)


def test_accessory_with_real_numeric_sizes_is_preserved():
    # A belt genuinely sized in cm is NOT clothing-alpha → left untouched.
    sizes = ['80', '90', '100']
    assert server._guard_accessory_sizes('fr', 'accessory', sizes) == (sizes, False)


def test_accessory_already_one_size_is_untouched():
    assert server._guard_accessory_sizes('dk', 'accessory', ['One Size']) == (['One Size'], False)
    assert server._guard_accessory_sizes('fr', 'accessory', ['Taille unique']) == (['Taille unique'], False)


def test_clothing_categories_keep_their_sizes():
    for cat in ('dress', 'top', 'knitwear', 'pants', 'skirt', 'outerwear', 'swim'):
        sizes = ['XS', 'S', 'M', 'L', 'XL']
        assert server._guard_accessory_sizes('dk', cat, sizes) == (sizes, False)


def test_shoes_are_not_collapsed():
    # Shoes need real numeric sizing, not One Size — deliberately excluded.
    sizes = ['XS', 'S', 'M', 'L', 'XL']
    assert server._guard_accessory_sizes('fr', 'shoes', sizes) == (sizes, False)


def test_empty_or_none_sizes_safe():
    assert server._guard_accessory_sizes('dk', 'accessory', []) == ([], False)
    assert server._guard_accessory_sizes('dk', 'accessory', None) == (None, False)
