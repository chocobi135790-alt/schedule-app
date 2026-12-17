/*
 * AI 도우미: Claude가 일정을 읽고, 웹에서 정보를 찾고, 변경을 "제안"만 함.
 * 실제 반영은 사용자가 승인 버튼을 눌러야 이루어짐 (되돌리기 가능).
 * API 키는 이 브라우저(localStorage)에만 저장되고, 요청은 브라우저에서 Anthropic으로 바로 감.
 */
(function () {
  'use strict';

  const B = window.ScheduleBridge;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = B.esc;
  const isComposing = (e) => e.isComposing || e.keyCode === 229;

  const AI_KEY = 'schedule.ai';
  // 공식 SDK를 버전 고정으로 불러옴 (테스트할 때만 window.__AI_SDK_URL로 바꿈)
  const SDK_URL = window.__AI_SDK_URL || 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.22.0/+esm';
  const MODELS = [
    ['claude-opus-5-5', 'Claude Opus 5.5 (기본, 가장 똑똑함)'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (빠르고 저렴)'],
    ['claude-haiku-5-5', 'Claude Haiku 5.5 (가장 빠르고 저렴)'],
  ];

  const SYSTEM = `당신은 사용자의 개인 일정관리 앱 안에 있는 일정 도우미입니다.

원칙
- 사용자가 결정합니다. 일정이나 할 일을 바꿀 때는 절대 바뀌었다고 말하지 말고, 반드시 propose_changes 도구로 "제안"만 하세요. 사용자가 승인 버튼을 눌러야 반영됩니다.
- 관련된 변경은 한 번의 propose_changes 호출에 모두 담으세요. 제안할 때 왜 그렇게 정했는지 reason에 짧게 쓰세요.
- 기존 일정과 겹치지 않게 시간을 고르세요. 사용자의 일정 정보는 각 메시지 앞의 <schedule> 블록에 있습니다. 날짜는 YYYY-MM-DD, 시간은 24시간제 HH:MM입니다.
- 반복 일정(↻)을 수정·삭제하면 occurrence_date로 지정한 그 날짜 회차만 바뀝니다.
- 장소, 영업시간, 행사, 날씨, 이동 방법처럼 최신 정보가 필요하면 web_search로 찾아보고, 찾은 내용은 출처와 함께 짧게 정리하세요.
- 한국어로, 짧고 읽기 쉽게 답하세요. 목록이 필요하면 "- "로 시작하는 줄을 쓰세요.`;

  const PROPOSE_TOOL = {
    name: 'propose_changes',
    description: '사용자의 일정·할 일 변경을 제안합니다. 사용자가 항목마다 승인하거나 거절하며, 승인한 것만 반영됩니다. 결과로 승인·거절 내역이 돌아옵니다.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: '제안 전체를 한 문장으로 요약' },
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['add_event', 'update_event', 'delete_event', 'add_task'] },
              event_id: { type: 'string', description: 'update_event / delete_event 대상. <schedule>의 [id]' },
              occurrence_date: { type: 'string', description: '반복 일정의 특정 회차를 바꿀 때 그 날짜 (YYYY-MM-DD)' },
              title: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              start: { type: 'string', description: 'HH:MM. 종일 일정이면 생략' },
              end: { type: 'string', description: 'HH:MM' },
              location: { type: 'string' },
              memo: { type: 'string' },
              reason: { type: 'string', description: '이 변경을 제안하는 이유 (짧게)' },
            },
            required: ['action'],
          },
        },
      },
      required: ['summary', 'changes'],
    },
  };

  /* ───────── 설정 ───────── */
  function loadCfg() {
    const base = { key: '', model: MODELS[0][0], brief: true };
    try { return Object.assign(base, JSON.parse(localStorage.getItem(AI_KEY) || '{}')); }
    catch (e) { return base; }
  }
  function saveCfg(cfg) { localStorage.setItem(AI_KEY, JSON.stringify(cfg)); client = null; }
  let cfg = loadCfg();

  /* ───────── SDK ───────── */
  let Anthropic = null, client = null;
  async function getClient() {
    if (!Anthropic) {
      const mod = await import(SDK_URL);
      Anthropic = mod.default || mod.Anthropic;
    }
    if (!client) client = new Anthropic({ apiKey: cfg.key, dangerouslyAllowBrowser: true });
    return client;
  }

  function requestParams(messages, model = cfg.model) {
    const p = {
      model,
      max_tokens: 16000,
      system: SYSTEM,
      cache_control: { type: 'ephemeral' },
      output_config: { effort: 'medium' },
      tools: [PROPOSE_TOOL, { type: 'web_search_20260318', name: 'web_search', max_uses: 5 }],
      messages,
    };
    // 안전 분류기가 거절하면 서버가 다른 모델로 다시 시도 (Haiku에는 없음)
    if (model !== 'claude-haiku-5-5') {
      p.betas = ['server-side-fallback-2026-07-01'];
      p.fallbacks = 'default';
    }
    return p;
  }

  function errorText(err) {
    if (Anthropic && err instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다. 설정 → AI 연결에서 확인해 주세요.';
    if (Anthropic && err instanceof Anthropic.PermissionDeniedError) return '이 API 키로는 이 모델을 쓸 권한이 없습니다.';
    if (Anthropic && err instanceof Anthropic.RateLimitError) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
    if (Anthropic && err instanceof Anthropic.BadRequestError) return `요청 오류: ${err.message}`;
    if (Anthropic && err instanceof Anthropic.APIError) return `API 오류 (${err.status ?? '연결'}): ${err.message}`;
    return `연결할 수 없습니다: ${err && err.message ? err.message : err}`;
  }

  /* ───────── 대화 상태 ───────── */
  const convo = { messages: [], pending: null, busy: false };

  /* ───────── 화면 ───────── */
  function mdToHtml(text) {
    const inline = (s) => esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
    const out = [];
    let list = false;
    for (const line of String(text).split('\n')) {
      const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
      if (m) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(m[1])}</li>`); continue; }
      if (list) { out.push('</ul>'); list = false; }
      const h = line.match(/^#{1,4}\s+(.*)$/);
      if (h) out.push(`<p class="ai-h">${inline(h[1])}</p>`);
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push('</ul>');
    return out.join('');
  }

  function ensureDrawer() {
    let d = $('#ai-drawer');
    if (d) return d;
    d = document.createElement('aside');
    d.id = 'ai-drawer';
    d.className = 'ai-drawer';
    d.hidden = true;
    d.innerHTML = `
      <header class="ai-head">
        <span class="ai-mark" aria-hidden="true"></span><b>AI 도우미</b>
        <span class="ai-model"></span>
        <span class="spacer"></span>
        <button class="nav-btn" data-act="new" title="새 대화">새 대화</button>
        <button class="nav-btn" data-act="close" title="닫기 (Esc)">✕</button>
      </header>
      <div class="ai-log" aria-live="polite"></div>
      <div class="ai-input">
        <textarea rows="2" placeholder="예) 이번 주 빈 시간에 운동 3번 넣어줘"></textarea>
        <button class="btn primary" data-act="send">보내기</button>
      </div>`;
    document.body.appendChild(d);
    $('[data-act="close"]', d).onclick = close;
    $('[data-act="new"]', d).onclick = () => { if (!convo.busy) { convo.messages = []; convo.pending = null; renderEmpty(); } };
    $('[data-act="send"]', d).onclick = () => submit();
    const ta = $('textarea', d);
    ta.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !isComposing(e)) { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    };
    return d;
  }

  const SUGGESTIONS = [
    '오늘 일정 요약해줘',
    '이번 주 빈 시간에 운동 3번 넣어줘',
    '내일 일정 장소 가는 방법 알려줘',
    '이번 주말에 서울에서 갈 만한 전시 찾아줘',
  ];

  function renderEmpty() {
    const d = ensureDrawer();
    const log = $('.ai-log', d);
    $('.ai-model', d).textContent = cfg.key ? (MODELS.find((m) => m[0] === cfg.model) || [cfg.model])[0] : '';
    if (!cfg.key) {
      log.innerHTML = `<div class="ai-setup">
        <p><b>AI를 연결하면</b> 일정 요약, 빈 시간에 일정 배치, 장소·행사 검색을 부탁할 수 있습니다. AI는 변경을 <b>제안만</b> 하고, 반영은 승인 버튼을 눌러야 됩니다.</p>
        <p class="muted-s">Anthropic API 키가 필요합니다 (<a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a>에서 발급, 사용한 만큼 요금이 나옵니다). 키는 이 브라우저에만 저장되고, 질문할 때 일정 정보(지난 3일~앞으로 4주)가 Anthropic으로 전송됩니다.</p>
        <button class="btn primary" data-act="setup">AI 연결하기</button>
      </div>`;
      $('[data-act="setup"]', log).onclick = () => window.ScheduleApp.openSettings('ai');
      return;
    }
    log.innerHTML = `<div class="ai-empty"><p>무엇을 도와드릴까요?</p>
      ${SUGGESTIONS.map((s) => `<button class="ai-sug">${esc(s)}</button>`).join('')}</div>`;
    for (const b of $$('.ai-sug', log)) b.onclick = () => submit(b.textContent);
  }

  function addBubble(role, html) {
    const log = $('.ai-log', ensureDrawer());
    if ($('.ai-empty, .ai-setup', log)) log.innerHTML = '';
    const el = document.createElement('div');
    el.className = `ai-msg ${role}`;
    el.innerHTML = html;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  function setBusy(b) {
    convo.busy = b;
    const d = ensureDrawer();
    $('[data-act="send"]', d).disabled = b;
    $('[data-act="send"]', d).textContent = b ? '생각 중…' : '보내기';
  }

  function sourcesOf(content) {
    const seen = new Map();
    for (const b of content) {
      if (b.type === 'text' && Array.isArray(b.citations)) {
        for (const c of b.citations) if (c.url && !seen.has(c.url)) seen.set(c.url, c.title || c.url);
      }
    }
    return Array.from(seen, ([url, title]) => ({ url, title }));
  }

  /* ───────── 제안 카드 ───────── */
  function renderProposal(toolUse, input) {
    const changes = Array.isArray(input.changes) ? input.changes : [];
    const el = addBubble('proposal', `
      <div class="pp-head">제안: ${esc(input.summary || '')}</div>
      ${changes.map((c, i) => {
        const err = B.validate(c);
        const d = err ? { kind: '확인 불가', text: err } : B.describe(c);
        return `<div class="pp-item" data-i="${i}">
          <div class="pp-main"><span class="pp-kind ${c.action}">${esc(d.kind)}</span> ${esc(d.text)}
            ${c.reason ? `<div class="pp-reason">${esc(c.reason)}</div>` : ''}</div>
          <div class="pp-btns">${err ? '<span class="pp-state rej">적용 불가</span>' : `
            <button class="btn sm primary" data-ok="${i}">승인</button>
            <button class="btn sm" data-no="${i}">거절</button>`}</div>
        </div>`;
      }).join('')}
      <div class="pp-foot">
        <button class="btn sm primary" data-act="all-ok">모두 승인</button>
        <button class="btn sm" data-act="all-no">모두 거절</button>
      </div>`);
    const decisions = changes.map((c) => (B.validate(c) ? { state: 'invalid', note: B.validate(c) } : null));
    convo.pending.items.push({ id: toolUse.id, changes, decisions, el });

    const decide = (i, ok) => {
      if (decisions[i]) return;
      let state = ok ? 'ok' : 'rejected', note = '';
      if (ok) {
        const err = B.apply(changes[i]);
        if (err) { state = 'failed'; note = err; }
      }
      decisions[i] = { state, note };
      const btns = $(`.pp-item[data-i="${i}"] .pp-btns`, el);
      btns.innerHTML = `<span class="pp-state ${state === 'ok' ? 'ok' : 'rej'}">${{ ok: '반영함', rejected: '거절함', failed: `실패: ${esc(note)}` }[state]}</span>`;
      maybeResume();
    };
    for (const b of $$('[data-ok]', el)) b.onclick = () => decide(+b.dataset.ok, true);
    for (const b of $$('[data-no]', el)) b.onclick = () => decide(+b.dataset.no, false);
    $('[data-act="all-ok"]', el).onclick = () => changes.forEach((_, i) => decide(i, true));
    $('[data-act="all-no"]', el).onclick = () => changes.forEach((_, i) => decide(i, false));
    if (!changes.length || decisions.every(Boolean)) $('.pp-foot', el).remove();
  }

  // 제안에 대한 사용자의 결정 → tool_result
  function pendingResults(unfinishedNote) {
    const p = convo.pending;
    const results = p.ready.slice();
    for (const it of p.items) {
      const lines = it.changes.map((c, i) => {
        const d = it.decisions[i];
        const what = `${i + 1}. ${c.action} ${c.title || c.event_id || ''}`.trim();
        if (!d) return `${what}: ${unfinishedNote}`;
        return `${what}: ${{ ok: '승인되어 반영됨', rejected: '사용자가 거절함', failed: `반영 실패 (${d.note})`, invalid: `형식 오류로 표시하지 못함 (${d.note})` }[d.state]}`;
      });
      results.push({ type: 'tool_result', tool_use_id: it.id, content: lines.join('\n') || '변경 없음' });
    }
    return results;
  }

  function maybeResume() {
    const p = convo.pending;
    if (!p || convo.busy) return;
    if (!p.items.every((it) => it.decisions.every(Boolean))) return;
    for (const it of p.items) { const f = $('.pp-foot', it.el); if (f) f.remove(); }
    const results = pendingResults('');
    convo.pending = null;
    convo.messages.push({ role: 'user', content: results });
    run();
  }

  /* ───────── 대화 루프 ───────── */
  async function run() {
    setBusy(true);
    let retries = 0;
    try {
      const c = await getClient();
      for (let turn = 0; turn < 8; turn++) {
        const bubble = addBubble('assistant', '<div class="ai-text"><span class="ai-typing">●●●</span></div><div class="ai-status"></div>');
        const textEl = $('.ai-text', bubble);
        const statusEl = $('.ai-status', bubble);
        let streamed = '';
        let message;
        try {
          const stream = c.beta.messages.stream(requestParams(convo.messages));
          stream.on('text', (delta) => {
            streamed += delta;
            textEl.innerHTML = mdToHtml(streamed);
            const log = bubble.parentElement;
            log.scrollTop = log.scrollHeight;
          });
          stream.on('contentBlock', (b) => {
            if (b.type === 'server_tool_use' && b.name === 'web_search') {
              statusEl.insertAdjacentHTML('beforeend', `<div>🔎 웹 검색: ${esc((b.input && b.input.query) || '')}</div>`);
            }
          });
          message = await stream.finalMessage();
          retries = 0;
        } catch (err) {
          // 연결이 끊겼거나 도구 입력을 읽지 못한 경우만 다시 시도
          if ((Anthropic && err instanceof Anthropic.APIError) || retries++ >= 2) throw err;
          bubble.remove();
          turn--;
          continue;
        }

        convo.messages.push({ role: 'assistant', content: message.content });
        const finalText = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
        if (finalText.trim()) textEl.innerHTML = mdToHtml(finalText);
        else textEl.remove();
        const srcs = sourcesOf(message.content);
        if (srcs.length) {
          bubble.insertAdjacentHTML('beforeend', `<div class="ai-src">출처: ${srcs.slice(0, 5).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>`).join(' · ')}</div>`);
        }
        if (!bubble.textContent.trim()) bubble.remove();

        if (message.stop_reason === 'pause_turn') continue;
        if (message.stop_reason === 'refusal') { addBubble('note', '이 요청에는 답할 수 없습니다.'); break; }

        const uses = message.content.filter((b) => b.type === 'tool_use');
        if (message.stop_reason === 'max_tokens') {
          addBubble('note', '답이 너무 길어 중간에 끊겼습니다. 더 짧게 다시 물어봐 주세요.');
          if (uses.length) {
            convo.messages.push({ role: 'user', content: uses.map((u) => ({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: '입력이 잘려서 실행하지 않았습니다.' })) });
          }
          break;
        }
        if (!uses.length) break;

        convo.pending = { ready: [], items: [] };
        for (const u of uses) {
          const input = u.input || {};
          if (u.name !== 'propose_changes') {
            convo.pending.ready.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: `알 수 없는 도구: ${u.name}` });
          } else if (typeof input !== 'object' || !Array.isArray(input.changes) || typeof input.summary !== 'string') {
            convo.pending.ready.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'INVALID_INPUT: summary(문자열)와 changes(배열)가 필요합니다.' });
          } else {
            renderProposal(u, input);
          }
        }
        if (convo.pending.items.length && !convo.pending.items.every((it) => it.decisions.every(Boolean))) break; // 사용자 결정을 기다림
        const results = pendingResults('');
        convo.pending = null;
        convo.messages.push({ role: 'user', content: results });
      }
    } catch (err) {
      addBubble('note error', esc(errorText(err)));
      // 실패한 사용자 메시지는 기록에서 빼서 다음 질문이 막히지 않게 함
      const last = convo.messages[convo.messages.length - 1];
      if (last && last.role === 'user' && !Array.isArray(last.content)) convo.messages.pop();
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content.some((b) => b.type === 'text') && !last.content.some((b) => b.type === 'tool_result')) convo.messages.pop();
    } finally {
      setBusy(false);
    }
  }

  function submit(text) {
    const d = ensureDrawer();
    const ta = $('textarea', d);
    const q = (text != null ? text : ta.value).trim();
    if (!q || convo.busy) return;
    if (!cfg.key) { renderEmpty(); return; }
    ta.value = '';
    addBubble('user', esc(q).replace(/\n/g, '<br>'));
    const content = [];
    if (convo.pending) {
      // 결정하지 않은 제안이 있으면 그 결과를 먼저 보냄
      content.push(...pendingResults('사용자가 결정하지 않고 새 메시지를 보냄'));
      for (const it of convo.pending.items) {
        $$('.pp-btns button, .pp-foot', it.el).forEach((x) => x.remove());
      }
      convo.pending = null;
    }
    content.push({ type: 'text', text: `<schedule>\n${B.context()}\n</schedule>\n\n${q}` });
    convo.messages.push({ role: 'user', content });
    run();
  }

  function open(text, send = false) {
    const d = ensureDrawer();
    d.hidden = false;
    document.body.classList.add('ai-open');
    if (!$('.ai-msg', d)) renderEmpty();
    const ta = $('textarea', d);
    if (text && send) submit(text);
    else { if (text) ta.value = text; ta.focus(); }
  }
  function close() {
    const d = ensureDrawer();
    d.hidden = true;
    document.body.classList.remove('ai-open');
  }
  function toggle() { const d = ensureDrawer(); if (d.hidden) open(); else close(); }

  /* ───────── 설정 탭 ───────── */
  function settingsUI(box) {
    box.innerHTML = `
      <p class="muted-s" style="margin-top:0">AI 도우미는 Anthropic의 Claude를 사용합니다. 키는 이 브라우저에만 저장되며, 질문할 때 일정 정보(지난 3일~앞으로 4주, 미완료 할 일)가 Anthropic으로 전송됩니다. 사용한 만큼 API 요금이 나옵니다.</p>
      <label class="field"><span>Anthropic API 키</span>
        <input type="password" name="key" value="${esc(cfg.key)}" placeholder="sk-ant-..." autocomplete="off" spellcheck="false">
      </label>
      <p class="muted-s" style="margin-top:-6px">키 발급: <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com → API Keys</a></p>
      <label class="field"><span>모델</span>
        <select name="model">${MODELS.map(([id, l]) => `<option value="${id}" ${id === cfg.model ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </label>
      <label class="check"><input type="checkbox" name="brief" ${cfg.brief !== false ? 'checked' : ''}> 그날 앱을 처음 열 때 AI 아침 브리핑 보여주기 (하루 한 번, 요청 1회 요금)</label>
      <p class="muted-s">"연결 확인"은 실제로 짧은 질문을 하나 보내 키, 모델, 웹 검색 설정이 모두 동작하는지 확인합니다 (아주 적은 요금).</p>
      <div class="modal-actions" style="margin-top:4px">
        <button class="btn" data-act="test">연결 확인</button>
        <button class="btn danger" data-act="remove" ${cfg.key ? '' : 'disabled'}>키 지우기</button>
        <span class="ai-test muted-s"></span>
        <span class="spacer"></span>
        <button class="btn primary" data-act="save">저장</button>
      </div>`;
    const f = (n) => $(`[name="${n}"]`, box);
    const status = $('.ai-test', box);
    $('[data-act="save"]', box).onclick = () => {
      cfg = { key: f('key').value.trim(), model: f('model').value, brief: f('brief').checked };
      saveCfg(cfg);
      status.textContent = '저장했습니다';
      if (!$('#ai-drawer') || !$('.ai-msg', $('#ai-drawer'))) renderEmpty();
    };
    $('[data-act="remove"]', box).onclick = () => {
      cfg = { key: '', model: f('model').value, brief: f('brief').checked };
      saveCfg(cfg);
      f('key').value = '';
      status.textContent = '키를 지웠습니다';
      renderEmpty();
    };
    $('[data-act="test"]', box).onclick = async () => {
      const key = f('key').value.trim();
      if (!key) { status.textContent = '키를 입력해 주세요'; return; }
      status.textContent = '확인 중…';
      try {
        if (!Anthropic) Anthropic = (await import(SDK_URL)).default;
        const t = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 0 });
        // 실제 대화와 같은 설정(도구·웹 검색·fallback)으로 짧게 한 번 물어봄
        const p = requestParams([{ role: 'user', content: '연결 확인입니다. 도구를 쓰지 말고 "연결됨"이라고만 답하세요.' }], f('model').value);
        p.max_tokens = 2000;
        p.output_config = { effort: 'low' };
        const msg = await t.beta.messages.create(p);
        if (msg.stop_reason === 'refusal') { status.textContent = '연결은 되었지만 요청이 거절되었습니다'; return; }
        const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
        status.textContent = `연결됨 ✓ ${msg.model} 응답: "${text.slice(0, 20)}" (저장을 눌러 주세요)`;
      } catch (err) {
        status.textContent = errorText(err);
      }
    };
  }

  /* ───────── 아침 브리핑 (하루 한 번) ───────── */
  const BRIEF_KEY = 'schedule.aiBrief';
  const BRIEF_PROMPT = '오늘의 아침 브리핑을 해줘. 오늘 일정과 할 일을 시간순으로 짧게 정리하고, 겹치거나 빠듯한 곳, 이동이 필요한 곳, 미리 챙길 것을 알려줘. 일정 변경 제안은 꼭 필요할 때만 해줘.';
  function maybeBrief() {
    if (!cfg.key || cfg.brief === false) return;
    const n = new Date();
    const today = `${n.getFullYear()}-${n.getMonth() + 1}-${n.getDate()}`;
    if (localStorage.getItem(BRIEF_KEY) === today) return;
    localStorage.setItem(BRIEF_KEY, today);
    open(BRIEF_PROMPT, true);
  }

  window.ScheduleAI = { open, close, toggle, settingsUI, maybeBrief };
})();
