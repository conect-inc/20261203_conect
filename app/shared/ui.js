/* 렌더링만 담당한다. 상태를 직접 바꾸지 않고 store 를 호출한다. */
(function(root){
  const UI = {};

  /* 관리자 메뉴 — 한 곳에서만 정의한다.
     여덟 페이지가 각자 메뉴를 들고 있으면 새 화면을 붙일 때마다
     여덟 군데를 고쳐야 하고, 한 곳을 빠뜨리면 그 페이지만 메뉴가 다르다. */
  UI.ADMIN_MENU = [
    {g:'배차 관리', items:[
      {k:'collect',  href:'collect.html',  ic:'1', label:'신청 수집'},
      {k:'generate', href:'generate.html', ic:'2', label:'스케줄 생성'},
      {k:'adjust',   href:'adjust.html',   ic:'3', label:'전체 조율'},
      {k:'operate',  href:'operate.html',  ic:'4', label:'운영 현황'}
    ]},
    {g:'기준 정보', items:[
      {k:'settings', href:'settings.html', ic:'⚙', label:'근무 기준 설정'},
      {k:'master',   href:'master.html',   ic:'▣', label:'기사·차량·코스'}
    ]},
    {g:'기록과 출력', items:[
      {k:'history',  href:'history.html',  ic:'↺', label:'변경 이력'},
      {k:'export',   href:'export.html',   ic:'⎙', label:'인쇄·엑셀·백업'}
    ]}
  ];

  /**
   * 관리자 셸을 그린다. 페이지는 <body class="admin"> 하나만 두고
   * 그 안에 <div id="shell"></div> 와 실제 내용을 담은 <template id="content"> 를 둔다.
   * badges: {collect: 19} 처럼 메뉴에 붙일 숫자
   */
  UI.adminShell = function(current, store, badges){
    badges = badges || {};
    const menu = UI.ADMIN_MENU.map(sec =>
      '<div class="mgroup">' + sec.g + '</div>'
      + sec.items.map(i =>
          '<a class="mitem' + (i.k === current ? ' on' : '') + '" href="' + i.href + '"'
          + ' data-k="' + i.k + '">'          /* setBadge 가 찾아갈 표식 */
          + '<span class="ic">' + i.ic + '</span>' + i.label
          + (badges[i.k] ? '<span class="badge">' + badges[i.k] + '</span>' : '')
          + '</a>').join('')
    ).join('');

    const cfg = store.getConfig();
    return '<aside class="side" id="side">'
      + '<div class="side-logo"><div class="mark">배차</div>'
      + '<div><div class="nm">배차관리시스템</div><div class="sub">'
      + cfg.baseYear + '년 ' + cfg.baseMonth + '월 · ' + cfg.totalDays + '일</div></div></div>'
      + '<div class="side-user"><div class="av">관</div>'
      + '<div><div class="who">관리자</div><div class="role">배차 담당</div></div></div>'
      + '<div class="side-scroll">' + menu
      + '<div class="mgroup">기사 화면</div>'
      + '<a class="mitem" href="../driver/home.html"><span class="ic">▤</span>기사 앱 열기</a>'
      + '</div>'
      /* 시연은 여러 번 돈다. 처음으로 되돌리는 길이 늘 보여야 한다 */
      + '<div class="side-foot">'
      + '<button class="side-reset" id="side-reset">↺ 시연 처음부터</button>'
      + '브라우저를 닫으면 사라져요</div>'
      + '</aside>';
  };

  /** 연결 상태 — 다른 탭이 감지되면 초록으로 바뀐다 */
  UI.liveBadge = function(store){
    const el = document.createElement('span');
    const paint = () => {
      if (!store.bridged){
        el.className = 'live-dot off';
        el.innerHTML = '<i></i>이 탭에서만 저장돼요';
      } else if (store.hasPeer()){
        el.className = 'live-dot';
        el.innerHTML = '<i></i>다른 탭과 연결됐어요';
      } else {
        el.className = 'live-dot off';
        el.innerHTML = '<i></i>다른 탭을 열면 같이 바뀌어요';
      }
    };
    paint();
    /* 배지가 화면에서 떨어져 나가면 타이머도 멈춘다.
       셸을 다시 그릴 때마다 타이머가 하나씩 쌓이면 탭을 오래 켜 둘수록 느려진다 */
    const timer = setInterval(() => {
      if (!el.isConnected){ clearInterval(timer); return; }
      paint();
    }, 2000);
    return el;
  };

  /**
   * 사이드바 메뉴의 숫자 배지만 갈아끼운다.
   * 셸을 통째로 다시 그리지 않으므로 연결 표시가 겹치거나 타이머가 늘지 않는다.
   * n 이 0 이거나 없으면 배지를 뗀다.
   */
  UI.setBadge = function(key, n){
    const item = document.querySelector('#shell .mitem[data-k="' + key + '"]');
    if (!item) return;
    let b = item.querySelector('.badge');
    if (!n){ if (b) b.remove(); return; }
    if (!b){
      b = document.createElement('span');
      b.className = 'badge';
      item.appendChild(b);
    }
    b.textContent = n;
  };

  UI.toast = function(msg, kind){
    let el = document.getElementById('dms-toast');
    if (!el){
      el = document.createElement('div');
      el.id = 'dms-toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);'
        + 'background:var(--ink);color:var(--canvas);padding:13px 24px;border-radius:var(--r-pill);'
        + 'font-size:14px;font-weight:500;box-shadow:var(--e2);z-index:200;opacity:0;'
        + 'transition:opacity .2s,transform .2s;pointer-events:none;max-width:88vw;text-align:center';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.background = kind === 'error' ? 'var(--signal)' : 'var(--ink)';
    el.style.opacity = '1';
    el.style.transform = 'translateX(-50%) translateY(-6px)';
    clearTimeout(UI._toastTimer);
    UI._toastTimer = setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(-50%)';
    }, 2600);
  };

  /** 스케줄 표 뼈대. 셀은 전부 빈 상태로 시작한다 */
  UI.buildScheduleTable = function(table, rows, cfg, opts){
    opts = opts || {};
    let h = '<thead><tr><th class="rowhead">기사</th>';
    for (let d = 1; d <= cfg.totalDays; d++){
      const dow = new Date(Date.UTC(cfg.baseYear, cfg.baseMonth - 1, d)).getUTCDay();
      h += '<th class="' + ((dow === 0 || dow === 6) ? 'wk' : '') + '">' + d + '</th>';
    }
    h += '<th class="total">합계</th><th class="hrs" title="가장 많이 일한 주의 근로시간">주최대</th></tr></thead>';

    let b = '<tbody>';
    for (const r of rows){
      /* data-row 로 행 머리를 찾을 수 있게 한다 — 이름을 눌러 상세를 여는 화면이 쓴다 */
      b += '<tr><td class="rowhead" data-row="' + r.name + '"><div class="rh-in">'
         + '<span class="rh-name">' + r.name + '</span>'
         + '<span class="rh-tag ' + (r.type === '대무' ? 'dm' : '') + '">' + r.type + '</span></div></td>';
      for (let d = 1; d <= cfg.totalDays; d++){
        b += '<td class="cell cell-empty" data-name="' + r.name + '" data-day="' + d
           + '"><span class="cell-in">·</span></td>';
      }
      b += '<td class="total zero" data-total="' + r.name + '">0</td>'
         + '<td class="hrs" data-hrs="' + r.name + '">0h</td></tr>';
    }
    b += '</tbody>';

    let f = '<tfoot><tr><td class="rowhead">' + (opts.footLabel || '일별 인원') + '</td>';
    for (let d = 1; d <= cfg.totalDays; d++) f += '<td class="cell" data-count="' + d + '">0</td>';
    f += '<td class="total"></td><td class="hrs"></td></tr></tfoot>';

    table.innerHTML = h + b + f;
  };

  /** 이름에 특수문자가 없어도 CSS.escape 를 거쳐야 안전하다 */
  UI.cell = function(table, name, day){
    return table.querySelector('td.cell[data-name="' + CSS.escape(name) + '"][data-day="' + day + '"]');
  };

  /** kind: work | rest | vehicle | empty */
  /** standby = 본인이 신청하지 않았는데 정원을 채우려고 부른 칸 (오른쪽 위에 점이 찍힌다) */
  UI.fillCell = function(td, kind, text, group, standby){
    if (!td) return;
    td.className = 'cell cell-anim ' + (
      kind === 'work'    ? 'cell-work' :
      kind === 'rest'    ? 'cell-rest' :
      kind === 'vehicle' ? ('cell-v' + (group || 'D')) : 'cell-empty'
    ) + (standby ? ' cell-standby' : '');
    td.querySelector('.cell-in').textContent = text;
  };

  /* ── 값이 바뀐 칸 깜빡이기 ──
     애니메이션을 다시 돌리려면 클래스를 뗐다 붙여야 하고, 그 사이에 브라우저가
     "뗀 상태" 를 한 번 계산해야 한다. 칸마다 offsetWidth 를 읽어 그걸 시켰더니
     읽을 때마다 표 전체 레이아웃이 그 자리에서 다시 잡혔다.
     23행 × 31일 표를 그리면 행 합계 23번 + 일별 인원 31번 = 54번이라 246ms 가 갔다.

     떼는 일만 먼저 다 해 두고, 지금 하던 일이 끝나는 자리에서 딱 한 번 계산시킨 뒤
     한꺼번에 붙인다. 레이아웃 계산이 54번에서 1번이 되고 깜빡임은 그대로다. */
  let ticking = [];
  function flushTicks(){
    const els = ticking;
    ticking = [];
    /* 화면에 붙어 있는 칸이 하나라도 있어야 계산할 값이 있다 */
    const live = els.find(el => el.isConnected);
    if (!live) return;
    void live.offsetWidth;
    for (const el of els) el.classList.add('ticked');
  }
  function tick(el){
    el.classList.remove('ticked');
    if (!ticking.length) queueMicrotask(flushTicks);
    ticking.push(el);
  }

  UI.updateRowTotals = function(table, name, days, cfg, RULES){
    const tot = table.querySelector('td[data-total="' + CSS.escape(name) + '"]');
    if (tot){
      tot.textContent = days.length;
      tot.classList.toggle('zero', days.length === 0);
      tick(tot);
    }
    const hrs = table.querySelector('td[data-hrs="' + CSS.escape(name) + '"]');
    if (hrs){
      const maxH = RULES.maxWeeklyHours(days, cfg);
      hrs.textContent = maxH + 'h';
      const st = RULES.hourState(maxH, cfg);
      hrs.className = 'hrs' + (st === 'ok' ? '' : ' ' + st);
    }
  };

  /** 일별 인원 행. quota 기준으로 색이 바뀐다 */
  UI.setDayCount = function(table, day, value, quota){
    const td = table.querySelector('tfoot td[data-count="' + day + '"]');
    if (!td) return;
    td.textContent = value;
    td.className = 'cell ' + (value > quota ? 'over' : value === quota ? 'full' : value > 0 ? 'short' : '');
    tick(td);
  };

  /**
   * 52시간 궤도 게이지 — 주차별 근로시간을 원형 호로 보여준다.
   * 램프가 "지금 무엇을 검사하고 있나"를 말한다면, 이건 "누가 얼마나 찼나"를 말한다.
   * 링 하나가 한 주다. 주차는 달마다 5개일 때도 6개일 때도 있어 weekRanges 로 받는다.
   */
  UI.hoursPanel = function(cfg, RULES){
    return '<div class="hours-panel">'
      + '<div class="hours-head">'
      + '<div><span class="eyebrow">근로시간 반영</span>'
      + '<div class="hours-name" id="hp-name" style="margin-top:8px">기사를 기다리고 있어요</div>'
      + '<div class="hp-peers" id="hp-peers"></div></div>'
      + '<div style="text-align:right">'
      + '<div style="font-size:11px;color:rgba(243,240,238,.5);font-weight:600;letter-spacing:.02em">주간 한도</div>'
      + '<div style="font-size:19px;font-weight:700;letter-spacing:-.03em">' + cfg.weeklyLimitHours + '시간</div></div>'
      + '</div>'
      + '<div class="hours-week-row" id="hp-weeks"></div>'
      + '<div class="hours-foot">'
      + '<span class="chip chip-xs" id="hp-verdict">대기 중</span>'
      + '<span id="hp-desc">근무일 하루를 ' + cfg.maxDailyHours + '시간으로 환산해서 주차별로 더해요.</span>'
      + '</div></div>';
  };

  /**
   * 게이지를 다시 그린다.
   * name 이 없으면 대기 상태. days 는 근무일 배열(1부터 시작하는 날짜).
   */
  /**
   * 기사 23명을 이름으로 다 늘어놓으면 읽을 수가 없다.
   * 전체는 숫자(초과 N · 꽉 참 N · 여유 N)로 요약하고,
   * 이름은 관리자가 실제로 손대야 하는 사람 — 한도를 넘긴 사람 — 만 낸다.
   * 넘긴 사람이 없으면 이름 줄은 아예 나오지 않는다.
   * info: {over:[{name,hours}], counts:{over,full,ok}, topHours, topCount}
   */
  UI.renderPeers = function(current, info){
    const box = document.getElementById('hp-peers');
    if (!box) return;
    if (!info || !info.counts){ box.innerHTML = ''; box.style.display = 'none'; return; }
    box.style.display = '';
    const c = info.counts;
    const sum = [];
    if (c.over) sum.push('초과 ' + c.over + '명');
    if (c.full) sum.push('꽉 참 ' + c.full + '명');
    if (c.ok)   sum.push('여유 ' + c.ok + '명');

    let h = '<span class="hp-peers-l">' + sum.join(' · ') + '</span>';
    const over = info.over || [];
    if (over.length){
      const MAX = 6;
      h += over.slice(0, MAX).map(p => '<button class="hp-peer alert'
          + (p.name === current ? ' on' : '') + '" data-peer="' + p.name + '">'
          + p.name + ' ' + p.hours + 'h</button>').join('');
      if (over.length > MAX) h += '<span class="hp-peers-l">외 ' + (over.length - MAX) + '명</span>';
    } else if (info.topCount > 1){
      /* 넘긴 사람이 없으면 이름 대신 "가장 많은 쪽이 몇 명인지"만 알린다 */
      h += '<span class="hp-peers-l hp-quiet">가장 많은 ' + info.topHours + '시간이 '
         + info.topCount + '명 · 넘긴 사람은 없어요</span>';
    }
    box.innerHTML = h;
  };

  UI.renderHours = function(name, days, cfg, RULES, peers){
    const wrap = document.getElementById('hp-weeks');
    if (!wrap) return;
    const ranges = RULES.weekRanges(cfg);
    const wh = RULES.weeklyHours(days || [], cfg);
    let maxH = 0;

    wrap.innerHTML = ranges.map(w => {
      const h = wh[w.key] || 0;
      if (h > maxH) maxH = h;
      const pct = Math.min(1, h / cfg.weeklyLimitHours);
      const R = 26, C = 2 * Math.PI * R;
      const st = RULES.hourState(h, cfg);
      /* 한도를 넘으면 빨강, 하루 더하면 넘으면 주황, 아니면 크림 */
      const col = st === 'over' ? '#CF4500' : st === 'full' ? '#F37338' : '#F3F0EE';
      return '<div class="hw"><div class="hw-ring">'
        + '<svg width="62" height="62" viewBox="0 0 62 62">'
        + '<circle cx="31" cy="31" r="' + R + '" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="4"/>'
        + '<circle cx="31" cy="31" r="' + R + '" fill="none" stroke="' + col + '" stroke-width="4"'
        + ' stroke-linecap="round" stroke-dasharray="' + C + '" stroke-dashoffset="' + (C * (1 - pct)) + '"'
        + ' transform="rotate(-90 31 31)"/></svg>'
        + '<span class="hw-val" style="color:' + (st === 'over' ? '#F37338' : '#F3F0EE') + '">' + h + '</span>'
        + '</div><div class="hw-lbl">' + w.label + '</div></div>';
    }).join('');

    const nameEl = document.getElementById('hp-name');
    const v = document.getElementById('hp-verdict');
    const desc = document.getElementById('hp-desc');
    if (nameEl) nameEl.textContent = name || '기사를 기다리고 있어요';
    UI.renderPeers(name, peers);
    if (!v || !desc) return;

    if (!name){
      v.className = 'chip chip-xs';
      v.textContent = '대기 중';
      desc.textContent = '근무일 하루를 ' + cfg.maxDailyHours + '시간으로 환산해서 주차별로 더해요.';
      return;
    }
    const st = RULES.hourState(maxH, cfg);
    if (st === 'over'){
      v.className = 'chip chip-xs alert'; v.textContent = '한도 초과';
      desc.textContent = '가장 많은 주가 ' + maxH + '시간이에요. 하루를 덜면 '
        + (maxH - cfg.maxDailyHours) + '시간이 돼요.';
    } else if (st === 'full'){
      v.className = 'chip chip-xs watch'; v.textContent = '주 ' + cfg.maxWeeklyDays + '일을 다 썼어요';
      desc.textContent = '가장 많은 주가 ' + maxH + '시간이에요. 여기서 하루를 더하면 '
        + (maxH + cfg.maxDailyHours) + '시간이 되어 한도를 넘어요.';
    } else {
      v.className = 'chip chip-xs ok'; v.textContent = '여유 있어요';
      desc.textContent = '가장 많은 주가 ' + maxH + '시간이에요. '
        + (cfg.weeklyLimitHours - maxH) + '시간 남았어요.';
    }
  };

  /** 제약 램프 3개 */
  UI.lamps = function(cfg, RULES){
    return '<div class="constraint-track">'
      + '<div class="lamp" id="lamp-rest"><span class="orb"></span>'
      + '<div><div class="lt">휴식시간</div><div class="ls">일 ' + RULES.dailyRestHours(cfg) + '시간 확보</div></div></div>'
      + '<div class="lamp" id="lamp-days"><span class="orb"></span>'
      + '<div><div class="lt">근무일수</div><div class="ls">주 ' + cfg.maxWeeklyDays + '일 · 연속 ' + cfg.maxConsecutiveDays + '일 상한</div></div></div>'
      + '<div class="lamp" id="lamp-hours"><span class="orb"></span>'
      + '<div><div class="lt">' + cfg.weeklyLimitHours + '시간</div><div class="ls">1일 ' + cfg.maxDailyHours + '시간 환산</div></div></div>'
      + '</div>';
  };
  UI.setLamp = function(id, state){
    const el = document.getElementById(id);
    if (el) el.className = 'lamp' + (state ? ' ' + state : '');
  };
  UI.pulseLamps = function(){
    ['lamp-rest','lamp-days','lamp-hours'].forEach((id, i) =>
      setTimeout(() => UI.setLamp(id, 'active'), i * 70));
  };
  UI.settleLamps = function(over){
    setTimeout(() => UI.setLamp('lamp-rest',  'done'), 240);
    setTimeout(() => UI.setLamp('lamp-days',  'done'), 340);
    setTimeout(() => UI.setLamp('lamp-hours', over ? 'warn' : 'done'), 440);
  };

  /** 관리자 페이지 공통 머리. #shell 에 사이드바를 넣고 연결 표시를 꽂는다 */
  UI.mountAdmin = function(store, current, badges){
    document.documentElement.classList.add('admin');
    document.body.classList.add('admin');
    const shell = document.getElementById('shell');
    if (shell) shell.innerHTML = UI.adminShell(current, store, badges);
    const live = document.getElementById('live');
    if (live){
      /* 두 번 불러도 배지가 겹치지 않게 비우고 넣는다.
         설정 화면처럼 값이 바뀌면 셸을 다시 그려야 하는 곳이 있어 멱등해야 한다 */
      live.innerHTML = '';
      live.appendChild(UI.liveBadge(store));
    }
    const reset = document.getElementById('side-reset');
    /* demo.js 를 안 부른 화면에서는 버튼을 숨긴다 — 눌러도 안 되는 버튼은 두지 않는다 */
    if (reset){
      if (root.DMS_DEMO) reset.onclick = () => root.DMS_DEMO.open(store, {base: '../'});
      else reset.style.display = 'none';
    }
  };

  root.DMS_UI = UI;
})(typeof self !== 'undefined' ? self : this);
