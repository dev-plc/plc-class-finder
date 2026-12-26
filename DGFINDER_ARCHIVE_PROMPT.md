# DGfinder 인계 — 출석부 보관(보기용 시트) · 결석자 확인 메뉴

DGfinder Code 대화에 **아래 `---` 사이를 통째로** 붙여넣으세요. 코드까지 다 들어 있습니다.
classfinder 쪽 구현은 `plc-class-finder` 의 `scripts/gas/archiveAttendance.js` 입니다.

---

# 작업: 매주 출석부를 보기용 스프레드시트에 값만 보관한다

## 무엇을 만드나

출석부 스프레드시트에 메뉴를 하나 답니다. 웹앱(`doGet`/`doPost`)도 프론트엔드도 건드리지 않습니다.

```
작업 시트 '출석부' 탭 ──(매주 자동 · 또는 메뉴)──→ 보기용 스프레드시트 '출석부(35강)' 탭
  수식이 살아 있다                                 값만 · 서식은 그대로 · 수식 0개
```

| 메뉴 (출석부 보관) | 하는 일 |
|---|---|
| 결석자·특이사항 확인 | 메모가 있거나 가장 최근 강의가 `X` · `과제` 인 줄만 보이게 필터 |
| 필터 해제 | 그 필터를 푼다 |
| 지금 보관 | 기다리지 않고 지금 한 번 복사 |
| 보기용 시트 지정 | 주소를 붙여 넣으면 기억하고, 매주 자동 복사를 켠다. **과정마다 한 번** |
| 자동 보관 끄기 | 매주 자동 복사를 끈다 |
| 점검 (읽기만) | 탭 · 날짜 · 다음에 만들 탭 이름 · `IMPORTRANGE` 개수를 보여 준다 |

- 탭 이름은 `출석부(강의명)`. 강의명은 오늘까지의 수업 중 가장 최근 것에서 자동으로 고릅니다
- 같은 이름의 탭이 있으면 최신으로 바꿔 넣습니다. 늦게 고친 출석이 반영됩니다
- `휴강` · `자유교제` 주에는 새 탭이 생기지 않고, 직전 강의 탭이 그날 상태로 바뀝니다

## 왜 필요한가

**classfinder 에서 난 일.** 보관 탭을 작업 시트 안에 수식째 복사해 뒀더니, 사람마다 외부 교인 DB 를
가져오는 `IMPORTRANGE` 가 약 8,000개 쌓였습니다. 시트를 여는 데만 132~186초가 걸려 동기화가 실패했습니다.

**DG 의 지금 상태 (2026-12-26, 보기용 파일의 `출석부(35강)의 사본` 탭을 읽어 확인).**

- 손으로 탭을 복사해 와서 **수식이 그대로 살아 있습니다.** 살펴본 줄마다 Gen · Age · 결혼에 `IMPORTRANGE` 가 하나씩, 3개입니다
- **담당교역자 칸이 대부분 `미등록` 으로 나옵니다.** 수식이 `DB참조` 탭을 찾는데 보기용 파일에는 그 탭이 없습니다.
  `IFERROR` 가 감싸고 있어 오류도 안 보입니다. 장소도 여러 줄이 `정보 없음` 입니다

그래서 보관본은 **다른 파일에, 값으로만** 남깁니다. 작업 시트에는 아무것도 늘지 않습니다.

## 먼저 확인해 주세요

보기용 파일의 사본 탭으로 미루어 본 구조입니다. **작업 시트는 직접 보지 못했으니** 맞는지 먼저 봐 주세요.

| 항목 | 짐작 | 다르면 |
|---|---|---|
| 1행 | 과정 이름 (`DG-2026`) | 코드는 쓰지 않음 |
| 2행 | 강의명 (`1강` … `37강`, `자유교제`), A2 에 이번 강의 | 머리글 바로 윗줄이면 됨 |
| 3행 | 머리글. `.note` 가 A열, `ID` 가 J열, Q열부터 날짜 | `DGA_ID_HEADER` · `DGA_NOTE_HEADER` |
| 날짜 칸 | 연도가 있는 진짜 날짜 | `8/9` 같은 글자여도 됨 |
| 출석부 탭 이름 | **모름** | `DGA_ROSTER_TAB` 을 꼭 고친다 |

그리고 이것도 봐 주세요.

