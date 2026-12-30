// 과제 탭 → 출석부(DB) 및 수료자 탭 자동 반영 (시트에 붙는 스크립트)
//
// 과제+소감문을 낸 사람의 결석(X)을 보충(과제)으로 바꾼다.
//
// ⚠️ '◎' 는 건드리지 않는다. 지난 기수 이수 표시이고, 그 주차에 과제 제출이
//    있다는 것은 '지난 기수에 그렇게 이수했다' 는 뜻이다 — 근거가 아니라 내력이다.
//    자세한 이유는 htaShouldReplace_ 주석에 있다.
// 폼 제출(onFormSubmit)과 수기 입력(onEdit) 둘 다에서 돈다.
//
// ⚠️ 이 파일을 고쳐도 웹앱 재배포는 필요 없다. 트리거가 저장된 코드를 그대로 부른다.
//    (재배포가 필요한 것은 doGet/doPost 뿐이다)
//
// 핵심 변경 (v41):
//   - **마지막으로 수료한 기수까지 낸 과제만 뺀다** (2026-12-30 사용자). v40 은 수료한 적이 있으면 지난 기수 과제를
//     전부 뺐다. 그러면 3기에 수료하고 4기에 다시 듣다가 미수료로 5기에 넘어온 분은 4기 과제까지 빠진다 —
//     수료할 때까지는 몇 기수에 걸쳐도 한 과정이다 (htaSkipDone_ · htaCourseFrom_).
//   - 직전 기수 탭에 적는 늦은 과제도 같은 규칙으로 가른다.
//     DB 판정도 같은 규칙이다 (supabase/views.sql 의 v_creditable_homework).
//
// 핵심 변경 (v40):
//   - 이미 수료한 과정의 과제로 이번 기수의 결석을 바꾸지 않는다. 과제 탭은 기수를 넘어 쌓이므로, 안 가르면
//     4기에 결석(X)한 주차가 3기에 낸 과제로 '과제' 가 된다. 이어 듣는 분(수료 전)은 지난 기수 과제도 반영한다.
//       지난 기수 제출   첫 수업 7일 전보다 먼저 냈거나, 날짜 칸에 '3기' 처럼 앞 기수가 적힌 것 (htaIsPastWork_)
//       수료             앞 기수의 '수료자' · '미수료자' 탭에서 '수료' 칸이 O (htaDoneIn_)
//
// 핵심 변경 (v39):
//   - **직전 기수의 수료자 탭까지는 늦은 과제를 받는다** (2026-12-26 사용자 결정: '4기 뒤에도 받기').
//     v38 만으로는 출석부(DB) 를 4기로 바꾸는 순간 수료자(3기) 가 닫혀, 4기에 등록하지 않은
//     3기 △·X 가 늦게 낸 과제가 어느 탭에도 안 들어갔다.
//   - 단 **지금 기수 명단에 없는 사람만**. 4기에 이어 듣는 사람의 과제는 4기에만 적는다 —
//     3기 탭까지 바꾸면 끝난 기수의 수료 표식(수식)이 뒤집힌다 (htaRostersFor_).
//   - 2기까지는 닫혀 있다 (HTA_LATE_FROM_COHORT). 지금은 직전 기수가 2기라, 이 줄이 없으면
//     고치지 않기로 한 수료자(2기) 가 다시 열린다.
//
// 핵심 변경 (v38):
//   - 지난 기수의 수료자 탭은 고치지 않는다 (htaLoadRosters_ · htaSameCohort_).
//     수료자 탭의 날짜 열이 '출석부(DB)' 날짜와 절반 이상 겹칠 때만 고친다 — 동기화의
//     기수 검사와 같은 기준. 2026-12-26: 출석부(DB) 8/09~12/13 · 수료자(3기) 같음 ·
//     수료자(2기) 3/15~7/05 (0개 겹침) → 2기 탭은 건너뛴다 (사용자 결정).
//     탭 이름의 숫자로 가리지 않는 이유: 4기로 바뀌면 3기 탭이 '지난 기수' 가 되는데,
//     이름으로 정해 두면 그때 또 손으로 고쳐야 한다. 날짜는 출석부(DB)를 4기로 바꾸는 순간 따라간다.
//   - 지난 기수 탭은 위 12줄만 읽고 넘어간다 (예전엔 과제가 들어올 때마다 탭 전체를 읽었다).
//   - 미리보기 · 일괄 반영 보고에 '건너뛴 지난 기수 탭' 줄이 나온다.
//
// 핵심 변경 (v37):
//   - '출석부(DB)' 외에 이름에 '수료자'가 포함된 모든 탭에도 자동 반영 (htaGetTargetSheets_ — v38 에서 htaLoadRosters_).
//     명단에서 빠진 사람(수료자 탭으로 옮겨진 사람)의 과제도 그 탭에서 '과제' 로 바뀐다.
//     예전에는 사람이 수료자 탭을 손으로 고쳤고, 3기 마감 때 그렇게 고친 칸이 37칸이었다.
//   - ⚠️ 이 판은 시트에서 먼저 고쳐 쓰고 있던 것을 저장소로 들여왔다 (2026-12-26).
//     연결 점검이 v36 을 기대하고 있어 '다시 붙여넣을 파일' 경고가 떴었다.
//   - DB 로 올라가는 것은 여전히 '출석부(DB)' 탭뿐이다 (pushAttendanceToDb · 동기화).
//     수료자 탭의 '과제' 는 시트에만 남는다 — 기수 마감 때 cohort_results 를 기록하며 읽는다.
//
// 핵심 변경 (v36):
//   - 버전 상수(HTA_VERSION) — 시트 메뉴 PLC → 연결 점검 첫 줄에 나온다.
//
// 핵심 변경 (v35):
//   - 과제 아이디에 번호가 없으면 같은 줄 연락처 뒤 4자리로 보완한다 (htaHomeworkId_).
//   - 출석부 머리글을 위 10줄까지 찾는다 (예전 6줄).
//   - 아이디 정형화 폴백에 자모 합치기(NFC).
//
// 핵심 변경 (v34):
//   - 교제·나눔 번호를 남긴다 (나눔1 · 나눔2). 번호 없는 '교리교육 나눔 소감문' 은
//     첫 번째 나눔으로 간다.
//
// 핵심 변경 (v33):
//   - '◎' 를 '과제' 로 바꾸지 않는다 (htaShouldReplace_ 주석 참고).
//   - 13~16강은 성경적대화1~4 다 (htaLectureKey_).
//
// ── '과제' 는 출석으로 인정된다 ────────────────────────────────────────────
//
//   supabase/views.sql 에서
//     credited = present_count + least(결석이면서 과제 제출한 주차, 3)
//   이므로 '과제' 주차는 **수료 조건에 그대로 들어간다.** 다만 최대 3회다.
//
//   그러면 왜 '◎' 가 아니라 따로 두는가 —
//   '◎' 는 present 로 세어져 그 3회 한도를 **아예 안 거친다.** 예전에 이
//   스크립트가 '◎' 를 찍고 있어서, 여섯 번을 과제로 메워도 '관리자확인' 조차
//   뜨지 않았다. 게다가 '◎' 는 원래 '지난 기수 이수 이월' 의 표시라
//   한 글자가 두 뜻을 겸했고, 코드가 둘을 가릴 방법이 없었다.
//
//   '과제' 로 적으면 is_absent() 가 X 와 같이 잡아 3회 한도를 태우고,
//   인정 여부는 글자가 아니라 homework_submissions 가 정한다.
//   결과는 같은 '출석 인정' 이되 규정대로 세어진다.
//
//   ⚠️ 이 값이 DB 까지 가려면 Supabase 의 views.sql · rpc_attendance.sql 과
//      dbPull.js 의 PLC_PUSH_ALLOWED 가 '과제' 를 알아야 한다.
//      셋 중 하나라도 옛것이면 그 칸이 조용히 건너뛰어진다.
//
// ── 시트 배치는 찾아서 쓴다 ────────────────────────────────────────────────
//
//   열 번호를 박아 두지 않는다. doGet.js 가 헤더 글자로 찾아내는 것과 같은
//   규칙을 쓴다. 한동안 이 스크립트는 과제 탭 아이디를 C열로 고정해 두었는데
//   doGet.js 의 주석은 B열이라고 적고 있었다 — 둘 중 하나는 틀린 것이고,
//   틀린 쪽으로 쓰면 아무 오류 없이 엉뚱한 사람의 칸이 바뀐다.
//   열을 하나 끼워 넣는 것만으로 그렇게 된다. 그래서 찾아서 쓴다.

