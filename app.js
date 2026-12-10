'use strict';
/* =========================================================================
   CareShuttle 2.3 — 복지센터 송영(탑승·하차) 배차
   - 설정창에서 차량 · 운전 선생님 · 어르신(이름+시간, 시간은 비워도 됨)을 한 번만 등록
   - 사용창에는 설정 순서대로 모든 차량 카드가 위에서 아래로 고정 표시
   - 차량 카드를 눌러 배정 대상을 정하고, 아래 대기창 이름을 누르면 1클릭 배차
   - 케어포처럼 번호 + 이름 + 시간을 2열(왼쪽 위→아래, 오른쪽 위→아래)로 표시
   - 카드 안 시간(＋시간)을 누르면 시·분 두 번으로 시간 입력/수정, ‘시간 지우기’로 이름만 표시
   - 🔴 시간 엄수 어르신은 사용창과 배차표 PNG에서 시간이 굵은 빨간 글씨
   ========================================================================= */
(function () {

  /* ===================== 1. 상수 · 저장소 ===================== */
  const LS_DB = 'careshuttle.db.v2';
  const LS_DB_V1 = 'careshuttle.db.v1';
  const LS_UI = 'careshuttle.ui.v2';
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

  const PALETTE = [
    { hex: '#E0F2FE', name: '하늘색' },
    { hex: '#FEF9C3', name: '노란색' },
    { hex: '#FEE2E2', name: '분홍색' },
    { hex: '#DCFCE7', name: '연두색' },
    { hex: '#F3E8FF', name: '보라색' },
    { hex: '#FFEDD5', name: '주황색' },
    { hex: '#CCFBF1', name: '물색' },
    { hex: '#E5E7EB', name: '회색' }
  ];

  function emptyDB() {
    return {
      version: 3,
      center: '행복복지센터',
      vehicles: [],
      drivers: [],
      seniors: [],
      days: {},
      sample: false,
      sampleBackup: null
    };
  }

  let db = loadDB();
  let ui = loadUI();
  let memoTimer = null;

  function loadDB() {
    let raw = null;
    try { raw = localStorage.getItem(LS_DB); } catch (e) { raw = null; }
    if (raw) {
      try { return normalizeDB(JSON.parse(raw)); } catch (e) { console.warn('[careshuttle] v2 데이터를 읽지 못했습니다', e); }
    }
    // 예전 버전(v1) 데이터가 있으면 이름·차량만 살려서 옮긴다.
    try {
      const old = localStorage.getItem(LS_DB_V1);
      if (old) return migrateV1(JSON.parse(old));
    } catch (e) { /* 무시 */ }
    return emptyDB();
  }

  function saveDB() {
    // 빈 배차 기록은 남기지 않는다 (그 날만 고친 시간·엄수 표시는 남긴다)
    Object.keys(db.days).forEach(function (k) {
      const d = db.days[k];
      if (!d) { delete db.days[k]; return; }
      ['times', 'strict'].forEach(function (f) {
        if (!d[f] || typeof d[f] !== 'object' || Array.isArray(d[f])) { d[f] = {}; return; }
        /* 명단에서 지운 어르신의 흔적은 정리 */
        Object.keys(d[f]).forEach(function (sid) { if (!seniorById(sid)) delete d[f][sid]; });
      });
      const hasRider = d.riders && Object.keys(d.riders).some(function (v) { return (d.riders[v] || []).length > 0; });
      const hasMemo = d.memos && Object.keys(d.memos).some(function (v) { return String(d.memos[v] || '').trim() !== ''; });
      const hasDriver = d.drivers && Object.keys(d.drivers).some(function (v) { return !!d.drivers[v]; });
      const hasTime = Object.keys(d.times).length > 0 || Object.keys(d.strict).length > 0;
      if (!hasRider && !hasMemo && !hasDriver && !hasTime) delete db.days[k];
    });
    try {
      localStorage.setItem(LS_DB, JSON.stringify(db));
    } catch (e) {
      console.warn(e);
      toast('저장 공간이 부족해 저장하지 못했어요.');
    }
  }

  function loadUI() {
    const base = { date: todayStr(), shift: 'am', screen: 'use', activeVid: '', lastMode: 'all' };
    try {
      const raw = localStorage.getItem(LS_UI);
      if (raw) Object.assign(base, JSON.parse(raw));
    } catch (e) { /* 무시 */ }
    base.date = todayStr();
    if (base.shift !== 'pm') base.shift = 'am';
    if (base.screen !== 'settings') base.screen = 'use';
    if (base.lastMode !== 'one') base.lastMode = 'all';
    return base;
  }

  function saveUI() {
    try { localStorage.setItem(LS_UI, JSON.stringify(ui)); } catch (e) { /* 무시 */ }
  }

  /* ===================== 2. 유틸 ===================== */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid(p) { return (p || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayStr() { return fmtDate(new Date()); }
  function parseDate(s) {
    const p = String(s).split('-').map(Number);
    return new Date(p[0], (p[1] || 1) - 1, p[2] || 1);
  }
  function addDays(s, n) {
    const d = parseDate(s);
    d.setDate(d.getDate() + n);
    return fmtDate(d);
  }
  function dateLabel(s) {
    const d = parseDate(s);
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WEEK[d.getDay()] + ')';
  }
  function longDateLabel(s) {
    const d = parseDate(s);
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WEEK[d.getDay()] + ')';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function normTime(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t == null ? '' : t).trim());
    if (!m) return '';
    const h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
    if (h > 23 || mi > 59) return '';
    return pad2(h) + ':' + pad2(mi);
  }
  /* 24시간 저장값 → 12시간 표시 (오전/오후 + 시:분) */
  function t12(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t == null ? '' : t).trim());
    if (!m) return null;
    const h = parseInt(m[1], 10);
    const period = h < 12 ? '오전' : '오후';
    let h12 = h % 12;
    if (h12 === 0) h12 = 12;
    return { period: period, hm: h12 + ':' + m[2] };
  }
  function fmt12(t) {
    const x = t12(t);
    return x ? x.period + ' ' + x.hm : '';
  }
  /* 12시간 입력값 → 24시간 저장값 */
  function to24(period, h12, mm) {
    if (!h12) return '';
    let h = parseInt(h12, 10);
    const m = /^\d{2}$/.test(mm || '') ? mm : '00';
    if (period === 'am') h = (h === 12) ? 0 : h;
    else h = (h === 12) ? 12 : h + 12;
    return pad2(h) + ':' + m;
  }

  /* “8:30” 같은 입력을 오전/오후 칸에 맞게 24시간으로 */
  function looseTime(v, kind) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '').trim());
    if (!m) return '';
    const hh = parseInt(m[1], 10), mm = m[2];
    if (hh > 23) return '';
    if (kind === 'am') return pad2(hh % 12) + ':' + mm;
    return pad2((hh % 12) + 12) + ':' + mm;
  }
  function isHex(c) { return /^#[0-9a-fA-F]{6}$/.test(String(c || '')); }

  function shade(hex, amt) { // amt < 0: 어둡게, amt > 0: 밝게
    let h = String(hex || '#FFFFFF').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) h = 'FFFFFF';
    const n = parseInt(h, 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    if (amt < 0) { const f = 1 + amt; r = Math.round(r * f); g = Math.round(g * f); b = Math.round(b * f); }
    else { r = Math.round(r + (255 - r) * amt); g = Math.round(g + (255 - g) * amt); b = Math.round(b + (255 - b) * amt); }
    return '#' + [r, g, b].map(function (v) { return pad2(Math.max(0, Math.min(255, v)).toString(16)); }).join('');
  }

  function contrastText(hex) {
    let h = String(hex || '#FFFFFF').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) h = 'FFFFFF';
    const n = parseInt(h, 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (v) {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    return L > 0.42 ? '#0F172A' : '#FFFFFF';
  }

  function colorName(hex) {
    for (let i = 0; i < PALETTE.length; i++) if (PALETTE[i].hex.toLowerCase() === String(hex).toLowerCase()) return PALETTE[i].name;
    return '직접 선택';
  }

  /* 새 차량에는 아직 쓰지 않은 밝은 색을 자동으로 준다 (모두 쓰면 처음부터 다시) */
  function nextColor() {
    const used = {};
    db.vehicles.forEach(function (v) { if (v && v.color) used[String(v.color).toLowerCase()] = true; });
    for (let i = 0; i < PALETTE.length; i++) {
      if (!used[PALETTE[i].hex.toLowerCase()]) return PALETTE[i].hex;
    }
    return PALETTE[db.vehicles.length % PALETTE.length].hex;
  }

  /* ===================== 3. 데이터 ===================== */
  function seniorById(id) {
    for (let i = 0; i < db.seniors.length; i++) if (db.seniors[i].id === id) return db.seniors[i];
    return null;
  }
  function vehicleById(id) {
    for (let i = 0; i < db.vehicles.length; i++) if (db.vehicles[i].id === id) return db.vehicles[i];
    return null;
  }
  function driverById(id) {
    for (let i = 0; i < db.drivers.length; i++) if (db.drivers[i].id === id) return db.drivers[i];
    return null;
  }

  function dayKey(date, shift) { return (date || ui.date) + ':' + (shift || ui.shift); }
  function peekDay(date, shift) { return db.days[dayKey(date, shift)] || null; }

  function curDay() {
    const k = dayKey();
    if (!db.days[k]) db.days[k] = { riders: {}, drivers: {}, memos: {}, savedAt: 0 };
    const d = db.days[k];
    if (!d.riders || typeof d.riders !== 'object' || Array.isArray(d.riders)) d.riders = {};
    if (!d.drivers || typeof d.drivers !== 'object') d.drivers = {};
    if (!d.memos || typeof d.memos !== 'object') d.memos = {};
    if (!d.times || typeof d.times !== 'object' || Array.isArray(d.times)) d.times = {};
    if (!d.strict || typeof d.strict !== 'object' || Array.isArray(d.strict)) d.strict = {};
    return d;
  }
  function saveDay() { curDay().savedAt = Date.now(); saveDB(); }

  /* 어르신에게 등록해 둔 기본 시간 (설정창) */
  function baseTimeOf(s, shift) {
    if (!s) return '';
    return (shift || ui.shift) === 'pm' ? (s.timePm || '') : (s.timeAm || '');
  }
  function baseStrictOf(s, shift) {
    if (!s) return false;
    return !!((shift || ui.shift) === 'pm' ? s.strictPm : s.strictAm);
  }
  /* 그 날 · 그 시간대에만 사용창에서 고친 값 */
  function dayRec(date, shift) {
    return db.days[(date || ui.date) + ':' + (shift || ui.shift)] || null;
  }
  function hasOwn(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function effTimeOf(s, shift) {
    if (!s) return '';
    const sh = shift || ui.shift;
    const rec = dayRec(ui.date, sh);
    if (rec && hasOwn(rec.times, s.id)) return rec.times[s.id] || '';
    return baseTimeOf(s, sh);
  }
  function effStrictOf(s, shift) {
    if (!s) return false;
    const sh = shift || ui.shift;
    const rec = dayRec(ui.date, sh);
    if (rec && hasOwn(rec.strict, s.id)) return !!rec.strict[s.id];
    return baseStrictOf(s, sh);
  }
  /* 정렬: 시간 있는 사람끼리 시간순, 시간 없는 사람은 맨 뒤 (같은 무리끼리는 반대 시간대 순) */
  function sortSeniors(list, fromSettings) {
    const idx = {};
    db.seniors.forEach(function (s, i) { idx[s.id] = i; });
    const otherShift = ui.shift === 'pm' ? 'am' : 'pm';
    const tm = function (s, sh) {
      return (fromSettings ? baseTimeOf(s, sh) : effTimeOf(s, sh)) || '99:99';
    };
    return list.slice().sort(function (a, b) {
      const ka = tm(a, ui.shift), kb = tm(b, ui.shift);
      if (ka !== kb) return ka < kb ? -1 : 1;
      const oa = tm(a, otherShift), ob = tm(b, otherShift);
      if (oa !== ob) return oa < ob ? -1 : 1;
      return (idx[a.id] || 0) - (idx[b.id] || 0);
    });
  }

  function ridersOf(vid) {
    const day = curDay();
    const ids = (day.riders[vid] || []).filter(function (sid) { return !!seniorById(sid); });
    return sortSeniors(ids.map(seniorById));
  }
  function assignedIds() {
    const day = curDay();
    const map = {};
    Object.keys(day.riders).forEach(function (vid) {
      (day.riders[vid] || []).forEach(function (sid) { if (seniorById(sid)) map[sid] = true; });
    });
    return map;
  }
  function assignedSeniors() {
    const map = assignedIds();
    return db.seniors.filter(function (s) { return map[s.id]; });
  }
  function waitingSeniors() {
    const map = assignedIds();
    return sortSeniors(db.seniors.filter(function (s) { return !map[s.id]; }));
  }
  function driverOf(vid) {
    const day = curDay();
    let did = day.drivers[vid];
    if (!did) {
      /* 오전에 정한 운전 선생님은 같은 날 오후에도 그대로 */
      const other = peekDay(ui.date, ui.shift === 'am' ? 'pm' : 'am');
      if (other && other.drivers) did = other.drivers[vid];
    }
    return did ? driverById(did) : null;
  }
  function activeVehicle() {
    let v = vehicleById(ui.activeVid);
    if (!v && db.vehicles.length) v = db.vehicles[0];
    if (v && ui.activeVid !== v.id) { ui.activeVid = v.id; saveUI(); }
    return v || null;
  }
  function lastDriverFor(vid) {
    let best = '', bestAt = -1;
    Object.keys(db.days).forEach(function (k) {
      const d = db.days[k];
      if (!d || !d.drivers || !d.drivers[vid]) return;
      const at = d.savedAt || 0;
      if (at > bestAt) { bestAt = at; best = d.drivers[vid]; }
    });
    return best;
  }

  /* ===================== 4. 렌더 — 공통 ===================== */
  function render() {
    const use = ui.screen !== 'settings';
    $('#screen-use').classList.toggle('active', use);
    $('#screen-set').classList.toggle('active', !use);
    $('#hdrTitle').textContent = use ? (db.center || '우리 복지센터') : '설정';
    const btn = $('#btnScreen');
    btn.textContent = use ? '⚙ 설정' : '← 사용창';
    btn.setAttribute('aria-label', use ? '설정창 열기' : '사용창으로 돌아가기');
    if (use) renderUse(); else renderSettings();
  }

  /* ===================== 5. 사용창 ===================== */
  let flashSid = '';

  let waitOpen = false;
  let dockFlashTimer = null;

  function renderUse() {
    const today = todayStr();
    const tomorrow = addDays(today, 1);
    $('#dateLabel').textContent = dateLabel(ui.date);
    $('#dateInput').value = ui.date;
    $('#btnToday').setAttribute('aria-pressed', ui.date === today ? 'true' : 'false');
    $('#btnTomorrow').setAttribute('aria-pressed', ui.date === tomorrow ? 'true' : 'false');
    $('#dateSub').textContent = '달력에서 다른 날짜 고르기';
    $$('.shift').forEach(function (b) { b.classList.toggle('active', b.dataset.shift === ui.shift); });

    const used = assignedSeniors().length;
    const wait = waitingSeniors().length;
    $('#counter').innerHTML =
      '<span class="cn use">이용 <b>' + used + '</b>명</span>' +
      '<span class="sep">·</span>' +
      '<span class="cn wait">대기 <b>' + wait + '</b>명</span>';

    /* 차량 카드 — 설정에 등록한 순서 그대로 전부 */
    const v = activeVehicle();
    const board = $('#board');
    if (!db.vehicles.length) {
      board.innerHTML =
        '<div class="board-empty-card">' +
          '<div class="be-emoji" aria-hidden="true">🚐</div>' +
          '<h2>먼저 설정에서 차량을 등록하세요</h2>' +
          '<p>차량 · 운전 선생님 · 어르신을 등록하면<br>여기서 누르기만 하면 배차가 끝납니다.</p>' +
          '<div class="be-btns">' +
            '<button class="btn primary" type="button" data-act="go-settings">설정 열기</button>' +
            '<button class="btn" type="button" data-act="sample">샘플 체험</button>' +
          '</div>' +
        '</div>';
    } else {
      board.innerHTML = db.vehicles.map(function (x) {
        return boardHTML(x, !!v && x.id === v.id);
      }).join('');
    }

    /* 대기창 (아래 고정 도크) */
    renderWaiting(v);
    flashSid = '';
  }

  function renderWaiting(v) {
    const list = waitingSeniors();
    const n = list.length;
    $('#waitCount').textContent = n + '명';
    $('#waitCountBar').textContent = n + '명';

    const dock = $('#dock');
    const hasVehicles = db.vehicles.length > 0;
    if (!hasVehicles) waitOpen = false;
    dock.hidden = !hasVehicles;
    $('#main').classList.toggle('with-dock', hasVehicles);
    dock.dataset.open = (waitOpen && hasVehicles) ? 'true' : 'false';
    $('#btnDockToggle').setAttribute('aria-expanded', (waitOpen && hasVehicles) ? 'true' : 'false');
    $('#dockChev').textContent = (waitOpen && hasVehicles) ? '▾' : '▲';
    if (dockFlashTimer) { clearTimeout(dockFlashTimer); dockFlashTimer = null; }
    $('#dockTarget').textContent = !v ? '' : (n ? '→ ' + v.name + '에 추가' : '모두 배정됨');

    /* 배정 대상 차량 빠른 선택 */
    const tr = $('#targetRow');
    if (!hasVehicles || db.vehicles.length < 2) {
      tr.hidden = true;
    } else {
      tr.hidden = false;
      $('#targetChips').innerHTML = db.vehicles.map(function (x) {
        const on = !!v && x.id === v.id;
        return '<button type="button" class="tchip' + (on ? ' on' : '') + '" data-tvid="' + x.id + '"' +
          ' style="background:' + esc(x.color) + ';border-color:' + esc(shade(x.color, -0.3)) + ';color:' + esc(contrastText(x.color)) + '"' +
          ' aria-pressed="' + (on ? 'true' : 'false') + '">' + (on ? '✓ ' : '') + esc(x.name) + '</button>';
      }).join('');
    }

    const wl = $('#waitingList');
    if (!db.seniors.length) {
      wl.innerHTML = '<p class="w-empty">등록된 어르신이 없습니다.<br>설정에서 어르신을 먼저 등록하세요.</p>';
    } else if (!list.length) {
      wl.innerHTML = '<p class="w-empty ok">모두 배차되었습니다 🙂</p>';
    } else {
      wl.innerHTML = list.map(function (s) {
        const t = t12(effTimeOf(s));
        const st = !!t && effStrictOf(s);
        return '<button type="button" class="witem" data-sid="' + s.id + '" aria-label="' + esc(s.name) + ' ' + (v ? esc(v.name) + '에 ' : '') + '추가">' +
          '<span class="wnm">' + esc(s.name) + '</span>' +
          (t ? '<span class="tmini' + (st ? ' strict' : '') + '"><i>' + t.period + '</i><b>' + t.hm + '</b></span>' : '') +
        '</button>';
      }).join('');
    }
    $('#dockFoot').textContent = !hasVehicles ? '' :
      (!db.seniors.length ? '' :
        (n ? '이름을 누르면 ' + (v ? v.name : '차량') + '에 바로 들어갑니다' : '모든 어르신이 차량에 배정되었습니다'));
  }

  /* 대기창 도크를 펼치고 접는다 (화면 스크롤은 그대로) */
  function toggleWait(open) {
    waitOpen = !!open && db.vehicles.length > 0;
    const dock = $('#dock');
    dock.dataset.open = waitOpen ? 'true' : 'false';
    $('#btnDockToggle').setAttribute('aria-expanded', waitOpen ? 'true' : 'false');
    $('#dockChev').textContent = waitOpen ? '▾' : '▲';
  }

  /* 대기창에 잠깐 “김영희 → 2호차” 표시 */
  function dockFlash(name, vname) {
    const el = $('#dockTarget');
    if (!el) return;
    el.textContent = '✓ ' + name + ' → ' + vname;
    if (dockFlashTimer) clearTimeout(dockFlashTimer);
    dockFlashTimer = setTimeout(function () {
      dockFlashTimer = null;
      const x = $('#dockTarget');
      if (!x) return;
      const v = activeVehicle();
      x.textContent = !v ? '' : (waitingSeniors().length ? '→ ' + v.name + '에 추가' : '모두 배정됨');
    }, 1900);
  }

  function boardHTML(v, isActive) {
    const riders = ridersOf(v.id);
    const drv = driverOf(v.id);
    const memo = curDay().memos[v.id] || '';
    const fg = contrastText(v.color);
    const line = shade(v.color, -0.25);
    const shiftName = ui.shift === 'am' ? '오전 탑승' : '오후 하차';

    const k = Math.ceil(riders.length / 2);
    const left = riders.slice(0, k);
    const right = riders.slice(k);
    function col(arr, start) {
      if (!arr.length) return '';
      return '<div class="col">' + arr.map(function (s, i) {
        return riderHTML(s, start + i + 1);
      }).join('') + '</div>';
    }

    return '<article class="vboard' + (isActive ? ' active' : '') + '" data-vid="' + v.id + '"' +
        ' style="background:' + esc(v.color) + ';border-color:' + esc(line) + ';--vc-line:' + esc(line) + ';--vc-fg:' + esc(fg) + '">' +
      '<div class="vb-head">' +
        '<div class="vb-line1">' +
          '<span class="vb-name">' + esc(v.name) + '</span>' +
          (v.plate ? '<span class="vb-plate">' + esc(v.plate) + '</span>' : '') +
          '<span class="vb-count">' + riders.length + '명</span>' +
        '</div>' +
        '<div class="vb-line2">' +
          '<button type="button" class="vb-driver-btn" data-vdrv="' + v.id + '" aria-label="' + esc(v.name) + ' 운전 선생님 고르기 — ' + (drv ? esc(drv.name) : '아직 정하지 않음') + '">' +
            '<span class="vdb-label">운전</span>' +
            '<span class="vdb-name' + (drv ? '' : ' muted') + '">' + (drv ? esc(drv.name) : '선택') + '</span>' +
            '<span class="vdb-chev" aria-hidden="true">▾</span>' +
          '</button>' +
          '<button type="button" class="vb-target' + (isActive ? ' on' : '') + '" data-target="' + v.id + '"' +
            ' aria-pressed="' + (isActive ? 'true' : 'false') + '">' +
            (isActive ? '✓ 선택됨' : '＋ 여기에 배정') + '</button>' +
        '</div>' +
        (isActive ? '<div class="vb-active-tip">지금 이 차량에 배정 중 · 아래 대기자를 누르면 여기에 추가됩니다</div>' : '') +
      '</div>' +
      (riders.length
        ? '<div class="vb-list">' +
            '<div class="vb-cap">' + shiftName + ' 시간순 · 이름 누르면 대기창 · 시간 누르면 입력</div>' +
            '<div class="flow">' + col(left, 0) + col(right, left.length) + '</div>' +
          '</div>'
        : '<div class="vb-list"><p class="vb-none">아직 추가한 어르신이 없습니다.<br><b>아래 대기창에서 이름을 누르면</b> 여기에 1번부터 차례로 들어갑니다.</p></div>') +
      '<div class="vb-memo">' +
        '<label for="memo-' + v.id + '">전달사항<span class="memo-ok" id="memoOk-' + v.id + '"></span></label>' +
        '<textarea id="memo-' + v.id + '" data-memo="' + v.id + '" rows="2" placeholder="예: 휠체어 지참, 8:30 출발">' + esc(memo) + '</textarea>' +
      '</div>' +
    '</article>';
  }

  /* 카드 안 한 사람: 이름(누르면 대기창으로) + 시간 단추(누르면 빠른 시간 입력) */
  function riderHTML(s, n) {
    const t = t12(effTimeOf(s));
    const st = !!t && effStrictOf(s);
    const shiftName = ui.shift === 'am' ? '오전 탑승' : '오후 하차';
    return '<div class="rider' + (flashSid === s.id ? ' flash' : '') + '" data-sid="' + s.id + '">' +
        '<button type="button" class="rname" data-sid="' + s.id + '"' +
          ' aria-label="' + esc(s.name) + ' 대기창으로 되돌리기">' +
          '<span class="num">' + n + '</span>' +
          '<span class="nm">' + esc(s.name) + '</span>' +
        '</button>' +
        '<button type="button" class="tpill' + (t ? '' : ' empty') + (st ? ' strict' : '') + '"' +
          ' data-tsid="' + s.id + '"' +
          ' aria-label="' + esc(s.name) + ' ' + shiftName + ' 시간 ' +
            (t ? esc(t.period + ' ' + t.hm) + ' 고치기' : '입력하기') + '">' +
          (t ? '<i>' + t.period + '</i><b>' + t.hm + '</b>' : '<span class="plus">＋시간</span>') +
        '</button>' +
      '</div>';
  }

  /* ===================== 6. 사용창 동작 ===================== */
  function assign(sid) {
    const v = activeVehicle();
    if (!v) { toast('먼저 설정에서 차량을 등록해 주세요.'); return; }
    const s = seniorById(sid);
    if (!s) return;
    if (assignedIds()[sid]) return;
    const day = curDay();
    if (!day.riders[v.id]) day.riders[v.id] = [];
    day.riders[v.id].push(sid);
    saveDay();
    flashSid = sid;
    renderUse();
    if (!waitingSeniors().length) {
      /* 마지막 대기자까지 배정되면 도크를 접어 화면을 보여 준다 */
      toast('대기 명단이 비었습니다 · 모든 어르신 배정 완료', { duration: 2200 });
      toggleWait(false);
    }
    dockFlash(s.name, v.name);
  }

  function unassign(sid) {
    const s = seniorById(sid);
    if (!s) return;
    const day = curDay();
    let found = false;
    Object.keys(day.riders).forEach(function (vid) {
      const before = day.riders[vid] || [];
      const after = before.filter(function (x) { return x !== sid; });
      if (after.length !== before.length) found = true;
      day.riders[vid] = after;
    });
    if (!found) return;
    saveDay();
    renderUse();
  }

  function setShift(shift) {
    if (ui.shift === shift) return;
    ui.shift = shift;
    saveUI();
    renderUse();
  }

  function setDate(d) {
    if (!d) return;
    ui.date = d;
    saveUI();
    renderUse();
  }

  /* 배정 대상 차량 정하기 — 차량 카드·뱃지·대기창 칩에서 부름 */
  function setVehicle(vid) {
    if (!vehicleById(vid)) return;
    if (ui.activeVid === vid) return;
    ui.activeVid = vid;
    saveUI();
    renderUse();
  }

  function setDriverFor(vid, did) {
    if (!vehicleById(vid)) return;
    const day = curDay();
    if (did) day.drivers[vid] = did; else delete day.drivers[vid];
    /* 같은 날 다른 시간대 기록이 이미 있으면 거기에도 같이 반영 */
    const other = peekDay(ui.date, ui.shift === 'am' ? 'pm' : 'am');
    if (other && other.drivers) {
      if (did) other.drivers[vid] = did; else delete other.drivers[vid];
    }
    saveDay();
    renderUse();
  }

  function onMemo(vid, value) {
    if (!vehicleById(vid)) return;
    curDay().memos[vid] = value;
    const ok = document.getElementById('memoOk-' + vid);
    if (ok) ok.textContent = '입력 중…';
    clearTimeout(memoTimer);
    memoTimer = setTimeout(function () {
      saveDay();
      const el = document.getElementById('memoOk-' + vid);
      if (el) el.textContent = '저장됨 ✓';
      setTimeout(function () {
        const e2 = document.getElementById('memoOk-' + vid);
        if (e2 && e2.textContent === '저장됨 ✓') e2.textContent = '';
      }, 1600);
    }, 300);
  }

  /* ===================== 7. 운전 선생님 고르기 시트 ===================== */
  function openDriverSheet(vid) {
    const v = vehicleById(vid) || activeVehicle();
    if (!v) { toast('먼저 설정에서 차량을 등록해 주세요.'); return; }
    if (!db.drivers.length) {
      openSheet({
        title: v.name + ' 운전 선생님',
        body: '<p class="hint">등록된 운전 선생님이 없습니다.<br>설정에서 이름을 먼저 등록하세요.</p>',
        buttons: [{ label: '닫기' }, { label: '설정 열기', kind: 'primary', onClick: function () { closeSheet(); goSettings(); } }]
      });
      return;
    }
    const curDrv = driverOf(v.id);
    const cur = curDrv ? curDrv.id : '';
    const last = lastDriverFor(v.id);
    const body = '<div class="pick-list">' + db.drivers.map(function (d) {
      const isCur = d.id === cur;
      return '<button type="button" class="pick driver-pick' + (isCur ? ' sel' : '') + '" data-did="' + d.id + '">' +
        '<span class="pick-avatar">👤</span>' +
        '<span class="pick-main">' +
          '<span class="pick-name">' + esc(d.name) + '</span>' +
          (d.id === last && !isCur ? '<span class="pick-sub">지난번 ' + esc(v.name) + ' 운전</span>' : '') +
        '</span>' +
        (isCur ? '<span class="pick-check">✓</span>' : '<span class="pick-chev">›</span>') +
      '</button>';
    }).join('') +
      (cur ? '<button type="button" class="pick driver-pick clear" data-did="">' +
        '<span class="pick-avatar">–</span>' +
        '<span class="pick-main"><span class="pick-name">운전 미정으로 두기</span></span>' +
      '</button>' : '') +
      '</div>';

    const m = openSheet({ title: v.name + ' 운전 선생님', body: body, buttons: [] });
    $$('[data-did]', m).forEach(function (b) {
      b.addEventListener('click', function () {
        setDriverFor(v.id, b.dataset.did);
        closeSheet(m);
      });
    });
  }

  /* ===================== 7-B. 시간 빠른 입력 시트 ===================== */
  const HOUR_GRID = [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6];
  const MIN_GRID = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

  function timeStateOf(s, shift) {
    const c = t12(effTimeOf(s, shift));
    return {
      has: !!c,
      period: c ? (c.period === '오전' ? 'am' : 'pm') : (shift === 'pm' ? 'pm' : 'am'),
      h: c ? parseInt(c.hm.split(':')[0], 10) : (shift === 'pm' ? 4 : 8),
      m: c ? parseInt(c.hm.split(':')[1], 10) : 0,
      strict: !!effStrictOf(s, shift)
    };
  }
  function state24(st) { return st.has ? to24(st.period, st.h, pad2(st.m)) : ''; }

  function openTimeSheet(sid) {
    const s = seniorById(sid);
    if (!s) return;
    if (!assignedIds()[sid]) { toast('먼저 이 차량에 어르신을 넣어 주세요.'); return; }
    const shiftName = ui.shift === 'am' ? '오전 탑승' : '오후 하차';
    const st = timeStateOf(s, ui.shift);

    const body =
      '<div class="tp-preview" id="tpPreview"></div>' +
      '<div class="tp-label">오전 / 오후</div>' +
      '<div class="tp-seg" id="tpPeriod">' +
        '<button type="button" data-p="am">오전</button>' +
        '<button type="button" data-p="pm">오후</button>' +
      '</div>' +
      '<div class="tp-label">시</div>' +
      '<div class="tp-grid" id="tpHour">' + HOUR_GRID.map(function (h) {
        return '<button type="button" class="tp-cell" data-h="' + h + '">' + h + '</button>';
      }).join('') + '</div>' +
      '<div class="tp-label">분</div>' +
      '<div class="tp-grid" id="tpMin">' + MIN_GRID.map(function (m) {
        return '<button type="button" class="tp-cell" data-m="' + m + '">' + pad2(m) + '</button>';
      }).join('') + '</div>' +
      '<div class="tp-fine">' +
        '<button type="button" class="btn" data-adj="-1" aria-label="1분 줄이기">−1분</button>' +
        '<button type="button" class="btn" data-adj="1" aria-label="1분 늘리기">＋1분</button>' +
        '<input type="text" id="tpDirect" inputmode="numeric" autocomplete="off" spellcheck="false" aria-label="시간 직접 입력" placeholder="직접 입력 8:35">' +
      '</div>' +
      '<button type="button" class="strict-pill" id="tpStrict">🔴 시간 엄수 (빨간 글씨)</button>' +
      '<button type="button" class="btn danger wide tp-clear" id="tpClear">🗑 시간 지우기 · 이름만 표시</button>';

    openSheet({
      title: s.name + ' · ' + shiftName + ' 시간',
      body: body,
      sheetClass: 'tp-sheet',
      buttons: [
        { label: '취소' },
        { label: '저장', kind: 'primary', onClick: function () { applyTimeSheet(s.id, st); } }
      ],
      focus: false,
      onMount: function (modal) {
        const q = function (sel) { return modal.querySelector(sel); };
        const refresh = function () {
          const x = t12(state24(st));
          const pv = q('#tpPreview');
          pv.className = 'tp-preview' + (x ? '' : ' none') + (x && st.strict ? ' strict' : '');
          pv.innerHTML = x
            ? '<i>' + x.period + '</i><b>' + x.hm + '</b>' + (st.strict ? '<span class="tp-flag">🔴 엄수</span>' : '')
            : '<span class="tp-none">시간 없음 · 이름만 표시</span>';
          $$('#tpPeriod button', modal).forEach(function (b) {
            b.setAttribute('aria-pressed', b.dataset.p === st.period ? 'true' : 'false');
          });
          $$('#tpHour .tp-cell', modal).forEach(function (b) {
            b.classList.toggle('sel', st.has && parseInt(b.dataset.h, 10) === st.h);
          });
          $$('#tpMin .tp-cell', modal).forEach(function (b) {
            b.classList.toggle('sel', st.has && parseInt(b.dataset.m, 10) === st.m);
          });
          q('#tpStrict').setAttribute('aria-pressed', st.strict ? 'true' : 'false');
          const ta = q('#tpDirect');
          if (ta && document.activeElement !== ta) ta.value = x ? x.hm : '';
        };

        refresh();
        $$('#tpPeriod button', modal).forEach(function (b) {
          b.addEventListener('click', function () { st.period = b.dataset.p; refresh(); });
        });
        $$('#tpHour .tp-cell', modal).forEach(function (b) {
          b.addEventListener('click', function () { st.h = parseInt(b.dataset.h, 10); st.has = true; refresh(); });
        });
        $$('#tpMin .tp-cell', modal).forEach(function (b) {
          b.addEventListener('click', function () { st.m = parseInt(b.dataset.m, 10); st.has = true; refresh(); });
        });
        $$('[data-adj]', modal).forEach(function (b) {
          b.addEventListener('click', function () {
            if (!st.has) return;
            st.m = (st.m + parseInt(b.dataset.adj, 10) + 60) % 60;
            refresh();
          });
        });
        q('#tpStrict').addEventListener('click', function () { st.strict = !st.strict; refresh(); });
        q('#tpClear').addEventListener('click', function () { clearTimeFor(s.id); closeSheet(modal); });

        /* 직접 입력: 8:35 / 835 / 8  모두 */
        const direct = q('#tpDirect');
        const readDirect = function () {
          const v = String(direct.value || '').trim().replace(/\s+/g, '');
          if (!v) return;
          let mt = /^(\d{1,2})[:.](\d{1,2})$/.exec(v);
          let hh, mm;
          if (mt) { hh = parseInt(mt[1], 10); mm = parseInt(mt[2], 10); }
          else {
            mt = /^(\d{1,2})(\d{2})$/.exec(v);
            if (mt) { hh = parseInt(mt[1], 10); mm = parseInt(mt[2], 10); }
            else {
              mt = /^(\d{1,2})$/.exec(v);
              if (!mt) { toast('시간을 다시 확인해 주세요. 예: 8:35'); return; }
              hh = parseInt(mt[1], 10); mm = 0;
            }
          }
          if (hh > 23 || mm > 59) { toast('시간을 다시 확인해 주세요. 예: 8:35'); return; }
          let period = st.period;
          if (hh === 0) { hh = 12; period = 'am'; }
          else if (hh > 12) { hh -= 12; period = 'pm'; }
          st.period = period; st.h = hh; st.m = mm; st.has = true;
          refresh();
        };
        direct.addEventListener('change', readDirect);
        direct.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); readDirect(); direct.blur(); }
        });
      }
    });
  }

  /* 시간 지우기 — 그 날·그 시간대만 이름만 표시 */
  function clearTimeFor(sid) {
    const s = seniorById(sid);
    if (!s) return;
    curDay().times[sid] = '';
    saveDay();
    renderUse();
    toast(s.name + ' · 시간을 지웠습니다 (이름만 표시)', { duration: 2400 });
  }

  /* 저장 — 기본값과 같으면 덮어쓰기를 남기지 않고, 다르면 그 날만 적용 */
  function applyTimeSheet(sid, st) {
    const s = seniorById(sid);
    if (!s) return;
    const rec = curDay();
    const base = baseTimeOf(s, ui.shift);
    const t24 = state24(st);
    if (!t24) {
      if (base) rec.times[sid] = ''; else delete rec.times[sid];
    } else if (t24 === base) delete rec.times[sid];
    else rec.times[sid] = t24;
    if (st.strict === baseStrictOf(s, ui.shift)) delete rec.strict[sid];
    else rec.strict[sid] = st.strict;
    saveDay();
    renderUse();
    const x = t12(t24);
    if (!x) toast(s.name + ' · 시간 없음 (이름만 표시)');
    else toast(s.name + ' · ' + x.period + ' ' + x.hm + (st.strict ? ' 🔴 엄수' : '') + ' 저장');
  }

  /* ===================== 8. 어제 배정 복사 ===================== */
  function findPrevRecord(shift) {
    let d = parseDate(ui.date);
    for (let i = 1; i <= 180; i++) {
      d.setDate(d.getDate() - 1);
      const key = (fmtDate(d)) + ':' + shift;
      const rec = db.days[key];
      if (rec) {
        const ids = Object.keys(rec.riders || {}).some(function (v) { return (rec.riders[v] || []).length; });
        if (ids) return { date: fmtDate(d), rec: rec, key: key };
      }
    }
    return null;
  }

  function doYesterday() {
    const found = findPrevRecord(ui.shift);
    if (!found) {
      toast('이전 날짜의 배정 기록이 없습니다.', { duration: 2600 });
      return;
    }
    let cnt = 0;
    Object.keys(found.rec.riders || {}).forEach(function (vid) {
      if (!vehicleById(vid)) return;
      cnt += (found.rec.riders[vid] || []).filter(function (sid) { return !!seniorById(sid); }).length;
    });
    if (!cnt) { toast('복사할 배정이 없습니다.'); return; }
    openSheet({
      title: '어제 배정 복사',
      body: '<p class="hint big">' + esc(dateLabel(found.date)) + ' ' + (ui.shift === 'am' ? '오전' : '오후') +
        ' 배정 <b>' + cnt + '명</b>을 그대로 가져옵니다.<br>오늘 배정은 이 내용으로 바뀝니다.</p>',
      buttons: [
        { label: '취소' },
        { label: '명단만 복사', onClick: function () { applyYesterday(found, false); } },
        { label: '전달사항도 복사', kind: 'primary', onClick: function () { applyYesterday(found, true); } }
      ]
    });
  }

  function applyYesterday(found, withMemo) {
    const day = curDay();
    const riders = {};
    Object.keys(found.rec.riders || {}).forEach(function (vid) {
      if (!vehicleById(vid)) return;
      const ids = (found.rec.riders[vid] || []).filter(function (sid) { return !!seniorById(sid); });
      if (ids.length) riders[vid] = ids.slice();
    });
    const drivers = {};
    Object.keys(found.rec.drivers || {}).forEach(function (vid) {
      if (vehicleById(vid) && driverById(found.rec.drivers[vid])) drivers[vid] = found.rec.drivers[vid];
    });
    if (!Object.keys(riders)) { toast('복사할 배정이 없습니다.'); return; }
    day.riders = riders;
    day.drivers = drivers;
    if (withMemo) {
      day.memos = {};
      Object.keys(found.rec.memos || {}).forEach(function (vid) {
        if (vehicleById(vid)) day.memos[vid] = found.rec.memos[vid];
      });
    }
    saveDay();
    renderUse();
    toast('어제 배정을 복사했습니다');
  }

  /* ===================== 9. 설정창 ===================== */
  function renderSettings() {
    if (document.activeElement !== $('#centerName')) $('#centerName').value = db.center || '';

    $('#vehCount').textContent = db.vehicles.length + '대';
    $('#drvCount').textContent = db.drivers.length + '명';
    $('#senCount').textContent = db.seniors.length + '명';
    const sc = $('#shareCounts');
    if (sc) {
      sc.innerHTML = hasAnySetup()
        ? '지금 보낼 설정: <b>' + esc(shareCountLine(buildSharePayload())) + '</b>'
        : '<b>아직 보낼 설정이 없습니다.</b> 먼저 아래에서 차량·어르신을 등록하세요.';
    }

    /* 차량 */
    const vl = $('#vehList');
    if (!db.vehicles.length) {
      vl.innerHTML = '<li class="mg-empty">등록된 차량이 없습니다.</li>';
    } else {
      vl.innerHTML = db.vehicles.map(function (v, i) {
        return '<li class="mg-row" data-vid="' + v.id + '">' +
          '<span class="swatch" style="background:' + esc(v.color) + ';border-color:' + esc(shade(v.color, -0.3)) + '"></span>' +
          '<span class="veh-move">' +
            '<button type="button" data-vact="up" aria-label="' + esc(v.name) + ' 위로"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
            '<button type="button" data-vact="down" aria-label="' + esc(v.name) + ' 아래로"' + (i === db.vehicles.length - 1 ? ' disabled' : '') + '>▼</button>' +
          '</span>' +
          '<div class="mg-main">' +
            '<div class="mg-name">' + esc(v.name) + (v.plate ? '<span class="mg-plate">' + esc(v.plate) + '</span>' : '') + '</div>' +
            '<div class="mg-sub">' + esc(colorName(v.color)) + '</div>' +
          '</div>' +
          '<div class="mg-actions">' +
            '<button class="mini" type="button" data-vact="edit">수정</button>' +
            '<button class="mini danger" type="button" data-vact="del">삭제</button>' +
          '</div>' +
        '</li>';
      }).join('');
    }

    /* 운전 선생님 */
    const dl = $('#drvList');
    if (!db.drivers.length) {
      dl.innerHTML = '<li class="mg-empty">등록된 운전 선생님이 없습니다.</li>';
    } else {
      dl.innerHTML = db.drivers.map(function (d) {
        return '<li class="mg-row" data-did="' + d.id + '">' +
          '<span class="avatar">👤</span>' +
          '<div class="mg-main"><div class="mg-name">' + esc(d.name) + '</div></div>' +
          '<div class="mg-actions">' +
            '<button class="mini" type="button" data-dact="edit">수정</button>' +
            '<button class="mini danger" type="button" data-dact="del">삭제</button>' +
          '</div>' +
        '</li>';
      }).join('');
    }

    /* 어르신 */
    const sl = $('#senList');
    if (!db.seniors.length) {
      sl.innerHTML = '<li class="mg-empty">등록된 어르신이 없습니다.</li>';
    } else {
      sl.innerHTML = sortSeniors(db.seniors, true).map(function (s) {
        const t = [];
        if (s.timeAm) t.push((s.strictAm ? '🔴 ' : '') + fmt12(s.timeAm));
        if (s.timePm) t.push((s.strictPm ? '🔴 ' : '') + fmt12(s.timePm));
        return '<li class="mg-row" data-sid="' + s.id + '">' +
          '<div class="mg-main">' +
            '<div class="mg-name">' + esc(s.name) + '</div>' +
            '<div class="mg-sub">' + (t.length ? t.join(' · ') : '시간 없음') + '</div>' +
          '</div>' +
          '<div class="mg-actions">' +
            '<button class="mini" type="button" data-sact="edit">수정</button>' +
            '<button class="mini danger" type="button" data-sact="del">삭제</button>' +
          '</div>' +
        '</li>';
      }).join('');
    }
  }

  function goSettings() {
    waitOpen = false;
    ui.screen = 'settings';
    saveUI();
    render();
    window.scrollTo({ top: 0 });
  }
  function goUse() {
    ui.screen = 'use';
    saveUI();
    render();
    window.scrollTo({ top: 0 });
  }

  /* ---- 차량 등록/수정 ---- */
  function openVehicleForm(vehicle) {
    const v = vehicle || { name: '', plate: '', color: nextColor() };
    let selected = isHex(v.color) ? v.color : PALETTE[0].hex;
    const body =
      '<div class="field"><label for="fVName">차량 이름</label>' +
        '<input type="text" id="fVName" value="' + esc(v.name) + '" placeholder="예: 1호차" autocomplete="off"></div>' +
      '<div class="field"><label for="fVPlate">차량 번호 (선택)</label>' +
        '<input type="text" id="fVPlate" value="' + esc(v.plate || '') + '" placeholder="예: 02너 1813" autocomplete="off"></div>' +
      '<div class="field"><label>배경색</label>' +
        '<div class="color-grid" id="colorGrid">' + PALETTE.map(function (c) {
          return '<button type="button" class="color-cell' + (c.hex.toLowerCase() === selected.toLowerCase() ? ' sel' : '') + '"' +
            ' data-color="' + c.hex + '" style="background:' + c.hex + ';border-color:' + shade(c.hex, -0.3) + '"' +
            ' aria-label="' + c.name + '"><span>' + c.name + '</span></button>';
        }).join('') + '</div>' +
        '<p class="hint" id="colorPickName">' + esc(colorName(selected)) + '</p>' +
      '</div>';

    const m = openSheet({
      title: vehicle ? '차량 수정' : '차량 추가',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '저장', kind: 'primary', onClick: function (modal) {
          const name = modal.querySelector('#fVName').value.trim();
          if (!name) { toast('차량 이름을 입력해 주세요.'); return true; }
          const data = { name: name, plate: modal.querySelector('#fVPlate').value.trim(), color: selected };
          if (vehicle) Object.assign(vehicle, data);
          else db.vehicles.push(Object.assign({ id: uid('veh') }, data));
          saveDB();
          if (!ui.activeVid) ui.activeVid = db.vehicles[db.vehicles.length - 1].id;
          renderVehiclesListQuick();
          toast(name + ' 저장 완료');
        } }
      ]
    });
    $$('.color-cell', m).forEach(function (b) {
      b.addEventListener('click', function () {
        selected = b.dataset.color;
        $$('.color-cell', m).forEach(function (x) { x.classList.toggle('sel', x === b); });
        const nm = m.querySelector('#colorPickName');
        if (nm) nm.textContent = colorName(selected);
      });
    });
  }

  function renderVehiclesListQuick() {
    if (ui.screen === 'settings') renderSettings(); else renderUse();
  }

  /* 설정 목록에서 차량 순서 바꾸기 — 이 순서가 사용창 카드 순서다 */
  function moveVehicle(vid, dir) {
    let i = -1;
    for (let k = 0; k < db.vehicles.length; k++) if (db.vehicles[k].id === vid) { i = k; break; }
    const j = i + dir;
    if (i < 0 || j < 0 || j >= db.vehicles.length) return;
    const tmp = db.vehicles[i];
    db.vehicles[i] = db.vehicles[j];
    db.vehicles[j] = tmp;
    saveDB();
    renderSettings();
    toast(db.vehicles[j].name + '을(를) ' + (j + 1) + '번째로 옮겼습니다', { duration: 1800 });
  }

  function openDriverForm(driver) {
    const d = driver || { name: '' };
    const body = '<div class="field"><label for="fDName">운전 선생님 이름</label>' +
      '<input type="text" id="fDName" value="' + esc(d.name) + '" placeholder="예: 김영수" autocomplete="off"></div>';
    openSheet({
      title: driver ? '운전 선생님 수정' : '운전 선생님 추가',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '저장', kind: 'primary', onClick: function (modal) {
          const name = modal.querySelector('#fDName').value.trim();
          if (!name) { toast('이름을 입력해 주세요.'); return true; }
          if (driver) driver.name = name;
          else db.drivers.push({ id: uid('drv'), name: name });
          saveDB();
          renderSettings();
          toast(name + ' 저장 완료');
        } }
      ]
    });
  }

  function hourOpts(cur) {
    let out = '<option value="">–</option>';
    for (let h = 1; h <= 12; h++) {
      out += '<option value="' + h + '"' + (cur === h ? ' selected' : '') + '>' + h + '</option>';
    }
    return out;
  }
  function minOpts(cur) {
    const sel = cur || '00';
    let out = '';
    for (let m = 0; m < 60; m++) {
      const v = pad2(m);
      out += '<option value="' + v + '"' + (sel === v ? ' selected' : '') + '>' + v + '</option>';
    }
    return out;
  }
  function h12Of(t) {
    const x = t12(t);
    if (!x) return { h: '', m: '00' };
    const p = x.hm.split(':');
    return { h: parseInt(p[0], 10), m: p[1] };
  }
  function readTimeField(modal, kind) {
    const p = kind === 'am' ? 'Am' : 'Pm';
    const h = modal.querySelector('#f' + p + 'H').value;
    const m = modal.querySelector('#f' + p + 'M').value || '00';
    return to24(kind, h, m);
  }

  function openSeniorForm(senior) {
    const s = senior || { name: '', timeAm: '', timePm: '', strictAm: false, strictPm: false };
    const am = h12Of(s.timeAm);
    const pm = h12Of(s.timePm);
    const body =
      '<div class="field"><label for="fSName">이름</label>' +
        '<input type="text" id="fSName" value="' + esc(s.name) + '" placeholder="예: 홍길동" autocomplete="off"></div>' +
      '<div class="field timebox">' +
        '<div class="tb-block">' +
          '<div class="tb-row">' +
            '<span class="tb-tag am">오전</span><span class="tb-what">탑승</span>' +
            '<select id="fAmH" aria-label="오전 탑승 시">' + hourOpts(am.h) + '</select><span class="tb-unit">시</span>' +
            '<select id="fAmM" aria-label="오전 탑승 분">' + minOpts(am.m) + '</select><span class="tb-unit">분</span>' +
          '</div>' +
          '<button type="button" class="strict-pill" id="fAmStrict" aria-pressed="' + (s.strictAm ? 'true' : 'false') + '">🔴 시간 엄수 (빨간 글씨)</button>' +
        '</div>' +
        '<div class="tb-block">' +
          '<div class="tb-row">' +
            '<span class="tb-tag pm">오후</span><span class="tb-what">하차</span>' +
            '<select id="fPmH" aria-label="오후 하차 시">' + hourOpts(pm.h) + '</select><span class="tb-unit">시</span>' +
            '<select id="fPmM" aria-label="오후 하차 분">' + minOpts(pm.m) + '</select><span class="tb-unit">분</span>' +
          '</div>' +
          '<button type="button" class="strict-pill" id="fPmStrict" aria-pressed="' + (s.strictPm ? 'true' : 'false') + '">🔴 시간 엄수 (빨간 글씨)</button>' +
        '</div>' +
      '</div>' +
      '<p class="hint">시간은 <b>비워도 됩니다</b> — 시를 ‘–’로 두면 그 시간대는 <b>이름만</b> 표시됩니다. 입력한 시간순으로 사용창이 자동 정렬됩니다. <b>🔴 시간 엄수</b>를 켜면 사용창과 배차표 이미지에서 시간이 빨간 글씨로 강조됩니다.</p>';

    openSheet({
      title: senior ? '어르신 수정' : '어르신 추가',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '저장', kind: 'primary', onClick: function (modal) {
          const name = modal.querySelector('#fSName').value.trim();
          if (!name) { toast('이름을 입력해 주세요.'); return true; }
          const data = {
            name: name,
            timeAm: readTimeField(modal, 'am'),
            timePm: readTimeField(modal, 'pm'),
            strictAm: modal.querySelector('#fAmStrict').getAttribute('aria-pressed') === 'true',
            strictPm: modal.querySelector('#fPmStrict').getAttribute('aria-pressed') === 'true'
          };
          if (senior) Object.assign(senior, data);
          else db.seniors.push(Object.assign({ id: uid('sen') }, data));
          saveDB();
          renderSettings();
          toast(name + ' 저장 완료');
        } }
      ],
      onMount: function (modal) {
        $$('.strict-pill', modal).forEach(function (b) {
          b.addEventListener('click', function () {
            b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
          });
        });
      }
    });
  }

  function openBulkAdd() {
    const body =
      '<div class="field"><label for="bulkText">이름과 시간 (한 줄에 한 명)</label>' +
        '<textarea id="bulkText" placeholder="홍길동 8:30 4:30&#10;김영희 8:45 4:45&#10;이철수 9:00"></textarea></div>' +
      '<p class="hint">이름 뒤 시간은 <b>12시간제</b>로 적습니다. 첫 번째가 <b>오전(탑승)</b>, 두 번째가 <b>오후(하차)</b>입니다.</p>';

    openSheet({
      title: '어르신 일괄 등록',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '등록', kind: 'primary', onClick: function (modal) {
          const text = modal.querySelector('#bulkText').value;
          const names = {};
          db.seniors.forEach(function (s) { names[s.name] = true; });
          let added = 0, skipped = 0;
          text.split(/\r?\n/).forEach(function (line) {
            const tokens = line.split(/[\s,]+/).filter(Boolean);
            if (!tokens.length) return;
            const name = tokens[0];
            if (names[name]) { skipped++; return; }
            const times = tokens.slice(1).filter(function (t) { return /^\d{1,2}:\d{2}$/.test(t); });
            db.seniors.push({
              id: uid('sen'),
              name: name,
              timeAm: times[0] ? looseTime(times[0], 'am') : '',
              timePm: times[1] ? looseTime(times[1], 'pm') : ''
            });
            names[name] = true;
            added++;
          });
          if (!added && !skipped) { toast('등록할 이름이 없습니다.'); return true; }
          saveDB();
          renderSettings();
          toast(added + '명 등록' + (skipped ? ' · ' + skipped + '명은 이미 있음' : ''), { duration: 3200 });
        } }
      ]
    });
  }

  /* ===================== 10. 샘플 ===================== */
  function sampleData() {
    const vehicles = [
      { id: 'smp_v1', name: '1호차', plate: '02너 1813', color: '#E0F2FE' },
      { id: 'smp_v2', name: '2호차', plate: '24우 6389', color: '#FEF9C3' },
      { id: 'smp_v3', name: '3호차', plate: '53나 8431', color: '#FEE2E2' }
    ];
    const drivers = [
      { id: 'smp_d1', name: '김영수' },
      { id: 'smp_d2', name: '박정호' },
      { id: 'smp_d3', name: '이만복' }
    ];
    /* [이름, 오전, 오후, 차량, 오전 엄수, 오후 엄수] — 전부 가상의 이름 */
    const rows = [
      ['홍길동', '08:20', '16:30', 'smp_v1', 1, 0],
      ['김영희', '08:35', '16:40', 'smp_v1', 1, 0],
      ['이철수', '08:50', '16:50', 'smp_v1', 0, 0],
      ['박순이', '', '17:00', 'smp_v1', 0, 1],
      ['최민수', '08:25', '16:25', 'smp_v2', 0, 0],
      ['정옥순', '08:40', '', 'smp_v2', 0, 0],
      ['한상철', '08:55', '17:05', 'smp_v2', 0, 0],
      ['강미숙', '08:30', '16:35', 'smp_v3', 0, 1],
      ['윤봉길', '08:45', '16:55', 'smp_v3', 0, 0],
      ['조은자', '09:10', '17:10', '', 0, 0],
      ['임동수', '09:20', '17:20', '', 0, 0],
      ['서말순', '', '', '', 0, 0]
    ];
    const seniors = rows.map(function (r, i) {
      return {
        id: 'smp_s' + (i + 1), name: r[0], timeAm: r[1], timePm: r[2],
        strictAm: !!r[4], strictPm: !!r[5]
      };
    });
    const riders = { smp_v1: [], smp_v2: [], smp_v3: [] };
    rows.forEach(function (r, i) { if (r[3]) riders[r[3]].push('smp_s' + (i + 1)); });
    const dayDrivers = { smp_v1: 'smp_d1', smp_v2: 'smp_d2', smp_v3: 'smp_d3' };
    const memos = {
      smp_v1: '김영희 어르신 휠체어 지참 · 8:30 출발',
      smp_v2: '정문 앞 대기',
      smp_v3: ''
    };
    return { vehicles: vehicles, drivers: drivers, seniors: seniors, riders: riders, driversDay: dayDrivers, memos: memos };
  }

  function startSample() {
    const run = function () {
      db.sampleBackup = { center: db.center, vehicles: db.vehicles, drivers: db.drivers, seniors: db.seniors, days: db.days, activeVid: ui.activeVid };
      const s = sampleData();
      db.sample = true;
      db.center = '행복복지센터';
      db.vehicles = clone(s.vehicles);
      db.drivers = clone(s.drivers);
      db.seniors = clone(s.seniors);
      db.days = {};
      const d = curDay();
      d.riders = clone(s.riders);
      d.drivers = clone(s.driversDay);
      d.memos = clone(s.memos);
      d.savedAt = Date.now();
      ui.activeVid = 'smp_v1';
      ui.date = todayStr();
      ui.shift = 'am';
      ui.screen = 'use';
      saveDB();
      saveUI();
      render();
      window.scrollTo({ top: 0 });
      toast('샘플 데이터를 불러왔습니다. 지우면 원래대로 돌아갑니다.', { duration: 3600 });
    };
    if (db.sample) {
      const s2 = sampleData();
      db.vehicles = clone(s2.vehicles);
      db.drivers = clone(s2.drivers);
      db.seniors = clone(s2.seniors);
      db.days = {};
      const d = curDay();
      d.riders = clone(s2.riders);
      d.drivers = clone(s2.driversDay);
      d.memos = clone(s2.memos);
      d.savedAt = Date.now();
      ui.activeVid = 'smp_v1';
      saveDB();
      render();
      toast('샘플을 처음 상태로 되돌렸습니다');
      return;
    }
    const hasData = db.vehicles.length || db.seniors.length || db.drivers.length;
    if (hasData) {
      confirmSheet('샘플 체험',
        '지금 등록된 차량 ' + db.vehicles.length + '대 · 어르신 ' + db.seniors.length + '명 대신 <b>가상의 샘플</b>로 채웁니다.<br>샘플을 지우면 원래 데이터가 그대로 돌아옵니다.',
        '샘플 시작', run);
    } else run();
  }

  function clearSample() {
    if (!db.sample) { toast('지금은 샘플 상태가 아닙니다.', { duration: 1800 }); return; }
    const b = db.sampleBackup;
    db.sample = false;
    db.sampleBackup = null;
    if (b) {
      db.center = b.center || '행복복지센터';
      db.vehicles = b.vehicles || [];
      db.drivers = b.drivers || [];
      db.seniors = b.seniors || [];
      db.days = b.days || {};
      ui.activeVid = b.activeVid || '';
    } else {
      db.vehicles = [];
      db.drivers = [];
      db.seniors = [];
      db.days = {};
      ui.activeVid = '';
    }
    saveDB();
    saveUI();
    render();
    toast('샘플을 지우고 원래 데이터로 돌아왔습니다');
  }

  /* ===================== 11. 모달 · 토스트 ===================== */
  function openSheet(opts) {
    closeSheet();
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML =
      '<div class="modal' + (opts.sheetClass ? ' ' + opts.sheetClass : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || '') + '">' +
        '<div class="modal-head"><h2>' + esc(opts.title || '') + '</h2>' +
          '<button class="modal-close" type="button" aria-label="닫기">✕</button></div>' +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        '<div class="modal-foot"></div>' +
      '</div>';
    const foot = back.querySelector('.modal-foot');
    const buttons = opts.buttons || [];
    buttons.forEach(function (b) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'btn ' + (b.kind || '');
      el.textContent = b.label;
      el.addEventListener('click', function () {
        let keep = false;
        if (b.onClick) { try { keep = b.onClick(back) === true; } catch (err) { console.error(err); } }
        if (!keep) closeSheet(back);
      });
      foot.appendChild(el);
    });
    if (!buttons.length) foot.style.display = 'none';
    back.querySelector('.modal-close').addEventListener('click', function () { closeSheet(back); });
    back.addEventListener('click', function (e) { if (e.target === back) closeSheet(back); });
    $('#modalRoot').appendChild(back);
    document.body.style.overflow = 'hidden';
    if (opts.onMount) { try { opts.onMount(back); } catch (err) { console.error(err); } }
    const focusable = back.querySelector('input, textarea, select');
    if (focusable && opts.focus !== false) setTimeout(function () { try { focusable.focus(); } catch (e) {} }, 30);
    return back;
  }

  function closeSheet(target) {
    const root = $('#modalRoot');
    if (target && target.parentNode === root) root.removeChild(target);
    else if (!target) root.innerHTML = '';
    if (!root.children.length) document.body.style.overflow = '';
  }

  function confirmSheet(title, html, okLabel, onOk, opts) {
    openSheet({
      title: title,
      body: '<p class="hint big">' + html + '</p>',
      buttons: [
        { label: '취소' },
        { label: okLabel || '확인', kind: (opts && opts.danger) ? 'danger' : 'primary', onClick: function () { onOk(); } }
      ]
    });
  }

  function toast(msg, opts) {
    opts = opts || {};
    const root = $('#toastRoot');
    const el = document.createElement('div');
    el.className = 'toast';
    const span = document.createElement('span');
    span.textContent = msg;
    el.appendChild(span);
    if (opts.action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = opts.action.label;
      b.addEventListener('click', function () {
        try { opts.action.run(); } finally { el.remove(); }
      });
      el.appendChild(b);
    }
    while (root.children.length >= 2) root.removeChild(root.firstChild);
    root.appendChild(el);
    const life = opts.duration || 2400;
    setTimeout(function () {
      el.style.transition = 'opacity .25s';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 280);
    }, life);
  }

  /* ===================== 12. 이미지(PNG) ===================== */
  const IMG_W = 540;
  const IMG_S = 2;
  const PAD = 26;
  const FONT = '-apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif';
  function fnt(weight, size) { return weight + ' ' + size + 'px ' + FONT; }

  function wrapLines(ctx, text, maxW) {
    const out = [];
    String(text == null ? '' : text).split('\n').forEach(function (par) {
      if (!par) { out.push(''); return; }
      let line = '';
      par.split(/(\s+)/).forEach(function (tk) {
        if (!tk) return;
        if (ctx.measureText(line + tk).width <= maxW) { line += tk; return; }
        if (!tk.trim()) { if (line) { out.push(line); line = ''; } return; }
        for (let i = 0; i < tk.length; i++) {
          const ch = tk[i];
          if (line && ctx.measureText(line + ch).width > maxW) { out.push(line); line = ch; }
          else line += ch;
        }
      });
      out.push(line);
    });
    return out;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function clipText(ctx, text, maxW) {
    let t = String(text == null ? '' : text);
    if (ctx.measureText(t).width <= maxW) return t;
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    return t + '…';
  }

  function buildBlocks(mode, vid) {
    const day = curDay();
    const list = mode === 'one' ? db.vehicles.filter(function (v) { return v.id === vid; }) : db.vehicles;
    return list.map(function (v) {
      const riders = ridersOf(v.id).map(function (s) {
        return { name: s.name, time: effTimeOf(s), strict: effStrictOf(s) };
      });
      const d = driverOf(v.id);
      return {
        v: v,
        riders: riders,
        driver: d ? d.name : '',
        memo: String(day.memos[v.id] || '').trim()
      };
    });
  }

  function drawSheet(mode, vid) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const blocks = buildBlocks(mode, vid);
    const cardW = IMG_W - PAD * 2;

    /* ---- 측정 ---- */
    const ROW = 44;
    const HEAD = 58;
    const colGap = 16;
    const innerX = 14;
    const colW = (cardW - innerX * 2 - colGap) / 2;

    const measured = blocks.map(function (b) {
      const rows = Math.max(1, Math.ceil(b.riders.length / 2));
      ctx.font = fnt(700, 15);
      const memoLines = b.memo ? wrapLines(ctx, b.memo, cardW - innerX * 2 - 22) : [];
      const memoH = b.memo ? 16 + 20 + memoLines.length * 22 + 10 : 12;
      return { b: b, rows: rows, memoLines: memoLines, memoH: memoH, h: HEAD + 10 + rows * ROW + memoH + 8 };
    });

    const centerName = db.center || '우리 복지센터';
    const maxTitleW = IMG_W - PAD * 2;
    let titleSize = 30;
    ctx.font = fnt(900, titleSize);
    while (titleSize > 20 && ctx.measureText(centerName).width > maxTitleW) {
      titleSize -= 1;
      ctx.font = fnt(900, titleSize);
    }
    let titleLines = wrapLines(ctx, centerName, maxTitleW);
    if (titleLines.length > 2) titleLines = [titleLines[0], titleLines[1] + '…'];
    const titleLH = titleSize + 10;

    const usedCount = assignedSeniors().length;
    const waitCount = waitingSeniors().length;
    const headH = 8 + 16 + titleLines.length * titleLH + 4 + 24 + 22 + 6;

    let total = PAD + headH;
    measured.forEach(function (m) { total += m.h + 12; });
    const footH = 42;
    total += footH;

    canvas.width = IMG_W * IMG_S;
    canvas.height = Math.round(total) * IMG_S;
    ctx.scale(IMG_S, IMG_S);
    ctx.textBaseline = 'middle';

    /* ---- 배경 ---- */
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, IMG_W, total);
    ctx.fillStyle = '#123B6D';
    ctx.fillRect(0, 0, IMG_W, 8);

    /* ---- 머리말 ---- */
    let y = 8 + 16;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = fnt(900, titleSize);
    titleLines.forEach(function (line) {
      ctx.fillText(line, PAD, y + titleSize * 0.62);
      y += titleLH;
    });
    y += 4;
    ctx.fillStyle = '#334155';
    ctx.font = fnt(700, 17);
    ctx.fillText(longDateLabel(ui.date), PAD, y + 11);
    const shiftTxt = ui.shift === 'am' ? '오전 · 탑승' : '오후 · 하차';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0B4EA2';
    ctx.font = fnt(900, 18);
    ctx.fillText(shiftTxt, IMG_W - PAD, y + 11);
    ctx.textAlign = 'left';
    y += 24;

    ctx.fillStyle = '#475569';
    ctx.font = fnt(700, 15);
    let summary;
    if (mode === 'one' && blocks.length) {
      const b = blocks[0];
      summary = b.v.name + (b.v.plate ? ' ' + b.v.plate : '') + ' · ' + b.riders.length + '명' +
        (b.driver ? ' · 운전 ' + b.driver : '');
    } else {
      summary = db.vehicles.length + '대 · 이용 ' + usedCount + '명' + (waitCount ? ' · 대기 ' + waitCount + '명' : '');
    }
    ctx.fillText(clipText(ctx, summary, IMG_W - PAD * 2), PAD, y + 12);
    y += 22;

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y + 3);
    ctx.lineTo(IMG_W - PAD, y + 3);
    ctx.stroke();

    y = PAD + headH;

    /* ---- 차량 블록 ---- */
    measured.forEach(function (m) {
      const b = m.b;
      const h = m.h;
      const x = PAD;

      roundRect(ctx, x, y, cardW, h, 16);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#D8E0EA';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      /* 헤더 */
      ctx.save();
      roundRect(ctx, x, y, cardW, h, 16);
      ctx.clip();
      ctx.fillStyle = b.v.color;
      ctx.fillRect(x, y, cardW, HEAD);
      ctx.fillStyle = shade(b.v.color, -0.28);
      ctx.fillRect(x, y + HEAD - 2, cardW, 2);
      ctx.restore();

      const fg = contrastText(b.v.color);
      ctx.fillStyle = fg;
      ctx.font = fnt(900, 24);
      const nameTxt = b.v.name;
      ctx.fillText(nameTxt, x + 14, y + 22);
      let nx = x + 14 + ctx.measureText(nameTxt).width + 10;

      /* 인원 (오른쪽) */
      const cntTxt = b.riders.length + '명';
      ctx.font = fnt(900, 15);
      const cntW = ctx.measureText(cntTxt).width + 22;
      roundRect(ctx, x + cardW - 14 - cntW, y + 10, cntW, 28, 9);
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.fillText(cntTxt, x + cardW - 14 - cntW / 2, y + 24);

      /* 운전 선생님 (인원 왼쪽) */
      ctx.textAlign = 'right';
      ctx.font = fnt(800, 15);
      ctx.fillStyle = fg;
      ctx.globalAlpha = b.driver ? 1 : 0.72;
      const drvTxt = b.driver ? '운전 ' + b.driver : '운전 미정';
      ctx.fillText(clipText(ctx, drvTxt, cardW * 0.42), x + cardW - 14 - cntW - 12, y + 24);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';

      /* 차량 번호 */
      if (b.v.plate) {
        ctx.font = fnt(800, 14);
        const maxPlate = x + cardW - 14 - cntW - 12 - 130 - nx;
        const ptxt = clipText(ctx, b.v.plate, Math.max(40, maxPlate));
        const pw = ctx.measureText(ptxt).width + 14;
        roundRect(ctx, nx, y + 9, pw, 24, 7);
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.fill();
        ctx.fillStyle = fg;
        ctx.textAlign = 'center';
        ctx.fillText(ptxt, nx + pw / 2, y + 21.5);
        ctx.textAlign = 'left';
      }

      /* 명단 */
      let ly = y + HEAD + 10;
      if (!b.riders.length) {
        ctx.fillStyle = '#64748B';
        ctx.font = fnt(700, 16);
        ctx.fillText('배정된 어르신이 없습니다', x + innerX, ly + 20);
      }
      const k = Math.ceil(b.riders.length / 2);
      b.riders.forEach(function (r, i) {
        const col = i < k ? 0 : 1;
        const row = i < k ? i : i - k;
        const cx = x + innerX + col * (colW + colGap);
        const ry = ly + row * ROW + ROW / 2;

        /* 번호 */
        ctx.beginPath();
        ctx.arc(cx + 13, ry, 13, 0, Math.PI * 2);
        ctx.fillStyle = b.v.color;
        ctx.fill();
        ctx.strokeStyle = shade(b.v.color, -0.32);
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = contrastText(b.v.color);
        ctx.font = fnt(900, 15);
        ctx.textAlign = 'center';
        ctx.fillText(String(i + 1), cx + 13, ry + 1);
        ctx.textAlign = 'left';

        /* 이름 */
        /* 시간 */
        const tW = r.time ? 68 : 0;
        const nameMax = colW - 30 - tW - 6;
        ctx.fillStyle = '#0F172A';
        ctx.font = fnt(900, 20);
        ctx.fillText(clipText(ctx, r.name, nameMax), cx + 32, ry + 1);

        /* 시간 */
        if (r.time) {
          const t = t12(r.time);
          if (t) {
            const tcol = r.strict ? '#DC2626' : '#0B4EA2';
            ctx.textAlign = 'right';
            ctx.font = fnt(900, 15);
            ctx.fillStyle = tcol;
            const tw = ctx.measureText(t.hm).width;
            ctx.fillText(t.hm, cx + colW - 2, ry + 1);
            ctx.font = fnt(800, 11);
            ctx.fillStyle = tcol;
            ctx.fillText(t.period, cx + colW - 2 - tw - 3, ry + 2);
            ctx.textAlign = 'left';
          }
        }

        /* 줄 */
        if (row < m.rows - 1) {
          ctx.strokeStyle = '#EEF2F7';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx + 2, ry + ROW / 2);
          ctx.lineTo(cx + colW - 4, ry + ROW / 2);
          ctx.stroke();
        }
      });

      /* 전달사항 */
      if (b.memo) {
        const boxY = ly + m.rows * ROW + 2;
        const boxH = m.memoH - 4;
        roundRect(ctx, x + innerX, boxY, cardW - innerX * 2, boxH, 10);
        ctx.fillStyle = '#FFF9E6';
        ctx.fill();
        ctx.save();
        roundRect(ctx, x + innerX, boxY, cardW - innerX * 2, boxH, 10);
        ctx.clip();
        ctx.fillStyle = b.v.color;
        ctx.fillRect(x + innerX, boxY, 6, boxH);
        ctx.restore();

        ctx.fillStyle = '#8A5A00';
        ctx.font = fnt(900, 12);
        ctx.fillText('전달사항', x + innerX + 18, boxY + 16);
        ctx.fillStyle = '#3F3208';
        ctx.font = fnt(700, 15);
        m.memoLines.forEach(function (ln, i) {
          ctx.fillText(ln, x + innerX + 18, boxY + 38 + i * 22);
        });
      }

      y += h + 12;
    });

    /* ---- 꼬리말 ---- */
    ctx.fillStyle = '#94A3B8';
    ctx.font = fnt(700, 13);
    ctx.textAlign = 'center';
    ctx.fillText('CareShuttle · 복지센터 송영 배차표', IMG_W / 2, y + 20);
    ctx.textAlign = 'left';

    return { url: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height };
  }

  function shareText() {
    const day = curDay();
    const lines = [];
    lines.push('[' + (db.center || '우리 복지센터') + '] ' + dateLabel(ui.date) + ' ' + (ui.shift === 'am' ? '오전 · 탑승' : '오후 · 하차'));
    db.vehicles.forEach(function (v) {
      const rs = ridersOf(v.id);
      if (!rs.length) return;
      const d = driverOf(v.id);
      lines.push('');
      lines.push((v.name + (v.plate ? ' ' + v.plate : '') + (d ? ' · ' + d.name : '')) + ' · ' + rs.length + '명');
      rs.forEach(function (s, i) {
        const t = effTimeOf(s);
        lines.push(' ' + (i + 1) + '. ' + s.name + (t ? ' ' + fmt12(t) : ''));
      });
      const memo = String(day.memos[v.id] || '').trim();
      if (memo) lines.push(' ▶ 전달사항: ' + memo);
    });
    const un = waitingSeniors();
    if (un.length) {
      lines.push('');
      lines.push('대기: ' + un.map(function (s) { return s.name; }).join(', '));
    }
    return lines.join('\n');
  }

  const shareState = { mode: 'all', vid: '', url: '' };

  function openShare() {
    if (!db.vehicles.length) {
      toast('먼저 설정에서 차량과 어르신을 등록해 주세요.', { duration: 2600 });
      return;
    }
    shareState.mode = ui.lastMode === 'one' ? 'one' : 'all';
    shareState.vid = (activeVehicle() || {}).id || '';

    openSheet({
      title: '배차표 이미지',
      body:
        '<div class="seg" id="seg">' +
          '<button type="button" data-mode="all"' + (shareState.mode === 'all' ? ' class="active"' : '') + '>전체 차량</button>' +
          '<button type="button" data-mode="one"' + (shareState.mode === 'one' ? ' class="active"' : '') + '>이 차량만</button>' +
        '</div>' +
        '<div class="share-preview"><img id="shareImg" alt="배차표 미리보기"></div>' +
        '<p class="hint" id="shareHint" style="margin-top:8px"></p>',
      buttons: [
        { label: 'PNG 저장', kind: 'primary', onClick: function () { savePNG(); } },
        { label: '카톡 · 문자로 공유', onClick: function () { sharePNG(); } },
        { label: '텍스트 복사', onClick: function () { copyText(); } }
      ],
      focus: false,
      onMount: function (modal) {
        $$('#seg button', modal).forEach(function (b) {
          b.addEventListener('click', function () {
            shareState.mode = b.dataset.mode;
            ui.lastMode = shareState.mode;
            saveUI();
            $$('#seg button', modal).forEach(function (x) { x.classList.toggle('active', x === b); });
            updateSharePreview(modal);
          });
        });
        updateSharePreview(modal);
      }
    });
  }

  function updateSharePreview(modal) {
    const hint = modal.querySelector('#shareHint');
    const res = drawSheet(shareState.mode, shareState.vid);
    shareState.url = res.url;
    modal.querySelector('#shareImg').src = res.url;
    const v = vehicleById(shareState.vid);
    hint.textContent = (shareState.mode === 'one'
      ? (v ? v.name : '') + ' 배차표 1장 ('
      : '전체 배차표 1장 (') + 'PNG ' + res.w + '×' + res.h + ')';
  }

  function imageFileName() {
    const safe = String(db.center || '배차').replace(/[\\/:*?"<>|\s]/g, '');
    const d = ui.date.replace(/-/g, '');
    const shift = ui.shift === 'am' ? '오전' : '오후';
    if (shareState.mode === 'one') {
      const v = vehicleById(shareState.vid);
      return safe + '_송영표_' + d + '_' + shift + '_' + (v ? v.name.replace(/\s/g, '') : '') + '.png';
    }
    return safe + '_송영표_' + d + '_' + shift + '.png';
  }

  function savePNG() {
    if (!shareState.url) { toast('이미지를 먼저 만들어 주세요.'); return; }
    const a = document.createElement('a');
    a.href = shareState.url;
    a.download = imageFileName();
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast('이미지를 저장했어요. 카카오톡에서 사진을 골라 보내세요.', { duration: 3200 });
  }

  function sharePNG() {
    if (!shareState.url) { toast('이미지를 먼저 만들어 주세요.'); return; }
    const name = imageFileName();
    fetch(shareState.url).then(function (r) { return r.blob(); }).then(function (blob) {
      const file = new File([blob], name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        return navigator.share({ files: [file], title: '송영 배차표', text: shareText() })
          .catch(function (err) {
            if (err && err.name === 'AbortError') return;
            savePNG();
            toast('공유 창을 열지 못해 이미지를 저장했어요.', { duration: 3200 });
          });
      }
      savePNG();
      toast('이 브라우저는 사진 공유를 지원하지 않아 저장했어요. 카카오톡에 붙여넣어 주세요.', { duration: 4000 });
    }).catch(function () { savePNG(); });
  }

  function copyText() {
    const text = shareText();
    const done = function () { toast('텍스트를 복사했어요. 카카오톡에 붙여넣으세요.', { duration: 3000 }); };
    const fallback = function () {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('복사하지 못했습니다.'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else fallback();
  }

  /* ===================== 13. 설정 전달 (링크 · 코드) ===================== */
  const SHARE_KEY = '#share=';

  function hasAnySetup() {
    return db.vehicles.length > 0 || db.drivers.length > 0 || db.seniors.length > 0;
  }

  /* 보내는 내용: 설정만 (차량 · 운전 선생님 · 어르신 · 센터 이름). 배차 기록은 넣지 않는다. */
  function buildSharePayload() {
    return {
      v: 3,
      centerName: String(db.center || '').slice(0, 30),
      vehicles: db.vehicles.map(function (v) { return [v.name, v.plate || '', v.color || '']; }),
      drivers: db.drivers.map(function (d) { return d.name; }),
      seniors: db.seniors.map(function (s) {
        return [s.name, s.timeAm || '', s.timePm || '', s.strictAm ? 1 : 0, s.strictPm ? 1 : 0];
      })
    };
  }

  function bytesToB64u(bytes) {
    let bin = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64uToBytes(str) {
    let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* deflate-raw 압축 — 지원하지 않는 브라우저에서는 null (압축 없이 보낸다) */
  async function deflateRaw(bytes) {
    if (typeof window.CompressionStream !== 'function') return null;
    try {
      const cs = new window.CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      const skip = function () {};
      writer.write(bytes).catch(skip);
      writer.close().catch(skip);
      if (writer.closed && writer.closed.catch) writer.closed.catch(skip);
      const buf = await new Response(cs.readable).arrayBuffer();
      return new Uint8Array(buf);
    } catch (e) { return null; }
  }

  async function inflateRaw(bytes) {
    if (typeof window.DecompressionStream !== 'function') throw new Error('broken');
    const ds = new window.DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    /* 잘린 코드・깨진 코드로 스트림이 오류나도 처리되지 않은 예외가 남지 않게 */
    const skip = function () {};
    writer.write(bytes).catch(skip);
    writer.close().catch(skip);
    if (writer.closed && writer.closed.catch) writer.closed.catch(skip);
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  /* 코드 = 'z'+압축 base64url (압축 가능) / 'p'+base64url (압축 불가 브라우저) */
  async function makeShareCode() {
    if (!hasAnySetup()) throw new Error('empty');
    const raw = new TextEncoder().encode(JSON.stringify(buildSharePayload()));
    const zipped = await deflateRaw(raw);
    return (zipped ? 'z' : 'p') + bytesToB64u(zipped || raw);
  }

  function shareUrlOf(code) {
    return location.href.split('#')[0] + SHARE_KEY + code;
  }

  /* 설정 코드 · #share= 링크 · 섞인 글 모두 받아서 해석 */
  async function readShareCode(input) {
    let s = String(input == null ? '' : input);
    const m = s.match(/#share=([^\s&#]+)/);
    if (m) s = m[1];
    s = s.trim().replace(/\s+/g, '').replace(/=+$/, '');
    if (!s) throw new Error('empty');
    const kind = s.charAt(0);
    if (kind !== 'z' && kind !== 'p') throw new Error('format');
    let json;
    try {
      const bytes = b64uToBytes(s.slice(1));
      const plain = kind === 'z' ? await inflateRaw(bytes) : bytes;
      json = new TextDecoder('utf-8', { fatal: true }).decode(plain);
    } catch (e) { throw new Error('broken'); }
    let data;
    try { data = JSON.parse(json); } catch (e) { throw new Error('broken'); }
    const p = normalizeSharePayload(data);
    if (!p) throw new Error('format');
    return p;
  }

  /* 들어온 설정을 차량 · 운전 선생님 · 어르신 · 센터 이름으로 정리 */
  function normalizeSharePayload(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = {
      centerName: String(raw.centerName || raw.center || '').trim().slice(0, 30),
      vehicles: [], drivers: [], seniors: []
    };
    (Array.isArray(raw.vehicles) ? raw.vehicles : []).forEach(function (x) {
      const arr = Array.isArray(x);
      const name = String((arr ? x[0] : (x && x.name)) || '').trim().slice(0, 24);
      if (!name) return;
      const color = arr ? x[2] : (x && x.color);
      out.vehicles.push({
        name: name,
        plate: String((arr ? x[1] : (x && x.plate)) || '').trim().slice(0, 24),
        color: isHex(color) ? color : ''
      });
    });
    (Array.isArray(raw.drivers) ? raw.drivers : []).forEach(function (x) {
      const name = String((typeof x === 'string' ? x : (x && x.name)) || '').trim().slice(0, 24);
      if (name) out.drivers.push({ name: name });
    });
    (Array.isArray(raw.seniors) ? raw.seniors : []).forEach(function (x) {
      const arr = Array.isArray(x);
      const name = String((arr ? x[0] : (x && x.name)) || '').trim().slice(0, 24);
      if (!name) return;
      out.seniors.push({
        name: name,
        timeAm: normTime(arr ? x[1] : (x && (x.timeAm || x.am))),
        timePm: normTime(arr ? x[2] : (x && (x.timePm || x.pm))),
        strictAm: !!(arr ? x[3] : (x && x.strictAm)),
        strictPm: !!(arr ? x[4] : (x && x.strictPm))
      });
    });
    if (!out.vehicles.length && !out.drivers.length && !out.seniors.length) return null;
    return out;
  }

  function shareErrorText(err) {
    const code = err && err.message;
    if (code === 'empty') return '붙여넣은 내용이 없어요. 받은 코드나 링크를 넣어 주세요.';
    if (code === 'broken') return '설정 코드를 읽지 못했어요. 코드가 중간에 잘렸는지 확인하고, 받은 그대로 다시 붙여넣어 주세요.';
    return 'CareShuttle 설정 코드가 아니에요. 받은 링크나 코드를 그대로 붙여넣어 주세요.';
  }

  function shareCountLine(p) {
    return '차량 ' + p.vehicles.length + '대 · 운전 선생님 ' + p.drivers.length + '명 · 어르신 ' + p.seniors.length + '명';
  }

  /* 받은 설정을 실제로 적용 — 차량 · 운전 선생님 · 어르신 · 센터 이름을 바꾼다 */
  function applyShared(p) {
    const used = {};
    function pickColor(pref, i) {
      if (isHex(pref) && !used[String(pref).toLowerCase()]) { used[String(pref).toLowerCase()] = true; return pref; }
      for (let k = 0; k < PALETTE.length; k++) {
        if (!used[PALETTE[k].hex.toLowerCase()]) { used[PALETTE[k].hex.toLowerCase()] = true; return PALETTE[k].hex; }
      }
      return PALETTE[i % PALETTE.length].hex;
    }
    const nx = emptyDB();
    nx.center = (p.centerName || db.center || nx.center).slice(0, 30);
    nx.vehicles = p.vehicles.map(function (v, i) {
      return { id: uid('veh'), name: v.name, plate: v.plate || '', color: pickColor(v.color, i) };
    });
    nx.drivers = p.drivers.map(function (d) { return { id: uid('drv'), name: d.name }; });
    nx.seniors = p.seniors.map(function (s) {
      return {
        id: uid('sen'), name: s.name, timeAm: s.timeAm || '', timePm: s.timePm || '',
        strictAm: !!s.strictAm, strictPm: !!s.strictPm
      };
    });
    /* 지난 배차 기록은 지우지 않고 그대로 둔다 (이름표만 새로 받은 명단으로 교체) */
    nx.days = db.days || {};
    nx.sample = false;
    nx.sampleBackup = null;

    db = nx;
    ui.activeVid = (db.vehicles[0] || {}).id || '';
    saveUI();
    saveDB();
    render();
  }

  function clearShareHash() {
    if ((location.hash || '').indexOf(SHARE_KEY) === 0) {
      try { history.replaceState(null, '', location.pathname + location.search); }
      catch (e) { location.hash = ''; }
    }
  }

  function copyToClipboard(text) {
    return new Promise(function (resolve) {
      const fallback = function () {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.top = '-1000px';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ta.setSelectionRange(0, text.length);
          const ok = document.execCommand('copy');
          ta.remove();
          resolve(!!ok);
        } catch (e) { resolve(false); }
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { resolve(true); }, fallback);
      } else fallback();
    });
  }

  function openCodeView(code) {
    openSheet({
      title: '📋 설정 코드',
      body: '<p class="hint big">이 코드를 카카오톡·문자로 보내세요.<br>받는 분은 <b>📥 받은 코드 붙여넣기</b>에 그대로 붙여넣으면 됩니다.</p>' +
        '<div class="field"><label for="shareCodeOut">설정 코드</label>' +
        '<textarea class="code-area" id="shareCodeOut" readonly spellcheck="false"></textarea></div>' +
        '<p class="hint">길게 눌러 전체 선택 → 복사해도 됩니다.</p>',
      buttons: [
        { label: '닫기' },
        { label: '복사', kind: 'primary', onClick: function (modal) {
          const ta = modal.querySelector('#shareCodeOut');
          copyToClipboard(ta ? ta.value : code).then(function (ok) {
            toast(ok ? '설정 코드를 복사했어요.' : '코드를 길게 눌러 직접 복사해 주세요.');
          });
          return true;
        } }
      ],
      onMount: function (modal) {
        const ta = modal.querySelector('#shareCodeOut');
        if (ta) { ta.value = code; ta.select(); }
      }
    });
  }

  let shareBusy = false;

  async function onShareLink() {
    if (shareBusy) return;
    shareBusy = true;
    try {
      if (!hasAnySetup()) { toast('먼저 차량 · 운전 선생님 · 어르신을 등록해 주세요.'); return; }
      const code = await makeShareCode();
      const url = shareUrlOf(code);
      if (navigator.share) {
        try {
          await navigator.share({ title: 'CareShuttle 설정', text: (db.center || '우리 센터') + ' 송영 배차 설정', url: url });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      const ok = await copyToClipboard(url);
      if (ok) {
        toast('설정 링크를 복사했어요. 카카오톡에 붙여넣으세요.', {
          duration: 3400,
          action: { label: '코드 보기', run: function () { openCodeView(code); } }
        });
      } else openCodeView(code);
    } catch (err) {
      if (err && err.message === 'empty') toast('먼저 차량 · 운전 선생님 · 어르신을 등록해 주세요.');
      else toast('설정 링크를 만들지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally { shareBusy = false; }
  }

  async function onCopyCode() {
    if (shareBusy) return;
    shareBusy = true;
    try {
      if (!hasAnySetup()) { toast('먼저 차량 · 운전 선생님 · 어르신을 등록해 주세요.'); return; }
      const code = await makeShareCode();
      const ok = await copyToClipboard(code);
      if (ok) {
        toast('설정 코드를 복사했어요. 카카오톡에 붙여넣으세요.', {
          duration: 3400,
          action: { label: '코드 보기', run: function () { openCodeView(code); } }
        });
      } else openCodeView(code);
    } catch (err) {
      toast('설정 코드를 만들지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally { shareBusy = false; }
  }

  function setShareMsg(modal, msg) {
    const el = modal.querySelector('#shareInMsg');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = msg ? 'var(--danger)' : '';
  }

  async function submitShareInput(modal) {
    const ta = modal.querySelector('#shareIn');
    const raw = ta ? ta.value : '';
    if (!String(raw).trim()) { setShareMsg(modal, shareErrorText(new Error('empty'))); return; }
    setShareMsg(modal, '');
    const btn = modal.querySelector('.modal-foot .btn.primary');
    if (btn) btn.disabled = true;
    let payload;
    try { payload = await readShareCode(raw); }
    catch (err) {
      if (btn) btn.disabled = false;
      setShareMsg(modal, shareErrorText(err));
      return;
    }
    if (btn) btn.disabled = false;
    closeSheet(modal);
    confirmShared(payload);
  }

  function openPasteSheet() {
    openSheet({
      title: '📥 받은 설정 적용',
      body: '<p class="hint big">받은 <b>설정 코드</b>나 <b>설정 링크</b>를 아래에 붙여넣으세요.</p>' +
        '<div class="field"><label for="shareIn">설정 코드 · 링크</label>' +
        '<textarea id="shareIn" spellcheck="false" autocomplete="off" placeholder="여기를 길게 눌러 [붙여넣기]"></textarea></div>' +
        '<button class="btn wide" type="button" id="btnPasteFromClip">📋 복사한 내용 붙여넣기</button>' +
        '<p class="hint" id="shareInMsg"></p>',
      buttons: [
        { label: '취소' },
        { label: '적용하기', kind: 'primary', onClick: function (modal) { submitShareInput(modal); return true; } }
      ],
      onMount: function (modal) {
        const ta = modal.querySelector('#shareIn');
        const paste = modal.querySelector('#btnPasteFromClip');
        if (paste) paste.addEventListener('click', function () {
          setShareMsg(modal, '');
          let done = false;
          const fill = function (txt) {
            done = true;
            if (!String(txt || '').trim()) {
              setShareMsg(modal, '클립보드가 비어 있어요. 입력칸을 길게 눌러 [붙여넣기]를 눌러 주세요.');
              return;
            }
            ta.value = txt;
            ta.focus();
          };
          if (navigator.clipboard && navigator.clipboard.readText) {
            navigator.clipboard.readText().then(fill, function () {
              if (!done) setShareMsg(modal, '클립보드를 읽지 못했어요. 입력칸을 길게 눌러 [붙여넣기]를 눌러 주세요.');
            });
          } else {
            setShareMsg(modal, '입력칸을 길게 눌러 [붙여넣기]를 눌러 주세요.');
          }
        });
        if (ta) ta.addEventListener('input', function () { setShareMsg(modal, ''); });
      }
    });
  }

  function confirmShared(p) {
    const line = shareCountLine(p);
    let body = '<div class="share-sum-name">' + esc(p.centerName || '이름 없는 센터') + '</div>' +
      '<div class="share-sum">' +
        '<div><b>' + p.vehicles.length + '</b><span>차량</span></div>' +
        '<div><b>' + p.drivers.length + '</b><span>운전 선생님</span></div>' +
        '<div><b>' + p.seniors.length + '</b><span>어르신</span></div>' +
      '</div>' +
      '<p class="hint big">' + esc(line) + '</p>';
    if (hasAnySetup()) {
      body += '<p class="hint"><b>지금 휴대폰의 ' + shareCountLine({
        vehicles: db.vehicles, drivers: db.drivers, seniors: db.seniors
      }) + '</b>이(가) 이 설정으로 바뀝니다. 배차 기록은 그대로 남습니다.</p>';
    }
    openSheet({
      title: '📥 전달받은 설정이 있습니다',
      body: body,
      buttons: [
        { label: '취소', onClick: function () { clearShareHash(); } },
        { label: '이 설정으로 적용하기', kind: 'primary', onClick: function () {
          clearShareHash();
          applyShared(p);
          toast('설정을 적용했어요 · ' + line, { duration: 3200 });
        } }
      ]
    });
  }

  async function initShareFromHash() {
    const h = location.hash || '';
    if (h.indexOf(SHARE_KEY) !== 0) return;
    const code = h.slice(SHARE_KEY.length);
    if (!code) { clearShareHash(); return; }
    let p;
    try { p = await readShareCode(code); }
    catch (err) {
      clearShareHash();
      openSheet({
        title: '📥 전달받은 설정',
        body: '<p class="hint big">' + esc(shareErrorText(err)) + '</p>',
        buttons: [{ label: '닫기', kind: 'primary' }]
      });
      return;
    }
    confirmShared(p);
  }

  /* ===================== 14. 백업 ===================== */
  function exportJSON() {
    const out = clone(db);
    delete out.sampleBackup;
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'careshuttle-' + todayStr() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    toast('백업 파일을 저장했어요. (다운로드 폴더)');
  }

  function importJSON(file) {
    const reader = new FileReader();
    reader.onload = function () {
      let data;
      try { data = JSON.parse(String(reader.result)); } catch (e) { toast('JSON 파일을 읽지 못했습니다.'); return; }
      if (!data || !Array.isArray(data.vehicles) || !Array.isArray(data.seniors)) {
        toast('CareShuttle 백업 파일이 아닙니다.');
        return;
      }
      const nx = normalizeDB(data);
      confirmSheet('백업 불러오기',
        '차량 ' + nx.vehicles.length + '대 · 운전 ' + nx.drivers.length + '명 · 어르신 ' + nx.seniors.length + '명으로 바꿉니다.<br>지금 데이터는 사라집니다.',
        '불러오기', function () {
          db = nx;
          db.sample = false;
          db.sampleBackup = null;
          ui.activeVid = (db.vehicles[0] || {}).id || '';
          saveDB();
          saveUI();
          render();
          toast('백업을 불러왔습니다');
        }, { danger: true });
    };
    reader.onerror = function () { toast('파일을 읽지 못했습니다.'); };
    reader.readAsText(file);
  }

  /* ===================== 15. 데이터 정규화 ===================== */
  function normalizeDB(raw) {
    const out = emptyDB();
    if (!raw || typeof raw !== 'object') return out;
    out.center = String(raw.center || out.center).slice(0, 30);
    out.vehicles = (Array.isArray(raw.vehicles) ? raw.vehicles : []).map(function (v) {
      return {
        id: v && v.id ? String(v.id) : uid('veh'),
        name: String((v && v.name) || '').slice(0, 24),
        plate: String((v && v.plate) || '').slice(0, 24),
        color: isHex(v && v.color) ? v.color : PALETTE[0].hex
      };
    }).filter(function (v) { return v.name; });

    out.drivers = (Array.isArray(raw.drivers) ? raw.drivers : []).map(function (d) {
      return { id: d && d.id ? String(d.id) : uid('drv'), name: String((d && d.name) || '').slice(0, 24) };
    }).filter(function (d) { return d.name; });

    /* v1 차량의 기사 이름을 운전 선생님 목록으로 */
    if (!out.drivers.length && Array.isArray(raw.vehicles)) {
      raw.vehicles.forEach(function (v) {
        const nm = String((v && v.driver) || '').trim();
        if (!nm) return;
        if (out.drivers.some(function (d) { return d.name === nm; })) return;
        out.drivers.push({ id: uid('drv'), name: nm.slice(0, 24) });
      });
    }

    out.seniors = (Array.isArray(raw.seniors) ? raw.seniors : []).map(function (s) {
      return {
        id: s && s.id ? String(s.id) : uid('sen'),
        name: String((s && s.name) || '').slice(0, 24),
        timeAm: normTime(s && s.timeAm),
        timePm: normTime(s && s.timePm),
        strictAm: !!(s && s.strictAm),
        strictPm: !!(s && s.strictPm)
      };
    }).filter(function (s) { return s.name; });

    out.days = {};
    if (raw.days && typeof raw.days === 'object') {
      Object.keys(raw.days).forEach(function (k) {
        const d = raw.days[k];
        if (!d || typeof d !== 'object') return;
        const rec = { riders: {}, drivers: {}, memos: {}, times: {}, strict: {}, savedAt: Number(d.savedAt) || 0 };
        if (d.riders && typeof d.riders === 'object' && !Array.isArray(d.riders)) {
          Object.keys(d.riders).forEach(function (vid) {
            const arr = d.riders[vid];
            if (!Array.isArray(arr)) return;
            const ids = arr.filter(function (sid) { return out.seniors.some(function (s) { return s.id === sid; }); });
            if (ids.length) rec.riders[vid] = ids;
          });
        }
        if (d.drivers && typeof d.drivers === 'object') {
          Object.keys(d.drivers).forEach(function (vid) {
            if (out.drivers.some(function (x) { return x.id === d.drivers[vid]; })) rec.drivers[vid] = d.drivers[vid];
          });
        }
        if (d.memos && typeof d.memos === 'object') {
          Object.keys(d.memos).forEach(function (vid) {
            if (String(d.memos[vid] || '').trim()) rec.memos[vid] = String(d.memos[vid]);
          });
        }
        /* 그 날만 고친 시간 · 엄수 표시 */
        if (d.times && typeof d.times === 'object' && !Array.isArray(d.times)) {
          Object.keys(d.times).forEach(function (sid) {
            if (!out.seniors.some(function (s) { return s.id === sid; })) return;
            rec.times[sid] = normTime(d.times[sid]);
          });
        }
        if (d.strict && typeof d.strict === 'object' && !Array.isArray(d.strict)) {
          Object.keys(d.strict).forEach(function (sid) {
            if (!out.seniors.some(function (s) { return s.id === sid; })) return;
            rec.strict[sid] = !!d.strict[sid];
          });
        }
        out.days[k] = rec;
      });
    }
    return out;
  }

  function migrateV1(old) {
    const converted = {
      center: old.center,
      vehicles: (old.vehicles || []).map(function (v) {
        return { id: v.id, name: v.name, plate: v.plate, color: PALETTE[0].hex, driver: v.driver };
      }),
      drivers: [],
      seniors: (old.seniors || []).filter(function (s) { return s && s.name; }).map(function (s) {
        return { id: s.id, name: s.name, timeAm: '', timePm: '' };
      }),
      days: {}
    };
    /* 예전 차량 색을 가장 비슷한 밝은 색으로 */
    converted.vehicles.forEach(function (v, i) {
      v.color = PALETTE[i % PALETTE.length].hex;
    });
    const out = normalizeDB(converted);
    return out;
  }

  /* ===================== 16. 이벤트 ===================== */
  function bind() {
    /* 화면 전환 */
    $('#btnScreen').addEventListener('click', function () {
      if (ui.screen === 'settings') goUse(); else goSettings();
    });
    $('#btnBackUse').addEventListener('click', goUse);
    $('#btnBackUse2').addEventListener('click', goUse);

    /* 날짜 */
    $('#dateInput').addEventListener('change', function (e) { if (e.target.value) setDate(e.target.value); });
    $('#btnPrevDay').addEventListener('click', function () { setDate(addDays(ui.date, -1)); });
    $('#btnNextDay').addEventListener('click', function () { setDate(addDays(ui.date, 1)); });
    $('#btnToday').addEventListener('click', function () { setDate(todayStr()); });
    $('#btnTomorrow').addEventListener('click', function () { setDate(addDays(todayStr(), 1)); });

    /* 오전/오후 */
    $$('.shift').forEach(function (b) {
      b.addEventListener('click', function () { setShift(b.dataset.shift); });
    });

    /* 고르기 */
    $('#btnYesterday').addEventListener('click', doYesterday);
    $('#btnShare').addEventListener('click', openShare);

    /* 대기창 도크 */
    $('#btnDockToggle').addEventListener('click', function () { toggleWait(!waitOpen); });
    $('#btnDockClose').addEventListener('click', function () { toggleWait(false); });
    $('#targetChips').addEventListener('click', function (e) {
      const chip = e.target.closest('[data-tvid]');
      if (chip) setVehicle(chip.dataset.tvid);
    });

    /* 차량 카드 — 이름 누르면 제거, 카드·뱃지 누르면 배정 대상, 운전 버튼은 운전 선택 */
    $('#board').addEventListener('click', function (e) {
      const act = e.target.closest('[data-act]');
      if (act) {
        if (act.dataset.act === 'go-settings') goSettings();
        else if (act.dataset.act === 'sample') startSample();
        return;
      }
      const drvBtn = e.target.closest('[data-vdrv]');
      if (drvBtn) { openDriverSheet(drvBtn.dataset.vdrv); return; }
      const timeBtn = e.target.closest('[data-tsid]');
      if (timeBtn) { e.stopPropagation(); openTimeSheet(timeBtn.dataset.tsid); return; }
      const nameBtn = e.target.closest('.rname[data-sid]');
      if (nameBtn) { unassign(nameBtn.dataset.sid); return; }
      if (e.target.closest('.vb-memo')) return;
      const card = e.target.closest('.vboard[data-vid]');
      if (card) setVehicle(card.dataset.vid);
    });
    $('#board').addEventListener('input', function (e) {
      const ta = e.target;
      if (ta && ta.dataset && ta.dataset.memo) onMemo(ta.dataset.memo, ta.value);
    });

    /* 대기창 (이름 누르면 배정 대상 차량에 추가) */
    $('#waitingList').addEventListener('click', function (e) {
      const row = e.target.closest('.witem[data-sid]');
      if (row) assign(row.dataset.sid);
    });

    /* 설정 — 차량 */
    $('#btnAddVeh').addEventListener('click', function () { openVehicleForm(null); });
    $('#vehList').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-vact]');
      if (!btn) return;
      const row = btn.closest('[data-vid]');
      const v = vehicleById(row.dataset.vid);
      if (!v) return;
      if (btn.dataset.vact === 'up') { moveVehicle(v.id, -1); return; }
      if (btn.dataset.vact === 'down') { moveVehicle(v.id, 1); return; }
      if (btn.dataset.vact === 'edit') { openVehicleForm(v); return; }
      const n = (curDay().riders[v.id] || []).filter(function (sid) { return !!seniorById(sid); }).length;
      confirmSheet('차량 삭제',
        '<b>' + esc(v.name) + '</b> 차량을 지웁니다.' + (n ? '<br>오늘 이 차량에 배차된 ' + n + '명은 대기창으로 돌아갑니다.' : '') +
        '<br>저장된 배차 기록에서도 빠집니다.',
        '삭제', function () {
          db.vehicles = db.vehicles.filter(function (x) { return x.id !== v.id; });
          Object.keys(db.days).forEach(function (k) {
            const d = db.days[k];
            if (d && d.riders) delete d.riders[v.id];
            if (d && d.memos) delete d.memos[v.id];
            if (d && d.drivers) delete d.drivers[v.id];
          });
          if (ui.activeVid === v.id) ui.activeVid = (db.vehicles[0] || {}).id || '';
          saveUI();
          saveDB();
          render();
          toast(v.name + ' 삭제');
        }, { danger: true });
    });

    /* 설정 — 운전 선생님 */
    $('#btnAddDrv').addEventListener('click', function () { openDriverForm(null); });
    $('#drvList').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-dact]');
      if (!btn) return;
      const row = btn.closest('[data-did]');
      const d = driverById(row.dataset.did);
      if (!d) return;
      if (btn.dataset.dact === 'edit') { openDriverForm(d); return; }
      confirmSheet('운전 선생님 삭제', '<b>' + esc(d.name) + '</b> 님을 목록에서 지웁니다.', '삭제', function () {
        db.drivers = db.drivers.filter(function (x) { return x.id !== d.id; });
        Object.keys(db.days).forEach(function (k) {
          const rec = db.days[k];
          if (!rec || !rec.drivers) return;
          Object.keys(rec.drivers).forEach(function (vid) { if (rec.drivers[vid] === d.id) delete rec.drivers[vid]; });
        });
        saveDB();
        render();
        toast(d.name + ' 삭제');
      }, { danger: true });
    });

    /* 설정 — 어르신 */
    $('#btnAddSen').addEventListener('click', function () { openSeniorForm(null); });
    $('#btnBulkSen').addEventListener('click', openBulkAdd);
    $('#senList').addEventListener('click', function (e) {
      const btn = e.target.closest('[data-sact]');
      if (!btn) return;
      const row = btn.closest('[data-sid]');
      const s = seniorById(row.dataset.sid);
      if (!s) return;
      if (btn.dataset.sact === 'edit') { openSeniorForm(s); return; }
      confirmSheet('어르신 삭제', '<b>' + esc(s.name) + '</b> 님을 명단에서 지웁니다.<br>저장된 배차 기록에서도 빠집니다.', '삭제', function () {
        db.seniors = db.seniors.filter(function (x) { return x.id !== s.id; });
        Object.keys(db.days).forEach(function (k) {
          const rec = db.days[k];
          if (!rec || !rec.riders) return;
          Object.keys(rec.riders).forEach(function (vid) {
            rec.riders[vid] = (rec.riders[vid] || []).filter(function (sid) { return sid !== s.id; });
          });
        });
        saveDB();
        render();
        toast(s.name + ' 삭제');
      }, { danger: true });
    });

    /* 설정 — 기타 */
    $('#btnCenterSave').addEventListener('click', function () {
      const v = $('#centerName').value.trim();
      if (!v) { toast('센터 이름을 입력해 주세요.'); return; }
      db.center = v;
      saveDB();
      render();
      toast('센터 이름을 저장했습니다');
    });
    $('#centerName').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); $('#btnCenterSave').click(); }
    });
    $('#btnExport').addEventListener('click', exportJSON);
    $('#btnShareLink').addEventListener('click', onShareLink);
    $('#btnCopyCode').addEventListener('click', onCopyCode);
    $('#btnPasteShare').addEventListener('click', openPasteSheet);
    $('#btnImport').addEventListener('click', function () { $('#importFile').click(); });
    $('#importFile').addEventListener('change', function (e) {
      const f = e.target.files && e.target.files[0];
      if (f) importJSON(f);
      e.target.value = '';
    });
    $('#btnSample').addEventListener('click', startSample);
    $('#btnClearSample').addEventListener('click', clearSample);
    $('#btnResetAll').addEventListener('click', function () {
      confirmSheet('모든 데이터 지우기',
        '차량 · 운전 선생님 · 어르신 · 배차 기록이 모두 지워집니다.<br>되돌릴 수 없으니 먼저 백업해 주세요.',
        '모두 지우기', function () {
          db = emptyDB();
          ui.activeVid = '';
          ui.date = todayStr();
          ui.shift = 'am';
          saveUI();
          saveDB();
          render();
          toast('모든 데이터를 지웠습니다');
        }, { danger: true });
    });

    /* 키보드 */
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && $('#modalRoot').children.length) closeSheet();
    });

    window.addEventListener('pagehide', function () { clearTimeout(memoTimer); saveDB(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveDB();
    });
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function (err) {
        console.warn('[careshuttle] 서비스워커 등록 실패', err);
      });
    });
    /* 새 버전이 설치되면 한 번 새로고침해서 바로 최신 화면을 보여 준다 */
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
  }

  /* ===================== 시작 ===================== */
  bind();
  render();
  registerSW();
  initShareFromHash();
  window.addEventListener('hashchange', initShareFromHash);

  /* 테스트·디버깅용 */
  window.__cs = {
    db: function () { return db; },
    ui: function () { return ui; },
    state: function () {
      return {
        screen: ui.screen, date: ui.date, shift: ui.shift, vid: ui.activeVid,
        used: assignedSeniors().length, waiting: waitingSeniors().length
      };
    },
    draw: function (mode, vid) { return drawSheet(mode || 'all', vid || ''); },
    text: shareText,
    sharePayload: buildSharePayload,
    shareCode: function () { return makeShareCode(); },
    shareRead: function (text) { return readShareCode(text); },
    timeOf: effTimeOf,
    strictOf: effStrictOf,
    openTime: openTimeSheet,
    dayRec: function () { return curDay(); }
  };

})();
