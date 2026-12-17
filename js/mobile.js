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
  // 일정 색: 추천 색 + 직접 고른 색(이 기기에 기억)
  const PALETTE = ['#4c6ef5', '#15aabf', '#2f9e44', '#f59f00', '#f76707', '#e03131', '#e64980', '#7048e8'];
  const MCOLORS_KEY = 'schedule.mcolors';
  const HINT_KEY = 'schedule.mhint';
  const MVIEW_KEY = 'schedule.mview';
  const LOOK_KEY = 'schedule.mlook'; // 꾸미기 (이 기기만)
  const BG_KEY = 'schedule.mbg'; // 배경 사진 (이 기기만)
  const MAI_KEY = 'schedule.mai'; // 고른 AI
  const AI_KEY = 'schedule.ai'; // Claude API 키 (PC 화면과 같이 씀)
  const AI_PENDING = 'schedule.aiPending';
  const MODES = [['time', '시간 정하기'], ['allday', '하루 종일'], ['multi', '며칠 동안']];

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
    if (label) toast(label, true, removed.length ? 8000 : 4000);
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
  const timeText = (e) => (isMulti(e) ? `${shortDate(e.date)} ~ ${shortDate(e.endDate)}` : e.start ? `${e.start}–${e.end || ''}` : '하루 종일');
  // 할 일 날짜: "12월 20일 (토) · 3일 뒤"
  function whenText(ds) {
    const n = dayDiff(todayStr(), ds);
    const rel = n === 0 ? '오늘' : n === 1 ? '내일' : n === -1 ? '어제' : n > 0 ? `${n}일 뒤` : `${-n}일 지남`;
    return `${shortDate(ds)} (${WD_NAMES[parseYmd(ds).getDay()]}) · ${rel}`;
  }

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
    applyLook(dark);
  }

  /* ───────── 꾸미기 (나만의 앱) ───────── */
  const LOOKS = [
    ['basic', '기본', '#4c6ef5', ''],
    ['lavender', '라벤더', '#7048e8', '#f4f1fd'],
    ['forest', '숲', '#2f9e44', '#eff7f1'],
    ['sunset', '노을', '#f76707', '#fdf3ec'],
    ['ocean', '바다', '#1098ad', '#ecf7f9'],
    ['rose', '장미', '#e64980', '#fdf0f5'],
    ['mono', '흑백', '#343a40', '#f1f3f5'],
  ];
  const loadLook = () => { try { return Object.assign({ preset: 'basic', accent: '', name: '', dim: 35, blur: 0 }, JSON.parse(localStorage.getItem(LOOK_KEY) || '{}')); } catch (e) { return { preset: 'basic', accent: '', name: '', dim: 35, blur: 0 }; } };
  let look = loadLook();
  const saveLook = () => { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); applyTheme(); };
  function applyLook(dark) {
    const root = document.documentElement.style;
    const preset = LOOKS.find((l) => l[0] === look.preset) || LOOKS[0];
    const accent = look.accent || preset[2];
    if (accent === LOOKS[0][2] && !look.accent) { root.removeProperty('--accent'); root.removeProperty('--accent-weak'); }
    else {
      root.setProperty('--accent', dark ? `color-mix(in srgb, ${accent} 75%, #fff)` : accent);
      root.setProperty('--accent-weak', `color-mix(in srgb, ${accent} ${dark ? 22 : 12}%, var(--panel))`);
    }
    if (preset[3] && !dark) root.setProperty('--bg', preset[3]); else root.removeProperty('--bg');
    const bg = localStorage.getItem(BG_KEY);
    document.body.classList.toggle('has-bg', !!bg);
    if (bg) {
      root.setProperty('--bg-img', `url("${bg}")`);
      root.setProperty('--bg-dim', String((look.dim ?? 35) / 100));
      root.setProperty('--bg-blur', `${look.blur || 0}px`);
    } else root.removeProperty('--bg-img');
    document.title = look.name || '나의 일정';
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
    $('#m-quick-in').placeholder = ui.tab === 'tasks' ? '할 일 (예: 금요일 보고서 제출)' : '예: 내일 3시 치과 @강남';
    updateTrashBtn();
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
    const hol = holidayOf(ds);
    const lunar = lunarOf(ds);
    const tcount = state.tasks.filter((t) => t.date === ds && !t.done).length;
    const hint = !localStorage.getItem(HINT_KEY) && evs.length;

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
          <div class="ws-viewport"><div class="ws-track">${weekStrip(ds)}</div></div>
          <button class="ws-nav" data-week="7" aria-label="다음 주">›</button>
        </div>
        ${hol || lunar ? `<div class="d-info">${hol ? `<span class="hol">${esc(hol)}</span>` : ''}${lunar ? `<span class="lunar">음력 ${lunar}</span>` : ''}</div>` : ''}
        ${allday.length || tcount ? `<div class="d-allday">${allday.map((e) => `<button class="ad-chip" data-id="${e.id}" style="--c:${e.color || COLORS[0]}">${isMulti(e) && e.date < ds ? '← ' : ''}${esc(e.title)}${isMulti(e) && e.endDate > ds ? ' →' : ''}</button>`).join('')}${tcount ? `<button class="task-chip" data-goto-tasks>☑ 할 일 ${tcount}</button>` : ''}</div>` : ''}
        ${hint ? '<div class="coach">👆 일정을 <b>꾹 눌러 끌면</b> 시간을 옮겨요. 위 칸에 놓으면 시간만 빠지고, ✕에 놓으면 삭제돼요 <button data-coach-ok>알겠어요</button></div>' : ''}
        ${!evs.length ? `<p class="d-empty">위 칸에 <b>"내일 3시 치과"</b>처럼 쓰면 바로 들어가요. 아래 빈 시간을 눌러도 돼요${!state.events.length && !state.tasks.length ? '<br><button class="link" data-goto-more>PC 일정 가져오기 ›</button>' : ''}</p>` : ''}
      </div>
      <div class="d-grid" style="height:${24 * HOUR}px">${hours}<div class="d-cols">${blocks}${nowLine}</div></div>`;

    if (ui.scrolledFor !== ds) {
      ui.scrolledFor = ds;
      const first = timed.length ? toMin(timed[0].start) / 60 : 99;
      const startH = ds === todayStr() ? Math.max(0, now.getHours() - 1) : Math.min(state.settings.dayStartHour, Math.floor(first));
      main.scrollTop = $('.d-grid', main).offsetTop + startH * HOUR - $('.d-head', main).offsetHeight - 4;
    }

    const gt = $('[data-goto-tasks]', main);
    if (gt) gt.onclick = () => { ui.tab = 'tasks'; localStorage.setItem(TAB_KEY, 'tasks'); render(); };
    const co = $('[data-coach-ok]', main);
    if (co) co.onclick = () => { localStorage.setItem(HINT_KEY, '1'); render(); };
    const gm = $('[data-goto-more]', main);
    if (gm) gm.onclick = () => { ui.tab = 'more'; localStorage.setItem(TAB_KEY, 'more'); render(); };
    for (const b of $$('.ws-day', main)) b.onclick = () => { setDate(b.dataset.date); render(); };
    for (const b of $$('[data-week]', main)) b.onclick = () => slideWeek(+b.dataset.week > 0 ? 1 : -1);
    bindWeekSwipe($('.ws-viewport', main));
    for (const b of $$('.d-ev, .ad-chip', main)) {
      const inst = evs.find((x) => x.id === b.dataset.id);
      b.onclick = (e) => { e.stopPropagation(); if (suppressClick) return; if (inst) openEventSheet(inst); };
      // 꾹 눌러 끌면 다른 시간·날짜로 옮기기
      if (inst) pressDrag(b, (e) => {
        const r = b.getBoundingClientRect();
        const timedEv = inst.start && !isMulti(inst);
        return {
          title: inst.title, color: inst.color, el: b,
          dur: durOf(inst),
          grab: timedEv ? (e.clientY - r.top) / HOUR * 60 : 0,
          onDrop: (t) => moveEventTo(inst, t),
          onUnset: timedEv ? () => unsetTime(inst) : null,
          cancelLabel: inst.repeat ? '놓으면 이 날만 삭제' : '놓으면 삭제',
          onCancel: () => deleteEventQuick(inst),
        };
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

  /* ───────── 주 넘기기 (손가락을 따라 움직이고 미끄러지듯 넘어감) ───────── */
  let weekBusy = false;
  function slideWeek(dir) {
    const track = $('.ws-track', main);
    if (!track || weekBusy) { setDate(shiftYmd(ui.date, 7 * dir)); render(); return; }
    weekBusy = true;
    const w = track.offsetWidth || 300;
    track.style.transition = 'transform .17s ease-in, opacity .17s ease-in';
    track.style.transform = `translateX(${-dir * w * 0.9}px)`;
    track.style.opacity = '0';
    const grid = $('.d-grid', main);
    if (grid) { grid.style.transition = 'opacity .17s'; grid.style.opacity = '.35'; }
    setTimeout(() => {
      setDate(shiftYmd(ui.date, 7 * dir));
      render();
      const t2 = $('.ws-track', main);
      const g2 = $('.d-grid', main);
      if (t2) {
        t2.style.transition = 'none';
        t2.style.transform = `translateX(${dir * w * 0.6}px)`;
        t2.style.opacity = '0';
        void t2.offsetWidth;
        t2.style.transition = 'transform .28s cubic-bezier(.2,.8,.2,1), opacity .22s ease-out';
        t2.style.transform = '';
        t2.style.opacity = '';
      }
      if (g2) { g2.classList.remove('grid-in-l', 'grid-in-r'); void g2.offsetWidth; g2.classList.add(dir > 0 ? 'grid-in-l' : 'grid-in-r'); }
      setTimeout(() => { weekBusy = false; }, 280);
    }, 170);
  }
  function bindWeekSwipe(vp) {
    if (!vp) return;
    const track = $('.ws-track', vp);
    let sx = null, sy = null, dx = 0, horiz = null;
    vp.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; horiz = null; track.style.transition = 'none'; }, { passive: true });
    vp.addEventListener('touchmove', (e) => {
      if (sx === null) return;
      dx = e.touches[0].clientX - sx;
      const dy = e.touches[0].clientY - sy;
      if (horiz === null && Math.hypot(dx, dy) > 6) horiz = Math.abs(dx) > Math.abs(dy);
      if (!horiz) return;
      track.style.transform = `translateX(${dx}px)`;
      track.style.opacity = String(1 - Math.min(Math.abs(dx) / vp.offsetWidth, 0.6));
    }, { passive: true });
    vp.addEventListener('touchend', () => {
      if (sx === null) return;
      sx = null;
      if (horiz && Math.abs(dx) > 50) { slideWeek(dx < 0 ? 1 : -1); return; }
      track.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1), opacity .2s';
      track.style.transform = '';
      track.style.opacity = '';
    });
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
      const bars = evs.slice(0, 2).map((e) => `<i style="--c:${e.color || COLORS[0]}">${esc(e.title)}</i>`).join('');
      const more = (evs.length > 2 ? `<em>+${evs.length - 2}</em>` : '') + (tcount ? '<i class="t" title="할 일"></i>' : '');
      cells += `<button class="${cls}" data-date="${ds}"><b>${d.getDate()}</b><span class="bars">${bars}</span>${more ? `<span class="dots">${more}</span>` : ''}</button>`;
    }
    const heads = [0, 1, 2, 3, 4, 5, 6].map((k) => (k + ws) % 7).map((w) => `<span class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD_NAMES[w]}</span>`).join('');

    const ds = ui.date;
    const evs = eventsOn(ds);
    const tasks = state.tasks.filter((t) => t.date === ds).sort((a, b) => a.done - b.done);
    const hol = holidayOf(ds);
    const agTime = (e) => (isMulti(e) ? `<b>${shortDate(e.date).replace('월 ', '/').replace('일', '')}~${shortDate(e.endDate).replace('월 ', '/').replace('일', '')}</b><small>며칠 동안</small>`
      : e.start ? `<b>${esc(e.start)}</b><small>${esc(e.end || '')}</small>` : '<b>하루</b><small>종일</small>');
    const rows = evs.map((e) => `<button class="ag-row" data-ev="${e.id}" style="--c:${e.color || COLORS[0]}">
        <span class="ag-time">${agTime(e)}</span>
        <span class="ag-title">${esc(e.title)}${e.repeat ? ' <span class="rp">↻</span>' : ''}${e.location ? `<small>📍 ${esc(e.location)}</small>` : ''}</span>
      </button>`).join('') + tasks.map((t) => `<div class="ag-row ag-task ${t.done ? 'done' : ''}" data-task="${t.id}">
        <button class="chk" aria-label="완료">${t.done ? '✓' : ''}</button><span class="ag-title">${esc(t.title)}<small>할 일</small></span>
      </div>`).join('');
    const counts = [evs.length ? `일정 ${evs.length}` : '', tasks.length ? `할 일 ${tasks.length}` : ''].filter(Boolean).join(' · ');

    const mview = localStorage.getItem(MVIEW_KEY) === 'list' ? 'list' : 'grid';
    const navBar = `<div class="mo-bar"><div class="mo-nav"><button data-mon="-1" aria-label="이전 달">‹</button><span>${m}월</span><button data-mon="1" aria-label="다음 달">›</button></div>
      <div class="seg view-seg"><button type="button" data-mview="grid" class="${mview === 'grid' ? 'on' : ''}">달력</button><button type="button" data-mview="list" class="${mview === 'list' ? 'on' : ''}">목록</button></div></div>`;
    if (mview === 'list') { renderMonthList(y, m, navBar); return; }
    main.innerHTML = `
      <div class="mo">
        ${navBar}
        <div class="mo-week">${heads}</div>
        <div class="mo-grid">${cells}</div>
      </div>
      <section class="mo-agenda" data-for="${ds}">
        <div class="ag-head">
          <div class="ag-date"><b>${esc(formatDateKo(ds))}</b>${relKo(ds) ? `<span class="rel">${relKo(ds)}</span>` : ''}${hol ? `<span class="hol">${esc(hol)}</span>` : ''}
            <small>${counts || '비어 있음'}</small></div>
        </div>
        <div class="ag-actions">
          <button class="ag-btn" data-open-day><span aria-hidden="true">🕘</span> 시간표로 보기</button>
          <button class="ag-btn primary" data-add-day>+ 이 날에 추가</button>
        </div>
        ${rows || '<button class="ag-empty" data-add-day>이 날은 비어 있어요. 눌러서 일정을 넣어 보세요</button>'}
      </section>`;

    for (const b of $$('.mo-cell', main)) b.onclick = () => {
      if (suppressClick) return;
      if (b.dataset.date === ui.date) { ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day'); ui.scrolledFor = null; render(); return; }
      ui.date = b.dataset.date;
      if (ui.date.slice(0, 7) !== ui.month) ui.month = ui.date.slice(0, 7);
      ui.scrolledFor = null;
      render();
      // 고른 날 목록이 화면 아래에 가려 있으면 보이게 내려 줌
      const ag = $('.mo-agenda', main);
      if (ag) {
        ag.classList.add('ag-in');
        const mr = main.getBoundingClientRect();
        if (ag.getBoundingClientRect().top > mr.bottom - 160) main.scrollTo({ top: ag.offsetTop - 120, behavior: 'smooth' });
      }
    };
    bindMonthBar();
    $('[data-open-day]', main).onclick = () => { ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day'); ui.scrolledFor = null; render(); };
    for (const b of $$('[data-add-day]', main)) b.onclick = () => openAdd(ds);
    for (const r of $$('[data-ev]', main)) {
      const inst = evs.find((x) => x.id === r.dataset.ev);
      r.onclick = () => { if (suppressClick) return; if (inst) openEventSheet(inst); };
      // 꾹 눌러 달력의 다른 날짜로 옮기기
      if (inst) pressDrag(r, () => ({
        title: inst.title, color: inst.color, el: r, dur: 60, grab: 0,
        onDrop: (t) => moveEventTo(inst, t),
        cancelLabel: inst.repeat ? '놓으면 이 날만 삭제' : '놓으면 삭제',
        onCancel: () => deleteEventQuick(inst),
      }));
    }
    for (const r of $$('[data-task]', main)) {
      $('.chk', r).onclick = () => { const t = findTask(state, r.dataset.task); if (t) toggleTask(t.id, !t.done); };
      $('.ag-title', r).onclick = () => { const t = findTask(state, r.dataset.task); if (t) openTaskSheet(t); };
    }
  }
  function bindMonthBar() {
    for (const b of $$('[data-mon]', main)) b.onclick = () => shiftMonth(+b.dataset.mon);
    for (const b of $$('[data-mview]', main)) b.onclick = () => { localStorage.setItem(MVIEW_KEY, b.dataset.mview); main.scrollTop = 0; render(); };
  }
  // 달력 탭 "목록" 보기: 이 달에 뭔가 있는 날만 날짜별로
  function renderMonthList(y, m, navBar) {
    const last = new Date(y, m, 0).getDate();
    const today = todayStr();
    let html = '';
    for (let d = 1; d <= last; d++) {
      const ds = `${y}-${pad(m)}-${pad(d)}`;
      const evs = eventsOn(ds);
      const tasks = state.tasks.filter((t) => t.date === ds && !t.done);
      if (!evs.length && !tasks.length) continue;
      const rel = relKo(ds);
      html += `<div class="ml-day ${ds === today ? 'today' : ''} ${ds < today ? 'past' : ''}"><button class="ml-date" data-day="${ds}">${esc(formatDateKo(ds))}${rel ? ` <span class="rel">${rel}</span>` : ''}<span class="go">시간표 ›</span></button>
        ${evs.map((e) => `<button class="ml-row" data-ev="${e.id}" data-ds="${ds}" style="--c:${e.color || COLORS[0]}"><span class="t">${isMulti(e) ? '며칠 동안' : e.start ? esc(e.start) : '하루 종일'}</span><b>${esc(e.title)}</b>${e.location ? `<small>📍 ${esc(e.location)}</small>` : ''}</button>`).join('')}
        ${tasks.map((t) => `<button class="ml-row task" data-tk="${t.id}"><span class="t">할 일</span><b>${esc(t.title)}</b></button>`).join('')}</div>`;
    }
    main.innerHTML = `<div class="mo">${navBar}</div><section class="ml">${html || '<p class="ag-empty">이 달은 비어 있어요</p>'}</section>`;
    bindMonthBar();
    for (const b of $$('[data-day]', main)) b.onclick = () => { setDate(b.dataset.day); ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day'); ui.scrolledFor = null; render(); };
    for (const b of $$('.ml-row[data-ev]', main)) b.onclick = () => { const inst = eventsOn(b.dataset.ds).find((x) => x.id === b.dataset.ev); if (inst) openEventSheet(inst); };
    for (const b of $$('.ml-row[data-tk]', main)) b.onclick = () => { const t = findTask(state, b.dataset.tk); if (t) openTaskSheet(t); };
    const t0 = $('.ml-day.today', main) || $$('.ml-day:not(.past)', main)[0];
    if (t0 && !ui.listScrolled) { ui.listScrolled = true; main.scrollTop = t0.offsetTop - 70; }
  }
  /* ───────── 날짜 고르기 (위쪽 날짜를 누르면) ───────── */
  // onPick 없으면 하루 화면을 그 날짜로. opts.none: "날짜 없음" 버튼, opts.title: 위 안내
  function openDatePicker(onPick, cur, opts = {}) {
    const sel = cur === undefined ? ui.date : cur;
    let view = (sel || todayStr()).slice(0, 7);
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
          const cls = ['dp-d', d.getMonth() !== mo - 1 ? 'other' : '', ds === today ? 'today' : '', ds === sel ? 'on' : '',
            d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : '', has ? 'has' : ''].join(' ');
          cells += `<button class="${cls}" data-date="${ds}" aria-label="${formatDateKo(ds)}">${d.getDate()}</button>`;
        }
        const heads = [0, 1, 2, 3, 4, 5, 6].map((k) => (k + ws) % 7).map((w) => `<span class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD_NAMES[w]}</span>`).join('');
        box.innerHTML = `${opts.title ? `<p class="dp-title">${esc(opts.title)}</p>` : ''}
          <div class="dp-head">
            <button class="dp-nav" data-m="-1" aria-label="이전 달">‹</button>
            <h2>${y}년 ${mo}월</h2>
            <button class="dp-nav" data-m="1" aria-label="다음 달">›</button>
          </div>
          <div class="dp-wd">${heads}</div>
          <div class="dp-grid">${cells}</div>
          <div class="sheet-actions"><button class="btn ghost" data-pick="${todayStr()}">${onPick ? '오늘' : '오늘로'}</button>${opts.none ? '<button class="btn ghost" data-pick="">날짜 없음</button>' : ''}<span class="sp"></span><button class="btn ghost" data-close>닫기</button></div>`;
        for (const b of $$('.dp-nav', box)) b.onclick = () => { view = ymd(new Date(y, mo - 1 + +b.dataset.m, 1)).slice(0, 7); draw(); };
        for (const b of $$('[data-date], [data-pick]', box)) b.onclick = () => {
          closeSheet();
          const picked = b.dataset.date || b.dataset.pick || null;
          if (onPick) onPick(picked);
          else { setDate(picked); render(); }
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
      const dateCls = !t.date ? 'none' : t.date < today && !t.done ? 'late' : t.date === today ? 'now' : '';
      return `<div class="tk ${t.done ? 'done' : ''}" data-id="${t.id}">
        <button class="chk" aria-label="${t.done ? '완료 취소' : '완료'}">${t.done ? '✓' : ''}</button>
        <div class="tk-body">
          <button class="tk-date ${dateCls}" data-date-of="${t.id}" aria-label="날짜 바꾸기">📅 ${t.date ? esc(whenText(t.date)) : '날짜 정하기'}</button>
          <div class="tk-title">${esc(t.title)}</div>
          <div class="tk-meta">${t.repeat ? `<span>↻ ${esc(K.repeatLabel(t.repeat, t.date || today))}</span>` : ''}${subs.length ? `<span>☰ ${sd}/${subs.length}</span>` : ''}${t.memo ? '<span>메모</span>' : ''}</div>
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
      $('.tk-body', r).onclick = (e) => {
        const t = findTask(state, r.dataset.id);
        if (!t) return;
        // 날짜를 누르면 날짜만 바로 바꾸기
        if (e.target.closest('.tk-date')) {
          openDatePicker((d) => {
            if (d === t.date) return;
            mutate(d ? `"${t.title}" → ${whenText(d)}` : `"${t.title}" 날짜를 뺐습니다`, (s) => {
              const x = findTask(s, t.id);
              if (x) { x.date = d; if (!d) x.repeat = null; }
            });
          }, t.date || null, { none: true, title: `"${t.title}" 날짜` });
          return;
        }
        openTaskSheet(t);
      };
    }
  }

  /* ───────── 더보기 화면 ───────── */
  // 많이 쓰는 AI: [키, 이름, 색, 여는 주소, 주소에 질문을 담을 수 있는지]
  const AI_APPS = [
    ['chatgpt', 'ChatGPT', '#10a37f', 'https://chatgpt.com/?q=', true],
    ['gemini', 'Gemini', '#4285f4', 'https://gemini.google.com/app', false],
    ['claude', 'Claude', '#d97757', 'https://claude.ai/new?q=', true],
    ['perplexity', 'Perplexity', '#20808d', 'https://www.perplexity.ai/search?q=', true],
  ];
  const AI_MODELS = [
    ['claude-opus-5-5', 'Claude Opus 5.5 (가장 똑똑함)'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5 (빠르고 저렴)'],
    ['claude-haiku-5-5', 'Claude Haiku 5.5 (가장 빠르고 저렴)'],
  ];
  const loadMai = () => { try { return Object.assign({ app: '' }, JSON.parse(localStorage.getItem(MAI_KEY) || '{}')); } catch (e) { return { app: '' }; } };
  const saveMai = (m) => localStorage.setItem(MAI_KEY, JSON.stringify(m));
  const aiCfg = () => { try { return Object.assign({ key: '', model: AI_MODELS[0][0] }, JSON.parse(localStorage.getItem(AI_KEY) || '{}')); } catch (e) { return { key: '', model: AI_MODELS[0][0] }; } };
  const currentAi = () => {
    const app = loadMai().app;
    if (app === 'direct' && aiCfg().key) return 'direct';
    return AI_APPS.some((a) => a[0] === app) ? app : 'chatgpt';
  };
  const aiName = (k = currentAi()) => (k === 'direct' ? 'Claude (바로 연결)' : (AI_APPS.find((a) => a[0] === k) || AI_APPS[0])[1]);
  const aiTiles = (cur) => AI_APPS.map(([k, n, c]) => `<button type="button" class="ai-tile ${cur === k ? 'on' : ''}" data-ai="${k}" style="--c:${c}"><i>${n[0]}</i><span>${n}</span></button>`).join('')
    + (aiCfg().key ? `<button type="button" class="ai-tile ${cur === 'direct' ? 'on' : ''}" data-ai="direct" style="--c:#d97757"><i>⚡</i><span>Claude 바로</span></button>` : '');

  function renderMore() {
    const st = state.settings;
    const cfg = syncCfg;
    const ai = aiCfg();
    const cur = loadMai().app ? currentAi() : '';
    const bg = localStorage.getItem(BG_KEY);
    main.innerHTML = `
      <section class="mo-card">
        <h3>✨ AI 도우미</h3>
        <p class="muted">자주 쓰는 AI를 골라 두세요. <b>+ 버튼 → AI에게 부탁하기</b>로 "다음 주 운동 3번 넣어줘" 같은 부탁을 하면, 고른 AI가 열리고 받은 답을 붙여넣으면 바로 일정으로 들어가요. 가입·키 없이 쓸 수 있어요.</p>
        <div class="ai-tiles">${aiTiles(cur)}</div>
        <details class="adv" ${ai.key ? 'open' : ''}><summary>Claude API 키로 바로 연결 (고급)</summary>
          <p class="muted">키를 넣으면 앱을 오가지 않고 이 화면에서 바로 답을 받아요. PC 화면의 AI 연결과 같은 키를 씁니다. 사용한 만큼 요금이 나와요.</p>
          <label>API 키 <input name="aikey" type="password" placeholder="sk-ant-…" value="${esc(ai.key)}" autocapitalize="off" autocomplete="off"></label>
          <label>모델 <select name="aimodel">${AI_MODELS.map(([id, l]) => `<option value="${id}" ${id === ai.model ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="btns"><button class="btn primary" data-act="ai-save">저장</button>${ai.key ? '<button class="btn ghost" data-act="ai-off">키 지우기</button>' : ''}</div>
        </details>
      </section>
      <section class="mo-card look">
        <h3>🎨 꾸미기 (나만의 앱)</h3>
        <div class="look-presets">${LOOKS.map(([k, n, c, b]) => `<button type="button" class="lp ${look.preset === k && !look.accent ? 'on' : ''}" data-look="${k}" style="--c:${c};--b:${b || '#f4f5f7'}"><i></i><span>${n}</span></button>`).join('')}
          <label class="lp lp-any ${look.accent ? 'on' : ''}" style="--c:${look.accent || '#4c6ef5'};--b:#f4f5f7"><i></i><span>직접</span><input type="color" name="accent" value="${look.accent || '#4c6ef5'}"></label></div>
        <div class="drop-file" data-drop role="button" tabindex="0">
          ${bg ? `<img src="${bg}" alt="">` : '<span class="df-ic" aria-hidden="true">🖼️</span>'}
          <b>${bg ? '배경 사진 바꾸기' : '배경 사진 넣기'}</b>
          <small>사진이나 테마 파일(.json)을 여기로 끌어다 놓거나, 눌러서 고르세요</small>
          <input type="file" accept="image/*,.json,application/json" hidden>
        </div>
        ${bg ? `<label>배경 어둡게 <input type="range" name="dim" min="0" max="80" value="${look.dim}"></label>
          <label>배경 흐리게 <input type="range" name="blur" min="0" max="16" value="${look.blur}"></label>` : ''}
        <div class="f-row">
          <label>밝기
            <select name="theme">
              <option value="system" ${st.theme === 'system' ? 'selected' : ''}>휴대폰 따르기</option>
              <option value="light" ${st.theme === 'light' ? 'selected' : ''}>밝게</option>
              <option value="dark" ${st.theme === 'dark' ? 'selected' : ''}>어둡게</option>
            </select></label>
          <label>앱 이름 <input name="appname" placeholder="나의 일정" value="${esc(look.name)}" maxlength="20"></label>
        </div>
        <div class="btns small">
          <button class="btn" data-act="look-export">테마 파일로 저장</button>
          ${bg ? '<button class="btn ghost" data-act="bg-off">배경 빼기</button>' : ''}
          <button class="btn ghost" data-act="look-reset">처음 모양으로</button>
        </div>
      </section>
      <section class="mo-card">
        <h3>⚙️ 설정</h3>
        <label>숫자만 쓴 1~6시 ("3시 기상")
          <select name="smallHour">
            <option value="am" ${st.smallHour === 'am' ? 'selected' : ''}>오전 (3시 → 03:00)</option>
            <option value="pm" ${st.smallHour === 'pm' ? 'selected' : ''}>오후 (3시 → 15:00)</option>
          </select></label>
        <label class="row"><input type="checkbox" name="nowLine" ${st.nowLine ? 'checked' : ''}> 하루 화면에 현재 시각 선 표시</label>
        <div class="btns">
          <button class="btn" data-act="restore">🗑 지운 것 되살리기 (30분)</button>
          <button class="btn" data-act="pc">PC 화면으로</button>
        </div>
      <details class="adv sync-card">
        <summary>PC와 같은 일정 보기 (동기화 · 고급)${cfg.token ? ` <span class="pill">${esc(syncStatus.text || '연결됨')}</span>` : ''}</summary>
        <p class="muted">${cfg.token ? '연결되어 있어요.' : 'GitHub를 쓰는 경우에만 필요해요. 비공개 저장소와 토큰을 넣으면 PC 화면과 같은 일정이 보여요.'}</p>
        <label>저장소 <input name="repo" placeholder="아이디/저장소이름" value="${esc(cfg.repo || '')}" autocapitalize="off"></label>
        <label>토큰 <input name="token" type="password" placeholder="github_pat_…" value="${esc(cfg.token || '')}" autocapitalize="off"></label>
        <div class="btns">
          <button class="btn primary" data-act="sync-save">${cfg.token ? '저장하고 동기화' : '연결'}</button>
          ${cfg.token ? '<button class="btn" data-act="sync-now">지금 동기화</button><button class="btn ghost" data-act="sync-off">끊기</button>' : ''}
        </div>
      </details>
      </section>
      <p class="muted foot">홈 화면에 추가하면 앱처럼 열려요 (아이폰: 공유 → 홈 화면에 추가)</p>`;
    const f = (n) => $(`[name="${n}"]`, main);
    // AI
    for (const b of $$('[data-ai]', main)) b.onclick = () => { saveMai({ app: b.dataset.ai }); toast(`${aiName(b.dataset.ai)}을(를) 쓸게요`); render(); };
    $('[data-act="ai-save"]', main).onclick = () => {
      const key = f('aikey').value.trim();
      if (!/^sk-/.test(key)) { toast('Anthropic API 키(sk-ant-…)를 넣어 주세요'); return; }
      const c = aiCfg();
      c.key = key; c.model = f('aimodel').value;
      localStorage.setItem(AI_KEY, JSON.stringify(c));
      saveMai({ app: 'direct' });
      toast('Claude를 바로 연결했어요');
      render();
    };
    const aiOff = $('[data-act="ai-off"]', main);
    if (aiOff) aiOff.onclick = () => { const c = aiCfg(); c.key = ''; localStorage.setItem(AI_KEY, JSON.stringify(c)); if (loadMai().app === 'direct') saveMai({ app: 'claude' }); render(); };
    // 꾸미기
    for (const b of $$('[data-look]', main)) b.onclick = () => { look.preset = b.dataset.look; look.accent = ''; saveLook(); render(); };
    // 테마 줄 끝 "직접": 아무 색이나 강조 색으로
    const acc = f('accent');
    acc.oninput = () => { look.accent = acc.value; acc.parentNode.style.setProperty('--c', acc.value); for (const p of $$('.lp', main)) p.classList.toggle('on', p === acc.parentNode); saveLook(); };
    const drop = $('[data-drop]', main);
    const fileIn = $('input[type="file"]', drop);
    drop.onclick = (e) => { if (e.target !== fileIn) fileIn.click(); };
    drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } };
    fileIn.onchange = () => { handleLookFile(fileIn.files[0]); fileIn.value = ''; };
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); handleLookFile(e.dataTransfer.files[0]); };
    for (const n of ['dim', 'blur']) if (f(n)) f(n).oninput = () => { look[n] = +f(n).value; localStorage.setItem(LOOK_KEY, JSON.stringify(look)); applyTheme(); };
    f('appname').onchange = () => { look.name = f('appname').value.trim(); saveLook(); toast(look.name ? `앱 이름: ${look.name}` : '앱 이름을 기본으로'); };
    $('[data-act="look-export"]', main).onclick = exportLook;
    const bgOff = $('[data-act="bg-off"]', main);
    if (bgOff) bgOff.onclick = () => { localStorage.removeItem(BG_KEY); applyTheme(); render(); toast('배경 사진을 뺐습니다'); };
    $('[data-act="look-reset"]', main).onclick = () => { look = { preset: 'basic', accent: '', name: '', dim: 35, blur: 0 }; localStorage.removeItem(BG_KEY); saveLook(); render(); toast('처음 모양으로 돌렸습니다'); };
    f('theme').onchange = (e) => mutate(null, (s) => { s.settings.theme = e.target.value; });
    // 입력
    f('smallHour').onchange = (e) => mutate(null, (s) => { s.settings.smallHour = e.target.value; });
    f('nowLine').onchange = (e) => mutate(null, (s) => { s.settings.nowLine = e.target.checked; });
    // 기타
    $('[data-act="restore"]', main).onclick = openRecentDeleted;
    $('[data-act="pc"]', main).onclick = () => { localStorage.setItem('schedule.view', 'pc'); location.href = 'index.html'; };
    // 동기화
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

  // 사진 → 배경, .json → 테마
  function handleLookFile(file) {
    if (!file) return;
    if (/^image\//.test(file.type)) {
      shrinkImage(file).then((url) => {
        try { localStorage.setItem(BG_KEY, url); } catch (e) { toast('사진이 너무 커서 저장하지 못했습니다'); return; }
        applyTheme();
        if (ui.tab === 'more') render();
        toast('배경 사진을 바꿨습니다');
      }).catch(() => toast('사진을 읽지 못했습니다'));
      return;
    }
    if (/\.json$/i.test(file.name) || file.type === 'application/json') {
      file.text().then((txt) => {
        const t = JSON.parse(txt);
        if (!t || t.type !== 'schedule-theme') throw new Error('not theme');
        look = Object.assign(loadLook(), {
          preset: LOOKS.some((l) => l[0] === t.preset) ? t.preset : 'basic',
          accent: /^#[0-9a-f]{6}$/i.test(t.accent || '') ? t.accent : '',
          name: typeof t.name === 'string' && t.name !== '내 테마' ? t.name.slice(0, 20) : look.name,
          dim: Number.isFinite(t.dim) ? clamp(t.dim, 0, 80) : 35,
          blur: Number.isFinite(t.blur) ? clamp(t.blur, 0, 16) : 0,
        });
        if (typeof t.bg === 'string' && t.bg.startsWith('data:image/')) { try { localStorage.setItem(BG_KEY, t.bg); } catch (e) { toast('배경 사진이 너무 커서 빼고 적용했습니다'); } }
        saveLook();
        if (ui.tab === 'more') render();
        toast('테마를 적용했습니다');
      }).catch(() => toast('이 앱의 테마 파일이 아닙니다'));
      return;
    }
    toast('사진이나 테마 파일(.json)만 넣을 수 있어요');
  }
  function shrinkImage(file, max = 1280) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
      img.src = url;
    });
  }
  function exportLook() {
    const data = { type: 'schedule-theme', version: 1, name: look.name || '내 테마', preset: look.preset, accent: look.accent, dim: look.dim, blur: look.blur, bg: localStorage.getItem(BG_KEY) || '' };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = `${(look.name || '내 테마').replace(/[\\/:*?"<>|]/g, '')}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('테마 파일을 저장했어요. 다른 기기에서 꾸미기에 끌어다 놓으면 같은 모양이 돼요');
  }
  // 더보기 화면 어디에 놓아도 사진·테마 파일을 받음
  document.addEventListener('dragover', (e) => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    if (ui.tab === 'more') handleLookFile(e.dataTransfer.files[0]);
    else toast('사진·테마 파일은 더보기 → 꾸미기에 놓아 주세요');
  });

  /* ───────── 최근 삭제한 것 (30분) ───────── */
  // 30분 안에 지운 것이 있으면 위쪽에 🗑 N 버튼 (누르면 골라서 되살리기)
  const recentTrash = () => state.trash.filter((t) => t.item && (t.at || 0) >= Date.now() - 30 * 60 * 1000);
  function updateTrashBtn() {
    const b = $('#m-trash');
    if (!b) return;
    const n = recentTrash().length;
    b.hidden = !n || ui.tab === 'more';
    b.textContent = `🗑 ${n}`;
    b.setAttribute('aria-label', `최근 30분 안에 지운 것 ${n}개 되살리기`);
  }
  setInterval(updateTrashBtn, 60 * 1000);
  function openRecentDeleted() {
    const since = Date.now() - 30 * 60 * 1000;
    const list = state.trash.filter((t) => t.item && (t.at || 0) >= since);
    const ago = (at) => { const mi = Math.max(0, Math.round((Date.now() - at) / 60000)); return mi < 1 ? '방금' : `${mi}분 전`; };
    const desc = (t) => (t.kind === 'event'
      ? `일정 · ${shortDate(t.item.date)} ${t.item.start || '하루 종일'}`
      : `할 일${t.item.date ? ` · ${shortDate(t.item.date)}` : ''}`);
    openSheet(`<h2>최근 삭제한 것</h2>
      <p class="muted">30분 안에 지운 것을 골라서 되살릴 수 있어요.${state.trash.length > list.length ? ' 더 오래된 것은 PC 화면의 휴지통에 있어요.' : ''}</p>
      ${list.length ? `<div class="rd-list">${list.map((t, i) => `<label class="rd"><input type="checkbox" data-i="${i}"><span class="rd-body"><b>${esc(t.item.title)}</b><small>${esc(desc(t))} · ${ago(t.at)} 지움</small></span></label>`).join('')}</div>`
        : '<p class="ag-empty">30분 안에 지운 것이 없어요.</p>'}
      <div class="sheet-actions">
        <button class="btn ghost" data-act="last">마지막 작업 되돌리기</button><span class="sp"></span>
        ${list.length ? '<button class="btn primary" data-act="rs" disabled>되살리기</button>' : '<button class="btn ghost" data-close>닫기</button>'}
      </div>`, (m) => {
      const btn = $('[data-act="rs"]', m);
      const picked = () => $$('input[data-i]:checked', m).map((x) => list[+x.dataset.i]);
      for (const c of $$('input[data-i]', m)) c.onchange = () => { const n = picked().length; btn.disabled = !n; btn.textContent = n ? `${n}개 되살리기` : '되살리기'; };
      if (btn) btn.onclick = () => {
        const items = picked();
        if (!items.length) return;
        closeSheet();
        mutate(`${items.length === 1 ? `"${items[0].item.title}"을(를)` : `${items.length}개를`} 되살렸습니다`, (s) => {
          for (const t of items) {
            s.trash = s.trash.filter((x) => !(x.item && x.item.id === t.item.id && x.at === t.at));
            const key = t.kind === 'event' ? 'events' : 'tasks';
            if (!s[key].some((y) => y.id === t.item.id)) s[key].push(t.item);
          }
        });
      };
      $('[data-act="last"]', m).onclick = () => { closeSheet(); undo(); };
    });
  }

  /* ───────── + 버튼: 바로 새 일정 창 (맨 위 칩으로 일정 / 할 일 / AI 바꾸기) ───────── */
  function openAdd(date = ui.date) {
    if (ui.tab === 'tasks') openTaskSheet({ date: null }, true);
    else openEventSheet({ date, start: null }, true);
  }
  const kindSeg = (kind) => `<div class="seg kind-seg">${[['event', '🗓️ 일정'], ['task', '☑️ 할 일'], ['ai', '✨ AI에게']]
    .map(([k, l]) => `<button type="button" data-kind="${k}" class="${k === kind ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  // 제목 없이 저장하려 하면: 저장하지 않고 제목 칸을 알려 줌
  function needTitle(input) {
    let p = input.parentNode.querySelector('.need-title');
    if (!p) { p = document.createElement('p'); p.className = 'need-title'; p.textContent = '제목을 써 주세요'; input.after(p); }
    input.addEventListener('input', () => { if (input.value.trim() && p.isConnected) p.remove(); input.classList.remove('shake'); }, { once: true });
    input.classList.remove('shake');
    void input.offsetWidth;
    input.classList.add('shake');
    input.focus();
  }
  // 쓰던 제목(부탁)은 바꾼 창으로 그대로 옮김
  function bindKind(m, getDate, getText) {
    for (const b of $$('[data-kind]', m)) b.onclick = () => {
      if (b.classList.contains('on')) return;
      const text = (getText() || '').trim();
      const date = getDate() || ui.date;
      if (b.dataset.kind === 'event') openEventSheet({ date, start: null, title: text }, true);
      else if (b.dataset.kind === 'task') openTaskSheet({ date: ui.tab === 'tasks' ? null : date, title: text }, true);
      else openAiSheet(date, text);
    };
  }

  /* ───────── AI에게 부탁하기 ───────── */
  const AI_EXAMPLES = ['다음 주 평일 저녁에 운동 3번 넣어줘', '이번 주말 1박 2일 여행 일정 짜줘', '내일 할 일을 시간대별로 나눠줘', '시험 공부 계획 2주치 세워줘'];
  const loadPending = () => {
    try { const p = JSON.parse(localStorage.getItem(AI_PENDING) || 'null'); return p && Date.now() - p.at < 3 * 3600 * 1000 ? p : null; } catch (e) { return null; }
  };
  function buildAiPrompt(ask, date) {
    const today = todayStr();
    const wd = (ds) => WD_NAMES[parseYmd(ds).getDay()];
    const lines = [];
    for (let i = -1; i < 15 && lines.length < 40; i++) {
      const ds = shiftYmd(today, i);
      for (const e of eventsOn(ds)) lines.push(`- ${ds} (${wd(ds)}) ${e.start && !isMulti(e) ? `${e.start}-${e.end || ''}` : '하루종일'} ${e.title}${e.location ? ` @${e.location}` : ''}`);
    }
    const tasks = state.tasks.filter((t) => !t.done).slice(0, 15).map((t) => `- ${t.date || '날짜없음'} ${t.title}`);
    return `나는 일정 관리 앱을 쓰고 있어. 아래 내 일정을 참고해서 부탁을 들어줘.
오늘: ${today} (${wd(today)})${date && date !== today ? `\n지금 보고 있는 날: ${date} (${wd(date)})` : ''}

[내 일정 (어제부터 2주)]
${lines.slice(0, 40).join('\n') || '- 없음'}

[할 일]
${tasks.join('\n') || '- 없음'}

[부탁]
${ask}

[답하는 방법 - 꼭 지켜 줘]
넣을 일정과 할 일을 아래 형식으로 한 줄에 하나씩 써 줘. 이미 있는 일정과 시간이 겹치지 않게 해 줘.
일정: YYYY-MM-DD HH:MM-HH:MM 제목 @장소
일정: YYYY-MM-DD 하루종일 제목
할일: YYYY-MM-DD 제목
(장소가 없으면 @장소는 빼고, 날짜가 없는 할 일은 "할일: 날짜없음 제목")
형식에 맞춘 줄들을 먼저 쓰고, 이유나 설명은 그 아래에 짧게 써 줘.`;
  }
  // AI 답에서 "일정: 2026-12-20 19:00-20:00 헬스 @동네 헬스장" 같은 줄만 골라냄
  function parseAiAnswer(text) {
    const out = [];
    const pd = (d) => { const m = d.match(/(\d{4})-(\d{1,2})-(\d{1,2})/); if (!m) return null; const s = `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`; return ymd(parseYmd(s)) === s ? s : null; };
    const pt = (t) => { if (!t) return null; const [h, mi] = t.split(':').map(Number); return h >= 0 && h < 24 && mi >= 0 && mi < 60 ? toHM(h * 60 + mi) : null; };
    for (const raw of String(text || '').split(/\r?\n/)) {
      const l = raw.replace(/[*`_#>]/g, '').replace(/^\s*(?:[-•·▪]|\d+[.)])\s*/, '').trim();
      const m = l.match(/^(일정|할\s*일)\s*[:：]\s*(\d{4}-\d{1,2}-\d{1,2}|날짜\s*없음)(?:\s*~\s*(\d{4}-\d{1,2}-\d{1,2}))?\s*(?:(\d{1,2}:\d{2})\s*[-~–—]\s*(\d{1,2}:\d{2})|(\d{1,2}:\d{2})|하루\s*종일|종일)?\s*(.*)$/);
      if (!m) continue;
      const kind = m[1].startsWith('일정') ? 'event' : 'task';
      const date = /없음/.test(m[2]) ? null : pd(m[2]);
      if (kind === 'event' && !date) continue;
      const endDate = m[3] ? pd(m[3]) : null;
      let start = pt(m[4] || m[6]);
      let end = pt(m[5]);
      if (start && (!end || toMin(end) <= toMin(start))) end = toHM(Math.min(toMin(start) + 60, 23 * 60 + 59));
      let title = (m[7] || '').trim();
      let location = '';
      const at = title.match(/\s*@\s*([^@]+)$/);
      if (at) { location = at[1].trim(); title = title.slice(0, at.index).trim(); }
      title = title.replace(/^[-–—:\s]+/, '').trim();
      if (!title) continue;
      out.push({ kind, date, endDate: endDate && date && endDate > date ? endDate : null, start: kind === 'event' ? start : null, end: kind === 'event' ? end : null, title, location });
    }
    return out;
  }
  async function askClaude(prompt) {
    const c = aiCfg();
    const mod = await import(window.__AI_SDK_URL || 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.22.0/+esm');
    const Anthropic = mod.default || mod.Anthropic;
    const client = new Anthropic({ apiKey: c.key, dangerouslyAllowBrowser: true });
    const p = {
      model: c.model,
      max_tokens: 8000,
      output_config: { effort: 'low' },
      system: '당신은 사용자의 일정 관리 앱 안에 있는 도우미입니다. 한국어로 답하고, 사용자가 정한 답 형식을 정확히 지키세요.',
      messages: [{ role: 'user', content: prompt }],
    };
    // 안전 분류기가 거절하면 서버가 다른 모델로 다시 시도 (Haiku에는 없음)
    if (c.model !== 'claude-haiku-5-5') { p.betas = ['server-side-fallback-2026-07-01']; p.fallbacks = 'default'; }
    let msg;
    try { msg = await client.beta.messages.create(p); } catch (err) {
      if (err && err.status === 401) throw new Error('API 키가 올바르지 않습니다. 더보기 → AI 도우미에서 확인해 주세요');
      if (err && err.status === 429) throw new Error('요청이 많습니다. 잠시 후 다시 해 주세요');
      throw new Error(err && err.message ? err.message : '연결할 수 없습니다');
    }
    if (msg.stop_reason === 'refusal') throw new Error('AI가 이 부탁에는 답하지 않았습니다');
    return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  }
  function openAiSheet(date = ui.date, ask0 = '') {
    const pending = loadPending();
    let app = currentAi();
    // AI 앱에 다녀온 경우: 답 넣기가 맨 위, 질문 부분은 접어 둠
    const back = !!(pending && app !== 'direct' && !ask0);
    const step1 = `<textarea name="ask" rows="3" placeholder="무엇을 도와드릴까요? 예: 다음 주 평일 저녁에 운동 3번 넣어줘">${esc(ask0 || (pending ? pending.ask : ''))}</textarea>
      <div class="ai-ex">${AI_EXAMPLES.map((x) => `<button type="button" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>
      <div><span class="lbl">어떤 AI에게 물어볼까요?</span><div class="ai-tiles small">${aiTiles(app)}</div></div>
      <button class="btn primary wide" data-act="ask"></button>`;
    const step2 = `<div class="ai-step2" ${back ? '' : 'hidden'}>
        ${back ? `<button type="button" class="btn primary wide big-clip" data-act="clip">📋 ${esc(aiName(pending.app))}에서 복사한 답 넣기</button>
          <p class="muted">답 전체를 복사해 왔다면 위 버튼 한 번이면 돼요. 안 되면 아래 칸을 길게 눌러 붙여넣기.</p>`
        : '<p class="muted"><b>②</b> AI가 답하면 <b>답 전체를 복사</b>해서 아래에 붙여넣으세요. 일정으로 바꿔 드려요.</p>'}
        <textarea name="answer" rows="${back ? 2 : 4}" placeholder="AI 답을 여기에 붙여넣기"></textarea>
        ${back ? '' : '<div class="btns"><button type="button" class="btn" data-act="clip">📋 복사한 답 붙여넣기</button></div>'}
      </div>`;
    openSheet(`${kindSeg('ai')}
      ${back ? `${step2}<div class="ai-result"></div><details class="adv"><summary>다시 물어보기</summary>${step1}</details>` : `${step1}${step2}<div class="ai-result"></div>`}`, (m) => {
      bindKind(m, () => date, () => f('ask').value);
      const f = (n) => $(`[name="${n}"]`, m);
      const askBtn = $('[data-act="ask"]', m);
      const label = () => { askBtn.textContent = app === 'direct' ? '⚡ 바로 물어보기' : `① ${aiName(app)} 열어서 물어보기`; };
      label();
      for (const b of $$('[data-ex]', m)) b.onclick = () => { f('ask').value = b.dataset.ex; f('ask').focus(); };
      for (const b of $$('[data-ai]', m)) b.onclick = () => {
        app = b.dataset.ai;
        saveMai({ app });
        for (const x of $$('[data-ai]', m)) x.classList.toggle('on', x === b);
        label();
      };
      const showResult = (text) => {
        const items = parseAiAnswer(text);
        const box = $('.ai-result', m);
        if (!text.trim()) { box.innerHTML = ''; return; }
        if (!items.length) { box.innerHTML = '<p class="ai-none">답에서 "일정: 날짜 시간 제목" 형식의 줄을 찾지 못했어요. AI에게 "형식대로 다시 써 줘"라고 해 보세요.</p>'; return; }
        const clash = (it) => it.kind === 'event' && it.start && eventsOn(it.date).some((e) => e.start && !isMulti(e) && toMin(e.start) < toMin(it.end) && toMin(e.end || e.start) > toMin(it.start));
        box.innerHTML = `<p class="lbl">넣을 것 ${items.length}개 (빼고 싶은 것은 체크 해제)</p>
          ${items.map((it, i) => `<label class="ai-item ${it.kind}"><input type="checkbox" data-i="${i}" checked>
            <span class="ai-when">${it.date ? esc(`${shortDate(it.date)} (${WD_NAMES[parseYmd(it.date).getDay()]})`) : '날짜 없음'}<small>${it.kind === 'task' ? '할 일' : it.endDate ? `~${esc(shortDate(it.endDate))}` : it.start ? `${it.start}–${it.end}` : '하루 종일'}</small></span>
            <span class="ai-what"><b>${esc(it.title)}</b>${it.location ? `<small>📍 ${esc(it.location)}</small>` : ''}${clash(it) ? '<em>⚠ 다른 일정과 겹쳐요</em>' : ''}</span></label>`).join('')}
          <button class="btn primary wide" data-act="add-ai">선택한 것 넣기</button>`;
        const addBtn = $('[data-act="add-ai"]', box);
        const sync = () => { const n = $$('input[data-i]:checked', box).length; addBtn.disabled = !n; addBtn.textContent = n ? `선택한 ${n}개 넣기` : '넣을 것을 골라 주세요'; };
        for (const c of $$('input[data-i]', box)) c.onchange = sync;
        sync();
        addBtn.onclick = () => {
          const chosen = $$('input[data-i]:checked', box).map((c) => items[+c.dataset.i]);
          if (!chosen.length) return;
          localStorage.removeItem(AI_PENDING);
          closeSheet();
          mutate(`AI 제안 ${chosen.length}개를 넣었습니다`, (s) => {
            for (const it of chosen) {
              if (it.kind === 'task') s.tasks.push({ id: uid(), title: it.title, done: false, date: it.date, memo: '', props: {}, repeat: null });
              else s.events.push({ id: uid(), title: it.title, date: it.date, endDate: it.endDate, start: it.start, end: it.end, location: it.location, color: COLORS[4], memo: 'AI 제안', props: {}, repeat: null, exdates: [] });
            }
          });
          const first = chosen.find((it) => it.date);
          if (first && ui.tab !== 'tasks') { setDate(first.date); render(); }
        };
      };
      f('answer').addEventListener('input', () => showResult(f('answer').value));
      $('[data-act="clip"]', m).onclick = async () => {
        try { const t = await navigator.clipboard.readText(); f('answer').value = t; showResult(t); }
        catch (e) { f('answer').focus(); toast('입력칸을 길게 눌러 "붙여넣기" 해 주세요'); }
      };
      askBtn.onclick = async () => {
        const ask = f('ask').value.trim();
        if (!ask) { toast('무엇을 부탁할지 써 주세요'); f('ask').focus(); return; }
        const prompt = buildAiPrompt(ask, date);
        if (app === 'direct') {
          askBtn.disabled = true;
          askBtn.textContent = 'AI가 생각하는 중…';
          try { const text = await askClaude(prompt); f('answer').value = text; $('.ai-step2', m).hidden = false; showResult(text); }
          catch (err) { toast(err.message); }
          finally { askBtn.disabled = false; label(); }
          return;
        }
        const a = AI_APPS.find((x) => x[0] === app) || AI_APPS[0];
        let copied = false;
        try { await navigator.clipboard.writeText(prompt); copied = true; } catch (e) { /* 복사 못 함 */ }
        const withQ = a[4] && encodeURIComponent(prompt).length < 7000;
        localStorage.setItem(AI_PENDING, JSON.stringify({ ask, date, app, at: Date.now() }));
        $('.ai-step2', m).hidden = false;
        window.open(withQ ? a[3] + encodeURIComponent(prompt) : a[3], '_blank');
        toast(withQ ? `${a[1]}에 질문을 넣어 열었어요` : copied ? `질문을 복사했어요. ${a[1]}에 붙여넣어 보내세요` : `${a[1]}을(를) 열었어요`);
      };
    });
  }
  // AI 앱에 다녀오면 붙여넣기 창을 다시 열어 줌
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || sheetOpen) return;
    const p = loadPending();
    if (p && p.app !== 'direct' && Date.now() - p.at < 3600 * 1000) openAiSheet(p.date);
  });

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
      ${isNew ? kindSeg('event') : '<h2>일정</h2>'}
      <input class="big" name="title" placeholder="${isNew ? '제목 (예: 오후 3시 치과 @강남)' : '제목'}" value="${esc(ev.title || '')}">
      ${isNew ? '<p class="t-parsed" hidden></p>' : ''}
      <div class="seg mode-seg">${MODES.map(([k, l]) => `<button type="button" data-mode="${k}">${l}</button>`).join('')}</div>
      <div class="f-row"><label><span class="date-lbl">날짜</span> <input type="date" name="date" value="${ev.date || ui.date}"></label>
        <label class="end-date" hidden>끝나는 날 <input type="date" name="endDate" value="${ev.endDate || shiftYmd(ev.date || ui.date, 1)}"></label></div>
      <label class="row multi-time" hidden><input type="checkbox" name="multiTime" ${multi && ev.start ? 'checked' : ''}> 시작·끝 시각도 정하기</label>
      <div class="f-row times" hidden><label>시작 <input type="time" name="start" value="${ev.start || '09:00'}" step="300"></label>
        <label>끝 <input type="time" name="end" value="${ev.end || '10:00'}" step="300"></label></div>
      <div class="loc-box"><label>장소 <input name="location" value="${esc(ev.location || '')}" placeholder="어디서? (예: 강남역)" autocomplete="off"></label>
        <div class="loc-sug"></div></div>
      <div class="color-box"><span class="lbl">색</span><div class="colors"></div></div>
      <details class="adv more-f" ${ev.repeat || ev.memo ? 'open' : ''}><summary>반복 · 메모${ev.repeat ? ` <span class="pill">↻ ${esc(K.repeatLabel(ev.repeat, ev.seriesDate || ev.date || ui.date))}</span>` : ''}</summary>
        <label>반복 <select name="repeat">${repeatOptions(ev.repeat, ev.seriesDate || ev.date || ui.date)}</select></label>
        <label>메모 <textarea name="memo" rows="3">${esc(ev.memo || '')}</textarea></label>
      </details>
      <div class="sheet-actions">
        ${isNew ? '' : '<button class="btn danger" data-act="del">삭제</button>'}
        <span class="sp"></span>
        <button class="btn ghost" data-close>취소</button>
        <button class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      let pick = color;
      colorRow($('.colors', m), color, (c) => { pick = c; });
      // 시간 정하기 / 하루 종일 / 며칠 동안
      let mode = multi ? 'multi' : allDay ? 'allday' : 'time';
      const refresh = () => {
        for (const b of $$('[data-mode]', m)) b.classList.toggle('on', b.dataset.mode === mode);
        $('.end-date', m).hidden = mode !== 'multi';
        $('.multi-time', m).hidden = mode !== 'multi';
        $('.times', m).hidden = !(mode === 'time' || (mode === 'multi' && f('multiTime').checked));
        $('.date-lbl', m).textContent = mode === 'multi' ? '시작하는 날' : '날짜';
        if (mode === 'multi' && f('endDate').value <= f('date').value) f('endDate').value = shiftYmd(f('date').value, 1);
      };
      const setMode = (k) => { mode = k; refresh(); };
      for (const b of $$('[data-mode]', m)) b.onclick = () => setMode(b.dataset.mode);
      f('multiTime').onchange = refresh;
      f('date').addEventListener('change', refresh);
      refresh();
      // 전에 갔던 장소 추천
      const drawPlaces = () => {
        const q = f('location').value.trim();
        const list = recentPlaces(q);
        $('.loc-sug', m).innerHTML = list.length ? `<span class="lbl">${q ? '비슷한 장소' : '전에 갔던 곳'}</span>${list.map((p) => `<button type="button" class="place" data-place="${esc(p.name)}"><b>📍 ${esc(p.name)}</b><small>${esc(placeWhen(p))}</small></button>`).join('')}` : '';
        for (const b of $$('[data-place]', m)) b.onclick = () => { f('location').value = b.dataset.place; drawPlaces(); };
      };
      f('location').addEventListener('input', drawPlaces);
      drawPlaces();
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
        if (r.endDate) { f('endDate').value = r.endDate; setMode('multi'); got.push(`~${shortDate(r.endDate)}`); }
        if (r.start) {
          if (mode === 'multi') f('multiTime').checked = true; else mode = 'time';
          f('start').value = r.start; f('end').value = r.end || toHM(Math.min(toMin(r.start) + 60, 23 * 60 + 59));
          refresh();
          got.push(`${f('start').value}–${f('end').value}`);
        }
        if (r.location) { f('location').value = r.location; drawPlaces(); got.push('@' + r.location); }
        if (r.repeat) { curRep = r.repeat; f('repeat').innerHTML = repeatOptions(r.repeat, f('date').value); $('.more-f', m).open = true; got.push('↻ ' + K.repeatLabel(r.repeat, f('date').value)); }
        const note = $('.t-parsed', m);
        if (note) { note.textContent = `문장에서 채움: ${got.join(' · ')}`; note.hidden = false; }
      };
      if (isNew) f('title').addEventListener('change', applyTitle);
      if (isNew && ev.title) applyTitle();
      if (isNew) bindKind(m, () => f('date').value, () => f('title').value);
      // 제목이 비면 저장 못 함 ("(제목 없음)" 일정이 생기지 않게)
      const saveBtn = $('[data-act="save"]', m);
      const syncSave = () => { saveBtn.classList.toggle('off', !f('title').value.trim()); };
      f('title').addEventListener('input', syncSave);
      syncSave();
      $('[data-act="save"]', m).onclick = () => {
        applyTitle();
        if (!f('title').value.trim()) { needTitle(f('title')); return; }
        const title = f('title').value.trim();
        const date = f('date').value || ui.date;
        const ad = mode === 'allday' || (mode === 'multi' && !f('multiTime').checked);
        let start = ad ? null : f('start').value || '09:00';
        let end = ad ? null : f('end').value || '10:00';
        const endDate = mode === 'multi' && f('endDate').value > date ? f('endDate').value : null;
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
          mutate(`"${ev.title}" 삭제`, (s) => { s.events = s.events.filter((x) => x.id !== ev.id); });
        }
      };
    });
  }

  function openTaskSheet(t, isNew = false) {
    const subs = JSON.parse(JSON.stringify(t.subs || []));
    const rkey = repeatKeyOf(t.repeat);
    openSheet(`
      ${isNew ? kindSeg('task') : '<h2>할 일</h2>'}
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
      if (isNew) bindKind(m, () => f('date').value, () => f('title').value);
      const saveT = $('[data-act="save"]', m);
      const syncT = () => { saveT.classList.toggle('off', !f('title').value.trim()); };
      f('title').addEventListener('input', syncT);
      syncT();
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
        if (!f('title').value.trim()) { needTitle(f('title')); return; }
        const title = f('title').value.trim();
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
    const has = (part) => (r.spans || []).some((x) => x.part === part);
    const ign = (part) => (has(part) ? `<button type="button" class="qp-x" data-ign="${part}" aria-label="이 말은 날짜·시간으로 읽지 않기">×</button>` : '');
    const chips = [`<span class="qp ${r.type}">${r.type === 'task' ? '할 일' : '일정'}</span>`];
    if (r.date) chips.push(`<span class="qpc">${esc(r.endDate ? `${shortDate(r.date)}~${shortDate(r.endDate)}` : `${shortDate(r.date)} ${relKo(r.date)}`)}${ign('date')}</span>`);
    if (r.type === 'event') chips.push(`<span class="qpc">${r.start ? `${r.start}–${r.end}` : '하루 종일'}${r.start ? ign('time') : ''}</span>`);
    if (r.location) chips.push(`<span class="qpc">@${esc(r.location)}${ign('location')}</span>`);
    if (r.repeat) chips.push(`<span class="qpc">↻ ${esc(K.repeatLabel(r.repeat, r.date || todayStr()))}${ign('repeat')}</span>`);
    chips.push(`<b>${esc(r.title || v)}</b>`);
    // "@" 뒤를 쓰는 중이면 전에 갔던 장소 추천
    const at = v.match(/@([^@]*)$/);
    if (at && r.type === 'event') {
      const list = recentPlaces(at[1]).slice(0, 4);
      if (list.length) chips.push(`<div class="qp-places">${list.map((p) => `<button type="button" class="place" data-qplace="${esc(p.name)}"><b>📍 ${esc(p.name)}</b><small>${esc(placeWhen(p))}</small></button>`).join('')}</div>`);
    }
    if (ui.tab !== 'tasks') chips.push('<div class="qp-drag"><span class="grip-dots" aria-hidden="true"></span>끌어서 원하는 시간에 놓기</div>');
    box.innerHTML = chips.join('');
    box.hidden = false;
    box.classList.toggle('draggable', ui.tab !== 'tasks');
    // 잘못 읽은 말: 따옴표로 감싸 제목에 그대로 남김 (예: "3시 기상" 챌린지)
    for (const b of $$('[data-ign]', box)) {
      b.onpointerdown = (e) => e.stopPropagation();
      b.onclick = (e) => {
        e.stopPropagation();
        let val = quickIn.value;
        for (const sp of r.spans.filter((x) => x.part === b.dataset.ign)) {
          const i = val.indexOf(sp.raw);
          if (i >= 0) val = `${val.slice(0, i)}"${sp.raw.replace(/^@\s*/, '')}"${val.slice(i + sp.raw.length)}`;
        }
        if (val === quickIn.value) { toast('그 부분을 찾지 못했어요. 직접 따옴표로 감싸 주세요'); return; }
        quickIn.value = val;
        updateQuickPreview();
        toast('그 말은 제목으로 남겨 둘게요');
      };
    }
    for (const b of $$('[data-qplace]', box)) {
      b.onpointerdown = (e) => e.stopPropagation(); // 장소 누르기는 끌기가 아님
      b.onclick = (e) => {
        e.stopPropagation();
        quickIn.value = quickIn.value.replace(/@([^@]*)$/, `@${b.dataset.qplace} `);
        updateQuickPreview();
        quickIn.focus();
      };
    }
  }

  // 전에 쓴 장소: 최근에 간 곳부터 (앞으로 갈 곳은 뒤에)
  function recentPlaces(q = '') {
    const today = todayStr();
    const map = new Map();
    for (const e of state.events) {
      const name = (e.location || '').trim();
      if (!name) continue;
      const p = map.get(name) || { name, past: '', next: '', n: 0 };
      p.n++;
      if (e.date <= today) { if (e.date > p.past) p.past = e.date; } else if (!p.next || e.date < p.next) p.next = e.date;
      map.set(name, p);
    }
    const qq = q.trim().toLowerCase();
    return [...map.values()]
      .filter((p) => !qq || (p.name.toLowerCase().includes(qq) && p.name.toLowerCase() !== qq))
      .sort((a, b) => (b.past || '').localeCompare(a.past || '') || (a.next || '9').localeCompare(b.next || '9'))
      .slice(0, 4);
  }
  function placeWhen(p) {
    const n = p.n > 1 ? ` · ${p.n}번` : '';
    if (p.past) {
      const d = dayDiff(p.past, todayStr());
      if (d === 0) return `오늘 일정 장소${n}`;
      return `${d === 1 ? '어제' : `${shortDate(p.past)}에`} 갔던 곳${n}`;
    }
    return `${relKo(p.next) || `${shortDate(p.next)}에`} 갈 곳${n}`;
  }

  // 색 고르기: 추천 색 + 직접 고른 색 + 무지개 버튼(아무 색)
  const loadCustomColors = () => { try { const a = JSON.parse(localStorage.getItem(MCOLORS_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
  function colorRow(box, cur, onPick) {
    const draw = () => {
      const list = [...PALETTE, ...loadCustomColors().filter((c) => !PALETTE.includes(c))];
      if (cur && !list.includes(cur)) list.push(cur);
      box.innerHTML = list.map((c) => `<button type="button" class="sw ${c === cur ? 'on' : ''}" data-c="${c}" style="--c:${c}" aria-label="색 ${c}"></button>`).join('')
        + `<label class="sw-any" title="원하는 색 고르기" aria-label="원하는 색 고르기"><input type="color" value="${/^#[0-9a-f]{6}$/i.test(cur || '') ? cur : '#4c6ef5'}"></label>`;
      for (const b of $$('[data-c]', box)) b.onclick = () => { cur = b.dataset.c; onPick(cur); draw(); };
      const inp = $('input[type="color"]', box);
      inp.oninput = () => { cur = inp.value; onPick(cur); for (const b of $$('.sw', box)) b.classList.remove('on'); inp.parentNode.style.setProperty('--c', cur); inp.parentNode.classList.add('on'); };
      inp.onchange = () => {
        cur = inp.value;
        const cs = [cur, ...loadCustomColors().filter((c) => c !== cur)].filter((c) => !PALETTE.includes(c)).slice(0, 6);
        localStorage.setItem(MCOLORS_KEY, JSON.stringify(cs));
        onPick(cur);
        draw();
      };
    };
    draw();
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
    if (opts.el && !localStorage.getItem(HINT_KEY)) { localStorage.setItem(HINT_KEY, '1'); const c = $('.coach'); if (c) c.remove(); }
    const head = $('.d-head');
    if (opts.onUnset && head) {
      const z = document.createElement('div');
      z.className = 'd-unset';
      z.textContent = opts.unsetLabel || '여기 놓으면 시간 빼고 위 칸으로';
      head.appendChild(z);
    }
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
    // 위쪽(입력칸·하루 종일 칸)에 놓으면 시간을 빼고 위 칸으로 (만들던 자리로 되돌리기)
    const top = drag.onUnset && el.closest('.d-unset, .d-allday');
    if (top) return { type: 'unset', el: $('.d-unset') || top };
    return null;
  }

  function moveDrag(x, y) {
    drag.x = x; drag.y = y;
    drag.ghost.style.transform = `translate(${x}px, ${y}px)`;
    const topEl = $('.d-head') || $('.mo');
    drag.ghost.classList.toggle('below', !!topEl && y < topEl.getBoundingClientRect().bottom + 70);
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
        : t.type === 'unset' ? '놓으면 시간 빼고 위 칸으로'
        : `${shortDate(t.date)}로 옮기기`;
    }
  }

  // 화면 위·아래 끝에 가까이 가면 저절로 스크롤
  function autoScroll() {
    if (!drag) return;
    if (drag.target && drag.target.type === 'unset') { requestAnimationFrame(autoScroll); return; }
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
    for (const z of $$('.d-unset')) z.remove();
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
    else if (d.target.type === 'unset') d.onUnset();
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
  // 일정 길이(분): 시간을 뺀 일정은 뺄 때의 길이를 기억해 둠
  const durOf = (e) => (e.start && !isMulti(e) ? Math.max(toMin(e.end || e.start) - toMin(e.start), SNAP) : e.dur || 60);
  function moveEventTo(inst, t) {
    const dur = durOf(inst);
    const changes = Object.assign({ date: t.date }, timesFor(t, dur, inst.start, inst.end));
    if (t.type === 'time') { changes.endDate = null; changes.dur = undefined; }
    else if (isMulti(inst)) changes.endDate = shiftYmd(inst.endDate, dayDiff(inst.date, t.date));
    if (changes.date === inst.date && changes.start === inst.start && changes.end === inst.end && changes.endDate === undefined) return;
    const label = `"${inst.title}" → ${relKo(t.date) || shortDate(t.date)}${changes.start ? ` ${changes.start}` : ''}`;
    if (inst.repeat) changeOccurrence(inst, 'one', changes, `${label} (이 날만)`);
    else mutate(label, (s) => { const x = findEvent(s, inst.id); if (x) Object.assign(x, changes); });
  }
  // 시간표의 일정을 위 칸으로: 시간만 빠지고 일정(색·장소·메모)은 그대로, 위 칸에서 다시 끌어 넣으면 길이도 그대로
  function unsetTime(inst) {
    const changes = { start: null, end: null, endDate: null, dur: durOf(inst) };
    const label = `"${inst.title}" 시간을 뺐어요 · 다시 끌어 넣으면 돼요`;
    if (inst.repeat) changeOccurrence(inst, 'one', changes, label);
    else mutate(label, (s) => { const x = findEvent(s, inst.id); if (x) Object.assign(x, changes); });
  }
  function deleteEventQuick(inst) {
    if (inst.repeat) changeOccurrence(inst, 'one', null, `"${inst.title}" 이 날만 삭제했습니다`);
    else mutate(`"${inst.title}" 삭제`, (s) => { s.events = s.events.filter((x) => x.id !== inst.id); });
  }
  // 입력칸 미리보기를 끌어서 놓기
  pressDrag($('#m-quick-preview'), () => {
    const raw = quickIn.value.trim();
    if (!raw || ui.tab === 'tasks') return null;
    const r = parseText(raw);
    const dur = r.start && r.end ? (toMin(r.end) - toMin(r.start) > 0 ? toMin(r.end) - toMin(r.start) : 60) : 60;
    quickIn.blur();
    const place = (t, noTime) => {
      const times = noTime ? { start: null, end: null } : timesFor(t, dur, r.type === 'event' ? r.start : null, r.type === 'event' ? r.end : null);
      const endDate = !noTime && t.type === 'day' && r.endDate && r.date ? shiftYmd(r.endDate, dayDiff(r.date, t.date)) : null;
      const title = r.title || raw;
      quickIn.value = '';
      updateQuickPreview();
      mutate(`${relKo(t.date) || shortDate(t.date)}${times.start ? ` ${times.start}` : ''}에 "${title}" 추가`, (s) => s.events.push({
        id: uid(), title, date: t.date, endDate, start: times.start, end: times.end, location: r.location || '', color: COLORS[0], memo: '',
        props: {}, repeat: r.repeat || null, exdates: [], dur: noTime && r.start ? dur : undefined,
      }));
      if (t.date !== ui.date) { setDate(t.date); render(); }
    };
    return {
      title: r.title || raw, color: COLORS[0], dur, grab: 0,
      cancelLabel: '놓으면 입력 취소',
      unsetLabel: '여기 놓으면 시간 없이 추가',
      onUnset: () => place({ type: 'day', date: r.date || ui.date }, true),
      onCancel: () => { quickIn.value = ''; updateQuickPreview(); toast('입력을 취소했습니다'); },
      onDrop: (t) => place(t),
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
      mutate(`${shortDate(date)}에 "${title}" 추가${r.start ? '' : ' · 꾹 눌러 끌면 시간 지정'}`, (s) => s.events.push({
        id: uid(), title, date, endDate: r.endDate || null, start: r.start, end: r.end, location: r.location || '', color: COLORS[0], memo: '',
        props: {}, repeat: r.repeat || null, exdates: [],
      }));
      if (date !== ui.date) { setDate(date); render(); }
    }
  };

  /* ───────── 알림 메시지 ───────── */
  let toastTimer;
  function toast(msg, withUndo, ms = 4000) {
    const el = $('#m-toast');
    el.innerHTML = `<span>${esc(msg)}</span>${withUndo ? '<button>되돌리기</button>' : ''}`;
    el.hidden = false;
    const b = $('button', el);
    if (b) b.onclick = () => { el.hidden = true; undo(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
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
  $('#m-fab').onclick = () => openAdd(ui.date);
  $('#m-trash').onclick = () => openRecentDeleted();
  // 하루 화면: 좌우로 밀면 전날/다음날, 달력: 이전/다음 달
  let touch = null;
  main.addEventListener('touchstart', (e) => { if (e.target.closest('.d-week, .ag-row, .drop-file, input, textarea')) { touch = null; return; } const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY, at: Date.now() }; }, { passive: true });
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