var HTA_VERSION = 41;   // 머리말의 '핵심 변경' 과 같이 올린다
                        // ⚠️ 올리면 dbPull.js 의 PLC_SHEET_EXPECTED 도 같이 올린다

var HTA_STATUS_MAKEUP    = '과제';
var HTA_TAB_HOMEWORK     = '과제';
var HTA_TAB_ROSTER       = '출석부(DB)';
var HTA_TAB_GRADUATE_KEY = '수료자'; // 이름에 이 글자가 든 탭도 대상 — 단 지금 기수와 직전 기수만 (htaLoadRosters_)
var HTA_LATE_FROM_COHORT = 3;        // 늦은 과제를 받는 가장 이른 기수. 2기까지는 닫힘 (2026-12-26 사용자 결정)
var HTA_EARLY_DAYS       = 7;        // 첫 수업 며칠 전부터 낸 것을 이번 기수 과제로 보나 (sync-sheet-to-db.mjs 의 HOMEWORK_EARLY_DAYS 와 같다)
var HTA_PEEK_ROWS        = 12;       // 수료자 탭은 이만큼만 먼저 읽어 기수를 가린다 (머리글은 위 10줄 안)

// ============================================================================
// 아이디 정형화
// ============================================================================
/**
 * doGet.js 의 plcNormalizeId_ 와 같은 규칙을 쓴다 — 한 프로젝트 안에서 아이디를
 * 두 가지 규칙으로 다듬으면 반드시 어긋난다. 과제 탭 아이디는 손입력과 폼이
 * 섞여 '김도현 5326' · '김도현-5326' · '김도현(5326)' · '김도현５３２６' 처럼
 * 들어오는데, 공백만 지우던 옛 규칙은 기호가 붙은 건을 못 맞췄다.
 *
 * 소문자 변환은 남긴다. 이 함수는 시트끼리만 대조하므로(DB 아이디를 만들지
 * 않는다) 양쪽에 똑같이 걸리는 한 안전하고, 영문 이름의 대소문자를 흡수한다.
 */
function normalizeString(str) {
  if (!str) return "";
  if (typeof plcNormalizeId_ === "function") {
    return plcNormalizeId_(str).toLowerCase();
  }
  // doGet.js 가 없는 프로젝트를 위한 폴백 (같은 규칙을 그대로 적는다)
  var s = String(str);
  if (s.normalize) s = s.normalize("NFC");   // 풀린 자모 → 한 글자
  return s
    .replace(/[０-９]/g, function (d) {
      return String.fromCharCode(d.charCodeAt(0) - 0xFEE0);
    })
    .replace(/[^0-9A-Za-z가-힣]/g, "")
    .toLowerCase();
}

// ============================================================================
// 시트 배치 찾기
// ============================================================================

/** 과제 탭의 열 위치. doGet.js 의 과제 탭 파싱과 같은 규칙이다. */
function htaFindHomeworkCols_(header) {
  var out = { id: -1, lecture: -1, type: -1, phone: -1, time: -1 };
  for (var k = 0; k < header.length; k++) {
    var lh = String(header[k] || '').trim().toLowerCase();
    if (lh === "아이디" || lh === "id") out.id = k;
    else if (lh.indexOf("연락처") !== -1 && out.phone === -1) out.phone = k;
    else if ((lh === "타임스탬프" || lh.indexOf("timestamp") !== -1) && out.time === -1) out.time = k;
    else if (lh.indexOf("몇 강") !== -1 || lh === "강") out.lecture = k;
    else if (lh.indexOf("어떤 과제") !== -1 || lh === "과제유형") out.type = k;
  }
  return out;
}

