/*
 * AI 도우미: Claude가 일정을 읽고, 웹에서 정보를 찾고, 변경을 "제안"만 함.
 * 실제 반영은 사용자가 승인 버튼을 눌러야 이루어짐 (되돌리기 가능).
 * API 키는 이 브라우저(localStorage)에만 저장되고, 요청은 브라우저에서 Anthropic으로 바로 감.
 */
(function () {
  'use strict';

  const B = window.ScheduleBridge;
  const KIT = window.ScheduleAiKit;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = B.esc;
  const isComposing = (e) => e.isComposing || e.keyCode === 229;

  const AI_KEY = 'schedule.ai';
  // 공식 SDK를 버전 고정으로 불러옴 (테스트할 때만 window.__AI_SDK_URL로 바꿈)
  const SDK_URL = window.__AI_SDK_URL || 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.22.0/+esm';
  const MODELS = [
    ['claude-opus-5-5', 'Opus 5.5 · 가장 똑똑함 (기본)'],
    ['claude-sonnet-5-5', 'Sonnet 5.5 · 빠르고 저렴'],
    ['claude-haiku-5-5', 'Haiku 5.5 · 가장 빠름'],
  ];

  // [키, 이름, 색, 여는 주소, 주소에 질문을 담을 수 있는지]
  const AI_APPS = [
    ['chatgpt', 'ChatGPT', '#10a37f', 'https://chatgpt.com/?q=', true],
    ['gemini', 'Gemini', '#4285f4', 'https://gemini.google.com/app', false],
    ['claude', 'Claude', '#d97757', 'https://claude.ai/new?q=', true],
    ['perplexity', 'Perplexity', '#20808d', 'https://www.perplexity.ai/search?q=', true],
  ];
  const appOf = (k) => AI_APPS.find((a) => a[0] === k) || AI_APPS[0];

  const SYSTEM = `당신은 사용자의 개인 일정관리 앱 안에 있는 일정 도우미입니다.

원칙
- 사용자가 결정합니다. 일정이나 할 일을 바꿀 때는 절대 바뀌었다고 말하지 말고, 반드시 propose_changes 도구로 "제안"만 하세요. 사용자가 승인 버튼을 눌러야 반영됩니다.
- 관련된 변경은 한 번의 propose_changes 호출에 모두 담으세요. 제안할 때 왜 그렇게 정했는지 reason에 짧게 쓰세요.
- 기존 일정과 겹치지 않게 시간을 고르세요. 사용자의 일정 정보는 각 메시지 앞의 <schedule> 블록에 있습니다. 날짜는 YYYY-MM-DD, 시간은 24시간제 HH:MM입니다.
- 반복 일정(↻)을 수정·삭제하면 occurrence_date로 지정한 그 날짜 회차만 바뀝니다.
- 장소, 영업시간, 행사, 날씨, 이동 방법처럼 최신 정보가 필요하면 web_search로 찾아보고, 찾은 내용은 출처와 함께 짧게 정리하세요.
- "(메모 있음)"은 사용자가 메모 내용을 보내지 않기로 한 일정입니다. 그 일정의 memo는 바꾸자고 하지 마세요.
- 일지·독서·운동 같은 기록은 사용자가 남겨 달라고 할 때만 add_record로 제안하세요.
- 한국어로, 짧고 읽기 쉽게 답하세요. 목록이 필요하면 "- "로 시작하는 줄을 쓰세요.`;

  const PROPOSE_TOOL = {
    name: 'propose_changes',
    description: '사용자의 일정·할 일 변경과 기록 추가를 제안합니다. 사용자가 항목마다 승인하거나 거절하며, 승인한 것만 반영됩니다. 결과로 승인·거절 내역이 돌아옵니다.',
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
              action: { type: 'string', enum: ['add_event', 'update_event', 'delete_event', 'add_task', 'add_record'] },
              event_id: { type: 'string', description: 'update_event / delete_event 대상. <schedule>의 [id]' },
              occurrence_date: { type: 'string', description: '반복 일정의 특정 회차를 바꿀 때 그 날짜 (YYYY-MM-DD)' },
              title: { type: 'string' },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              start: { type: 'string', description: 'HH:MM. 종일 일정이면 생략' },
              end: { type: 'string', description: 'HH:MM' },
              location: { type: 'string' },
              memo: { type: 'string', description: '메모. add_record에서는 기록 내용' },
              record_type: { type: 'string', description: 'add_record의 분류 이름. <schedule>의 기록 분류 중 하나. 분류가 안 적혀 있으면 비움' },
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
    const base = { key: '', model: MODELS[0][0], brief: false }; // 아침 브리핑은 요금이 들어 처음엔 끔
    try { return Object.assign(base, JSON.parse(localStorage.getItem(AI_KEY) || '{}')); }
    catch (e) { return base; }
  }
  function saveCfg(cfg) { localStorage.setItem(AI_KEY, JSON.stringify(cfg)); client = null; }
  let cfg = loadCfg();
  const getMode = () => (cfg.mode === 'key' && cfg.key ? 'key' : cfg.mode === 'free' ? 'free' : cfg.key ? 'key' : 'free');
  function setMode(m) {
    cfg = Object.assign({}, cfg, { mode: m });
    saveCfg(cfg);
    const d = $('#ai-drawer');
    if (d && !$('.ai-msg', d)) renderEmpty();
    if (m === 'key' && !cfg.key) B.toast('설정 → AI에서 Claude 키를 넣어 주세요');
  }
  // 끌어 넣은 일정·할 일
  let attached = [];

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
    if (Anthropic && err instanceof Anthropic.AuthenticationError) return 'API 키가 올바르지 않습니다. 설정 → AI에서 확인해 주세요.';
    if (Anthropic && err instanceof Anthropic.PermissionDeniedError) return '이 API 키로는 이 모델을 쓸 권한이 없습니다.';
    if (Anthropic && err instanceof Anthropic.RateLimitError) return '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';
    if (Anthropic && err instanceof Anthropic.BadRequestError) return `요청 오류: ${err.message}`;
    if (Anthropic && err instanceof Anthropic.APIError) return `API 오류 (${err.status ?? '연결'}): ${err.message}`;
    return `연결할 수 없습니다: ${err && err.message ? err.message : err}`;
  }

  /* ───────── 대화 상태 ───────── */
  const convo = { messages: [], pending: null, busy: false, sent: null }; // sent: 이 대화에서 보내도 됐던 것
  // 앞서 보낸 뒤에 사용자가 끈 것이 있으면 지난 대화를 버림 (다시 보내면 끈 것이 또 나감)
  function dropIfNarrowed() {
    const now = KIT.allowed(B.host.state());
    const drop = !!(convo.messages.length && convo.sent && KIT.narrowed(convo.sent, now));
    if (drop) { convo.messages = []; if (convo.pending) closePending(); }
    convo.sent = now;
    return drop;
  }
  function closePending() {
    for (const it of convo.pending.items) $$('.pp-btns button, .pp-foot', it.el).forEach((x) => x.remove());
    convo.pending = null;
  }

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

  /** 달력·할 일 목록에서 끌어 온 것 받기 (AI 창, 위쪽 "AI 도우미" 버튼) */
  function acceptDrops(d) {
    const takes = (e) => e.dataTransfer && (e.dataTransfer.types.includes('text/event') || e.dataTransfer.types.includes('text/task'));
    d.addEventListener('dragover', (e) => { if (takes(e)) { e.preventDefault(); d.classList.add('drop-over'); } });
    d.addEventListener('dragleave', (e) => { if (!d.contains(e.relatedTarget)) d.classList.remove('drop-over'); });
    d.addEventListener('drop', (e) => {
      if (!takes(e)) return;
      e.preventDefault(); e.stopPropagation();
      d.classList.remove('drop-over');
      const raw = e.dataTransfer.getData('text/event');
      const tid = e.dataTransfer.getData('text/task');
      B.endDrag();
      if (raw) { try { const x = JSON.parse(raw); attach('event', x.id, x.occ || x.from); } catch (err) { /* 무시 */ } }
      else if (tid) attach('task', tid);
    });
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
        <button class="nav-btn" data-act="scope" aria-expanded="false">보낼 것</button>
        <button class="nav-btn" data-act="new" title="새 대화">새 대화</button>
        <button class="nav-btn" data-act="close" title="닫기 (Esc)">✕</button>
      </header>
      <div class="ai-scope" hidden></div>
      <div class="ai-log" aria-live="polite"></div>
      <div class="ai-dropzone" aria-hidden="true"><b>✨ 여기에 놓으면</b><span>AI에게 이것에 대해 물어볼 수 있어요</span></div>
      <div class="ai-attach" hidden></div>
      <div class="ai-input">
        <textarea rows="2" placeholder="무엇을 도와드릴까요?"></textarea>
        <button class="btn primary" data-act="send">보내기</button>
      </div>`;
    document.body.appendChild(d);
    $('[data-act="close"]', d).onclick = close;
    const sb = $('[data-act="scope"]', d), sbox = $('.ai-scope', d);
    const showScope = (on) => {
      sbox.hidden = !on;
      sb.setAttribute('aria-expanded', String(on));
      if (on) KIT.scopeUI(sbox, B.host.state(), () => { const q = $('.ai-input textarea', d).value.trim() || '(여기에 질문)'; return getMode() === 'free' ? B.freePrompt(withAttached(q)) : `${B.context()}\n\n${withAttached(q)}${convo.messages.length && !KIT.narrowed(convo.sent, KIT.allowed(B.host.state())) ? '\n\n(+ 이 대화에서 앞서 주고받은 글)' : ''}`; });
    };
    sb.onclick = () => showScope(sbox.hidden);
    d.addEventListener('pointerdown', (e) => { if (!sbox.hidden && !sbox.contains(e.target) && !sb.contains(e.target)) showScope(false); });
    // 끈 메모·장소는 이미 붙인 꼬리표에서도 빠지게 다시 읽음
    sbox.addEventListener('change', () => { attached = attached.map((a) => B.describeItem(a.kind, a.id, a.date)).filter(Boolean); drawAttach(); showScope(true); });
    $('[data-act="new"]', d).onclick = () => { if (!convo.busy) { convo.messages = []; convo.pending = null; attached = []; drawAttach(); renderEmpty(); } };
    acceptDrops(d);
    $('[data-act="send"]', d).onclick = () => submit();
    const ta = $('.ai-input textarea', d);
    ta.oninput = () => { if (!sbox.hidden) sbox.refresh(); };
    ta.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !isComposing(e)) { e.preventDefault(); submit(); }
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    };
    return d;
  }


  function renderEmpty() {
    const d = ensureDrawer();
    const log = $('.ai-log', d);
    const mode = getMode();
    $('.ai-model', d).textContent = mode === 'key' ? (MODELS.find((m) => m[0] === cfg.model) || [cfg.model])[0] : `무료 · ${appOf(cfg.app)[1]}`;
    if (mode === 'free') {
      log.innerHTML = `<div class="ai-empty ai-free"><p>무엇을 도와드릴까요?</p>
        <p class="muted-s">가입·키 없이 무료예요. 물어보면 고른 AI 사이트가 새 창으로 열리고, 받은 답을 여기 붙여넣으면 일정으로 넣어 드려요.</p>
        <div class="ai-apps">${AI_APPS.map(([k, n, c]) => `<button class="ai-app ${appOf(cfg.app)[0] === k ? 'on' : ''}" data-app="${k}" style="--c:${c}"><i>${n[0]}</i>${n}</button>`).join('')}</div>
        <p class="muted-s">일정·할 일을 이 창으로 끌어다 놓으면 그것에 대해 물어볼 수 있어요.</p>
        <button class="linklike" data-act="to-key">앱 안에서 바로 답 받기 (Claude 키) ›</button></div>`;
      for (const b of $$('[data-app]', log)) b.onclick = () => { cfg = Object.assign({}, cfg, { app: b.dataset.app }); saveCfg(cfg); renderEmpty(); };
      $('[data-act="to-key"]', log).onclick = () => window.ScheduleApp.openSettings('ai');
    } else {
      log.innerHTML = `<div class="ai-empty"><p>무엇을 도와드릴까요?</p>
        <p class="muted-s">일정·할 일을 이 창으로 끌어다 놓으면 그것에 대해 물어볼 수 있어요.</p></div>`;
    }
  }

  // 끌어 넣은 것: 위에 작은 꼬리표로 보이고, 그에 맞는 질문 버튼을 보여 줌
  function attach(kind, id, date) {
    const it = B.describeItem(kind, id, date);
    if (!it) return;
    if (!attached.some((a) => a.kind === it.kind && a.id === it.id && a.date === it.date)) attached.push(it);
    open();
    drawAttach();
  }
  function attachSuggestions() {
    const ev = attached.filter((a) => a.kind === 'event'), tk = attached.filter((a) => a.kind === 'task');
    const out = [];
    if (attached.length > 1) out.push('🔗 이것들을 어떤 순서로 하면 좋을지 정리해줘');
    if (ev.some((a) => a.location)) out.push('📍 가는 길과 걸리는 시간 알려줘', '🅿️ 근처 주차할 곳 찾아줘');
    if (tk.length) out.push('✂️ 작게 나눠서 순서대로 알려줘', '📅 언제 하면 좋을지 시간 잡아줘');
    if (ev.length) out.push('🧳 미리 챙길 것 알려줘', '🕒 옮기기 좋은 빈 시간 찾아줘');
    return out.slice(0, 6);
  }
  // 꼬리표가 많으면 3개만 보이고 "+N개"로 묶음 (대화 칸이 작아지지 않게)
  const CHIP_SHOW = 3;
  let chipsOpen = false;
  function drawAttach() {
    const d = ensureDrawer();
    const box = $('.ai-attach', d);
    box.hidden = !attached.length;
    const sbox = $('.ai-scope', d);
    if (!sbox.hidden && sbox.refresh) sbox.refresh();
    if (!attached.length) { box.innerHTML = ''; chipsOpen = false; return; }
    const many = attached.length > CHIP_SHOW;
    const shown = many && !chipsOpen ? attached.slice(0, CHIP_SHOW) : attached;
    box.innerHTML = `<div class="ai-chips">${shown.map((a, i) => `<span class="ai-chip ${a.kind}" title="${esc(a.label)}"><span class="t">${esc(a.label)}</span><button data-rm="${i}" title="빼기" aria-label="빼기">×</button></span>`).join('')}${many ? `<button class="ai-more" data-more>${chipsOpen ? '접기' : `+${attached.length - CHIP_SHOW}개 더`}</button>` : ''}${many ? '<button class="ai-more" data-clear>모두 빼기</button>' : ''}</div>
      <div class="ai-asug">${attachSuggestions().map((t) => `<button class="ai-sug sm">${esc(t)}</button>`).join('')}</div>`;
    for (const b of $$('[data-rm]', box)) b.onclick = () => { attached.splice(+b.dataset.rm, 1); drawAttach(); };
    const more = $('[data-more]', box);
    if (more) more.onclick = () => { chipsOpen = !chipsOpen; drawAttach(); };
    const clr = $('[data-clear]', box);
    if (clr) clr.onclick = () => { attached.length = 0; drawAttach(); };
    for (const b of $$('.ai-sug', box)) b.onclick = () => submit(b.textContent.replace(/^\S+\s/, ''));
  }
  // 붙인 것을 질문 앞에 글로 넣음
  function withAttached(q, items = attached) {
    const list = items.map((a) => B.describeItem(a.kind, a.id, a.date)).filter(Boolean); // 보내는 순간의 설정과 내용으로
    if (!list.length) return q;
    return `[함께 보낸 일정·할 일]\n${list.map((a) => `- ${a.text}`).join('\n')}\n\n${q}`;
  }

  // 무료: AI 사이트를 열고, 받은 답을 붙여넣으면 일정으로
  let waiting = null; // 답을 기다리는 질문 (마지막 하나만 저절로 읽음)
  async function submitFree(ask, items = attached) {
    const turn = waiting = {}; // 복사가 늦게 끝나도 마지막에 보낸 질문이 기다림
    const a = appOf(cfg.app), q = ask();
    const prompt = B.freePrompt(withAttached(q, items));
    // 새 창은 누른 즉시 열어야 막히지 않음. 복사는 함께 시작해 두고 잠깐만 기다림
    const copying = navigator.clipboard ? navigator.clipboard.writeText(prompt).then(() => true, () => false) : Promise.resolve(false);
    const withQ = a[4] && encodeURIComponent(prompt).length < 7000;
    window.open(withQ ? a[3] + encodeURIComponent(prompt) : a[3], '_blank');
    const copied = await Promise.race([copying, new Promise((r) => setTimeout(() => r(false), 800))]);
    const chips = items.map((x) => `<span class="ai-chip ${x.kind}">${esc(x.label)}</span>`).join('');
    if (items === attached) { attached = []; drawAttach(); }
    addBubble('user', `${chips ? `<div class="ai-chips">${chips}</div>` : ''}${esc(q).replace(/\n/g, '<br>')}`);
    const el = addBubble('assistant', `<p><b>${a[1]}</b>${withQ ? '에 질문을 넣어 열었어요.' : copied ? '을 열었어요. 질문을 복사해 두었으니 붙여넣어 보내세요.' : '을 열었어요.'}</p>
      <p class="muted-s">답이 오면 <b>답 전체를 복사</b>해서 돌아오세요. 일정·할 일이 있으면 바로 넣을 수 있게 골라 드려요.</p>
      <div class="ai-clip-bar" hidden><span>${a[1]}에서 돌아오셨나요?</span><button type="button" class="btn sm primary" data-act="paste">복사한 답 넣기</button></div>
      <textarea class="ai-paste" rows="3" placeholder="AI 답을 여기에 붙여넣기 (또는 위 버튼 클릭)"></textarea>
      <div class="ai-parsed"></div>`);
    const ta = $('.ai-paste', el), out = $('.ai-parsed', el), clipBar = $('.ai-clip-bar', el);
    const pasteClip = async () => {
      try {
        const txt = await KIT.readClip();
        if (!txt || !txt.trim()) { B.toast('복사된 내용이 없어요'); return; }
        ta.value = txt;
        ta.oninput();
        clipBar.hidden = true;
      } catch (e) { B.toast('아래 칸에 Ctrl+V로 붙여넣어 주세요'); ta.focus(); }
    };
    $('[data-act="paste"]', clipBar).onclick = pasteClip;
    const onBack = async () => {
      if (ta.disabled || ta.value.trim() || !el.isConnected) { window.removeEventListener('focus', onBack); return; }
      clipBar.hidden = false;
      const txt = await KIT.autoClip((t) => B.parseAnswer(t).length, () => waiting === turn && !ensureDrawer().hidden && ta.isConnected && !ta.value.trim());
      if (!txt) return;
      ta.value = txt; ta.oninput(); clipBar.hidden = true;
    };
    window.addEventListener('focus', onBack);
    ta.oninput = () => {
      const items = B.parseAnswer(ta.value);
      if (!ta.value.trim()) { out.innerHTML = ''; return; }
      if (!items.length) { out.innerHTML = '<p class="muted-s">넣을 일정은 찾지 못했어요. (길 찾기 같은 답이면 그대로 읽으시면 돼요)</p>'; return; }
      KIT.review(out, items, B.host, (chosen) => {
        B.addParsed(chosen);
        out.innerHTML = `<p class="muted-s">✓ ${chosen.length}개를 넣었어요 (Ctrl+Z로 되돌리기)</p>`;
        ta.disabled = true;
      });
    };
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
  const CHANGE_KEYS = Object.keys(PROPOSE_TOOL.input_schema.properties.changes.items.properties);
  function renderProposal(toolUse, input) {
    const changes = (Array.isArray(input.changes) ? input.changes : []).map((c) => {
      const o = {};
      for (const k of CHANGE_KEYS) if (c && c[k] != null) o[k] = String(c[k]);
      return o;
    });
    const el = addBubble('proposal', `
      <div class="pp-head">제안: ${esc(input.summary || '')}</div>
      ${changes.map((c, i) => {
        const err = B.validate(c);
        const d = err ? { kind: '확인 불가', text: err } : B.describe(c);
        return `<div class="pp-item" data-i="${i}">
          <div class="pp-main"><span class="pp-kind ${err ? '' : c.action}">${esc(d.kind)}</span> ${!err && B.itemOf(c) ? '' : esc(d.text)}
            ${c.reason ? `<div class="pp-reason">${esc(c.reason)}</div>` : ''}${err ? '' : '<div class="ak-edit"></div>'}</div>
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
    // 추가하자는 것은 제목·날짜·시간을 그 자리에서 고칠 수 있음. 겹치면 알려 줌
    const items = changes.map((c, i) => (decisions[i] ? null : B.itemOf(c))), draws = [], first = items.map((it) => JSON.stringify(it));
    const mark = (it) => { it.dup = KIT.exists(it, B.host.state(), B.host.events); };
    const live = () => items.filter((it, i) => it && !decisions[i]);
    const redraw = () => items.forEach((it, i) => { if (it && !decisions[i]) { mark(it); draws[i](); } });
    items.forEach((it, i) => { const box = $(`.pp-item[data-i="${i}"] .ak-edit`, el); if (it) { mark(it); draws[i] = KIT.editRow(box, it, B.host, live, redraw); } else if (box) box.remove(); });
    convo.pending.items.push({ id: toolUse.id, changes, decisions, el, redraw });
    const redrawAll = () => { redraw(); for (const x of (convo.pending ? convo.pending.items : [])) if (x.redraw !== redraw) x.redraw(); };

    const decide = (i, ok) => {
      if (decisions[i]) return;
      let state = ok ? 'ok' : 'rejected', note = '';
      if (ok) {
        const it = items[i];
        if (it) {
          const knew = it.dup;
          mark(it);
          if (it.dup && !knew) { draws[i](); return; } // 그 사이 똑같은 것이 생김: 알려 주고, 한 번 더 누르면 넣음
          delete it.keep; delete it.dup;
          if (JSON.stringify(it) !== first[i]) note = `사용자가 고침: ${[it.date, it.start ? `${it.start}-${it.end}` : '', it.title].filter(Boolean).join(' ')}`;
          Object.assign(changes[i], { title: it.title, date: it.date || undefined }, it.kind === 'event' ? { start: it.start || undefined, end: it.end || undefined } : {});
        }
        const err = B.apply(changes[i]);
        if (err) { state = 'failed'; note = err; }
      }
      decisions[i] = { state, note };
      const btns = $(`.pp-item[data-i="${i}"] .pp-btns`, el);
      btns.innerHTML = `<span class="pp-state ${state === 'ok' ? 'ok' : 'rej'}">${{ ok: '반영함', rejected: '거절함', failed: `실패: ${esc(note)}` }[state]}</span>`;
      for (const x of $$(`.pp-item[data-i="${i}"] :is(input, .ak-note button)`, el)) x.disabled = true;
      const note0 = $(`.pp-item[data-i="${i}"] .ak-note`, el);
      if (note0) note0.innerHTML = '';
      redrawAll();
      maybeResume();
    };
    for (const b of $$('[data-ok]', el)) b.onclick = () => decide(+b.dataset.ok, true);
    for (const b of $$('[data-no]', el)) b.onclick = () => decide(+b.dataset.no, false);
    $('[data-act="all-ok"]', el).onclick = () => changes.forEach((_, i) => { if (!(items[i] && items[i].dup)) decide(i, true); }); // 이미 있는 것은 하나씩 눌러야 들어감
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
        return `${what}: ${{ ok: `승인되어 반영됨${d.note ? ` (${d.note})` : ''}`, rejected: '사용자가 거절함', failed: `반영 실패 (${d.note})`, invalid: `형식 오류로 표시하지 못함 (${d.note})` }[d.state]}`;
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
        if (dropIfNarrowed()) { addBubble('note', '보낼 것을 줄여서, 앞의 대화는 AI에 다시 보내지 않았어요. 이어서 물어보면 새 대화로 시작해요.'); break; }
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
      const fail = addBubble('note error', `${esc(errorText(err))}${lastAsk ? `<div class="ai-fail"><button type="button" class="btn sm" data-act="free">${esc(appOf(cfg.app)[1])}에 물어보고 답 붙여넣기</button></div>` : ''}`);
      const again = lastAsk;
      if (again) $('[data-act="free"]', fail).onclick = () => submitFree(again.ask, again.items);
      // 실패한 사용자 메시지는 기록에서 빼서 다음 질문이 막히지 않게 함
      const last = convo.messages[convo.messages.length - 1];
      if (last && last.role === 'user' && !Array.isArray(last.content)) convo.messages.pop();
      if (last && last.role === 'user' && Array.isArray(last.content) && last.content.some((b) => b.type === 'text') && !last.content.some((b) => b.type === 'tool_result')) convo.messages.pop();
    } finally {
      setBusy(false);
    }
  }

  let lastAsk = null; // 연결이 안 되면 같은 질문을 무료 방식으로
  function submit(text) {
    const d = ensureDrawer();
    const ta = $('.ai-input textarea', d);
    const typed = ta.value.trim();
    const ask = typeof text === 'function' ? text : () => (text != null ? text.trim() : typed); // 함수면 보낼 때마다 지금 설정으로 다시 만듦
    const q = ask();
    if (!q || convo.busy) return;
    ta.value = '';
    if (getMode() === 'free') { submitFree(ask); return; }
    const chips = attached.map((x) => `<span class="ai-chip ${x.kind}">${esc(x.label)}</span>`).join('');
    const full = withAttached(q);
    lastAsk = { ask, items: attached };
    attached = []; drawAttach();
    addBubble('user', `${chips ? `<div class="ai-chips">${chips}</div>` : ''}${esc(q).replace(/\n/g, '<br>')}`);
    const content = [];
    if (dropIfNarrowed()) addBubble('note', '보낼 것을 줄여서, 앞의 대화는 빼고 새로 물어봐요.');
    if (convo.pending) {
      // 결정하지 않은 제안이 있으면 그 결과를 먼저 보냄
      content.push(...pendingResults('사용자가 결정하지 않고 새 메시지를 보냄'));
      closePending();
    }
    content.push({ type: 'text', text: `<schedule>\n${B.context()}\n</schedule>\n\n${full}` });
    convo.messages.push({ role: 'user', content });
    run();
  }

  function open(text, send = false) {
    const d = ensureDrawer();
    d.hidden = false;
    document.body.classList.add('ai-open');
    if (!$('.ai-msg', d)) renderEmpty();
    const ta = $('.ai-input textarea', d);
    if (text && send) submit(text);
    else { if (text) ta.value = typeof text === 'function' ? text() : text; ta.focus(); }
  }
  function close() {
    const d = ensureDrawer();
    d.hidden = true;
    document.body.classList.remove('ai-open');
  }
  function toggle() { const d = ensureDrawer(); if (d.hidden) open(); else close(); }

  /* ───────── 설정 탭 ───────── */
  function settingsUI(box) {
    const row = (key, label, desc, ctl) => `<div class="s-row" data-row="${key}"><div class="s-txt"><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</div><div class="s-ctl">${ctl}</div></div>`;
    const draw = () => {
      const mode = cfg.mode === 'key' ? 'key' : getMode(); // 고른 방식대로 칸을 보임 (키가 아직 없어도 키 칸)
      box.innerHTML = `<div class="s-list">
        ${row('aiMode', 'AI 쓰는 방법', '무료: ChatGPT 같은 AI 사이트를 열어 물어봐요 · 앱 안에서: Claude 키가 있으면 여기서 바로 답하고 일정도 넣어 줘요',
          `<span class="s-select"><select name="mode"><option value="free" ${mode === 'free' ? 'selected' : ''}>무료로 (AI 사이트 열기)</option><option value="key" ${mode === 'key' ? 'selected' : ''}>앱 안에서 바로 (키 필요)</option></select></span>`)}
        ${mode === 'free' ? row('aiApp', '무료로 물어볼 AI', '가입·키 없이 쓸 수 있어요', `<span class="s-select"><select name="app">${AI_APPS.map(([k, n]) => `<option value="${k}" ${appOf(cfg.app)[0] === k ? 'selected' : ''}>${n}</option>`).join('')}</select></span>`) : ''}
      </div>
      ${mode === 'free' ? '<p class="muted-s ai-keyhint">앱 안에서 바로 답을 받으려면 위에서 "앱 안에서 바로 (키 필요)"를 고르세요. 키를 넣는 칸이 나와요.</p>' : `
      <div class="section-label">앱 안에서 바로 (Claude)</div>
      <div class="s-list">
        ${row('aiKey', 'Claude API 키', `이 브라우저에만 저장돼요. 질문할 때 일정 정보(지난 3일~앞으로 4주)가 Anthropic으로 가고, 쓴 만큼 요금이 나와요. <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">키 만들기 ↗</a>`,
          `<input type="password" name="key" value="${esc(cfg.key)}" placeholder="sk-ant-..." autocomplete="off" spellcheck="false">`)}
        ${row('aiModel', '모델', '', `<span class="s-select"><select name="model">${MODELS.map(([id, l]) => `<option value="${id}" ${id === cfg.model ? 'selected' : ''}>${l}</option>`).join('')}</select></span>`)}
        ${row('aiBrief', '아침 브리핑', '그날 처음 열 때 오늘 일정을 정리해 줘요 (하루 한 번, 요청 1회 요금)', `<label class="s-toggle"><input type="checkbox" name="brief" ${cfg.brief === true ? 'checked' : ''}><span></span></label>`)}
      </div>
      <div class="modal-actions" style="margin-top:8px">
        <button class="btn" data-act="test">연결 확인</button>
        <button class="btn danger" data-act="remove" ${cfg.key ? '' : 'disabled'}>키 지우기</button>
        <span class="ai-test muted-s"></span>
        <span class="spacer"></span>
        <button class="btn primary" data-act="save">키 저장</button>
      </div>`}`;
      const f = (n) => $(`[name="${n}"]`, box);
      const status = $('.ai-test', box);
      f('mode').onchange = (e) => { setMode(e.target.value); draw(); if (e.target.value === 'key' && !cfg.key) { $('.ai-test', box).textContent = '키를 넣고 "키 저장"을 눌러 주세요'; f('key').focus(); } };
      if (mode === 'free') {
        f('app').onchange = (e) => { cfg = Object.assign({}, cfg, { app: e.target.value }); saveCfg(cfg); const d = $('#ai-drawer'); if (d && !$('.ai-msg', d)) renderEmpty(); };
        return;
      }
      if (f('app')) f('app').onchange = (e) => { cfg = Object.assign({}, cfg, { app: e.target.value }); saveCfg(cfg); const d = $('#ai-drawer'); if (d && !$('.ai-msg', d)) renderEmpty(); };
      f('brief').onchange = (e) => { cfg = Object.assign({}, cfg, { brief: e.target.checked }); saveCfg(cfg); };
      f('model').onchange = (e) => { cfg = Object.assign({}, cfg, { model: e.target.value }); saveCfg(cfg); };
      $('[data-act="save"]', box).onclick = () => {
        const key = f('key').value.trim();
        cfg = Object.assign({}, cfg, { key, model: f('model').value, brief: f('brief').checked, mode: key ? 'key' : cfg.mode });
        saveCfg(cfg);
        if (!$('#ai-drawer') || !$('.ai-msg', $('#ai-drawer'))) renderEmpty();
        draw();
        $('.ai-test', box).textContent = key ? '저장했어요. 이제 앱 안에서 바로 답해요' : '저장했습니다';
      };
      $('[data-act="remove"]', box).onclick = () => {
        cfg = Object.assign({}, cfg, { key: '', mode: 'free' });
        saveCfg(cfg);
        renderEmpty();
        draw();
        $('.ai-test', box).textContent = '키를 지웠어요. 무료로 쓰는 방법으로 바꿨어요';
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
          status.textContent = `연결됨 ✓ ${msg.model} 응답: "${text.slice(0, 20)}" ("키 저장"을 눌러 주세요)`;
        } catch (err) {
          status.textContent = errorText(err);
        }
      };
    };
    draw();
  }

  /* ───────── 아침 브리핑 (하루 한 번) ───────── */
  const BRIEF_KEY = 'schedule.aiBrief';
  const BRIEF_PROMPT = '오늘의 아침 브리핑을 해줘. 오늘 일정과 할 일을 시간순으로 짧게 정리하고, 겹치거나 빠듯한 곳, 이동이 필요한 곳, 미리 챙길 것을 알려줘. 일정 변경 제안은 꼭 필요할 때만 해줘.';
  function maybeBrief() {
    if (getMode() !== 'key' || cfg.brief !== true) return;
    const n = new Date();
    const today = `${n.getFullYear()}-${n.getMonth() + 1}-${n.getDate()}`;
    if (localStorage.getItem(BRIEF_KEY) === today) return;
    localStorage.setItem(BRIEF_KEY, today);
    open(BRIEF_PROMPT, true);
  }

  if ($('#btn-ai')) acceptDrops($('#btn-ai')); // 창이 할 일 칸을 가려도, 닫고 버튼에 놓으면 됨
  window.ScheduleAI = { open, close, toggle, settingsUI, maybeBrief, attach, getMode, setMode };
})();
