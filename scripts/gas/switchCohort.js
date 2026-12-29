// 기수 전환 — 시트에 붙은 프로젝트용
//
// 붙이는 곳: 출석부 스프레드시트 → 확장 프로그램 → Apps Script → 새 파일 'switchCohort'.
//   dbPull.js · archiveAttendance.js 와 **같은 프로젝트**에 있어야 한다.
//   웹앱 프로젝트(doGet.js)가 아니다. 재배포는 필요 없다 — 저장만 하면 된다.
//
// PLC → 기수 전환 (메뉴는 dbPull.js 의 plcAddMenu). 차례는 COHORT_SWITCH.md:
//   1. 다음 기수 준비 탭     '4기 준비' 탭을 만들고 출석부(DB) 에 남아 있는 분들을 옮겨 적는다. 거기서 명단 · 일정을 짠다
//   2. 지난 기록 넣기        지난 기수들의 기록을 강의 이름에 맞춰 준비 탭에 채운다 (◎ · X · 과제)
//   3. 기수 바꾸기           3기를 '미수료자(3기)' 로 보관하고 출석부(DB) 를 준비 탭의 내용으로 바꾼다. '수료자(4기)' · '하차' 탭도 만든다
//   4. 앱을 새 기수로 바꾸기  시트 → DB 동기화를 '활성 기수로 지정' 을 켜고 돌린다. 끝날 때까지 보고 결과를 알려 준다 (GitHub 을 열지 않는다)
// PLC → 일정 맞추기 (기수 중에 휴강이 생기거나 옮겨질 때):
//   출석부(DB) 3행 강의명 · 4행 날짜를 고친 뒤 누르면, 적힌 기록을 그 강의의 새 자리로 옮기고 김밥 · 하차 · 수료자 탭을 맞춘다
//
// 핵심 변경 (v53):
//   - '4. 앱을 새 기수로 바꾸기' (plcNextApp). 전에는 GitHub → Actions 화면에서 기수 ID 를 적고 켤 것을 골라 돌려야 했다.
//     앱을 맡는 분이 모두 GitHub 을 다룰 줄 아는 것은 아니다. 3번과 '일정 맞추기' 도 끝에서 바로 이어서 할지 묻는다.
//     실행은 웹앱(doGet.js v46)에 부탁한다 — GitHub 토큰은 그쪽에만 있다. 웹앱 주소는 공개라, 무엇을 할지는
//     시트 파일의 숨은 메타데이터에 적고 번호만 보낸다 (시트를 고칠 수 있는 사람만 적을 수 있다).
//   - 안전 검사에 걸려 멈추면 까닭을 보여 주고, 모두 맞으면 건너뛰고 넣을지 묻는다.
//   - 휴강 주에 ◎ · X 가 적힌 줄을 알려 준다. 지난 기수 탭의 줄을 그대로 붙이면 휴강 주가 달라 기록이 한 칸씩 밀린다.
//
// 핵심 변경 (v52):
//   - '일정 맞추기' (plcScheduleAlign). 전에는 일정을 여러 탭에 맞추는 일을 기수를 바꿀 때 한 번만 했다. 그 뒤에 3행 이름만 고치면
//     교리6 의 ◎ 가 휴강 자리에 남고, 김밥 · 하차 · 수료자 탭은 옛 일정으로 남았다.
//     어느 열의 기록이 어느 강의 것인지는 준비 탭처럼 4행 날짜 칸의 메모로 안다 (SWC_MARK) — 이름만 고쳤는지 열을 끼워 넣었는지 갈린다.
//   - O 가 하나라도 있는 주는 이미 한 수업이라 옮기지 않는다. 그런 주의 이름 · 날짜가 바뀌었으면 아무것도 안 하고 멈춘다.
//   - 열만 끼워 넣고 날짜를 안 고쳤으면 첫 수업부터 한 주씩 다시 적어 준다.
//
// 핵심 변경 (v51):
//   - 기수를 바꿀 때 새 기수의 '수료자(4기)' · '하차' 탭을 만든다 (swcTabs_). 미리 만들어 둔 '수료자(4기)' 는 적힌 분을 그대로 두고
//     강의명 · 날짜 · 기록만 새 일정에 맞춘다 (전에는 지우라고 안내했다). 이미 바꾼 시트에서 3번을 다시 누르면 없는 탭만 만든다.
//   - '수료' 수식이 강의명 줄을 'ID' 줄에서 찾는다. 전에는 3행으로 박혀 있어, 줄을 그대로 복사해 수료자 탭(강의명 4행) ·
//     하차 탭(1행)에 붙이면 깨졌다.
//   - 강의명을 옮긴 뒤 기록을 옮겨 적다가 메모를 못 적고 끊기면, 다시 누를 때 한 번 더 옮겨졌다. 이제 되돌려 둔다.
//
// 핵심 변경 (v50):
//   - 조 사이에 빈 줄을 하나씩 넣는다 (출석부(DB) 를 늘 그렇게 써 왔다). 1번은 조별로 모아 만들고, 정렬하면 빈 줄이 맨 아래로
//     몰리므로 2 · 3번이 없어진 자리에 다시 넣는다 (swcGap_). 같은 조가 떨어져 있으면 넣지 않고 알려 준다.
//
// 핵심 변경 (v49):
//   - 준비 탭에서 3행 강의명을 옮기면(휴강 주가 다를 때) 이미 적힌 기록도 그 강의를 따라간다. v48 은 1번에서 ◎ 를 먼저 채우므로,
//     그 뒤에 이름만 옮기면 교리7 의 ◎ 가 교리6 자리에 남았다. 어느 강의의 기록인지는 4행 날짜 칸의 메모로 안다 (SWC_MARK).
//   - 3행에 강의가 빠지거나 두 번 있으면 기록을 건드리지 않는다. 이름을 고치는 중이다.
//   - 새 기수의 '수료자(4기)' 탭이 미리 있는데 날짜가 옛것이면 알려 준다. 그대로 두면 과제 자동 반영이 그 탭을 직전 기수로 읽어
//     3기의 늦은 과제를 어디에도 적지 않는다 (homeworkToAttendance 의 prevNo).
//
// 핵심 변경 (v48):
//   - 준비 탭을 만들 때 '미배정' 뿐 아니라 **출석부(DB) 에 남아 있는 분을 모두** 옮긴다. 이 교육은 중간에 들어와 다음 기수로
//     이어 듣는 분이 대부분이다 (3기 끝에 조가 있는 82명 중 수료는 11명). v47 은 그분들을 손으로 적게 했다.
//     빼는 것은 다 마친 분뿐이고, 역할(튜터 · 서브튜터)이 있으면 마쳤어도 옮긴다. 규칙은 swcPeople_ 한 곳.
//   - 이미 만든 준비 탭에도 빠진 분을 더할 수 있다 (1번을 다시 누른다). 2 · 3번은 빠진 분을 이름으로 알려 준다.
//   - 지난 기록은 DB 와 함께 지금 출석부(DB) 의 칸도 본다 (아직 DB 에 안 올라간 값까지).
//
// 핵심 변경 (v47):
//   - 처음 만듦. 전에는 사람이 출석부(DB) 의 줄을 지우고 수식 · 날짜를 고친 뒤, DB 에만 찍힌 ◎ 를
//     시트로 내려받았다. 그 사이 10분 트리거가 돌면 시트의 빈칸이 ◎ 를 지웠다.
//     이제 ◎ 는 처음부터 시트에 적힌다. 트리거를 끄고 켤 일도 없다 — 바꾼 뒤 DB 에 새 기수가 생길 때까지는
//     시트 날짜가 활성 기수와 달라 pushAttendanceToDb 가 스스로 멈춘다 (plcSheetMatchesCohort_).
//
// 왜 탭 이름을 맞바꾸지 않나
//   '과제' · '교육및김밥' · '김밥' 의 수식 수천 개가 출석부(DB) 를 가리킨다. 시트의 수식은 이름이 바뀐 탭을
//   따라가므로, 이름을 맞바꾸면 그것들이 전부 보관한 3기를 본다. 그래서 출석부(DB) 탭은 그대로 두고 내용만 바꾼다.
//
// 지우기 전에 남긴다
//   보관 탭이 다 되어 이름까지 붙은 뒤에만 출석부(DB) 를 건드린다. 중간에 끊기면(실행 6분 한도 등) 준비 탭이
//   남아 있으므로 같은 메뉴를 다시 누르면 이어서 한다 (스크립트 속성 PLC_SWITCHING).

var SWC_VERSION = 53;   // 머리말의 '핵심 변경' 과 같이 올린다

var SWC_PROP      = 'PLC_SWITCHING';   // 보관을 마치고 채우는 중인 새 기수 ('4기')
var SWC_WAIT_TEAM = '미배정';
var SWC_MARK      = '이 열의 기록: ';     // 준비 탭 4행 날짜 칸의 메모 — 이 열에 적힌 ◎ · X 가 어느 강의의 것인지
var SWC_HOW_PREP   = "3행 강의명을 옮기면 '지난 기록 넣기' 가 이 열의 기록도 따라 옮깁니다.";
var SWC_HOW_ROSTER = "3행 강의명을 옮긴 뒤 PLC → 일정 맞추기 를 누르면 이 열의 기록도 따라 옮깁니다.";
var SWC_SPARE     = 12;                // 명단 아래에 남길 빈 줄
var SWC_PREP_ROWS = 150;               // 준비 탭의 줄 수 (적어도)
var SWC_TAB_ROWS  = 80;                // 새 '하차' · '수료자' 탭의 빈 줄
var SWC_MAX_ROWS  = 245;               // '김밥' 탭이 받는 줄 수 (250행 − 머리글 5행)
var SWC_LECTURES  = ['교리1', '교리2', '교리3', '교리4', '교리5', '교리6', '교리7', '교리8', '교리9', '교리10', '교리11', '교리12',
                     '성경적대화1', '성경적대화2', '성경적대화3', '성경적대화4'];   // sync-sheet-to-db.mjs 의 CURRICULUM 과 같다


// 앱(DB)에 넣는 일은 웹앱이 GitHub Actions 를 돌려서 한다. 주소는 scripts/supabase-config.js 의 GAS_API_URL 과 같다
var SWC_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbyTTxRbd9dqwxQvSplUwwrheWoQGt3CbYm7JYHNFsqT45B7JjBjaE-563IOqqkOcgVT/exec';
var SWC_WEBAPP_MIN = 46;                   // 이 번호부터 시트 메뉴의 부탁을 받는다 (PLC_GAS_VERSION)
var SWC_TICKET     = 'PLC_SYNC_REQUEST';   // 시트 파일의 숨은 메타데이터 이름 — doGet.js 의 PLC_TICKET_KEY 와 같다
var SWC_ASKED      = 'PLC_SYNC_ASKED';     // 스크립트 속성: 보낸 요청. 다 보기 전에 끊기면 4번을 다시 눌러 이어서 본다
var SWC_ASKED_MS   = 20 * 60 * 1000;
var SWC_WAIT_MS    = 5 * 60 * 1000;        // 메뉴 한 번은 6분까지 돈다

// ============================================================================
// 메뉴
// ============================================================================