1. 작업 시트에 **붙어 있는** Apps Script 프로젝트가 있는지 (시트 → 확장 프로그램 → Apps Script). 이 코드는 거기에 넣습니다
2. 그 프로젝트에 이미 `onOpen` 이 있는지. 있으면 그 안에 한 줄만 더합니다
3. 작업 시트 안에 지난 주차 탭이 쌓여 있는지. `점검` 메뉴가 탭별 `IMPORTRANGE` 개수를 알려 줍니다

## 사용자에게 물어볼 것

괄호 안은 코드에 넣어 둔 기본값입니다. 답을 받으면 코드 위쪽 값만 고치면 됩니다.

1. 자동 보관 요일과 시각 (토요일 밤 9~10시 사이). **그 주 결석자 메모를 다 적은 뒤**여야 합니다
2. 결석자 확인에 넣을 값 (`X` · `과제`). 다른 표시도 쓰는지
3. `자유교제` 주는 건너뛰어도 되는지 (건너뜀)
4. 보관본은 필터를 푼 채가 좋은지 (푼 채로, 전체가 보이게). 지금 손 복사본에는 결석자 필터가 걸려 있습니다
5. 먼저 만든 손 복사본 탭들은 그대로 둘지 (안 건드림)

## 지킬 것 — 왜 이렇게 짰나

**1. 값은 작업 시트에서 읽는다. 복사본에서 굳히지 않는다.**
복사본의 수식은 보기용 파일에서 다시 계산돼 이미 틀려 있습니다. 위의 `미등록` 이 그것입니다.
작업 시트의 값을 먼저 읽어 두고, 탭을 `copyTo` 로 옮긴 뒤, 그 값을 덮어씁니다.

**2. 수식이 든 칸만 덮어쓴다.**
`setValues` 로 전체를 다시 쓰면 글자로 적힌 `0101…` 이나 `08/09` 가 숫자 · 날짜로 바뀔 수 있습니다.
나머지 칸은 `copyTo` 가 이미 그대로 옮겼습니다.

**3. 퍼진 값을 챙긴다.**
`ARRAYFORMULA` · `QUERY` 는 첫 칸만 값으로 바꾸면 옆 칸들이 비어 버립니다.
한 번 다시 읽어, 비어 버린 칸을 원본 값으로 채웁니다.

**4. 새 과정으로 넘어가면 멈춘다.**
시트를 새 과정으로 갈아엎은 뒤에도 자동 보관은 돕니다. 막지 않으면 지난 과정의 보기용 시트에 새 명단이 섞입니다.
지정할 때 수업 날짜를 기억해 두고, 절반 이상 겹치지 않으면 복사하지 않습니다.
시트에 적힌 표식(`DG-2026`)으로 대조하지 마세요. classfinder 에서 그 칸이 다른 값에 덮여 검사가 2주 동안 꺼져 있었습니다.

**5. 옛 탭은 새 탭이 다 된 뒤에 지운다.** 중간에 실패하면 먼저 있던 보관본이 남아야 합니다.

**6. 실패를 삼키지 않는다.**
자동 보관은 창을 띄울 수 없습니다. 오류로 끝내야 구글이 트리거 실패 메일을 보냅니다. `try` 로 감싸 조용히 넘기지 마세요.

**7. `onOpen` 을 새로 만들지 않는다.** 한 프로젝트에 둘이면 하나가 조용히 집니다. 기존 메뉴가 통째로 사라져도 오류가 없습니다.

**8. 지정은 한 사람이 맡는다.**
트리거는 만든 사람의 계정으로 돌고, 다른 사람에게는 보이지 않습니다. 둘이 지정하면 두 번 돕니다.
그 계정에는 보기용 시트의 **편집** 권한이 있어야 합니다.

**9. 필터는 모두에게 걸린다.** 시트 기본 필터라 그 탭을 보는 사람 전원의 화면이 바뀌고, 먼저 걸려 있던 필터는 없어집니다.

**10. 주소와 이름을 저장소에 남기지 않는다.**
보기용 시트에는 실명이 있습니다. 주소는 메뉴 창에만 붙여 넣고(스크립트 속성에 저장됩니다) 코드 · 문서 · 커밋에 적지 마세요.
문서에 예시가 필요하면 `홍길동1234` 처럼 가짜로 씁니다. 보기용 시트의 공유 범위도 한 번 확인해 주세요.

