/*
 * 달력 파일(.ics) 내보내기·가져오기 (구글 캘린더, 네이버 캘린더, 애플 캘린더와 주고받기)
 * 브라우저에서는 window.ICS, Node에서는 require()
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ICS = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const nextDay = (s) => ymd(addDays(parseYmd(s), 1));
  const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const TZ = 'Asia/Seoul';

  /* ───────── 내보내기 ───────── */
  const escText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const dateVal = (s) => s.replace(/-/g, '');
  const dtVal = (s, hm) => `${dateVal(s)}T${hm.replace(':', '')}00`;

  // 한 줄은 75바이트까지 (UTF-8 기준), 넘으면 공백으로 이어 씀
  function fold(line) {
    const out = [];
    let cur = '', bytes = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join('\r\n ');
  }

  function rrule(ev) {
    const r = ev.repeat;
    const n = Math.max(1, r.interval || 1);
    const parts = [];
    const d = parseYmd(ev.date);
    if (r.freq === 'daily') parts.push('FREQ=DAILY');
    else if (r.freq === 'weekly') {
      parts.push('FREQ=WEEKLY');
      parts.push(`BYDAY=${(r.days && r.days.length ? r.days : [d.getDay()]).map((x) => BYDAY[x]).join(',')}`);
    } else if (r.freq === 'monthly') {
      parts.push('FREQ=MONTHLY');
      if (r.week) parts.push(`BYDAY=${r.week}${BYDAY[r.wd != null ? r.wd : d.getDay()]}`);
      else parts.push(`BYMONTHDAY=${d.getDate()}`);
    } else if (r.freq === 'yearly') parts.push('FREQ=YEARLY');
    else return null;
    if (n > 1) parts.push(`INTERVAL=${n}`);
    // 종료일은 그날 23:59:59 (한국 시간) = 14:59:59 UTC
    if (r.until) parts.push(`UNTIL=${ev.start ? `${dateVal(r.until)}T145959Z` : dateVal(r.until)}`);
    return parts.join(';');
  }

  function vevent(ev, date, uid, stamp, extra) {
    const end = ev.endDate && ev.endDate > ev.date
      ? ymd(addDays(parseYmd(date), Math.round((parseYmd(ev.endDate) - parseYmd(ev.date)) / 86400000)))
      : date;
    const L = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`];
    if (ev.start) {
      L.push(`DTSTART;TZID=${TZ}:${dtVal(date, ev.start)}`);
      L.push(`DTEND;TZID=${TZ}:${dtVal(end, ev.end || ev.start)}`);
    } else {
      L.push(`DTSTART;VALUE=DATE:${dateVal(date)}`);
      L.push(`DTEND;VALUE=DATE:${dateVal(nextDay(end))}`);
    }
    L.push(`SUMMARY:${escText(ev.title)}`);
    if (ev.location) L.push(`LOCATION:${escText(ev.location)}`);
    if (ev.memo) L.push(`DESCRIPTION:${escText(ev.memo)}`);
    if (extra) L.push(...extra);
    L.push('END:VEVENT');
    return L;
  }

  /**
   * events → .ics 문자열
   * opts.korean: 음력 반복을 양력 날짜로 펼치는 데 사용 (앞으로 20년)
   */
  function toICS(events, opts = {}) {
    const K = opts.korean;
    const now = new Date();
    const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
    const L = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//schedule-app//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      `X-WR-CALNAME:${escText(opts.name || '나의 일정')}`, `X-WR-TIMEZONE:${TZ}`,
      'BEGIN:VTIMEZONE', `TZID:${TZ}`, 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE',
    ];
    for (const ev of events) {
      const uid = ev.icsUid || `${ev.id}@schedule.local`;
      if (ev.repeat && ev.repeat.freq === 'lunar') {
        // 음력 반복은 .ics로 표현할 수 없어 앞으로 20년치를 하나씩 내보냄
        const l = K && K.toLunar(ev.date);
        if (!l) { L.push(...vevent(ev, ev.date, uid, stamp)); continue; }
        for (let y = l.year, i = 0; i < 21; y++, i++) {
          const s = K.fromLunar(y, l.month, l.day);
          if (!s || s < ev.date || (ev.exdates || []).includes(s)) continue;
          if (ev.repeat.until && s > ev.repeat.until) break;
          L.push(...vevent(ev, s, `${y}-${uid}`, stamp));
        }
        continue;
      }
      const extra = [];
      if (ev.repeat) {
        const rule = rrule(ev);
        if (rule) extra.push(`RRULE:${rule}`);
        for (const x of ev.exdates || []) {
          extra.push(ev.start ? `EXDATE;TZID=${TZ}:${dtVal(x, ev.start)}` : `EXDATE;VALUE=DATE:${dateVal(x)}`);
        }
      }
      L.push(...vevent(ev, ev.date, uid, stamp, extra));
    }
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  /* ───────── 가져오기 ───────── */
  const unesc = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));

  function parseLine(line) {
    // NAME;PARAM=V;PARAM="V:x":VALUE
    let i = 0, inQ = false;
    for (; i < line.length; i++) {
      const c = line[i];
      if (c === '"') inQ = !inQ;
      else if (c === ':' && !inQ) break;
    }
    const head = line.slice(0, i), value = line.slice(i + 1);
    const [name, ...ps] = head.split(';');
    const params = {};
    for (const p of ps) { const k = p.indexOf('='); if (k > 0) params[p.slice(0, k).toUpperCase()] = p.slice(k + 1).replace(/^"|"$/g, ''); }
    return { name: name.toUpperCase(), params, value };
  }

  // 날짜 값 → { date, time } (UTC 'Z'면 이 컴퓨터 시간대로 바꿈)
  function readDate(v, params) {
    const m = String(v).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
    if (!m) return null;
    if (params.VALUE === 'DATE' || !m[4]) return { date: `${m[1]}-${m[2]}-${m[3]}`, time: null };
    if (m[7]) {
      const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
      return { date: ymd(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
    }
    return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
  }

  function addDuration(start, dur) {
    // P1D, PT1H30M, P1W
    const m = String(dur).match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (!m) return null;
    const [h, mi] = start.time ? start.time.split(':').map(Number) : [0, 0];
    const base = parseYmd(start.date);
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + (+m[1] || 0) * 7 + (+m[2] || 0), h + (+m[3] || 0), mi + (+m[4] || 0));
    return { date: ymd(d), time: start.time ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : null };
  }

  function readRule(v, start, K) {
    const r = {};
    for (const p of v.split(';')) { const [k, x] = p.split('='); if (k) r[k.toUpperCase()] = x; }
    const interval = Math.max(1, +r.INTERVAL || 1);
    const byday = (r.BYDAY || '').split(',').filter(Boolean);
    let rep = null;
    if (r.FREQ === 'DAILY') rep = { freq: 'daily', interval };
    else if (r.FREQ === 'WEEKLY') {
      rep = { freq: 'weekly', interval };
      const days = byday.map((x) => BYDAY.indexOf(x.slice(-2))).filter((x) => x >= 0);
      if (days.length) rep.days = Array.from(new Set(days)).sort();
    } else if (r.FREQ === 'MONTHLY') {
      rep = { freq: 'monthly', interval };
      const m = byday.length === 1 && byday[0].match(/^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/);
      const pos = r.BYSETPOS ? +r.BYSETPOS : m && m[1] ? +m[1] : null;
      if (m && pos) { rep.week = pos < 0 ? -1 : Math.min(pos, 5); rep.wd = BYDAY.indexOf(m[2]); }
    } else if (r.FREQ === 'YEARLY') rep = { freq: 'yearly', interval: 1 };
    if (!rep) return null;
    if (r.UNTIL) { const u = readDate(r.UNTIL, {}); if (u) rep.until = u.date; }
    else if (r.COUNT && K) {
      // 횟수 제한 → 마지막 회차 날짜를 종료일로
      let left = +r.COUNT;
      const probe = { date: start, repeat: rep };
      for (let i = 0, d = parseYmd(start); i < 3660 && left > 0; i++, d = addDays(d, 1)) {
        const s = ymd(d);
        if (K.startsOn(probe, s)) { left--; if (!left) rep.until = s; }
      }
    }
    return rep;
  }

  /**
   * .ics 문자열 → 일정 목록 [{ title, date, endDate, start, end, location, memo, repeat, exdates, icsUid }]
   * opts.korean: COUNT(횟수 제한) 반복을 종료일로 바꾸는 데 사용
   */
  function fromICS(text, opts = {}) {
    const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const events = [];
    const overrides = [];
    let cur = null, depth = 0;
    for (const raw of lines) {
      if (!raw.trim()) continue;
      const { name, params, value } = parseLine(raw);
      if (name === 'BEGIN') {
        if (value.toUpperCase() === 'VEVENT' && !cur) { cur = { props: {}, exdates: [] }; depth = 0; }
        else if (cur) depth++;
        continue;
      }
      if (name === 'END') {
        if (cur && depth > 0) { depth--; continue; }
        if (cur && value.toUpperCase() === 'VEVENT') {
          const ev = finish(cur, opts.korean);
          if (ev) (ev.recurrenceId ? overrides : events).push(ev);
          cur = null;
        }
        continue;
      }
      if (!cur || depth > 0) continue;
      if (name === 'EXDATE') {
        for (const v of value.split(',')) { const d = readDate(v, params); if (d) cur.exdates.push(d.date); }
      } else if (!(name in cur.props)) cur.props[name] = { params, value };
    }
    // 반복 중 한 회차만 바뀐 일정: 따로 일정으로 두고 원래 반복에서는 그날을 뺌
    for (const o of overrides) {
      const master = events.find((e) => e.icsUid === o.icsUid && e.repeat);
      if (master) master.exdates = Array.from(new Set([...master.exdates, o.recurrenceId]));
      delete o.recurrenceId;
      o.icsUid = `${o.icsUid}#${o.date}`;
      events.push(o);
    }
    return events;
  }

  function finish(cur, K) {
    const p = cur.props;
    if (!p.DTSTART) return null;
    if (p.STATUS && /CANCELLED/i.test(p.STATUS.value)) return null;
    const s = readDate(p.DTSTART.value, p.DTSTART.params);
    if (!s) return null;
    let e = p.DTEND ? readDate(p.DTEND.value, p.DTEND.params) : p.DURATION ? addDuration(s, p.DURATION.value) : null;
    const ev = {
      title: unesc((p.SUMMARY && p.SUMMARY.value) || '(제목 없음)').trim(),
      date: s.date, endDate: null, start: s.time, end: null,
      location: p.LOCATION ? unesc(p.LOCATION.value) : '',
      memo: p.DESCRIPTION ? unesc(p.DESCRIPTION.value) : '',
      repeat: null, exdates: cur.exdates.slice(),
      icsUid: p.UID ? p.UID.value : null,
    };
    if (s.time) {
      if (!e || !e.time) e = { date: s.date, time: null };
      ev.end = e.time || (() => { const [h, m] = s.time.split(':').map(Number); const t = Math.min(h * 60 + m + 60, 1439); return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`; })();
      if (e.date > s.date) {
        // 자정에 끝나면 전날까지로
        if (e.time === '00:00') {
          const prev = ymd(addDays(parseYmd(e.date), -1));
          if (prev > s.date) ev.endDate = prev;
          ev.end = '23:59';
        } else ev.endDate = e.date;
      }
    } else if (e && e.date) {
      const last = ymd(addDays(parseYmd(e.date), -1)); // 종일 일정의 끝은 다음날(제외)로 적혀 있음
      if (last > s.date) ev.endDate = last;
    }
    if (p.RRULE) ev.repeat = readRule(p.RRULE.value, s.date, K);
    if (p['RECURRENCE-ID']) {
      const r = readDate(p['RECURRENCE-ID'].value, p['RECURRENCE-ID'].params);
      if (r) ev.recurrenceId = r.date;
    }
    return ev;
  }

  return { toICS, fromICS };
});
