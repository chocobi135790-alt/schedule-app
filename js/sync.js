/*
 * 동기화·백업 도우미
 * - stamp: 바뀐 일정·할 일에 수정 시각(u)을 붙이고, 지운 것은 tomb에 기록
 * - merge: 두 기기의 데이터를 항목 단위로 합침 (더 최근에 고친 쪽이 이김, 지운 기록 존중)
 * - clean: 읽은 데이터에서 화면에 코드로 끼어들 수 있는 값을 걸러 냄 (고친 백업 파일 대비). 글은 그대로 둠
 * - undoLog: 되돌리기 기록 (바뀐 부분만). 새 종류의 데이터는 ITEM_KEYS에 넣으면 함께 됨
 * - GitHubStore: 비공개 GitHub 저장소의 파일 하나에 데이터를 저장 (브라우저에서 바로 호출)
 * 브라우저에서는 window.ScheduleSync, Node에서는 require()
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScheduleSync = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // notes: 하루 마무리 "오늘 한 줄" { id: 'n' + 날짜, date, text }, records: 기록, recordTypes: 기록 양식 (js/records.js)
  const ITEM_KEYS = ['events', 'tasks', 'notes', 'records', 'recordTypes'];
  const TRASH_KEYS = { event: 'events', task: 'tasks', record: 'records' }; // 휴지통에 들어가는 종류 → 데이터 이름
  const META_KEYS = ['props', 'templates', 'settings'];
  const TOMB_DAYS = 120;
  // 휴지통: 30일 동안 둠. 300개까지는 꼭 두고, 그보다 많으면 크기를 보며 3000개까지 (저장 공간을 너무 쓰지 않게)
  const TRASH_DAYS = 30, TRASH_MAX = 300, TRASH_MORE = 3000, TRASH_CHARS = 5e5;
  const DAY = 86400000;

  const withoutU = (x) => JSON.stringify(Object.assign({}, x, { u: 0 }));
  const metaOf = (s) => JSON.stringify(META_KEYS.map((k) => s[k]));
  const trashKey = (t) => `${t.kind}|${t.item && t.item.id}|${t.at}`;
  // 칸이 적힌 순서와 상관없이 내용이 같으면 같은 글자가 됨 (두 기기의 데이터를 비교할 때)
  const sorted = (x) => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted(x[k])])) : x);
  const canon = (x) => JSON.stringify(sorted(x)) || '';
  /** 휴지통이 너무 커지면 오래된 것부터 뺌 (앞쪽이 최근 것) */
  function trimTrash(list) {
    let n = 0, chars = 0;
    for (const t of list) {
      if (n >= TRASH_MAX && (n >= TRASH_MORE || (chars += JSON.stringify(t).length) > TRASH_CHARS)) break;
      n++;
    }
    return n === list.length ? list : list.slice(0, n);
  }
  // trashGone: 휴지통에서 뺀 것 { 휴지통 열쇠: 뺀 시각 }. 다른 기기에 남은 것이 동기화로 다시 들어오지 않게
  const goneOf = (s) => (s.trashGone && typeof s.trashGone === 'object' && !Array.isArray(s.trashGone) ? s.trashGone : {});
  // 휴지통에 어차피 없을 만큼 오래된 표시는 지움
  const oldGone = (k, now) => +k.slice(k.lastIndexOf('|') + 1) < now - (TRASH_DAYS + 1) * DAY;
  /** 휴지통에서 빠진 것을 적고, 되돌리기로 다시 들어온 것은 back 시각을 붙여 표시보다 나중으로 (s를 직접 고침) */
  function noteTrash(prev, s, now) {
    const gone = {};
    for (const [k, t] of Object.entries(goneOf(s))) if (!oldGone(k, now)) gone[k] = t;
    const cur = new Set((s.trash || []).map(trashKey));
    for (const t of prev || []) if (!cur.has(trashKey(t))) gone[trashKey(t)] = Math.max(now, t.back || 0); // 두 기기의 시계가 어긋나도 뺀 것이 이김
    s.trash = (s.trash || []).map((t) => {
      const k = trashKey(t);
      if (!gone[k]) return t;
      const back = Math.max(now, gone[k] + 1);
      delete gone[k];
      return Object.assign({}, t, { back });
    });
    if (Object.keys(gone).length || s.trashGone) s.trashGone = gone;
  }

  /* ───────── 읽은 데이터 거르기 ───────── */
  // 사람이 쓴 글: 화면에 낼 때 esc()로 바꾸므로 그대로 둠. 새로 글 칸을 만들면 여기에 넣어야 따옴표 같은 글자가 안 빠짐
  const TEXT_KEYS = new Set(['title', 'memo', 'location', 'name', 'label', 'text', 'body', 'unit', 'urls', 'icsUid', 'savedAt']);
  const NUM_KEYS = new Set(['u', 'at', 'back', 'metaU', 'width', 'days', 'interval', 'weekStart', 'dayStartHour', 'dayEnd', 'wrapHour', 'focusMins', 'newDur', 'notify', 'notifyExtra']);
  const ONE_KEYS = new Set(['id', 'start', 'end', 'date', 'endDate', 'until']); // 목록이나 묶음이 오면 안 되는 칸
  const LIST_KEYS = new Set([...ITEM_KEYS, 'templates', 'trash']);
  const strip = (x) => x.replace(/[<>"'&`]/g, '');
  const toNum = (x) => (typeof x === 'string' ? parseFloat(x) : x);
  const head = (re, x) => (re.exec(x) || [null])[0];
  function cleanStr(key, x) {
    if (TEXT_KEYS.has(key)) return x;
    if (key === 'color') return !x || /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(x) ? x : '#4c6ef5';
    if (key === 'start' || key === 'end') return x && head(/^\d{1,2}:\d{2}/, x);
    if (key === 'endDate' || key === 'until') return x && head(/^\d{4}-\d{2}-\d{2}/, x);
    if (key === 'date') return head(/^\d{4}-\d{2}-\d{2}/, x) || strip(x);
    return strip(x);
  }
  /** 데이터를 직접 고쳐서 돌려줌. 앱이 만든 데이터는 하나도 바뀌지 않음 */
  function clean(node, key = '') {
    if (key === 'color' && node != null && typeof node !== 'string') return '#4c6ef5';
    if (ONE_KEYS.has(key) && node && typeof node === 'object') return null;
    if (NUM_KEYS.has(key)) {
      if (Array.isArray(node)) return node.map(toNum).filter(Number.isFinite);
      if (typeof node === 'string') { const n = toNum(node); return Number.isFinite(n) ? n : undefined; }
    }
    if (typeof node === 'string') return cleanStr(key, node);
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      if (LIST_KEYS.has(key)) node = node.filter((x) => x && typeof x === 'object');
      // 기록 양식의 고르기 목록(options)은 글자 그대로가 글
      node.forEach((x, i) => { node[i] = key === 'options' && typeof x === 'string' ? x : clean(x, typeof x === 'string' ? key : ''); });
      return node;
    }
    const free = key === 'fields' || key === 'props'; // { 칸 아이디: 적은 값 }
    for (const k of Object.keys(node)) {
      const v = node[k], k2 = strip(k);
      const v2 = free && typeof v === 'string' ? v : clean(v, free ? '' : k2); // 고친 이름으로 검사
      if (k2 === k && v2 !== undefined && k !== '__proto__') { node[k] = v2; continue; }
      delete node[k];
      if (k2 !== '__proto__' && v2 !== undefined && !Object.prototype.hasOwnProperty.call(node, k2)) node[k2] = v2;
    }
    return node;
  }

  /** before → after 사이에 바뀐 항목에 수정 시각을 붙임 (after를 직접 고침) */
  function stamp(before, after, now) {
    after.tomb = after.tomb || {};
    for (const key of ITEM_KEYS) {
      const prev = new Map(((before && before[key]) || []).map((x) => [x.id, x]));
      const cur = new Set();
      for (const x of after[key] || []) {
        cur.add(x.id);
        const p = prev.get(x.id);
        if (!p || withoutU(p) !== withoutU(x)) {
          x.u = now;
          delete after.tomb[x.id]; // 되살린 항목
        }
      }
      for (const id of prev.keys()) if (!cur.has(id)) after.tomb[id] = now;
    }
    if (!before || metaOf(before) !== metaOf(after)) after.metaU = now;
    noteTrash(before && before.trash, after, now);
    return after;
  }

  /** 지운 항목 목록 (휴지통에 넣을 것): before에는 있고 after에는 없는 것 */
  function removedItems(before, after) {
    const out = [];
    for (const [kind, key] of Object.entries(TRASH_KEYS)) {
      const cur = new Set((after[key] || []).map((x) => x.id));
      for (const x of before[key] || []) if (!cur.has(x.id)) out.push({ kind, item: x });
    }
    return out;
  }

  /** 두 데이터를 합친 새 데이터 (a의 화면 배치 등 기기별 설정은 a를 유지) */
  function merge(a, b, now = Date.now()) {
    b = clean(clone(b)); // 아이디를 먼저 걸러야 같은 것끼리 만남
    const out = Object.assign({}, a);
    const tomb = Object.assign({}, a.tomb || {});
    for (const [id, t] of Object.entries(b.tomb || {})) tomb[id] = Math.max(tomb[id] || 0, t);
    const cutoff = now - TOMB_DAYS * 86400000;
    for (const id of Object.keys(tomb)) if (tomb[id] < cutoff) delete tomb[id];

    const arr = (x) => (Array.isArray(x) ? x.filter((y) => y && typeof y === 'object') : []); // 고친 파일이라 목록이 아닐 수도 있음
    for (const key of ITEM_KEYS) {
      const map = new Map();
      for (const x of arr(a[key])) map.set(x.id, x);
      for (const x of arr(b[key])) {
        const cur = map.get(x.id);
        if (!cur || (x.u || 0) > (cur.u || 0)) { map.set(x.id, x); continue; }
        if ((x.u || 0) < (cur.u || 0)) continue;
        // 고친 시각이 같은데 내용이 다르면 어느 기기에서나 같은 쪽을 고르고, 시각을 1 올려 진 쪽의 되돌리기가 덮어쓰지 않게 함
        const p = canon(x), q = canon(cur);
        if (p !== q) map.set(x.id, Object.assign({}, p > q ? x : cur, { u: (x.u || 0) + 1 }));
      }
      out[key] = Array.from(map.values()).filter((x) => !(tomb[x.id] && tomb[x.id] >= (x.u || 0)));
    }
    out.tomb = tomb;

    const newer = (b.metaU || 0) - (a.metaU || 0);
    // 두 쪽에 다 있는 값이 서로 다른지 (설정은 한쪽에만 있는 칸은 빼고 봄)
    const clash = (k, x, y) => x !== undefined && y !== undefined && (k === 'settings' ? Object.keys(x || {}).some((c) => y && y[c] !== undefined && canon(x[c]) !== canon(y[c])) : canon(x) !== canon(y));
    // 같은 시각에 다르게 고쳤으면 시각을 1 올려, 진 쪽의 되돌리기가 다른 기기의 설정을 덮지 않게 함
    if (newer === 0 && META_KEYS.some((k) => clash(k, a[k], b[k]))) out.metaU = (a.metaU || 0) + 1;
    for (const k of META_KEYS) {
      if (b[k] === undefined) continue;
      if (newer > 0 || a[k] === undefined || (newer === 0 && canon(b[k]) > canon(a[k]))) out[k] = b[k];
      // 한쪽에만 있는 설정 칸은 채워 둠 (앱 버전이 달라도 서로 지우지 않게)
      if (newer === 0 && k === 'settings') out[k] = Object.assign({}, a[k], b[k], out[k]);
    }
    if (newer > 0) out.metaU = b.metaU;

    const gone = {};
    for (const s of [a, b]) for (const [k, t] of Object.entries(goneOf(s))) if (!oldGone(k, now)) gone[k] = Math.max(gone[k] || 0, +t || 0);
    const alive = {};
    for (const [kind, key] of Object.entries(TRASH_KEYS)) alive[kind] = new Set(out[key].map((x) => x.id));
    const bin = new Map();
    for (const t of [...arr(a.trash), ...arr(b.trash)]) {
      const k = trashKey(t), cur = bin.get(k), back = t.back || 0;
      if (!t.item || !(t.at >= now - TRASH_DAYS * DAY)) continue; // 30일 지난 것
      if (alive[t.kind] && alive[t.kind].has(t.item.id)) continue; // 다시 살아난 항목
      if (gone[k] && gone[k] >= back) continue; // 어느 기기에서든 휴지통에서 뺀 것
      if (!cur || back > (cur.back || 0) || (back === (cur.back || 0) && canon(t) > canon(cur))) bin.set(k, t);
    }
    for (const k of bin.keys()) delete gone[k];
    out.trashGone = gone;
    out.trash = trimTrash([...bin].sort(([k1, x], [k2, y]) => y.at - x.at || (k1 < k2 ? -1 : 1)).map(([, t]) => t));
    return out;
  }

  /** 동기화·백업에 담을 부분 */
  function payload(s) {
    return {
      app: 'schedule', version: 1, savedAt: new Date().toISOString(),
      events: s.events, tasks: s.tasks, notes: s.notes || [], tomb: s.tomb || {}, metaU: s.metaU || 0,
      props: s.props, templates: s.templates, settings: s.settings, trash: s.trash || [], trashGone: goneOf(s),
      records: s.records || [], recordTypes: s.recordTypes || [],
    };
  }

  /**
   * 루틴을 고치는 동안 다른 기기에서도 그 루틴을 고쳤을 때: 지금 것(now)에 내가 바꾼 것만 얹음
   * mine: { name, items, from } from[i] = 고치기 전(base) 몇 번째 일정이었는지, 새로 넣은 것은 -1
   */
  function mergeRoutine(base, mine, now) {
    const name = mine.name !== base.name ? mine.name : now.name;
    const eq = (x, y) => canon(x) === canon(y);
    if (eq(now.items, base.items)) return { name, items: mine.items.slice() };
    // 고치기 전 일정이 지금 어느 자리에 있는지 먼저 모두 정해 둠 (고치면서 찾으면 방금 고친 것을 또 고칠 수 있음)
    const used = new Set();
    const spot = base.items.map((b) => { const at = now.items.findIndex((x, j) => !used.has(j) && eq(x, b)); if (at >= 0) used.add(at); return at; });
    const items = now.items.slice(), more = [];
    base.items.forEach((b, i) => {
      const k = mine.from.indexOf(i), m = k < 0 ? null : mine.items[k];
      if (m && eq(m, b)) return; // 내가 안 바꾼 것은 지금 것 그대로
      if (spot[i] >= 0) items[spot[i]] = m; // null = 뺀 것
      else if (m && !now.items.some((x, j) => !used.has(j) && eq(x, m))) more.push(m); // 둘 다 고쳤으면 둘 다 남김
    });
    mine.from.forEach((i, k) => { if (i < 0) more.push(mine.items[k]); });
    return { name, items: [...items.filter(Boolean), ...more] };
  }

  /** 담긴 내용이 같은지 (저장 시각 제외). 일정·할 일·기록·휴지통은 순서가 뜻이 없어 순서만 다르면 같은 것 */
  function sameData(a, b) {
    const by = (list, key) => (Array.isArray(list) ? list : []).slice().sort((x, y) => { const p = key(x), q = key(y); return p < q ? -1 : p > q ? 1 : 0; });
    const pick = (s) => {
      const p = payload(s);
      delete p.savedAt;
      for (const k of ITEM_KEYS) p[k] = by(p[k], (x) => x && x.id);
      p.trash = by(p.trash, (t) => (t ? trashKey(t) : ''));
      return canon(p);
    };
    return pick(a) === pick(b);
  }

  /* ───────── 되돌리기: 바뀐 부분만 기록 ───────── */
  const DATA_KEY = 'schedule.v1';
  const OLD_UNDO_KEY = 'schedule.undo'; // 0.56v까지: 앱 데이터 전체를 여러 장 저장
  const UNDO_KEY = 'schedule.undo2';
  const UNDO_MAX = 40;
  const UNDO_CHARS = 1e6;
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

  /**
   * before → after 한 번의 변경을 되돌릴 기록 (stamp 뒤에 부름)
   * items[종류]: { id, b: 전 모습(없었으면 null), n: 원래 순서, p: 전 시각, a: 바꾼 시각, gone: 지웠으면 1 }
   * meta: 분류·루틴·설정의 전 모습, layout: 화면 배치의 전 모습, order: 순서를 바꿨을 때만 전 순서
   * cut/add: 휴지통에서 빠진 것 / 새로 들어간 것
   * one: 추가·고침·삭제가 섞였거나 여러 개를 함께 고친 한 묶음 (예: 반복 일정에서 이것만 고치기, 백업 불러오기) → 전부 되돌리거나 전부 그대로 둠
   *      한쪽만 되돌리면 같은 일정이 겹치거나 사라질 수 있음
   */
  function undoRecord(before, after) {
    const rec = { items: {} };
    const bt = before.tomb || {}, at = after.tomb || {};
    let added = 0, edited = 0, gone = 0, split = false;
    for (const key of ITEM_KEYS) {
      const prev = before[key] || [], cur = after[key] || [];
      const curMap = new Map(cur.map((x) => [x.id, x])), prevIds = new Set(prev.map((x) => x.id));
      const list = [];
      prev.forEach((x, n) => {
        const c = curMap.get(x.id);
        if (!c) { gone = 1; list.push({ id: x.id, b: clone(x), n, p: x.u || 0, a: at[x.id] || 0, gone: 1 }); }
        else if (withoutU(x) !== withoutU(c)) { edited++; list.push({ id: x.id, b: clone(x), n, p: x.u || 0, a: c.u || 0 }); }
      });
      for (const x of cur) {
        if (prevIds.has(x.id)) continue;
        added = 1;
        if (x.exdates && x.exdates.length) split = true; // 따로 뺀 날이 있는 반복 일정: 뺀 날의 일정과 짝
        list.push({ id: x.id, b: null, p: bt[x.id] || 0, a: x.u || 0 });
      }
      if (list.length) rec.items[key] = list;
      const kept = prev.filter((x) => curMap.has(x.id)).map((x) => x.id);
      if (!same(kept, cur.filter((x) => prevIds.has(x.id)).map((x) => x.id))) (rec.order = rec.order || {})[key] = prev.map((x) => x.id);
    }
    if (added + gone + Math.min(edited, 2) > 1 || split) rec.one = 1;
    const v = {};
    for (const k of META_KEYS) if (!same(before[k], after[k])) v[k] = before[k] === undefined ? null : clone(before[k]);
    if (Object.keys(v).length) rec.meta = { v, p: before.metaU || 0, a: after.metaU || 0 };
    if (!same(before.layout, after.layout)) rec.layout = before.layout === undefined ? null : clone(before.layout);
    const t0 = before.trash || [], t1 = after.trash || [];
    const k0 = new Set(t0.map(trashKey)), k1 = new Set(t1.map(trashKey));
    const cut = [];
    t0.forEach((t, n) => { if (!k1.has(trashKey(t))) cut.push([n, clone(t)]); });
    const add = t1.filter((t) => !k0.has(trashKey(t))).map(trashKey);
    if (cut.length) rec.cut = cut;
    if (add.length) rec.add = add;
    return rec;
  }

  /**
   * 마지막 기록 하나를 되돌림 (state와 list를 직접 고침). 기록이 없으면 null
   * 바꾼 뒤로 누가 또 고친 항목은 건드리지 않고 skipped로 셈. done: 하나라도 되돌렸으면 true
   */
  function undoLast(state, list, now) {
    const rec = list.pop();
    if (!rec) return null;
    state.tomb = state.tomb || {};
    const all = [];
    for (const key of ITEM_KEYS) for (const r of rec.items[key] || []) all.push([key, r]);
    let n = now; // 되돌린 것이 바꾼 것보다 나중이어야 다른 기기에도 전달됨
    for (const [, r] of all) n = Math.max(n, r.a + 1);
    if (rec.meta) n = Math.max(n, rec.meta.a + 1);

    const untouched = ([key, r]) => {
      const x = (state[key] || []).find((y) => y.id === r.id);
      if (!r.gone) return !!x && (x.u || 0) === r.a;
      return !x && (state.tomb[r.id] || 0) === r.a; // 지운 기록이 오래되어 정리됐으면 그 뒤를 알 수 없어 그대로 둠
    };
    const ok = all.filter(untouched);
    let skipped = all.length - ok.length;
    if (rec.one && skipped) return { done: false, skipped: all.length };

    // 같은 항목을 다룬 바로 앞 기록이 이어지는 것이면 새 시각으로 맞춤 (사이에 다른 기기가 고쳤으면 시각이 달라 그대로 둠)
    const relink = (find, p) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const e = find(list[i]);
        if (e) { if (e.a === p) e.a = n; return; }
      }
    };
    for (const key of ITEM_KEYS) {
      const mine = ok.filter(([k]) => k === key).map(([, r]) => r);
      if (mine.length) {
        const edit = new Map(mine.filter((r) => r.b && !r.gone).map((r) => [r.id, r]));
        const drop = new Set(mine.filter((r) => !r.b).map((r) => r.id));
        const arr = (state[key] || []).filter((x) => !drop.has(x.id)).map((x) => (edit.has(x.id) ? Object.assign(clone(edit.get(x.id).b), { u: n }) : x));
        for (const r of mine.filter((y) => y.gone).sort((x, y) => x.n - y.n)) arr.splice(Math.min(r.n, arr.length), 0, Object.assign(clone(r.b), { u: n }));
        state[key] = arr;
        for (const r of mine) relink((rec2) => (rec2.items[key] || []).find((e) => e.id === r.id), r.p);
      }
      if (rec.order && rec.order[key]) {
        const pos = new Map(rec.order[key].map((id, i) => [id, i]));
        const where = (x) => (pos.has(x.id) ? pos.get(x.id) : Infinity);
        state[key] = state[key].map((x, i) => [x, i]).sort((x, y) => (where(x[0]) === where(y[0]) ? x[1] - y[1] : where(x[0]) - where(y[0]))).map(([x]) => x);
      }
    }
    const alive = new Set();
    for (const key of ITEM_KEYS) for (const x of state[key] || []) alive.add(x.id);
    for (const [, r] of ok) { if (alive.has(r.id)) delete state.tomb[r.id]; else state.tomb[r.id] = n; }

    let metaDone = false;
    if (rec.meta) {
      if ((state.metaU || 0) === rec.meta.a) {
        for (const [k, v] of Object.entries(rec.meta.v)) { if (v === null) delete state[k]; else state[k] = v; }
        state.metaU = n;
        metaDone = true;
        relink((r) => r.meta, rec.meta.p);
      } else skipped++;
    }
    if (rec.layout) state.layout = rec.layout;

    // 이 변경으로 휴지통에 들어간 것은 빼고 (지운 채로 남는 것만 둠), 휴지통에서 빠졌던 것은 제자리에
    const add = new Set(rec.add || []);
    const stay = new Set(all.filter(([, r]) => r.gone && !alive.has(r.id)).map(([, r]) => r.id));
    const trash = (state.trash || []).filter((t) => !add.has(trashKey(t)) || stay.has(t.item.id));
    const have = new Set(trash.map(trashKey));
    for (const [i, t] of rec.cut || []) if (!alive.has(t.item && t.item.id) && !have.has(trashKey(t))) trash.splice(Math.min(i, trash.length), 0, t);
    const old = state.trash;
    state.trash = trimTrash(trash);
    noteTrash(old, state, n);
    return { done: ok.length > 0 || metaDone || !skipped, skipped };
  }

  /** 0.56v까지의 기록(전체 모습 여러 장)을 새 기록으로. 확인되지 않는 것부터 그 앞은 버림 */
  function undoFromOld(text, state, fix) {
    let snaps;
    try { snaps = JSON.parse(text); } catch (e) { return []; }
    if (!Array.isArray(snaps)) return [];
    const recs = [], olds = [];
    let next = state;
    for (let i = snaps.length - 1; i >= 0 && recs.length < UNDO_MAX; i--) {
      let old, rec;
      try { old = fix(JSON.parse(snaps[i])); rec = undoRecord(old, next); } catch (e) { break; }
      // 한 번에 바꾼 것은 시각이 모두 같음. 섞여 있으면 다른 기기의 변경이 낀 것
      const times = new Set();
      for (const key of ITEM_KEYS) for (const r of rec.items[key] || []) times.add(r.a);
      if (rec.meta) times.add(rec.meta.a);
      if (times.size > 1) break;
      recs.unshift(rec); olds.unshift(old);
      next = old;
    }
    // 정말 옛 모습으로 돌아가는지 끝까지 되돌려 봄
    const look = (s) => JSON.stringify([ITEM_KEYS.map((k) => (s[k] || []).map(withoutU)), META_KEYS.map((k) => s[k]), s.layout, (s.trash || []).map(trashKey)]);
    const trial = clone(state), list = clone(recs);
    for (let i = recs.length - 1; i >= 0; i--) {
      const r = undoLast(trial, list, Date.now());
      if (r.skipped || look(fix(trial)) !== look(olds[i])) return recs.slice(i + 1);
    }
    return recs;
  }

  /**
   * 되돌리기 기록 (이 기기에만 저장, 동기화 안 함)
   * storage: localStorage, state: 지금 데이터(옛 기록을 옮길 때 비교), fix: 데이터 기본값 채우기
   */
  function undoLog(storage, state, fix = (s) => s) {
    let list = [];

    // 저장 공간이 부족하면 최근 것부터 들어가는 만큼만. 하나도 안 되면 저장된 기록을 지움 (옛 기록이 남으면 안 됨)
    // 모두 저장했으면 true
    function write() {
      const parts = list.map((r) => JSON.stringify(r));
      let total = parts.reduce((n, x) => n + x.length + 1, 0);
      while (parts.length > UNDO_MAX || (total > UNDO_CHARS && parts.length > 1)) { total -= parts.shift().length + 1; list.shift(); }
      for (let from = 0; from < parts.length; from += Math.ceil((parts.length - from) / 2)) {
        try { storage.setItem(UNDO_KEY, `{"v":2,"list":[${parts.slice(from).join(',')}]}`); return from === 0; } catch (e) { /* 줄여서 다시 */ }
      }
      storage.removeItem(UNDO_KEY);
      return !parts.length;
    }
    // 동기화를 켜 두었으면 옛 기록에 다른 기기의 변경이 섞였는지 확실히 가릴 수 없음
    const synced = () => { try { return !!JSON.parse(storage.getItem('schedule.sync') || '{}').token; } catch (e) { return false; } };

    const old = storage.getItem(OLD_UNDO_KEY);
    if (old !== null) { // 예전 앱이 남긴 기록. 새 기록이 있어도 그 사이 예전 앱을 쓴 것이라 버림
      try { list = synced() ? [] : undoFromOld(old, state, fix); } catch (e) { list = []; }
      const saved = write();
      storage.removeItem(OLD_UNDO_KEY);
      if (!saved) write(); // 옛 기록이 비운 자리에 모두 다시
    } else {
      try {
        const d = JSON.parse(storage.getItem(UNDO_KEY) || 'null');
        if (d && d.v === 2 && Array.isArray(d.list) && d.list.every((r) => r && r.items)) list = d.list;
      } catch (e) { /* 깨진 기록은 버림 */ }
    }

    return {
      size: () => list.length,
      add(before, after) { list.push(undoRecord(before, after)); },
      undo: (s, now = Date.now()) => undoLast(s, list, now),
      /** 일정을 먼저 저장하고 되돌리기 기록을 저장. 일정을 저장하지 못했으면 false */
      save(s) {
        const text = JSON.stringify(s);
        try { storage.setItem(DATA_KEY, text); } catch (e) {
          storage.removeItem(UNDO_KEY); // 기록보다 일정이 먼저
          try { storage.setItem(DATA_KEY, text); } catch (e2) { return false; }
        }
        write();
        return true;
      },
    };
  }

  /* ───────── GitHub 저장소에 저장 ───────── */
  const toB64 = (text) => {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const fromB64 = (b64) => {
    const bin = atob(String(b64).replace(/\s/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  };

  class SyncError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }

  /**
   * cfg: { token, repo: '아이디/저장소', branch: 'data', path: 'schedule.json' }
   * 브랜치가 없으면 기본 브랜치에서 새로 만듦
   */
  function GitHubStore(cfg, fetchImpl) {
    const f = fetchImpl || ((...a) => fetch(...a));
    const api = `https://api.github.com/repos/${cfg.repo}`;
    const branch = cfg.branch || 'data';
    const path = (cfg.path || 'schedule.json').split('/').map(encodeURIComponent).join('/');
    const headers = (extra) => Object.assign({
      Authorization: `Bearer ${cfg.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    }, extra || {});

    async function call(url, opts = {}) {
      const res = await f(url, Object.assign({ cache: 'no-store' }, opts, { headers: headers(opts.headers) }));
      if (!res.ok) {
        let msg = '';
        try { msg = (await res.json()).message || ''; } catch (e) { /* 본문 없음 */ }
        throw new SyncError(msg || `HTTP ${res.status}`, res.status);
      }
      return res;
    }

    /** 비공개 저장소인지 확인. 공개이거나 알 수 없으면 오류 (일정이 다른 사람에게 보이지 않게) */
    async function privateRepo() {
      const repo = await (await call(api)).json();
      if (repo.private !== true) throw new SyncError('공개 저장소라서 동기화하지 않았어요. 비공개 저장소를 연결해 주세요', 'public');
      return repo;
    }

    async function ensureBranch() {
      const repo = await privateRepo();
      const ref = await (await call(`${api}/git/ref/heads/${encodeURIComponent(repo.default_branch)}`)).json();
      await call(`${api}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: ref.object.sha }) });
    }

    return {
      /** 저장소 접근 확인 (공개 저장소이거나 권한 문제면 오류) */
      async check() {
        const repo = await privateRepo();
        if (repo.permissions && !repo.permissions.push) throw new SyncError('이 토큰으로는 저장소에 쓸 수 없습니다', 403);
        return { private: repo.private, name: repo.full_name };
      },
      /** { sha, data } (아직 파일이 없으면 둘 다 null). 공개 저장소의 일정은 받지도 않음 */
      async get() {
        await privateRepo();
        let meta;
        try {
          meta = await (await call(`${api}/contents/${path}?ref=${encodeURIComponent(branch)}&t=${Date.now()}`)).json();
        } catch (e) {
          if (e.status === 404) return { sha: null, data: null };
          throw e;
        }
        let text;
        if (meta.content && meta.encoding === 'base64') text = fromB64(meta.content);
        else text = await (await call(`${api}/git/blobs/${meta.sha}`, { headers: { Accept: 'application/vnd.github.raw+json' } })).text();
        return { sha: meta.sha, data: JSON.parse(text) };
      },
      /** 저장. 다른 기기가 먼저 저장했으면 status 409 오류. 연결한 뒤에 공개로 바뀌었을 수도 있어 올릴 때마다 확인 */
      async put(data, sha) {
        await privateRepo();
        const body = { message: `일정 동기화 ${new Date().toISOString()}`, content: toB64(JSON.stringify(data)), branch };
        if (sha) body.sha = sha;
        const send = () => call(`${api}/contents/${path}`, { method: 'PUT', body: JSON.stringify(body) });
        try {
          return (await (await send()).json()).content.sha;
        } catch (e) {
          // 브랜치가 아직 없음 → 만들고 다시
          if (!sha && (e.status === 404 || e.status === 422) && /branch|ref/i.test(e.message)) {
            await ensureBranch();
            await privateRepo(); // 브랜치를 만드는 사이에 공개로 바뀌었을 수도 있음
            return (await (await send()).json()).content.sha;
          }
          throw e;
        }
      },
    };
  }

  return { TRASH_KEYS, clean, stamp, removedItems, trimTrash, merge, mergeRoutine, payload, sameData, undoLog, GitHubStore, SyncError, toB64, fromB64 };
});
