# -*- coding: utf-8 -*-
"""A Claude model that is switched off may never stop the portal again.

venek, 2026-12-02: "import portaal TLS kan geen teksten genereren omdat het
model van claude geretired is". claude-sonnet-4-5 went dark on 2026-11-30 and
took ten call sites with it — every product text, for every store — and nobody
was told for two days.

v1.334 closed the seven holes that were left: the model past its date, answers
that became an empty text, a Slack warning nobody got, a check that never asked
Claude anything, a badge that only saw a key, an open route and calls without a
time limit. Every section below names its hole.
"""
import datetime
import glob
import json
import os
import re
import sys
import types

import pytest

import server
import shipping_check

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


def _source(name):
    with open(os.path.join(HERE, name), encoding='utf-8') as fh:
        return fh.read()


def _asked_for():
    """The ids the call sites ask for: everything outside the door's own tables."""
    lines = _source('server.py').split('\n')
    start = next(n for n, line in enumerate(lines, 1) if 'Claude: one door for every call' in line)
    end = next(n for n, line in enumerate(lines, 1) if line.startswith('def _llm_health('))
    assert 0 < start < end < 1200
    return [(f, n, mid) for f, n, mid in _ids() if not (f == 'server.py' and start < n < end)]


# ── the code itself ────────────────────────────────────────────────────────
def test_the_scan_sees_the_call_sites():
    # Guards the test itself: a renamed file or a changed quote style must not
    # turn this into a test that checks nothing.
    assert len(list(_ids())) >= 25


def test_no_retired_model_is_called():
    bad = [f'{f}:{n} {mid}' for f, n, mid in _ids() if mid.startswith(RETIRED)]
    assert not bad, 'retired Claude models still in use: ' + ', '.join(bad)


def test_every_model_in_use_has_a_stand_in_and_is_checked_daily():
    """_LLM_CHAINS is both: the stand-ins, and the list the daily check asks. A model
    nobody uses any more must leave it, or it costs a call and a false alarm a day."""
    asked = {server._llm_base(mid) for _f, _n, mid in _asked_for()}
    assert asked == set(server._LLM_CHAINS)


def test_chains_are_usable():
    for model, chain in server._LLM_CHAINS.items():
        assert len(chain) >= 2, model
        assert model not in chain
        assert len(set(chain)) == len(chain)
        # The pinned SDK cannot read a thinking block: every model that thinks by
        # default needs its own off-switch (the 4.x models do not think).
        for m in (model,) + chain:
            assert m in server._LLM_THINKING_OFF or re.match(r'claude-\w+-4-', m), m
        # A forced tool call (the blog writer) must keep a stand-in too.
        assert [m for m in chain if m not in server._LLM_NO_FORCED_TOOL]


def test_no_call_goes_around_the_door():
    # `anthropic.Anthropic(` may appear once in server.py: inside the door.
    assert _source('server.py').count('anthropic.Anthropic(') == 1
    assert shipping_check.CLIENT_FACTORY is server._claude_client
    assert shipping_check.TEXT_READER is server._llm_text
    assert _source('shipping_check.py').count('anthropic.Anthropic(') == 1


# ── a model that is gone ───────────────────────────────────────────────────
class _Err(Exception):
    def __init__(self, status, text='boom'):
        super().__init__(text)
        self.status_code = status


class APITimeoutError(Exception):
    pass


class APIConnectionError(Exception):
    pass


def _msg(text='OK', model='m', stop='end_turn', thinking=False):
    blocks = [types.SimpleNamespace(type='thinking', thinking='hmm', signature='s')] if thinking else []
    if text is not None:
        blocks.append(types.SimpleNamespace(type='text', text=text))
    return types.SimpleNamespace(model=model, stop_reason=stop, content=blocks)


REFUSED = _msg(None, stop='refusal')
CUT_OFF = _msg('{"half": "an ans', stop='max_tokens')


@pytest.fixture
def claude(monkeypatch):
    """Fake API: `alive` maps a model to an answer (text, message or exception); a
    model that is not in it is gone (404). Records every client and every request.
    `slack_ok` = does Slack accept our message?"""
    import anthropic
    state = types.SimpleNamespace(alive={}, sent=[], clients=[], slack=[], slack_ok=True, now=0, takes=0)

    class _Client:
        def __init__(self, **kw):
            state.clients.append(kw)
            self.messages = self

        def with_options(self, **kw):
            return _Client(**kw)

        def create(self, **kw):
            state.sent.append(kw)
            state.now += state.takes
            hit = state.alive.get(kw['model'])
            if hit is None:
                raise _Err(404, f"model: {kw['model']} was not found. It was retired")
            if isinstance(hit, Exception):
                raise hit
            return hit if isinstance(hit, types.SimpleNamespace) else _msg(hit, model=kw['model'])

    def slack(text, blocks=None):
        state.slack.append(text)
        return state.slack_ok

    monkeypatch.setattr(anthropic, 'Anthropic', _Client)
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    monkeypatch.setattr(server, '_blog_slack', slack)
    return state


@pytest.fixture
def clock(claude, monkeypatch):
    """Every Claude call takes `claude.takes` seconds, without the waiting."""
    start = server.time.time()
    monkeypatch.setattr(server.time, 'time', lambda: start + claude.now)
    return claude


MSG = [{'role': 'user', 'content': 'hi'}]


def _ask(model='claude-sonnet-4-6', **kw):
    return server._claude_client().messages.create(**{'model': model, 'max_tokens': 10, 'messages': MSG, **kw})


def test_the_wanted_model_is_called_unchanged(claude):
    claude.alive['claude-sonnet-4-6'] = 'ok'
    _ask(max_tokens=100)
    assert claude.sent == [{'model': 'claude-sonnet-4-6', 'max_tokens': 100, 'messages': MSG}]
    assert not claude.slack


