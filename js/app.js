/* 나의 일정: 대시보드 · 빠른 입력 · 커맨드 바 */
(function () {
  'use strict';

  const P = window.QuickParser;
  const K = window.Korean;
  const S = window.ScheduleSync;
  const ICS = window.ICS;
  const { pad, ymd, parseYmd, addDays, toHM, toMin, formatDateKo, WD_NAMES } = P.util;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  const STORE_KEY = 'schedule.v1';
  const HOUR_PX = 48;
  const SNAP = 15;
  const COLORS = ['#4c6ef5', '#2f9e44', '#f08c00', '#e03131', '#7048e8', '#0c8599', '#868e96'];
  const PANEL_META = {
    calendar: { name: '달력' },
    timeline: { name: '타임라인' },
    tasks: { name: '할 일' },
  };
  const WIDTHS = [
    { v: 3, label: '1/4' }, { v: 4, label: '1/3' }, { v: 6, label: '1/2' },
    { v: 8, label: '2/3' }, { v: 9, label: '3/4' }, { v: 12, label: '전체' },
  ];
  const PRESETS = {
    '기본': [['calendar', 6, true], ['timeline', 3, true, 1], ['tasks', 3, true]],
    '한 주 보기': [['timeline', 9, true, 7], ['tasks', 3, true], ['calendar', 6, false]],
    '하루 집중': [['timeline', 8, true, 1], ['tasks', 4, true], ['calendar', 6, false]],
    '달력 크게': [['calendar', 9, true], ['timeline', 3, true, 1], ['tasks', 3, false]],
    '할 일 중심': [['tasks', 6, true], ['timeline', 3, true, 1], ['calendar', 3, true]],
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const todayStr = () => ymd(new Date());
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isComposing = (e) => e.isComposing || e.keyCode === 229;

  /* ───────── 상태 ───────── */
  function presetLayout(name) {
    return { panels: PRESETS[name].map(([id, width, visible, days]) => (days ? { id, width, visible, days } : { id, width, visible })) };
  }

  // 사용자가 직접 만들고 고칠 수 있는 항목 (설정 → 항목)
  function defaultProps() {
    return [
      { id: 'tag', name: '태그', type: 'multi', options: [
        { id: 'work', label: '업무', color: COLORS[0] },
        { id: 'personal', label: '개인', color: COLORS[1] },
        { id: 'family', label: '가족', color: COLORS[2] },
        { id: 'health', label: '운동', color: COLORS[5] },
      ] },
      { id: 'prio', name: '우선순위', type: 'select', options: [
        { id: 'high', label: '높음', color: COLORS[3] },
        { id: 'mid', label: '보통', color: COLORS[2] },
        { id: 'low', label: '낮음', color: COLORS[6] },
      ] },
    ];
  }

  function defaultTemplates() {
    const it = (title, start, end, color, props = {}) => ({ title, start, end, location: '', color, memo: '', props });
    return [
      { id: uid(), name: '평일 루틴', items: [
        it('아침 운동', '07:00', '08:00', COLORS[1], { tag: ['health'] }),
        it('집중 업무', '09:00', '12:00', COLORS[0], { tag: ['work'] }),
        it('점심', '12:00', '13:00', COLORS[2]),
        it('업무', '13:00', '18:00', COLORS[0], { tag: ['work'] }),
        it('독서', '21:00', '22:00', COLORS[4], { tag: ['personal'] }),
      ] },
      { id: uid(), name: '주말 루틴', items: [
        it('늦은 아침', '10:00', '11:00', COLORS[2]),
        it('가족 시간', '14:00', '17:00', COLORS[2], { tag: ['family'] }),
        it('다음 주 계획', '20:00', '20:30', COLORS[4], { tag: ['personal'] }),
      ] },
    ];
  }

  function defaultSettings() {
    // smallHour: 숫자만 쓴 1~6시를 오전('am')/오후('pm')로, notify: 시작 몇 분 전 알림 (0=끔)
    return { showHolidays: true, lunar: 'some', weekStart: 0, dayStartHour: 8, theme: 'system', smallHour: 'am', notify: 10, nowLine: false };
  }

  // 처음 여는 사람은 빈 상태로 시작 (예시는 Ctrl+K → "예시 데이터 넣기")
  function emptyState() {
    return {
      version: 1, events: [], tasks: [],
      props: defaultProps(), templates: defaultTemplates(), settings: defaultSettings(), layout: presetLayout('기본'),
      trash: [], tomb: {}, metaU: 0,
    };
  }

  function seed() {
    const t = todayStr();
    const d = (n) => ymd(addDays(parseYmd(t), n));
    const ev = (title, date, start, end, location, color, props = {}) => ({ id: uid(), title, date, start, end, location, color, memo: '', props });
    return {
      version: 1,
      events: [
        ev('팀 회의', t, '09:00', '10:00', '회의실 A', COLORS[0], { tag: ['work'], prio: 'high' }),
        ev('민수랑 점심', t, '12:30', '13:30', '강남역', COLORS[2], { tag: ['personal'] }),
        ev('디자인 리뷰', t, '14:00', '15:30', '', COLORS[4], { tag: ['work'] }),
        ev('고객 통화', t, '14:30', '15:00', '', COLORS[5], { tag: ['work'], prio: 'mid' }),
        ev('헬스', t, '19:00', '20:00', '', COLORS[1], { tag: ['health'] }),
        ev('치과 예약', d(1), '15:00', '16:00', '연세치과', COLORS[3], { prio: 'high' }),
        ev('가족 모임', d(3), null, null, '', COLORS[5], { tag: ['family'] }),
        ev('프로젝트 마감', d(6), null, null, '', COLORS[3], { tag: ['work'], prio: 'high' }),
        Object.assign(ev('주간 회고', t, '17:00', '17:30', '', COLORS[4], { tag: ['work'] }), { repeat: { freq: 'weekly', interval: 1, days: [parseYmd(t).getDay()] }, exdates: [] }),
      ],
      tasks: [
        { id: uid(), title: '보고서 초안 작성', done: false, date: t, memo: '', props: { tag: ['work'], prio: 'high' } },
        { id: uid(), title: '장보기 목록 정리', done: false, date: null, memo: '', props: { tag: ['family'] } },
        { id: uid(), title: '여행 숙소 알아보기', done: false, date: d(2), memo: '', props: { tag: ['personal'], prio: 'low' } },
        { id: uid(), title: '책 반납', done: true, date: null, memo: '', props: {} },
      ],
      props: defaultProps(),
      templates: defaultTemplates(),
      settings: defaultSettings(),
      layout: presetLayout('기본'),
    };
  }

  function normalize(s) {
    s.events = Array.isArray(s.events) ? s.events : [];
    s.tasks = Array.isArray(s.tasks) ? s.tasks : [];
    if (!Array.isArray(s.props)) s.props = defaultProps();
    if (!Array.isArray(s.templates)) s.templates = defaultTemplates();
    s.settings = Object.assign(defaultSettings(), s.settings || {});
    s.trash = Array.isArray(s.trash) ? s.trash : [];
    s.tomb = s.tomb && typeof s.tomb === 'object' ? s.tomb : {};
    // 휴지통은 30일 지나면 비움
    const keepFrom = Date.now() - 30 * 86400000;
    s.trash = s.trash.filter((t) => t && t.item && t.at >= keepFrom);
    const panels = (s.layout && Array.isArray(s.layout.panels)) ? s.layout.panels.filter((p) => PANEL_META[p.id]) : [];
    for (const id of Object.keys(PANEL_META)) {
      if (!panels.find((p) => p.id === id)) panels.push({ id, width: 4, visible: true });
    }
    const tl = panels.find((p) => p.id === 'timeline');
    if (![1, 3, 7].includes(tl.days)) tl.days = 1;
    s.layout = { panels };
    return s;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalize(JSON.parse(raw));
    } catch (e) { /* 손상된 데이터는 무시하고 빈 상태로 시작 */ }
    return emptyState();
  }

  let state = load();
  const ui = {
    selectedDate: todayStr(),
    viewMonth: todayStr().slice(0, 7),
    taskFilter: 'all',
    tlScroll: null,
    quickType: null,
    openTasks: new Set(), // 세부 항목을 펼친 할 일
  };

  /* 되돌리기 기록은 새로고침해도 남도록 저장 (최근 40개, 약 2MB까지) */
  const UNDO_KEY = 'schedule.undo';
  const undoStack = (() => {
    try { const a = JSON.parse(localStorage.getItem(UNDO_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  })();
  function saveUndo() {
    while (undoStack.length > 40) undoStack.shift();
    let total = undoStack.reduce((n, x) => n + x.length, 0);
    while (total > 2e6 && undoStack.length > 1) total -= undoStack.shift().length;
    try { localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack)); } catch (e) { undoStack.splice(0, undoStack.length - 5); }
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { toast('저장 공간이 부족합니다. 백업을 내보낸 뒤 휴지통을 비워 주세요'); }
    syncSoon();
  }

  // opts.noTrash: 일정↔할 일 바꾸기처럼 지운 게 아니면 휴지통에 넣지 않음
  function mutate(label, fn, opts = {}) {
    const beforeStr = JSON.stringify(state);
    const before = JSON.parse(beforeStr);
    undoStack.push(beforeStr);
    fn(state);
    const now = Date.now();
    // 지운 일정·할 일은 휴지통으로
    const removed = opts.noTrash ? [] : S.removedItems(before, state);
    if (removed.length) state.trash = [...removed.map((r) => Object.assign(r, { at: now })), ...state.trash].slice(0, 300);
    S.stamp(before, state, now);
    saveUndo();
    save();
    render();
    if (label) toast(label, true);
  }

  function undo() {
    const prev = undoStack.pop();
    if (!prev) { toast('되돌릴 작업이 없습니다'); return; }
    const cur = state;
    const restored = normalize(JSON.parse(prev));
    // 되돌린 결과도 "새 변경"으로 기록해야 다른 기기에 전달됨
    restored.tomb = Object.assign({}, cur.tomb, restored.tomb);
    restored.layout = restored.layout || cur.layout;
    S.stamp(cur, restored, Date.now());
    state = restored;
    saveUndo();
    save();
    render();
    toast('되돌렸습니다');
  }

  const findEvent = (s, id) => s.events.find((e) => e.id === id);
  const findTask = (s, id) => s.tasks.find((t) => t.id === id);

  /* ───────── 사용자 정의 항목 ───────── */
  const PROP_TYPES = { select: '하나 고르기', multi: '여러 개 고르기', text: '글자', check: '체크' };
  const hasValue = (v) => v != null && v !== '' && v !== false && !(Array.isArray(v) && !v.length);

  function propChips(item) {
    const out = [];
    for (const p of state.props) {
      const v = item.props && item.props[p.id];
      if (!hasValue(v)) continue;
      if (p.type === 'select' || p.type === 'multi') {
        for (const oid of [].concat(v)) {
          const o = p.options.find((x) => x.id === oid);
          if (o) out.push(`<span class="pchip" style="--c:${o.color}" title="${esc(p.name)}">${esc(o.label)}</span>`);
        }
      } else if (p.type === 'check') {
        out.push(`<span class="pchip" style="--c:#868e96">✓ ${esc(p.name)}</span>`);
      } else {
        out.push(`<span class="pchip plain" title="${esc(p.name)}">${esc(v)}</span>`);
      }
    }
    return out.join('');
  }

  function propSearchText(item) {
    const out = [];
    for (const p of state.props) {
      const v = item.props && item.props[p.id];
      if (!hasValue(v)) continue;
      if (p.type === 'select' || p.type === 'multi') {
        for (const oid of [].concat(v)) { const o = p.options.find((x) => x.id === oid); if (o) out.push(o.label); }
      } else if (p.type === 'check') out.push(p.name);
      else out.push(String(v));
    }
    return out.join(' ');
  }

  function propFields(item) {
    const vals = item.props || {};
    return state.props.map((p) => {
      const v = vals[p.id];
      if (p.type === 'select' || p.type === 'multi') {
        const on = [].concat(v || []);
        return `<div class="field"><span>${esc(p.name)}</span><div class="opt-chips" data-prop="${p.id}" data-type="${p.type}">
          ${p.options.map((o) => `<button type="button" class="ochip ${on.includes(o.id) ? 'on' : ''}" data-o="${o.id}" style="--c:${o.color}">${esc(o.label)}</button>`).join('') || '<span class="muted-s">선택지가 없습니다 (설정 → 항목)</span>'}
        </div></div>`;
      }
      if (p.type === 'check') {
        return `<label class="check"><input type="checkbox" data-prop="${p.id}" ${v ? 'checked' : ''}> ${esc(p.name)}</label>`;
      }
      return `<label class="field"><span>${esc(p.name)}</span><input type="text" data-prop="${p.id}" value="${esc(v || '')}"></label>`;
    }).join('');
  }

  function bindPropFields(m) {
    for (const box of $$('.opt-chips', m)) {
      for (const b of $$('.ochip', box)) {
        b.onclick = () => {
          if (box.dataset.type === 'select') $$('.ochip', box).forEach((x) => { if (x !== b) x.classList.remove('on'); });
          b.classList.toggle('on');
        };
      }
    }
  }

  function readPropFields(m) {
    const props = {};
    for (const box of $$('.opt-chips', m)) {
      const on = $$('.ochip.on', box).map((b) => b.dataset.o);
      props[box.dataset.prop] = box.dataset.type === 'select' ? (on[0] || null) : on;
    }
    for (const inp of $$('input[data-prop]', m)) {
      props[inp.dataset.prop] = inp.type === 'checkbox' ? inp.checked : inp.value.trim();
    }
    return props;
  }

  /* ───────── 템플릿 ───────── */
  function applyTemplate(tid, date) {
    const tpl = state.templates.find((t) => t.id === tid);
    if (!tpl) return;
    mutate(`"${tpl.name}"을 ${formatDateKo(date)}에 적용했습니다 (${tpl.items.length}개)`, (s) => {
      for (const it of tpl.items) s.events.push(Object.assign(JSON.parse(JSON.stringify(it)), { id: uid(), date }));
    });
  }

  function saveDayAsTemplate(date, name) {
    const items = timedOn(date).map((e) => ({
      title: e.title, start: e.start, end: e.end, location: e.location || '', color: e.color, memo: e.memo || '',
      props: JSON.parse(JSON.stringify(e.props || {})),
    }));
    if (!items.length) { toast('이 날에는 시간이 정해진 일정이 없습니다'); return false; }
    mutate(`"${name}" 템플릿을 저장했습니다 (${items.length}개)`, (s) => s.templates.push({ id: uid(), name, items }));
    return true;
  }

  function templatesUI(box, onDone) {
    const draw = () => {
      box.innerHTML = `
        <div class="section-label">${formatDateKo(ui.selectedDate)}에 적용하기</div>
        ${state.templates.map((t) => `
          <div class="tpl-row" data-id="${t.id}">
            <div class="tpl-main">
              <input class="tpl-name" type="text" value="${esc(t.name)}" aria-label="템플릿 이름">
              <div class="tpl-sum">${t.items.map((i) => `${esc(i.start)} ${esc(i.title)}`).join(' · ')}</div>
            </div>
            <button class="btn sm primary" data-act="apply">적용</button>
            <button class="btn sm ghost danger" data-act="del" title="삭제">삭제</button>
          </div>`).join('') || '<p class="muted-s">저장된 템플릿이 없습니다.</p>'}
        <div class="section-label" style="margin-top:14px">선택한 날을 템플릿으로 저장</div>
        <div class="tpl-save">
          <input type="text" placeholder="템플릿 이름 (예: 월요일 루틴)" aria-label="새 템플릿 이름">
          <button class="btn sm">저장</button>
        </div>`;
      for (const row of $$('.tpl-row', box)) {
        const id = row.dataset.id;
        $('[data-act="apply"]', row).onclick = () => { applyTemplate(id, ui.selectedDate); onDone && onDone(); };
        $('[data-act="del"]', row).onclick = () => { mutate('템플릿을 삭제했습니다', (s) => { s.templates = s.templates.filter((t) => t.id !== id); }); draw(); };
        $('.tpl-name', row).onchange = (e) => {
          const name = e.target.value.trim();
          if (name) mutate(null, (s) => { const t = s.templates.find((x) => x.id === id); if (t) t.name = name; });
        };
      }
      const inp = $('.tpl-save input', box);
      const doSave = () => {
        const name = inp.value.trim() || `${formatDateKo(ui.selectedDate)} 루틴`;
        if (saveDayAsTemplate(ui.selectedDate, name)) draw();
      };
      $('.tpl-save button', box).onclick = doSave;
      inp.onkeydown = (e) => { if (e.key === 'Enter' && !isComposing(e)) { e.preventDefault(); e.stopPropagation(); doSave(); } };
    };
    draw();
  }

  function openTemplates() {
    openModal('<h3>하루 템플릿</h3><div class="tpl-box"></div><div class="modal-actions"><span class="spacer"></span><button class="btn" data-act="close">닫기</button></div>', (m) => {
      templatesUI($('.tpl-box', m), closeModal);
      $('[data-act="close"]', m).onclick = closeModal;
    });
  }

  /* ───────── 설정 ───────── */
  const SETTINGS_TABS = { props: '항목', templates: '템플릿', display: '표시·알림', data: '백업·동기화', ai: 'AI 연결' };

  function propsUI(box) {
    const draw = () => {
      box.innerHTML = `
        <p class="muted-s" style="margin-top:0">일정과 할 일에 붙일 항목을 마음대로 만드세요. 예: 태그, 우선순위, 상태, 준비물, 함께하는 사람</p>
        ${state.props.map((p, i) => `
          <div class="prop-card" data-i="${i}">
            <div class="prop-head">
              <input class="pname" type="text" value="${esc(p.name)}" aria-label="항목 이름">
              <select class="ptype" aria-label="종류">${Object.entries(PROP_TYPES).map(([k, v]) => `<option value="${k}" ${k === p.type ? 'selected' : ''}>${v}</option>`).join('')}</select>
              <button class="nav-btn" data-mv="-1" ${i === 0 ? 'disabled' : ''} title="위로">↑</button>
              <button class="nav-btn" data-mv="1" ${i === state.props.length - 1 ? 'disabled' : ''} title="아래로">↓</button>
              <button class="btn sm ghost danger" data-act="del">삭제</button>
            </div>
            ${p.type === 'select' || p.type === 'multi' ? `
              <div class="opt-edit">
                ${p.options.map((o, j) => `
                  <span class="opt-pill" data-j="${j}">
                    <button class="odot" style="--c:${o.color}" title="색 바꾸기" aria-label="색 바꾸기"></button>
                    <input class="olabel" type="text" value="${esc(o.label)}" aria-label="선택지 이름">
                    <button class="ox" title="선택지 삭제" aria-label="선택지 삭제">×</button>
                  </span>`).join('')}
                <button class="btn sm ghost" data-act="addopt">+ 선택지</button>
              </div>` : ''}
          </div>`).join('')}
        <button class="btn sm" data-act="addprop">+ 항목 추가</button>`;

      const change = (label, fn) => { mutate(label, fn); draw(); };
      for (const card of $$('.prop-card', box)) {
        const i = +card.dataset.i;
        $('.pname', card).onchange = (e) => { const v = e.target.value.trim(); if (v) change(null, (s) => { s.props[i].name = v; }); };
        $('.ptype', card).onchange = (e) => change(null, (s) => {
          const p = s.props[i]; p.type = e.target.value;
          if ((p.type === 'select' || p.type === 'multi') && !Array.isArray(p.options)) p.options = [];
          // 기존 값 형태를 새 종류에 맞춤
          for (const item of [...s.events, ...s.tasks]) {
            if (!item.props || !(p.id in item.props)) continue;
            const v = item.props[p.id];
            if (p.type === 'multi') item.props[p.id] = [].concat(v || []).filter((x) => typeof x === 'string' && p.options.some((o) => o.id === x));
            else if (p.type === 'select') item.props[p.id] = Array.isArray(v) ? (v[0] || null) : (p.options.some((o) => o.id === v) ? v : null);
            else delete item.props[p.id];
          }
        });
        $('[data-act="del"]', card).onclick = () => change(`"${state.props[i].name}" 항목을 삭제했습니다`, (s) => { s.props.splice(i, 1); });
        for (const b of $$('[data-mv]', card)) b.onclick = () => change(null, (s) => { const j = i + +b.dataset.mv; [s.props[i], s.props[j]] = [s.props[j], s.props[i]]; });
        const add = $('[data-act="addopt"]', card);
        if (add) add.onclick = () => change(null, (s) => { const p = s.props[i]; p.options.push({ id: uid(), label: '새 선택지', color: COLORS[p.options.length % COLORS.length] }); });
        for (const pill of $$('.opt-pill', card)) {
          const j = +pill.dataset.j;
          $('.odot', pill).onclick = () => change(null, (s) => { const o = s.props[i].options[j]; o.color = COLORS[(COLORS.indexOf(o.color) + 1) % COLORS.length]; });
          $('.olabel', pill).onchange = (e) => { const v = e.target.value.trim(); if (v) change(null, (s) => { s.props[i].options[j].label = v; }); };
          $('.ox', pill).onclick = () => change(null, (s) => { s.props[i].options.splice(j, 1); });
        }
      }
      $('[data-act="addprop"]', box).onclick = () => change(null, (s) => {
        s.props.push({ id: uid(), name: '새 항목', type: 'select', options: [{ id: uid(), label: '선택지 1', color: COLORS[0] }] });
      });
    };
    draw();
  }

  function displayUI(box) {
    const st = state.settings;
    box.innerHTML = `
      <label class="check"><input type="checkbox" name="showHolidays" ${st.showHolidays ? 'checked' : ''}> 한국 공휴일·대체공휴일 표시</label>
      <label class="field"><span>음력 표시</span>
        <select name="lunar">
          <option value="off" ${st.lunar === 'off' ? 'selected' : ''}>표시 안 함</option>
          <option value="some" ${st.lunar === 'some' ? 'selected' : ''}>음력 1일·15일만</option>
          <option value="all" ${st.lunar === 'all' ? 'selected' : ''}>매일</option>
        </select>
        ${K.supportsLunar ? '' : '<span class="muted-s">이 브라우저는 음력 계산을 지원하지 않습니다</span>'}
      </label>
      <label class="field"><span>한 주의 시작</span>
        <select name="weekStart">
          <option value="0" ${st.weekStart === 0 ? 'selected' : ''}>일요일</option>
          <option value="1" ${st.weekStart === 1 ? 'selected' : ''}>월요일</option>
        </select>
      </label>
      <label class="check"><input type="checkbox" name="nowLine" ${st.nowLine ? 'checked' : ''}> 타임라인에 현재 시각 선(빨간 줄) 표시</label>
      <label class="field"><span>타임라인을 열 때 보이는 시각</span>
        <select name="dayStartHour">${[5, 6, 7, 8, 9, 10].map((h) => `<option value="${h}" ${st.dayStartHour === h ? 'selected' : ''}>${h}시부터</option>`).join('')}</select>
      </label>
      <label class="field"><span>화면 테마</span>
        <select name="theme">
          <option value="system" ${st.theme === 'system' ? 'selected' : ''}>컴퓨터 설정 따르기</option>
          <option value="light" ${st.theme === 'light' ? 'selected' : ''}>밝게</option>
          <option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>어둡게 (다크 모드)</option>
        </select>
      </label>
      <label class="field"><span>빠른 입력에서 숫자만 쓴 1~6시 ("3시 기상", "3시 회의")</span>
        <select name="smallHour">
          <option value="am" ${st.smallHour === 'am' ? 'selected' : ''}>오전으로 (3시 → 03:00)</option>
          <option value="pm" ${st.smallHour === 'pm' ? 'selected' : ''}>오후로 (3시 → 15:00)</option>
        </select>
      </label>
      <label class="field"><span>일정 시작 전 알림</span>
        <select name="notify">${[[0, '알리지 않음'], [5, '5분 전'], [10, '10분 전'], [15, '15분 전'], [30, '30분 전'], [60, '1시간 전']]
          .map(([v, l]) => `<option value="${v}" ${st.notify === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </label>
      <div class="notify-perm muted-s"></div>`;
    const f = (n) => $(`[name="${n}"]`, box);
    f('theme').onchange = (e) => { mutate(null, (s) => { s.settings.theme = e.target.value; }); applyTheme(); };
    f('smallHour').onchange = (e) => mutate(null, (s) => { s.settings.smallHour = e.target.value; });
    const permBox = $('.notify-perm', box);
    const drawPerm = () => {
      if (!('Notification' in window)) { permBox.textContent = '이 브라우저는 알림을 지원하지 않아 화면 안 알림만 표시됩니다.'; return; }
      const p = Notification.permission;
      permBox.innerHTML = p === 'granted' ? '컴퓨터 알림 허용됨 ✓ (이 앱이 열려 있을 때 알립니다)'
        : p === 'denied' ? '브라우저에서 알림이 차단되어 화면 안 알림만 표시됩니다. 주소창 왼쪽 자물쇠에서 허용할 수 있습니다.'
          : '<button class="btn sm" data-act="perm">컴퓨터 알림 허용하기</button> 허용하지 않으면 화면 안에서만 알립니다.';
      const b = $('[data-act="perm"]', permBox);
      if (b) b.onclick = async () => { try { await Notification.requestPermission(); } catch (e) { /* 무시 */ } drawPerm(); };
    };
    drawPerm();
    f('notify').onchange = (e) => mutate(null, (s) => { s.settings.notify = +e.target.value; });
    f('nowLine').onchange = (e) => mutate(null, (s) => { s.settings.nowLine = e.target.checked; });
    f('showHolidays').onchange = (e) => mutate(null, (s) => { s.settings.showHolidays = e.target.checked; });
    f('lunar').onchange = (e) => mutate(null, (s) => { s.settings.lunar = e.target.value; });
    f('weekStart').onchange = (e) => mutate(null, (s) => { s.settings.weekStart = +e.target.value; });
    f('dayStartHour').onchange = (e) => { ui.tlScroll = null; mutate(null, (s) => { s.settings.dayStartHour = +e.target.value; }); };
  }

  const SETTINGS_RENDER = { props: propsUI, templates: (box) => templatesUI(box, closeModal), display: displayUI, data: dataUI, ai: (box) => window.ScheduleAI.settingsUI(box) };

  /* 설정 → 백업·동기화 */
  function dataUI(box) {
    const c = syncCfg;
    box.innerHTML = `
      <div class="section-label">백업 (파일로 저장 · 불러오기)</div>
      <div class="btn-row">
        <button class="btn sm" data-act="export">백업 파일 저장</button>
        <button class="btn sm" data-act="import">백업 파일 불러오기</button>
        <button class="btn sm ghost" data-act="trash">휴지통 (${state.trash.length})</button>
      </div>
      <p class="muted-s">${lastBackupText()}</p>

      <div class="section-label">다른 달력과 주고받기 (.ics)</div>
      <div class="btn-row">
        <button class="btn sm" data-act="ics-export">.ics로 내보내기</button>
        <button class="btn sm" data-act="ics-import">.ics 가져오기</button>
      </div>
      <p class="muted-s">구글 캘린더: 설정 → 가져오기·내보내기에서 .ics를 받거나 올릴 수 있습니다. 네이버·애플 캘린더도 .ics를 지원합니다.</p>

      <div class="section-label">기기 간 동기화 (GitHub 비공개 저장소)</div>
      <p class="muted-s" style="margin-top:0">휴대폰과 PC가 같은 저장소의 파일 하나를 함께 씁니다. 비공개 저장소라 다른 사람은 볼 수 없습니다.
        <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">토큰 만들기</a>: 저장소 하나만 고르고 Contents 권한을 "Read and write"로 주세요.</p>
      <div class="field-row">
        <label class="field"><span>저장소 (아이디/이름)</span><input type="text" name="repo" value="${esc(c.repo || '')}" placeholder="myname/schedule" spellcheck="false"></label>
        <label class="field"><span>브랜치</span><input type="text" name="branch" value="${esc(c.branch || 'data')}" spellcheck="false"></label>
      </div>
      <label class="field"><span>GitHub 토큰 (이 브라우저에만 저장)</span><input type="password" name="token" value="${esc(c.token || '')}" placeholder="github_pat_..." autocomplete="off" spellcheck="false"></label>
      <div class="modal-actions" style="margin-top:4px">
        <button class="btn sm" data-act="sync-save">저장하고 동기화</button>
        <button class="btn sm danger" data-act="sync-off" ${c.token ? '' : 'disabled'}>동기화 끄기</button>
        <span class="sync-msg muted-s">${esc(syncStatus.text)}</span>
      </div>`;
    const f = (n) => $(`[name="${n}"]`, box);
    $('[data-act="export"]', box).onclick = exportBackup;
    $('[data-act="import"]', box).onclick = importBackup;
    $('[data-act="trash"]', box).onclick = () => { closeModal(); openTrash(); };
    $('[data-act="ics-export"]', box).onclick = exportICS;
    $('[data-act="ics-import"]', box).onclick = importICS;
    $('[data-act="sync-save"]', box).onclick = async () => {
      const repo = f('repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !f('token').value.trim()) { $('.sync-msg', box).textContent = '저장소(아이디/이름)와 토큰을 입력해 주세요'; return; }
      syncCfg = { repo, branch: f('branch').value.trim() || 'data', token: f('token').value.trim(), path: 'schedule.json' };
      localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
      $('.sync-msg', box).textContent = '확인 중…';
      try {
        const info = await S.GitHubStore(syncCfg).check();
        if (!info.private) toast('주의: 공개 저장소입니다. 일정이 다른 사람에게 보일 수 있습니다');
        await syncNow();
      } catch (e) { setSyncStatus(`연결 실패: ${syncErrorText(e)}`, 'err'); }
      $('.sync-msg', box).textContent = syncStatus.text;
    };
    $('[data-act="sync-off"]', box).onclick = () => {
      syncCfg = {};
      localStorage.removeItem(SYNC_KEY);
      setSyncStatus('', 'off');
      dataUI(box);
    };
  }

  function openSettings(tab = 'props') {
    openModal(`
      <h3>설정</h3>
      <div class="tabs">${Object.entries(SETTINGS_TABS).map(([k, v]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${v}</button>`).join('')}</div>
      <div class="tab-body"></div>
      <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">완료</button></div>`, (m) => {
      m.classList.add('wide');
      const body = $('.tab-body', m);
      const show = (k) => {
        $$('.tabs button', m).forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
        SETTINGS_RENDER[k](body);
      };
      for (const b of $$('.tabs button', m)) b.onclick = () => show(b.dataset.tab);
      $('[data-act="close"]', m).onclick = closeModal;
      show(tab);
    }, { focus: false });
  }

  function goDate(date) {
    ui.selectedDate = date;
    ui.viewMonth = date.slice(0, 7);
    ui.tlScroll = null;
    render();
  }

  // 날짜의 일정 (반복 일정은 그 날짜의 회차로 펼침: date=회차 날짜, seriesDate=시작일)
  // 여러 날 일정 (시작일과 끝나는 날이 다름)
  const isMulti = (e) => !!(e.endDate && e.endDate > e.date);
  const shiftYmd = (s, n) => ymd(addDays(parseYmd(s), n));
  const dayDiff = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);

  // 날짜에 걸친 일정 (반복 일정은 그 회차로 펼침: date=회차 시작일, seriesDate=반복 시작일)
  // 정렬: 여러 날 → 종일 → 시간순
  function eventsOn(date) {
    const out = [];
    for (const e of state.events) {
      const start = K.occurrenceStart(e, date);
      if (start == null) continue;
      if (!e.repeat) { out.push(e); continue; }
      const span = K.spanDays(e);
      out.push(Object.assign({}, e, { date: start, seriesDate: e.date, endDate: span ? shiftYmd(start, span) : e.endDate || null }));
    }
    const rank = (e) => (isMulti(e) ? -2 : e.start ? toMin(e.start) : -1);
    return out.sort((a, b) => rank(a) - rank(b));
  }

  // 그날 시간표(타임라인)에 놓이는 일정: 하루짜리 시간 일정
  const timedOn = (date) => eventsOn(date).filter((e) => e.start && !isMulti(e));

  // 오늘 이후 가장 가까운 회차 시작일 (없으면 null)
  function nextOccurrence(e, from = todayStr(), days = 800) {
    if (!e.repeat) return e.date;
    const start = from > e.date ? from : e.date;
    for (let i = 0; i < days; i++) {
      const ds = ymd(addDays(parseYmd(start), i));
      if (e.repeat.until && ds > e.repeat.until) return null;
      if (K.startsOn(e, ds)) return ds;
    }
    return null;
  }

  // 여러 날 일정의 기간 표시 (예: 12/24 15:00 → 12/26 11:00)
  function spanLabel(e) {
    const md = (s) => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
    return `${md(e.date)}${e.start ? ` ${e.start}` : ''} → ${md(e.endDate)}${e.start && e.end ? ` ${e.end}` : ''}`;
  }

  // 대략적인 소요 시간 텍스트에 쓰는 사람용 날짜 범위 (예: 12월 24일 (목) ~ 12월 26일 (토))
  const rangeKo = (a, b) => (b && b > a ? `${formatDateKo(a)} ~ ${formatDateKo(b)}` : formatDateKo(a));

  // 입력 문장 해석 (설정 반영)
  const parseText = (v, baseDate = ui.selectedDate) => P.parse(v, { baseDate, smallHourPm: state.settings.smallHour !== 'am' });

  /* ───────── 렌더링 ───────── */
  function render() {
    applyTheme();
    const board = $('#board');
    board.innerHTML = '';
    const welcome = welcomeCard();
    if (welcome) board.appendChild(welcome);
    const visible = state.layout.panels.filter((p) => p.visible);
    if (!visible.length) {
      board.innerHTML = `<div class="empty-board"><div><p>보이는 패널이 없습니다.</p><button class="btn" id="empty-layout">화면 배치 열기</button></div></div>`;
      $('#empty-layout').onclick = openLayoutModal;
      return;
    }
    for (const p of visible) {
      const sec = document.createElement('section');
      sec.className = `panel panel-${p.id}`;
      sec.style.gridColumn = `span ${Math.max(1, Math.round(p.width * 4))}`; // 48칸 격자 (너비 1 = 4칸)
      board.appendChild(sec);
      RENDERERS[p.id](sec);
    }
    placeResizers();
  }

  // 같은 줄에 나란히 있는 패널 사이에 너비 조절 손잡이
  function placeResizers() {
    const board = $('#board');
    for (const x of $$('.col-resizer', board)) x.remove();
    if (window.matchMedia('(max-width: 900px)').matches) return;
    const secs = $$(':scope > .panel:not(.welcome)', board);
    const br = board.getBoundingClientRect();
    for (let i = 0; i < secs.length - 1; i++) {
      const A = secs[i], B = secs[i + 1];
      const a = A.getBoundingClientRect(), b = B.getBoundingClientRect();
      if (Math.abs(a.top - b.top) > 2) continue; // 다른 줄
      const idA = A.className.match(/panel-(\w+)/)[1], idB = B.className.match(/panel-(\w+)/)[1];
      const h = document.createElement('div');
      h.className = 'col-resizer';
      h.title = '끌어서 너비 조절 · 두 번 누르면 같은 너비로';
      h.style.left = `${(a.right + b.left) / 2 - br.left + board.scrollLeft - 7}px`;
      h.style.top = `${a.top - br.top + board.scrollTop}px`;
      h.style.height = `${a.height}px`;
      board.appendChild(h);

      h.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (h.setPointerCapture) h.setPointerCapture(e.pointerId);
        const pa = state.layout.panels.find((p) => p.id === idA), pb = state.layout.panels.find((p) => p.id === idB);
        const qa0 = Math.round(pa.width * 4), qb0 = Math.round(pb.width * 4);
        const cs = getComputedStyle(board);
        const gap = parseFloat(cs.columnGap) || 16;
        const inner = board.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const step = (inner - 47 * gap) / 48 + gap; // 한 칸 움직일 때 경계가 움직이는 거리
        const x0 = e.clientX, left0 = parseFloat(h.style.left);
        const MINQ = 8; // 최소 너비 2 (전체의 1/6)
        let dq = 0;
        document.body.classList.add('col-resizing');
        h.classList.add('active');
        h.onpointermove = (m) => {
          dq = clamp(Math.round((m.clientX - x0) / step), MINQ - qa0, qb0 - MINQ);
          A.style.gridColumn = `span ${qa0 + dq}`;
          B.style.gridColumn = `span ${qb0 + dq * -1}`;
          h.style.left = `${left0 + dq * step}px`;
        };
        const end = () => {
          h.onpointermove = null; h.onpointerup = null; h.onpointercancel = null;
          document.body.classList.remove('col-resizing');
          h.classList.remove('active');
          if (!dq) return;
          mutate('패널 너비를 바꿨습니다', (s) => {
            s.layout.panels.find((p) => p.id === idA).width = (qa0 + dq) / 4;
            s.layout.panels.find((p) => p.id === idB).width = (qb0 - dq) / 4;
          });
        };
        h.onpointerup = end;
        h.onpointercancel = end;
      };
      h.ondblclick = () => mutate('두 패널을 같은 너비로 맞췄습니다', (s) => {
        const pa = s.layout.panels.find((p) => p.id === idA), pb = s.layout.panels.find((p) => p.id === idB);
        const q = Math.round(pa.width * 4) + Math.round(pb.width * 4);
        pa.width = Math.floor(q / 2) / 4;
        pb.width = (q - Math.floor(q / 2)) / 4;
      });
    }
  }

  const RENDERERS = { calendar: renderCalendar, timeline: renderTimeline, tasks: renderTasks };

  /* 날짜 표시 정보 (공휴일·음력) */
  function dayInfo(ds) {
    const st = state.settings;
    const hol = st.showHolidays ? K.holidayName(ds) : '';
    let lunar = '';
    if (st.lunar !== 'off' && K.supportsLunar) {
      const l = K.toLunar(ds);
      if (l && (st.lunar === 'all' || l.day === 1 || l.day === 15)) lunar = `${l.leap ? '윤' : ''}${l.month}.${l.day}`;
    }
    return { hol, lunar };
  }

  /* 달력 */
  // 달력 칸 높이에 들어가는 만큼만 일정을 보이고 나머지는 "+N개 더"로 (글자 겹침 방지)
  let calRO = null;
  function fitCalendar(el) {
    if (window.matchMedia('(max-width: 700px)').matches) return; // 휴대폰은 색 점
    for (const cell of $$('.cal-cell', el)) {
      const items = $$('.cal-chip, .cal-spacer', cell);
      const more = $('.cal-more', cell);
      if (!more) continue;
      for (const x of items) x.style.display = '';
      more.hidden = true;
      const cs = getComputedStyle(cell);
      const avail = cell.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - $('.cal-num', cell).offsetHeight;
      const ROW = 18; // 막대 16px + 간격 2px
      let fit = Math.floor(avail / ROW);
      if (items.length <= fit) continue;
      fit = Math.max(0, fit - 1); // 한 줄은 "+N개 더" 자리
      let hidden = 0;
      items.forEach((x, k) => { if (k >= fit) { x.style.display = 'none'; if (x.classList.contains('cal-chip')) hidden++; } });
      if (hidden) { more.hidden = false; more.textContent = `+${hidden}개 더`; }
    }
  }

  // 휴대폰 달력 아래에 펼쳐지는 선택한 날 목록 (넓은 화면에서는 CSS로 숨김)
  function dayAgenda(ds) {
    const { hol } = dayInfo(ds);
    const evs = eventsOn(ds);
    const tasks = state.tasks.filter((t) => t.date === ds).sort((a, b) => a.done - b.done);
    const when = (e) => (isMulti(e) ? spanLabel(e) : e.start ? `${e.start}${e.end ? `–${e.end}` : ''}` : '종일');
    const evRows = evs.map((e) => `<button class="ag-row" data-ag="ev" data-id="${e.id}" style="--c:${e.color}">
        <span class="ag-time">${esc(when(e))}</span>
        <span class="ag-title">${esc(e.title)}${e.repeat ? ' <span class="ag-rep">↻</span>' : ''}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span>
      </button>`).join('');
    const taskRows = tasks.map((t) => `<button class="ag-row ag-task ${t.done ? 'done' : ''}" data-ag="task" data-id="${t.id}">
        <span class="ag-time">${t.done ? '✓ 완료' : '할 일'}</span><span class="ag-title">${esc(t.title)}</span>
      </button>`).join('');
    return `<section class="cal-agenda" aria-label="선택한 날 일정">
      <div class="ag-head"><b>${formatDateKo(ds)}</b>${hol ? `<span class="ag-hol">${esc(hol)}</span>` : ''}
        <button class="btn sm" data-ag="new">+ 일정</button></div>
      ${evRows || taskRows ? evRows + taskRows : '<div class="ag-empty">일정이 없습니다. + 일정으로 추가하세요.</div>'}
    </section>`;
  }

  function renderCalendar(el) {
    const [y, m] = ui.viewMonth.split('-').map(Number);
    const ws = state.settings.weekStart;
    const first = new Date(y, m - 1, 1);
    const start = addDays(first, -((first.getDay() - ws + 7) % 7));
    const today = todayStr();
    const range = new Set(timelineDates());

    // 42칸 일정 미리 계산 + 주마다 여러 날 일정의 줄(lane)을 정해 막대가 같은 높이로 이어지게
    const days = Array.from({ length: 42 }, (_, i) => { const d = addDays(start, i); const ds = ymd(d); return { d, ds, evs: eventsOn(ds) }; });
    const laneOf = new Map();
    for (let w = 0; w < 6; w++) {
      const segs = new Map();
      for (let k = 0; k < 7; k++) {
        for (const e of days[w * 7 + k].evs) {
          if (!isMulti(e)) continue;
          const key = `${e.id}|${e.date}`;
          const sg = segs.get(key);
          if (sg) sg.end = k; else segs.set(key, { key, start: k, end: k });
        }
      }
      const laneEnd = [];
      for (const sg of [...segs.values()].sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start))) {
        let l = laneEnd.findIndex((x) => x < sg.start);
        if (l === -1) { l = laneEnd.length; laneEnd.push(-1); }
        laneEnd[l] = sg.end;
        laneOf.set(`${w}|${sg.key}`, l);
      }
    }

    let cells = '';
    for (let i = 0; i < 42; i++) {
      const { d, ds, evs } = days[i];
      const { hol, lunar } = dayInfo(ds);
      const taskCount = state.tasks.filter((t) => t.date === ds && !t.done).length;
      const cls = [
        'cal-cell',
        d.getMonth() !== m - 1 ? 'other' : '',
        d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : '',
        ds === today ? 'today' : '',
        ds === ui.selectedDate ? 'selected' : range.has(ds) && range.size > 1 ? 'inrange' : '',
      ].join(' ');
      const chip = (e) => {
        const multi = isMulti(e);
        const cont = multi && ds !== e.date; // 전날부터 이어지는 칸
        const tip = `${e.title}${multi ? ` (${spanLabel(e)})` : ''}${e.repeat ? ` (${K.repeatLabel(e.repeat, e.seriesDate || e.date)})` : ''}`;
        const showTime = e.start && !multi;
        return `<div class="cal-chip ${e.start && !multi ? '' : 'fill'} ${multi ? 'multi' : ''} ${cont ? 'cont' : ''} ${multi && ds !== e.endDate ? 'goes' : ''}" data-id="${e.id}" data-occ="${e.date}" draggable="true" style="--c:${e.color}" title="${esc(tip)}">${showTime ? `<span class="chip-time">${esc(e.start)} </span>` : ''}${cont && d.getDay() !== state.settings.weekStart ? '&nbsp;' : esc(e.title)}</div>`;
      };
      // 여러 날 일정은 정해진 줄에, 빈 줄은 빈칸으로 채움. 그다음 하루 일정
      const slots = [];
      for (const e of evs.filter(isMulti)) slots[laneOf.get(`${Math.floor(i / 7)}|${e.id}|${e.date}`) || 0] = e;
      const chips = Array.from(slots, (e) => (e ? chip(e) : '<div class="cal-spacer"></div>')).join('')
        + evs.filter((e) => !isMulti(e)).map(chip).join('');
      // 몇 개가 보일지는 칸 높이를 재서 정함 (fitCalendar)
      const more = evs.length ? `<button class="cal-more" data-more="${ds}" hidden></button>` : '';
      // 휴대폰에서는 제목 대신 색 점 (CSS로 전환)
      const dots = evs.length ? `<div class="cal-dots">${evs.slice(0, 4).map((e) => `<i style="--c:${e.color}"></i>`).join('')}${evs.length > 4 ? '<b>+</b>' : ''}</div>` : '';
      cells += `<div class="${cls}" data-date="${ds}">
        <div class="cal-num">
          <span class="n">${d.getDate()}</span>${hol ? `<span class="hname" title="${esc(hol)}">${esc(hol)}</span>` : ''}
          <span class="cal-r">${lunar ? `<span class="lunar" title="음력">${lunar}</span>` : ''}${taskCount ? `<span class="tcount" title="할 일 ${taskCount}개">✓${taskCount}</span>` : ''}</span>
        </div>
        ${chips}${more}${dots}
      </div>`;
    }
    const heads = [0, 1, 2, 3, 4, 5, 6].map((i) => (i + ws) % 7)
      .map((w) => `<span class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD_NAMES[w]}</span>`).join('');

    el.innerHTML = `
      <header class="panel-head">
        <h2>${y}년 ${m}월</h2>
        <div class="head-actions">
          <button class="nav-btn" data-act="prev" title="이전 달">‹</button>
          <button class="nav-btn" data-act="today">오늘</button>
          <button class="nav-btn" data-act="next" title="다음 달">›</button>
        </div>
      </header>
      <div class="cal">
        <div class="cal-week">${heads}</div>
        <div class="cal-grid">${cells}</div>
      </div>
      ${dayAgenda(ui.selectedDate)}`;

    el.querySelector('[data-act="prev"]').onclick = () => { ui.viewMonth = ymd(new Date(y, m - 2, 1)).slice(0, 7); render(); };
    el.querySelector('[data-act="next"]').onclick = () => { ui.viewMonth = ymd(new Date(y, m, 1)).slice(0, 7); render(); };
    dwellFlip(el.querySelector('[data-act="prev"]'));
    dwellFlip(el.querySelector('[data-act="next"]'));
    el.querySelector('[data-act="today"]').onclick = () => goDate(todayStr());

    $('.cal-agenda', el).onclick = (e) => {
      const row = e.target.closest('[data-ag]');
      if (!row) return;
      const sel = ui.selectedDate;
      if (row.dataset.ag === 'new') openEventModal({ date: sel }, true);
      else if (row.dataset.ag === 'ev') { const inst = eventsOn(sel).find((x) => x.id === row.dataset.id); if (inst) openEventModal(inst); }
      else if (row.dataset.ag === 'task') { const t = findTask(state, row.dataset.id); if (t) openTaskModal(t); }
    };

    fitCalendar(el);
    if (calRO) calRO.disconnect();
    if (window.ResizeObserver) {
      calRO = new ResizeObserver(() => requestAnimationFrame(() => fitCalendar(el)));
      calRO.observe($('.cal-grid', el));
    }

    for (const cell of $$('.cal-cell', el)) {
      const ds = cell.dataset.date;
      cell.onclick = (e) => {
        const more = e.target.closest('[data-more]');
        if (more) { e.stopPropagation(); openDayModal(ds); return; }
        const chip = e.target.closest('.cal-chip');
        if (chip) {
          e.stopPropagation();
          const inst = eventsOn(ds).find((x) => x.id === chip.dataset.id);
          if (inst) openEventModal(inst);
          return;
        }
        ui.selectedDate = ds; ui.tlScroll = null; render();
      };
      cell.ondblclick = () => openEventModal({ date: ds }, true);
      const accepts = (e) => e.dataTransfer.types.includes('text/task') || e.dataTransfer.types.includes('text/event');
      cell.ondragover = (e) => { if (accepts(e)) { e.preventDefault(); cell.classList.add('drop'); } };
      cell.ondragleave = () => cell.classList.remove('drop');
      cell.ondrop = (e) => {
        e.preventDefault();
        endItemDrag();
        const evRaw = e.dataTransfer.getData('text/event');
        if (evRaw) { const d = JSON.parse(evRaw); moveEventByDays(d.id, d.occ, dayDiff(d.from, ds)); return; }
        const id = e.dataTransfer.getData('text/task');
        if (!id) return;
        mutate(`할 일을 ${formatDateKo(ds)}로 옮겼습니다`, (s) => { const t = findTask(s, id); if (t) t.date = ds; });
      };
      // 달력의 일정을 끌어 다른 날로 옮기기 (휴지통·할 일 목록에 놓으면 삭제·할 일로)
      for (const chip of $$('.cal-chip', cell)) {
        chip.ondragstart = (e) => {
          e.dataTransfer.setData('text/event', JSON.stringify({ id: chip.dataset.id, occ: chip.dataset.occ, from: ds }));
          e.dataTransfer.effectAllowed = 'move';
          startItemDrag('event');
        };
        chip.ondragend = endItemDrag;
      }
    }
  }

  /* ───────── 끌어서 삭제 · 할 일로 바꾸기 ───────── */
  const inRect = (el, x, y) => {
    if (!el || el.hidden) return false;
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  const instOf = (id, occ) => eventsOn(occ).find((x) => x.id === id) || null;

  function dropZone() {
    let z = $('#drop-zone');
    if (z) return z;
    z = document.createElement('div');
    z.id = 'drop-zone';
    z.className = 'drop-zone';
    z.hidden = true;
    z.innerHTML = '<span class="dz-icon" aria-hidden="true">🗑</span><b>여기에 놓으면 삭제</b><span class="dz-sub">휴지통에서 복구 가능</span>';
    const accepts = (e) => e.dataTransfer.types.includes('text/task') || e.dataTransfer.types.includes('text/event');
    z.ondragover = (e) => { if (accepts(e)) { e.preventDefault(); z.classList.add('over'); } };
    z.ondragleave = () => z.classList.remove('over');
    z.ondrop = (e) => {
      e.preventDefault();
      endItemDrag();
      const evRaw = e.dataTransfer.getData('text/event');
      if (evRaw) { const d = JSON.parse(evRaw); const inst = instOf(d.id, d.occ); if (inst) deleteEventByDrag(inst); return; }
      const id = e.dataTransfer.getData('text/task');
      const t = id && findTask(state, id);
      if (t) mutate(`할 일 "${t.title}"을(를) 삭제했습니다`, (s) => { s.tasks = s.tasks.filter((x) => x.id !== id); });
    };
    document.body.appendChild(z);
    return z;
  }
  // 끄는 동안: 화면 아래 삭제 칸, (일정이면) 할 일 목록을 놓을 곳으로 표시
  function startItemDrag(kind) {
    dropZone().hidden = false;
    document.body.classList.add(kind === 'event' ? 'drag-event' : 'drag-task');
  }
  function endItemDrag() {
    const z = dropZone();
    z.hidden = true;
    z.classList.remove('over');
    document.body.classList.remove('drag-event', 'drag-task');
    $$('.panel-tasks.over').forEach((p) => p.classList.remove('over'));
  }

  function deleteEventByDrag(inst) {
    if (inst.repeat) {
      scopePicker('반복 일정 삭제', (scope) => changeOccurrence(inst, scope, null,
        { one: '이 날만 삭제했습니다', after: '이 날부터 삭제했습니다', all: '반복 전체를 삭제했습니다' }[scope]));
      return;
    }
    mutate(`"${inst.title}"을(를) 삭제했습니다 (휴지통에서 복구 가능)`, (s) => { s.events = s.events.filter((x) => x.id !== inst.id); });
  }

  // 일정 → 할 일 (반복 일정은 그 날 회차만 할 일로)
  function eventToTask(inst) {
    mutate(`"${inst.title}"을(를) 할 일로 바꿨습니다${inst.repeat ? ' (이 날만)' : ''}`, (s) => {
      const ser = findEvent(s, inst.id);
      if (!ser) return;
      if (ser.repeat) ser.exdates = Array.from(new Set([...(ser.exdates || []), inst.date]));
      else s.events = s.events.filter((x) => x.id !== inst.id);
      s.tasks.push({
        id: uid(), title: inst.title, done: false, date: inst.date,
        memo: [inst.location ? `장소: ${inst.location}` : '', inst.memo || ''].filter(Boolean).join('\n'),
        props: JSON.parse(JSON.stringify(inst.props || {})), subs: [],
      });
    }, { noTrash: true });
  }

  // 일정을 며칠 옮기기 (여러 날 일정은 기간 그대로, 반복 일정은 그 회차만)
  function moveEventByDays(id, occ, delta) {
    const inst = instOf(id, occ);
    if (!inst || !delta) return;
    const changes = { date: shiftYmd(inst.date, delta), endDate: isMulti(inst) ? shiftYmd(inst.endDate, delta) : null };
    const label = `"${inst.title}"을(를) ${formatDateKo(changes.date)}로 옮겼습니다`;
    if (inst.repeat) changeOccurrence(inst, 'one', changes, `${label} (이 날만)`);
    else mutate(label, (s) => { const x = findEvent(s, id); if (x) Object.assign(x, changes); });
  }

  /* 타임라인 (하루 · 3일 · 주) */
  // 보기 전환. 주간 보기인데 패널이 좁으면 타임라인을 넓히고 다른 패널을 줄임 (되돌리기 가능)
  function setTimelineDays(days) {
    const tl = timelinePanel();
    const widen = days === 7 && tl.width < 6;
    mutate(widen ? '주간 보기를 위해 타임라인을 넓혔습니다' : null, (s) => {
      const p = s.layout.panels.find((x) => x.id === 'timeline');
      p.days = days;
      if (widen) {
        p.width = 6;
        const others = s.layout.panels.filter((x) => x.visible && x.id !== 'timeline');
        for (const o of others) o.width = others.length === 1 ? 6 : 3;
      }
    });
  }

  function timelinePanel() { return state.layout.panels.find((p) => p.id === 'timeline'); }

  function timelineDates() {
    const n = (timelinePanel() || {}).days || 1;
    const sel = parseYmd(ui.selectedDate);
    if (n === 7) {
      const s = addDays(sel, -((sel.getDay() - state.settings.weekStart + 7) % 7));
      return Array.from({ length: 7 }, (_, i) => ymd(addDays(s, i)));
    }
    return Array.from({ length: n }, (_, i) => ymd(addDays(sel, i)));
  }

  function layoutColumns(evs) {
    // 겹치는 일정끼리 묶어 열을 나눔
    const items = evs.map((e) => ({ e, s: toMin(e.start), en: Math.max(toMin(e.end), toMin(e.start) + 15), col: 0, cols: 1 }));
    let cluster = [], clusterEnd = -1;
    const flush = () => {
      const colsEnd = [];
      for (const it of cluster) {
        let c = colsEnd.findIndex((end) => end <= it.s);
        if (c === -1) { c = colsEnd.length; colsEnd.push(0); }
        colsEnd[c] = it.en; it.col = c;
      }
      for (const it of cluster) it.cols = colsEnd.length;
      cluster = [];
    };
    for (const it of items) {
      if (it.s >= clusterEnd && cluster.length) flush();
      cluster.push(it);
      clusterEnd = Math.max(clusterEnd, it.en);
    }
    flush();
    return items;
  }

  function renderTimeline(el) {
    const dates = timelineDates();
    const n = dates.length;
    const date = ui.selectedDate;
    const today = todayStr();
    const relOf = (ds) => ({ 0: '오늘', 1: '내일', 2: '모레', [-1]: '어제' }[Math.round((parseYmd(ds) - parseYmd(today)) / 86400000)] || '');
    const instances = {};
    for (const ds of dates) instances[ds] = eventsOn(ds);
    const getInst = (ds, id) => (instances[ds] || []).find((x) => x.id === id);

    let hours = '';
    for (let h = 0; h < 24; h++) hours += `<div class="tl-hour" style="top:${h * HOUR_PX}px"><span>${pad(h)}:00</span></div>`;

    const now = new Date();
    const nowTop = (now.getHours() * 60 + now.getMinutes()) / 60 * HOUR_PX;
    // 날짜 한 칸의 대략적인 너비 (시간 표시 칸 제외). 겹친 일정이 너무 좁아지면 겹쳐 쌓음
    const colPx = Math.max(60, (el.clientWidth - 60) / n);
    const MIN_EV = 76;
    const cols = dates.map((ds) => {
      const blocks = layoutColumns(instances[ds].filter((e) => e.start && !isMulti(e))).map(({ e, s, en, col, cols: nc }) => {
        const top = s / 60 * HOUR_PX;
        const h = Math.max((en - s) / 60 * HOUR_PX, 20);
        let w = 100 / nc, left = col * w, stack = false;
        if (nc > 1 && colPx / nc < MIN_EV) {
          stack = true;
          w = Math.min(100, Math.max(MIN_EV, colPx * 0.6) / colPx * 100);
          left = nc > 1 ? col * (100 - w) / (nc - 1) : 0;
        }
        const tip = `${e.title}\n${e.start}–${e.end}${e.location ? ` · ${e.location}` : ''}${e.repeat ? `\n↻ ${K.repeatLabel(e.repeat, e.seriesDate || e.date)}` : ''}`;
        return `<div class="tl-ev ${n > 3 ? 'compact' : ''} ${stack ? 'stack' : ''}" title="${esc(tip)}" data-id="${e.id}" data-date="${ds}" style="--c:${e.color};top:${top}px;height:${h - 2}px;left:calc(${left}% + 2px);width:calc(${w}% - 4px)${stack ? `;z-index:${2 + col}` : ''}">
          <div class="t">${e.repeat ? '<span class="rp" title="반복">↻</span>' : ''}${esc(e.title)}</div>
          <div class="m"><span class="ev-time">${esc(e.start)}–${esc(e.end)}</span>${e.location ? ` · ${esc(e.location)}` : ''}</div>
          ${h >= 62 ? `<div class="pc">${propChips(e)}</div>` : ''}
          <div class="resize" title="끌어서 길이 조절"></div>
        </div>`;
      }).join('');
      return `<div class="tl-col ${ds === today ? 'is-today' : ''}" data-date="${ds}">${blocks}${ds === today && state.settings.nowLine ? `<div class="tl-now" style="top:${nowTop}px"></div>` : ''}</div>`;
    }).join('');

    const alldayCols = dates.map((ds) => `<div class="ad-col" data-date="${ds}">${instances[ds].filter((e) => !e.start || isMulti(e))
      .map((e) => {
        const multi = isMulti(e);
        const tip = `${e.title}${multi ? `\n${spanLabel(e)}` : ''}`;
        const when = multi ? (ds === e.date ? (e.start ? `${e.start}~ ` : '') : ds === e.endDate ? `~${e.end || ''} ` : '') : '';
        return `<span class="allday-ev ${multi ? 'multi' : ''}" data-id="${e.id}" data-date="${ds}" style="--c:${e.color}" title="${esc(tip)}">${e.repeat ? '↻ ' : ''}${multi && ds !== e.date ? '← ' : ''}${esc(when)}${esc(e.title)}${multi && ds !== e.endDate ? ' →' : ''}</span>`;
      }).join('')}</div>`).join('');

    const dayHeads = n > 1 ? `<div class="tl-days" style="--n:${n}"><span class="gut"></span>${dates.map((ds) => {
      const d = parseYmd(ds);
      const { hol } = dayInfo(ds);
      const c = d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : '';
      return `<button class="tl-day ${c} ${ds === today ? 'today' : ''} ${ds === date ? 'sel' : ''}" data-date="${ds}" title="${esc(hol)}">
        <span class="dn">${d.getDate()}</span><span class="dw">${WD_NAMES[d.getDay()]}</span>${hol ? `<span class="dh">${esc(hol)}</span>` : ''}</button>`;
    }).join('')}</div>` : '';

    let title;
    if (n === 1) {
      const { hol } = dayInfo(date);
      const rel = relOf(date);
      title = `<h2>${formatDateKo(date)}</h2>${rel ? `<span class="sub">${rel}</span>` : ''}${hol ? `<span class="sub hol">${esc(hol)}</span>` : ''}`;
    } else {
      const a = parseYmd(dates[0]), b = parseYmd(dates[n - 1]);
      title = `<h2>${a.getMonth() + 1}월 ${a.getDate()}일 – ${a.getMonth() === b.getMonth() ? '' : `${b.getMonth() + 1}월 `}${b.getDate()}일</h2>`;
    }

    el.innerHTML = `
      <header class="panel-head">
        ${title}
        <div class="head-actions">
          <div class="seg" role="group" aria-label="보기">
            ${[[1, '하루'], [3, '3일'], [7, '주']].map(([v, l]) => `<button data-days="${v}" class="${n === v ? 'on' : ''}">${l}</button>`).join('')}
          </div>
          <button class="nav-btn" data-act="tpl" title="하루 템플릿">템플릿</button>
          <button class="nav-btn" data-act="prev" title="이전 (←)">‹</button>
          <button class="nav-btn" data-act="today">오늘</button>
          <button class="nav-btn" data-act="next" title="다음 (→)">›</button>
        </div>
      </header>
      ${dayHeads}
      <div class="allday" style="--n:${n}"><span class="label">종일</span>${alldayCols}</div>
      <div class="tl-scroll">
        <div class="tl-grid">${hours}<div class="tl-cols" style="--n:${n}">${cols}</div></div>
      </div>`;

    const step = n === 7 ? 7 : n;
    for (const b of $$('[data-days]', el)) b.onclick = () => setTimelineDays(+b.dataset.days);
    el.querySelector('[data-act="tpl"]').onclick = openTemplates;
    el.querySelector('[data-act="prev"]').onclick = () => goDate(ymd(addDays(parseYmd(date), -step)));
    el.querySelector('[data-act="next"]').onclick = () => goDate(ymd(addDays(parseYmd(date), step)));
    dwellFlip(el.querySelector('[data-act="prev"]'));
    dwellFlip(el.querySelector('[data-act="next"]'));
    el.querySelector('[data-act="today"]').onclick = () => goDate(todayStr());
    for (const b of $$('.tl-day', el)) b.onclick = () => { ui.selectedDate = b.dataset.date; render(); };
    for (const a of $$('.allday-ev', el)) a.onclick = () => openEventModal(getInst(a.dataset.date, a.dataset.id));
    for (const c of $$('.ad-col', el)) c.ondblclick = (e) => { if (e.target === c) openEventModal({ date: c.dataset.date, start: null, end: null }, true); };

    const scroll = $('.tl-scroll', el);
    const grid = $('.tl-grid', el);
    if (ui.tlScroll != null) scroll.scrollTop = ui.tlScroll;
    else {
      const startHour = dates.includes(today) ? Math.max(0, Math.min(now.getHours() - 2, state.settings.dayStartHour)) : state.settings.dayStartHour;
      scroll.scrollTop = Math.max(0, startHour * HOUR_PX - 10);
    }
    scroll.onscroll = () => { ui.tlScroll = scroll.scrollTop; };

    const minuteAt = (clientY) => {
      const y = clientY - grid.getBoundingClientRect().top;
      return clamp(Math.floor(y / HOUR_PX * 60 / SNAP) * SNAP, 0, 24 * 60 - SNAP);
    };
    // 끄는 끝점: 가까운 15분 눈금으로 (16:00 선까지 끌면 16:00)
    const minuteRound = (clientY) => {
      const y = clientY - grid.getBoundingClientRect().top;
      return clamp(Math.round(y / HOUR_PX * 60 / SNAP) * SNAP, 0, 24 * 60 - 1);
    };

    for (const col of $$('.tl-col', el)) {
      const ds = col.dataset.date;
      // 빈 곳 더블클릭 → 그 시간에 새 일정
      col.ondblclick = (e) => {
        if (e.target.closest('.tl-ev')) return;
        const s = Math.floor(minuteAt(e.clientY) / 30) * 30;
        openEventModal({ date: ds, start: toHM(s), end: toHM(s + 60) }, true);
      };
      // 빈 곳을 위아래로 끌면 그 시간 범위로 새 일정 (마우스·펜. 터치는 스크롤이 우선)
      col.onpointerdown = (e) => {
        if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.tl-ev')) return;
        const a = minuteAt(e.clientY), y0 = e.clientY;
        let ghost = null, s = a, en = a + SNAP, lastY = y0;
        if (col.setPointerCapture) col.setPointerCapture(e.pointerId);
        const draw = (y) => {
          const b = minuteRound(y);
          if (b > a) { s = a; en = Math.max(b, a + SNAP); } else { s = Math.min(b, a); en = a + SNAP; }
          en = Math.min(en, 24 * 60 - 1);
          ghost.style.top = `${s / 60 * HOUR_PX}px`;
          ghost.style.height = `${Math.max((en - s) / 60 * HOUR_PX - 2, 10)}px`;
          ghost.textContent = `${toHM(s)}–${toHM(en)}`;
        };
        const scroller = edgeScroller(() => { if (ghost) draw(lastY); });
        col.onpointermove = (m) => {
          if (!ghost && Math.abs(m.clientY - y0) < 6) return;
          if (!ghost) { ghost = document.createElement('div'); ghost.className = 'tl-ghost'; col.appendChild(ghost); }
          lastY = m.clientY;
          draw(lastY);
          scroller.move(m.clientX, m.clientY);
        };
        const finish = (cancel) => {
          col.onpointermove = null; col.onpointerup = null; col.onpointercancel = null;
          scroller.stop();
          if (!ghost) return;
          ghost.remove();
          if (!cancel) openEventModal({ date: ds, start: toHM(s), end: toHM(en) }, true);
        };
        col.onpointerup = () => finish(false);
        col.onpointercancel = () => finish(true);
      };
      // 할 일을 끌어다 놓으면 일정으로 바뀜
      let dropEl = null;
      col.ondragover = (e) => {
        if (!e.dataTransfer.types.includes('text/task') && !e.dataTransfer.types.includes('text/event')) return;
        e.preventDefault();
        const s = minuteAt(e.clientY);
        if (!dropEl) { dropEl = document.createElement('div'); dropEl.className = 'tl-drop'; col.appendChild(dropEl); }
        dropEl.style.top = `${s / 60 * HOUR_PX}px`;
      };
      col.ondragleave = (e) => { if (!col.contains(e.relatedTarget) && dropEl) { dropEl.remove(); dropEl = null; } };
      col.ondrop = (e) => {
        e.preventDefault();
        endItemDrag();
        if (dropEl) { dropEl.remove(); dropEl = null; }
        const evRaw = e.dataTransfer.getData('text/event');
        if (evRaw) {
          const d = JSON.parse(evRaw);
          const inst = instOf(d.id, d.occ);
          if (!inst) return;
          if (isMulti(inst)) { moveEventByDays(d.id, d.occ, dayDiff(inst.date, ds)); return; }
          const st0 = minuteAt(e.clientY);
          const len = inst.start ? Math.max(toMin(inst.end) - toMin(inst.start), SNAP) : 60;
          const changes = { date: ds, start: toHM(st0), end: toHM(Math.min(st0 + len, 24 * 60 - 1)) };
          const label = `"${inst.title}"을(를) ${formatDateKo(ds)} ${changes.start}–${changes.end}로 옮겼습니다`;
          if (inst.repeat) changeOccurrence(inst, 'one', changes, `${label} (이 날만)`);
          else mutate(label, (st) => { const x = findEvent(st, inst.id); if (x) Object.assign(x, changes); });
          return;
        }
        const id = e.dataTransfer.getData('text/task');
        if (!id) return;
        const s = minuteAt(e.clientY);
        mutate('할 일을 일정으로 옮겼습니다', (st) => {
          const t = findTask(st, id);
          if (!t) return;
          st.events.push({ id: uid(), title: t.title, date: ds, start: toHM(s), end: toHM(s + 60), location: '', color: COLORS[1], memo: t.memo || '', props: t.props || {} });
          st.tasks = st.tasks.filter((x) => x.id !== id);
        }, { noTrash: true });
      };
    }

    // 일정 블록: 끌어서 시간·날짜 이동 (위아래 끝에 대면 저절로 넘어가고, 좌우 끝에 대고 있으면 이전·다음 기간으로,
    // 달력 칸에 놓으면 그 날 같은 시간으로), 아래 가장자리로 길이 조절, 클릭하면 편집
    for (const block of $$('.tl-ev', el)) {
      block.onpointerdown = (e) => {
        if (e.button !== 0) return;
        const ev = getInst(block.dataset.date, block.dataset.id);
        if (!ev) return;
        if (!e.target.classList.contains('resize')) { startTimelineMove(block, ev, e); return; }
        // 길이 조절: 끝 시각 = 손가락(마우스) 위치. 위아래 끝에 대면 저절로 넘어감
        const s0 = toMin(ev.start), e0 = Math.max(toMin(ev.end), s0 + SNAP);
        const y0 = e.clientY;
        let ne = e0, moved = false, lastY = y0;
        if (block.setPointerCapture) block.setPointerCapture(e.pointerId);
        const timeEl = $('.ev-time', block);
        const apply = (y) => {
          ne = clamp(minuteRound(y), s0 + SNAP, 24 * 60 - 1);
          block.style.height = `${Math.max((ne - s0) / 60 * HOUR_PX, 20) - 2}px`;
          if (timeEl) timeEl.textContent = `${toHM(s0)}–${toHM(ne)}`;
        };
        const scroller = edgeScroller(() => apply(lastY));
        block.onpointermove = (m) => {
          if (!moved && Math.abs(m.clientY - y0) < 4) return;
          moved = true;
          block.classList.add('dragging');
          lastY = m.clientY;
          apply(lastY);
          scroller.move(m.clientX, m.clientY);
        };
        const done = (cancel) => {
          block.onpointermove = null; block.onpointerup = null; block.onpointercancel = null;
          scroller.stop();
          if (!moved) { if (!cancel) openEventModal(ev); return; }
          if (cancel || ne === e0) { render(); return; }
          const changes = { end: toHM(ne) };
          const label = `${toHM(s0)}–${toHM(ne)}로 바꿨습니다`;
          if (ev.repeat) changeOccurrence(ev, 'one', changes, `${label} (이 날만)`);
          else mutate(label, (s) => { const x = findEvent(s, ev.id); if (x) Object.assign(x, changes); });
        };
        block.onpointerup = () => done(false);
        block.onpointercancel = () => done(true);
      };
    }
  }

  /* ───────── 타임라인 일정 끌기 (화면 끝과 끝까지) ───────── */
  // 끄는 동안 타임라인 위·아래 끝에 대면 저절로 스크롤. onTick: 스크롤될 때마다 위치를 다시 계산
  function edgeScroller(onTick) {
    let x = null, y = null, raf = 0;
    const loop = () => {
      raf = 0;
      const sc = $('.tl-scroll');
      if (!sc || y == null) return;
      const r = sc.getBoundingClientRect();
      const EDGE = 48;
      let v = 0;
      if (x >= r.left - 40 && x <= r.right + 40 && !inRect(dropZone(), x, y)) {
        if (y < r.top + EDGE && y > r.top - 80) v = -(r.top + EDGE - y) / 3;
        else if (y > r.bottom - EDGE && y < r.bottom + 60) v = (y - (r.bottom - EDGE)) / 3;
      }
      v = clamp(Math.round(v), -32, 32);
      if (!v) return;
      const before = sc.scrollTop;
      sc.scrollTop += v;
      ui.tlScroll = sc.scrollTop;
      if (sc.scrollTop !== before) onTick();
      raf = setTimeout(loop, 16);
    };
    return {
      move(nx, ny) { x = nx; y = ny; if (!raf) raf = setTimeout(loop, 16); },
      stop() { y = null; clearTimeout(raf); raf = 0; },
    };
  }

  // 일정 옮기기: 문서 전체에서 따라가서, 이전·다음 기간으로 화면이 다시 그려져도 계속 끌 수 있음
  let tlMoving = false;
  function startTimelineMove(block, ev, e0) {
    const x0 = e0.clientX, y0 = e0.clientY;
    const s0 = toMin(ev.start), dur = Math.max(toMin(ev.end), s0 + SNAP) - s0;
    const br = block.getBoundingClientRect();
    const grab = (y0 - br.top) / HOUR_PX * 60;
    const offX = Math.min(x0 - br.left, 60);
    let moved = false, ghost = null, drop = null, edge = 0, edgeTimer = 0, pages = 0;
    let last = { x: x0, y: y0 };
    const hints = [];
    const scroller = edgeScroller(() => update(last.x, last.y));
    const shortDate = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}/${d.getDate()}(${WD_NAMES[d.getDay()]})`; };
    const pageWord = () => { const n = (timelinePanel() || {}).days || 1; return n === 7 ? ['지난주', '다음 주'] : n === 3 ? ['이전 3일', '다음 3일'] : ['전날', '다음 날']; };

    const flip = (side) => {
      const n = (timelinePanel() || {}).days || 1;
      ui.selectedDate = ymd(addDays(parseYmd(ui.selectedDate), side * n));
      ui.viewMonth = ui.selectedDate.slice(0, 7);
      pages += side;
      render();
      update(last.x, last.y);
    };
    const setEdge = (side) => {
      if (side === edge) return;
      edge = side;
      clearTimeout(edgeTimer);
      hints.forEach((h, i) => h.classList.toggle('on', (i === 0 ? -1 : 1) === side));
      if (side) edgeTimer = setTimeout(function again() { flip(side); edgeTimer = setTimeout(again, 900); }, 600);
    };
    const placeHints = () => {
      const sc = $('.tl-scroll'), cols = $$('.tl-col');
      if (!sc || !cols.length) { hints.forEach((h) => { h.hidden = true; }); return; }
      const r = sc.getBoundingClientRect(), a = cols[0].getBoundingClientRect(), b = cols[cols.length - 1].getBoundingClientRect();
      const [prevW, nextW] = pageWord();
      [[a.left, `‹ ${prevW}`], [b.right - 30, `${nextW} ›`]].forEach(([left, text], i) => {
        const h = hints[i];
        h.hidden = false;
        h.textContent = text;
        Object.assign(h.style, { left: `${left}px`, top: `${r.top + 8}px`, height: `${Math.max(60, r.height - 16)}px` });
      });
    };
    const freeGhost = (x, y, text) => {
      ghost.classList.add('free');
      Object.assign(ghost.style, { left: `${x - offX}px`, top: `${y - 14}px`, width: '170px', height: '' });
      const t = $('.ev-time', ghost);
      if (t) t.textContent = text;
    };

    function update(x, y) {
      if (!ghost) return;
      placeHints();
      $$('.cal-cell.drop').forEach((c) => c.classList.remove('drop'));
      // 삭제 칸 · 할 일 목록
      const tp = $('.panel-tasks');
      const zone = inRect(dropZone(), x, y) ? 'trash' : inRect(tp, x, y) ? 'task' : null;
      dropZone().classList.toggle('over', zone === 'trash');
      if (tp) tp.classList.toggle('over', zone === 'task');
      ghost.classList.toggle('to-remove', !!zone);
      if (zone) { drop = zone; setEdge(0); freeGhost(x, y, zone === 'trash' ? '놓으면 삭제' : '놓으면 할 일로'); return; }
      // 타임라인 칸
      const cols = $$('.tl-col'), grid = $('.tl-grid'), sc = $('.tl-scroll');
      if (cols.length && grid && sc) {
        const sr = sc.getBoundingClientRect();
        const a = cols[0].getBoundingClientRect(), b = cols[cols.length - 1].getBoundingClientRect();
        if (y >= sr.top - 40 && y <= sr.bottom + 40 && x >= a.left - 40 && x <= b.right + 40) {
          setEdge(x < a.left + 30 ? -1 : x > b.right - 30 ? 1 : 0);
          const col = cols.find((c) => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; }) || (x < a.left ? cols[0] : cols[cols.length - 1]);
          const gr = grid.getBoundingClientRect(), cr = col.getBoundingClientRect();
          const ns = clamp(Math.round(((y - gr.top) / HOUR_PX * 60 - grab) / SNAP) * SNAP, 0, 24 * 60 - dur);
          drop = { kind: 'time', date: col.dataset.date, ns };
          ghost.classList.remove('free');
          Object.assign(ghost.style, { left: `${cr.left + 2}px`, width: `${cr.width - 4}px`, top: `${gr.top + ns / 60 * HOUR_PX}px`, height: `${Math.max(dur / 60 * HOUR_PX, 20) - 2}px` });
          const t = $('.ev-time', ghost);
          if (t) t.textContent = `${drop.date !== ev.date ? shortDate(drop.date) + ' ' : ''}${toHM(ns)}–${toHM(Math.min(ns + dur, 24 * 60 - 1))}`;
          return;
        }
      }
      setEdge(0);
      // 달력 칸: 그 날 같은 시간으로
      const cell = document.elementsFromPoint(x, y).find((n) => n.classList && n.classList.contains('cal-cell'));
      if (cell) {
        cell.classList.add('drop');
        drop = { kind: 'day', date: cell.dataset.date };
        freeGhost(x, y, `${shortDate(cell.dataset.date)} ${ev.start}–${ev.end}`);
        return;
      }
      drop = null;
      freeGhost(x, y, '여기에 놓으면 취소');
    }

    const onMove = (m) => {
      last = { x: m.clientX, y: m.clientY };
      if (!moved) {
        if (Math.abs(m.clientY - y0) < 4 && Math.abs(m.clientX - x0) < 6) return;
        moved = true;
        tlMoving = true;
        startItemDrag('event');
        document.body.classList.add('tl-moving');
        ghost = block.cloneNode(true);
        ghost.classList.add('tl-float');
        ghost.classList.remove('dragging', 'stack');
        const rz = $('.resize', ghost); if (rz) rz.remove();
        ghost.style.zIndex = '';
        document.body.appendChild(ghost);
        block.classList.add('drag-src');
        for (let i = 0; i < 2; i++) { const h = document.createElement('div'); h.className = 'tl-edge'; document.body.appendChild(h); hints.push(h); }
      }
      update(m.clientX, m.clientY);
      scroller.move(m.clientX, m.clientY);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      scroller.stop();
      clearTimeout(edgeTimer);
      tlMoving = false;
      if (ghost) ghost.remove();
      hints.forEach((h) => h.remove());
      $$('.cal-cell.drop').forEach((c) => c.classList.remove('drop'));
      document.body.classList.remove('tl-moving');
      endItemDrag();
    };
    function onUp() {
      cleanup();
      if (!moved) { openEventModal(ev); return; }
      if (drop === 'trash') { render(); deleteEventByDrag(ev); return; }
      if (drop === 'task') { eventToTask(ev); return; }
      let changes = null;
      if (drop && drop.kind === 'time' && (drop.date !== ev.date || drop.ns !== s0)) {
        changes = { date: drop.date, start: toHM(drop.ns), end: toHM(Math.min(drop.ns + dur, 24 * 60 - 1)) };
      } else if (drop && drop.kind === 'day' && drop.date !== ev.date) {
        changes = { date: drop.date };
      }
      if (!changes) { render(); if (!drop && pages) toast('옮기지 않았습니다'); return; }
      const label = `${changes.date !== ev.date ? `${formatDateKo(changes.date)} ` : ''}${changes.start ? `${changes.start}–${changes.end}` : `${ev.start}–${ev.end}`}로 옮겼습니다`;
      if (ev.repeat) changeOccurrence(ev, 'one', changes, `${label} (이 날만)`);
      else mutate(label, (s) => { const x = findEvent(s, ev.id); if (x) Object.assign(x, changes); });
    }
    function onCancel() { cleanup(); render(); }
    function onKey(k) { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); drop = null; cleanup(); render(); } }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  }

  // 달력 칸 일정(끌어 놓기)이 ‹ › 버튼 위에 머물면 이전·다음으로 넘김 — 다른 달·다른 주까지 끌고 갈 수 있게
  function dwellFlip(btn) {
    const accepts = (e) => e.dataTransfer && (e.dataTransfer.types.includes('text/task') || e.dataTransfer.types.includes('text/event'));
    btn.ondragover = (e) => {
      if (!accepts(e)) return;
      e.preventDefault();
      if (btn._dwell) return;
      btn.classList.add('dwell');
      btn._dwell = setTimeout(() => { btn._dwell = null; btn.classList.remove('dwell'); btn.click(); }, 550);
    };
    btn.ondragleave = () => { clearTimeout(btn._dwell); btn._dwell = null; btn.classList.remove('dwell'); };
    btn.ondrop = (e) => { e.preventDefault(); clearTimeout(btn._dwell); btn._dwell = null; btn.classList.remove('dwell'); };
  }
  // 끄던 칸이 화면이 바뀌며 사라져도 끝나면 삭제 칸·표시를 정리
  let lastDragOver = 0;
  document.addEventListener('dragover', () => { lastDragOver = Date.now(); }, true);
  document.addEventListener('drop', () => { setTimeout(endItemDrag, 0); }, true);
  document.addEventListener('pointermove', () => {
    if (!tlMoving && Date.now() - lastDragOver > 400 && (document.body.classList.contains('drag-event') || document.body.classList.contains('drag-task'))) endItemDrag();
  });

  /* 할 일 */
  function renderTasks(el) {
    const today = todayStr();
    let list = state.tasks.slice();
    if (ui.taskFilter === 'day') list = list.filter((t) => t.date === ui.selectedDate);
    list.sort((a, b) => (a.done - b.done) || ((a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : 0));

    const dateChip = (t) => {
      if (!t.date) return '';
      const diff = Math.round((parseYmd(t.date) - parseYmd(today)) / 86400000);
      const label = { 0: '오늘', 1: '내일', [-1]: '어제' }[diff] || formatDateKo(t.date).replace(/ \(.\)$/, '');
      return `<span class="td ${diff < 0 && !t.done ? 'overdue' : ''}">${label}</span>`;
    };

    el.innerHTML = `
      <header class="panel-head">
        <h2>할 일</h2>
        <div class="head-actions">
          <div class="seg">
            <button data-f="all" class="${ui.taskFilter === 'all' ? 'on' : ''}">전체</button>
            <button data-f="day" class="${ui.taskFilter === 'day' ? 'on' : ''}">선택한 날</button>
          </div>
        </div>
      </header>
      <div class="task-add"><input type="text" placeholder="할 일 추가 (예: 내일 보고서 제출)" aria-label="할 일 추가"></div>
      <ul class="task-list">
        ${list.map((t) => {
          const subs = t.subs || [];
          const open = ui.openTasks.has(t.id);
          const doneN = subs.filter((x) => x.done).length;
          return `
          <li class="task ${t.done ? 'done' : ''}" data-id="${t.id}" draggable="true">
            <input type="checkbox" ${t.done ? 'checked' : ''} aria-label="완료">
            <span class="tt">${t.repeat ? `<span class="rp" title="${esc(K.repeatLabel(t.repeat, t.date || today))}">↻</span>` : ''}${esc(t.title)}</span>
            ${subs.length ? `<button class="sub-prog ${doneN === subs.length ? 'all' : ''}" title="세부 항목 ${open ? '접기' : '펼치기'}">${open ? '▾' : '▸'} ${doneN}/${subs.length}</button>` : ''}
            <span class="pcs">${propChips(t)}</span>
            ${dateChip(t)}
            <button class="x" title="삭제" aria-label="삭제">×</button>
          </li>
          ${open ? subs.map((x) => `<li class="sub-row ${x.done ? 'done' : ''}" data-task="${t.id}" data-sub="${x.id}">
            <input type="checkbox" ${x.done ? 'checked' : ''} aria-label="세부 항목 완료"><span>${esc(x.title)}</span></li>`).join('') : ''}`;
        }).join('') || `<li class="task-empty">${ui.taskFilter === 'day' ? '이 날짜의 할 일이 없습니다' : '할 일이 없습니다'}</li>`}
      </ul>
      <div class="task-hint">할 일을 달력이나 타임라인으로 끌어다 놓을 수 있습니다</div>`;

    for (const b of $$('.seg button', el)) b.onclick = () => { ui.taskFilter = b.dataset.f; render(); };

    const input = $('.task-add input', el);
    input.onkeydown = (e) => {
      if (e.key !== 'Enter' || isComposing(e)) return;
      const v = input.value.trim();
      if (!v) return;
      const r = parseText(v);
      const date = r.hasDate ? r.date : (ui.taskFilter === 'day' ? ui.selectedDate : null);
      mutate(r.repeat ? `반복 할 일을 추가했습니다 (${K.repeatLabel(r.repeat, date || todayStr())})` : '할 일을 추가했습니다',
        (s) => s.tasks.push({ id: uid(), title: r.title || v, done: false, date: r.repeat ? (date || todayStr()) : date, memo: '', props: {}, repeat: r.repeat || null }));
      const again = $('.panel-tasks .task-add input');
      if (again) again.focus();
    };

    for (const li of $$('.task[data-id]', el)) {
      const id = li.dataset.id;
      $('input[type="checkbox"]', li).onchange = (e) => toggleTask(id, e.target.checked);
      $('.tt', li).onclick = () => openTaskModal(findTask(state, id));
      const prog = $('.sub-prog', li);
      if (prog) prog.onclick = () => { if (ui.openTasks.has(id)) ui.openTasks.delete(id); else ui.openTasks.add(id); render(); };
      $('.x', li).onclick = () => mutate('할 일을 삭제했습니다', (s) => { s.tasks = s.tasks.filter((t) => t.id !== id); });
      li.ondragstart = (e) => { e.dataTransfer.setData('text/task', id); e.dataTransfer.effectAllowed = 'move'; startItemDrag('task'); };
      li.ondragend = endItemDrag;
    }
    // 달력의 일정을 할 일 목록에 놓으면 할 일로 바뀜
    el.ondragover = (e) => { if (e.dataTransfer.types.includes('text/event')) { e.preventDefault(); el.classList.add('over'); } };
    el.ondragleave = (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); };
    el.ondrop = (e) => {
      const raw = e.dataTransfer.getData('text/event');
      if (!raw) return;
      e.preventDefault();
      endItemDrag();
      const d = JSON.parse(raw);
      const inst = instOf(d.id, d.occ);
      if (inst) eventToTask(inst);
    };
    for (const row of $$('.sub-row', el)) {
      $('input', row).onchange = (e) => mutate(null, (s) => {
        const t = findTask(s, row.dataset.task);
        const x = t && (t.subs || []).find((y) => y.id === row.dataset.sub);
        if (x) x.done = e.target.checked;
      });
    }
  }

  // 할 일 완료. 반복 할 일은 완료 기록을 남기고 다음 날짜로 넘어감
  function toggleTask(id, done) {
    const t = findTask(state, id);
    if (!t) return;
    if (done && t.repeat && t.date) {
      const tomorrowOfDue = shiftYmd(t.date, 1);
      const from = tomorrowOfDue > todayStr() ? tomorrowOfDue : todayStr();
      const next = nextOccurrence({ date: t.date, repeat: t.repeat, exdates: t.exdates || [] }, from);
      mutate(next ? `완료했습니다. 다음은 ${formatDateKo(next)}` : '완료했습니다 (반복 끝)', (s) => {
        const x = findTask(s, id);
        s.tasks.push(Object.assign(JSON.parse(JSON.stringify(x)), { id: uid(), done: true, repeat: null }));
        if (next) { x.date = next; (x.subs || []).forEach((y) => { y.done = false; }); } else x.done = true;
      });
      return;
    }
    mutate(done ? '완료했습니다' : '완료를 취소했습니다', (s) => { const x = findTask(s, id); if (x) x.done = done; });
  }

  /* ───────── 빠른 입력 ───────── */
  function describeParse(r) {
    const chips = [];
    if (r.date) chips.push(`<span class="qp-chip"><b>날짜</b>${esc(r.type === 'event' ? rangeKo(r.date, r.endDate) : formatDateKo(r.date))}</span>`);
    if (r.type === 'event') chips.push(`<span class="qp-chip"><b>시간</b>${r.start ? `${r.start}–${r.end}` : '종일'}</span>`);
    if (r.location) chips.push(`<span class="qp-chip"><b>장소</b>${esc(r.location)}</span>`);
    if (r.repeat) chips.push(`<span class="qp-chip"><b>반복</b>${esc(K.repeatLabel(r.repeat, r.date || todayStr()))}</span>`);
    return chips.join('');
  }

  function quickParse() {
    const v = $('#quick').value;
    const r = parseText(v);
    if (ui.quickType && ui.quickType !== r.type) {
      r.type = ui.quickType;
      if (r.type === 'event' && !r.date) r.date = ui.selectedDate;
    }
    return r;
  }

  function updateQuickPreview() {
    const input = $('#quick');
    const box = $('#quick-preview');
    if (!input.value.trim()) { box.hidden = true; ui.quickType = null; return; }
    const r = quickParse();
    box.innerHTML = `
      <div class="qp-row">
        <button class="qp-type ${r.type}" id="qp-type" title="눌러서 종류 바꾸기">${r.type === 'event' ? '일정' : '할 일'}</button>
        <span class="qp-title">${esc(r.title) || '<span style="color:var(--faint)">(제목 없음)</span>'}</span>
        ${describeParse(r)}
      </div>
      <div class="qp-hint"><span><kbd>Enter</kbd> 추가</span><span><kbd>Shift</kbd>+<kbd>Enter</kbd> 자세히 입력</span><span><kbd>Esc</kbd> 취소</span></div>`;
    box.hidden = false;
    $('#qp-type').onmousedown = (e) => {
      e.preventDefault();
      ui.quickType = r.type === 'event' ? 'task' : 'event';
      updateQuickPreview();
    };
  }

  function addFromParse(r, raw) {
    const title = r.title || raw || '(제목 없음)';
    if (r.type === 'task') {
      const date = r.hasDate ? r.date : (r.repeat ? todayStr() : null);
      mutate(`할 일 "${title}" 추가${r.repeat ? ` (${K.repeatLabel(r.repeat, date)})` : ''}`,
        (s) => s.tasks.push({ id: uid(), title, done: false, date, memo: '', props: {}, repeat: r.repeat || null }));
    } else {
      const date = r.date || ui.selectedDate;
      mutate(`${rangeKo(date, r.endDate)}에 "${title}" 추가`, (s) => s.events.push({
        id: uid(), title, date, endDate: r.endDate || null, start: r.start, end: r.end, location: r.location || '', color: COLORS[0], memo: '',
        props: {}, repeat: r.repeat || null, exdates: [],
      }));
      if (!timelineDates().includes(date) || date.slice(0, 7) !== ui.viewMonth) {
        ui.selectedDate = date; ui.viewMonth = date.slice(0, 7);
        if (r.start) ui.tlScroll = Math.max(0, toMin(r.start) / 60 - 2) * HOUR_PX;
        render();
      }
    }
  }

  function initQuickInput() {
    const input = $('#quick');
    input.addEventListener('input', () => { updateQuickPreview(); });
    input.addEventListener('focus', updateQuickPreview);
    input.addEventListener('blur', () => setTimeout(() => { $('#quick-preview').hidden = true; }, 120));
    input.addEventListener('keydown', (e) => {
      if (isComposing(e)) return;
      if (e.key === 'Escape') { input.value = ''; ui.quickType = null; updateQuickPreview(); input.blur(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const raw = input.value.trim();
      if (!raw) return;
      const r = quickParse();
      if (e.shiftKey) {
        input.blur();
        if (r.type === 'task') openTaskModal({ title: r.title, date: r.hasDate ? r.date : null, repeat: r.repeat }, true);
        else openEventModal({ title: r.title, date: r.date, endDate: r.endDate, start: r.start, end: r.end, location: r.location, repeat: r.repeat }, true);
      } else {
        addFromParse(r, raw);
      }
      input.value = '';
      ui.quickType = null;
      updateQuickPreview();
    });
  }

  /* ───────── 모달 ───────── */
  function openModal(html, onMount, opts = {}) {
    const root = $('#modal-root');
    root.innerHTML = `<div class="overlay"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
    root.hidden = false;
    const overlay = $('.overlay', root);
    overlay.onmousedown = (e) => { if (e.target === overlay) closeModal(); };
    const modal = $('.modal', root);
    onMount && onMount(modal);
    const first = opts.focus === false ? null : $('input[type="text"], textarea', modal);
    if (first) { first.focus(); first.select && first.select(); }
  }
  function closeModal() {
    const root = $('#modal-root');
    root.hidden = true;
    root.innerHTML = '';
  }

  function colorPicker(current) {
    return `<div class="swatches">${COLORS.map((c) => `<button type="button" class="swatch ${c === current ? 'on' : ''}" data-c="${c}" style="--c:${c}" aria-label="색 ${c}"></button>`).join('')}</div>`;
  }

  /* 반복 일정 */
  const REPEAT_OPTS = [
    ['none', '반복 안 함'], ['daily', '매일'], ['weekdays', '평일 (월~금)'], ['weekly', '매주'],
    ['biweekly', '격주'], ['monthly', '매월 (같은 날짜)'], ['monthlyNth', '매월 (몇째 주 요일)'], ['monthlyLast', '매월 (마지막 주 요일)'],
    ['yearly', '매년'], ['lunar', '매년 (음력)'],
  ];

  function repeatToKey(rep) {
    if (!rep) return 'none';
    if (rep.freq === 'monthly' && rep.week) return rep.week === -1 ? 'monthlyLast' : 'monthlyNth';
    if (rep.freq === 'weekly') {
      if ((rep.interval || 1) === 2) return 'biweekly';
      if ((rep.interval || 1) === 1 && rep.days && rep.days.join(',') === '1,2,3,4,5') return 'weekdays';
      return 'weekly';
    }
    return rep.freq;
  }

  // date: 시작일 (매월 N째 요일 계산에 사용)
  function keyToRepeat(key, days, until, date) {
    let rep = null;
    const d = parseYmd(date || todayStr());
    if (key === 'monthlyNth') rep = { freq: 'monthly', interval: 1, week: Math.min(K.weekOfMonth(d), 5), wd: d.getDay() };
    else if (key === 'monthlyLast') rep = { freq: 'monthly', interval: 1, week: -1, wd: d.getDay() };
    if (key === 'daily') rep = { freq: 'daily', interval: 1 };
    else if (key === 'weekdays') rep = { freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] };
    else if (key === 'weekly' || key === 'biweekly') rep = { freq: 'weekly', interval: key === 'biweekly' ? 2 : 1, days: days.slice().sort() };
    else if (key === 'monthly') rep = { freq: 'monthly', interval: 1 };
    if (rep && rep.week === -1 && !K.isLastWeekday(d)) rep = null; // 마지막 주가 아닌 날은 "마지막 요일"로 반복할 수 없음
    else if (key === 'yearly') rep = { freq: 'yearly', interval: 1 };
    else if (key === 'lunar') rep = { freq: 'lunar', interval: 1 };
    if (rep && until) rep.until = until;
    return rep;
  }

  /** 반복 일정의 한 회차(occ)를 scope('one'|'after'|'all')만큼 바꾸거나(changes) 지움(changes=null) */
  function changeOccurrence(occ, scope, changes, label) {
    const occDate = occ.date;
    mutate(label, (s) => {
      const ser = findEvent(s, occ.id);
      if (!ser) return;
      const base = JSON.parse(JSON.stringify(ser));
      const span = K.spanDays(ser);
      // 새로 떼어 낸 일정의 끝나는 날: 바꾼 값이 있으면 그것, 없으면 원래 기간만큼
      const endFor = (date) => (changes && changes.endDate !== undefined ? changes.endDate : span ? shiftYmd(date, span) : null);
      if (scope === 'after' && occDate <= ser.date) scope = 'all';
      if (scope === 'one') {
        ser.exdates = Array.from(new Set([...(ser.exdates || []), occDate]));
        if (changes) {
          const date = changes.date || occDate;
          s.events.push(Object.assign(base, changes, { id: uid(), date, endDate: endFor(date), repeat: null, exdates: [] }));
        }
      } else if (scope === 'after') {
        ser.repeat = Object.assign({}, ser.repeat, { until: ymd(addDays(parseYmd(occDate), -1)) });
        if (changes) {
          const date = changes.date || occDate;
          s.events.push(Object.assign(base, changes, {
            id: uid(), date, endDate: endFor(date),
            exdates: (base.exdates || []).filter((x) => x > occDate),
            repeat: changes.repeat === undefined ? base.repeat : changes.repeat,
          }));
        }
      } else if (!changes) {
        s.events = s.events.filter((x) => x.id !== ser.id);
      } else {
        // 반복 전체: 이 회차를 옮긴 만큼 시작일도 옮기고, 기간은 이 회차 기준으로 맞춤
        const delta = changes.date ? dayDiff(occDate, changes.date) : 0;
        const newSpan = changes.endDate !== undefined
          ? (changes.endDate ? dayDiff(changes.date || occDate, changes.endDate) : 0) : span;
        Object.assign(ser, changes, { date: shiftYmd(ser.date, delta) });
        if (changes.repeat === null) { ser.date = changes.date || occDate; ser.exdates = []; }
        ser.endDate = newSpan > 0 ? shiftYmd(ser.date, newSpan) : null;
      }
    });
  }

  function scopePicker(title, onPick) {
    openModal(`
      <h3>${title}</h3>
      <p class="muted-s" style="margin-top:-6px">반복 일정입니다. 어디까지 적용할까요?</p>
      <div class="scope-list">
        <button class="btn" data-scope="one">이 날만</button>
        <button class="btn" data-scope="after">이 날부터 이후 모두</button>
        <button class="btn" data-scope="all">반복 전체</button>
      </div>
      <div class="modal-actions"><span class="spacer"></span><button class="btn ghost" data-act="cancel">취소</button></div>`, (m) => {
      for (const b of $$('[data-scope]', m)) b.onclick = () => { closeModal(); onPick(b.dataset.scope); };
      $('[data-act="cancel"]', m).onclick = closeModal;
      $('[data-scope="one"]', m).focus();
    }, { focus: false });
  }

  function openEventModal(ev, isNew = false) {
    if (!ev) return;
    const d = Object.assign({ title: '', date: ui.selectedDate, start: '09:00', end: '10:00', location: '', color: COLORS[0], memo: '', repeat: null }, ev);
    // 새 일정은 start를 명시적으로 비워 넘긴 경우(날짜만 입력)에만 종일
    const allDay = isNew ? ('start' in ev && ev.start == null) : !d.start;
    const isOcc = !isNew && !!d.repeat;
    let color = d.color;
    const repKey = repeatToKey(d.repeat);
    const repDays = d.repeat && d.repeat.days && d.repeat.days.length ? d.repeat.days : [parseYmd(d.date).getDay()];

    openModal(`
      <h3>${isNew ? '새 일정' : '일정 편집'}${isOcc ? ` <span class="sub-badge">↻ ${esc(K.repeatLabel(d.repeat, d.seriesDate || d.date))}</span>` : ''}</h3>
      <label class="field"><span>제목</span><input type="text" name="title" value="${esc(d.title)}" placeholder="무엇을 하나요?"></label>
      <div class="field-row">
        <label class="field"><span>날짜</span><input type="date" name="date" value="${esc(d.date)}"></label>
        <label class="field tfield"><span>시작</span><input type="time" name="start" step="300" value="${esc(d.start || '09:00')}"></label>
        <label class="field tfield"><span>끝</span><input type="time" name="end" step="300" value="${esc(d.end || '10:00')}"></label>
      </div>
      <div class="check-row">
        <label class="check"><input type="checkbox" name="allday" ${allDay ? 'checked' : ''}> 종일</label>
        <label class="check"><input type="checkbox" name="multi" ${isMulti(d) ? 'checked' : ''}> 여러 날</label>
        <label class="multi-end">끝나는 날 <input type="date" name="endDate" value="${esc(isMulti(d) ? d.endDate : shiftYmd(d.date, 1))}"></label>
      </div>
      <div class="field">
        <span>반복</span>
        <div class="rep-row">
          <select name="repeat">${REPEAT_OPTS.map(([k, l]) => `<option value="${k}" ${k === repKey ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <div class="wd-chips">${[0, 1, 2, 3, 4, 5, 6].map((i) => (i + state.settings.weekStart) % 7).map((w) =>
            `<button type="button" class="ochip ${repDays.includes(w) ? 'on' : ''}" data-wd="${w}" style="--c:var(--accent)">${WD_NAMES[w]}</button>`).join('')}</div>
        </div>
        <div class="rep-more">
          <label class="rep-until">종료일 <input type="date" name="until" value="${esc((d.repeat && d.repeat.until) || '')}"></label>
          <span class="rep-hint muted-s"></span>
        </div>
      </div>
      <label class="field"><span>장소</span><input type="text" name="location" value="${esc(d.location)}" placeholder="선택"></label>
      <div class="quick-links"><span>바로 찾아보기</span>
        <button type="button" data-link="naver-map">네이버 지도</button>
        <button type="button" data-link="kakao-map">카카오맵</button>
        <button type="button" data-link="naver">네이버 검색</button>
        <button type="button" data-link="google">구글</button>
        <button type="button" data-link="ai" class="ai-link">AI에게 묻기</button>
      </div>
      <div class="field"><span>색</span>${colorPicker(color)}</div>
      ${propFields(d)}
      <label class="field"><span>메모</span><textarea name="memo" placeholder="선택">${esc(d.memo)}</textarea></label>
      <div class="modal-actions">
        ${isNew ? '' : '<button type="button" class="btn danger" data-act="delete">삭제</button>'}
        <span class="spacer"></span>
        <button type="button" class="btn" data-act="cancel">취소</button>
        <button type="button" class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      const syncAllDay = () => $$('.tfield', m).forEach((x) => { x.style.opacity = f('allday').checked ? .35 : 1; x.querySelector('input').disabled = f('allday').checked; });
      f('allday').onchange = syncAllDay;
      const syncMulti = () => {
        $('.multi-end', m).style.display = f('multi').checked ? '' : 'none';
        if (f('multi').checked && !(f('endDate').value > f('date').value)) f('endDate').value = shiftYmd(f('date').value || d.date, 1);
      };
      f('multi').onchange = syncMulti;
      f('endDate').onchange = () => { if (f('endDate').value <= f('date').value) { f('multi').checked = false; syncMulti(); } };
      syncMulti();
      bindPropFields(m);
      syncAllDay();
      for (const s of $$('.swatch', m)) s.onclick = () => { color = s.dataset.c; $$('.swatch', m).forEach((x) => x.classList.toggle('on', x === s)); };

      const selDays = () => $$('.wd-chips .ochip.on', m).map((b) => +b.dataset.wd);
      const readRepeat = () => {
        const date = f('date').value || d.date;
        // 바꾸지 않았으면 원래 규칙(간격 등)을 그대로 유지
        if (f('repeat').value === repKey && d.repeat && !['weekly', 'biweekly'].includes(repKey)) {
          return Object.assign({}, d.repeat, { until: f('until').value || undefined });
        }
        return keyToRepeat(f('repeat').value, selDays().length ? selDays() : [parseYmd(date).getDay()], f('until').value || null, date);
      };
      const syncRepeat = () => {
        const k = f('repeat').value;
        $('.wd-chips', m).style.display = k === 'weekly' || k === 'biweekly' ? '' : 'none';
        $('.rep-more', m).style.display = k === 'none' ? 'none' : '';
        const rep = readRepeat();
        $('.rep-hint', m).textContent = rep ? K.repeatLabel(rep, f('date').value || d.date)
          : k === 'monthlyLast' ? '이 날짜는 그 달의 마지막 주가 아닙니다. 날짜를 마지막 주로 바꿔 주세요' : '';
      };
      for (const b of $$('[data-link]', m)) b.onclick = () => {
        const title = f('title').value.trim(), loc = f('location').value.trim();
        if (b.dataset.link === 'ai') {
          const when = `${f('date').value}${f('allday').checked ? '' : ` ${f('start').value}`}`;
          closeModal();
          window.ScheduleAI.open(`"${title || '이 일정'}" (${when}${loc ? `, 장소: ${loc}` : ''}) 일정에 대해 알려줘. 장소 정보, 가는 방법, 미리 챙길 것을 짧게 정리해줘.`, true);
          return;
        }
        const q = b.dataset.link.endsWith('map') ? (loc || title) : `${title} ${loc}`.trim();
        if (!q) { toast('제목이나 장소를 먼저 입력해 주세요'); return; }
        window.open(LINKS[b.dataset.link](q), '_blank', 'noopener');
      };
      f('repeat').onchange = syncRepeat;
      f('date').onchange = () => { syncRepeat(); syncMulti(); };
      f('until').onchange = syncRepeat;
      for (const b of $$('.wd-chips .ochip', m)) b.onclick = () => { b.classList.toggle('on'); syncRepeat(); };
      syncRepeat();

      const saveIt = () => {
        const title = f('title').value.trim();
        if (!title) { f('title').focus(); return; }
        const isAll = f('allday').checked;
        const start = isAll ? null : f('start').value || '09:00';
        const date = f('date').value || ui.selectedDate;
        const endDate = f('multi').checked && f('endDate').value > date ? f('endDate').value : null;
        let end = isAll ? null : f('end').value || toHM(toMin(start) + 60);
        if (!isAll && !endDate && toMin(end) <= toMin(start)) end = toHM(Math.min(toMin(start) + 60, 24 * 60 - 1));
        const data = {
          title, date, endDate, start, end, location: f('location').value.trim(),
          color, memo: f('memo').value, props: readPropFields(m), repeat: readRepeat(),
        };
        closeModal();
        if (isNew) {
          mutate(`"${title}" 일정을 추가했습니다`, (s) => s.events.push(Object.assign({ id: uid(), exdates: [] }, data)));
        } else if (isOcc) {
          scopePicker('반복 일정 수정', (scope) => {
            changeOccurrence(ev, scope, data, { one: '이 날만 수정했습니다', after: '이 날부터 수정했습니다', all: '반복 전체를 수정했습니다' }[scope]);
          });
          return;
        } else {
          mutate('일정을 수정했습니다', (s) => Object.assign(findEvent(s, ev.id) || {}, data));
        }
        if (data.date !== ui.selectedDate && !timelineDates().includes(data.date)) goDate(data.date);
      };
      $('[data-act="save"]', m).onclick = saveIt;
      $('[data-act="cancel"]', m).onclick = closeModal;
      const del = $('[data-act="delete"]', m);
      if (del) del.onclick = () => {
        closeModal();
        if (isOcc) scopePicker('반복 일정 삭제', (scope) => changeOccurrence(ev, scope, null, { one: '이 날만 삭제했습니다', after: '이 날부터 삭제했습니다', all: '반복 전체를 삭제했습니다' }[scope]));
        else mutate('일정을 삭제했습니다', (s) => { s.events = s.events.filter((x) => x.id !== ev.id); });
      };
      m.onkeydown = (e) => {
        if (e.key === 'Enter' && !isComposing(e) && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); saveIt(); }
      };
    });
  }

  function openTaskModal(task, isNew = false) {
    if (!task) return;
    const d = Object.assign({ title: '', date: null, done: false, memo: '', repeat: null, subs: [] }, task);
    const repKey = repeatToKey(d.repeat);
    let subs = JSON.parse(JSON.stringify(d.subs || []));
    openModal(`
      <h3>${isNew ? '새 할 일' : '할 일 편집'}</h3>
      <label class="field"><span>제목</span><input type="text" name="title" value="${esc(d.title)}"></label>
      <div class="field-row">
        <label class="field"><span>날짜 (비워 두면 날짜 없음)</span><input type="date" name="date" value="${esc(d.date || '')}"></label>
        <label class="field"><span>반복</span>
          <select name="repeat">${REPEAT_OPTS.map(([k, l]) => `<option value="${k}" ${k === repKey ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </label>
      </div>
      <p class="rep-hint muted-s" style="margin:-6px 0 10px"></p>
      <label class="check"><input type="checkbox" name="done" ${d.done ? 'checked' : ''}> 완료</label>
      <div class="field"><span>세부 항목</span>
        <ul class="sub-edit"></ul>
        <input type="text" class="sub-add" placeholder="세부 항목 추가 후 Enter (예: 여권 챙기기)" aria-label="세부 항목 추가">
      </div>
      ${propFields(d)}
      <label class="field"><span>메모</span><textarea name="memo">${esc(d.memo)}</textarea></label>
      <div class="modal-actions">
        ${isNew ? '' : '<button type="button" class="btn danger" data-act="delete">삭제</button>'}
        ${isNew ? '' : '<button type="button" class="btn" data-act="toevent">일정으로 바꾸기</button>'}
        <span class="spacer"></span>
        <button type="button" class="btn" data-act="cancel">취소</button>
        <button type="button" class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      bindPropFields(m);
      const readRepeat = () => {
        const k = f('repeat').value;
        if (k === repKey && d.repeat) return d.repeat; // 바꾸지 않았으면 원래 규칙 유지 (요일 여러 개 등)
        const date = f('date').value || todayStr();
        return keyToRepeat(k, [parseYmd(date).getDay()], null, date);
      };
      const syncRepeat = () => {
        const rep = readRepeat();
        $('.rep-hint', m).textContent = rep ? `${K.repeatLabel(rep, f('date').value || todayStr())} · 완료하면 다음 날짜로 넘어갑니다` : '';
      };
      f('repeat').onchange = syncRepeat;
      f('date').onchange = syncRepeat;
      syncRepeat();

      const drawSubs = () => {
        $('.sub-edit', m).innerHTML = subs.map((x, i) => `<li data-i="${i}">
          <input type="checkbox" ${x.done ? 'checked' : ''} aria-label="완료">
          <input type="text" value="${esc(x.title)}" aria-label="세부 항목">
          <button type="button" class="x" title="삭제" aria-label="삭제">×</button></li>`).join('');
        for (const li of $$('.sub-edit li', m)) {
          const i = +li.dataset.i;
          $('input[type="checkbox"]', li).onchange = (e) => { subs[i].done = e.target.checked; };
          $('input[type="text"]', li).oninput = (e) => { subs[i].title = e.target.value; };
          $('.x', li).onclick = () => { subs.splice(i, 1); drawSubs(); };
        }
      };
      drawSubs();
      const subAdd = $('.sub-add', m);
      subAdd.onkeydown = (e) => {
        if (e.key !== 'Enter' || isComposing(e)) return;
        e.preventDefault(); e.stopPropagation();
        const v = subAdd.value.trim();
        if (!v) return;
        subs.push({ id: uid(), title: v, done: false });
        subAdd.value = '';
        drawSubs();
      };

      const saveIt = () => {
        const title = f('title').value.trim();
        if (!title) { f('title').focus(); return; }
        const repeat = readRepeat();
        const data = {
          title, date: f('date').value || (repeat ? todayStr() : null), done: f('done').checked, memo: f('memo').value, props: readPropFields(m),
          repeat, subs: subs.filter((x) => x.title.trim()).map((x) => Object.assign(x, { title: x.title.trim() })),
        };
        closeModal();
        if (isNew) mutate('할 일을 추가했습니다', (s) => s.tasks.push(Object.assign({ id: uid() }, data)));
        else mutate('할 일을 수정했습니다', (s) => Object.assign(findTask(s, task.id) || {}, data));
      };
      $('[data-act="save"]', m).onclick = saveIt;
      $('[data-act="cancel"]', m).onclick = closeModal;
      const del = $('[data-act="delete"]', m);
      if (del) del.onclick = () => { closeModal(); mutate('할 일을 삭제했습니다', (s) => { s.tasks = s.tasks.filter((x) => x.id !== task.id); }); };
      const toEv = $('[data-act="toevent"]', m);
      if (toEv) toEv.onclick = () => {
        closeModal();
        const date = f('date').value || ui.selectedDate;
        mutate('할 일을 종일 일정으로 바꿨습니다', (s) => {
          s.tasks = s.tasks.filter((x) => x.id !== task.id);
          s.events.push({ id: uid(), title: d.title, date, start: null, end: null, location: '', color: COLORS[1], memo: d.memo || '', props: d.props || {} });
        }, { noTrash: true });
        goDate(date);
      };
      m.onkeydown = (e) => {
        if (e.key === 'Enter' && !isComposing(e) && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON') { e.preventDefault(); saveIt(); }
      };
    });
  }

  /* 하루 전체 보기 (달력의 "+N개 더") */
  function openDayModal(ds) {
    const evs = eventsOn(ds);
    const tasks = state.tasks.filter((t) => t.date === ds);
    const { hol, lunar } = dayInfo(ds);
    openModal(`
      <h3>${formatDateKo(ds)}${hol ? ` <span class="sub hol">${esc(hol)}</span>` : ''}${lunar ? ` <span class="muted-s">음력 ${lunar}</span>` : ''}</h3>
      <div class="day-list">
        ${evs.map((e, i) => `<button class="day-item" data-i="${i}" style="--c:${e.color}">
          <span class="dt">${isMulti(e) ? esc(spanLabel(e)) : e.start ? `${e.start}–${e.end}` : '종일'}</span>
          <span class="dn">${e.repeat ? '↻ ' : ''}${esc(e.title)}${e.location ? ` <span class="muted-s">· ${esc(e.location)}</span>` : ''}</span></button>`).join('') || '<p class="muted-s">일정이 없습니다</p>'}
        ${tasks.length ? `<div class="section-label" style="margin-top:10px">할 일</div>${tasks.map((t) => `<button class="day-item task-item ${t.done ? 'done' : ''}" data-t="${t.id}"><span class="dt">${t.done ? '✓' : '○'}</span><span class="dn">${esc(t.title)}</span></button>`).join('')}` : ''}
      </div>
      <div class="modal-actions">
        <button class="btn" data-act="new">+ 이 날 새 일정</button>
        <span class="spacer"></span>
        <button class="btn" data-act="go">타임라인에서 보기</button>
        <button class="btn primary" data-act="close">닫기</button>
      </div>`, (m) => {
      for (const b of $$('[data-i]', m)) b.onclick = () => { closeModal(); openEventModal(evs[+b.dataset.i]); };
      for (const b of $$('[data-t]', m)) b.onclick = () => { closeModal(); openTaskModal(findTask(state, b.dataset.t)); };
      $('[data-act="new"]', m).onclick = () => { closeModal(); openEventModal({ date: ds }, true); };
      $('[data-act="go"]', m).onclick = () => { closeModal(); goDate(ds); };
      $('[data-act="close"]', m).onclick = closeModal;
    }, { focus: false });
  }

  /* 휴지통 */
  function openTrash() {
    const draw = (m) => {
      const list = state.trash;
      m.innerHTML = `
        <h3>휴지통</h3>
        <p class="muted-s" style="margin-top:-6px">지운 일정과 할 일은 30일 동안 여기에 남습니다.</p>
        <div class="trash-list">
          ${list.map((t, i) => {
            const x = t.item;
            const when = new Date(t.at);
            return `<div class="trash-row" data-i="${i}">
              <span class="tk ${t.kind}">${t.kind === 'event' ? '일정' : '할 일'}</span>
              <span class="tn">${esc(x.title)}<span class="muted-s"> · ${x.date ? esc(formatDateKo(x.date)) : '날짜 없음'}</span></span>
              <span class="muted-s tw">${when.getMonth() + 1}/${when.getDate()} ${pad(when.getHours())}:${pad(when.getMinutes())} 삭제</span>
              <button class="btn sm" data-act="restore">복구</button>
              <button class="btn sm ghost danger" data-act="purge" title="완전히 지우기">완전 삭제</button>
            </div>`;
          }).join('') || '<p class="muted-s">휴지통이 비어 있습니다.</p>'}
        </div>
        <div class="modal-actions">
          ${list.length ? '<button class="btn danger" data-act="empty">휴지통 비우기</button>' : ''}
          <span class="spacer"></span><button class="btn primary" data-act="close">닫기</button>
        </div>`;
      for (const row of $$('.trash-row', m)) {
        const i = +row.dataset.i;
        $('[data-act="restore"]', row).onclick = () => {
          const t = state.trash[i];
          mutate(`"${t.item.title}"을(를) 복구했습니다`, (s) => {
            s.trash.splice(i, 1);
            const key = t.kind === 'event' ? 'events' : 'tasks';
            if (!s[key].some((y) => y.id === t.item.id)) s[key].push(t.item);
          });
          draw(m);
        };
        $('[data-act="purge"]', row).onclick = () => { mutate(null, (s) => { s.trash.splice(i, 1); }); draw(m); };
      }
      const empty = $('[data-act="empty"]', m);
      if (empty) empty.onclick = () => { mutate('휴지통을 비웠습니다', (s) => { s.trash = []; }); draw(m); };
      $('[data-act="close"]', m).onclick = closeModal;
    };
    openModal('', draw);
  }

  /* 화면 배치 */
  function openLayoutModal() {
    const draw = (m) => {
      const panels = state.layout.panels;
      m.innerHTML = `
        <h3>화면 배치</h3>
        <div class="section-label">빠른 배치</div>
        <div class="presets">${Object.keys(PRESETS).map((n) => `<button class="btn sm" data-preset="${n}">${n}</button>`).join('')}</div>
        <div class="section-label">패널 (위에 있을수록 먼저 보입니다)</div>
        ${panels.map((p, i) => `
          <div class="layout-row ${p.visible ? '' : 'off'}" data-i="${i}">
            <input type="checkbox" ${p.visible ? 'checked' : ''} title="보이기" aria-label="${PANEL_META[p.id].name} 보이기">
            <span class="name">${PANEL_META[p.id].name}</span>
            <select aria-label="너비">${WIDTHS.some((w) => w.v === p.width) ? '' : `<option value="${p.width}" selected>너비 직접 조절 (${Math.round(p.width / 12 * 100)}%)</option>`}${WIDTHS.map((w) => `<option value="${w.v}" ${w.v === p.width ? 'selected' : ''}>너비 ${w.label}</option>`).join('')}</select>
            <button class="nav-btn" data-mv="-1" ${i === 0 ? 'disabled' : ''} title="위로">↑</button>
            <button class="nav-btn" data-mv="1" ${i === panels.length - 1 ? 'disabled' : ''} title="아래로">↓</button>
          </div>`).join('')}
        <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">완료</button></div>`;

      const change = (fn) => { mutate(null, fn); draw(m); };
      for (const b of $$('[data-preset]', m)) b.onclick = () => change((s) => { s.layout = presetLayout(b.dataset.preset); });
      for (const row of $$('.layout-row', m)) {
        const i = +row.dataset.i;
        $('input', row).onchange = (e) => change((s) => { s.layout.panels[i].visible = e.target.checked; });
        $('select', row).onchange = (e) => change((s) => { s.layout.panels[i].width = +e.target.value; });
        for (const b of $$('[data-mv]', row)) b.onclick = () => change((s) => {
          const arr = s.layout.panels; const j = i + +b.dataset.mv;
          [arr[i], arr[j]] = [arr[j], arr[i]];
        });
      }
      $('[data-act="close"]', m).onclick = closeModal;
    };
    openModal('', draw);
  }

  function openHelp() {
    openModal(`
      <h3>사용법</h3>
      <div class="help-list">
        <kbd>/</kbd><span>빠른 입력창으로 이동</span>
        <kbd>Ctrl K</kbd><span>검색·명령 (일정 찾기, 이동, 만들기)</span>
        <kbd>Ctrl Z</kbd><span>방금 한 작업 되돌리기</span>
        <kbd>← →</kbd><span>전날 / 다음날</span>
        <kbd>T</kbd><span>오늘로 이동</span>
        <kbd>A</kbd><span>AI 도우미 열기·닫기</span>
        <kbd>Esc</kbd><span>창 닫기</span>
      </div>
      <div class="help-ex">
        <b>빠른 입력 예시</b><br>
        내일 오후 3시 민수랑 점심 @강남역<br>
        다음 주 화요일 저녁 7시 반 헬스<br>
        12월 25일 크리스마스 <span class="ex">(종일 일정)</span><br>
        금요일 10시부터 2시간 워크숍<br>
        할일: 내일 보고서 제출 <span class="ex">(할 일로 추가)</span><br>
        할일: 매주 화요일 분리수거 <span class="ex">(반복 할 일)</span><br>
        매주 월수금 아침 7시 수영 · 평일 9시 스탠드업 <span class="ex">(반복)</span><br>
        매월 마지막 금요일 6시 회식 · 매달 둘째 화요일 독서 모임<br>
        매년 음력 8월 15일 할머니 생신 <span class="ex">(음력 반복)</span><br>
        12월 24일~26일 제주 여행 · 금요일부터 2박 3일 캠핑 <span class="ex">(여러 날)</span><br>
        <span class="ex">숫자만 쓴 1~6시는 지금 ${state.settings.smallHour === 'am' ? '오전' : '오후'}으로 봅니다 (설정 → 표시·알림)</span>
      </div>
      <div class="help-ex">
        <b>마우스</b><br>
        타임라인 일정 끌기 → 시간 이동 · 아래 가장자리 끌기 → 길이 조절<br>
        타임라인 빈 곳 더블클릭 → 새 일정 · 달력 날짜 더블클릭 → 새 일정<br>
        패널 사이 경계를 옆으로 끌기 → 패널 너비 조절 (두 번 누르면 같은 너비)<br>
        타임라인 빈 곳을 위아래로 끌기 → 그 시간 범위로 새 일정<br>
        할 일을 타임라인/달력으로 끌기 → 일정으로 만들기 / 날짜 정하기<br>
        달력의 일정 끌기 → 다른 날로 옮기기<br>
        일정·할 일을 화면 아래 🗑 칸으로 끌기 → 삭제 (휴지통에서 복구)<br>
        일정을 할 일 목록으로 끌기 → 할 일로 바꾸기
      </div>
      <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">닫기</button></div>`,
    (m) => { $('[data-act="close"]', m).onclick = closeModal; });
  }

  /* ───────── 커맨드 바 ───────── */
  function commands() {
    const panelToggles = state.layout.panels.map((p) => ({
      label: `${PANEL_META[p.id].name} ${p.visible ? '숨기기' : '보이기'}`,
      run: () => mutate(null, (s) => { const x = s.layout.panels.find((y) => y.id === p.id); x.visible = !x.visible; }),
    }));
    return [
      { label: '오늘로 이동', hint: 'T', run: () => goDate(todayStr()) },
      { label: '빈 시간 찾기', run: openFreeSlots },
      { label: 'AI 도우미 열기', hint: 'A', run: () => window.ScheduleAI.open() },
      { label: '설정: AI 연결', run: () => openSettings('ai') },
      { label: '새 일정 만들기', run: () => openEventModal({}, true) },
      { label: '새 할 일 만들기', run: () => openTaskModal({}, true) },
      { label: '화면 배치 바꾸기', run: openLayoutModal },
      { label: '설정: 항목 만들기·고치기', run: () => openSettings('props') },
      { label: '설정: 공휴일·음력·주 시작', run: () => openSettings('display') },
      ...[[1, '하루'], [3, '3일'], [7, '주간']].map(([v, l]) => ({ label: `타임라인 ${l} 보기`, run: () => setTimelineDays(v) })),
      { label: '하루 템플릿 열기', run: openTemplates },
      ...state.templates.map((t) => ({ label: `템플릿 적용: ${t.name}`, hint: formatDateKo(ui.selectedDate), run: () => applyTemplate(t.id, ui.selectedDate) })),
      ...Object.keys(PRESETS).map((n) => ({ label: `배치: ${n}`, run: () => mutate(`배치를 "${n}"으로 바꿨습니다`, (s) => { s.layout = presetLayout(n); }) })),
      ...panelToggles,
      { label: '되돌리기', hint: 'Ctrl Z', run: undo },
      { label: '휴지통 열기 (지운 일정 복구)', hint: `${state.trash.length}개`, run: openTrash },
      { label: '백업 파일 저장', run: exportBackup },
      { label: '백업 파일 불러오기', run: importBackup },
      { label: '.ics로 내보내기 (구글·네이버 캘린더용)', run: exportICS },
      { label: '.ics 가져오기 (구글·네이버 캘린더에서)', run: importICS },
      { label: '설정: 백업·동기화', run: () => openSettings('data') },
      ...(syncCfg.token ? [{ label: '지금 동기화', hint: syncStatus.text, run: syncNow }] : []),
      { label: '설정: 테마·알림·1~6시 해석', run: () => openSettings('display') },
      { label: `${document.documentElement.dataset.theme === 'dark' ? '밝은' : '어두운'} 화면으로 바꾸기`,
        run: () => mutate(null, (s) => { s.settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; }) },
      { label: '완료한 할 일 모두 지우기', run: () => mutate('완료한 할 일을 지웠습니다', (s) => { s.tasks = s.tasks.filter((t) => !t.done); }) },
      { label: '예시 데이터 넣기', run: () => mutate('예시 데이터를 넣었습니다', (s) => { const x = seed(); s.events = x.events; s.tasks = x.tasks; }) },
      { label: '모든 일정과 할 일 지우기 (휴지통으로)', run: () => mutate('모두 지웠습니다 (휴지통에서 복구 가능)', (s) => { s.events = []; s.tasks = []; }) },
      { label: '사용법 보기', run: openHelp },
    ];
  }

  function paletteItems(q) {
    const query = q.trim();
    const lower = query.toLowerCase();
    const groups = [];
    const today = todayStr();
    const evItem = (e, occDate) => {
      const ds = occDate || nextOccurrence(e) || e.date;
      const inst = eventsOn(ds).find((x) => x.id === e.id) || e;
      return {
        label: e.title, color: e.color,
        hint: `${e.repeat ? `↻ ${K.repeatLabel(e.repeat, e.seriesDate || e.date)} · ` : ''}${formatDateKo(ds)} ${e.start ? e.start : '종일'}${e.location ? ` · ${e.location}` : ''}`,
        run: () => { goDate(ds); openEventModal(inst); },
      };
    };

    if (!query) {
      const upcoming = [];
      const nowHM = toHM(new Date().getHours() * 60 + new Date().getMinutes());
      for (let i = 0; i < 60 && upcoming.length < 6; i++) {
        const ds = ymd(addDays(parseYmd(today), i));
        for (const e of eventsOn(ds)) {
          if (upcoming.length >= 6) break;
          if (i === 0 && e.end && e.end < nowHM) continue;
          upcoming.push(evItem(e, ds));
        }
      }
      if (upcoming.length) groups.push(['다가오는 일정', upcoming]);
      groups.push(['명령', commands()]);
      return groups;
    }

    const r = parseText(query);
    const create = [];
    if (r.title || r.hasDate || r.hasTime) {
      create.push({
        label: `"${r.title || '(제목 없음)'}" ${r.type === 'event' ? '일정' : '할 일'} 만들기`,
        hint: r.type === 'event' ? `${r.repeat ? `↻ ${K.repeatLabel(r.repeat, r.date)} · ` : ''}${rangeKo(r.date, r.endDate)} ${r.start ? `${r.start}–${r.end}` : '종일'}` : (r.hasDate ? formatDateKo(r.date) : '날짜 없음'),
        run: () => addFromParse(r, query),
      });
    }
    const move = r.hasDate ? [{ label: `${formatDateKo(r.date, true)}로 이동`, run: () => goDate(r.date) }] : [];

    const hit = (...xs) => xs.join(' ').toLowerCase().includes(lower);
    const evHits = state.events
      .filter((e) => hit(e.title, e.location, e.memo, propSearchText(e)))
      .map((e) => ({ e, ds: nextOccurrence(e) || e.date }))
      .sort((a, b) => Math.abs(parseYmd(a.ds) - parseYmd(today)) - Math.abs(parseYmd(b.ds) - parseYmd(today)))
      .slice(0, 8).map(({ e, ds }) => evItem(e, ds));
    const taskHits = state.tasks
      .filter((t) => hit(t.title, t.memo, propSearchText(t)))
      .slice(0, 5).map((t) => ({
        label: t.title, color: t.done ? '#adb5bd' : '#2f9e44',
        hint: `할 일${t.date ? ` · ${formatDateKo(t.date)}` : ''}${t.done ? ' · 완료' : ''}`,
        run: () => openTaskModal(findTask(state, t.id)),
      }));
    const cmdHits = commands().filter((c) => c.label.toLowerCase().includes(lower));

    // 날짜·시간이 있으면 "만들기"가 먼저, 아니면 검색 결과가 먼저
    if (r.hasDate || r.hasTime) {
      groups.push(['만들기', create], ['이동', move]);
      groups.push(['일정', evHits], ['할 일', taskHits], ['명령', cmdHits]);
    } else {
      groups.push(['일정', evHits], ['할 일', taskHits], ['명령', cmdHits], ['만들기', create]);
    }
    groups.push(['AI', [{ label: `AI에게 묻기: ${query}`, color: '#7048e8', run: () => window.ScheduleAI.open(query, true) }]]);
    return groups.filter(([, items]) => items.length);
  }

  function openPalette() {
    const root = $('#palette-root');
    root.innerHTML = `<div class="overlay"><div class="palette" role="dialog" aria-modal="true">
      <input type="text" placeholder="일정 검색, 날짜로 이동, 새 일정 입력, 명령…" aria-label="검색·명령">
      <div class="pal-list"></div>
      <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 선택</span><span><kbd>Enter</kbd> 실행</span><span><kbd>Esc</kbd> 닫기</span></div>
    </div></div>`;
    root.hidden = false;
    const overlay = $('.overlay', root);
    const input = $('input', root);
    const listEl = $('.pal-list', root);
    let flat = [], active = 0;

    const draw = () => {
      const groups = paletteItems(input.value);
      flat = [];
      listEl.innerHTML = groups.map(([name, items]) => `<div class="pal-group">${name}</div>` + items.map((it) => {
        const i = flat.push(it) - 1;
        return `<div class="pal-item ${i === active ? 'on' : ''}" data-i="${i}">
          <span class="dot" style="${it.color ? `--c:${it.color}` : ''}"></span>
          <span class="lbl">${esc(it.label)}</span>${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ''}
        </div>`;
      }).join('')).join('') || '<div class="pal-empty">결과가 없습니다</div>';
      for (const el of $$('.pal-item', listEl)) {
        el.onmousemove = () => { if (active !== +el.dataset.i) { active = +el.dataset.i; mark(); } };
        el.onclick = () => runItem(+el.dataset.i);
      }
    };
    const mark = () => {
      $$('.pal-item', listEl).forEach((el) => el.classList.toggle('on', +el.dataset.i === active));
      const on = $('.pal-item.on', listEl);
      if (on) on.scrollIntoView({ block: 'nearest' });
    };
    const runItem = (i) => {
      const it = flat[i];
      if (!it) return;
      closePalette();
      it.run();
    };

    input.oninput = () => { active = 0; draw(); };
    input.onkeydown = (e) => {
      if (isComposing(e)) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, flat.length - 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); runItem(active); }
      else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    };
    overlay.onmousedown = (e) => { if (e.target === overlay) closePalette(); };
    draw();
    input.focus();
  }
  function closePalette() {
    const root = $('#palette-root');
    root.hidden = true;
    root.innerHTML = '';
  }

  /* ───────── 빈 시간 찾기 ───────── */
  function freeSlots(date, minMinutes = 30, fromHour = 8, toHour = 22) {
    // 여러 날 일정은 시작일엔 시작 시각부터, 끝나는 날엔 끝 시각까지, 사이 날은 하루 종일 바쁨
    const busy = eventsOn(date).filter((e) => e.start)
      .map((e) => (isMulti(e)
        ? [date === e.date ? toMin(e.start) : 0, date === e.endDate ? toMin(e.end || '23:59') : 24 * 60]
        : [toMin(e.start), Math.max(toMin(e.end), toMin(e.start) + 15)]))
      .sort((a, b) => a[0] - b[0]);
    const slots = [];
    let cur = fromHour * 60;
    if (date === todayStr()) {
      const n = new Date();
      cur = Math.max(cur, Math.ceil((n.getHours() * 60 + n.getMinutes()) / 15) * 15);
    }
    for (const [s, e] of busy) {
      if (s - cur >= minMinutes) slots.push([cur, Math.min(s, toHour * 60)]);
      cur = Math.max(cur, e);
      if (cur >= toHour * 60) break;
    }
    if (toHour * 60 - cur >= minMinutes) slots.push([cur, toHour * 60]);
    return slots.filter(([s, e]) => e - s >= minMinutes);
  }

  function openFreeSlots() {
    const dates = timelineDates();
    const body = dates.map((ds) => {
      const slots = freeSlots(ds);
      return `<div class="fs-day"><div class="fs-date">${formatDateKo(ds)}</div>
        ${slots.map(([s, e]) => `<button class="fs-slot" data-date="${ds}" data-s="${s}" data-e="${e}">
          <b>${toHM(s)}–${toHM(e)}</b><span>${Math.floor((e - s) / 60) ? `${Math.floor((e - s) / 60)}시간 ` : ''}${(e - s) % 60 ? `${(e - s) % 60}분` : ''}</span></button>`).join('') || '<span class="muted-s">8시~22시 사이에 30분 이상 빈 시간이 없습니다</span>'}
      </div>`;
    }).join('');
    openModal(`<h3>빈 시간</h3><p class="muted-s" style="margin-top:-6px">8시~22시 중 30분 이상 비어 있는 시간입니다. 누르면 그 시간에 일정을 만듭니다.</p>
      <div class="fs-list">${body}</div>
      <div class="modal-actions"><span class="spacer"></span><button class="btn" data-act="close">닫기</button></div>`, (m) => {
      for (const b of $$('.fs-slot', m)) b.onclick = () => {
        const s = +b.dataset.s, e = +b.dataset.e;
        closeModal();
        openEventModal({ date: b.dataset.date, start: toHM(s), end: toHM(Math.min(s + 60, e)) }, true);
      };
      $('[data-act="close"]', m).onclick = closeModal;
    }, { focus: false });
  }

  /* ───────── 바로 찾아보기 링크 ───────── */
  const LINKS = {
    'naver-map': (q) => `https://map.naver.com/p/search/${encodeURIComponent(q)}`,
    'kakao-map': (q) => `https://map.kakao.com/?q=${encodeURIComponent(q)}`,
    naver: (q) => `https://search.naver.com/search.naver?query=${encodeURIComponent(q)}`,
    google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}`,
  };

  /* ───────── AI 도우미 연결 (js/ai.js가 사용) ───────── */
  function aiContext() {
    const today = todayStr();
    const n = new Date();
    const lines = [];
    lines.push(`오늘: ${today} (${WD_NAMES[n.getDay()]}), 지금 ${toHM(n.getHours() * 60 + n.getMinutes())}`);
    lines.push(`사용자가 보고 있는 날짜: ${ui.selectedDate} (${WD_NAMES[parseYmd(ui.selectedDate).getDay()]})`);
    lines.push('');
    lines.push('일정 (지난 3일 ~ 앞으로 28일). 형식: [id] 날짜 시간 제목 @장소 {항목} ↻반복');
    for (let i = -3; i <= 28; i++) {
      const ds = ymd(addDays(parseYmd(today), i));
      const hol = K.holidayName(ds);
      const evs = eventsOn(ds);
      if (!evs.length && !hol) continue;
      lines.push(`${ds} (${WD_NAMES[parseYmd(ds).getDay()]})${hol ? ` [공휴일: ${hol}]` : ''}`);
      for (const e of evs) {
        const props = propSearchText(e);
        if (isMulti(e) && e.date !== ds) continue; // 여러 날 일정은 시작일에 한 번만
        lines.push(`  - [${e.id}] ${isMulti(e) ? `${e.date}${e.start ? ` ${e.start}` : ''} ~ ${e.endDate}${e.end && e.start ? ` ${e.end}` : ''} (여러 날)` : e.start ? `${e.start}-${e.end}` : '종일'} ${e.title}${e.location ? ` @${e.location}` : ''}${props ? ` {${props}}` : ''}${e.repeat ? ` ↻${K.repeatLabel(e.repeat, e.seriesDate || e.date)}` : ''}${e.memo ? ` (메모: ${e.memo.slice(0, 80)})` : ''}`);
      }
    }
    const tasks = state.tasks.filter((t) => !t.done);
    lines.push('');
    lines.push('미완료 할 일:');
    for (const t of tasks) {
      const subs = t.subs || [];
      lines.push(`  - [${t.id}] ${t.title}${t.date ? ` (날짜 ${t.date})` : ''}${t.repeat ? ` ↻${K.repeatLabel(t.repeat, t.date || today)}` : ''}${subs.length ? ` [세부 ${subs.filter((x) => x.done).length}/${subs.length}: ${subs.map((x) => `${x.done ? '✓' : '○'}${x.title}`).join(', ')}]` : ''}`);
    }
    if (!tasks.length) lines.push('  (없음)');
    return lines.join('\n');
  }

  const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseYmd(s).getTime());
  const isHM = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

  // AI가 보낸 변경 하나를 검사. 문제가 있으면 이유 문자열, 없으면 null
  function aiChangeError(c) {
    if (!c || typeof c !== 'object') return '변경 형식이 잘못되었습니다';
    if (!['add_event', 'update_event', 'delete_event', 'add_task'].includes(c.action)) return `알 수 없는 action: ${c.action}`;
    if (c.date != null && !isYmd(c.date)) return `날짜 형식 오류: ${c.date}`;
    if (c.occurrence_date != null && !isYmd(c.occurrence_date)) return `날짜 형식 오류: ${c.occurrence_date}`;
    if (c.start != null && !isHM(c.start)) return `시간 형식 오류: ${c.start}`;
    if (c.end != null && !isHM(c.end)) return `시간 형식 오류: ${c.end}`;
    if ((c.action === 'add_event' || c.action === 'add_task') && !(c.title || '').trim()) return '제목이 없습니다';
    if (c.action === 'add_event' && !c.date) return '날짜가 없습니다';
    if (c.action === 'update_event' || c.action === 'delete_event') {
      if (!c.event_id || !findEvent(state, c.event_id)) return `일정을 찾을 수 없습니다: ${c.event_id}`;
    }
    return null;
  }

  function aiDescribe(c) {
    const when = (date, start, end) => `${date ? formatDateKo(date) : ''}${start ? ` ${start}${end ? `–${end}` : ''}` : (date ? ' 종일' : '')}`;
    if (c.action === 'add_event') return { kind: '일정 추가', text: `${when(c.date, c.start, c.end)} · ${c.title}${c.location ? ` @${c.location}` : ''}` };
    if (c.action === 'add_task') return { kind: '할 일 추가', text: `${c.title}${c.date ? ` (${formatDateKo(c.date)})` : ''}` };
    const ev = findEvent(state, c.event_id);
    const name = ev ? ev.title : c.event_id;
    const occ = ev && ev.repeat ? ` (${formatDateKo(c.occurrence_date || nextOccurrence(ev) || ev.date)} 회차만)` : '';
    if (c.action === 'delete_event') return { kind: '일정 삭제', text: `${name}${occ}` };
    const diffs = [];
    if (c.title && ev && c.title !== ev.title) diffs.push(`제목 → ${c.title}`);
    if (c.date) diffs.push(`날짜 → ${formatDateKo(c.date)}`);
    if (c.start) diffs.push(`시간 → ${c.start}${c.end ? `–${c.end}` : ''}`);
    if (c.location != null && ev && c.location !== ev.location) diffs.push(`장소 → ${c.location || '(없음)'}`);
    if (c.memo != null && ev && c.memo !== ev.memo) diffs.push('메모 변경');
    return { kind: '일정 수정', text: `${name}${occ}: ${diffs.join(', ') || '변경 없음'}` };
  }

  // 승인된 변경 반영 (되돌리기 가능). 반복 일정은 해당 회차만 바꿈
  function aiApply(c) {
    const err = aiChangeError(c);
    if (err) return err;
    const label = `AI 제안 반영: ${aiDescribe(c).kind}`;
    if (c.action === 'add_event') {
      const start = c.start || null;
      const end = start ? (c.end && toMin(c.end) > toMin(start) ? c.end : toHM(toMin(start) + 60)) : null;
      mutate(label, (s) => s.events.push({
        id: uid(), title: c.title.trim(), date: c.date, start, end, location: c.location || '', color: COLORS[4],
        memo: c.memo || '', props: {}, repeat: null, exdates: [],
      }));
      return null;
    }
    if (c.action === 'add_task') {
      mutate(label, (s) => s.tasks.push({ id: uid(), title: c.title.trim(), done: false, date: c.date || null, memo: c.memo || '', props: {} }));
      return null;
    }
    const ev = findEvent(state, c.event_id);
    const changes = {};
    for (const k of ['title', 'date', 'start', 'end', 'location', 'memo']) if (c[k] != null) changes[k] = c[k];
    // 여러 날 일정의 날짜를 옮기면 끝나는 날도 같이 옮김
    if (changes.date && isMulti(ev)) changes.endDate = shiftYmd(changes.date, K.spanDays(ev));
    if (changes.start && !isMulti(ev) && (!changes.end || toMin(changes.end) <= toMin(changes.start))) {
      const dur = ev.start ? Math.max(toMin(ev.end) - toMin(ev.start), 15) : 60;
      changes.end = toHM(toMin(changes.start) + dur);
    }
    if (ev.repeat) {
      const occ = c.occurrence_date || nextOccurrence(ev) || ev.date;
      const inst = eventsOn(occ).find((x) => x.id === ev.id);
      if (!inst) return `${occ}에는 "${ev.title}" 회차가 없습니다`;
      changeOccurrence(inst, 'one', c.action === 'delete_event' ? null : changes, label);
      return null;
    }
    if (c.action === 'delete_event') mutate(label, (s) => { s.events = s.events.filter((x) => x.id !== ev.id); });
    else mutate(label, (s) => Object.assign(findEvent(s, ev.id), changes));
    return null;
  }

  window.ScheduleBridge = {
    context: aiContext, validate: aiChangeError, describe: aiDescribe, apply: aiApply,
    goDate, toast, esc, formatDateKo,
  };

  /* ───────── 테마 (밝게 · 어둡게) ───────── */
  const darkMq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    const t = state.settings.theme;
    const dark = t === 'dark' || (t === 'system' && darkMq && darkMq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#16181d' : '#ffffff';
  }
  if (darkMq && darkMq.addEventListener) darkMq.addEventListener('change', applyTheme);

  /* ───────── 파일 저장 · 불러오기 ───────── */
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  function pickFile(accept) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept;
      inp.onchange = () => resolve(inp.files[0] || null);
      inp.click();
    });
  }
  const stampName = () => todayStr().replace(/-/g, '');

  const BACKUP_KEY = 'schedule.lastBackup';
  function lastBackupText() {
    const t = +localStorage.getItem(BACKUP_KEY) || 0;
    if (!t) return '아직 백업한 적이 없습니다. 가끔 백업 파일을 저장해 두면 브라우저 데이터가 지워져도 되살릴 수 있습니다.';
    const days = Math.floor((Date.now() - t) / 86400000);
    return `마지막 백업: ${days ? `${days}일 전` : '오늘'}`;
  }

  function exportBackup() {
    const data = Object.assign(S.payload(state), { layout: state.layout });
    download(`일정-백업-${stampName()}.json`, JSON.stringify(data, null, 1), 'application/json');
    localStorage.setItem(BACKUP_KEY, String(Date.now()));
    toast('백업 파일을 저장했습니다 (다운로드 폴더)');
  }

  async function importBackup() {
    const file = await pickFile('.json,application/json');
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
      if (!Array.isArray(data.events) || !Array.isArray(data.tasks)) throw new Error('일정 백업 파일이 아닙니다');
    } catch (e) { toast(`불러올 수 없습니다: ${e.message}`); return; }
    openModal(`
      <h3>백업 불러오기</h3>
      <p>${esc(file.name)}: 일정 ${data.events.length}개, 할 일 ${data.tasks.length}개${data.savedAt ? ` (${esc(data.savedAt.slice(0, 10))} 저장)` : ''}</p>
      <div class="scope-list">
        <button class="btn primary" data-mode="merge">합치기: 지금 일정은 두고 백업에만 있는 것을 더함</button>
        <button class="btn" data-mode="replace">바꾸기: 지금 일정을 모두 백업 내용으로 교체</button>
      </div>
      <p class="muted-s">어느 쪽이든 되돌리기(Ctrl+Z)로 취소할 수 있습니다.</p>
      <div class="modal-actions"><span class="spacer"></span><button class="btn ghost" data-act="cancel">취소</button></div>`, (m) => {
      for (const b of $$('[data-mode]', m)) b.onclick = () => {
        closeModal();
        const replace = b.dataset.mode === 'replace';
        mutate(replace ? '백업 내용으로 바꿨습니다' : '백업을 합쳤습니다', (s) => {
          const next = replace ? normalize(JSON.parse(JSON.stringify(data))) : normalize(S.merge(JSON.parse(JSON.stringify(s)), data));
          for (const k of ['events', 'tasks', 'props', 'templates', 'settings']) s[k] = next[k];
          if (!replace) s.trash = next.trash;
        });
      };
      $('[data-act="cancel"]', m).onclick = closeModal;
    }, { focus: false });
  }

  function exportICS() {
    const evs = state.events;
    if (!evs.length) { toast('내보낼 일정이 없습니다'); return; }
    download(`나의일정-${stampName()}.ics`, ICS.toICS(evs, { korean: K }), 'text/calendar');
    toast(`일정 ${evs.length}개를 .ics로 내보냈습니다`);
  }

  async function importICS() {
    const file = await pickFile('.ics,text/calendar');
    if (!file) return;
    let list;
    try { list = ICS.fromICS(await file.text(), { korean: K }); } catch (e) { toast(`읽을 수 없습니다: ${e.message}`); return; }
    const have = new Set(state.events.map((e) => e.icsUid || `${e.id}@schedule.local`));
    const fresh = list.filter((e) => !e.icsUid || !have.has(e.icsUid));
    if (!fresh.length) { toast(list.length ? '이미 모두 들어 있는 일정입니다' : '가져올 일정이 없습니다'); return; }
    mutate(`일정 ${fresh.length}개를 가져왔습니다${list.length > fresh.length ? ` (이미 있는 ${list.length - fresh.length}개 제외)` : ''}`, (s) => {
      for (const e of fresh) s.events.push(Object.assign({ id: uid(), color: COLORS[5], props: {} }, e, { exdates: e.exdates || [] }));
    });
    const firstUpcoming = fresh.map((e) => e.date).filter((d) => d >= todayStr()).sort()[0];
    if (firstUpcoming) goDate(firstUpcoming);
  }

  /* ───────── 기기 간 동기화 (GitHub 비공개 저장소) ───────── */
  const SYNC_KEY = 'schedule.sync';
  let syncCfg = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || '{}'); } catch (e) { return {}; } })();
  const syncStatus = { text: '', kind: 'off' };
  let syncTimer = null, syncing = false, syncAgain = false;

  function setSyncStatus(text, kind) {
    syncStatus.text = text;
    syncStatus.kind = kind;
    const el = $('#sync-state');
    if (!el) return;
    el.hidden = !syncCfg.token;
    el.className = `sync-state ${kind}`;
    el.title = text;
    el.textContent = { busy: '동기화 중', err: '동기화 오류', ok: '동기화됨' }[kind] || '';
  }
  function syncErrorText(e) {
    if (e instanceof TypeError) return '인터넷 연결을 확인해 주세요';
    return { 401: '토큰이 올바르지 않거나 만료되었습니다', 403: '이 토큰에 저장소 쓰기 권한이 없습니다', 404: '저장소를 찾을 수 없습니다 (이름이나 토큰 권한 확인)' }[e.status] || e.message;
  }
  function syncSoon() {
    if (!syncCfg.token) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 2500);
  }
  async function syncNow() {
    if (!syncCfg.token) return;
    if (syncing) { syncAgain = true; return; }
    syncing = true;
    setSyncStatus('동기화 중…', 'busy');
    const store = S.GitHubStore(syncCfg);
    try {
      for (let attempt = 0; ; attempt++) {
        const remote = await store.get();
        if (remote.data) {
          const merged = normalize(S.merge(state, remote.data));
          merged.layout = state.layout;
          if (!S.sameData(merged, state)) {
            // 다른 기기의 변경을 받음. 되돌리기 기록은 서로 섞이지 않게 비움
            state = merged;
            try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 저장 공간 부족 */ }
            undoStack.length = 0;
            saveUndo();
            render();
          }
        }
        if (!remote.data || !S.sameData(state, remote.data)) {
          try { await store.put(S.payload(state), remote.sha); } catch (e) {
            if (e.status === 409 && attempt < 3) continue; // 다른 기기가 먼저 저장함 → 다시 받아서 합치기
            throw e;
          }
        }
        break;
      }
      const n = new Date();
      setSyncStatus(`동기화됨 ${toHM(n.getHours() * 60 + n.getMinutes())}`, 'ok');
    } catch (e) {
      setSyncStatus(`동기화 실패: ${syncErrorText(e)}`, 'err');
    } finally {
      syncing = false;
      if (syncAgain) { syncAgain = false; syncSoon(); }
    }
  }

  /* ───────── 알림 (일정 시작 전) ───────── */
  const NOTIFIED_KEY = 'schedule.notified';
  function checkReminders() {
    const lead = state.settings.notify;
    if (!lead) return;
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let done = {};
    try { done = JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '{}'); } catch (e) { done = {}; }
    let changed = false;
    const scan = (ds, offset) => {
      for (const e of eventsOn(ds)) {
        if (!e.start || e.date !== ds) continue; // 시간이 있고 그날 시작하는 일정만
        const diff = toMin(e.start) + offset - nowMin;
        if (diff < 0 || diff > lead) continue;
        const key = `${e.id}|${ds}|${e.start}`;
        if (done[key]) continue;
        done[key] = Date.now();
        changed = true;
        remind(e, ds, diff);
      }
    };
    scan(todayStr(), 0);
    if (nowMin + lead >= 24 * 60) scan(shiftYmd(todayStr(), 1), 24 * 60);
    if (changed) {
      const old = Date.now() - 3 * 86400000;
      for (const k of Object.keys(done)) if (done[k] < old) delete done[k];
      localStorage.setItem(NOTIFIED_KEY, JSON.stringify(done));
    }
  }
  function remind(e, ds, diff) {
    const when = diff <= 0 ? '지금 시작' : diff >= 60 ? `${Math.round(diff / 60)}시간 후` : `${diff}분 후`;
    toast(`🔔 ${e.title} · ${when} (${e.start}${e.location ? ` · ${e.location}` : ''})`);
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification(e.title, { body: `${e.start} ${when}${e.location ? ` · ${e.location}` : ''}`, tag: `${e.id}|${ds}` });
        n.onclick = () => { window.focus(); goDate(ds); n.close(); };
      } catch (err) { /* 일부 환경은 페이지에서 알림 생성 불가 */ }
    }
  }

  /* ───────── 처음 온 사람을 위한 안내 ───────── */
  const WELCOME_KEY = 'schedule.welcomeDone';
  function welcomeCard() {
    if (state.events.length || state.tasks.length || localStorage.getItem(WELCOME_KEY)) return null;
    const sec = document.createElement('section');
    sec.className = 'panel welcome';
    sec.style.gridColumn = '1 / -1';
    sec.innerHTML = `
      <div>
        <h2>반갑습니다! 일정을 문장으로 적어 보세요</h2>
        <p class="muted-s">위의 입력창(<kbd>/</kbd>)에 적고 Enter를 누르면 날짜·시간·장소를 알아서 나눠 저장합니다.</p>
        <div class="ex-row">
          ${['내일 오후 3시 치과 @연세치과', '매주 월수금 아침 7시 수영', '12월 24일~26일 제주 여행', '할일: 금요일까지 보고서 제출']
            .map((x) => `<button class="ex-chip">${esc(x)}</button>`).join('')}
        </div>
      </div>
      <div class="welcome-actions">
        <button class="btn sm" data-act="sample">예시 일정 넣어 보기</button>
        <button class="btn sm" data-act="import">백업·.ics 가져오기</button>
        <button class="btn sm ghost" data-act="close">닫기</button>
      </div>`;
    for (const b of $$('.ex-chip', sec)) b.onclick = () => { const q = $('#quick'); q.value = b.textContent; q.focus(); updateQuickPreview(); };
    $('[data-act="sample"]', sec).onclick = () => mutate('예시 일정을 넣었습니다', (s) => { const x = seed(); s.events = x.events; s.tasks = x.tasks; });
    $('[data-act="import"]', sec).onclick = () => openSettings('data');
    $('[data-act="close"]', sec).onclick = () => { localStorage.setItem(WELCOME_KEY, '1'); render(); };
    return sec;
  }

  /* ───────── 토스트 ───────── */
  let toastTimer = null;
  function toast(msg, withUndo = false) {
    const el = $('#toast');
    el.innerHTML = `<span>${esc(msg)}</span>${withUndo ? '<button>되돌리기</button>' : ''}`;
    el.hidden = false;
    if (withUndo) $('button', el).onclick = () => { el.hidden = true; undo(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4500);
  }

  /* ───────── 단축키 ───────── */
  function initKeys() {
    document.addEventListener('keydown', (e) => {
      if (isComposing(e)) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'k') {
        e.preventDefault();
        if ($('#palette-root').hidden) { closeModal(); openPalette(); } else closePalette();
        return;
      }
      if (e.key === 'Escape') {
        if (!$('#palette-root').hidden) closePalette();
        else if (!$('#modal-root').hidden) closeModal();
        else if (window.ScheduleAI) window.ScheduleAI.close();
        return;
      }
      const tag = document.activeElement && document.activeElement.tagName;
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (!$('#modal-root').hidden || !$('#palette-root').hidden) return;
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '/') { e.preventDefault(); $('#quick').focus(); }
      else if (k === 't') goDate(todayStr());
      else if (e.key === 'ArrowLeft') goDate(ymd(addDays(parseYmd(ui.selectedDate), -1)));
      else if (e.key === 'ArrowRight') goDate(ymd(addDays(parseYmd(ui.selectedDate), 1)));
      else if (e.key === '?') openHelp();
      else if (k === 'a') { e.preventDefault(); window.ScheduleAI.toggle(); }
    });
  }

  /* ───────── 시작 ───────── */
  $('#btn-palette').onclick = openPalette;
  $('#btn-layout').onclick = openLayoutModal;
  $('#btn-settings').onclick = () => openSettings();
  $('#btn-ai').onclick = () => window.ScheduleAI.toggle();
  window.ScheduleApp = { openSettings, render };
  $('#btn-help').onclick = openHelp;
  initQuickInput();
  initKeys();
  render();
  // 동기화: 시작할 때, 1분마다, 다시 이 탭을 볼 때
  const syncBadge = $('#sync-state');
  if (syncBadge) syncBadge.onclick = () => (syncStatus.kind === 'err' ? openSettings('data') : syncNow());
  setSyncStatus('', 'off');
  syncNow();
  setInterval(() => { if (!document.hidden) syncNow(); }, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { syncNow(); checkReminders(); } });
  // 알림: 30초마다 확인
  checkReminders();
  setInterval(checkReminders, 30 * 1000);
  // 앱처럼 설치 (웹 주소로 열었을 때만. 파일로 열면 건너뜀)
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* 설치 기능 없이도 동작 */ });
  }
  // 휴대폰 전용 화면으로 가면 "PC 화면 고정"을 풂
  const mBtn = $('#btn-mobile');
  if (mBtn) mBtn.onclick = () => { try { localStorage.removeItem('schedule.view'); } catch (e) { /* 무시 */ } };
  // 아침 브리핑 (AI 연결 + 켜 둔 경우, 하루 한 번)
  setTimeout(() => { if (window.ScheduleAI && window.ScheduleAI.maybeBrief) window.ScheduleAI.maybeBrief(); }, 1200);
  // 창 크기·AI 창 열림 등으로 보드 크기가 바뀌면 너비 조절 손잡이 위치 다시 잡기
  if (window.ResizeObserver) new ResizeObserver(() => requestAnimationFrame(placeResizers)).observe($('#board'));
  else window.addEventListener('resize', placeResizers);
  // 현재 시각 선만 1분마다 옮김 (입력 중인 내용이 지워지지 않도록 전체를 다시 그리지 않음)
  setInterval(() => {
    const line = $('.tl-now');
    if (!line) return;
    const n = new Date();
    line.style.top = `${(n.getHours() * 60 + n.getMinutes()) / 60 * HOUR_PX}px`;
  }, 60 * 1000);
})();
