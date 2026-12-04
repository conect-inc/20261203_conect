/**
 * 시연 도구 — 처음부터 다시 보여주기 · 신청 한꺼번에 받기.
 *
 * 이 시스템은 사람을 바꿔 가며 여러 번 보여줘야 한다. 한 바퀴 돌고 나면
 * 신청·배차·조정·이력이 전부 차 있어서, 이 시스템에서 가장 볼 만한 장면인
 * "비어 있던 표가 실시간으로 채워지는 것"을 다음 사람에게 보여줄 수가 없다.
 *
 * 그렇다고 전부 지우기만 있으면 오히려 시연이 막힌다. ① 수집 화면을 보여주려면
 * 신청이 있어야 하는데, 시연 도중에 기사 앱을 열어 23명을 하나씩 신청시킬 수는 없다.
 * 그래서 두 가지를 둔다.
 *
 *   - DEMO.open   — 전부 지우고 "어느 장면부터" 를 골라 다시 시작한다
 *   - DEMO.bulkApply — 지우지 않고, 아직 안 낸 기사만 그 자리에서 채운다
 *
 * 둘 다 DEMO.makeApplications 가 만든 같은 신청을 쓴다.
 *
 * DMS_ENGINE 이 없는 화면(기사 앱 일부)에서는 배차까지 만드는 항목만 잠근다.
 */
