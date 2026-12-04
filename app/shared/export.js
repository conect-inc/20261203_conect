/* 내보내기 (CSV · 엑셀 · JSON) — 외부 라이브러리를 쓰지 않는다.
 *
 * ── 왜 SheetJS(xlsx) 가 아니라 SpreadsheetML 2003 인가 ──────────────
 * 시연 환경에는 인터넷이 없다. CDN 을 못 부르고 npm 설치도 못 한다.
 * .xlsx 는 ZIP 컨테이너라 직접 만들려면 압축 구현까지 들고 와야 하지만,
 * SpreadsheetML 2003 은 그냥 XML 텍스트 한 덩어리다. 문자열로 만들어
 * 확장자만 .xls 로 저장하면 Excel 과 한셀이 그대로 연다.
 *   - 시트를 여러 장 담을 수 있다 (CSV 로는 불가능하다)
 *   - 숫자/문자 타입을 지정할 수 있다 (CSV 는 엑셀이 멋대로 해석한다)
 *   - 의존성이 0 이다
 * 나중에 누가 "xlsx 가 표준인데요" 하며 CDN <script> 를 다시 넣지 말 것.
 * 오프라인 시연에서 그 순간 내보내기 전체가 죽는다.
 *
 * 브라우저와 Node 양쪽에서 로드되도록 shared/rules.js 와 같은 UMD 로 감쌌다.
 * (브라우저는 window.DMS_EXPORT, Node 는 require 로 쓴다)
 *
 * ── rules.js 는 "선택적" 의존이다 ────────────────────────────────
 * 주최대 근로시간은 화면과 똑같이 ISO 주(월~일)로 세야 한다. 그 계산은
 * rules.js 에 있으므로 있으면 가져다 쓴다. 다만 없으면 못 쓰는 게 아니라
 * 옛 7일 블록 계산으로 물러난다 — 이 파일만 떼어다 쓰는 경우가 있어서다.
 */
