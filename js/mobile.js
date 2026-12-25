/* 나의 일정: 휴대폰 전용 화면 (PC 화면과 같은 데이터·동기화를 씀) */
(function () {
  'use strict';

  const P = window.QuickParser;
  const K = window.Korean;
  const S = window.ScheduleSync;
  const RD = window.ScheduleRecords && S.TRASH_KEYS ? window.ScheduleRecords : null; // 기록 (PC와 같은 파일)
  const { pad, ymd, parseYmd, addDays, toHM, toMin, formatDateKo, WD_NAMES } = P.util;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  const STORE_KEY = 'schedule.v1';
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
  const MRANGE_KEY = 'schedule.mrange';
  // 설정 찾기에서 하나도 안 걸릴 때: PC에만 있는 것 / 아직 없는 것
  const MISSING_SETTINGS = [
    ['알림 미리 알람', '일정 알림은 PC 설정 › 알림에 있어요 (폰에는 아직 없어요)'],
    ['태그 분류 꼬리표 중요도 우선순위 카테고리', '내 분류(태그·중요도)는 PC 설정 › 🏷 내 분류에서 만들어요. 폰에는 아직 안 보여요'],
    ['배치 패널 화면배치', '화면 배치는 PC에만 있어요 (폰은 한 줄 화면이에요)'],
    ['ics 아웃룩 구글캘린더 가져오기', '다른 캘린더와 주고받기(.ics)는 PC 설정 › 저장·같이 쓰기에 있어요'],
    ['글자 글씨 폰트 크게 확대', '글자 크기 설정은 아직 없어요. 두 손가락으로 벌리거나 폰 설정의 글자 크기를 써 주세요'],
    ['언어 영어 English 일본어', '지금은 한국어만 있어요'],
    ['시간대 타임존 해외 시차', '폰에 맞춰 둔 시간대를 그대로 써요 (따로 바꾸는 설정은 아직 없어요)'],
    ['비밀번호 잠금 로그인 계정', '로그인·잠금은 없어요. 일정은 이 폰의 브라우저에만 저장돼요'],
  ];
  function missingSetting(q) {
    q = q.toLowerCase();
    const hit = MISSING_SETTINGS.find(([w]) => w.toLowerCase().split(' ').some((x) => x.includes(q) || q.includes(x)));
    return hit ? hit[1] : '';
  } // 오늘 화면 기간 (이 폰에서 마지막에 본 것)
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
    if (S.clean) S.clean(s); // 색·아이디 등에 숨은 코드 거르기 (백업 파일·동기화 모두 여기를 지남)
    s.version = s.version || 1;
    s.events = Array.isArray(s.events) ? s.events : [];
    s.tasks = Array.isArray(s.tasks) ? s.tasks : [];
    s.notes = Array.isArray(s.notes) ? s.notes : [];
    if (RD) RD.fill(s);
    s.trash = Array.isArray(s.trash) ? s.trash : [];
    s.tomb = s.tomb && typeof s.tomb === 'object' ? s.tomb : {};
    s.settings = Object.assign({ showHolidays: true, lunar: 'some', weekStart: 0, dayStartHour: 8, dayEnd: 22, wrapHour: 21, focusMins: 25, newDur: 60, theme: 'system', smallHour: 'am', notify: 10, notifyExtra: [], nowLine: false }, s.settings || {});
    return s;
  }
  function load() {
    try { const raw = localStorage.getItem(STORE_KEY); if (raw) return withDefaults(JSON.parse(raw)); } catch (e) { /* 손상된 데이터 무시 */ }
    return withDefaults({ metaU: 0 }); // 항목·템플릿·배치는 PC 화면을 열면 기본값으로 채워짐
  }
  let state = load();

  // 되돌리기 기록: 바뀐 부분만 (js/sync.js undoLog). 옛 sync.js가 캐시에 남아 있으면 되돌리기만 쉼
  const undoLog = S.undoLog ? S.undoLog(localStorage, state, withDefaults) : null;
  // 일정을 먼저, 되돌리기 기록은 그다음. 저장하지 못하면 false
  function persist() {
    if (undoLog) return undoLog.save(state);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); return true; } catch (e) { return false; }
  }
  function save() {
    const saved = persist();
    if (!saved) toast('저장 공간이 부족합니다');
    syncSoon();
    return saved;
  }
  // PC 화면과 같은 방식: 지운 것은 휴지통으로, 바뀐 것은 동기화용 시간 표시
  function mutate(label, fn, opts = {}) {
    const before = JSON.parse(JSON.stringify(state));
    fn(state);
    const now = Date.now();
    const removed = opts.noTrash ? [] : S.removedItems(before, state);
    if (removed.length) state.trash = (S.trimTrash || ((l) => l.slice(0, 300)))([...removed.map((r) => Object.assign(r, { at: now })), ...state.trash]);
    S.stamp(before, state, now);
    if (undoLog) undoLog.add(before, state);
    const saved = save();
    render();
    if (label && saved) toast(label, true, removed.length ? 8000 : 4000);
    return saved;
  }
  function undo() {
    const r = undoLog && undoLog.undo(state);
    if (!r) { toast('되돌릴 작업이 없습니다'); return; }
    state = withDefaults(state);
    const saved = save();
    render();
    if (saved) toast(!r.done ? '다른 기기에서 고쳐서 그대로 뒀어요' : r.skipped ? `되돌렸습니다. 다른 기기에서 고친 ${r.skipped}개는 그대로 뒀어요` : '되돌렸습니다');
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
    tab: ['day', 'month', 'tasks', 'rec', 'more'].includes(localStorage.getItem(TAB_KEY)) ? localStorage.getItem(TAB_KEY) : 'day',
    date: todayStr(),
    month: todayStr().slice(0, 7),
    taskFilter: 'open',
    scrolledFor: null,
    fill: null, // 빈 시간에 넣기 제안 (넣기 전엔 저장 안 함)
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
    ['basic', '기본', '#2563eb', ''],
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

  /* ───────── 기간 (오늘 화면에 한 번에 펼칠 날들. PC와 같은 목록, 폰은 5일까지 · 작은 폰은 4일까지) ───────── */
  // 360px보다 좁은 폰에서 5일은 칸이 너무 좁아 제목이 한 글자씩 꺾임 → 4일까지
  const SMALL_PHONE = () => (window.innerWidth || 390) < 360;
  const PHONE_MAX_OF = () => (SMALL_PHONE() ? 4 : 5);
  const BUILTIN_RANGES = [{ id: 'd1', name: '하루', days: 1 }, { id: 'd3', name: '3일', days: 3 }, { id: 'd7', name: '주', days: 7 }];
  const allRanges = () => [...BUILTIN_RANGES, ...(state.settings.ranges || [])];
  const rangeById = (id) => allRanges().find((r) => r.id === id) || null;
  const phoneRanges = () => allRanges().filter((r) => r.days <= PHONE_MAX_OF());
  const rangeDesc = (r) => `${r.noWeekend ? '평일만 ' : ''}${r.days}일${r.days > PHONE_MAX_OF() ? (r.days === 5 ? ' · 이 폰은 화면이 좁아 4일까지만 보여요' : ' · 폰에서는 안 보여요 (PC용)') : ''}`;
  function rangeButtons() {
    const vis = state.settings.rangeButtons;
    const list = phoneRanges().filter((r) => !Array.isArray(vis) || vis.includes(r.id));
    return list.length ? list : [BUILTIN_RANGES[0]];
  }
  // 처음 켤 때: 설정의 "처음 기간" → 없으면 이 폰에서 마지막에 보던 기간
  function startRangeId() {
    const st = rangeById(state.settings.startRange);
    if (st && st.days <= PHONE_MAX_OF()) return st.id;
    const last = rangeById(localStorage.getItem(MRANGE_KEY));
    return last && last.days <= PHONE_MAX_OF() ? last.id : 'd1';
  }
  ui.range = startRangeId();
  function curRange() { const r = rangeById(ui.range); return r && r.days <= PHONE_MAX_OF() ? r : BUILTIN_RANGES[0]; }
  function setRange(id) { ui.range = id; localStorage.setItem(MRANGE_KEY, id); ui.scrolledFor = null; render(); }
  function rangeDates() {
    const r = curRange();
    const n = r.days || 1;
    const sel = parseYmd(ui.date);
    if (r.noWeekend) {
      let d = n >= 5 ? addDays(sel, -((sel.getDay() + 6) % 7)) : sel;
      const out = [];
      while (out.length < n) { if (d.getDay() % 6) out.push(ymd(d)); d = addDays(d, 1); }
      return out;
    }
    return Array.from({ length: n }, (_, i) => ymd(addDays(sel, i)));
  }
  // "오늘" 탭을 한 번 더 누르면 처음 화면: 창 닫고 오늘 · 처음 기간 · 지금 시각, 최신 일정 받아오기
  function goHome() {
    closeSheet();
    setDate(todayStr());
    ui.range = startRangeId();
    ui.scrolledFor = null;
    render();
    syncNow();
    toast('처음 화면으로 돌아왔어요');
  }

  // 설정 한 줄: 왼쪽 이름·설명, 오른쪽 스위치나 둥근 값
  const sRow = (key, label, desc, control) => `<div class="s-row" data-row="${key}"><div class="s-txt"><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</div><div class="s-ctl">${control}</div></div>`;
  const sSel = (name, opts, val) => `<span class="s-select"><select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></span>`;
  const sTog = (name, on) => `<label class="s-toggle"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span></span></label>`;

  function openRangesSheet() {
    let days = 3, noWeekend = false, name = '';
    const autoName = () => (noWeekend ? `평일 ${days}일` : `${days}일`);
    const draw = (m) => {
      const vis = rangeButtons().map((r) => r.id);
      const start = state.settings.startRange || '';
      m.innerHTML = `<div class="grip"></div>
        <h3 class="sh-title">기간 고르기·만들기</h3>
        <p class="muted">오늘 화면에 한 번에 펼쳐 볼 날들이에요. <b>버튼</b>을 켠 것만 위쪽 버튼으로 보여요. PC와 같은 목록을 써요.</p>
        <div class="s-list">${allRanges().map((r) => sRow(r.id, esc(r.name), `${rangeDesc(r)}${start === r.id ? ' · <b class="s-ok">처음 켤 때</b>' : ''}`,
          r.days > PHONE_MAX_OF() ? '' : `${start === r.id ? '' : `<button class="btn sm" data-start="${r.id}">처음</button>`}${r.id.startsWith('d') ? '' : `<button class="btn sm danger" data-del="${r.id}">삭제</button>`}<span class="s-tlabel">버튼</span>${sTog(`vis-${r.id}`, vis.includes(r.id))}`)).join('')}</div>
        <div class="rng-new">
          <b>＋ 새 기간 만들기</b>
          <div class="s-row"><div class="s-txt"><b>펼칠 날 수</b><small>폰은 ${PHONE_MAX_OF()}일까지 (PC에서는 14일까지)</small></div><div class="s-ctl">${[2, 3, 4, 5].filter((n) => n <= PHONE_MAX_OF()).map((n) => `<button class="pill ${n === days ? 'on' : ''}" data-days="${n}">${n}</button>`).join('')}</div></div>
          ${sRow('nw', '주말 빼기', '토·일을 빼고 평일만', sTog('noWeekend', noWeekend))}
          ${sRow('nm', '이름', '', `<input type="text" class="rng-name" value="${esc(name || autoName())}" maxlength="10">`)}
          <button class="btn primary wide" data-act="make">만들어서 바로 보기</button>
        </div>
        <button class="btn wide" data-close>닫기</button>`;
      const setS = (fn) => { mutate(null, fn); draw(m); };
      for (const r of phoneRanges()) {
        const t = $(`[name="vis-${r.id}"]`, m);
        if (t) t.onchange = () => setS((s) => {
          const cur = Array.isArray(s.settings.rangeButtons) ? s.settings.rangeButtons.slice() : allRanges().map((x) => x.id);
          const next = t.checked ? allRanges().map((x) => x.id).filter((id) => cur.includes(id) || id === r.id) : cur.filter((id) => id !== r.id);
          s.settings.rangeButtons = next.length ? next : ['d1'];
        });
      }
      for (const b of $$('[data-start]', m)) b.onclick = () => setS((s) => { s.settings.startRange = b.dataset.start; });
      for (const b of $$('[data-del]', m)) b.onclick = () => {
        const id = b.dataset.del;
        if (ui.range === id) ui.range = 'd1';
        setS((s) => {
          s.settings.ranges = (s.settings.ranges || []).filter((r) => r.id !== id);
          if (Array.isArray(s.settings.rangeButtons)) s.settings.rangeButtons = s.settings.rangeButtons.filter((x) => x !== id);
          if (s.settings.startRange === id) s.settings.startRange = null;
        });
      };
      for (const b of $$('[data-days]', m)) b.onclick = () => { days = +b.dataset.days; name = ''; draw(m); };
      $('[name="noWeekend"]', m).onchange = (e) => { noWeekend = e.target.checked; name = ''; draw(m); };
      $('.rng-name', m).oninput = (e) => { name = e.target.value; };
      $('[data-act="make"]', m).onclick = () => {
        const id = 'r' + uid();
        const nm = (name || autoName()).trim().slice(0, 10) || autoName();
        mutate(`"${nm}" 기간을 만들었어요`, (s) => {
          s.settings.ranges = [...(s.settings.ranges || []), { id, name: nm, days, noWeekend: !!noWeekend }];
          if (Array.isArray(s.settings.rangeButtons)) s.settings.rangeButtons.push(id);
        });
        closeSheet();
        ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day');
        setRange(id);
      };
    };
    openSheet('', (m) => draw(m));
  }

  /* ───────── 하루 루틴 (PC와 같은 목록) ───────── */
  function routineBar(items) {
    const pos = (hm) => clamp((toMin(hm) - 360) / (18 * 60) * 100, 0, 100);
    return `<div class="rt-bar">${items.map((i) => {
      const l = pos(i.start), r = pos(i.end || i.start);
      return `<i style="left:${l}%;width:${Math.max(r - l, 3)}%;--c:${i.color || COLORS[0]}" title="${esc(`${i.start}–${i.end || ''} ${i.title}`)}">${r - l >= 22 ? esc(i.title) : ''}</i>`;
    }).join('')}</div><div class="rt-hours"><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div>
      <p class="rt-list">${items.slice().sort((a, b) => toMin(a.start) - toMin(b.start)).map((i) => `<span><i style="--c:${i.color || COLORS[0]}"></i>${esc(i.start)} ${esc(i.title)}</span>`).join('')}</p>`;
  }
  // 루틴을 고치다 "저장"을 안 누르고 창을 닫거나 다른 곳으로 가면, 고친 것을 저장하고 나감 ("취소"만 버림)
  let leaveEdit = null;
  function flushEdit() { const f = leaveEdit; leaveEdit = null; if (f) f(); }
  function openRoutinesSheet(date = ui.date) {
    let mode = null;
    let readDraft = () => {}; // 화면의 칸을 임시본으로
    const startEdit = (id) => {
      const t = state.templates.find((x) => x.id === id);
      if (!t) { mode = null; toast('다른 기기에서 지운 루틴이에요'); return; }
      const base = JSON.parse(JSON.stringify({ name: t.name, items: t.items }));
      mode = { kind: 'edit', id, base, name: base.name, items: base.items.slice(), from: base.items.map((_, i) => i) };
    };
    const timedOn = (d) => eventsOn(d).filter((e) => e.start && !isMulti(e));
    const overlapsOf = (t) => t.items.map((it) => timedOn(date).filter((e) => toMin(e.start) < toMin(it.end || it.start) && toMin(it.start) < toMin(e.end || e.start)));
    const draw = (m) => {
      // 고치는 사이 다른 기기에서 지운 루틴도, 고치던 것이 안 사라지게 계속 보임
      const tpls = (state.templates || []).slice();
      if (mode && mode.kind === 'edit' && !tpls.some((t) => t.id === mode.id)) tpls.push({ id: mode.id, name: mode.base.name, items: mode.base.items });
      leaveEdit = null; readDraft = () => {};
      m.innerHTML = `<div class="grip"></div>${kindSeg('routine')}
        <p class="muted">자주 반복하는 하루를 저장해 두고 한 번에 넣어요. 넣을 날: <b>${esc(formatDateKo(date))}</b></p>
        ${tpls.map((t) => {
          let extra = '';
          if (mode && mode.id === t.id && mode.kind === 'apply') {
            const ov = overlapsOf(t);
            const n = ov.filter((x) => x.length).length;
            extra = `<div class="rt-pop"><ul>${t.items.map((it, i) => `<li class="${ov[i].length ? 'ov' : ''}">${esc(it.start)}–${esc(it.end)} ${esc(it.title)}${ov[i].length ? ` <span class="warn">⚠ "${esc(ov[i][0].title)}"와 겹쳐요</span>` : ''}</li>`).join('')}</ul>
              ${n ? `<label class="row"><input type="checkbox" name="skip" checked> 겹치는 ${n}개는 빼고 넣기</label>` : ''}
              <div class="btns"><button class="btn" data-act="cancel">취소</button><button class="btn primary" data-act="do-apply">넣기</button></div></div>`;
          } else if (mode && mode.id === t.id && mode.kind === 'edit') {
            extra = `<div class="rt-pop"><label>루틴 이름 <input type="text" name="rname" value="${esc(mode.name)}"></label>
              ${mode.items.map((it, i) => `<div class="rt-item" data-i="${i}"><input type="time" name="s" value="${esc(it.start)}"><input type="time" name="e" value="${esc(it.end)}"><input type="text" name="t" value="${esc(it.title)}"><button class="ox" data-act="rm" aria-label="빼기">×</button></div>`).join('')}
              <button class="btn ghost" data-act="add-item">＋ 일정 하나 더</button>
              <div class="btns"><button class="btn" data-act="cancel">취소</button><button class="btn primary" data-act="save-edit">저장</button></div></div>`;
          }
          return `<div class="rt-card" data-id="${t.id}"><div class="rt-head"><b>${esc(t.name)}</b><small>${t.items.length}개</small></div>
            ${routineBar(mode && mode.id === t.id && mode.kind === 'edit' ? mode.items : t.items)}
            ${extra || `<div class="btns"><button class="btn primary" data-act="apply">넣기…</button><button class="btn" data-act="edit">수정</button><button class="btn danger" data-act="del">삭제</button></div>`}</div>`;
        }).join('') || '<p class="muted">아직 루틴이 없어요. 시간표에 하루를 만들어 두고 저장하면 돼요.</p>'}
        <div class="btns"><button class="btn" data-act="save-day">＋ ${esc(shortDate(date))} 시간표를 루틴으로</button><button class="btn" data-act="blank">＋ 빈 루틴</button></div>`;
      bindKind(m, () => date, () => '');
      for (const card of $$('.rt-card', m)) {
        const id = card.dataset.id;
        const t = tpls.find((x) => x.id === id);
        const a = (k, fn) => { const el = $(`[data-act="${k}"]`, card); if (el) el.onclick = fn; };
        a('apply', () => { flushEdit(); mode = { kind: 'apply', id }; draw(m); });
        a('edit', () => { flushEdit(); startEdit(id); draw(m); });
        a('del', () => { readDraft(); mutate(`"${t.name}" 루틴을 지웠어요`, (s) => { s.templates = s.templates.filter((x) => x.id !== id); }); draw(m); });
        a('cancel', () => { mode = null; draw(m); });
        a('do-apply', () => {
          const sk = $('[name="skip"]', card);
          const ov = overlapsOf(t);
          const skip = sk && sk.checked ? ov.map((x, i) => (x.length ? i : -1)).filter((i) => i >= 0) : [];
          const items = t.items.filter((_, i) => !skip.includes(i));
          if (!items.length) { toast('넣을 일정이 없어요 (모두 겹쳐요)'); return; }
          mutate(`"${t.name}"을 ${shortDate(date)}에 넣었어요 (${items.length}개)`, (s) => {
            for (const it of items) s.events.push(Object.assign(JSON.parse(JSON.stringify(it)), { id: uid(), date, repeat: null, exdates: [] }));
          });
          closeSheet();
          setDate(date); ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day'); render();
        });
        // 고치는 중인 것은 mode 안에만 있고, 저장하거나 창을 떠날 때 내가 바꾼 것만 합침
        const d = mode && mode.id === id && mode.kind === 'edit' ? mode : null;
        if (d) {
          const boxes = $$('.rt-pop input', card);
          for (const x of boxes) x.shown = x.value; // 손댄 칸만 읽으려고 처음 모습을 적어 둠
          const touched = (x) => x.value !== x.shown;
          readDraft = () => {
            const nm = $('[name="rname"]', card);
            if (touched(nm)) d.name = nm.value.trim() || d.base.name;
            $$('.rt-item', card).forEach((row, i) => {
              const s = $('[name="s"]', row), e = $('[name="e"]', row), tt = $('[name="t"]', row), ch = {};
              if (touched(s) || touched(e)) {
                ch.start = s.value || '09:00';
                ch.end = e.value && toMin(e.value) > toMin(ch.start) ? e.value : toHM(Math.min(toMin(ch.start) + 60, 24 * 60 - 1));
              }
              if (touched(tt)) ch.title = tt.value.trim() || '일정';
              if (Object.keys(ch).length) d.items[i] = Object.assign({}, d.items[i], ch);
            });
            for (const x of boxes) x.shown = x.value;
          };
        }
        const keepEdit = () => {
          readDraft();
          mutate(`"${d.name}" 루틴을 고쳤어요`, (s) => {
            const x = s.templates.find((y) => y.id === id);
            const r = x && S.mergeRoutine ? S.mergeRoutine(d.base, d, x) : { name: d.name, items: d.items };
            r.items = r.items.slice().sort((p, q) => toMin(p.start) - toMin(q.start));
            if (x) Object.assign(x, r); else s.templates.push(Object.assign({ id }, r)); // 그사이 다른 기기에서 지웠으면 다시 넣음
          });
        };
        if (d) leaveEdit = () => { readDraft(); if (d.name !== d.base.name || JSON.stringify(d.items) !== JSON.stringify(d.base.items)) keepEdit(); };
        a('add-item', () => {
          readDraft();
          const last = d.items[d.items.length - 1];
          const st0 = last ? Math.min(toMin(last.end || last.start), 23 * 60) : 9 * 60;
          d.items.push({ title: '새 일정', start: toHM(st0), end: toHM(Math.min(st0 + 60, 24 * 60 - 1)), color: COLORS[d.items.length % COLORS.length], location: '', memo: '', props: {} });
          d.from.push(-1);
          draw(m);
        });
        for (const rm of $$('[data-act="rm"]', card)) rm.onclick = () => {
          const i = +rm.closest('.rt-item').dataset.i;
          readDraft();
          d.items.splice(i, 1); d.from.splice(i, 1);
          draw(m);
        };
        a('save-edit', () => { keepEdit(); mode = null; draw(m); });
      }
      $('[data-act="save-day"]', m).onclick = () => {
        const items = timedOn(date).map((e) => ({ title: e.title, start: e.start, end: e.end, location: e.location || '', color: e.color, memo: e.memo || '', props: JSON.parse(JSON.stringify(e.props || {})) }));
        if (!items.length) { toast('이 날에는 시간이 정해진 일정이 없어요'); return; }
        const id = uid();
        mutate(`루틴으로 저장했어요 (${items.length}개)`, (s) => { s.templates = [...(s.templates || []), { id, name: `${shortDate(date)} 루틴`, items }]; });
        flushEdit(); startEdit(id); draw(m);
      };
      $('[data-act="blank"]', m).onclick = () => {
        flushEdit();
        const id = uid();
        mutate('새 루틴을 만들었어요', (s) => { s.templates = [...(s.templates || []), { id, name: '새 루틴', items: [{ title: '아침 운동', start: '07:00', end: '08:00', color: COLORS[1], location: '', memo: '', props: {} }] }]; });
        startEdit(id); draw(m);
      };
    };
    openSheet('', (m) => draw(m));
  }

  /* ───────── 사용법 (누르기·끌기 · AI) — 쓰는 법은 입력칸 미리보기가 보여 줌 ───────── */
  function openHelpSheet(tab = 'touch') {
    const ic = (name, color) => `<svg class="ic ic-p ic-duo" style="--p:${color}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
    const TOUCH = [['tap', '#4c6ef5', '빈 시간 두 번 누르기', '그 시간에 새 일정'], ['move', '#228be6', '일정 꾹 눌러 끌기', '다른 시간 · 위 주간 칸의 다른 날로'], ['totop', '#12b886', '끌어서 위 칸에 놓기', '시간만 빼기'],
      ['x', '#fa5252', '끌어서 아래 ✕에 놓기', '지우기 (더보기에서 되살리기)'], ['ai', '#7950f2', '끌어서 ✨ 칸에 놓기', 'AI에게 이 일정 물어보기'], ['swipe', '#e69500', '주간 칸을 옆으로 밀기', '지난주 · 다음 주'],
      ['home', '#37b24d', '아래 "오늘" 탭 한 번 더', '처음 화면으로 (오늘 · 지금 시각)']];
    const AI = [['＋ → ✨ AI에게', '부탁을 쓰면 고른 AI가 열려요 (무료)'], ['답 복사 → 붙여넣기', '"[일정]" 줄을 찾아 골라 넣어요'], ['일정을 ✨에 놓기', '길·주차·준비물 같은 질문 버튼']];
    openSheet(`<h3 class="sh-title">사용법</h3>
      <div class="seg hp-seg"><button data-tab="touch">${ic('hand', 'currentColor')}누르기·끌기</button><button data-tab="ai">${ic('ai', 'currentColor')}AI</button></div>
      <section data-pane="touch">${TOUCH.map(([i, c, a, b]) => `<div class="hp-row"><i class="hp-ic">${ic(i, c)}</i><span><b>${a}</b><small>${b}</small></span></div>`).join('')}</section>
      <section data-pane="ai">${AI.map(([a, b]) => `<div class="hp-row"><span><b>${a}</b><small>${b}</small></span></div>`).join('')}</section>
      <button class="btn wide" data-close>닫기</button>`, (m) => {
      const show = (k) => {
        $$('.hp-seg button', m).forEach((b) => b.classList.toggle('on', b.dataset.tab === k));
        $$('[data-pane]', m).forEach((p) => { p.hidden = p.dataset.pane !== k; });
      };
      for (const b of $$('.hp-seg button', m)) b.onclick = () => show(b.dataset.tab);
      show(tab);
    });
  }

  /* ───────── 내 일정 파일로 저장 · 불러오기 ───────── */
  const BACKUP_KEY = 'schedule.lastBackup';
  function exportBackupFile() {
    const data = S.payload(state);
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    const n = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = `일정-백업-${n.getFullYear()}${pad(n.getMonth() + 1)}${pad(n.getDate())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    localStorage.setItem(BACKUP_KEY, String(Date.now()));
    toast('일정 파일을 저장했어요 (다운로드)');
  }
  function importBackupFile() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const file = inp.files[0];
      if (!file) return;
      let data;
      try {
        data = JSON.parse(await file.text());
        if (!Array.isArray(data.events) || !Array.isArray(data.tasks)) throw new Error('일정 파일이 아니에요');
      } catch (e) { toast(`불러올 수 없어요: ${e.message}`); return; }
      openSheet(`<h3 class="sh-title">저장한 파일 불러오기</h3>
        <p class="muted">${esc(file.name)} · 일정 ${data.events.length}개, 할 일 ${data.tasks.length}개${Array.isArray(data.records) && data.records.length ? `, 기록 ${data.records.length}개` : ''}</p>
        <button class="btn primary wide" data-mode="merge">합치기 (지금 일정은 두고 더하기)</button>
        <button class="btn wide" data-mode="replace">변경 (지금 일정을 파일 내용으로)</button>
        <button class="btn ghost wide" data-close>취소</button>`, (m) => {
        for (const b of $$('[data-mode]', m)) b.onclick = () => {
          closeSheet();
          const replace = b.dataset.mode === 'replace';
          mutate(replace ? '파일 내용으로 바꿨어요' : '파일을 합쳤어요', (s) => {
            const next = withDefaults(replace ? JSON.parse(JSON.stringify(data)) : S.merge(JSON.parse(JSON.stringify(s)), data));
            const lines = s.notes; // 지금의 오늘 한 줄 (기록 화면에 일지로 보임)
            for (const k of ['events', 'tasks', 'notes', 'props', 'templates', 'settings']) if (next[k] !== undefined) s[k] = next[k];
            // 기록이 생기기 전의 파일이면 지금 기록을 그대로 둠
            if (RD) for (const k of ['records', 'recordTypes']) if (!replace || Array.isArray(data[k])) s[k] = next[k];
            if (RD && replace && !Array.isArray(data.records)) s.notes = [...lines, ...s.notes.filter((n) => !lines.some((x) => x.date === n.date))];
          });
        };
      });
    };
    inp.click();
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
    } else title.textContent = { tasks: '할 일', rec: '기록' }[ui.tab] || '더보기';
    $('#m-today').hidden = !(ui.tab === 'day' || ui.tab === 'month') || (ui.date === today && ui.month === today.slice(0, 7));
    $('#m-quick').hidden = ui.tab === 'more' || ui.tab === 'rec';
    $('#m-quick-in').placeholder = ui.tab === 'tasks' ? '할 일 추가' : '말하듯 쓰세요 — 날짜 · 시간 · @장소';
    updateTrashBtn();
    $('#m-fab').hidden = ui.tab === 'more';
    $('#m-fab').setAttribute('aria-label', { tasks: '새 할 일', rec: '새 기록' }[ui.tab] || '새 일정');
    ({ day: renderDay, month: renderMonth, tasks: renderTasks, rec: () => REC.render(main), more: renderMore })[ui.tab]();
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

  function weekStrip(center, inr = []) {
    const ws = state.settings.weekStart;
    const d0 = parseYmd(center);
    const start = addDays(d0, -((d0.getDay() - ws + 7) % 7));
    const today = todayStr();
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(start, i);
      const ds = ymd(d);
      const has = eventsOn(ds).length;
      const hol = holidayOf(ds);
      const cls = ['ws-day', ds === center ? 'on' : '', inr.length > 1 && inr.includes(ds) ? 'inr' : '', ds === today ? 'today' : '', d.getDay() === 0 || hol ? 'sun' : d.getDay() === 6 ? 'sat' : ''].join(' ');
      return `<button class="${cls}" data-date="${ds}"><small>${WD_NAMES[d.getDay()]}</small><b>${d.getDate()}</b><i class="${has ? 'has' : ''}"></i></button>`;
    }).join('');
  }

  /* ───────── 할 일을 빈 시간에 넣기 (PC와 같은 규칙: 마감 가까운 것부터, 8~22시, 넣기 눌러야 일정) ───────── */
  const TASK_MINS = [[15, '15분'], [30, '30분'], [60, '1시간'], [90, '1시간 30분'], [120, '2시간'], [180, '3시간'], [240, '4시간']];
  const taskMins = (t) => (t && t.mins > 0 ? t.mins : 60);
  const minsText = (m) => `${Math.floor(m / 60) ? `${Math.floor(m / 60)}시간` : ''}${m % 60 ? ` ${m % 60}분` : ''}`.trim();
  function fillSlots(ds, extra) {
    let cur = 8 * 60;
    const END = (state.settings.dayEnd || 22) * 60;
    if (ds === todayStr()) { const n = new Date(); cur = Math.max(cur, Math.ceil((n.getHours() * 60 + n.getMinutes()) / 15) * 15); }
    const busy = eventsOn(ds).filter((e) => e.start)
      .map((e) => (isMulti(e)
        ? [ds === e.date ? toMin(e.start) : 0, ds === e.endDate ? toMin(e.end || '23:59') : 24 * 60]
        : [toMin(e.start), Math.max(toMin(e.end) || 0, toMin(e.start) + 15)]))
      .concat(extra).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const [a, b] of busy) {
      if (a > cur) out.push([cur, Math.min(a, END)]);
      cur = Math.max(cur, b);
      if (cur >= END) break;
    }
    if (cur < END) out.push([cur, END]);
    return out.filter(([a, b]) => b - a >= 15);
  }
  function planFill(ds, skip = []) {
    const key = (t) => t.date || '9999-99-99';
    const cands = state.tasks.filter((t) => !t.done && !t.repeat && !skip.includes(t.id)).sort((a, b) => key(a).localeCompare(key(b)));
    const items = [], taken = [];
    for (const t of cands) {
      if (items.length >= 5) break;
      const len = taskMins(t);
      const slot = fillSlots(ds, taken).find(([a, b]) => b - a >= len);
      if (!slot) continue;
      taken.push([slot[0], slot[0] + len]);
      const why = !t.date ? '날짜 없음' : t.date < todayStr() ? '날짜 지남' : t.date === ds ? '이날까지' : `${+t.date.slice(5, 7)}월 ${+t.date.slice(8)}일까지`;
      items.push({ id: t.id, start: toHM(slot[0]), end: toHM(slot[0] + len), why });
    }
    return items;
  }
  /* ───────── 집중 타이머 (PC와 같은 규칙: 이 기기에만, 시계 기준) ───────── */
  const FOCUS_KEY = 'schedule.focus', FOCUS_LOG = 'schedule.focusLog';
  function focusGet() { try { return JSON.parse(localStorage.getItem(FOCUS_KEY)); } catch (e) { return null; } }
  function focusSet(f) { if (f) localStorage.setItem(FOCUS_KEY, JSON.stringify(f)); else localStorage.removeItem(FOCUS_KEY); }
  function focusCount() { try { const l = JSON.parse(localStorage.getItem(FOCUS_LOG)); return l && l.date === todayStr() ? l.n : 0; } catch (e) { return 0; } }
  function focusAddCount() { const n = focusCount() + 1; localStorage.setItem(FOCUS_LOG, JSON.stringify({ date: todayStr(), n })); return n; }
  function focusLeft(f) { return f.mins * 60000 - ((f.paused || Date.now()) - f.start - (f.pausedMs || 0)); }
  function focusOn(kind, id) { const f = focusGet(); return !!(f && !f.done && f.kind === kind && f.id === id); }
  const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  function startFocus(kind, item, mins) {
    const old = focusGet();
    const m = mins || state.settings.focusMins || 25;
    focusSet({ kind: item ? kind : null, id: item ? item.id : null, title: item ? item.title : '집중', start: Date.now(), mins: m, paused: 0, pausedMs: 0 });
    toast(old && !old.done ? `"${old.title}" 집중을 멈추고 새로 시작했어요` : `${m}분 집중 시작!`);
    drawFocus(true);
    if (!sheetOpen) render();
  }
  function endFocus(msg) { focusSet(null); drawFocus(); if (!sheetOpen) render(); if (msg) toast(msg); }
  let focusMode = '';
  function drawFocus(force) {
    let bar = $('#m-focus');
    const f = focusGet();
    document.body.classList.toggle('has-focus', !!f);
    if (!f) { if (bar) bar.remove(); focusMode = ''; return; }
    if (!f.done && focusLeft(f) <= 0) {
      f.done = true; f.n = focusAddCount(); focusSet(f);
      toast(`집중 ${f.mins}분 끝! 오늘 ${f.n}번째예요`);
      if (navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch (e) { /* 진동 없음 */ } }
      force = true; if (!sheetOpen) render();
    }
    if (!bar) { bar = document.createElement('div'); bar.id = 'm-focus'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); force = true; }
    const mode = f.done ? 'done' : f.paused ? 'paused' : 'run';
    if (force || mode !== focusMode) {
      focusMode = mode;
      bar.className = `m-focus ${mode}`;
      const task = f.kind === 'task' ? findTask(state, f.id) : null;
      bar.innerHTML = f.done
        ? `<span class="fc-ring fc-check" aria-hidden="true">✓</span><span class="fc-txt"><b>${f.mins}분 끝!</b><small>오늘 ${f.n}번째 · ${esc(f.title)}</small></span>
          ${task && !task.done ? '<button data-fc="task-done">✓ 끝냄</button>' : '<button data-fc="again">한 번 더</button>'}<button data-fc="close" aria-label="닫기">✕</button>`
        : `<svg class="fc-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" class="bg"/><circle cx="18" cy="18" r="15" class="fg" pathLength="100"/></svg>
          <span class="fc-txt"><b class="fc-time"></b><small>${f.paused ? '잠깐 멈춤' : '집중 중'} · ${esc(f.title)} · 오늘 ${focusCount() + 1}번째</small></span>
          <button data-fc="pause" aria-label="${f.paused ? '다시' : '잠깐'}">${f.paused ? '▶' : '❚❚'}</button><button data-fc="stop" aria-label="끝">■</button>`;
      const on = (k, fn) => { const b = $(`[data-fc="${k}"]`, bar); if (b) b.onclick = fn; };
      on('pause', () => { const g = focusGet(); if (!g) return; if (g.paused) { g.pausedMs = (g.pausedMs || 0) + Date.now() - g.paused; g.paused = 0; } else g.paused = Date.now(); focusSet(g); drawFocus(); });
      on('stop', () => { const g = focusGet(); const used = g ? Math.floor((g.mins * 60000 - focusLeft(g)) / 60000) : 0; endFocus(`집중을 끝냈어요 (${used}분)`); });
      on('close', () => endFocus());
      on('again', () => { const g = focusGet(); startFocus(g.kind, g.kind ? { id: g.id, title: g.title } : null, g.mins); });
      on('task-done', () => { const id = f.id; focusSet(null); drawFocus(); toggleTask(id, true); });
    }
    if (!f.done) {
      const left = focusLeft(f);
      $('.fc-time', bar).textContent = mmss(left);
      $('.fc-ring .fg', bar).style.strokeDasharray = `${Math.max(0, Math.min(100, 100 - left / (f.mins * 600))).toFixed(1)} 100`;
    }
  }

  /* ───────── 하루 마무리 (PC와 같은 규칙: 저녁에 한 번, 남은 할 일이 있을 때만) ───────── */
  const WRAP_KEY = 'schedule.wrapShown';
  const noteOf = (ds) => (state.notes || []).find((n) => n.date === ds);
  const wrapLeft = (ds) => state.tasks.filter((t) => !t.done && !t.repeat && t.date && t.date <= ds);
  function maybeWrap() {
    const h = state.settings.wrapHour == null ? 21 : state.settings.wrapHour;
    const today = todayStr();
    if (!h || document.hidden || sheetOpen || new Date().getHours() < h || localStorage.getItem(WRAP_KEY) === today) return;
    if (!wrapLeft(today).length) return;
    openWrap();
  }
  function openWrap() {
    const today = todayStr();
    localStorage.setItem(WRAP_KEY, today);
    const left = wrapLeft(today);
    const nowM = new Date().getHours() * 60 + new Date().getMinutes();
    const evDone = eventsOn(today).filter((e) => !e.start || isMulti(e) || toMin(e.end || e.start) <= nowM).length;
    const tmr = shiftYmd(today, 1);
    const first = eventsOn(tmr).filter((e) => e.start && !isMulti(e)).sort((a, b) => toMin(a.start) - toMin(b.start))[0];
    const pick = {};
    for (const t of left) pick[t.id] = 'tmr';
    const note = noteOf(today);
    openSheet(`<h2 class="wr-h">오늘 마무리</h2>
      <p class="muted wr-sub">일정 ${evDone}개 끝 · 할 일 ${left.length}개 남음</p>
      <div class="wr-list">${left.map((t) => `<div class="wr-row" data-wr="${t.id}"><span class="wr-t">${esc(t.title)}${t.date < today ? ` <small>${esc(whenText(t.date).split(' · ')[0])}부터</small>` : ''}</span>
        <span class="wr-btns"><button class="btn" data-c="tmr">내일로</button><label class="btn wr-dbtn" data-c="date"><span>날짜</span><input type="date" class="wr-date" aria-label="옮길 날짜"></label><button class="btn" data-c="none" aria-label="날짜 빼기">빼기</button></span></div>`).join('')}</div>
      <label class="wr-note">오늘 한 줄 <input name="note" maxlength="200" placeholder="오늘 어땠나요?" value="${esc(note ? note.text : '')}"></label>
      <button class="btn primary wide" data-act="finish">마무리하고 내일 보기 →</button>${RD ? '<button class="btn wide" data-act="write">마무리하고 기록 쓰기</button>' : ''}
      <p class="muted wr-next">${first ? `내일 첫 일정 ${esc(first.start)} ${esc(first.title)}` : '내일은 아직 일정이 없어요'} · <button class="link" data-close>나중에</button></p>`, (m) => {
      const paint = () => {
        for (const r of $$('[data-wr]', m)) {
          const c = pick[r.dataset.wr] || '';
          for (const k of ['tmr', 'none']) $(`[data-c="${k}"]`, r).classList.toggle('primary', c === k);
          const db = $('[data-c="date"]', r);
          db.classList.toggle('primary', c.startsWith('date:'));
          $('span', db).textContent = c.startsWith('date:') ? whenText(c.slice(5)).split(' · ')[0] : '날짜';
          r.classList.toggle('keep', !c);
        }
      };
      for (const r of $$('[data-wr]', m)) {
        const id = r.dataset.wr;
        for (const k of ['tmr', 'none']) $(`[data-c="${k}"]`, r).onclick = () => { pick[id] = pick[id] === k ? '' : k; paint(); };
        $('.wr-date', r).onchange = (e) => { if (e.target.value) pick[id] = `date:${e.target.value}`; paint(); };
      }
      paint();
      const finish = (then) => {
        const text = $('[name="note"]', m).value.trim();
        const moves = Object.entries(pick).filter(([, c]) => c);
        closeSheet();
        mutate(`오늘 마무리${moves.length ? ` · 할 일 ${moves.length}개 정리` : ''}${text ? ' · 한 줄 남김' : ''}`, (s) => {
          for (const [id, c] of moves) { const t = findTask(s, id); if (t) t.date = c === 'tmr' ? tmr : c === 'none' ? null : c.slice(5); }
          s.notes = (s.notes || []).filter((x) => x.date !== today);
          if (text) s.notes.push({ id: `n${today}`, date: today, text });
        });
        then();
      };
      $('[data-act="finish"]', m).onclick = () => finish(() => { setDate(tmr); ui.tab = 'day'; render(); });
      const wr = $('[data-act="write"]', m);
      if (wr) wr.onclick = () => finish(() => REC.write({ date: today, type: RD.DIARY }));
    });
  }

  /* ───────── 오늘 너무 많아요 (PC와 같은 계산) ───────── */
  function dayLoad(ds) {
    const today = todayStr();
    if (ds < today) return null;
    const end = (state.settings.dayEnd || 22) * 60;
    let from = 8 * 60;
    if (ds === today) { const n = new Date(); from = Math.max(from, n.getHours() * 60 + n.getMinutes()); }
    const avail = Math.max(0, end - from);
    const evMin = eventsOn(ds).filter((e) => e.start && !isMulti(e))
      .reduce((a, e) => a + Math.max(0, Math.min(Math.max(toMin(e.end) || 0, toMin(e.start) + 15), end) - Math.max(toMin(e.start), from)), 0);
    const tasks = state.tasks.filter((t) => !t.done && t.date && (ds === today ? t.date <= ds : t.date === ds));
    const taskMin = tasks.reduce((a, t) => a + taskMins(t), 0);
    const over = evMin + taskMin - avail;
    const order = tasks.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const suggest = [];
    let freed = 0;
    for (const t of order) { if (freed >= over) break; suggest.push(t.id); freed += taskMins(t); }
    return { avail, evMin, taskMin, tasks, over, suggest, end };
  }
  const overText = (m) => minsText(Math.ceil(m / 10) * 10);
  function overCardHtml(ds) {
    if (ui.overOpen !== ds) return '';
    const L = dayLoad(ds);
    if (!L || L.over < 15) { ui.overOpen = null; return ''; }
    const total = L.evMin + L.taskMin;
    const pct = (m) => (m / total * 100).toFixed(1);
    const pick = ui.overPick;
    return `<div class="m-overcard">
      <div class="oc-head"><b>${ds === todayStr() ? '오늘' : whenText(ds).split(' · ')[0]} 하기엔 좀 많아요</b><button class="x" data-over-close aria-label="닫기">×</button></div>
      <div class="oc-bar"><i class="ev" style="width:${pct(L.evMin)}%"></i><i class="tk" style="width:${pct(Math.max(0, L.taskMin - L.over))}%"></i><i class="ov" style="width:${pct(L.over)}%"></i></div>
      <p class="oc-txt">일정 ${minsText(L.evMin) || '0분'} + 할 일 ${L.tasks.length}개 ${minsText(L.taskMin)} · 남은 시간 ${minsText(L.avail) || '0분'} (${L.end >= 1440 ? '자정' : `${L.end / 60}시`}까지)</p>
      ${pick ? `<div class="oc-pick">${L.tasks.map((t) => `<label><input type="checkbox" data-over-t="${t.id}" ${pick.includes(t.id) ? 'checked' : ''}> ${esc(t.title)} <small>${minsText(taskMins(t))}</small></label>`).join('')}</div>` : ''}
      <div class="oc-btns">${pick ? `<button class="btn primary" data-over-go ${pick.length ? '' : 'disabled'}>고른 ${pick.length}개 내일로</button>` : `<button class="btn primary" data-over-go>할 일 ${L.suggest.length}개 내일로</button><button class="btn" data-over-pick>고르기</button>`}</div>
    </div>`;
  }

  function startFill() {
    const ds = ui.date < todayStr() ? todayStr() : ui.date;
    if (!state.tasks.some((t) => !t.done && !t.repeat)) { toast('넣을 할 일이 없어요'); return; }
    const items = planFill(ds);
    if (!items.length) { toast(`${whenText(ds)}에는 할 일을 넣을 빈 시간이 없어요`); return; }
    ui.fill = { date: ds, items, skip: [] };
    setDate(ds);
    if (curRange().days !== 1) ui.range = 'd1'; // 하루 보기로 (저장은 안 함)
    ui.tab = 'day';
    render();
    const p = $('.m-prop', main);
    if (p) main.scrollTop = $('.d-grid', main).offsetTop + p.offsetTop - $('.d-head', main).offsetHeight - 40;
  }
  function acceptFill(ids) {
    const f = ui.fill;
    if (!f) return;
    const pick = f.items.filter((x) => ids.includes(x.id));
    f.items = f.items.filter((x) => !ids.includes(x.id));
    if (!f.items.length) ui.fill = null;
    mutate(pick.length > 1 ? `할 일 ${pick.length}개를 빈 시간에 넣었어요` : `"${(findTask(state, pick[0].id) || {}).title || '할 일'}" → ${pick[0].start}`, (st) => {
      for (const it of pick) {
        const t = findTask(st, it.id);
        if (!t) continue;
        st.events.push({ id: uid(), title: t.title, date: f.date, start: it.start, end: it.end, location: '', color: COLORS[1], memo: t.memo || '', props: t.props || {} });
        st.tasks = st.tasks.filter((x) => x.id !== it.id);
      }
    }, { noTrash: true });
  }
  function fillHtml(ds) {
    const f = ui.fill;
    if (!f || f.date !== ds) return { bar: '', blocks: '' };
    const blocks = f.items.map((it) => {
      const t = findTask(state, it.id);
      if (!t) return '';
      const s = toMin(it.start), e = toMin(it.end);
      return `<div class="m-prop" data-fill="${it.id}" style="top:${s / 60 * HOUR}px;height:${Math.max((e - s) / 60 * HOUR, 30) - 2}px">
        <b>✨ ${esc(t.title)}</b><small>${it.start}–${it.end} · ${esc(it.why)}</small>
        <span class="mp-btns"><button class="btn primary" data-fill-ok="${it.id}">넣기</button><button class="btn" data-fill-no="${it.id}">빼기</button></span>
      </div>`;
    }).join('');
    const bar = `<div class="m-fillbar"><div><b>✨ 할 일 ${f.items.length}개를 빈 시간에 넣어 봤어요</b><small>넣기 전엔 아무것도 안 바뀌어요</small></div>
      <span class="mf-btns"><button class="btn primary" data-fill-all>모두 넣기</button><button class="btn" data-fill-cancel>취소</button></span></div>`;
    return { bar, blocks };
  }

  /* ───────── 찾기 (PC Ctrl K와 같은 묶음: 다가오는 일정 · 할 일 · 지난 일정) ───────── */
  function relDay(ds) {
    const d = Math.round((parseYmd(ds) - parseYmd(todayStr())) / 86400000);
    if (d === 0) return '오늘';
    if (d === 1) return '내일';
    if (d === 2) return '모레';
    if (d === -1) return '어제';
    const a = Math.abs(d), side = d > 0 ? '뒤' : '전';
    if (a < 7) return `${a}일 ${side}`;
    if (a < 35) return `${Math.round(a / 7)}주 ${side}`;
    if (a < 365) return `${Math.round(a / 30)}달 ${side}`;
    return `${Math.round(a / 365)}년 ${side}`;
  }
  const mdW = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}/${d.getDate()} (${WD_NAMES[d.getDay()]})`; };
  function searchHits(query) {
    const lower = query.trim().toLowerCase();
    const today = todayStr();
    const hit = (...xs) => xs.join(' ').toLowerCase().includes(lower);
    const evs = state.events.filter((e) => hit(e.title, e.location || '', e.memo || ''))
      .map((e) => { const nx = nextOccurrence(e); return { e, ds: nx || e.date, past: e.repeat ? !nx : (isMulti(e) ? e.endDate : e.date) < today }; });
    const up = evs.filter((x) => !x.past).sort((a, b) => a.ds.localeCompare(b.ds) || (a.e.start || '').localeCompare(b.e.start || ''));
    const past = evs.filter((x) => x.past).sort((a, b) => b.ds.localeCompare(a.ds));
    const tasks = state.tasks.filter((t) => hit(t.title, t.memo || '')).sort((a, b) => (a.done - b.done) || (a.date || '9999').localeCompare(b.date || '9999'));
    const locCount = {};
    for (const x of evs) if (x.e.location) locCount[x.e.location] = (locCount[x.e.location] || 0) + 1;
    const locs = Object.entries(locCount).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([l]) => l);
    const recs = RD ? RD.search(state, query) : [];
    return { up, past, tasks, recs, locs, total: evs.length + tasks.length + recs.length };
  }
  function openSearch() {
    const view = { q: '', filter: 'all', expanded: new Set() };
    openSheet(`<h2>찾기</h2>
      <input class="big" name="find" type="search" placeholder="제목·장소·메모 (예: 치과)" enterkeyhint="search" autocomplete="off">
      <div class="fd-chips" hidden></div>
      <div class="fd-list"><p class="muted fd-empty">일정 · 할 일 · 기록을 함께 찾아요</p></div>`, (m) => {
      const input = $('[name="find"]', m);
      const chipsEl = $('.fd-chips', m), listEl = $('.fd-list', m);
      const draw = () => {
        const q = view.q.trim();
        if (!q) { chipsEl.hidden = true; listEl.innerHTML = '<p class="muted fd-empty">일정 · 할 일 · 기록을 함께 찾아요</p>'; return; }
        const H = searchHits(q);
        if (!H.total) { chipsEl.hidden = true; listEl.innerHTML = `<p class="muted fd-empty">"${esc(q)}"(이)가 들어간 것이 없어요</p>`; return; }
        const evN = H.up.length + H.past.length;
        const chips = [['all', `전체 ${H.total}`], ['ev', `일정 ${evN}`], ['task', `할 일 ${H.tasks.length}`], ['rec', `기록 ${H.recs.length}`], ...H.locs.map((l) => [`loc:${l}`, `장소: ${l}`])]
          .filter(([k]) => k === 'all' || (k === 'ev' ? evN : k === 'task' ? H.tasks.length : k === 'rec' ? H.recs.length : true));
        if (!chips.some(([k]) => k === view.filter)) view.filter = 'all';
        chipsEl.hidden = false;
        chipsEl.innerHTML = chips.map(([k, l]) => `<button class="fd-chip ${view.filter === k ? 'on' : ''}" data-f="${esc(k)}">${esc(l)}</button>`).join('');
        const f = view.filter, loc = f.startsWith('loc:') ? f.slice(4) : null;
        const byLoc = (xs) => (loc ? xs.filter((x) => x.e.location === loc) : xs);
        const cap = (key, list) => { const n = view.expanded.has(key) ? list.length : f === 'all' ? 3 : 8; return [list.slice(0, n), list.length - n]; };
        const evRow = ({ e, ds }) => `<button class="fd-row" data-ev="${e.id}" data-date="${ds}"><span class="fd-date"><b>${mdW(ds)}</b><small>${relDay(ds)}</small></span><span class="fd-bar" style="--c:${e.color || COLORS[0]}"></span><span class="fd-main"><b>${esc(e.title)}</b><small>${e.repeat ? '↻ ' : ''}${e.start ? `${e.start}${e.end ? `–${e.end}` : ''}` : '하루 종일'}${e.location ? ` · ${esc(e.location)}` : ''}</small></span></button>`;
        const tkRow = (t) => `<button class="fd-row" data-tk="${t.id}"><span class="fd-date">${t.date ? `<b>${mdW(t.date)}</b><small>${relDay(t.date)}</small>` : '<b>—</b>'}</span><span class="fd-bar" style="--c:${t.done ? '#adb5bd' : '#2f9e44'}"></span><span class="fd-main"><b>${esc(t.title)}</b><small>${t.done ? '끝냄' : '할 일'}</small></span></button>`;
        const rcRow = (r) => { const t = RD.typeOf(state, r.type); return `<button class="fd-row" data-rec="${esc(r.id)}"><span class="fd-date"><b>${mdW(r.date)}</b><small>${relDay(r.date)}</small></span><span class="fd-bar" style="--c:${RD.safeColor(t.color)}"></span><span class="fd-main"><b>${esc(RD.titleOf(r, t))}</b><small>기록 · ${esc(t.name)}</small></span></button>`; };
        const sec = (name, key, list, row) => {
          if (!list.length) return '';
          const [shown, more] = cap(key, list);
          return `<h3 class="fd-group">${name}</h3>${shown.map(row).join('')}${more > 0 ? `<button class="fd-more" data-more="${key}">더 보기 (${more}개 더)</button>` : ''}`;
        };
        listEl.innerHTML = (f === 'task' || f === 'rec' ? '' : sec('다가오는 일정', 'up', byLoc(H.up), evRow))
          + (f === 'all' || f === 'task' ? sec('할 일', 'task', H.tasks, tkRow) : '')
          + (f === 'task' || f === 'rec' ? '' : sec('지난 일정', 'past', byLoc(H.past), evRow))
          + (f === 'all' || f === 'rec' ? sec('기록', 'rec', H.recs, rcRow) : '');
        for (const b of $$('[data-rec]', listEl)) b.onclick = () => { closeSheet(); setTimeout(() => REC.openRecord(b.dataset.rec), 200); };
        for (const c of $$('.fd-chip', chipsEl)) c.onclick = () => { view.filter = c.dataset.f; draw(); };
        for (const b of $$('[data-more]', listEl)) b.onclick = () => { view.expanded.add(b.dataset.more); draw(); };
        for (const b of $$('[data-ev]', listEl)) b.onclick = () => {
          const ds = b.dataset.date;
          const inst = eventsOn(ds).find((x) => x.id === b.dataset.ev) || state.events.find((x) => x.id === b.dataset.ev);
          setDate(ds); ui.tab = 'day'; localStorage.setItem(TAB_KEY, 'day');
          closeSheet(); render();
          setTimeout(() => openEventSheet(inst), 200);
        };
        for (const b of $$('[data-tk]', listEl)) b.onclick = () => { const t = findTask(state, b.dataset.tk); closeSheet(); setTimeout(() => openTaskSheet(t), 200); };
      };
      input.oninput = () => { view.q = input.value; view.filter = 'all'; view.expanded = new Set(); draw(); };
      setTimeout(() => { if (sheetOpen && input.isConnected) input.focus(); }, 200);
    });
  }

  /* ───────── D-day (PC와 같은 규칙) ───────── */
  const DD_FROM = [[7, '7일 전부터'], [30, '30일 전부터'], [100, '100일 전부터'], [0, '항상']];
  function ddayItems() {
    const today = todayStr();
    const out = [];
    for (const e of state.events) {
      if (!e.dday) continue;
      const from = e.dday.from == null ? 30 : e.dday.from;
      const nx = nextOccurrence(e);
      const diff = nx ? dayDiff(today, nx) : null;
      if (nx && diff >= 0 && (from === 0 || diff <= from)) out.push({ e, ds: nx, lbl: diff === 0 ? 'D-day' : `D-${diff}`, k: diff });
      else if (e.dday.since && e.date <= today) out.push({ e, ds: e.date, lbl: `D+${dayDiff(e.date, today)}`, k: 100000 + dayDiff(e.date, today), since: true });
    }
    return out.sort((a, b) => a.k - b.k);
  }

  function renderDay() {
    const ds = ui.date;
    const cur = curRange();
    const dates = rangeDates();
    const multi = dates.length > 1;
    const today = todayStr();
    const per = dates.map((d) => ({ d, evs: eventsOn(d) }));
    const evsAll = per.flatMap((p) => p.evs);
    const seen = new Set();
    const allday = [];
    for (const p of per) for (const e of p.evs) if ((!e.start || isMulti(e)) && !seen.has(e.id)) { seen.add(e.id); allday.push({ e, d: p.d }); }
    const firstTimed = evsAll.filter((e) => e.start && !isMulti(e)).sort((a, b) => toMin(a.start) - toMin(b.start));
    const hol = multi ? '' : holidayOf(ds);
    const lunar = multi ? '' : lunarOf(ds);
    const tcount = state.tasks.filter((t) => dates.includes(t.date) && !t.done).length;
    const hint = !localStorage.getItem(HINT_KEY) && evsAll.length;

    const width = Math.max(multi ? 50 : 200, (main.clientWidth - 64) / dates.length);
    const MIN_EV = multi ? 44 : 96;
    const colBlocks = (p) => layoutColumns(p.evs.filter((e) => e.start && !isMulti(e))).map(({ e, s, en, col, cols }) => {
      let w = 100 / cols, left = col * w, stack = false;
      if (!multi && cols > 1 && width / cols < MIN_EV) {
        stack = true;
        w = Math.min(100, Math.max(MIN_EV, width * 0.62) / width * 100);
        left = col * (100 - w) / (cols - 1);
      }
      const h = Math.max((en - s) / 60 * HOUR, 26);
      return `<button class="d-ev${focusOn('ev', e.id) ? ' focusing' : ''} ${stack ? 'stack' : ''} ${h < 44 ? 'short' : ''} ${multi ? 'narrow' : ''} ${multi && width * w / 100 < 64 ? 'tiny' : ''}" data-id="${e.id}" data-date="${p.d}" style="--c:${e.color || COLORS[0]};top:${s / 60 * HOUR}px;height:${h - 2}px;left:calc(${left}% + 2px);width:calc(${w}% - 4px)${stack ? `;z-index:${2 + col}` : ''}">
        <b>${e.repeat ? '<span class="rp">↻</span>' : ''}${esc(e.title)}${focusOn('ev', e.id) ? '<span class="fc-on">● 집중 중</span>' : ''}</b>
        <small>${esc(e.start)}${multi ? '' : `–${esc(e.end || '')}${e.location ? ` · ${esc(e.location)}` : ''}`}</small>
      </button>`;
    }).join('');
    // 하루 보기: 1시간 이상 빈 시간대 표시 (누르면 바로 새 일정) + 하루 총 일정 시간
    let gapsHtml = '';
    let totalLbl = '';
    if (!multi) {
      const timed = per[0].evs.filter((e) => e.start && !isMulti(e))
        .map((e) => [toMin(e.start), Math.max(toMin(e.end || e.start) || toMin(e.start) + 60, toMin(e.start) + 15)])
        .sort((a, b) => a[0] - b[0]);
      const totalMin = timed.reduce((acc, [a, b]) => acc + Math.max(0, b - a), 0);
      if (totalMin) totalLbl = `총 ${Math.floor(totalMin / 60) ? `${Math.floor(totalMin / 60)}시간` : ''}${totalMin % 60 ? ` ${totalMin % 60}분` : ''}`.trim();
      if (timed.length) {
        const merged = [];
        for (const [a, b] of timed) {
          if (!merged.length || a > merged[merged.length - 1][1]) merged.push([a, b]);
          else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], b);
        }
        for (let i = 0; i < merged.length - 1; i++) {
          const gStart = merged[i][1], gEnd = merged[i + 1][0], diff = gEnd - gStart;
          if (diff >= 60 && gStart >= 7 * 60 && gEnd <= 22 * 60) {
            const gh = Math.floor(diff / 60), gm = diff % 60;
            const lbl = `${gh ? `${gh}시간` : ''}${gm ? ` ${gm}분` : ''} 여유`.trim();
            gapsHtml += `<button type="button" class="m-gap" data-gap-s="${toHM(gStart)}" data-gap-e="${toHM(Math.min(gStart + 60, gEnd))}" style="top:${gStart / 60 * HOUR}px;height:${diff / 60 * HOUR}px"><span>＋ ${lbl}</span></button>`;
          }
        }
      }
    }
    let hours = '';
    for (let hh = 0; hh < 24; hh++) hours += `<div class="d-hour" style="top:${hh * HOUR}px"><span>${hh === 0 ? '' : `${pad(hh)}:00`}</span></div>`;
    const now = new Date();
    const nowLineFor = (d) => (d === today && state.settings.nowLine ? `<div class="d-now" style="top:${(now.getHours() * 60 + now.getMinutes()) / 60 * HOUR}px"></div>` : '');
    if (ui.fill && (multi || ui.fill.date !== ds)) ui.fill = null;
    const fh = fillHtml(ds);
    if (fh.blocks) gapsHtml = '';
    const colsHtml = multi
      ? per.map((p) => `<div class="d-col ${p.d === today ? 'today' : ''}" data-date="${p.d}">${colBlocks(p)}${nowLineFor(p.d)}</div>`).join('')
      : `${gapsHtml}${colBlocks(per[0])}${fh.blocks}${nowLineFor(ds)}`;
    const load = multi ? null : dayLoad(ds);
    const overLbl = load && load.over >= 15 ? `<button class="m-over ${ui.overOpen === ds ? 'on' : ''}" data-act="over" aria-label="${overText(load.over)} 넘쳐요">⚠ ${overText(load.over)}<span class="mo-w"> 넘쳐요</span></button>` : '';
    if (multi) ui.overOpen = null;
    const btns = rangeButtons();
    const rangeBar = `<div class="d-range">${btns.map((r) => `<button data-range="${r.id}" class="${cur.id === r.id ? 'on' : ''}">${esc(r.name)}</button>`).join('')}<button class="rng-add" data-act="ranges" aria-label="기간 고르기·만들기">＋</button><span class="d-rsp"></span>${totalLbl && !overLbl ? `<span class="m-total">${totalLbl}</span>` : ''}${overLbl}${hol ? `<span class="hol">${esc(hol)}</span>` : ''}${lunar ? `<span class="lunar">음력 ${lunar}</span>` : ''}${tcount ? `<button class="task-chip" data-goto-tasks>☑ 할 일 ${tcount}</button>` : ''}</div>`;
    const dheads = multi ? `<div class="d-dheads" style="--n:${dates.length}">${dates.map((d) => {
      const x = parseYmd(d);
      return `<button class="d-dh ${d === today ? 'today' : ''} ${x.getDay() === 0 || holidayOf(d) ? 'sun' : x.getDay() === 6 ? 'sat' : ''}" data-dh="${d}"><b>${x.getDate()}</b><small>${WD_NAMES[x.getDay()]}</small></button>`;
    }).join('')}</div>` : '';

    main.innerHTML = `
      <div class="d-head">
        ${(() => { const dd = ddayItems(); return dd.length ? `<div class="m-dd">${dd.map((x) => `<button class="dd-chip ${x.k === 0 ? 'today' : ''}" data-dd="${x.e.id}" data-date="${x.ds}" style="--c:${x.e.color || COLORS[0]}"><i></i>${esc(x.e.title)} <b>${x.lbl}</b></button>`).join('')}</div>` : ''; })()}
        <div class="d-week">
          <button class="ws-nav" data-week="-7" aria-label="이전 주">‹</button>
          <div class="ws-viewport"><div class="ws-track">${weekStrip(ds, dates)}</div></div>
          <button class="ws-nav" data-week="7" aria-label="다음 주">›</button>
        </div>
        ${rangeBar}
        ${multi ? '' : overCardHtml(ds)}
        ${fh.bar}
        ${allday.length ? `<div class="d-allday">${allday.map(({ e, d }) => `<button class="ad-chip" data-id="${e.id}" data-date="${d}" style="--c:${e.color || COLORS[0]}">${multi ? `<em>${parseYmd(d).getDate()}일</em> ` : ''}${isMulti(e) && e.date < d ? '← ' : ''}${esc(e.title)}${isMulti(e) && e.endDate > d ? ' →' : ''}</button>`).join('')}</div>` : ''}
        ${!multi && noteOf(ds) ? `<p class="m-note">“${esc(noteOf(ds).text)}”</p>` : ''}
        ${hint ? '<div class="coach">👆 일정을 <b>꾹 눌러 끌면</b> 시간을 옮겨요. 위 칸에 놓으면 시간만 빠지고, ✕에 놓으면 삭제돼요 <button data-coach-ok>알겠어요</button></div>' : ''}
        ${!evsAll.length ? `<p class="d-empty">위 칸에 날짜·시간을 말하듯 쓰면 바로 들어가요. 아래 빈 시간을 두 번 눌러도 돼요${!state.events.length && !state.tasks.length ? '<br><button class="link" data-goto-more>PC 일정 가져오기 ›</button>' : ''}</p>` : ''}
        ${dheads}
      </div>
      <div class="d-grid" style="height:${24 * HOUR}px">${hours}<div class="d-cols ${multi ? 'multi' : ''}" style="--n:${dates.length}">${colsHtml}</div></div>`;

    const scrollKey = `${ds}|${cur.id}`;
    if (ui.scrolledFor !== scrollKey) {
      ui.scrolledFor = scrollKey;
      const first = firstTimed.length ? toMin(firstTimed[0].start) / 60 : 99;
      const startH = dates.includes(today) ? Math.max(0, now.getHours() - 1) : Math.min(state.settings.dayStartHour, Math.floor(first));
      main.scrollTop = $('.d-grid', main).offsetTop + startH * HOUR - $('.d-head', main).offsetHeight - 4;
    }

    const ovb = $('[data-act="over"]', main);
    if (ovb) ovb.onclick = () => { ui.overOpen = ui.overOpen === ds ? null : ds; ui.overPick = null; render(); };
    const ovx = $('[data-over-close]', main);
    if (ovx) ovx.onclick = () => { ui.overOpen = null; ui.overPick = null; render(); };
    const ovp = $('[data-over-pick]', main);
    if (ovp) ovp.onclick = () => { ui.overPick = dayLoad(ds).suggest.slice(); render(); };
    for (const c of $$('[data-over-t]', main)) c.onchange = () => { const id = c.dataset.overT; ui.overPick = c.checked ? [...ui.overPick, id] : ui.overPick.filter((x) => x !== id); render(); };
    const ovg = $('[data-over-go]', main);
    if (ovg) ovg.onclick = () => {
      const ids = ui.overPick || dayLoad(ds).suggest;
      const next = shiftYmd(ds, 1);
      ui.overOpen = null; ui.overPick = null;
      mutate(`할 일 ${ids.length}개를 ${whenText(next).split(' · ')[0]}로 옮겼어요`, (s) => { for (const id of ids) { const t = findTask(s, id); if (t) t.date = next; } });
    };
    for (const b of $$('[data-fill-ok]', main)) b.onclick = (e) => { e.stopPropagation(); acceptFill([b.dataset.fillOk]); };
    for (const b of $$('[data-fill-no]', main)) b.onclick = (e) => {
      e.stopPropagation();
      const f = ui.fill; f.items = f.items.filter((x) => x.id !== b.dataset.fillNo); f.skip.push(b.dataset.fillNo);
      if (!f.items.length) ui.fill = null;
      render();
    };
    const fa = $('[data-fill-all]', main);
    if (fa) fa.onclick = () => acceptFill(ui.fill.items.map((x) => x.id));
    const fc = $('[data-fill-cancel]', main);
    if (fc) fc.onclick = () => { ui.fill = null; render(); };
    for (const b of $$('[data-dd]', main)) b.onclick = () => {
      const d2 = b.dataset.date;
      setDate(d2); render();
      const inst = eventsOn(d2).find((x) => x.id === b.dataset.dd) || state.events.find((x) => x.id === b.dataset.dd);
      if (inst) openEventSheet(inst);
    };
    const gt = $('[data-goto-tasks]', main);
    if (gt) gt.onclick = () => { ui.tab = 'tasks'; localStorage.setItem(TAB_KEY, 'tasks'); render(); };
    const co = $('[data-coach-ok]', main);
    if (co) co.onclick = () => { localStorage.setItem(HINT_KEY, '1'); render(); };
    const gm = $('[data-goto-more]', main);
    if (gm) gm.onclick = () => { ui.tab = 'more'; localStorage.setItem(TAB_KEY, 'more'); render(); };
    for (const b of $$('.ws-day', main)) b.onclick = () => { setDate(b.dataset.date); render(); };
    for (const b of $$('[data-week]', main)) b.onclick = () => slideWeek(+b.dataset.week > 0 ? 1 : -1);
    for (const b of $$('[data-range]', main)) b.onclick = () => setRange(b.dataset.range);
    $('[data-act="ranges"]', main).onclick = () => openRangesSheet();
    for (const b of $$('[data-dh]', main)) b.onclick = () => { setDate(b.dataset.dh); setRange('d1'); };
    document.body.classList.remove('m-scrolled');
    main.onscroll = () => { document.body.classList.toggle('m-scrolled', ui.tab === 'day' && main.scrollTop > 48 && multi); };
    bindWeekSwipe($('.ws-viewport', main));
    for (const b of $$('.d-ev, .ad-chip', main)) {
      const inst = eventsOn(b.dataset.date || ds).find((x) => x.id === b.dataset.id);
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
          aiItem: aiItemOf(inst, b.dataset.date || ds),
        };
      });
    }
    // 빈 시간: 첫 탭은 "＋ 10:00" 자리표시, 같은 자리를 한 번 더 누르면 그 자리에서 바로 쓰기
    $('.d-cols', main).onclick = (e) => {
      if (e.target.closest('.d-ev, .m-inline') || suppressClick) return;
      if (e.target.closest('.m-slot')) { openInlineM(); return; }
      const colEl = e.target.closest('.d-col');
      const y = e.clientY - $('.d-cols', main).getBoundingClientRect().top;
      const s = clamp(Math.floor(y / HOUR * 2) * 30, 0, 23 * 60 + 30);
      tapSlot(colEl ? colEl.dataset.date : ds, s);
    };
    drawSlotM(true);
  }

  /* ───────── 시간표 바로 쓰기 (폰) ───────── */
  const newDur = () => state.settings.newDur || 60;
  function slotHost(date) {
    const cols = $('.d-cols', main);
    if (!cols) return null;
    return cols.classList.contains('multi') ? $(`.d-col[data-date="${date}"]`, cols) : (date === ui.date ? cols : null);
  }
  function tapSlot(date, s) {
    if (ui.inline) { finishInlineM(); return; }
    if (ui.slot && ui.slot.date === date && ui.slot.s === s) { openInlineM(); return; }
    ui.slot = { date, s };
    drawSlotM();
  }
  function openInlineM() {
    const sl = ui.slot;
    if (!sl) return;
    ui.slot = null;
    ui.inline = { date: sl.date, s: sl.s, e: Math.min(sl.s + newDur(), 24 * 60 - 1), text: '' };
    drawSlotM(true);
  }
  function inlineParts(text) {
    const at = text.lastIndexOf('@');
    if (at > 0 && text.slice(at + 1).trim()) return { title: text.slice(0, at).trim(), location: text.slice(at + 1).trim() };
    return { title: text.trim(), location: '' };
  }
  function closeInlineM() {
    ui.inline = null;
    for (const x of $$('.m-inline, .m-slot')) x.remove();
  }
  function finishInlineM() {
    const it = ui.inline;
    if (!it) return;
    const p = inlineParts(it.text || '');
    closeInlineM();
    if (!p.title) return;
    const id = uid();
    mutate(`${toHM(it.s)} "${p.title}" 추가`, (s) => s.events.push({
      id, title: p.title, date: it.date, start: toHM(it.s), end: toHM(it.e), location: p.location, color: COLORS[0], memo: '',
      props: {}, repeat: null, exdates: [],
    }));
  }
  function drawSlotM(focus) {
    for (const x of $$('.m-inline, .m-slot')) x.remove();
    if (ui.tab !== 'day') return;
    if (ui.slot) {
      const host = slotHost(ui.slot.date);
      if (!host) { ui.slot = null; return; }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'm-slot';
      b.style.top = `${ui.slot.s / 60 * HOUR}px`;
      b.style.height = `${Math.max(newDur() / 60 * HOUR - 2, 44)}px`;
      b.innerHTML = `<span>＋ ${toHM(ui.slot.s)}</span>`;
      b.setAttribute('aria-label', `${toHM(ui.slot.s)}에 새 일정 (한 번 더 누르기)`);
      host.appendChild(b);
      return;
    }
    const it = ui.inline;
    if (!it) return;
    const host = slotHost(it.date);
    if (!host) { ui.inline = null; return; }
    const box = document.createElement('div');
    box.className = 'm-inline';
    box.style.top = `${it.s / 60 * HOUR}px`;
    box.style.minHeight = `${Math.max((it.e - it.s) / 60 * HOUR - 2, 48)}px`;
    box.innerHTML = `<span class="mi-time">${toHM(it.s)}–${toHM(it.e)}</span><div class="mi-row"><input type="text" class="mi-in" placeholder="제목 · @장소" enterkeyhint="done" autocomplete="off" aria-label="${toHM(it.s)} 새 일정 제목"><button type="button" class="mi-more">자세히</button></div>`;
    host.appendChild(box);
    const inp = $('.mi-in', box);
    inp.value = it.text || '';
    inp.oninput = () => { if (ui.inline) ui.inline.text = inp.value; };
    inp.onkeydown = (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter') { ev.preventDefault(); finishInlineM(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); closeInlineM(); }
    };
    const more = $('.mi-more', box);
    more.onpointerdown = (ev) => ev.preventDefault(); // 누르는 순간 입력칸이 닫히지 않게
    more.onclick = (ev) => {
      ev.stopPropagation();
      const p = inlineParts((ui.inline && ui.inline.text) || '');
      closeInlineM();
      openEventSheet({ date: it.date, start: toHM(it.s), end: toHM(it.e), title: p.title, location: p.location }, true);
    };
    // 밖을 누르면: 글이 있으면 저장, 없으면 닫기
    inp.onblur = () => setTimeout(() => {
      if (!ui.inline || !box.isConnected || document.activeElement === inp || !document.hasFocus()) return;
      finishInlineM();
    }, 0);
    if (focus) {
      inp.focus({ preventScroll: true });
      const show = () => { if (box.isConnected) box.scrollIntoView({ block: 'center' }); };
      show();
      // 키보드가 올라오면 다시 보이게
      if (window.visualViewport) {
        const vv = window.visualViewport;
        const onR = () => { show(); vv.removeEventListener('resize', onR); };
        vv.addEventListener('resize', onR);
        setTimeout(() => vv.removeEventListener('resize', onR), 1500);
      }
    }
  }

  // AI에게 넘길 일정 설명
  function aiItemOf(e, d) {
    const when = e.start && !isMulti(e) ? `${e.start}–${e.end || ''}` : isMulti(e) ? `${e.date}~${e.endDate}` : '하루 종일';
    return {
      label: `📅 ${parseYmd(d).getMonth() + 1}/${parseYmd(d).getDate()} ${e.start || ''} ${e.title}`.replace(/\s+/g, ' '),
      location: KIT().scope().loc ? e.location || '' : '',
      get text() { const sc = KIT().scope(); return `일정: ${d} (${WD_NAMES[parseYmd(d).getDay()]}) ${when} ${e.title}${sc.loc && e.location ? ` @${e.location}` : ''}${sc.memo && e.memo ? ` — 메모: ${e.memo}` : ''}`; },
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
        aiItem: aiItemOf(inst, inst.date),
        onDrop: (t) => moveEventTo(inst, t),
        cancelLabel: inst.repeat ? '놓으면 이 날만 삭제' : '놓으면 삭제',
        onCancel: () => deleteEventQuick(inst),
      }));
    }
    for (const r of $$('[data-task]', main)) {
      $('.chk', r).onclick = () => { if (suppressClick) return; const t = findTask(state, r.dataset.task); if (t) toggleTask(t.id, !t.done); };
      $('.ag-title', r).onclick = () => { if (suppressClick) return; const t = findTask(state, r.dataset.task); if (t) openTaskSheet(t); };
      // 할 일도 꾹 눌러 달력의 다른 날짜로
      const t = findTask(state, r.dataset.task);
      if (t) pressDrag(r, () => ({
        title: t.title, color: '#2f9e44', el: r,
        onDrop: (to) => { if (to.date !== t.date) mutate(`"${t.title}" → ${relKo(to.date) || shortDate(to.date)}`, (s) => { const x = findTask(s, t.id); if (x) x.date = to.date; }); },
        cancelLabel: '놓으면 삭제',
        onCancel: () => mutate(`할 일 "${t.title}" 삭제`, (s) => { s.tasks = s.tasks.filter((x) => x.id !== t.id); }),
      }));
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
    const filters = [['open', '남은 것'], ['today', '오늘'], ['done', '끝낸 것'], ['all', '전체']];
    let list = state.tasks.slice();
    if (ui.taskFilter === 'open') list = list.filter((t) => !t.done);
    if (ui.taskFilter === 'today') list = list.filter((t) => !t.done && t.date && t.date <= today);
    if (ui.taskFilter === 'done') list = list.filter((t) => t.done);
    const groups = [
      ['지난 날짜', (t) => !t.done && t.date && t.date < today],
      ['오늘', (t) => !t.done && t.date === today],
      ['앞으로', (t) => !t.done && t.date && t.date > today],
      ['날짜 없음', (t) => !t.done && !t.date],
      ['끝낸 것', (t) => t.done],
    ];
    const row = (t) => {
      const subs = t.subs || [];
      const sd = subs.filter((x) => x.done).length;
      const dateCls = !t.date ? 'none' : t.date < today && !t.done ? 'late' : t.date === today ? 'now' : '';
      return `<div class="tk-wrap" data-wrap="${t.id}">
        <div class="tk-bg"><span class="l">${t.done ? '↩ 되돌리기' : '✓ 완료'}</span><span class="r">내일로 →</span></div>
        <div class="tk ${t.done ? 'done' : ''}" data-id="${t.id}">
          <button class="chk" aria-label="${t.done ? '완료 취소' : '완료'}">${t.done ? '✓' : ''}</button>
          <div class="tk-body">
            <button class="tk-date ${dateCls}" data-date-of="${t.id}" aria-label="날짜 변경">📅 ${t.date ? esc(whenText(t.date)) : '날짜 정하기'}</button>
            <div class="tk-title">${esc(t.title)}</div>
            <div class="tk-meta">${t.repeat ? `<span>↻ ${esc(K.repeatLabel(t.repeat, t.date || today))}</span>` : ''}${subs.length ? `<span>☰ ${sd}/${subs.length}</span>` : ''}${t.mins && !t.done ? `<span>⏱ ${minsText(t.mins)}</span>` : ''}${t.memo ? '<span>메모</span>' : ''}</div>
          </div>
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
      ${state.tasks.some((t) => !t.done && !t.repeat) ? `<button class="tk-fill" data-act="fill">✨ ${esc(whenText(ui.date < today ? today : ui.date))} 빈 시간에 넣어 보기</button>` : ''}
      <div class="tk-list">${body || '<p class="d-empty">할 일이 없습니다. 위 입력칸에 써서 추가하세요.</p>'}</div>`;
    for (const b of $$('[data-f]', main)) b.onclick = () => { ui.taskFilter = b.dataset.f; render(); };
    const fb = $('[data-act="fill"]', main);
    if (fb) fb.onclick = startFill;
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
      // 할 일 좌우 스와이프: 오른쪽 = 완료/취소, 왼쪽 = 내일로 미루기
      const wrap = r.closest('.tk-wrap');
      if (wrap) {
        let sx = 0, sy = 0, dx = 0, locked = false, active = false;
        r.addEventListener('touchstart', (e) => {
          if (e.touches.length !== 1) return;
          sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; locked = false; active = true;
        }, { passive: true });
        r.addEventListener('touchmove', (e) => {
          if (!active) return;
          const mx = e.touches[0].clientX - sx, my = e.touches[0].clientY - sy;
          if (!locked) {
            if (Math.abs(my) > Math.abs(mx) && Math.abs(my) > 10) { active = false; return; }
            if (Math.abs(mx) > 14) { locked = true; wrap.classList.add('swiping'); }
            else return;
          }
          dx = Math.max(-110, Math.min(110, mx));
          r.style.transform = `translateX(${dx}px)`;
          wrap.classList.toggle('sw-r', dx > 24);
          wrap.classList.toggle('sw-l', dx < -24);
        }, { passive: true });
        const endSwipe = () => {
          if (!active && !locked) return;
          active = false;
          wrap.classList.remove('swiping', 'sw-r', 'sw-l');
          r.style.transform = '';
          const t = findTask(state, r.dataset.id);
          if (!t || !locked) return;
          if (dx > 72) {
            if (navigator.vibrate) navigator.vibrate(10);
            toggleTask(t.id, !t.done);
          } else if (dx < -72) {
            if (navigator.vibrate) navigator.vibrate(10);
            const tmr = shiftYmd(todayStr(), 1);
            mutate(`"${t.title}" → 내일로 미뤘어요`, (s) => { const x = findTask(s, t.id); if (x) x.date = tmr; });
          }
        };
        r.addEventListener('touchend', endSwipe);
        r.addEventListener('touchcancel', endSwipe);
      }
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
    const backupT = +localStorage.getItem(BACKUP_KEY) || 0;
    const backupOld = !backupT || Date.now() - backupT > 14 * 86400000;
    const backupText = backupT ? `마지막 저장: ${Math.floor((Date.now() - backupT) / 86400000) ? `${Math.floor((Date.now() - backupT) / 86400000)}일 전` : '오늘'}` : '아직 한 번도 저장하지 않았어요';
    const step = ui.syncStep || 1;
    main.innerHTML = `
      <div class="mo-search"><input type="search" name="find" placeholder="설정 찾기 (예: 음력, 백업, 다크)" value="${esc(ui.findSet || '')}"><p class="mo-nohit" hidden></p></div>
      <section class="mo-card" data-words="사용법 도움말 누르는 법 끄는 법">
        ${sRow('help', '<svg class="ic ic-p ic-duo" style="--p:#4c6ef5" aria-hidden="true"><use href="#i-help"/></svg>사용법', '누르는 법 · 꾹 눌러 끄는 법 · AI', '<button class="btn sm" data-act="help">열기</button>')}
      </section>
      <section class="mo-card" data-words="AI 인공지능 ChatGPT Gemini Claude 키 무료">
        <h3><svg class="ic ic-p ic-duo" style="--p:#7950f2" aria-hidden="true"><use href="#i-ai"/></svg>AI 도우미</h3>
        <p class="muted">자주 쓰는 AI를 골라 두세요. <b>+ → AI에게</b>로 부탁하면 고른 AI가 열리고, 답을 붙여넣으면 일정으로 들어가요. 일정을 꾹 눌러 <b>✨ 칸</b>에 놓아도 돼요. 가입·키 없이 무료예요.</p>
        <div class="ai-tiles">${aiTiles(cur)}</div>
        <details class="adv" ${ai.key ? 'open' : ''}><summary>Claude API 키로 바로 연결 (고급)</summary>
          <p class="muted">키를 넣으면 앱을 오가지 않고 이 화면에서 바로 답을 받아요. PC 화면의 AI와 같은 키를 써요. 쓴 만큼 요금이 나와요.</p>
          <label>API 키 <input name="aikey" type="password" placeholder="sk-ant-…" value="${esc(ai.key)}" autocapitalize="off" autocomplete="off"></label>
          <label>모델 <select name="aimodel">${AI_MODELS.map(([id, l]) => `<option value="${id}" ${id === ai.model ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <div class="btns"><button class="btn primary" data-act="ai-save">저장</button>${ai.key ? '<button class="btn ghost" data-act="ai-off">키 지우기</button>' : ''}</div>
        </details>
      </section>
      <section class="mo-card look" data-words="화면 꾸미기 테마 다크 어둡게 밝기 색 색깔 배경 사진 앱 이름 기간 하루 3일 평일 주말 주말빼기 빨간 줄 현재 시각">
        <h3><svg class="ic ic-p ic-duo" style="--p:#e64980" aria-hidden="true"><use href="#i-palette"/></svg>화면·꾸미기</h3>
        <div class="look-presets">${LOOKS.map(([k, n, c, b]) => `<button type="button" class="lp ${look.preset === k && !look.accent ? 'on' : ''}" data-look="${k}" style="--c:${c};--b:${b || '#f4f5f7'}"><i></i><span>${n}</span></button>`).join('')}
          <label class="lp lp-any ${look.accent ? 'on' : ''}" style="--c:${look.accent || '#4c6ef5'};--b:#f4f5f7"><i></i><span>직접</span><input type="color" name="accent" value="${look.accent || '#4c6ef5'}"></label></div>
        <div class="drop-file" data-drop role="button" tabindex="0">
          ${bg ? `<img src="${bg}" alt="">` : '<span class="df-ic" aria-hidden="true">🖼️</span>'}
          <b>${bg ? '배경 사진 변경' : '배경 사진 넣기'}</b>
          <small>사진이나 테마 파일(.json)을 여기로 끌어다 놓거나, 눌러서 고르세요</small>
          <input type="file" accept="image/*,.json,application/json" hidden>
        </div>
        ${bg ? `<label>배경 어둡게 <input type="range" name="dim" min="0" max="80" value="${look.dim}"></label>
          <label>배경 흐리게 <input type="range" name="blur" min="0" max="16" value="${look.blur}"></label>` : ''}
        <div class="s-list">
          ${sRow('theme', '화면 밝기', '어두운 화면은 밤에 눈이 편해요', sSel('theme', [['system', '휴대폰 따라'], ['light', '밝게'], ['dark', '어둡게']], st.theme))}
          ${sRow('appname', '앱 이름', '위쪽 제목과 홈 화면 이름', `<input name="appname" placeholder="나의 일정" value="${esc(look.name)}" maxlength="20">`)}
          ${sRow('nowLine', '지금 시각 빨간 줄', '오늘 시간표에 현재 시각을 선으로', sTog('nowLine', st.nowLine))}
          ${sRow('ranges', '기간 버튼 고르기·만들기', `지금 버튼: ${rangeButtons().map((r) => esc(r.name)).join(' · ')}`, '<button class="btn sm" data-act="ranges">열기</button>')}
        </div>
        <div class="btns small">
          <button class="btn" data-act="look-export">테마 파일로 저장</button>
          ${bg ? '<button class="btn ghost" data-act="bg-off">배경 빼기</button>' : ''}
          <button class="btn ghost" data-act="look-reset">처음 모양으로</button>
        </div>
      </section>
      <section class="mo-card" data-words="날짜 시간 3시 오전 오후 새벽 1~6시 한 주 일요일 월요일 공휴일 음력 하루 끝 시간 너무 많아요 넘쳐요">
        <h3><svg class="ic ic-p ic-duo" style="--p:#4c6ef5" aria-hidden="true"><use href="#i-clock"/></svg>날짜·시간</h3>
        <div class="s-list">
          ${sRow('smallHour', '오전·오후 없이 쓴 1~6시', `예: "3시" → ${st.smallHour === 'am' ? '오전 3:00' : '오후 3:00'} · 치과·회의 같은 말이 있으면 오후, 기상·공항이면 오전`, sSel('smallHour', [['am', '오전'], ['pm', '오후']], st.smallHour))}
          ${sRow('weekStart', '한 주는 무슨 요일부터', '주간 칸과 달력', sSel('weekStart', [[0, '일요일'], [1, '월요일']], st.weekStart))}
          ${sRow('wrapHour', '하루 마무리', '저녁에 한 번, 남은 할 일을 내일로 넘기고 오늘 한 줄을 남겨요 <button class="link" data-act="wrap-now">지금 열기</button>', sSel('wrapHour', [[0, '끄기'], [19, '저녁 7시'], [20, '저녁 8시'], [21, '저녁 9시'], [22, '밤 10시'], [23, '밤 11시']], st.wrapHour == null ? 21 : st.wrapHour))}
          ${sRow('newDur', '새 일정 기본 길이', '시간표 빈칸을 눌러 바로 쓸 때 · ＋ 새 일정', sSel('newDur', [[30, '30분'], [60, '1시간'], [90, '1시간 30분'], [120, '2시간']], st.newDur || 60))}
          ${sRow('focusMins', '집중 시간', '일정·할 일 창의 "▶ 집중 시작"이 세는 시간 (이 기기에서만)', sSel('focusMins', [[15, '15분'], [25, '25분'], [45, '45분'], [50, '50분']], st.focusMins || 25))}
          ${sRow('dayEnd', '하루 끝 시간', '이 시각까지를 하루로 봐요 · "너무 많아요"와 빈 시간에 넣기 기준', sSel('dayEnd', [18, 19, 20, 21, 22, 23, 24].map((h) => [h, h === 24 ? '자정' : `${h}시`]), st.dayEnd || 22))}
          ${sRow('showHolidays', '공휴일 보이기', '대체공휴일도 빨간 날로', sTog('showHolidays', st.showHolidays))}
          ${K.supportsLunar ? sRow('lunar', '음력 날짜', '', sSel('lunar', [['off', '안 보이기'], ['some', '1일·15일만'], ['all', '매일']], st.lunar)) : ''}
        </div>
      </section>
      <section class="mo-card" data-words="초기화 처음 기본값 되돌리기 리셋 설정 지우기">
        ${sRow('resetAll', '<svg class="ic ic-p ic-duo" style="--p:#868e96" aria-hidden="true"><use href="#i-gear"/></svg>전체 설정 초기화', '설정만 처음 상태로 돌려요. 일정·할 일·분류·루틴은 그대로예요', '<button class="btn sm" data-act="reset-all">초기화</button>')}
      </section>
      <section class="mo-card" data-words="하루 루틴 템플릿 반복 저장 넣기">
        ${sRow('routines', '<svg class="ic ic-p ic-duo" style="--p:#228be6" aria-hidden="true"><use href="#i-repeat"/></svg>하루 루틴', `자주 반복하는 하루를 한 번에 넣어요 · ${(state.templates || []).length}개`, '<button class="btn sm" data-act="routines">열기</button>')}
      </section>
      <section class="mo-card" data-words="저장 백업 파일 불러오기 동기화 같이 PC 컴퓨터 GitHub 토큰 열쇠 휴지통 되살리기 지운 삭제 지우기 내보내기 옮기기">
        <h3><svg class="ic ic-p ic-duo" style="--p:#37b24d" aria-hidden="true"><use href="#i-save"/></svg>저장·같이 쓰기</h3>
        <div class="d-card"><span class="d-ic">💾</span><div class="d-main"><b>내 일정 파일로 저장해 두기</b>
          <p class="muted">폰을 바꾸거나 브라우저 기록을 지워도 이 파일로 되살려요.</p>
          <p class="${backupOld ? 'warn' : 'muted'}">${backupText}${backupT && backupOld ? ' — 오래됐어요' : ''}</p>
          <div class="btns"><button class="btn primary" data-act="backup">지금 저장</button><button class="btn" data-act="restore-file">파일 불러오기</button></div></div></div>
        <div class="d-card sync-card"><span class="d-ic">📱</span><div class="d-main"><b>폰과 PC에서 같이 쓰기</b>
          ${cfg.token ? `<p class="muted">연결됨 ✓ ${esc(cfg.repo || '')} · ${esc(syncStatus.text || '')}</p>
            <div class="btns"><button class="btn primary" data-act="sync-now">지금 맞추기</button><button class="btn ghost" data-act="sync-off">연결 끊기</button></div>` : `
            <p class="muted">한 번만 연결하면 어디서 고쳐도 같아져요. 무료 GitHub 비공개 저장소를 써요.</p>
            <div class="wz-steps">${['저장소 만들기', '열쇠 만들기', '붙여넣기'].map((t, i) => `<span class="${step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}">${i + 1}. ${t}</span>`).join('')}</div>
            <div class="wz-body">${step === 1 ? `<p>① GitHub에 가입(무료)하고 <b>새 저장소</b>를 만들어요. 이름은 아무거나 (예: <code>my-schedule-data</code>), <b>Private(비공개)</b>를 고르고 <b>Add README</b>를 켜요. 일정만 넣는 저장소로 써요.</p>
              <a class="btn" href="https://github.com/new" target="_blank" rel="noopener">저장소 만들기 ↗</a>` : step === 2 ? `<p>② 앱이 저장소에 쓸 <b>열쇠(토큰)</b>를 만들어요.</p>
              <ol class="wz-list"><li>Repository access → <b>Only select repositories</b> → 만든 저장소</li><li>Permissions → <b>Contents</b> → <b>Read and write</b></li><li><b>Generate token</b> → <code>github_pat_…</code> 복사</li></ol>
              <a class="btn" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">열쇠 만들기 ↗</a>` : `<p>③ 저장소 주소와 열쇠를 붙여넣어요. 열쇠는 이 폰에만 저장돼요.</p>
              <label>저장소 주소 <input name="repo" placeholder="https://github.com/아이디/my-schedule-data" value="${esc(cfg.repo || '')}" autocapitalize="off"></label>
              <label>열쇠 (토큰) <input name="token" type="password" placeholder="github_pat_…" value="" autocapitalize="off"></label>
              <button class="btn primary wide" data-act="sync-save">연결하기</button>`}</div>
            <div class="btns wz-nav">${step > 1 ? '<button class="btn ghost" data-act="prev">‹ 이전</button>' : ''}${step < 3 ? '<button class="btn" data-act="next">다음 ›</button>' : ''}</div>`}
        </div></div>
        <div class="btns">
          <button class="btn" data-act="restore">🗑 지운 것 되살리기 (30분)</button>
          <button class="btn" data-act="pc">PC 화면으로</button>
        </div>
      </section>
      <p class="muted foot">홈 화면에 추가하면 앱처럼 열려요 (아이폰: 공유 → 홈 화면에 추가)</p>`;
    const f = (n) => $(`[name="${n}"]`, main);
    const a = (k, fn) => { const el = $(`[data-act="${k}"]`, main); if (el) el.onclick = fn; };
    // 설정 찾기: 맞는 칸만 보이기
    const find = f('find');
    const filter = () => {
      const q = find.value.trim().replace(/\s+/g, '');
      ui.findSet = find.value;
      for (const sec of $$('section.mo-card', main)) {
        const words = (sec.dataset.words + sec.textContent).replace(/\s+/g, '');
        sec.hidden = !!q && !words.toLowerCase().includes(q.toLowerCase());
      }
      // 하나도 없으면: PC에만 있는 설정인지, 아직 없는 설정인지 알려 줌
      const none = !!q && $$('section.mo-card', main).every((s) => s.hidden);
      const msg = $('.mo-nohit', main);
      msg.hidden = !none;
      if (none) msg.textContent = missingSetting(q) || '맞는 설정이 없어요. 다른 말로 찾아보세요 (예: 다크, 백업, 음력)';
    };
    find.oninput = filter;
    if (ui.findSet) filter();
    a('help', () => openHelpSheet());
    a('ranges', () => openRangesSheet());
    a('routines', () => openRoutinesSheet(ui.date));
    a('backup', () => { exportBackupFile(); render(); });
    a('restore-file', importBackupFile);
    a('prev', () => { ui.syncStep = step - 1; render(); });
    a('next', () => { ui.syncStep = step + 1; render(); });
    // AI
    for (const b of $$('[data-ai]', main)) b.onclick = () => { saveMai({ app: b.dataset.ai }); toast(`${aiName(b.dataset.ai)}을(를) 쓸게요`); render(); };
    a('ai-save', () => {
      const key = f('aikey').value.trim();
      if (!/^sk-/.test(key)) { toast('Anthropic API 키(sk-ant-…)를 넣어 주세요'); return; }
      const c = aiCfg();
      c.key = key; c.model = f('aimodel').value;
      localStorage.setItem(AI_KEY, JSON.stringify(c));
      saveMai({ app: 'direct' });
      toast('Claude를 바로 연결했어요');
      render();
    });
    a('ai-off', () => { const c = aiCfg(); c.key = ''; localStorage.setItem(AI_KEY, JSON.stringify(c)); if (loadMai().app === 'direct') saveMai({ app: 'claude' }); render(); });
    // 꾸미기
    for (const b of $$('[data-look]', main)) b.onclick = () => { look.preset = b.dataset.look; look.accent = ''; saveLook(); render(); };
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
    a('look-export', exportLook);
    a('bg-off', () => { localStorage.removeItem(BG_KEY); applyTheme(); render(); toast('배경 사진을 뺐습니다'); });
    a('look-reset', () => { look = { preset: 'basic', accent: '', name: '', dim: 35, blur: 0 }; localStorage.removeItem(BG_KEY); saveLook(); render(); toast('처음 모양으로 돌렸습니다'); });
    // 설정 줄
    f('theme').onchange = (e) => mutate(null, (s) => { s.settings.theme = e.target.value; });
    f('smallHour').onchange = (e) => mutate(null, (s) => { s.settings.smallHour = e.target.value; });
    a('reset-all', () => {
      if (!confirm('설정을 처음 상태로 되돌릴까요?\n일정·할 일·분류·루틴은 그대로예요.')) return;
      mutate('설정을 처음 상태로 되돌렸습니다', (s) => {
        const keep = { ranges: s.settings.ranges, myLayouts: s.settings.myLayouts, notifyExtra: s.settings.notifyExtra };
        s.settings = Object.assign({ showHolidays: true, lunar: 'some', weekStart: 0, dayStartHour: 8, dayEnd: 22, wrapHour: 21, focusMins: 25, newDur: 60, theme: 'system', smallHour: 'am', notify: 10, notifyExtra: [], nowLine: false, ranges: [], rangeButtons: null, startRange: null, myLayouts: [] }, keep);
      });
      applyTheme();
    });
    f('nowLine').onchange = (e) => mutate(null, (s) => { s.settings.nowLine = e.target.checked; });
    f('weekStart').onchange = (e) => mutate(null, (s) => { s.settings.weekStart = +e.target.value; });
    f('dayEnd').onchange = (e) => mutate(null, (s) => { s.settings.dayEnd = +e.target.value; });
    f('wrapHour').onchange = (e) => mutate(null, (s) => { s.settings.wrapHour = +e.target.value; });
    f('focusMins').onchange = (e) => mutate(null, (s) => { s.settings.focusMins = +e.target.value; });
    f('newDur').onchange = (e) => mutate(null, (s) => { s.settings.newDur = +e.target.value; });
    const wn = $('[data-act="wrap-now"]', main);
    if (wn) wn.onclick = () => openWrap();
    f('showHolidays').onchange = (e) => mutate(null, (s) => { s.settings.showHolidays = e.target.checked; });
    if (f('lunar')) f('lunar').onchange = (e) => mutate(null, (s) => { s.settings.lunar = e.target.value; });
    // 기타
    a('restore', openRecentDeleted);
    a('pc', () => { localStorage.setItem('schedule.view', 'pc'); location.href = 'index.html'; });
    // 동기화
    a('sync-save', async () => {
      const repo = f('repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      const token = f('token').value.trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { toast('저장소 주소를 확인해 주세요'); return; }
      if (!token) { toast('열쇠(토큰)를 붙여넣어 주세요'); return; }
      const next = { repo, branch: cfg.branch || 'data', token, path: 'schedule.json' };
      toast('확인 중…');
      const my = ++syncTry; // 확인하는 사이 다시 누르면 마지막에 누른 것만 연결
      // 비공개이고 쓸 수 있는 저장소로 확인된 뒤에만 연결 정보를 저장 (실패하면 쓰던 칸을 그대로 둠)
      try { await S.GitHubStore(next).check(); } catch (e) { if (my === syncTry) toast(`연결 실패: ${syncErrorText(e)}`); return; }
      if (my !== syncTry) return;
      syncCfg = next;
      localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
      await syncNow();
      render();
    });
    a('sync-now', async () => { await syncNow(); render(); });
    a('sync-off', () => { syncCfg = {}; localStorage.removeItem(SYNC_KEY); setSyncStatus('', ''); ui.syncStep = 1; render(); });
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
    const nameOf = (t) => (t.kind === 'record' && RD ? RD.titleOf(t.item, RD.typeOf(state, t.item.type)) : t.item.title);
    const desc = (t) => (t.kind === 'record' ? `기록 · ${shortDate(t.item.date)}` : t.kind === 'event'
      ? `일정 · ${shortDate(t.item.date)} ${t.item.start || '하루 종일'}`
      : `할 일${t.item.date ? ` · ${shortDate(t.item.date)}` : ''}`);
    openSheet(`<h2>최근 삭제한 것</h2>
      <p class="muted">30분 안에 지운 것을 골라서 되살릴 수 있어요.${state.trash.length > list.length ? ' 더 오래된 것은 PC 화면의 휴지통에 있어요.' : ''}</p>
      ${list.length ? `<div class="rd-list">${list.map((t, i) => `<label class="rd"><input type="checkbox" data-i="${i}"><span class="rd-body"><b>${esc(nameOf(t))}</b><small>${esc(desc(t))} · ${ago(t.at)} 지움</small></span></label>`).join('')}</div>`
        : '<p class="ag-empty">30분 안에 지운 것이 없어요.</p>'}
      <div class="sheet-actions">
        <button class="btn ghost" data-act="last">마지막 작업 되돌리기</button><span class="sp"></span>
        ${list.length ? '<button class="btn primary" data-act="rs" disabled>되살리기</button>' : '<button class="btn ghost" data-close>닫기</button>'}
      </div>`, (m) => {
      const btn = $('[data-act="rs"]', m);
      const picked = () => $$('input[data-i]:checked', m).map((x) => list[+x.dataset.i]);
      for (const c of $$('input[data-i]', m)) c.onchange = () => { const n = picked().length; btn.disabled = !n; btn.textContent = n ? `${n}개 되살리기` : '되살리기'; };
      if (btn) btn.onclick = () => {
        // 창을 열어 둔 사이 다른 기기에서 완전 삭제하거나 되살린 것은 뺌
        const items = picked().filter((t) => state.trash.some((x) => x.item && x.item.id === t.item.id && x.at === t.at));
        closeSheet();
        if (!items.length) { toast('다른 기기에서 이미 바뀌었어요'); return; }
        mutate(`${items.length === 1 ? `"${nameOf(items[0])}"을(를)` : `${items.length}개를`} 되살렸습니다`, (s) => {
          for (const t of items) {
            s.trash = s.trash.filter((x) => !(x.item && x.item.id === t.item.id && x.at === t.at));
            const key = (S.TRASH_KEYS || {})[t.kind] || (t.kind === 'event' ? 'events' : 'tasks');
            if (!s[key].some((y) => y.id === t.item.id)) s[key].push(t.item);
          }
        });
      };
      $('[data-act="last"]', m).onclick = () => { closeSheet(); undo(); };
    });
  }

  /* ───────── + 버튼: 바로 새 일정 창 (맨 위 칩으로 일정 / 할 일 / AI 바꾸기) ───────── */
  // 새 일정 기본 시간: 오늘이면 지금 다음 정각부터, 다른 날이면 9시부터 1시간 (3A)
  function newSlot(date) {
    let h = 9;
    if (date === todayStr()) { const n = new Date(); h = Math.min(n.getHours() + 1, 23); }
    return { start: toHM(h * 60), end: toHM(Math.min(h * 60 + newDur(), 24 * 60 - 1)) };
  }
  function openAdd(date = ui.date) {
    if (ui.tab === 'rec') REC.write({});
    else if (ui.tab === 'tasks') openTaskSheet({ date: null }, true);
    else openEventSheet(Object.assign({ date }, newSlot(date)), true);
  }
  const kindSeg = (kind) => `<div class="seg kind-seg">${[['event', '🗓️ 일정'], ['task', '☑️ 할 일'], ['ai', '✨ AI에게'], ['routine', '🔁 루틴']]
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
      if (b.dataset.kind === 'event') openEventSheet(Object.assign({ date, title: text }, newSlot(date)), true);
      else if (b.dataset.kind === 'task') openTaskSheet({ date: ui.tab === 'tasks' ? null : date, title: text }, true);
      else if (b.dataset.kind === 'routine') openRoutinesSheet(date);
      else openAiSheet(date, text);
    };
  }

  /* ───────── AI에게 부탁하기 ───────── */
  const loadPending = () => {
    try { const p = JSON.parse(localStorage.getItem(AI_PENDING) || 'null'); return p && Date.now() - p.at < 3 * 3600 * 1000 ? p : null; } catch (e) { return null; }
  };
  const KIT = () => window.ScheduleAiKit;
  const aiHost = { state: () => state, events: (ds) => eventsOn(ds), nowMin: (ds) => { const n = new Date(); return ds === todayStr() ? n.getHours() * 60 + n.getMinutes() : 0; } };
  const parseAiAnswer = (text) => KIT().parse(text, state, todayStr());
  function buildAiPrompt(ask, date) {
    const sc = KIT().scope(); // 사용자가 고른 보낼 것
    const today = todayStr();
    const wd = (ds) => WD_NAMES[parseYmd(ds).getDay()];
    const lines = [];
    for (let i = -1; sc.events && i < 15 && lines.length < 40; i++) {
      const ds = shiftYmd(today, i);
      for (const e of eventsOn(ds)) lines.push(`- ${ds} (${wd(ds)}) ${e.start && !isMulti(e) ? `${e.start}-${e.end || ''}` : '하루종일'} ${e.title}${sc.loc && e.location ? ` @${e.location}` : ''}${sc.memo && e.memo ? ` (메모: ${e.memo.slice(0, 80)})` : ''}`);
    }
    const tasks = state.tasks.filter((t) => !t.done).slice(0, 15).map((t) => `- ${t.date || '날짜없음'} ${t.title}`);
    const recs = KIT().recordLines(state, sc, today);
    return `나는 일정 관리 앱을 쓰고 있어. 아래 내 일정을 참고해서 부탁을 들어줘.
오늘: ${today} (${wd(today)})${date && date !== today ? `\n지금 보고 있는 날: ${date} (${wd(date)})` : ''}
${sc.events ? `
[내 일정 (어제부터 2주)]
${lines.slice(0, 40).join('\n') || '- 없음'}
` : ''}${sc.tasks ? `
[할 일]
${tasks.join('\n') || '- 없음'}
` : ''}${recs.length ? `
[내 기록 (최근 30일)]
${recs.join('\n')}
` : ''}
[부탁]
${ask}

[답하는 방법 - 꼭 지켜 줘]
넣을 일정과 할 일을 아래 형식으로 한 줄에 하나씩 써 줘. 이미 있는 일정과 시간이 겹치지 않게 해 줘.
${KIT().FORMAT(state)}
형식에 맞춘 줄들을 먼저 쓰고, 이유나 설명은 그 아래에 짧게 써 줘.`;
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
  function openAiSheet(date = ui.date, ask0 = '', item = null) {
    const pending = loadPending();
    let app = currentAi();
    // AI 앱에 다녀온 경우: 답 넣기가 맨 위, 질문 부분은 접어 둠
    const back = !!(pending && app !== 'direct' && !ask0 && !item);
    const itemSugs = item ? [...(item.location ? ['가는 길과 걸리는 시간 알려줘', '근처 주차할 곳 찾아줘'] : []), '미리 챙길 것 알려줘', '옮기기 좋은 빈 시간 찾아줘'] : [];
    const step1 = `${item ? `<div class="ai-att"><span class="ai-chip">${esc(item.label)}</span><small>이 일정에 대해 물어봐요</small></div>
      <div class="ai-ex att">${itemSugs.map((x) => `<button type="button" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}<textarea name="ask" rows="3" placeholder="무엇을 도와드릴까요?">${esc(ask0 || (pending ? pending.ask : ''))}</textarea>
      <div><span class="lbl">어떤 AI에게 물어볼까요?</span><div class="ai-tiles small">${aiTiles(app)}</div></div>
      <details class="adv ai-send"><summary>AI에 보낼 것</summary><div class="ai-scope-m"></div></details>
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
      for (const b of $$('[data-qday]', m)) b.onclick = () => { f('date').value = shiftYmd(todayStr(), +b.dataset.qday); refresh(); };
      for (const b of $$('[data-qdur]', m)) b.onclick = () => {
        if (mode === 'allday') setMode('time');
        const st = toMin(f('start').value || '09:00') || 9 * 60;
        f('end').value = toHM(Math.min(st + (+b.dataset.qdur), 23 * 60 + 59));
      };
      const promptOf = (ask) => buildAiPrompt(item ? `[이 일정에 대해]\n- ${item.text}\n\n${ask}` : ask, date);
      const send = $('.ai-send', m);
      const fresh = () => { const b = $('.ai-scope-m', send); if (send.open && b.refresh) b.refresh(); };
      f('ask').addEventListener('input', fresh);
      send.ontoggle = () => { if ($('.ak-scope', send)) fresh(); else if (send.open) KIT().scopeUI($('.ai-scope-m', send), state, () => promptOf(f('ask').value.trim() || '(여기에 질문)')); };
      const askBtn = $('[data-act="ask"]', m);
      const label = () => { askBtn.textContent = app === 'direct' ? '⚡ 바로 물어보기' : `① ${aiName(app)} 열어서 물어보기`; };
      label();
      for (const b of $$('[data-ex]', m)) b.onclick = () => { f('ask').value = b.dataset.ex; fresh(); f('ask').focus(); };
      for (const b of $$('[data-ai]', m)) b.onclick = () => {
        app = b.dataset.ai;
        saveMai({ app });
        for (const x of $$('[data-ai]', m)) x.classList.toggle('on', x === b);
        label();
      };
      const showResult = (text, direct = false) => {
        const items = parseAiAnswer(text);
        const box = $('.ai-result', m);
        if (!text.trim()) { box.innerHTML = ''; return; }
        const said = direct ? text.split(/\r?\n/).filter((l) => !parseAiAnswer(l).length).join('\n').trim() : '';
        if (!items.length) { box.innerHTML = direct ? `<p class="ai-said">${esc(said)}</p>` : '<p class="ai-none">답에서 "[일정] 날짜 시간 제목" 형식의 줄을 찾지 못했어요. AI에게 "형식대로 다시 써 줘"라고 해 보세요.</p>'; return; }
        box.innerHTML = `${said ? `<p class="ai-said">${esc(said)}</p>` : ''}<div class="ai-found"></div>`;
        KIT().review($('.ai-found', box), items, aiHost, (chosen) => {
          localStorage.removeItem(AI_PENDING);
          closeSheet();
          mutate(`AI 제안 ${chosen.length}개를 넣었습니다`, (s) => KIT().add(s, chosen, uid, COLORS[4]));
          const first = chosen.find((it) => it.date && it.kind !== 'record');
          if (first && ui.tab !== 'tasks') { setDate(first.date); render(); }
        });
      };
      f('answer').addEventListener('input', () => showResult(f('answer').value));
      // 돌아왔을 때 복사한 답을 저절로 읽음 (창이 열려 있어도)
      const ans = f('answer');
      const readBack = async () => {
        const t = await KIT().autoClip((x) => parseAiAnswer(x).length, () => aiBack === readBack && sheetOpen && ans.isConnected && !ans.value.trim());
        if (t) { ans.value = t; showResult(t); }
      };
      aiBack = back ? readBack : null;
      if (back) readBack();
      $('[data-act="clip"]', m).onclick = async () => {
        try { const t = await KIT().readClip(); f('answer').value = t; showResult(t); }
        catch (e) { f('answer').focus(); toast('입력칸을 길게 눌러 "붙여넣기" 해 주세요'); }
      };
      askBtn.onclick = async () => {
        const ask = f('ask').value.trim();
        if (!ask) { toast('무엇을 부탁할지 써 주세요'); f('ask').focus(); return; }
        const prompt = promptOf(ask);
        if (app === 'direct') {
          aiBack = null;
          askBtn.disabled = true;
          askBtn.textContent = 'AI가 생각하는 중…';
          try { const text = await askClaude(prompt); if (f('answer')) showResult(text, true); }
          catch (err) {
            const box = $('.ai-result', m);
            if (!box) { toast(err.message); return; }
            box.innerHTML = `<p class="ai-none">${esc(err.message)}</p><button type="button" class="btn wide" data-act="free">ChatGPT에 물어보고 답 붙여넣기</button>`;
            $('[data-act="free"]', box).onclick = () => { box.innerHTML = ''; $('[data-ai="chatgpt"]', m).click(); askBtn.click(); };
          }
          finally { askBtn.disabled = false; label(); }
          return;
        }
        const a = AI_APPS.find((x) => x[0] === app) || AI_APPS[0];
        // 새 창은 누른 즉시 열어야 막히지 않음. 복사는 함께 시작해 두고 잠깐만 기다림
        const copying = navigator.clipboard ? navigator.clipboard.writeText(prompt).then(() => true, () => false) : Promise.resolve(false);
        const withQ = a[4] && encodeURIComponent(prompt).length < 7000;
        localStorage.setItem(AI_PENDING, JSON.stringify({ ask, date, app, at: Date.now() }));
        $('.ai-step2', m).hidden = false;
        aiBack = readBack;
        window.open(withQ ? a[3] + encodeURIComponent(prompt) : a[3], '_blank');
        const copied = await Promise.race([copying, new Promise((r) => setTimeout(() => r(false), 800))]);
        toast(withQ ? `${a[1]}에 질문을 넣어 열었어요` : copied ? `질문을 복사했어요. ${a[1]}에 붙여넣어 보내세요` : `${a[1]}을(를) 열었어요`);
      };
    });
  }
  let aiBack = null; // 답을 기다리는 창이 열려 있으면 그 칸에 읽어 넣음
  // AI 앱에 다녀오면 붙여넣기 창을 다시 열어 줌
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (sheetOpen) { if (aiBack) aiBack(); return; }
    const p = loadPending();
    if (p && p.app !== 'direct' && Date.now() - p.at < 3600 * 1000) openAiSheet(p.date);
  });

  /* ───────── 아래에서 올라오는 창 ───────── */
  const wrap = $('#m-sheet-wrap');
  const sheet = $('#m-sheet');
  let sheetOpen = false;
  function openSheet(html, init) {
    flushEdit();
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
    flushEdit();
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

  const REPEATS = [['none', '반복 안 함'], ['daily', '매일'], ['weekdays', '평일 (월~금)'], ['weekly', '매주'], ['biweekly', '격주'], ['monthly', '매월'], ['yearly', '매년'], ['lunar', '매년 (음력)']];
  function repeatFrom(key, date, cur) {
    if (key === 'keep') return cur;
    if (key === 'none') return null;
    const until = cur && cur.until ? { until: cur.until } : {};
    if (key === 'weekdays') return Object.assign({ freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] }, until);
    if (key === 'biweekly' && repeatKeyOf(cur) === 'biweekly') return cur; // 그대로 뒀으면 요일도 그대로
    if (key === 'weekly' || key === 'biweekly') return Object.assign({ freq: 'weekly', interval: key === 'biweekly' ? 2 : 1, days: [parseYmd(date).getDay()] }, until);
    return Object.assign({ freq: key, interval: 1 }, until);
  }
  function repeatKeyOf(r) {
    if (!r) return 'none';
    if (r.freq === 'weekly' && r.interval === 2 && r.days && r.days.length === 1) return 'biweekly';
    if (r.interval && r.interval !== 1) return 'keep';
    if (r.freq === 'weekly') return !r.days ? 'keep' : r.days.length === 1 ? 'weekly' : r.days.join(',') === '1,2,3,4,5' ? 'weekdays' : 'keep';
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
      <input class="big" name="title" placeholder="${isNew ? '무엇을 하나요?' : '제목'}" value="${esc(ev.title || '')}">
      ${isNew ? '<p class="t-parsed" hidden></p>' : ''}
      <div class="seg mode-seg">${MODES.map(([k, l]) => `<button type="button" data-mode="${k}">${l}</button>`).join('')}</div>
      <div class="f-row"><label><span class="date-lbl">날짜</span> <input type="date" name="date" value="${ev.date || ui.date}"></label>
        <label class="end-date" hidden>끝나는 날 <input type="date" name="endDate" value="${ev.endDate || shiftYmd(ev.date || ui.date, 1)}"></label></div>
      <div class="qchips">
        <button type="button" class="qchip" data-qday="0">오늘</button>
        <button type="button" class="qchip" data-qday="1">내일</button>
        <button type="button" class="qchip" data-qday="7">다음 주</button>
        <button type="button" class="qchip" data-qdur="30">30분</button>
        <button type="button" class="qchip" data-qdur="60">1시간</button>
        <button type="button" class="qchip" data-qdur="120">2시간</button>
      </div>
      <label class="row multi-time" hidden><input type="checkbox" name="multiTime" ${multi && ev.start ? 'checked' : ''}> 시작·끝 시각도 정하기</label>
      <div class="f-row times" hidden><label>시작 <input type="time" name="start" value="${ev.start || '09:00'}" step="300"></label>
        <label>끝 <input type="time" name="end" value="${ev.end || '10:00'}" step="300"></label></div>
      <div class="loc-box"><label>장소 <input name="location" value="${esc(ev.location || '')}" placeholder="어디서? (예: 강남역)" autocomplete="off"></label>
        <div class="loc-sug"></div></div>
      <div class="color-box"><span class="lbl">색</span><div class="colors"></div></div>
      <details class="adv more-f" ${ev.repeat || ev.memo || ev.dday ? 'open' : ''}><summary>반복 · 메모 · D-day${ev.repeat ? ` <span class="pill">↻ ${esc(K.repeatLabel(ev.repeat, ev.seriesDate || ev.date || ui.date))}</span>` : ''}</summary>
        <label>반복 <select name="repeat">${repeatOptions(ev.repeat, ev.seriesDate || ev.date || ui.date)}</select></label>
        <label>메모 <textarea name="memo" rows="3" placeholder="준비물, 링크 등">${esc(ev.memo || '')}</textarea></label>
        <label class="dd-tog"><input type="checkbox" name="dday" ${ev.dday ? 'checked' : ''}> D-day로 오늘 화면 위에 보이기</label>
        <div class="dd-opts" ${ev.dday ? '' : 'hidden'}>
          <label>보일 때 <select name="ddFrom">${DD_FROM.map(([v, l]) => `<option value="${v}" ${(ev.dday && ev.dday.from != null ? ev.dday.from : 30) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="dd-tog"><input type="checkbox" name="ddSince" ${ev.dday && ev.dday.since ? 'checked' : ''}> 지난 날도 세기 (D+100)</label>
        </div>
      </details>
      ${isNew || focusOn('ev', ev.id) ? '' : '<button class="btn wide fc-start" data-act="focus">▶ 집중 시작</button>'}
      ${isNew || !RD ? '' : `${RD.linked(state, 'event', ev.id, ev.date).slice(0, 3).map((r) => `<button type="button" class="btn wide" data-rec="${esc(r.id)}">기록: ${esc(RD.titleOf(r, RD.typeOf(state, r.type)))}</button>`).join('')}<button type="button" class="btn wide" data-act="record">기록 쓰기</button>`}
      <div class="sheet-actions">
        ${isNew ? '' : '<button class="btn danger" data-act="del">삭제</button>'}
        <span class="sp"></span>
        <button class="btn ghost" data-close>취소</button>
        <button class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      f('dday').onchange = () => { $('.dd-opts', m).hidden = !f('dday').checked; };
      const rw = $('[data-act="record"]', m);
      if (rw) rw.onclick = () => { closeSheet(); REC.write({ link: { kind: 'event', id: ev.id, date: ev.date, title: ev.title } }); };
      for (const b of $$('[data-rec]', m)) b.onclick = () => { closeSheet(); REC.openRecord(b.dataset.rec); };
      for (const b of $$('[data-qday]', m)) b.onclick = () => { f('date').value = shiftYmd(todayStr(), +b.dataset.qday); refresh(); };
      for (const b of $$('[data-qdur]', m)) b.onclick = () => {
        if (mode === 'allday') setMode('time');
        const st = toMin(f('start').value || '09:00') || 9 * 60;
        f('end').value = toHM(Math.min(st + (+b.dataset.qdur), 23 * 60 + 59));
      };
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
        const r = P.parse(v, { baseDate: f('date').value || ui.date, smallHourPm: state.settings.smallHour !== 'am', defaultMinutes: newDur() });
        if (!(r.hasDate || r.hasTime || r.location || r.repeat || r.endDate) || !r.title) return;
        const got = [];
        f('title').value = r.title;
        if (r.date) { f('date').value = r.date; got.push(shortDate(r.date)); }
        if (r.endDate) { f('endDate').value = r.endDate; setMode('multi'); got.push(`~${shortDate(r.endDate)}`); }
        if (r.start) {
          if (mode === 'multi') f('multiTime').checked = true; else mode = 'time';
          f('start').value = r.start; f('end').value = r.end || toHM(Math.min(toMin(r.start) + newDur(), 23 * 60 + 59));
          refresh();
          got.push(`${f('start').value}–${f('end').value}`);
        }
        // 날짜(또는 반복)는 썼는데 시간은 없으면 입력칸과 같이 하루 종일 (3A: 처음 열 때 넣어 둔 시간은 빼기)
        else if ((r.hasDate || r.repeat) && !r.endDate && mode === 'time') { setMode('allday'); got.push('하루 종일'); }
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
        const changes = { title, date, endDate, start, end, location: f('location').value.trim(), color: pick, memo: f('memo').value, repeat: repeatFrom(f('repeat').value, date, curRep), dday: f('dday').checked ? { from: +f('ddFrom').value, since: f('ddSince').checked } : undefined };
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
      const fcb = $('[data-act="focus"]', m);
      if (fcb) fcb.onclick = () => { closeSheet(); startFocus('ev', ev); };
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
      <label>걸리는 시간 <small class="muted">빈 시간에 넣을 때</small> <select name="mins">${TASK_MINS.map(([v, l]) => `<option value="${v}" ${v === taskMins(t) ? 'selected' : ''}>${l}${v === 60 ? ' (기본)' : ''}</option>`).join('')}</select></label>
      <div class="subs-box"><div class="subs-head">세부 항목</div><div class="subs"></div>
        <input name="newsub" placeholder="+ 세부 항목 추가 (입력 후 완료)" enterkeyhint="done"></div>
      <label>메모 <textarea name="memo" rows="3" placeholder="준비물, 링크 등">${esc(t.memo || '')}</textarea></label>
      ${isNew || t.done ? '' : '<button class="btn wide fc-start" data-act="focus">▶ 집중 시작</button>'}
      ${isNew || !RD ? '' : '<button type="button" class="btn wide" data-act="record">기록 쓰기</button>'}
      <div class="sheet-actions">
        ${isNew ? '' : '<button class="btn danger" data-act="del">삭제</button>'}
        <span class="sp"></span>
        <button class="btn ghost" data-close>취소</button>
        <button class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      for (const b of $$('[data-qday]', m)) b.onclick = () => { f('date').value = shiftYmd(todayStr(), +b.dataset.qday); refresh(); };
      for (const b of $$('[data-qdur]', m)) b.onclick = () => {
        if (mode === 'allday') setMode('time');
        const st = toMin(f('start').value || '09:00') || 9 * 60;
        f('end').value = toHM(Math.min(st + (+b.dataset.qdur), 23 * 60 + 59));
      };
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
        const changes = { title, date, mins: +f('mins').value === 60 ? undefined : +f('mins').value, memo: f('memo').value, subs: subs.filter((x) => x.title.trim()), repeat: key === rkey && key !== 'none' ? t.repeat : repeatFrom(key, date || todayStr(), t.repeat || null) };
        closeSheet();
        if (isNew) mutate(`할 일 "${title}" 추가`, (s) => s.tasks.push(Object.assign({ id: uid(), done: false, props: {} }, changes)));
        else mutate('바꿨습니다', (s) => { const x = findTask(s, t.id); if (x) Object.assign(x, changes); });
      };
      const fcb = $('[data-act="focus"]', m);
      if (fcb) fcb.onclick = () => { closeSheet(); startFocus('task', t); };
      const rw = $('[data-act="record"]', m);
      if (rw) rw.onclick = () => { closeSheet(); REC.write({ link: { kind: 'task', id: t.id, date: t.date || todayStr(), title: t.title } }); };
      const del = $('[data-act="del"]', m);
      if (del) del.onclick = () => { closeSheet(); mutate(`할 일 "${t.title}" 삭제`, (s) => { s.tasks = s.tasks.filter((x) => x.id !== t.id); }); };
    });
  }

  /* ───────── 빠른 입력 ───────── */
  const quickIn = $('#m-quick-in');
  const parseText = (v) => {
    const pm = state.settings.smallHour !== 'am';
    const r = P.parse(v, { baseDate: ui.date, smallHourPm: pm, flipSmall: !!ui.quickFlip });
    if (ui.tab === 'tasks' && r.type !== 'task') { r.type = 'task'; if (!r.hasDate) r.date = null; }
    // 오늘·달력 화면에서는 "할일:"로 시작하지 않으면 + 버튼과 같이 보고 있는 날짜의 일정
    else if (ui.tab !== 'tasks' && r.type === 'task' && !r.forcedType) { r.type = 'event'; r.date = r.date || ui.date; }
    return r;
  };
  function updateQuickPreview() {
    const box = $('#m-quick-preview');
    const v = quickIn.value.trim();
    if (!v) { box.hidden = true; ui.quickFlip = false; return; }
    const r = parseText(v);
    const has = (part) => (r.spans || []).some((x) => x.part === part);
    const ign = (part) => (has(part) ? `<button type="button" class="qp-x" data-ign="${part}" aria-label="이 말은 날짜·시간으로 읽지 않기">×</button>` : '');
    const chips = [`<span class="qp ${r.type}">${r.type === 'task' ? '할 일' : '일정'}</span>`];
    const hc = (part) => (has(part) ? 'qpc hit' : 'qpc');
    if (r.date) chips.push(`<span class="${hc('date')}">${esc(r.endDate ? `${shortDate(r.date)}~${shortDate(r.endDate)}` : `${shortDate(r.date)} ${relKo(r.date)}`)}${ign('date')}</span>`);
    if (r.type === 'event') {
      chips.push(`<span class="${hc('time')}">${r.start ? `${r.start}–${r.end}` : '하루 종일'}${r.start ? ign('time') : ''}</span>`);
      if (r.ambiguousHour && r.start) {
        const isPm = toMin(r.start) >= 12 * 60;
        chips.push(`<button type="button" class="qp-flip${r.hourGuessed ? ' guessed' : ''}" data-qflip>${r.hourGuessed ? `${isPm ? '오후로' : '오전으로'} 봤어요 ⇄` : isPm ? '오후 ⇄ 오전' : '오전 ⇄ 오후'}</button>`);
      }
    }
    if (r.location) chips.push(`<span class="qpc hit">@${esc(r.location)}${ign('location')}</span>`);
    else if (r.type === 'event') chips.push('<span class="qpc ghost">@장소</span>');
    if (r.repeat) chips.push(`<span class="qpc hit">↻ ${esc(K.repeatLabel(r.repeat, r.date || todayStr()))}${ign('repeat')}</span>`);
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
    const qf = $('[data-qflip]', box);
    if (qf) {
      qf.onpointerdown = (e) => e.stopPropagation();
      qf.onclick = (e) => { e.stopPropagation(); ui.quickFlip = !ui.quickFlip; updateQuickPreview(); };
    }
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
    if (opts.aiItem) {
      let az = $('#m-ai-drop');
      if (!az) {
        az = document.createElement('div');
        az.id = 'm-ai-drop';
        az.innerHTML = '<span class="x" aria-hidden="true">✨</span><small>AI에게 묻기</small>';
        document.body.appendChild(az);
      }
      az.classList.remove('hot');
      void az.offsetWidth;
      az.classList.add('show');
    }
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
    const az = drag.aiItem && $('#m-ai-drop');
    if (az && az.classList.contains('show')) {
      const r = az.getBoundingClientRect();
      if (Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) < 56) return { type: 'ai' };
    }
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
      const col = el.closest('.d-col');
      return { type: 'time', date: col ? col.dataset.date : ui.date, min, col };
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
    const az = $('#m-ai-drop');
    if (az) az.classList.toggle('hot', !!t && t.type === 'ai');
    drag.ghost.classList.toggle('cancel', !!t && t.type === 'cancel');
    let ind = $('.d-drop');
    if (t && t.type === 'time') {
      const cols = t.col || $('.d-cols');
      if (ind && ind.parentNode !== cols) { ind.remove(); ind = null; }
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
        : t.type === 'ai' ? '놓으면 AI에게 이 일정 묻기'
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
    const az = $('#m-ai-drop');
    if (az) az.classList.remove('show', 'hot');
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
    if (back) return;
    if (d.target.type === 'ai') openAiSheet(ui.date, '', d.aiItem);
    else if (d.target.type === 'cancel') { if (d.onCancel) d.onCancel(); }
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
  let syncing = false, syncAgain = false, syncTimer, syncTry = 0;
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
            persist(); // 되돌리기는 다른 기기가 고친 항목을 건너뜀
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
    if (ui.tab === b.dataset.tab && ui.tab === 'day') { goHome(); return; }
    if (ui.tab === b.dataset.tab) main.scrollTop = 0;
    ui.tab = b.dataset.tab;
    localStorage.setItem(TAB_KEY, ui.tab);
    main.scrollTop = 0;
    ui.scrolledFor = null;
    render();
  };
  const goToday = () => { setDate(todayStr()); render(); };
  $('#m-today').onclick = goToday;
  $('#m-find').onclick = openSearch;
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

  /* ───────── 기록 (js/records.js) ───────── */
  const REC = RD && RD.create({
    mobile: true, sendsRecords: () => !!KIT() && KIT().scope().rec, state: () => state, mutate, toast, eventsOn, render,
    open: (html, init) => openSheet(html, init),
    close: closeSheet,
    openItem(kind, id, date) {
      const x = kind === 'task' ? findTask(state, id) : (date && eventsOn(date).find((e) => e.id === id)) || findEvent(state, id);
      if (!x) { toast('지워진 일정이에요'); return; }
      closeSheet();
      if (kind === 'task') openTaskSheet(x); else openEventSheet(x);
    },
  });
  if (!RD) { $('#m-tabs [data-tab="rec"]').hidden = true; if (ui.tab === 'rec') ui.tab = 'day'; }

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
  // 집중 타이머: 1초마다 (화면이 꺼져 있다 돌아와도 시계 기준이라 맞음)
  drawFocus(true);
  setInterval(() => { if (focusGet()) drawFocus(); }, 1000);
  // 하루 마무리: 열 때 · 돌아올 때 · 1분마다
  setTimeout(maybeWrap, 800);
  setInterval(maybeWrap, 60 * 1000);
  document.addEventListener('visibilitychange', () => setTimeout(maybeWrap, 400));
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.MobileApp = { state: () => state, render, undo };
})();
