/* 기사·차량·코스 마스터. 발표용 공개본 — 기사 이름은 가명이다.
   브라우저(window.DMS_DATA)와 Node(module.exports) 양쪽에서 쓴다. */
(function(root, factory){
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DMS_DATA = api;
})(typeof self !== 'undefined' ? self : this, function(){

  const EMPS = [
    {name:"김가온", type:"고정", veh:"1123", base:"청주",   startDay:1},
    {name:"이나래", type:"고정", veh:"1175", base:"청주",   startDay:1},
    {name:"박다솜", type:"고정", veh:"5527", base:"인천",   startDay:1},
    {name:"최라온", type:"고정", veh:"5541", base:"인천",   startDay:1},
    {name:"정마루", type:"고정", veh:"5669", base:"인천",   startDay:1},
    {name:"강바름", type:"고정", veh:"5531", base:"인천",   startDay:1},
    {name:"조새봄", type:"고정", veh:"1085", base:"청주",   startDay:1},
    {name:"윤아름", type:"고정", veh:"1122", base:"청주",   startDay:1},
    {name:"장여울", type:"고정", veh:"1051", base:"청주",   startDay:1},
    {name:"임우람", type:"고정", veh:"5510", base:"청주",   startDay:1},
    {name:"한이든", type:"고정", veh:"1136", base:"청주",   startDay:1},
    {name:"오지안", type:"고정", veh:"5535", base:"청주",   startDay:13},
    {name:"서찬울", type:"대무", veh:null,   base:"청주",   startDay:1},
    {name:"신초롱", type:"대무", veh:null,   base:"청주",   startDay:1},
    {name:"권태오", type:"대무", veh:null,   base:"청주",   startDay:1},
    {name:"황푸름", type:"대무", veh:null,   base:"청주",   startDay:1},
    {name:"안하랑", type:"대무", veh:null,   base:"청주",   startDay:1},
    {name:"송한별", type:"대무", veh:null,   base:"청주",   startDay:1},
    {name:"류해솔", type:"대무", veh:null,   base:"인천",   startDay:1},
    {name:"전가람", type:"대무", veh:null,   base:"인천",   startDay:1},
    {name:"홍나린", type:"대무", veh:null,   base:"인천",   startDay:1},
    {name:"고다온", type:"대무", veh:null,   base:"북청주", startDay:1},
    {name:"문보람", type:"대무", veh:null,   base:"북청주", startDay:16}
  ];

  /* g = 순환 그룹, ii = 순환 초기 오프셋 */
  const VEHS = [
    {id:"1136",g:"A",ii:0},{id:"5535",g:"A",ii:1},{id:"5603",g:"A",ii:2},{id:"5692",g:"A",ii:3},
    {id:"1123",g:"B",ii:0},{id:"5510",g:"B",ii:1},{id:"1175",g:"B",ii:2},
    {id:"1051",g:"B",ii:3},{id:"1122",g:"B",ii:4},{id:"1085",g:"B",ii:5},
    {id:"5531",g:"C",ii:0},{id:"5527",g:"C",ii:1},{id:"5541",g:"C",ii:2},{id:"5669",g:"C",ii:3},
    {id:"1157",g:"D",ii:0}
  ];

  /* 코스는 제자리에 있고 차량이 하루에 한 칸씩 옮겨간다 */
  const COURSES = {
    A:[{id:"A-1",route:"청주→천안",diff:"중"},{id:"A-2",route:"천안→천안",diff:"하"},
       {id:"A-3",route:"천안→청주",diff:"중"},{id:"A-4",route:"청주→청주",diff:"하"}],
    B:[{id:"B-1",route:"청주→인천",diff:"상"},{id:"B-2",route:"인천→청주",diff:"중"},
       {id:"B-3",route:"청주→청주",diff:"하"},{id:"B-4",route:"청주→청주",diff:"하"},
       {id:"B-5",route:"청주→청주",diff:"하"},{id:"B-6",route:"청주→청주",diff:"하"}],
    C:[{id:"C-1",route:"인천→인천",diff:"하"},{id:"C-2",route:"인천→인천",diff:"하"},
       {id:"C-3",route:"인천→인천",diff:"하"},{id:"C-4",route:"인천→인천",diff:"하"}],
    D:[{id:"D-1",route:"북청주→인천",diff:"상"},{id:"D-2",route:"인천→청주",diff:"중"},
       {id:"D-3",route:"청주→북청주",diff:"중"}]
  };

  const GROUP_NAME = {A:"A루프", B:"B그룹", C:"C그룹", D:"D그룹"};

  const VEH_BY_ID = {};   VEHS.forEach(v => VEH_BY_ID[v.id] = v);
  const EMP_BY_NAME = {}; EMPS.forEach(e => EMP_BY_NAME[e.name] = e);

  /* ── 마스터 재정의 계층 ──
     EMPS 는 원본 그대로 둔다. 관리자가 거점·고정차량을 바꾸면 원본을 덮어쓰는 대신
     그 위에 얹은 "실효 명단"을 따로 만든다. 그래야 [원래대로 되돌리기] 가 가능하고,
     setOverrides({base:{},veh:{}}) 한 번으로 언제든 처음 상태로 돌아온다. */
  let _override = {base:{}, veh:{}};
  let _effective = EMPS.slice();

  /** 관리자가 바꾼 거점·고정차량을 얹는다 */
  function setOverrides(o){
    _override = {base:(o && o.base) || {}, veh:(o && o.veh) || {}};
    _effective = EMPS.map(e => Object.assign({}, e, {
      base: _override.base[e.name] || e.base,
      // veh 는 null(고정차량 뗌)도 뜻이 있는 값이라 undefined 인지로만 판단한다
      veh:  (_override.veh[e.name] !== undefined) ? _override.veh[e.name] : e.veh
    }));
    // EMP_BY_NAME 은 다른 모듈이 이미 참조를 들고 있으므로 새로 만들지 않고 제자리에서 갈아끼운다
    for (const k of Object.keys(EMP_BY_NAME)) delete EMP_BY_NAME[k];
    _effective.forEach(e => EMP_BY_NAME[e.name] = e);
  }
  /** 재정의가 얹힌 실효 명단. 배차 계산은 반드시 이걸 쓴다 */
  function emps(){ return _effective; }
  /** 지금 걸려 있는 재정의 내용 */
  function overrides(){ return _override; }

  /** 차량 veh 가 day 일에 도는 코스 */
  function courseAt(veh, day){
    const arr = COURSES[veh.g];
    return arr[(veh.ii + day - 1) % arr.length];
  }
  /** 차량번호로 그날 코스를 찾는다. 없는 차량이면 null */
  function courseOfVehicleId(vid, day){
    const v = VEH_BY_ID[vid];
    return v ? courseAt(v, day) : null;
  }
  /** "청주→인천" → ["청주","인천"] */
  function parseRoute(route){
    const p = route.split('→');
    if (p.length !== 2) throw new Error('경로 형식이 올바르지 않습니다: ' + route);
    return [p[0].trim(), p[1].trim()];
  }

  return { EMPS, VEHS, COURSES, GROUP_NAME, VEH_BY_ID, EMP_BY_NAME,
           setOverrides, emps, overrides,
           courseAt, courseOfVehicleId, parseRoute };
});