def test_a_gone_model_is_replaced_and_reported_once(claude):
    claude.alive['claude-sonnet-5'] = 'written'
    for _ in range(3):
        assert server._llm_text(_ask(max_tokens=1200)) == 'written'
    # The dead model is asked once; after that the stand-in answers straight away.
    assert [k['model'] for k in claude.sent] == ['claude-sonnet-4-6'] + ['claude-sonnet-5'] * 3
    assert claude.sent[1]['extra_body'] == {'thinking': {'type': 'disabled'}}
    assert claude.sent[1]['max_tokens'] == 1680
    assert len(claude.slack) == 1
    assert 'claude-sonnet-4-6' in claude.slack[0] and 'claude-sonnet-5' in claude.slack[0]


def test_the_dated_id_uses_the_same_chain(claude):
    claude.alive['claude-haiku-4-5'] = 'read'
    assert _ask('claude-haiku-5-5-20261001').model == 'claude-haiku-4-5'


def test_a_missing_model_is_asked_again_after_a_while(claude):
    claude.alive['claude-sonnet-5'] = 'stand-in'
    _ask()
    server._LLM_GONE['claude-sonnet-4-6'] -= server._LLM_GONE_RETRY_S + 1
    claude.alive['claude-sonnet-4-6'] = 'back'
    assert server._llm_text(_ask()) == 'back'


def test_the_next_stand_in_answers_when_the_first_is_gone_too(claude):
    claude.alive['claude-sonnet-5-5'] = 'third'
    assert server._llm_text(_ask()) == 'third'
    assert claude.sent[-1]['extra_body'] == {'thinking': {'type': 'between_tools'}}


def test_a_stand_in_that_refuses_this_request_makes_room(claude):
    # e.g. 400 "not supported for this model", or the SDK tripping over a block.
    claude.alive['claude-sonnet-5'] = _Err(400, 'not supported')
    claude.alive['claude-sonnet-5-5'] = AttributeError('__discriminator__')
    claude.alive['claude-opus-5'] = 'last'
    assert server._llm_text(_ask()) == 'last'


BUSY = [_Err(429), _Err(529), _Err(500), _Err(408), _Err(409), APITimeoutError('slow'), APIConnectionError('no net')]


@pytest.mark.parametrize('busy', BUSY)
def test_busy_is_never_read_as_gone(claude, busy):
    claude.alive['claude-sonnet-4-6'] = busy
    claude.alive['claude-sonnet-5'] = 'must not be used'
    with pytest.raises(type(busy)):
        _ask()
    assert len(claude.sent) == 1 and not claude.slack and not server._LLM_GONE


def test_a_busy_stand_in_is_reported_as_busy(claude):
    claude.alive['claude-sonnet-5'] = _Err(529, 'overloaded')
    with pytest.raises(_Err) as e:
        _ask()
    assert e.value.status_code == 529


def test_a_bad_request_to_the_wanted_model_stays_the_callers(claude):
    claude.alive['claude-sonnet-4-6'] = _Err(400, 'image too large')
    claude.alive['claude-sonnet-5'] = 'must not be used'
    with pytest.raises(_Err) as e:
        _ask()
    assert e.value.status_code == 400 and len(claude.sent) == 1


def test_everything_gone_raises_the_first_error_and_says_so(claude):
    with pytest.raises(_Err) as e:
        _ask()
    assert 'claude-sonnet-4-6' in str(e.value)
    assert len(claude.slack) == 1 and 'geen vervanger' in claude.slack[0]


def test_a_forced_tool_skips_a_model_that_cannot_do_it(claude):
    claude.alive['claude-sonnet-5-5'] = 'must not be used'
    claude.alive['claude-opus-5'] = 'tool'
    msg = _ask(tools=[{'name': 't'}], tool_choice={'type': 'tool', 'name': 't'})
    assert msg.model == 'claude-opus-5'
    assert 'claude-sonnet-5-5' not in [k['model'] for k in claude.sent]


def test_the_caller_keeps_its_own_extra_body(claude):
    claude.alive['claude-sonnet-5'] = 'x'
    _ask(extra_body={'metadata': {'a': 1}})
    assert claude.sent[-1]['extra_body'] == {'metadata': {'a': 1}, 'thinking': {'type': 'disabled'}}


# ── hole 1: the model past its date ────────────────────────────────────────
def test_haiku_4_5_is_only_a_stand_in():
    """Promised until 15 Oct 2026 and nothing more. It may stand in, but no call
    site may ask for it, and no job may depend on it alone."""
    assert 'claude-haiku-4-5' not in server._LLM_CHAINS
    assert server._LLM_CHAINS['claude-haiku-5-5'][0] == 'claude-haiku-4-5'
    used = [f'{f}:{n}' for f, n, mid in _asked_for() if mid.startswith('claude-haiku-4-5')]
    assert not used, 'still asks for Haiku 4.5: ' + ', '.join(used)
    assert sum(mid == 'claude-haiku-5-5' for _f, _n, mid in _asked_for()) >= 16


def test_haiku_5_5_is_told_not_to_think(claude):
    # It thinks by default: that eats max_tokens and the pinned SDK cannot read it.
    claude.alive['claude-haiku-5-5'] = 'read'
    _ask('claude-haiku-5-5', max_tokens=300)
    assert claude.sent == [{'model': 'claude-haiku-5-5', 'max_tokens': 300, 'messages': MSG,
                            'extra_body': {'thinking': {'type': 'disabled'}}}]


def test_haiku_4_5_answers_when_haiku_5_5_is_gone(claude):
    claude.alive['claude-haiku-4-5'] = 'read'
    assert _ask('claude-haiku-5-5').model == 'claude-haiku-4-5'
    assert 'extra_body' not in claude.sent[1]           # it does not know the thinking switch


def test_no_call_sends_what_the_new_models_refuse():
    """temperature, top_p, top_k and budget_tokens are a 400 on Haiku 5.5, and so
    is an answer that is started for it (a last message from the assistant)."""
    for name in ('server.py', 'shipping_check.py'):
        src = _source(name)
        for word in ('temperature=', "'temperature'", 'top_p=', 'top_k=', 'budget_tokens'):
            assert word not in src, f'{name}: {word}'
        assert not re.search(r"""['"]role['"]:\s*['"]assistant['"]""", src), name


