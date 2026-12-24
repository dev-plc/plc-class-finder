// 출석부 보관 · 결석자 확인 — 시트에 붙은 프로젝트용
//
// 붙이는 곳: 출석부 스프레드시트 → 확장 프로그램 → Apps Script →
//   pullAttendance.js · homeworkToAttendance.js · checkHomeworkIds.js 가 있는 **그 프로젝트**에 새 파일로.
//   웹앱 프로젝트(doGet.js)가 아니다. 재배포는 필요 없다 — 저장만 하면 된다.
//   이 파일은 pullAttendance.js 의 도우미(sbGet_ · sbGetAll_ · plcSheetMatchesCohort_ · pullTargets_ ·
//   plcLog_)를 쓴다. 같은 프로젝트에 있어야 한다.
//
// 메뉴 (pullAttendance.js 의 plcAddMenu):
//   PLC → 보기용 시트 지정 (기수마다 한 번)   — 주소를 기억하고, 매주 토요일 밤 9시 자동 복사를 건다
//   PLC → 출석부 보관 (지금 복사)             — 기다리지 않고 지금 한 번
//   PLC → 결석자·특이사항 확인                — A열 메모가 있거나 최근 주차가 X · 과제 · 돌봄 인 사람만
//   PLC → 필터 해제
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
//   보관본은 다른 파일에, 값으로만 남긴다. 작업 시트에는 아무것도 늘지 않는다.

var ARC_VERSION = 41;   // 머리말의 '핵심 변경' 과 같이 올린다

var ARC_PROP_PREFIX = 'PLC_ARCHIVE_TARGET:';   // + 기수 ID → 보기용 스프레드시트 ID
var ARC_WEEKLY_FN   = 'plcArchiveWeekly';
var ARC_WEEKDAY     = 'SATURDAY';               // ScriptApp.WeekDay 이름
var ARC_HOUR        = 21;                       // 밤 9시 (Asia/Seoul) — 그 주 결석자 메모를 다 적은 뒤
var ARC_SKIP_LABELS = { '휴강': 1 };            // 보관할 주차로 고르지 않는 강의명
// 결석자 확인에 걸리는 출결 값. '돌봄' 은 앱 · DB 의 출결 값이 아니다 (시트에서만 쓰는 표시)
var ARC_FLAG_STATUS = ['X', 'x', '과제', '돌봄'];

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
    '출석부를 매주 값만 복사해 둘 스프레드시트의 주소(URL)를 붙여 넣으세요.\n' +
    '이 기수(' + cohortId + ') 동안은 다시 묻지 않습니다. 매주 토요일 밤 9시에 자동으로 복사합니다.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return '취소';

  var id = arcSpreadsheetId_(r.getResponseText());
  if (!id) { ui.alert('주소에서 스프레드시트 ID 를 찾지 못했습니다. docs.google.com/spreadsheets/d/… 주소를 붙여 넣으세요.'); return '실패'; }
  var target;
  try { target = SpreadsheetApp.openById(id); }
  catch (e) { ui.alert('그 스프레드시트를 열 수 없습니다 — 이 계정에 편집 권한이 있는지 확인하세요.\n\n' + e.message); return '실패'; }

  props.setProperty(key, id);
  plcArchiveInstallTrigger_();
  var msg = cohortId + ' 보기용 시트: ' + target.getName() + '\n매주 토요일 밤 9시에 \'출석부(강의명)\' 탭으로 값만 복사합니다.';
  plcLog_(msg);
  var go = ui.alert('보기용 시트 지정', msg + '\n\n지금 한 번 복사할까요?', ui.ButtonSet.YES_NO);
  if (go === ui.Button.YES) plcArchiveNow();
  return msg;
}

// 지금 한 번 복사 (메뉴)
function plcArchiveNow() {
  var res = plcArchiveCopy_();
  try {
    var ui = SpreadsheetApp.getUi();
    if (res.needTarget) {
      if (ui.alert('보기용 시트가 아직 없습니다', res.message + '\n\n지금 지정할까요?', ui.ButtonSet.YES_NO) === ui.Button.YES) {
        return plcArchiveSetTarget();
      }
    } else {
      ui.alert('출석부 보관', res.message, ui.ButtonSet.OK);
    }
  } catch (e) {}
  return res.message;
}

