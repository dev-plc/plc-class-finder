// 출석부 보관 · 결석자 확인 — 시트에 붙은 프로젝트용
//
// 붙이는 곳: 출석부 스프레드시트 → 확장 프로그램 → Apps Script →
//   pullAttendance.js · homeworkToAttendance.js · checkHomeworkIds.js 가 있는 **그 프로젝트**에 새 파일로.
//   웹앱 프로젝트(doGet.js)가 아니다. 재배포는 필요 없다 — 저장만 하면 된다.
//   이 파일은 pullAttendance.js 의 도우미(sbGet_ · sbGetAll_ · plcSheetMatchesCohort_ · pullTargets_ ·
//   plcLog_)를 쓴다. 같은 프로젝트에 있어야 한다.
//
// 한 주의 흐름 (메뉴는 pullAttendance.js 의 plcAddMenu):
//   1. PLC → 이번 주 출석부 만들기     — 출석부(DB) 의 사본 '출석부(강의명)' 을 이 시트에 만든다 (값만, A열 메모는 비움)
//   2. 그 탭 A열에 종이 출석부의 결석 사유 · 특이사항을 적는다
//   3. PLC → 결석자·특이사항 확인      — A열 메모가 있거나 그 강의가 X · 과제 · 돌봄 인 사람만
//   4. PLC → 보기용으로 내보내기       — 그 탭을 메모까지 보기용 스프레드시트로 복사한다
//   매주 토요일 밤 9시에도 저절로 내보낸다.
//   PLC → 보기용 시트 지정 (기수마다 한 번) · 필터 해제
//
// 핵심 변경 (v43):
//   - 이번 주 출석부 만들기 — 그날 현장으로 오신 온라인 성도의 A열에 '온라인 → 현장 새A' 를 미리 적는다
//     ('온라인현장' 탭에서. 웹앱 doGet v42 가 그 탭을 만든다). 탭이 없으면 예전과 같다.
//
// 핵심 변경 (v42):
//   - 주차별 사본에서 일하는 흐름에 맞췄다. v41 은 늘 출석부(DB) 를 내보내, 사본에 적은 결석 사유가
//     빠졌다. 보기용에 같은 이름의 탭이 있으면 메모 없는 것으로 바꿔 버리기까지 했다.
//     이제 사본이 있으면 사본을 내보내고, 보기용 쪽 메모가 더 많으면 묻는다 (자동일 때는 바꾸지 않는다).
//   - 결석자 확인이 사본 탭에서도 된다. 볼 강의는 A2 → 탭 이름 → 가장 최근 수업 차례로 정한다.
//     A2 에는 '교리5' · '5강' · '12/13' 처럼 적는다. 못 찾으면 필터를 걸지 않고 알린다.
//   - 새 기수의 첫 수업 전에 마지막 강의를 '최근 수업' 으로 고르던 것을 고쳤다 (arcLatestSession_).
//   - 수식이 든 칸만 값으로 바꾼다. 전부 다시 쓰면 '0123' · '08/09' 같은 글자가 숫자 · 날짜로 바뀔 수 있다.
//
// 핵심 변경 (v41):
//   - 처음 만듦. 매주 출석부를 **보기용 스프레드시트**로 값만 복사한다 (서식 · 조건부서식 ·
//     열 너비 · 행 높이 · 병합은 그대로). 탭 이름은 '출석부(강의명)' — 출석부 3행(강의명 행)에서
//     가장 최근 수업(휴강 제외)을 고른다. 같은 이름이 있으면 최신으로 바꿔 넣는다.
//     보기용 시트 주소는 **기수마다** 기억한다(스크립트 속성). 4기가 되면 한 번 다시 지정한다.
//   - 결석자 · 특이사항 확인 필터.
//
// 왜 만들었나 (2026-12-22)
//   보관 탭을 작업 시트 안에 '수식째' 복사해 두는 바람에, 사람마다 외부 교인 DB 를 가져오는
//   IMPORTRANGE 가 약 8,000개 쌓였다. 시트를 여는 데만 2~3분이 걸려 동기화가 실패했다.
//   보관본은 다른 파일에, 값으로만 남긴다. 작업 시트에 두는 주차별 사본도 값만이라 수식이 늘지 않는다.