def test_no_small_call_is_cut_off_by_the_new_tokenizer():
    """Haiku 5.5 needs about 30% more tokens for the same text, and a cut-off answer
    is an error now: the caps of 12 to 140 tokens had no room left."""
    src = _source('server.py') + _source('shipping_check.py')
    caps = [int(n) for n in re.findall(r"""model=['"]claude-haiku-5-5['"],\s*max_tokens=(\d+)""", src)]
    assert len(caps) >= 10 and min(caps) >= 150, caps


DAY = datetime.date(2026, 12, 2)
ALL = ('claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-opus-5', 'claude-haiku-5-5',
       'claude-haiku-4-5')
IN_USE = sorted(server._LLM_CHAINS)


def _check(claude, changes=None, gone=(), day=DAY):
    """One daily check: every model answers, except for `gone` and `changes`."""
    claude.alive = {m: 'OK' for m in ALL if m not in gone}
    claude.alive.update(changes or {})
    claude.sent.clear()
    return server._llm_check_once(today=day)


def test_an_approaching_date_is_announced_once(claude, monkeypatch):
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {'claude-sonnet-4-6': '2027-02-17'})
    assert _check(claude, day=datetime.date(2027, 1, 2))['soon'] == []
    assert _check(claude, day=datetime.date(2027, 1, 4))['soon'] == [
        {'model': 'claude-sonnet-4-6', 'not_before': '2027-02-17', 'passed': False}]
    _check(claude, day=datetime.date(2027, 1, 5))
    assert len(claude.slack) == 1 and '2027-02-17' in claude.slack[0] and 'binnenkort' in claude.slack[0]


def test_a_date_that_has_passed_is_not_soon_and_keeps_being_said(claude, monkeypatch):
    """The hole: Haiku 4.5 was seven weeks past its date and the only thing said
    about it, once a year, was "soon"."""
    monkeypatch.setattr(server, '_LLM_NOT_BEFORE', {'claude-sonnet-4-6': '2027-02-17'})
    for day in (datetime.date(2027, 2, 17), datetime.date(2027, 3, 1)):
        res = _check(claude, day=day)
        assert res['ok'] is True                    # it still answers
        assert res['soon'] == [{'model': 'claude-sonnet-4-6', 'not_before': '2027-02-17', 'passed': True}]
    assert len(claude.slack) == 1 and 'over de datum' in claude.slack[0] and 'claude-sonnet-5' in claude.slack[0]
    # A month later it is said again.
    state = server._llm_watch_read()
    state['passed:claude-sonnet-4-6'] -= 31 * 86400
    server._llm_watch_write(state)
    _check(claude, day=datetime.date(2027, 4, 1))
    assert len(claude.slack) == 2


def test_nothing_in_use_was_past_its_date_when_this_was_written(claude):
    assert _check(claude)['soon'] == []


# ── hole 2: an answer that is not an answer ────────────────────────────────
def test_every_answer_is_read_in_one_place():
    for name in ('server.py', 'shipping_check.py'):
        for lineno, line in enumerate(_source(name).split('\n'), 1):
            assert not re.search(r'\bmsg\d?\.content\b|\.content\[0\]', line), f'{name}:{lineno} reads around _llm_text'


READERS = [server._llm_text, shipping_check._text]


@pytest.fixture(params=['server', 'shipping_check alone'])
def read(request, monkeypatch):
    if request.param == 'server':
        return server._llm_text
    monkeypatch.setattr(shipping_check, 'TEXT_READER', None)
    return shipping_check._text


def test_a_thinking_block_first_is_not_an_empty_text(read):
    assert read(_msg('the answer', thinking=True)) == 'the answer'


def test_all_text_blocks_are_read(read):
    two = _msg('one ')
    two.content.append(types.SimpleNamespace(type='text', text='two'))
    two.content.append(types.SimpleNamespace(type='tool_use', name='t', input={}))
    # What is not a text block never counts, also when it happens to carry a text.
    two.content.insert(0, types.SimpleNamespace(type='thinking', text='not this'))
    assert read(two) == 'one two'


@pytest.mark.parametrize('msg, word', [
    (REFUSED, 'refus'), (_msg('half a text', stop='refusal'), 'refus'),
    (CUT_OFF, 'halfway'), (_msg('x', stop='model_context_window_exceeded'), 'halfway'),
    (_msg(None), 'empty'), (_msg('  \n'), 'empty'), (_msg(None, thinking=True), 'empty'),
])
def test_a_refusal_a_cut_off_and_an_empty_answer_are_errors(read, msg, word):
    with pytest.raises(RuntimeError) as e:
        read(msg)
    if read is server._llm_text:
        assert isinstance(e.value, server.ClaudeNoText) and word in str(e.value)


def test_a_raw_answer_is_read_by_the_same_rules():
    raw = {'stop_reason': 'end_turn', 'content': [{'type': 'thinking', 'thinking': ''}, {'type': 'text', 'text': 'ok'}]}
    assert server._llm_text(raw) == 'ok'
    with pytest.raises(server.ClaudeNoText):
        server._llm_text({'stop_reason': 'refusal', 'content': []})


@pytest.fixture
def portal(claude, monkeypatch):
    """The portal's own calls, without the login."""
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', None)
    monkeypatch.setenv('DEV_LOCAL', '1')

    def post(path, **body):
        with server.app.test_client() as c:
            r = c.post(path, json=body)
        return r.status_code, r.get_json()
    return post


COPY = {'store': 'dk', 'product_name': 'Carina', 'product_title': 'Dress', 'keywords': [], 'source_text': 'A dress.'}
LAMP = {'store': 'nl', 'product_name': 'PLUGIFY Aora', 'product_title': 'Glow', 'keywords': [],
        'source_text': 'Lamp in het stopcontact met warm licht.', 'skip_language_pass': True}