/**
 * 과제 한 줄의 아이디. 번호 없이 이름만 적었으면 같은 줄 '연락처' 뒤 4자리를 붙인다.
 * 그대로 두면 명단과 짝이 안 맞아 그 사람의 과제가 조용히 버려진다.
 * ⚠️ doGet.js 의 plcHomeworkId_ 와 같은 규칙이다 (여기는 소문자 — normalizeString).
 */
function htaHomeworkId_(rowVals, cols) {
  var id = normalizeString(rowVals[cols.id]);
  if (!id || /\d{4}$/.test(id) || cols.phone === -1) return id;
  var tail = String(rowVals[cols.phone] == null ? '' : rowVals[cols.phone]).replace(/[^0-9]/g, '').slice(-4);
  return tail.length === 4 ? id + tail : id;
}

/** 'MM/DD' · 날짜값 · '2026. 9. 6' 을 날짜 헤더로 본다 (강의명 행을 고를 때 쓴다) */
function htaIsDateHeader_(v) {
  if (v instanceof Date) return true;
  var s = String(v || '').trim();
  return /^\d{1,2}[\/.\-]\d{1,2}$/.test(s) ||
         /^\d{4}[.\/\-]\s*\d{1,2}[.\/\-]\s*\d{1,2}\.?$/.test(s);
}

/** 강의명처럼 보이는가 (doGet.js 의 looksLikeSessionName 과 같은 규칙) */
function htaLooksLikeSessionName_(v) {
  var t = String(v || '').trim();
  return /^교리\s*\d+/.test(t) || /^성경적대화\s*\d+/.test(t) || /^대화\s*\d+/.test(t)
      || /^교제/.test(t) || /^교재/.test(t) || /^나눔/.test(t);
}

/**
 * 출석부(DB) 의 구조를 읽는다.
 *   headerRow  'id' 가 있는 행 (0-based)
 *   idIdx      그 행에서 'id' 열
 *   firstRow   데이터 시작 행 = headerRow + 1
 *   lecRow     강의명 행 — 헤더 행 위쪽에서, 날짜 열에 강의명이 둘 이상 있는 행
 *
 * 하나라도 못 찾으면 null 을 돌려준다. 짐작해서 쓰지 않는다 —
 * 틀린 자리에 쓰면 아무 오류 없이 남의 출결이 바뀐다.
 */
function htaReadRosterLayout_(dbData) {
  var headerRow = -1, idIdx = -1;
  for (var i = 0; i < Math.min(10, dbData.length) && headerRow === -1; i++) {   // 위 10줄
    for (var c = 0; c < dbData[i].length; c++) {
      if (String(dbData[i][c] || '').trim().toLowerCase() === 'id') {
        headerRow = i; idIdx = c; break;
      }
    }
  }
  if (headerRow === -1) return null;

  var header = dbData[headerRow];
  var lecRow = -1;
  for (var nr = headerRow - 1; nr >= 0 && lecRow === -1; nr--) {
    var hits = 0;
    for (var nc = 0; nc < header.length; nc++) {
      if (htaIsDateHeader_(header[nc]) && htaLooksLikeSessionName_(dbData[nr][nc])) hits++;
    }
    if (hits >= 2) lecRow = nr;
  }
  if (lecRow === -1) return null;

  return { headerRow: headerRow, idIdx: idIdx, firstRow: headerRow + 1, lecRow: lecRow };
}

/** 아이디 → 시트 행번호(1-based) */
function htaIdRowMap_(dbData, layout) {
  var map = {};
  for (var i = layout.firstRow; i < dbData.length; i++) {
    var nId = normalizeString(dbData[i][layout.idIdx]);
    if (nId) map[nId] = i + 1;
  }
  return map;
}

/** 강의명 → 시트 열번호(1-based) */
function htaLectureColMap_(dbData, layout) {
  var map = {};
  var row = dbData[layout.lecRow];
  for (var j = 0; j < row.length; j++) {
    var lec = String(row[j] || '').trim();
    if (lec) map[lec] = j + 1;
  }
  // 과제 폼은 번호 없이 '나눔' 으로 적는데 시트는 나눔1 · 나눔2 다 (한 기수에 두 번).
  // 번호 없는 것은 첫 번째로 — 앱·동기화와 같은 규칙이다.
  ['교제', '나눔'].forEach(function (base) {
    if (!map[base] && map[base + '1']) map[base] = map[base + '1'];
  });
  return map;
}

/**
 * 강의명 → 출석부 강의명 행의 값. '9강 …' → '교리9', '13강 …' → '성경적대화1'.
 *
 * htaLectureColMap_ 이 시트의 강의명을 **날것 그대로** 키로 쓰므로,
 * 여기서 시트에 적힌 말(교리N · 성경적대화N · 교제 · 나눔)을 그대로 만들어야 한다.
 *
 * ⚠️ 과제 폼은 '13강' 처럼 1~16 통합 번호를 쓰는데 커리큘럼에 교리13~16 은 없다.
 *    13강부터는 성경적대화1~4 다. 한때 (\d+)강 을 전부 '교리N' 으로 붙여
 *    13~16강 과제가 어느 열도 못 찾고 조용히 건너뛰어졌다.
 *    같은 버그가 sync-sheet-to-db.mjs · attendance-matrix.js 에도 있었다 —
 *    같은 규칙이 네 곳에 살고 있다.
 *
 * ⚠️ 강 수가 바뀌면 sync-sheet-to-db.mjs 의 DOCTRINE_COUNT · DIALOG_COUNT 와
 *    아래 두 상수를 **같이** 고친다. GAS 는 저장소에서 가져올 수 없어 어쩔 수 없다.
 */
var HTA_DOCTRINE_COUNT = 12;   // 교리1~12
var HTA_DIALOG_COUNT   = 4;    // 성경적대화1~4

