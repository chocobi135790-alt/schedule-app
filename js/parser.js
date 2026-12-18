/*
 * 한국어 자연어 빠른 입력 해석기
 * 예) "다음 주 화요일 저녁 7시 헬스 @강남역" → 날짜·시간·장소·제목
 * 브라우저에서는 window.QuickParser, Node에서는 require()로 사용
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.QuickParser = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const WD = { '일': 0, '월': 1, '화': 2, '수': 3, '목': 4, '금': 5, '토': 6 };
  const WD_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const parseYmdLocal = (s) => parseYmd(s);
  const toHM = (min) => {
    min = Math.max(0, Math.min(Math.round(min), 24 * 60 - 1));
    return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  };
  const toMin = (hm) => {
    if (!hm) return null;
    const [h, m] = hm.split(':').map(Number);
    return h * 60 + m;
  };
  const formatDateKo = (s, withYear) => {
    const d = parseYmd(s);
    const base = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WD_NAMES[d.getDay()]})`;
    return withYear ? `${d.getFullYear()}년 ${base}` : base;
  };

  const PERIOD = '(오전|오후|아침|점심|저녁|밤|새벽)';
  // 시작 시각: [오전/오후] N시 [N분|반]  또는  HH:MM
  const TIME = `(?:${PERIOD}\\s*)?(?<!\\d)(\\d{1,2})(?:\\s*시(?!간)(?:\\s*(\\d{1,2})\\s*분|\\s*(반))?|:(\\d{2}))`;
  // 끝 시각: 접미사(시/:MM) 생략 가능, 단 "N시간"은 제외
  const TIME_END = `(?:${PERIOD}\\s*)?(\\d{1,2})(?!\\d)(?!\\s*시간)(?:\\s*시(?!간)(?:\\s*(\\d{1,2})\\s*분|\\s*(반))?|:(\\d{2}))?`;
  const RANGE_RE = new RegExp(`${TIME}\\s*(?:~|-|–|부터)\\s*${TIME_END}(?:\\s*까지)?`);
  const BARE_RANGE_RE = new RegExp(`(?:${PERIOD}\\s*)?(?<!\\d)(\\d{1,2})\\s*(?:~|-|–)\\s*(\\d{1,2})\\s*시(?!간)`);
  const TIME_RE = new RegExp(TIME);

  // 숫자만 쓴 1~6시를 오후로 볼지 (parse의 smallHourPm 옵션, 기본 true)
  let smallPm = true;

  // 1~6시를 오전·오후 없이 썼을 때 말을 보고 짐작 (모르면 null → 설정대로)
  const PM_WORDS = ['치과', '병원', '진료', '한의원', '약국', '점심', '회의', '미팅', '약속', '수업', '강의', '상담', '면접', '학원', '과외', '레슨',
    '카페', '커피', '만남', '모임', '발표', '워크숍', '세미나', '은행', '미용실', '네일', '쇼핑', '데이트', '영화', '산책', '픽업', '하원', '하교',
    '간식', '낮잠', '통화', '보고', '출장', '방문', '외근', '납품', '배송', '택배', '결혼식', '돌잔치', '전시', '공연', '경기', '면회', '진찰', '검진'];
  const AM_WORDS = ['기상', '일어나', '알람', '공항', '비행기', '탑승', '체크인', '첫차', '첫 차', '출근', '새벽', '해돋이', '일출', '수유'];
  function guessSmall(text) {
    const pm = PM_WORDS.some((w) => text.includes(w));
    const am = AM_WORDS.some((w) => text.includes(w));
    if (pm === am) return null; // 둘 다 없거나 둘 다 있으면 모름
    return pm ? 'pm' : 'am';
  }

  // 오전/오후 정보를 반영해 분 단위로 변환. 오전/오후가 없으면 1~6시는 smallPm에 따라 오후로 간주
  function hourMin(period, h, m, half, mm) {
    h = Number(h);
    let min = m != null ? Number(m) : half ? 30 : mm != null ? Number(mm) : 0;
    const colon = mm != null;
    if (period) {
      if (period === '오전' || period === '아침' || period === '새벽') {
        if (h === 12) h = 0;
      } else if (period === '점심') {
        if (h <= 5) h += 12;
      } else if (period === '밤' && h === 12) {
        h = 23; min = 59;
      } else if (h < 12) {
        h += 12; // 오후, 저녁, 밤
      }
    } else if (smallPm && !colon && h >= 1 && h <= 6) {
      h += 12;
    }
    if (h > 24 || min > 59) return null;
    return Math.min(h * 60 + min, 24 * 60 - 1);
  }

  // 끝 시각이 시작보다 이르면 12시간 뒤로 맞춤 (예: 오후 3시~5시)
  function fixEnd(startMin, endMin) {
    if (endMin == null) return null;
    if (endMin <= startMin && endMin + 720 > startMin) endMin += 720;
    if (endMin <= startMin) return null;
    return Math.min(endMin, 24 * 60 - 1);
  }

  function nearestYear(now, month, day) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let d = new Date(now.getFullYear(), month - 1, day);
    // 30일 넘게 지난 날짜면 내년으로 본다
    if ((today - d) / 86400000 > 30) d = new Date(now.getFullYear() + 1, month - 1, day);
    return d;
  }

  function validDate(d, month, day) {
    return d.getMonth() === month - 1 && d.getDate() === day;
  }

  /**
   * @param {string} input
   * @param {{now?: Date, baseDate?: string, defaultMinutes?: number}} opts
   */
  function parse(input, opts = {}) {
    const now = opts.now || new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const baseDate = opts.baseDate || ymd(today);
    const defaultMinutes = opts.defaultMinutes || 60;
    smallPm = opts.smallHourPm !== false;
    // 말로 짐작 (opts.guessHour === false면 안 함), 오전⇄오후 칩을 누르면(flipSmall) 반대로
    const hourGuess = opts.guessHour === false ? null : guessSmall(String(input || ''));
    if (hourGuess) smallPm = hourGuess === 'pm';
    if (opts.flipSmall) smallPm = !smallPm;

    // 따옴표 안의 말은 날짜·시간으로 읽지 않고 그대로 둠 (예: "3시 기상" 처럼 제목에 숫자를 남길 때)
    const quoted = [];
    const KO_H = { '열두': 12, '열한': 11, '열': 10, '아홉': 9, '여덟': 8, '일곱': 7, '여섯': 6, '다섯': 5, '네': 4, '세': 3, '두': 2, '한': 1 };
    let text = ' ' + String(input || '').replace(/\s+/g, ' ').trim()
      .replace(/["“”'‘’]([^"“”'‘’]+)["“”'‘’]/g, (m, inner) => { quoted.push(inner); return '\u0001' + String.fromCharCode(0xE000 + quoted.length - 1) + '\u0001'; })
      // 고유어 시각(세시, 열한시 반 등)을 숫자로 정규화 (단, "한시간" 등 소요시간은 제외)
      .replace(/(^|\s)(오전|오후|아침|점심|저녁|밤|새벽)?\s*(열두|열한|열|아홉|여덟|일곱|여섯|다섯|네|세|두|한)\s*시(?!간)/g, (m, sp, per, w) => `${sp}${per ? per + ' ' : ''}${KO_H[w]}시`) + ' ';
    const unquote = (str) => str.replace(/\u0001([\uE000-\uF8FF])\u0001/g, (m, c) => quoted[c.charCodeAt(0) - 0xE000]);
    const out = {
      type: null, title: '', date: null, start: null, end: null,
      location: '', hasDate: false, hasTime: false, forcedType: false, repeat: null, endDate: null, spans: [], ambiguousHour: false, hourGuessed: false,
    };
    let part = 'type';
    const K = opts.korean || (typeof self !== 'undefined' && self.Korean) || null;

    const take = (re, fn) => {
      const m = text.match(re);
      if (!m) return false;
      if (fn(m) === false) return false;
      text = text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length);
      if (m[0].trim()) out.spans.push({ part, raw: unquote(m[0].trim()) });
      return true;
    };

    // 0) 종류 지정 접두어
    take(/^\s*(할\s*일|todo|투두)\s*[:：]?\s+/i, () => { out.type = 'task'; out.forcedType = true; });
    if (!out.type) take(/^\s*일정\s*[:：]\s*/, () => { out.type = 'event'; out.forcedType = true; });

    // 1) 반복
    part = 'repeat';
    const WDS = '[월화수목금토일]';
    const daysOf = (str) => Array.from(new Set(str.replace(/[^월화수목금토일]/g, '').split('').map((c) => WD[c]))).sort();
    let repeat = null, lunarFlag = false, monthlyDay = null;
    take(/음력\s*/, () => { lunarFlag = true; });
    take(new RegExp(`(?:격주|(\\d+)\\s*주\\s*마다)\\s*(${WDS}(?:\\s*[,·]?\\s*${WDS})*)\\s*(?:요일)?(?:\\s*마다)?(?=\\s|$)`), (m) => {
      repeat = { freq: 'weekly', interval: m[1] ? +m[1] : 2, days: daysOf(m[2]) };
    }) ||
    take(new RegExp(`매\\s*주\\s*(${WDS}(?:\\s*[,·]?\\s*${WDS})*)\\s*(?:요일)?(?:\\s*마다)?(?=\\s|$)`), (m) => {
      repeat = { freq: 'weekly', interval: 1, days: daysOf(m[1]) };
    }) ||
    take(new RegExp(`(${WDS})\\s*요일\\s*마다`), (m) => { repeat = { freq: 'weekly', interval: 1, days: [WD[m[1]]] }; }) ||
    take(/(?:매\s*)?평일(?:\s*마다)?(?=\s|$)/, (m) => {
      if (!/매|마다/.test(m[0]) && !/^\s*평일/.test(text)) return false;
      repeat = { freq: 'weekly', interval: 1, days: [1, 2, 3, 4, 5] };
    }) ||
    take(/(?:매\s*주말|주말\s*마다)/, () => { repeat = { freq: 'weekly', interval: 1, days: [0, 6] }; }) ||
    take(/(?:격주|(\d+)\s*주\s*마다)/, (m) => { repeat = { freq: 'weekly', interval: m[1] ? +m[1] : 2 }; }) ||
    take(/매\s*주(?!\s*말)/, () => { repeat = { freq: 'weekly', interval: 1 }; }) ||
    take(new RegExp(`(?:매\\s*(?:월|달)|달마다)\\s*(첫\\s*째|첫|둘\\s*째|셋\\s*째|넷\\s*째|다섯\\s*째|마지막|([1-5])\\s*(?:번\\s*)?째)\\s*(?:주\\s*)?(${WDS})\\s*(?:요일)?`), (m) => {
      const word = m[1].replace(/\s/g, '');
      const week = m[2] ? +m[2] : { '첫': 1, '첫째': 1, '둘째': 2, '셋째': 3, '넷째': 4, '다섯째': 5, '마지막': -1 }[word];
      repeat = { freq: 'monthly', interval: 1, week, wd: WD[m[3]] };
    }) ||
    take(/(?<!\d)(\d{1,2})\s*일\s*마다/, (m) => { repeat = { freq: 'daily', interval: +m[1] }; }) ||
    take(/(?:매\s*일(?!\s*요일)|날마다)/, () => { repeat = { freq: 'daily', interval: 1 }; }) ||
    take(/(?:매\s*(?:월|달)|달마다)\s*(?:(\d{1,2})\s*일)?/, (m) => {
      repeat = { freq: 'monthly', interval: 1 };
      if (m[1]) monthlyDay = +m[1];
    }) ||
    take(/(?:매\s*년|해마다)/, () => { repeat = { freq: lunarFlag ? 'lunar' : 'yearly', interval: 1 }; });

    // 2) 날짜
    part = 'date';
    let date = null, monthDay = null, endDate = null, nights = null;
    // "2박 3일" (먼저 빼 두어야 "3일"이 날짜로 읽히지 않음)
    take(/(?<!\d)(\d{1,2})\s*박(?:\s*(\d{1,2})\s*일)?/, (m) => { nights = +m[1]; });
    // 이 달(또는 다음 달)의 D일
    const dayThisOrNext = (day) => {
      let d = new Date(today.getFullYear(), today.getMonth(), day);
      if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, day);
      return d.getDate() === day ? d : null;
    };
    // 끝나는 날: 월이 없으면 시작과 같은 달 (더 이르면 다음 달), 월이 시작보다 이르면 다음 해
    const rangeEnd = (start, em, ed) => {
      let e = em ? new Date(start.getFullYear(), em - 1, ed) : new Date(start.getFullYear(), start.getMonth(), ed);
      if (e < start) e = em ? new Date(start.getFullYear() + 1, em - 1, ed) : new Date(start.getFullYear(), start.getMonth() + 1, ed);
      return e.getDate() === ed ? e : null;
    };
    // 날짜+시각 기간: "12월 18일 15시 ~ 20일 11시", "18일 오후 3시부터 20일 오전 11시까지"
    let preStart = null, preEnd = null;
    take(new RegExp(`(?:(\\d{1,2})\\s*월\\s*)?(?<![\\d/])(\\d{1,2})\\s*일\\s*${TIME}\\s*(?:~|-|–|부터)\\s*(?:(\\d{1,2})\\s*월\\s*)?(\\d{1,2})\\s*일\\s*${TIME}(?:\\s*까지)?`), (m) => {
      const s = m[1] ? nearestYear(now, +m[1], +m[2]) : dayThisOrNext(+m[2]);
      if (!s || (m[1] && !validDate(s, +m[1], +m[2]))) return false;
      const e = rangeEnd(s, m[8] ? +m[8] : null, +m[9]);
      const a = hourMin(m[3], m[4], m[5], m[6], m[7]);
      const b = hourMin(m[10], m[11], m[12], m[13], m[14]);
      if (!e || a == null || b == null) return false;
      date = s; preStart = a; preEnd = b;
      if (e > s) endDate = e;
      else if (b <= a) return false;
    });
    const dateRules = [
      // 기간: 12월 24일~26일, 24일부터 26일까지, 12/30~1/2
      [/(?:(\d{1,2})\s*월\s*)?(?<![\d/])(\d{1,2})\s*일\s*(?:~|-|–|부터)\s*(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일(?:\s*까지)?/, (m) => {
        const s = m[1] ? nearestYear(now, +m[1], +m[2]) : dayThisOrNext(+m[2]);
        if (!s || (m[1] && !validDate(s, +m[1], +m[2]))) return false;
        const e = rangeEnd(s, m[3] ? +m[3] : null, +m[4]);
        if (!e) return false;
        date = s; endDate = e;
      }],
      [/(?<![\d/])(\d{1,2})\/(\d{1,2})\s*(?:~|-|–|부터)\s*(?:(\d{1,2})\/)?(\d{1,2})(?![\d/:시])(?:\s*까지)?/, (m) => {
        const s = nearestYear(now, +m[1], +m[2]);
        if (!validDate(s, +m[1], +m[2])) return false;
        const e = rangeEnd(s, m[3] ? +m[3] : null, +m[4]);
        if (!e) return false;
        date = s; endDate = e;
      }],
      [/(?<!\d)(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)(?:\s*\([월화수목금토일]\))?/, (m) => {
        const d = new Date(+m[1], +m[2] - 1, +m[3]);
        if (!validDate(d, +m[2], +m[3])) return false;
        date = d;
      }],
      [/(?:(\d{4})\s*년\s*)?(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*\([월화수목금토일]\))?/, (m) => {
        const d = m[1] ? new Date(+m[1], +m[2] - 1, +m[3]) : nearestYear(now, +m[2], +m[3]);
        if (!validDate(d, +m[2], +m[3])) return false;
        date = d;
        monthDay = { y: m[1] ? +m[1] : null, m: +m[2], d: +m[3] };
      }],
      [/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])(?:\s*\([월화수목금토일]\))?/, (m) => {
        const d = nearestYear(now, +m[1], +m[2]);
        if (!validDate(d, +m[1], +m[2])) return false;
        date = d;
      }],
      [/(?<=\s)(오늘|내일모레|내일|낼|모레|글피|어저께|어제)(?=\s|$)/, (m) => {
        const off = { '오늘': 0, '내일': 1, '낼': 1, '모레': 2, '내일모레': 2, '글피': 3, '어제': -1, '어저께': -1 }[m[1]];
        date = addDays(today, off);
      }],
      [/(다다음\s*주|다담주|이번\s*주|금주|다음\s*주|담주|지난\s*주|저번\s*주)\s*([월화수목금토일])\s*(?:요일|욜)?(?=\s|$)/, (m) => {
        const key = m[1].replace(/\s/g, '');
        const off = { '다다음주': 2, '다담주': 2, '이번주': 0, '금주': 0, '다음주': 1, '담주': 1, '지난주': -1, '저번주': -1 }[key];
        const monday = addDays(today, -((today.getDay() + 6) % 7));
        date = addDays(monday, off * 7 + ((WD[m[2]] + 6) % 7));
      }],
      [/(다음\s*주말|담주\s*주말|이번\s*주말|주말)/, (m) => {
        const next = /다음|담주/.test(m[1]);
        const monday = addDays(today, -((today.getDay() + 6) % 7));
        date = addDays(monday, (next ? 7 : 0) + 5);
      }],
      [/([월화수목금토일])(?:요일|욜)/, (m) => {
        date = addDays(today, (WD[m[1]] - today.getDay() + 7) % 7);
      }],
      [/(?<!\d)(\d{1,3})\s*(일|주|달|개월)\s*전(?:에)?(?=\s|$)/, (m) => {
        const n = -m[1];
        if (m[2] === '일') date = addDays(today, n);
        else if (m[2] === '주') date = addDays(today, n * 7);
        else date = new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
      }],
      [/(?<!\d)(\d{1,3})\s*(일|주|달|개월)\s*(?:후|뒤)(?:에)?/, (m) => {
        const n = +m[1];
        if (m[2] === '일') date = addDays(today, n);
        else if (m[2] === '주') date = addDays(today, n * 7);
        else date = new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
      }],
      [/(다음\s*달|담달|이번\s*달)\s*(\d{1,2})\s*일/, (m) => {
        const add = /이번/.test(m[1]) ? 0 : 1;
        const d = new Date(today.getFullYear(), today.getMonth() + add, +m[2]);
        if (d.getDate() !== +m[2]) return false;
        date = d;
      }],
      [/(?<![\d월])(\d{1,2})\s*일(?!\s*(?:후|뒤|전|간|동안|째))(?![가-힣]*요일)/, (m) => {
        const day = +m[1];
        let d = new Date(today.getFullYear(), today.getMonth(), day);
        if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, day);
        if (d.getDate() !== day) return false;
        date = d;
      }],
    ];
    if (!date) {
      for (const [re, fn] of dateRules) {
        if (take(re, fn)) break;
      }
    }
    // 음력 날짜 → 양력 (다가오는 날짜로)
    if (lunarFlag && monthDay && K && K.supportsLunar) {
      const todayS = ymd(today);
      const ly = monthDay.y || K.toLunar(todayS).year;
      let s = K.fromLunar(ly, monthDay.m, monthDay.d);
      if (!monthDay.y && (!s || s < todayS)) s = K.fromLunar(ly + 1, monthDay.m, monthDay.d);
      if (s) date = parseYmdLocal(s);
    }
    // 반복의 첫 날짜 정하기
    if (repeat && !date) {
      if (repeat.freq === 'weekly' && repeat.days && repeat.days.length) {
        for (let i = 0; i < 7; i++) {
          const d = addDays(today, i);
          if (repeat.days.includes(d.getDay())) { date = d; break; }
        }
      } else if (repeat.freq === 'monthly' && repeat.week) {
        for (let i = 0; i < 70; i++) {
          const d = addDays(today, i);
          if (d.getDay() !== repeat.wd) continue;
          const last = addDays(d, 7).getMonth() !== d.getMonth();
          if (repeat.week === -1 ? last : Math.ceil(d.getDate() / 7) === repeat.week) { date = d; break; }
        }
      } else if (repeat.freq === 'monthly' && monthlyDay) {
        let d = new Date(today.getFullYear(), today.getMonth(), monthlyDay);
        if (d < today) d = new Date(today.getFullYear(), today.getMonth() + 1, monthlyDay);
        date = d;
      }
    }
    if (repeat && repeat.freq === 'yearly' && lunarFlag) repeat.freq = 'lunar';
    if (repeat) {
      if (repeat.freq === 'weekly' && repeat.days && repeat.days.length === 1 && date && repeat.days[0] === date.getDay()) delete repeat.days;
      out.repeat = repeat;
    }
    if (nights) {
      if (!date) date = parseYmdLocal(baseDate);
      endDate = addDays(date, nights);
    }
    if (date) { out.date = ymd(date); out.hasDate = true; }
    if (date && endDate && endDate > date) out.endDate = ymd(endDate);

    // 2) 시간
    part = 'time';
    let startMin = preStart, endMin = preEnd;
    if (startMin == null) take(RANGE_RE, (m) => {
      const s = hourMin(m[1], m[2], m[3], m[4], m[5]);
      if (s == null) return false;
      const rawEnd = hourMin(m[6] || m[1], m[7], m[8], m[9], m[10]);
      const e = fixEnd(s, rawEnd);
      if (e == null) return false;
      if (!m[1] && m[5] == null && +m[2] >= 1 && +m[2] <= 6) out.ambiguousHour = true;
      startMin = s; endMin = e;
    }) ||
    take(BARE_RANGE_RE, (m) => {
      const e0 = hourMin(m[1], m[3]);
      const s = hourMin(m[1], m[2]);
      if (s == null || e0 == null) return false;
      const e = fixEnd(s, e0);
      if (e == null) return false;
      if (!m[1] && +m[2] >= 1 && +m[2] <= 6) out.ambiguousHour = true;
      startMin = s; endMin = e;
    }) ||
    take(TIME_RE, (m) => {
      const s = hourMin(m[1], m[2], m[3], m[4], m[5]);
      if (s == null) return false;
      if (!m[1] && m[5] == null && +m[2] >= 1 && +m[2] <= 6) out.ambiguousHour = true;
      startMin = s;
    }) ||
    take(/(정오|자정)/, (m) => { startMin = m[1] === '정오' ? 12 * 60 : 0; });

    // 3) 소요 시간
    if (startMin != null && endMin == null) {
      take(/(?<!\d)(\d{1,2})\s*시간(?:\s*(반)|\s*(\d{1,2})\s*분)?(?:\s*(?:동안|간))?/, (m) => {
        endMin = startMin + (+m[1]) * 60 + (m[2] ? 30 : m[3] ? +m[3] : 0);
      }) ||
      take(/(?<!\d)(\d{1,3})\s*분\s*(?:동안|간)/, (m) => { endMin = startMin + (+m[1]); });
    }

    // 시각 없이 "점심"만 있으면 12시로 (단어는 제목에 남김)
    if (startMin == null && /(^|\s)점심(\s|$)/.test(text) && /(약속|먹|식사|점심\s*$|랑|이랑|과|와)/.test(text)) {
      startMin = 12 * 60;
    }

    if (startMin != null) {
      if (endMin == null) endMin = startMin + defaultMinutes;
      out.start = toHM(startMin);
      out.end = toHM(Math.min(endMin, 24 * 60 - 1));
      out.hasTime = true;
    }

    // 4) 장소
    part = 'location';
    take(/@\s*([^@]+?)\s*$/, (m) => {
      const loc = unquote(m[1]).replace(/\s*에서$/, '').trim();
      if (!loc) return false;
      out.location = loc;
    }) ||
    take(/(?:^|\s)([^\s]+?)에서(?=\s|$)/, (m) => { out.location = m[1]; });

    // 5) 제목 정리
    const STOP = new Set(['에', '에는', '엔', '은', '는', '부터', '까지', '동안', '간', '~', '-', '–', ',', '에서', '쯤', '경', '정도', '에도']);
    out.title = text.replace(/\s+/g, ' ').trim().split(' ')
      .filter((t) => t && !STOP.has(t))
      .join(' ')
      .replace(/^[,\-~·\s]+|[,\-~·\s]+$/g, '');
    out.title = unquote(out.title);

    if (!out.type) out.type = out.hasTime || out.hasDate || out.repeat ? 'event' : 'task';
    if (out.type === 'event' && !out.date) out.date = baseDate;
    out.hourGuessed = !!(out.ambiguousHour && hourGuess && !opts.flipSmall);
    return out;
  }

  return {
    parse,
    util: { pad, ymd, parseYmd, addDays, toHM, toMin, formatDateKo, WD_NAMES },
  };
});