@pytest.mark.parametrize('answer, word', [(REFUSED, 'refused'), (CUT_OFF, 'halfway')])
@pytest.mark.parametrize('path, body', [
    ('/api/generate', COPY), ('/api/generate', {**COPY, 'only_field': 'meta_description'}),
    ('/api/lighting/generate', LAMP), ('/api/translate_colors', {'store': 'dk', 'colors': ['Noir']}),
])
def test_the_operator_is_told_why_there_is_no_text(claude, portal, path, body, answer, word):
    claude.alive['claude-sonnet-4-6'] = answer
    status, got = portal(path, **body)
    assert status >= 500 and word in got['error']
    assert 'description' not in got and 'colors' not in got


def test_a_refused_colour_list_is_not_the_old_list(claude, portal):
    claude.alive['claude-sonnet-4-6'] = '["Sort"]'
    assert portal('/api/translate_colors', store='dk', colors=['Noir']) == (200, {'colors': ['Sort']})
    # "Sorry, no list" used to come back as the untranslated words with a 200.
    claude.alive['claude-sonnet-4-6'] = 'Sorry, I cannot do that.'
    status, got = portal('/api/translate_colors', store='dk', colors=['Noir'])
    assert status == 502 and 'colors' not in got


def test_keywords_are_not_thrown_away_by_a_refusal(claude):
    claude.alive['claude-haiku-5-5'] = REFUSED
    kws, status = [{'keyword': 'kjole'}], {}
    assert server._dfs_clean_keywords_llm(kws, 'dk', status=status) == kws
    assert status['ok'] is False and 'refused' in status['why']


def test_a_refusal_never_wipes_the_blog_playbook(claude, monkeypatch, tmp_path):
    path = tmp_path / 'playbook.json'
    path.write_text('{"rules": ["keep me"]}', encoding='utf-8')
    monkeypatch.setattr(server, 'BLOG_PLAYBOOK_PATH', str(path))
    monkeypatch.setattr(server, '_blog_perf_latest', lambda: [
        {'title': f't{i}', 'score': i, 'age_days': 200, 'levers': {'n_h2': i}} for i in range(1, 13)])
    for n, answer in enumerate((REFUSED, CUT_OFF), 1):
        claude.alive['claude-sonnet-4-6'] = answer
        assert server._blog_learn()['ok'] is False and len(claude.sent) == n
        assert json.loads(path.read_text(encoding='utf-8'))['rules'] == ['keep me']
    claude.alive['claude-sonnet-4-6'] = '["new rule"]'
    assert server._blog_learn()['ok'] is True
    assert json.loads(path.read_text(encoding='utf-8'))['rules'] == ['new rule']


def test_the_blog_writer_names_a_refusal(claude):
    claude.alive['claude-sonnet-4-6'] = REFUSED
    data, why, _m = server._blog_llm_tool(server._claude_client(), 'p', server.BLOG_REFRESH_TOOL, 8000)
    assert data is None and 'refused' in why
    claude.alive['claude-sonnet-4-6'] = CUT_OFF
    data, why, _m = server._blog_llm_tool(server._claude_client(), 'p', server.BLOG_REFRESH_TOOL, 8000)
    assert data is None and 'cut off at max_tokens' in why


def test_a_shop_is_not_judged_on_half_an_answer(claude, monkeypatch):
    monkeypatch.setenv('ANTHROPIC_API_KEY', 'test-key')
    claude.alive['claude-haiku-5-5'] = 'Dropshipper (7-14d)'
    assert shipping_check._classify_via_llm('x', 'shop.com')['label'] == 'Dropshipper'
    claude.alive['claude-haiku-5-5'] = _msg('Dropshipper (7-1', stop='max_tokens')
    assert shipping_check._classify_via_llm('x', 'shop.com') is None      # no opinion


# ── After Quotation (raw HTTP) ─────────────────────────────────────────────
class _R:
    def __init__(self, code, body):
        self.status_code, self._b, self.text = code, body, json.dumps(body)

    def json(self):
        return self._b


@pytest.fixture
def wire(claude, monkeypatch):
    """The raw HTTP side: `answers` in turn (the last one repeats)."""
    state = types.SimpleNamespace(sent=[], limits=[], answers=[], slept=[])

    def post(url, json=None, timeout=None, **kw):
        state.sent.append(dict(json))
        state.limits.append(timeout)
        a = state.answers.pop(0) if len(state.answers) > 1 else state.answers[0]
        if isinstance(a, Exception):
            raise a
        return a(json) if callable(a) else a

    monkeypatch.setattr(server.req, 'post', post)
    monkeypatch.setattr(server.time, 'sleep', state.slept.append)
    return state


OK_RAW = _R(200, {'stop_reason': 'end_turn', 'content': [{'type': 'thinking'}, {'type': 'text', 'text': 'ok'}]})


def test_after_quotation_uses_the_same_stand_ins(wire):
    wire.answers = [lambda body: OK_RAW if body['model'] != server._AQ_MODEL else
                    _R(404, {'error': {'type': 'not_found_error', 'message': f"model: {body['model']}"}})]
    assert server._aq_claude('hi', system='be brief', max_tokens=1000) == 'ok'
    sent = wire.sent
    assert [b['model'] for b in sent] == [server._AQ_MODEL, server._LLM_CHAINS[server._AQ_MODEL][0]]
    assert 'thinking' not in sent[0] and sent[0]['max_tokens'] == 1000
    assert sent[1]['thinking'] == {'type': 'disabled'} and sent[1]['max_tokens'] == 1400
    assert sent[1]['system'] == 'be brief' and 'extra_body' not in sent[1]
    assert not wire.slept


@pytest.mark.parametrize('stop, word', [('refusal', 'refused'), ('max_tokens', 'halfway'), ('end_turn', 'empty')])
def test_after_quotation_never_reads_an_empty_answer(wire, stop, word):
    wire.answers = [_R(200, {'stop_reason': stop, 'content': []})]
    with pytest.raises(server.ClaudeNoText) as e:
        server._aq_claude('hi')
    assert word in str(e.value) and len(wire.sent) == 1