function htaLectureKey_(raw) {
  var s = String(raw || '').trim();
  // '성경적비폭력대화1' 도 받는다 — 과제 폼이 쓰는 이름이다
  var m = s.match(/^성경적(?:비폭력)?대화\s*(\d+)/) || s.match(/^대화\s*(\d+)/);
  if (m) return '성경적대화' + m[1];
  m = s.match(/(\d+)\s*강/) || s.match(/^교리\s*(\d+)/);
  if (m) {
    var n = parseInt(m[1], 10);
    if (n >= 1 && n <= HTA_DOCTRINE_COUNT) return '교리' + n;
    if (n <= HTA_DOCTRINE_COUNT + HTA_DIALOG_COUNT) {
      return '성경적대화' + (n - HTA_DOCTRINE_COUNT);
    }
    return '교리' + n;   // 범위 밖 — 열을 못 찾아 unmatched 로 샌다 (조용히 바꾸지 않는다)
  }
  // 교제·나눔 은 번호를 남긴다 (시트의 나눔1 · 나눔2). 번호가 없으면 htaLectureColMap_ 이 첫 번째로 보낸다
  m = s.match(/^(?:교제|교재)\s*(\d+)/);
  if (m) return '교제' + m[1];
  if (/^교제/.test(s) || /^교재/.test(s)) return '교제';
  // '교리교육 나눔 소감문' 처럼 앞에 말이 붙어도 받는다.
  // 위의 번호 갈래가 먼저 걸리므로 '5강 나눔의 기쁨' 같은 제목은 여기로 안 샌다.
  m = s.match(/나눔\s*(\d+)/);
  if (m) return '나눔' + m[1];
  if (/나눔/.test(s)) return '나눔';
  return s;
}

/** 과제유형이 보충 인정 대상인가 — 과제와 소감문을 둘 다 낸 것만 */
function htaIsMakeup_(assignment) {
  return String(assignment || '').indexOf('과제+소감문') !== -1;
}

/**
 * 이 칸을 '과제' 로 바꿔야 하는가.
 *
 * X   결석. 근거가 있으면 보충으로 바꾼다
 * ◎   **건드리지 않는다.** 지난 기수 이수 표시다 (아래 참고)
 * O   이미 출석. 안 건드린다
 * 과제 이미 보충으로 적혀 있다
 * 빈칸 아직 안 찍었을 뿐 결석이 아니다. 그 주차 출석체크를 하면 X 로 채워진다
 *
 * ── '◎' 를 왜 뺐나 ────────────────────────────────────────────────────
 *
 * 한때 이 함수는 '◎' 도 바꿨다. '◎' 하나가 '이월' 과 '과제 대체' 를 겸하던
 * 시절, 옛 자동화가 찍어 둔 '◎' 를 '과제' 로 옮겨 3회 한도를 태우게 하는
 * **일회성 정리**였다. 그 정리는 2026-09-03 에 17칸을 바꿔 끝났다.
 *
 * 그 뒤 전제가 둘 바뀌어 같은 규칙이 정반대로 해로워졌다.
 *
 *   1. 이월 스크립트(carry-over-attendance.mjs)가 '◎' 를 찍는다
 *   2. 과제가 기수를 넘어 매칭된다. 그런데 이월 스크립트는 "지난 기수에
 *      결석했지만 과제로 인정받은 주차도 이수로 친다" 며 그런 주차에도 '◎' 를 찍는다
 *
 * 그래서 이제 **정당한 '◎' 일수록 과제+소감문 제출이 딸려 있다.** 그걸 근거로
 * 보고 '과제' 로 바꾸면, 이미 이수한 주차를 결석으로 되돌리고 그 사람의 보충
 * 한도까지 태운다. 두 스크립트가 서로 싸우게 된다 —
 * 이월은 X·과제 → ◎ 로 되돌리고 이쪽은 ◎ → 과제 로 민다.
 *
 * 실제로 한 사람(이월 ◎ 7칸 + 지난 기수 과제+소감문)에게 돌리면
 * credited 14/16 이 7/16 으로 떨어졌을 상황이었다.
 *
 * '◎' 가 잘못 적힌 것을 고쳐야 하면 시트에서 손으로 고친다. 자동으로 밀지 않는다.
 */
function htaShouldReplace_(current) {
  var v = String(current || '').trim();
  return v === 'X' || v === 'x';
}

/**
 * 결과를 사람에게 알린다.
 *
 * getUi().alert() 만 쓰면 **편집기에서 ▶ 로 돌렸을 때 그대로 멈춰 있는다.**
 * 대화상자는 스프레드시트 탭에 떠야 하는데 편집기에는 띄울 자리가 없어서,
 * 무한 루프처럼 계속 '실행 중' 으로 보인다. 실제로 그렇게 한참 기다린 적이 있다.
 *
 * 그래서 로그를 먼저 남기고, 대화상자는 되면 띄운다.
 * 편집기에서 돌렸으면 실행 기록에, 시트 메뉴에서 눌렀으면 창으로 보인다.
 */
function htaTell_(msg) {
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* UI 없는 자리 */ }
  return msg;
}

// ============================================================================
// 반영할 탭 고르기 — 출석부(DB) + 지금 기수의 수료자 탭 + 직전 기수의 수료자 탭(늦은 과제)
// ============================================================================
//
// 수료자 탭은 기수마다 하나씩 남는다 (수료자(2기) · 수료자(3기) …). 과제 탭은 기수를 넘어
// 쌓이고 사람도 기수를 넘어 이어 들으므로, 이름에 '수료자' 만 보고 다 고치면 끝난 기수의
// 탭이 지금 낸 과제로 계속 바뀐다. 그 기수의 결과는 이미 cohort_results 에 기록돼 있어
// 탭만 바뀌고 DB 는 따라가지 않는다 — 둘이 어긋난다.
//
// 그래서 날짜로 가린다. 출석부(DB) 는 늘 지금 기수다. 수료자 탭의 날짜 열이 그 날짜와
// 절반 이상 겹치면 지금 기수의 탭이다 (동기화의 기수 검사 plcSheetMatchesCohort_ 와 같은 기준).
// 날짜는 월/일로 대조하되, 양쪽 다 날짜값이라 연도가 있으면 연도까지 맞아야 한다 —
// 한 해 뒤 같은 달에 도는 기수가 지난해 탭과 겹치지 않게.
//
// 직전 기수의 탭은 늦은 과제를 받으려고 열어 둔다 (v39). 어느 탭이 직전 기수인지는 탭 이름의
// 숫자로 안다 — 지금 기수의 수료자 탭이 있으면 그보다 하나 앞, 아직 없으면(기수를 막 바꾼 때)
// 숫자가 가장 큰 것. 그 탭은 지금 기수 명단에 없는 사람에게만 쓴다 (htaRostersFor_).