var ARC_VERSION = 43;   // 머리말의 '핵심 변경' 과 같이 올린다

var ARC_PROP_PREFIX = 'PLC_ARCHIVE_TARGET:';   // + 기수 ID → 보기용 스프레드시트 ID
var ARC_WEEKLY_FN   = 'plcArchiveWeekly';
var ARC_WEEKDAY     = 'SATURDAY';               // ScriptApp.WeekDay 이름
var ARC_HOUR        = 21;                       // 밤 9시 (Asia/Seoul) — 그 주 결석자 메모를 다 적은 뒤
var ARC_SKIP_LABELS = { '휴강': 1 };            // 보관할 주차로 고르지 않는 강의명
// 결석자 확인에 걸리는 출결 값. '돌봄' 은 앱 · DB 의 출결 값이 아니다 (시트에서만 쓰는 표시)
// '◎' 는 넣지 않는다 — 결석이 아니라 지난 기수에 이미 이수했다는 표시다
var ARC_FLAG_STATUS = ['X', 'x', '과제', '돌봄'];
var ARC_NOTE_COL    = 1;                        // A열(.note) — 결석 사유 · 특이사항
var ARC_PICK_CELL   = 'A2';                     // 볼 강의를 적는 칸 (비우면 탭 이름 → 가장 최근 수업)

// ============================================================================
// 메뉴 · 트리거
// ============================================================================