@pytest.mark.parametrize('bad', [_R(529, {}), _R(429, {}), _R(503, {}), RuntimeError('timed out')])
def test_after_quotation_tries_once_more_and_then_says_so(wire, bad):
    wire.answers = [bad, OK_RAW]
    assert server._aq_claude('hi') == 'ok'
    wire.sent.clear()
    wire.answers = [bad]
    with pytest.raises(RuntimeError) as e:
        server._aq_claude('hi', max_tokens=6000)
    assert len(wire.sent) == 2 and 'try again in a minute' in str(e.value)
    assert max(wire.limits) <= 120              # two tries stay under the browser's five minutes


def test_after_quotation_does_not_repeat_a_bad_request(wire):
    wire.answers = [_R(401, {'error': {'message': 'invalid x-api-key'}})]
    with pytest.raises(RuntimeError, match='HTTP 401'):
        server._aq_claude('hi')
    assert len(wire.sent) == 1


# ── hole 3: a warning Slack did not accept ─────────────────────────────────
@pytest.mark.parametrize('code, said, accepted', [
    (200, 'ok', True), (200, ' OK\n', True), (200, '{"ok": true}', True),
    (404, 'no_service', False), (403, 'invalid_token', False), (410, 'channel_is_archived', False),
    (429, 'rate_limited', False), (500, 'rollup_error', False), (200, '<html>login</html>', False),
    (200, '{"ok": false, "error": "x"}', False), (200, '', False),
])
def test_slack_accepted_is_only_what_slack_calls_ok(monkeypatch, code, said, accepted):
    monkeypatch.setattr(server, '_slack_webhook_url', lambda: 'https://hooks.example/x')
    monkeypatch.setattr(server.req, 'post', lambda *a, **k: types.SimpleNamespace(status_code=code, text=said))
    assert server._blog_slack('hello') is accepted


def test_slack_down_or_not_set_up_is_not_accepted_and_leaks_no_address(monkeypatch, capsys):
    monkeypatch.setattr(server, '_slack_webhook_url', lambda: None)
    assert server._blog_slack('hello') is False

    def down(*a, **k):
        raise ConnectionError('Max retries exceeded with url: /services/SECRET')
    monkeypatch.setattr(server, '_slack_webhook_url', lambda: 'https://hooks.example/services/SECRET')
    monkeypatch.setattr(server.req, 'post', down)
    assert server._blog_slack('hello') is False
    assert 'SECRET' not in capsys.readouterr().out


def test_a_refused_warning_waits_for_the_next_daily_check(claude):
    claude.slack_ok = False
    assert server._llm_alert('k', 'first words') is False
    # Not once per user: Slack may need ten seconds to say no.
    assert server._llm_alert('k', 'newer words') is False
    assert claude.slack == ['first words']
    assert 'k' not in server._llm_watch_read()          # nobody was told
    _check(claude)
    assert claude.slack == ['first words', 'newer words']
    claude.slack_ok = True
    _check(claude)
    assert claude.slack == ['first words', 'newer words', 'newer words']
    # Now it counts: no more of it, not from a call and not from the next check.
    assert server._llm_alert('k', 'again') is False
    _check(claude)
    assert len(claude.slack) == 3
    assert server._llm_watch_read()['_unsent'] == {}


def test_a_gone_model_is_reported_the_next_day_when_slack_was_down(claude):
    claude.slack_ok = False
    claude.alive['claude-sonnet-5'] = 'stand-in'
    _ask()
    assert len(claude.slack) == 1
    claude.slack_ok = True
    _check(claude, gone=('claude-sonnet-4-6',))
    _check(claude, gone=('claude-sonnet-4-6',))
    assert len(claude.slack) == 2 and 'claude-sonnet-4-6' in claude.slack[1]


def test_a_warning_that_is_no_longer_true_is_not_sent_late(claude):
    claude.slack_ok = False
    _check(claude, {m: _Err(401, 'invalid x-api-key') for m in ALL})
    claude.slack.clear()
    claude.slack_ok = True
    assert _check(claude)['ok'] is True
    assert claude.slack == []


def test_the_alert_survives_a_restart_and_a_broken_state_file(claude):
    assert server._llm_alert('k', 'one') is True
    assert server._llm_alert('k', 'two') is False
    with open(server.LLM_WATCH_STATE, 'w', encoding='utf-8') as fh:
        fh.write('{not json')
    assert server._llm_alert('k', 'three') is True
    assert claude.slack == ['one', 'three']


def test_the_file_of_the_version_before_is_understood(claude):
    with open(server.LLM_WATCH_STATE, 'w', encoding='utf-8') as fh:
        json.dump({'gone:claude-sonnet-4-6:ok': server.time.time(), 'old': 'nonsense'}, fh)
    assert server._llm_alert('gone:claude-sonnet-4-6:ok', 'told yesterday', every_days=7) is False
    assert server._llm_alert('old', 'x') is True


def test_a_disk_that_cannot_be_written_does_not_silence_the_warning(claude, monkeypatch, tmp_path):
    monkeypatch.setattr(server, 'LLM_WATCH_STATE', str(tmp_path / 'no' / 'such' / 'folder' / 'x.json'))
    assert server._llm_alert('k', 'words') is True and claude.slack == ['words']


# ── hole 4: the daily check asks for real ──────────────────────────────────
def test_the_check_asks_every_model_in_use_one_tiny_question(claude):
    res = _check(claude)
    assert [k['model'] for k in claude.sent] == IN_USE
    assert all(k['max_tokens'] <= 16 for k in claude.sent)
    assert res['ok'] is True and res['detail'] == 'every model answers' and res['missing'] == []
    assert res['models'] == {m: 'ok' for m in IN_USE}
    assert not claude.slack


