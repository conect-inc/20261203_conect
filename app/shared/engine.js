/*
 * 배차 엔진. 신청(희망 근무일)을 받아 날짜별로 차량을 배정한다.
 * dispatch_v3.html 의 구조를 따르되, 근무일이 "신청에서 온다"는 점만 다르다.
 *
 * 하루 처리 순서
 *   1) 관리자가 직접 정한 수동 배정을 먼저 놓는다
 *   2) 교체(빠지는 기사 → 대신 들어갈 기사)를 반영한다
 *   3) 그날 신청한 사람 중 배차 가능한 사람을 추린다 (휴가·주 한도·52시간·연속 상한·입사일)
 *   4) 고정 기사에게 자기 차량을 준다
 *   5) 남은 차량을 남은 신청자에게 점수 순으로 준다
 *   6) 정원을 못 채우면 경고를 남긴다
 *
 * 관리자 조정(adjustments)의 우선순위는 아래와 같다. 사람이 손으로 정한 것일수록 앞이다.
 *   잠금 > 수동배정 > 휴가 > 교체 > 신청 > 자동배정
 * 3번째 인자를 생략하면 조정이 없는 것으로 보고 예전과 똑같이 동작한다.
 *
 * 결과를 사람에게 설명하는 몫은 explain() 이 맡는다. buildSchedule 이 날짜별 상태
 * 스냅샷(states)을 함께 남기고, explain 이 그 순간으로 되돌아가 "그날 그 차량을 놓고
 * 누가 겨뤘고 누가 왜 겨루지 못했는지" 를 말한다.
 */
