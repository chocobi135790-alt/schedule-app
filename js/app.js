/* 나의 일정: 대시보드 · 빠른 입력 · 커맨드 바 */
(function () {
  'use strict';

  const P = window.QuickParser;
  const K = window.Korean;
  const S = window.ScheduleSync;
  const ICS = window.ICS;
  const RD = window.ScheduleRecords && S.TRASH_KEYS ? window.ScheduleRecords : null; // 기록 (옛 파일이 캐시에 남아 있으면 기록만 쉼)
  const { pad, ymd, parseYmd, addDays, toHM, toMin, formatDateKo, WD_NAMES } = P.util;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  const STORE_KEY = 'schedule.v1';
  const HOUR_PX = 48;
  const SNAP = 15;
  const COLORS = ['#4c6ef5', '#2f9e44', '#f08c00', '#e03131', '#7048e8', '#0c8599', '#868e96'];
  const PANEL_META = {
    calendar: { name: '달력' },
    timeline: { name: '시간표' },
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
  // 새 아이콘 (index.html #app-icons): 이름, 색
  const icSvg = (name, color) => `<svg class="ic ic-p ic-duo" style="--p:${color}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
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
    return { showHolidays: true, lunar: 'some', weekStart: 0, dayStartHour: 8, dayEnd: 22, wrapHour: 21, focusMins: 25, newDur: 60, theme: 'system', smallHour: 'am', notify: 10, notifyExtra: [], nowLine: false, ranges: [], rangeButtons: null, startRange: null, myLayouts: [] };
  }

  // 처음 여는 사람은 빈 상태로 시작 (예시는 Ctrl+K → "예시 데이터 넣기")
  function emptyState() {
    return {
      version: 1, events: [], tasks: [],
      props: defaultProps(), templates: [], settings: defaultSettings(), layout: presetLayout('기본'),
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
    if (S.clean) S.clean(s); // 색·아이디 등에 숨은 코드 거르기 (백업 파일·동기화 모두 여기를 지남)
    s.events = Array.isArray(s.events) ? s.events : [];
    s.tasks = Array.isArray(s.tasks) ? s.tasks : [];
    s.notes = Array.isArray(s.notes) ? s.notes : [];
    if (!Array.isArray(s.props)) s.props = defaultProps();
    if (!Array.isArray(s.templates)) s.templates = [];
    s.settings = Object.assign(defaultSettings(), s.settings || {});
    if (RD) RD.fill(s);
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
    if (!(tl.days >= 1 && tl.days <= 14)) tl.days = 1;
    s.layout = { panels };
    return s;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalize(JSON.parse(raw));
    } catch (e) { /* 손상된 데이터는 무시하고 빈 상태로 시작 */ }
    return normalize(emptyState());
  }

  let state = load();
  const ui = {
    selectedDate: todayStr(),
    viewMonth: todayStr().slice(0, 7),
    taskFilter: 'all',
    tlScroll: null,
    quickType: null,
    screen: 'plan', // 'plan' 일정 | 'records' 기록
    openTasks: new Set(), // 세부 항목을 펼친 할 일
    fill: null, // 빈 시간에 넣기 제안 { date, items: [{ id, start, end, why }] } — 넣기 전엔 저장 안 함
  };

  /* 되돌리기 기록: 바뀐 부분만, 새로고침해도 남음 (js/sync.js undoLog) */
  const undoLog = S.undoLog ? S.undoLog(localStorage, state, normalize) : null; // 옛 sync.js가 캐시에 남아 있으면 되돌리기만 쉼

  // 일정을 먼저, 되돌리기 기록은 그다음. 저장하지 못하면 false
  function persist() {
    if (undoLog) return undoLog.save(state);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); return true; } catch (e) { return false; }
  }
  function save() {
    const saved = persist();
    if (!saved) toast('저장 공간이 부족합니다. 백업을 내보낸 뒤 휴지통을 비워 주세요');
    syncSoon();
    return saved;
  }

  // opts.noTrash: 일정↔할 일 바꾸기처럼 지운 게 아니면 휴지통에 넣지 않음
  function mutate(label, fn, opts = {}) {
    const before = JSON.parse(JSON.stringify(state));
    fn(state);
    const now = Date.now();
    // 지운 일정·할 일은 휴지통으로
    const removed = opts.noTrash ? [] : S.removedItems(before, state);
    if (removed.length) state.trash = (S.trimTrash || ((l) => l.slice(0, 300)))([...removed.map((r) => Object.assign(r, { at: now })), ...state.trash]);
    S.stamp(before, state, now);
    if (undoLog) undoLog.add(before, state);
    const saved = save();
    render();
    if (label && saved) toast(label, true);
    return saved;
  }

  function undo() {
    const r = undoLog && undoLog.undo(state);
    if (!r) { toast('되돌릴 작업이 없습니다'); return; }
    state = normalize(state);
    const saved = save();
    render();
    if (saved) toast(!r.done ? '다른 기기에서 고쳐서 그대로 뒀어요' : r.skipped ? `되돌렸습니다. 다른 기기에서 고친 ${r.skipped}개는 그대로 뒀어요` : '되돌렸습니다');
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
          ${p.options.map((o) => `<button type="button" class="ochip ${on.includes(o.id) ? 'on' : ''}" data-o="${o.id}" style="--c:${o.color}">${esc(o.label)}</button>`).join('') || '<span class="muted-s">선택지가 없습니다 (설정 → 내 분류)</span>'}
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

  /* ───────── 하루 루틴 (예전 이름: 템플릿) ───────── */
  // skip: 넣지 않을 일정 번호 (겹치는 것 빼고 넣기)
  function applyTemplate(tid, date, skip = []) {
    const tpl = state.templates.find((t) => t.id === tid);
    if (!tpl) return;
    const items = tpl.items.filter((_, i) => !skip.includes(i));
    if (!items.length) { toast('넣을 일정이 없습니다'); return; }
    mutate(`"${tpl.name}"을 ${formatDateKo(date)}에 넣었습니다 (${items.length}개)`, (s) => {
      for (const it of items) s.events.push(Object.assign(JSON.parse(JSON.stringify(it)), { id: uid(), date }));
    });
  }

  function saveDayAsTemplate(date, name) {
    const items = timedOn(date).map((e) => ({
      title: e.title, start: e.start, end: e.end, location: e.location || '', color: e.color, memo: e.memo || '',
      props: JSON.parse(JSON.stringify(e.props || {})),
    }));
    if (!items.length) { toast('이 날에는 시간이 정해진 일정이 없습니다'); return null; }
    const id = uid();
    mutate(`"${name}" 루틴을 저장했습니다 (${items.length}개)`, (s) => s.templates.push({ id, name, items }));
    return id;
  }

  // 루틴 한 줄 그림: 6시~24시 막대 위에 일정
  function routineBar(items) {
    const pos = (hm) => clamp((toMin(hm) - 360) / (18 * 60) * 100, 0, 100);
    return `<div class="rt-bar">${items.map((i) => {
      const l = pos(i.start), r = pos(i.end || i.start);
      return `<i style="left:${l}%;width:${Math.max(r - l, 2.5)}%;--c:${i.color || COLORS[0]}" title="${esc(`${i.start}–${i.end} ${i.title}`)}">${r - l >= 16 ? esc(i.title) : ''}</i>`;
    }).join('')}</div><div class="rt-hours"><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div>
      <p class="rt-list">${items.slice().sort((a, b) => toMin(a.start) - toMin(b.start)).map((i) => `<span><i style="--c:${i.color || COLORS[0]}"></i>${esc(i.start)} ${esc(i.title)}</span>`).join('')}</p>`;
  }

  // 루틴을 고치다 "저장"을 안 누르고 창을 닫거나 다른 곳으로 가면, 고친 것을 저장하고 나감 ("취소"만 버림)
  let leaveEdit = null;
  function flushEdit() { const f = leaveEdit; leaveEdit = null; if (f) f(); }
  function templatesUI(box, onDone) {
    let mode = null; // { kind: 'apply' | 'edit', id }
    let readDraft = () => {}; // 화면의 칸을 임시본으로
    const startEdit = (id) => {
      const t = state.templates.find((x) => x.id === id);
      if (!t) { mode = null; toast('다른 기기에서 지운 루틴이에요'); return; }
      const base = JSON.parse(JSON.stringify({ name: t.name, items: t.items }));
      mode = { kind: 'edit', id, base, name: base.name, items: base.items.slice(), from: base.items.map((_, i) => i) };
    };
    const shortD = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
    const overlapsOf = (t, date) => {
      const ex = timedOn(date);
      return t.items.map((it) => ex.filter((e) => toMin(e.start) < toMin(it.end || it.start) && toMin(it.start) < toMin(e.end || e.start)));
    };
    const draw = () => {
      leaveEdit = null; readDraft = () => {};
      const date = ui.selectedDate;
      // 고치는 사이 다른 기기에서 지운 루틴도, 고치던 것이 안 사라지게 계속 보임
      const tpls = state.templates.slice();
      if (mode && mode.kind === 'edit' && !tpls.some((t) => t.id === mode.id)) tpls.push({ id: mode.id, name: mode.base.name, items: mode.base.items });
      box.innerHTML = `
        ${tpls.length && box.classList.contains('tpl-box') ? '<p class="rt-intro">자주 반복하는 하루를 저장해 두고, 다른 날에 한 번에 넣어요.</p>' : ''}
        ${tpls.map((t) => {
          const open = mode && mode.id === t.id ? mode.kind : '';
          let extra = '';
          if (open === 'apply') {
            const ov = overlapsOf(t, date);
            const n = ov.filter((x) => x.length).length;
            extra = `<div class="rt-pop">
              <b>${formatDateKo(date)}에 넣을까요?</b>
              <ul>${t.items.map((it, i) => `<li class="${ov[i].length ? 'ov' : ''}">${esc(it.start)}–${esc(it.end)} ${esc(it.title)}${ov[i].length ? ` <span class="warn">⚠ "${esc(ov[i][0].title)}"와 겹쳐요</span>` : ''}</li>`).join('')}</ul>
              ${n ? `<label class="check"><input type="checkbox" name="skip" checked> 겹치는 ${n}개는 빼고 넣기</label>` : ''}
              <div class="rt-btns"><button class="btn sm" data-act="cancel">취소</button><button class="btn sm primary" data-act="do-apply">넣기</button></div>
            </div>`;
          } else if (open === 'edit') {
            extra = `<div class="rt-pop">
              <label class="field"><span>루틴 이름</span><input type="text" name="rname" value="${esc(mode.name)}"></label>
              <div class="rt-items">${mode.items.map((it, i) => `<div class="rt-item" data-i="${i}">
                <input type="time" name="s" value="${esc(it.start)}" aria-label="시작"><span>–</span><input type="time" name="e" value="${esc(it.end)}" aria-label="끝">
                <input type="text" name="t" value="${esc(it.title)}" aria-label="제목"><button class="ox" data-act="rm" title="빼기" aria-label="빼기">×</button></div>`).join('')}</div>
              <button class="btn sm ghost" data-act="add-item">＋ 일정 하나 더</button>
              <div class="rt-btns"><button class="btn sm" data-act="cancel">취소</button><button class="btn sm primary" data-act="save-edit">저장</button></div>
            </div>`;
          }
          return `<div class="rt-card" data-id="${t.id}">
            <div class="rt-head"><b>${esc(t.name)}</b><span class="muted-s">일정 ${t.items.length}개</span><span class="spacer"></span>
              <button class="btn sm primary" data-act="apply" title="${shortD(date)}에 넣기">넣기</button>
              <button class="btn sm" data-act="edit">수정</button>
              <button class="btn sm ghost danger" data-act="del">삭제</button></div>
            ${routineBar(open === 'edit' ? mode.items : t.items)}
            ${extra}
          </div>`;
        }).join('')}
        ${tpls.length ? `<div class="rt-new">
          <button class="btn sm" data-act="save-day">＋ ${shortD(date)} 시간표를 루틴으로 저장</button>
          <button class="btn sm" data-act="blank">＋ 빈 루틴 만들기</button>
        </div>` : `<div class="rt-empty">
          <p>아직 루틴이 없어요. 시간표에 하루를 만들어 두고 저장하면 돼요.</p>
          <button class="btn primary" data-act="save-day">＋ ${shortD(date)} 시간표를 루틴으로 저장</button>
          <button class="btn sm ghost" data-act="blank">빈 루틴부터 만들기</button>
        </div>`}`;

      for (const card of $$('.rt-card', box)) {
        const id = card.dataset.id;
        const t = tpls.find((x) => x.id === id);
        $('[data-act="apply"]', card).onclick = () => { flushEdit(); mode = { kind: 'apply', id }; draw(); };
        $('[data-act="edit"]', card).onclick = () => { flushEdit(); startEdit(id); draw(); };
        $('[data-act="del"]', card).onclick = () => { readDraft(); mutate(`"${t.name}" 루틴을 삭제했습니다`, (s) => { s.templates = s.templates.filter((x) => x.id !== id); }); if (mode && mode.id === id) mode = null; draw(); };
        const cancel = $('[data-act="cancel"]', card);
        if (cancel) cancel.onclick = () => { mode = null; draw(); };
        const doApply = $('[data-act="do-apply"]', card);
        if (doApply) doApply.onclick = () => {
          const skipBox = $('[name="skip"]', card);
          const ov = overlapsOf(t, ui.selectedDate);
          const skip = skipBox && skipBox.checked ? ov.map((x, i) => (x.length ? i : -1)).filter((i) => i >= 0) : [];
          applyTemplate(id, ui.selectedDate, skip);
          mode = null;
          if (onDone) onDone(); else draw();
        };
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
          mutate(`"${d.name}" 루틴을 고쳤습니다`, (s) => {
            const x = s.templates.find((y) => y.id === id);
            const r = x && S.mergeRoutine ? S.mergeRoutine(d.base, d, x) : { name: d.name, items: d.items };
            r.items = r.items.slice().sort((p, q) => toMin(p.start) - toMin(q.start));
            if (x) Object.assign(x, r); else s.templates.push(Object.assign({ id }, r)); // 그사이 다른 기기에서 지웠으면 다시 넣음
          });
        };
        if (d) leaveEdit = () => { readDraft(); if (d.name !== d.base.name || JSON.stringify(d.items) !== JSON.stringify(d.base.items)) keepEdit(); };
        const addItem = $('[data-act="add-item"]', card);
        if (addItem) addItem.onclick = () => {
          readDraft();
          const last = d.items[d.items.length - 1];
          const st0 = last ? Math.min(toMin(last.end || last.start), 23 * 60) : 9 * 60;
          d.items.push({ title: '새 일정', start: toHM(st0), end: toHM(Math.min(st0 + 60, 24 * 60 - 1)), color: COLORS[d.items.length % COLORS.length], location: '', memo: '', props: {} });
          d.from.push(-1);
          draw();
        };
        for (const rm of $$('[data-act="rm"]', card)) rm.onclick = () => {
          const i = +rm.closest('.rt-item').dataset.i;
          readDraft();
          d.items.splice(i, 1); d.from.splice(i, 1);
          draw();
        };
        const saveEdit = $('[data-act="save-edit"]', card);
        if (saveEdit) saveEdit.onclick = () => { keepEdit(); mode = null; draw(); };
      }
      $('[data-act="save-day"]', box).onclick = () => {
        const id = saveDayAsTemplate(ui.selectedDate, `${shortD(ui.selectedDate)} 루틴`);
        if (id) { flushEdit(); startEdit(id); draw(); }
      };
      $('[data-act="blank"]', box).onclick = () => {
        flushEdit();
        const id = uid();
        mutate('새 루틴을 만들었습니다', (s) => s.templates.push({ id, name: '새 루틴', items: [{ title: '아침 운동', start: '07:00', end: '08:00', color: COLORS[1], location: '', memo: '', props: {} }] }));
        startEdit(id); draw();
      };
    };
    draw();
  }

  function openTemplates() {
    openModal('<h3>🗓 하루 루틴</h3><div class="tpl-box"></div><div class="modal-actions"><span class="spacer"></span><button class="btn" data-act="close">닫기</button></div>', (m) => {
      m.classList.add('wide', 'tpl-modal');
      templatesUI($('.tpl-box', m), closeModal);
      $('[data-act="close"]', m).onclick = closeModal;
    }, { focus: false });
  }

  /* ───────── 설정 ───────── */

  function propsUI(box) {
    const draw = () => {
      box.innerHTML = `
        ${state.props.map((p, i) => `
          <div class="prop-card" data-i="${i}">
            <div class="prop-head">
              <input class="pname" type="text" value="${esc(p.name)}" aria-label="분류 이름">
              <select class="ptype" aria-label="종류">${Object.entries(PROP_TYPES).map(([k, v]) => `<option value="${k}" ${k === p.type ? 'selected' : ''}>${v}</option>`).join('')}</select>
              <button class="nav-btn" data-mv="-1" ${i === 0 ? 'disabled' : ''} title="위로">↑</button>
              <button class="nav-btn" data-mv="1" ${i === state.props.length - 1 ? 'disabled' : ''} title="아래로">↓</button>
              <button class="btn sm ghost danger" data-act="del">삭제</button>
            </div>
            ${p.type === 'select' || p.type === 'multi' ? `
              <div class="opt-edit">
                ${p.options.map((o, j) => `
                  <span class="opt-pill" data-j="${j}">
                    <button class="odot" style="--c:${o.color}" title="색 변경" aria-label="색 변경"></button>
                    <input class="olabel" type="text" value="${esc(o.label)}" aria-label="선택지 이름">
                    <button class="ox" title="선택지 삭제" aria-label="선택지 삭제">×</button>
                  </span>`).join('')}
                <button class="btn sm ghost" data-act="addopt">+ 선택지</button>
              </div>` : ''}
          </div>`).join('')}
        <button class="btn sm" data-act="addprop">＋ 분류 추가</button>`;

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
        $('[data-act="del"]', card).onclick = () => change(`"${state.props[i].name}" 분류를 삭제했습니다`, (s) => { s.props.splice(i, 1); });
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
        s.props.push({ id: uid(), name: '새 분류', type: 'select', options: [{ id: uid(), label: '선택지 1', color: COLORS[0] }] });
      });
    };
    draw();
  }

  // 설정: 왼쪽 목록 + 오른쪽 한 줄씩 (이름·설명 왼쪽, 고르는 것 오른쪽)
  const SETTINGS_PAGES = [
    ['fav', '⭐', '자주 쓰는 것', '가장 많이 바꾸는 설정만 모았어요'],
    ['screen', '🎨', '화면', '밝기, 시간표 기간, 화면 배치'],
    ['date', '🕒', '날짜·시간', '공휴일, 음력, 한 주의 시작, 오전·오후 없이 쓴 1~6시'],
    ['notify', '🔔', '알림', '일정이 시작하기 전에 알려 줘요'],
    ['props', '🏷', '내 분류', '일정·할 일에 붙이는 꼬리표예요. 예: 업무·개인, 중요도'],
    ['routines', '🗓', '하루 루틴', '자주 반복하는 하루를 저장해 두고 한 번에 넣어요'],
    ['data', '💾', '저장·같이 쓰기', '파일로 저장, 폰·PC 같이 쓰기, 다른 캘린더와 주고받기'],
    ['ai', '✨', 'AI', 'AI 도우미를 어떻게 쓸지 정해요'],
  ];
  const SETTINGS_ALIAS = { display: 'date', templates: 'routines' };
  // 설정 화면 아이콘: 왼쪽 목록과 같은 모양·색 (index.html #app-icons)
  const PAGE_IC = { fav: ['star', '#e69500'], screen: ['palette', '#e64980'], date: ['clock', '#4c6ef5'], notify: ['bell', '#fa5252'], props: ['tag', '#12b886'], routines: ['repeat', '#228be6'], data: ['save', '#37b24d'], ai: ['ai', '#7950f2'] };
  const PAGE_ROWS = {
    fav: ['theme', 'smallHour', 'notify', 'startRange', 'aiMode', 'resetAll'],
    screen: ['theme', 'rangeBtns', 'startRange', 'layout', 'dayStartHour', 'nowLine'],
    date: ['showHolidays', 'lunar', 'weekStart', 'smallHour', 'dayEnd', 'newDur', 'focusMins'],
    notify: ['notify', 'notifyPerm', 'wrapHour'],
  };
  // 찾기용: 줄 이름과 비슷한 말
  const ROW_META = {
    theme: ['화면 밝기', '어둡게 다크 모드 테마 밝게 색 색깔 바탕'],
    smallHour: ['오전·오후 없이 쓴 1~6시', '3시 오전 오후 새벽 1~6시 빠른 입력'],
    resetAll: ['전체 설정 초기화', '초기화 처음 기본값 되돌리기 리셋 설정 지우기'],
    notify: ['일정 시작 전 알림', '알림 미리 시간 추가 하루 전 2시간 전'],
    startRange: ['처음 켤 때 시간표 기간', '시작 하루 주 기간'],
    aiMode: ['AI 쓰는 방법', '무료 ChatGPT 키 Claude'],
    rangeBtns: ['기간 버튼 고르기·만들기', '하루 3일 주 평일 주말 주말빼기 2주 보기 기간'],
    layout: ['화면 배치', '패널 순서 너비 달력 시간표 할 일'],
    dayStartHour: ['시간표를 열면 보이는 시각', '시작 시각 아침'],
    nowLine: ['지금 시각 빨간 줄', '현재 시각 선'],
    showHolidays: ['공휴일 보이기', '대체공휴일 빨간 날'],
    lunar: ['음력 날짜', '음력 1일 15일'],
    weekStart: ['한 주는 무슨 요일부터', '일요일 월요일 주 시작'],
    focusMins: ['집중 시간', '집중 타이머 뽀모도로 포커스 25분'],
    newDur: ['새 일정 기본 길이', '일정 길이 기본 시간 1시간 30분 2시간 새 일정 시간표 클릭'],
    wrapHour: ['하루 마무리', '저녁 정리 마무리 남은 할 일 내일로 한 줄 일기 회고'],
    dayEnd: ['하루 끝 시간', '저녁 밤 잠 몇 시까지 너무 많아요 넘쳐요 빈 시간'],
    notifyPerm: ['컴퓨터 알림', '알림 허용 권한'],
  };
  const PAGE_WORDS = {
    props: '태그 우선순위 중요도 항목 꼬리표 분류 색 색깔 라벨 카테고리',
    routines: '루틴 템플릿 하루 반복 저장 넣기',
    data: '백업 저장 파일 동기화 같이 폰 휴대폰 GitHub 토큰 ics 구글 네이버 아웃룩 캘린더 휴지통 되살리기 삭제 지운 지우기 내보내기 보내기 가져오기 불러오기 옮기기',
    ai: 'AI 키 Claude ChatGPT Gemini 무료 브리핑 모델',
  };

  // 찾았는데 아직 없는 설정: 없다고 알려 주기 (폰과 같은 말)
  const MISSING_SETTINGS = [
    ['글자 글씨 폰트 크게 확대', '글자 크기 설정은 아직 없어요. Ctrl + 마우스 휠(또는 Ctrl +)로 화면을 크게 볼 수 있어요'],
    ['언어 영어 English 일본어', '지금은 한국어만 있어요'],
    ['시간대 타임존 해외 시차', '컴퓨터에 맞춰 둔 시간대를 그대로 써요 (따로 바꾸는 설정은 아직 없어요)'],
    ['비밀번호 잠금 로그인 계정', '로그인·잠금은 없어요. 일정은 이 컴퓨터의 브라우저에만 저장돼요'],
  ];
  function missingSetting(q) {
    const hit = MISSING_SETTINGS.find(([w]) => w.toLowerCase().split(' ').some((x) => x.includes(q) || q.includes(x)));
    return hit ? hit[1] : '';
  }

  // 알림 시간: 기본 + 내가 추가한 것
  const BASE_LEADS = [5, 10, 15, 30, 60];
  const leadList = () => [...new Set([...BASE_LEADS, ...(state.settings.notifyExtra || [])])].sort((a, b) => a - b);
  function leadText(m) {
    if (m % 1440 === 0) return m === 1440 ? '하루 전' : `${m / 1440}일 전`;
    if (m % 60 === 0) return `${m / 60}시간 전`;
    if (m > 60) return `${Math.floor(m / 60)}시간 ${m % 60}분 전`;
    return `${m}분 전`;
  }
  // 설정만 처음으로 (만든 기간·배치·추가한 알림 시간, 일정·할 일·분류·루틴은 남김)
  function resetAllSettings() {
    mutate('설정을 처음 상태로 되돌렸습니다', (s) => {
      const keep = { ranges: s.settings.ranges, myLayouts: s.settings.myLayouts, notifyExtra: s.settings.notifyExtra };
      s.settings = Object.assign(defaultSettings(), keep);
      s.layout = presetLayout('기본');
    });
    ui.tlScroll = null;
    applyTheme();
  }

  const sRow = (key, label, desc, control) => `<div class="s-row" data-row="${key}"><div class="s-txt"><b>${label}</b>${desc ? `<small>${desc}</small>` : ''}</div><div class="s-ctl">${control}</div></div>`;
  const sSel = (name, opts, val) => `<span class="s-select"><select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></span>`;
  const sTog = (name, on) => `<label class="s-toggle"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span></span></label>`;

  function rowHTML(key) {
    const st = state.settings;
    const ai = window.ScheduleAI && window.ScheduleAI.getMode ? window.ScheduleAI.getMode() : 'free';
    switch (key) {
      case 'theme': return sRow(key, '화면 밝기', '어두운 화면은 밤에 눈이 편해요', sSel('theme', [['system', '컴퓨터 따라'], ['light', '밝게'], ['dark', '어둡게']], st.theme));
      case 'smallHour': return sRow(key, '오전·오후 없이 쓴 1~6시', `예: "3시" → ${st.smallHour === 'am' ? '오전 3:00' : '오후 3:00 (15:00)'} · 치과·회의처럼 낮에 하는 말이 있으면 오후, 기상·공항이면 오전으로 봐요`, sSel('smallHour', [['am', '오전'], ['pm', '오후']], st.smallHour));
      case 'notify': {
        const desc = '이 앱이 열려 있을 때 알려 줘요';
        if (ui.notifyAdding) {
          const extra = st.notifyExtra || [];
          return sRow(key, '일정 시작 전 알림', `${desc}${extra.length ? ` · 내가 추가한 시간: ${extra.map((m) => `<span class="s-chip">${esc(leadText(m))}<button type="button" data-del-lead="${m}" aria-label="${esc(leadText(m))} 빼기">×</button></span>`).join(' ')}` : ''}`,
            `<input type="number" name="leadNum" min="1" max="999" value="2" aria-label="얼마나 전"><span class="s-select"><select name="leadUnit" aria-label="단위"><option value="1">분 전</option><option value="60" selected>시간 전</option><option value="1440">일 전</option></select></span><button class="btn sm primary" data-go="lead-add">추가</button><button class="btn sm" data-go="lead-cancel">취소</button>`);
        }
        return sRow(key, '일정 시작 전 알림', desc, sSel('notify', [[0, '알리지 않음'], ...leadList().map((m) => [m, leadText(m)]), ['add', '＋ 시간 추가하기']], st.notify));
      }
      case 'resetAll': return sRow(key, '전체 설정 초기화', '설정만 처음 상태로 돌려요. 일정·할 일·내 분류·루틴은 그대로예요', ui.resetAsk
        ? '<span class="s-warn">정말 초기화할까요?</span><button class="btn sm danger" data-go="reset-yes">초기화</button><button class="btn sm" data-go="reset-no">취소</button>'
        : '<button class="btn sm" data-go="reset">초기화</button>');
      case 'startRange': return sRow(key, '처음 켤 때 시간표 기간', '"나의 일정"을 눌러 처음 화면으로 갈 때도 이 기간으로 열려요', sSel('startRange', [['', '마지막에 보던 그대로'], ...allRanges().map((r) => [r.id, r.name])], st.startRange || ''));
      case 'aiMode': return sRow(key, 'AI 쓰는 방법', '무료: ChatGPT 같은 AI 사이트를 열어 물어봐요 · 앱 안에서: Claude 키가 있으면 여기서 바로 답하고 일정도 넣어 줘요', sSel('aiMode', [['free', '무료로 (AI 사이트 열기)'], ['key', '앱 안에서 바로 (키 필요)']], ai));
      case 'rangeBtns': return sRow(key, '기간 버튼 고르기·만들기', `지금 버튼: ${rangeButtons().map((r) => esc(r.name)).join(' · ')}`, '<button class="btn sm" data-go="ranges">열기</button>');
      case 'layout': return sRow(key, '화면 배치', '달력·시간표·할 일 칸의 순서와 너비', '<button class="btn sm" data-go="layout">열기</button>');
      case 'dayStartHour': return sRow(key, '시간표를 열면 보이는 시각', '', sSel('dayStartHour', [5, 6, 7, 8, 9, 10].map((h) => [h, `${h}시부터`]), st.dayStartHour));
      case 'nowLine': return sRow(key, '지금 시각 빨간 줄', '시간표에 현재 시각을 선으로 보여 줘요', sTog('nowLine', st.nowLine));
      case 'showHolidays': return sRow(key, '공휴일 보이기', '대체공휴일도 빨간 날로 보여요', sTog('showHolidays', st.showHolidays));
      case 'lunar': return sRow(key, '음력 날짜', K.supportsLunar ? '달력 날짜 옆에 작게 보여요' : '이 브라우저는 음력 계산을 지원하지 않아요', sSel('lunar', [['off', '보이지 않기'], ['some', '1일·15일만'], ['all', '매일']], st.lunar));
      case 'wrapHour': return sRow(key, '하루 마무리', '저녁에 한 번, 남은 할 일을 내일로 넘기고 오늘 한 줄을 남겨요 (남은 할 일이 있을 때만)', sSel('wrapHour', [[0, '끄기'], [19, '저녁 7시'], [20, '저녁 8시'], [21, '저녁 9시'], [22, '밤 10시'], [23, '밤 11시']], st.wrapHour == null ? 21 : st.wrapHour));
      case 'newDur': return sRow(key, '새 일정 기본 길이', '시간표 빈칸을 눌러 바로 쓸 때', sSel('newDur', [[30, '30분'], [60, '1시간'], [90, '1시간 30분'], [120, '2시간']], st.newDur || 60));
      case 'focusMins': return sRow(key, '집중 시간', '일정·할 일에서 "▶ 집중 시작"을 누르면 이만큼 세어요 (이 기기에서만)', sSel('focusMins', [[15, '15분'], [25, '25분'], [45, '45분'], [50, '50분']], st.focusMins || 25));
      case 'dayEnd': return sRow(key, '하루 끝 시간', '이 시각까지를 하루로 봐요 · "너무 많아요"와 빈 시간에 넣기 기준', sSel('dayEnd', [18, 19, 20, 21, 22, 23, 24].map((h) => [h, h === 24 ? '자정' : `${h}시`]), st.dayEnd || 22));
      case 'weekStart': return sRow(key, '한 주는 무슨 요일부터', '달력과 "주" 기간에 적용돼요', sSel('weekStart', [[0, '일요일'], [1, '월요일']], st.weekStart));
      case 'notifyPerm': {
        let desc = '', ctl = '';
        if (!('Notification' in window)) desc = '이 브라우저는 컴퓨터 알림을 지원하지 않아 화면 안에서만 알려요';
        else if (Notification.permission === 'granted') { desc = '허용됨 — 다른 창을 보고 있어도 알려요'; ctl = '<span class="s-ok">✓ 허용됨</span>'; }
        else if (Notification.permission === 'denied') desc = '브라우저에서 막혀 있어요. 주소창 왼쪽 자물쇠에서 허용할 수 있어요';
        else { desc = '허용하면 다른 창을 보고 있어도 알려요'; ctl = '<button class="btn sm" data-go="perm">허용하기</button>'; }
        return sRow(key, '컴퓨터 알림', desc, ctl);
      }
      default: return '';
    }
  }

  function bindRows(box, redraw) {
    const set = (fn) => mutate(null, fn);
    const on = (name, fn) => { const el = $(`[name="${name}"]`, box); if (el) el.onchange = (e) => fn(e.target); };
    on('theme', (t) => { set((s) => { s.settings.theme = t.value; }); applyTheme(); syncSame(box, 'theme', t.value); });
    on('smallHour', (t) => { set((s) => { s.settings.smallHour = t.value; }); redraw(); });
    on('notify', (t) => {
      if (t.value === 'add') { ui.notifyAdding = true; redraw(); const n = $('[name="leadNum"]', box); if (n) { n.focus(); n.select(); } return; }
      set((s) => { s.settings.notify = +t.value; }); syncSame(box, 'notify', t.value);
    });
    const leadNum = $('[name="leadNum"]', box);
    if (leadNum) leadNum.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('[data-go="lead-add"]', box).click(); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.notifyAdding = false; redraw(); } };
    for (const b of $$('[data-del-lead]', box)) b.onclick = () => {
      const m = +b.dataset.delLead;
      set((s) => { s.settings.notifyExtra = (s.settings.notifyExtra || []).filter((x) => x !== m); if (s.settings.notify === m) s.settings.notify = 10; });
      redraw();
    };
    on('startRange', (t) => { set((s) => { s.settings.startRange = t.value || null; }); syncSame(box, 'startRange', t.value); });
    on('aiMode', (t) => { if (window.ScheduleAI && window.ScheduleAI.setMode) window.ScheduleAI.setMode(t.value); });
    on('dayStartHour', (t) => { ui.tlScroll = null; set((s) => { s.settings.dayStartHour = +t.value; }); });
    on('nowLine', (t) => set((s) => { s.settings.nowLine = t.checked; }));
    on('showHolidays', (t) => set((s) => { s.settings.showHolidays = t.checked; }));
    on('lunar', (t) => set((s) => { s.settings.lunar = t.value; }));
    on('weekStart', (t) => set((s) => { s.settings.weekStart = +t.value; }));
    on('dayEnd', (t) => set((s) => { s.settings.dayEnd = +t.value; }));
    on('wrapHour', (t) => set((s) => { s.settings.wrapHour = +t.value; }));
    on('focusMins', (t) => set((s) => { s.settings.focusMins = +t.value; }));
    on('newDur', (t) => set((s) => { s.settings.newDur = +t.value; }));
    for (const b of $$('[data-go]', box)) {
      b.onclick = async () => {
        const go = b.dataset.go;
        if (go === 'ranges') openRanges(() => openSettings('screen'));
        else if (go === 'layout') openLayoutModal();
        else if (go === 'perm') { try { await Notification.requestPermission(); } catch (e) { /* 무시 */ } redraw(); }
        else if (go === 'lead-cancel') { ui.notifyAdding = false; redraw(); }
        else if (go === 'lead-add') {
          const num = Math.round(+$('[name="leadNum"]', box).value);
          const mins = num * +$('[name="leadUnit"]', box).value;
          if (!(num >= 1) || mins > 30 * 1440) { toast('1분에서 30일 사이로 써 주세요'); return; }
          ui.notifyAdding = false;
          set((s) => { const x = s.settings.notifyExtra || []; if (!BASE_LEADS.includes(mins) && !x.includes(mins)) x.push(mins); s.settings.notifyExtra = x.sort((p, q) => p - q); s.settings.notify = mins; });
          toast(`알림: ${leadText(mins)}`);
          redraw();
        }
        else if (go === 'reset') { ui.resetAsk = true; redraw(); }
        else if (go === 'reset-no') { ui.resetAsk = false; redraw(); }
        else if (go === 'reset-yes') { ui.resetAsk = false; resetAllSettings(); redraw(); }
      };
    }
  }
  // 같은 설정이 한 화면에 두 번 있을 때 (자주 쓰는 것) 값 맞추기
  function syncSame(box, name, v) { for (const el of $$(`[name="${name}"]`, box)) el.value = v; }

  function rowsPage(box, key) {
    const draw = () => {
      box.innerHTML = `<div class="s-list">${PAGE_ROWS[key].map(rowHTML).join('')}</div>`;
      bindRows(box, draw);
    };
    draw();
  }

  const SETTINGS_RENDER = {
    fav: (b) => rowsPage(b, 'fav'), screen: (b) => rowsPage(b, 'screen'), date: (b) => rowsPage(b, 'date'), notify: (b) => rowsPage(b, 'notify'),
    props: propsUI, routines: (box) => templatesUI(box, null), data: dataUI, ai: (box) => window.ScheduleAI.settingsUI(box),
  };

  /* 설정 → 저장·같이 쓰기: 하고 싶은 일 3가지 */
  function dataUI(box) {
    let step = 1;
    const backupT = +localStorage.getItem(BACKUP_KEY) || 0;
    const backupOld = !backupT || Date.now() - backupT > 14 * 86400000;
    const draw = () => {
      const c = syncCfg;
      const connected = !!c.token;
      box.innerHTML = `
        <div class="d-card">
          <span class="d-ic">💾</span>
          <div class="d-main"><b>내 일정 파일로 저장해 두기</b>
            <p>컴퓨터를 바꾸거나 브라우저 기록을 지워도 이 파일로 되살릴 수 있어요.</p>
            <p class="${backupOld ? 'warn' : 'muted-s'}">${backupT ? lastBackupText() : '아직 한 번도 저장하지 않았어요'}${backupT && backupOld ? ' — 오래됐어요' : ''}</p>
            <div class="btn-row"><button class="btn sm primary" data-act="export">지금 저장</button><button class="btn sm" data-act="import">저장한 파일 불러오기</button></div>
          </div>
        </div>
        <div class="d-card">
          <span class="d-ic">📱</span>
          <div class="d-main"><b>폰과 PC에서 같이 쓰기</b>
            ${connected ? `
              <p>연결됨 ✓ <span class="muted-s">${esc(c.repo)} · ${esc(syncStatus.text || '')}</span></p>
              <div class="btn-row"><button class="btn sm primary" data-act="sync-now">지금 맞추기</button><button class="btn sm danger" data-act="sync-off">연결 끊기</button></div>` : `
              <p>한 번만 연결하면 어디서 고쳐도 같아져요. 무료 GitHub 계정의 비공개 저장소를 써요 (다른 사람은 못 봐요).</p>
              <div class="wz-steps">${['무료 계정·저장소 만들기', '열쇠 만들기', '붙여넣고 연결'].map((t, i) => `<span class="${step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}">${i + 1}. ${t}</span>`).join('')}</div>
              <div class="wz-body">${step === 1 ? `
                <p>① GitHub에 가입(무료)하고 <b>새 저장소</b>를 만들어요. 이름은 아무거나 (예: <code>my-schedule-data</code>), <b>Private(비공개)</b>를 고르고 <b>Add README</b>를 켜 주세요. 일정만 넣는 저장소로 써요.</p>
                <a class="btn sm" href="https://github.com/new" target="_blank" rel="noopener">GitHub에서 저장소 만들기 ↗</a>` : step === 2 ? `
                <p>② 이 앱이 저장소에 일정을 쓸 수 있게 <b>열쇠(토큰)</b>를 만들어요.</p>
                <ol class="wz-list"><li>아래 버튼으로 열쇠 만드는 화면 열기</li><li>Repository access → <b>Only select repositories</b> → 방금 만든 저장소</li><li>Permissions → <b>Contents</b> → <b>Read and write</b></li><li>맨 아래 <b>Generate token</b> → 나온 <code>github_pat_…</code> 복사</li></ol>
                <a class="btn sm" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">열쇠 만드는 화면 열기 ↗</a>` : `
                <p>③ 저장소 주소와 열쇠를 붙여넣어요. 열쇠는 이 브라우저에만 저장돼요.</p>
                <label class="field"><span>저장소 주소</span><input type="text" name="repo" value="${esc(c.repo || '')}" placeholder="https://github.com/아이디/my-schedule-data" spellcheck="false"></label>
                <label class="field"><span>열쇠 (토큰)</span><input type="password" name="token" value="" placeholder="github_pat_..." autocomplete="off" spellcheck="false"></label>
                <details class="adv"><summary>직접 설정</summary><label class="field"><span>브랜치 (보통 그대로 두세요)</span><input type="text" name="branch" value="${esc(c.branch || 'data')}" spellcheck="false"></label></details>
                <div class="btn-row"><button class="btn sm primary" data-act="sync-save">연결하기</button><span class="sync-msg muted-s"></span></div>`}
              </div>
              <div class="btn-row wz-nav">${step > 1 ? '<button class="btn sm ghost" data-act="prev">‹ 이전</button>' : ''}${step < 3 ? '<button class="btn sm" data-act="next">다음 ›</button>' : ''}</div>`}
          </div>
        </div>
        <div class="d-card">
          <span class="d-ic">📅</span>
          <div class="d-main"><b>구글·네이버 캘린더와 주고받기</b>
            <p>다른 캘린더의 일정을 가져오거나, 내 일정을 보내요. (캘린더 파일 .ics)</p>
            <div class="btn-row"><button class="btn sm" data-act="ics-import">가져오기</button><button class="btn sm" data-act="ics-export">보내기</button></div>
          </div>
        </div>
        <p class="d-foot"><button class="linklike" data-act="trash">🗑 지운 것 되살리기 (휴지통 ${state.trash.length}개)</button></p>`;
      const a = (k, fn) => { const el = $(`[data-act="${k}"]`, box); if (el) el.onclick = fn; };
      a('export', () => { exportBackup(); setTimeout(draw, 50); });
      a('import', importBackup);
      a('trash', () => { closeModal(); openTrash(); });
      a('ics-export', exportICS);
      a('ics-import', importICS);
      a('prev', () => { step--; draw(); });
      a('next', () => { step++; draw(); });
      a('sync-now', async () => { await syncNow(); draw(); });
      a('sync-off', () => { syncCfg = {}; localStorage.removeItem(SYNC_KEY); setSyncStatus('', 'off'); step = 1; draw(); });
      a('sync-save', async () => {
        const f = (n) => $(`[name="${n}"]`, box);
        const repo = f('repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
        const msg = $('.sync-msg', box);
        if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { msg.textContent = '저장소 주소를 확인해 주세요 (예: https://github.com/아이디/my-schedule-data)'; return; }
        if (!f('token').value.trim()) { msg.textContent = '열쇠(토큰)를 붙여넣어 주세요'; return; }
        const cfg = { repo, branch: f('branch').value.trim() || 'data', token: f('token').value.trim(), path: 'schedule.json' };
        msg.textContent = '확인 중…';
        const my = ++syncTry; // 확인하는 사이 다시 누르면 마지막에 누른 것만 연결
        // 비공개이고 쓸 수 있는 저장소로 확인된 뒤에만 연결 정보를 저장
        try { await S.GitHubStore(cfg).check(); } catch (e) { if (my === syncTry) msg.textContent = `연결 실패: ${syncErrorText(e)}`; return; }
        if (my !== syncTry) return;
        syncCfg = cfg;
        localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
        await syncNow();
        draw();
      });
    };
    draw();
  }

  function openSettings(tab = 'fav') {
    tab = SETTINGS_ALIAS[tab] || tab;
    ui.notifyAdding = false; ui.resetAsk = false;
    if (!SETTINGS_PAGES.some((p) => p[0] === tab)) tab = 'fav';
    openModal(`
      <div class="set-wrap">
        <nav class="set-nav">
          <input type="search" class="set-search" placeholder="설정 찾기" aria-label="설정 찾기">
          ${SETTINGS_PAGES.map(([k, ic, name]) => `<button data-page="${k}"><span class="ic">${ic}</span>${name}</button>`).join('')}
        </nav>
        <div class="set-main">
          <header class="set-head"><h2></h2><p></p></header>
          <div class="set-body"></div>
        </div>
      </div>
      <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">완료</button></div>`, (m) => {
      m.classList.add('wide', 'settings-modal');
      const body = $('.set-body', m);
      const show = (k, flashRow) => {
        flushEdit();
        const page = SETTINGS_PAGES.find((p) => p[0] === k);
        $$('.set-nav [data-page]', m).forEach((b) => b.classList.toggle('on', b.dataset.page === k));
        $('.set-head h2', m).innerHTML = `${icSvg(...PAGE_IC[k])}${esc(page[2])}`;
        $('.set-head p', m).textContent = page[3];
        SETTINGS_RENDER[k](body);
        if (flashRow) {
          const r = $(`[data-row="${flashRow}"]`, body);
          if (r) { r.classList.add('flash'); r.scrollIntoView({ block: 'center' }); }
        }
      };
      for (const b of $$('.set-nav [data-page]', m)) b.onclick = () => { $('.set-search', m).value = ''; show(b.dataset.page); };
      // 설정 찾기: 맞는 줄·화면을 목록으로 → 누르면 그곳으로
      $('.set-search', m).oninput = (e) => {
        flushEdit();
        const q = e.target.value.trim().replace(/\s+/g, '').toLowerCase();
        const has = (words) => words.replace(/\s+/g, '').toLowerCase().includes(q);
        if (!q) { show($('.set-nav .on', m) ? $('.set-nav .on', m).dataset.page : 'fav'); return; }
        const hits = [];
        if (has(ROW_META.resetAll.join(' '))) hits.push(['fav', 'resetAll', '자주 쓰는 것 › 전체 설정 초기화']);
        for (const [k, ic, name] of SETTINGS_PAGES) {
          if (k === 'fav') continue;
          for (const r of PAGE_ROWS[k] || []) {
            const [label, words] = ROW_META[r];
            if (has(label + words)) hits.push([k, r, `${name} › ${label}`]);
          }
          if (has(name + (PAGE_WORDS[k] || ''))) hits.push([k, '', name]);
        }
        $$('.set-nav [data-page]', m).forEach((b) => b.classList.remove('on'));
        $('.set-head h2', m).innerHTML = `${icSvg('search', '#737b88')}찾은 설정`;
        const miss = hits.length ? null : missingSetting(q);
        $('.set-head p', m).textContent = hits.length ? '누르면 그 설정으로 가요' : miss || '맞는 설정이 없어요. 다른 말로 찾아보세요 (예: 다크, 백업, 음력)';
        body.innerHTML = `<div class="s-list">${hits.map(([k, r, l]) => `<button class="s-hit" data-k="${k}" data-r="${r}">${icSvg(...PAGE_IC[k])}${esc(l)}</button>`).join('')}</div>`;
        for (const b of $$('.s-hit', body)) b.onclick = () => { $('.set-search', m).value = ''; show(b.dataset.k, b.dataset.r); };
      };
      $('[data-act="close"]', m).onclick = closeModal;
      show(tab);
    }, { focus: false });
  }

  /* ───────── 기간 (시간표에 한 번에 펼칠 날들) ───────── */
  const BUILTIN_RANGES = [{ id: 'd1', name: '하루', days: 1 }, { id: 'd3', name: '3일', days: 3 }, { id: 'd7', name: '주', days: 7 }];
  const allRanges = () => [...BUILTIN_RANGES, ...(state.settings.ranges || [])];
  const rangeById = (id) => allRanges().find((r) => r.id === id) || null;
  const rangeOfDays = (n) => ({ 1: 'd1', 3: 'd3', 7: 'd7' })[n] || null;
  function rangeButtons() {
    const vis = state.settings.rangeButtons;
    const list = allRanges().filter((r) => !Array.isArray(vis) || vis.includes(r.id));
    return list.length ? list : [BUILTIN_RANGES[0]];
  }
  function currentRange() {
    const tl = timelinePanel() || {};
    return rangeById(tl.range) || rangeById(rangeOfDays(tl.days)) || (tl.days > 1 ? { id: 'x' + tl.days, name: tl.days + '일', days: tl.days } : BUILTIN_RANGES[0]);
  }
  const rangeDesc = (r) => `${r.noWeekend ? '평일만 ' : ''}${r.days}일${r.days === 7 || r.days === 14 || (r.noWeekend && r.days >= 5) ? ' · 주 단위로 넘김' : ''}`;
  // 기간을 바꿈. 4일 넘게 펼치는데 시간표 칸이 좁으면 넓히고 다른 칸을 줄임 (되돌리기 가능)
  function setRange(id) {
    const r = rangeById(id) || BUILTIN_RANGES[0];
    const tl = timelinePanel();
    const widen = r.days > 3 && tl.width < 6;
    mutate(widen ? `"${r.name}" 기간을 위해 시간표를 넓혔습니다` : null, (s) => {
      const p = s.layout.panels.find((x) => x.id === 'timeline');
      p.range = r.id;
      p.days = r.days;
      if (widen) {
        p.width = 6;
        const others = s.layout.panels.filter((x) => x.visible && x.id !== 'timeline');
        for (const o of others) o.width = others.length === 1 ? 6 : 3;
      }
    });
  }
  // 이전·다음으로 넘길 때 갈 날짜
  function rangeShift(side) {
    const r = currentRange();
    const dates = timelineDates();
    const first = parseYmd(dates[0]), last = parseYmd(dates[dates.length - 1]);
    let n = Math.round((last - first) / 86400000) + 1;
    if (r.noWeekend && r.days >= 5) n = 7 * Math.ceil(r.days / 5);
    return ymd(addDays(first, side * n));
  }

  function openRanges(after) {
    let days = 5, noWeekend = true, name = '';
    const autoName = () => (noWeekend ? `평일 ${days}일` : days === 7 ? '한 주' : days === 14 ? '2주' : `${days}일`);
    const draw = (m) => {
      const vis = rangeButtons().map((r) => r.id);
      const start = state.settings.startRange || '';
      m.innerHTML = `
        <h3>기간 고르기·만들기</h3>
        <p class="muted-s" style="margin-top:0">시간표에 한 번에 펼쳐 볼 날들이에요. <b>버튼에 두기</b>를 켠 것만 시간표 위쪽 버튼으로 보여요.</p>
        <div class="s-list">${allRanges().map((r) => sRow(r.id, esc(r.name), `${rangeDesc(r)}${start === r.id ? ' · <b class="s-ok">처음 켤 때 이 기간</b>' : ''}`,
          `${start === r.id ? '' : `<button class="btn sm ghost" data-start="${r.id}">처음 켤 때 이 기간으로</button>`}${r.id.startsWith('d') ? '' : `<button class="btn sm ghost danger" data-del="${r.id}">삭제</button>`}<span class="s-tlabel">버튼에 두기</span>${sTog(`vis-${r.id}`, vis.includes(r.id))}`)).join('')}</div>
        <div class="rng-new">
          <b>＋ 새 기간 만들기</b>
          <div class="s-row"><div class="s-txt"><b>펼칠 날 수</b></div><div class="s-ctl rng-days">${[1, 2, 3, 4, 5, 7, 10, 14].map((n) => `<button class="pill ${n === days ? 'on' : ''}" data-days="${n}">${n}</button>`).join('')}</div></div>
          ${sRow('nw', '주말 빼기', '토·일을 빼고 평일만 보여요', sTog('noWeekend', noWeekend))}
          ${sRow('nm', '이름', '위쪽 버튼에 이 이름으로 보여요', `<input type="text" class="rng-name" value="${esc(name || autoName())}" maxlength="10">`)}
          <div class="btn-row" style="justify-content:flex-end"><button class="btn sm primary" data-act="make">만들어서 바로 보기</button></div>
        </div>
        <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">완료</button></div>`;
      const setS = (fn) => { mutate(null, fn); draw(m); };
      for (const r of allRanges()) {
        const t = $(`[name="vis-${r.id}"]`, m);
        t.onchange = () => setS((s) => {
          const cur = rangeButtons().map((x) => x.id);
          const next = t.checked ? allRanges().map((x) => x.id).filter((id) => cur.includes(id) || id === r.id) : cur.filter((id) => id !== r.id);
          s.settings.rangeButtons = next.length ? next : ['d1'];
        });
      }
      for (const b of $$('[data-start]', m)) b.onclick = () => setS((s) => { s.settings.startRange = b.dataset.start; });
      for (const b of $$('[data-del]', m)) b.onclick = () => {
        const id = b.dataset.del;
        if (currentRange().id === id) setRange('d1');
        setS((s) => {
          s.settings.ranges = (s.settings.ranges || []).filter((r) => r.id !== id);
          if (Array.isArray(s.settings.rangeButtons)) s.settings.rangeButtons = s.settings.rangeButtons.filter((x) => x !== id);
          if (s.settings.startRange === id) s.settings.startRange = null;
        });
      };
      for (const b of $$('[data-days]', m)) b.onclick = () => { days = +b.dataset.days; if (days < 2) noWeekend = false; name = ''; draw(m); };
      $('[name="noWeekend"]', m).onchange = (e) => { noWeekend = e.target.checked; name = ''; draw(m); };
      $('.rng-name', m).oninput = (e) => { name = e.target.value; };
      $('[data-act="make"]', m).onclick = () => {
        const id = 'r' + uid();
        const nm = (name || autoName()).trim().slice(0, 10) || autoName();
        mutate(`"${nm}" 기간을 만들었습니다`, (s) => {
          s.settings.ranges = [...(s.settings.ranges || []), { id, name: nm, days, noWeekend: !!noWeekend }];
          if (Array.isArray(s.settings.rangeButtons)) s.settings.rangeButtons.push(id);
        });
        setRange(id);
        name = '';
        draw(m);
      };
      $('[data-act="close"]', m).onclick = () => { closeModal(); if (after) after(); };
    };
    openModal('', (m) => { m.classList.add('wide'); draw(m); }, { focus: false });
  }

  function goDate(date) {
    ui.screen = 'plan';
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
  const parseText = (v, baseDate = ui.selectedDate, flipSmall = false) => {
    const pm = state.settings.smallHour !== 'am';
    return P.parse(v, { baseDate, smallHourPm: pm, flipSmall });
  };

  /* ───────── 렌더링 ───────── */
  function render() {
    applyTheme();
    const onRec = !!RD && ui.screen === 'records';
    document.body.classList.toggle('on-records', onRec);
    $('#records').hidden = !onRec;
    for (const b of $$('#scr-seg button')) { b.classList.toggle('on', (b.dataset.scr === 'records') === onRec); b.setAttribute('aria-pressed', (b.dataset.scr === 'records') === onRec); }
    if (onRec) { REC.render($('#records')); return; }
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
      ${noteOf(ds) ? `<p class="ag-note" title="하루 마무리에서 남긴 한 줄">“${esc(noteOf(ds).text)}”</p>` : ''}
      ${evRows || taskRows ? evRows + taskRows : '<div class="ag-empty">일정이 없습니다. + 일정으로 추가하세요.</div>'}
    </section>`;
  }

  /* ───────── D-day: 일정에 dday { from: 보일 날(0=항상), since: 지난 날 세기 } ───────── */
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
  function ddayLine() {
    const items = ddayItems();
    if (!items.length) return '';
    const all = !!ui.ddAll;
    const shown = all ? items : items.slice(0, 4);
    return `<div class="dd-line">${shown.map((x) => `<button type="button" class="dd-chip ${x.k === 0 ? 'today' : ''}" data-dd="${x.e.id}" data-date="${x.ds}" style="--c:${x.e.color}" title="${esc(`${x.e.title} · ${formatDateKo(x.ds)}`)}"><i></i>${esc(x.e.title)} <b>${x.lbl}</b></button>`).join('')}${items.length > 4 ? `<button type="button" class="dd-more" data-dd-more>${all ? '접기' : `+${items.length - 4}`}</button>` : ''}<button type="button" class="dd-add" data-dd-add>＋ D-day 더하기</button></div>`;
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

    const ddOn = {};
    for (const x of ddayItems()) if (!x.since) ddOn[x.ds] = ddOn[x.ds] || x.lbl;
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
          <span class="cal-r">${ddOn[ds] ? `<span class="dd-mark">${ddOn[ds]}</span>` : ''}${lunar ? `<span class="lunar" title="음력">${lunar}</span>` : ''}${taskCount ? `<span class="tcount" title="할 일 ${taskCount}개">✓${taskCount}</span>` : ''}</span>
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
      ${ddayLine()}
      <div class="cal">
        <div class="cal-week">${heads}</div>
        <div class="cal-grid">${cells}</div>
      </div>
      ${dayAgenda(ui.selectedDate)}`;

    for (const b of $$('[data-dd]', el)) b.onclick = () => {
      const ds = b.dataset.date;
      goDate(ds);
      const inst = eventsOn(ds).find((x) => x.id === b.dataset.dd) || findEvent(state, b.dataset.dd);
      if (inst) openEventModal(inst);
    };
    const ddm = el.querySelector('[data-dd-more]');
    if (ddm) ddm.onclick = () => { ui.ddAll = !ui.ddAll; render(); };
    const dda = el.querySelector('[data-dd-add]');
    if (dda) dda.onclick = () => openEventModal({ date: todayStr(), start: null, end: null, dday: { from: 30 } }, true);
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
          if (inst) openPeek(inst, chip);
          return;
        }
        ui.selectedDate = ds; ui.tlScroll = null; render();
      };
      cell.ondblclick = (e) => {
        const chip = e.target.closest('.cal-chip');
        if (chip) {
          e.stopPropagation();
          closeFloating();
          const inst = eventsOn(ds).find((x) => x.id === chip.dataset.id);
          if (inst) openEventModal(inst);
          return;
        }
        openEventModal({ date: ds }, true);
      };
      cell.oncontextmenu = (e) => {
        const chip = e.target.closest('.cal-chip');
        if (!chip) return;
        e.preventDefault();
        const inst = eventsOn(ds).find((x) => x.id === chip.dataset.id);
        if (inst) openContextMenu(inst, e.clientX, e.clientY);
      };
      const accepts = (e) => e.dataTransfer.types.includes('text/task') || e.dataTransfer.types.includes('text/event');
      cell.ondragover = (e) => { if (accepts(e)) { e.preventDefault(); cell.classList.add('drop'); } };
      cell.ondragleave = () => cell.classList.remove('drop');
      cell.ondrop = (e) => {
        e.preventDefault();
        endItemDrag();
        const evRaw = e.dataTransfer.getData('text/event');
        if (evRaw) { const d = JSON.parse(evRaw); moveEventByDays(d.id, d.occ, dayDiff(d.from, ds), d.alt || e.altKey); return; }
        const id = e.dataTransfer.getData('text/task');
        if (!id) return;
        mutate(`할 일을 ${formatDateKo(ds)}로 옮겼습니다`, (s) => { const t = findTask(s, id); if (t) t.date = ds; });
      };
      // 달력의 일정을 끌어 다른 날로 옮기기 (휴지통·할 일 목록에 놓으면 삭제·할 일로)
      for (const chip of $$('.cal-chip', cell)) {
        chip.ondragstart = (e) => {
          e.dataTransfer.setData('text/event', JSON.stringify({ id: chip.dataset.id, occ: chip.dataset.occ, from: ds, alt: e.altKey }));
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
  function moveEventByDays(id, occ, delta, copy = false) {
    const inst = instOf(id, occ);
    if (!inst || !delta) return;
    const changes = { date: shiftYmd(inst.date, delta), endDate: isMulti(inst) ? shiftYmd(inst.endDate, delta) : null };
    if (copy) { duplicateEvent(inst, changes); return; }
    const label = `"${inst.title}"을(를) ${formatDateKo(changes.date)}로 옮겼습니다`;
    if (inst.repeat) changeOccurrence(inst, 'one', changes, `${label} (이 날만)`);
    else mutate(label, (s) => { const x = findEvent(s, id); if (x) Object.assign(x, changes); });
  }

  /* 타임라인 (하루 · 3일 · 주) */
  // 보기 전환. 주간 보기인데 패널이 좁으면 타임라인을 넓히고 다른 패널을 줄임 (되돌리기 가능)
  function setTimelineDays(days) { setRange(rangeOfDays(days) || 'd1'); }

  function timelinePanel() { return state.layout.panels.find((p) => p.id === 'timeline'); }

  function timelineDates() {
    const r = currentRange();
    const n = r.days || 1;
    const sel = parseYmd(ui.selectedDate);
    if (r.noWeekend) {
      // 평일만: 5일 이상이면 그 주 월요일부터
      let d = n >= 5 ? addDays(sel, -((sel.getDay() + 6) % 7)) : sel;
      const out = [];
      while (out.length < n) { if (d.getDay() % 6) out.push(ymd(d)); d = addDays(d, 1); }
      return out;
    }
    if (n === 14) {
      const s = addDays(sel, -((sel.getDay() - state.settings.weekStart + 7) % 7));
      return Array.from({ length: 14 }, (_, i) => ymd(addDays(s, i)));
    }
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

  /* ───────── 할 일을 빈 시간에 넣기 (제안만, 넣기 눌러야 일정이 됨) ───────── */
  const TASK_MINS = [[15, '15분'], [30, '30분'], [60, '1시간'], [90, '1시간 30분'], [120, '2시간'], [180, '3시간'], [240, '4시간']];
  const taskMins = (t) => (t && t.mins > 0 ? t.mins : 60);
  const minsText = (m) => `${Math.floor(m / 60) ? `${Math.floor(m / 60)}시간` : ''}${m % 60 ? ` ${m % 60}분` : ''}`.trim();
  // 마감 가까운 것부터, 반복·끝낸 할 일은 뺌
  function fillCandidates(ds) {
    const key = (t) => (t.date ? t.date : '9999-99-99');
    return state.tasks.filter((t) => !t.done && !t.repeat)
      .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  }
  function planFill(ds, skip = []) {
    const items = [];
    const taken = [];
    for (const t of fillCandidates(ds)) {
      if (skip.includes(t.id)) continue;
      if (items.length >= 5) break;
      const len = taskMins(t);
      const slot = freeSlots(ds, 15, 8, dayEndH(), taken).find(([a, b]) => b - a >= len);
      if (!slot) continue;
      const s = slot[0];
      taken.push([s, s + len]);
      const diff = t.date ? Math.round((parseYmd(t.date) - parseYmd(ds)) / 86400000) : null;
      const why = diff == null ? '날짜 없음' : t.date < todayStr() ? '날짜 지남' : diff === 0 ? '이날까지' : `${formatDateKo(t.date).replace(/ \(.\)$/, '')}까지`;
      items.push({ id: t.id, start: toHM(s), end: toHM(s + len), why });
    }
    return items;
  }
  /* ───────── 집중 타이머: 이 기기에만 저장 (schedule.focus), 시계 기준이라 새로 열어도 이어짐 ───────── */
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
    toast(old && !old.done ? `"${old.title}" 집중을 멈추고 새로 시작했어요` : `${m}분 집중 시작 — 아래 막대에서 잠깐 멈추거나 끝낼 수 있어요`);
    drawFocus(true);
    render();
  }
  function endFocus(msg) { focusSet(null); drawFocus(); render(); if (msg) toast(msg); }
  let focusMode = '';
  function drawFocus(force) {
    let bar = $('#focus-bar');
    const f = focusGet();
    document.body.classList.toggle('has-focus', !!f);
    if (!f) { if (bar) bar.remove(); focusMode = ''; return; }
    if (!f.done && focusLeft(f) <= 0) {
      f.done = true; f.n = focusAddCount(); focusSet(f);
      toast(`집중 ${f.mins}분 끝! 오늘 ${f.n}번째예요`);
      if ('Notification' in window && Notification.permission === 'granted') { try { new Notification('집중 끝', { body: `${f.title} · ${f.mins}분 · 오늘 ${f.n}번째`, tag: 'focus' }); } catch (e) { /* 알림 못 띄움 */ } }
      force = true; render();
    }
    if (!bar) { bar = document.createElement('div'); bar.id = 'focus-bar'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); force = true; }
    const mode = f.done ? 'done' : f.paused ? 'paused' : 'run';
    if (force || mode !== focusMode) {
      focusMode = mode;
      bar.className = `focus-bar ${mode}`;
      const task = f.kind === 'task' ? findTask(state, f.id) : null;
      bar.innerHTML = f.done
        ? `<span class="fc-ring fc-check" aria-hidden="true">✓</span><span class="fc-txt"><b>${f.mins}분 집중 끝!</b> ${esc(f.title)} · 오늘 ${f.n}번째</span>
          ${task && !task.done ? '<button type="button" class="btn sm" data-fc="task-done">✓ 할 일 끝냄</button>' : ''}
          <button type="button" class="btn sm" data-fc="again">한 번 더</button><button type="button" class="btn sm" data-fc="close">닫기</button>`
        : `<svg class="fc-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" class="bg"/><circle cx="18" cy="18" r="15" class="fg" pathLength="100"/></svg>
          <span class="fc-txt">${f.paused ? '잠깐 멈춤' : '집중 중'} · <b>${esc(f.title)}</b></span>
          <b class="fc-time"></b><span class="fc-sub">/ ${f.mins}분 · 오늘 ${focusCount() + 1}번째</span>
          <button type="button" class="btn sm" data-fc="pause">${f.paused ? '▶ 다시' : '❚❚ 잠깐'}</button><button type="button" class="btn sm" data-fc="stop">■ 끝</button>`;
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

  /* ───────── 하루 마무리: 저녁에 한 번, 남은 할 일 정리 + 오늘 한 줄 ───────── */
  const WRAP_KEY = 'schedule.wrapShown';
  const noteOf = (ds) => (state.notes || []).find((n) => n.date === ds);
  function wrapLeft(ds) { return state.tasks.filter((t) => !t.done && !t.repeat && t.date && t.date <= ds); }
  function maybeWrap() {
    const h = state.settings.wrapHour == null ? 21 : state.settings.wrapHour;
    const today = todayStr();
    if (!h || new Date().getHours() < h || localStorage.getItem(WRAP_KEY) === today) return;
    if (!$('#modal-root').hidden || !$('#palette-root').hidden) return;
    if (!wrapLeft(today).length) return;
    openWrap();
  }
  function openWrap() {
    const today = todayStr();
    localStorage.setItem(WRAP_KEY, today);
    const nowM = new Date().getHours() * 60 + new Date().getMinutes();
    const evDone = eventsOn(today).filter((e) => !e.start || isMulti(e) || toMin(e.end || e.start) <= nowM).length;
    const doneT = state.tasks.filter((t) => t.done && t.date === today);
    const left = wrapLeft(today);
    const tmr = ymd(addDays(parseYmd(today), 1));
    const first = eventsOn(tmr).filter((e) => e.start && !isMulti(e)).sort((a, b) => toMin(a.start) - toMin(b.start))[0];
    const pick = {}; // 할 일 id → 'tmr' | 'date:YYYY-MM-DD' | 'none' | (없으면 그대로)
    for (const t of left) pick[t.id] = 'tmr';
    const h = state.settings.wrapHour == null ? 21 : state.settings.wrapHour;
    const note = noteOf(today);
    openModal(`
      <div class="wrap-modal">
        <h3>오늘 마무리</h3>
        <p class="muted-s wr-sub">${esc(formatDateKo(today))} · ${h ? `저녁 ${h > 12 ? h - 12 : h}시에 한 번 물어봐요` : '저절로 묻지 않아요'} <button type="button" class="link" data-wr-set>설정에서 변경</button></p>
        <div class="wr-stats"><div><b>${evDone}</b><small>끝낸 일정</small></div><div class="ok"><b>${doneT.length}</b><small>끝낸 할 일</small></div><div class="left"><b>${left.length}</b><small>남은 할 일</small></div></div>
        <ul class="wr-list">
          ${doneT.map((t) => `<li class="done"><span>✓ ${esc(t.title)}</span></li>`).join('')}
          ${left.map((t) => `<li data-wr="${t.id}"><span class="wr-t">${esc(t.title)}${t.date < today ? ` <small>${esc(formatDateKo(t.date).replace(/ \(.\)$/, ''))}부터</small>` : ''}</span>
            <span class="wr-btns"><button type="button" class="btn sm" data-c="tmr">내일로</button><button type="button" class="btn sm" data-c="date">날짜…</button><button type="button" class="btn sm" data-c="none" title="날짜를 빼서 '날짜 없음'으로">빼기</button><input type="date" class="wr-date" hidden></span></li>`).join('')}
        </ul>
        <label class="field"><span>오늘 한 줄</span><input type="text" name="note" maxlength="200" placeholder="오늘 어땠나요?" value="${esc(note ? note.text : '')}"></label>
        <div class="modal-actions">
          <span class="muted-s wr-next">${first ? `내일 첫 일정: ${esc(first.start)} ${esc(first.title)}` : '내일은 아직 일정이 없어요'}</span>
          <span class="spacer"></span>
          <button type="button" class="btn" data-act="later">나중에</button>
          ${RD ? '<button type="button" class="btn" data-act="write">마무리하고 기록 쓰기</button>' : ''}
          <button type="button" class="btn primary" data-act="finish">마무리하고 내일 보기 →</button>
        </div>
      </div>`, (m) => {
      const paint = () => {
        for (const li of $$('[data-wr]', m)) {
          const c = pick[li.dataset.wr] || '';
          for (const b of $$('[data-c]', li)) b.classList.toggle('primary', c === b.dataset.c || (b.dataset.c === 'date' && c.startsWith('date:')));
          const di = $('.wr-date', li);
          di.hidden = !c.startsWith('date:');
          li.classList.toggle('keep', !c);
        }
      };
      for (const li of $$('[data-wr]', m)) {
        const id = li.dataset.wr;
        for (const b of $$('[data-c]', li)) b.onclick = () => {
          const c = b.dataset.c;
          if (c === 'date') { const di = $('.wr-date', li); pick[id] = `date:${di.value || ymd(addDays(parseYmd(today), 2))}`; di.value = pick[id].slice(5); }
          else pick[id] = pick[id] === c ? '' : c; // 한 번 더 누르면 그대로 두기
          paint();
        };
        $('.wr-date', li).onchange = (e) => { if (e.target.value) pick[id] = `date:${e.target.value}`; paint(); };
      }
      paint();
      $('[data-wr-set]', m).onclick = () => { closeModal(); openSettings('notify'); };
      $('[data-act="later"]', m).onclick = closeModal;
      const finish = (then) => {
        const text = $('[name="note"]', m).value.trim();
        const moves = Object.entries(pick).filter(([, c]) => c);
        closeModal();
        const n = moves.length;
        mutate(`오늘 마무리${n ? ` · 할 일 ${n}개 정리` : ''}${text ? ' · 한 줄 남김' : ''}`, (s) => {
          for (const [id, c] of moves) {
            const t = findTask(s, id);
            if (!t) continue;
            t.date = c === 'tmr' ? tmr : c === 'none' ? null : c.slice(5);
          }
          s.notes = (s.notes || []).filter((x) => x.date !== today);
          if (text) s.notes.push({ id: `n${today}`, date: today, text });
        });
        then();
      };
      $('[data-act="finish"]', m).onclick = () => finish(() => goDate(tmr));
      const wr = $('[data-act="write"]', m);
      if (wr) wr.onclick = () => finish(() => REC.write({ date: today, type: RD.DIARY }));
    });
  }

  /* ───────── 오늘 너무 많아요: 남은 시간보다 일정+할 일이 많으면 알려 주고 내일로 ───────── */
  const dayEndH = () => state.settings.dayEnd || 22;
  function dayLoad(ds) {
    const today = todayStr();
    if (ds < today) return null;
    const end = dayEndH() * 60;
    let from = 8 * 60;
    if (ds === today) { const n = new Date(); from = Math.max(from, n.getHours() * 60 + n.getMinutes()); }
    const avail = Math.max(0, end - from);
    const evMin = eventsOn(ds).filter((e) => e.start && !isMulti(e))
      .reduce((a, e) => a + Math.max(0, Math.min(Math.max(toMin(e.end) || 0, toMin(e.start) + 15), end) - Math.max(toMin(e.start), from)), 0);
    const tasks = state.tasks.filter((t) => !t.done && t.date && (ds === today ? t.date <= ds : t.date === ds));
    const taskMin = tasks.reduce((a, t) => a + taskMins(t), 0);
    const over = evMin + taskMin - avail;
    // 내일로 보낼 것: 늦게 정한 것(오늘 것)부터, 날짜 지난 것은 마지막
    const order = tasks.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const suggest = [];
    let freed = 0;
    for (const t of order) { if (freed >= over) break; suggest.push(t.id); freed += taskMins(t); }
    return { ds, avail, evMin, taskMin, tasks, over, suggest, end };
  }
  const overText = (m) => minsText(Math.ceil(m / 10) * 10);
  function moveTasksTomorrow(ids, ds) {
    const next = ymd(addDays(parseYmd(ds), 1));
    ui.overPick = null; ui.overOpen = null;
    mutate(`할 일 ${ids.length}개를 ${formatDateKo(next)}로 옮겼습니다`, (s) => {
      for (const id of ids) { const t = findTask(s, id); if (t) t.date = next; }
    });
  }
  function overCard(dates) {
    if (dates.length !== 1 || ui.overOpen !== dates[0]) return '';
    const L = dayLoad(dates[0]);
    if (!L || L.over < 15) { ui.overOpen = null; return ''; }
    const total = L.evMin + L.taskMin;
    const pct = (m) => (m / total * 100).toFixed(1);
    const pick = ui.overPick;
    const endTxt = L.end >= 24 * 60 ? '자정' : `${L.end / 60}시`;
    return `<div class="tl-overcard" role="dialog" aria-label="하기엔 많아요">
      <div class="oc-head"><b>${dates[0] === todayStr() ? '오늘' : formatDateKo(dates[0])} 하기엔 좀 많아요</b><button type="button" class="x" data-over-close aria-label="닫기">×</button></div>
      <div class="oc-bar" title="일정 · 할 일 · 넘침"><i class="ev" style="width:${pct(Math.min(L.evMin, total))}%"></i><i class="tk" style="width:${pct(Math.max(0, L.taskMin - L.over))}%"></i><i class="ov" style="width:${pct(L.over)}%"></i></div>
      <p class="oc-txt">일정 ${minsText(L.evMin) || '0분'} + 할 일 ${L.tasks.length}개 ${minsText(L.taskMin)} · 남은 시간 ${minsText(L.avail) || '0분'} (${endTxt}까지)</p>
      ${pick ? `<ul class="oc-pick">${L.tasks.map((t) => `<li><label><input type="checkbox" data-over-t="${t.id}" ${pick.includes(t.id) ? 'checked' : ''}> ${esc(t.title)} <small>${minsText(taskMins(t))}${t.date < todayStr() ? ' · 날짜 지남' : ''}</small></label></li>`).join('')}</ul>` : ''}
      <div class="oc-btns">
        ${pick ? `<button type="button" class="btn sm primary" data-over-go ${pick.length ? '' : 'disabled'}>고른 ${pick.length}개 내일로</button>`
          : `<button type="button" class="btn sm primary" data-over-go>할 일 ${L.suggest.length}개 내일로</button><button type="button" class="btn sm" data-over-pick>고르기</button>`}
      </div>
    </div>`;
  }

  function startFill() {
    const ds = ui.selectedDate;
    if (ds < todayStr()) { toast('지난 날에는 넣을 수 없어요. 오늘이나 앞날을 골라 주세요'); return; }
    if (!state.tasks.some((t) => !t.done && !t.repeat)) { toast('넣을 할 일이 없어요'); return; }
    const items = planFill(ds);
    if (!items.length) { toast(`${formatDateKo(ds)}에는 할 일을 넣을 빈 시간이 없어요`); return; }
    ui.fill = { date: ds, items, skip: [] };
    const first = Math.min(...items.map((x) => toMin(x.start)));
    ui.tlScroll = Math.max(0, first / 60 - 1.5) * HOUR_PX;
    render();
  }
  function fillEvent(t, it, ds) {
    return { id: uid(), title: t.title, date: ds, start: it.start, end: it.end, location: '', color: COLORS[1], memo: t.memo || '', props: t.props || {} };
  }
  function acceptFill(ids) {
    const f = ui.fill;
    if (!f) return;
    const pick = f.items.filter((x) => ids.includes(x.id));
    ui.fill = ids.length === f.items.length ? null : Object.assign({}, f, { items: f.items.filter((x) => !ids.includes(x.id)) });
    if (ui.fill && !ui.fill.items.length) ui.fill = null;
    mutate(pick.length > 1 ? `할 일 ${pick.length}개를 빈 시간에 넣었습니다` : `"${(findTask(state, pick[0].id) || {}).title || '할 일'}"을(를) ${pick[0].start}에 넣었습니다`, (st) => {
      for (const it of pick) {
        const t = findTask(st, it.id);
        if (!t) continue;
        st.events.push(fillEvent(t, it, f.date));
        st.tasks = st.tasks.filter((x) => x.id !== it.id);
      }
    }, { noTrash: true });
  }
  function dropFill(id) {
    const f = ui.fill;
    if (!f) return;
    f.items = f.items.filter((x) => x.id !== id);
    f.skip.push(id);
    if (!f.items.length) ui.fill = null;
    render();
  }
  function fillBlocks(ds) {
    const f = ui.fill;
    if (!f || f.date !== ds) return '';
    return f.items.map((it) => {
      const t = findTask(state, it.id);
      if (!t) return '';
      const s = toMin(it.start), e = toMin(it.end);
      return `<div class="tl-prop" data-fill="${it.id}" style="top:${s / 60 * HOUR_PX}px;height:${Math.max((e - s) / 60 * HOUR_PX, 22) - 2}px" title="${esc(t.title)} ${it.start}–${it.end} · ${esc(it.why)} — 제안이에요. 넣기 전엔 아무것도 안 바뀌어요">
        <div class="t">✨ ${esc(t.title)}</div>
        <div class="m">${it.start}–${it.end} · ${esc(it.why)}</div>
        <div class="tp-btns"><button type="button" class="btn sm primary" data-fill-ok="${it.id}">넣기</button><button type="button" class="btn sm" data-fill-no="${it.id}">빼기</button></div>
      </div>`;
    }).join('');
  }
  function fillBar(dates) {
    const f = ui.fill;
    if (!f || !dates.includes(f.date)) return '';
    return `<div class="tl-fillbar" role="status">
      <div class="fb-txt"><b>✨ 할 일 ${f.items.length}개를 빈 시간에 넣어 봤어요</b><small>마감 가까운 것부터 · 넣기 전엔 아무것도 안 바뀌어요</small></div>
      <button type="button" class="btn sm primary" data-fill-all>모두 넣기</button>
      <button type="button" class="btn sm" data-fill-cancel>취소</button>
    </div>`;
  }

  let tlRO = null;
  function fitTimelineHead(el) {
    const ha = el.querySelector('.head-actions');
    if (!ha) return;
    el.classList.remove('tl-compact');
    const room = el.clientWidth - 28;
    if (room > 0 && ha.scrollWidth > room) el.classList.add('tl-compact');
  }
  function renderTimeline(el) {
    const curRange = currentRange();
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
        const pulse = ui.justAddedId && ui.justAddedId === e.id ? ' just-added' : '';
        return `<div class="tl-ev ${n > 3 ? 'compact' : ''} ${stack ? 'stack' : ''}${pulse}${focusOn('ev', e.id) ? ' focusing' : ''}" title="${esc(tip)}" data-id="${e.id}" data-date="${ds}" style="--c:${e.color};top:${top}px;height:${h - 2}px;left:calc(${left}% + 2px);width:calc(${w}% - 4px)${stack ? `;z-index:${2 + col}` : ''}">
          <div class="t">${e.repeat ? '<span class="rp" title="반복">↻</span>' : ''}${esc(e.title)}${focusOn('ev', e.id) ? '<span class="fc-on">● 집중 중</span>' : ''}</div>
          <div class="m"><span class="ev-time">${esc(e.start)}–${esc(e.end)}</span>${e.location ? ` · ${esc(e.location)}` : ''}</div>
          ${h >= 62 ? `<div class="pc">${propChips(e)}</div>` : ''}
          <div class="resize" title="끌어서 길이 조절"></div>
        </div>`;
      }).join('');
      // 하루 보기에서 1시간 이상 빈 시간대(08:00~22:00) 표시 — 누르면 바로 그 시간에 추가
      let gaps = '';
      if (n === 1) {
        const timed = instances[ds].filter((e) => e.start && !isMulti(e))
          .map((e) => [toMin(e.start), Math.max(toMin(e.end || e.start) || toMin(e.start) + 60, toMin(e.start) + 15)])
          .sort((a, b) => a[0] - b[0]);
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
              gaps += `<button type="button" class="tl-gap" data-gap-s="${toHM(gStart)}" data-gap-e="${toHM(Math.min(gStart + 60, gEnd))}" style="top:${gStart / 60 * HOUR_PX}px;height:${diff / 60 * HOUR_PX}px" title="${toHM(gStart)}–${toHM(gEnd)} 빈 시간 (눌러서 일정 추가)"><span>＋ ${lbl}</span></button>`;
            }
          }
        }
      }
      return `<div class="tl-col ${ds === today ? 'is-today' : ''}" data-date="${ds}">${ui.fill && ui.fill.date === ds ? '' : gaps}${blocks}${fillBlocks(ds)}${ds === today && state.settings.nowLine ? `<div class="tl-now" style="top:${nowTop}px"></div>` : ''}</div>`;
    }).join('');

    const hasAllday = dates.some((ds) => instances[ds].some((e) => !e.start || isMulti(e)));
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
      const totalMin = instances[date].filter((e) => e.start && !isMulti(e))
        .reduce((acc, e) => acc + Math.max(0, (toMin(e.end) || (toMin(e.start) + 60)) - toMin(e.start)), 0);
      const totalLbl = totalMin ? `총 ${Math.floor(totalMin / 60) ? `${Math.floor(totalMin / 60)}시간` : ''}${totalMin % 60 ? ` ${totalMin % 60}분` : ''}`.trim() : '';
      const load = dayLoad(date);
      const overLbl = load && load.over >= 15 ? `<button type="button" class="tl-over ${ui.overOpen === date ? 'on' : ''}" data-act="over" title="일정 + 할 일이 남은 시간보다 많아요 (눌러서 보기)">⚠ ${overText(load.over)} 넘쳐요</button>` : '';
      title = `<h2>${formatDateKo(date)}</h2>${rel ? `<span class="sub">${rel}</span>` : ''}${hol ? `<span class="sub hol">${esc(hol)}</span>` : ''}${totalLbl ? `<span class="tl-total" title="이날 일정 총 시간">${totalLbl}</span>` : ''}${overLbl}`;
    } else {
      const a = parseYmd(dates[0]), b = parseYmd(dates[n - 1]);
      title = `<h2>${a.getMonth() + 1}월 ${a.getDate()}일 – ${a.getMonth() === b.getMonth() ? '' : `${b.getMonth() + 1}월 `}${b.getDate()}일</h2>`;
    }

    const routineSvg = `<svg class="ic-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
    el.innerHTML = `
      <header class="panel-head">
        ${title}
        <div class="head-actions">
          <div class="seg" role="group" aria-label="기간">
            ${rangeButtons().map((r) => `<button data-range="${r.id}" class="${curRange.id === r.id ? 'on' : ''}" title="${esc(rangeDesc(r))}">${esc(r.name)}</button>`).join('')}<button class="seg-add" data-act="ranges" title="기간 고르기·만들기" aria-label="기간 고르기·만들기">＋</button>
          </div>
          <span class="s-select rng-pick" title="기간"><select data-rng-pick aria-label="기간">${(rangeButtons().some((r) => r.id === curRange.id) ? rangeButtons() : [curRange, ...rangeButtons()]).map((r) => `<option value="${esc(r.id)}" ${curRange.id === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}<option value="__more">＋ 기간 고르기·만들기…</option></select></span>
          <button class="nav-btn" data-act="tpl" title="하루 루틴 넣기·만들기" aria-label="하루 루틴">${routineSvg}<span class="lbl">루틴</span></button>
          <span class="nav-group">
            <button class="nav-btn" data-act="prev" title="이전 (←)">‹</button>
            <button class="nav-btn" data-act="today">오늘</button>
            <button class="nav-btn" data-act="next" title="다음 (→)">›</button>
          </span>
        </div>
      </header>
      ${dayHeads}
      ${overCard(dates)}
      ${fillBar(dates)}
      <div class="allday-wrap${hasAllday ? '' : ' empty'}"><div class="allday" style="--n:${n}"><span class="label">종일</span>${alldayCols}</div></div>
      <div class="tl-scroll">
        <div class="tl-grid">${hours}<div class="tl-cols" style="--n:${n}">${cols}</div></div>
      </div>`;

    for (const b of $$('[data-range]', el)) b.onclick = () => setRange(b.dataset.range);
    el.querySelector('[data-act="ranges"]').onclick = () => openRanges();
    const pick = el.querySelector('[data-rng-pick]');
    pick.onchange = () => { if (pick.value === '__more') { pick.value = curRange.id; openRanges(); } else setRange(pick.value); };
    // 칸이 좁아 위쪽 줄이 넘치면: 기간은 둥근 값 하나, 루틴은 아이콘으로
    fitTimelineHead(el);
    if (tlRO) tlRO.disconnect();
    if (window.ResizeObserver) { tlRO = new ResizeObserver(() => requestAnimationFrame(() => fitTimelineHead(el))); tlRO.observe(el); }
    el.querySelector('[data-act="tpl"]').onclick = openTemplates;
    el.querySelector('[data-act="prev"]').onclick = () => goDate(n === 1 ? ymd(addDays(parseYmd(date), -1)) : rangeShift(-1));
    el.querySelector('[data-act="next"]').onclick = () => goDate(n === 1 ? ymd(addDays(parseYmd(date), 1)) : rangeShift(1));
    dwellFlip(el.querySelector('[data-act="prev"]'));
    dwellFlip(el.querySelector('[data-act="next"]'));
    el.querySelector('[data-act="today"]').onclick = () => goDate(todayStr());
    for (const b of $$('.tl-day', el)) b.onclick = () => { ui.selectedDate = b.dataset.date; render(); };
    for (const a of $$('.allday-ev', el)) {
      a.onclick = (e) => { e.stopPropagation(); openPeek(getInst(a.dataset.date, a.dataset.id), a); };
      a.ondblclick = (e) => { e.stopPropagation(); closeFloating(); openEventModal(getInst(a.dataset.date, a.dataset.id)); };
      a.oncontextmenu = (e) => { e.preventDefault(); openContextMenu(getInst(a.dataset.date, a.dataset.id), e.clientX, e.clientY); };
    }
    // 너무 많아요
    const ovb = el.querySelector('[data-act="over"]');
    if (ovb) ovb.onclick = () => { ui.overOpen = ui.overOpen === date ? null : date; ui.overPick = null; render(); };
    const ovx = el.querySelector('[data-over-close]');
    if (ovx) ovx.onclick = () => { ui.overOpen = null; ui.overPick = null; render(); };
    const ovp = el.querySelector('[data-over-pick]');
    if (ovp) ovp.onclick = () => { ui.overPick = dayLoad(date).suggest.slice(); render(); };
    for (const c of $$('[data-over-t]', el)) c.onchange = () => {
      const id = c.dataset.overT;
      ui.overPick = c.checked ? [...ui.overPick, id] : ui.overPick.filter((x) => x !== id);
      render();
    };
    const ovg = el.querySelector('[data-over-go]');
    if (ovg) ovg.onclick = () => moveTasksTomorrow(ui.overPick || dayLoad(date).suggest, date);
    // 빈 시간에 넣기 제안: 날짜가 화면에서 벗어나면 접음
    if (ui.fill && !dates.includes(ui.fill.date)) ui.fill = null;
    for (const b of $$('[data-fill-ok]', el)) b.onclick = (e) => { e.stopPropagation(); acceptFill([b.dataset.fillOk]); };
    for (const b of $$('[data-fill-no]', el)) b.onclick = (e) => { e.stopPropagation(); dropFill(b.dataset.fillNo); };
    for (const p of $$('.tl-prop', el)) p.onclick = () => openTaskModal(findTask(state, p.dataset.fill));
    const fAll = el.querySelector('[data-fill-all]');
    if (fAll) fAll.onclick = () => acceptFill(ui.fill.items.map((x) => x.id));
    const fNo = el.querySelector('[data-fill-cancel]');
    if (fNo) fNo.onclick = () => { ui.fill = null; render(); };
    for (const g of $$('.tl-gap', el)) {
      g.onclick = (e) => {
        e.stopPropagation();
        if (e.detail === 0) openInline(g.closest('.tl-col').dataset.date, toMin(g.dataset.gapS), Math.min(toMin(g.dataset.gapS) + newDur(), toMin(g.dataset.gapE) + 60));
      };
    }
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
        if (ui.inline) { inlineToModal(); return; }
        const s = minuteAt(e.clientY);
        openEventModal({ date: ds, start: toHM(s), end: toHM(Math.min(s + newDur(), 24 * 60 - 1)) }, true);
      };
      // 빈 곳을 위아래로 끌면 그 시간 범위로 새 일정 (마우스·펜. 터치는 스크롤이 우선)
      col.onpointerdown = (e) => {
        if (e.button !== 0 || e.pointerType === 'touch' || e.target.closest('.tl-ev, .tl-inline')) return;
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
          if (!ghost) {
            // 한 번 클릭 → 누른 자리에 바로 쓰기 (점선 빈 시간 칸 위도 누른 자리)
            if (!cancel) openInline(ds, a, a + newDur());
            return;
          }
          ghost.remove();
          if (!cancel) openInline(ds, s, en);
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
          const copy = d.alt || e.altKey;
          if (isMulti(inst)) { moveEventByDays(d.id, d.occ, dayDiff(inst.date, ds), copy); return; }
          const st0 = minuteAt(e.clientY);
          const len = inst.start ? Math.max(toMin(inst.end) - toMin(inst.start), SNAP) : 60;
          const changes = { date: ds, start: toHM(st0), end: toHM(Math.min(st0 + len, 24 * 60 - 1)) };
          if (copy) { duplicateEvent(inst, changes); return; }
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

    drawInline(el, true);

    // 일정 블록: 끌어서 시간·날짜 이동 (위아래 끝에 대면 저절로 넘어가고, 좌우 끝에 대고 있으면 이전·다음 기간으로,
    // 달력 칸에 놓으면 그 날 같은 시간으로), 아래 가장자리로 길이 조절, 클릭하면 편집
    for (const block of $$('.tl-ev', el)) {
      block.ondblclick = (e) => {
        e.stopPropagation();
        closeFloating();
        const ev = getInst(block.dataset.date, block.dataset.id);
        if (ev) openEventModal(ev);
      };
      block.oncontextmenu = (e) => {
        e.preventDefault();
        const ev = getInst(block.dataset.date, block.dataset.id);
        if (ev) openContextMenu(ev, e.clientX, e.clientY);
      };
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
  /* ───────── 시간표 바로 쓰기: 빈칸 한 번 클릭 → 입력칸, Enter 저장 · Esc 취소 · 밖을 누르면 (글이 있으면) 저장 ───────── */
  const newDur = () => state.settings.newDur || 60;
  function openInline(date, s, e) {
    s = clamp(s, 0, 24 * 60 - SNAP);
    e = clamp(Math.max(e, s + SNAP), s + SNAP, 24 * 60 - 1);
    closeFloating();
    ui.inline = { date, s, e, text: '' };
    drawInline(document, true);
  }
  function inlineParts(text) {
    // "@장소"는 장소로 (제목 뒤에 쓴 @부터 끝까지)
    const at = text.lastIndexOf('@');
    if (at > 0 && text.slice(at + 1).trim()) return { title: text.slice(0, at).trim(), location: text.slice(at + 1).trim() };
    return { title: text.trim(), location: '' };
  }
  function closeInline() {
    ui.inline = null;
    for (const x of $$('.tl-inline')) x.remove();
  }
  function saveInline() {
    const it = ui.inline;
    if (!it) return;
    const p = inlineParts(it.text || '');
    closeInline();
    if (!p.title) return;
    const id = uid();
    markJustAdded(id);
    mutate(`${formatDateKo(it.date)} ${toHM(it.s)}에 "${p.title}" 추가`, (st) => st.events.push({
      id, title: p.title, date: it.date, start: toHM(it.s), end: toHM(it.e), location: p.location, color: COLORS[0], memo: '',
      props: {}, repeat: null, exdates: [],
    }));
  }
  function inlineToModal() {
    const it = ui.inline;
    if (!it) return;
    const p = inlineParts(it.text || '');
    closeInline();
    openEventModal({ date: it.date, start: toHM(it.s), end: toHM(it.e), title: p.title, location: p.location }, true);
  }
  function drawInline(root, focus) {
    for (const x of $$('.tl-inline')) x.remove();
    const it = ui.inline;
    if (!it) return;
    const col = $(`.tl-col[data-date="${it.date}"]`, root === document ? document : root);
    if (!col) { ui.inline = null; return; }
    const box = document.createElement('div');
    box.className = 'tl-inline';
    box.style.top = `${it.s / 60 * HOUR_PX}px`;
    box.style.height = `${Math.max((it.e - it.s) / 60 * HOUR_PX - 2, 24)}px`;
    box.innerHTML = `<span class="ti-time">${toHM(it.s)}–${toHM(it.e)}</span><input type="text" class="ti-in" placeholder="제목 · @장소" aria-label="${toHM(it.s)} 새 일정 제목" autocomplete="off">`;
    if ((it.e - it.s) / 60 * HOUR_PX < 36) box.classList.add("short");
    col.appendChild(box);
    const inp = $('.ti-in', box);
    inp.value = it.text || '';
    inp.oninput = () => { if (ui.inline) ui.inline.text = inp.value; };
    inp.onkeydown = (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter') { ev.preventDefault(); saveInline(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeInline(); }
      else if (ev.key === 'Tab') { ev.preventDefault(); inlineToModal(); }
    };
    // 밖을 누르면: 글이 있으면 저장, 없으면 닫기 (다른 창으로 잠깐 간 것은 그대로 둠)
    inp.onblur = () => setTimeout(() => {
      if (!ui.inline || !box.isConnected || document.activeElement === inp || !document.hasFocus()) return;
      if ((ui.inline.text || '').trim()) saveInline(); else closeInline();
    }, 0);
    if (focus) {
      const sc = col.closest('.tl-scroll');
      if (sc) {
        const top = box.offsetTop, bottom = top + box.offsetHeight;
        if (top < sc.scrollTop + 8) sc.scrollTop = Math.max(0, top - 40);
        else if (bottom > sc.scrollTop + sc.clientHeight - 8) sc.scrollTop = bottom - sc.clientHeight + 40;
      }
      inp.focus({ preventScroll: true });
    }
  }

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
    const pageWord = () => { const r = currentRange(); return r.days === 7 && !r.noWeekend ? ['지난주', '다음 주'] : r.days === 1 ? ['전날', '다음 날'] : [`이전 ${r.name}`, `다음 ${r.name}`]; };

    const flip = (side) => {
      ui.selectedDate = currentRange().days === 1 ? ymd(addDays(parseYmd(ui.selectedDate), side)) : rangeShift(side);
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
      const aiD = $('#ai-drawer');
      const aiB = $('#btn-ai'), onAiB = inRect(aiB, x, y);
      const toAi = onAiB || !!(aiD && !aiD.hidden && inRect(aiD, x, y));
      if (aiD) aiD.classList.toggle('drop-over', toAi);
      aiB.classList.toggle('drop-over', onAiB);
      if (toAi) { drop = 'ai'; setEdge(0); ghost.classList.add('to-remove'); freeGhost(x, y, '놓으면 AI에게 물어보기'); return; }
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
      $$('#ai-drawer, #btn-ai').forEach((x) => x.classList.remove('drop-over'));
      document.body.classList.remove('tl-moving');
      endItemDrag();
    };
    function onUp(upEv) {
      cleanup();
      if (!moved) { openPeek(ev, block); return; }
      if (drop === 'trash') { render(); deleteEventByDrag(ev); return; }
      if (drop === 'task') { eventToTask(ev); return; }
      if (drop === 'ai') { render(); window.ScheduleAI.attach('event', ev.id, ev.date); return; }
      let changes = null;
      if (drop && drop.kind === 'time' && (drop.date !== ev.date || drop.ns !== s0)) {
        changes = { date: drop.date, start: toHM(drop.ns), end: toHM(Math.min(drop.ns + dur, 24 * 60 - 1)) };
      } else if (drop && drop.kind === 'day' && drop.date !== ev.date) {
        changes = { date: drop.date };
      }
      if (!changes) { render(); if (!drop && pages) toast('옮기지 않았습니다'); return; }
      // Alt+드래그: 이동 대신 복제
      if ((e0 && e0.altKey) || (upEv && upEv.altKey)) {
        duplicateEvent(ev, changes);
        return;
      }
      markJustAdded(ev.id);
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
          <button class="btn sm fill-btn" data-act="fill" title="마감 가까운 할 일부터 ${esc(formatDateKo(ui.selectedDate))} 빈 시간에 넣어 보기 (넣기 전엔 안 바뀜)">✨ 빈 시간에 넣기</button>
          <div class="seg">
            <button data-f="all" class="${ui.taskFilter === 'all' ? 'on' : ''}">전체</button>
            <button data-f="day" class="${ui.taskFilter === 'day' ? 'on' : ''}">선택한 날</button>
          </div>
        </div>
      </header>
      <div class="task-add"><input type="text" placeholder="할 일 추가" aria-label="할 일 추가"></div>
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
            ${t.mins && !t.done ? `<span class="tmin" title="걸리는 시간">${minsText(t.mins)}</span>` : ''}
            ${dateChip(t)}
            <button class="x" title="삭제" aria-label="삭제">×</button>
          </li>
          ${open ? subs.map((x) => `<li class="sub-row ${x.done ? 'done' : ''}" data-task="${t.id}" data-sub="${x.id}">
            <input type="checkbox" ${x.done ? 'checked' : ''} aria-label="세부 항목 완료"><span>${esc(x.title)}</span></li>`).join('') : ''}`;
        }).join('') || `<li class="task-empty">${ui.taskFilter === 'day' ? '이 날짜의 할 일이 없습니다' : '할 일이 없습니다'}</li>`}
      </ul>
      <div class="task-hint">할 일을 달력이나 시간표로 끌어다 놓을 수 있습니다</div>`;

    for (const b of $$('.seg button', el)) b.onclick = () => { ui.taskFilter = b.dataset.f; render(); };
    $('[data-act="fill"]', el).onclick = startFill;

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
  function markJustAdded(id) {
    ui.justAddedId = id;
    clearTimeout(ui._justTimer);
    ui._justTimer = setTimeout(() => { ui.justAddedId = null; }, 900);
  }

  function duplicateEvent(ev, overrides = {}) {
    if (!ev) return;
    const newId = uid();
    const copy = Object.assign(JSON.parse(JSON.stringify(ev)), overrides, { id: newId, repeat: null, exdates: [] });
    delete copy.seriesDate;
    markJustAdded(newId);
    mutate(`"${copy.title}"을(를) 복제했습니다`, (s) => { s.events.push(copy); });
  }

  let floatingEl = null, floatingCleanup = null;
  function closeFloating() {
    if (floatingCleanup) { floatingCleanup(); floatingCleanup = null; }
    if (floatingEl) { floatingEl.remove(); floatingEl = null; }
  }

  function placeFloating(box, x, y, preferRight) {
    document.body.appendChild(box);
    const r = box.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = preferRight ? x + 10 : x;
    if (left + r.width > vw - 12) left = Math.max(12, x - r.width - 10);
    let top = y;
    if (top + r.height > vh - 12) top = Math.max(12, vh - r.height - 12);
    box.style.left = `${Math.max(12, left)}px`;
    box.style.top = `${Math.max(12, top)}px`;
  }

  function openPeek(ev, anchorEl) {
    if (!ev) return;
    closeFloating();
    const box = document.createElement('div');
    box.className = 'peek-pop';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', ev.title);
    const when = ev.start ? `${rangeKo(ev.date, ev.endDate)} · ${ev.start}–${ev.end}` : `${rangeKo(ev.date, ev.endDate)} · 종일`;
    const q = encodeURIComponent(ev.location || ev.title);
    box.innerHTML = `
      <div class="peek-top">
        <span class="peek-bar" style="--c:${ev.color}"></span>
        <div class="peek-title">${esc(ev.title)}</div>
        <button type="button" class="peek-close" aria-label="닫기">×</button>
      </div>
      <div class="peek-meta">
        <div class="row">${icSvg('clock', '#4c6ef5')}${esc(when)}</div>
        ${ev.location ? `<div class="row">${icSvg('pin', '#fa5252')}${esc(ev.location)}</div>` : ''}
        ${ev.repeat ? `<div class="row">↻ ${esc(K.repeatLabel(ev.repeat, ev.seriesDate || ev.date))}</div>` : ''}
      </div>
      ${ev.memo ? `<div class="peek-notes">${esc(ev.memo)}</div>` : ''}
      <div class="peek-links">
        ${ev.location ? `<a href="https://map.naver.com/p/search/${q}" target="_blank" rel="noopener">네이버 지도</a><a href="https://map.kakao.com/?q=${q}" target="_blank" rel="noopener">카카오맵</a>` : ''}
        <a href="https://search.naver.com/search.naver?query=${q}" target="_blank" rel="noopener">네이버 검색</a>
        <button type="button" data-act="ai">AI에게 묻기</button>
        ${RD ? `${RD.linked(state, 'event', ev.id, ev.date).slice(0, 3).map((r) => `<button type="button" data-rec="${esc(r.id)}">기록: ${esc(RD.titleOf(r, RD.typeOf(state, r.type)))}</button>`).join('')}<button type="button" data-act="record">기록 쓰기</button>` : ''}
      </div>
      <div class="peek-colors" title="색 빠르게 변경">${COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === ev.color ? 'on' : ''}" style="--c:${c}" aria-label="색 선택"></button>`).join('')}</div>
      <div class="peek-foot">
        <button type="button" class="btn sm fc-start" data-act="focus" ${focusOn('ev', ev.id) ? 'disabled' : ''}>${focusOn('ev', ev.id) ? '● 집중 중' : '▶ 집중 시작'}</button>
        <button type="button" class="btn sm danger" data-act="del">삭제</button>
        <button type="button" class="btn sm ghost" data-act="dup">복제</button>
        <span class="spacer"></span>
        <button type="button" class="btn sm primary" data-act="edit">편집</button>
      </div>`;
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : { right: window.innerWidth / 2, top: 120 };
    placeFloating(box, rect.right, rect.top, true);
    floatingEl = box;

    box.querySelector('.peek-close').onclick = closeFloating;
    box.querySelector('[data-act="edit"]').onclick = () => { closeFloating(); openEventModal(ev); };
    box.querySelector('[data-act="dup"]').onclick = () => { closeFloating(); duplicateEvent(ev); };
    box.querySelector('[data-act="del"]').onclick = () => { closeFloating(); deleteEventByDrag(ev); };
    box.querySelector('[data-act="focus"]').onclick = () => { closeFloating(); startFocus('ev', ev); };
    box.querySelector('[data-act="ai"]').onclick = () => { closeFloating(); if (window.ScheduleAI) { window.ScheduleAI.open(); window.ScheduleAI.attach('event', ev.id, ev.date); } };
    for (const b of $$('[data-rec]', box)) b.onclick = () => { closeFloating(); REC.openRecord(b.dataset.rec); };
    const rw = $('[data-act="record"]', box);
    if (rw) rw.onclick = () => { closeFloating(); REC.write({ link: { kind: 'event', id: ev.id, date: ev.date, title: ev.title } }); };
    for (const cb of $$('.peek-colors button', box)) {
      cb.onclick = () => {
        const c = cb.dataset.c;
        closeFloating();
        if (ev.repeat) changeOccurrence(ev, 'all', { color: c }, '일정 색을 바꿨습니다');
        else mutate('일정 색을 바꿨습니다', (s) => { const x = findEvent(s, ev.id); if (x) x.color = c; });
      };
    }

    const onDown = (e) => { if (!box.contains(e.target)) closeFloating(); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeFloating(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
        e.preventDefault(); closeFloating(); deleteEventByDrag(ev);
      } else if (e.key === 'Enter' || e.key === 'e' || e.key === 'E') {
        if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
        e.preventDefault(); closeFloating(); openEventModal(ev);
      }
    };
    setTimeout(() => {
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey, true);
    }, 0);
    floatingCleanup = () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }

  function openContextMenu(ev, x, y) {
    if (!ev) return;
    closeFloating();
    const box = document.createElement('div');
    box.className = 'ctx-menu';
    box.setAttribute('role', 'menu');
    box.innerHTML = `
      <button type="button" data-act="edit">편집</button>
      <button type="button" data-act="dup">복제</button>
      <button type="button" data-act="tomorrow">${ev.date === todayStr() ? '내일로' : '다음 날로'} 옮기기</button>
      <button type="button" data-act="ai">AI에게 물어보기</button>
      <div class="ctx-sep"></div>
      <div class="ctx-colors">${COLORS.map((c) => `<button type="button" data-c="${c}" style="--c:${c}" aria-label="색 선택"></button>`).join('')}</div>
      <div class="ctx-sep"></div>
      <button type="button" class="danger" data-act="del">삭제</button>`;
    placeFloating(box, x, y, false);
    floatingEl = box;

    box.querySelector('[data-act="edit"]').onclick = () => { closeFloating(); openEventModal(ev); };
    box.querySelector('[data-act="dup"]').onclick = () => { closeFloating(); duplicateEvent(ev); };
    box.querySelector('[data-act="tomorrow"]').onclick = () => { closeFloating(); moveEventByDays(ev.id, ev.date, 1); };
    box.querySelector('[data-act="ai"]').onclick = () => { closeFloating(); if (window.ScheduleAI) { window.ScheduleAI.open(); window.ScheduleAI.attach('event', ev.id, ev.date); } };
    box.querySelector('[data-act="del"]').onclick = () => { closeFloating(); deleteEventByDrag(ev); };
    for (const cb of $$('.ctx-colors button', box)) {
      cb.onclick = () => {
        const c = cb.dataset.c;
        closeFloating();
        if (ev.repeat) changeOccurrence(ev, 'all', { color: c }, '일정 색을 바꿨습니다');
        else mutate('일정 색을 바꿨습니다', (s) => { const x = findEvent(s, ev.id); if (x) x.color = c; });
      };
    }

    const onDown = (e) => { if (!box.contains(e.target)) closeFloating(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeFloating(); } };
    setTimeout(() => {
      window.addEventListener('pointerdown', onDown, true);
      window.addEventListener('keydown', onKey, true);
    }, 0);
    floatingCleanup = () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }

  function describeParse(r) {
    const hit = (part) => (r.spans || []).some((x) => x.part === part);
    const chip = (part, ic, color, text, label) => `<span class="qp-chip${hit(part) ? ' hit' : ''}" data-part="${part}" title="${label}${hit(part) ? ' (쓴 말에서 찾음)' : ''}">${icSvg(ic, color)}${text}</span>`;
    const chips = [];
    if (r.date) chips.push(chip('date', 'cal', '#4c6ef5', esc(r.type === 'event' ? rangeKo(r.date, r.endDate) : formatDateKo(r.date)), '날짜'));
    if (r.type === 'event') {
      chips.push(chip('time', 'clock', '#f08c00', r.start ? `${r.start}–${r.end}` : '종일', '시간'));
      if (r.ambiguousHour && r.start) {
        const isPm = toMin(r.start) >= 12 * 60;
        chips.push(`<button type="button" class="qp-flip${r.hourGuessed ? ' guessed' : ''}" id="qp-flip" title="오전/오후 변경">${r.hourGuessed ? `${isPm ? '오후로' : '오전으로'} 봤어요 ⇄` : isPm ? '오후 ⇄ 오전' : '오전 ⇄ 오후'}</button>`);
      }
    }
    if (r.location) chips.push(chip('location', 'pin', '#fa5252', esc(r.location), '장소'));
    else if (r.type === 'event') chips.push(`<span class="qp-chip ghost" data-part="location" title="@ 뒤에 쓰면 장소로 들어가요">${icSvg('pin', '#adb5bd')}@장소</span>`);
    if (r.repeat) chips.push(chip('repeat', 'repeat', '#228be6', esc(K.repeatLabel(r.repeat, r.date || todayStr())), '반복'));
    return chips.join('');
  }

  function quickParse() {
    const v = $('#quick').value;
    const r = parseText(v, ui.selectedDate, !!ui.quickFlip);
    if (ui.quickType && ui.quickType !== r.type) {
      r.type = ui.quickType;
      if (r.type === 'event' && !r.date) r.date = ui.selectedDate;
    }
    return r;
  }

  function updateQuickPreview() {
    const input = $('#quick');
    const box = $('#quick-preview');
    if (!input.value.trim()) { box.hidden = true; ui.quickType = null; ui.quickFlip = false; return; }
    const r = quickParse();
    box.innerHTML = `
      <div class="qp-row">
        <button class="qp-type ${r.type}" id="qp-type" title="눌러서 종류 변경">${r.type === 'event' ? '일정' : '할 일'}</button>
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
    const flipBtn = $('#qp-flip');
    if (flipBtn) flipBtn.onmousedown = (e) => {
      e.preventDefault();
      ui.quickFlip = !ui.quickFlip;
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
      const newId = uid();
      markJustAdded(newId);
      mutate(`${rangeKo(date, r.endDate)}에 "${title}" 추가`, (s) => s.events.push({
        id: newId, title, date, endDate: r.endDate || null, start: r.start, end: r.end, location: r.location || '', color: COLORS[0], memo: '',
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
    flushEdit();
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
    flushEdit();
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
      <div class="qchips" style="margin:-6px 0 10px">
        <button type="button" class="qchip" data-qday="0">오늘</button>
        <button type="button" class="qchip" data-qday="1">내일</button>
        <button type="button" class="qchip" data-qday="7">다음 주</button>
        <span style="width:6px"></span>
        <button type="button" class="qchip" data-qdur="30">30분</button>
        <button type="button" class="qchip" data-qdur="60">1시간</button>
        <button type="button" class="qchip" data-qdur="90">1시간 30분</button>
        <button type="button" class="qchip" data-qdur="120">2시간</button>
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
      <div class="dd-field">
        <label class="check"><input type="checkbox" name="dday" ${d.dday ? 'checked' : ''}> D-day로 달력 위에 보이기</label>
        <span class="dd-opts" ${d.dday ? '' : 'hidden'}>
          <label>보일 때 <select name="ddFrom">${DD_FROM.map(([v, l]) => `<option value="${v}" ${(d.dday && d.dday.from != null ? d.dday.from : 30) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" name="ddSince" ${d.dday && d.dday.since ? 'checked' : ''}> 지난 날도 세기 (D+100)</label>
        </span>
      </div>
      <label class="field"><span>장소</span><input type="text" name="location" value="${esc(d.location)}" placeholder="어디서? (예: 강남역)"></label>
      <div class="quick-links"><span>바로 찾아보기</span>
        <button type="button" data-link="naver-map">네이버 지도</button>
        <button type="button" data-link="kakao-map">카카오맵</button>
        <button type="button" data-link="naver">네이버 검색</button>
        <button type="button" data-link="google">구글</button>
        <button type="button" data-link="ai" class="ai-link">AI에게 묻기</button>
      </div>
      <div class="field"><span>색</span>${colorPicker(color)}</div>
      ${propFields(d)}
      <label class="field"><span>메모</span><textarea name="memo" placeholder="준비물, 링크 등">${esc(d.memo)}</textarea></label>
      <div class="modal-actions">
        ${isNew ? '' : '<button type="button" class="btn danger" data-act="delete">삭제</button>'}
        <span class="spacer"></span>
        <button type="button" class="btn" data-act="cancel">취소</button>
        <button type="button" class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      for (const b of $$('[data-qday]', m)) {
        b.onclick = () => { f('date').value = shiftYmd(todayStr(), +b.dataset.qday); f('date').dispatchEvent(new Event('change')); };
      }
      for (const b of $$('[data-qdur]', m)) {
        b.onclick = () => {
          f('allday').checked = false; syncAllDay();
          const st = toMin(f('start').value || '09:00') || 9 * 60;
          f('end').value = toHM(Math.min(st + (+b.dataset.qdur), 24 * 60 - 1));
        };
      }
      f('dday').onchange = () => { $('.dd-opts', m).hidden = !f('dday').checked; };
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
          window.ScheduleAI.open(() => `"${title || '이 일정'}" (${when}${loc && KIT().scope().loc ? `, 장소: ${loc}` : ''}) 일정에 대해 알려줘. 장소 정보, 가는 방법, 미리 챙길 것을 짧게 정리해줘.`, true);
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
          dday: f('dday').checked ? { from: +f('ddFrom').value, since: f('ddSince').checked } : undefined,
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
      <div class="field-row">
        <label class="field"><span>걸리는 시간 (빈 시간에 넣을 때)</span>
          <select name="mins">${TASK_MINS.map(([v, l]) => `<option value="${v}" ${v === taskMins(d) ? 'selected' : ''}>${l}${v === 60 ? ' (기본)' : ''}</option>`).join('')}</select>
        </label>
        <label class="check" style="align-self:end"><input type="checkbox" name="done" ${d.done ? 'checked' : ''}> 완료</label>
      </div>
      <div class="field"><span>세부 항목</span>
        <ul class="sub-edit"></ul>
        <input type="text" class="sub-add" placeholder="세부 항목 추가 후 Enter" aria-label="세부 항목 추가">
      </div>
      ${propFields(d)}
      <label class="field"><span>메모</span><textarea name="memo" placeholder="준비물, 링크 등">${esc(d.memo)}</textarea></label>
      <div class="modal-actions">
        ${isNew ? '' : '<button type="button" class="btn danger" data-act="delete">삭제</button>'}
        ${isNew ? '' : '<button type="button" class="btn" data-act="toevent">일정으로 변경</button>'}
        ${isNew || task.done ? '' : '<button type="button" class="btn fc-start" data-act="focus">▶ 집중</button>'}
        ${isNew || !RD ? '' : '<button type="button" class="btn" data-act="record">기록 쓰기</button>'}
        <span class="spacer"></span>
        <button type="button" class="btn" data-act="cancel">취소</button>
        <button type="button" class="btn primary" data-act="save">저장</button>
      </div>`, (m) => {
      const f = (n) => $(`[name="${n}"]`, m);
      const rw = $('[data-act="record"]', m);
      if (rw) rw.onclick = () => { closeModal(); REC.write({ link: { kind: 'task', id: task.id, date: task.date || todayStr(), title: task.title } }); };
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
          mins: +f('mins').value === 60 ? undefined : +f('mins').value,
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
      const fcb = $('[data-act="focus"]', m);
      if (fcb) fcb.onclick = () => { closeModal(); startFocus('task', task); };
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
        <button class="btn" data-act="go">시간표에서 보기</button>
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
  const trashName = (t) => (t.kind === 'record' && RD ? RD.titleOf(t.item, RD.typeOf(state, t.item.type)) : t.item.title);
  function openTrash() {
    // 창을 열어 둔 사이 동기화로 목록이 바뀔 수 있어, 몇 번째인지가 아니라 어느 것인지로 찾음
    const sameT = (a) => (b) => a.kind === b.kind && a.at === b.at && a.item.id === b.item.id;
    const draw = (m) => {
      const list = state.trash.slice();
      const still = (t) => { if (state.trash.some(sameT(t))) return true; toast('다른 기기에서 이미 바뀌었어요'); draw(m); return false; };
      m.innerHTML = `
        <h3>휴지통</h3>
        <p class="muted-s" style="margin-top:-6px">지운 것은 30일 동안 여기에 남습니다.</p>
        <div class="trash-list">
          ${list.map((t, i) => {
            const x = t.item;
            const when = new Date(t.at);
            return `<div class="trash-row" data-i="${i}">
              <span class="tk ${t.kind}">${{ event: '일정', record: '기록' }[t.kind] || '할 일'}</span>
              <span class="tn">${esc(trashName(t))}<span class="muted-s"> · ${x.date ? esc(formatDateKo(x.date)) : '날짜 없음'}</span></span>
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
        const t = list[+row.dataset.i];
        $('[data-act="restore"]', row).onclick = () => {
          if (!still(t)) return;
          mutate(`"${trashName(t)}"을(를) 복구했습니다`, (s) => {
            s.trash = s.trash.filter((x) => !sameT(t)(x));
            const key = (S.TRASH_KEYS || {})[t.kind] || (t.kind === 'event' ? 'events' : 'tasks');
            if (!s[key].some((y) => y.id === t.item.id)) s[key].push(t.item);
          });
          draw(m);
        };
        $('[data-act="purge"]', row).onclick = () => { if (!still(t)) return; mutate(null, (s) => { s.trash = s.trash.filter((x) => !sameT(t)(x)); }); draw(m); };
      }
      const empty = $('[data-act="empty"]', m);
      if (empty) empty.onclick = () => { mutate('휴지통을 비웠습니다', (s) => { s.trash = s.trash.filter((x) => !list.some(sameT(x))); }); draw(m); }; // 보이던 것만 비움
      $('[data-act="close"]', m).onclick = closeModal;
    };
    openModal('', draw);
  }

  /* 화면 배치 */
  // 칸 너비 합을 12로 맞춤 (보이는 칸만, 0.25 단위)
  function fitWidths(panels) {
    const vis = panels.filter((p) => p.visible);
    if (!vis.length) return panels;
    const sum = vis.reduce((a, p) => a + (+p.width || 1), 0);
    let left = 12;
    vis.forEach((p, i) => {
      const w = i === vis.length - 1 ? left : Math.max(1, Math.round((+p.width || 1) / sum * 12 * 4) / 4);
      p.width = w; left -= w;
    });
    return panels;
  }
  const layoutKey = (panels) => panels.filter((p) => p.visible).map((p) => `${p.id}:${p.width}`).join('|');
  // 배치 그림: 칸 비율대로 상자, 칸마다 다른 무늬
  function layoutThumb(panels, tlDays) {
    return `<span class="ly-thumb">${panels.filter((p) => p.visible).map((p) => {
      const d = p.id === 'timeline' ? (p.days || tlDays || 1) : 0;
      return `<i class="t-${p.id}" style="flex:${p.width};${d > 1 ? `--d:${d}` : ''}"><b>${PANEL_META[p.id].name}</b></i>`;
    }).join('')}</span>`;
  }

  function openLayoutModal() {
    let naming = false;
    const draw = (m) => {
      const panels = state.layout.panels;
      const cur = layoutKey(panels);
      const mine = state.settings.myLayouts || [];
      const vis = panels.filter((p) => p.visible);
      const hidden = panels.filter((p) => !p.visible);
      m.innerHTML = `
        <h3>화면 배치</h3>
        <p class="muted-s" style="margin-top:0">그림을 누르면 바로 바뀌어요.</p>
        <div class="ly-grid">
          ${Object.keys(PRESETS).map((n) => { const pl = presetLayout(n).panels; return `<button class="ly-card ${layoutKey(pl) === cur ? 'on' : ''}" data-preset="${esc(n)}">${layoutThumb(pl)}<span>${esc(n)}</span></button>`; }).join('')}
          ${mine.map((l) => `<div class="ly-card mine ${layoutKey(l.panels) === cur ? 'on' : ''}" data-mine="${l.id}" role="button" tabindex="0">${layoutThumb(l.panels)}<span>⭐ ${esc(l.name)}</span><button class="ly-x" data-delmine="${l.id}" title="삭제" aria-label="${esc(l.name)} 삭제">×</button></div>`).join('')}
        </div>
        <div class="section-label">나만의 배치 — 상자를 끌어 순서를, 사이의 줄을 끌어 너비를 바꿔요</div>
        <div class="ly-edit">${vis.map((p, i) => `${i ? `<div class="ly-split" data-i="${i - 1}" title="끌어서 너비 조절"></div>` : ''}<div class="ly-box t-${p.id}" draggable="true" data-id="${p.id}" style="flex:${p.width}">
            <b>${PANEL_META[p.id].name}</b><small>${Math.round(p.width / 12 * 100)}%</small>
            ${vis.length > 1 ? `<button class="ly-hide" data-hide="${p.id}" title="${PANEL_META[p.id].name} 숨기기" aria-label="${PANEL_META[p.id].name} 숨기기">×</button>` : ''}
          </div>`).join('')}</div>
        <div class="ly-tools">
          ${hidden.map((p) => `<button class="btn sm ghost" data-show="${p.id}">＋ ${PANEL_META[p.id].name} 보이기</button>`).join('')}
          <button class="btn sm ghost" data-act="even">너비 똑같이</button>
          <span class="spacer"></span>
          ${naming ? `<input type="text" class="ly-name" placeholder="배치 이름" maxlength="12"><button class="btn sm primary" data-act="save-mine">저장</button>`
            : '<button class="btn sm" data-act="name-mine">⭐ 이 배치 저장하기</button>'}
        </div>
        <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">완료</button></div>`;

      const change = (fn, label = null) => { mutate(label, fn); draw(m); };
      for (const b of $$('[data-preset]', m)) b.onclick = () => change((s) => { s.layout = presetLayout(b.dataset.preset); });
      for (const c of $$('[data-mine]', m)) {
        const pick = () => { const l = (state.settings.myLayouts || []).find((x) => x.id === c.dataset.mine); if (l) change((s) => { s.layout = { panels: JSON.parse(JSON.stringify(l.panels)) }; }); };
        c.onclick = (e) => { if (!e.target.closest('[data-delmine]')) pick(); };
        c.onkeydown = (e) => { if (e.key === 'Enter') pick(); };
      }
      for (const b of $$('[data-delmine]', m)) b.onclick = () => change((s) => { s.settings.myLayouts = (s.settings.myLayouts || []).filter((x) => x.id !== b.dataset.delmine); }, '나만의 배치를 지웠습니다');
      for (const b of $$('[data-hide]', m)) b.onclick = () => change((s) => { s.layout.panels.find((p) => p.id === b.dataset.hide).visible = false; fitWidths(s.layout.panels); });
      for (const b of $$('[data-show]', m)) b.onclick = () => change((s) => { const p = s.layout.panels.find((x) => x.id === b.dataset.show); p.visible = true; p.width = 3; fitWidths(s.layout.panels); });
      $('[data-act="even"]', m).onclick = () => change((s) => { for (const p of s.layout.panels) if (p.visible) p.width = 1; fitWidths(s.layout.panels); });
      const nameBtn = $('[data-act="name-mine"]', m);
      if (nameBtn) nameBtn.onclick = () => { naming = true; draw(m); $('.ly-name', m).focus(); };
      const saveBtn = $('[data-act="save-mine"]', m);
      if (saveBtn) {
        const save = () => {
          const name = $('.ly-name', m).value.trim() || `나의 배치 ${(state.settings.myLayouts || []).length + 1}`;
          naming = false;
          change((s) => { s.settings.myLayouts = [...(s.settings.myLayouts || []), { id: uid(), name, panels: JSON.parse(JSON.stringify(s.layout.panels)) }]; }, `"${name}" 배치를 저장했습니다`);
        };
        saveBtn.onclick = save;
        $('.ly-name', m).onkeydown = (e) => { if (e.key === 'Enter' && !isComposing(e)) { e.preventDefault(); e.stopPropagation(); save(); } };
      }
      // 끌어서 순서 바꾸기
      const edit = $('.ly-edit', m);
      let dragId = null;
      for (const box of $$('.ly-box', m)) {
        box.ondragstart = (e) => { dragId = box.dataset.id; e.dataTransfer.setData('text/layout', dragId); e.dataTransfer.effectAllowed = 'move'; box.classList.add('lifting'); };
        box.ondragend = () => { dragId = null; $$('.ly-box', m).forEach((b) => b.classList.remove('lifting', 'before', 'after')); };
        box.ondragover = (e) => {
          if (!dragId || dragId === box.dataset.id) return;
          e.preventDefault();
          const r = box.getBoundingClientRect();
          const after = e.clientX > r.left + r.width / 2;
          box.classList.toggle('after', after); box.classList.toggle('before', !after);
        };
        box.ondragleave = () => box.classList.remove('before', 'after');
        box.ondrop = (e) => {
          e.preventDefault(); e.stopPropagation();
          if (!dragId || dragId === box.dataset.id) return;
          const after = box.classList.contains('after');
          const from = dragId, to = box.dataset.id;
          change((s) => {
            const arr = s.layout.panels;
            const moving = arr.splice(arr.findIndex((p) => p.id === from), 1)[0];
            const j = arr.findIndex((p) => p.id === to);
            arr.splice(after ? j + 1 : j, 0, moving);
          });
        };
      }
      // 사이의 줄 끌어서 너비 조절
      for (const sp of $$('.ly-split', m)) {
        sp.onpointerdown = (e0) => {
          e0.preventDefault();
          const i = +sp.dataset.i;
          const boxes = $$('.ly-box', m);
          const a = vis[i], b = vis[i + 1];
          const total = a.width + b.width;
          const ew = edit.getBoundingClientRect().width;
          const w0 = a.width;
          let wa = a.width;
          sp.setPointerCapture(e0.pointerId);
          sp.classList.add('on');
          sp.onpointermove = (e) => {
            wa = clamp(Math.round((w0 + (e.clientX - e0.clientX) / ew * 12) * 4) / 4, 1.5, total - 1.5);
            boxes[i].style.flex = wa; boxes[i + 1].style.flex = total - wa;
            $('small', boxes[i]).textContent = `${Math.round(wa / 12 * 100)}%`;
            $('small', boxes[i + 1]).textContent = `${Math.round((total - wa) / 12 * 100)}%`;
          };
          sp.onpointerup = () => {
            sp.onpointermove = sp.onpointerup = null;
            if (wa !== w0) change((s) => { const pa = s.layout.panels.find((p) => p.id === a.id), pb = s.layout.panels.find((p) => p.id === b.id); pa.width = wa; pb.width = total - wa; });
            else sp.classList.remove('on');
          };
        };
      }
      $('[data-act="close"]', m).onclick = closeModal;
    };
    openModal('', (m) => { m.classList.add('wide'); draw(m); }, { focus: false });
  }

  /* ───────── 도움말: 끌기 · 단축키 (쓰는 법은 입력칸 미리보기가 그 자리에서 보여 줌) ───────── */
  function openHelp(tab = 'drag') {
    const DRAG = [
      ['updown', '#4c6ef5', '일정을 위아래로 끌기', '시간 옮기기 (끝에 가면 저절로 스크롤)'],
      ['swipe', '#228be6', '일정을 시간표 왼쪽·오른쪽 끝에 잠깐 두기', '지난·다음 기간으로 넘어가기'],
      ['resize', '#12b886', '일정 아래 끝을 끌기', '길이 변경'],
      ['newbox', '#4c6ef5', '빈 곳을 위아래로 끌기', '그 시간만큼 새 일정'],
      ['cal', '#228be6', '일정을 달력 날짜에 놓기', '그 날 같은 시간으로 옮기기'],
      ['check', '#37b24d', '할 일을 시간표·달력에 놓기', '일정으로 만들기 · 날짜 정하기'],
      ['repeat', '#12b886', '일정을 할 일 목록에 놓기', '할 일로 변경'],
      ['ai', '#7950f2', '일정·할 일을 AI 도우미 버튼이나 창에 놓기', 'AI에게 그것에 대해 물어보기'],
      ['trash', '#fa5252', '화면 아래 🗑 칸에 놓기', '지우기 (휴지통에서 되살리기)'],
      ['split', '#e69500', '칸 사이 경계를 옆으로 끌기', '칸 너비 변경 (두 번 누르면 같은 너비)'],
    ];
    const KEYS = [['/', '빠른 입력칸으로'], ['Ctrl K', '찾기·명령'], ['Ctrl Z', '방금 한 일 되돌리기'], ['← →', '전날 · 다음 날'], ['T', '오늘로'], ['A', 'AI 도우미 열기·닫기'], ['?', '이 도움말'], ['Esc', '창 닫기 · 끌기 취소']];
    openModal(`
      <h3>사용법</h3>
      <div class="hp-tabs" role="tablist">
        <button data-tab="drag" role="tab">${icSvg('pointer', 'currentColor')}끌기</button>
        <button data-tab="keys" role="tab">${icSvg('keyboard', 'currentColor')}단축키</button>
      </div>
      <div class="hp-body">
        <section data-pane="drag">${DRAG.map(([i, c, a, b]) => `<div class="hp-drag"><span class="hp-ic">${icSvg(i, c)}</span><div><b>${a}</b><small>${b}</small></div></div>`).join('')}</section>
        <section data-pane="keys"><div class="hp-keys">${KEYS.map(([k, t]) => `<div><kbd>${k}</kbd><span>${t}</span></div>`).join('')}</div></section>
      </div>
      <div class="modal-actions"><span class="spacer"></span><button class="btn primary" data-act="close">닫기</button></div>`,
    (m) => {
      m.classList.add('help-modal');
      const show = (k) => {
        $$('.hp-tabs button', m).forEach((b) => { b.classList.toggle('on', b.dataset.tab === k); b.setAttribute('aria-selected', b.dataset.tab === k); });
        $$('[data-pane]', m).forEach((p) => { p.hidden = p.dataset.pane !== k; });
      };
      for (const b of $$('.hp-tabs button', m)) b.onclick = () => show(b.dataset.tab);
      $('[data-act="close"]', m).onclick = closeModal;
      show(tab);
    }, { focus: false });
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
      { label: '설정: AI', run: () => openSettings('ai') },
      { label: '새 일정 만들기', run: () => openEventModal({}, true) },
      { label: '새 할 일 만들기', run: () => openTaskModal({}, true) },
      ...(RD ? [{ label: '기록 쓰기 (일지)', run: () => REC.write({}) }, { label: '기록 화면 열기', run: () => showScreen('records') }] : []),
      { label: '화면 배치 변경', run: openLayoutModal },
      { label: '설정: 내 분류 (태그·중요도) 만들기', run: () => openSettings('props') },
      { label: '하루 마무리 열기 (남은 할 일 정리 · 오늘 한 줄)', run: () => openWrap() },
      { label: `집중 타이머 시작 (${state.settings.focusMins || 25}분 · 뽀모도로)`, run: () => startFocus(null, null) },
      { label: '설정: 공휴일·음력·주 시작', run: () => openSettings('date') },
      ...[[1, '하루'], [3, '3일'], [7, '주간']].map(([v, l]) => ({ label: `시간표 ${l} 보기`, run: () => setTimelineDays(v) })),
      { label: '하루 루틴 열기', run: openTemplates },
      { label: '기간 고르기·만들기 (하루·3일·주·평일…)', run: () => openRanges() },
      ...allRanges().map((r) => ({ label: `기간: ${r.name}`, hint: rangeDesc(r), run: () => setRange(r.id) })),
      ...state.templates.map((t) => ({ label: `루틴 넣기: ${t.name}`, hint: formatDateKo(ui.selectedDate), run: () => applyTemplate(t.id, ui.selectedDate) })),
      ...Object.keys(PRESETS).map((n) => ({ label: `배치: ${n}`, run: () => mutate(`배치를 "${n}"으로 바꿨습니다`, (s) => { s.layout = presetLayout(n); }) })),
      ...panelToggles,
      { label: '되돌리기', hint: 'Ctrl Z', run: undo },
      { label: '휴지통 열기 (지운 일정 복구)', hint: `${state.trash.length}개`, run: openTrash },
      { label: '백업 파일 저장', run: exportBackup },
      { label: '백업 파일 불러오기', run: importBackup },
      { label: '.ics로 내보내기 (구글·네이버 캘린더용)', run: exportICS },
      { label: '.ics 가져오기 (구글·네이버 캘린더에서)', run: importICS },
      { label: '설정: 저장·같이 쓰기 (백업·동기화)', run: () => openSettings('data') },
      ...(syncCfg.token ? [{ label: '지금 동기화', hint: syncStatus.text, run: syncNow }] : []),
      { label: '설정: 자주 쓰는 것 (테마·알림·1~6시)', run: () => openSettings('fav') },
      { label: `${document.documentElement.dataset.theme === 'dark' ? '밝은' : '어두운'} 화면으로 변경`,
        run: () => mutate(null, (s) => { s.settings.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; }) },
      { label: '완료한 할 일 모두 지우기', run: () => mutate('완료한 할 일을 지웠습니다', (s) => { s.tasks = s.tasks.filter((t) => !t.done); }) },
      { label: '예시 데이터 넣기', run: () => mutate('예시 데이터를 넣었습니다', (s) => { const x = seed(); s.events = x.events; s.tasks = x.tasks; }) },
      { label: '모든 일정과 할 일 지우기 (휴지통으로)', run: () => mutate('모두 지웠습니다 (휴지통에서 복구 가능)', (s) => { s.events = []; s.tasks = []; }) },
      { label: '사용법 보기', run: openHelp },
    ];
  }

  /* ───────── 찾기: 다가오는 일정 · 할 일 · 지난 일정으로 묶고 날짜와 함께 ───────── */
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
    const evs = state.events.filter((e) => hit(e.title, e.location, e.memo, propSearchText(e)))
      .map((e) => { const nx = nextOccurrence(e); return { e, ds: nx || e.date, past: e.repeat ? !nx : (isMulti(e) ? e.endDate : e.date) < today }; });
    const up = evs.filter((x) => !x.past).sort((a, b) => a.ds.localeCompare(b.ds) || (a.e.start || '').localeCompare(b.e.start || ''));
    const past = evs.filter((x) => x.past).sort((a, b) => b.ds.localeCompare(a.ds));
    const tasks = state.tasks.filter((t) => hit(t.title, t.memo, propSearchText(t)))
      .sort((a, b) => (a.done - b.done) || (a.date || '9999').localeCompare(b.date || '9999'));
    const locCount = {};
    for (const x of evs) if (x.e.location) locCount[x.e.location] = (locCount[x.e.location] || 0) + 1;
    const locs = Object.entries(locCount).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([l]) => l);
    const recs = RD ? RD.search(state, query) : [];
    return { up, past, tasks, recs, locs, total: evs.length + tasks.length + recs.length };
  }

  function paletteItems(q, view = {}) {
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
        date: { d: mdW(ds), rel: relDay(ds) },
        sub: `${e.repeat ? '↻ ' : ''}${e.start ? `${e.start}${e.end ? `–${e.end}` : ''}` : '하루 종일'}${e.location ? ` · ${e.location}` : ''}`,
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

    const H = searchHits(query);
    const f = view.filter || 'all';
    const loc = f.startsWith('loc:') ? f.slice(4) : null;
    const expanded = view.expanded || new Set();
    // 묶음마다 3개 (한 가지만 볼 때는 8개) + "더 보기"
    const cap = (key, list, mk) => {
      const n = expanded.has(key) ? list.length : f === 'all' ? 3 : 8;
      const out = list.slice(0, n).map(mk);
      if (list.length > n) out.push({ label: `더 보기 (${list.length - n}개 더)`, more: key, cls: 'more' });
      return out;
    };
    const evMk = ({ e, ds }) => evItem(e, ds);
    const byLoc = (xs) => (loc ? xs.filter((x) => x.e.location === loc) : xs);
    const evUp = f === 'task' || f === 'rec' ? [] : cap('up', byLoc(H.up), evMk);
    const evPast = f === 'task' || f === 'rec' ? [] : cap('past', byLoc(H.past), evMk);
    const taskHits = f === 'all' || f === 'task' ? cap('task', H.tasks, (t) => ({
      label: t.title, color: t.done ? '#adb5bd' : '#2f9e44',
      hint: `할 일${t.date ? ` · ${formatDateKo(t.date)}` : ''}${t.done ? ' · 완료' : ''}`,
      date: t.date ? { d: mdW(t.date), rel: relDay(t.date) } : { d: '—', rel: '' },
      sub: t.done ? '끝냄' : '할 일',
      run: () => openTaskModal(findTask(state, t.id)),
    })) : [];
    const recHits = f === 'all' || f === 'rec' ? cap('rec', H.recs, (r) => {
      const t = RD.typeOf(state, r.type);
      return { label: RD.titleOf(r, t), color: RD.safeColor(t.color), date: { d: mdW(r.date), rel: relDay(r.date) }, sub: `기록 · ${t.name}`, run: () => REC.openRecord(r.id) };
    }) : [];
    const cmdHits = f === 'all' ? commands().filter((c) => c.label.toLowerCase().includes(lower)) : [];

    // 날짜·시간이 있으면 "만들기"가 먼저, 아니면 검색 결과가 먼저
    if (r.hasDate || r.hasTime) {
      groups.push(['만들기', create], ['이동', move]);
      groups.push(['다가오는 일정', evUp], ['할 일', taskHits], ['지난 일정', evPast], ['기록', recHits], ['명령', cmdHits]);
    } else {
      groups.push(['다가오는 일정', evUp], ['할 일', taskHits], ['지난 일정', evPast], ['기록', recHits], ['명령', cmdHits], ['만들기', f === 'all' ? create : []]);
    }

    groups.push(['AI', [{ label: `AI에게 묻기: ${query}`, color: '#7048e8', run: () => window.ScheduleAI.open(query, true) }]]);
    const outG = groups.filter(([, items]) => items.length);
    outG.hits = H;
    return outG;
  }

  function openPalette() {
    const root = $('#palette-root');
    root.innerHTML = `<div class="overlay"><div class="palette" role="dialog" aria-modal="true">
      <input type="text" placeholder="일정 검색, 날짜로 이동, 새 일정 입력, 명령…" aria-label="검색·명령">
      <div class="pal-chips" hidden></div>
      <div class="pal-list"></div>
      <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> 선택</span><span><kbd>Enter</kbd> 실행</span><span><kbd>Esc</kbd> 닫기</span></div>
    </div></div>`;
    root.hidden = false;
    const overlay = $('.overlay', root);
    const input = $('input', root);
    const listEl = $('.pal-list', root);
    let flat = [], active = 0;
    const view = { filter: 'all', expanded: new Set() };
    const chipsEl = $('.pal-chips', root);
    let chipKeys = [];

    const draw = () => {
      const groups = paletteItems(input.value, view);
      const H = groups.hits;
      // 거르기 칩: 찾은 게 있을 때만
      if (H && H.total) {
        const evN = H.up.length + H.past.length;
        const chips = [['all', `전체 ${H.total}`], ['ev', `일정 ${evN}`], ['task', `할 일 ${H.tasks.length}`], ['rec', `기록 ${H.recs.length}`], ...H.locs.map((l) => [`loc:${l}`, `장소: ${l}`])]
          .filter(([k]) => k === 'all' || (k === 'ev' ? evN : k === 'task' ? H.tasks.length : k === 'rec' ? H.recs.length : true));
        if (!chips.some(([k]) => k === view.filter)) view.filter = 'all';
        chipKeys = chips.map(([k]) => k);
        chipsEl.innerHTML = chips.map(([k, l]) => `<button type="button" class="pal-chip ${view.filter === k ? 'on' : ''}" data-f="${esc(k)}">${esc(l)}</button>`).join('') + '<span class="pal-tabhint">Tab 다음 묶음</span>';
        chipsEl.hidden = false;
        for (const c of $$('.pal-chip', chipsEl)) c.onmousedown = (e) => { e.preventDefault(); view.filter = c.dataset.f; active = 0; draw(); input.focus(); };
      } else { chipsEl.hidden = true; chipsEl.innerHTML = ''; chipKeys = []; }
      flat = [];
      listEl.innerHTML = groups.map(([name, items]) => `<div class="pal-group">${name}</div>` + items.map((it) => {
        const i = flat.push(it) - 1;
        if (it.more) return `<div class="pal-item more ${i === active ? 'on' : ''}" data-i="${i}"><span class="lbl">${esc(it.label)}</span></div>`;
        if (it.date) return `<div class="pal-item dated ${i === active ? 'on' : ''}" data-i="${i}">
          <span class="pal-date"><b>${esc(it.date.d)}</b>${it.date.rel ? `<small>${esc(it.date.rel)}</small>` : ''}</span>
          <span class="bar" style="${it.color ? `--c:${esc(it.color)}` : ''}"></span>
          <span class="lbl"><b>${esc(it.label)}</b> <small>${esc(it.sub || '')}</small></span>
          ${i === active ? '<span class="pal-enter">↵ 열기</span>' : ''}
        </div>`;
        return `<div class="pal-item ${i === active ? 'on' : ''}" data-i="${i}">
          <span class="dot" style="${it.color ? `--c:${esc(it.color)}` : ''}"></span>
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
      for (const x of $$('.pal-enter', listEl)) x.remove();
      const cur = $(`.pal-item.dated[data-i="${active}"]`, listEl);
      if (cur) cur.insertAdjacentHTML('beforeend', '<span class="pal-enter">↵ 열기</span>');
      const on = $('.pal-item.on', listEl);
      if (on) on.scrollIntoView({ block: 'nearest' });
    };
    const runItem = (i) => {
      const it = flat[i];
      if (!it) return;
      if (it.more) { view.expanded.add(it.more); draw(); input.focus(); return; }
      closePalette();
      it.run();
    };

    input.oninput = () => { active = 0; view.filter = 'all'; view.expanded = new Set(); draw(); };
    input.onkeydown = (e) => {
      if (isComposing(e)) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, flat.length - 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); runItem(active); }
      else if (e.key === 'Tab' && chipKeys.length) {
        e.preventDefault();
        const k = chipKeys.indexOf(view.filter);
        view.filter = chipKeys[(k + (e.shiftKey ? chipKeys.length - 1 : 1)) % chipKeys.length];
        active = 0; draw();
      }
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
  function freeSlots(date, minMinutes = 30, fromHour = 8, toHour = 22, extra = []) {
    // 여러 날 일정은 시작일엔 시작 시각부터, 끝나는 날엔 끝 시각까지, 사이 날은 하루 종일 바쁨
    const busy = eventsOn(date).filter((e) => e.start)
      .map((e) => (isMulti(e)
        ? [date === e.date ? toMin(e.start) : 0, date === e.endDate ? toMin(e.end || '23:59') : 24 * 60]
        : [toMin(e.start), Math.max(toMin(e.end), toMin(e.start) + 15)]))
      .concat(extra) // 빈 시간에 넣기: 이미 제안한 자리도 바쁨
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
  const KIT = () => window.ScheduleAiKit;
  function aiContext() {
    const sc = KIT().scope(); // 사용자가 고른 보낼 것
    const today = todayStr();
    const n = new Date();
    const lines = [];
    lines.push(`오늘: ${today} (${WD_NAMES[n.getDay()]}), 지금 ${toHM(n.getHours() * 60 + n.getMinutes())}`);
    lines.push(`사용자가 보고 있는 날짜: ${ui.selectedDate} (${WD_NAMES[parseYmd(ui.selectedDate).getDay()]})`);
    if (sc.events) lines.push('');
    if (sc.events) lines.push('일정 (지난 3일 ~ 앞으로 28일). 형식: [id] 날짜 시간 제목 @장소 {항목} ↻반복');
    for (let i = -3; sc.events && i <= 28; i++) {
      const ds = ymd(addDays(parseYmd(today), i));
      const hol = K.holidayName(ds);
      const evs = eventsOn(ds);
      if (!evs.length && !hol) continue;
      lines.push(`${ds} (${WD_NAMES[parseYmd(ds).getDay()]})${hol ? ` [공휴일: ${hol}]` : ''}`);
      for (const e of evs) {
        const props = propSearchText(e);
        if (isMulti(e) && e.date !== ds) continue; // 여러 날 일정은 시작일에 한 번만
        lines.push(`  - [${e.id}] ${isMulti(e) ? `${e.date}${e.start ? ` ${e.start}` : ''} ~ ${e.endDate}${e.end && e.start ? ` ${e.end}` : ''} (여러 날)` : e.start ? `${e.start}-${e.end}` : '종일'} ${e.title}${sc.loc && e.location ? ` @${e.location}` : ''}${props ? ` {${props}}` : ''}${e.repeat ? ` ↻${K.repeatLabel(e.repeat, e.seriesDate || e.date)}` : ''}${e.memo ? (sc.memo ? ` (메모: ${e.memo.slice(0, 80)})` : ' (메모 있음)') : ''}`);
      }
    }
    const tasks = state.tasks.filter((t) => !t.done);
    if (sc.tasks) lines.push('', '미완료 할 일:');
    for (const t of sc.tasks ? tasks : []) {
      const subs = t.subs || [];
      lines.push(`  - [${t.id}] ${t.title}${t.date ? ` (날짜 ${t.date})` : ''}${t.repeat ? ` ↻${K.repeatLabel(t.repeat, t.date || today)}` : ''}${subs.length ? ` [세부 ${subs.filter((x) => x.done).length}/${subs.length}: ${subs.map((x) => `${x.done ? '✓' : '○'}${x.title}`).join(', ')}]` : ''}`);
    }
    if (sc.tasks && !tasks.length) lines.push('  (없음)');
    const recs = KIT().recordLines(state, sc, today);
    if (recs.length) lines.push('', '기록 (최근 30일):', ...recs);
    const types = KIT().sentTypes(state, sc);
    if (types.length) lines.push('', `기록 분류: ${types.join(', ')}`);
    return lines.join('\n');
  }

  const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseYmd(s).getTime());
  const isHM = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

  // AI가 보낸 변경 하나를 검사. 문제가 있으면 이유 문자열, 없으면 null
  function aiChangeError(c) {
    if (!c || typeof c !== 'object') return '변경 형식이 잘못되었습니다';
    if (!['add_event', 'update_event', 'delete_event', 'add_task', ...(RD ? ['add_record'] : [])].includes(c.action)) return `알 수 없는 action: ${c.action}`;
    if (c.date != null && !isYmd(c.date)) return `날짜 형식 오류: ${c.date}`;
    if (c.occurrence_date != null && !isYmd(c.occurrence_date)) return `날짜 형식 오류: ${c.occurrence_date}`;
    if (c.start != null && !isHM(c.start)) return `시간 형식 오류: ${c.start}`;
    if (c.end != null && !isHM(c.end)) return `시간 형식 오류: ${c.end}`;
    if (['add_event', 'add_task', 'add_record'].includes(c.action) && !String(c.title || '').trim()) return '제목이 없습니다';
    if (c.action === 'add_event' && !c.date) return '날짜가 없습니다';
    if (c.action === 'update_event' || c.action === 'delete_event') {
      if (!c.event_id || !findEvent(state, c.event_id)) return `일정을 찾을 수 없습니다: ${c.event_id}`;
    }
    return null;
  }

  // 추가 제안 → 고칠 수 있는 한 줄 (js/aikit.js). 고친 것은 toChange로 되돌려 반영
  function aiItemOf(c) {
    const kind = { add_event: 'event', add_task: 'task', add_record: 'record' }[c.action];
    if (!kind) return null;
    const start = kind === 'event' && c.start ? c.start : null;
    const type = RD && (RD.typesOf(state).find((t) => t.name === c.record_type) || RD.typesOf(state).find((t) => t.id === RD.DIARY) || RD.typesOf(state)[0]);
    return Object.assign({ kind, title: c.title.trim(), date: c.date || (kind === 'record' ? todayStr() : null), start, location: c.location || '',
      end: start ? (c.end && toMin(c.end) > toMin(start) ? c.end : toHM(Math.min(toMin(start) + 60, 23 * 60 + 59))) : null }, kind === 'record' ? { type: type ? type.id : '', body: c.memo || '' } : { memo: c.memo || '' });
  }
  const aiHost = { state: () => state, events: (ds) => eventsOn(ds), nowMin: (ds) => { const n = new Date(); return ds === todayStr() ? n.getHours() * 60 + n.getMinutes() : 0; } };

  // 수정 제안이 실제로 바꿀 값 (카드에 보이는 것과 저장되는 것이 같도록 한곳에서 만듦)
  function aiChangesOf(c, ev) {
    const changes = {};
    for (const k of ['title', 'date', 'start', 'end', 'location', 'memo']) if (c[k] != null) changes[k] = c[k];
    if (changes.title != null) { changes.title = String(changes.title).trim(); if (!changes.title) delete changes.title; }
    // 여러 날 일정의 날짜를 옮기면 끝나는 날도 같이 옮김
    if (changes.date && isMulti(ev)) changes.endDate = shiftYmd(changes.date, K.spanDays(ev));
    if (changes.start && !isMulti(ev) && (!changes.end || toMin(changes.end) <= toMin(changes.start))) {
      const dur = ev.start ? Math.max(toMin(ev.end) - toMin(ev.start), 15) : 60;
      changes.end = toHM(toMin(changes.start) + dur);
    }
    return changes;
  }

  function aiDescribe(c) {
    const when = (date, start, end) => `${date ? formatDateKo(date) : ''}${start ? ` ${start}${end ? `–${end}` : ''}` : (date ? ' 종일' : '')}`;
    if (c.action === 'add_event') return { kind: '일정 추가', text: `${when(c.date, c.start, c.end)} · ${c.title}${c.location ? ` @${c.location}` : ''}` };
    if (c.action === 'add_record') return { kind: '기록 추가', text: c.title };
    if (c.action === 'add_task') return { kind: '할 일 추가', text: `${c.title}${c.date ? ` (${formatDateKo(c.date)})` : ''}` };
    const ev = findEvent(state, c.event_id);
    const name = ev ? ev.title : c.event_id;
    const occ = ev && ev.repeat ? ` (${formatDateKo(c.occurrence_date || nextOccurrence(ev) || ev.date)} 회차만)` : '';
    if (c.action === 'delete_event') return { kind: '일정 삭제', text: `${name}${occ}` };
    const diffs = [], to = ev ? aiChangesOf(c, ev) : {};
    if (to.title && ev && to.title !== ev.title) diffs.push(`제목 → ${to.title}`);
    if (c.date) diffs.push(`날짜 → ${formatDateKo(c.date)}${to.endDate ? ` ~ ${formatDateKo(to.endDate)}` : ''}`);
    if (to.start || to.end) diffs.push(`시간 → ${to.start || (ev && ev.start) || ''}–${to.end || (ev && ev.end) || ''}`);
    if (c.location != null && ev && c.location !== ev.location) diffs.push(`장소 → ${c.location || '(없음)'}`);
    if (c.memo != null && ev && c.memo !== ev.memo) diffs.push(`메모 → ${c.memo || '(없음)'}`);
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
    if (c.action === 'add_record') {
      mutate(label, (s) => KIT().add(s, [aiItemOf(c)], uid, COLORS[4]));
      return null;
    }
    const ev = findEvent(state, c.event_id);
    const changes = aiChangesOf(c, ev);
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

  /* AI 도우미 창에 끌어 넣은 일정·할 일 */
  function aiDescribeItem(kind, id, date) {
    const md = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}/${d.getDate()}(${WD_NAMES[d.getDay()]})`; };
    if (kind === 'task') {
      const t = state.tasks.find((x) => x.id === id);
      if (!t) return null;
      return { kind, id, title: t.title, location: '', label: `✅ ${t.title}`,
        text: `할 일: ${t.title}${t.date ? ` (${t.date} ${WD_NAMES[parseYmd(t.date).getDay()]})` : ' (날짜 없음)'}${t.done ? ' [끝냄]' : ''}${t.memo && KIT().scope().memo ? ` — 메모: ${t.memo}` : ''} [${t.id}]` };
    }
    const e = (date ? eventsOn(date) : []).find((x) => x.id === id) || findEvent(state, id);
    if (!e) return null;
    const ds = date || e.date;
    const when = e.start ? `${e.start}–${e.end || ''}` : '하루 종일';
    const sc = KIT().scope(), loc = sc.loc ? e.location || '' : '';
    return { kind: 'event', id, date: ds, title: e.title, location: loc, label: `📅 ${md(ds)} ${e.start || ''} ${e.title}`.replace(/\s+/g, ' '),
      text: `일정: ${ds} (${WD_NAMES[parseYmd(ds).getDay()]}) ${when} ${e.title}${loc ? ` @${loc}` : ''}${e.memo && sc.memo ? ` — 메모: ${e.memo}` : ''} [${e.id}]` };
  }

  /* 무료 AI (ChatGPT 등 사이트를 열어 물어보기)에 보낼 질문 */
  function aiFreePrompt(ask) {
    const sc = KIT().scope(); // 사용자가 고른 보낼 것
    const today = todayStr();
    const wd = (ds) => WD_NAMES[parseYmd(ds).getDay()];
    const lines = [];
    for (let i = -1; sc.events && i < 15 && lines.length < 40; i++) {
      const ds = ymd(addDays(parseYmd(today), i));
      for (const e of eventsOn(ds)) lines.push(`- ${ds} (${wd(ds)}) ${e.start && !isMulti(e) ? `${e.start}-${e.end || ''}` : '하루종일'} ${e.title}${sc.loc && e.location ? ` @${e.location}` : ''}${sc.memo && e.memo ? ` (메모: ${e.memo.slice(0, 80)})` : ''}`);
    }
    const tasks = state.tasks.filter((t) => !t.done).slice(0, 15).map((t) => `- ${t.date || '날짜없음'} ${t.title}`);
    const recs = KIT().recordLines(state, sc, today);
    return `나는 일정 관리 앱을 쓰고 있어. 아래 내 일정을 참고해서 부탁을 들어줘.
오늘: ${today} (${wd(today)})${ui.selectedDate !== today ? `\n지금 보고 있는 날: ${ui.selectedDate} (${wd(ui.selectedDate)})` : ''}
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

[답하는 방법]
일정이나 할 일을 새로 넣자고 할 때는, 넣을 것을 아래 형식으로 한 줄에 하나씩 먼저 써 줘. 이미 있는 일정과 시간이 겹치지 않게 해 줘.
${KIT().FORMAT(state)}
넣을 것이 없는 질문(길 찾기, 정리 등)이면 형식 없이 짧고 읽기 쉽게 답해 줘.`;
  }

  function aiAddParsed(items) {
    if (!items.length) return;
    mutate(`AI 답에서 ${items.length}개를 넣었습니다`, (s) => {
      KIT().add(s, items, uid, COLORS[4]);
    });
    const first = items.find((it) => it.date && it.kind !== 'record');
    if (first) goDate(first.date);
  }

  window.ScheduleBridge = {
    context: aiContext, validate: aiChangeError, describe: aiDescribe, apply: aiApply,
    goDate, toast, esc, formatDateKo,
    describeItem: aiDescribeItem, freePrompt: aiFreePrompt, parseAnswer: (text) => KIT().parse(text, state, todayStr()), itemOf: aiItemOf, host: aiHost, addParsed: aiAddParsed, endDrag: () => endItemDrag(),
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
      <p>${esc(file.name)}: 일정 ${data.events.length}개, 할 일 ${data.tasks.length}개${Array.isArray(data.records) && data.records.length ? `, 기록 ${data.records.length}개` : ''}${data.savedAt ? ` (${esc(String(data.savedAt).slice(0, 10))} 저장)` : ''}</p>
      <div class="scope-list">
        <button class="btn primary" data-mode="merge">합치기: 지금 일정은 두고 백업에만 있는 것을 더함</button>
        <button class="btn" data-mode="replace">변경: 지금 일정을 모두 백업 내용으로 교체</button>
      </div>
      <p class="muted-s">어느 쪽이든 되돌리기(Ctrl+Z)로 취소할 수 있습니다.</p>
      <div class="modal-actions"><span class="spacer"></span><button class="btn ghost" data-act="cancel">취소</button></div>`, (m) => {
      for (const b of $$('[data-mode]', m)) b.onclick = () => {
        closeModal();
        const replace = b.dataset.mode === 'replace';
        mutate(replace ? '백업 내용으로 바꿨습니다' : '백업을 합쳤습니다', (s) => {
          const next = replace ? normalize(JSON.parse(JSON.stringify(data))) : normalize(S.merge(JSON.parse(JSON.stringify(s)), data));
          const lines = s.notes; // 지금의 오늘 한 줄 (기록 화면에 일지로 보임)
          for (const k of ['events', 'tasks', 'notes', 'props', 'templates', 'settings']) s[k] = next[k];
          // 기록이 생기기 전의 백업 파일이면 지금 기록을 그대로 둠
          if (RD) for (const k of ['records', 'recordTypes']) if (!replace || Array.isArray(data[k])) s[k] = next[k];
          if (RD && replace && !Array.isArray(data.records)) s.notes = [...lines, ...s.notes.filter((n) => !lines.some((x) => x.date === n.date))];
          if (!replace) { s.trash = next.trash; s.trashGone = next.trashGone; }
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
  let syncTimer = null, syncing = false, syncAgain = false, syncTry = 0;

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
            // 다른 기기의 변경을 받음. 되돌리기는 다른 기기가 고친 항목을 건너뜀
            state = merged;
            persist();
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
    for (let d = 0; d * 24 * 60 <= nowMin + lead; d++) scan(shiftYmd(todayStr(), d), d * 24 * 60);
    if (changed) {
      const old = Date.now() - Math.max(3, Math.ceil(lead / 1440) + 2) * 86400000;
      for (const k of Object.keys(done)) if (done[k] < old) delete done[k];
      localStorage.setItem(NOTIFIED_KEY, JSON.stringify(done));
    }
  }
  function remind(e, ds, diff) {
    const when = diff <= 0 ? '지금 시작' : diff >= 1440 ? `${Math.round(diff / 1440)}일 후` : diff >= 60 ? `${Math.round(diff / 60)}시간 후` : `${diff}분 후`;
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
        <p class="muted-s">위의 입력창(<kbd>/</kbd>)에 날짜·시간·장소(@)를 말하듯 적고 Enter를 누르면 알아서 나눠 저장합니다. 쓰는 동안 입력칸 아래에 어떻게 나뉘는지 보여요.</p>
      </div>
      <div class="welcome-actions">
        <button class="btn sm" data-act="sample">예시 일정 넣어 보기</button>
        <button class="btn sm" data-act="import">백업·.ics 가져오기</button>
        <button class="btn sm ghost" data-act="close">닫기</button>
      </div>`;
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
      if (ui.screen === 'records' && !['?', 'a'].includes(k)) return;
      if (e.key === '/') { e.preventDefault(); $('#quick').focus(); }
      else if (k === 't') goDate(todayStr());
      else if (e.key === 'ArrowLeft') goDate(ymd(addDays(parseYmd(ui.selectedDate), -1)));
      else if (e.key === 'ArrowRight') goDate(ymd(addDays(parseYmd(ui.selectedDate), 1)));
      else if (e.key === '?') openHelp();
      else if (k === 'a') { e.preventDefault(); window.ScheduleAI.toggle(); }
    });
  }

  /* ───────── 시작 ───────── */
  const REC = RD && RD.create({
    mobile: false, sendsRecords: () => !!KIT() && KIT().scope().rec, state: () => state, mutate, toast, eventsOn, render,
    open: (html, init, cls) => openModal(html, (m) => { m.classList.add(cls); init(m); }),
    close: closeModal,
    openItem(kind, id, date) {
      const x = kind === 'task' ? findTask(state, id) : (date && eventsOn(date).find((e) => e.id === id)) || findEvent(state, id);
      if (!x) { toast('지워진 일정입니다'); return; }
      closeModal();
      if (kind === 'task') openTaskModal(x); else openEventModal(x);
    },
  });
  function showScreen(k) { closeFloating(); ui.screen = k; render(); }
  if (RD) for (const b of $$('#scr-seg button')) b.onclick = () => showScreen(b.dataset.scr); else $('#scr-seg').hidden = true;
  $('#btn-palette').onclick = openPalette;
  $('#btn-layout').onclick = openLayoutModal;
  $('#btn-settings').onclick = () => openSettings();
  $('#btn-ai').onclick = () => window.ScheduleAI.toggle();
  window.ScheduleApp = { openSettings, render };
  $('#btn-help').onclick = () => openHelp();
  initQuickInput();
  initKeys();
  // 처음 켤 때 기간 (설정 → 화면)
  (function () {
    const r = rangeById(state.settings.startRange);
    const tl = timelinePanel();
    if (r && tl) { tl.range = r.id; tl.days = r.days; }
  })();
  render();
  // "나의 일정"을 누르면 처음 화면으로 (창 닫고, 오늘 · 처음 기간 · 지금 시각, 새로고침). 일정은 그대로
  const brand = $('.brand');
  if (brand) {
    brand.title = '처음 화면으로 (새로고침)';
    brand.classList.add('home');
    brand.onclick = (e) => {
      if (e.target.closest('#sync-state')) return;
      closeModal();
      location.reload();
    };
  }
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
  // 집중 타이머: 1초마다 남은 시간
  drawFocus(true);
  setInterval(() => { if (focusGet()) drawFocus(); }, 1000);
  // 하루 마무리: 저녁에 한 번 (열 때 + 1분마다 확인)
  setTimeout(maybeWrap, 800);
  setInterval(() => { if (!document.hidden) maybeWrap(); }, 60 * 1000);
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
