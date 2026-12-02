# -*- coding: utf-8 -*-
"""A Claude model that is switched off may never stop the portal again.

venek, 2026-12-02: "import portaal TLS kan geen teksten genereren omdat het
model van claude geretired is". claude-sonnet-4-5 went dark on 2026-11-30 and
took ten call sites with it — every product text, for every store — and nobody
was told for two days.
"""
import datetime
import glob
import json
import os
import re
import types

import pytest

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


# ── the code itself ────────────────────────────────────────────────────────
def test_the_scan_sees_the_call_sites():
    # Guards the test itself: a renamed file or a changed quote style must not
    # turn this into a test that checks nothing.
    assert len(list(_ids())) >= 25


def test_no_retired_model_is_called():
    bad = [f'{f}:{n} {mid}' for f, n, mid in _ids() if mid.startswith(RETIRED)]
    assert not bad, 'retired Claude models still in use: ' + ', '.join(bad)


def test_every_model_in_use_has_a_stand_in():
    known = set(server._LLM_CHAINS) | {m for c in server._LLM_CHAINS.values() for m in c}
    lost = sorted({mid for _f, _n, mid in _ids() if server._llm_base(mid) not in known})
    assert not lost, f'no stand-in chain for {lost}: add it to _LLM_CHAINS'


def test_chains_are_usable():
    for model, chain in server._LLM_CHAINS.items():
        assert len(chain) >= 2, model
        assert model not in chain
        assert len(set(chain)) == len(chain)
        # The pinned SDK crashes on a thinking block: every stand-in that thinks
        # by default needs its own off-switch (the 4.x models do not think).
        for m in chain:
            assert m in server._LLM_THINKING_OFF or re.match(r'claude-\w+-4-', m), m
        # A forced tool call (the blog writer) must keep a stand-in too.
        assert [m for m in chain if m not in server._LLM_NO_FORCED_TOOL]


def test_no_call_goes_around_the_door():
    # `anthropic.Anthropic(` may appear once in server.py: inside the door.
    with open(os.path.join(HERE, 'server.py'), encoding='utf-8') as fh:
        assert fh.read().count('anthropic.Anthropic(') == 1
    import shipping_check
    assert shipping_check.CLIENT_FACTORY is server._claude_client
    with open(os.path.join(HERE, 'shipping_check.py'), encoding='utf-8') as fh:
        assert fh.read().count('anthropic.Anthropic(') == 1


# ── a model that is gone ───────────────────────────────────────────────────
class _Err(Exception):
    def __init__(self, status, text='boom'):
        super().__init__(text)
        self.status_code = status


class APITimeoutError(Exception):
    pass


@pytest.fixture
def claude(monkeypatch):
    """Fake API: `alive` maps a model to an answer or an exception; a model that
    is not in it is gone (404). Records every request."""
    import anthropic
    state = types.SimpleNamespace(alive={}, sent=[], slack=[])

    class _Client:
        def __init__(self, **kw):
            self.messages = self

        def create(self, **kw):
            state.sent.append(kw)
            hit = state.alive.get(kw['model'])
            if hit is None:
                raise _Err(404, f"model: {kw['model']} was not found. It was retired")
            if isinstance(hit, Exception):
                raise hit
            return types.SimpleNamespace(model=kw['model'], stop_reason='end_turn',
                                         content=[types.SimpleNamespace(type='text', text=hit)])

    monkeypatch.setattr(anthropic, 'Anthropic', _Client)
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    monkeypatch.setattr(server, '_blog_slack', lambda text, blocks=None: state.slack.append(text))
    return state


MSG = [{'role': 'user', 'content': 'hi'}]


def test_the_wanted_model_is_called_unchanged(claude):
    claude.alive['claude-sonnet-4-6'] = 'ok'
    server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=100, messages=MSG)
    assert claude.sent == [{'model': 'claude-sonnet-4-6', 'max_tokens': 100, 'messages': MSG}]
    assert not claude.slack


def test_a_gone_model_is_replaced_and_reported_once(claude):
    claude.alive['claude-sonnet-5'] = 'written'
    for _ in range(3):
        msg = server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=1200, messages=MSG)
        assert msg.content[0].text == 'written'
    # The dead model is asked once; after that the stand-in answers straight away.
    assert [k['model'] for k in claude.sent] == ['claude-sonnet-4-6'] + ['claude-sonnet-5'] * 3
    assert claude.sent[1]['extra_body'] == {'thinking': {'type': 'disabled'}}
    assert claude.sent[1]['max_tokens'] == 1680
    assert len(claude.slack) == 1
    assert 'claude-sonnet-4-6' in claude.slack[0] and 'claude-sonnet-5' in claude.slack[0]