// 1. 다음 기수 준비 탭. 지금 출석부(DB) 는 읽기만 한다.
function plcNextPrepare() {
  var ui = SpreadsheetApp.getUi();
  var ctx = swcContext_();
  var have = ctx.ss.getSheetByName(ctx.prepName);
  var title = ctx.nextId + ' 준비 탭';
  var added = have && swcOfferMissing_(ui, title, ctx, have);
  if (added) { ctx.ss.setActiveSheet(have); return swcSay_(ui, title, added); }
  if (!have && ctx.ss.getSheetByName(ctx.archiveName)) return swcSay_(ui, title, '시트는 이미 ' + ctx.nextId + '로 바꿨습니다. 앱은 아직 ' + ctx.nowId + '입니다 — PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기 를 누르세요.');

  var r = ui.prompt(title,
    (have ? "'" + ctx.prepName + "' 탭이 이미 있습니다. 적어 둔 명단은 그대로 둡니다.\n\n날짜를 다시 놓으려면 첫 수업 날짜를 적으세요 (예: 2027-03-07).\n그냥 열려면 비워 두고 확인을 누르세요."
          : ctx.nowId + '와 섞이지 않게 ' + ctx.nextId + ' 명단과 일정을 짤 탭을 만듭니다. 출석부(DB) 에 남아 있는 분들을 옮겨 적고 지난 기록을 채웁니다. 지금 출석부(DB) 는 바뀌지 않습니다.\n\n' +
            '첫 수업 날짜를 적으세요 (예: 2027-03-07). 한 주씩 끝까지 채웁니다.\n아직 모르면 비워 두고 확인을 누르세요.'),
    ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return '취소';

  var first = swcFirstDate_(r.getResponseText(), ctx.lastIso);
  if (first.error) { ui.alert(title, first.error, ui.ButtonSet.OK); return first.error; }

  if (have) {
    if (first.date) swcLayDates_(have, swcRead_(have, ctx.fixed), first.date);
    ctx.ss.setActiveSheet(have);
    return arcToast_(ctx.ss, first.date ? '4행 날짜를 ' + swcKey_(first.date) + ' 부터 한 주씩 다시 놓았습니다. 휴강 주를 확인하세요.' : "'" + ctx.prepName + "' 탭을 열었습니다.");
  }

  var made = swcMakePrep_(ctx, first.date);
  var fill = swcFill_(ctx, made.sheet);
  ctx.ss.setActiveSheet(made.sheet);
  ctx.ss.moveActiveSheet(ctx.roster.getIndex() + 1);
  var msg = "'" + ctx.prepName + "' 탭을 만들었습니다.\n\n" + swcPeopleText_(ctx, made.people) + '\n\n' + swcFillText_(fill) + '\n\n' +
    '1. ' + ctx.nextId + ' 에 안 오실 분은 줄을 지웁니다 (' + ctx.nowId + ' 기록은 보관 탭에 남습니다). 새로 오실 분은 맨 아래 빈 줄에 Team 과 ID 만 적습니다.\n' +
    '2. Team 을 ' + ctx.nextId + ' 조로 고칩니다. 지금은 ' + ctx.nowId + " 조 그대로입니다. 다 고쳤으면 Team 열(I) 머리의 ▼ → '시트 정렬, A → Z' 로 같은 조를 모읍니다. 조 사이의 빈 줄은 4번을 누르면 다시 들어갑니다.\n" +
    '3. 3행 강의명과 4행 날짜를 확인합니다. 휴강 주가 다르면 강의명만 옮겨 적으세요 — 채워진 ◎ 는 4번을 누르면 따라 옮겨집니다. 주차 수가 다르면 열을 넣거나 지웁니다.\n' +
    '4. 다 되면 PLC → 기수 전환 → 지난 기록 넣기.\n\n' +
    ctx.nowId + '가 끝날 때까지 언제든 고쳐도 됩니다. 앱에는 보이지 않습니다.';
  ui.alert(title, msg, ui.ButtonSet.OK);
  return msg;
}

// 2. 지난 기록 넣기. 준비 탭에만 쓴다. 여러 번 눌러도 된다 (그 뒤에 바뀐 것만 더 채운다).
function plcNextFill() {
  var ui = SpreadsheetApp.getUi();
  var ctx = swcContext_();
  var prep = ctx.ss.getSheetByName(ctx.prepName);
  if (!prep) return swcSay_(ui, '지난 기록 넣기', "'" + ctx.prepName + "' 탭이 없습니다. PLC → 기수 전환 → 다음 기수 준비 탭 을 먼저 누르세요.");
  var fill = swcFill_(ctx, prep);
  var check = swcCheck_(ctx, swcRead_(prep, ctx.fixed));
  ctx.ss.setActiveSheet(prep);
  return swcSay_(ui, '지난 기록 넣기', swcFillText_(fill) + swcCheckText_(check) +
    (check.errors.length ? '' : '\n\n✅ 기수 바꾸기에 막히는 것이 없습니다.'));
}

// 3. 기수 바꾸기
function plcNextSwitch() {
  var ui = SpreadsheetApp.getUi(), started = Date.now();
  var title = '기수 바꾸기';
  var ctx = swcContext_();
  var props = PropertiesService.getScriptProperties();
  var resuming = ctx.resuming;
  var prep = ctx.ss.getSheetByName(ctx.prepName);

  if (!prep) {
    if (ctx.ss.getSheetByName(ctx.archiveName)) {
      props.deleteProperty(SWC_PROP);
      return swcSwitched_(ui, title, ctx, '시트는 이미 ' + ctx.nextId + '로 바꿨습니다.', [], started);
    }
    return swcSay_(ui, title, "'" + ctx.prepName + "' 탭이 없습니다. PLC → 기수 전환 → 다음 기수 준비 탭 을 먼저 누르세요.");
  }

  if (!resuming) {
    if (ctx.ss.getSheetByName(ctx.archiveName)) {
      return swcSay_(ui, title, "'" + ctx.archiveName + "' 탭이 이미 있어 멈춥니다 — 아무것도 바꾸지 않았습니다.\n\n직접 만들어 둔 것이면 그 탭의 이름을 바꾸거나 지운 뒤 다시 누르세요.");
    }
    if (swcIso_(new Date()) <= ctx.lastIso) {
      return swcSay_(ui, title, ctx.nowId + '의 마지막 수업(' + ctx.lastIso + ')이 아직 지나지 않았습니다. 앱은 한 기수만 보여 주므로 그 뒤에 바꿉니다.');
    }
    plcSheetMatchesCohort_(arcRead_(ctx.roster).layout.dateCols, ctx.sessions, ctx.nowId);
    if (!ctx.isCopy) pushAttendanceToDb();   // 마지막으로 적은 출석까지 DB 의 지난 기수 기록에 넣고 나서 (사본의 값은 올리지 않는다)
  }

  var fill = resuming ? null : swcFill_(ctx, prep);
  var book = swcRead_(prep, ctx.fixed);
  var check = swcCheck_(ctx, book);
  if (check.errors.length) return swcSay_(ui, title, '아무것도 바꾸지 않았습니다.' + swcCheckText_(check));

  var ask = resuming
    ? ctx.nextId + '로 바꾸던 중에 끊겼습니다. ' + ctx.nowId + "는 '" + ctx.archiveName + "' 에 이미 보관돼 있습니다.\n\n이어서 마무리할까요?"
    : ctx.nowId + ' → ' + ctx.nextId + '\n\n' +
      ctx.nextId + ' ' + check.people + '명 · ' + check.firstIso + ' ~ ' + check.lastIso + ' · ' + book.weeks.length + '주\n' +
      check.teams.map(function (t) { return t.name + ' ' + t.n; }).join(' · ') + '\n\n' +
      (fill.cells['◎'] + fill.cells['X'] + fill.cells['과제'] ? swcFillText_(fill) : '지난 기록이 있는 분 ' + fill.known + '명') + swcCheckText_(check) + '\n\n' +
      '· ' + ctx.nowId + " 출석부는 '" + ctx.archiveName + "' 탭으로 보관합니다.\n" +
      "· 출석부(DB) 를 '" + ctx.prepName + "' 의 내용으로 바꾸고, 준비 탭은 지웁니다.\n" +
      "· '김밥' 탭의 주차 이름과 날짜를 맞춥니다.\n" +
      '· ' + ctx.nextId + "의 '" + swcGradName_(ctx.nextId) + "' · '하차' 탭을 준비합니다. 지금 '하차' 탭은 '하차(" + ctx.nowId + ")' 가 됩니다.\n\n" +
      '몇 분 걸릴 수 있습니다. 진행할까요?';
  if (ctx.isCopy) ask = '이 파일은 사본입니다 — 연습이라 원본 시트 · DB · 앱은 바뀌지 않습니다.\n\n' + ask;
  if (ui.alert(title, ask, ui.ButtonSet.YES_NO) !== ui.Button.YES) return '취소';

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return swcSay_(ui, title, '다른 작업(10분 자동 올리기)이 도는 중입니다. 1분 뒤 다시 누르세요. 아무것도 바꾸지 않았습니다.');
  try {
    if (!resuming) {
      swcOwnFormulas_(ctx);
      swcArchive_(ctx, book);
      props.setProperty(SWC_PROP, ctx.nextId);
    }
    swcMove_(ctx, prep, book);
    swcKimbapHeader_(ctx, book);
    swcRenameOld_(ctx);
    ctx.ss.setActiveSheet(ctx.roster);
    ctx.ss.deleteSheet(prep);                // swcMove_ 가 다 옮겨졌는지 맞대 본 뒤다
    props.deleteProperty(SWC_PROP);
  } catch (e) {
    if (props.getProperty(SWC_PROP) !== ctx.nextId) throw e;   // 보관 전 — 출석부(DB) 는 그대로다
    throw new Error('바꾸는 중에 멈췄습니다: ' + e.message + '\n' + ctx.nowId + "는 '" + ctx.archiveName +
                    "' 에, " + ctx.nextId + " 명단은 '" + ctx.prepName + "' 에 있습니다. PLC → 기수 전환 → 기수 바꾸기 를 다시 누르면 이어서 합니다.");
  } finally {
    lock.releaseLock();
  }
  return swcSwitched_(ui, title, ctx, ctx.nextId + '로 바꿨습니다. ' + ctx.nowId + "는 '" + ctx.archiveName + "' 탭에 있습니다.", check.teams, started);
}

// 4. 앱을 새 기수로 바꾸기. 이미 바꾼 뒤에 누르면 시트의 지금 내용을 다시 넣는다 (관리자 화면의 ⟳ 와 같다)
function plcNextApp() {
  var ui = SpreadsheetApp.getUi(), title = '앱을 새 기수로 바꾸기', started = Date.now(), ctx = swcAlignContext_();
  if (ctx.isCopy) return swcSay_(ui, title, '이 파일은 사본입니다. 앱은 원본 시트를 읽으므로 원본에서 누르세요. 아무것도 하지 않았습니다.');
  return swcAppStart_(ui, title, ctx, started);
}

// 시트를 바꾼 뒤. 하차 · 수료자 탭을 만들고, 앱도 이어서 바꿀지 묻는다
function swcSwitched_(ui, title, ctx, head, teams, started) {
  var tabs = swcTabsText_(ctx), msg = head + '\n\n' + tabs;
  ctx.ss.setActiveSheet(ctx.roster);
  if (ctx.isCopy) return swcSay_(ui, title, msg + '이 파일은 사본입니다. 연습은 여기까지입니다 — 앱은 원본 시트를 읽으므로 4번은 원본에서만 됩니다. 다 보셨으면 이 파일을 지우세요.');

  var link = ctx.ss.getSheetByName('새가족링크'), known = {};
  if (link) link.getRange(1, 1, link.getMaxRows(), 1).getValues().forEach(function (r) { known[String(r[0]).trim()] = 1; });
  var missing = teams.map(function (t) { return t.name; }).filter(function (n) { return n !== SWC_WAIT_TEAM && !known[n]; });
  msg += "'새가족링크' 탭을 " + ctx.nextId + '의 조 · 링크 · 장소로 고치세요.' + (missing.length ? ' 아직 없는 조: ' + missing.join(' · ') : '') + '\n\n';
  var later = 'PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기';
  if (tabs.indexOf('⚠️') === 0) return swcSay_(ui, title, msg + '앱은 아직 ' + ctx.nowId + '를 보여 줍니다. 위의 것을 고친 뒤 ' + later + ' 를 누르세요.');

  msg += '이제 앱도 ' + ctx.nextId + '로 바꿀까요?\n\n· 예 — 지금 바꿉니다. 링크 · 장소는 나중에 고쳐도 됩니다.\n· 아니요 — 시트를 더 보고 나서 ' + later + " 를 누르세요. 그때까지 앱은 " + ctx.nowId +
         '를 보여 주고, 10분 자동 올리기와 ⟳ 는 스스로 멈춰 있습니다 (실패 메일이 와도 정상입니다).';
  plcLog_(title + ' — ' + msg);
  if (ui.alert(title, msg, ui.ButtonSet.YES_NO) !== ui.Button.YES) return msg;
  return msg + '\n' + swcAppStart_(ui, '앱을 새 기수로 바꾸기', swcAlignContext_(), started, true);
}

// ============================================================================
// 4. 앱(DB)에 넣기 — 웹앱을 거쳐 GitHub Actions 의 '시트 → DB 동기화' 를 돌린다
// ============================================================================

// 시트를 살펴보고 물은 뒤 돌린다. yes 면 방금 '예' 라고 한 것이라, 알릴 것이 있을 때만 다시 묻는다.
function swcAppStart_(ui, title, ctx, started, yes) {
  var asked = swcAsked_(ctx.id);
  if (asked) return swcAppWatch_(ui, title, ctx, asked, started);           // 보내 놓고 끝을 못 본 것이 있다

  var no = function (id) { return parseInt(id, 10); }, same = ctx.activeId === ctx.id;
  if (!same && no(ctx.id) !== no(ctx.activeId) + 1) {
    return swcSay_(ui, title, '출석부(DB) 왼쪽 위 A1 칸은 ' + ctx.id + '인데 앱은 ' + ctx.activeId + '입니다. 한 기수씩만 넘어갈 수 있습니다. 아무것도 하지 않았습니다.');
  }
  var book = swcRead_(ctx.roster, ctx.fixed), plan = swcAlignPlan_(ctx, book), check = swcAppCheck_(ctx, book);
  var errors = plan.errors.concat(check.errors);
  if (plan.laid) errors.push('4행 날짜가 맞지 않습니다. PLC → 일정 맞추기 를 먼저 누르세요.');
  if (errors.length) return swcSay_(ui, title, '아무것도 바꾸지 않았습니다.' + swcCheckText_({ errors: errors, warns: [] }));
  if (plan.tabs.length || plan.moved.length) check.warns.push('강의명 · 날짜가 다른 탭과 다릅니다' + (plan.tabs.length ? " ('" + plan.tabs.join("' · '") + "')" : '') + '. 아니요 를 누르고 PLC → 일정 맞추기 를 먼저 누르세요.');

  var iso = swcPlace_(book.weeks, ctx.lastIso).map(swcIso_);
  var ask = (same
    ? '앱은 이미 ' + ctx.id + '입니다. 시트의 지금 내용(명단 · 조 · 장소 · 일정 · 과제 · 김밥)을 앱에 다시 넣을까요? 관리자 화면의 ⟳ 와 같습니다.\n\n'
    : '앱을 ' + ctx.activeId + ' → ' + ctx.id + '로 바꿉니다. ' + ctx.activeId + ' 기록은 그대로 남습니다.\n\n') +
    ctx.id + ' ' + check.people + '명 · ' + iso[0] + ' ~ ' + iso[iso.length - 1] + ' · ' + iso.length + '주' +
    swcCheckText_({ errors: [], warns: check.warns }) + '\n\n보통 1~2분 걸립니다. 결과가 나올 때까지 시트를 닫지 마세요. 진행할까요?';
  if ((!yes || check.warns.length) && ui.alert(title, ask, ui.ButtonSet.YES_NO) !== ui.Button.YES) return '취소';
  return swcAppSync_(ui, title, ctx, { activate: !same }, started);
}

function swcAppCheck_(ctx, book) {
  var out = { errors: [], warns: [], people: 0 }, seen = {}, dup = [], stray = [];
  for (var r = book.headerRowIdx + 1; r < book.values.length; r++) {
    var row = book.values[r], id = pullNormalizeId_(row[book.idCol]);
    if (!id) continue;
    out.people++;
    if (seen[id]) dup.push(id);
    seen[id] = 1;
    if (book.weeks.some(function (w) { return w.label === '휴강' && ['', '-', '−'].indexOf(String(row[w.col] == null ? '' : row[w.col]).trim()) === -1; })) stray.push((r + 1) + '행 ' + id);
  }
  if (!out.people) out.errors.push('명단이 비었습니다.');
  if (dup.length) out.errors.push('같은 아이디가 두 줄입니다: ' + dup.join(', '));
  if (stray.length) out.warns.push('휴강 주에 기록이 적힌 분 ' + stray.length + '명: ' + swcList_(stray) + " — 지난 기수 탭의 줄을 그대로 붙이면 휴강 주가 달라 기록이 한 칸씩 밀립니다. 아니요 를 누르고 그 줄을 강의명에 맞춰 고치세요.");
  return out;
}

// opts: activate 활성 기수로 지정 · skip 기수 검사 건너뛰기
function swcAppSync_(ui, title, ctx, opts, started) {
  var id = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  var nothing = '\n\n앱에는 아무것도 넣지 않았습니다.';
  try {
    var web = swcWebapp_({ action: 'syncStatus', ticket: id });
    if (!(web.version >= SWC_WEBAPP_MIN)) return swcSay_(ui, title, swcOldWebapp_(web.version) + nothing);
    if (!web.success) return swcSay_(ui, title, web.message + nothing);

    // 요청서. 웹앱이 같은 시트에서 이것을 찾아 읽고 지운다 (doGet.js plcTakeTicket_)
    ctx.ss.addDeveloperMetadata(SWC_TICKET, JSON.stringify({ id: id, cohort: ctx.id, activate: !!opts.activate, skip: !!opts.skip, at: Date.now() }),
                                SpreadsheetApp.DeveloperMetadataVisibility.DOCUMENT);
    SpreadsheetApp.flush();
    var sent = swcWebapp_({ action: 'sync', ticket: id });
    if (!sent.success) return swcSay_(ui, title, sent.message + nothing);
  } catch (e) {
    return swcSay_(ui, title, '웹앱에 연결하지 못했습니다: ' + e.message + '\n\n1~2분 뒤 다시 누르세요.');
  }
  var asked = { id: id, cohort: ctx.id, activate: !!opts.activate, skip: !!opts.skip, at: Date.now() };
  PropertiesService.getScriptProperties().setProperty(SWC_ASKED, JSON.stringify(asked));
  return swcAppWatch_(ui, title, ctx, asked, started);
}

// 끝날 때까지 본다
function swcAppWatch_(ui, title, ctx, asked, started) {
  var again = 'PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기 를 다시 누르면 결과를 보여 줍니다.', bad = 0, now;
  for (;;) {
    try { now = swcWebapp_({ action: 'syncStatus', ticket: asked.id }); } catch (e) { now = { success: false, message: e.message }; }
    if (now.success && ['ok', 'failed', 'cancelled'].indexOf(now.state) !== -1) break;
    bad = now.success ? 0 : bad + 1;
    if (bad >= 4) return swcSay_(ui, title, '요청은 보냈는데 결과를 확인하지 못했습니다: ' + now.message + '\n\n1~2분 뒤 ' + again);
    if (Date.now() - started > SWC_WAIT_MS) return swcSay_(ui, title, '아직 도는 중입니다. 시트가 느린 날은 오래 걸립니다.\n\n1~2분 뒤 ' + again);
    ctx.ss.toast((now.state === 'running' ? '넣는 중입니다' : '시작을 기다리는 중입니다') + ' — ' + Math.round((Date.now() - asked.at) / 1000) + '초', '앱에 넣기', 12);
    Utilities.sleep(8000);
  }
  PropertiesService.getScriptProperties().deleteProperty(SWC_ASKED);
  if (now.state === 'ok') return swcSay_(ui, title, swcAppDone_(ctx, asked));
  if (now.state === 'cancelled') return swcSay_(ui, title, '다른 동기화에 밀려 취소됐습니다. 앱은 그대로입니다. 1분 뒤 다시 누르세요.');

  // 멈췄다. 안전 검사에 걸린 것이면 사람이 보고 정한다 (sync-sheet-to-db.mjs 의 runCohortCheck 가 이 말을 찍는다)
  var lines = now.lines || [], guarded = lines.join('\n').indexOf('기수 검사 건너뛰기') !== -1;
  var why = lines.filter(function (l) { return !/기수 검사 건너뛰기|아무것도 쓰지 않고 멈춥니다/.test(l); }).join('\n');
  if (!guarded || asked.skip) return swcSay_(ui, title, '앱에 넣지 못하고 멈췄습니다.\n\n' + why + '\n\n고칠 수 있는 것이면 고치고 다시 누르세요. 모르겠으면 이 창을 그대로 Claude 에게 보여 주세요.');
  var ask = '안전 검사에 걸려 앱에는 아무것도 넣지 않았습니다.\n\n' + why +
    "\n\n시트가 맞고 위에 적힌 것이 모두 일부러 바꾼 것이면 '예' — 검사를 건너뛰고 넣습니다.\n하나라도 이상하면 '아니요' 를 누르고 시트를 먼저 고치세요.";
  plcLog_(title + ' — ' + ask);
  if (ui.alert(title, ask, ui.ButtonSet.YES_NO) !== ui.Button.YES) return ask;
  return swcAppSync_(ui, title, ctx, { activate: asked.activate, skip: true }, started);
}

function swcAppDone_(ctx, asked) {
  var enc = encodeURIComponent(ctx.id), row = sbGet_('cohorts?select=id,is_active,sync_warnings&id=eq.' + enc)[0] || {};
  var n = sbGetAll_('members?select=id&cohort_id=eq.' + enc + '&status=eq.active&order=id').length;
  var weeks = sbGetAll_('sessions?select=session_date&cohort_id=eq.' + enc + '&order=session_date').length;
  var people = swcAppCheck_(ctx, swcRead_(ctx.roster, ctx.fixed)).people;
  if (!row.is_active) return '넣기는 끝났는데 앱의 기수가 ' + ctx.id + '가 아닙니다. 이 창을 Claude 에게 보여 주세요.';
  return (asked.activate ? '앱이 ' + ctx.id + '로 바뀌었습니다.' : '시트의 내용을 앱에 넣었습니다.') + ' 명단 ' + n + '명 · 일정 ' + weeks + '주.' +
    (n !== people ? '\n\n⚠️ 시트의 명단은 ' + people + '명입니다. 넣는 동안 시트를 고쳤으면 관리자 화면에서 ⟳ 를 누르세요.' : '') +
    ((row.sync_warnings || []).length ? "\n\n⚠️ 관리자 화면의 '마지막 동기화' 줄에 확인할 것이 있습니다." : '') +
    (asked.activate ? '\n\n이제 할 일\n' +
      '1. 앱에서 ' + ctx.id + ' 한 분을 조회해 조 · 장소 · 링크를 봅니다. 열려 있던 앱은 새로 고칩니다.\n' +
      "2. 관리자 화면 '김밥' 탭에서 첫 달을 '지금 열기' 합니다 (첫 달은 저절로 열리지 않습니다).\n" +
      '3. ' + ctx.id + ' 보기용 시트를 만들고 PLC → 보기용 시트 지정 을 누릅니다.' : '');
}

// 보낸 지 20분이 안 된 요청
function swcAsked_(cohortId) {
  var asked = null;
  try { asked = JSON.parse(PropertiesService.getScriptProperties().getProperty(SWC_ASKED) || 'null'); } catch (e) {}
  return asked && asked.cohort === cohortId && Date.now() - asked.at < SWC_ASKED_MS ? asked : null;
}

// session 은 옛 웹앱(v45 까지)이 이 요청을 출석 저장으로 읽지 않고 바로 거절하게 하는 말이다
function swcWebapp_(body) {
  body.session = '-';
  var res = UrlFetchApp.fetch(SWC_WEBAPP_URL, { method: 'post', contentType: 'text/plain;charset=utf-8', payload: JSON.stringify(body), muteHttpExceptions: true });
  try {
    return JSON.parse(res.getContentText());
  } catch (e) {
    throw new Error('응답을 읽을 수 없습니다 (' + res.getResponseCode() + ')');
  }
}

function swcOldWebapp_(version) {
  return '웹앱이 옛 코드(v' + (version || '?') + ')입니다. 웹앱 프로젝트에 doGet v' + SWC_WEBAPP_MIN + ' 을 붙여넣고 배포 관리 → 연필 → 새 버전 으로 배포한 뒤 다시 누르세요.';
}

// ============================================================================
// 1. 준비 탭 만들기
// ============================================================================

function swcMakePrep_(ctx, firstDate) {
  var src = arcRead_(ctx.roster), L = src.layout;
  plcSheetMatchesCohort_(L.dateCols, ctx.sessions, ctx.nowId);
  var hr = L.headerRowIdx, first = hr + 2;                         // 첫 데이터 줄 (1부터)
  var from = L.dateCols[0].col, to = L.dateCols[L.dateCols.length - 1].col, width = to + 3;   // + 수료 · 결석횟수
  var idCol = swcCol_(src.values[hr], 'id');
  var tpl = swcTemplates_(src, hr + 1, from, idCol);

  var who = swcPeople_(ctx, src), people = who.move;
  var list = [];                                                   // 조별로 모으고 사이에 빈 줄 하나
  swcByTeam_(people).forEach(function (p) {
    if (list.length && list[list.length - 1].team !== p.team) list.push(null);
    list.push(p);
  });
  var n = Math.min(SWC_MAX_ROWS, Math.max(SWC_PREP_ROWS, list.length + 40));
  if (list.length > n) throw new Error("명단이 '김밥' 탭이 받는 " + SWC_MAX_ROWS + '줄보다 깁니다.');
  var rows = [];
  for (var i = 0; i < n; i++) rows.push(swcRow_(list[i], tpl, idCol, from, width));

  var labels = swcNumberSharing_(L.dateCols.map(function (d) { return swcSquash_(d.label); }));

  var copy = ctx.roster.copyTo(ctx.ss);
  try {
    var filter = copy.getFilter();
    if (filter) filter.remove();
    swcFitRows_(copy, hr + 1 + n);
    var body = copy.getRange(first, 1, n, width);
    copy.getRange(first, 1, n, copy.getMaxColumns()).clearContent().clearNote();   // 칸 메모('이월 ◎' 등)가 남으면 새로 적은 분의 것이 된다
    copy.getRange(first, 1, 1, width).copyTo(body, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    swcIdRule_(ctx.ss, copy.getRange(first, idCol + 1, n, 1));
    swcFormulas_(rows, tpl, first, from, to, idCol);
    body.setValues(rows);
    swcHead_(copy, hr, from, labels, labels.map(function () { return ''; }));
    swcMark_(copy, hr, from, labels, SWC_HOW_PREP);
    copy.getRange(1, 1, 1, 1).setValue(ctx.nextId);
    copy.getRange(2, 1, 1, 1).setValue('');                        // A2 = 결석자 확인에서 볼 강의 (ARC_PICK_CELL)
    if (firstDate) swcLayDates_(copy, { headerRowIdx: hr, from: from, to: to }, firstDate);
    copy.setName(ctx.prepName);
  } catch (e) {
    try { ctx.ss.deleteSheet(copy); } catch (e2) {}                // 반쯤 된 탭을 남기지 않는다
    throw e;
  }
  return { sheet: copy, people: who };
}

// 출석부(DB) 의 누구를 다음 기수로 옮기나 — 이 규칙은 여기 한 곳에만 있다
//   옮긴다: 남아 있는 분 모두 (이어 듣는 분 · 튜터 · '미배정')
//   안 옮긴다: 조가 있고 역할은 없는 분 가운데 16강을 다 마쳤거나(시트 '수료' 의 O) 이미 '수료자(3기)' 탭에 있는 분
// { move: [{ id, row, team, fresh }], done: [아이디], over: [그중 과제가 3번을 넘는 아이디], near: [옮긴 분 가운데 '수료' 가 △ 인 아이디],
//   dup: 같은 아이디라 하나로 합친 줄 수 }
function swcPeople_(ctx, src) {
  var L = src.layout, hr = L.headerRowIdx, header = src.values[hr];
  var idCol = swcCol_(header, 'id'), teamCol = swcCol_(header, 'team'), roleCol = swcCol_(header, 'role');
  var weeks = L.dateCols.filter(function (d) { return SWC_LECTURES.indexOf(swcSquash_(d.label)) !== -1; });
  var gone = swcTabIds_(ctx, ctx.nowId);
  var out = { move: [], done: [], over: [], near: [], dup: 0 }, at = {};
  for (var r = hr + 1; r < src.values.length; r++) {
    var row = src.values[r], id = pullNormalizeId_(row[idCol]);
    if (!id) continue;
    var n = { 'O': 0, '◎': 0, '과제': 0, 'X': 0 }, marked = false;
    weeks.forEach(function (d) {
      var v = String(row[d.col] == null ? '' : row[d.col]).trim().toUpperCase();
      if (v) marked = true;
      if (n[v] !== undefined) n[v]++;
    });
    var team = String(row[teamCol]).trim(), stay = team === SWC_WAIT_TEAM || (roleCol !== -1 && String(row[roleCol]).trim() !== '');
    var heard = n['O'] + n['◎'] + n['과제'];
    if (!stay && (gone[id] || heard === SWC_LECTURES.length)) {
      if (out.done.indexOf(id) === -1) out.done.push(id);
      if (!gone[id] && n['과제'] > 3) out.over.push(id);
      continue;
    }
    var p = { id: id, row: row, team: team, fresh: !marked };
    if (at[id] !== undefined) {                                      // 같은 아이디 두 줄 — 조가 있는 줄을 남긴다
      out.dup++;
      if (out.move[at[id]].team === SWC_WAIT_TEAM && team !== SWC_WAIT_TEAM) out.move[at[id]] = p;
    } else {
      at[id] = out.move.length;
      out.move.push(p);
    }
    if (!stay && n['X'] <= 3 && heard + n['X'] >= 14) out.near.push(id);
  }
  out.done = out.done.filter(function (id) { return at[id] === undefined; });   // 다 마쳤지만 '미배정' 줄도 있는 분은 다시 오실 분이다
  return out;
}

function swcGradName_(cohortId) { return '수료자(' + cohortId + ')'; }

// '수료자(N기)' 탭에 이미 옮겨 둔 분들
function swcTabIds_(ctx, cohortId) {
  var ids = {}, tab = ctx.ss.getSheetByName(swcGradName_(cohortId));
  if (!tab) return ids;
  var v = tab.getRange(1, 1, tab.getMaxRows(), tab.getMaxColumns()).getValues(), idCol = -1;
  for (var r = 0; r < v.length; r++) {
    if (idCol === -1) { if (r < 10) idCol = swcCol_(v[r], 'id'); continue; }
    var id = pullNormalizeId_(v[r][idCol]);
    if (id) ids[id] = 1;
  }
  return ids;
}

// 준비 탭의 한 줄. 수식 열과 주차 칸은 비워 둔다 (수식 · 지난 기록은 따로 채운다).
// 이어 듣는 분의 .note · 텔레그램 · 안내문자 · 김밥은 지난 기수의 것이라 옮기지 않는다 — 보관 탭에 남는다.
function swcRow_(p, tpl, idCol, from, width) {
  var row = [];
  for (var c = 0; c < width; c++) {
    if (!p || c >= from || tpl[c] || (!p.fresh && c < 4)) row.push('');
    else row.push(c === idCol ? String(p.row[c]).replace(/\s/g, '') : arcKeepText_(p.row[c]));
  }
  return row;
}

function swcList_(a) { return a.slice(0, 15).join(', ') + (a.length > 15 ? ' 외 ' + (a.length - 15) + '명' : ''); }

function swcPeopleText_(ctx, who) {
  var wait = who.move.filter(function (p) { return p.team === SWC_WAIT_TEAM; }).length;
  return '출석부(DB) 에서 ' + who.move.length + "명을 옮겨 적었습니다 — 조가 있는 분 " + (who.move.length - wait) + "명 · '미배정' " + wait + '명' +
    (who.dup ? ' (같은 아이디 ' + who.dup + '줄은 하나로)' : '') +
    (who.done.length ? '\n\n다 마쳐서 옮기지 않은 분 ' + who.done.length + '명: ' + swcList_(who.done) +
      (who.over.length ? '\n이 가운데 과제가 3번을 넘는 분: ' + swcList_(who.over) + ' — 수료가 맞는지 보세요. 아니면 준비 탭에 Team 과 ID 를 적습니다.' : '') : '') +
    (who.near.length ? "\n\n'수료' 가 △ 인 분 " + who.near.length + '명도 옮겼습니다. 수료로 하실 분은 줄을 지우세요: ' + swcList_(who.near) : '');
}

// 출석부(DB) 에는 있는데 준비 탭에 없는 분들. 바꾸는 중에 끊겼으면 출석부(DB) 가 이미 새 명단일 수 있어 보지 않는다.
function swcMissing_(ctx, book) {
  if (ctx.resuming) return [];
  var have = {};
  for (var r = book.headerRowIdx + 1; r < book.values.length; r++) have[pullNormalizeId_(book.values[r][book.idCol])] = 1;
  return swcPeople_(ctx, arcRead_(ctx.roster)).move.filter(function (p) { return !have[p.id]; });
}

// 나눔이 둘 이상이면 이름을 다르게 (나눔1 · 나눔2). 같으면 김밥에서 '그 주만' 신청을 가릴 수 없다
function swcNumberSharing_(labels) {
  var k = 0, many = labels.filter(function (l) { return /^나눔\d*$/.test(l); }).length > 1;
  return labels.map(function (l) { return many && /^나눔\d*$/.test(l) ? '나눔' + (++k) : l; });
}

// 이미 있는 준비 탭에 빠진 분을 더할지 묻는다. 줄을 일부러 지웠을 수 있어 말없이 더하지 않는다.
function swcOfferMissing_(ui, title, ctx, prep) {
  var book = swcRead_(prep, ctx.fixed), miss = swcMissing_(ctx, book);
  if (!miss.length) return null;
  var ids = miss.map(function (p) { return p.id; });
  if (ui.alert(title, '출석부(DB) 에는 있는데 ' + "'" + ctx.prepName + "' 에 없는 분이 " + miss.length + '명 있습니다.\n\n' + swcList_(ids) +
      '\n\n더 옮겨 적을까요? 안 오실 분이라 지우신 것이면 아니요를 누르세요.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return null;

  var tpl = swcTemplates_(book, book.headerRowIdx + 1, book.from, book.idCol), last = book.headerRowIdx;
  for (var r = book.headerRowIdx + 1; r < book.values.length; r++) {
    if (String(book.values[r][book.idCol]).trim() || String(book.values[r][book.teamCol]).trim()) last = r;
  }
  swcFitRows_(prep, Math.max(book.values.length, last + 2 + miss.length));
  var rows = swcByTeam_(miss).map(function (p) { return swcRow_(p, tpl, book.idCol, book.from, book.to + 3); });
  swcFormulas_(rows, tpl, last + 2, book.from, book.to, book.idCol);
  prep.getRange(last + 2, 1, rows.length, book.to + 3).setValues(rows);
  return miss.length + "명을 '" + ctx.prepName + "' 맨 아래에 더했습니다. 같은 조끼리 붙여 두세요.\n\n" + swcFillText_(swcFill_(ctx, prep));
}

// 같은 조끼리 모은다. 조의 순서는 처음 나온 순서, 조 안은 있던 순서 그대로
function swcByTeam_(people) {
  var teams = people.map(function (p) { return p.team; });
  return teams.filter(function (t, i) { return teams.indexOf(t) === i; })
    .reduce(function (out, t) { return out.concat(people.filter(function (p) { return p.team === t; })); }, []);
}

// 조가 바뀌는 곳에 빈 줄이 없으면 하나 넣는다. 줄을 옮기지는 않는다. 같은 조가 떨어져 있으면 사이마다 빈 줄이 생기므로
// 넣지 않는다 — swcCheck_ 가 어느 조인지 알려 준다. 넣은 줄 수를 돌려준다.
function swcGap_(ctx, prep) {
  var book = swcRead_(prep, ctx.fixed), runs = swcRuns_(book);
  var at = swcSplit_(runs).length ? [] : runs.filter(function (x) { return x.touch; }).map(function (x) { return x.row; });
  if (!at.length) return 0;
  var hr = book.headerRowIdx, width = book.to + 3, tpl = swcTemplates_(book, hr + 1, book.from, book.idCol);
  at.slice().reverse().forEach(function (r) { prep.insertRowsBefore(r, 1); });   // 아래에서 위로 — 위쪽 줄 번호가 안 밀린다
  at.forEach(function (r, i) {
    var line = prep.getRange(r + i, 1, 1, width), row = [swcRow_(null, tpl, book.idCol, book.from, width)];
    swcFormulas_(row, tpl, r + i, book.from, book.to, book.idCol);
    prep.getRange(hr + 2, 1, 1, width).copyTo(line, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
    line.setValues(row);
  });
  return at.length;
}

// 위에서부터 같은 조가 이어지는 토막들. touch = 윗줄이 바로 다른 조다 (빈 줄이 없다)
function swcRuns_(book) {
  var runs = [], blank = true;
  for (var r = book.headerRowIdx + 1; r < book.values.length; r++) {
    var team = String(book.values[r][book.teamCol] || '').trim();
    if (!team && !pullNormalizeId_(book.values[r][book.idCol])) { blank = true; continue; }
    team = team || SWC_WAIT_TEAM;
    if (!runs.length || runs[runs.length - 1].team !== team) runs.push({ team: team, row: r + 1, touch: !blank });
    blank = false;
  }
  return runs;
}

// 두 군데 넘게 떨어져 있는 조
function swcSplit_(runs) {
  var names = runs.map(function (x) { return x.team; });
  return names.filter(function (t, i) { return names.indexOf(t) === i && names.lastIndexOf(t) !== i; });
}

function swcLayDates_(sheet, book, firstDate) {
  var row = [];
  for (var c = book.from, d = new Date(firstDate.getTime()); c <= book.to; c++) {
    row.push(swcKey_(d));
    d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7);
  }
  sheet.getRange(book.headerRowIdx + 1, book.from + 1, 1, row.length).setNumberFormat('@').setValues([row]);
}

// 강의명 · 날짜 · 주차별 출석/결석 수
function swcHead_(sheet, hr, from, labels, keys) {
  var n = labels.length, first = hr + 2;
  sheet.getRange(hr, from + 1, 1, n).setValues([labels]);
  sheet.getRange(hr + 1, from + 1, 1, n).setNumberFormat('@').setValues([keys]);
  if (hr >= 3) {
    var count = ['O', 'X'].map(function (mark) {
      return labels.map(function (_, i) {
        var col = arcColLetter_(from + 1 + i);
        return '=COUNTIF(' + col + '$' + first + ':' + col + ',"' + mark + '")';
      });
    });
    sheet.getRange(1, from + 1, 2, n).setValues(count);
  }
}

// 이 열에 적힌 ◎ · X 가 어느 강의의 것인지 4행 날짜 칸에 메모로 남긴다. 3행 이름을 고쳐도 메모는 남고, 열을 끼워 넣으면 같이 움직인다
function swcMark_(sheet, hr, from, labels, how) {
  sheet.getRange(hr + 1, from + 1, 1, labels.length).setNotes([labels.map(function (l) { return SWC_MARK + l + '\n' + how; })]);
}
function swcMarks_(sheet, hr, from, n) {
  return sheet.getRange(hr + 1, from + 1, 1, n).getNotes()[0].map(function (t) {
    return String(t).indexOf(SWC_MARK) === 0 ? swcSquash_(String(t).slice(SWC_MARK.length).split('\n')[0]) : '';
  });
}

// ============================================================================
// 2. 지난 기록 넣기
// ============================================================================

// 규칙 (carry-over-attendance.mjs 와 같다)
//   지난 어느 기수에서든 들었거나(O · ◎) 과제로 인정받은 강의 → ◎
//   못 들은 강의는 가장 최근 기수의 X · 과제 를 그대로 — 지금 과제로 메울 수 있어야 한다
//   '-' 와 빈칸은 옮기지 않는다 (들은 것도 결석도 아니다)
// 이미 적힌 칸은 더 나은 값으로만 바꾼다: 빈칸 → 무엇이든 · X → 과제 · ◎ · 과제 → ◎. 손으로 적은 ◎ · - 는 그대로.
// 준비 탭의 O 는 ◎ 로 고친다. 아직 하지 않은 수업에 출석이 있을 수 없다.
// 3행 강의명을 옮겼으면 적혀 있던 것부터 그 강의의 새 자리로 옮긴다 (손으로 적은 것도 같이).
function swcFill_(ctx, prep) {
  var past = swcPast_(ctx), gaps = swcGap_(ctx, prep);
  var book = swcRead_(prep, ctx.fixed), labels = book.weeks.map(function (w) { return w.label; });
  var rank = { '': 0, 'X': 1, '과제': 2, '◎': 3 };
  var out = { people: 0, known: 0, cells: { '◎': 0, 'X': 0, '과제': 0 }, byCohort: {}, similar: [], full: [], moved: [], unclear: false, gaps: gaps };
  out.unclear = SWC_LECTURES.some(function (l) { return labels.indexOf(l) === -1 || labels.indexOf(l) !== labels.lastIndexOf(l); });
  var was = swcMarks_(prep, book.headerRowIdx, book.from, labels.length);
  if (!out.unclear) out.moved = labels.filter(function (l, i) { return was[i] && was[i] !== l; });
  // i 번째 주차에 놓일 값이 지금 적혀 있는 열
  var source = book.weeks.map(function (w, i) {
    if (!out.moved.length) return w.col;
    var j = was.indexOf(w.label);
    return j !== -1 ? book.weeks[j].col : was[i] ? -1 : w.col;
  });
  var block = [], changed = 0, roleCol = swcCol_(book.values[book.headerRowIdx], 'role');

  for (var r = book.headerRowIdx + 1; r < book.values.length; r++) {
    var row = book.values[r], id = pullNormalizeId_(row[book.idCol]), rec = past.people[id];
    if (id) {
      out.people++;
      if (rec) {
        out.known++;
        rec.cohorts.forEach(function (c) { out.byCohort[c] = (out.byCohort[c] || 0) + 1; });
      } else {
        (past.names[id.replace(/\d+$/, '')] || []).forEach(function (other) { out.similar.push(id + ' ↔ ' + other); });
      }
    }
    var line = [], done = 0;
    if (!out.unclear) book.weeks.forEach(function (w, i) {
      var raw = source[i] === -1 ? '' : row[source[i]], cur = String(raw == null ? '' : raw).trim().toUpperCase();
      var want = rec && SWC_LECTURES.indexOf(w.label) !== -1 ? rec.marks[w.label] || '' : '';
      var next = cur === 'O' ? '◎' : cur;
      if (rank[next] !== undefined && rank[want] > rank[next]) next = want;
      if (next !== cur) { changed++; out.cells[next]++; }
      if (next === '◎' && SWC_LECTURES.indexOf(w.label) !== -1) done++;
      line.push(next === cur ? raw : next);
    });
    if (id && done === SWC_LECTURES.length && !(roleCol !== -1 && String(row[roleCol]).trim())) out.full.push(id);
    block.push(line);
  }
  var area = prep.getRange(book.headerRowIdx + 2, book.from + 1, block.length, labels.length);
  if (changed || out.moved.length) area.setValues(block);
  if (!out.unclear && was.join() !== labels.join()) {
    try {
      swcMark_(prep, book.headerRowIdx, book.from, labels, SWC_HOW_PREP);
    } catch (e) {                                                  // 기록만 옮기고 메모가 옛것이면 다음에 한 번 더 옮겨진다 — 되돌려 둔다
      area.setValues(book.values.slice(book.headerRowIdx + 1).map(function (row) { return row.slice(book.from, book.to + 1); }));
      throw e;
    }
  }
  plcLog_(ctx.nextId + ' 준비 탭 — 지난 기록 ' + changed + '칸');
  return out;
}

// 지난 기수 기록을 사람마다 모은다. { people: { 아이디: { marks: {강의: 값}, cohorts: [기수] } }, names: { 이름: [아이디] } }
function swcPast_(ctx) {
  var people = {}, names = {};
  var add = function (cohortId, id, lecture, mark) {
    if (!id || !lecture) return;
    if (!people[id]) {
      people[id] = { marks: {}, cohorts: [] };
      var name = id.replace(/\d+$/, '');
      (names[name] || (names[name] = [])).push(id);
    }
    var p = people[id];
    if (p.cohorts.indexOf(cohortId) === -1) p.cohorts.push(cohortId);
    if (mark === '◎' || !p.marks[lecture]) p.marks[lecture] = mark;
  };
  var read = function (cohortId, id, lecture, value) {
    var st = String(value == null ? '' : value).trim().toUpperCase();
    if (st === 'O' || st === '◎') add(cohortId, id, lecture, '◎');
    else if (st === 'X' || st === '과제') add(cohortId, id, lecture, st);
  };

  // 지금 출석부(DB) — 원본이고, DB 에 아직 없는 분 · 아직 안 올라간 값도 여기 있다
  var src = ctx.resuming ? null : arcRead_(ctx.roster), idCol = src && swcCol_(src.values[src.layout.headerRowIdx], 'id');
  for (var r = src ? src.layout.headerRowIdx + 1 : 0; src && r < src.values.length; r++) {
    src.layout.dateCols.forEach(function (d) {
      var lecture = swcSquash_(d.label);
      if (SWC_LECTURES.indexOf(lecture) !== -1) read(ctx.nowId, pullNormalizeId_(src.values[r][idCol]), lecture, src.values[r][d.col]);
    });
  }

  ctx.pastIds.forEach(function (cohortId) {                        // 최근 기수부터
    var enc = encodeURIComponent(cohortId);
    var label = {};
    sbGetAll_('sessions?select=session_date,label_norm&is_class=is.true&cohort_id=eq.' + enc + '&order=session_date')
      .forEach(function (s) { if (s.label_norm) label[s.session_date] = s.label_norm; });
    var who = function (m) { return pullNormalizeId_(String(m.name || '') + String(m.phone || '')); };
    sbGetAll_('attendance?select=member_id,session_date,status,members!inner(cohort_id,name,phone)&members.cohort_id=eq.' + enc + '&order=member_id,session_date')
      .forEach(function (a) { read(cohortId, who(a.members), label[a.session_date], a.status); });
    sbGetAll_('v_makeup_detail?select=member_id,name,phone,session_label&counted=is.true&cohort_id=eq.' + enc + '&order=member_id,session_label')
      .forEach(function (d) { add(cohortId, who(d), d.session_label, '◎'); });
  });
  return { people: people, names: names };
}

function swcFillText_(f) {
  var by = Object.keys(f.byCohort).map(function (c) { return c + ' ' + f.byCohort[c] + '명'; }).join(' · ');
  var gap = f.gaps ? '\n조 사이에 빈 줄 ' + f.gaps + '개를 넣었습니다.' : '';
  if (f.unclear) return '명단 ' + f.people + '명. 지난 기록은 아직 넣지 않았습니다 — 3행 강의명을 먼저 고친 뒤 다시 누르세요.' + gap;
  return '명단 ' + f.people + '명 — 지난 기록이 있는 분 ' + f.known + '명' + (by ? ' (' + by + ')' : '') + ' · 처음 오시는 분 ' + (f.people - f.known) + '명\n' +
    '새로 적은 칸: ◎ ' + f.cells['◎'] + ' · X ' + f.cells['X'] + ' · 과제 ' + f.cells['과제'] + gap +
    (f.moved.length ? '\n강의명이 옮겨져 적혀 있던 기록도 같이 옮겼습니다: ' + f.moved.join(' · ') : '') +
    (f.full.length ? '\n\n16강을 이미 다 들은 분 (안 오시면 줄을 지우세요): ' + swcList_(f.full) : '') +
    (f.similar.length ? '\n\n이름은 같은데 뒤 4자리가 다른 분 (같은 분이면 아이디를 지난 기수와 맞춰 주세요): ' + swcList_(f.similar) : '');
}

// ============================================================================
// 확인 — 바꾸기 전에 걸러 낸다
// ============================================================================

// 동기화의 새 기수 검사(newCohortIssues)와 같은 기준이다. 여기서 먼저 막아야 시트를 되돌릴 일이 없다.
// 순서(disorder)만은 따로 돌려준다 — 새 기수에서는 잘못 적은 것이지만, 기수 중에는 강사 사정으로 바꾸기도 한다.
function swcCheckWeeks_(book, lastIso, before) {
  var errors = [], disorder = '';
  var at = function (w) { return arcColLetter_(w.col + 1) + '열'; };

  // 일정
  var blank = book.weeks.filter(function (w) { return !w.key; }), nameless = book.weeks.filter(function (w) { return !w.label; });
  if (blank.length) errors.push('4행 날짜가 비었거나 읽을 수 없습니다: ' + blank.map(at).join(' ') + '. 03/07 처럼 적거나, 안 쓰는 주차면 그 열을 지우세요.');
  if (nameless.length) errors.push('3행 강의명이 비었습니다: ' + nameless.map(at).join(' '));

  var dates = blank.length ? [] : swcPlace_(book.weeks, lastIso);
  var off = book.weeks.filter(function (w, i) { return dates[i] && (dates[i].getDay() !== 0 || swcKey_(dates[i]) !== w.key); });
  if (off.length) errors.push('일요일이 아닌 날짜: ' + off.map(function (w) { return w.key; }).join(' '));
  for (var i = 1; i < dates.length; i++) {
    if (dates[i] <= dates[i - 1]) { errors.push('날짜가 순서대로가 아닙니다: ' + book.weeks[i - 1].key + ' 다음이 ' + book.weeks[i].key); break; }
  }
  if (dates.length && swcIso_(dates[0]) <= lastIso) errors.push('첫 수업(' + swcIso_(dates[0]) + ')이 ' + before + '의 마지막 수업(' + lastIso + ')보다 뒤가 아닙니다.');
  var badDates = errors.length > (nameless.length ? 1 : 0);

  var labels = book.weeks.map(function (w) { return w.label; });
  var missing = SWC_LECTURES.filter(function (l) { return labels.indexOf(l) === -1; });
  if (missing.length) errors.push('3행에 없는 강의: ' + missing.join(' · '));
  var twice = labels.filter(function (l, n) { return l && l !== '휴강' && labels.indexOf(l) !== n; });
  if (twice.length) errors.push('3행에 두 번 적힌 이름: ' + twice.join(' · ') + (twice.indexOf('나눔') !== -1 ? ' (나눔1 · 나눔2 로 다르게 적으세요)' : ''));
  var order = labels.filter(function (l) { return SWC_LECTURES.indexOf(l) !== -1; });
  if (!missing.length && !twice.length && order.join() !== SWC_LECTURES.join()) disorder = '강의 순서가 다릅니다: ' + order.join(' ');
  return { errors: errors, dates: dates, badDates: badDates, disorder: disorder };
}

function swcCheck_(ctx, book) {
  var plan = swcCheckWeeks_(book, ctx.lastIso, ctx.nowId), errors = plan.errors, dates = plan.dates, warns = [];
  if (plan.disorder) errors.push(plan.disorder);

  // 명단
  var seen = {}, dup = [], odd = [], wait = 0, people = 0, noId = 0, teams = {}, names = [];
  for (var r = book.headerRowIdx + 1; r < book.values.length; r++) {
    var id = pullNormalizeId_(book.values[r][book.idCol]), team = String(book.values[r][book.teamCol] || '').trim();
    if (!id) { if (team) noId++; continue; }
    people++;
    if (seen[id]) dup.push(id);
    seen[id] = 1;
    if (!/^[가-힣A-Za-z]+\d{4}$/.test(id)) odd.push(id);
    if (!team || team === SWC_WAIT_TEAM) { wait++; team = SWC_WAIT_TEAM; }
    if (!teams[team]) { teams[team] = 0; names.push(team); }
    teams[team]++;
  }
  if (!people) errors.push('명단이 비었습니다.');
  if (dup.length) errors.push('같은 아이디가 두 줄입니다: ' + dup.join(', '));
  if (people > SWC_MAX_ROWS) errors.push("명단이 '김밥' 탭이 받는 " + SWC_MAX_ROWS + '줄보다 깁니다.');
  if (wait) warns.push('조가 없는 분 ' + wait + '명 — 앱에 미배정으로 나옵니다.');
  var split = swcSplit_(swcRuns_(book));
  if (split.length) warns.push('같은 조가 떨어져 있어 조 사이에 빈 줄을 넣지 않았습니다: ' + split.join(' · ') + " — Team 열(I) 머리의 ▼ → '시트 정렬, A → Z' 로 모은 뒤 지난 기록 넣기 를 다시 누르세요. 그대로 두어도 앱에는 문제없습니다.");
  if (noId) warns.push('조는 있는데 아이디가 빈 줄 ' + noId + '개 — 들어가지 않습니다.');
  if (odd.length) warns.push('이름 + 뒤 4자리가 아닌 아이디: ' + odd.slice(0, 8).join(', '));
  var miss = swcMissing_(ctx, book).map(function (p) { return p.id; });
  if (miss.length) warns.push('출석부(DB) 에는 있는데 여기에 없는 분 ' + miss.length + '명: ' + swcList_(miss) + ' — 오실 분이면 1번 메뉴를 다시 눌러 더하세요. 아니면 ' + ctx.nowId + ' 보관 탭에만 남습니다.');
  var early = Object.keys(swcTabIds_(ctx, ctx.nextId)).filter(function (id) { return !seen[id]; });
  if (early.length) warns.push("'" + swcGradName_(ctx.nextId) + "' 탭에 이미 적힌 분 " + early.length + '명: ' + swcList_(early) + ' — 그 탭에 그대로 두고 강의명 · 날짜만 ' + ctx.nextId +
                               ' 것으로 맞춥니다. ' + ctx.nextId + ' 수업에 나오실 분이면 여기에도 Team 과 ID 를 적고 그 탭의 줄은 지우세요.');
  if (ctx.ss.getSheetByName('김밥') && !ctx.ss.getSheetByName('김밥(' + ctx.nowId + ')')) {
    warns.push("'김밥(" + ctx.nowId + ")' 보관 탭이 없습니다. 바꾸면 '김밥' 탭이 새 명단 · 새 일정으로 다시 계산되니 먼저 값만 남겨 보관하세요.");
  }
  return { errors: errors, warns: warns, people: people,
           teams: names.map(function (n) { return { name: n, n: teams[n] }; }),
           firstIso: dates.length ? swcIso_(dates[0]) : '', lastIso: dates.length ? swcIso_(dates[dates.length - 1]) : '' };
}

function swcCheckText_(c) {
  return (c.errors.length ? '\n\n❌ 고칠 것\n· ' + c.errors.join('\n· ') : '') + (c.warns.length ? '\n\n⚠️ 확인할 것\n· ' + c.warns.join('\n· ') : '');
}

// ============================================================================
// 3. 바꾸기
// ============================================================================

// 출석부(DB) → '미수료자(3기)'. 값만 남기되 '수료' · '결석횟수' 수식은 살린다 — 늦은 과제가 이 탭에 들어오면
// (homeworkToAttendance 는 이름의 '수료자' 와 '3기' 로 찾는다) 다시 세어야 한다.
function swcArchive_(ctx, book) {
  var src = arcRead_(ctx.roster), hr = src.layout.headerRowIdx, header = src.values[hr];
  var idCol = swcCol_(header, 'id'), teamCol = swcCol_(header, 'team'), roleCol = swcCol_(header, 'role');
  var next = {};
  for (var p = book.headerRowIdx + 1; p < book.values.length; p++) next[pullNormalizeId_(book.values[p][book.idCol])] = 1;

  var copy = ctx.roster.copyTo(ctx.ss);
  try {
    arcFreeze_(copy, src);
    ['수료', '결석횟수'].forEach(function (h) {
      var c = swcCol_(header, h);
      if (c === -1) return;
      copy.getRange(hr + 2, c + 1, src.values.length - hr - 1, 1)
        .setValues(src.values.slice(hr + 1).map(function (row, i) { return [src.formulas[hr + 1 + i][c] || row[c]]; }));
    });
    // '미배정' 과, 조만 받고 출결이 하나도 없는 분은 다음 기수에 오실 분이다 (역할이 있으면 남긴다 — 기록 없이 섬긴 튜터).
    // 새 명단에 옮겨진 줄만 지운다 (아래에서 위로)
    for (var r = src.values.length - 1; r > hr; r--) {
      var row = src.values[r];
      var none = !(roleCol !== -1 && String(row[roleCol]).trim()) && src.layout.dateCols.every(function (d) { return String(row[d.col]).trim() === ''; });
      if ((none || String(row[teamCol]).trim() === SWC_WAIT_TEAM) && next[pullNormalizeId_(src.values[r][idCol])]) copy.deleteRows(r + 1, 1);
    }
    copy.setName(ctx.archiveName);
  } catch (e) {
    try { ctx.ss.deleteSheet(copy); } catch (e2) {}
    throw e;
  }
}

// 준비 탭의 내용 → 출석부(DB). 여러 번 해도 결과가 같다.
function swcMove_(ctx, prep, book) {
  var roster = ctx.roster, hr = book.headerRowIdx, first = hr + 2, from = book.from, n = book.weeks.length;
  var width = book.to + 3, tpl = swcTemplates_(book, hr + 1, from, book.idCol);

  // 아래쪽 빈 줄은 조금만 남긴다
  var last = hr;
  for (var r = hr + 1; r < book.values.length; r++) {
    for (var c = 0; c < from; c++) {
      if (book.formulas[r][c] === '' && book.values[r][c] !== '' && book.values[r][c] !== false) { last = r; break; }
    }
  }
  var count = Math.min(book.values.length - 1, last + SWC_SPARE) - hr;
  var rows = [];
  for (var i = 0; i < count; i++) {
    rows.push(book.values[hr + 1 + i].slice(0, width).map(function (v, c) {
      return book.formulas[hr + 1 + i][c] !== '' ? '' : c < from ? arcKeepText_(v) : v;   // 출결 칸은 글자 그대로
    }));
  }
  swcFormulas_(rows, tpl, first, from, book.to, book.idCol);

  if (!swcDiff_(ctx, book, rows, width)) return;                   // 이어서 하는 중 — 여기까지는 이미 됐다
  var filter = roster.getFilter();
  if (filter) filter.remove();
  var done = swcCol_(roster.getRange(hr + 1, 1, 1, roster.getMaxColumns()).getValues()[0], '수료');   // 0부터 = 마지막 주차의 번호(1부터)
  swcFitCols_(roster, done, n - (done - from));
  // 날짜를 명단보다 먼저. 날짜가 바뀌는 순간 10분 자동 올리기가 멈춘다 — 거꾸로 하다 끊기면 새 명단의 값이 지난 기수 기록을 덮는다
  var labels = book.weeks.map(function (w) { return w.label; });
  swcHead_(roster, hr, from, labels, book.weeks.map(function (w) { return w.key; }));
  swcMark_(roster, hr, from, labels, SWC_HOW_ROSTER);
  roster.getRange(2, 1, 1, 1).setValue('');
  swcFitRows_(roster, hr + 1 + count);
  roster.getRange(first, 1, count, roster.getMaxColumns()).clearContent().clearNote();
  prep.getRange(first, 1, count, width).copyTo(roster.getRange(first, 1, count, width), SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  roster.getRange(first, 1, count, width).setValues(rows);
  roster.getRange(1, 1, 1, 1).setValue(ctx.nextId);                // 맨 마지막에 — swcDiff_ 가 '여기까지 됐다' 로 읽는다
  var diff = swcDiff_(ctx, book, rows, width);                     // 준비 탭을 지우기 전에 맞대 본다
  if (diff) throw new Error('출석부(DB) 가 준비 탭과 다릅니다 (' + diff + ').');
}

// 출석부(DB) 가 옮길 내용과 다른 첫 칸 ('C12'). 같으면 ''. 줄 수 · 강의명 · 날짜 · 모든 칸을 본다 (수식 칸은 수식이 들어 있는지만)
function swcDiff_(ctx, book, rows, width) {
  var roster = ctx.roster, hr = book.headerRowIdx;
  if (roster.getMaxRows() !== hr + 1 + rows.length || roster.getMaxColumns() < width) return '줄 · 열 수';
  var all = roster.getRange(1, 1, roster.getMaxRows(), width), v = all.getValues(), f = all.getFormulas(), tz = Session.getScriptTimeZone();
  if (v[0][0] !== ctx.nextId) return 'A1';
  for (var i = 0; i < book.weeks.length; i++) {
    var w = book.weeks[i];
    if (arcMMDD_(v[hr][w.col], tz) !== w.key || swcSquash_(v[hr - 1][w.col]) !== w.label) return arcColLetter_(w.col + 1) + (hr + 1);
  }
  var plain = function (x) { return x === false ? '' : String(x).replace(/^'/, ''); };   // 체크박스의 빈칸은 false 로 읽힌다
  for (var r = 0; r < rows.length; r++) {
    for (var c = 0; c < width; c++) {
      var want = rows[r][c], at = hr + 1 + r;
      if (typeof want === 'string' && want.charAt(0) === '=' ? f[at][c] === '' : plain(v[at][c]) !== plain(want)) return arcColLetter_(c + 1) + (at + 1);
    }
  }
  return '';
}

// '김밥' 탭의 주차 이름(ID 줄 위) · 날짜(ID 줄). 수식은 이 두 줄을 보고 계산한다.
function swcKimbapHeader_(ctx, book) {
  var tab = ctx.ss.getSheetByName('김밥');
  if (!tab) return;
  var want = [book.weeks.map(function (w) { return w.label; }), book.weeks.map(function (w) { return w.key; })];
  var L = arcLayout_(tab.getRange(1, 1, Math.min(10, tab.getMaxRows()), tab.getMaxColumns()).getValues(), Session.getScriptTimeZone());
  if ([L.dateCols.map(function (d) { return swcSquash_(d.label); }), L.dateCols.map(function (d) { return d.key; })].join('|') === want.join('|')) return;
  var from = L.dateCols[0].col, last = L.dateCols[L.dateCols.length - 1].col, diff = book.weeks.length - (last - from + 1);
  swcFitCols_(tab, last + 1, diff);
  if (diff > 0) {
    var rows = tab.getMaxRows();
    tab.getRange(1, from + 1, rows, 1).copyTo(tab.getRange(1, last + 1, rows, diff));
  }
  tab.getRange(L.headerRowIdx, from + 1, 2, book.weeks.length).setNumberFormat('@').setValues(want);
}

// 이름이 그대로면 새 기수 것으로 읽히는 탭들
function swcRenameOld_(ctx) {
  var names = ctx.ss.getSheets().map(function (s) { return s.getName(); });
  ctx.ss.getSheets().forEach(function (s) {
    var name = s.getName(), to = '';
    if (name === '하차' || name === '온라인현장') to = name + '(' + ctx.nowId + ')';   // 온라인현장: 그대로면 현장조가 이어진다
    else if (arcIsWeekTab_(s, ctx.roster)) to = ctx.nowId + ' ' + name;                  // 출석부(교리1): 그대로면 새 기수의 교리1 로 열린다
    if (to && names.indexOf(to) === -1) s.setName(to);
  });
}

// 새 기수의 '수료자(4기)' · '하차' 탭. 바꾸기가 다 끝난 뒤에 한다 — 여기서 틀어져도 전환은 된 것이고, 3번을 다시 누르면 이것만 다시 한다.
// 열 차례가 출석부(DB) 와 같아야 한다 (줄을 그대로 옮겨 붙인다). 있는 탭의 사람은 지우지 않는다.
function swcTabs_(ctx) {
  if (String(ctx.roster.getRange(1, 1, 1, 1).getValues()[0][0]).trim() !== ctx.nextId) return [];   // 버전 기록으로 되돌린 시트
  var book = swcRead_(ctx.roster, ctx.fixed), out = [], name = swcGradName_(ctx.nextId);
  var grad = ctx.ss.getSheetByName(name), old = ctx.ss.getSheetByName(swcGradName_(ctx.nowId));
  if (grad) {
    if (swcRelay_(grad, ctx.fixed, book.weeks)) out.push("'" + name + "' 탭 — 적힌 분은 그대로 두고 강의명 · 날짜 · 기록을 " + ctx.nextId + ' 일정에 맞췄습니다');
  } else {
    swcEmptyTab_(ctx, old || ctx.roster, name, 0, function (tab) { swcRelay_(tab, ctx.fixed, book.weeks); });
    out.push("'" + name + "' 탭을 만들었습니다");
  }
  if (!ctx.ss.getSheetByName('하차')) {
    swcEmptyTab_(ctx, ctx.roster, '하차', book.headerRowIdx - 1);    // 1행 강의명 · 2행 머리글 (늘 쓰던 모양)
    out.push("'하차' 탭을 만들었습니다");
  }
  return out;
}

function swcTabsText_(ctx) {
  var done;
  try {
    done = swcTabs_(ctx);
  } catch (e) {
    return "⚠️ '" + swcGradName_(ctx.nextId) + "' · '하차' 탭은 다 만들지 못했습니다: " + e.message + '\n고친 뒤 PLC → 기수 전환 → 기수 바꾸기 를 다시 누르면 이것만 다시 합니다.\n\n';
  }
  return done.length ? '· ' + done.join('.\n· ') + '.\n\n' : '';
}

// src 를 복사해 사람만 비운 탭. 서식 · 드롭다운 · 머리글은 남는다. 다 된 뒤에 이름을 붙인다 — 끊기면 반쯤 된 탭이 그 이름으로 남지 않는다
function swcEmptyTab_(ctx, src, name, cutTop, then) {
  var tab = src.copyTo(ctx.ss);
  try {
    var filter = tab.getFilter();
    if (filter) filter.remove();
    var cols = tab.getMaxColumns(), hr = -1;
    tab.getRange(1, 1, Math.min(10, tab.getMaxRows()), cols).getValues().forEach(function (row, i) { if (hr === -1 && swcCol_(row, 'id') !== -1) hr = i; });
    if (hr === -1) throw new Error("'" + src.getName() + "' 에서 'ID' 줄을 찾을 수 없습니다.");
    tab.getRange(hr + 1, 1, 1, cols).clearNote();                 // '이 열의 기록' (swcMark_) 은 출석부(DB) 의 것이다
    if (tab.getMaxRows() > hr + 1) tab.getRange(hr + 2, 1, tab.getMaxRows() - hr - 1, cols).clearContent().clearNote();
    swcFitRows_(tab, hr + 1 + SWC_TAB_ROWS);
    if (cutTop) tab.deleteRows(1, cutTop);
    if (then) then(tab);
    tab.setName(name);
    var near = ctx.ss.getSheetByName(name.replace(/\(.*/, '') + '(' + ctx.nowId + ')');       // 지난 기수의 같은 탭 옆에
    if (near) { ctx.ss.setActiveSheet(tab); ctx.ss.moveActiveSheet(near.getIndex()); }
  } catch (e) {
    try { ctx.ss.deleteSheet(tab); } catch (e2) {}
    throw e;
  }
}

function swcPlanKey_(weeks) { return weeks.map(function (w) { return w.label + ' ' + w.key; }).join(); }

// label 자리에 놓을 기록이 지금 몇 번째 주차에 있나 (없으면 -1). was = 지금 적힌 기록의 강의명들, own = 같은 자리(열 · 날짜)의 번호.
// 같은 자리의 옛 이름이 새 일정 어디에도 없으면 이름만 고친 것이다 (나눔2 → 종강) — 그 기록을 그대로 쓴다.
function swcSource_(label, labels, was, own) {
  if (own !== -1 && was[own] === label) return own;
  var i = was.indexOf(label);
  if (i !== -1) return i;
  return own !== -1 && (!was[own] || labels.indexOf(was[own]) === -1) ? own : -1;
}

// 탭의 강의명 · 날짜를 새 일정으로 바꾸고, 적힌 기록은 그 강의의 새 자리로 옮긴다. 이미 맞으면 false.
// O 는 ◎ 로 고친다 — 지난 기수에 들은 것이고, 새 일정에서는 아직 하지 않은 수업이다. keepO: 같은 기수 안에서 옮기는 것이라 그대로 둔다.
function swcRelay_(tab, fixed, weeks, keepO) {
  var book = swcRead_(tab, fixed), hr = book.headerRowIdx, from = book.from, n = weeks.length;
  if (swcPlanKey_(book.weeks) === swcPlanKey_(weeks)) return false;
  var was = swcNumberSharing_(book.weeks.map(function (w) { return w.label; }));
  var lost = SWC_LECTURES.filter(function (l) { return was.indexOf(l) === -1 || was.indexOf(l) !== was.lastIndexOf(l); });
  if (lost.length) throw new Error("'" + tab.getName() + "' 의 " + hr + '행에 없거나 두 번 적힌 강의: ' + lost.join(' · '));

  var labels = weeks.map(function (w) { return w.label; }), keys = book.weeks.map(function (w) { return w.key; });
  var source = weeks.map(function (w) { return swcSource_(w.label, labels, was, keys.indexOf(w.key)); });
  var block = [labels, weeks.map(function (w) { return w.key; })], ends = [];
  for (var r = hr + 1; r < book.values.length; r++) {
    var row = book.values[r], f = swcDoneFormulas_(r + 1, from, from + n - 1, book.idCol);
    block.push(source.map(function (i) {
      var v = i === -1 ? '' : row[book.weeks[i].col];
      return !keepO && String(v).trim().toUpperCase() === 'O' ? '◎' : v;
    }));
    ends.push([1, 2].map(function (k) { return book.formulas[r][book.to + k] === '' ? row[book.to + k] : f[k - 1]; }));
  }
  swcFitCols_(tab, book.to + 1, n - book.weeks.length);
  if (n > book.weeks.length && hr > 1) tab.getRange(1, from + 1, hr - 1, 1).copyTo(tab.getRange(1, from + 1, hr - 1, n));   // 강의명 위의 '주차별 수료자' 수식
  if (ends.length) tab.getRange(hr + 2, from + n + 1, ends.length, 2).setValues(ends);
  tab.getRange(hr + 1, from + 1, 1, n).setNumberFormat('@');
  tab.getRange(hr, from + 1, block.length, n).setValues(block);    // 강의명 · 날짜 · 기록을 한 번에 — 반만 옮겨진 채로 남지 않는다
  return true;
}

// 줄을 잘라내어 옮기면(Ctrl+X) 수료 수식이 출석부(DB) 의 강의명을 가리킨 채로 온다. 출석부(DB) 가 새 일정으로 바뀌기 전에 자기 탭을 보게 한다.
function swcOwnFormulas_(ctx) {
  var ref = "'" + pullTargets_().roster + "'!";
  [swcGradName_(ctx.nowId), '하차'].forEach(function (name) {
    var tab = ctx.ss.getSheetByName(name);
    if (!tab) return;
    var all = tab.getRange(1, 1, tab.getMaxRows(), tab.getMaxColumns()), v = all.getValues(), f = all.getFormulas(), hr = -1;
    for (var i = 0; i < Math.min(10, v.length) && hr === -1; i++) if (swcCol_(v[i], 'id') !== -1) hr = i;
    if (hr === -1) return;
    ['수료', '결석횟수'].forEach(function (h) {
      var c = swcCol_(v[hr], h);
      for (var r = hr + 1; c !== -1 && r < f.length; r++) {
        if (f[r][c].indexOf(ref) !== -1) tab.getRange(r + 1, c + 1, 1, 1).setValue(f[r][c].split(ref).join(''));
      }
    });
  });
}

// ============================================================================
// 일정 맞추기 — 기수 중에 휴강이 생기거나 옮겨질 때
// ============================================================================

// 출석부(DB) 3 · 4행을 고친 뒤 누른다. 무엇이 바뀌는지 먼저 보여 주고, '예' 를 눌러야 바꾼다.
// 끊겨도 다시 누르면 된다 — 옮긴 열은 메모가 새 이름이라 두 번 옮기지 않고, 다른 탭은 저마다 맞는지 본다.
function plcScheduleAlign() {
  var ui = SpreadsheetApp.getUi(), title = '일정 맞추기', started = Date.now(), ctx = swcAlignContext_();
  var plan = swcAlignPlan_(ctx, swcRead_(ctx.roster, ctx.fixed));
  if (plan.errors.length) return swcSay_(ui, title, '아무것도 바꾸지 않았습니다.\n\n❌ 고칠 것\n· ' + plan.errors.join('\n· '));
  if (!plan.source.some(function (s, i) { return s !== i; }) && !plan.laid && !plan.tabs.length) {
    if (plan.unmarked) swcMark_(ctx.roster, plan.book.headerRowIdx, plan.book.from, plan.labels, SWC_HOW_ROSTER);
    return swcAlignDone_(ui, title, ctx, plan.book.weeks, '출석부(DB) 의 일정과 다른 탭이 이미 모두 맞습니다.', started);
  }

  var ask = (ctx.isCopy ? '이 파일은 사본입니다 — 연습이라 원본 시트 · DB · 앱은 바뀌지 않습니다.\n\n' : '') +
    ctx.id + ' 일정을 이렇게 맞춥니다.\n\n' +
    (plan.changes.length ? plan.changes.join('\n') + '\n\n' : '') +
    (plan.laid ? '· 4행 날짜를 첫 수업(' + plan.book.weeks[0].key + ')부터 한 주씩 다시 적습니다. 마지막 수업은 ' + plan.book.weeks[plan.book.weeks.length - 1].key + ' 입니다.\n' : '') +
    (plan.moved.length ? '· 적혀 있던 기록을 강의에 맞춰 옮깁니다: ' + plan.moved.join(' · ') + '\n' : '') +
    (plan.tabs.length ? "· 같이 맞출 탭: '" + plan.tabs.join("' · '") + "'\n" : '') +
    '· 이미 한 수업(O 가 있는 주)은 그대로 둡니다.' +
    (plan.warns.length ? '\n\n⚠️ 확인할 것\n· ' + plan.warns.join('\n· ') : '') + '\n\n진행할까요?';
  if (ui.alert(title, ask, ui.ButtonSet.YES_NO) !== ui.Button.YES) return '취소';

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return swcSay_(ui, title, '다른 작업(10분 자동 올리기)이 도는 중입니다. 1분 뒤 다시 누르세요. 아무것도 바꾸지 않았습니다.');
  var failed = [];
  try {
    plan = swcAlignPlan_(ctx, swcRead_(ctx.roster, ctx.fixed));      // 묻는 동안 출석이 적혔을 수 있다
    if (plan.errors.length) return swcSay_(ui, title, '그 사이에 시트가 바뀌어 멈췄습니다. 아무것도 바꾸지 않았습니다.\n\n· ' + plan.errors.join('\n· '));
    swcAlignRoster_(ctx, plan);
    [['김밥', function () { swcKimbapHeader_(ctx, plan.book); }]].concat([swcGradName_(ctx.id), '하차'].map(function (name) {
      return [name, function () { swcRelay_(ctx.ss.getSheetByName(name), ctx.fixed, plan.book.weeks, true); }];
    })).forEach(function (job) {
      if (plan.tabs.indexOf(job[0]) === -1) return;
      try { job[1](); } catch (e) { failed.push("'" + job[0] + "': " + e.message); }   // 하나가 틀어져도 나머지는 맞춘다
    });
  } finally {
    lock.releaseLock();
  }
  if (failed.length) return swcSay_(ui, title, '출석부(DB) 는 맞췄는데 다 못 맞춘 탭이 있습니다.\n· ' + failed.join('\n· ') + '\n\n고친 뒤 PLC → 일정 맞추기 를 다시 누르면 남은 것만 합니다.');
  return swcAlignDone_(ui, title, ctx, plan.book.weeks, '일정을 맞췄습니다.' + (plan.moved.length ? ' 옮긴 기록: ' + plan.moved.join(' · ') : ''), started);
}

function swcAlignContext_() {
  var ss = arcBook_(), roster = arcRoster_(ss), now = PropertiesService.getScriptProperties().getProperty(SWC_PROP);
  if (now && ss.getSheetByName(now + ' 준비')) throw new Error("'기수 바꾸기' 가 끝나지 않았습니다. PLC → 기수 전환 → 기수 바꾸기 를 먼저 다시 누르세요.");
  var activeId = String((sbGet_('cohorts?select=id&is_active=is.true')[0] || {}).id);
  var id = String(roster.getRange(1, 1, 1, 1).getValues()[0][0]).trim();   // 기수를 바꾼 뒤 DB 에 새 기수가 생기기 전이면 활성 기수와 다르다
  if (!/^\d+기$/.test(id)) id = activeId;
  var prevId = (parseInt(id, 10) - 1) + '기';
  var read = function (c) { return sbGetAll_('sessions?select=session_date,label_norm&cohort_id=eq.' + encodeURIComponent(c) + '&order=session_date'); };
  var prev = read(prevId);
  if (!prev.length) throw new Error(prevId + '의 일정이 DB 에 없어 ' + id + ' 날짜의 연도를 정할 수 없습니다.');
  var ref = arcRead_(roster), header = ref.values[ref.layout.headerRowIdx], from = swcCol_(header, '결혼') + 1 || ref.layout.dateCols[0].col;
  return { ss: ss, roster: roster, isCopy: ss.getId() !== pullTargets_().sheetId, id: id, activeId: activeId, prevId: prevId, sessions: read(id),
           lastIso: prev[prev.length - 1].session_date, fixed: header.slice(0, from).map(function (h) { return String(h).trim(); }) };
}

// 무엇을 바꿀지 정한다. 시트는 건드리지 않는다.
//   source[i]  i 번째 주차에 놓을 기록이 지금 있는 주차 (-1 은 빈칸) · tabs 일정이 다른 탭 · laid 날짜를 다시 적는다
function swcAlignPlan_(ctx, book) {
  var out = { book: book, errors: [], warns: [], changes: [], moved: [], tabs: [], laid: false, unmarked: false };
  var labels = out.labels = book.weeks.map(function (w) { return w.label; }), from = book.from, n = labels.length;
  var rows = book.values.slice(book.headerRowIdx + 1);
  var mark = function (row, i) { return String(row[from + i] == null ? '' : row[from + i]).trim().toUpperCase(); };
  var count = function (i, only) { return rows.filter(function (row) { return only ? mark(row, i) === only : mark(row, i) !== ''; }).length; };
  var held = labels.map(function (_, i) { return count(i, 'O') > 0; });

  // 날짜. 열만 끼워 넣었으면 첫 수업부터 한 주씩 다시 적는다 — 이미 한 수업의 날짜가 달라지지 않을 때만
  var check = swcCheckWeeks_(book, ctx.lastIso, ctx.prevId);
  if (check.badDates && book.weeks[0].key) {
    var first = swcPlace_([book.weeks[0]], ctx.lastIso)[0];
    var weekly = book.weeks.map(function (w, i) { return { col: w.col, label: w.label, key: swcKey_(new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * i)) }; });
    var again = swcCheckWeeks_({ weeks: weekly }, ctx.lastIso, ctx.prevId);
    if (!again.badDates && weekly.every(function (w, i) { return !held[i] || w.key === book.weeks[i].key; })) {
      book.weeks = weekly;
      check = again;
      out.laid = true;
    }
  }
  out.errors = check.errors;
  if (out.errors.length) return out;
  if (check.disorder) out.warns.push(check.disorder);

  // 다른 탭의 일정. '김밥' 은 앱 · 메뉴만 고치므로 고치기 전 일정이 남아 있다
  var tz = Session.getScriptTimeZone(), kimbap = ctx.ss.getSheetByName('김밥'), old = [];
  if (kimbap) {
    var cols = arcLayout_(kimbap.getRange(1, 1, Math.min(10, kimbap.getMaxRows()), kimbap.getMaxColumns()).getValues(), tz).dateCols;
    var names = swcNumberSharing_(cols.map(function (d) { return swcSquash_(d.label); }));
    old = cols.map(function (d, i) { return { label: names[i], key: d.key }; });
    if (swcPlanKey_(old) !== swcPlanKey_(book.weeks)) out.tabs.push('김밥');
  }
  [swcGradName_(ctx.id), '하차'].forEach(function (name) {
    var tab = ctx.ss.getSheetByName(name);
    if (!tab) return;
    try {
      if (swcPlanKey_(swcRead_(tab, ctx.fixed).weeks) !== swcPlanKey_(book.weeks)) out.tabs.push(name);
    } catch (e) { out.warns.push(e.message + ' 이 탭은 맞추지 않습니다.'); }
  });

  // 지금 적힌 기록이 어느 강의의 것인가
  var was = swcMarks_(ctx.roster, book.headerRowIdx, from, n);
  if (!was.some(String)) {
    out.unmarked = true;
    if (old.length !== n) {
      out.errors.push('주차 수가 전과 달라 (' + old.length + '주 → ' + n + '주) 어느 열이 새것인지 알 수 없습니다. 3 · 4행을 고치기 전으로 되돌려 (Ctrl+Z) 이 메뉴를 한 번 누른 뒤, 다시 고치고 누르세요.');
      return out;
    }
    was = old.map(function (w) { return w.label; });
  }
  var twice = was.filter(function (l, i) { return l && l !== '휴강' && was.indexOf(l) !== i; });
  if (twice.length) {
    out.errors.push('4행 메모가 겹칩니다: ' + twice.join(' · ') + '. 날짜 칸을 복사해 붙이면 메모도 따라옵니다. 새로 넣은 열의 4행 칸에서 오른쪽 클릭 → 메모 삭제 를 하고 다시 누르세요.');
    return out;
  }
  out.unmarked = was.join() !== labels.join() || out.unmarked;
  out.source = labels.map(function (l, i) {
    var s = swcSource_(l, labels, was, i);
    return s !== i && !count(i) && (s === -1 || !count(s)) ? i : s;  // 둘 다 빈 열이면 옮길 것이 없다
  });

  // 이미 한 수업은 옮기지 않는다
  var was2key = {};
  old.forEach(function (w) { was2key[w.label] = w.key; });
  held.forEach(function (h, i) {
    if (!h) return;
    var name = was[i] || labels[i];
    if (out.source[i] !== i) out.errors.push('이미 출석(O)을 적은 주의 강의명이 바뀌었습니다: ' + book.weeks[i].key + ' ' + name + ' → ' + labels[i] + ' (O ' + count(i, 'O') + '칸)');
    else if (was2key[name] && was2key[name] !== book.weeks[i].key) out.errors.push('이미 출석(O)을 적은 주의 날짜가 바뀌었습니다: ' + labels[i] + ' ' + was2key[name] + ' → ' + book.weeks[i].key);
  });
  if (out.errors.length) {
    out.errors.push('그 주는 원래대로 되돌리고 다시 누르세요. O 가 잘못 적힌 것이면 O 를 먼저 지우세요.');
    return out;
  }

  // 보여 줄 것
  labels.forEach(function (l, i) {
    var s = out.source[i];
    if (s !== i && s !== -1 && count(s)) out.moved.push(l + ' ' + count(s) + '칸');
  });
  var lost = was.filter(function (l, i) { return l && out.source.indexOf(i) === -1 && count(i); });
  if (lost.length) out.warns.push('일정에서 빠진 주의 기록은 지워집니다: ' + lost.map(function (l) { return l + ' ' + count(was.indexOf(l)) + '칸'; }).join(' · '));
  var oldAt = {}, newAt = {};
  old.forEach(function (w) { oldAt[w.key] = w.label; });
  book.weeks.forEach(function (w) { newAt[w.key] = 1; if (old.length && oldAt[w.key] !== w.label) out.changes.push(w.key + '  ' + (oldAt[w.key] || '(없던 날짜)') + ' → ' + w.label); });
  old.forEach(function (w) { if (!newAt[w.key]) out.changes.push(w.key + '  ' + w.label + ' → (뺀 날짜)'); });
  var made = SWC_LECTURES.filter(function (l) { return was2key[l] && was2key[l] !== book.weeks[labels.indexOf(l)].key && ctx.ss.getSheetByName('출석부(' + l + ')'); });
  if (made.length) out.warns.push('날짜가 바뀐 강의의 주차별 출석부가 이미 있습니다: ' + made.join(' · ') + ' — 지우고 그 주에 다시 만드세요.');
  return out;
}

// 출석부(DB) 의 기록을 새 자리로 옮기고 3 · 4행 · 집계 수식을 맞춘다. 옮길 열만 쓴다.
function swcAlignRoster_(ctx, plan) {
  var book = plan.book, hr = book.headerRowIdx, from = book.from, n = plan.labels.length, count = book.values.length - hr - 1;
  var off = plan.source.map(function (s, i) { return s === i ? -1 : i; }).filter(function (i) { return i !== -1; });
  var area = null, before;
  if (off.length) {
    var lo = off[0], wide = off[off.length - 1] - lo + 1, all = ctx.roster.getRange(hr + 2, from + 1, count, n), notes = all.getNotes();
    var pick = function (grid, shift) { return grid.map(function (row) { return plan.source.slice(lo, lo + wide).map(function (s) { return s === -1 ? '' : row[shift + s]; }); }); };
    var cut = function (grid, shift) { return grid.map(function (row) { return row.slice(shift + lo, shift + lo + wide); }); };
    var body = book.values.slice(hr + 1);
    area = ctx.roster.getRange(hr + 2, from + lo + 1, count, wide);
    before = [cut(body, from), cut(notes, 0)];
    try {
      area.setValues(pick(body, from));
      area.setNotes(pick(notes, 0));                                 // '이월 ◎' 같은 칸 메모도 같이
      swcMark_(ctx.roster, hr, from, plan.labels, SWC_HOW_ROSTER);
    } catch (e) {                                                    // 기록만 옮기고 메모가 옛것이면 다음에 한 번 더 옮겨진다 — 되돌려 둔다
      area.setValues(before[0]);
      area.setNotes(before[1]);
      throw e;
    }
  } else {
    swcMark_(ctx.roster, hr, from, plan.labels, SWC_HOW_ROSTER);
  }
  swcHead_(ctx.roster, hr, from, plan.labels, book.weeks.map(function (w) { return w.key; }));
  // 맨 끝에 열을 끼워 넣으면 '수료' · '결석횟수' 의 범위가 늘지 않는다
  ctx.roster.getRange(hr + 2, from + n + 1, count, 2).setValues(book.values.slice(hr + 1).map(function (row, i) {
    var f = swcDoneFormulas_(hr + 2 + i, from, book.to, book.idCol);
    return [1, 2].map(function (k) { return book.formulas[hr + 1 + i][book.to + k] === '' ? row[book.to + k] : f[k - 1]; });
  }));
}

// 앱(DB)의 일정도 다르면 이어서 넣을지 묻는다
function swcAlignDone_(ui, title, ctx, weeks, msg, started) {
  if (ctx.isCopy) return swcSay_(ui, title, msg + '\n\n이 파일은 사본입니다. 연습은 여기까지입니다.');
  if (ctx.activeId !== ctx.id) return swcSay_(ui, title, msg + '\n\n앱은 아직 ' + ctx.activeId + '입니다. PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기 를 누르면 이 일정으로 들어갑니다.');
  var next = swcAlignNext_(ctx, weeks);
  if (!next) return swcSay_(ui, title, msg);
  if (!next.sync) return swcSay_(ui, title, msg + '\n\n' + next.text);
  msg += '\n\n앱에는 아직 옛 일정이 보입니다. ' + next.text + '\n\n지금 앱에도 넣을까요? 보통 1~2분 걸립니다.\n나중에 하려면 아니요 를 누르고, 이 메뉴를 다시 누르면 또 묻습니다.';
  plcLog_(title + ' — ' + msg);
  if (ui.alert(title, msg, ui.ButtonSet.YES_NO) !== ui.Button.YES) return msg;
  return msg + '\n' + swcAppSync_(ui, title, ctx, { skip: next.skip }, started);
}

// 앱(DB)의 일정과 무엇이 다른가. 같으면 null.
// skip: 방금 일부러 바꾼 일정인데 동기화의 안전 검사에 걸릴 만큼 크게 바뀌었다 (sync-sheet-to-db.mjs 의 cohortCheckIssues 와 같은 기준)
function swcAlignNext_(ctx, weeks) {
  var db = {}, iso = swcPlace_(weeks, ctx.lastIso).map(swcIso_);
  var names = swcNumberSharing_(weeks.map(function (w) { return w.label; })), dbNames = swcNumberSharing_(ctx.sessions.map(function (s) { return s.label_norm || ''; }));
  ctx.sessions.forEach(function (s, i) { db[String(s.session_date).slice(0, 10)] = dbNames[i]; });
  var known = iso.filter(function (d) { return db[d] !== undefined; }).length;
  var renamed = iso.filter(function (d, i) { return db[d] && db[d].replace(/^휴강\d+$/, '휴강') !== names[i]; }).length;
  var gone = Object.keys(db).filter(function (d) { return iso.indexOf(d) === -1; });
  if (!renamed && !gone.length && known === iso.length) return null;
  var more = iso.length - known;
  return {
    sync: renamed > 0 || more > 0,
    skip: renamed >= 3 || known < iso.length / 2,
    text: [renamed ? '강의명이 다른 날짜 ' + renamed + '개' : '', more ? '새 날짜 ' + more + '개' : '',
           gone.length ? '일정에서 뺀 날짜(' + gone.map(function (d) { return d.slice(5).replace('-', '/'); }).join(' · ') + ')는 DB 에 남아 있어 따로 지워야 합니다 — Claude 에게 알려 주세요' : '']
      .filter(String).join(' · ') + '.'
  };
}

// ============================================================================
// 도우미
// ============================================================================

function swcContext_() {
  var ss = arcBook_(), roster = arcRoster_(ss);
  var cohorts = sbGet_('cohorts?select=id,is_active');
  var no = function (id) { var m = String(id).match(/^(\d+)기$/); return m ? Number(m[1]) : 0; };
  var active = cohorts.filter(function (c) { return c.is_active; });
  if (active.length !== 1 || !no(active[0].id)) throw new Error("활성 기수를 알 수 없습니다 (cohorts.is_active). '3기' 처럼 하나여야 합니다.");
  var nowId = active[0].id, nextId = (no(nowId) + 1) + '기';
  var sessions = sbGetAll_('sessions?select=session_date&cohort_id=eq.' + encodeURIComponent(nowId) + '&order=session_date');
  if (!sessions.length) throw new Error(nowId + '의 일정이 DB 에 없습니다.');
  var archiveName = '미수료자(' + nowId + ')';
  // 주차 앞의 고정 열 (.note ~ 결혼). 바꾸는 중에 끊겼으면 출석부(DB) 가 반쯤 바뀌어 있을 수 있어 보관 탭에서 읽는다
  // 보관 탭이 없으면 이어서 하지 않는다 — 버전 기록으로 되돌린 시트에서 보관 없이 3기를 덮지 않게
  var kept = PropertiesService.getScriptProperties().getProperty(SWC_PROP) === nextId && ss.getSheetByName(archiveName);
  var ref = arcRead_(kept || roster);
  return {
    resuming: !!kept,
    ss: ss, roster: roster, isCopy: ss.getId() !== pullTargets_().sheetId, nowId: nowId, nextId: nextId, prepName: nextId + ' 준비', archiveName: archiveName,
    sessions: sessions, lastIso: sessions[sessions.length - 1].session_date,
    pastIds: cohorts.map(function (c) { return c.id; }).filter(function (id) { return no(id) && no(id) <= no(nowId); })
      .sort(function (a, b) { return no(b) - no(a); }),
    fixed: ref.values[ref.layout.headerRowIdx].slice(0, ref.layout.dateCols[0].col).map(function (h) { return String(h).trim(); })
  };
}

// 준비 탭을 읽는다. 주차는 '결혼' 다음부터 '수료' 앞까지 — 날짜를 아직 안 적은 칸도 주차로 센다.
function swcRead_(sheet, fixed) {
  var range = sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns());
  var values = range.getValues(), tz = Session.getScriptTimeZone(), hr = -1;
  for (var i = 0; i < Math.min(10, values.length) && hr === -1; i++) if (swcCol_(values[i], 'id') !== -1) hr = i;
  if (hr < 1) throw new Error("'" + sheet.getName() + "' 에서 'ID' 줄을 찾을 수 없습니다.");
  var header = values[hr], from = fixed.length, done = swcCol_(header, '수료');
  var same = fixed.every(function (h, c) { return String(header[c]).trim() === h; });
  if (!same || done <= from || swcSquash_(header[done + 1]) !== '결석횟수') throw new Error("'" + sheet.getName() + "' 의 " + (hr + 1) + "행 머리글이 출석부(DB) 와 다릅니다. 주차 앞의 열(" + fixed[0] + ' ~ ' + fixed[from - 1] + ")과 '수료' · '결석횟수' 는 그대로 두세요.");
  var weeks = [];
  for (var c = from; c < done; c++) weeks.push({ col: c, key: arcMMDD_(header[c], tz) || '', label: swcSquash_(values[hr - 1][c]) });
  return { values: values, formulas: range.getFormulas(), headerRowIdx: hr, from: from, to: done - 1, weeks: weeks,
           idCol: swcCol_(header, 'id'), teamCol: swcCol_(header, 'team') };
}

function swcCol_(header, name) {
  return header.map(function (h) { return String(h).trim().toLowerCase(); }).indexOf(name);
}

function swcSquash_(v) { return String(v == null ? '' : v).replace(/\s+/g, ''); }

// 주차 앞의 열 가운데 수식으로 채우는 열 (튜터 · 담당교역자 · Location · No. · Gen · Age · 결혼).
// 아이디가 있는 줄의 절반 넘게 수식이면 그 열이다. 자기 탭을 이름으로 부르는 것('출석부(DB)'!I:I)은 이름을 뗀다 —
// 그래야 준비 탭 · 보관 탭 · 주차별 사본에서도 자기 명단을 본다.
function swcTemplates_(book, firstIdx, from, idCol) {
  var tpl = {}, ids = 0, hits = {};
  for (var r = firstIdx; r < book.values.length; r++) {
    var person = String(book.values[r][idCol]).trim() !== '';
    if (person) ids++;
    for (var c = 0; c < from; c++) {
      var f = book.formulas[r][c];
      if (!f) continue;
      if (!tpl[c]) tpl[c] = { f: f.split("'" + pullTargets_().roster + "'!").join(''), row: r + 1 };
      if (person) hits[c] = (hits[c] || 0) + 1;
    }
  }
  Object.keys(tpl).forEach(function (c) { if ((hits[c] || 0) * 2 < ids) delete tpl[c]; });
  return tpl;
}

// rows(첫 줄 = 시트의 first 번째 줄)에 수식을 넣는다. 손으로 적은 값이 있는 칸은 그대로 둔다.
function swcFormulas_(rows, tpl, first, from, to, idCol) {
  rows.forEach(function (row, i) {
    var r = first + i;
    Object.keys(tpl).forEach(function (c) { if (row[c] === '') row[c] = swcShift_(tpl[c].f, tpl[c].row, r); });
    var last = swcDoneFormulas_(r, from, to, idCol);
    row[to + 1] = last[0];
    row[to + 2] = last[1];
  });
}

// 한 줄의 '수료' · '결석횟수'. 강의 이름으로 고르므로 휴강 · 나눔의 자리가 바뀌어도 맞는다. 강의명 줄은 'ID' 줄의 바로 위 —
// 줄을 복사해 머리글 자리가 다른 탭(수료자 5행 · 하차 2행)에 붙여도 그 탭의 강의명을 본다.
function swcDoneFormulas_(r, from, to, idCol) {
  var d = arcColLetter_(idCol + 1), id = '$' + d + r, a = arcColLetter_(from + 1), b = arcColLetter_(to + 1);
  return ['=IF(' + id + '="", "", LET(강의명, INDEX($' + a + '$1:$' + b + '$10, MATCH("ID", $' + d + '$1:$' + d + '$10, 0) - 1, 0), ' +
          '검사범위, FILTER(' + a + r + ':' + b + r + ', REGEXMATCH(강의명, "^(교리|성경적대화)[0-9]")), ' +
          '결석, COUNTIF(검사범위, "X"), 진행, COUNTIF(검사범위, "O") + COUNTIF(검사범위, "◎") + COUNTIF(검사범위, "과제") + 결석, ' +
          'IF(결석 > 3, "X", IF(진행 >= 16, IF(결석 = 0, "O", "△"), IF(진행 >= 14, "△", "X")))))',
          '=IF(' + id + '="", "", COUNTIF(' + a + r + ':' + b + r + ', "X"))'];
}

// 5행 수식 → r행 수식. 따옴표 안(탭 이름 · 글자)과 $5 처럼 고정한 번호는 그대로 둔다.
function swcShift_(formula, fromRow, toRow) {
  if (fromRow === toRow) return formula;
  var ref = new RegExp('(^|[^A-Za-z0-9_.$])(\\$?[A-Z]{1,3})' + fromRow + '(?![0-9A-Za-z_(])', 'g');
  return formula.split(/('(?:[^']|'')*'|"(?:[^"]|"")*")/).map(function (part, i) {
    return i % 2 ? part : part.replace(ref, function (_, before, col) { return before + col + toRow; });
  }).join('');
}

// 아이디 칸의 목록은 도움말일 뿐이다 (목록에 없는 새 분도 적을 수 있어야 한다)
function swcIdRule_(ss, range) {
  var ref = ss.getSheetByName('DB참조');
  range.setDataValidation(ref ? SpreadsheetApp.newDataValidation().requireValueInRange(ref.getRange(2, 1, ref.getMaxRows() - 1, 1), true).setAllowInvalid(true).build() : null);
}

// 마지막 주차(lastCol, 1부터) 바로 앞에서 늘리고 줄인다 — 안쪽이라야 조건부서식 · 다른 탭 수식의 범위가 같이 늘고 준다
function swcFitCols_(sheet, lastCol, diff) {
  if (diff > 0) sheet.insertColumnsBefore(lastCol, diff);
  if (diff < 0) sheet.deleteColumns(lastCol + diff, -diff);
}

function swcFitRows_(sheet, want) {
  var have = sheet.getMaxRows();
  if (have < want) sheet.insertRowsBefore(have, want - have);
  if (have > want) sheet.deleteRows(want + 1, have - want);
}

// 적은 글 → 첫 수업 날짜. { date } · { error } · 비었으면 {}
function swcFirstDate_(text, lastIso) {
  var s = String(text || '').trim();
  if (!s) return {};
  var full = s.match(/^(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*[-.\/월]\s*(\d{1,2})\s*[.일]?$/), short = s.match(/^(\d{1,2})\s*[-.\/월]\s*(\d{1,2})\s*[.일]?$/);
  if (!full && !short) return { error: "날짜를 읽을 수 없습니다: '" + s + "'\n2027-03-07 처럼 적어 주세요." };
  var mm = Number(full ? full[2] : short[1]), dd = Number(full ? full[3] : short[2]);
  var date = full ? new Date(Number(full[1]), mm - 1, dd) : swcPlace_([{ key: ('0' + mm).slice(-2) + '/' + ('0' + dd).slice(-2) }], lastIso)[0];
  if (date.getMonth() !== mm - 1 || date.getDate() !== dd) return { error: '없는 날짜입니다: ' + s };
  if (date.getDay() !== 0) return { error: swcIso_(date) + ' 은 일요일이 아닙니다. 첫 주일 날짜를 적어 주세요.' };
  if (swcIso_(date) <= lastIso) return { error: '지금 기수의 마지막 수업(' + lastIso + ')보다 뒤여야 합니다.' };
  return { date: date };
}

// MM/DD 들에 연도를 붙인다. 앞 기수의 마지막 수업 다음에 처음 오는 해 (sync-sheet-to-db.mjs 의 pickStartYear 와 같다 —
// 60일까지 앞선 것은 겹친 것으로 보고 그 해로 두어 '겹침' 으로 걸린다). 안에서 12월 → 1월이면 거기서부터 다음 해다.
function swcPlace_(weeks, lastIso) {
  var y = Number(lastIso.slice(0, 4)), prev = 0;
  var floor = new Date(y, Number(lastIso.slice(5, 7)) - 1, Number(lastIso.slice(8, 10)) - 60);
  var make = function (year, key) { return new Date(year, Number(key.slice(0, 2)) - 1, Number(key.slice(3, 5))); };
  if (weeks.length && make(y, weeks[0].key) < floor) y++;
  return weeks.map(function (w) {
    var mm = Number(w.key.slice(0, 2));
    if (prev - mm > 6) y++;
    prev = mm;
    return make(y, w.key);
  });
}

function swcIso_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function swcKey_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'MM/dd'); }

function swcSay_(ui, title, msg) {
  plcLog_(title + ' — ' + msg);
  ui.alert(title, msg, ui.ButtonSet.OK);
  return msg;
}
