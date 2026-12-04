/* 근로시간·제약 판정. DOM 도 저장소도 모르는 순수 함수만 둔다.
   52시간은 달력 주(월~일) 기준 규칙이라 ISO 주차로 묶는다. */
(function(root, factory){
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DMS_RULES = api;
})(typeof self !== 'undefined' ? self : this, function(){

  /**
   * 계획 기간은 **이번 달**이다. 2026년 4월로 못박아 두었더니 시연을 다른 달에 하면
   * 달력이 과거를 가리키고, 운행일보의 "오늘" 과도 어긋났다. 늘 오늘이 든 달을 쓴다.
   * 관리자가 설정에서 다른 달로 바꾸면 그 값이 이긴다.
   */
  function thisMonth(){
    const now = new Date();
    const y = now.getFullYear(), m = now.getMonth() + 1;
    return {baseYear: y, baseMonth: m, totalDays: new Date(y, m, 0).getDate()};
  }

  function defaultConfig(){
    const p = thisMonth();
    return {
      maxDailyHours: 8,         // 하루 최대 근무시간 — 관리자가 설정에서 바꾼다
      weeklyLimitHours: 52,     // 주 최대 근로시간
      maxWeeklyDays: 5,         // 주 최대 근무일
      maxConsecutiveDays: 5,    // 연속 근무 상한
      quota: 15,                // 하루 필요 인원 = 차량 대수
      totalDays: p.totalDays,   // 계획 기간 = 이번 달 날 수
      baseYear: p.baseYear,
      baseMonth: p.baseMonth
    };
  }

  /** 그 달 안에서 오늘이 며칠인지. 다른 달을 보고 있으면 0 */
  function todayIndex(cfg){
    const now = new Date();
    return (now.getFullYear() === cfg.baseYear && now.getMonth() + 1 === cfg.baseMonth)
      ? now.getDate() : 0;
  }

  /** day 일이 속한 ISO 주 키. 예: "2026-W16" */
  function isoWeekKey(cfg, day){
    const d = new Date(Date.UTC(cfg.baseYear, cfg.baseMonth - 1, day));
    const dow = d.getUTCDay() || 7;              // 일요일(0) → 7
    d.setUTCDate(d.getUTCDate() + 4 - dow);      // 그 주의 목요일로 이동
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
    return d.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
  }

  /** 기간 전체를 ISO 주 단위로 묶는다. [{key, label, days:[...]}] */
  function weekRanges(cfg){
    const bucket = new Map();
    for (let d = 1; d <= cfg.totalDays; d++){
      const k = isoWeekKey(cfg, d);
      if (!bucket.has(k)) bucket.set(k, []);
      bucket.get(k).push(d);
    }
    const md = (day) => {
      const dt = new Date(Date.UTC(cfg.baseYear, cfg.baseMonth - 1, day));
      return (dt.getUTCMonth() + 1) + '/' + dt.getUTCDate();
    };
    return [...bucket.entries()].map(([key, days]) => ({
      key, days,
      label: md(days[0]) + '~' + md(days[days.length - 1])
    }));
  }

  /** 근무일 배열 → {주키: 시간} */
  function weeklyHours(days, cfg){
    const out = {};
    for (const d of days){
      const k = isoWeekKey(cfg, d);
      out[k] = (out[k] || 0) + cfg.maxDailyHours;
    }
    return out;
  }

  /** 근무일 배열 → {주키: 일수} */
  function weeklyDays(days, cfg){
    const out = {};
    for (const d of days){
      const k = isoWeekKey(cfg, d);
      out[k] = (out[k] || 0) + 1;
    }
    return out;
  }

  /** 가장 많이 일한 주의 시간 */
  function maxWeeklyHours(days, cfg){
    const v = Object.values(weeklyHours(days, cfg));
    return v.length ? Math.max(...v) : 0;
  }

  /**
   * 주간 근로시간 판정.
   * 주5일(기본 50h)은 정상 운영 상태라 경고로 쓰지 않는다.
   * 상시 켜져 있는 경고는 경고 구실을 못 하기 때문이다.
   *   over  — 한도를 넘었다. 조치가 필요하다
   *   full  — 하루만 더하면 넘는다
   *   ok    — 여유가 있다
   */
  function hourState(hours, cfg){
    if (hours > cfg.weeklyLimitHours) return 'over';
    if (hours > cfg.weeklyLimitHours - cfg.maxDailyHours) return 'full';
    return 'ok';
  }

  const HOUR_LABEL = {ok:'여유', full:'꽉 참', over:'초과'};

  /** 최대 연속 근무일 */
  function maxConsecutive(days){
    if (!days.length) return 0;
    const s = [...days].sort((a,b) => a-b);
    let best = 1, run = 1;
    for (let i = 1; i < s.length; i++){
      run = (s[i] === s[i-1] + 1) ? run + 1 : 1;
      if (run > best) best = run;
    }
    return best;
  }

  /** 일간 휴식시간 = 24시간 - 하루 근무시간 */
  function dailyRestHours(cfg){ return 24 - cfg.maxDailyHours; }

  /** 신청 검증. 제출을 막지는 않고 위반 목록만 돌려준다 */
  function validateApplication(days, cfg){
    const violations = [];
    const wr = weekRanges(cfg);
    const labelOf = (key) => (wr.find(w => w.key === key) || {label:key}).label;

    const wh = weeklyHours(days, cfg);
    for (const key of Object.keys(wh)){
      const h = wh[key];
      if (h > cfg.weeklyLimitHours){
        violations.push({
          type:'hours', week:key,
          message:`${labelOf(key)} 주가 ${h}시간이에요. 한도 ${cfg.weeklyLimitHours}시간을 넘어요`
        });
      }
    }
    const wd = weeklyDays(days, cfg);
    for (const key of Object.keys(wd)){
      const n = wd[key];
      if (n > cfg.maxWeeklyDays){
        violations.push({
          type:'weekdays', week:key,
          message:`${labelOf(key)} 주에 ${n}일을 골랐어요. 주 ${cfg.maxWeeklyDays}일까지예요`
        });
      }
    }
    const run = maxConsecutive(days);
    if (run > cfg.maxConsecutiveDays){
      violations.push({
        type:'consecutive',
        message:`연속 ${run}일을 골랐어요. 연속 ${cfg.maxConsecutiveDays}일까지예요`
      });
    }
    return {ok: violations.length === 0, violations};
  }

  /** 사유 메모를 받아야 하는 신청인지 */
  function needsReason(days, cfg){
    return !validateApplication(days, cfg).ok;
  }

  /** 신청 전체에서 주간 한도를 넘긴 기사 수 — 설정 변경 미리보기용 */
  function countOverLimit(applications, cfg){
    let n = 0;
    const apps = applications || {};
    for (const name of Object.keys(apps)){
      const days = (apps[name] && apps[name].days) || [];
      if (maxWeeklyHours(days, cfg) > cfg.weeklyLimitHours) n++;
    }
    return n;
  }

  /** 설정값 범위 검증 */
  function validateConfig(cfg){
    const errors = [];
    if (!(cfg.maxDailyHours >= 1 && cfg.maxDailyHours <= 24))
      errors.push('하루 최대 근무시간은 1~24시간 사이여야 해요');
    if (!(cfg.weeklyLimitHours >= 1 && cfg.weeklyLimitHours <= 168))
      errors.push('주 최대 근로시간은 1~168시간 사이여야 해요');
    if (cfg.weeklyLimitHours < cfg.maxDailyHours)
      errors.push('주 최대 근로시간이 하루 최대 근무시간보다 적어요');
    if (!(cfg.maxWeeklyDays >= 1 && cfg.maxWeeklyDays <= 7))
      errors.push('주 최대 근무일은 1~7일 사이여야 해요');
    if (!(cfg.maxConsecutiveDays >= 1 && cfg.maxConsecutiveDays <= 14))
      errors.push('연속 근무 상한은 1~14일 사이여야 해요');
    if (!(cfg.quota >= 1 && cfg.quota <= 15))
      errors.push('하루 필요 인원은 1~15명 사이여야 해요 (차량이 15대예요)');
    if (!(cfg.totalDays >= 7 && cfg.totalDays <= 62))
      errors.push('계획 기간은 7~62일 사이여야 해요');
    return {ok: errors.length === 0, errors};
  }

  return { defaultConfig, thisMonth, todayIndex, isoWeekKey, weekRanges, weeklyHours, weeklyDays,
           maxWeeklyHours, hourState, HOUR_LABEL, maxConsecutive, dailyRestHours,
           validateApplication, needsReason, countOverLimit, validateConfig };
});