// 보기용 스프레드시트를 정한다 — 이 기수에서 한 번. 매주 자동 복사도 여기서 건다.
function plcArchiveSetTarget() {
  var ui = SpreadsheetApp.getUi();
  var cohortId = arcCohortId_();
  var key = ARC_PROP_PREFIX + cohortId;
  var props = PropertiesService.getScriptProperties();
  var nowId = props.getProperty(key);
  var nowName = '';
  if (nowId) { try { nowName = SpreadsheetApp.openById(nowId).getName(); } catch (e) { nowName = '(열 수 없음)'; } }

  var r = ui.prompt(
    '보기용 시트 지정 — ' + cohortId,
    (nowId ? '지금: ' + nowName + '\n\n' : '') +
    '주차별 출석부를 내보낼 스프레드시트의 주소(URL)를 붙여 넣으세요.\n' +
    '이 기수(' + cohortId + ') 동안은 다시 묻지 않습니다. 매주 토요일 밤 9시에 자동으로 내보냅니다.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return '취소';

  var id = arcSpreadsheetId_(r.getResponseText());
  if (!id) { ui.alert('주소에서 스프레드시트 ID 를 찾지 못했습니다. docs.google.com/spreadsheets/d/… 주소를 붙여 넣으세요.'); return '실패'; }
  var target;
  try { target = SpreadsheetApp.openById(id); }
  catch (e) { ui.alert('그 스프레드시트를 열 수 없습니다 — 이 계정에 편집 권한이 있는지 확인하세요.\n\n' + e.message); return '실패'; }

  props.setProperty(key, id);
  plcArchiveInstallTrigger_();
  var msg = cohortId + ' 보기용 시트: ' + target.getName() + '\n매주 토요일 밤 9시에 \'출석부(강의명)\' 탭으로 내보냅니다.';
  plcLog_(msg);
  var go = ui.alert('보기용 시트 지정', msg + '\n\n지금 한 번 내보낼까요?', ui.ButtonSet.YES_NO);
  if (go === ui.Button.YES) plcArchiveNow();
  return msg;
}

// 보기용으로 내보내기 (메뉴)
//
// 보고 있는 탭이 주차별 사본이면 그 탭을, 아니면 A2 또는 가장 최근 수업의 사본을 내보낸다.
// 사본이 없으면 메모 없는 출석부(DB) 라도 보낼지 묻는다.
function plcArchiveNow() {
  var ui = SpreadsheetApp.getUi();
  var ask = function (title, text) { return ui.alert(title, text, ui.ButtonSet.YES_NO) === ui.Button.YES; };
  var res = arcExport_(ask);
  if (res.needTarget) {
    return ask('보기용 시트가 아직 없습니다', res.message + '\n\n지금 지정할까요?') ? plcArchiveSetTarget() : res.message;
  }
  ui.alert('보기용으로 내보내기', res.message, ui.ButtonSet.OK);
  return res.message;
}

// 매주 토요일 밤 9시 (트리거). 창을 띄울 수 없으므로 로그만 남긴다.
// 보기용 시트가 정해지지 않은 기수면 조용히 건너뛴다 — 메뉴에서 지정하면 다음 주부터 돈다.
// 그 밖의 실패(시트를 못 엶 · 다른 기수의 시트)는 오류로 끝낸다 → 트리거 실패 메일로 알 수 있다.
function plcArchiveWeekly() {
  var res = arcExport_(null);
  plcLog_(res.message);
  return res.message;
}

function plcArchiveInstallTrigger_() {
  var all = ScriptApp.getProjectTriggers();
  for (var i = 0; i < all.length; i++) {
    if (all[i].getHandlerFunction() === ARC_WEEKLY_FN) ScriptApp.deleteTrigger(all[i]);
  }
  ScriptApp.newTrigger(ARC_WEEKLY_FN).timeBased()
    .onWeekDay(ScriptApp.WeekDay[ARC_WEEKDAY]).atHour(ARC_HOUR).inTimezone('Asia/Seoul').create();
}

// ============================================================================
// 이번 주 출석부 만들기 (주차별 사본)
// ============================================================================

// 출석부(DB) → 같은 시트의 '출석부(강의명)'. 값만 남기고 A열 메모는 비운다 (출석부(DB) 의 메모는 그대로).
// 이미 있으면 만들지 않고 그 탭을 연다 — 적어 둔 메모를 지우지 않게.
function plcWeekMake() {
  var ui = SpreadsheetApp.getUi();
  var ss = arcBook_();
  var src = arcRead_(arcRoster_(ss));
  var pick = arcPick_(src, '');
  if (!pick.session) { ui.alert('이번 주 출석부 만들기', pick.message, ui.ButtonSet.OK); return pick.message; }

  var name = arcTabName_(pick.session);
  var have = arcWeekTabFor_(ss, src.layout, pick.session);
  if (have) {
    ss.setActiveSheet(have);
    return arcToast_(ss, "'" + have.getName() + "' 이 이미 있어 그 탭을 열었습니다. 적어 둔 메모는 그대로입니다.");
  }
  if (ui.alert('이번 주 출석부 만들기',
      "'" + name + "' (" + pick.session.key + ' 수업) 을 만들까요?\n\n' +
      '다른 강의로 만들려면 아니요를 누르고, 출석부(DB) 의 ' + ARC_PICK_CELL + ' 에 강의명이나 날짜를 적은 뒤 다시 누르세요.',
      ui.ButtonSet.YES_NO) !== ui.Button.YES) return '취소';

  var copy = src.sheet.copyTo(ss);
  try {
    arcFreeze_(copy, src);
    var first = src.layout.headerRowIdx + 2;            // 머리글 다음 줄 (1부터)
    if (src.values.length >= first) {
      copy.getRange(first, ARC_NOTE_COL, src.values.length - first + 1, 1).clearContent().clearNote();
    }
    var onsite = arcFillOnsite_(ss, copy, src, pick.session);
    copy.getRange(ARC_PICK_CELL).setValue(pick.session.label);
    copy.setName(name);
  } catch (e) {
    try { ss.deleteSheet(copy); } catch (e2) {}         // 반쯤 된 탭을 남기지 않는다
    throw e;
  }
  ss.setActiveSheet(copy);
  ss.moveActiveSheet(src.sheet.getIndex() + 1);         // 출석부(DB) 바로 옆
  ui.alert('이번 주 출석부 만들기',
    "'" + name + "' 을 만들었습니다.\n" +
    (onsite ? '온라인에서 현장으로 오신 ' + onsite + '명은 A열에 적어 두었습니다. 사유를 이어서 적으셔도 됩니다.\n' : '') + '\n' +
    '1. A열에 결석 사유 · 특이사항을 적으세요.\n' +
    '2. 다 적으면 이 탭에서 PLC → 보기용으로 내보내기.\n\n' +
    '⚠️ 출석(O · X)은 출석부(DB) 에서 고치세요. 이 사본에서 고친 출석은 앱에 반영되지 않습니다.', ui.ButtonSet.OK);
  return name;
}

// '온라인현장' 탭에 그날 '참석' 으로 적힌 분의 A열에 메모를 단다. 적은 사람 수를 돌려준다.
// 칸 모양은 웹앱 doGet.js 의 plcOnsiteParse_ 와 같다: '새A 예정' · '새A 참석' · '새A 예정 · 참석' · (손으로) '새A'
function arcFillOnsite_(ss, copy, src, session) {
  var tab = ss.getSheetByName('온라인현장');
  if (!tab) return 0;
  var id_ = function (v) { return String(v == null ? '' : v).normalize('NFC').replace(/[^0-9A-Za-z가-힣]/g, ''); };
  var idColOf = function (row) { return row.map(function (h) { return String(h).trim().toLowerCase(); }).indexOf('id'); };
  var tz = Session.getScriptTimeZone();
  var rows = tab.getRange(1, 1, Math.max(tab.getLastRow(), 1), Math.max(tab.getLastColumn(), 1)).getValues();
  var head = -1, idCol = -1, dayCol = -1;
  for (var i = 0; i < Math.min(10, rows.length) && head === -1; i++) {
    idCol = idColOf(rows[i]);
    if (idCol !== -1) head = i;
  }
  if (head === -1) return 0;
  rows[head].forEach(function (h, c) { if (dayCol === -1 && arcMMDD_(h, tz) === session.key) dayCol = c; });
  if (dayCol === -1) return 0;
  var went = {};
  for (var r = head + 1; r < rows.length; r++) {
    var text = String(rows[r][dayCol] || ''), id = id_(rows[r][idCol]);
    var team = text.replace(/예정|참석/g, '').replace(/[·,()\s]/g, '');
    if (id && team && (text.indexOf('참석') !== -1 || text.indexOf('예정') === -1)) went[id] = team;
  }
  var hr = src.layout.headerRowIdx, rid = idColOf(src.values[hr]), n = 0;
  for (var k = hr + 1; k < src.values.length; k++) {
    var hit = went[id_(src.values[k][rid])];
    if (!hit) continue;
    copy.getRange(k + 1, ARC_NOTE_COL, 1, 1).setValue('온라인 → 현장 ' + hit);
    n++;
  }
  return n;
}

// ============================================================================
// 보기용으로 내보내기
// ============================================================================

// ask(제목, 글) → 예/아니요. 자동 실행이면 null — 물어야 할 일이면 아무것도 바꾸지 않는다.
//
// 탭을 통째로 복사(copyTo)한다. 서식 · 조건부서식 · 열 너비 · 행 높이 · 병합 · 틀 고정 · 드롭다운이 따라간다.
// (조건부서식 중 다른 탭을 참조하는 맞춤 수식은 다른 파일로는 따라가지 못할 수 있다)
function arcExport_(ask) {
  var ss = arcBook_();
  var cohortId = arcCohortId_();
  var targetId = PropertiesService.getScriptProperties().getProperty(ARC_PROP_PREFIX + cohortId);
  if (!targetId) {
    return { needTarget: true, message: cohortId + ' 의 보기용 시트가 정해지지 않아 건너뜁니다 — PLC → 보기용 시트 지정 (기수마다 한 번).' };
  }

  // 무엇을 보낼까 — 보고 있는 사본 → 그 강의의 사본 → 출석부(DB)
  var roster = arcRoster_(ss), src, name, fromRoster = false;
  var active = ask ? ss.getActiveSheet() : null;
  if (active && arcIsWeekTab_(active, roster)) {
    src = arcRead_(active);
    name = active.getName();
  } else {
    src = arcRead_(roster);
    var latest = ask ? arcPick_(src, '') : { session: arcLatestSession_(src.layout, new Date()), message: '아직 지난 수업이 없어 내보내지 않았습니다.' };
    if (!latest.session) return { message: latest.message };
    var week = arcWeekTabFor_(ss, src.layout, latest.session);
    if (week) { src = arcRead_(week); name = week.getName(); }
    else { name = arcTabName_(latest.session); fromRoster = true; }
  }

  // 다른 기수의 시트면 멈춘다 (4기로 바꾸는 중인데 3기 보기용 시트로 가지 않게)
  var sessions = sbGetAll_('sessions?select=session_date&cohort_id=eq.' + encodeURIComponent(cohortId) + '&order=session_date');
  plcSheetMatchesCohort_(src.layout.dateCols, sessions, cohortId);

  var target = SpreadsheetApp.openById(targetId);
  var old = target.getSheetByName(name);
  if (fromRoster && !ask && old) {
    return { message: "작업 사본이 없고 보기용에 '" + name + "' 이 이미 있어 그대로 두었습니다." };
  }
  if (fromRoster && ask && !ask('작업 사본이 없습니다',
      "'" + name + "' 탭이 이 시트에 없습니다. 출석부(DB) 를 그대로 내보낼까요?\n\n" +
      '결석 사유를 적어서 보내려면 아니요를 누르고 PLC → 이번 주 출석부 만들기 를 먼저 하세요.')) return { message: '내보내지 않았습니다.' };

  // 보기용 쪽 메모가 더 많으면 그쪽에 직접 적은 것이 있다는 뜻이다. 말없이 지우지 않는다.
  var mine = arcNoteCount_(src);
  var theirs = old ? arcNoteCount_(arcRead_(old)) : 0;
  if (theirs > mine) {
    var warn = "보기용의 '" + name + "' 에는 메모가 " + theirs + '개, 보낼 탭에는 ' + mine + '개 있습니다.';
    if (!ask) return { message: warn + ' 메모가 사라지지 않게 그대로 두었습니다.' };
    if (!ask('보기용에 메모가 더 많습니다', warn + '\n\n바꾸면 보기용 탭에만 있는 메모는 사라집니다. 그래도 바꿀까요?')) return { message: '내보내지 않았습니다.' };
  }

  var copy = src.sheet.copyTo(target);
  try { arcFreeze_(copy, src); }
  catch (e) {
    try { target.deleteSheet(copy); } catch (e2) {}     // 먼저 있던 탭은 그대로다
    throw e;
  }
  if (old) target.deleteSheet(old);                     // 새 탭이 다 된 뒤에만 옛 탭을 지운다
  copy.setName(name);

  var msg = cohortId + ' · ' + target.getName() + " 에 '" + name + "' 을 " + (old ? '최신으로 바꿨습니다' : '만들었습니다') +
            ' (메모 ' + mine + '개' + (fromRoster ? ', 출석부(DB) 에서 바로' : '') + ').';
  if (ask) plcLog_(msg);
  return { message: msg, name: name, replaced: !!old, fromRoster: fromRoster };
}

// 복사본을 '원본에서 계산된 값' 으로 굳히고, 걸린 필터를 푼다.
//   · 복사본에서 다시 읽지 않는다. 보기용 파일에는 'DB참조' 같은 탭이 없어 값이 이미 #REF! 다.
//   · 수식이 든 칸만 쓴다 (머리말 v42)
function arcFreeze_(copy, src) {
  var filter = copy.getFilter();
  if (filter) filter.remove();
  var values = src.values, formulas = src.formulas;
  arcWriteRuns_(copy, values, function (r, c) { return formulas[r][c] !== ''; });
  SpreadsheetApp.flush();

  // ARRAYFORMULA · QUERY 처럼 옆 칸까지 퍼지던 값은 첫 칸을 바꾸면 사라진다. 비어 버린 칸을 원본 값으로 채운다.
  var range = copy.getRange(1, 1, values.length, values[0].length);
  var after = range.getValues();
  arcWriteRuns_(copy, values, function (r, c) { return after[r][c] === '' && values[r][c] !== ''; });
  SpreadsheetApp.flush();

  var left = 0;
  range.getFormulas().forEach(function (row) { row.forEach(function (f) { if (f !== '') left++; }); });
  if (left) throw new Error('복사본에 수식이 ' + left + '칸 남아 멈췄습니다.');
}

// want(r, c) 인 칸을 열마다 위아래로 이어진 덩어리로 묶어 쓴다
function arcWriteRuns_(sheet, values, want) {
  for (var c = 0; c < values[0].length; c++) {
    for (var r = 0; r < values.length; r++) {
      if (!want(r, c)) continue;
      var block = [], top = r;
      while (r < values.length && want(r, c)) { block.push([arcKeepText_(values[r][c])]); r++; }
      sheet.getRange(top + 1, c + 1, block.length, 1).setValues(block);
    }
  }
}

// 숫자 · 날짜 · 수식처럼 생긴 '글자' 는 앞에 ' 를 붙여 글자로 남긴다 (화면에는 안 보인다)
function arcKeepText_(v) {
  return typeof v === 'string' && /^['=+\-.\d]/.test(v) ? "'" + v : v;
}

function arcNoteCount_(src) {
  var n = 0;
  for (var r = src.layout.headerRowIdx + 1; r < src.values.length; r++) {
    if (String(src.values[r][ARC_NOTE_COL - 1]).trim()) n++;
  }
  return n;
}

// ============================================================================
// 결석자 · 특이사항 확인 (필터)
// ============================================================================

// 보고 있는 탭(출석부(DB) 또는 주차별 사본)에 필터를 건다 — A열 메모가 있거나, 그 강의의 출결이
// X · 과제 · 돌봄인 줄만. 볼 강의는 A2 → 탭 이름 → 가장 최근 수업 차례로 정한다 (arcPick_).
// ⚠️ 시트 기본 필터라 이 탭을 보는 **모든 사람**에게 같이 걸린다. 다 보려면 PLC → 필터 해제.
function plcAbsenceFilter() {
  var ss = arcBook_();
  var sheet = arcWorkTab_(ss);
  var src = arcRead_(sheet), layout = src.layout, values = src.values;
  var pick = arcPick_(src, arcWeekLabel_(sheet.getName()));
  if (!pick.session) {
    // 엉뚱한 강의로 거르거나 모두 숨기지 않고, 무엇을 고쳐야 하는지 말한다
    try { SpreadsheetApp.getUi().alert('결석자 · 특이사항', pick.message, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) {}
    return pick.message;
  }

  var firstData = layout.headerRowIdx + 2;          // 첫 데이터 줄 (1부터 센 번호)
  var lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn();
  var old = sheet.getFilter();
  if (old) old.remove();
  var filter = sheet.getRange(firstData - 1, 1, lastRow - firstData + 2, lastCol).createFilter();
  // 필터의 맞춤 수식은 첫 데이터 줄 기준으로 적는다 (줄마다 행 번호가 따라 바뀐다)
  var formula = '=OR(LEN(TRIM(TO_TEXT($' + arcColLetter_(ARC_NOTE_COL) + firstData + ')))>0, REGEXMATCH(TRIM(TO_TEXT($' +
                arcColLetter_(pick.session.col + 1) + firstData + ')), "^(' + ARC_FLAG_STATUS.join('|') + ')$"))';
  filter.setColumnFilterCriteria(ARC_NOTE_COL, SpreadsheetApp.newFilterCriteria().whenFormulaSatisfied(formula).build());

  // 몇 명이 걸렸는지 (화면에 알리는 용도 — 필터와 같은 규칙)
  var n = 0;
  for (var r = firstData - 1; r < values.length; r++) {
    var note = String(values[r][ARC_NOTE_COL - 1]).trim();
    var st = String(values[r][pick.session.col]).trim();
    if (note || ARC_FLAG_STATUS.indexOf(st) !== -1) n++;
  }
  var msg = pick.session.label + ' (' + pick.session.key + ') 기준 — 메모가 있거나 결석 · 과제 · 돌봄인 ' + n + '줄만 보입니다.\n' +
            '이 필터는 이 탭을 보는 모두에게 걸립니다. 다 보려면 PLC → 필터 해제.';
  plcLog_(msg);
  return arcToast_(ss, msg);
}

function plcAbsenceFilterClear() {
  var ss = arcBook_();
  var f = arcWorkTab_(ss).getFilter();
  if (f) f.remove();
  return arcToast_(ss, f ? '필터를 풀었습니다.' : '걸린 필터가 없습니다.');
}

// ============================================================================
// 탭 · 강의 고르기
// ============================================================================

function arcBook_() {
  var ss = null;
  try { ss = SpreadsheetApp.getActive(); } catch (e) {}
  return ss || SpreadsheetApp.openById(pullTargets_().sheetId);
}

function arcRoster_(ss) {
  var name = pullTargets_().roster;
  var sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error("'" + name + "' 시트를 찾을 수 없습니다.");
  return sheet;
}

// 한 탭의 값 · 수식 · 배치
function arcRead_(sheet) {
  var range = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  var values = range.getValues();
  return { sheet: sheet, values: values, formulas: range.getFormulas(), layout: arcLayout_(values, Session.getScriptTimeZone()) };
}

function arcTabName_(session) { return '출석부(' + session.label + ')'; }

// '출석부(교리12)' → '교리12'. 주차별 사본이 아니면 ''.
function arcWeekLabel_(tabName) {
  var m = String(tabName).trim().match(/^출석부\s*\((.+)\)$/);
  return m && m[1].trim().toUpperCase() !== 'DB' ? m[1].trim() : '';
}

function arcIsWeekTab_(sheet, roster) {
  return sheet.getName() !== roster.getName() && !!arcWeekLabel_(sheet.getName());
}

// 보고 있는 탭이 주차별 사본이면 그 탭, 아니면 출석부(DB)
function arcWorkTab_(ss) {
  var roster = arcRoster_(ss), active = ss.getActiveSheet();
  return active && arcIsWeekTab_(active, roster) ? active : roster;
}

// 그 강의의 사본. 손으로 만든 '출석부(12강)' 도 교리12 의 사본으로 알아본다.
function arcWeekTabFor_(ss, layout, session) {
  var exact = ss.getSheetByName(arcTabName_(session));
  if (exact) return exact;
  var all = ss.getSheets();
  for (var i = 0; i < all.length; i++) {
    var label = arcWeekLabel_(all[i].getName());
    var hit = label && arcFindSession_(layout, label);
    if (hit && hit.col === session.col) return all[i];
  }
  return null;
}

// 볼 강의를 정한다: A2 → tabLabel(탭 이름) → 가장 최근 수업.
// 적혀 있는데 못 찾으면 다른 강의로 넘어가지 않는다 — { session: null, message }
function arcPick_(src, tabLabel) {
  var cell = src.values[1] ? src.values[1][0] : '';
  var typed = cell instanceof Date ? cell : String(cell).trim();
  var want = typed || tabLabel;
  if (!want) {
    var latest = arcLatestSession_(src.layout, new Date());
    return { session: latest, message: latest ? '' : '아직 지난 수업이 없습니다.' };
  }
  var found = arcFindSession_(src.layout, want);
  if (found) return { session: found, message: '' };
  return { session: null, message:
    (typed ? ARC_PICK_CELL + ' 에 적힌 ' : '탭 이름의 ') + "'" + (want instanceof Date ? arcMMDD_(want, Session.getScriptTimeZone()) : want) +
    "' 강의를 찾지 못했습니다.\n" + ARC_PICK_CELL + " 에 강의명(교리5) · 번호(5강) · 날짜(12/13) 중 하나를 적어 주세요." +
    (typed ? ' 비우면 가장 최근 수업으로 봅니다.' : '') };
}

// 강의명 · 번호 · 날짜로 강의를 찾는다. 휴강 주는 빼고, 여럿이면 앞선 것.
function arcFindSession_(layout, want) {
  var squash = function (s) { return String(s).replace(/\s+/g, ''); };
  var key = arcMMDD_(want, Session.getScriptTimeZone());
  var text = want instanceof Date ? '' : squash(want);
  var num = text.match(/^(\d+)강?$/);
  var tests = [
    function (d) { return key && d.key === key; },
    function (d) { return text && squash(d.label) === text; },
    function (d) { return num && new RegExp('(^|\\D)0*' + Number(num[1]) + '강?$').test(squash(d.label)); },   // 5강 → 교리5
    function (d) { return text && !num && squash(d.label).indexOf(text) !== -1; }
  ];
  for (var t = 0; t < tests.length; t++) {
    for (var i = 0; i < layout.dateCols.length; i++) {
      var d = layout.dateCols[i];
      if (!ARC_SKIP_LABELS[d.label] && tests[t](d)) return { col: d.col, key: d.key, label: d.label || d.key };
    }
  }
  return null;
}

function arcToast_(ss, msg) {
  try { ss.toast(msg, 'PLC', 10); } catch (e) {}
  return msg;
}

// ============================================================================
// 도우미
// ============================================================================

// 활성 기수 ID (DB 의 cohorts.is_active) — pullAttendance.js 의 sbGet_ 를 쓴다
function arcCohortId_() {
  if (typeof sbGet_ !== 'function') throw new Error('pullAttendance.js 가 같은 프로젝트에 있어야 합니다.');
  var c = sbGet_('cohorts?select=id&is_active=is.true&order=started_at.desc.nullslast&limit=1');
  if (!c.length) throw new Error('활성 기수가 지정돼 있지 않습니다 (cohorts.is_active).');
  return c[0].id;
}

// 주소든 ID 든 받는다
function arcSpreadsheetId_(text) {
  var s = String(text || '').trim();
  var m = s.match(/\/d\/([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : '';
}

// 머리글(ID 가 있는 줄) · 그 윗줄(강의명 행) · 날짜 열
function arcLayout_(values, tz) {
  var headerRowIdx = -1;
  for (var i = 0; i < Math.min(10, values.length); i++) {
    var lowered = values[i].map(function (h) { return String(h).trim().toLowerCase(); });
    if (lowered.indexOf('id') !== -1) { headerRowIdx = i; break; }
  }
  if (headerRowIdx === -1) throw new Error("'ID' 열을 찾을 수 없습니다.");
  var header = values[headerRowIdx];
  var labels = headerRowIdx > 0 ? values[headerRowIdx - 1] : [];
  var dateCols = [];
  for (var c = 0; c < header.length; c++) {
    var key = arcMMDD_(header[c], tz);
    if (key) dateCols.push({ col: c, key: key, label: String(labels[c] == null ? '' : labels[c]).trim() });
  }
  if (!dateCols.length) throw new Error('날짜 열(MM/DD)을 찾을 수 없습니다.');
  return { headerRowIdx: headerRowIdx, dateCols: dateCols };
}

// 오늘 이전(오늘 포함) 가장 최근 수업. 휴강 주는 건너뛴다. 강의명이 비면 날짜를 이름으로.
//
// 머리글에 연도가 없다 (MM/DD). 일정 전체를 작년 · 올해 · 내년에 놓아 보고 오늘과 가장 가까운 쪽을 쓴다 —
// 날짜 하나씩 가르면, 새 기수의 첫 수업 전에 뒤쪽 날짜가 '작년' 이 되어 마지막 강의가 골라졌다.
// 일정 안에서 해가 넘어가면(12월 → 1월) 거기서부터 다음 해다.
function arcLatestSession_(layout, today) {
  var t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  var place = function (year) {
    var prev = null;
    return layout.dateCols.map(function (dc) {
      var mm = Number(dc.key.slice(0, 2));
      if (prev !== null && prev - mm > 6) year++;
      prev = mm;
      return new Date(year, mm - 1, Number(dc.key.slice(3, 5))).getTime();
    });
  };
  var away = function (times) {
    return Math.max(0, Math.min.apply(null, times) - t0, t0 - Math.max.apply(null, times));
  };
  var y = today.getFullYear();
  var times = [place(y), place(y - 1), place(y + 1)]
    .reduce(function (a, b) { return away(b) < away(a) ? b : a; });

  var best = null;
  for (var i = 0; i < times.length; i++) {
    var dc = layout.dateCols[i];
    if (ARC_SKIP_LABELS[dc.label] || times[i] > t0) continue;
    if (!best || times[i] > best.time) best = { col: dc.col, key: dc.key, label: dc.label || dc.key, time: times[i] };
  }
  return best;
}

// 날짜 머리글 → MM/DD (pullAttendance.js 의 toMMDD_ 와 같은 규칙, 이 파일만으로도 돌게 따로 둔다)
function arcMMDD_(raw, tz) {
  var v = (raw instanceof Date ? Utilities.formatDate(raw, tz, 'MM/dd') : String(raw)).trim();
  var pad = function (n) { return ('0' + n).slice(-2); };
  var m = v.match(/^(\d{1,2})[\/\.\-](\d{1,2})$/);
  if (m) return pad(m[1]) + '/' + pad(m[2]);
  var m3 = v.match(/^(\d{4})[.\/\-]\s*(\d{1,2})[.\/\-]\s*(\d{1,2})\.?$/);
  if (m3) return pad(m3[2]) + '/' + pad(m3[3]);
  return null;
}

function arcColLetter_(n) {
  var s = '';
  while (n > 0) { var r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
