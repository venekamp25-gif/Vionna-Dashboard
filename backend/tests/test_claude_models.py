# -*- coding: utf-8 -*-
"""No call may name a Claude model that has been switched off.

venek, 2026-12-02: "import portaal TLS kan geen teksten genereren omdat het
model van claude geretired is". claude-sonnet-4-5 went dark on 2026-11-30 and
took ten call sites with it — every product text, for every store.
"""
import glob
import os
import re

import server

HERE = os.path.dirname(os.path.abspath(server.__file__))

# Retired (the API answers 404 not_found_error). Source, with dates:
# https://platform.claude.com/docs/en/about-claude/model-deprecations
RETIRED = (
    'claude-sonnet-4-5',      # 2026-11-30
    'claude-sonnet-4-0', 'claude-sonnet-4-2025', 'claude-opus-4-0', 'claude-opus-4-2025',
    'claude-opus-4-1', 'claude-3-', 'claude-2', 'claude-instant',
)

# A model id as the code writes it: a quoted string starting with claude-.
MODEL_ID = re.compile(r"""['"](claude-[a-z0-9.\-]+)['"]""")


def _ids():
    for path in sorted(glob.glob(os.path.join(HERE, '*.py'))):
        with open(path, encoding='utf-8') as fh:
            for lineno, line in enumerate(fh, 1):
                for mid in MODEL_ID.findall(line):
                    yield os.path.basename(path), lineno, mid


def test_the_scan_sees_the_call_sites():
    # Guards the test itself: a renamed file or a changed quote style must not
    # turn this into a test that checks nothing.
    assert len(list(_ids())) >= 25


def test_no_retired_model_is_called():
    bad = [f'{f}:{n} {mid}' for f, n, mid in _ids() if mid.startswith(RETIRED)]
    assert not bad, 'retired Claude models still in use: ' + ', '.join(bad)


def test_after_quotation_fallback_is_another_generation():
    # The v1.328 fallback was the model that retired; a plain swap would have
    # made it equal to the primary, which is no fallback at all.
    assert server._AQ_MODEL != server._AQ_MODEL_FALLBACK


def test_after_quotation_falls_back_when_the_model_is_gone(monkeypatch):
    sent = []

    class R:
        def __init__(self, code, body):
            self.status_code, self._b, self.text = code, body, str(body)

        def json(self):
            return self._b

    def post(url, json=None, **kw):
        sent.append(dict(json))
        if json['model'] == server._AQ_MODEL:
            return R(404, {'type': 'error', 'error': {'type': 'not_found_error',
                                                      'message': f"model: {json['model']}"}})
        return R(200, {'content': [{'type': 'text', 'text': 'ok'}]})

    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    monkeypatch.setattr(server.req, 'post', post)
    assert server._aq_claude('hi') == 'ok'
    assert [b['model'] for b in sent] == [server._AQ_MODEL, server._AQ_MODEL_FALLBACK]
    # This model thinks by default, and thinking counts towards max_tokens.
    assert sent[1]['thinking'] == {'type': 'between_tools'}
    assert 'thinking' not in sent[0]