def test_the_dated_id_uses_the_same_chain(claude):
    claude.alive['claude-haiku-5-5'] = 'read'
    msg = server._claude_client().messages.create(model='claude-haiku-4-5-20251001', max_tokens=60, messages=MSG)
    assert msg.model == 'claude-haiku-5-5'
    assert claude.sent[1]['extra_body'] == {'thinking': {'type': 'disabled'}}


def test_a_missing_model_is_asked_again_after_a_while(claude):
    claude.alive['claude-sonnet-5'] = 'stand-in'
    c = server._claude_client()
    c.messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    server._LLM_GONE['claude-sonnet-4-6'] -= server._LLM_GONE_RETRY_S + 1
    claude.alive['claude-sonnet-4-6'] = 'back'
    assert c.messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG).content[0].text == 'back'


def test_the_next_stand_in_answers_when_the_first_is_gone_too(claude):
    claude.alive['claude-sonnet-5-5'] = 'third'
    msg = server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    assert msg.content[0].text == 'third'
    assert claude.sent[-1]['extra_body'] == {'thinking': {'type': 'between_tools'}}


def test_a_stand_in_that_refuses_this_request_makes_room(claude):
    # e.g. 400 "not supported for this model", or the SDK tripping over a block.
    claude.alive['claude-sonnet-5'] = _Err(400, 'not supported')
    claude.alive['claude-sonnet-5-5'] = AttributeError('__discriminator__')
    claude.alive['claude-opus-5'] = 'last'
    msg = server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    assert msg.content[0].text == 'last'


@pytest.mark.parametrize('busy', [_Err(429), _Err(529), _Err(500), APITimeoutError('slow')])
def test_busy_is_never_read_as_gone(claude, busy):
    claude.alive['claude-sonnet-4-6'] = busy
    claude.alive['claude-sonnet-5'] = 'must not be used'
    with pytest.raises(type(busy)):
        server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    assert len(claude.sent) == 1 and not claude.slack and not server._LLM_GONE


def test_a_busy_stand_in_is_reported_as_busy(claude):
    claude.alive['claude-sonnet-5'] = _Err(529, 'overloaded')
    with pytest.raises(_Err) as e:
        server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    assert e.value.status_code == 529


def test_a_bad_request_to_the_wanted_model_stays_the_callers(claude):
    claude.alive['claude-sonnet-4-6'] = _Err(400, 'image too large')
    claude.alive['claude-sonnet-5'] = 'must not be used'
    with pytest.raises(_Err) as e:
        server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    assert e.value.status_code == 400 and len(claude.sent) == 1


def test_everything_gone_raises_the_first_error_and_says_so(claude):
    with pytest.raises(_Err) as e:
        server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG)
    assert 'claude-sonnet-4-6' in str(e.value)
    assert len(claude.slack) == 1 and 'geen vervanger' in claude.slack[0]


def test_a_forced_tool_skips_a_model_that_cannot_do_it(claude):
    claude.alive['claude-sonnet-5-5'] = 'must not be used'
    claude.alive['claude-opus-5'] = 'tool'
    msg = server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG,
                                                  tools=[{'name': 't'}], tool_choice={'type': 'tool', 'name': 't'})
    assert msg.model == 'claude-opus-5'
    assert 'claude-sonnet-5-5' not in [k['model'] for k in claude.sent]


def test_the_caller_keeps_its_own_extra_body(claude):
    claude.alive['claude-sonnet-5'] = 'x'
    server._claude_client().messages.create(model='claude-sonnet-4-6', max_tokens=10, messages=MSG,
                                            extra_body={'metadata': {'a': 1}})
    assert claude.sent[-1]['extra_body'] == {'metadata': {'a': 1}, 'thinking': {'type': 'disabled'}}


# ── After Quotation (raw HTTP) ─────────────────────────────────────────────
class _R:
    def __init__(self, code, body):
        self.status_code, self._b, self.text = code, body, json.dumps(body)

    def json(self):
        return self._b


def test_after_quotation_uses_the_same_stand_ins(claude, monkeypatch):
    sent = []

    def post(url, json=None, **kw):
        sent.append(dict(json))
        if json['model'] == server._AQ_MODEL:
            return _R(404, {'error': {'type': 'not_found_error', 'message': f"model: {json['model']}"}})
        return _R(200, {'content': [{'type': 'thinking'}, {'type': 'text', 'text': 'ok'}]})

    monkeypatch.setattr(server.req, 'post', post)
    assert server._aq_claude('hi', system='be brief', max_tokens=1000) == 'ok'
    assert [b['model'] for b in sent] == [server._AQ_MODEL, server._LLM_CHAINS[server._AQ_MODEL][0]]
    assert 'thinking' not in sent[0] and sent[0]['max_tokens'] == 1000
    assert sent[1]['thinking'] == {'type': 'disabled'} and sent[1]['max_tokens'] == 1400
    assert sent[1]['system'] == 'be brief' and 'extra_body' not in sent[1]


