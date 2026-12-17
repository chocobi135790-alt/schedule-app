/* 나의 일정: 휴대폰 전용 화면 (PC 화면과 같은 데이터·동기화를 씀) */
(function () {
  'use strict';

  const P = window.QuickParser;
  const K = window.Korean;
  const S = window.ScheduleSync;
  const { pad, ymd, parseYmd, addDays, toHM, toMin, formatDateKo, WD_NAMES } = P.util;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  const STORE_KEY = 'schedule.v1';
  const UNDO_KEY = 'schedule.undo';
  const SYNC_KEY = 'schedule.sync';
  const TAB_KEY = 'schedule.mtab';
  const HOUR = 56; // 타임라인 한 시간 높이(px)
  const COLORS = ['#4c6ef5', '#2f9e44', '#f08c00', '#e03131', '#7048e8', '#0c8599', '#868e96'];

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const todayStr = () => ymd(new Date());
  const isMulti = (e) => !!(e.endDate && e.endDate > e.date);
  const shiftYmd = (s, n) => ymd(addDays(parseYmd(s), n));
  const dayDiff = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const relKo = (ds) => ({ 0: '오늘', 1: '내일', 2: '모레', [-1]: '어제' }[dayDiff(todayStr(), ds)] || '');
  const shortDate = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };

  /* ───────── 데이터 (PC 화면과 같은 저장소) ───────── */
  function withDefaults(s) {
    s.version = s.version || 1;
    s.events = Array.isArray(s.events) ? s.events : [];
    s.tasks = Array.isArray(s.tasks) ? s.tasks : [];
    s.trash = Array.isArray(s.trash) ? s.trash : [];
    s.tomb = s.tomb && typeof s.tomb === 'object' ? s.tomb : {};
    s.settings = Object.assign({ showHolidays: true, lunar: 'some', weekStart: 0, dayStartHour: 8, theme: 'system', smallHour: 'am', notify: 10, nowLine: false }, s.settings || {});
    return s;
  }
  function load() {
    try { const raw = localStorage.getItem(STORE_KEY); if (raw) return withDefaults(JSON.parse(raw)); } catch (e) { /* 손상된 데이터 무시 */ }
    return withDefaults({ metaU: 0 }); // 항목·템플릿·배치는 PC 화면을 열면 기본값으로 채워짐
  }
  let state = load();

  const undoStack = (() => { try { const a = JSON.parse(localStorage.getItem(UNDO_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } })();
  function saveUndo() {
    while (undoStack.length > 40) undoStack.shift();
    let total = undoStack.reduce((n, x) => n + x.length, 0);
    while (total > 2e6 && undoStack.length > 1) total -= undoStack.shift().length;
    try { localStorage.setItem(UNDO_KEY, JSON.stringify(undoStack)); } catch (e) { undoStack.splice(0, undoStack.length - 5); }
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { toast('저장 공간이 부족합니다'); }
    syncSoon();
  }
  // PC 화면과 같은 방식: 지운 것은 휴지통으로, 바뀐 것은 동기화용 시간 표시
  function mutate(label, fn, opts = {}) {
    const beforeStr = JSON.stringify(state);
    const before = JSON.parse(beforeStr);
    undoStack.push(beforeStr);
    fn(state);
    const now = Date.now();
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
    const restored = withDefaults(JSON.parse(prev));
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

  // 다른 탭(PC 화면)에서 바꾸면 바로 반영
  window.addEventListener('storage', (e) => {
    if (e.key === STORE_KEY && e.newValue) { try { state = withDefaults(JSON.parse(e.newValue)); render(); } catch (err) { /* 무시 */ } }
  });

  /* ───────── 일정 계산 ───────── */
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
  const holidayOf = (ds) => (state.settings.showHolidays ? K.holidayName(ds) : '');
  function lunarOf(ds) {
    const st = state.settings;
    if (st.lunar === 'off' || !K.supportsLunar) return '';
    const l = K.toLunar(ds);
    return l && (st.lunar === 'all' || l.day === 1 || l.day === 15) ? `${l.leap ? '윤' : ''}${l.month}.${l.day}` : '';
  }
  const timeText = (e) => (isMulti(e) ? `${shortDate(e.date)} ~ ${shortDate(e.endDate)}` : e.start ? `${e.start}–${e.end || ''}` : '종일');

  // 반복 일정 한 회차만 / 이후 / 전체 바꾸기 (PC 화면과 같은 규칙)
  function changeOccurrence(occ, scope, changes, label) {
    const occDate = occ.date;
    mutate(label, (s) => {
      const ser = findEvent(s, occ.id);
      if (!ser) return;
      const base = JSON.parse(JSON.stringify(ser));
      const span = K.spanDays(ser);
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
        const delta = changes.date ? dayDiff(occDate, changes.date) : 0;
        const newSpan = changes.endDate !== undefined
          ? (changes.endDate ? dayDiff(changes.date || occDate, changes.endDate) : 0) : span;
        Object.assign(ser, changes, { date: shiftYmd(ser.date, delta) });
        if (changes.repeat === null) { ser.date = changes.date || occDate; ser.exdates = []; }
        ser.endDate = newSpan > 0 ? shiftYmd(ser.date, newSpan) : null;
      }
    });
  }

  function toggleTask(id, done) {
    const t = findTask(state, id);
    if (!t) return;
    if (done && t.repeat && t.date) {
      const tomorrowOfDue = shiftYmd(t.date, 1);
      const from = tomorrowOfDue > todayStr() ? tomorrowOfDue : todayStr();
      const next = nextOccurrence({ date: t.date, repeat: t.repeat, exdates: t.exdates || [] }, from);
      mutate(next ? `완료! 다음은 ${shortDate(next)}` : '완료했습니다 (반복 끝)', (s) => {
        const x = findTask(s, id);
        s.tasks.push(Object.assign(JSON.parse(JSON.stringify(x)), { id: uid(), done: true, repeat: null }));
        if (next) { x.date = next; (x.subs || []).forEach((y) => { y.done = false; }); } else x.done = true;
      });
      return;
    }
    mutate(done ? '완료했습니다' : '완료를 취소했습니다', (s) => { const x = findTask(s, id); if (x) x.done = done; });
  }

  /* ───────── 화면 상태 ───────── */
  const ui = {
    tab: ['day', 'month', 'tasks', 'more'].includes(localStorage.getItem(TAB_KEY)) ? localStorage.getItem(TAB_KEY) : 'day',
    date: todayStr(),
    month: todayStr().slice(0, 7),
    taskFilter: 'open',
    scrolledFor: null,
  };
  const main = $('#m-main');

  function applyTheme() {
    const t = state.settings.theme;
    const dark = t === 'dark' || (t === 'system' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = dark ? '#16181d' : '#ffffff';
  }

  function setDate(ds) {
    ui.date = ds;
    ui.month = ds.slice(0, 7);
    ui.scrolledFor = null;
  }

  function render() {
    applyTheme();
    document.body.dataset.tab = ui.tab;
    for (const b of $$('#m-tabs button')) b.classList.toggle('on', b.dataset.tab === ui.tab);
    const title = $('#m-title');
    const today = todayStr();
    if (ui.tab === 'day') {
      const rel = relKo(ui.date);
      title.innerHTML = `${esc(formatDateKo(ui.date))}<span class="caret" aria-hidden="true">▾</span>${rel ? ` <span class="rel">${rel}</span>` : ''}`;
    } else if (ui.tab === 'month') {
      const [y, m] = ui.month.split('-').map(Number);
      title.innerHTML = `${y}년 ${m}월<span class="caret" aria-hidden="true">▾</span>`;
    } else title.textContent = ui.tab === 'tasks' ? '할 일' : '더보기';
    $('#m-today').hidden = !(ui.tab === 'day' || ui.tab === 'month') || (ui.date === today && ui.month === today.slice(0, 7));
    $('#m-quick').hidden = ui.tab === 'more';
    $('#m-quick-in').placeholder = ui.tab === 'tasks' ? '할 일 추가 (예: 금요일까지 보고서 제출)' : '문장으로 추가 (예: 내일 3시 치과 @연세치과)';
    $('#m-fab').hidden = ui.tab === 'more';
    $('#m-fab').setAttribute('aria-label', ui.tab === 'tasks' ? '새 할 일' : '새 일정');
    ({ day: renderDay, month: renderMonth, tasks: renderTasks, more: renderMore })[ui.tab]();
    updateQuickPreview();
  }

  /* ───────── 오늘(하루) 화면 ───────── */
  function layoutColumns(evs) {
    const items = evs.map((e) => ({ e, s: toMin(e.start), en: Math.max(toMin(e.end || e.start), toMin(e.start) + 15), col: 0, cols: 1 }));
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

  function weekStrip(center) {
    const ws = state.settings.weekStart;
    const d0 = parseYmd(center);
    const start = addDays(d0, -((d0.getDay() - ws + 7) % 7));
    const today = todayStr();
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(start, i);
      const ds = ymd(d);
      const has = eventsOn(ds).length;
      const hol = holidayOf(ds);
      const cls = ['ws-day', ds === center ? 'on' : '', ds === today ? 'today' : '', d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : ''].join(' ');
      return `<button class="${cls}" data-date="${ds}"><small>${WD_NAMES[d.getDay()]}</small><b>${d.getDate()}</b><i class="${has ? 'has' : ''}"></i></button>`;
    }).join('');
  }

  function renderDay() {
    const ds = ui.date;
    const evs = eventsOn(ds);
    const allday = evs.filter((e) => !e.start || isMulti(e));
    const timed = evs.filter((e) => e.start && !isMulti(e));
    const tasks = state.tasks.filter((t) => t.date === ds).sort((a, b) => a.done - b.done);
    const hol = holidayOf(ds);
    const lunar = lunarOf(ds);

    const width = Math.max(200, main.clientWidth - 64);
    const MIN_EV = 96;
    const blocks = layoutColumns(timed).map(({ e, s, en, col, cols }) => {
      let w = 100 / cols, left = col * w, stack = false;
      if (cols > 1 && width / cols < MIN_EV) {
        stack = true;
        w = Math.min(100, Math.max(MIN_EV, width * 0.62) / width * 100);
        left = col * (100 - w) / (cols - 1);
      }
      const h = Math.max((en - s) / 60 * HOUR, 26);
      return `<button class="d-ev ${stack ? 'stack' : ''} ${h < 44 ? 'short' : ''}" data-id="${e.id}" style="--c:${e.color || COLORS[0]};top:${s / 60 * HOUR}px;height:${h - 2}px;left:calc(${left}% + 2px);width:calc(${w}% - 4px)${stack ? `;z-index:${2 + col}` : ''}">
        <b>${e.repeat ? '<span class="rp">↻</span>' : ''}${esc(e.title)}</b>
        <small>${esc(e.start)}–${esc(e.end || '')}${e.location ? ` · ${esc(e.location)}` : ''}</small>
      </button>`;
    }).join('');
    let hours = '';
    for (let hh = 0; hh < 24; hh++) hours += `<div class="d-hour" style="top:${hh * HOUR}px"><span>${hh === 0 ? '' : `${pad(hh)}:00`}</span></div>`;
    const now = new Date();
    const nowLine = ds === todayStr() && state.settings.nowLine ? `<div class="d-now" style="top:${(now.getHours() * 60 + now.getMinutes()) / 60 * HOUR}px"></div>` : '';

    main.innerHTML = `
      <div class="d-head">
        <div class="d-week">
          <button class="ws-nav" data-week="-7" aria-label="이전 주">‹</button>
          ${weekStrip(ds)}
          <button class="ws-nav" data-week="7" aria-label="다음 주">›</button>
        </div>
        ${hol || lunar ? `<div class="d-info">${hol ? `<span class="hol">${esc(hol)}</span>` : ''}${lunar ? `<span class="lunar">음력 ${lunar}</span>` : ''}</div>` : ''}
        ${allday.length ? `<div class="d-allday">${allday.map((e) => `<button class="ad-chip" data-id="${e.id}" style="--c:${e.color || COLORS[0]}">${isMulti(e) && e.date < ds ? '← ' : ''}${esc(e.title)}${isMulti(e) && e.endDate > ds ? ' →' : ''}</button>`).join('')}</div>` : ''}
        ${tasks.length ? `<div class="d-tasks">${tasks.map((t) => `<div class="d-task ${t.done ? 'done' : ''}" data-id="${t.id}"><button class="chk" aria-label="완료">${t.done ? '✓' : ''}</button><span>${esc(t.title)}</span></div>`).join('')}</div>` : ''}
        ${!evs.length && !tasks.length ? `<p class="d-empty">일정이 없습니다. 위에 문장으로 쓰거나, 시간을 누르거나, + 를 눌러 추가하세요.${!state.events.length && !state.tasks.length ? '<br><button class="link" data-goto-more>PC 일정 가져오기 (동기화) ›</button>' : ''}</p>` : ''}
      </div>
      <div class="d-grid" style="height:${24 * HOUR}px">${hours}<div class="d-cols">${blocks}${nowLine}</div></div>`;

    if (ui.scrolledFor !== ds) {
      ui.scrolledFor = ds;
      const first = timed.length ? toMin(timed[0].start) / 60 : 99;
      const startH = ds === todayStr() ? Math.max(0, now.getHours() - 1) : Math.min(state.settings.dayStartHour, Math.floor(first));
      main.scrollTop = $('.d-grid', main).offsetTop + startH * HOUR - $('.d-head', main).offsetHeight - 4;
    }

    const gm = $('[data-goto-more]', main);
    if (gm) gm.onclick = () => { ui.tab = 'more'; localStorage.setItem(TAB_KEY, 'more'); render(); };
    for (const b of $$('.ws-day', main)) b.onclick = () => { setDate(b.dataset.date); render(); };
    for (const b of $$('[data-week]', main)) b.onclick = () => { setDate(shiftYmd(ds, +b.dataset.week)); render(); };
    for (const b of $$('.d-ev, .ad-chip', main)) {
      const inst = evs.find((x) => x.id === b.dataset.id);
      b.onclick = (e) => { e.stopPropagation(); if (suppressClick) return; if (inst) openEventSheet(inst); };
      // 꾹 눌러 끌면 다른 시간·날짜로 옮기기
      if (inst) pressDrag(b, (e) => {
        const r = b.getBoundingClientRect();
        const timedEv = inst.start && !isMulti(inst);
        return {
          title: inst.title, color: inst.color, el: b,
          dur: timedEv ? Math.max(toMin(inst.end || inst.start) - toMin(inst.start), SNAP) : 60,
          grab: timedEv ? (e.clientY - r.top) / HOUR * 60 : 0,
          onDrop: (t) => moveEventTo(inst, t),
          cancelLabel: inst.repeat ? '놓으면 이 날만 삭제' : '놓으면 삭제',
          onCancel: () => deleteEventQuick(inst),
        };
      });
    }
    for (const row of $$('.d-task', main)) {
      $('.chk', row).onclick = () => { const t = findTask(state, row.dataset.id); if (t) toggleTask(t.id, !t.done); };
      $('span', row).onclick = () => { if (suppressClick) return; const t = findTask(state, row.dataset.id); if (t) openTaskSheet(t); };
      // 꾹 눌러 시간표에 놓으면 일정이 됨
      pressDrag($('span', row), () => {
        const t = findTask(state, row.dataset.id);
        return t && !t.done ? {
          title: t.title, color: '#2f9e44', dur: 60, grab: 0, el: row, onDrop: (tg) => taskToEvent(t, tg),
          cancelLabel: '놓으면 할 일 삭제', onCancel: () => mutate(`할 일 "${t.title}" 삭제`, (s) => { s.tasks = s.tasks.filter((x) => x.id !== t.id); }),
        } : null;
      });
    }
    // 빈 시간 누르면 그 시간에 새 일정
    $('.d-cols', main).onclick = (e) => {
      if (e.target.closest('.d-ev') || suppressClick) return;
      const y = e.clientY - $('.d-cols', main).getBoundingClientRect().top;
      const s = clamp(Math.floor(y / HOUR * 2) * 30, 0, 23 * 60);
      openEventSheet({ date: ds, start: toHM(s), end: toHM(Math.min(s + 60, 23 * 60 + 59)) }, true);
    };
  }

  /* ───────── 달력 화면 ───────── */
  function renderMonth() {
    const [y, m] = ui.month.split('-').map(Number);
    const ws = state.settings.weekStart;
    const first = new Date(y, m - 1, 1);
    const start = addDays(first, -((first.getDay() - ws + 7) % 7));
    const today = todayStr();
    const weeks = Math.ceil((((first.getDay() - ws + 7) % 7) + new Date(y, m, 0).getDate()) / 7);
    let cells = '';
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i);
      const ds = ymd(d);
      const evs = eventsOn(ds);
      const hol = holidayOf(ds);
      const tcount = state.tasks.filter((t) => t.date === ds && !t.done).length;
      const cls = ['mo-cell', d.getMonth() !== m - 1 ? 'other' : '', ds === today ? 'today' : '', ds === ui.date ? 'on' : '',
        d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : ''].join(' ');
      const dots = evs.slice(0, 4).map((e) => `<i style="--c:${e.color || COLORS[0]}"></i>`).join('') + (evs.length > 4 ? '<em>+</em>' : '') + (tcount ? '<i class="t"></i>' : '');
      cells += `<button class="${cls}" data-date="${ds}"><b>${d.getDate()}</b><span class="dots">${dots}</span></button>`;
    }
    const heads = [0, 1, 2, 3, 4, 5, 6].map((k) => (k + ws) % 7).map((w) => `<span class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD_NAMES[w]}</span>`).join('');

    const ds = ui.date;
    const evs = eventsOn(ds);
    const tasks = state.tasks.filter((t) => t.date === ds).sort((a, b) => a.done - b.done);
    const hol = holidayOf(ds);
    const rows = evs.map((e) => `<button class="ag-row" data-ev="${e.id}" style="--c:${e.color || COLORS[0]}">
        <span class="ag-time">${esc(timeText(e))}</span>
        <span class="ag-title">${esc(e.title)}${e.repeat ? ' <span class="rp">↻</span>' : ''}${e.location ? `<small>${esc(e.location)}</small>` : ''}</span>
      </button>`).join('') + tasks.map((t) => `<div class="ag-row ag-task ${t.done ? 'done' : ''}" data-task="${t.id}">
        <button class="chk" aria-label="완료">${t.done ? '✓' : ''}</button><span class="ag-title">${esc(t.title)}</span>
      </div>`).join('');

    main.innerHTML = `
      <div class="mo">
        <div class="mo-nav"><button data-mon="-1" aria-label="이전 달">‹</button><span>${m}월</span><button data-mon="1" aria-label="다음 달">›</button></div>
        <div class="mo-week">${heads}</div>
        <div class="mo-grid">${cells}</div>
      </div>
      <section class="mo-agenda">
        <div class="ag-head"><b>${esc(formatDateKo(ds))}</b>${relKo(ds) ? `<span class="rel">${relKo(ds)}</span>` : ''}${hol ? `<span class="hol">${esc(hol)}</span>` : ''}
          <button class="ag-open" data-open-day>하루 보기 ›</button></div>
        ${rows || '<p class="ag-empty">일정이 없습니다</p>'}
      </section>`;

    for (const b of $$('.mo-cell', main)) b.onclick = () => {
      if (b.dataset.date === ui.date) { ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day'); ui.scrolledFor = null; render(); return; }
      ui.date = b.dataset.date;
      if (ui.date.slice(0, 7) !== ui.month) ui.month = ui.date.slice(0, 7);
      ui.scrolledFor = null;
      render();
    };
    for (const b of $$('[data-mon]', main)) b.onclick = () => shiftMonth(+b.dataset.mon);
    $('[data-open-day]', main).onclick = () => { ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day'); render(); };
    for (const r of $$('[data-ev]', main)) r.onclick = () => { const inst = evs.find((x) => x.id === r.dataset.ev); if (inst) openEventSheet(inst); };
    for (const r of $$('[data-task]', main)) {
      $('.chk', r).onclick = () => { const t = findTask(state, r.dataset.task); if (t) toggleTask(t.id, !t.done); };
      $('.ag-title', r).onclick = () => { const t = findTask(state, r.dataset.task); if (t) openTaskSheet(t); };
    }
  }
  /* ───────── 날짜 고르기 (위쪽 날짜를 누르면) ───────── */
  function openDatePicker() {
    let view = ui.date.slice(0, 7);
    openSheet('<div class="dp"></div>', (m) => {
      const box = $('.dp', m);
      const draw = () => {
        const [y, mo] = view.split('-').map(Number);
        const ws = state.settings.weekStart;
        const first = new Date(y, mo - 1, 1);
        const lead = (first.getDay() - ws + 7) % 7;
        const start = addDays(first, -lead);
        const weeks = Math.ceil((lead + new Date(y, mo, 0).getDate()) / 7);
        const today = todayStr();
        let cells = '';
        for (let i = 0; i < weeks * 7; i++) {
          const d = addDays(start, i);
          const ds = ymd(d);
          const has = eventsOn(ds).length || state.tasks.some((t) => t.date === ds && !t.done);
          const hol = holidayOf(ds);
          const cls = ['dp-d', d.getMonth() !== mo - 1 ? 'other' : '', ds === today ? 'today' : '', ds === ui.date ? 'on' : '',
            d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : '', has ? 'has' : ''].join(' ');
          cells += `<button class="${cls}" data-date="${ds}" aria-label="${formatDateKo(ds)}">${d.getDate()}</button>`;
        }
        const heads = [0, 1, 2, 3, 4, 5, 6].map((k) => (k + ws) % 7).map((w) => `<span class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD_NAMES[w]}</span>`).join('');
        box.innerHTML = `
          <div class="dp-head">
            <button class="dp-nav" data-m="-1" aria-label="이전 달">‹</button>
            <h2>${y}년 ${mo}월</h2>
            <button class="dp-nav" data-m="1" aria-label="다음 달">›</button>
          </div>
          <div class="dp-wd">${heads}</div>
          <div class="dp-grid">${cells}</div>
          <div class="sheet-actions"><button class="btn ghost" data-pick="${todayStr()}">오늘로</button><span class="sp"></span><button class="btn ghost" data-close>닫기</button></div>`;
        for (const b of $$('.dp-nav', box)) b.onclick = () => { view = ymd(new Date(y, mo - 1 + +b.dataset.m, 1)).slice(0, 7); draw(); };
        for (const b of $$('[data-date], [data-pick]', box)) b.onclick = () => {
          closeSheet();
          setDate(b.dataset.date || b.dataset.pick);
          render();
        };
        const cl = $('[data-close]', box);
        if (cl) cl.onclick = () => closeSheet();
      };
      draw();
      // 달력 안에서 좌우로 밀면 이전/다음 달
      let sx = null;
      box.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
      box.addEventListener('touchend', (e) => {
        if (sx === null) return;
        const dx = e.changedTouches[0].clientX - sx;
        sx = null;
        if (Math.abs(dx) < 50) return;
        const [y, mo] = view.split('-').map(Number);
        view = ymd(new Date(y, mo - 1 + (dx < 0 ? 1 : -1), 1)).slice(0, 7);
        draw();
      });
    });
  }
  function openMonthPicker() {
    let year = +ui.month.slice(0, 4);
    openSheet('<div class="dp"></div>', (m) => {
      const box = $('.dp', m);
      const draw = () => {
        const nowM = todayStr().slice(0, 7);
        const months = Array.from({ length: 12 }, (_, i) => {
          const ym = `${year}-${String(i + 1).padStart(2, '0')}`;
          const n = state.events.filter((e) => e.date && e.date.startsWith(ym)).length;
          return `<button class="dp-m ${ym === ui.month ? 'on' : ''} ${ym === nowM ? 'today' : ''}" data-ym="${ym}">${i + 1}월${n ? `<small>${n}</small>` : ''}</button>`;
        }).join('');
        box.innerHTML = `
          <div class="dp-head">
            <button class="dp-nav" data-y="-1" aria-label="이전 해">‹</button>
            <h2>${year}년</h2>
            <button class="dp-nav" data-y="1" aria-label="다음 해">›</button>
          </div>
          <div class="dp-months">${months}</div>
          <div class="sheet-actions"><button class="btn ghost" data-ym="${nowM}">이번 달로</button><span class="sp"></span><button class="btn ghost" data-close>닫기</button></div>`;
        for (const b of $$('.dp-nav', box)) b.onclick = () => { year += +b.dataset.y; draw(); };
        for (const b of $$('[data-ym]', box)) b.onclick = () => {
          closeSheet();
          const ym = b.dataset.ym;
          ui.month = ym;
          ui.date = ym === todayStr().slice(0, 7) ? todayStr() : `${ym}-01`;
          ui.scrolledFor = null;
          render();
        };
        $('[data-close]', box).onclick = () => closeSheet();
      };
      draw();
    });
  }

  function shiftMonth(n) {
    const [y, m] = ui.month.split('-').map(Number);
    const nm = ymd(new Date(y, m - 1 + n, 1)).slice(0, 7);
    ui.month = nm;
    ui.date = nm === todayStr().slice(0, 7) ? todayStr() : `${nm}-01`;
    ui.scrolledFor = null;
    render();
  }

  /* ───────── 할 일 화면 ───────── */
  function renderTasks() {
    const today = todayStr();
    const filters = [['open', '할 일'], ['today', '오늘'], ['done', '완료'], ['all', '전체']];
    let list = state.tasks.slice();
    if (ui.taskFilter === 'open') list = list.filter((t) => !t.done);
    if (ui.taskFilter === 'today') list = list.filter((t) => !t.done && t.date && t.date <= today);
    if (ui.taskFilter === 'done') list = list.filter((t) => t.done);
    const groups = [
      ['지난 날짜', (t) => !t.done && t.date && t.date < today],
      ['오늘', (t) => !t.done && t.date === today],
      ['앞으로', (t) => !t.done && t.date && t.date > today],
      ['날짜 없음', (t) => !t.done && !t.date],
      ['완료', (t) => t.done],
    ];
    const row = (t) => {
      const subs = t.subs || [];
      const sd = subs.filter((x) => x.done).length;
      const dateCls = !t.date ? '' : t.date < today && !t.done ? 'late' : t.date === today ? 'now' : '';
      return `<div class="tk ${t.done ? 'done' : ''}" data-id="${t.id}">
        <button class="chk" aria-label="${t.done ? '완료 취소' : '완료'}">${t.done ? '✓' : ''}</button>
        <div class="tk-body">
          <div class="tk-title">${esc(t.title)}</div>
          <div class="tk-meta">${t.date ? `<span class="${dateCls}">${relKo(t.date) || shortDate(t.date)}</span>` : ''}${t.repeat ? `<span>↻ ${esc(K.repeatLabel(t.repeat, t.date || today))}</span>` : ''}${subs.length ? `<span>☰ ${sd}/${subs.length}</span>` : ''}${t.memo ? '<span>메모</span>' : ''}</div>
        </div>
      </div>`;
    };
    let body = '';
    for (const [name, test] of groups) {
      const g = list.filter(test).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
      if (!g.length) continue;
      body += `<h3 class="tk-group">${name} <span>${g.length}</span></h3>${g.map(row).join('')}`;
    }
    main.innerHTML = `
      <div class="seg">${filters.map(([k, l]) => `<button data-f="${k}" class="${ui.taskFilter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="tk-list">${body || '<p class="d-empty">할 일이 없습니다. 위 입력칸에 써서 추가하세요.</p>'}</div>`;
    for (const b of $$('[data-f]', main)) b.onclick = () => { ui.taskFilter = b.dataset.f; render(); };
    for (const r of $$('.tk', main)) {
      $('.chk', r).onclick = () => { const t = findTask(state, r.dataset.id); if (t) toggleTask(t.id, !t.done); };
      $('.tk-body', r).onclick = () => { const t = findTask(state, r.dataset.id); if (t) openTaskSheet(t); };
    }
  }

  /* ───────── 더보기 화면 ───────── */
  function renderMore() {
    const st = state.settings;
    const cfg = syncCfg;
    main.innerHTML = `
      <section class="mo-card">
        <h3>여러 기기에서 같이 쓰기 (동기화)</h3>
        <p class="muted">${cfg.token ? esc(syncStatus.text || '연결됨') : 'PC와 같은 일정을 보려면 비공개 GitHub 저장소와 토큰을 넣으세요. PC 화면에서 이미 연결했다면 같은 값을 넣으면 됩니다.'}</p>
        <label>저장소 <input name="repo" placeholder="아이디/저장소이름" value="${esc(cfg.repo || '')}" autocapitalize="off"></label>
        <label>토큰 <input name="token" type="password" placeholder="github_pat_…" value="${esc(cfg.token || '')}" autocapitalize="off"></label>
        <div class="btns">
          <button class="btn primary" data-act="sync-save">${cfg.token ? '저장하고 동기화' : '연결'}</button>
          ${cfg.token ? '<button class="btn" data-act="sync-now">지금 동기화</button><button class="btn ghost" data-act="sync-off">끊기</button>' : ''}
        </div>
      </section>
      <section class="mo-card">
        <h3>화면</h3>
        <label>테마
          <select name="theme">
            <option value="system" ${st.theme === 'system' ? 'selected' : ''}>휴대폰 설정 따르기</option>
            <option value="light" ${st.theme === 'light' ? 'selected' : ''}>밝게</option>
            <option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>어둡게</option>
          </select></label>
        <label>숫자만 쓴 1~6시 ("3시 기상")
          <select name="smallHour">
            <option value="am" ${st.smallHour === 'am' ? 'selected' : ''}>오전 (3시 → 03:00)</option>
            <option value="pm" ${st.smallHour === 'pm' ? 'selected' : ''}>오후 (3시 → 15:00)</option>
          </select></label>
        <label class="row"><input type="checkbox" name="nowLine" ${st.nowLine ? 'checked' : ''}> 하루 화면에 현재 시각 선 표시</label>
      </section>
      <section class="mo-card">
        <h3>기타</h3>
        <div class="btns">
          <button class="btn" data-act="undo">마지막 작업 되돌리기</button>
          <button class="btn" data-act="pc">PC 화면으로 보기</button>
        </div>
        <p class="muted">휴지통, 백업, 템플릿, AI 도우미는 PC 화면에 있습니다. 홈 화면에 추가하면 앱처럼 열립니다 (아이폰: 공유 → 홈 화면에 추가).</p>
      </section>`;
    const f = (n) => $(`[name="${n}"]`, main);
    f('theme').onchange = (e) => mutate(null, (s) => { s.settings.theme = e.target.value; });
    f('smallHour').onchange = (e) => mutate(null, (s) => { s.settings.smallHour = e.target.value; });
    f('nowLine').onchange = (e) => mutate(null, (s) => { s.settings.nowLine = e.target.checked; });
    $('[data-act="undo"]', main).onclick = undo;
    $('[data-act="pc"]', main).onclick = () => { localStorage.setItem('schedule.view', 'pc'); location.href = 'index.html'; };
    $('[data-act="sync-save"]', main).onclick = async () => {
      const repo = f('repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      const token = f('token').value.trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { toast('저장소(아이디/이름)와 토큰을 넣어 주세요'); return; }
      syncCfg = { repo, branch: cfg.branch || 'data', token, path: 'schedule.json' };
      localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
      setSyncStatus('확인 중…', 'busy');
      try {
        const info = await S.GitHubStore(syncCfg).check();
        if (!info.private) toast('주의: 공개 저장소입니다');
        await syncNow();
      } catch (e) { setSyncStatus(`연결 실패: ${syncErrorText(e)}`, 'err'); }
      render();
    };
    const now = $('[data-act="sync-now"]', main);
    if (now) now.onclick = async () => { await syncNow(); render(); };
    const off = $('[data-act="sync-off"]', main);
    if (off) off.onclick = () => { syncCfg = {}; localStorage.removeItem(SYNC_KEY); setSyncStatus('', ''); render(); };
  }

  /* ───────── 아래에서 올라오는 창 ───────── */
  const wrap = $('#m-sheet-wrap');
  const sheet = $('#m-sheet');
  let sheetOpen = false;
  function openSheet(html, init) {
    sheet.innerHTML = `<div class="grip"></div>${html}`;
    wrap.hidden = false;
    $("#m-toast").hidden = true; // 아래 알림이 창을 가리지 않게
    sheetOpen = true;
    requestAnimationFrame(() => { if (sheetOpen) wrap.classList.add('show'); });
    // 안드로이드 뒤로 가기로 창을 닫을 수 있게 기록 하나 추가 (이미 있으면 그대로 씀)
    if (!(history.state && history.state.sheet)) history.pushState({ sheet: 1 }, '');
    init(sheet);
  }
  function closeSheet() {
    if (!sheetOpen) return;
    sheetOpen = false;
    wrap.classList.remove('show');
    setTimeout(() => { if (!sheetOpen) { wrap.hidden = true; sheet.innerHTML = ''; } }, 180);
  }
  window.addEventListener('popstate', () => closeSheet()); // 안드로이드 뒤로 가기 = 창 닫기
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });

  function scopeSheet(title, onPick) {
    openSheet(`<h2>${title}</h2><p class="muted">반복 일정입니다. 어디까지 적용할까요?</p>
      <div class="scope">
        <button class="btn" data-scope="one">이 날만</button>
        <button class="btn" data-scope="after">이 날부터 이후 모두</button>
        <button class="btn" data-scope="all">반복 전체</button>
        <button class="btn ghost" data-close>취소</button>
      </div>`, (m) => {
      for (const b of $$('[data-scope]', m)) b.onclick = () => { closeSheet(); onPick(b.dataset.scope); };
    });
  }

  const REPEATS = [['none', '반복 안 함'], ['daily', '매일'], ['weekly', '매주'], ['monthly', '매월'], ['yearly', '매년'], ['lunar', '매년 (음력)']];
  function repeatFrom(key, date, cur) {
    if (key === 'keep') return cur;
    if (key === 'none') return null;
    const until = cur && cur.until ? { until: cur.until } : {};
    if (key === 'weekly') return Object.assign({ freq: 'weekly', interval: 1, days: [parseYmd(date).getDay()] }, until);
    return Object.assign({ freq: key, interval: 1 }, until);
  }
  function repeatKeyOf(r) {
    if (!r) return 'none';
    if (r.interval && r.interval !== 1) return 'keep';
    if (r.freq === 'weekly') return r.days && r.days.length === 1 ? 'weekly' : 'keep';
    if (r.freq === 'monthly') return r.week ? 'keep' : 'monthly';
    return ['daily', 'yearly', 'lunar'].includes(r.freq) ? r.freq : 'keep';
  }
  const repeatOptions = (r, date) => {
    const key = repeatKeyOf(r);
    return (key === 'keep' ? `<option value="keep" selected>${esc(K.repeatLabel(r, date))}</option>` : '')
      + REPEATS.map(([k, l]) => `<option value="${k}" ${k === key ? 'selected' : ''}>${l}</option>`).join('');
  };

  function openEventSheet(ev, isNew = false) {
    const occ = ev;
    const allDay = !ev.start;
    const multi = isMulti(ev);
    const color = ev.color || COLORS[0];
    openSheet(`
      <h2>${isNew ? '새 일정' : '일정'}</h2>
      <input class="big" name="title" placeholder="${isNew ? '제목 (문장도 됨: 오후 3시 치과 @강남)' : '제목'}" value="${esc(ev.title || '')}">
      ${isNew ? '<p class="t-parsed" hidden></p>' : ''}
      <div class="f-row"><label class="row"><input type="checkbox" name="allday" ${allDay ? 'checked' : ''}> 종일</label>
        <label class="row"><input type="checkbox" name="multi" ${multi ? 'checked' : ''}> 여러 날</label></div>
      <div class="f-row"><label>날짜 <input type="date" name="date" value="${ev.date || ui.date}"></label>
        <label class="end-date" ${multi ? '' : 'hidden'}>끝나는 날 <input type="date" name="endDate" value="${ev.endDate || ev.date || ui.date}"></label></div>
      <div class="f-row times" ${allDay ? 'hidden' : ''}><label>시작 <input type="time" name="start" value="${ev.start || '09:00'}" step="300"></label>
        <label>끝 <input type="time" name="end" value="${ev.end || '10:00'}" step="300"></label></div>
      <label>장소 <input name="location" value="${esc(ev.location || '')}" placeholder="(선택)"></label>
      <label>반복 <select name="repeat">${repeatOptions(ev.repeat, ev.seriesDate || ev.date || ui.date)}</select></label>
      <div class="colors">${COLORS.map((c) => `<button type="button" class="sw ${c === color ? 'on' : ''}" data-c="${c}" style="--c:${c}" aria-label="색"></button>`).join('')}</div>
      <label>메모 <textarea name="memo" rows="3">${esc(ev.memo || '')}</textarea></label>
      <div class="sheet-actions">
        ${isNew ? '' : '<button class="btn danger" data-act="del">삭제</button>'}
        <span class="sp"></span>
        <button class="btn ghost" data-close>취소</button>
        <button class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      let pick = color;
      for (const b of $$('.sw', m)) b.onclick = () => { pick = b.dataset.c; $$('.sw', m).forEach((x) => x.classList.toggle('on', x === b)); };
      f('allday').onchange = () => { $('.times', m).hidden = f('allday').checked; };
      f('multi').onchange = () => {
        $('.end-date', m).hidden = !f('multi').checked;
        if (f('multi').checked && f('endDate').value <= f('date').value) f('endDate').value = shiftYmd(f('date').value, 1);
      };
      if (isNew) { const ti = f('title'); setTimeout(() => { if (sheetOpen && ti.isConnected) ti.focus(); }, 200); }
      let curRep = ev.repeat || null;
      // 새 일정: 제목에 "오후 3시 치과 @강남"처럼 쓰면 입력칸과 같은 결과가 되도록 나머지 칸을 채움
      const applyTitle = () => {
        if (!isNew) return;
        const v = f('title').value.trim();
        if (!v) return;
        const r = P.parse(v, { baseDate: f('date').value || ui.date, smallHourPm: state.settings.smallHour !== 'am' });
        if (!(r.hasDate || r.hasTime || r.location || r.repeat || r.endDate) || !r.title) return;
        const got = [];
        f('title').value = r.title;
        if (r.date) { f('date').value = r.date; got.push(shortDate(r.date)); }
        if (r.endDate) { f('multi').checked = true; f('endDate').value = r.endDate; $('.end-date', m).hidden = false; got.push(`~${shortDate(r.endDate)}`); }
        if (r.start) {
          f('allday').checked = false; $('.times', m).hidden = false;
          f('start').value = r.start; f('end').value = r.end || toHM(Math.min(toMin(r.start) + 60, 23 * 60 + 59));
          got.push(`${f('start').value}–${f('end').value}`);
        }
        if (r.location) { f('location').value = r.location; got.push('@' + r.location); }
        if (r.repeat) { curRep = r.repeat; f('repeat').innerHTML = repeatOptions(r.repeat, f('date').value); got.push('↻ ' + K.repeatLabel(r.repeat, f('date').value)); }
        const note = $('.t-parsed', m);
        if (note) { note.textContent = `문장에서 채움: ${got.join(' · ')}`; note.hidden = false; }
      };
      if (isNew) f('title').addEventListener('change', applyTitle);
      $('[data-act="save"]', m).onclick = () => {
        applyTitle();
        const title = f('title').value.trim() || '(제목 없음)';
        const date = f('date').value || ui.date;
        const ad = f('allday').checked;
        let start = ad ? null : f('start').value || '09:00';
        let end = ad ? null : f('end').value || '10:00';
        const endDate = f('multi').checked && f('endDate').value > date ? f('endDate').value : null;
        if (!ad && !endDate && toMin(end) <= toMin(start)) end = toHM(Math.min(toMin(start) + 60, 23 * 60 + 59));
        const changes = { title, date, endDate, start, end, location: f('location').value.trim(), color: pick, memo: f('memo').value, repeat: repeatFrom(f('repeat').value, date, curRep) };
        if (!isNew && occ.repeat) {
          scopeSheet('반복 일정 수정', (scope) => changeOccurrence(occ, scope, changes, { one: '이 날만 바꿨습니다', after: '이 날부터 바꿨습니다', all: '반복 전체를 바꿨습니다' }[scope]));
          return;
        }
        closeSheet();
        if (isNew) {
          mutate(`${shortDate(date)}에 "${title}" 추가`, (s) => s.events.push(Object.assign({ id: uid(), props: {}, exdates: [] }, changes)));
          setDate(date);
          render();
        } else {
          mutate('바꿨습니다', (s) => { const x = findEvent(s, ev.id); if (x) Object.assign(x, changes); });
        }
      };
      const del = $('[data-act="del"]', m);
      if (del) del.onclick = () => {
        if (occ.repeat) {
          scopeSheet('반복 일정 삭제', (scope) => changeOccurrence(occ, scope, null, { one: '이 날만 삭제했습니다', after: '이 날부터 삭제했습니다', all: '반복 전체를 삭제했습니다' }[scope]));
        } else {
          closeSheet();
          mutate(`"${ev.title}" 삭제 (PC 화면 휴지통에서 복구 가능)`, (s) => { s.events = s.events.filter((x) => x.id !== ev.id); });
        }
      };
    });
  }

  function openTaskSheet(t, isNew = false) {
    const subs = JSON.parse(JSON.stringify(t.subs || []));
    const rkey = repeatKeyOf(t.repeat);
    openSheet(`
      <h2>${isNew ? '새 할 일' : '할 일'}</h2>
      <input class="big" name="title" placeholder="할 일" value="${esc(t.title || '')}">
      <div class="f-row"><label>날짜 <input type="date" name="date" value="${t.date || ''}"></label>
        <label>반복 <select name="repeat">${repeatOptions(t.repeat, t.date || todayStr()).split('<option value="lunar"')[0]}</select></label></div>
      <div class="subs-box"><div class="subs-head">세부 항목</div><div class="subs"></div>
        <input name="newsub" placeholder="+ 세부 항목 추가 (입력 후 완료)" enterkeyhint="done"></div>
      <label>메모 <textarea name="memo" rows="3">${esc(t.memo || '')}</textarea></label>
      <div class="sheet-actions">
        ${isNew ? '' : '<button class="btn danger" data-act="del">삭제</button>'}
        <span class="sp"></span>
        <button class="btn ghost" data-close>취소</button>
        <button class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      const drawSubs = () => {
        $('.subs', m).innerHTML = subs.map((x, i) => `<div class="sub ${x.done ? 'done' : ''}" data-i="${i}"><button class="chk">${x.done ? '✓' : ''}</button><input value="${esc(x.title)}"><button class="x" aria-label="지우기">×</button></div>`).join('');
        for (const r of $$('.sub', m)) {
          const i = +r.dataset.i;
          $('.chk', r).onclick = () => { subs[i].done = !subs[i].done; drawSubs(); };
          $('input', r).oninput = (e) => { subs[i].title = e.target.value; };
          $('.x', r).onclick = () => { subs.splice(i, 1); drawSubs(); };
        }
      };
      drawSubs();
      const addSub = () => { const v = f('newsub').value.trim(); if (!v) return; subs.push({ id: uid(), title: v, done: false }); f('newsub').value = ''; drawSubs(); };
      f('newsub').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(); } };
      f('newsub').onblur = addSub;
      if (isNew) { const ti = f('title'); setTimeout(() => { if (sheetOpen && ti.isConnected) ti.focus(); }, 200); }
      $('[data-act="save"]', m).onclick = () => {
        addSub();
        const title = f('title').value.trim() || '(제목 없음)';
        let date = f('date').value || null;
        const key = f('repeat').value;
        if (key !== 'none' && !date) date = todayStr();
        const changes = { title, date, memo: f('memo').value, subs: subs.filter((x) => x.title.trim()), repeat: key === rkey && key !== 'none' ? t.repeat : repeatFrom(key, date || todayStr(), t.repeat || null) };
        closeSheet();
        if (isNew) mutate(`할 일 "${title}" 추가`, (s) => s.tasks.push(Object.assign({ id: uid(), done: false, props: {} }, changes)));
        else mutate('바꿨습니다', (s) => { const x = findTask(s, t.id); if (x) Object.assign(x, changes); });
      };
      const del = $('[data-act="del"]', m);
      if (del) del.onclick = () => { closeSheet(); mutate(`할 일 "${t.title}" 삭제`, (s) => { s.tasks = s.tasks.filter((x) => x.id !== t.id); }); };
    });
  }

  /* ───────── 빠른 입력 ───────── */
  const quickIn = $('#m-quick-in');
  const parseText = (v) => {
    const r = P.parse(v, { baseDate: ui.date, smallHourPm: state.settings.smallHour !== 'am' });
    if (ui.tab === 'tasks' && r.type !== 'task') { r.type = 'task'; if (!r.hasDate) r.date = null; }
    // 오늘·달력 화면에서는 "할일:"로 시작하지 않으면 + 버튼과 같이 보고 있는 날짜의 일정
    else if (ui.tab !== 'tasks' && r.type === 'task' && !r.forcedType) { r.type = 'event'; r.date = r.date || ui.date; }
    return r;
  };
  function updateQuickPreview() {
    const box = $('#m-quick-preview');
    const v = quickIn.value.trim();
    if (!v) { box.hidden = true; return; }
    const r = parseText(v);
    const chips = [`<span class="qp ${r.type}">${r.type === 'task' ? '할 일' : '일정'}</span>`];
    if (r.date) chips.push(`<span>${esc(r.endDate ? `${shortDate(r.date)}~${shortDate(r.endDate)}` : `${shortDate(r.date)} ${relKo(r.date)}`)}</span>`);
    if (r.type === 'event') chips.push(`<span>${r.start ? `${r.start}–${r.end}` : '종일'}</span>`);
    if (r.location) chips.push(`<span>@${esc(r.location)}</span>`);
    if (r.repeat) chips.push(`<span>↻ ${esc(K.repeatLabel(r.repeat, r.date || todayStr()))}</span>`);
    chips.push(`<b>${esc(r.title || v)}</b>`);
    if (ui.tab !== 'tasks') chips.push('<div class="qp-drag"><span class="grip-dots" aria-hidden="true"></span>끌어서 원하는 시간·날짜에 놓기 <em>또는 추가</em></div>');
    box.innerHTML = chips.join('');
    box.hidden = false;
    box.classList.toggle('draggable', ui.tab !== 'tasks');
  }
  quickIn.addEventListener('input', updateQuickPreview);

  /* ───────── 끌어서 놓기 (입력 결과 · 일정 · 할 일) ───────── */
  const SNAP = 15;
  let drag = null;
  let suppressClick = false;
  // 끄는 동안에는 화면이 같이 스크롤되지 않게
  document.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });

  // el을 끌기 시작점으로: 마우스는 조금 움직이면, 손가락은 꾹 누르면(입력 결과는 바로) 시작
  function pressDrag(el, getOpts, immediate = false) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button || drag) return;
      const x0 = e.clientX, y0 = e.clientY;
      const mouse = e.pointerType === 'mouse';
      let last = e, timer = null, started = false;
      const start = () => {
        if (started || drag) return;
        started = true;
        const opts = getOpts(e);
        cleanup();
        if (opts) beginDrag(opts, last, x0, y0);
      };
      const onMove = (m) => {
        last = m;
        const far = Math.hypot(m.clientX - x0, m.clientY - y0) > 7;
        if (!far) return;
        if (mouse || immediate) start();
        else cleanup(); // 꾹 누르기 전에 움직이면 그냥 스크롤
      };
      const cleanup = () => {
        clearTimeout(timer);
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', cleanup);
        document.removeEventListener('pointercancel', cleanup);
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', cleanup);
      document.addEventListener('pointercancel', cleanup);
      if (!mouse && !immediate) timer = setTimeout(start, 380);
    });
  }

  function beginDrag(opts, e, x0, y0) {
    const src = opts.el || $('#m-quick-preview');
    const sr = src.getBoundingClientRect();
    drag = Object.assign({ x: e.clientX, y: e.clientY, x0: x0 ?? e.clientX, y0: y0 ?? e.clientY, target: null, grab: 0, dur: 60, home: { x: sr.left + sr.width / 2, y: sr.top + sr.height / 2 } }, opts);
    const g = document.createElement('div');
    g.className = 'm-ghost';
    g.style.setProperty('--c', opts.color || COLORS[0]);
    g.innerHTML = `<b>${esc(opts.title)}</b><small>원하는 시간에 놓으세요</small>`;
    document.body.appendChild(g);
    drag.ghost = g;
    let x = $('#m-cancel');
    if (!x) {
      x = document.createElement('div');
      x.id = 'm-cancel';
      x.innerHTML = '<span class="x" aria-hidden="true">✕</span><small></small>';
      document.body.appendChild(x);
    }
    $('small', x).textContent = opts.cancelLabel || '여기 놓으면 취소';
    x.classList.remove('hot');
    void x.offsetWidth; // 나타나는 움직임이 보이도록
    x.classList.add('show');
    if (opts.el) opts.el.classList.add('lifted');
    document.body.classList.add('m-dragging');
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* 진동 없음 */ }
    moveDrag(e.clientX, e.clientY);
    requestAnimationFrame(autoScroll);
  }

  function dropTargetAt(x, y) {
    const xz = $('#m-cancel');
    if (xz) {
      const r = xz.getBoundingClientRect();
      if (Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) < 64) return { type: 'cancel' };
    }
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const cols = el.closest('.d-cols');
    if (cols) {
      const r = cols.getBoundingClientRect();
      const dur = Math.min(drag.dur, 24 * 60 - SNAP);
      const min = clamp(Math.round(((y - r.top) / HOUR * 60 - drag.grab) / SNAP) * SNAP, 0, 24 * 60 - dur);
      return { type: 'time', date: ui.date, min };
    }
    const day = el.closest('.ws-day, .mo-cell');
    if (day) return { type: 'day', date: day.dataset.date, el: day };
    return null;
  }

  function moveDrag(x, y) {
    drag.x = x; drag.y = y;
    drag.ghost.style.transform = `translate(${x}px, ${y}px)`;
    const t = dropTargetAt(x, y);
    drag.target = t;
    for (const d of $$('.drop-on')) d.classList.remove('drop-on');
    const xz = $('#m-cancel');
    if (xz) xz.classList.toggle('hot', !!t && t.type === 'cancel');
    drag.ghost.classList.toggle('cancel', !!t && t.type === 'cancel');
    let ind = $('.d-drop');
    if (t && t.type === 'time') {
      const cols = $('.d-cols');
      if (!ind) { ind = document.createElement('div'); ind.className = 'd-drop'; cols.appendChild(ind); }
      const end = Math.min(t.min + drag.dur, 24 * 60 - 1);
      ind.style.setProperty('--c', drag.color || COLORS[0]);
      ind.style.top = `${t.min / 60 * HOUR}px`;
      ind.style.height = `${Math.max((end - t.min) / 60 * HOUR, 24) - 2}px`;
      ind.textContent = `${toHM(t.min)}–${toHM(end)}`;
      $('small', drag.ghost).textContent = `${relKo(t.date) || shortDate(t.date)} ${toHM(t.min)}에 놓기`;
    } else {
      if (ind) ind.remove();
      if (t && t.el) t.el.classList.add('drop-on');
      $('small', drag.ghost).textContent = !t ? '여기서 놓으면 제자리로'
        : t.type === 'cancel' ? (drag.cancelLabel || '놓으면 취소')
        : `${shortDate(t.date)}로 옮기기`;
    }
  }

  // 화면 위·아래 끝에 가까이 가면 저절로 스크롤
  function autoScroll() {
    if (!drag) return;
    const r = main.getBoundingClientRect();
    const edge = 64;
    let dy = 0;
    if (drag.y < r.top + edge) dy = -Math.ceil((r.top + edge - drag.y) / 5);
    else if (drag.y > r.bottom - edge) dy = Math.ceil((drag.y - (r.bottom - edge)) / 5);
    if (dy) { main.scrollTop += dy; moveDrag(drag.x, drag.y); }
    requestAnimationFrame(autoScroll);
  }

  function endDrag(cancel) {
    const d = drag;
    drag = null;
    if (!d) return;
    // 거의 안 움직였으면 (잘못 누른 것) 아무것도 안 바꿈
    if (Math.hypot(d.x - d.x0, d.y - d.y0) < 14) cancel = true;
    const back = cancel || !d.target;
    const ind = $('.d-drop');
    if (ind) ind.remove();
    for (const x of $$('.drop-on')) x.classList.remove('drop-on');
    document.body.classList.remove('m-dragging');
    if (back) {
      // 원래 자리로 미끄러져 돌아감
      const g = d.ghost;
      const h = g.offsetHeight;
      $('small', g).textContent = '제자리로';
      g.classList.add('going-home');
      g.style.transform = `translate(${d.home.x}px, ${d.home.y - h / 2 + 78}px) scale(.9)`;
      setTimeout(() => { g.remove(); if (d.el) d.el.classList.remove('lifted'); }, 260);
    } else {
      d.ghost.remove();
      if (d.el) d.el.classList.remove('lifted');
    }
    const xz = $('#m-cancel');
    if (xz) xz.classList.remove('show', 'hot');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
    if (back) return;
    if (d.target.type === 'cancel') { if (d.onCancel) d.onCancel(); }
    else d.onDrop(d.target);
  }
  document.addEventListener('pointermove', (e) => { if (drag) moveDrag(e.clientX, e.clientY); });
  document.addEventListener('pointerup', () => { if (drag) endDrag(false); });
  document.addEventListener('pointercancel', () => { if (drag) endDrag(true); });

  // 놓은 곳에 맞춰 바꾸기
  function timesFor(t, dur, keepStart, keepEnd) {
    if (t.type === 'time') return { start: toHM(t.min), end: toHM(Math.min(t.min + dur, 24 * 60 - 1)) };
    return { start: keepStart || null, end: keepEnd || null };
  }
  function moveEventTo(inst, t) {
    const timedEv = inst.start && !isMulti(inst);
    const dur = timedEv ? Math.max(toMin(inst.end || inst.start) - toMin(inst.start), SNAP) : 60;
    const changes = Object.assign({ date: t.date }, timesFor(t, dur, inst.start, inst.end));
    if (t.type === 'time') changes.endDate = null;
    else if (isMulti(inst)) changes.endDate = shiftYmd(inst.endDate, dayDiff(inst.date, t.date));
    if (changes.date === inst.date && changes.start === inst.start && changes.end === inst.end && changes.endDate === undefined) return;
    const label = `"${inst.title}" → ${relKo(t.date) || shortDate(t.date)}${changes.start ? ` ${changes.start}` : ''}`;
    if (inst.repeat) changeOccurrence(inst, 'one', changes, `${label} (이 날만)`);
    else mutate(label, (s) => { const x = findEvent(s, inst.id); if (x) Object.assign(x, changes); });
  }
  function deleteEventQuick(inst) {
    if (inst.repeat) changeOccurrence(inst, 'one', null, `"${inst.title}" 이 날만 삭제했습니다`);
    else mutate(`"${inst.title}" 삭제 (PC 화면 휴지통에서 복구 가능)`, (s) => { s.events = s.events.filter((x) => x.id !== inst.id); });
  }
  function taskToEvent(task, t) {
    if (t.type === 'day') { mutate(`할 일을 ${shortDate(t.date)}로 옮겼습니다`, (s) => { const x = findTask(s, task.id); if (x) x.date = t.date; }); return; }
    const { start, end } = timesFor(t, 60);
    mutate(`"${task.title}"을(를) ${start} 일정으로`, (s) => {
      s.events.push({ id: uid(), title: task.title, date: t.date, endDate: null, start, end, location: '', color: COLORS[1], memo: task.memo || '', props: task.props || {}, repeat: null, exdates: [] });
      s.tasks = s.tasks.filter((x) => x.id !== task.id);
    }, { noTrash: true });
  }
  // 입력칸 미리보기를 끌어서 놓기
  pressDrag($('#m-quick-preview'), () => {
    const raw = quickIn.value.trim();
    if (!raw || ui.tab === 'tasks') return null;
    const r = parseText(raw);
    const dur = r.start && r.end ? (toMin(r.end) - toMin(r.start) > 0 ? toMin(r.end) - toMin(r.start) : 60) : 60;
    quickIn.blur();
    return {
      title: r.title || raw, color: COLORS[0], dur, grab: 0,
      cancelLabel: '놓으면 입력 취소',
      onCancel: () => { quickIn.value = ''; updateQuickPreview(); toast('입력을 취소했습니다'); },
      onDrop: (t) => {
        const times = timesFor(t, dur, r.type === 'event' ? r.start : null, r.type === 'event' ? r.end : null);
        const endDate = t.type === 'day' && r.endDate && r.date ? shiftYmd(r.endDate, dayDiff(r.date, t.date)) : null;
        const title = r.title || raw;
        quickIn.value = '';
        updateQuickPreview();
        mutate(`${relKo(t.date) || shortDate(t.date)}${times.start ? ` ${times.start}` : ''}에 "${title}" 추가`, (s) => s.events.push({
          id: uid(), title, date: t.date, endDate, start: times.start, end: times.end, location: r.location || '', color: COLORS[0], memo: '',
          props: {}, repeat: r.repeat || null, exdates: [],
        }));
        if (t.date !== ui.date) { setDate(t.date); render(); }
      },
    };
  }, true);
  $('#m-quick').onsubmit = (e) => {
    e.preventDefault();
    const raw = quickIn.value.trim();
    if (!raw) return;
    const r = parseText(raw);
    const title = r.title || raw;
    quickIn.value = '';
    updateQuickPreview();
    quickIn.blur();
    if (r.type === 'task') {
      const date = r.hasDate ? r.date : (r.repeat ? todayStr() : null);
      mutate(`할 일 "${title}" 추가`, (s) => s.tasks.push({ id: uid(), title, done: false, date, memo: '', props: {}, repeat: r.repeat || null }));
    } else {
      const date = r.date || ui.date;
      mutate(`${shortDate(date)}에 "${title}" 추가${r.start ? "" : " · 꾹 눌러 시간표로 끌면 시간 지정"}`, (s) => s.events.push({
        id: uid(), title, date, endDate: r.endDate || null, start: r.start, end: r.end, location: r.location || '', color: COLORS[0], memo: '',
        props: {}, repeat: r.repeat || null, exdates: [],
      }));
      if (date !== ui.date) { setDate(date); render(); }
    }
  };

  /* ───────── 알림 메시지 ───────── */
  let toastTimer;
  function toast(msg, withUndo) {
    const el = $('#m-toast');
    el.innerHTML = `<span>${esc(msg)}</span>${withUndo ? '<button>되돌리기</button>' : ''}`;
    el.hidden = false;
    const b = $('button', el);
    if (b) b.onclick = () => { el.hidden = true; undo(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 4000);
  }

  /* ───────── 동기화 (PC 화면과 같은 저장소·설정) ───────── */
  let syncCfg = (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || '{}'); } catch (e) { return {}; } })();
  const syncStatus = { text: '', kind: '' };
  let syncing = false, syncAgain = false, syncTimer;
  function setSyncStatus(text, kind) {
    syncStatus.text = text; syncStatus.kind = kind;
    const el = $('#m-sync');
    el.hidden = !syncCfg.token;
    el.className = `m-sync ${kind}`;
    el.title = text;
    el.setAttribute('aria-label', text || '동기화');
  }
  function syncErrorText(e) {
    if (e instanceof TypeError) return '인터넷 연결을 확인해 주세요';
    return { 401: '토큰이 올바르지 않거나 만료되었습니다', 403: '토큰에 쓰기 권한이 없습니다', 404: '저장소를 찾을 수 없습니다' }[e.status] || e.message;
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
          const merged = withDefaults(S.merge(state, remote.data));
          merged.layout = state.layout;
          if (!S.sameData(merged, state)) {
            state = merged;
            try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 저장 공간 부족 */ }
            undoStack.length = 0;
            saveUndo();
            if (!sheetOpen) render();
          }
        }
        if (!remote.data || !S.sameData(state, remote.data)) {
          try { await store.put(S.payload(state), remote.sha); } catch (e) {
            if (e.status === 409 && attempt < 3) continue;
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
  $('#m-sync').onclick = () => { toast(syncStatus.text || '동기화'); syncNow(); };

  /* ───────── 탭 · 버튼 · 밀어서 넘기기 ───────── */
  for (const b of $$('#m-tabs button')) b.onclick = () => {
    if (ui.tab === b.dataset.tab) { main.scrollTop = 0; if (ui.tab === 'day') ui.scrolledFor = null; }
    ui.tab = b.dataset.tab;
    localStorage.setItem(TAB_KEY, ui.tab);
    main.scrollTop = 0;
    ui.scrolledFor = null;
    render();
  };
  const goToday = () => { setDate(todayStr()); render(); };
  $('#m-today').onclick = goToday;
  $('#m-title').onclick = () => {
    if (ui.tab === 'day') openDatePicker();
    else if (ui.tab === 'month') openMonthPicker();
  };
  $('#m-fab').onclick = () => {
    if (ui.tab === 'tasks') openTaskSheet({ date: null }, true);
    else openEventSheet({ date: ui.date, start: null }, true);
  };
  // 하루 화면: 좌우로 밀면 전날/다음날, 달력: 이전/다음 달
  let touch = null;
  main.addEventListener('touchstart', (e) => { const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY, at: Date.now() }; }, { passive: true });
  main.addEventListener('touchend', (e) => {
    if (!touch) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    if (ui.tab === 'day') { setDate(shiftYmd(ui.date, dx < 0 ? 1 : -1)); render(); main.classList.remove('slide-l', 'slide-r'); void main.offsetWidth; main.classList.add(dx < 0 ? 'slide-l' : 'slide-r'); }
    else if (ui.tab === 'month') shiftMonth(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* ───────── 시작 ───────── */
  setSyncStatus(syncCfg.token ? '동기화 준비' : '', syncCfg.token ? 'busy' : '');
  render();
  if (syncCfg.token) {
    syncNow();
    setInterval(syncNow, 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
  }
  // 날짜가 바뀌면(자정 넘김) 오늘 표시 갱신
  let lastDay = todayStr();
  setInterval(() => { if (todayStr() !== lastDay) { lastDay = todayStr(); if (!sheetOpen) render(); } }, 60 * 1000);
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.MobileApp = { state: () => state, render, undo };
})();
