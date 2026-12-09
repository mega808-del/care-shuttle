'use strict';
/* CareShuttle — 복지센터 차량 배차 (single-file app logic, no dependencies) */
(function () {

  /* =========================================================
     1. 상수 · 저장소
     ========================================================= */
  const LS_DB = 'careshuttle.db.v1';
  const LS_UI = 'careshuttle.ui.v1';
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  const PALETTE = ['#E0218A', '#F0B800', '#1565C0', '#2E7D32', '#6A1B9A',
                   '#E65100', '#00838F', '#C62828', '#4E342E', '#37474F'];
  const TAGS = ['', '휠체어', '보행보조기', '도움필요'];

  const EMPTY_DB = {
    version: 1,
    center: '행복복지센터',
    vehicles: [],
    seniors: [],
    days: {},
    sample: false,
    sampleBackup: null
  };

  let db = loadDB();
  let ui = loadUI();
  let memoTimers = {};

  function loadDB() {
    try {
      const raw = localStorage.getItem(LS_DB);
      if (!raw) return clone(EMPTY_DB);
      const parsed = JSON.parse(raw);
      const base = clone(EMPTY_DB);
      return Object.assign(base, parsed, {
        vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : [],
        seniors: Array.isArray(parsed.seniors) ? parsed.seniors : [],
        days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {}
      });
    } catch (err) {
      console.warn('[careshuttle] 저장 데이터를 읽지 못했습니다', err);
      return clone(EMPTY_DB);
    }
  }

  function saveDB() {
    // 빈 배차 기록은 저장하지 않는다
    Object.keys(db.days).forEach(function (k) {
      const d = db.days[k];
      const hasRiders = d && Array.isArray(d.riders) && d.riders.length > 0;
      const hasMemo = d && d.memos && Object.keys(d.memos).some(function (m) {
        return (d.memos[m] || '').trim().length > 0;
      });
      if (!hasRiders && !hasMemo) delete db.days[k];
    });
    try {
      localStorage.setItem(LS_DB, JSON.stringify(db));
    } catch (err) {
      console.warn(err);
      toast('저장 공간이 부족해 저장하지 못했어요.');
    }
  }

  function loadUI() {
    let base = { tab: 'board', shift: 'am', unOpen: true };
    try {
      const raw = localStorage.getItem(LS_UI);
      if (raw) Object.assign(base, JSON.parse(raw));
    } catch (err) { /* 무시 */ }
    base.date = todayStr();
    if (base.shift !== 'pm') base.shift = 'am';
    if (['board', 'seniors', 'vehicles', 'settings'].indexOf(base.tab) < 0) base.tab = 'board';
    return base;
  }

  function saveUI() {
    try { localStorage.setItem(LS_UI, JSON.stringify(ui)); } catch (err) { /* 무시 */ }
  }

  /* =========================================================
     2. 유틸
     ========================================================= */
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid(prefix) { return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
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
  function contrastText(hex) {
    const h = String(hex || '#123B6D').replace('#', '');
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const lin = function (v) { return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.45 ? '#0F172A' : '#FFFFFF';
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function seniorById(id) {
    for (let i = 0; i < db.seniors.length; i++) if (db.seniors[i].id === id) return db.seniors[i];
    return null;
  }
  function vehicleById(id) {
    for (let i = 0; i < db.vehicles.length; i++) if (db.vehicles[i].id === id) return db.vehicles[i];
    return null;
  }

  /* =========================================================
     3. 배차 데이터
     ========================================================= */
  function dayKey(date, shift) { return (date || ui.date) + ':' + (shift || ui.shift); }

  function peekDay(date, shift) { return db.days[dayKey(date, shift)] || null; }

  function curDay() {
    const k = dayKey();
    if (!db.days[k]) db.days[k] = { riders: [], memos: {}, savedAt: 0 };
    const d = db.days[k];
    if (!Array.isArray(d.riders)) d.riders = [];
    if (!d.memos || typeof d.memos !== 'object') d.memos = {};
    return d;
  }

  function saveDay() {
    const d = curDay();
    d.savedAt = Date.now();
    saveDB();
  }

  function ridersOf(vid) {
    return curDay().riders.filter(function (r) { return r.vid === vid; });
  }

  function unassignedSeniors() {
    const day = curDay();
    const used = {};
    day.riders.forEach(function (r) { used[r.sid] = true; });
    return db.seniors.filter(function (s) { return s.active && !used[s.id]; });
  }

  function findPrevRecord() {
    let d = parseDate(ui.date);
    for (let i = 1; i <= 120; i++) {
      d.setDate(d.getDate() - 1);
      const key = dayKey(fmtDate(d));
      const rec = db.days[key];
      if (rec && Array.isArray(rec.riders) && rec.riders.length) {
        return { date: fmtDate(d), rec: rec };
      }
    }
    return null;
  }

  /* =========================================================
     4. 렌더링 — 공통
     ========================================================= */
  function render() {
    const hdr = $('#hdrCenter');
    if (hdr) hdr.textContent = db.center || '우리 복지센터';
    $$('.tab').forEach(function (t) {
      const on = t.dataset.tab === ui.tab;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.pane').forEach(function (p) {
      p.classList.toggle('active', p.id === 'tab-' + ui.tab);
    });
    const bar = $('#sharebar');
    bar.hidden = ui.tab !== 'board';
    $('#main').classList.toggle('has-sharebar', ui.tab === 'board');

    if (ui.tab === 'board') renderBoard();
    else if (ui.tab === 'seniors') renderSeniors();
    else if (ui.tab === 'vehicles') renderVehicles();
    else renderSettings();
  }

  /* =========================================================
     5. 렌더링 — 배차판
     ========================================================= */
  function renderBoard() {
    const day = curDay();
    const isToday = ui.date === todayStr();

    // 날짜
    $('#dateInput').value = ui.date;
    $('#dateLabel').textContent = dateLabel(ui.date);
    $('#dateSub').innerHTML = (isToday ? '<b class="today-mini">오늘</b> · ' : '') +
      parseDate(ui.date).getFullYear() + '년';

    // 오전/오후
    $$('.shift').forEach(function (b) {
      b.classList.toggle('active', b.dataset.shift === ui.shift);
    });
    $('#btnFromAm').hidden = ui.shift !== 'pm';
    $('.quickbar').classList.toggle('compact', ui.shift !== 'pm');
    $('#sampleBanner').hidden = !db.sample;

    // 요약
    const total = day.riders.length;
    const un = unassignedSeniors();
    const chips = [
      '<span class="sumchip strong">' + db.vehicles.length + '대</span>',
      '<span class="sumchip">탑승 ' + total + '명</span>',
      '<span class="sumchip">' + (un.length ? '미배정 ' + un.length + '명' : '미배정 없음') + '</span>',
      '<span class="sumchip">' + (ui.shift === 'am' ? '오전 · 탑승' : '오후 · 하차') + '</span>'
    ];
    $('#boardSummary').innerHTML = chips.join('');

    // 차량 카드
    const board = $('#vehicleBoard');
    if (!db.vehicles.length) {
      board.innerHTML = '<div class="panel" style="text-align:center;padding:22px 16px">' +
        '<h2 style="font-size:20px">아직 차량이 없어요</h2>' +
        '<p class="hint" style="font-size:16px;margin-top:6px">차량을 등록한 뒤 어르신을 배차하세요.<br>먼저 샘플로 화면을 볼 수도 있습니다.</p>' +
        '<div class="stack-btns" style="margin-top:14px">' +
        '<button class="btn primary" data-act="go-vehicles">차량 등록하러 가기</button>' +
        '<button class="btn" data-act="sample">샘플 체험하기</button>' +
        '</div></div>';
    } else {
      board.innerHTML = db.vehicles.map(function (v) { return vehicleCardHTML(v); }).join('');
    }

    // 미배정
    const unEl = $('#unassignedSection');
    const unRows = un.map(function (s) {
      const dv = vehicleById(s.vehicleId);
      return '<div class="un-row" data-unsid="' + s.id + '">' +
        '<span class="rname">' + esc(s.name) + '</span>' +
        (s.tag ? '<span class="tag">' + esc(s.tag) + '</span>' : '') +
        (dv ? '<span class="mg-sub">기본 ' + esc(dv.name) + '</span>' : '') +
        '<button class="btn sm" data-act="assign" data-sid="' + s.id + '">+ 차량 배정</button>' +
        '</div>';
    }).join('');

    unEl.innerHTML =
      '<button class="un-head" data-act="toggle-un" aria-expanded="' + (ui.unOpen ? 'true' : 'false') + '">' +
        '미배정 / 오늘 미탑승 <span class="badge">' + un.length + '명</span>' +
        '<span class="chev">▾</span>' +
      '</button>' +
      '<div class="un-body"' + (ui.unOpen ? '' : ' hidden') + '>' +
        (un.length ? unRows : '<p class="un-empty">모든 어르신이 배차되었습니다.</p>') +
      '</div>';
  }

  function riderRowHTML(r, index, total, vehicle) {
    const s = seniorById(r.sid);
    if (!s) return '';
    return '<div class="rider" data-sid="' + r.sid + '">' +
      '<div class="rider-main">' +
        '<span class="order">' + (index + 1) + '</span>' +
        '<span class="rname">' + esc(s.name) + '</span>' +
        (s.tag ? '<span class="tag">' + esc(s.tag) + '</span>' : '') +
        (r.time ? '<button class="time" data-act="time" aria-label="' + esc(s.name) + ' 탑승 시각 ' + esc(r.time) + '">' + esc(r.time) + '</button>' : '') +
      '</div>' +
      '<div class="rider-actions">' +
        '<button data-act="up" aria-label="' + esc(s.name) + ' 위로">▲</button>' +
        '<button data-act="down" aria-label="' + esc(s.name) + ' 아래로">▼</button>' +
        '<button data-act="move">차량</button>' +
        '<button data-act="time">시간</button>' +
        '<button data-act="remove" class="danger">제외</button>' +
      '</div>' +
    '</div>';
  }

  function vehicleCardHTML(v) {
    const day = curDay();
    const riders = ridersOf(v.id);
    const fg = contrastText(v.color);
    const rows = riders.map(function (r, i) {
      const s = seniorById(r.sid);
      if (!s) return '';
      return '<div class="rider" data-sid="' + r.sid + '">' +
        '<div class="rider-main">' +
          '<span class="order">' + (i + 1) + '</span>' +
          '<span class="rname">' + esc(s.name) + '</span>' +
          (s.tag ? '<span class="tag">' + esc(s.tag) + '</span>' : '') +
          (r.time ? '<button class="time" data-act="time" aria-label="탑승 시각 ' + esc(r.time) + '">' + esc(r.time) + '</button>' : '') +
        '</div>' +
        '<div class="rider-actions">' +
          '<button data-act="up" aria-label="' + esc(s.name) + ' 위로">▲</button>' +
          '<button data-act="down" aria-label="' + esc(s.name) + ' 아래로">▼</button>' +
          '<button data-act="move">차량</button>' +
          '<button data-act="time">시간</button>' +
          '<button data-act="remove" class="danger">제외</button>' +
        '</div>' +
      '</div>';
    }).join('');

    const memo = (day.memos[v.id] || '');
    return '<section class="vcard" data-vid="' + v.id + '" style="--vc:' + esc(v.color) + ';--vc-fg:' + fg + '">' +
      '<div class="vhead">' +
        '<span class="vname">' + esc(v.name) + '</span>' +
        (v.plate ? '<span class="vplate">' + esc(v.plate) + '</span>' : '') +
        '<span class="vcount">' + riders.length + '명</span>' +
      '</div>' +
      '<div class="vriders">' +
        (riders.length ? rows : '<p class="vempty">배정된 어르신이 없습니다</p>') +
      '</div>' +
      '<div class="vmemo">' +
        '<label for="memo-' + v.id + '">전달사항</label>' +
        '<textarea id="memo-' + v.id + '" data-memo="' + v.id + '" rows="2" ' +
          'placeholder="예: 김영희 어르신 휠체어 지참, 8:40 출발">' + esc(memo) + '</textarea>' +
        '<span class="memo-saved" data-saved="' + v.id + '"></span>' +
      '</div>' +
      '<button class="btn ghost add" data-act="add" data-addvid="' + v.id + '">+ 어르신 추가</button>' +
    '</section>';
  }

  /* =========================================================
     6. 배차판 동작
     ========================================================= */
  function onBoardClick(e) {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const act = actEl.dataset.act;

    if (act === 'go-vehicles') { switchTab('vehicles'); return; }
    if (act === 'sample') { startSample(); return; }
    if (act === 'toggle-un') {
      ui.unOpen = !ui.unOpen;
      saveUI();
      renderBoard();
      return;
    }
    if (act === 'assign') {
      const sid = actEl.dataset.sid;
      pickVehicle('차량 선택', function (vid) {
        const s = seniorById(sid);
        if (!s) return;
        curDay().riders.push({ sid: sid, vid: vid, time: null });
        saveDay();
        renderBoard();
        toast(s.name + ' 어르신을 ' + (vehicleById(vid) || {}).name + '에 배정했습니다');
      });
      return;
    }
    if (act === 'add') {
      openAddRider(actEl.dataset.addvid);
      return;
    }

    const row = actEl.closest('[data-sid]');
    if (!row) return;
    const sid = row.dataset.sid;
    if (act === 'up') return moveRider(sid, -1);
    if (act === 'down') return moveRider(sid, 1);
    if (act === 'move') {
      const s = seniorById(sid);
      pickVehicle((s ? s.name + ' 어르신 — ' : '') + '이동할 차량', function (vid) {
        const day = curDay();
        const idx = day.riders.findIndex(function (x) { return x.sid === sid; });
        if (idx < 0) return;
        const r = day.riders[idx];
        if (r.vid === vid) return;
        day.riders.splice(idx, 1);
        r.vid = vid;
        let last = -1;
        day.riders.forEach(function (x, i) { if (x.vid === vid) last = i; });
        if (last < 0) day.riders.push(r);
        else day.riders.splice(last + 1, 0, r);
        saveDay();
        renderBoard();
        toast((vehicleById(vid) || {}).name + '으로 옮겼습니다');
      });
      return;
    }
    if (act === 'time') return openTimeSheet(sid);
    if (act === 'remove') return removeRider(sid);
  }

  function moveRider(sid, dir) {
    const day = curDay();
    const i = day.riders.findIndex(function (r) { return r.sid === sid; });
    if (i < 0) return;
    const vid = day.riders[i].vid;
    let j = i + dir;
    while (j >= 0 && j < day.riders.length && day.riders[j].vid !== vid) j += dir;
    if (j < 0 || j >= day.riders.length) {
      toast(dir < 0 ? '맨 위입니다.' : '맨 아래입니다.', { duration: 1500 });
      return;
    }
    const tmp = day.riders[i];
    day.riders[i] = day.riders[j];
    day.riders[j] = tmp;
    saveDay();
    renderBoard();
  }

  function removeRider(sid) {
    const day = curDay();
    const i = day.riders.findIndex(function (r) { return r.sid === sid; });
    if (i < 0) return;
    const s = seniorById(sid);
    const removed = day.riders.splice(i, 1)[0];
    saveDay();
    renderBoard();
    toast((s ? s.name : '어르신') + '을 오늘 배차에서 뺐습니다', {
      action: {
        label: '되돌리기',
        run: function () {
          day.riders.splice(Math.min(i, day.riders.length), 0, removed);
          saveDay();
          renderBoard();
        }
      }
    });
  }

  function padTime(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '').trim());
    if (!m) return '';
    return pad2(Math.min(23, parseInt(m[1], 10))) + ':' + m[2];
  }
  function showTime(t) { return String(t || '').replace(/^0(\d:)/, '$1'); }

  function openTimeSheet(sid) {
    const s = seniorById(sid);
    const r = curDay().riders.filter(function (x) { return x.sid === sid; })[0];
    if (!r) return;
    const presets = ['8:00', '8:30', '8:45', '9:00', '9:30', '9:45', '10:00'];
    const body =
      '<div class="field"><label>탑승 시각</label>' +
      '<input type="time" id="fTime" value="' + esc(padTime(r.time)) + '"></div>' +
      '<div class="preset-row">' + presets.map(function (t) {
        return '<button type="button" class="preset" data-t="' + padTime(t) + '">' + t + '</button>';
      }).join('') + '</div>' +
      '<p class="hint" style="margin-top:10px">시각을 비우면 표시되지 않습니다.</p>';

    const m = openSheet({
      title: (s ? s.name : '어르신') + ' 탑승 시각',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '시간 지우기', onClick: function () { r.time = null; saveDay(); renderBoard(); toast('시각을 지웠습니다', { duration: 1400 }); } },
        { label: '저장', kind: 'primary', onClick: function (modal) {
          const val = modal.querySelector('#fTime').value;
          if (!val) { toast('시간을 선택해 주세요.'); return true; }
          r.time = showTime(val);
          saveDay();
          renderBoard();
          toast((s ? s.name : '') + ' ' + r.time + ' 저장');
        } }
      ]
    });
    $$('.preset', m).forEach(function (b) {
      b.addEventListener('click', function () {
        m.querySelector('#fTime').value = b.dataset.t;
      });
    });
  }

  function pickVehicle(title, onPick) {
    const day = curDay();
    const body = db.vehicles.length ? '<div class="pick-list">' + db.vehicles.map(function (v) {
      const n = day.riders.filter(function (r) { return r.vid === v.id; }).length;
      return '<button class="pick" data-vid="' + v.id + '">' +
        '<span class="dot" style="background:' + esc(v.color) + '"></span>' +
        '<span class="pick-main"><span class="pick-name">' + esc(v.name) + '</span>' +
        '<span class="pick-sub">' + esc(v.plate || '') + (v.plate ? ' · ' : '') + n + '명</span></span>' +
        '<span class="chev">›</span></button>';
    }).join('') + '</div>' : '<p class="hint">등록된 차량이 없습니다. 차량 관리에서 먼저 등록해 주세요.</p>';

    const m = openSheet({ title: title, body: body, buttons: [{ label: '취소' }] });
    $$('.pick', m).forEach(function (b) {
      b.addEventListener('click', function () {
        closeSheet(m);
        onPick(b.dataset.vid);
      });
    });
  }

  function openAddRider(vid) {
    const veh = vehicleById(vid);
    const list = unassignedSeniors();
    const body =
      '<p class="hint" style="margin-bottom:10px">' + esc(veh ? veh.name : '') + '에 태울 어르신을 고르세요.</p>' +
      (list.length ? '<div class="pick-list" id="addPickList">' + list.map(function (s) {
        const dv = vehicleById(s.vehicleId);
        return '<button class="pick" data-addsid="' + s.id + '">' +
          '<span class="pick-main"><span class="pick-name">' + esc(s.name) + '</span>' +
          '<span class="pick-sub">' + (s.tag ? esc(s.tag) : '') + (s.tag && dv ? ' · ' : '') + (dv ? '기본 ' + esc(dv.name) : (s.tag ? '' : '미배정')) + '</span></span>' +
          '<span class="chev">+</span></button>';
      }).join('') + '</div>' : '<p class="hint">모든 어르신이 이미 배차되었습니다.</p>') +
      '<div class="field" style="margin-top:16px"><label>없는 분은 이름으로 바로 추가</label>' +
      '<input type="text" id="quickName" placeholder="예: 홍길동" autocomplete="off"></div>';

    const m = openSheet({
      title: '어르신 추가',
      body: body,
      buttons: [
        { label: '닫기' },
        { label: '이름으로 추가', kind: 'primary', onClick: function (modal) {
          const name = modal.querySelector('#quickName').value.trim();
          if (!name) { toast('이름을 입력해 주세요.'); return true; }
          const s = { id: uid('sen'), name: name, tag: '', vehicleId: vid, order: db.seniors.length + 1, active: true };
          db.seniors.push(s);
          curDay().riders.push({ sid: s.id, vid: vid, time: null });
          saveDB();
          renderBoard();
          toast(name + ' 어르신을 추가했습니다');
        } }
      ]
    });
    $$('[data-addsid]', m).forEach(function (b) {
      b.addEventListener('click', function () {
        const sid = b.dataset.addsid;
        curDay().riders.push({ sid: sid, vid: vid, time: null });
        saveDay();
        closeSheet(m);
        renderBoard();
        const s = seniorById(sid);
        toast((s ? s.name : '') + ' 어르신을 태웠습니다', { duration: 1600 });
      });
    });
  }

  /* =========================================================
     7. 빠른 불러오기
     ========================================================= */
  function doLoadDefault() {
    const apply = function () {
      const day = curDay();
      const next = [];
      db.vehicles.forEach(function (v) {
        db.seniors.filter(function (s) { return s.active && s.vehicleId === v.id; })
          .sort(function (a, b) { return (a.order || 999) - (b.order || 999); })
          .forEach(function (s) { next.push({ sid: s.id, vid: v.id, time: null }); });
      });
      if (!next.length) {
        toast('기본 차량이 지정된 어르신이 없어요. 어르신 관리에서 기본 차량을 정해 주세요.', { duration: 3600 });
        return;
      }
      day.riders = next;
      saveDay();
      renderBoard();
      toast(next.length + '명을 기본 배정으로 불러왔습니다');
    };
    const cur = curDay();
    if (cur.riders.length) {
      confirmSheet('기본 배정 불러오기',
        '지금 배차된 ' + cur.riders.length + '명이 기본 차량·순서로 바뀝니다.<br>계속할까요?',
        '불러오기', apply);
    } else apply();
  }

  function doLoadYesterday() {
    const found = findPrevRecord();
    if (!found) {
      toast('이전 날짜의 배차 기록이 없습니다.', { duration: 2600 });
      return;
    }
    const cnt = found.rec.riders.length;
    const body = '<p class="hint" style="font-size:16px">' +
      '<b>' + esc(dateLabel(found.date)) + '</b> ' + (ui.shift === 'am' ? '오전' : '오후') +
      ' 배정 ' + cnt + '명을 불러옵니다.<br>그날 차량 전달사항도 함께 가져올까요?</p>';

    openSheet({
      title: '어제 배정 불러오기',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '메모는 비우기', onClick: function () { applyYesterday(found, false); } },
        { label: '메모도 가져오기', kind: 'primary', onClick: function () { applyYesterday(found, true); } }
      ]
    });
  }

  function applyYesterday(found, withMemos) {
    const day = curDay();
    const validV = {};
    db.vehicles.forEach(function (v) { validV[v.id] = true; });
    const riders = found.rec.riders.filter(function (r) {
      return seniorById(r.sid) && validV[r.vid];
    }).map(function (r) {
      return { sid: r.sid, vid: r.vid, time: r.time || null };
    });
    if (!riders.length) {
      toast('불러올 수 있는 배정이 없습니다. (어르신·차량 정보가 바뀌었을 수 있어요)');
      return;
    }
    day.riders = riders;
    if (withMemos) {
      day.memos = {};
      Object.keys(found.rec.memos || {}).forEach(function (vid) {
        if (validV[vid]) day.memos[vid] = found.rec.memos[vid];
      });
    }
    saveDay();
    renderBoard();
    toast(riders.length + '명을 ' + dateLabel(found.date) + ' 배정에서 불러왔습니다', { duration: 2800 });
  }

  function doLoadFromAm() {
    const am = peekDay(ui.date, 'am');
    if (!am || !am.riders.length) {
      toast('오늘 오전 배정이 없습니다.', { duration: 2200 });
      return;
    }
    openSheet({
      title: '오전 명단 가져오기',
      body: '<p class="hint" style="font-size:16px">오늘 오전 ' + am.riders.length + '명의 차량과 순서를 그대로 가져옵니다.<br>하차 순서를 뒤집을까요?</p>',
      buttons: [
        { label: '취소' },
        { label: '역순으로', onClick: function () { copyAm(am, true); } },
        { label: '같은 순서로', kind: 'primary', onClick: function () { copyAm(am, false); } }
      ]
    });
  }

  function copyAm(am, reverse) {
    const day = curDay();
    const validV = {};
    db.vehicles.forEach(function (v) { validV[v.id] = true; });
    let riders = am.riders.filter(function (r) {
      return seniorById(r.sid) && validV[r.vid];
    }).map(function (r) { return { sid: r.sid, vid: r.vid, time: null }; });
    if (reverse) {
      const out = [];
      db.vehicles.forEach(function (v) {
        const part = riders.filter(function (r) { return r.vid === v.id; }).reverse();
        part.forEach(function (r) { out.push(r); });
      });
      riders = out;
    }
    day.riders = riders;
    saveDay();
    renderBoard();
    toast(riders.length + '명을 ' + (reverse ? '역순' : '같은 순서') + '으로 가져왔습니다');
  }

  function clearToday() {
    const day = curDay();
    if (!day.riders.length) { toast('비울 배차가 없습니다.', { duration: 1500 }); return; }
    confirmSheet('오늘 배차 비우기',
      dateLabel(ui.date) + ' ' + (ui.shift === 'am' ? '오전' : '오후') + ' 배차 ' + day.riders.length + '명을 모두 지웁니다.<br>전달사항 메모도 함께 지워집니다.',
      '비우기', function () {
        day.riders = [];
        day.memos = {};
        saveDay();
        renderBoard();
        toast('배차를 비웠습니다');
      }, { danger: true });
  }

  /* =========================================================
     8. 샘플 데이터
     ========================================================= */
  function sampleData() {
    const vehicles = [
      { id: 'smp_v1', name: '1호차', plate: '02너 1813', color: '#E0218A', driver: '김기사' },
      { id: 'smp_v2', name: '2호차', plate: '24우 6389', color: '#F0B800', driver: '박기사' },
      { id: 'smp_v3', name: '3호차', plate: '53나 8431', color: '#1565C0', driver: '이기사' }
    ];
    const people = [
      ['홍길동', 'smp_v1', '', 1, null],
      ['김영희', 'smp_v1', '휠체어', 2, '8:45'],
      ['이철수', 'smp_v1', '', 3, null],
      ['박순이', 'smp_v1', '휠체어', 4, null],
      ['최민수', 'smp_v2', '', 1, null],
      ['정옥순', 'smp_v2', '휠체어', 2, null],
      ['한상철', 'smp_v2', '', 3, '8:45'],
      ['강미숙', 'smp_v2', '', 4, null],
      ['윤봉길', 'smp_v3', '', 1, null],
      ['조은자', 'smp_v3', '보행보조기', 2, null],
      ['임동수', 'smp_v3', '휠체어', 3, '9:45'],
      ['서말순', 'smp_v3', '', 4, null]
    ];
    const seniors = people.map(function (p, i) {
      return { id: 'smp_s' + (i + 1), name: p[0], vehicleId: p[1], tag: p[2], order: p[3], active: true };
    });
    const riders = people.map(function (p, i) {
      return { sid: 'smp_s' + (i + 1), vid: p[1], time: p[4] };
    });
    const memos = {
      smp_v1: '김영희 어르신 휠체어 지참, 8:40 출발',
      smp_v2: '24우 6389 · 정문 앞 대기',
      smp_v3: '마지막 코스 9:40 도착 예정'
    };
    return { vehicles: vehicles, seniors: seniors, riders: riders, memos: memos };
  }

  function startSample() {
    if (db.sample) {
      const s = sampleData();
      db.vehicles = clone(s.vehicles);
      db.seniors = clone(s.seniors);
      db.days = {};
      applySampleDay();
      toast('샘플 데이터를 처음 상태로 되돌렸습니다');
      return;
    }
    const run = function () {
      db.sampleBackup = { center: db.center, vehicles: db.vehicles, seniors: db.seniors, days: db.days };
      const s = sampleData();
      db.sample = true;
      db.center = '행복복지센터';
      db.vehicles = clone(s.vehicles);
      db.seniors = clone(s.seniors);
      db.days = {};
      applySampleDay();
      toast('샘플 데이터를 불러왔습니다. 지우면 원래 데이터로 돌아갑니다.', { duration: 3600 });
    };
    const hasData = db.vehicles.length || db.seniors.length;
    if (hasData) {
      confirmSheet('샘플 체험',
        '지금 등록된 차량 ' + db.vehicles.length + '대·어르신 ' + db.seniors.length + '명 대신 가상의 샘플로 화면을 채웁니다.<br>샘플을 지우면 원래 데이터가 그대로 돌아옵니다.',
        '샘플 시작', run);
    } else run();
  }

  function applySampleDay() {
    const s = sampleData();
    const day = curDay();
    day.riders = clone(s.riders);
    day.memos = clone(s.memos);
    saveDay();
    render();
  }

  function clearSample() {
    if (!db.sample) { toast('샘플 데이터가 아닙니다.', { duration: 1600 }); return; }
    if (db.sampleBackup) {
      db.center = db.sampleBackup.center || '행복복지센터';
      db.vehicles = db.sampleBackup.vehicles || [];
      db.seniors = db.sampleBackup.seniors || [];
      db.days = db.sampleBackup.days || {};
    } else {
      db.vehicles = db.vehicles.filter(function (v) { return v.id.indexOf('smp_') !== 0; });
      db.seniors = db.seniors.filter(function (s) { return s.id.indexOf('smp_') !== 0; });
      Object.keys(db.days).forEach(function (k) {
        const d = db.days[k];
        if (!d || !Array.isArray(d.riders)) return;
        d.riders = d.riders.filter(function (r) {
          return r.sid.indexOf('smp_') !== 0 && r.vid.indexOf('smp_') !== 0;
        });
      });
    }
    db.sample = false;
    db.sampleBackup = null;
    saveDB();
    render();
    toast('샘플을 지우고 원래 데이터로 돌아왔습니다');
  }

  /* =========================================================
     9. 어르신 관리
     ========================================================= */
  function renderSeniors() {
    $('#seniorCount').textContent = db.seniors.length + '명';
    const list = $('#seniorList');
    if (!db.seniors.length) {
      list.innerHTML = '<li class="mg-empty">등록된 어르신이 없습니다.<br>‘일괄 등록’으로 명단을 한 번에 넣을 수 있어요.</li>';
      return;
    }
    const sorted = db.seniors.slice().sort(function (a, b) {
      const av = vehicleById(a.vehicleId), bv = vehicleById(b.vehicleId);
      const ai = av ? db.vehicles.indexOf(av) : 99, bi = bv ? db.vehicles.indexOf(bv) : 99;
      if (ai !== bi) return ai - bi;
      return (a.order || 999) - (b.order || 999) || a.name.localeCompare(b.name, 'ko');
    });
    list.innerHTML = sorted.map(function (s) {
      const dv = vehicleById(s.vehicleId);
      return '<li class="mg-row" data-sid="' + s.id + '">' +
        '<div class="mg-main">' +
          '<div class="mg-name">' + esc(s.name) +
            (s.tag ? '<span class="tag">' + esc(s.tag) + '</span>' : '') +
            (s.active ? '' : '<span class="off-badge">미활동</span>') +
          '</div>' +
          '<div class="mg-sub">' + (dv ? '<span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + esc(dv.color) + ';margin-right:5px"></span>기본 ' + esc(dv.name) : '기본 차량 없음') + '</div>' +
        '</div>' +
        '<div class="mg-actions">' +
          '<button class="btn sm" data-sact="edit">수정</button>' +
          '<button class="btn sm danger" data-sact="del">삭제</button>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  function vehicleOptions(selected) {
    return '<option value="">지정 안 함</option>' + db.vehicles.map(function (v) {
      return '<option value="' + v.id + '"' + (v.id === selected ? ' selected' : '') + '>' + esc(v.name) + (v.plate ? ' (' + esc(v.plate) + ')' : '') + '</option>';
    }).join('');
  }

  function openSeniorForm(senior) {
    const s = senior || { name: '', tag: '', vehicleId: '', active: true };
    const body =
      '<div class="field"><label for="fName">이름</label><input type="text" id="fName" value="' + esc(s.name) + '" placeholder="예: 홍길동" autocomplete="off"></div>' +
      '<div class="field"><label for="fTag">태그</label><select id="fTag">' +
        TAGS.map(function (t) { return '<option value="' + t + '"' + (s.tag === t ? ' selected' : '') + '>' + (t || '없음') + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="field"><label for="fVeh">기본 차량</label><select id="fVeh">' + vehicleOptions(s.vehicleId) + '</select></div>' +
      '<label class="checkline"><input type="checkbox" id="fActive"' + (s.active ? ' checked' : '') + '> 활동 중 (배차 대상)</label>';

    openSheet({
      title: senior ? '어르신 수정' : '어르신 등록',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '저장', kind: 'primary', onClick: function (modal) {
          const name = modal.querySelector('#fName').value.trim();
          if (!name) { toast('이름을 입력해 주세요.'); return true; }
          const data = {
            name: name,
            tag: modal.querySelector('#fTag').value,
            vehicleId: modal.querySelector('#fVeh').value,
            active: modal.querySelector('#fActive').checked
          };
          if (senior) {
            Object.assign(senior, data);
          } else {
            db.seniors.push(Object.assign({ id: uid('sen'), order: db.seniors.length + 1 }, data));
          }
          saveDB();
          renderSeniors();
          renderBoard();
          toast(name + ' 저장 완료');
        } }
      ]
    });
  }

  function openBulkAdd() {
    const body =
      '<div class="field"><label for="bulkText">이름 목록 (한 줄에 한 명)</label>' +
      '<textarea id="bulkText" placeholder="홍길동&#10;김영희, 휠체어&#10;이철수&#10;박순이, 휠체어"></textarea></div>' +
      '<div class="field"><label for="bulkVeh">기본 차량</label><select id="bulkVeh">' + vehicleOptions('') + '</select></div>' +
      '<label class="checkline"><input type="checkbox" id="bulkTag"> 모두 ‘휠체어’로 표시</label>' +
      '<p class="hint">쉼표 뒤에 태그를 적을 수 있습니다. 이미 등록된 이름은 건너뜁니다.</p>';

    openSheet({
      title: '어르신 일괄 등록',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '등록', kind: 'primary', onClick: function (modal) {
          const text = modal.querySelector('#bulkText').value;
          const vid = modal.querySelector('#bulkVeh').value;
          const allTag = modal.querySelector('#bulkTag').checked ? '휠체어' : '';
          const existing = {};
          db.seniors.forEach(function (s) { existing[s.name] = true; });
          let added = 0, skipped = 0;
          text.split(/\r?\n/).forEach(function (line) {
            const parts = line.split(/[,\t]+/).map(function (x) { return x.trim(); }).filter(Boolean);
            if (!parts.length) return;
            const name = parts[0];
            if (!name) return;
            if (existing[name]) { skipped++; return; }
            let tag = parts[1] || allTag;
            if (TAGS.indexOf(tag) < 0) tag = allTag || '';
            existing[name] = true;
            db.seniors.push({
              id: uid('sen'), name: name, tag: tag, vehicleId: vid,
              order: db.seniors.length + 1, active: true
            });
            added++;
          });
          if (!added) { toast('새로 등록할 이름이 없습니다.' + (skipped ? ' (' + skipped + '명은 이미 등록됨)' : '')); return true; }
          saveDB();
          renderSeniors();
          renderBoard();
          toast(added + '명을 등록했습니다' + (skipped ? ' · ' + skipped + '명은 이미 있어 건너뜀' : ''), { duration: 3200 });
        } }
      ]
    });
  }

  function onSeniorListClick(e) {
    const btn = e.target.closest('[data-sact]');
    if (!btn) return;
    const row = btn.closest('[data-sid]');
    if (!row) return;
    const s = seniorById(row.dataset.sid);
    if (!s) return;
    if (btn.dataset.sact === 'edit') { openSeniorForm(s); return; }
    confirmSheet('어르신 삭제', '<b>' + esc(s.name) + '</b> 님을 명단에서 지웁니다.<br>저장된 배차 기록에서도 함께 빠집니다.', '삭제', function () {
      db.seniors = db.seniors.filter(function (x) { return x.id !== s.id; });
      Object.keys(db.days).forEach(function (k) {
        const d = db.days[k];
        if (d && Array.isArray(d.riders)) d.riders = d.riders.filter(function (r) { return r.sid !== s.id; });
      });
      saveDB();
      renderSeniors();
      renderBoard();
      toast(s.name + ' 삭제');
    }, { danger: true });
  }

  /* =========================================================
     10. 차량 관리
     ========================================================= */
  function renderVehicles() {
    $('#vehicleCount').textContent = db.vehicles.length + '대';
    const list = $('#vehicleList');
    if (!db.vehicles.length) {
      list.innerHTML = '<li class="mg-empty">등록된 차량이 없습니다.<br>센터 차량을 2대부터 10대 이상까지 등록할 수 있어요.</li>';
      return;
    }
    list.innerHTML = db.vehicles.map(function (v) {
      const count = db.seniors.filter(function (s) { return s.vehicleId === v.id; }).length;
      return '<li class="mg-row" data-vid="' + v.id + '">' +
        '<span class="swatch" style="background:' + esc(v.color) + '"></span>' +
        '<div class="mg-main">' +
          '<div class="mg-name">' + esc(v.name) + '</div>' +
          '<div class="mg-sub">' + esc(v.plate || '번호 없음') + ' · 기본 배정 ' + count + '명' + (v.driver ? ' · ' + esc(v.driver) : '') + '</div>' +
        '</div>' +
        '<div class="mg-actions">' +
          '<button class="btn sm" data-vact="edit">수정</button>' +
          '<button class="btn sm danger" data-vact="del">삭제</button>' +
        '</div>' +
      '</li>';
    }).join('');
  }

  function openVehicleForm(vehicle) {
    const v = vehicle || { name: '', plate: '', color: PALETTE[db.vehicles.length % PALETTE.length], driver: '' };
    let selected = v.color;
    const body =
      '<div class="field"><label for="fVName">차량 이름</label><input type="text" id="fVName" value="' + esc(v.name) + '" placeholder="예: 1호차" autocomplete="off"></div>' +
      '<div class="field"><label for="fVPlate">차량 번호</label><input type="text" id="fVPlate" value="' + esc(v.plate) + '" placeholder="예: 02너 1813" autocomplete="off"></div>' +
      '<div class="field"><label>차량 색</label>' +
        '<div class="color-grid" id="colorGrid">' + PALETTE.map(function (c) {
          return '<button type="button" class="color-cell' + (c === selected ? ' sel' : '') + '" data-color="' + c + '" style="background:' + c + '" aria-label="색 ' + c + '"></button>';
        }).join('') + '</div>' +
        '<div style="margin-top:8px"><input type="color" id="fVColor" value="' + esc(selected) + '"></div>' +
      '</div>' +
      '<div class="field"><label for="fVDriver">기사 이름 (선택)</label><input type="text" id="fVDriver" value="' + esc(v.driver || '') + '" placeholder="예: 김기사" autocomplete="off"></div>';

    const m = openSheet({
      title: vehicle ? '차량 수정' : '차량 등록',
      body: body,
      buttons: [
        { label: '취소' },
        { label: '저장', kind: 'primary', onClick: function (modal) {
          const name = modal.querySelector('#fVName').value.trim();
          if (!name) { toast('차량 이름을 입력해 주세요.'); return true; }
          const data = {
            name: name,
            plate: modal.querySelector('#fVPlate').value.trim(),
            color: modal.querySelector('#fVColor').value || selected,
            driver: modal.querySelector('#fVDriver').value.trim()
          };
          if (vehicle) Object.assign(vehicle, data);
          else db.vehicles.push(Object.assign({ id: uid('veh') }, data));
          saveDB();
          renderVehicles();
          renderBoard();
          toast(name + ' 저장 완료');
        } }
      ]
    });

    $$('.color-cell', m).forEach(function (b) {
      b.addEventListener('click', function () {
        selected = b.dataset.color;
        $$('.color-cell', m).forEach(function (x) { x.classList.toggle('sel', x === b); });
        m.querySelector('#fVColor').value = selected;
      });
    });
    m.querySelector('#fVColor').addEventListener('input', function (e) {
      selected = e.target.value;
      $$('.color-cell', m).forEach(function (x) { x.classList.toggle('sel', x.dataset.color === selected); });
    });
  }

  function onVehicleListClick(e) {
    const btn = e.target.closest('[data-vact]');
    if (!btn) return;
    const row = btn.closest('[data-vid]');
    const v = vehicleById(row.dataset.vid);
    if (!v) return;
    if (btn.dataset.vact === 'edit') { openVehicleForm(v); return; }
    const affected = db.seniors.filter(function (s) { return s.vehicleId === v.id; }).length;
    confirmSheet('차량 삭제', '<b>' + esc(v.name) + '</b> 차량을 삭제합니다.' +
      (affected ? '<br>기본 차량으로 지정된 ' + affected + '명은 ‘기본 차량 없음’이 됩니다.' : '') +
      '<br>저장된 배차 기록에서도 이 차량의 배정이 빠집니다.', '삭제', function () {
      db.vehicles = db.vehicles.filter(function (x) { return x.id !== v.id; });
      db.seniors.forEach(function (s) { if (s.vehicleId === v.id) s.vehicleId = ''; });
      Object.keys(db.days).forEach(function (k) {
        const d = db.days[k];
        if (d && Array.isArray(d.riders)) d.riders = d.riders.filter(function (r) { return r.vid !== v.id; });
        if (d && d.memos) delete d.memos[v.id];
      });
      saveDB();
      renderVehicles();
      renderBoard();
      toast(v.name + ' 삭제');
    }, { danger: true });
  }

  /* =========================================================
     11. 설정 · 백업
     ========================================================= */
  function renderSettings() {
    const input = $('#centerNameInput');
    if (document.activeElement !== input) input.value = db.center || '';
  }

  function exportJSON() {
    const out = clone(db);
    delete out.sampleBackup;
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'careshuttle-backup-' + todayStr() + '.json';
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
      try { data = JSON.parse(String(reader.result)); } catch (err) { toast('JSON 파일을 읽지 못했습니다.'); return; }
      if (!data || !Array.isArray(data.vehicles) || !Array.isArray(data.seniors)) {
        toast('CareShuttle 백업 파일이 아닙니다.');
        return;
      }
      confirmSheet('백업 불러오기',
        '차량 ' + data.vehicles.length + '대 · 어르신 ' + data.seniors.length + '명 · 기록 ' + Object.keys(data.days || {}).length + '일치로 바꿉니다.<br>지금 데이터는 사라집니다.',
        '불러오기', function () {
          db = Object.assign(clone(EMPTY_DB), {
            center: data.center || '행복복지센터',
            vehicles: data.vehicles,
            seniors: data.seniors,
            days: data.days || {}
          });
          ui.date = todayStr();
          saveDB();
          saveUI();
          render();
          toast('백업을 불러왔습니다');
        }, { danger: true });
    };
    reader.onerror = function () { toast('파일을 읽지 못했습니다.'); };
    reader.readAsText(file);
  }

  /* =========================================================
     12. 모달 · 토스트
     ========================================================= */
  function openSheet(opts) {
    closeSheet();
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || '') + '">' +
        '<div class="modal-head"><h2>' + esc(opts.title || '') + '</h2>' +
          '<button class="modal-close" aria-label="닫기">✕</button></div>' +
        '<div class="modal-body">' + (opts.body || '') + '</div>' +
        '<div class="modal-foot' + (opts.row ? ' row' : '') + '"></div>' +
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
        if (b.onClick) {
          try { keep = b.onClick(back) === true; } catch (err) { console.error(err); }
        }
        if (!keep) closeSheet(back);
      });
      foot.appendChild(el);
    });
    if (!buttons.length) foot.style.display = 'none';

    back.querySelector('.modal-close').addEventListener('click', function () { closeSheet(back); });
    back.addEventListener('click', function (e) { if (e.target === back) closeSheet(back); });

    $('#modalRoot').appendChild(back);
    document.body.style.overflow = 'hidden';
    if (opts.onMount) opts.onMount(back);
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
      body: '<p class="hint" style="font-size:16.5px;color:#334155">' + html + '</p>',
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
      b.textContent = opts.action.label;
      b.addEventListener('click', function () {
        try { opts.action.run(); } finally { el.remove(); }
      });
      el.appendChild(b);
    }
    while (root.children.length >= 2) root.removeChild(root.firstChild);
    root.appendChild(el);
    const life = opts.duration || 2600;
    setTimeout(function () {
      el.style.transition = 'opacity .25s';
      el.style.opacity = '0';
      setTimeout(function () { el.remove(); }, 280);
    }, life);
  }

  /* =========================================================
     13. 이미지 생성 (canvas)
     ========================================================= */
  const IMG_W = 540;
  const IMG_S = 2;
  const IMG_PAD = 26;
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

  function imageBlocks(mode, vid) {
    const day = curDay();
    const all = db.vehicles.map(function (v) {
      const riders = day.riders.filter(function (r) { return r.vid === v.id; })
        .map(function (r) {
          const s = seniorById(r.sid);
          return s ? { name: s.name, tag: s.tag, time: r.time } : null;
        }).filter(Boolean);
      return { v: v, riders: riders, memo: (day.memos[v.id] || '').trim() };
    });
    if (mode === 'single') return all.filter(function (b) { return b.v.id === vid; });
    return all;
  }

  function drawDispatch(mode, vid) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const day = curDay();
    const blocks = imageBlocks(mode, vid);

    // ---- 측정 ----
    const cardW = IMG_W - IMG_PAD * 2;
    const memoMaxW = cardW - 46;
    const measured = blocks.map(function (b) {
      ctx.font = fnt(700, 17);
      const lines = b.memo ? wrapLines(ctx, b.memo, memoMaxW) : [];
      const memoH = b.memo ? 30 + lines.length * 24 + 10 : 0;
      const ridersH = Math.max(1, b.riders.length) * 40 + 8;
      const h = 46 + ridersH + memoH + 10;
      return { b: b, lines: lines, memoH: memoH, h: h };
    });

    const single = mode === 'single';
    const un = single ? [] : unassignedSeniors().map(function (s) { return s.name; });
    ctx.font = fnt(700, 16);
    const unLines = un.length ? wrapLines(ctx, un.join(', '), cardW - 40) : [];
    const unH = un.length ? 34 + unLines.length * 23 + 12 : 0;

    // 센터 이름이 길면 글자를 줄이고, 그래도 길면 두 줄로 나눈다
    const centerName = db.center || '우리 복지센터';
    const maxTitleW = IMG_W - IMG_PAD * 2;
    let titleSize = 28;
    ctx.font = fnt(900, titleSize);
    while (titleSize > 19 && ctx.measureText(centerName).width > maxTitleW) {
      titleSize -= 1;
      ctx.font = fnt(900, titleSize);
    }
    let titleLines = wrapLines(ctx, centerName, maxTitleW);
    if (titleLines.length > 2) titleLines = [titleLines[0], titleLines[1] + '…'];
    const titleLineH = titleSize + 8;

    const headH = 14 + titleLines.length * titleLineH + 2 + 26 + 22;
    const gap = 12;
    const footH = 34;
    let total = IMG_PAD + headH + 6;
    measured.forEach(function (m) { total += m.h + gap; });
    total += unH ? unH + 10 : 0;
    total += footH;

    canvas.width = IMG_W * IMG_S;
    canvas.height = Math.round(total) * IMG_S;
    ctx.scale(IMG_S, IMG_S);
    ctx.textBaseline = 'middle';

    // ---- 배경 ----
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, IMG_W, total);
    ctx.fillStyle = '#123B6D';
    ctx.fillRect(0, 0, IMG_W, 8);

    // ---- 머리말 ----
    let y = 8 + 14;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = fnt(900, titleSize);
    titleLines.forEach(function (line) {
      ctx.fillText(line, IMG_PAD, y + titleSize * 0.72);
      y += titleLineH;
    });

    y += 2;
    ctx.fillStyle = '#334155';
    ctx.font = fnt(700, 17);
    ctx.fillText(longDateLabel(ui.date), IMG_PAD, y + 11);

    const shiftTxt = ui.shift === 'am' ? '오전 · 탑승' : '오후 · 하차';
    ctx.fillStyle = '#0B4EA2';
    ctx.font = fnt(900, 17);
    ctx.textAlign = 'right';
    ctx.fillText(shiftTxt, IMG_W - IMG_PAD, y + 11);
    ctx.textAlign = 'left';

    y += 26;
    ctx.fillStyle = '#475569';
    ctx.font = fnt(700, 15);
    const totalRiders = day.riders.length;
    let summary;
    if (single && blocks.length) {
      const vb = blocks[0];
      summary = vb.v.name + (vb.v.plate ? ' ' + vb.v.plate : '') + ' · ' + vb.riders.length + '명';
    } else {
      summary = db.vehicles.length + '대 · 탑승 ' + totalRiders + '명' + (un.length ? ' · 미탑승 ' + un.length + '명' : '');
    }
    ctx.fillText(summary, IMG_PAD, y + 10);

    y = 8 + headH + 6;

    // ---- 차량 블록 ----
    measured.forEach(function (m) {
      const b = m.b;
      const x = IMG_PAD;
      const h = m.h;

      roundRect(ctx, x, y, cardW, h, 14);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      // 헤더
      ctx.save();
      roundRect(ctx, x, y, cardW, h, 14);
      ctx.clip();
      ctx.fillStyle = b.v.color;
      ctx.fillRect(x, y, cardW, 46);
      ctx.restore();

      const fg = contrastText(b.v.color);
      ctx.fillStyle = fg;
      ctx.font = fnt(900, 23);
      ctx.textAlign = 'left';
      const nameTxt = b.v.name;
      ctx.fillText(nameTxt, x + 14, y + 24);
      const nameW = ctx.measureText(nameTxt).width;
      if (b.v.plate) {
        ctx.font = fnt(800, 15);
        ctx.globalAlpha = 0.95;
        ctx.fillText(b.v.plate, x + 14 + nameW + 10, y + 24);
        ctx.globalAlpha = 1;
      }

      // 인원
      const cntTxt = b.riders.length + '명';
      ctx.font = fnt(900, 15);
      const cntW = ctx.measureText(cntTxt).width + 20;
      roundRect(ctx, x + cardW - 12 - cntW, y + 8, cntW, 30, 9);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fill();
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.fillText(cntTxt, x + cardW - 12 - cntW / 2, y + 23.5);
      ctx.textAlign = 'left';

      // 탑승자
      let ry = y + 46;
      if (!b.riders.length) {
        ctx.fillStyle = '#64748B';
        ctx.font = fnt(700, 17);
        ctx.fillText('배정된 어르신이 없습니다', x + 18, ry + 24);
      }
      b.riders.forEach(function (r, i) {
        const cy = ry + 20 + i * 0;
        const lineY = ry + i * 40 + 20;
        // 번호
        ctx.beginPath();
        ctx.arc(x + 30, lineY, 14, 0, Math.PI * 2);
        ctx.fillStyle = '#E7EEF9';
        ctx.fill();
        ctx.fillStyle = '#123B6D';
        ctx.font = fnt(900, 16);
        ctx.textAlign = 'center';
        ctx.fillText(String(i + 1), x + 30, lineY + 1);
        ctx.textAlign = 'left';

        // 이름
        ctx.fillStyle = '#0F172A';
        ctx.font = fnt(900, 21);
        ctx.fillText(r.name, x + 52, lineY + 1);
        let nx = x + 52 + ctx.measureText(r.name).width + 8;

        // 태그
        if (r.tag) {
          ctx.font = fnt(800, 13);
          const tw = ctx.measureText(r.tag).width + 14;
          roundRect(ctx, nx, lineY - 12, tw, 24, 6);
          ctx.fillStyle = '#FFEDD5';
          ctx.fill();
          ctx.fillStyle = '#7C2D12';
          ctx.textAlign = 'center';
          ctx.fillText(r.tag, nx + tw / 2, lineY + 1);
          ctx.textAlign = 'left';
          nx += tw + 6;
        }

        // 시각
        if (r.time) {
          ctx.font = fnt(900, 16);
          const tw = ctx.measureText(r.time).width + 18;
          const tx = x + cardW - 14 - tw;
          roundRect(ctx, tx, lineY - 14, tw, 28, 7);
          ctx.fillStyle = '#E7F0FF';
          ctx.fill();
          ctx.strokeStyle = '#9CC2F5';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = '#0B4EA2';
          ctx.textAlign = 'center';
          ctx.fillText(r.time, tx + tw / 2, lineY + 1);
          ctx.textAlign = 'left';
        }

        // 구분선
        if (i < b.riders.length - 1) {
          ctx.strokeStyle = '#EEF2F7';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x + 14, lineY + 20);
          ctx.lineTo(x + cardW - 14, lineY + 20);
          ctx.stroke();
        }
      });

      // 전달사항
      if (b.memo) {
        const boxY = ry + Math.max(1, b.riders.length) * 40 + 6;
        const boxH = m.memoH - 6;
        roundRect(ctx, x + 12, boxY, cardW - 24, boxH, 9);
        ctx.fillStyle = '#FFF8E1';
        ctx.fill();
        ctx.save();
        roundRect(ctx, x + 12, boxY, cardW - 24, boxH, 9);
        ctx.clip();
        ctx.fillStyle = b.v.color;
        ctx.fillRect(x + 12, boxY, 5, boxH);
        ctx.restore();

        ctx.fillStyle = '#8A5A00';
        ctx.font = fnt(900, 13);
        ctx.fillText('전달사항', x + 26, boxY + 16);
        ctx.fillStyle = '#3F3208';
        ctx.font = fnt(700, 16);
        m.lines.forEach(function (ln, i) {
          ctx.fillText(ln, x + 26, boxY + 38 + i * 23);
        });
      }

      y += h + gap;
    });

    // ---- 미탑승 ----
    if (un.length) {
      const boxY = y;
      roundRect(ctx, IMG_PAD, boxY, cardW, unH, 12);
      ctx.fillStyle = '#F1F5F9';
      ctx.fill();
      ctx.fillStyle = '#475569';
      ctx.font = fnt(900, 15);
      ctx.fillText('오늘 미탑승 · ' + un.length + '명', IMG_PAD + 16, boxY + 20);
      ctx.font = fnt(700, 16);
      ctx.fillStyle = '#334155';
      unLines.forEach(function (ln, i) {
        ctx.fillText(ln, IMG_PAD + 16, boxY + 44 + i * 23);
      });
      y += unH + 10;
    }

    // ---- 꼬리말 ----
    ctx.fillStyle = '#94A3B8';
    ctx.font = fnt(700, 13);
    ctx.textAlign = 'center';
    ctx.fillText('CareShuttle · 복지센터 차량 배차', IMG_W / 2, y + 16);
    ctx.textAlign = 'left';

    return { url: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height };
  }

  function shareText() {
    const day = curDay();
    const lines = [];
    lines.push('[' + (db.center || '우리 복지센터') + '] ' + dateLabel(ui.date) + ' ' + (ui.shift === 'am' ? '오전 · 탑승' : '오후 · 하차'));
    db.vehicles.forEach(function (v) {
      const rs = day.riders.filter(function (r) { return r.vid === v.id; });
      if (!rs.length) return;
      lines.push('');
      lines.push((v.name + (v.plate ? ' ' + v.plate : '')) + ' · ' + rs.length + '명');
      rs.forEach(function (r, i) {
        const s = seniorById(r.sid);
        if (!s) return;
        lines.push(' ' + (i + 1) + '. ' + s.name + (s.tag ? ' (' + s.tag + ')' : '') + (r.time ? ' ' + r.time : ''));
      });
      const memo = (day.memos[v.id] || '').trim();
      if (memo) lines.push(' ▶ 전달사항: ' + memo);
    });
    const un = unassignedSeniors().map(function (s) { return s.name; });
    if (un.length) {
      lines.push('');
      lines.push('오늘 미탑승: ' + un.join(', '));
    }
    return lines.join('\n');
  }

  function imageFileName() {
    const safe = String(db.center || '배차').replace(/[\\/:*?"<>|\s]/g, '');
    const d = ui.date.replace(/-/g, '');
    if (shareState.mode === 'single') {
      const v = vehicleById(shareState.vid);
      return safe + '_배차표_' + d + '_' + (ui.shift === 'am' ? '오전' : '오후') + '_' + (v ? v.name.replace(/\s/g, '') : '') + '.png';
    }
    return safe + '_배차표_' + d + '_' + (ui.shift === 'am' ? '오전' : '오후') + '.png';
  }

  /* =========================================================
     14. 공유 모달
     ========================================================= */
  const shareState = { mode: 'full', vid: null, url: '', name: '' };

  function openShare() {
    if (!db.vehicles.length) {
      toast('차량과 어르신을 먼저 등록해 주세요.', { duration: 2400 });
      return;
    }
    shareState.mode = 'full';
    const firstWith = imageBlocks('full').filter(function (b) { return b.riders.length; })[0];
    shareState.vid = firstWith ? firstWith.v.id : (db.vehicles[0] || {}).id;

    openSheet({
      title: '배차표 이미지',
      body:
        '<div class="seg" id="shareSeg">' +
          '<button type="button" data-smode="full" class="active">전체 통합표</button>' +
          '<button type="button" data-smode="single">차량별 개별</button>' +
        '</div>' +
        '<div class="share-chips" id="shareChips"></div>' +
        '<div class="share-preview"><img id="shareImg" alt="배차표 미리보기"></div>' +
        '<p class="hint" id="shareHint" style="margin-top:8px">전체 배차표 1장을 만들어 카카오톡·문자로 보냅니다.</p>',
      buttons: [
        { label: 'PNG 저장', kind: 'primary', onClick: function () { savePNG(); } },
        { label: '카톡 · 문자로 공유', onClick: function () { sharePNG(); } },
        { label: '텍스트 복사', onClick: function () { copyText(); } }
      ],
      onMount: function (modal) {
        $$('#shareSeg button', modal).forEach(function (b) {
          b.addEventListener('click', function () {
            shareState.mode = b.dataset.smode;
            $$('#shareSeg button', modal).forEach(function (x) { x.classList.toggle('active', x === b); });
            if (shareState.mode === 'single' && !shareState.vid) {
              shareState.vid = (db.vehicles[0] || {}).id;
            }
            updateSharePreview(modal);
          });
        });
        updateSharePreview(modal);
      }
    });
  }

  function updateSharePreview(modal) {
    const chips = modal.querySelector('#shareChips');
    const hint = modal.querySelector('#shareHint');
    if (shareState.mode === 'single') {
      chips.hidden = false;
      chips.innerHTML = db.vehicles.map(function (v) {
        return '<button type="button" class="preset' + (v.id === shareState.vid ? ' active' : '') + '" data-cvid="' + v.id + '"' +
          (v.id === shareState.vid ? ' style="background:' + esc(v.color) + ';color:' + contrastText(v.color) + ';border-color:' + esc(v.color) + '"' : '') +
          '>' + esc(v.name) + '</button>';
      }).join('');
      $$('[data-cvid]', chips).forEach(function (b) {
        b.addEventListener('click', function () {
          shareState.vid = b.dataset.cvid;
          updateSharePreview(modal);
        });
      });
      const v = vehicleById(shareState.vid);
      hint.textContent = (v ? v.name : '') + ' 배차표 1장을 만들어 기사님께 따로 보낼 수 있습니다.';
    } else {
      chips.hidden = true;
      chips.innerHTML = '';
      hint.textContent = '전체 배차표 1장을 만들어 카카오톡·문자로 보냅니다.';
    }

    const res = drawDispatch(shareState.mode, shareState.vid);
    shareState.url = res.url;
    modal.querySelector('#shareImg').src = res.url;
    hint.textContent += ' (PNG ' + res.w + '×' + res.h + ')';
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
        return navigator.share({ files: [file], title: '배차표', text: shareText() })
          .catch(function (err) {
            if (err && err.name === 'AbortError') return;
            savePNG();
            toast('공유 창을 열지 못해 이미지를 저장했어요.', { duration: 3200 });
          });
      }
      savePNG();
      toast('이 브라우저는 사진 공유를 지원하지 않아 저장했어요. 카카오톡에 붙여넣어 주세요.', { duration: 4000 });
    }).catch(function () {
      savePNG();
    });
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
      try { document.execCommand('copy'); done(); }
      catch (err) { toast('복사하지 못했습니다.'); }
      ta.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else fallback();
  }

  /* =========================================================
     15. 초기화 · 이벤트
     ========================================================= */
  function switchTab(name) {
    ui.tab = name;
    saveUI();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bind() {
    // 탭
    $$('.tab').forEach(function (t) {
      t.addEventListener('click', function () { switchTab(t.dataset.tab); });
    });

    // 날짜
    $('#dateInput').addEventListener('change', function (e) {
      if (!e.target.value) return;
      ui.date = e.target.value;
      saveUI();
      renderBoard();
    });
    $('#btnPrevDay').addEventListener('click', function () {
      ui.date = addDays(ui.date, -1); saveUI(); renderBoard();
    });
    $('#btnNextDay').addEventListener('click', function () {
      ui.date = addDays(ui.date, 1); saveUI(); renderBoard();
    });

    // 오전/오후
    $$('.shift').forEach(function (b) {
      b.addEventListener('click', function () {
        if (ui.shift === b.dataset.shift) return;
        ui.shift = b.dataset.shift;
        saveUI();
        renderBoard();
      });
    });

    // 빠른 동작
    $('#btnYesterday').addEventListener('click', doLoadYesterday);
    $('#btnDefault').addEventListener('click', doLoadDefault);
    $('#btnFromAm').addEventListener('click', doLoadFromAm);
    $('#btnSample').addEventListener('click', startSample);
    $('#btnClearSample').addEventListener('click', clearSample);
    $('#btnResetToday').addEventListener('click', clearToday);
    $('#btnShare').addEventListener('click', openShare);

    // 배차판
    const board = $('#vehicleBoard');
    board.addEventListener('click', onBoardClick);
    board.addEventListener('input', function (e) {
      const ta = e.target.closest('textarea[data-memo]');
      if (!ta) return;
      const vid = ta.dataset.memo;
      const day = curDay();
      day.memos[vid] = ta.value;
      const flag = document.querySelector('[data-saved="' + vid + '"]');
      if (flag) flag.textContent = '입력 중…';
      clearTimeout(memoTimers[vid]);
      memoTimers[vid] = setTimeout(function () {
        saveDay();
        if (flag) flag.textContent = '저장됨 ✓';
        setTimeout(function () { if (flag && flag.textContent === '저장됨 ✓') flag.textContent = ''; }, 1400);
      }, 320);
    });
    board.addEventListener('blur', function (e) {
      const ta = e.target.closest ? e.target.closest('textarea[data-memo]') : null;
      if (!ta) return;
      saveDB();
    }, true);

    $('#unassignedSection').addEventListener('click', onBoardClick);

    // 관리 목록
    $('#seniorList').addEventListener('click', onSeniorListClick);
    $('#vehicleList').addEventListener('click', onVehicleListClick);
    $('#btnSeniorAdd').addEventListener('click', function () { openSeniorForm(null); });
    $('#btnSeniorBulk').addEventListener('click', openBulkAdd);
    $('#btnVehicleAdd').addEventListener('click', function () { openVehicleForm(null); });

    // 설정
    $('#btnCenterSave').addEventListener('click', function () {
      const v = $('#centerNameInput').value.trim();
      if (!v) { toast('센터 이름을 입력해 주세요.'); return; }
      db.center = v;
      saveDB();
      render();
      toast('센터 이름을 저장했습니다');
    });
    $('#centerNameInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); $('#btnCenterSave').click(); }
    });
    $('#btnExport').addEventListener('click', exportJSON);
    $('#btnImport').addEventListener('click', function () { $('#importFile').click(); });
    $('#importFile').addEventListener('change', function (e) {
      const f = e.target.files && e.target.files[0];
      if (f) importJSON(f);
      e.target.value = '';
    });
    $('#btnSample2').addEventListener('click', startSample);
    $('#btnClearSample2').addEventListener('click', clearSample);
    $('#btnResetAll').addEventListener('click', function () {
      confirmSheet('모든 데이터 지우기',
        '어르신·차량·배차 기록이 모두 지워집니다.<br>되돌릴 수 없으니 먼저 백업해 주세요.',
        '모두 지우기', function () {
          db = clone(EMPTY_DB);
          ui.date = todayStr();
          ui.shift = 'am';
          saveDB();
          saveUI();
          render();
          toast('모든 데이터를 지웠습니다');
        }, { danger: true });
    });

    // 키보드
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        const root = $('#modalRoot');
        if (root.children.length) closeSheet();
      }
    });

    // 페이지를 떠날 때 메모 저장
    window.addEventListener('pagehide', function () { clearTimeout(memoTimers); saveDB(); });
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
  }

  // 시작
  bind();
  render();
  registerSW();

  // 테스트·디버깅용
  window.__careShuttle = {
    getDB: function () { return db; },
    getUI: function () { return ui; },
    state: function () { return { date: ui.date, shift: ui.shift, tab: ui.tab, riders: curDay().riders.length }; }
  };

})();