(function(root, factory){
  const isNode = typeof module === 'object' && module.exports;
  const api = factory(
    isNode ? require('./rules.js') : root.DMS_RULES,
    isNode ? require('./data.js')  : root.DMS_DATA
  );
  if (isNode) module.exports = api;
  else root.DMS_ENGINE = api;
})(typeof self !== 'undefined' ? self : this, function(RULES, DATA){

  const REST = 'x';        // 휴무
  const PRE_HIRE = '-';    // 입사 전

  function isWorked(cell){ return !!cell && cell !== REST && cell !== PRE_HIRE; }

  /* 명단은 항상 DATA.emps() 로 읽는다. 원본 배열을 직접 쓰면 관리자가 바꾼
     거점·고정차량이 반영되지 않는다 (shared/data.js 의 setOverrides 참고) */

  /** 기사별 러닝 카운터 초기화 */
  function initState(){
    const st = {};
    for (const e of DATA.emps()){
      st[e.name] = {
        total: 0,             // 누적 근무일
        consecutive: 0,       // 연속 근무일
        weekDays: {},         // 주키 → 근무일수
        lastLocation: e.base  // 어제 도착지. 쉬면 거점으로 돌아온다
      };
    }
    return st;
  }

  /**
   * 러닝 카운터의 깊은 복사.
   * weekDays 는 객체라서 얕게 담으면 뒷날 계산이 앞날 스냅샷까지 바꿔 버린다.
   * "그날 그 시점" 을 설명하려면 스냅샷이 그 자리에 멈춰 있어야 한다.
   */
  function copyState(state){
    const out = {};
    for (const name of Object.keys(state || {})){
      const s = state[name] || {};
      out[name] = {
        total: s.total || 0,
        consecutive: s.consecutive || 0,
        weekDays: Object.assign({}, s.weekDays),
        lastLocation: s.lastLocation
      };
    }
    return out;
  }

  /**
   * day 가 휴가 구간에 드는지.
   * adj.vacation[이름] 은 [[시작일, 종료일], ...] 이다. 구간을 여러 개 받는 이유는
   * 한 사람이 한 달에 두 번 이상 쉬는 일이 흔하기 때문이다.
   */
  function isVacation(name, day, adj){
    const ranges = (adj && adj.vacation && adj.vacation[name]) || [];
    for (const r of ranges) if (day >= r[0] && day <= r[1]) return true;
    return false;
  }

  /** 그날 이 사람을 배차할 수 있는지 (신청 여부는 호출부에서 이미 걸렀다) */
  function canWork(emp, s, day, cfg, adj){
    if (day < emp.startDay) return false;
    if (isVacation(emp.name, day, adj)) return false;   // 휴가는 신청보다 세다
    if (s.consecutive >= cfg.maxConsecutiveDays) return false;
    const wk = RULES.isoWeekKey(cfg, day);
    const already = s.weekDays[wk] || 0;
    if (already >= cfg.maxWeeklyDays) return false;
    // 하루 더 넣었을 때 주 한도를 넘으면 안 된다
    if (RULES.hourState((already + 1) * cfg.maxDailyHours, cfg) === 'over') return false;
    return true;
  }

  /**
   * 후보 점수. 낮을수록 우선.
   *  - 이번 주 근무일수에 큰 가중치를 둬서 주간 균등 배분을 최우선으로 한다
   *  - 거점이 코스 출발지와 같으면 우대한다
   *  - 어제 도착지가 코스 출발지와 같으면 더 우대한다 (이동이 없다)
   *  - 누적 근무일로 장기 균등화를 맞춘다
   *  - 이름 코드는 동점일 때 항상 같은 결과가 나오게 하는 미세 조정값이다
   */
  function score(emp, s, course, day, cfg){
    const wk = RULES.isoWeekKey(cfg, day);
    const weekCount = s.weekDays[wk] || 0;
    const start = DATA.parseRoute(course.route)[0];
    const homeBonus = (emp.base === start) ? -50 : 0;
    const locBonus  = (s.lastLocation === start) ? -30 : 0;
    const nameCode  = emp.name.split('').reduce((a,c) => a + c.charCodeAt(0), 0);
    return weekCount * 100 + homeBonus + locBonus + s.total + (nameCode % 100) / 1000;
  }

  /** 하루치 배정. adj 를 생략하면 조정 없이 예전 그대로 돈다 */
  function assignDay(day, applications, cfg, state, adj){
    adj = adj || {};
    const warnings = [];
    const assign = {};                       // 기사명 → 차량번호
    const freeVehicles = {};
    for (const v of DATA.VEHS) freeVehicles[v.id] = true;
    let placed = 0;
    const forcedRest = {};                   // 그날 쉬기로 못박힌 사람 (수동 휴무·교체로 빠진 사람)

    /* ① 수동 배정 — 무엇보다 먼저. 관리자가 화면에서 직접 찍은 것이라 알고리즘이 뒤집으면 안 된다 */
    for (const key of Object.keys(adj.manual || {})){
      const p = key.split('_');              // "기사이름_날짜"
      if (+p[1] !== day) continue;
      const name = p[0], val = adj.manual[key];
      if (!DATA.EMP_BY_NAME[name]) continue;
      if (val === REST){ forcedRest[name] = true; continue; }
      if (!freeVehicles[val]) continue;      // 없는 차량이거나 이미 나간 차량
      assign[name] = val; freeVehicles[val] = false; placed++;
    }

    /* ② 교체 — 빠지는 기사의 차량을 대신 들어갈 기사가 그대로 받는다.
       차량이 바뀌면 코스도 바뀌어 현장이 헷갈리므로 같은 차를 넘겨주는 것이 원칙이다 */
    const sw = (adj.swap || {})[String(day)] || {};
    for (const out of Object.keys(sw)){
      const inn = sw[out];
      if (assign[inn] || forcedRest[inn]) continue;   // 이미 수동으로 정해진 사람은 건드리지 않는다
      const outEmp = DATA.EMP_BY_NAME[out], innEmp = DATA.EMP_BY_NAME[inn];
      if (!outEmp || !innEmp) continue;
      if (day < innEmp.startDay) continue;            // 입사 전인 사람은 대신 들어갈 수 없다
      forcedRest[out] = true;                         // 빠지는 사람은 그날 쉰다
      const veh = outEmp.veh && freeVehicles[outEmp.veh] ? outEmp.veh
                : Object.keys(freeVehicles).find(id => freeVehicles[id]);
      if (veh){ assign[inn] = veh; freeVehicles[veh] = false; placed++; }
    }

    /* ③ 그날 신청했고 배차 가능한 사람 (휴가는 canWork 안에서 걸러진다) */
    const applicants = DATA.emps().filter(e => {
      if (assign[e.name] || forcedRest[e.name]) return false;
      const app = applications[e.name];
      if (!app || app.days.indexOf(day) === -1) return false;
      return canWork(e, state[e.name], day, cfg, adj);
    });

    /**
     * ④⑤ 후보 목록에서 정원이 찰 때까지 차량을 준다.
     * 고정 기사에게 자기 차량을 먼저 주고, 남은 차량은 차량마다 점수가 가장 낮은 사람에게 준다.
     */
    function fillFrom(list){
      for (const e of list){
        if (placed >= cfg.quota) break;
        if (assign[e.name]) continue;
        if (e.veh && freeVehicles[e.veh]){
          assign[e.name] = e.veh;
          freeVehicles[e.veh] = false;
          placed++;
        }
      }
      const remaining = list.filter(e => !assign[e.name]);
      for (const veh of DATA.VEHS){
        if (placed >= cfg.quota) break;
        if (!remaining.length) break;
        if (!freeVehicles[veh.id]) continue;
        const course = DATA.courseAt(veh, day);
        let bestIdx = -1, bestScore = Infinity;
        for (let i = 0; i < remaining.length; i++){
          const sc = score(remaining[i], state[remaining[i].name], course, day, cfg);
          if (sc < bestScore){ bestScore = sc; bestIdx = i; }
        }
        const picked = remaining.splice(bestIdx, 1)[0];
        assign[picked.name] = veh.id;
        freeVehicles[veh.id] = false;
        placed++;
      }
    }

    fillFrom(applicants);

    /**
     * ⑤-b 그래도 정원이 안 차면 신청하지 않은 사람 중에서 데려온다.
     *
     * 차량 15대는 그날 나가야 한다. 신청은 "이 날 일하고 싶다" 는 희망이지 배차의
     * 자격 조건이 아니다. 그날 두 사람만 신청했다고 열세 대를 세워 둘 수는 없다.
     *
     * 근로기준(canWork)은 그대로 지킨다 — 주 5일·연속 5일·52시간은 법으로 정한 한도라
     * 정원을 채우려고 넘기지 않는다. 여기까지 하고도 모자라면 ⑥ 에서 경고로 남기고,
     * 그때부터는 ③ 조율에서 관리자가 손으로 판단한다.
     */
    if (placed < cfg.quota){
      fillFrom(DATA.emps().filter(e => {
        if (assign[e.name] || forcedRest[e.name]) return false;
        const app = applications[e.name];
        if (app && app.days.indexOf(day) !== -1) return false;   // 신청자는 위에서 이미 봤다
        return canWork(e, state[e.name], day, cfg, adj);
      }));
    }

    // ⑥ 정원 미달 경고 — 부를 수 있는 사람을 다 부르고도 모자란 경우다
    if (placed < cfg.quota){
      warnings.push({
        day, type:'short', count: placed,
        message: `${day}일에 ${placed}명만 배차됐어요. ${cfg.quota - placed}명이 더 필요한데 `
               + `근로기준에 걸리지 않고 더 부를 수 있는 기사가 없어요`
      });
    }

    // ⑦ 상태 갱신
    const wk = RULES.isoWeekKey(cfg, day);
    for (const e of DATA.emps()){
      const s = state[e.name];
      if (assign[e.name]){
        s.total += 1;
        s.consecutive += 1;
        s.weekDays[wk] = (s.weekDays[wk] || 0) + 1;
        const course = DATA.courseOfVehicleId(assign[e.name], day);
        if (course) s.lastLocation = DATA.parseRoute(course.route)[1];
      } else {
        s.consecutive = 0;
        s.lastLocation = e.base;   // 쉬면 거점으로 돌아온다
      }
    }

    return {assign, warnings};
  }

  /**
   * 기간 전체 배차.
   * adj.lockUntil 이 있으면 그 날짜까지는 adj.previous 를 그대로 쓰고,
   * 그 뒤부터만 다시 계산한다. 이미 확정해 기사에게 통보한 날짜를 흔들지 않기 위함이다.
   *
   * 반환에는 날짜별 상태 스냅샷 states 가 함께 들어간다.
   * states[day-1] 은 그 날짜를 처리하기 "직전" 의 카운터다. explain() 이 "17일 그 시점에
   * 이 사람은 이번 주 몇 일을 일한 상태였나" 를 말하려면 그 순간이 남아 있어야 하는데,
   * 계산이 끝나면 state 는 마지막 날 값만 남아 사라지기 때문이다.
   * empH · warnings · generatedAt 은 예전 그대로 두고 필드만 더했다.
   */
  function buildSchedule(applications, cfg, adj){
    adj = adj || {};
    const lock = Math.max(0, Math.min(adj.lockUntil || 0, cfg.totalDays));
    const prev = adj.previous || null;
    const state = initState();
    const empH = {};
    for (const e of DATA.emps()) empH[e.name] = [];
    const warnings = [];
    const states = [];

    for (let day = 1; day <= cfg.totalDays; day++){
      states.push(copyState(state));      // 이 날짜를 건드리기 전의 모습
      if (day <= lock && prev){
        /* 잠긴 날은 이전 결과를 그대로 두되, 누적 상태(주 근무일·연속·마지막 도착지)는
           똑같이 쌓아야 잠금 이후 날짜가 주 한도를 넘지 않는다 */
        const wk = RULES.isoWeekKey(cfg, day);
        for (const e of DATA.emps()){
          const v = (prev[e.name] || [])[day-1];
          const cell = v === undefined ? (day < e.startDay ? PRE_HIRE : REST) : v;
          empH[e.name].push(cell);
          const s = state[e.name];
          if (isWorked(cell)){
            s.total += 1;
            s.consecutive += 1;
            s.weekDays[wk] = (s.weekDays[wk] || 0) + 1;
            const course = DATA.courseOfVehicleId(cell, day);
            if (course) s.lastLocation = DATA.parseRoute(course.route)[1];
          } else {
            s.consecutive = 0;
            s.lastLocation = e.base;
          }
        }
        continue;
      }
      const res = assignDay(day, applications || {}, cfg, state, adj);
      for (const w of res.warnings) warnings.push(w);
      for (const e of DATA.emps()){
        empH[e.name].push(res.assign[e.name] || (day < e.startDay ? PRE_HIRE : REST));
      }
    }
    return {empH, warnings, generatedAt: new Date().toISOString(), states};
  }

  /**
   * "왜 이 사람인가" 를 설명한다.
   * day 일에 vid 차량을 놓고 겨룰 수 있었던 사람을 점수 낮은 순으로, 겨루지 못한 사람은
   * 그 이유와 함께 돌려준다. state 는 buildSchedule 이 남긴 states[day-1] 이다.
   *
   * 줄 세우는 순서는 엔진이 실제로 고르는 순서를 그대로 따른다.
   *   ① 실제로 이 차를 받은 사람  ② 이 차량의 고정 기사  ③ 점수가 낮은 사람
   * 엔진은 고정 기사에게 자기 차량을 먼저 주고(assignDay ④) 남은 차량만 점수로 나누므로(⑤),
   * 점수만으로 줄을 세우면 1위와 실제 배차가 어긋나 카드가 거짓말을 하게 된다.
   */
  function explain(day, vid, applications, cfg, adj, state){
    const veh = DATA.VEH_BY_ID[vid];
    if (!veh) return null;
    adj = adj || {};
    applications = applications || {};

    const course = DATA.courseAt(veh, day);
    const route = DATA.parseRoute(course.route);
    const start = route[0], end = route[1];

    /* 넘겨받은 스냅샷을 기본 상태 위에 얹는다. 그 사이 명단이 바뀌어 스냅샷에 없는
       사람이 있어도 아래 assignDay 가 undefined 를 만나 터지지 않게 하려는 것이다 */
    const before = initState();
    const snap = copyState(state || {});
    for (const nm of Object.keys(before)){
      if (snap[nm]) before[nm] = snap[nm];
    }

    /* 그날 배정을 한 번 더 돌려 "누가 이 차를 받았고 누가 다른 차로 갔는지" 를 알아낸다.
       assignDay 는 넘겨받은 상태의 카운터를 올리므로 반드시 사본을 준다 */
    const assign = assignDay(day, applications, cfg, copyState(before), adj).assign;
    let picked = null;
    for (const nm of Object.keys(assign)) if (assign[nm] === vid){ picked = nm; break; }

    const wk = RULES.isoWeekKey(cfg, day);
    const swapOut = (adj.swap || {})[String(day)] || {};
    const cands = [], blocked = [];

    for (const e of DATA.emps()){
      const s = before[e.name];
      const n = s.weekDays[wk] || 0;
      const app = applications[e.name];
      const applied = !!(app && app.days.indexOf(day) !== -1);
      const isPicked = (e.name === picked);
      const block = (why, kind) => { blocked.push({name: e.name, why, kind}); };

      /* 실제로 이 차를 받은 사람은 어떤 이유로도 "못 받은 사람" 이 될 수 없다.
         관리자가 수동으로 넣었다면 규칙 심사를 건너뛰고 받은 것이라 아래 검사를 통째로 건너뛴다 */
      if (!isPicked){
        /* 관리자가 손으로 정한 것이 가장 세다 — 규칙 이야기를 꺼내기 전에 먼저 말한다 */
        if ((adj.manual || {})[e.name + '_' + day] === REST){
          block('관리자가 그날 쉬기로 정했어요', 'rest'); continue;
        }
        if (swapOut[e.name]){
          block('관리자가 ' + swapOut[e.name] + ' 기사로 바꿨어요', 'rest'); continue;
        }
        if (assign[e.name]){
          block('그날 ' + assign[e.name] + ' 차량을 받았어요', 'assigned'); continue;
        }
        /* 사람에 대한 사실(입사·휴가)을 신청보다 먼저 말한다.
           휴가 중인 사람에게 "신청하지 않았어요" 라고 답하면 관리자가 두 번 확인해야 한다 */
        if (day < e.startDay){ block('아직 입사 전이에요', 'rule'); continue; }
        if (isVacation(e.name, day, adj)){ block('휴가예요', 'rule'); continue; }
        /* 근로기준을 신청 여부보다 먼저 말한다. 신청하지 않은 것은 이제 배차를 막는
           사유가 아니라서(정원이 모자라면 불러온다), 규칙에 걸린 사람에게
           "신청하지 않았어요" 라고 답하면 관리자가 두 번 확인해야 한다 */
        if (s.consecutive >= cfg.maxConsecutiveDays){
          block('연속 ' + s.consecutive + '일째라 쉬어야 해요', 'rule'); continue;
        }
        if (n >= cfg.maxWeeklyDays){
          block('이번 주에 벌써 ' + n + '일 일했어요', 'rule'); continue;
        }
        if (RULES.hourState((n + 1) * cfg.maxDailyHours, cfg) === 'over'){
          block('하루 더하면 ' + ((n + 1) * cfg.maxDailyHours) + '시간이라 한도를 넘어요', 'rule');
          continue;
        }
        /* 일할 수는 있었는데 안 불린 사람 — 정원이 이미 찼다는 뜻이다 */
        if (!applied){ block('신청하지 않았어요 · 정원이 차서 부르지 않았어요', 'rule'); continue; }
      }

      const reasons = [];
      if (isPicked && !applied){
        /* 신청하지 않았는데 뽑혔다면 둘 중 하나다 — 관리자가 손으로 넣었거나,
           정원이 모자라 엔진이 불러왔거나. 기사에게는 전혀 다른 이야기다 */
        const swappedIn = Object.keys(swapOut).some(k => swapOut[k] === e.name);
        const byAdmin = (adj.manual || {})[e.name + '_' + day] !== undefined || swappedIn;
        reasons.push(byAdmin ? '관리자가 직접 정했어요'
                             : '신청하지 않았지만 정원을 채우려고 불렀어요');
      }
      if (e.veh === vid) reasons.push('이 차량이 고정차량이에요');
      if (e.base === start) reasons.push(start + ' 거점이라 출발이 가까워요');
      /* consecutive 가 0 이면 어제는 쉰 날이라 lastLocation 이 거점으로 되돌려진 값이다.
         그때 "어제 여기서 끝났어요" 라고 하면 사실이 아니다 */
      if (day > 1 && s.consecutive > 0 && s.lastLocation === start){
        reasons.push('어제 ' + start + '에서 끝났어요');
      }
      reasons.push('이번 주 ' + n + '일 근무 · 누적 ' + s.total + '일');

      cands.push({
        name: e.name,
        score: score(e, s, course, day, cfg),
        reasons,
        fixed: e.veh === vid,
        picked: isPicked
      });
    }

    cands.sort((a, b) => {
      if (a.fixed !== b.fixed) return a.fixed ? -1 : 1;
      return a.score - b.score;
    });
    /* 관리자가 직접 넣었거나 교체로 들어온 사람은 점수와 무관하게 이 차를 받았다.
       실제 결과와 1위가 어긋나면 카드를 믿을 수 없으므로 맨 앞으로 끌어올린다 */
    if (picked && cands.length && cands[0].name !== picked){
      const i = cands.findIndex(c => c.name === picked);
      if (i > 0) cands.unshift(cands.splice(i, 1)[0]);
    }

    return {day, vid, course, start, end, picked, candidates: cands, blocked};
  }

  /** 날짜별 배차 인원 */
  function dailyCounts(empH, cfg){
    const out = [];
    for (let d = 1; d <= cfg.totalDays; d++){
      let n = 0;
      for (const name of Object.keys(empH)) if (isWorked(empH[name][d-1])) n++;
      out.push(n);
    }
    return out;
  }

  /** 기사별 근무일 목록 */
  function workedDays(row){
    const out = [];
    (row || []).forEach((v, i) => { if (isWorked(v)) out.push(i+1); });
    return out;
  }

  /**
   * 그날 신청하지 않았는데 배차된 사람인지 — 정원을 채우려고 부른 경우다.
   * 화면은 이 칸을 따로 표시해서 "본인이 신청하지 않은 날" 임을 알린다.
   * 관리자가 손으로 넣은 것도 여기에 걸리는데, 기사 입장에서는 둘 다
   * "내가 신청하지 않은 날에 배차됐다" 로 같다.
   */
  function isStandby(applications, name, day, cell){
    if (!isWorked(cell)) return false;
    const app = (applications || {})[name];
    return !(app && app.days.indexOf(day) !== -1);
  }

  return { REST, PRE_HIRE, isWorked, initState, copyState, isVacation, canWork, score,
           assignDay, buildSchedule, explain, dailyCounts, workedDays, isStandby };
});