/** 날짜 머리글 → { md: '8/9', y: '2026' 또는 '' } (못 읽으면 null) */
function htaDateKey_(v, tz) {
  var y = '', m, d, r;
  if (v instanceof Date) {
    if (tz && typeof Utilities !== 'undefined') {
      var p = Utilities.formatDate(v, tz, 'yyyy/M/d').split('/');
      y = p[0]; m = +p[1]; d = +p[2];
    } else {
      y = String(v.getFullYear()); m = v.getMonth() + 1; d = v.getDate();
    }
  } else {
    var s = String(v || '').trim();
    if ((r = s.match(/^(\d{4})[.\/\-]\s*(\d{1,2})[.\/\-]\s*(\d{1,2})/))) { y = r[1]; m = +r[2]; d = +r[3]; }
    else if ((r = s.match(/^(\d{1,2})[\/.\-](\d{1,2})$/))) { m = +r[1]; d = +r[2]; }
    else return null;
  }
  return { md: m + '/' + d, y: y };
}

/** 머리글 줄의 날짜들 */
function htaDateKeys_(data, layout, tz) {
  var out = [];
  var header = data[layout.headerRow];
  for (var c = 0; c < header.length; c++) {
    if (!htaIsDateHeader_(header[c])) continue;
    var k = htaDateKey_(header[c], tz);
    if (k) out.push(k);
  }
  return out;
}

/** keys 가 ref(출석부(DB) 날짜)와 절반 이상 겹치는가 → { ok, hit, total } */
function htaSameCohort_(refKeys, keys) {
  var ref = {};
  for (var i = 0; i < refKeys.length; i++) {
    (ref[refKeys[i].md] = ref[refKeys[i].md] || []).push(refKeys[i].y);
  }
  var hit = 0;
  for (var j = 0; j < keys.length; j++) {
    var years = ref[keys[j].md];
    if (!years) continue;
    for (var t = 0; t < years.length; t++) {
      if (!years[t] || !keys[j].y || years[t] === keys[j].y) { hit++; break; }
    }
  }
  return { ok: keys.length > 0 && hit * 2 >= keys.length, hit: hit, total: keys.length };
}

/** '수료자(3기)' → 3 (숫자가 없으면 0) */
function htaCohortNo_(name) {
  var m = String(name || '').match(/(\d+)\s*기/);
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * 이 사람의 과제를 적을 탭들.
 * 지금 기수 명단(출석부(DB) · 지금 기수 수료자 탭)에 있으면 거기에만 적는다.
 * 거기 없고 직전 기수 탭에만 있으면 늦은 과제로 보고 그 탭에 적는다.
 */
function htaRostersFor_(rosters, hwId) {
  var now = [], prev = [];
  for (var i = 0; i < rosters.length; i++) {
    if (!rosters[i].idToRowMap[hwId]) continue;
    (rosters[i].isPrev ? prev : now).push(rosters[i]);
  }
  return now.length ? now : prev;
}

// ── 지난 기수에 낸 과제인가 · 이미 수료한 과정의 과제인가 (v40 · v41) ─────────

/**
 * 이번 기수 과제로 치기 시작하는 날 ('2026-12-27' = 첫 수업 7일 전). 모르면 ''.
 * 머리글에는 연도가 없다. 일정 전체를 작년 · 올해 · 내년에 놓아 보고 오늘과 가장 가까운 쪽을 쓴다
 * (archiveAttendance.js 의 arcLatestSession_ 과 같은 규칙). 안에서 12월 → 1월이면 거기서부터 다음 해다.
 * checkHomeworkIds.js 도 이 함수를 쓴다.
 */
function htaHomeworkFrom_(headerRow) {
  var today = new Date(), days = [];
  for (var c = 0; c < headerRow.length; c++) {
    var v = headerRow[c];
    var m = v instanceof Date ? [0, v.getMonth() + 1, v.getDate()] : String(v || '').trim().match(/^(\d{1,2})[\/.\-](\d{1,2})$/);
    if (m) days.push([Number(m[1]), Number(m[2])]);
  }
  if (!days.length) return '';
  var best = null;
  [today.getFullYear(), today.getFullYear() - 1, today.getFullYear() + 1].forEach(function (first) {
    var y = first, prev = 0, last = null;
    days.forEach(function (d) {
      if (prev - d[0] > 6) y++;
      prev = d[0];
      last = new Date(y, d[0] - 1, d[1]);
    });
    var away = Math.max(0, new Date(first, days[0][0] - 1, days[0][1]) - today, today - last);
    if (!best || away < best.away) best = { away: away, year: first };
  });
  return htaIso_(new Date(best.year, days[0][0] - 1, days[0][1] - HTA_EARLY_DAYS));
}

function htaIso_(d) {
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}

/**
 * 과제 탭의 날짜 칸이 지난 기수를 가리키는가.
 *   날짜 · '2026. 12. 9 오후 …' · '261209'  →  from 보다 먼저인가
 *   '3기'                                    →  지금 기수보다 앞인가
 *   빈칸 · 못 읽는 값                         →  이번 기수로 본다 (담당자가 받아 손으로 적은 것. 동기화와 같다)
 */
function htaIsPastWork_(when, from, nowNo) {
  var s = String(when == null ? '' : when).trim(), m, iso = '';
  if (when instanceof Date) iso = htaIso_(when);
  else if ((m = s.match(/^(\d+)\s*기$/))) return !!nowNo && parseInt(m[1], 10) < nowNo;
  else if ((m = s.match(/^(20\d{2})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})/)) ||
           (m = s.match(/^(20\d{2})(\d{2})(\d{2})$/)) || (m = s.match(/^([23]\d)(\d{2})(\d{2})$/))) {
    iso = (m[1].length === 2 ? '20' + m[1] : m[1]) + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  }
  return !!iso && !!from && iso < from;
}

/**
 * 앞 기수들에 수료한 분들 { 아이디: [수료한 기수 번호] }.
 * '수료자(N기)' · '미수료자(N기)' 탭에서 '수료' 칸이 O 인 사람. 지난 기수 과제로 칸을 바꾸려는
 * 때에만 부른다 (폼 제출마다 탭을 더 읽지 않게). 한 번 읽으면 loaded 에 남겨 둔다.
 */
