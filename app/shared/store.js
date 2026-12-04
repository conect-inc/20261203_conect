/*
 * 저장과 탭 간 전파만 담당한다. 판정 로직은 rules.js 에 둔다.
 *
 * 시연 환경에 서버가 없어 file:// 로 열린다. 그래서 BroadcastChannel 은 쓸 수 없다
 * (file:// 은 불투명 출처라 채널이 서로 연결되지 않는다).
 *
 * 대신 이렇게 한다.
 *   - 값의 원본은 sessionStorage 다 (지시받은 대로).
 *   - 같은 값을 localStorage 에도 한 벌 복사해 둔다. 이게 탭 사이의 다리다.
 *   - 다른 탭이 localStorage 를 건드리면 storage 이벤트가 오고,
 *     그 값을 자기 sessionStorage 에 옮겨 적는다.
 *   - 새로 연 탭은 sessionStorage 가 비어 있으니 localStorage 에서 이어받는다.
 *
 * localStorage 를 못 쓰는 환경이면 브리지만 꺼지고 나머지는 그대로 동작한다.
 * 같은 탭에서 페이지를 옮겨 다니는 흐름은 sessionStorage 만으로 항상 된다.
 */
(function(root, factory){
  const isNode = typeof module === 'object' && module.exports;
  const api = factory(isNode ? require('./rules.js') : root.DMS_RULES);
  if (isNode) module.exports = api;
  else root.DMS_STORE = api;
})(typeof self !== 'undefined' ? self : this, function(RULES){

  const KEYS = {
    config:       'dms.config',
    applications: 'dms.applications',
    schedule:     'dms.schedule',
    adjustments:  'dms.adjustments',
    history:      'dms.history',
    master:       'dms.master'
  };
  const NAME_OF = {};
  for (const n of Object.keys(KEYS)) NAME_OF[KEYS[n]] = n;

  const PING_KEY  = 'dms.ping';    // 다른 탭이 있는지 확인하는 표식
  const RESET_KEY = 'dms.reset';   // 초기화를 다른 탭에 알리는 표식

  function createStore(opts){
    opts = opts || {};
    const session = opts.session;
    const local   = opts.local || null;
    const subscribers = [];
    const myId = 'tab-' + Math.random().toString(36).slice(2, 10);
    let peerSeen = false;

    /*
     * 저장된 값을 기본값과 "같은 모양"으로만 받아들인다.
     * 기본값이 배열이면(예: 이력) 배열만 받는다. 객체가 들어와 있으면
     * getHistory().unshift 같은 호출이 그 자리에서 터지기 때문이다.
     * typeof null 이 'object' 라서 null 은 따로 먼저 걸러낸다.
     */
    function parse(raw, fallback){
      if (raw === null || raw === undefined) return fallback;
      try {
        const v = JSON.parse(raw);
        if (v === null) return fallback;
        if (Array.isArray(fallback)) return Array.isArray(v) ? v : fallback;
        return typeof v === 'object' ? v : fallback;
      } catch (e) {
        return fallback;   // 손상된 값은 조용히 기본값으로 되돌린다
      }
    }

    /** sessionStorage 를 먼저 보고, 없으면 localStorage 에서 이어받는다 */
    function read(name, fallback){
      const key = KEYS[name];
      let raw = null;
      try { raw = session.getItem(key); } catch (e) { raw = null; }
      if (raw === null && local){
        try { raw = local.getItem(key); } catch (e) { raw = null; }
        if (raw !== null){
          try { session.setItem(key, raw); } catch (e) { /* 무시 */ }
        }
      }
      return parse(raw, fallback);
    }

    function write(name, value, mirror){
      const key = KEYS[name];
      const raw = JSON.stringify(value);
      try { session.setItem(key, raw); } catch (e) { /* 용량 초과 등 — 화면은 계속 동작하게 */ }
      if (mirror !== false && local){
        try { local.setItem(key, raw); } catch (e) { /* 무시 */ }
      }
    }

    function notify(name, value){
      for (const fn of subscribers){
        try { fn({key: name, value}); } catch (e) { /* 구독자 오류가 저장을 막지 않게 */ }
      }
    }

    function commit(name, value){
      write(name, value);
      notify(name, value);
    }

    /* ── 설정 ── */
    function getConfig(){
      return Object.assign(RULES.defaultConfig(), read('config', {}));
    }
    function setConfig(cfg){
      const v = RULES.validateConfig(cfg);
      if (!v.ok) return v;
      commit('config', cfg);
      return {ok: true, errors: []};
    }

    /* ── 신청 ── */
    function getApplications(){ return read('applications', {}); }

    /** 고른 날짜를 중복 없이 오름차순으로 다듬는다 */
    function normDays(days){
      const uniq = [];
      for (const d of days || []) if (uniq.indexOf(d) === -1) uniq.push(d);
      return uniq.sort((a,b) => a-b);
    }

    function saveApplication(name, days, reason){
      const apps = getApplications();
      apps[name] = {days: normDays(days), reason: reason || '', at: new Date().toISOString()};
      commit('applications', apps);
      return apps[name];
    }

    /**
     * 여러 사람 신청을 한 번에 저장한다. map 은 {이름: {days, reason}} 이다.
     *
     * saveApplication 을 사람 수만큼 부르면 저장과 알림도 그만큼 일어난다.
     * 구독자인 ① 수집 화면은 알림마다 표를 다시 그리므로 20명이면 스무 번을 그리고,
     * 행마다 애니메이션이 어긋난 시각에 시작해 표가 지저분하게 채워진다.
     * 여기서는 한 번만 쓰고 한 번만 알린다 — 그래야 바뀐 행이 같은 프레임에서 함께 흐른다.
     *
     * map 에 없는 사람의 기존 신청은 건드리지 않는다.
     */
    function saveApplications(map){
      const apps = getApplications();
      const at = new Date().toISOString();
      const names = Object.keys(map || {});
      for (const name of names){
        const one = map[name] || {};
        apps[name] = {days: normDays(one.days), reason: one.reason || '', at};
      }
      commit('applications', apps);
      return names.length;
    }
    function removeApplication(name){
      const apps = getApplications();
      delete apps[name];
      commit('applications', apps);
    }

    /* ── 생성된 스케줄 ── */
    function getSchedule(){ return read('schedule', {empH:{}, warnings:[], generatedAt:null}); }
    function setSchedule(s){ commit('schedule', s); }

    /* ── 조율 내역 ── */
    function getAdjustments(){ return read('adjustments', {moves:[], baseline:null}); }
    function setAdjustments(a){ commit('adjustments', a); }

    /* ── 변경 이력 ── */
    /* 화면은 "최근에 무슨 일이 있었나"만 보므로 최신이 앞에 오게 쌓는다 */
    function getHistory(){ return read('history', []) || []; }
    function log(kind, message, extra){
      const h = getHistory();
      h.unshift(Object.assign({kind, message, at: new Date().toISOString()}, extra || {}));
      // 무한히 쌓이면 sessionStorage 용량을 넘겨 저장 자체가 막힌다. 200건에서 끊는다
      commit('history', h.slice(0, 200));
    }

    /* 이력만 비운다. 신청·배차·설정은 그대로 둔다.
       이게 없으면 화면이 localStorage 를 직접 건드려야 하는데,
       사생활 보호 모드처럼 localStorage 가 막힌 환경에서 예외가 난다. */
    function clearHistory(){ commit('history', []); }

    /* ── 마스터 재정의 (거점·고정차량) ── */
    /* data.js 의 기본 마스터를 통째로 덮지 않고, 바꾼 사람만 여기에 얹는다 */
    function getMaster(){ return read('master', {base:{}, veh:{}}); }
    function setMaster(m){ commit('master', m); }

    /* ── 초기화 ── */
    function resetAll(){
      for (const name of Object.keys(KEYS)){
        const key = KEYS[name];
        try { session.removeItem(key); } catch (e) {}
        if (local){ try { local.removeItem(key); } catch (e) {} }
      }
      if (local){
        try { local.setItem(RESET_KEY, String(Date.now()) + ':' + myId); } catch (e) {}
      }
      notify('reset', null);
    }

    /**
     * 다른 탭이 localStorage 를 건드렸을 때 호출한다.
     * 브라우저에서는 window 의 storage 이벤트가 이 함수를 부른다.
     */
    function onExternalChange(key, newValue){
      if (key === RESET_KEY){
        if (newValue === null) return;
        const from = String(newValue).split(':')[1];
        if (from === myId) return;                 // 내가 낸 초기화면 무시
        for (const name of Object.keys(KEYS)){
          try { session.removeItem(KEYS[name]); } catch (e) {}
        }
        notify('reset', null);
        return;
      }
      if (key === PING_KEY){
        if (newValue && String(newValue).split(':')[1] !== myId) peerSeen = true;
        return;
      }
      const name = NAME_OF[key];
      if (!name) return;
      if (newValue === null){
        try { session.removeItem(key); } catch (e) {}
        notify(name, null);
        return;
      }
      try { session.setItem(key, newValue); } catch (e) {}
      notify(name, parse(newValue, null));
    }

    /** 내가 여기 있다고 다른 탭에 알린다 */
    function announce(){
      if (!local) return;
      try { local.setItem(PING_KEY, String(Date.now()) + ':' + myId); } catch (e) {}
    }
    function hasPeer(){ return peerSeen; }

    function subscribe(fn){
      subscribers.push(fn);
      return () => {
        const i = subscribers.indexOf(fn);
        if (i >= 0) subscribers.splice(i, 1);
      };
    }

    return {
      KEYS, id: myId, bridged: !!local,
      getConfig, setConfig,
      getApplications, saveApplication, saveApplications, removeApplication,
      getSchedule, setSchedule,
      getAdjustments, setAdjustments,
      getHistory, log, clearHistory, getMaster, setMaster,
      resetAll, subscribe, onExternalChange, announce, hasPeer
    };
  }

  /**
   * 브라우저용 기본 인스턴스.
   * storage 이벤트를 연결하고, 다른 탭이 있는지 주기적으로 알린다.
   */
  function browserStore(){
    let local = null;
    try {
      localStorage.setItem('dms.probe', '1');
      localStorage.removeItem('dms.probe');
      local = localStorage;
    } catch (e) { local = null; }   // 사생활 보호 모드 등에서 막힐 수 있다

    const s = createStore({session: sessionStorage, local});

    if (local && typeof window !== 'undefined'){
      window.addEventListener('storage', (ev) => {
        if (!ev.key || ev.key.indexOf('dms.') !== 0) return;
        s.onExternalChange(ev.key, ev.newValue);
      });
      s.announce();
      setInterval(() => s.announce(), 4000);
    }
    return s;
  }

  return { createStore, browserStore, KEYS };
});