## 코드

새 스크립트 파일 `dgArchive` 하나입니다. 다른 파일이나 Supabase 에 기대지 않습니다.

```js
// 출석부 보관 · 결석자 확인 (DG) — 출석부 스프레드시트에 붙은 Apps Script 프로젝트용
// 저장만 하면 된다. 웹앱 재배포는 필요 없다. 다른 파일에 기대지 않는다.
// 전역 이름은 전부 dga / DGA_ 로 시작한다 (같은 프로젝트의 다른 파일과 안 부딪히게).

var DGA_VERSION = 1;

// ── 시트에 맞춰 고칠 곳 ─────────────────────────────────────────────
var DGA_ROSTER_TAB  = '출석부(DB)';           // ⚠️ 지금 쓰는 출석부 탭 이름으로
var DGA_ID_HEADER   = 'ID';                   // 머리글 줄을 찾는 열 이름 (위 10줄 안)
var DGA_NOTE_HEADER = '.note';                // 특이사항 메모 열
var DGA_SKIP_LABELS = ['휴강', '자유교제'];   // 보관할 강의로 고르지 않는 강의명
var DGA_FLAG_STATUS = ['X', 'x', '과제'];     // 결석자 확인에 걸리는 값
var DGA_WEEKDAY     = 'SATURDAY';             // 자동 보관 요일 (ScriptApp.WeekDay 이름)
var DGA_HOUR        = 21;                     // 자동 보관 시각 (21 = 밤 9~10시 사이)
var DGA_TZ          = 'Asia/Seoul';
// ────────────────────────────────────────────────────────────────────

var DGA_PROP_TARGET = 'DG_ARCHIVE_TARGET';    // 보기용 스프레드시트 ID (코드에 적지 않고 여기 기억한다)
var DGA_PROP_DATES  = 'DG_ARCHIVE_DATES';     // 그 보기용 시트를 지정한 과정의 수업 날짜들
var DGA_WEEKLY_FN   = 'dgaArchiveWeekly';

// ============================================================================
// 메뉴 — 기존 onOpen 안에서 dgaAddMenu(); 한 줄로 부른다. 여기서 onOpen 을 만들지 않는다.
// ============================================================================

function dgaAddMenu() {
  SpreadsheetApp.getUi().createMenu('출석부 보관')
    .addItem('결석자·특이사항 확인', 'dgaAbsenceFilter')
    .addItem('필터 해제', 'dgaAbsenceFilterClear')
    .addSeparator()
    .addItem('지금 보관', 'dgaArchiveNow')
    .addItem('보기용 시트 지정 (과정마다 한 번)', 'dgaSetTarget')
    .addItem('자동 보관 끄기', 'dgaArchiveOff')
    .addSeparator()
    .addItem('점검 (읽기만)', 'dgaCheck')
    .addToUi();
}

// 보기용 스프레드시트를 정한다. 매주 자동 보관도 여기서 건다.
function dgaSetTarget() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActive();
  var props = PropertiesService.getScriptProperties();
  var layout = dgaRead_(ss).layout;

  var r = ui.prompt('보기용 시트 지정',
    '출석부를 값만 복사해 둘 스프레드시트의 주소(URL)를 붙여 넣으세요.\n' +
    '이 과정 동안은 다시 묻지 않습니다. 매주 ' + dgaWhen_() + '에 자동으로 복사합니다.',
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return '취소';

  var id = dgaSpreadsheetId_(r.getResponseText());
  if (!id) { ui.alert('주소에서 스프레드시트 ID 를 찾지 못했습니다. docs.google.com/spreadsheets/d/… 주소를 붙여 넣으세요.'); return '실패'; }
  if (id === ss.getId()) { ui.alert('지금 이 출석부 시트의 주소입니다. 보기용으로 쓸 다른 스프레드시트의 주소를 넣으세요.'); return '실패'; }
  var target;
  try { target = SpreadsheetApp.openById(id); }
  catch (e) { ui.alert('그 스프레드시트를 열 수 없습니다. 이 계정에 편집 권한이 있는지 확인하세요.\n\n' + e.message); return '실패'; }

  props.setProperty(DGA_PROP_TARGET, id);
  props.setProperty(DGA_PROP_DATES, JSON.stringify(dgaKeys_(layout)));
  dgaRemoveTrigger_();
  ScriptApp.newTrigger(DGA_WEEKLY_FN).timeBased()
    .onWeekDay(ScriptApp.WeekDay[DGA_WEEKDAY]).atHour(DGA_HOUR).inTimezone(DGA_TZ).create();

  var msg = '보기용 시트: ' + target.getName() + '\n매주 ' + dgaWhen_() + '에 자동으로 복사합니다.' + dgaZoneWarn_(ss, target);
  if (ui.alert('보기용 시트 지정', msg + '\n\n지금 한 번 복사할까요?', ui.ButtonSet.YES_NO) === ui.Button.YES) dgaArchiveNow();
  return msg;
}

function dgaArchiveNow() {
  var ui = SpreadsheetApp.getUi();
  var res = dgaCopy_();
  if (!res.needTarget) { ui.alert('출석부 보관', res.message, ui.ButtonSet.OK); return res.message; }
  if (ui.alert('보기용 시트가 아직 없습니다', '지금 지정할까요?', ui.ButtonSet.YES_NO) === ui.Button.YES) return dgaSetTarget();
  return res.message;
}

// 트리거가 부른다. 창을 띄울 수 없다. 실패는 삼키지 않고 오류로 끝낸다 → 구글이 실패 메일을 보낸다.
function dgaArchiveWeekly() {
  var res = dgaCopy_();
  Logger.log(res.message);
  return res.message;
}

function dgaArchiveOff() {
  var n = dgaRemoveTrigger_();
  var msg = n ? '자동 보관을 껐습니다. 다시 켜려면 보기용 시트 지정을 하세요.' : '내 계정으로 켠 자동 보관이 없습니다.';
  SpreadsheetApp.getUi().alert(msg);
  return msg;
}

// 트리거는 만든 사람 것만 보이고 지워진다. 지정은 한 사람(한 계정)이 맡는다.
function dgaRemoveTrigger_() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === DGA_WEEKLY_FN) { ScriptApp.deleteTrigger(t); n++; }
  });
  return n;
}

// ============================================================================
// 복사
// ============================================================================

function dgaCopy_() {
  var ss = SpreadsheetApp.getActive();
  var props = PropertiesService.getScriptProperties();
  var targetId = props.getProperty(DGA_PROP_TARGET);
  if (!targetId) return { needTarget: true, message: '보기용 시트가 정해지지 않아 건너뜁니다.' };

  var src = dgaRead_(ss);
  dgaCheckCourse_(src.layout, props);                     // 다른 과정의 시트면 여기서 멈춘다
  var pick = dgaLatest_(src.layout);
  if (!pick) return { message: '아직 지난 수업이 없어 복사하지 않았습니다.' };
  var name = '출석부(' + pick.name + ')';

  var target = SpreadsheetApp.openById(targetId);
  var copy = src.sheet.copyTo(target);                    // 서식 · 조건부서식 · 열 너비 · 병합 · 틀 고정까지 옮긴다
  var done;
  try {
    var f = copy.getFilter();
    if (f) f.remove();                                    // 보관본은 전체가 보이게 (걸린 채로 두려면 이 두 줄을 지운다)
    done = dgaFreeze_(copy, src.values, src.formulas);
  } catch (e) {
    try { target.deleteSheet(copy); } catch (e2) {}       // 반쯤 된 탭을 남기지 않는다. 먼저 있던 탭은 그대로다
    throw e;
  }
  var old = target.getSheetByName(name);
  if (old) target.deleteSheet(old);                       // 새 탭이 다 된 뒤에만 옛 탭을 지운다
  copy.setName(name);
  props.setProperty(DGA_PROP_DATES, JSON.stringify(dgaKeys_(src.layout)));

  return {
    name: name,
    message: target.getName() + " 에 '" + name + "' 탭을 " + (old ? '최신으로 바꿨습니다' : '만들었습니다') +
             ' (' + pick.date + ' 수업 기준, 수식 ' + done.formulas + '칸을 값으로).' +
             (done.errors ? '\n⚠️ 작업 시트에서 이미 오류였던 칸이 ' + done.errors + '개 있습니다.' : '')
  };
}

// 복사본의 수식을 '작업 시트에서 계산된 값' 으로 바꾼다.
//   · 복사본에서 다시 읽어 굳히지 않는다. 보기용 파일에는 참조하던 탭이 없어 값이 이미 틀려 있다.
//   · 수식이 든 칸만 쓴다. 전부 다시 쓰면 '0123' · '08/09' 같은 글자가 숫자 · 날짜로 바뀐다.
function dgaFreeze_(copy, values, formulas) {
  var isFormula = function (r, c) { return formulas[r][c] !== ''; };
  var n = dgaWriteRuns_(copy, values, isFormula);
  SpreadsheetApp.flush();

  // ARRAYFORMULA · QUERY 처럼 옆 칸까지 퍼지던 값은 첫 칸을 바꾸면 사라진다. 비어 버린 칸을 원본 값으로 채운다.
  var range = copy.getRange(1, 1, values.length, values[0].length);
  var after = range.getValues();
  dgaWriteRuns_(copy, values, function (r, c) { return after[r][c] === '' && values[r][c] !== ''; });
  SpreadsheetApp.flush();

  var left = 0, errors = 0;
  range.getFormulas().forEach(function (row) { row.forEach(function (f) { if (f !== '') left++; }); });
  if (left) throw new Error('보기용 탭에 수식이 ' + left + '칸 남아 멈췄습니다.');
  values.forEach(function (row) { row.forEach(function (v) { if (/^(#(REF|N\/A|VALUE|NAME\?|ERROR|DIV\/0)!?|Loading\.\.\.|로드 중)/.test(String(v))) errors++; }); });
  return { formulas: n, errors: errors };
}

// want(r, c) 인 칸을 열마다 위아래로 이어진 덩어리로 묶어 쓴다
function dgaWriteRuns_(sheet, values, want) {
  var n = 0;
  for (var c = 0; c < values[0].length; c++) {
    for (var r = 0; r < values.length; r++) {
      if (!want(r, c)) continue;
      var block = [], top = r;
      while (r < values.length && want(r, c)) { block.push([dgaKeepText_(values[r][c])]); r++; }
      sheet.getRange(top + 1, c + 1, block.length, 1).setValues(block);
      n += block.length;
    }
  }
  return n;
}

// 숫자 · 날짜 · 수식처럼 생긴 '글자' 는 앞에 ' 를 붙여 글자로 남긴다 (화면에는 안 보인다)
function dgaKeepText_(v) {
  return typeof v === 'string' && /^['=+\-.\d]/.test(v) ? "'" + v : v;
}

// 지정할 때의 과정과 지금 시트가 같은 과정인가 — 수업 날짜가 (적은 쪽의) 절반 이상 겹쳐야 한다.
// 새 과정으로 시트를 갈아엎은 뒤 지난 과정의 보기용 시트에 덮어쓰는 것을 막는다.
function dgaCheckCourse_(layout, props) {
  var saved = JSON.parse(props.getProperty(DGA_PROP_DATES) || '[]');
  if (!saved.length) return;
  var now = dgaKeys_(layout);
  var hit = now.filter(function (k) { return saved.indexOf(k) !== -1; }).length;
  if (hit * 2 >= Math.min(saved.length, now.length)) return;
  throw new Error('보기용 시트를 지정할 때와 수업 날짜가 다릅니다 (' + hit + '/' + now.length + ' 겹침). 복사하지 않았습니다.\n' +
                  '새 과정이면 메뉴에서 보기용 시트 지정을 다시 하세요.');
}

// ============================================================================
// 결석자 · 특이사항 확인 (필터)
// ============================================================================

// 메모가 있거나, 가장 최근 수업이 DGA_FLAG_STATUS 인 줄만 보이게 한다.
// ⚠️ 시트 기본 필터라 이 탭을 보는 모두에게 걸리고, 먼저 걸려 있던 필터는 없어진다.
function dgaAbsenceFilter() {
  var ss = SpreadsheetApp.getActive();
  var src = dgaRead_(ss), sheet = src.sheet, layout = src.layout;
  var pick = dgaLatest_(layout);
  if (!pick) throw new Error('지난 수업 날짜를 찾지 못했습니다.');

  var old = sheet.getFilter();
  if (old) old.remove();
  var headRow = layout.head + 1, first = headRow + 1;
  var filter = sheet.getRange(headRow, 1, Math.max(sheet.getLastRow() - headRow + 1, 2), sheet.getLastColumn()).createFilter();
  // 맞춤 수식은 첫 데이터 줄 기준으로 적는다 (줄마다 행 번호가 따라 바뀐다)
  var formula = '=OR(LEN(TRIM(TO_TEXT($' + dgaCol_(layout.note + 1) + first + ')))>0, ' +
                'REGEXMATCH(TRIM(TO_TEXT($' + dgaCol_(pick.col + 1) + first + ')), "^(' + DGA_FLAG_STATUS.join('|') + ')$"))';
  filter.setColumnFilterCriteria(layout.note + 1, SpreadsheetApp.newFilterCriteria().whenFormulaSatisfied(formula).build());

  var n = 0;
  for (var r = layout.head + 1; r < src.values.length; r++) {
    if (String(src.values[r][layout.note]).trim() || DGA_FLAG_STATUS.indexOf(String(src.values[r][pick.col]).trim()) !== -1) n++;
  }
  var msg = pick.name + ' (' + pick.date + ') 기준 ' + n + '줄만 보입니다. 이 탭을 보는 모두에게 걸립니다. 다 보면 필터 해제를 누르세요.';
  ss.toast(msg, '결석자 · 특이사항', 10);
  return msg;
}

function dgaAbsenceFilterClear() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(DGA_ROSTER_TAB);
  var f = sheet && sheet.getFilter();
  if (f) f.remove();
  var msg = f ? '필터를 풀었습니다.' : '걸린 필터가 없습니다.';
  ss.toast(msg, '필터 해제', 5);
  return msg;
}

// ============================================================================
// 점검 — 아무것도 쓰지 않는다. 붙여넣은 뒤 가장 먼저 눌러 본다.
// ============================================================================

function dgaCheck() {
  var ss = SpreadsheetApp.getActive();
  var L = ['dgArchive v' + DGA_VERSION];
  try {
    var src = dgaRead_(ss), d = src.layout.dates, pick = dgaLatest_(src.layout);
    L.push("출석부 탭: '" + DGA_ROSTER_TAB + "' · 머리글 " + (src.layout.head + 1) + '행 · 메모 ' + dgaCol_(src.layout.note + 1) + '열');
    L.push('수업 날짜: ' + d.length + '개 (' + d[0].date + ' ~ ' + d[d.length - 1].date + ')');
    L.push('지금 보관하면: ' + (pick ? "'출석부(" + pick.name + ")' (" + pick.date + ')' : '지난 수업 없음'));
  } catch (e) { L.push('❌ ' + e.message); }

  var id = PropertiesService.getScriptProperties().getProperty(DGA_PROP_TARGET);
  if (!id) L.push('보기용 시트: 아직 지정 안 함');
  else {
    try { var t = SpreadsheetApp.openById(id); L.push('보기용 시트: ' + t.getName() + dgaZoneWarn_(ss, t)); }
    catch (e) { L.push('보기용 시트: ❌ 열 수 없음'); }
  }
  var trig = ScriptApp.getProjectTriggers().filter(function (x) { return x.getHandlerFunction() === DGA_WEEKLY_FN; }).length;
  L.push('자동 보관 (내 계정): ' + (trig ? '켜짐 · 매주 ' + dgaWhen_() : '꺼짐'));

  // 외부 파일을 가져오는 수식이 어느 탭에 몇 개나 쌓였나 (시트가 느려지는 원인)
  var heavy = [], total = 0;
  ss.getSheets().forEach(function (sh) {
    var n = 0;
    try {
      sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.max(sh.getLastColumn(), 1)).getFormulas().forEach(function (row) {
        row.forEach(function (f) { if (/IMPORTRANGE/i.test(f)) n++; });
      });
    } catch (e) {}                                        // 차트만 있는 탭
    if (n) { heavy.push({ name: sh.getName(), n: n }); total += n; }
  });
  heavy.sort(function (a, b) { return b.n - a.n; });
  L.push('IMPORTRANGE 수식: 모두 ' + total + '개' + heavy.slice(0, 10).map(function (h) { return '\n  · ' + h.name + ' ' + h.n; }).join(''));

  var msg = L.join('\n');
  SpreadsheetApp.getUi().alert('출석부 보관 점검', msg, SpreadsheetApp.getUi().ButtonSet.OK);
  return msg;
}

// ============================================================================
// 도우미
// ============================================================================

function dgaRead_(ss) {
  var sheet = ss.getSheetByName(DGA_ROSTER_TAB);
  if (!sheet) throw new Error("'" + DGA_ROSTER_TAB + "' 탭이 없습니다. 코드 위쪽 DGA_ROSTER_TAB 을 지금 쓰는 탭 이름으로 고치세요.");
  var range = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  var values = range.getValues();
  return { sheet: sheet, values: values, formulas: range.getFormulas(), layout: dgaLayout_(values, ss.getSpreadsheetTimeZone()) };
}

// 머리글 줄(ID 가 있는 줄) · 그 윗줄(강의명) · 날짜 열
function dgaLayout_(values, tz) {
  var low = function (v) { return String(v).trim().toLowerCase(); };
  var head = -1;
  for (var i = 0; i < Math.min(10, values.length) && head === -1; i++) {
    if (values[i].map(low).indexOf(low(DGA_ID_HEADER)) !== -1) head = i;
  }
  if (head === -1) throw new Error("위 10줄 안에서 '" + DGA_ID_HEADER + "' 머리글을 찾지 못했습니다.");
  var note = values[head].map(low).indexOf(low(DGA_NOTE_HEADER));
  if (note === -1) throw new Error("'" + DGA_NOTE_HEADER + "' 머리글을 찾지 못했습니다.");

  var dates = [];
  values[head].forEach(function (raw, c) {
    var p = dgaParseDate_(raw, tz);
    if (p) dates.push({ col: c, y: p.y, md: p.md, key: p.y ? p.y + '-' + p.md : p.md, label: head ? String(values[head - 1][c]).trim() : '' });
  });
  if (!dates.length) throw new Error('머리글 줄에서 날짜 열을 찾지 못했습니다.');
  dgaFillYears_(dates);
  dates.forEach(function (d) { d.date = d.y + '-' + d.md; });
  return { head: head, note: note, dates: dates };
}

// 날짜 칸 → { y, md: 'MM-DD' }. 연도가 없는 글자('8/9')면 y 는 0.
// ⚠️ 진짜 날짜 칸은 스크립트가 아니라 **스프레드시트의** 시간대로 읽는다. 다르면 하루가 밀린다.
function dgaParseDate_(raw, tz) {
  if (raw instanceof Date) {
    var s = Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
    return { y: Number(s.slice(0, 4)), md: s.slice(5) };
  }
  var pad = function (n) { return ('0' + n).slice(-2); };
  var m = String(raw).trim().match(/^(?:(\d{4})\s*[.\/\-]\s*)?(\d{1,2})\s*[.\/\-]\s*(\d{1,2})\.?$/);
  if (!m || m[2] < 1 || m[2] > 12 || m[3] < 1 || m[3] > 31) return null;
  return { y: Number(m[1] || 0), md: pad(m[2]) + '-' + pad(m[3]) };
}

// 연도 없는 날짜에 연도를 붙인다: 왼쪽부터 커진다고 보고, 작아지면 해를 넘긴 것이다.
// 첫 수업이 오늘부터 60일 넘게 뒤로 나오면 작년에 시작한 과정이다.
function dgaFillYears_(dates) {
  var list = dates.filter(function (d) { return !d.y; });
  if (!list.length) return;
  var today = dgaToday_(), y = Number(today.slice(0, 4));
  if ((new Date(y + '-' + list[0].md) - new Date(today)) / 86400000 > 60) y--;
  var prev = '';
  list.forEach(function (d) { if (d.md < prev) y++; prev = d.md; d.y = y; });
}

// 오늘까지(오늘 포함) 가장 최근 수업. 강의명이 비면 날짜로, 같은 강의명이 여럿이면 날짜를 덧붙여 부른다
// (안 그러면 '자유교제' 처럼 반복되는 이름끼리 서로 덮어쓴다).
function dgaLatest_(layout) {
  var today = dgaToday_(), best = null;
  layout.dates.forEach(function (d) {
    if (DGA_SKIP_LABELS.indexOf(d.label) !== -1 || d.date > today) return;
    if (!best || d.date > best.date) best = d;
  });
  if (!best) return null;
  var same = layout.dates.filter(function (d) { return d.label === best.label; }).length;
  return { col: best.col, date: best.date, name: !best.label ? best.md : same > 1 ? best.label + ' ' + best.md : best.label };
}

function dgaToday_() { return Utilities.formatDate(new Date(), DGA_TZ, 'yyyy-MM-dd'); }

function dgaKeys_(layout) { return layout.dates.map(function (d) { return d.key; }); }

function dgaWhen_() {
  var ko = { SUNDAY: '일', MONDAY: '월', TUESDAY: '화', WEDNESDAY: '수', THURSDAY: '목', FRIDAY: '금', SATURDAY: '토' };
  return ko[DGA_WEEKDAY] + '요일 ' + DGA_HOUR + '~' + (DGA_HOUR + 1) + '시 사이';
}

// 두 파일의 시간대가 다르면 날짜가 나오는 수식의 값이 하루 밀릴 수 있다
function dgaZoneWarn_(a, b) {
  var z = function (s) { return Utilities.formatDate(new Date(), s.getSpreadsheetTimeZone(), 'Z'); };
  return z(a) === z(b) ? '' : '\n⚠️ 두 시트의 시간대가 다릅니다. 보기용 시트의 파일 → 설정 → 시간대를 출석부와 맞추세요.';
}

function dgaSpreadsheetId_(text) {
  var s = String(text || '').trim();
  var m = s.match(/\/d\/([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : '';
}

function dgaCol_(n) {
  var s = '';
  while (n > 0) { s = String.fromCharCode(65 + (n - 1) % 26) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
```

