/*
 * 기록 (일지·독서·운동…): PC와 휴대폰이 함께 쓰는 데이터 계산과 화면
 * - 데이터: state.records [{ id, type, date, title, body, fields, links, urls, imgs, u }]
 *           state.recordTypes [{ id, name, color, size, fields: [{ key, label, kind, unit, options }], u }]  (기록 양식)
 *   합치기·되돌리기·휴지통은 js/sync.js가 일정과 같은 방식으로 함
 * - 하루 마무리의 "오늘 한 줄"(state.notes)은 옮기지 않고 일지로 함께 보여 줌
 * - 쓰던 글(schedule.draft)과 사진(IndexedDB)은 이 기기에만
 * 브라우저에서는 window.ScheduleRecords, Node에서는 require()
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./parser.js'));
  else root.ScheduleRecords = factory(root.QuickParser);
})(typeof self !== 'undefined' ? self : this, function (P) {
  'use strict';

  const { ymd, parseYmd, addDays, formatDateKo } = P.util;
  const DIARY = 'rt-diary';
  const COLORS = ['#7048e8', '#e8590c', '#12b886', '#4c6ef5', '#e64980', '#f08c00', '#228be6', '#868e96'];
  const KINDS = [['text', '글'], ['num', '숫자'], ['rating', '별점'], ['pick', '고르기'], ['date', '날짜'], ['check', '체크']];
  const PRESETS = [
    { name: '독서', color: '#e8590c', size: 'pages', fields: [{ key: 'author', label: '지은이', kind: 'text' }, { key: 'pages', label: '쪽수', kind: 'num', unit: '쪽' }, { key: 'rating', label: '별점', kind: 'rating' }, { key: 'status', label: '상태', kind: 'pick', options: ['읽는 중', '다 읽음', '그만둠'] }] },
    { name: '운동', color: '#12b886', size: 'mins', fields: [{ key: 'mins', label: '시간', kind: 'num', unit: '분' }, { key: 'feel', label: '느낌', kind: 'pick', options: ['가벼움', '적당함', '힘듦'] }] },
    { name: '학습', color: '#4c6ef5', size: 'mins', fields: [{ key: 'mins', label: '시간', kind: 'num', unit: '분' }, { key: 'done', label: '다 이해함', kind: 'check' }] },
  ];
  const NO_TYPE = { id: '', name: '분류 없음', color: '#868e96', size: '', fields: [] };
  const defaultTypes = () => [{ id: DIARY, name: '일지', color: '#7048e8', size: '', fields: [] }];

  /* ───────── 계산 (화면 없이) ───────── */

  /** 빠진 값 채우기. 분류를 모두 지운 것(빈 목록)은 그대로 둠 */
  function fill(s) {
    s.records = Array.isArray(s.records) ? s.records.filter((r) => r && r.id) : [];
    s.recordTypes = Array.isArray(s.recordTypes) ? s.recordTypes.filter((t) => t && t.id) : defaultTypes();
    return s;
  }
  // 분류·칸은 지워도 gone 표시로 남겨, 적어 둔 값을 계속 보여 줌
  const typesOf = (s) => (s.recordTypes || []).filter((t) => !t.gone);
  const typeOf = (s, id) => {
    const t = (s.recordTypes || []).find((x) => x.id === id);
    return !t ? NO_TYPE : t.gone ? Object.assign({}, NO_TYPE, { fields: t.fields }) : t;
  };
  const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : NO_TYPE.color);
  const allFields = (t) => (Array.isArray(t.fields) ? t.fields : []).filter((f) => f && f.key);
  const fieldsOf = (t) => allFields(t).filter((f) => !f.gone);
  const filled = (v) => v !== undefined && v !== null && v !== '' && v !== false;
  /** 이 기록에서 보일 칸: 지금 칸 + 지웠지만 값이 있는 칸 */
  const fieldsFor = (t, vals) => allFields(t).filter((f) => !f.gone || filled((vals || {})[f.key]));
  const goodDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');

  /** 기록 + 오늘 한 줄. 새것부터 */
  function list(s) {
    const notes = (s.notes || []).map((n) => ({ id: n.id, type: DIARY, date: n.date, title: n.text, body: '', note: true, u: n.u }));
    return [...(s.records || []), ...notes].filter((r) => goodDate(r.date))
      .sort((a, b) => (a.date === b.date ? (a.id < b.id ? 1 : -1) : a.date < b.date ? 1 : -1));
  }
  const titleOf = (r, t) => (r.title || '').trim() || ((r.body || '').trim().split('\n')[0] || '').slice(0, 60) || (t || NO_TYPE).name;

  function fieldText(f, v) {
    if (v === undefined || v === null || v === '' || v === false) return '';
    if (f.kind === 'num') return `${v}${f.unit || ''}`;
    if (f.kind === 'rating') return '★'.repeat(Math.max(0, Math.min(5, Math.round(+v) || 0)));
    if (f.kind === 'check') return `✓ ${f.label}`;
    return String(v);
  }

  /** 찾기: 제목·내용·칸·분류·이어진 일정 이름 */
  function search(s, q) {
    const low = String(q || '').trim().toLowerCase();
    if (!low) return [];
    return list(s).filter((r) => [r.title, r.body, typeOf(s, r.type).name, ...Object.values(r.fields || {}), ...(r.links || []).map((l) => l.title), ...(r.urls || [])]
      .some((x) => typeof x !== 'boolean' && String(x ?? '').toLowerCase().includes(low)));
  }

  /** 이 일정·할 일에 이어진 기록. 반복 일정은 그 날짜 것만 */
  const linked = (s, kind, id, date) => list(s).filter((r) => (r.links || []).some((l) => l.kind === kind && l.id === id && (!date || !l.date || l.date === date)));

  /** 이번 주·이번 달·올해의 [처음, 끝] */
  function period(key, today, weekStart = 0) {
    const d = parseYmd(today);
    if (key === 'week') { const a = addDays(d, -((d.getDay() - weekStart + 7) % 7)); return [ymd(a), ymd(addDays(a, 6))]; }
    if (key === 'year') return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
    return [`${today.slice(0, 7)}-01`, `${today.slice(0, 7)}-31`];
  }
  function stats(s, key, today, weekStart) {
    const [a, b] = period(key, today, weekStart);
    const n = new Map();
    for (const r of list(s)) if (r.date >= a && r.date <= b) { const id = typeOf(s, r.type).id; n.set(id, (n.get(id) || 0) + 1); }
    const rows = [...typesOf(s), NO_TYPE].map((t) => ({ type: t, n: n.get(t.id) || 0 })).filter((x) => x.type.id || x.n);
    const max = Math.max(1, ...rows.map((x) => x.n));
    return rows.map((x) => Object.assign(x, { pct: Math.round((x.n / max) * 100) }));
  }

  /** 책장: 분량(정한 숫자 칸, 없으면 글 길이)이 같은 분류에서 가장 큰 것에 견준 높이 */
  function heights(s, recs) {
    const size = (r) => { const t = typeOf(s, r.type); const v = t.size ? +(r.fields || {})[t.size] : (r.body || '').length + (r.title || '').length; return v > 0 ? v : 0; };
    const max = {};
    for (const r of recs) max[r.type] = Math.max(max[r.type] || 0, size(r));
    return new Map(recs.map((r) => [r.id, Math.round(118 + 42 * Math.sqrt(max[r.type] ? size(r) / max[r.type] : 0))]));
  }

  /** 쓰기 창이 다루는 값만 뽑음 */
  const snap = (r) => JSON.parse(JSON.stringify({ type: r.type, date: r.date, title: r.title || '', body: r.body || '', fields: r.fields || {}, links: r.links || [], urls: r.urls || [], imgs: r.imgs || [], noAI: !!r.noAI }));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /**
   * 쓰는 사이 다른 기기에서도 고쳤을 때: 내가 건드린 것만 내 것, 나머지는 최신 것
   * clash: 같은 곳을 둘 다 다르게 고침 (내 것이 남음)
   */
  function merge3(base, mine, latest) {
    const out = {};
    let clash = false;
    for (const k of Object.keys(mine)) {
      if (same(mine[k], base[k])) { out[k] = latest[k]; continue; }
      if (Array.isArray(mine[k])) {
        const has = (list, x) => (list || []).some((y) => same(x, y));
        out[k] = [...(latest[k] || []).filter((x) => has(mine[k], x) || !has(base[k], x)), ...mine[k].filter((x) => !has(latest[k], x) && !has(base[k], x))];
      } else if (k === 'fields') {
        out[k] = Object.assign({}, latest[k]);
        for (const f of new Set([...Object.keys(mine[k]), ...Object.keys(base[k] || {})])) {
          if (same(mine[k][f], (base[k] || {})[f])) continue;
          if (!same((latest[k] || {})[f], (base[k] || {})[f]) && !same((latest[k] || {})[f], mine[k][f])) clash = true;
          if (mine[k][f] === undefined) delete out[k][f]; else out[k][f] = mine[k][f];
        }
      } else {
        if (!same(latest[k], base[k]) && !same(latest[k], mine[k])) clash = true;
        out[k] = mine[k];
      }
    }
    return { data: out, clash };
  }

  /** 웹 주소만 받음 (javascript: 같은 것은 버림). 앞이 없으면 https:// 를 붙임 */
  function cleanUrl(text) {
    const t = String(text || '').trim();
    if (!t || /\s/.test(t)) return '';
    const full = /^[a-z][a-z0-9+.-]*:/i.test(t) && !/^[^/]+:\d+(\/|$)/.test(t) ? t : `https://${t}`;
    try { const u = new URL(full); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : ''; } catch (e) { return ''; }
  }

  /* ───────── 쓰던 글 (이 기기에만) ───────── */
  const DRAFT_KEY = 'schedule.draft';
  const drafts = () => { try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch (e) { return {}; } };
  function setDraft(slot, d) {
    const all = drafts();
    if (d) all[slot] = d; else delete all[slot];
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(all)); return true; } catch (e) { return false; }
  }

  /* ───────── 사진 (이 기기의 IndexedDB에만) ───────── */
  const IMG_DB = 'schedule-img';
  const imgStore = (mode, fn) => new Promise((ok, no) => {
    const open = indexedDB.open(IMG_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('img');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('img', mode);
      const req = fn(tx.objectStore('img'));
      tx.oncomplete = () => { open.result.close(); ok(req.result); };
      tx.onerror = tx.onabort = () => { open.result.close(); no(tx.error); };
    };
  });
  const getImg = (id) => imgStore('readonly', (s) => s.get(id));
  const putImg = (id, data) => imgStore('readwrite', (s) => s.put(data, id));
  // 긴 쪽 1280px로 줄임. 다시 그리면서 찍은 위치 같은 숨은 정보도 빠짐
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const im = new Image();
      await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('사진을 읽을 수 없어요')); im.src = url; });
      const k = Math.min(1, 1280 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const cx = c.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      cx.drawImage(im, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', .85);
    } finally { URL.revokeObjectURL(url); }
  }
  // 어디에서도 쓰지 않는 40일 지난 사진 치우기 (되돌리기·휴지통에 남은 것은 둠)
  async function cleanImgs() {
    const used = ['schedule.v1', 'schedule.undo2', DRAFT_KEY].map((k) => localStorage.getItem(k) || '').join('');
    const old = Date.now() - 40 * 86400000;
    const keys = await imgStore('readonly', (s) => s.getAllKeys());
    const drop = keys.filter((k) => !used.includes(k) && parseInt(String(k).split('-')[1], 36) < old);
    if (drop.length) await imgStore('readwrite', (s) => { let r; for (const k of drop) r = s.delete(k); return r; });
  }

  /* ───────── 화면 ───────── */
  const VIEW_KEY = 'schedule.recView';
  const VIEWS = [['shelf', '책장'], ['cal', '달력'], ['card', '카드'], ['list', '목록']];
  const PERIODS = [['week', '이번 주'], ['month', '이번 달'], ['year', '올해']];

  /**
   * host: { state(), mutate(label, fn), open(html, init), close(), toast(msg), mobile, openItem(kind, id, date), eventsOn(date), render() }
   */
  function create(host) {
    const $ = (s, el) => el.querySelector(s);
    const $$ = (s, el) => Array.from(el.querySelectorAll(s));
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    const today = () => ymd(new Date());
    const md = (ds) => { const d = parseYmd(ds); return `${d.getMonth() + 1}/${d.getDate()}`; };
    const S = () => host.state();
    const WD = ['일', '월', '화', '수', '목', '금', '토'];
    const ui = Object.assign({ view: 'shelf', type: 'all', period: 'month' }, (() => { try { return JSON.parse(localStorage.getItem(VIEW_KEY) || '{}'); } catch (e) { return {}; } })(), { q: '', month: today().slice(0, 7), day: today(), months: 12, rows: 60 });
    const remember = () => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ view: ui.view, type: ui.type, period: ui.period })); } catch (e) { /* 보기만 기억 못 함 */ } };

    const chosen = () => {
      const s = S();
      return (ui.q.trim() ? search(s, ui.q) : list(s)).filter((r) => ui.type === 'all' || typeOf(s, r.type).id === ui.type);
    };
    const dot = (t) => `<i class="rc-dot" style="--c:${safeColor(t.color)}"></i>`;
    const meta = (r, t) => fieldsFor(t, r.fields).map((f) => fieldText(f, (r.fields || {})[f.key])).filter(Boolean);

    const monthHead = (k, n) => { const [y, m] = k.split('-'); return `<h3>${+m}월 <small>${y}년 · ${n}개</small></h3>`; };
    // 책 두께는 글 길이만큼, 책등 모양은 기록마다 늘 같게
    const thick = (r) => 32 + Math.min(14, Math.round(Math.sqrt((r.body || '').length) / 1.4));
    const look = (r) => [...String(r.id)].reduce((a, c) => a * 31 + c.charCodeAt(0) >>> 0, 7) % 3;

    /* 보기 */
    function shelf(recs) {
      const s = S(), h = heights(s, recs), months = new Map();
      for (const r of recs) { const k = r.date.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(r); }
      const keys = [...months.keys()];
      return keys.slice(0, ui.months).map((k) => {
        return `<div class="rc-month">${monthHead(k, months.get(k).length)}<div class="rc-shelf">${months.get(k).slice().reverse().map((r) => {
          const t = typeOf(s, r.type), name = titleOf(r, t);
          return `<button type="button" class="rc-book look${look(r)}" data-rec="${esc(r.id)}" style="--c:${safeColor(t.color)};--h:${h.get(r.id)}px;--w:${thick(r)}px" title="${esc(`${md(r.date)} ${t.name} · ${name}`)}"><span>${esc(name)}</span><small>${+r.date.slice(8)}</small></button>`;
        }).join('')}</div></div>`;
      }).join('') + (keys.length > ui.months ? '<button type="button" class="btn rc-more" data-more="months">지난 달 더 보기</button>' : '');
    }
    function rows(recs) {
      const s = S();
      return `<div class="rc-lines">${recs.map((r) => {
        const t = typeOf(s, r.type), m = meta(r, t), d = parseYmd(r.date), text = (r.title || '').trim() ? (r.body || '').trim() : '';
        return `<button type="button" class="rc-row" data-rec="${esc(r.id)}" style="--c:${safeColor(t.color)}" aria-label="${esc(`${formatDateKo(r.date)} ${t.name} ${titleOf(r, t)}`)}">
          <span class="rc-when ${['sun', '', '', '', '', '', 'sat'][d.getDay()]}"><b>${d.getDate()}</b><small>${WD[d.getDay()]}</small></span>
          <span class="rc-what"><b>${esc(titleOf(r, t))}</b>${text ? `<span class="rc-ex">${esc(text.slice(0, 120))}</span>` : ''}<small>${dot(t)}${esc([t.name, ...m].join(' · '))}</small></span></button>`;
      }).join('')}</div>`;
    }
    function lines(recs) {
      const by = new Map();
      for (const r of recs) { const k = r.date.slice(0, 7); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
      return [...by].map(([k, l]) => `<div class="rc-month">${monthHead(k, l.length)}${rows(l)}</div>`).join('');
    }
    function cards(recs) {
      const s = S();
      return `<div class="rc-cards">${recs.map((r) => {
        const t = typeOf(s, r.type), m = meta(r, t);
        return `<button type="button" class="rc-card" data-rec="${esc(r.id)}" style="--c:${safeColor(t.color)}">${(r.imgs || []).length ? `<img alt="" data-img="${esc(r.imgs[0])}" hidden>` : ''}
          <small>${dot(t)}${esc(t.name)} · ${md(r.date)}</small><b>${esc(titleOf(r, t))}</b>${r.body ? `<p>${esc(r.body.slice(0, 160))}</p>` : ''}${m.length ? `<span class="rc-meta">${m.map((x) => `<em>${esc(x)}</em>`).join('')}</span>` : ''}</button>`;
      }).join('')}</div>`;
    }
    function calendar(recs) {
      const s = S(), ws = +(s.settings || {}).weekStart || 0;
      const first = parseYmd(`${ui.month}-01`), from = addDays(first, -((first.getDay() - ws + 7) % 7));
      const by = {};
      for (const r of recs) (by[r.date] = by[r.date] || []).push(r);
      const [y, m] = ui.month.split('-');
      const cells = [];
      for (let i = 0; i < 42; i++) {
        const ds = ymd(addDays(from, i));
        if (i === 35 && ds.slice(0, 7) !== ui.month) break;
        const items = by[ds] || [];
        cells.push(`<div class="rc-day ${['sun', '', '', '', '', '', 'sat'][parseYmd(ds).getDay()]} ${ds.slice(0, 7) !== ui.month ? 'other' : ''} ${ds === today() ? 'today' : ''} ${host.mobile && ds === ui.day ? 'on' : ''}" data-day="${ds}" role="button" tabindex="0" aria-label="${esc(formatDateKo(ds))} 기록 ${items.length}개"><b>${+ds.slice(8)}</b>${items.slice(0, 3).map((r) => {
          const t = typeOf(s, r.type);
          return host.mobile ? dot(t) : `<button type="button" class="rc-chip" data-rec="${esc(r.id)}" style="--c:${safeColor(t.color)}">${esc(titleOf(r, t))}</button>`;
        }).join('')}${items.length > 3 ? `<small>+${items.length - 3}</small>` : ''}</div>`);
      }
      return `<div class="rc-calhead"><button type="button" class="btn" data-mon="-1" aria-label="이전 달">‹</button><b>${y}년 ${+m}월</b><button type="button" class="btn" data-mon="1" aria-label="다음 달">›</button></div>
        <div class="rc-cal">${WD.map((_, i) => `<span class="${['sun', '', '', '', '', '', 'sat'][(i + ws) % 7]}">${WD[(i + ws) % 7]}</span>`).join('')}${cells.join('')}</div>
        ${host.mobile ? `<h3 class="rc-dayhead">${esc(formatDateKo(ui.day))}<button type="button" class="btn" data-write="${ui.day}">＋ 쓰기</button></h3>${(by[ui.day] || []).length ? rows(by[ui.day]) : ''}` : ''}`;
    }

    function drawBody(box) {
      const recs = chosen();
      const body = $('.rc-body', box);
      if (ui.view === 'cal') body.innerHTML = calendar(recs);
      else if (!recs.length) body.innerHTML = `<div class="rc-empty"><p>${ui.q.trim() ? '찾는 기록이 없어요' : '아직 기록이 없어요'}</p>${ui.q.trim() ? '' : '<button type="button" class="btn primary" data-write="">첫 기록 쓰기</button>'}</div>`;
      else if (ui.view === 'shelf') body.innerHTML = shelf(recs);
      else body.innerHTML = (ui.view === 'card' ? cards(recs.slice(0, ui.rows)) : lines(recs.slice(0, ui.rows))) + (recs.length > ui.rows ? `<button type="button" class="btn rc-more" data-more="rows">더 보기 (${recs.length - ui.rows}개 더)</button>` : '');
      showImgs(body);
      for (const b of $$('[data-rec]', body)) b.onclick = (e) => { e.stopPropagation(); openRecord(b.dataset.rec); };
      for (const b of $$('[data-write]', body)) b.onclick = () => write({ date: b.dataset.write || today() });
      for (const b of $$('[data-more]', body)) b.onclick = () => { if (b.dataset.more === 'rows') ui.rows += 60; else ui.months += 12; drawBody(box); };
      for (const b of $$('[data-mon]', body)) b.onclick = () => { const d = parseYmd(`${ui.month}-01`); d.setMonth(d.getMonth() + +b.dataset.mon); ui.month = ymd(d).slice(0, 7); ui.day = `${ui.month}-01`; drawBody(box); };
      for (const c of $$('[data-day]', body)) {
        c.onclick = () => { if (host.mobile) { ui.day = c.dataset.day; drawBody(box); } else write({ date: c.dataset.day }); };
        c.onkeydown = (e) => { if (e.target === c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); c.onclick(); } };
      }
    }
    function drawStats(box) {
      const el = $('.rc-stat', box);
      el.innerHTML = `<div class="rc-tabs">${PERIODS.map(([k, l]) => `<button type="button" data-period="${k}" class="${ui.period === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="rc-bars">${stats(S(), ui.period, today(), +(S().settings || {}).weekStart || 0).map(({ type: t, n, pct }) => `<div style="--c:${safeColor(t.color)}"><span>${esc(t.name)}</span><b>${n}</b><i><u style="width:${pct}%"></u></i></div>`).join('')}</div>`;
      for (const b of $$('[data-period]', el)) b.onclick = () => { ui.period = b.dataset.period; remember(); drawStats(box); };
    }

    /** 기록 화면 전체를 box에 그림 */
    function render(box) {
      const s = S(), all = list(s), count = {};
      for (const r of all) { const id = typeOf(s, r.type).id; count[id] = (count[id] || 0) + 1; }
      const types = [...typesOf(s), ...(count[''] ? [NO_TYPE] : [])];
      if (ui.type !== 'all' && !types.some((t) => t.id === ui.type)) ui.type = 'all';
      const typeBtn = (id, name, icon, n) => `<span class="rc-type ${ui.type === id ? 'on' : ''}"><button type="button" data-type="${esc(id)}">${icon}<b>${esc(name)}</b><small>${n || 0}</small></button>${ui.type === id && id && id !== 'all' ? `<button type="button" class="rc-edit" data-edit="${esc(id)}" aria-label="${esc(name)} 양식 고치기" title="양식 고치기">✎</button>` : ''}</span>`;
      const ds = Object.entries(drafts()).sort((a, b) => b[1].at - a[1].at);
      const top = box.scrollTop, oldQ = box.querySelector('.rc-find'), focus = oldQ && document.activeElement === oldQ;
      box.innerHTML = `<div class="rc ${host.mobile ? 'rc-m' : 'rc-pc'}">
        <div class="rc-left"><nav class="rc-side" aria-label="기록 분류">${typeBtn('all', '전체', '', all.length)}${types.map((t) => typeBtn(t.id, t.name, dot(t), count[t.id])).join('')}<button type="button" class="rc-new" data-newtype>＋ 새 분류</button></nav>${host.mobile ? '' : '<div class="rc-stat"></div>'}</div>
        <section class="rc-main">
          <div class="rc-bar"><div class="rc-seg rc-views">${VIEWS.map(([k, l]) => `<button type="button" data-view="${k}" class="${ui.view === k ? 'on' : ''}">${l}</button>`).join('')}</div>
            ${host.mobile ? '' : `<input type="search" class="rc-find" placeholder="기록 찾기" aria-label="기록 찾기" value="${esc(ui.q)}"><button type="button" class="btn primary" data-write>기록 쓰기</button>`}</div>
          ${ds.length ? `<div class="rc-drafts"><b>쓰던 글</b>${ds.map(([k, d]) => `<button type="button" data-draft="${esc(k)}">${esc(titleOf(d.form || {}, typeOf(s, (d.form || {}).type)))}</button>`).join('')}</div>` : ''}
          ${host.mobile ? '<div class="rc-stat"></div>' : ''}
          <div class="rc-body"></div>
        </section></div>`;
      drawStats(box); drawBody(box);
      box.scrollTop = top;
      for (const b of $$('[data-type]', box)) b.onclick = () => { ui.type = b.dataset.type; ui.rows = 60; remember(); render(box); };
      for (const b of $$('[data-edit]', box)) b.onclick = () => openType(b.dataset.edit);
      $('[data-newtype]', box).onclick = () => openType();
      for (const b of $$('[data-view]', box)) b.onclick = () => { ui.view = b.dataset.view; remember(); render(box); };
      for (const b of $$('[data-draft]', box)) b.onclick = () => { const d = drafts()[b.dataset.draft]; if (d) write(d.opts || {}); };
      const w = $('.rc-bar [data-write]', box);
      if (w) w.onclick = () => write({});
      const q = $('.rc-find', box);
      if (q) { q.oninput = () => { ui.q = q.value; ui.rows = 60; drawBody(box); }; if (focus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
    }

    async function showImgs(box) {
      for (const im of $$('img[data-img]', box)) {
        try {
          const data = await getImg(im.dataset.img);
          if (data && /^data:image\//.test(data)) { im.src = data; im.hidden = false; } else im.replaceWith(Object.assign(document.createElement('span'), { className: 'rc-noimg', textContent: '다른 기기의 사진' }));
        } catch (e) { /* 사진 없이 보여 줌 */ }
      }
    }

    /* 양식 칸 */
    function fieldHtml(t, vals) {
      return fieldsFor(t, vals).map((f) => {
        const v = vals[f.key], k = esc(f.key), L = esc(f.label);
        let c;
        if (f.kind === 'num') c = `<span class="rc-num"><input type="number" step="any" inputmode="decimal" data-f="${k}" value="${esc(v)}" aria-label="${L}">${esc(f.unit || '')}</span>`;
        else if (f.kind === 'rating') c = `<span class="rc-stars" data-stars="${k}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-n="${n}" class="${+v >= n ? 'on' : ''}" aria-label="${L} ${n}점">★</button>`).join('')}</span>`;
        else if (f.kind === 'pick') c = `<span class="rc-picks" data-pick="${k}">${(f.options || []).map((o) => `<button type="button" data-v="${esc(o)}" class="${v === o ? 'on' : ''}">${esc(o)}</button>`).join('')}</span>`;
        else if (f.kind === 'date') c = `<input type="date" data-f="${k}" value="${esc(v)}" aria-label="${L}">`;
        else if (f.kind === 'check') c = `<input type="checkbox" data-f="${k}" ${v ? 'checked' : ''} aria-label="${L}">`;
        else c = `<input type="text" data-f="${k}" value="${esc(v)}" aria-label="${L}">`;
        return `<div class="rc-f"><span>${L}</span>${c}</div>`;
      }).join('');
    }

    /** 기록 열기 (오늘 한 줄이면 그 글을 고침) */
    function openRecord(id) {
      const r = list(S()).find((x) => x.id === id);
      if (r) write({ id }); else host.toast('기록이 없어졌어요');
    }

    const live = new Map(); // 자리마다 지금 열린 쓰기 창
    const ended = new Map(); // 자리마다 저장·버리기를 한 횟수 (그 뒤에 끝난 사진은 옛 글을 되살리지 않음)
    const end = (slot) => { ended.set(slot, (ended.get(slot) || 0) + 1); setDraft(slot, null); };
    /**
     * 기록 쓰기 창. opts: { id } 고치기 · { date, type, link: { kind, id, date, title } } 새로 쓰기
     * 쓰는 대로 이 기기에 임시 저장 → 창이 닫혀도 이어 쓸 수 있음
     */
    function write(opts = {}) {
      const s = S();
      // 오늘 한 줄(n…)이 다른 기기에서 기록(r-n…)으로 바뀌었으면 그 기록을 엶
      const old = opts.id ? list(s).find((r) => r.id === opts.id) || list(s).find((r) => r.id === `r-${opts.id}`) : null;
      const slot = opts.id ? `r:${opts.id}` : opts.link ? `l:${opts.link.kind}:${opts.link.id}:${opts.link.date || ''}` : 'new';
      const first = ui.type !== 'all' && typesOf(s).some((t) => t.id === ui.type) ? ui.type : (typesOf(s).find((t) => t.id === DIARY) || typesOf(s)[0] || NO_TYPE).id;
      const blank = () => snap(old || { type: opts.type || first, date: opts.date || (opts.link && opts.link.date) || today(), title: '', body: '', fields: {}, links: opts.link ? [opts.link] : [] });
      const base = JSON.stringify(blank());
      const newId = `r${uid()}`;
      const saved = drafts()[slot];
      let form = blank(), clash = false;
      if (saved && saved.form) {
        const mine = Object.assign(blank(), saved.form);
        if (old && saved.base) { const m3 = merge3(Object.assign(blank(), saved.base), mine, blank()); form = m3.data; clash = m3.clash; } else form = mine;
      }
      const resumed = JSON.stringify(form) !== base;

      host.open(`<div class="rc-w">
        <div class="rc-whead"><h3>${old ? '기록' : '기록 쓰기'}</h3><small class="rc-saved" hidden>임시 저장됨</small></div>
        ${resumed ? `<div class="rc-resume">${clash ? '다른 기기에서도 고친 기록이에요. 저장하면 여기 쓴 글이 남아요' : '쓰던 글을 이어서 써요'} <button type="button" data-act="fresh">버리기</button></div>` : ''}
        <div class="rc-types"></div>
        <input type="text" class="rc-title" name="rc-title" placeholder="제목" maxlength="200" aria-label="제목" autocomplete="off">
        <div class="rc-f"><span>날짜</span><input type="date" name="rc-date" aria-label="날짜"></div>
        <div class="rc-fields"></div>
        <textarea name="rc-body" rows="7" placeholder="내용" aria-label="내용"></textarea>
        <div class="rc-links"></div>
        <div class="rc-adds"><select name="rc-link" aria-label="일정·할 일 잇기"></select>
          <span class="rc-url"><input type="url" name="rc-url" placeholder="링크 주소" aria-label="링크 주소" autocomplete="off"><button type="button" class="btn" data-act="url">추가</button></span>
          <label class="btn rc-photo">사진 넣기 <small>이 기기에만</small><input type="file" accept="image/*" multiple hidden></label></div>
        <div class="rc-imgs"></div>
        ${host.sendsRecords && host.sendsRecords() ? '<label class="rc-noai"><input type="checkbox" name="rc-noai"> AI에 안 보냄</label>' : ''}
        <p class="rc-need" hidden>제목이나 내용을 써 주세요</p>
        <div class="rc-foot">${old ? '<button type="button" class="btn danger" data-act="del">삭제</button>' : ''}<span class="rc-sp"></span><button type="button" class="btn" data-act="close">닫기</button><button type="button" class="btn primary" data-act="save">저장</button></div>
      </div>`, (m) => {
        const title = $('[name="rc-title"]', m), date = $('[name="rc-date"]', m), body = $('[name="rc-body"]', m), url = $('[name="rc-url"]', m), pick = $('[name="rc-link"]', m);
        let loading = 0; // 넣는 중인 사진
        let gone = false; // 저장·버리기 뒤에 늦게 끝난 사진이 임시 글을 되살리지 않게
        const keep = () => {
          if (gone) return;
          const changed = JSON.stringify(form) !== base;
          const okay = setDraft(slot, changed ? { opts, form, base: JSON.parse(base), at: Date.now() } : null);
          const tag = $('.rc-saved', m);
          if (tag) { tag.hidden = !changed; tag.textContent = okay ? '임시 저장됨' : '임시 저장을 못 했어요 (저장 공간 부족)'; }
          $('.rc-need', m).hidden = true;
        };
        const drawFields = () => {
          const box = $('.rc-fields', m);
          box.innerHTML = fieldHtml(typeOf(S(), form.type), form.fields);
          for (const i of $$('[data-f]', box)) i.oninput = i.onchange = () => {
            const v = i.type === 'checkbox' ? i.checked : i.type === 'number' ? (i.value === '' ? '' : +i.value) : i.value;
            if (v === '' || v === false) delete form.fields[i.dataset.f]; else form.fields[i.dataset.f] = v;
            keep();
          };
          const choose = (wrap, key, get) => { for (const b of $$('button', wrap)) b.onclick = () => { const v = get(b); if (form.fields[key] === v) delete form.fields[key]; else form.fields[key] = v; keep(); drawFields(); }; };
          for (const w of $$('[data-stars]', box)) choose(w, w.dataset.stars, (b) => +b.dataset.n);
          for (const w of $$('[data-pick]', box)) choose(w, w.dataset.pick, (b) => b.dataset.v);
        };
        const drawTypes = () => {
          const ts = typesOf(S()), known = ts.some((t) => t.id === form.type);
          $('.rc-types', m).innerHTML = [...ts, ...(known ? [] : [NO_TYPE])].map((t) => `<button type="button" data-t="${esc(t.id)}" class="${typeOf(S(), form.type).id === t.id ? 'on' : ''}" style="--c:${safeColor(t.color)}">${esc(t.name)}</button>`).join('');
          $('.rc-w', m).style.setProperty('--c', safeColor(typeOf(S(), form.type).color));
          for (const b of $$('.rc-types [data-t]', m)) b.onclick = () => { if (b.dataset.t || !form.type) form.type = b.dataset.t; keep(); drawTypes(); drawFields(); };
        };
        const drawLinks = () => {
          $('.rc-links', m).innerHTML = form.links.map((l, i) => `<span class="rc-link"><button type="button" data-open="${i}">${l.kind === 'task' ? '☑' : '📅'} ${goodDate(l.date) ? `${md(l.date)} ` : ''}${esc(l.title)}</button><button type="button" data-cut="${i}" aria-label="잇기 풀기">×</button></span>`).join('')
            + form.urls.map((u, i) => (cleanUrl(u) ? `<span class="rc-link"><a href="${esc(cleanUrl(u))}" target="_blank" rel="noopener noreferrer">🔗 ${esc(u.replace(/^https?:\/\//, '').slice(0, 50))}</a><button type="button" data-cuturl="${i}" aria-label="링크 빼기">×</button></span>` : '')).join('');
          for (const b of $$('[data-open]', m)) b.onclick = () => { const l = form.links[+b.dataset.open]; host.openItem(l.kind, l.id, l.date); };
          for (const b of $$('[data-cut]', m)) b.onclick = () => { form.links.splice(+b.dataset.cut, 1); keep(); drawLinks(); drawPick(); };
          for (const b of $$('[data-cuturl]', m)) b.onclick = () => { form.urls.splice(+b.dataset.cuturl, 1); keep(); drawLinks(); };
        };
        let items = [];
        const drawPick = () => {
          const has = (kind, id) => form.links.some((l) => l.kind === kind && l.id === id && (!l.date || l.date === form.date));
          items = goodDate(form.date) ? [...host.eventsOn(form.date).map((e) => ({ kind: 'event', id: e.id, date: form.date, title: e.title })), ...S().tasks.filter((t) => t.date === form.date).map((t) => ({ kind: 'task', id: t.id, date: t.date, title: t.title }))].filter((x) => !has(x.kind, x.id)) : [];
          pick.innerHTML = `<option value="">일정·할 일 잇기</option>${items.map((x, i) => `<option value="${i}">${x.kind === 'task' ? '☑' : '📅'} ${esc(x.title)}</option>`).join('')}`;
          pick.disabled = !items.length;
          pick.hidden = !items.length;
        };
        const drawImgs = () => {
          $('.rc-imgs', m).innerHTML = form.imgs.map((id, i) => `<span class="rc-img"><img alt="사진 ${i + 1}" data-img="${esc(id)}" hidden><button type="button" data-cutimg="${i}" aria-label="사진 빼기">×</button></span>`).join('');
          for (const b of $$('[data-cutimg]', m)) b.onclick = () => { form.imgs.splice(+b.dataset.cutimg, 1); keep(); drawImgs(); };
          showImgs($('.rc-imgs', m));
        };
        const noai = $('[name="rc-noai"]', m);
        if (noai) noai.onchange = () => { form.noAI = noai.checked; keep(); };
        const drawAll = () => { if (noai) noai.checked = !!form.noAI; title.value = form.title; date.value = form.date; body.value = form.body; url.value = ''; drawTypes(); drawFields(); drawLinks(); drawPick(); drawImgs(); };
        const addUrl = () => {
          if (!url.value.trim()) return true;
          const u = cleanUrl(url.value);
          if (!u) { host.toast('웹 주소가 아니에요'); url.focus(); return false; }
          if (!form.urls.includes(u)) form.urls.push(u);
          url.value = ''; keep(); drawLinks();
          return true;
        };
        const save = () => {
          if (loading) { host.toast('사진을 넣고 있어요. 잠시만요'); return; }
          if (!addUrl()) return;
          form.title = title.value.trim();
          if (!form.title && !form.body.trim() && !Object.keys(form.fields).length && !form.imgs.length && !form.urls.length) { $('.rc-need', m).hidden = false; title.focus(); return; }
          if (!goodDate(form.date)) form.date = today();
          const name = titleOf(form, typeOf(S(), form.type));
          const data = JSON.parse(JSON.stringify(form));
          const b0 = JSON.parse(base);
          // 오늘 한 줄은 글만 고쳤으면 한 줄 그대로, 다른 것을 더 썼으면 기록으로 바꿈
          const line = old && old.note && JSON.stringify(Object.assign({}, data, { title: '' })) === JSON.stringify(Object.assign({}, b0, { title: '' })) && data.title;
          keep();
          const okay = host.mutate(old ? '기록을 고쳤어요' : `"${name}" 기록을 남겼어요`, (st) => {
            const find = (id) => st.records.find((r) => r.id === id);
            const put = (x) => Object.assign(x, merge3(b0, data, snap(x)).data);
            if (find(newId)) { put(find(newId)); return; } // 저장에 실패해 다시 누른 것
            if (old && old.note) {
              const n = st.notes.find((x) => x.id === old.id), rid = `r-${old.id}`;
              if (line && n) { n.text = data.title; return; }
              if (!n && find(rid)) { put(find(rid)); return; } // 그 사이 다른 기기가 기록으로 바꿈
              st.notes = st.notes.filter((x) => x.id !== old.id);
              // 어느 기기에서 바꿔도 같은 이름이라 둘로 갈라지지 않음
              st.records.push(Object.assign({ id: find(rid) ? newId : rid }, n ? merge3(b0, data, Object.assign({}, b0, { title: n.text })).data : data));
              return;
            }
            if (old && find(old.id)) put(find(old.id));
            else st.records.push(Object.assign({ id: old ? old.id : newId }, data)); // 쓰는 사이 다른 기기가 지웠어도 쓴 글은 남김
          });
          if (!okay) return; // 저장하지 못하면 쓴 글이 보이는 채로 둠
          if (data.noAI && !b0.noAI && window.ScheduleAiKit) window.ScheduleAiKit.cut(); // 앞서 AI와 나눈 대화도 다시 안 보냄
          gone = true;
          end(slot);
          host.close();
          host.render();
        };
        const own = $('.rc-w', m);
        live.set(slot, { shown: () => own.isConnected && own.offsetParent !== null, add: (id) => { form.imgs.push(id); keep(); drawImgs(); } });
        drawAll();
        title.oninput = () => { form.title = title.value; keep(); };
        body.oninput = () => { form.body = body.value; keep(); };
        date.onchange = () => { if (date.value) { form.date = date.value; keep(); drawPick(); } };
        pick.onchange = () => { const x = items[+pick.value]; if (pick.value !== '' && x) { form.links.push(x); keep(); drawLinks(); } drawPick(); };
        url.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); addUrl(); } };
        $('[data-act="url"]', m).onclick = addUrl;
        $('.rc-photo input', m).onchange = async (e) => {
          const files = Array.from(e.target.files);
          e.target.value = '';
          const btn = $('[data-act="save"]', m);
          const wait = (n) => { loading += n; btn.disabled = !!loading; btn.textContent = loading ? '사진 넣는 중…' : '저장'; };
          wait(files.length);
          const mark = ended.get(slot) || 0;
          for (const f of files) {
            try {
              const id = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
              await putImg(id, await shrink(f));
              if ((ended.get(slot) || 0) !== mark) { host.toast('먼저 저장하거나 지워서 이 사진은 넣지 못했어요'); continue; }
              const now = live.get(slot);
              if (now && now.shown()) now.add(id);
              else { // 창을 닫은 뒤: 쓰던 글에 사진만 더함
                const d = drafts()[slot] || { opts, form, base: JSON.parse(base) };
                d.form.imgs = [...(d.form.imgs || []), id]; d.at = Date.now();
                setDraft(slot, d);
              }
            } catch (err) { host.toast('이 사진은 넣지 못했어요'); } finally { wait(-1); }
          }
        };
        const fresh = $('[data-act="fresh"]', m);
        if (fresh) fresh.onclick = () => { end(slot); form = blank(); $('.rc-resume', m).remove(); $('.rc-saved', m).hidden = true; drawAll(); title.focus(); };
        const done = () => { host.close(); host.render(); };
        $('[data-act="close"]', m).onclick = done;
        $('[data-act="save"]', m).onclick = save;
        const del = $('[data-act="del"]', m);
        if (del) del.onclick = () => {
          gone = true;
          end(slot);
          host.close();
          host.mutate(`"${titleOf(old, typeOf(S(), old.type))}" 기록을 지웠어요`, (st) => { const k = old.note ? 'notes' : 'records'; st[k] = st[k].filter((x) => x.id !== old.id); });
        };
        $('.rc-w', m).onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); save(); } };
      }, 'rc-modal');
    }

    /** 기록 양식 만들기·고치기 */
    function openType(id) {
      const old = id ? typesOf(S()).find((t) => t.id === id) : null;
      const used = COLORS.find((c) => !typesOf(S()).some((t) => t.color === c)) || COLORS[0];
      let t = JSON.parse(JSON.stringify(old || { name: '', color: used, size: '', fields: [] }));
      const savedKeys = new Set(allFields(t).map((f) => f.key));
      const hidden = allFields(t).filter((f) => f.gone); // 전에 뺀 칸
      t.fields = fieldsOf(t);
      let ask = false;
      host.open('<div class="rc-w rc-form"></div>', (m) => {
        const box = $('.rc-form', m);
        const draw = () => {
          const nums = t.fields.filter((f) => f.kind === 'num');
          if (!nums.some((f) => f.key === t.size)) t.size = '';
          const n = old ? S().records.filter((r) => r.type === old.id).length : 0;
          box.innerHTML = `<div class="rc-whead"><h3>${old ? '기록 양식' : '새 분류'}</h3></div>
            ${old ? '' : `<div class="rc-picks rc-pre">${PRESETS.map((p, i) => `<button type="button" data-pre="${i}">${p.name}</button>`).join('')}</div>`}
            <input type="text" class="rc-title" name="t-name" placeholder="분류 이름" maxlength="30" aria-label="분류 이름" value="${esc(t.name)}">
            <div class="rc-f"><span>색</span><span class="rc-colors">${COLORS.map((c) => `<button type="button" data-c="${c}" style="--c:${c}" class="${c === t.color ? 'on' : ''}" aria-label="색 ${c}"></button>`).join('')}</span></div>
            ${nums.length ? `<div class="rc-f"><span>책 높이</span><span class="rc-picks">${[['', '글 길이'], ...nums.map((f) => [f.key, f.label || '숫자'])].map(([k, l]) => `<button type="button" data-size="${esc(k)}" class="${t.size === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</span></div>` : ''}
            <div class="rc-rows">${t.fields.map((f, i) => `<div class="rc-frow" data-i="${i}"><input type="text" name="label" value="${esc(f.label)}" placeholder="칸 이름" maxlength="30" aria-label="칸 이름">
              <select name="kind" aria-label="칸 종류">${KINDS.map(([k, l]) => `<option value="${k}" ${k === f.kind ? 'selected' : ''}>${l}</option>`).join('')}</select>
              ${f.kind === 'num' ? `<input type="text" name="unit" value="${esc(f.unit || '')}" placeholder="단위" maxlength="10" aria-label="단위">` : f.kind === 'pick' ? `<input type="text" name="options" value="${esc((f.options || []).join(', '))}" placeholder="쉼표로 나눠 쓰기" aria-label="고를 것">` : ''}
              <button type="button" data-up ${i ? '' : 'disabled'} aria-label="위로">↑</button><button type="button" data-cut aria-label="칸 빼기">×</button></div>`).join('')}</div>
            <div class="rc-picks rc-add">${KINDS.map(([k, l]) => `<button type="button" data-add="${k}">＋ ${l}</button>`).join('')}</div>
            <p class="rc-need" hidden>분류 이름을 써 주세요</p>
            <div class="rc-foot">${old ? `<button type="button" class="btn danger" data-act="del">${ask ? `한 번 더 누르면 지워요${n ? ` (기록 ${n}개는 남아요)` : ''}` : '분류 삭제'}</button>` : ''}<span class="rc-sp"></span><button type="button" class="btn" data-act="close">닫기</button><button type="button" class="btn primary" data-act="save">저장</button></div>`;
          const name = $('[name="t-name"]', box);
          name.oninput = () => { t.name = name.value; $('.rc-need', box).hidden = true; };
          for (const b of $$('[data-pre]', box)) b.onclick = () => { t = JSON.parse(JSON.stringify(PRESETS[+b.dataset.pre])); draw(); };
          for (const b of $$('[data-c]', box)) b.onclick = () => { t.color = b.dataset.c; draw(); };
          for (const b of $$('[data-size]', box)) b.onclick = () => { t.size = b.dataset.size; draw(); };
          for (const b of $$('[data-add]', box)) b.onclick = () => {
            const kind = b.dataset.add;
            t.fields.push(Object.assign({ key: `f${uid()}`, label: kind === 'rating' ? '별점' : '', kind }, kind === 'pick' ? { options: [] } : {}));
            draw(); $$('[name="label"]', box).pop().focus();
          };
          for (const row of $$('.rc-frow', box)) {
            const i = +row.dataset.i, f = t.fields[i];
            $('[name="label"]', row).oninput = (e) => { f.label = e.target.value; };
            $('[name="kind"]', row).onchange = (e) => { f.kind = e.target.value; draw(); };
            const u = $('[name="unit"]', row), o = $('[name="options"]', row);
            if (u) u.oninput = () => { f.unit = u.value.trim(); };
            if (o) o.oninput = () => { f.options = [...new Set(o.value.split(',').map((x) => x.trim()).filter(Boolean))]; };
            $('[data-up]', row).onclick = () => { t.fields.splice(i - 1, 0, t.fields.splice(i, 1)[0]); draw(); };
            $('[data-cut]', row).onclick = () => { t.fields.splice(i, 1); if (savedKeys.has(f.key)) hidden.push(Object.assign({}, f, { gone: true })); draw(); };
          }
          $('[data-act="close"]', box).onclick = () => host.close();
          $('[data-act="save"]', box).onclick = () => {
            t.name = t.name.trim();
            if (!t.name) { $('.rc-need', box).hidden = false; name.focus(); return; }
            const data = { name: t.name, color: t.color, size: t.size, fields: t.fields.map((f) => Object.assign({}, f, { label: (f.label || '').trim() || KINDS.find((k) => k[0] === f.kind)[1] })).concat(hidden) };
            const nid = old ? old.id : `rt${uid()}`;
            host.close();
            ui.type = nid; remember();
            host.mutate(old ? `"${t.name}" 양식을 고쳤어요` : `"${t.name}" 분류를 만들었어요`, (st) => {
              const x = st.recordTypes.find((y) => y.id === nid);
              if (x) Object.assign(x, data); else st.recordTypes.push(Object.assign({ id: nid }, data));
            });
          };
          const del = $('[data-act="del"]', box);
          if (del) del.onclick = () => {
            if (!ask) { ask = true; draw(); return; }
            host.close();
            ui.type = 'all'; remember();
            host.mutate(`"${old.name}" 분류를 지웠어요`, (st) => {
              const x = st.recordTypes.find((y) => y.id === old.id);
              if (x) x.gone = true;
            });
          };
        };
        draw();
      }, 'rc-modal');
    }

    setTimeout(() => { cleanImgs().catch(() => {}); }, 8000);
    return { render, write, openRecord, openType, show: (opts) => { Object.assign(ui, opts); remember(); } };
  }

  return { safeColor, merge3, snap, typesOf, fieldsFor, fill, list, titleOf, typeOf, fieldText, search, linked, period, stats, heights, cleanUrl, create, DIARY };
});
