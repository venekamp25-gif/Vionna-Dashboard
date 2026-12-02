# -*- coding: utf-8 -*-
"""Missing tests, part 3: the log."""
import json

import server
from test_light_publish_stores import shop  # noqa: F401


def test_a_broken_line_in_the_log_is_skipped(shop):
    shop.run(stores=['nl'])
    with open(shop.log, 'a', encoding='utf-8') as f:
        f.write('{"store": "nl", "product_na\n\n[]\n"x"\n')
    assert shop.run(stores=['de'], product_name='AMBIENTIFY Mira')['success'] is True
    server._LIGHT_RECENT.clear()
    assert shop.run(stores=['nl'])['results']['nl']['reused'] is True       # the good line still counts