(function(root, factory){
  const isNode = typeof module === 'object' && module.exports;
  /* Node 에서는 형제 모듈을 바로 집는다. 없어도 내보내기는 계속 돌아야 하므로 감싼다 */
  let rules = null;
  if (isNode){ try { rules = require('./rules.js'); } catch (e) { rules = null; } }
  const api = factory(root, rules);
  if (isNode) module.exports = api;
  else root.DMS_EXPORT = api;
})(typeof self !== 'undefined' ? self : this, function(root, NODE_RULES){

  /* U+FEFF. 소스에 날것으로 박아 두면 눈에 안 보여 편집기가 지워도 아무도
     모른다. 코드로 만들어 "여기 BOM 이 있다" 를 드러낸다. */
  const BOM = String.fromCharCode(0xFEFF);

  /* ── CSV ───────────────────────────────────────────────────────── */

  /** 쉼표·따옴표·줄바꿈이 든 셀만 감싼다. 안쪽 따옴표는 "" 로 두 번 쓴다 */
  function csvCell(v){
    const s = (v === null || v === undefined) ? '' : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /**
   * BOM 을 앞에 붙인다. 이게 없으면 엑셀이 UTF-8 을 못 알아보고 한글을
   * ANSI 로 읽어 깨뜨린다. 메모장에서는 멀쩡해 보여 원인을 찾기 어려우니
   * 절대 빼지 말 것. 줄바꿈은 \r\n — 엑셀이 기대하는 형식이다.
   */
  function toCsv(rows){
    return BOM + (rows || []).map(r => (r || []).map(csvCell).join(',')).join('\r\n');
  }

  /* ── SpreadsheetML 2003 (.xls) ─────────────────────────────────── */

  /**
   * XML 1.0 이 금지하는 제어문자를 턴다. 한 글자만 섞여도 엑셀이 파일 전체를
   * "읽을 수 없습니다" 로 거부하는데, 화면에는 안 보이는 문자라 원인을 못 찾는다.
   * 붙여넣기로 흘러든 쓰레기 문자를 여기서 막는다.
   * (허용: 탭 9, 개행 10, 복귀 13, 그리고 32 이상)
   */
  function stripCtrl(s){
    let out = '';
    for (let i = 0; i < s.length; i++){
      const code = s.charCodeAt(i);
      if (code === 9 || code === 10 || code === 13 || code >= 32) out += s.charAt(i);
    }
    return out;
  }

  /** XML 특수문자. 속성값에도 그대로 쓰므로 따옴표까지 벗어난다 */
  function esc(s){
    return stripCtrl(String(s))
      .replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  /** 엑셀 시트 이름 규칙: / \ : * ? [ ] 금지, 31자 제한. 어기면 파일이 안 열린다 */
  function sheetName(n){ return String(n).replace(/[\/\\:*?\[\]]/g, '-').slice(0, 31); }

  /**
   * SpreadsheetML 2003. .xls 로 저장하면 Excel·한셀이 그대로 연다.
   * sheets: [{name, rows:[[...]]}]
   * 숫자는 ss:Type="Number" 로 써야 엑셀에서 합계·정렬이 먹는다.
   * 문자로 쓰면 셀마다 "텍스트로 저장된 숫자" 경고가 붙는다.
   */
  function toSpreadsheetML(sheets){
    const body = (sheets || []).map(sh => {
      const rows = (sh.rows || []).map(r => '<Row>' + (r || []).map(c => {
        /* NaN·Infinity 는 XML 로 써 봐야 엑셀이 못 읽으므로 문자로 넘긴다 */
        const isNum = typeof c === 'number' && isFinite(c);
        return '<Cell><Data ss:Type="' + (isNum ? 'Number' : 'String') + '">'
             + (isNum ? c : esc(c === null || c === undefined ? '' : c)) + '</Data></Cell>';
      }).join('') + '</Row>').join('');
      return '<Worksheet ss:Name="' + esc(sheetName(sh.name)) + '"><Table>' + rows + '</Table></Worksheet>';
    }).join('');
    /* mso-application 처리 명령이 있어야 윈도우가 이 XML 을 엑셀로 연다 */
    return '<?xml version="1.0" encoding="UTF-8"?>\n'
      + '<?mso-application progid="Excel.Sheet"?>\n'
      + '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"'
      + ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'
      + body + '</Workbook>';
  }

  /* ── 주최대 근로시간 ───────────────────────────────────────────── */

  /** rules 노릇을 할 수 있는 물건인지. 이름만 맞고 알맹이가 없으면 안 받는다 */
  function usable(r){
    return (r && typeof r.maxWeeklyHours === 'function' && typeof r.isoWeekKey === 'function') ? r : null;
  }

  /**
   * 이 호출에서 쓸 rules 를 고른다.
   *   1) d.rules 를 명시적으로 넘겼으면 그대로 따른다. null 을 넘기면
   *      "폴백으로 계산해 달라"는 뜻이 된다 (테스트가 이 길로 폴백을 확인한다)
   *   2) 안 넘겼으면 Node 는 require 로 잡아 둔 것, 브라우저는 전역 DMS_RULES.
   *      전역은 지금 읽는다 — 로드 시점에 읽으면 export.js 가 rules.js 보다
   *      먼저 실린 페이지에서 영영 null 로 굳는다
   */
  function pickRules(d){
    if (Object.prototype.hasOwnProperty.call(d, 'rules')) return usable(d.rules);
    return usable(NODE_RULES) || usable(root && root.DMS_RULES);
  }

  /**
   * 근무일 목록 → 가장 많이 일한 주의 근로시간.
   *
   * rules 가 있으면 화면과 똑같이 ISO 주(월~일)로 센다. 없으면 옛 7일 블록으로
   * 물러난다. 7일 블록은 기간 첫날부터 7일씩 끊는 방식이라 첫날이 월요일이
   * 아닌 달에서는 화면과 값이 어긋난다. 2026년 4월(1일이 수요일)에서 실제로
   * 이렇게 벌어졌다 — 일~금 6일을 일한 사람이 화면에서는 50h(한도 52h 코앞),
   * 엑셀에서는 30h(넉넉함) 로 나왔다. 엑셀만 보고 판단하면 초과를 놓친다.
   * 그래서 폴백은 어디까지나 rules.js 를 못 구했을 때의 예비 수단이다.
   */
  function maxWeekHours(days, cfg, rules){
    if (rules) return rules.maxWeeklyHours(days, cfg);
    const byBlock = {};
    for (const day of days){
      const w = Math.floor((day - 1) / 7);
      byBlock[w] = (byBlock[w] || 0) + 1;
    }
    const counts = Object.keys(byBlock).map(k => byBlock[k]);
    return (counts.length ? Math.max(...counts) : 0) * cfg.maxDailyHours;
  }

  /* ── 스케줄 → 시트 5장 ─────────────────────────────────────────── */

  /**
   * 스케줄 한 벌을 시트 5장으로 만든다.
   * 한 장에 다 몰아넣으면 인쇄도 검토도 안 되므로 보는 사람 기준으로 쪼갠다.
   * d: {cfg, emps, empH, applications, history, rules?}
   */
  function scheduleSheets(d){
    const cfg = d.cfg, emps = d.emps || [], empH = d.empH || {};
    /* ISO 주차는 달력을 봐야 나온다. 기준 연·월이 없으면 계산할 길이 없으니
       그때만 폴백으로 간다 (store.getConfig() 는 기본값을 얹어 주므로 늘 있다) */
    const dated = isFinite(cfg.baseYear) && isFinite(cfg.baseMonth);
    const rules = dated ? pickRules(d) : null;
    /* 셀 값이 코스번호면 근무, 'x' 는 휴무, '-' 는 입사 전이다 */
    const isWork = (v) => !!v && v !== 'x' && v !== '-';
    const label = (v) => v === 'x' ? '휴무' : v === '-' ? '입사전' : (v || '');
    const dayCols = [];
    for (let x = 1; x <= cfg.totalDays; x++) dayCols.push(String(x));

    /* 1. 기사 스케줄 — 사람이 행, 날짜가 열. 근무표 원본 모양 그대로 */
    const s1 = [['기사','구분','거점','근무일','주최대(시간)'].concat(dayCols)];
    for (const e of emps){
      const row = empH[e.name] || [];
      /* 화면의 주최대 열과 같은 재료로 센다 — 근무한 날짜(1부터) 목록 */
      const worked = [];
      row.forEach((v, i) => { if (isWork(v)) worked.push(i + 1); });
      s1.push([e.name, e.type, e.base, worked.length, maxWeekHours(worked, cfg, rules)]
        .concat(dayCols.map((_, i) => label(row[i]))));
    }

    /* 2. 일자별 배차 — 날짜가 행. 정원 대비 인원을 하루 단위로 본다 */
    const s2 = [['날짜','배차 인원','정원','기사 · 차량']];
    for (let x = 1; x <= cfg.totalDays; x++){
      const list = [];
      for (const e of emps){
        const v = (empH[e.name] || [])[x-1];
        if (isWork(v)) list.push(e.name + '(' + v + ')');
      }
      s2.push([x, list.length, cfg.quota, list.join(', ')]);
    }

    /* 3. 신청 현황 — 신청 안 한 기사도 0 으로 남긴다. 빠진 사람이 보여야 한다 */
    const s3 = [['기사','신청 일수','신청한 날짜','사유']];
    for (const e of emps){
      const a = (d.applications || {})[e.name];
      s3.push([e.name, a ? a.days.length : 0,
               a ? a.days.join(', ') : '', a ? (a.reason || '') : '']);
    }

    /* 4. 변경 이력 — 나중에 "누가 언제 왜 바꿨나" 를 따질 때 쓴다 */
    const s4 = [['시각','종류','내용']];
    for (const h of (d.history || [])) s4.push([h.at, h.kind, h.message]);

    /* 5. 근무 기준 — 이 표가 어떤 설정에서 나왔는지 같이 남긴다.
       설정이 바뀐 뒤 옛 표를 보면 숫자의 근거를 알 수 없기 때문이다 */
    const s5 = [['항목','값'],
      ['하루 최대 근무시간', cfg.maxDailyHours],
      ['주 최대 근로시간', cfg.weeklyLimitHours],
      ['주 최대 근무일', cfg.maxWeeklyDays],
      ['연속 근무 상한', cfg.maxConsecutiveDays],
      ['하루 필요 인원', cfg.quota],
      ['계획 기간', cfg.totalDays]];

    return [
      {name:'기사 스케줄', rows:s1}, {name:'일자별 배차', rows:s2},
      {name:'신청 현황', rows:s3}, {name:'변경 이력', rows:s4}, {name:'근무 기준', rows:s5}
    ];
  }

  /* ── 내려받기 ──────────────────────────────────────────────────── */

  /**
   * 파일로 내려받는다. 성공하면 true.
   * 이 앱은 서버 없이 file:// 로도 열리는데, 그 환경에서는 브라우저가
   * blob: URL 을 다른 출처로 보고 막는 경우가 있다. 그때는 data: URI 로
   * 물러난다. data: 는 URL 길이 제한 탓에 큰 파일에서 잘릴 수 있어
   * 어디까지나 예비 수단이다 — 그래서 Blob 을 먼저 시도한다.
   */
  function download(filename, text, mime){
    const type = mime || 'application/octet-stream';
    /* 링크를 실제로 문서에 붙였다 눌러야 파이어폭스에서도 동작한다 */
    const click = (href) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };
    try {
      const blob = new Blob([text], {type: type + ';charset=utf-8'});
      const url = URL.createObjectURL(blob);
      click(url);
      /* 클릭 직후 revoke 하면 다운로드가 시작되기 전에 URL 이 사라진다 */
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      return true;
    } catch (e) {
      try {
        click('data:' + type + ';charset=utf-8,' + encodeURIComponent(text));
        return true;
      } catch (e2) { return false; }
    }
  }

  return { toCsv, toSpreadsheetML, scheduleSheets, download, csvCell, esc, sheetName };
});
