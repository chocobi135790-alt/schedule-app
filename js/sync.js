/*
 * 동기화·백업 도우미
 * - stamp: 바뀐 일정·할 일에 수정 시각(u)을 붙이고, 지운 것은 tomb에 기록
 * - merge: 두 기기의 데이터를 항목 단위로 합침 (더 최근에 고친 쪽이 이김, 지운 기록 존중)
 * - GitHubStore: 비공개 GitHub 저장소의 파일 하나에 데이터를 저장 (브라우저에서 바로 호출)
 * 브라우저에서는 window.ScheduleSync, Node에서는 require()
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScheduleSync = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ITEM_KEYS = ['events', 'tasks', 'notes']; // notes: 하루 마무리 "오늘 한 줄" { id: 'n' + 날짜, date, text }
  const META_KEYS = ['props', 'templates', 'settings'];
  const TOMB_DAYS = 120;
  const TRASH_MAX = 300;

  const withoutU = (x) => JSON.stringify(Object.assign({}, x, { u: 0 }));
  const metaOf = (s) => JSON.stringify(META_KEYS.map((k) => s[k]));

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
    return after;
  }

  /** 지운 항목 목록 (휴지통에 넣을 것): before에는 있고 after에는 없는 것 */
  function removedItems(before, after) {
    const out = [];
    for (const key of ['events', 'tasks']) { // 휴지통은 일정·할 일만
      const cur = new Set((after[key] || []).map((x) => x.id));
      for (const x of before[key] || []) if (!cur.has(x.id)) out.push({ kind: key === 'events' ? 'event' : 'task', item: x });
    }
    return out;
  }

  /** 두 데이터를 합친 새 데이터 (a의 화면 배치 등 기기별 설정은 a를 유지) */
  function merge(a, b, now = Date.now()) {
    const out = Object.assign({}, a);
    const tomb = Object.assign({}, a.tomb || {});
    for (const [id, t] of Object.entries(b.tomb || {})) tomb[id] = Math.max(tomb[id] || 0, t);
    const cutoff = now - TOMB_DAYS * 86400000;
    for (const id of Object.keys(tomb)) if (tomb[id] < cutoff) delete tomb[id];

    for (const key of ITEM_KEYS) {
      const map = new Map();
      for (const x of a[key] || []) map.set(x.id, x);
      for (const x of b[key] || []) {
        const cur = map.get(x.id);
        if (!cur || (x.u || 0) > (cur.u || 0)) map.set(x.id, x);
      }
      out[key] = Array.from(map.values()).filter((x) => !(tomb[x.id] && tomb[x.id] >= (x.u || 0)));
    }
    out.tomb = tomb;

    if ((b.metaU || 0) > (a.metaU || 0)) {
      for (const k of META_KEYS) if (b[k] !== undefined) out[k] = b[k];
      out.metaU = b.metaU;
    }

    const seen = new Set();
    out.trash = [...(a.trash || []), ...(b.trash || [])]
      .filter((t) => { const k = `${t.item && t.item.id}|${t.at}`; if (seen.has(k)) return false; seen.add(k); return true; })
      // 다시 살아난 항목은 휴지통에서 뺌
      .filter((t) => !out[t.kind === 'event' ? 'events' : 'tasks'].some((x) => x.id === t.item.id))
      .sort((x, y) => y.at - x.at)
      .slice(0, TRASH_MAX);
    return out;
  }

  /** 동기화·백업에 담을 부분 */
  function payload(s) {
    return {
      app: 'schedule', version: 1, savedAt: new Date().toISOString(),
      events: s.events, tasks: s.tasks, notes: s.notes || [], tomb: s.tomb || {}, metaU: s.metaU || 0,
      props: s.props, templates: s.templates, settings: s.settings, trash: s.trash || [],
    };
  }

  /** 담긴 내용이 같은지 (저장 시각 제외) */
  function sameData(a, b) {
    const pick = (s) => { const p = payload(s); delete p.savedAt; return JSON.stringify(p); };
    return pick(a) === pick(b);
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

  return { stamp, removedItems, merge, payload, sameData, GitHubStore, SyncError, toB64, fromB64 };
});