@pytest.mark.parametrize('err, word, slack', [
    (_Err(401, 'invalid x-api-key sk-secret'), 'key', 'sleutel werkt niet'),
    (_Err(402, 'billing_error'), 'credit', 'tegoed op'),
    (_Err(400, 'Your credit balance is too low to access the Anthropic API'), 'credit', 'tegoed op'),
    (_Err(400, 'You have reached your specified API usage limits'), 'credit', 'tegoed op'),
    (_Err(403, 'permission_error'), 'may not use', 'mag dit niet'),
    (_Err(400, 'thinking: not supported'), 'rejects', 'geeft een fout'),
    (TypeError("unexpected keyword argument 'proxies'"), 'software', 'kan niet met Claude praten'),
])
def test_a_broken_key_or_an_empty_account_is_seen(claude, err, word, slack):
    res = _check(claude, {m: err for m in ALL})
    assert res['ok'] is False and word in res['detail']
    assert len(claude.slack) == 1 and slack in claude.slack[0]
    assert res['missing'] == [] and not server._LLM_GONE          # broken is not gone
    assert 'sk-secret' not in json.dumps(server._llm_health()) + ''.join(claude.slack)


@pytest.mark.parametrize('busy', BUSY + [ValueError('garbled answer'), _Err(200, 'not json')])
def test_busy_is_not_known_and_never_gone_or_broken(claude, busy):
    res = _check(claude, {'claude-sonnet-4-6': busy})
    assert res['ok'] is None and 'could not check: claude-sonnet-4-6' in res['detail']
    assert not claude.slack and not server._LLM_GONE and res['missing'] == []


def test_a_refused_or_cut_off_test_question_still_means_alive(claude):
    assert _check(claude, {'claude-sonnet-4-6': REFUSED, 'claude-haiku-5-5': CUT_OFF})['ok'] is True


def test_the_check_sees_a_missing_model_before_anyone_calls_it(claude):
    res = _check(claude, gone=('claude-sonnet-4-6',))
    assert res['ok'] is True and res['missing'] == ['claude-sonnet-4-6']
    assert 'a stand-in is used for: claude-sonnet-4-6' in res['detail']
    assert len(claude.slack) == 1 and 'claude-sonnet-5' in claude.slack[0]
    # And the portal no longer wastes a call on it.
    assert server._llm_candidates('claude-sonnet-4-6')[0] == 'claude-sonnet-5'


def test_the_check_warns_when_nothing_is_left(claude):
    res = _check(claude, gone=('claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-opus-5'))
    assert res['ok'] is False and 'no model left for: claude-sonnet-4-6' in res['detail']
    assert any('geen vervanger' in t for t in claude.slack)


def test_gone_with_only_busy_stand_ins_is_not_known(claude):
    gone = ('claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5')
    res = _check(claude, {'claude-opus-5': _Err(529)}, gone=gone)
    assert res['ok'] is None and res['missing'] == ['claude-sonnet-4-6']
    assert not any('geen vervanger' in t for t in claude.slack)


def test_a_model_that_is_back_is_used_again(claude):
    _check(claude, gone=('claude-sonnet-4-6',))
    _check(claude)
    assert server._llm_candidates('claude-sonnet-4-6')[0] == 'claude-sonnet-4-6'
    # And when it disappears once more, that is news again.
    _check(claude, gone=('claude-sonnet-4-6',))
    assert len(claude.slack) == 2


def test_a_solved_problem_that_returns_is_reported_again(claude):
    broken = {m: _Err(402, 'billing_error') for m in ALL}
    _check(claude, broken)
    _check(claude, broken)
    assert len(claude.slack) == 1                # one line a day
    _check(claude, {'claude-sonnet-4-6': _Err(529)})
    _check(claude, broken)
    assert len(claude.slack) == 1                # busy in between solved nothing
    _check(claude)
    _check(claude, broken)
    assert len(claude.slack) == 2


def test_no_key_is_broken_and_costs_no_call(claude, monkeypatch):
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', '')
    res = _check(claude)
    assert res['ok'] is False and 'no Claude key' in res['detail'] and not claude.sent
    assert len(claude.slack) == 1


@pytest.mark.parametrize('ok, pause', [(True, 24 * 3600), (False, 3600), (None, 3600)])
def test_when_claude_is_not_fine_the_check_looks_again_within_the_hour(monkeypatch, ok, pause):
    slept = []

    class Stop(Exception):
        pass

    def sleep(s):
        slept.append(s)
        if len(slept) == 2:
            raise Stop

    monkeypatch.setattr(server.time, 'sleep', sleep)
    monkeypatch.setattr(server, '_llm_check_once', lambda: server._LLM_STATE.update(ok=ok))
    with pytest.raises(Stop):
        server._llm_watch_loop()
    assert slept == [300, pause]


# ── hole 5: the badge shows what the check found ───────────────────────────
def _status():
    return server.app.test_client().get('/api/status').get_json()


def test_the_badge_says_what_the_check_found(claude):
    assert _status()['claude'] == {'ok': None, 'detail': 'not checked yet', 'checked': None}
    _check(claude)
    got = _status()['claude']
    assert got['ok'] is True and got['detail'] == 'every model answers' and got['checked']
    _check(claude, {m: _Err(401, 'invalid x-api-key sk-secret') for m in ALL})
    got = _status()
    # There is a key, and it does not work: exactly what the old badge could not say.
    assert got['anthropic'] is True and got['claude']['ok'] is False
    assert 'sk-secret' not in json.dumps(got) and 'test-key' not in json.dumps(got)
    _check(claude, {'claude-sonnet-4-6': _Err(529)})
    assert _status()['claude']['ok'] is None


def test_an_old_check_is_no_longer_an_answer(claude):
    _check(claude)
    server._LLM_STATE['at'] -= server._LLM_STATE_MAX_AGE_S + 60
    got = _status()['claude']
    assert got['ok'] is None and '36 hours ago' in got['detail']


def test_a_restart_keeps_the_answer(claude, monkeypatch):
    _check(claude)
    before = server._llm_now()
    monkeypatch.setattr(server, '_LLM_STATE', {'ok': None, 'detail': 'not checked yet', 'checked': None, 'at': 0,
                                               'missing': [], 'soon': [], 'models': {}})
    server._llm_state_load()
    assert server._llm_now() == before and before['ok'] is True