function htaDoneIn_(loaded) {
  if (loaded.done) return loaded.done;
  var done = loaded.done = {};
  loaded.past.forEach(function (t) {
    if (!t.no || (loaded.nowNo && t.no >= loaded.nowNo)) return;
    var head = t.peek[t.layout.headerRow], doneCol = -1;
    for (var c = 0; c < head.length && doneCol === -1; c++) {
      if (String(head[c] || '').replace(/\s/g, '') === '수료') doneCol = c;
    }
    var first = t.layout.firstRow + 1, n = t.sheet.getLastRow() - first + 1;
    if (doneCol === -1 || n < 1) return;
    var ids = t.sheet.getRange(first, t.layout.idIdx + 1, n, 1).getValues();
    var marks = t.sheet.getRange(first, doneCol + 1, n, 1).getValues();
    for (var i = 0; i < n; i++) {
      var id = normalizeString(ids[i][0]);
      if (id && String(marks[i][0]).trim().toUpperCase() === 'O') (done[id] = done[id] || []).push(t.no);
    }
  });
  return done;
}

/**
 * doneNo 기에 수료한 분의 새 과정이 시작된 때 → { from: 날짜, no: 기수 }. 이보다 앞에 낸 것은 끝난 과정의 과제다.
 * 다음 기수(doneNo + 1)의 첫 수업 7일 전이다. 지난 기수 탭의 머리글에는 연도가 없어, 지금 기수에서 한 기수씩
 * 거슬러 가며 '그다음 기수보다 앞서는 가장 가까운 해' 로 정한다. 탭이 없으면 읽을 수 있는 데까지만 연다 —
 * 짐작해서 인정하지 않는다 (판정은 DB 가 하므로 시트의 X 가 남을 뿐이다).
 */
function htaCourseFrom_(loaded, doneNo) {
  var out = { from: loaded.from, no: loaded.nowNo };
  while (out.no - 1 > doneNo) {
    var tab = null;
    for (var i = 0; i < loaded.past.length && !tab; i++) if (loaded.past[i].no === out.no - 1) tab = loaded.past[i];
    var first = tab ? htaDateKeys_(tab.peek, tab.layout, '')[0] : null;
    if (!first || !out.from) break;
    var md = first.md.split('/'), y = parseInt(out.from.slice(0, 4), 10);
    var iso = htaIso_(new Date(y, md[0] - 1, md[1] - HTA_EARLY_DAYS));
    if (iso >= out.from) iso = htaIso_(new Date(y - 1, md[0] - 1, md[1] - HTA_EARLY_DAYS));
    out = { from: iso, no: out.no - 1 };
  }
  return out;
}

/** 이 제출로 이 탭의 칸을 바꾸면 안 되는가 — 이미 수료한 과정에서 낸 것 (수료한 뒤에 낸 것은 몇 기수 전이라도 센다) */
function htaSkipDone_(loaded, roster, hwId, when) {
  if (!htaIsPastWork_(when, loaded.from, loaded.nowNo)) return false;
  var rosterNo = loaded.nowNo - (roster.isPrev ? 1 : 0), last = 0;
  (htaDoneIn_(loaded)[hwId] || []).forEach(function (no) { if (no < rosterNo) last = Math.max(last, no); });
  if (!last) return false;
  var course = htaCourseFrom_(loaded, last);
  return htaIsPastWork_(when, course.from, course.no);
}

function htaMakeRoster_(sheet, data, layout, isPrev) {
  return {
    isPrev: !!isPrev,
    sheet: sheet,
    name: sheet.getName(),
    data: data,
    idToRowMap: htaIdRowMap_(data, layout),
    lectureToColMap: htaLectureColMap_(data, layout),
    count: 0
  };
}

/**
 * 반영할 탭을 읽는다.
 *   rosters  — 고칠 탭 (출석부(DB) 가 맨 앞, 직전 기수 탭은 isPrev)
 *   skipped  — 구조('id' 행 · 강의명 행)를 못 읽어 건너뛴 탭
 *   oldTabs  — 지난 기수라 건너뛴 탭 ('수료자(2기) (날짜 0/19 겹침)')
 *   warns    — 사람이 고쳐야 할 것 (새 수료자 탭을 복사해 만들고 날짜를 안 고친 것)
 *   from · nowNo · past — 이번 기수 과제로 치는 첫날 · 지금 기수 번호 · 앞 기수 탭들 (htaSkipDone_ 이 쓴다)
 * 출석부(DB) 를 못 읽으면 기수를 가릴 수 없으므로 수료자 탭도 전부 건너뛴다 — 짐작해서 고치지 않는다.
 */