// 매주 토요일 밤 9시 (트리거). 창을 띄울 수 없으므로 로그만 남긴다.
// 보기용 시트가 정해지지 않은 기수면 조용히 건너뛴다 — 메뉴에서 지정하면 다음 주부터 돈다.
// 그 밖의 실패(시트를 못 엶 · 다른 기수의 시트)는 오류로 끝낸다 → 트리거 실패 메일로 알 수 있다.
function plcArchiveWeekly() {
  var res = plcArchiveCopy_();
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
// 복사
// ============================================================================

// 출석부(DB) → 보기용 스프레드시트 '출석부(강의명)' (값만, 서식은 그대로)
//
// 탭을 통째로 복사(copyTo)한 뒤 **원본에서 읽은 값**으로 덮어쓴다. 복사본의 수식은 보기용 파일에서
// 다시 계산되면 'DB참조' 같은 탭이 없어 #REF! 가 된다 — 그래서 복사본에서 굳히지 않고,
// 작업 시트에서 계산된 값을 그대로 옮긴다.
// 서식 · 조건부서식 · 열 너비 · 행 높이 · 병합 · 틀 고정 · 드롭다운은 copyTo 가 그대로 옮긴다.
// (조건부서식 중 다른 탭을 참조하는 맞춤 수식은 다른 파일로는 따라가지 못할 수 있다)
function plcArchiveCopy_() {
  var t = pullTargets_();
  var ss = null;
  try { ss = SpreadsheetApp.getActive(); } catch (e) {}
  if (!ss) ss = SpreadsheetApp.openById(t.sheetId);
  var src = ss.getSheetByName(t.roster);
  if (!src) throw new Error("'" + t.roster + "' 시트를 찾을 수 없습니다.");
  var tz = Session.getScriptTimeZone();

  var cohortId = arcCohortId_();
  var targetId = PropertiesService.getScriptProperties().getProperty(ARC_PROP_PREFIX + cohortId);
  if (!targetId) {
    return { needTarget: true, message: cohortId + ' 의 보기용 시트가 정해지지 않아 건너뜁니다 — PLC → 보기용 시트 지정 (기수마다 한 번).' };
  }

  var rows = src.getMaxRows(), cols = src.getMaxColumns();
  var values = src.getRange(1, 1, rows, cols).getValues();
  var layout = arcLayout_(values, tz);

  // 다른 기수의 시트면 멈춘다 (4기로 바꾸는 중인데 3기 보기용 시트로 복사되지 않게)
  var sessions = sbGetAll_('sessions?select=session_date&cohort_id=eq.' + encodeURIComponent(cohortId) + '&order=session_date');
  plcSheetMatchesCohort_(layout.dateCols, sessions, cohortId);

  var pick = arcLatestSession_(layout, new Date());
  if (!pick) return { message: '아직 지난 수업이 없어 복사하지 않았습니다.' };
  var name = '출석부(' + pick.label + ')';

  var target = SpreadsheetApp.openById(targetId);
  var copy = src.copyTo(target);
  copy.getRange(1, 1, rows, cols).setValues(values);   // 수식 → 값 (서식은 건드리지 않는다)

  var replaced = false;
  var old = target.getSheetByName(name);
  if (old) { target.deleteSheet(old); replaced = true; }
  copy.setName(name);

  var msg = cohortId + ' · ' + target.getName() + " 에 '" + name + "' (" + pick.key + ' 기준, 값만) ' +
            (replaced ? '— 같은 이름의 탭을 최신으로 바꿨습니다.' : '을 만들었습니다.');
  plcLog_(msg);
  return { message: msg, name: name, replaced: replaced };
}

// ============================================================================
// 결석자 · 특이사항 확인 (필터)
// ============================================================================

// 출석부(DB) 에 필터를 건다 — A열(.note) 메모가 있거나, 가장 최근 수업의 출결이 X · 과제 · 돌봄인 줄만.
// ⚠️ 시트 기본 필터라 이 탭을 보는 **모든 사람**에게 같이 걸린다. 다 보려면 PLC → 필터 해제.
function plcAbsenceFilter() {
  var t = pullTargets_();
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(t.roster);
  if (!sheet) throw new Error("'" + t.roster + "' 시트를 찾을 수 없습니다.");
  var tz = Session.getScriptTimeZone();

  var lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn();
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var layout = arcLayout_(values, tz);
  var pick = arcLatestSession_(layout, new Date());
  if (!pick) throw new Error('지난 수업 날짜를 찾지 못했습니다.');

  var headerRow = layout.headerRowIdx + 1;          // 1부터 센 행 번호
  var firstData = headerRow + 1;
  var colL = arcColLetter_(pick.col + 1);

  var old = sheet.getFilter();
  if (old) old.remove();
  var range = sheet.getRange(headerRow, 1, lastRow - headerRow + 1, lastCol);
  var filter = range.createFilter();
  // 필터의 맞춤 수식은 첫 데이터 줄 기준으로 적는다 (줄마다 행 번호가 따라 바뀐다)
  var formula = '=OR(LEN(TRIM(TO_TEXT($A' + firstData + ')))>0, REGEXMATCH(TRIM(TO_TEXT($' + colL + firstData + ')), "^(' +
                ARC_FLAG_STATUS.join('|') + ')$"))';
  filter.setColumnFilterCriteria(1, SpreadsheetApp.newFilterCriteria().whenFormulaSatisfied(formula).build());

  // 몇 명이 걸렸는지 (화면에 알리는 용도 — 필터와 같은 규칙)
  var n = 0;
  for (var r = layout.headerRowIdx + 1; r < values.length; r++) {
    var note = String(values[r][0] == null ? '' : values[r][0]).trim();
    var st = String(values[r][pick.col] == null ? '' : values[r][pick.col]).trim();
    if (note || ARC_FLAG_STATUS.indexOf(st) !== -1) n++;
  }
  var msg = pick.label + ' (' + pick.key + ') 기준 — 메모가 있거나 결석 · 과제 · 돌봄인 ' + n + '줄만 보입니다.\n' +
            '이 필터는 이 탭을 보는 모두에게 걸립니다. 다 보려면 PLC → 필터 해제.';
  try { ss.toast(msg, '결석자 · 특이사항', 10); } catch (e) {}
  plcLog_(msg);
  return msg;
}

function plcAbsenceFilterClear() {
  var t = pullTargets_();
  var sheet = SpreadsheetApp.getActive().getSheetByName(t.roster);
  var f = sheet && sheet.getFilter();
  if (f) f.remove();
  var msg = f ? '필터를 풀었습니다.' : '걸린 필터가 없습니다.';
  try { SpreadsheetApp.getActive().toast(msg, '필터 해제', 5); } catch (e) {}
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
// 연도가 없는 MM/DD 라, 오늘보다 일주일 넘게 뒤인 날짜는 작년으로 본다 (1월에 12월 머리글).
function arcLatestSession_(layout, today) {
  var t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  var best = null;
  for (var i = 0; i < layout.dateCols.length; i++) {
    var dc = layout.dateCols[i];
    if (ARC_SKIP_LABELS[dc.label]) continue;
    var mm = Number(dc.key.slice(0, 2)), dd = Number(dc.key.slice(3, 5));
    var d = new Date(t0.getFullYear(), mm - 1, dd);
    if (d.getTime() - t0.getTime() > 7 * 86400000) d = new Date(t0.getFullYear() - 1, mm - 1, dd);
    if (d.getTime() > t0.getTime()) continue;
    if (!best || d.getTime() > best.time) best = { col: dc.col, key: dc.key, label: dc.label || dc.key, time: d.getTime() };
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
