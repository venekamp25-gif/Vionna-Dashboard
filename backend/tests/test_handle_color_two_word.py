"""A modifier that is also a colour must not drag a product-type noun along.

`_derive_color_from_handle` built its two-word candidate ("royal blue") and
then validated the JOINED string with `_is_color_kw`. That check says yes as
soon as ANY word in the string is a colour word, so a modifier that doubles as
a colour -- "rose", "navy" -- vouched for whatever followed it:

    aline-navy-tote      -> "Navy Tote"
    aline-rose-clutch    -> "Rose Clutch"
    sac-rose-cuir        -> "Rose Cuir"      ("cuir" is leather)

tote / clutch / shopper are the words real competitor handbag pages use, and
none of them is in the 136-word `_HANDLE_NOISE_WORDS`. `_job_cutline` writes
this value straight onto `theme.cutline` on the live store, so the operator got
an invented swatch label -- the same failure as the Aline "Handtasche" mess
(2026-06-22), where one wrong derived colour collapsed 7 colourways onto one
handle, Shopify auto-suffixed -1..-4, the set read as duplicate products and 7
real colourways were nearly archived.

The fix checks the word that actually has to be a colour: the LAST one.
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from server import _derive_color_from_handle, _is_color_kw  # noqa: E402


# Handles whose last token is NOT a colour, preceded by a modifier that IS one.
# THE SAME LIST lives in frontend/tests/handleColorTwoWord.test.ts, because
# _derive_color_from_handle mirrors extractColors' handle fallback: change one,
# change both.
INVENTED = [
    "aline-navy-tote",        # EN -- the common case on competitor bag pages
    "aline-rose-clutch",
    "aline-navy-shopper",
    "aline-rose-beutel",      # DE
    "aline-rose-kalbsleder",  # DE -- calfskin
    "sac-rose-cuir",          # FR -- leather
    "borsa-navy-pelle",       # IT -- leather
    "robe-navy-tunique",      # FR
]

# Every word in _HANDLE_COLOR_MODIFIER, each with a real colour behind it.
# Also the same list on both sides.
TWO_WORD = [
    ("aline-light-grey", "Light Grey"),
    ("aline-dark-grey", "Dark Grey"),
    ("aline-deep-blue", "Deep Blue"),
    ("aline-bright-red", "Bright Red"),
    ("aline-hot-pink", "Hot Pink"),
    ("aline-baby-blue", "Baby Blue"),
    ("aline-dusty-pink", "Dusty Pink"),
    ("aline-royal-blue", "Royal Blue"),
    ("aline-navy-blue", "Navy Blue"),
    ("aline-forest-green", "Forest Green"),
    ("aline-burnt-orange", "Burnt Orange"),
    ("aline-rose-gold", "Rose Gold"),
    ("aline-ice-blue", "Ice Blue"),
    ("aline-pastel-pink", "Pastel Pink"),
    ("aline-neon-green", "Neon Green"),
    ("aline-soft-beige", "Soft Beige"),
    ("aline-warm-white", "Warm White"),
    ("aline-cool-grey", "Cool Grey"),
    ("aline-pale-pink", "Pale Pink"),
]


@pytest.mark.parametrize("handle", INVENTED)
def test_a_colour_modifier_does_not_vouch_for_the_word_behind_it(handle):
    # Refusing is the right answer, not a loss: the publish guard then asks the
    # operator for the colour instead of inventing one -- same rule as the
    # fabric- and length-claim guards.
    assert _derive_color_from_handle(handle) is None


@pytest.mark.parametrize("handle,expected", TWO_WORD)
def test_every_real_two_word_colour_still_derives(handle, expected):
    assert _derive_color_from_handle(handle) == expected


def test_the_joined_candidate_check_alone_would_not_have_caught_it():
    """Why the fix looks at the LAST word rather than the joined candidate.

    If `_is_color_kw` is ever tightened so that "Navy Tote" no longer passes,
    this test goes red on a GOOD change -- read the module docstring, confirm
    the derivation still refuses the INVENTED handles above, and drop this test.
    """
    assert _is_color_kw("Navy Tote")       # 'navy' alone is enough for a yes
    assert not _is_color_kw("Tote")        # the word that must be a colour isn't
    assert _is_color_kw("Blue")            # ...and for a real pair it is


def test_a_single_colour_is_untouched_by_the_two_word_path():
    # No modifier in front: nothing to join, nothing to invent.
    assert _derive_color_from_handle("aline-noir") == "Noir"
    assert _derive_color_from_handle("aline-tote") is None