function htaLoadRosters_(ss) {
  var out = { rosters: [], skipped: [], oldTabs: [], warns: [], from: '', nowNo: 0, past: [] };
  var tz = ss.getSpreadsheetTimeZone ? ss.getSpreadsheetTimeZone() : '';
  var refKeys = [];
  var past = [];     // 날짜가 지금 기수와 안 맞는 수료자 탭
  var nowNo = 0;     // 지금 기수 번호 (지금 기수의 수료자 탭이 있을 때만 안다)

  function addRoster(sheet, name, isPrev) {
    var data = sheet.getDataRange().getValues();
    var layout = htaReadRosterLayout_(data);
    if (!layout) { out.skipped.push(name); return; }
    out.rosters.push(htaMakeRoster_(sheet, data, layout, isPrev));
  }

  var main = ss.getSheetByName(HTA_TAB_ROSTER);
  if (main) {
    var mData = main.getDataRange().getValues();
    var mLayout = htaReadRosterLayout_(mData);
    if (mLayout) {
      out.rosters.push(htaMakeRoster_(main, mData, mLayout));
      refKeys = htaDateKeys_(mData, mLayout, tz);
      out.from = htaHomeworkFrom_(mData[mLayout.headerRow]);
    } else {
      out.skipped.push(HTA_TAB_ROSTER);
    }
  }

  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var sh = sheets[i];
    var name = sh.getName();
    if (name === HTA_TAB_ROSTER || name.indexOf(HTA_TAB_GRADUATE_KEY) === -1) continue;

    if (!refKeys.length) {
      out.skipped.push(name + " ('" + HTA_TAB_ROSTER + "' 날짜를 못 읽어 기수를 못 가림)");
      continue;
    }
    var lastCol = Math.max(sh.getLastColumn(), 1);
    var peek = sh.getRange(1, 1, Math.max(Math.min(HTA_PEEK_ROWS, sh.getLastRow()), 1), lastCol).getValues();
    var pLayout = htaReadRosterLayout_(peek);
    if (!pLayout) { out.skipped.push(name); continue; }

    var keys = htaDateKeys_(peek, pLayout, tz);
    var same = htaSameCohort_(refKeys, keys);
    if (!same.ok) {
      past.push({ sheet: sh, name: name, no: htaCohortNo_(name), same: same, keys: keys, peek: peek, layout: pLayout });
      continue;
    }
    nowNo = Math.max(nowNo, htaCohortNo_(name));
    addRoster(sh, name, false);
  }

  // 기수가 다른 두 탭의 날짜가 같으면, 새 탭을 복사해 만들고 날짜 머리글을 안 고친 것이다
  for (var a = 0; a < past.length; a++) {
    for (var b = 0; b < past.length; b++) {
      if (past[a].no > past[b].no && past[b].no && htaSameCohort_(past[b].keys, past[a].keys).ok) {
        out.warns.push("'" + past[a].name + "' 의 날짜가 '" + past[b].name + "' 와 같습니다 — " +
                       "'" + past[a].name + "' 의 날짜 머리글을 그 기수 것으로 고쳐 주세요");
      }
    }
  }

  // 직전 기수 고르기
  var prevNo = 0;
  if (nowNo) {
    prevNo = nowNo - 1;
  } else {
    for (var p = 0; p < past.length; p++) prevNo = Math.max(prevNo, past[p].no);
  }
  out.past = past;
  out.nowNo = prevNo ? prevNo + 1 : 0;
  for (var q = 0; q < past.length; q++) {
    var t = past[q];
    if (t.no && t.no === prevNo && t.no >= HTA_LATE_FROM_COHORT) {
      addRoster(t.sheet, t.name, true);
    } else {
      out.oldTabs.push(t.name + ' (날짜 ' + t.same.hit + '/' + t.same.total + ' 겹침)');
    }
  }
  return out;
}

// ============================================================================
// 트리거
// ============================================================================

/** 수기 입력 (단순 트리거) */
function onEdit(e) {
  if (!e) return;
  var sheet = e.source.getActiveSheet();
  if (sheet.getName() !== HTA_TAB_HOMEWORK) return;

  var row = e.range.getRow();
  if (row === 1) return; // 헤더 행

  processAttendance(sheet, row);
}

/** 구글 폼 제출 (설치형 트리거) */
function onFormSubmit(e) {
  if (!e) return;
  var sheet = e.range.getSheet();
  if (sheet.getName() !== HTA_TAB_HOMEWORK) return;

  processAttendance(sheet, e.range.getRow());
}

/**
 * 출석부(DB) 및 '수료자' 포함 탭 한 칸 업데이트
 *
 * 트리거에서 불리므로 화면에 아무것도 못 띄운다. 못 찾은 것은 로그로 남긴다 —
 * 조용히 지나가면 왜 안 바뀌는지 알아낼 방법이 없다.
 * 구조를 못 읽은 탭은 자리를 짐작하지 않고 그 탭만 건너뛴다.
 */
function processAttendance(sheet, row) {
  var hwHeader = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0];
  var cols = htaFindHomeworkCols_(hwHeader);
  if (cols.id === -1 || cols.lecture === -1 || cols.type === -1) {
    Logger.log("과제 탭 헤더를 못 찾았습니다 (아이디 · 몇 강 · 어떤 과제).");
    return;
  }

  var rowVals = sheet.getRange(row, 1, 1, hwHeader.length).getValues()[0];
  var rawId      = rowVals[cols.id];
  var rawLecture = rowVals[cols.lecture];
  var assignment = rowVals[cols.type];

  if (!rawId || !rawLecture || !assignment) return;
  if (!htaIsMakeup_(assignment)) return;

  var loaded = htaLoadRosters_(SpreadsheetApp.getActiveSpreadsheet());
  for (var k = 0; k < loaded.skipped.length; k++) {
    Logger.log("건너뛴 탭 (구조를 못 읽음): " + loaded.skipped[k]);
  }
  for (var w = 0; w < loaded.warns.length; w++) Logger.log('⚠️ ' + loaded.warns[w]);
  if (!loaded.rosters.length) {
    Logger.log("고칠 탭이 없습니다 ('" + HTA_TAB_ROSTER + "' 또는 지금 기수의 '" + HTA_TAB_GRADUATE_KEY + "' 탭).");
    return;
  }

  var hwId   = htaHomeworkId_(rowVals, cols);
  var lecKey = htaLectureKey_(rawLecture);
  var matchedAny = false;

  var mine = htaRostersFor_(loaded.rosters, hwId);
  for (var s = 0; s < mine.length; s++) {
    var roster = mine[s];
    var targetRow = roster.idToRowMap[hwId];
    var targetCol = roster.lectureToColMap[lecKey];
    if (!targetRow || !targetCol) continue;

    matchedAny = true;
    var cell = roster.sheet.getRange(targetRow, targetCol);
    if (!htaShouldReplace_(cell.getValue())) continue;
    if (htaSkipDone_(loaded, roster, hwId, cols.time === -1 ? '' : rowVals[cols.time])) {
      Logger.log('이미 수료한 과정에서 낸 과제라 반영하지 않음: ' + lecKey);
      continue;
    }
    cell.setValue(HTA_STATUS_MAKEUP);
  }

  if (!matchedAny) {
    Logger.log("짝을 못 찾음: " + String(rawId).trim() + " · " + lecKey);
  }
}

