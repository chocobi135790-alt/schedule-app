/*
 * AI에 보낼 것 고르기, AI 답 나누기, 받은 답 검토 카드 (PC와 휴대폰이 함께 씀)
 * - 무엇을 보낼지(schedule.aiScope)는 이 기기에만 저장. 일정 메모와 기록은 처음에 꺼져 있음
 * - 받은 답은 사용자가 고른 것만 넣음
 * 브라우저에서는 window.ScheduleAiKit, Node에서는 require()
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parser.js'), require('./records.js'));
  else root.ScheduleAiKit = factory(root.QuickParser, root.ScheduleRecords);
})(typeof self !== 'undefined' ? self : this, function (P, RD) {
  'use strict';

  const { ymd, parseYmd, addDays, toHM, toMin, formatDateKo } = P.util;
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ───────── 보낼 것 ───────── */
  const SCOPE_KEY = 'schedule.aiScope';
  const SCOPE0 = { events: true, loc: true, memo: false, tasks: true, rec: false, recBody: false, noTypes: [] };
  function scope() {
    let v = {};
    try { v = JSON.parse(localStorage.getItem(SCOPE_KEY) || '{}') || {}; } catch (e) { v = {}; }
    const s = Object.assign({}, SCOPE0, v);
    s.noTypes = Array.isArray(s.noTypes) ? s.noTypes : [];
    return s;
  }
  const CUT_KEY = 'schedule.aiCut'; // 보낼 것을 줄인 횟수
  const cuts = () => { try { return +localStorage.getItem(CUT_KEY) || 0; } catch (e) { return 0; } };
  const cut = () => { try { localStorage.setItem(CUT_KEY, String(cuts() + 1)); } catch (e) { /* 저장 못 하면 보낼 때 견준 것만 씀 */ } };
  function saveScope(s) { if (less(scope(), s)) cut(); try { localStorage.setItem(SCOPE_KEY, JSON.stringify(s)); } catch (e) { /* 이번에만 씀 */ } }

  /** 지금 보내도 되는 것의 모습. narrowed: 앞서 보낸 뒤에 사용자가 끈 것이 있는지 (있으면 지난 대화를 다시 보내면 안 됨) */
  const less = (a, b) => ['events', 'loc', 'memo', 'tasks', 'rec', 'recBody'].some((k) => a[k] && !b[k]) || b.noTypes.some((t) => !a.noTypes.includes(t));
  const allowed = (state) => ({ sc: scope(), cut: cuts(), noAI: (state.records || []).filter((r) => r.noAI).map((r) => r.id) });
  const narrowed = (a, b) => a.cut !== b.cut || less(a.sc, b.sc) || b.noAI.some((id) => !a.noAI.includes(id));

  /** 보낼 기록 줄: 최근 30일, 30개까지. "AI에 안 보냄"과 끈 분류는 뺌 */
  function recordLines(state, sc, today) {
    if (!RD || !sc.rec) return [];
    const from = ymd(addDays(parseYmd(today), -30));
    return RD.list(state)
      .filter((r) => r.date >= from && r.date <= today && !r.noAI && !sc.noTypes.includes(RD.typeOf(state, r.type).id))
      .slice(0, 30)
      .map((r) => {
        const t = RD.typeOf(state, r.type);
        const vals = RD.fieldsFor(t, r.fields).map((f) => [f, RD.fieldText(f, (r.fields || {})[f.key])]).filter((x) => x[1]).map(([f, v]) => (f.kind === 'check' ? f.label : `${f.label} ${v}`));
        // 제목이 없으면 내용 첫 줄이 제목으로 보이므로, 내용을 안 보낼 때는 분류 이름만
        const title = (r.title || '').trim() || (sc.recBody ? RD.titleOf(r, t) : '(제목 없음)');
        return `- ${r.date} ${t.name} · ${title}${sc.recBody && vals.length ? ` (${vals.join(', ')})` : ''}${sc.recBody && r.body ? ` — ${r.body.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
      });
  }

  /** 보낼 것 고르는 칸. preview(): 지금 설정으로 실제 보낼 글 */
  function scopeUI(box, state, preview) {
    const sc = scope();
    const row = (k, label, on, sub, small) => `<label class="ak-row ${sub ? 'sub' : ''} ${on ? '' : 'off'}"><input type="checkbox" data-k="${k}" ${sc[k] ? 'checked' : ''} ${on ? '' : 'disabled'}><span>${label}</span>${small ? `<small>${small}</small>` : ''}</label>`;
    const types = RD ? RD.typesOf(state) : [];
    const text = preview();
    box.innerHTML = `<div class="ak-scope">
      ${row('events', '일정', true)}${row('loc', '장소', sc.events, true)}${row('memo', '메모', sc.events, true)}
      ${row('tasks', '할 일', true, false, '안 끝낸 것')}
      ${RD ? `${row('rec', '기록 제목', true, false, '최근 30일')}${row('recBody', '기록 내용', sc.rec, true)}
        ${sc.rec && types.length ? `<div class="ak-types">${types.map((t) => `<button type="button" data-t="${esc(t.id)}" class="${sc.noTypes.includes(t.id) ? '' : 'on'}" aria-pressed="${!sc.noTypes.includes(t.id)}">${esc(t.name)}</button>`).join('')}</div>` : ''}` : ''}
      <details ${box.dataset.open ? 'open' : ''}><summary>보낼 글 미리 보기 <small>${text.length.toLocaleString()}자</small></summary><pre>${esc(text)}</pre></details></div>`;
    const redo = () => { saveScope(sc); scopeUI(box, state, preview); };
    for (const c of box.querySelectorAll('[data-k]')) c.onchange = () => { sc[c.dataset.k] = c.checked; redo(); };
    for (const b of box.querySelectorAll('[data-t]')) b.onclick = () => { const id = b.dataset.t; sc.noTypes = sc.noTypes.includes(id) ? sc.noTypes.filter((x) => x !== id) : [...sc.noTypes, id]; redo(); };
    const d = box.querySelector('details');
    box.refresh = () => { const t = preview(); d.querySelector('pre').textContent = t; d.querySelector('small').textContent = `${t.length.toLocaleString()}자`; };
    d.ontoggle = () => { if (d.open) box.dataset.open = '1'; else delete box.dataset.open; };
  }

  /* ───────── 답하는 방법 (질문 끝에 붙임) ───────── */
  const sentTypes = (state, sc = scope()) => (RD && sc.rec ? RD.typesOf(state).filter((t) => !sc.noTypes.includes(t.id)).map((t) => t.name) : []);
  const FORMAT = (state) => `[일정] YYYY-MM-DD HH:MM-HH:MM 제목 @장소
[일정] YYYY-MM-DD 하루종일 제목
[할 일] YYYY-MM-DD 제목
[기록] YYYY-MM-DD ${sentTypes(state).length ? '분류 | ' : ''}제목 | 내용
(장소가 없으면 @장소는 빼고, 날짜가 없는 할 일은 "[할 일] 날짜없음 제목". 기록은 부탁했을 때만.${sentTypes(state).length ? ` 분류: ${sentTypes(state).join(', ')}` : ''})`;

  /* ───────── 답 나누기 ───────── */
  const LINE = /^(?:\[\s*(일정|할\s*일|기록)\s*\]\s*[:：]?|(일정|할\s*일|기록)\s*[:：])\s*(.*)$/;
  const DATE = '(\\d{4})\\s*[-./]\\s*(\\d{1,2})\\s*[-./]\\s*(\\d{1,2})\\.?(?:\\s*\\([일월화수목금토](?:요일)?\\))?';
  const HEAD = new RegExp(`^(?:${DATE}|날짜\\s*없음)(?:\\s*[~～]\\s*${DATE})?\\s*`);
  const TIME = /^(?:(\d{1,2}:\d{2})\s*[-~–—～]\s*(\d{1,2}:\d{2})|(\d{1,2}:\d{2})|하루\s*종일|종일)(?=\s|$)\s*/;
  const day = (y, m, d) => { if (!y) return null; const s = `${y}-${pad(+m)}-${pad(+d)}`; return ymd(parseYmd(s)) === s ? s : null; };
  const hm = (t) => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h < 24 && m < 60 ? toHM(h * 60 + m) : null; };
  const after = (start, mins) => toHM(Math.min(toMin(start) + mins, 23 * 60 + 59));

  /**
   * 답에서 "[일정] 2026-12-20 19:00-20:00 헬스 @동네" 같은 줄만 골라냄 ("일정: …"도 읽음)
   * 결과: { kind: 'event'|'task'|'record', date, endDate, start, end, title, location, type, body }
   */
  function parse(text, state, today) {
    const out = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const l = raw.replace(/\\(?=[[\]_*#~|.-])/g, '').replace(/[*`#]/g, '').replace(/^[\s>]*(?:[-•·▪]\s*|\d+[.)]\s*)?/, '').trim();
      const m = l.match(LINE);
      if (!m) continue;
      const word = (m[1] || m[2]).replace(/\s/g, '');
      if (/^YYYY/i.test(m[3])) continue; // 우리가 적어 보낸 형식 안내
      const kind = word === '일정' ? 'event' : word === '기록' ? 'record' : 'task';
      const h = m[3].match(HEAD);
      if (!h && kind !== 'record') continue;
      const date = h ? day(h[1], h[2], h[3]) : null;
      if (h && h[1] && !date) continue; // 없는 날짜 (2월 30일 같은 것)
      if (kind === 'event' && !date) continue;
      let rest = h ? m[3].slice(h[0].length) : m[3];
      if (kind === 'record') {
        if (!RD) continue;
        const parts = rest.split(rest.includes('|') ? /\s*\|\s*/ : /\s*·\s*/).map((x) => x.trim());
        const types = RD.typesOf(state);
        const t = types.find((x) => x.name === parts[0]);
        if (t || (parts.length > 2 && parts[0])) parts.shift();
        const title = (parts.shift() || '').trim();
        if (!title) continue;
        out.push({ kind, date: date || today, title, body: parts.join(' · '), type: (t || types.find((x) => x.id === RD.DIARY) || types[0] || { id: '' }).id });
        continue;
      }
      const endDate = h[4] ? day(h[4], h[5], h[6]) : null;
      let start = null, end = null;
      const tm = rest.match(TIME);
      if (tm) {
        rest = rest.slice(tm[0].length);
        start = hm(tm[1] || tm[3]); end = hm(tm[2]);
        if (start && !(endDate && end) && (!end || toMin(end) <= toMin(start))) end = after(start, 60);
      }
      let title = rest.trim(), location = '';
      const at = title.match(/(?:^|\s)@\s*([^@]+)$/);
      if (at) { location = at[1].trim(); title = title.slice(0, at.index).trim(); }
      title = title.replace(/^[-–—:\s]+/, '').trim();
      if (!title) continue;
      const ev = kind === 'event';
      out.push({ kind, date, endDate: ev && endDate && endDate > date ? endDate : null, start: ev ? start : null, end: ev ? end : null, title, location: ev ? location : '' });
    }
    return out;
  }

  /* ───────── 겹침 ───────── */
  const timed = (e) => e.start && (!e.endDate || e.endDate === e.date);
  const hits = (it, e) => toMin(e.start) < toMin(it.end) && Math.max(toMin(e.end || e.start), toMin(e.start) + 1) > toMin(it.start);
  const clash = (it, busy) => (it.kind === 'event' && timed(it) ? busy.find((e) => timed(e) && hits(it, e)) || null : null);
  /** 그날 같은 길이가 들어가는 가장 가까운 빈 시작 시각: 뒤쪽부터(22시까지), 없으면 앞쪽(8시부터) */
  function freeStart(it, busy, notBefore = 0) {
    const len = toMin(it.end) - toMin(it.start);
    const free = (s) => !busy.some((e) => timed(e) && hits({ start: toHM(s), end: toHM(s + len) }, e));
    const snap = (m) => Math.ceil(m / 15) * 15;
    for (let s = snap(toMin(it.start)); s + len <= 22 * 60; s += 15) if (s >= notBefore && free(s)) return toHM(s);
    for (let s = snap(toMin(it.start)) - 15; s >= Math.max(8 * 60, notBefore); s -= 15) if (free(s)) return toHM(s);
    return null;
  }
  /** 이미 똑같은 것이 있는지 (같은 답을 두 번 넣지 않게) */
  function exists(it, state, events) {
    if (it.kind === 'record') return (state.records || []).some((r) => r.date === it.date && r.title === it.title);
    if (it.kind === 'task') return state.tasks.some((t) => !t.done && t.title === it.title && (t.date || null) === (it.date || null));
    return events(it.date).some((e) => e.title === it.title && (e.start || null) === (it.start || null));
  }

  /** 고른 것을 데이터에 넣음 (mutate 안에서 부름) */
  function add(s, items, uid, color) {
    for (const it of items) {
      if (it.kind === 'task') s.tasks.push({ id: uid(), title: it.title, done: false, date: it.date || null, memo: it.memo || '', props: {}, repeat: null });
      else if (it.kind === 'record') s.records.push({ id: `r${uid()}`, type: it.type, date: it.date, title: it.title, body: it.body || '', fields: {}, links: [], urls: [], imgs: [] });
      else s.events.push({ id: uid(), title: it.title, date: it.date, endDate: it.endDate || null, start: it.start || null, end: it.start ? it.end : null, location: it.location || '', color, memo: it.memo === undefined ? 'AI 제안' : it.memo, props: {}, repeat: null, exdates: [] });
    }
  }

  /* ───────── 고칠 수 있는 한 줄 ───────── */
  /**
   * host: { state(), events(date), nowMin(date) }  others(): 같은 답에서 함께 넣을 다른 것
   * 줄에서 고치면 it이 바로 바뀌고 changed()를 부름
   */
  function editRow(el, it, host, others, changed) {
    const t = it.kind === 'record' && RD ? RD.typeOf(host.state(), it.type) : null;
    el.innerHTML = `<input type="text" class="ak-title" name="title" aria-label="제목" maxlength="200">
      <div class="ak-when"><input type="date" name="date" aria-label="날짜">${it.kind === 'event' ? `${it.endDate ? '<span class="ak-until"></span>' : ''}<span class="ak-time"><input type="time" name="start" aria-label="시작"><i>–</i><input type="time" name="end" aria-label="끝"></span>` : ''}${t ? `<span>${esc(t.name)}</span>` : ''}${it.location ? `<span>📍 ${esc(it.location)}</span>` : ''}</div>
      ${it.body || it.memo ? `<p class="ak-body">${esc(it.body || it.memo)}</p>` : ''}<div class="ak-note"></div>`;
    const f = (n) => el.querySelector(`[name="${n}"]`);
    const note = el.querySelector('.ak-note');
    let len = it.start && it.end ? toMin(it.end) - toMin(it.start) : 60, shown = null;
    const move = (s) => { it.start = s || null; it.end = !s ? null : it.endDate ? it.end || s : after(s, len); it.keep = false; };
    const put = (n, v) => { const i = f(n); if (i && i !== document.activeElement && i.value !== v) i.value = v; };
    const draw = () => {
      put('title', it.title); put('date', it.date || ''); put('start', it.start || ''); put('end', it.end || '');
      if (f('end')) f('end').disabled = !it.start;
      if (it.endDate) el.querySelector('.ak-until').textContent = `~ ${formatDateKo(it.endDate)}`;
      const busy = it.date ? [...host.events(it.date), ...others().filter((x) => x !== it && x.kind === 'event' && x.date === it.date)] : [];
      const hit = it.keep ? null : clash(it, busy);
      const to = hit ? freeStart(it, busy, host.nowMin ? host.nowMin(it.date) : 0) : null;
      const html = `${it.dup ? '<p class="ak-dup">이미 있어요</p>' : ''}${hit ? `<div class="ak-clash"><span>⚠ ${esc(hit.start)} ${esc(hit.title)} 일정과 겹쳐요</span>${to ? `<button type="button" data-to="${to}">${to}에 넣기</button>` : ''}<button type="button" data-keep>그대로</button></div>` : ''}`;
      if (html === shown) return;
      shown = html;
      note.innerHTML = html;
      const b = note.querySelector('[data-to]'), k = note.querySelector('[data-keep]');
      if (b) b.onclick = () => { move(b.dataset.to); draw(); changed(); };
      if (k) k.onclick = () => { it.keep = true; draw(); changed(); };
    };
    const done = () => { draw(); changed(); };
    f('title').oninput = () => { it.title = f('title').value.trim() || it.title; changed(); };
    f('title').onblur = () => { f('title').value = it.title; };
    f('date').onchange = () => {
      const v = f('date').value;
      if (v ? v >= '1900' : it.kind === 'task') { // 연도를 쓰는 중간 값(0002년)은 건너뜀
        if (it.endDate) it.endDate = ymd(addDays(parseYmd(it.endDate), Math.round((parseYmd(v) - parseYmd(it.date)) / 86400000)));
        it.date = v || null; it.keep = false;
      }
      done();
    };
    f('date').onblur = () => { f('date').value = it.date || ''; };
    if (f('start')) {
      f('start').onchange = () => { move(f('start').value); done(); };
      f('end').onchange = () => { const v = f('end').value; if (v && it.endDate) it.end = v; else if (v && toMin(v) > toMin(it.start)) { it.end = v; len = toMin(v) - toMin(it.start); it.keep = false; } done(); };
      f('end').onblur = () => { f('end').value = it.end || ''; };
    }
    draw();
    return draw;
  }

  /** 받은 답 검토 카드. onAdd(고른 것들). host는 editRow와 같음 */
  function review(box, items, host, onAdd) {
    for (const it of items) { it.dup = exists(it, host.state(), host.events); it.on = !it.dup; }
    const groups = [['event', '일정'], ['task', '할 일'], ['record', '기록']].map(([k, name]) => [name, items.filter((x) => x.kind === k)]).filter((g) => g[1].length);
    box.innerHTML = `<div class="ak-card"><div class="ak-head">받은 답에서 찾았어요 <small>${items.length}개</small></div>
      ${groups.map(([name, list]) => `<div class="ak-group">${name} ${list.length}</div>${list.map((it) => `<div class="ak-item ${it.kind}" data-i="${items.indexOf(it)}"><input type="checkbox" aria-label="${esc(it.title)} 넣기" ${it.on ? 'checked' : ''}><div class="ak-edit"></div></div>`).join('')}`).join('')}
      <div class="ak-foot"><button type="button" class="btn primary" data-act="add"></button></div></div>`;
    const btn = box.querySelector('[data-act="add"]');
    const picked = () => items.filter((x) => x.on);
    const label = () => { const n = picked().length; btn.disabled = !n; btn.textContent = n ? `고른 ${n}개 넣기` : '넣을 것을 골라 주세요'; };
    const draws = [];
    const all = () => {
      items.forEach((it, i) => {
        const was = it.dup;
        it.dup = exists(it, host.state(), host.events);
        if (it.dup !== was) { it.on = !it.dup && !it.off; box.querySelector(`.ak-item[data-i="${i}"] input[type="checkbox"]`).checked = it.on; }
      });
      label(); for (const d of draws) d();
    };
    for (const row of box.querySelectorAll('.ak-item')) {
      const it = items[+row.dataset.i];
      draws.push(editRow(row.querySelector('.ak-edit'), it, host, picked, all));
      const c = row.querySelector('input[type="checkbox"]');
      c.onchange = () => { it.on = c.checked; it.off = !c.checked; all(); }; // off: 사용자가 직접 뺌
    }
    label();
    btn.onclick = () => { const list = picked(); if (list.length) onAdd(list); };
  }

  /** "복사한 답 넣기"를 눌러 읽음. 한 번 읽으면 다음부터 돌아올 때 저절로 읽어도 되는 것으로 봄 */
  const CLIP_KEY = 'schedule.aiClip';
  async function readClip() {
    const t = await navigator.clipboard.readText();
    try { localStorage.setItem(CLIP_KEY, '1'); } catch (e) { /* 다음에도 눌러서 읽음 */ }
    return t;
  }
  /**
   * AI 사이트에서 돌아왔을 때 복사한 답을 저절로 읽음.
   * "복사한 답 넣기"를 눌러 본 브라우저에서만, 답을 기다리는 칸이 보일 때만(waiting), 넣을 줄이 들어 있을 때만 씀
   */
  async function autoClip(has, waiting) {
    try {
      if (localStorage.getItem(CLIP_KEY) !== '1' || !navigator.permissions || !navigator.clipboard) return '';
      if (!document.hasFocus()) await new Promise((r) => { window.addEventListener('focus', r, { once: true }); setTimeout(r, 1500); }); // 돌아온 바로 그때는 아직 못 읽음
      const p = await navigator.permissions.query({ name: 'clipboard-read' });
      if (p.state !== 'granted' || !waiting()) return '';
      const t = await navigator.clipboard.readText();
      return t && waiting() && !t.includes('[답하는 방법') && has(t) ? t : '';
    } catch (e) { return ''; }
  }

  return { scope, saveScope, recordLines, scopeUI, FORMAT, parse, clash, freeStart, exists, add, editRow, review, readClip, autoClip, sentTypes, allowed, narrowed, cut };
});