# ── the daily look-ahead ───────────────────────────────────────────────────
DAY = datetime.date(2026, 12, 2)
ALL = {'claude-sonnet-4-6', 'claude-haiku-4-5-20251001', 'claude-haiku-5-5', 'claude-sonnet-5',
       'claude-sonnet-5-5', 'claude-opus-5'}


def _watch(monkeypatch, ids, day=DAY):
    monkeypatch.setattr(server, '_llm_models_available', lambda: ids)
    monkeypatch.setattr(server, '_LLM_STATE', dict(server._LLM_STATE))
    return server._llm_check_once(today=day)


def test_watch_everything_available(claude, monkeypatch):
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {'claude-sonnet-4-6': '2027-02-17'})
    res = _watch(monkeypatch, ALL)
    assert res['ok'] is True and res['missing'] == [] and res['soon'] == [] and not claude.slack


def test_watch_sees_a_missing_model_before_anyone_calls_it(claude, monkeypatch):
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {})
    res = _watch(monkeypatch, ALL - {'claude-sonnet-4-6'})
    assert res['ok'] is True and res['missing'] == ['claude-sonnet-4-6']
    assert 'stand-in' in res['detail']
    assert len(claude.slack) == 1 and 'claude-sonnet-5' in claude.slack[0]
    # And the portal no longer wastes a call on it.
    assert server._llm_candidates('claude-sonnet-4-6')[0] == 'claude-sonnet-5'


def test_watch_warns_when_nothing_is_left(claude, monkeypatch):
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {})
    res = _watch(monkeypatch, {'claude-haiku-4-5-20251001', 'claude-haiku-5-5'})
    assert res['ok'] is False and 'claude-sonnet-4-6' in res['detail']
    assert any('geen vervanger' in t for t in claude.slack)


def test_watch_announces_an_approaching_date_once(claude, monkeypatch):
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {'claude-sonnet-4-6': '2027-02-17'})
    assert _watch(monkeypatch, ALL, datetime.date(2027, 1, 2))['soon'] == []
    assert _watch(monkeypatch, ALL, datetime.date(2027, 1, 4))['soon']
    _watch(monkeypatch, ALL, datetime.date(2027, 1, 5))
    assert len(claude.slack) == 1 and '2027-02-17' in claude.slack[0]


@pytest.mark.parametrize('answer', [None, set()])
def test_watch_could_not_check_is_not_a_verdict(claude, monkeypatch, answer):
    res = _watch(monkeypatch, answer)
    assert res['ok'] is None and not claude.slack and not server._LLM_GONE


def test_health_shows_the_models_and_no_secret(claude, monkeypatch):
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {})
    _watch(monkeypatch, ALL)
    monkeypatch.setitem(server._LLM_GONE, 'claude-sonnet-4-6', server.time.time())
    d = server._llm_health()
    assert d['stand_in_used_for'] == ['claude-sonnet-4-6']
    assert 'test-key' not in json.dumps(d)


# ── the public self-test ───────────────────────────────────────────────────
def test_selftest_says_which_model_answered(claude, monkeypatch):
    monkeypatch.setattr(server, '_SELFTEST_CACHE', {})
    claude.alive.update({'claude-sonnet-5': 'OK', 'claude-haiku-4-5-20251001': 'OK'})
    d = server.app.test_client().get('/api/selftest?what=claude').get_json()
    assert d['ok'] is True
    assert d['checks']['writing'] == {'ok': True, 'model': 'claude-sonnet-5', 'stand_in': True}
    assert d['checks']['reading'] == {'ok': True, 'model': 'claude-haiku-4-5-20251001', 'stand_in': False}
    # Cached: a loop of requests does not become a loop of paid calls.
    n = len(claude.sent)
    assert server.app.test_client().get('/api/selftest?what=claude').get_json()['from_cache'] is True
    assert len(claude.sent) == n


def test_selftest_reports_a_failure_without_details(claude, monkeypatch):
    monkeypatch.setattr(server, '_SELFTEST_CACHE', {})
    claude.alive.update({'claude-sonnet-4-6': _Err(401, 'invalid x-api-key sk-secret'),
                         'claude-haiku-4-5-20251001': 'OK'})
    r = server.app.test_client().get('/api/selftest?what=claude')
    assert r.get_json()['ok'] is False and 'sk-secret' not in r.get_data(as_text=True)


def test_the_alert_survives_a_restart_and_a_broken_state_file(claude):
    assert server._llm_alert('k', 'one') is True
    assert server._llm_alert('k', 'two') is False
    with open(server.LLM_WATCH_STATE, 'w', encoding='utf-8') as fh:
        fh.write('{not json')
    assert server._llm_alert('k', 'three') is True
    assert claude.slack == ['one', 'three']