// ============================================================================
// 기존 제출 내역 일괄 반영
// ============================================================================
//
// plcPreviewAttendance  아무것도 안 바꾸고 몇 칸이 바뀔지만 센다
// syncAllAttendance     실제로 바꾼다
//
// 미리보기를 먼저 두는 이유: 결석을 보충으로 바꾸는 것은 그 사람의 판정을
// 움직인다. 몇 칸이 바뀌는지 모르고 누르면 안 된다.
// 보고에 '이월(◎) → 과제' 같은 줄이 보이면 옛 코드가 도는 것이다 — 멈춰야 한다.

function plcPreviewAttendance() { return htaApply_(false); }
function syncAllAttendance()    { return htaApply_(true); }

function htaApply_(apply) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var submitSheet = ss.getSheetByName(HTA_TAB_HOMEWORK);
  if (!submitSheet) {
    return htaTell_("'" + HTA_TAB_HOMEWORK + "' 탭을 찾을 수 없습니다. 탭 이름을 확인해 주세요.");
  }

  var submitData = submitSheet.getDataRange().getValues();
  var cols = htaFindHomeworkCols_(submitData[0] || []);
  if (cols.id === -1 || cols.lecture === -1 || cols.type === -1) {
    return htaTell_("과제 탭에서 '아이디' · '몇 강' · '어떤 과제' 열을 찾지 못했습니다.\n" +
                    '헤더 이름을 확인해 주세요.');
  }

  // 탭마다 구조를 따로 읽는다. 못 읽은 탭 · 지난 기수 탭은 건너뛰고 보고에 적는다.
  var loaded = htaLoadRosters_(ss);
  var rosters = loaded.rosters;
  var skippedTabs = loaded.skipped;
  if (rosters.length === 0) {
    return htaTell_("고칠 탭에서 'id' 행이나 강의명 행을 찾지 못했습니다.\n" +
                    '자리를 짐작하면 남의 출결을 바꿀 수 있어 멈춥니다.' +
                    (skippedTabs.length ? '\n\n못 읽은 탭: ' + skippedTabs.join(', ') : ''));
  }

  var fromX = 0, unmatched = 0, retaken = 0;
  var samples = [];
  var seen = {};

  for (var r = 1; r < submitData.length; r++) {
    var rawId      = submitData[r][cols.id];
    var rawLecture = submitData[r][cols.lecture];
    var assignment = submitData[r][cols.type];

    if (!rawId || !rawLecture || !assignment) continue;
    if (!htaIsMakeup_(assignment)) continue;

    var hwId       = htaHomeworkId_(submitData[r], cols);
    var lectureKey = htaLectureKey_(rawLecture);
    var matchedAny = false;

    var mine = htaRostersFor_(rosters, hwId);
    for (var k = 0; k < mine.length; k++) {
      var roster = mine[k];
      var targetRow = roster.idToRowMap[hwId];
      var targetCol = roster.lectureToColMap[lectureKey];
      if (!targetRow || !targetCol) continue;

      matchedAny = true;

      var current = String(roster.data[targetRow - 1][targetCol - 1]).trim();
      // 한 번 센 칸으로 치기 전에 가른다 — 같은 주차를 이번 기수에 다시 냈으면 그 줄이 반영돼야 한다
      if (htaShouldReplace_(current) &&
          htaSkipDone_(loaded, roster, hwId, cols.time === -1 ? '' : submitData[r][cols.time])) { retaken++; continue; }

      // 같은 사람이 같은 주차에 여러 번 낸 경우 한 번만 센다 (탭마다 따로)
      var cellKey = roster.name + ':' + targetRow + ':' + targetCol;
      if (seen[cellKey]) continue;
      seen[cellKey] = 1;

      if (!htaShouldReplace_(current)) continue;

      fromX++;
      roster.count++;
      if (samples.length < 10) {
        samples.push('[' + roster.name + '] ' + lectureKey + ' ' + String(rawId).trim() + ' ' + current + '→과제');
      }

      if (apply) {
        roster.sheet.getRange(targetRow, targetCol).setValue(HTA_STATUS_MAKEUP);
        roster.data[targetRow - 1][targetCol - 1] = HTA_STATUS_MAKEUP;
      }
    }

    if (!matchedAny) unmatched++;
  }

  var tabSummary = rosters.map(function (ro) {
    return '  - ' + ro.name + ' : ' + ro.count + '칸' +
           (ro.isPrev ? ' (직전 기수의 늦은 과제 — 지금 명단에 없는 분만)' : '');
  }).join('\n');

  var msg = apply
    ? '총 ' + fromX + '칸을 과제로 바꿨습니다.'
    : '총 ' + fromX + '칸이 바뀝니다. (아무것도 바꾸지 않았습니다)';
  msg += '\n' + tabSummary;
  msg += '\n\n◎ 는 건드리지 않습니다 (지난 기수 이수 표시).';

  if (retaken) {
    msg += '\n\n이미 수료한 과정에서 낸 과제 ' + retaken + '건은 반영하지 않았습니다 (수료한 뒤에 낸 것만 셉니다).';
  }

  if (loaded.warns.length) {
    msg += '\n\n⚠️ ' + loaded.warns.join('\n⚠️ ');
  }
  if (loaded.oldTabs.length) {
    msg += '\n\n지난 기수라 건너뛴 탭: ' + loaded.oldTabs.join(', ');
  }
  if (skippedTabs.length) {
    msg += '\n\n구조를 못 읽어 건너뛴 탭: ' + skippedTabs.join(', ');
  }
  // 과제 탭은 기수를 넘어 쌓인다. 지난 기수 사람은 지금 출석부에 없으므로
  // 여기 숫자는 늘 크고 기수가 갈수록 늘어난다 — 고장이 아니다.
  // 그 사실을 안 적어 두면 볼 때마다 뭔가 깨진 줄 알게 된다.
  if (unmatched) {
    msg += '\n\n짝을 못 찾은 제출 ' + unmatched + '건은 건너뛰었습니다 — ' +
           '대부분 지난 기수 사람입니다 (과제 탭은 기수를 넘어 쌓입니다).';
  }
  if (samples.length) msg += '\n\n예: ' + samples.join(' / ');
  if (!apply && fromX > 0) msg += '\n\n이대로 바꾸려면 syncAllAttendance 를 실행하세요.';

  return htaTell_(msg);
}
