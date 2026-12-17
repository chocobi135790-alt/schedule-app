/*
 * 한국 달력 도우미: 음력 변환, 공휴일·대체공휴일, 반복 일정 계산
 * 음력은 브라우저 내장 한국 음력(Intl 'dangi' 달력)을 사용
 * 브라우저에서는 window.Korean, Node에서는 require()
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Korean = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const dayDiff = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);

  /* ───────── 음력 ───────── */
  let fmt = null;
  try {
    fmt = new Intl.DateTimeFormat('ko-KR-u-ca-dangi', { year: 'numeric', month: 'numeric', day: 'numeric' });
    if (fmt.resolvedOptions().calendar !== 'dangi') fmt = null;
  } catch (e) { fmt = null; }

  const lunarCache = new Map();
  /** 양력 'YYYY-MM-DD' → { year, month, day, leap } (지원 안 되면 null) */
  function toLunar(s) {
    if (!fmt) return null;
    if (lunarCache.has(s)) return lunarCache.get(s);
    const parts = fmt.formatToParts(parseYmd(s));
    let year = null, month = null, day = null, leap = false;
    for (const p of parts) {
      if (p.type === 'relatedYear' || p.type === 'year') year = year || parseInt(p.value, 10);
      else if (p.type === 'month') { leap = /윤/.test(p.value); month = parseInt(p.value.replace(/\D/g, ''), 10); }
      else if (p.type === 'day') day = parseInt(p.value, 10);
    }
    const r = { year, month, day, leap };
    lunarCache.set(s, r);
    return r;
  }

  function lunarLabel(s) {
    const l = toLunar(s);
    if (!l) return '';
    return `${l.leap ? '윤' : ''}${l.month}.${l.day}`;
  }

  /** 음력 (년, 월, 일, 윤달 여부) → 양력 'YYYY-MM-DD' (없으면 null) */
  function fromLunar(lyear, lmonth, lday, leap = false) {
    if (!fmt) return null;
    // 음력 lyear년 lmonth월은 양력 lyear년 1월 ~ 이듬해 2월 사이에 있음
    let d = new Date(lyear, lmonth - 1, 1);
    d = addDays(d, -10);
    for (let i = 0; i < 90; i++, d = addDays(d, 1)) {
      const l = toLunar(ymd(d));
      if (l.year === lyear && l.month === lmonth && l.day === lday && l.leap === leap) return ymd(d);
    }
    return null;
  }

  /* ───────── 공휴일 ───────── */
  // sub: 대체공휴일 적용 대상 (토·일 또는 다른 공휴일과 겹치면 다음 평일)
  const FIXED = [
    ['01-01', '신정', false],
    ['03-01', '삼일절', true],
    ['05-05', '어린이날', true],
    ['06-06', '현충일', false],
    ['08-15', '광복절', true],
    ['10-03', '개천절', true],
    ['10-09', '한글날', true],
    ['12-25', '성탄절', true, 2023],
    ['05-01', '노동절', true, 2026],
    ['07-17', '제헌절', true, 2026],
  ];
  // 선거일·임시공휴일 등 해마다 정해지는 날
  const EXTRA = {
    '2024-04-10': '국회의원 선거',
    '2024-10-01': '임시공휴일',
    '2025-01-27': '임시공휴일',
    '2025-06-03': '대통령 선거',
    '2026-06-03': '지방선거',
    '2028-04-12': '국회의원 선거',
    '2030-06-12': '지방선거',
  };

  const holidayCache = new Map();
  /** 해당 연도의 공휴일: Map<'YYYY-MM-DD', string[]> */
  function holidaysOfYear(y) {
    if (holidayCache.has(y)) return holidayCache.get(y);
    const map = new Map();
    const add = (ds, name) => { if (!map.has(ds)) map.set(ds, []); map.get(ds).push(name); };
    const subSingles = [];
    const subGroups = [];

    for (const [md, name, sub, since] of FIXED) {
      if (since && y < since) continue;
      const ds = `${y}-${md}`;
      add(ds, name);
      if (sub) subSingles.push(ds);
    }
    for (const [ds, name] of Object.entries(EXTRA)) if (ds.startsWith(`${y}-`)) add(ds, name);

    if (fmt) {
      const seol = fromLunar(y, 1, 1);
      if (seol) {
        const g = [-1, 0, 1].map((n) => ymd(addDays(parseYmd(seol), n)));
        g.forEach((ds, i) => add(ds, i === 1 ? '설날' : '설날 연휴'));
        subGroups.push(g);
      }
      const buddha = fromLunar(y, 4, 8);
      if (buddha) { add(buddha, '부처님오신날'); subSingles.push(buddha); }
      const chuseok = fromLunar(y, 8, 15);
      if (chuseok) {
        const g = [-1, 0, 1].map((n) => ymd(addDays(parseYmd(chuseok), n)));
        g.forEach((ds, i) => add(ds, i === 1 ? '추석' : '추석 연휴'));
        subGroups.push(g);
      }
    }

    const isOff = (ds) => map.has(ds);
    const nextWorkday = (from) => {
      let d = addDays(parseYmd(from), 1);
      while (d.getDay() === 0 || d.getDay() === 6 || isOff(ymd(d))) d = addDays(d, 1);
      return ymd(d);
    };
    const base = new Map(Array.from(map, ([k, v]) => [k, v.slice()]));

    // 설·추석 연휴: 일요일이 끼거나 다른 공휴일과 겹치면 연휴 다음 첫 평일
    for (const g of subGroups) {
      const trigger = g.some((ds) => parseYmd(ds).getDay() === 0 || base.get(ds).length > 1);
      if (trigger) add(nextWorkday(g[g.length - 1]), '대체공휴일');
    }
    // 그 밖의 대상: 토·일이거나 겹치면 다음 평일 (같은 날 겹친 경우 하루만)
    const done = new Set();
    for (const ds of subSingles.sort()) {
      if (done.has(ds)) continue;
      done.add(ds);
      const dow = parseYmd(ds).getDay();
      if (dow === 0 || dow === 6 || base.get(ds).length > 1) add(nextWorkday(ds), '대체공휴일');
    }

    holidayCache.set(y, map);
    return map;
  }

  /** 'YYYY-MM-DD'의 공휴일 이름 (없으면 '') */
  function holidayName(s) {
    const names = holidaysOfYear(+s.slice(0, 4)).get(s);
    if (!names) return '';
    return Array.from(new Set(names)).join(' · ');
  }

  /* ───────── 반복 일정 ───────── */
  const REPEAT_LABEL = { daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년', lunar: '매년 음력' };
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const ORD = ['', '첫째', '둘째', '셋째', '넷째', '다섯째'];
  /** 날짜가 그 달의 몇째 요일인지 (1~5)와 마지막 요일인지 */
  const weekOfMonth = (d) => Math.ceil(d.getDate() / 7);
  const isLastWeekday = (d) => addDays(d, 7).getMonth() !== d.getMonth();

  function repeatLabel(rep, startDate) {
    if (!rep) return '';
    const n = rep.interval > 1 ? rep.interval : 1;
    const d = parseYmd(startDate);
    if (rep.freq === 'daily') return n > 1 ? `${n}일마다` : '매일';
    if (rep.freq === 'weekly') {
      const days = (rep.days && rep.days.length ? rep.days : [d.getDay()]).slice().sort();
      const dayStr = days.join(',') === '1,2,3,4,5' ? '평일' : days.join(',') === '0,6' ? '주말' : days.map((x) => WD[x]).join('·');
      return (n === 2 ? '격주 ' : n > 2 ? `${n}주마다 ` : (dayStr === '평일' || dayStr === '주말' ? '' : '매주 ')) + dayStr;
    }
    if (rep.freq === 'monthly') {
      const pre = n > 1 ? `${n}개월마다` : '매월';
      if (rep.week) return `${pre} ${rep.week === -1 ? '마지막' : ORD[rep.week]} ${WD[rep.wd != null ? rep.wd : d.getDay()]}요일`;
      return `${pre} ${d.getDate()}일`;
    }
    if (rep.freq === 'yearly') return `매년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
    if (rep.freq === 'lunar') {
      const l = toLunar(startDate);
      return l ? `매년 음력 ${l.month}월 ${l.day}일` : '매년 (음력)';
    }
    return '';
  }

  /** 여러 날 일정이면 시작일부터 끝나는 날까지 며칠 더 이어지는지 (하루짜리는 0) */
  function spanDays(ev) {
    return ev.endDate && ev.endDate > ev.date ? dayDiff(ev.date, ev.endDate) : 0;
  }

  /** 날짜 s를 포함하는 회차의 시작일 (없으면 null). 여러 날 일정은 앞쪽 날짜에서 시작한 회차도 찾음 */
  function occurrenceStart(ev, s) {
    const span = spanDays(ev);
    for (let k = 0; k <= span; k++) {
      const t = k ? ymd(addDays(parseYmd(s), -k)) : s;
      if (startsOn(ev, t)) return t;
    }
    return null;
  }

  /** 일정 ev가 날짜 s에 걸쳐 있는지 */
  function occursOn(ev, s) {
    return occurrenceStart(ev, s) !== null;
  }

  /** 일정 ev의 회차가 날짜 s에 시작하는지 */
  function startsOn(ev, s) {
    const rep = ev.repeat;
    if (!rep) return ev.date === s;
    if (s < ev.date) return false;
    if (rep.until && s > rep.until) return false;
    if (ev.exdates && ev.exdates.includes(s)) return false;
    const n = Math.max(1, rep.interval || 1);
    const a = parseYmd(ev.date), b = parseYmd(s);
    switch (rep.freq) {
      case 'daily':
        return dayDiff(ev.date, s) % n === 0;
      case 'weekly': {
        const days = rep.days && rep.days.length ? rep.days : [a.getDay()];
        if (!days.includes(b.getDay())) return false;
        const monA = addDays(a, -((a.getDay() + 6) % 7));
        const monB = addDays(b, -((b.getDay() + 6) % 7));
        return Math.round((monB - monA) / (7 * 86400000)) % n === 0;
      }
      case 'monthly': {
        const months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
        if (months % n !== 0) return false;
        if (rep.week) {
          // 매월 N째(또는 마지막) X요일
          if (b.getDay() !== (rep.wd != null ? rep.wd : a.getDay())) return false;
          return rep.week === -1 ? isLastWeekday(b) : weekOfMonth(b) === rep.week;
        }
        return a.getDate() === b.getDate();
      }
      case 'yearly':
        return a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
      case 'lunar': {
        const la = toLunar(ev.date), lb = toLunar(s);
        if (!la || !lb || lb.leap) return false;
        return la.month === lb.month && la.day === lb.day;
      }
      default:
        return ev.date === s;
    }
  }

  return {
    supportsLunar: !!fmt,
    toLunar, fromLunar, lunarLabel,
    holidaysOfYear, holidayName,
    occursOn, startsOn, occurrenceStart, spanDays, repeatLabel, REPEAT_LABEL,
    weekOfMonth, isLastWeekday, ORD,
  };
});