def test_a_restart_without_a_check_is_not_known(claude):
    server._llm_state_load()
    assert server._llm_now()['ok'] is None


def test_health_shows_the_models_and_no_secret(claude, monkeypatch):
    _check(claude)
    monkeypatch.setitem(server._LLM_GONE, 'claude-sonnet-4-6', server.time.time())
    d = server.app.test_client().get('/api/health').get_json()['claude_models']
    assert d['ok'] is True and d['stand_in_used_for'] == ['claude-sonnet-4-6']
    assert d['models'] == {m: 'ok' for m in IN_USE}
    assert 'test-key' not in json.dumps(d)


# ── hole 6: the open route ─────────────────────────────────────────────────
def test_translating_colours_needs_the_session_token(claude, monkeypatch):
    monkeypatch.setattr(server, 'DROPLET_TOKEN_SECRET', 'test-secret')
    monkeypatch.delenv('DEV_LOCAL', raising=False)
    claude.alive['claude-sonnet-4-6'] = '["Sort"]'
    body = {'store': 'dk', 'colors': ['Noir']}
    with server.app.test_client() as c:
        for headers in ({}, {'X-Droplet-Token': 'nonsense'}):
            r = c.post('/api/translate_colors', json=body, headers=headers)
            assert r.status_code == 401
        assert not claude.sent                   # no token, no paid call
        r = c.post('/api/translate_colors', json=body, headers=server._self_headers())
        assert r.status_code == 200 and r.get_json() == {'colors': ['Sort']}


def test_the_portal_sends_the_token_along():
    path = os.path.join(os.path.dirname(HERE), 'frontend', 'lib', 'api.ts')
    with open(path, encoding='utf-8') as fh:
        src = fh.read()
    # call(path, {...}) of every route that costs a Claude call
    for route in ('/api/translate_colors', '/api/generate"', '/api/resolve_type'):
        at = src.index(route)
        assert 'authed: true' in src[at:at + 160], route


# ── hole 7: a time limit and one retry ─────────────────────────────────────
def test_every_client_has_a_time_limit_and_one_retry(claude, monkeypatch):
    claude.alive['claude-sonnet-4-6'] = 'ok'
    _ask()
    assert claude.clients == [{'api_key': 'test-key', 'timeout': 45, 'max_retries': 1}]
    monkeypatch.setattr(shipping_check, 'CLIENT_FACTORY', None)
    shipping_check._client('k')
    assert claude.clients[-1] == {'api_key': 'k', 'timeout': 45, 'max_retries': 1}


@pytest.mark.parametrize('max_tokens, seconds', [(16, 45), (700, 45), (1200, 54), (4000, 110), (16000, 350), (32000, 360)])
def test_a_long_text_gets_more_time(claude, max_tokens, seconds):
    assert server._llm_seconds(max_tokens) == seconds
    claude.alive['claude-sonnet-4-6'] = 'ok'
    _ask(max_tokens=max_tokens)
    assert claude.sent[-1].get('timeout') == (seconds if seconds > 45 else None)


def test_a_call_with_its_own_limit_keeps_it(claude):
    claude.alive['claude-sonnet-4-6'] = 'ok'
    _ask(max_tokens=4000, timeout=25)
    assert claude.sent[-1]['timeout'] == 25


def test_a_product_text_always_ends_within_the_browsers_patience():
    # Two tries each: the first text and its one correction (/api/generate).
    assert 2 * 2 * server._llm_seconds(1200) + 10 < 300


@pytest.mark.parametrize('each_call_takes, calls', [(5, 3), (70, 2), (110, 2), (130, 1)])
def test_a_lamp_text_skips_the_extra_rounds_when_claude_is_slow(claude, clock, portal, each_call_takes, calls):
    """Text, second try, editor: three calls in a row may outlast the browser."""
    clock.takes = each_call_takes
    # The wrong language: asks for a second try, and after that for the editor.
    german = 'Die Lampe PLUGIFY Aora ist für das Wohnzimmer und gibt ein schönes warmes Licht. ' * 3
    claude.alive['claude-sonnet-4-6'] = json.dumps({'description': german})
    status, got = portal('/api/lighting/generate', **{**LAMP, 'skip_language_pass': False})
    assert status == 200 and got['description'] and len(claude.sent) == calls
    if each_call_takes > 60:
        assert got['language_pass'] == {'applied': False, 'reason': 'Claude is slow right now'}
    # An extra round only starts in the first two minutes, and lasts two at most.
    assert 120 + 2 * server._llm_seconds(1400) + 10 < 300


SILENT = APITimeoutError('Request timed out.')


def _click(*calls):
    """Several Claude calls inside one web request."""
    out = []
    with server.app.test_request_context('/api/x'):
        for kw in calls:
            try:
                out.append(server._llm_text(_ask(**kw)))
            except Exception as e:
                out.append(type(e).__name__)
    return out


def test_after_one_silence_the_rest_of_the_click_waits_only_briefly(claude, clock):
    """Keywords for three markets were four calls in a row: ten minutes of silence."""
    claude.alive['claude-sonnet-4-6'], clock.takes = SILENT, 90
    long = {'max_tokens': 3000}
    assert _click({}, long, long, long) == ['APITimeoutError'] * 4
    assert [k.get('timeout', 45) for k in claude.sent] == [45, 45, 45, 45]    # a long one had 90
    assert [c['max_retries'] for c in claude.clients if 'api_key' not in c] == [0, 0, 0]   # one try each
    assert 2 * 45 + 3 * 45 < 300
    # The next click starts with full patience again.
    claude.sent.clear()
    _click({})
    assert 'timeout' not in claude.sent[0]