(function (root, factory) {
  'use strict';
  const isNode = typeof module === 'object' && module.exports;
  const api = factory(root, isNode ? require('./rules.js') : root.DMS_RULES);
  if (isNode) module.exports = api;
  else root.DMS_DEMO = api;
})(typeof window !== 'undefined' ? window : this, function (root, RULES) {
  'use strict';

  const DEMO = {};

  /* 어느 지점에서 시작할지. after 는 준비를 마친 뒤 갈 화면 */
  const STARTS = [
    {
      k: 'empty', t: '아무것도 없이',
      d: '완전히 빈 상태예요. 기사 앱에서 직접 신청하면 ① 수집 표가 그 자리에서 채워져요.',
      after: 'index.html', needEngine: false
    },
    {
      k: 'applied', t: '신청까지 받아 둔 상태',
      d: '기사들이 이미 신청을 냈어요. ② 생성에서 배차가 채워지는 장면부터 보여줘요.',
      after: 'admin/collect.html', needEngine: false
    },
    {
      k: 'built', t: '배차까지 만들어 둔 상태',
      d: '신청과 배차가 다 돼 있어요. ③ 조율에서 휴가·교체를 넣는 것부터 보여줘요.',
      after: 'admin/adjust.html', needEngine: true
    }
  ];

  /* ────────── 시연용 신청 만들기 ──────────
     여기부터는 순수 함수다. DOM 도 저장소도 모르고, 인자로 받은 것만 쓴다.

     전원에게 똑같이 월~금을 넣으면 표는 차지만 볼거리가 없다. 사유가 붙은 신청이
     0건이고, 일별 희망 인원이 날마다 같아서 정원 초과·미달 색이 아예 안 나온다.
     ③ 조율로 넘어가도 정리할 것이 없다. 그래서 사람마다 조금씩 다르게 흩뿌린다.

     Math.random() 은 쓰지 않는다. 리허설에서 본 화면이 본무대에서 그대로 나와야
     "이 날은 인원이 모자라죠" 같은 말을 미리 준비할 수 있다. 이름을 씨앗으로 쓴다. */

  /** 이름 → 정수. 같은 이름이면 늘 같은 값 (FNV-1a) */
  function seedOf(name) {
    let h = 2166136261;
    for (let i = 0; i < name.length; i++) {
      h ^= name.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return h;
  }

  /**
   * 씨앗을 굴리는 난수. roll(n) 은 0 이상 n 미만.
   *
   * `s % n` 으로 줄이면 안 된다. 이런 선형 합동 난수는 하위 비트의 주기가 아주 짧아서,
   * 나머지 연산이 그 하위 비트만 집어낸다. 처음에 그렇게 썼더니 23명 중 19명이 같은
   * 모양으로 쏠리고 토요일도 다 같은 날을 골랐다. 상위 비트를 써서 나눈다.
   */
  function roller(seed) {
    let s = seed >>> 0;
    return function (n) {
      s = (s * 1664525 + 1013904223) >>> 0;
      return n ? Math.floor((s / 4294967296) * n) : s;
    };
  }

  /** 0=월 … 6=일 */
  function dow0(cfg, d) {
    return (new Date(Date.UTC(cfg.baseYear, cfg.baseMonth - 1, d)).getUTCDay() + 6) % 7;
  }

  /**
   * 그 사람의 근무 요일 — 주 5일 근무 · 2일 휴무를 돌려 가며 맡는다.
   * off 가 시작 요일(0=월)이고, 사람마다 이 값이 달라야 토·일도 채워진다.
   *
   * 처음에는 전원을 월~금으로 신청시켰다. 그랬더니 주말에 신청자가 0~2명이라
   * 그날 배차가 통째로 비었다 — 배차는 신청에서 오기 때문이다. 차량 15대는
   * 주말에도 나가야 하므로 요일을 돌려야 맞다.
   * 23명 × 주 5일 = 115인일 이고 필요한 것은 15명 × 7일 = 105인일 이라 커버가 된다.
   */
  function rotaFor(cfg, emp, off) {
    /* 7일 주기에서 일할 요일을 고른다. 주 최대 근무일과 연속 근무 상한을 모두 설정에서 읽는다.
       예전에는 5를 숫자로 박아 뒀는데, 그러면 관리자가 주 4일로 낮춰도 신청이 5일씩 들어와
       기준을 넘긴 신청이 쏟아지고 배차가 무너졌다.
       off 요일부터 채우되 연속 상한에 닿으면 하루 쉬어 간다. 주 6일에 연속 5일 상한처럼
       애초에 성립하지 않는 조합은 그대로 위반으로 드러난다 — 숨기지 않는다 */
    const week = Math.max(1, Math.min(7, cfg.maxWeeklyDays));
    const cap = Math.max(1, cfg.maxConsecutiveDays || 7);
    /* 주기의 마지막 요일은 비워 둔다. 거기까지 채우면 다음 주 첫날과 이어져
       연속 근무가 주 경계를 넘어 길어진다 (주 6일에서 연속이 6일이 되던 문제).
       주 7일은 애초에 쉬는 날이 없는 설정이라 그대로 둔다 */
    const slots = week >= 7 ? 7 : 6;
    const work = new Array(7).fill(false);
    let placed = 0, run = 0;
    for (let i = 0; i < slots && placed < week; i++) {
      if (run >= cap) { run = 0; continue; }        // 상한에 닿았으니 이 요일은 쉰다
      work[(off + i) % 7] = true; placed++; run++;
    }

    const on = [], rest = [];
    for (let d = Math.max(1, emp.startDay || 1); d <= cfg.totalDays; d++) {
      (work[dow0(cfg, d)] ? on : rest).push(d);
    }
    return {on, rest};
  }

  /* 23명 기준으로 기본 14 · 덜 냄 5 · 하루 더 3 · 이틀 더 2 쯤이 된다.
     사유가 붙는 건 뒤의 둘이라 서너 명이 ③ 조율로 넘어간다 */
  function pickShape(v) {
    if (v < 60) return 'plain';
    if (v < 80) return 'thin';
    if (v < 92) return 'heavy';
    return 'burst';
  }

  function shapeDays(shape, cfg, emp, roll, off, allIn) {
    const rota = rotaFor(cfg, emp, off);
    const base = rota.on;
    if (base.length < 2) return base;

    /* 대다수는 자기 로테이션 그대로다. 이 줄이 빠져 있으면 기본형이 아래로 흘러내려
       23명이 전부 한도를 넘겨 신청한 상태가 된다 */
    if (shape === 'plain') return base;

    /* 개인 사정으로 하루 빠진다.
       이틀씩 빼게 뒀더니 신청이 정원 아래로 내려가는 날이 네 번 생겼다. 23명이 주 5일로
       7일을 메우는 구조라 여유가 하루치뿐이다.
       빼는 날은 전원이 합류한 뒤(allIn)에서 고른다 — 그 전 기간은 아직 입사하지 않은
       기사가 있어 한 명이 적고, 거기서 하루를 더 빼면 그날 배차가 빈다 */
    if (shape === 'thin') {
      const out = base.slice();
      if (out.length < 2) return out;
      const late = out.filter(d => d >= allIn);
      const pool = late.length ? late : out;
      const at = out.indexOf(pool[roll(pool.length)]);
      if (at !== -1) out.splice(at, 1);
      return out;
    }

    if (!rota.rest.length) return base;
    /* 쉬는 날 하나를 더 내면 그 주가 6일 60시간이 되어 주 근무일과 52시간이 함께 걸린다 */
    const i = roll(rota.rest.length);
    const extra = [rota.rest[i]];
    /* burst — 쉬는 이틀을 다 내면 7일 연속이 되어 연속 근무 상한까지 걸린다 */
    if (shape === 'burst' && rota.rest[i + 1] === rota.rest[i] + 1) extra.push(rota.rest[i + 1]);
    return base.concat(extra).sort((a, b) => a - b);
  }

  const REASONS = [
    '다음 주에 개인 사정이 있어서 이번 주에 몰아서 일하고 싶어요',
    '이번 달에 목돈 쓸 일이 있어서 조금 더 하고 싶습니다',
    '주말에도 뛸 수 있어요. 필요하시면 불러 주세요',
    '집안일이 정리돼서 이번 달은 여유가 있습니다'
  ];

  /**
   * 기사 목록 → {이름: {days, reason}}.
   * 한도를 넘는 신청에는 사유를 붙인다 — 기사 앱에서 사유 없이는 못 내기 때문에,
   * 사유가 빠져 있으면 손으로 낸 신청과 앞뒤가 안 맞는다.
   */
  /**
   * 시작 요일을 나눠 주는 차례.
   *
   * 그냥 0,1,2,…,6 순으로 돌리면 23명 중 남는 두 사람이 이웃한 요일(0과 1)에 몰린다.
   * 어떤 날이든 그날 쉬는 사람은 "이웃한 두 시작 요일" 이라, 하필 그 두 요일이 함께
   * 빠지는 날만 신청이 정원과 딱 같아진다. 한 명만 빠져도 그날 배차가 빈다.
   * 이웃하지 않는 차례로 돌리면 어느 날이든 여유가 한 명은 남는다.
   *
   * 그날 모자란 쪽부터 메우는 그리디도 해 봤지만 더 나빴다 — 한 사람씩 고를 때는
   * 어느 날이나 정원 아래라 판단 근거가 없어서, 고르게 퍼지지 않고 뭉친다.
   */
  const OFFSET_ORDER = [0, 2, 4, 6, 1, 3, 5];

  /* 시연에서 꼭 보여줘야 하는 장면 — 신청이 정원에 한참 못 미치는 날.
     이 날 하나만 신청을 두 명으로 줄여 둔다. ② 생성에서 신청 두 명 위에 열세 명이
     불려 오는 것이 보이고, ① 수집에서는 그 날짜 칸만 빨갛게 뜬다.
     전원이 합류한 뒤(중도 입사자 포함)의 날짜 중에서 고른다 — 그 전에는 인원이 적어
     "부를 사람이 없어서 못 채우는" 다른 이유가 섞인다 */
  const GAP_APPLICANTS = 2;

  /** 일부러 신청을 두 명만 남기는 날 */
  DEMO.gapDay = function (emps, cfg) {
    let allIn = 1;
    for (const e of (emps || [])) if ((e.startDay || 1) > allIn) allIn = e.startDay;
    return Math.min(cfg.totalDays, Math.max(allIn, Math.round(cfg.totalDays * 0.65)));
  };

  DEMO.makeApplications = function (emps, cfg) {
    /* 시작 요일은 씨앗으로 뽑지 않는다. 씨앗으로 뽑으면 요일이 뭉쳐서 어떤 날은
       신청이 정원에 못 미치고, 그날 배차가 빈다.
       정렬해 두면 넘겨받은 목록의 순서가 달라도 각자의 신청은 그대로다.

       **입사일이 이른 사람부터** 요일을 나눠 주는 것이 핵심이다. 기본 마스터는
       23명 중 2명이 중도 입사(13일·16일)라 12일까지는 21명뿐인데,
       21명 × 주 5일 = 105인일 이고 필요한 것은 15명 × 7일 = 105인일 — 여유가 정확히 0이다.
       21은 7로 나누어떨어지니 먼저 온 21명에게 요일을 3명씩 고르게 주면 그 기간도
       날마다 딱 15명이 된다. 이름순으로만 나누면 중도 입사자가 중간에 끼어
       요일이 어긋나고 초반 열흘이 14명으로 내려앉는다. */
    const list = (emps || []).slice().sort((a, b) =>
      (a.startDay || 1) - (b.startDay || 1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    /* 전원이 합류하는 날. 그 전에는 인원이 적어 여유가 없다 */
    let allIn = 1;
    for (const e of list) if ((e.startDay || 1) > allIn) allIn = e.startDay;
    const out = {};
    list.forEach((e, i) => {
      const roll = roller(seedOf(e.name));
      const days = shapeDays(pickShape(roll(100)), cfg, e, roll, OFFSET_ORDER[i % 7], allIn);
      if (days.length) out[e.name] = {days: days, reason: ''};
    });

    /* 하루는 일부러 신청을 두 명만 남긴다. 배차는 신청에서만 오는 게 아니라는 것을
       ② 생성에서 눈으로 보여주기 위한 장면이다 */
    const gap = DEMO.gapDay(list, cfg);
    const onGap = Object.keys(out).filter(n => out[n].days.indexOf(gap) !== -1);
    for (const name of onGap.slice(GAP_APPLICANTS)) {
      out[name].days = out[name].days.filter(d => d !== gap);
    }

    /* 사유는 맨 마지막에 붙인다 — 날짜를 뺀 뒤에는 위반이 사라져 있을 수 있다 */
    for (const name of Object.keys(out)) {
      out[name].reason = RULES.needsReason(out[name].days, cfg)
        ? REASONS[seedOf(name) % REASONS.length] : '';
    }
    return out;
  };

  /** 날짜별 신청 인원 */
  function dayCount(cfg, apps) {
    const c = new Array(cfg.totalDays + 1).fill(0);
    for (const n of Object.keys(apps)) {
      for (const d of (apps[n].days || [])) if (d >= 1 && d <= cfg.totalDays) c[d]++;
    }
    return c;
  }

  /**
   * 정원에 못 미치는 날을 메운다. movable 에 든 기사의 신청만 손댄다.
   *
   * 로테이션은 명단 전체가 제 요일을 지킬 때 딱 맞아떨어진다. 그런데 무대에서 손으로 낸
   * 신청은 보통 기사 앱의 [월~금 채우기] 라 주말이 비어 있고, 그런 사람이 두세 명만 있어도
   * 주말이 정원 아래로 내려간다.
   *
   * 그래서 남는 날을 모자란 날로 옮긴다. **같은 주 안에서만** 옮기므로 그 사람의
   * 주 근무일수와 근로시간은 그대로다. 옮겨서 없던 위반이 생기면 되돌린다 —
   * 사유가 붙은 신청이 늘어나면 ① 화면의 사유 목록이 뜻을 잃는다.
   */
  DEMO.balance = function (cfg, apps, movable, keepShort) {
    const skip = keepShort || [];
    const cover = dayCount(cfg, apps);
    for (let d = 1; d <= cfg.totalDays; d++) {
      if (skip.indexOf(d) !== -1) continue;   // 일부러 비워 둔 날은 메우지 않는다
      const wk = RULES.isoWeekKey(cfg, d);
      /* 두 가지 방법이 있다. 그 주에 아직 여유가 있는 사람은 그냥 하루 더 내면 되고
         (thin 으로 하루 뺀 사람들이 여기 해당한다), 주 5일을 다 채운 사람은 같은 주의
         남는 날 하나를 내놓고 바꿔야 한다. 값이 싼 쪽부터 쓴다 */
      const tryFill = (spend) => {
        for (const e of movable) {
          const app = apps[e.name];
          if (!app || d < (e.startDay || 1) || app.days.indexOf(d) !== -1) continue;
          const inWeek = app.days.filter(s => RULES.isoWeekKey(cfg, s) === wk).length;
          let give;
          if (inWeek < cfg.maxWeeklyDays) {
            if (spend) continue;                     // 더 내면 되는 사람은 앞 차례에서 이미 봤다
          } else {
            if (!spend) continue;
            give = app.days.filter(s =>
              RULES.isoWeekKey(cfg, s) === wk && cover[s] > cfg.quota)[0];
            if (give === undefined) continue;
          }
          const next = (give === undefined ? app.days.slice()
                                           : app.days.filter(x => x !== give))
                       .concat([d]).sort((a, b) => a - b);
          if (RULES.needsReason(next, cfg) && !RULES.needsReason(app.days, cfg)) continue;
          app.days = next;
          if (give !== undefined) cover[give]--;
          cover[d]++;
          return true;
        }
        return false;
      };

      let guard = 0;
      while (cover[d] < cfg.quota && guard++ < 50) {
        /* 더 낼 수 있는 사람이 없으면 바꿔 줄 사람을 찾는다.
           둘 다 없으면 이 날은 ③ 조율에서 손봐야 한다 */
        if (!tryFill(false) && !tryFill(true)) break;
      }
    }
    return apps;
  };

  /**
   * 아직 신청을 안 낸 기사만 한꺼번에 채운다. 채운 사람 수를 돌려준다.
   *
   * 이미 들어온 신청은 건드리지 않는다. 무대에서 손으로 낸 두세 명이 그대로 남아야
   * "저 사람들 위에 나머지가 들어왔다" 는 이야기가 되고, 지우고 다시 만드는 것과
   * 달리 배차·조정·이력도 그 자리에 남는다.
   */
  DEMO.bulkApply = function (store) {
    const have = store.getApplications();
    const all = root.DMS_DATA.emps();
    const rest = all.filter(e => !have[e.name]);
    if (!rest.length) return 0;
    /* 요일 배분은 **명단 전체**를 놓고 정한 뒤 안 낸 사람만 골라 담는다.
       남은 사람만 넘기면 그들끼리 요일을 다시 나눠 갖게 되어, 손으로 두세 명이
       먼저 낸 것만으로 나머지 전원의 근무 요일이 통째로 바뀐다 */
    const cfg = store.getConfig();
    const made = DEMO.makeApplications(all, cfg);
    /* 손으로 낸 신청을 그대로 깔고, 안 낸 사람 것만 얹어 전체 그림을 만든 뒤
       모자란 날을 메운다. 손으로 낸 것은 movable 에 없으니 건드리지 않는다 */
    const whole = {};
    for (const e of all) whole[e.name] = have[e.name] || made[e.name];
    DEMO.balance(cfg, whole, rest, [DEMO.gapDay(all, cfg)]);
    const map = {};
    for (const e of rest) if (whole[e.name]) map[e.name] = whole[e.name];
    const n = store.saveApplications(map);
    /* 시연 도구였다는 걸 이력에 남긴다. 나중에 "이 20명은 어디서 왔지" 하지 않도록 */
    store.log('demo', '시연용으로 ' + n + '명의 신청을 한꺼번에 받았어요');
    return n;
  };

  /**
   * 고른 지점까지 데이터를 만들어 둔다.
   * n 은 신청을 낸 기사 수. 전원보다 적게 두면 "아직 안 낸 기사" 도 같이 보여줄 수 있다.
   */
  DEMO.seed = function (store, kind, n) {
    store.resetAll();
    if (kind === 'empty') return;

    const cfg = store.getConfig();
    const list = root.DMS_DATA.emps().slice(0, Math.max(0, n));
    store.saveApplications(DEMO.makeApplications(list, cfg));

    if (kind === 'built' && root.DMS_ENGINE) {
      const sch = root.DMS_ENGINE.buildSchedule(store.getApplications(), cfg);
      sch.generatedAt = new Date().toISOString();
      store.setSchedule(sch);
    }
    store.log('reset', '시연을 처음부터 다시 시작했어요 · ' + kind);
  };

  /** 화면 어디서 열든 같은 모양 */
  DEMO.open = function (store, opts) {
    opts = opts || {};
    /* after 경로는 폴더 뿌리 기준으로 적어 뒀다.
       admin/ 이나 driver/ 안에서 열면 '../' 를 넘겨야 한다 */
    const base = opts.base || '';
    const total = root.DMS_DATA.emps().length;
    const hasEngine = !!root.DMS_ENGINE;
    const cfg = store.getConfig();
    /* 정원을 7일 내내 채우는 데 필요한 최소 인원. 주 5일씩 나눠 맡으므로
       15명 × 7일 = 105인일 을 5로 나눈 21명이다. 이보다 적으면 무슨 수를 써도 빈다 */
    const need = Math.ceil(cfg.quota * 7 / cfg.maxWeeklyDays);

    if (document.getElementById('demo-mask')) return;   // 두 번 열리지 않게

    const el = document.createElement('div');
    el.id = 'demo-mask';
    el.className = 'demo-mask';
    el.innerHTML =
      '<div class="demo-box" role="dialog" aria-modal="true" aria-labelledby="demo-t">'
      + '<h2 id="demo-t">시연을 처음부터</h2>'
      + '<p class="demo-desc">지금까지 만든 신청·배차·조정·이력을 모두 지우고 다시 시작해요. '
      + '어느 장면부터 보여줄지 고르세요.</p>'
      + '<div class="demo-opts">'
      + STARTS.map((s, i) => {
          const off = s.needEngine && !hasEngine;
          return '<label class="demo-opt' + (i === 1 ? ' on' : '') + (off ? ' off' : '') + '">'
            + '<input type="radio" name="demo-k" value="' + s.k + '"'
            + (i === 1 ? ' checked' : '') + (off ? ' disabled' : '') + '>'
            + '<span><b>' + s.t + '</b><i>' + s.d
            + (off ? ' (이 화면에서는 고를 수 없어요)' : '') + '</i></span></label>';
        }).join('')
      + '</div>'
      + '<div class="demo-n" id="demo-n-row">'
      + '<label for="demo-n">신청을 낸 기사</label>'
      /* 기본값은 전원이다. 예전에는 전체-3 이었는데, 20명 × 주 5일 = 100인일 이라
         15명 × 7일 = 105인일 을 채울 수가 없어 표에 구멍이 뚫린 채로 시연이 시작됐다.
         "아직 안 낸 기사" 를 보여주고 싶으면 ① 수집의 ⚡ 쪽이 낫다 — 그건 눌러서 메울 수 있다 */
      + '<input type="range" id="demo-n" min="0" max="' + total + '" value="' + total + '">'
      + '<b id="demo-n-v">' + total + '명</b>'
      + '<span class="demo-n-s" id="demo-n-s">/ ' + total + '명 중</span>'
      + '</div>'
      + '<div class="demo-hint" id="demo-hint"></div>'
      + '<div class="demo-acts">'
      + '<button class="btn btn-2" id="demo-x">닫기</button>'
      + '<button class="btn" id="demo-go">처음부터 시작</button>'
      + '</div></div>';
    document.body.appendChild(el);

    const nRow  = el.querySelector('#demo-n-row');
    const nEl   = el.querySelector('#demo-n');
    const nVal  = el.querySelector('#demo-n-v');
    const hint  = el.querySelector('#demo-hint');

    function pick() {
      const v = el.querySelector('input[name="demo-k"]:checked').value;
      return STARTS.filter(s => s.k === v)[0];
    }
    function sync() {
      const s = pick();
      el.querySelectorAll('.demo-opt').forEach(l =>
        l.classList.toggle('on', l.querySelector('input').checked));
      /* 빈 상태에서는 신청 인원을 고를 이유가 없다 */
      nRow.style.display = s.k === 'empty' ? 'none' : '';
      const n = +nEl.value;
      nVal.textContent = n + '명';
      /* 인원이 모자라면 그 사실을 여기서 말한다. 표에 구멍이 뚫린 뒤에 알면 늦다 */
      hint.textContent = s.k === 'empty'
        ? '끝나면 첫 화면으로 가요.'
        : (n < need
            ? '⚠ ' + n + '명으로는 하루 ' + cfg.quota + '명을 채울 수 없어요 '
              + '(주 ' + cfg.maxWeeklyDays + '일씩 나눠 맡으니 최소 ' + need + '명이 필요해요). '
              + '배차에 빈 날이 생겨요. ① 수집에서 ⚡ 로 나머지를 마저 받으면 채워져요.'
            : n < total
              ? '안 낸 기사 ' + (total - n) + '명이 남아요. ① 수집에서 명단을 보여준 뒤 '
                + '⚡ 로 마저 받을 수 있어요. 여유가 빠듯해서 며칠은 인원이 빌 수 있어요.'
              : '전원이 다 낸 상태로 시작해요. 31일이 모두 정원을 채워요.')
          + ' 준비가 끝나면 ' + (s.k === 'built' ? '③ 전체 조율' : '① 신청 수집') + ' 화면으로 넘어가요.';
    }
    el.querySelectorAll('input[name="demo-k"]').forEach(r => r.addEventListener('change', sync));
    nEl.addEventListener('input', sync);
    sync();

    function close() { el.remove(); }
    el.querySelector('#demo-x').onclick = close;
    el.addEventListener('click', e => { if (e.target === el) close(); });
    document.addEventListener('keydown', function esc(e) {
      if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); }
    });

    el.querySelector('#demo-go').onclick = () => {
      const s = pick();
      DEMO.seed(store, s.k, +nEl.value);
      /* 준비를 마친 화면으로 옮겨 간다. 여기서 멈추면 뭘 해야 할지 알기 어렵다 */
      location.href = base + s.after;
    };
  };

  return DEMO;
});