## 붙이는 순서

1. 출석부 작업 시트 → 확장 프로그램 → Apps Script → 새 스크립트 파일 `dgArchive` → 위 코드 붙여넣기
2. 코드 위쪽 `DGA_ROSTER_TAB` 을 지금 쓰는 출석부 탭 이름으로 고친다
3. 메뉴를 단다
   - `onOpen` 이 이미 있으면 그 안에 `dgaAddMenu();` 한 줄을 넣는다
   - 하나도 없으면 `function onOpen() { dgaAddMenu(); }` 를 만든다
4. 저장 → 시트 새로고침 → **출석부 보관 → 점검**. 처음 한 번 권한 승인 창이 뜬다
5. 점검 결과가 맞으면 **보기용 시트 지정** → 주소 붙여넣기 → '지금 한 번 복사' 예

시트에 붙은 프로젝트라 저장만 하면 됩니다. 웹앱 재배포는 필요 없습니다.

## 확인표

- [ ] 점검: 머리글 행 · 날짜 개수 · '지금 보관하면' 의 강의명이 맞다
- [ ] 보기용 시트에 `출석부(강의명)` 탭이 생겼고, **담당교역자 · 장소 · Gen · Age · 결혼이 작업 시트와 같다**
- [ ] 그 탭의 아무 칸이나 눌러도 수식이 없다
- [ ] 날짜 머리글이 하루 밀리지 않았고, 0 으로 시작하는 연락처의 0 이 남아 있다
- [ ] 색 · 열 너비 · 틀 고정이 그대로다 (다른 탭을 참조하는 조건부서식은 안 따라올 수 있다)
- [ ] '지금 보관' 을 한 번 더 눌러도 탭이 늘지 않는다
- [ ] 작업 시트의 탭 수와 내용이 그대로다
- [ ] 결석자·특이사항 확인 → 맞는 줄만 보인다 → 필터 해제로 전부 돌아온다
- [ ] 첫 자동 보관 다음 날: 탭이 생겼고, Apps Script '실행' 에 `dgaArchiveWeekly` 가 '완료됨' 이다

## 어디까지 확인됐나

- 이 코드는 **가짜 시트를 흉내 낸 환경에서만** 시험했습니다 (37가지, 모두 통과). 실제 구글 시트에서는 아직 돌려 보지 않았습니다
- 글자 앞의 `'` 처리와 글자 → 숫자 변환은 구글 문서로 확인하지 못했습니다. 확인표의 연락처 · 날짜 줄에서 봐 주세요
- classfinder 는 2026-12-24 에 붙였고, 첫 자동 보관(12/26 밤) 결과는 이 문서를 쓸 때 아직 확인 전입니다
- classfinder 와 다른 점: Supabase 대신 기억해 둔 날짜로 과정을 대조하고, 수식 칸만 덮어쓰고, 보관본의 필터를 풀고,
  자동 보관 끄기와 점검 메뉴가 더 있습니다

---