def test_a_quick_no_or_an_answer_keeps_the_patience(claude, clock):
    # Busy, said at once: nobody waited, so the next call keeps its retry.
    claude.alive['claude-sonnet-4-6'], clock.takes = _Err(529), 2
    _click({}, {})
    assert all('api_key' in c for c in claude.clients)
    # Silent once, and then it answers: patience is back.
    claude.sent.clear()
    claude.clients.clear()
    clock.takes = 90
    with server.app.test_request_context('/api/x'):
        claude.alive['claude-sonnet-4-6'] = SILENT
        with pytest.raises(APITimeoutError):
            _ask()
        claude.alive['claude-sonnet-4-6'] = 'ok'
        _ask()
        _ask()
    assert [k.get('timeout') for k in claude.sent] == [None, 22.5, None]


def test_work_nobody_waits_for_keeps_its_patience(claude, clock):
    # The blog engine runs on its own: a long article may try again at full length.
    claude.alive['claude-sonnet-4-6'], clock.takes = SILENT, 90
    for _ in range(2):
        with pytest.raises(APITimeoutError):
            _ask(max_tokens=16000)
    assert [k['timeout'] for k in claude.sent] == [350, 350]
    assert all('api_key' in c for c in claude.clients)


def test_the_longest_keyword_list_ends_within_the_browsers_patience(claude):
    claude.alive['claude-haiku-5-5'] = '["kjole"]'
    server._dfs_clean_keywords_llm([{'keyword': 'kjole'}], 'dk', max_tokens=5600)
    assert claude.sent[-1]['timeout'] == 90


# The pinned SDK itself, on a fake wire: is our limit really what it does?
def _sdk(monkeypatch, handler):
    import anthropic
    import httpx
    real = anthropic.Anthropic
    monkeypatch.setattr(anthropic, 'Anthropic', lambda **kw: real(
        http_client=httpx.Client(transport=httpx.MockTransport(handler)), **kw))
    monkeypatch.setattr(server, 'ANTHROPIC_KEY', 'test-key')
    return httpx


def _wire_answer(content, stop='end_turn', **extra):
    return {'id': 'msg_1', 'type': 'message', 'role': 'assistant', 'model': 'claude-haiku-5-5', 'content': content,
            'stop_reason': stop, 'stop_sequence': None, 'usage': {'input_tokens': 5, 'output_tokens': 2}, **extra}


def test_the_real_sdk_gives_up_after_one_retry(monkeypatch):
    seen = []

    def silent(request):
        seen.append(request.extensions['timeout'])
        raise httpx.ReadTimeout('no answer')

    httpx = _sdk(monkeypatch, silent)
    with pytest.raises(Exception) as e:
        _ask()
    assert type(e.value).__name__ == 'APITimeoutError' and server._llm_judge(e.value) == (None, 'unknown')
    assert [t['read'] for t in seen] == [45, 45]
    seen.clear()
    with pytest.raises(Exception):
        _ask(max_tokens=4000)
    assert [t['read'] for t in seen] == [110, 110]


def test_the_real_sdk_tries_once_when_the_click_waited_already(monkeypatch):
    seen = []

    def silent(request):
        seen.append(request.extensions['timeout']['read'])
        raise httpx.ReadTimeout('no answer')

    httpx = _sdk(monkeypatch, silent)
    monkeypatch.setattr(server, '_LLM_IN_VAIN', 0)
    assert _click({}, {}) == ['APITimeoutError'] * 2
    assert seen == [45, 45, 22.5]


def test_the_real_sdk_carries_the_thinking_switch_and_the_refusal(monkeypatch):
    bodies = []
    answers = [_wire_answer([{'type': 'text', 'text': 'OK'}]),
               _wire_answer([], 'refusal', stop_details={'type': 'refusal', 'category': 'cyber'}),
               _wire_answer([{'type': 'text', 'text': 'half'}], 'max_tokens')]

    def handler(request):
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json=answers.pop(0))

    httpx = _sdk(monkeypatch, handler)
    assert server._llm_text(_ask('claude-haiku-5-5')) == 'OK'
    assert bodies[0]['thinking'] == {'type': 'disabled'} and 'extra_body' not in bodies[0]
    for why in ('refusal', 'cut_off'):
        with pytest.raises(server.ClaudeNoText) as e:
            server._llm_text(_ask('claude-haiku-5-5'))
        assert e.value.why == why


@pytest.mark.skipif(sys.version_info >= (3, 14), reason='the pinned SDK crashes on a thinking block on Python 3.14')
def test_the_real_sdk_with_a_thinking_block_first(monkeypatch):
    httpx = _sdk(monkeypatch, lambda request: httpx.Response(200, json=_wire_answer(
        [{'type': 'thinking', 'thinking': '', 'signature': 's'}, {'type': 'text', 'text': 'the answer'}])))
    assert server._llm_text(_ask('claude-haiku-5-5')) == 'the answer'


# ── the public self-test ───────────────────────────────────────────────────
def test_selftest_says_which_model_answered(claude, monkeypatch):
    monkeypatch.setattr(server, '_SELFTEST_CACHE', {})
    claude.alive.update({'claude-sonnet-5': 'OK', 'claude-haiku-5-5': 'OK'})
    d = server.app.test_client().get('/api/selftest?what=claude').get_json()
    assert d['ok'] is True
    assert d['checks']['writing'] == {'ok': True, 'model': 'claude-sonnet-5', 'stand_in': True}
    assert d['checks']['reading'] == {'ok': True, 'model': 'claude-haiku-5-5', 'stand_in': False}
    # Cached: a loop of requests does not become a loop of paid calls.
    n = len(claude.sent)
    assert server.app.test_client().get('/api/selftest?what=claude').get_json()['from_cache'] is True
    assert len(claude.sent) == n


def test_selftest_reports_a_failure_without_details(claude, monkeypatch):
    monkeypatch.setattr(server, '_SELFTEST_CACHE', {})
    claude.alive.update({'claude-sonnet-4-6': _Err(401, 'invalid x-api-key sk-secret'), 'claude-haiku-5-5': REFUSED})
    r = server.app.test_client().get('/api/selftest?what=claude')
    d = r.get_json()
    assert d['ok'] is False and 'sk-secret' not in r.get_data(as_text=True)
    assert d['checks']['reading'] == {'ok': False, 'model': 'claude-haiku-5-5', 'reason': 'refusal'}
