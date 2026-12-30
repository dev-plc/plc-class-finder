// 과제 아이디 점검 — 시트에 붙은 프로젝트용 (DGfinder v29 에서 가져왔다)
//
// 붙이는 곳: 출석부 스프레드시트 → 확장 프로그램 → Apps Script →
//   dbPull.js · homeworkToAttendance.js 가 있는 **그 프로젝트**에 새 파일로.
//   웹앱 프로젝트(doGet.js)가 아니다. 재배포는 필요 없다 — 저장만 하면 된다.
//   이 파일은 homeworkToAttendance.js 의 도우미(normalizeString · htaReadRosterLayout_ ·
//   htaFindHomeworkCols_ · htaHomeworkId_)를 쓴다. 같은 프로젝트에 있어야 한다.
//
// 메뉴: PLC → 과제 아이디 점검  (dbPull.js 의 plcAddMenu)
//
// 핵심 변경 (v39):
//   - **지난 기수 명단과도 맞대 본다** (2026-12-30). 과제 탭은 기수를 넘어 쌓이는데 출석부(DB) 하고만 견줘서, 4기로 바꾸자
//     정상인 지난 기수 과제 2천여 건이 '지난 기수 제출' 로 나와 정작 볼 줄이 묻혔다. '수료자' · '하차' · 'N기 출석부' 탭에
//     있는 분의 지난 과제는 맞은 것으로 센다. 남는 '지난 기수 제출' 은 어느 명단에도 없는 것이다.
//   - 이어 듣는 분이 지난 기수에 낸 과제는 예전부터 '맞음' 이다. 몇 건인지 따로 적는다.
//   - 지난 기수 명단에 비슷한 아이디가 있으면 안내 칸에 적는다. 앞에 번호가 붙은 것('1234홍길동1234')과
//     이름 일부만 적은 것도 찾는다.
//
// 핵심 변경 (v38):
//   - '지난 기수 제출' 을 가르는 날이 첫 수업 7일 전이다 (전에는 시작하는 달의 1일). 1월 3일에 시작하는 4기에서
//     12월 30일에 낸 교리1 이 '지난 기수 제출' 로 묻혀, 명단에 빠진 새 분을 놓칠 뻔했다 (2026-12-30).
//   - 날짜 칸에 '3기' 처럼 앞 기수가 적힌 것도 '지난 기수 제출' 로 모은다. 전에는 '명단에 없음' 에 섞였다.
//   - 둘 다 homeworkToAttendance.js 의 함수(htaLoadRosters_ · htaIsPastWork_)로 가른다 (v40 이상이어야 한다).
//
// 핵심 변경 (v37):
//   - 해를 넘기는 기수의 1월에 기수 시작을 엉뚱한 해로 잡던 것 (지금은 homeworkToAttendance.js 의 htaHomeworkFrom_). 날짜 하나씩 '오늘보다 뒤면 작년'
//     으로 가르면 12월 → 1월로 넘어가는 일정이 두 해로 찢어진다. 일정을 통째로 놓고 오늘과 가장 가까운 해를 쓴다.
//
// 핵심 변경 (v36):
//   - 제출 시각을 숫자로만 적은 값('261011' · '20261011')을 날짜로 읽는다
//     (동기화 sync-sheet-to-db.mjs 의 readDigitsDate 와 같은 규칙).
//   - 버전 상수(CHK_VERSION) — 시트 메뉴 PLC → 연결 점검 첫 줄에 나온다.
//
// 핵심 변경 (v35):
//   - 처음 만듦 — DGfinder v29 의 과제 아이디 점검을 옮겼다.
//
// 왜 시트인가
//   아이디가 명단과 안 맞으면 그 사람의 과제가 **조용히** 버려진다. 오류가 안 나서
//   아무도 모르고, 본인은 냈다고 알고 있다. 지금까지는 동기화 로그에 이름을 적었는데
//   저장소가 public 이라 그 로그는 누구나 본다. 이름을 봐도 되는 곳은 시트이고,
//   고칠 대상(과제 탭 · 명단)도 여기 있다. 동기화 로그에는 이제 건수만 남는다.
//
// 갈래 — 손볼 곳이 달라서 나눈다
//   번호가 다름          이름은 이번 명단에 있는데 번호가 다르다 → 과제 탭 아이디를 고친다
//   이름이 조금 다름      번호는 맞는다 ('조헤진' vs '조혜진') → 오타다
//   명단에 없음          이번 기수 기간에 냈는데 명단에 없다 → 명단 누락이거나 아이디를 잘못 적었다
//   지난 기수 제출       기수 시작 전에 냈고 지난 기수 명단에도 없다 → 급하지 않다
//   제출 시각을 못 읽음   '0920' 처럼 날짜로 읽을 수 없다 → 2026-09-20 처럼 고친다
//                        (명단과 맞는 줄이라도 적는다 — 동기화가 기수를 못 정한다)

var CHK_VERSION = 39;   // 머리말의 '핵심 변경' 과 같이 올린다

var CHK_REPORT_TAB = '과제ID점검';

function plcCheckHomeworkIds() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tz = Session.getScriptTimeZone();

  // --- 명단 -----------------------------------------------------------------
  var roster = ss.getSheetByName(HTA_TAB_ROSTER);
  if (!roster) return htaTell_("'" + HTA_TAB_ROSTER + "' 탭이 없습니다.");
  var rv = roster.getDataRange().getValues();
  var layout = htaReadRosterLayout_(rv);
  if (!layout) return htaTell_("'" + HTA_TAB_ROSTER + "' 에서 'id' 행이나 강의명 행을 찾지 못했습니다.");

  // 첫 수업 7일 전 — 그 전에 낸 것은 지난 기수 제출로 본다 (동기화의 '과제 기준일' 과 같은 기준)
  // 날짜 대신 '3기' 처럼 적어 둔 것은 지금 기수 번호와 견준다
  var now = htaLoadRosters_(ss);
  var boundary = now.from;

  // 이번 명단: 출석부(DB) + 이번 기수의 수료자 · 하차 탭. 지난 명단: 그 밖의 수료자 · 하차 · 'N기 출석부' 탭
  var mine = { ids: {}, byName: {}, byPhone: {} }, old = { ids: {}, byName: {}, byPhone: {} };
  chkAddIds_(mine, rv, layout, '');
  ss.getSheets().forEach(function (sh) {
    var name = sh.getName(), no = htaCohortNo_(name);
    if (!/수료자|하차/.test(name) && !/^\d+\s*기\s*출석부/.test(name)) return;
    var tv = sh.getDataRange().getValues(), tl = htaReadRosterLayout_(tv);
    if (tl) chkAddIds_(!no || no === now.nowNo ? mine : old, tv, tl, name);
  });

  // --- 과제 탭 --------------------------------------------------------------
  var hw = ss.getSheetByName(HTA_TAB_HOMEWORK);
  if (!hw) return htaTell_("'" + HTA_TAB_HOMEWORK + "' 탭이 없습니다.");
  var hv = hw.getDataRange().getValues();
  var cols = htaFindHomeworkCols_(hv[0] || []);
  if (cols.id === -1) return htaTell_("'" + HTA_TAB_HOMEWORK + "' 탭에 아이디 열이 없습니다.");

  var rows = [];
  var okCount = 0, okPast = 0, oldCount = 0;   // 맞음 · 그중 지난 기수에 낸 것 · 지난 기수 명단과 맞음
  for (var h = 1; h < hv.length; h++) {
    var raw = String(hv[h][cols.id] == null ? '' : hv[h][cols.id]).trim();
    var id = htaHomeworkId_(hv[h], cols);   // 앱·동기화와 같은 보완 (연락처 뒤 4자리)
    if (!id) continue;

    var when = cols.time !== -1 ? chkReadWhen_(hv[h][cols.time], tz) : { kind: 'none' };
    var lecture = cols.lecture !== -1 ? String(hv[h][cols.lecture] == null ? '' : hv[h][cols.lecture]).trim() : '';
    var shown = when.kind === 'date' ? when.text : when.kind === 'bad' ? '"' + when.raw + '"' : (when.raw || '');

    if (when.kind === 'bad') {
      rows.push(['제출 시각을 못 읽음', h + 1, raw, '날짜로 적어 주세요 (예: 2026-09-20)', lecture, shown]);
    }

    var isPast = cols.time !== -1 && htaIsPastWork_(hv[h][cols.time], boundary, now.nowNo);
    if (mine.ids[id]) { okCount++; if (isPast) okPast++; continue; }
    if (isPast && old.ids[id]) { oldCount++; continue; }

    var kind, hint, near = chkNear_(mine, id);
    if (near) {
      kind = near.kind;
      hint = '명단은 ' + near.text;
    } else {
      near = chkNear_(old, id);
      kind = isPast ? '지난 기수 제출' : '명단에 없음';
      hint = old.ids[id] ? old.ids[id] + ' 에 있는 분입니다. 이어 듣는 분이면 이번 명단에 더해 주세요'
           : near ? near.text + ' 인 것 같습니다'
           : !/^.+\d{4}$/.test(id) ? '아이디 꼴이 아닙니다 (이름+전화 뒷 4자리)'
           : isPast ? '어느 기수 명단에도 없습니다' : '';
    }
    rows.push([kind, h + 1, raw, hint, lecture, shown]);
  }

  // 갈래로 묶는다. 섞여 있으면 무엇부터 볼지 알 수 없다.
  var order = { '번호가 다름': 0, '이름이 조금 다름': 1, '명단에 없음': 2,
                '제출 시각을 못 읽음': 3, '지난 기수 제출': 4 };
  rows.sort(function (a, b) { return (order[a[0]] - order[b[0]]) || (a[1] - b[1]); });

  var ok = '명단과 맞은 제출 ' + okCount + '건' + (okPast ? ' (지난 기수에 낸 것 ' + okPast + '건 포함)' : '') +
           (oldCount ? ' · 지난 기수 분들의 제출 ' + oldCount + '건' : '');
  chkWriteReport_(ss, tz, rows, ok, boundary);
}

/** 탭의 아이디를 이름 · 번호로 찾을 수 있게 모은다. tab 은 안내에 적을 탭 이름 (출석부(DB) 는 '') */
function chkAddIds_(book, values, layout, tab) {
  for (var r = layout.firstRow; r < values.length; r++) {
    var id = normalizeString(values[r][layout.idIdx]);
    if (!id || book.ids[id]) continue;
    book.ids[id] = tab ? "'" + tab + "'" : HTA_TAB_ROSTER;
    var p = chkSplit_(id), who = { id: id, name: p.name, text: (tab ? "'" + tab + "' 의 " : '') + id };
    (book.byName[p.name] = book.byName[p.name] || []).push(who);
    if (p.phone) (book.byPhone[p.phone] = book.byPhone[p.phone] || []).push(who);
  }
}

/** '홍길동1234' → 이름 · 뒤 4자리. 이름에 섞인 숫자는 뺀다 ('1234홍길동1234') */
function chkSplit_(id) {
  var m = id.match(/^(.*?)(\d{4})$/);
  return { name: (m ? m[1] : id).replace(/\d/g, ''), phone: m ? m[2] : '' };
}

/** 명단에서 비슷한 아이디 → { kind, text } 또는 null */
function chkNear_(book, id) {
  var p = chkSplit_(id), kind = '번호가 다름', hits = p.name.length > 1 && book.byName[p.name] || [];
  if (!hits.length && p.phone && p.name) {
    kind = '이름이 조금 다름';
    hits = (book.byPhone[p.phone] || []).filter(function (w) {
      return chkOneApart_(w.name, p.name) || (p.name.length > 1 && w.name.indexOf(p.name) !== -1);
    });
  }
  return hits.length ? { kind: kind, text: hits.map(function (w) { return w.text; }).join(' / ') } : null;
}

/**
 * 제출 시각 칸 읽기.
 *   date   진짜 날짜이거나 '2026-09-20' · '2026. 9. 20 오후 …' 처럼 읽을 수 있는 것
 *   none   비었거나 '3기' 처럼 기수를 적은 것 (수기 입력 — 동기화가 그대로 받는다)
 *   bad    그 밖의 것 ('260920' 등) — 동기화가 날짜를 못 정한다
 */
function chkReadWhen_(v, tz) {
  if (v instanceof Date) {
    var t = Utilities.formatDate(v, tz, 'yyyy-MM-dd HH:mm');
    return { kind: 'date', iso: t.slice(0, 10), text: t };
  }
  var s = String(v == null ? '' : v).trim();
  if (!s || /^\d+\s*기$/.test(s)) return { kind: 'none', raw: s };
  // 숫자만으로 적은 날짜 '261011'(YYMMDD) · '20261011' — 동기화의 readDigitsDate 와 같은 규칙
  if (/^\d+$/.test(s)) {
    var dm = s.match(/^(\d{2})(\d{2})(\d{2})$/), dy;
    if (dm) { dy = 2000 + parseInt(dm[1], 10); if (dy < 2020 || dy > 2039) dm = null; }
    else {
      dm = s.match(/^(\d{4})(\d{2})(\d{2})$/);
      if (dm) { dy = parseInt(dm[1], 10); if (dy < 2000 || dy > 2100) dm = null; }
    }
    if (dm) {
      var dmo = parseInt(dm[2], 10), dd = parseInt(dm[3], 10);
      var probe = new Date(dy, dmo - 1, dd);
      if (probe.getFullYear() === dy && probe.getMonth() === dmo - 1 && probe.getDate() === dd) {
        var diso = dy + '-' + ('0' + dmo).slice(-2) + '-' + ('0' + dd).slice(-2);
        return { kind: 'date', iso: diso, text: s };
      }
    }
    return { kind: 'bad', raw: s };
  }
  var m = s.match(/^(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})/);
  if (m) {
    var y = parseInt(m[1], 10);
    if (y >= 2000 && y <= 2100) {
      var iso = y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
      return { kind: 'date', iso: iso, text: s };
    }
  }
  return { kind: 'bad', raw: s };
}

/** 한 글자만 다른가 (바뀜·빠짐·더해짐 한 번까지) */
function chkOneApart_(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  var i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a.charAt(i) === b.charAt(j)) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

/**
 * 결과를 '과제ID점검' 탭에 적는다. 있으면 지우고 다시 쓴다 —
 * 지난 결과가 남아 있으면 이미 고친 건까지 다시 고치려 들게 된다.
 */
function chkWriteReport_(ss, tz, rows, ok, boundary) {
  var sheet = ss.getSheetByName(CHK_REPORT_TAB) || ss.insertSheet(CHK_REPORT_TAB);
  sheet.clear();

  var summary = {};
  rows.forEach(function (r) { summary[r[0]] = (summary[r[0]] || 0) + 1; });
  var parts = Object.keys(summary).map(function (k) { return k + ' ' + summary[k] + '건'; });

  var when = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
  var head = [
    [when + ' 점검 · ' + ok, '', '', '', '', ''],
    [parts.length ? parts.join(' · ') : '고칠 것이 없습니다.', '', '', '', '', ''],
    ['아이디가 안 맞으면 그 사람의 과제가 조용히 버려집니다. ' +
     (boundary ? boundary + ' 전에 냈고 어느 기수 명단에도 없는 것은 지난 기수 제출로 따로 모았습니다.' : ''), '', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['갈래', '과제 탭 줄', '적힌 아이디', '명단 후보 · 안내', '몇 강', '제출 시각']
  ];
  var body = rows.length ? rows : [['', '', '(없음)', '', '', '']];
  sheet.getRange(1, 1, head.length, 6).setValues(head);
  sheet.getRange(head.length + 1, 1, body.length, 6).setValues(body);
  sheet.getRange(1, 1).setFontWeight('bold');
  sheet.getRange(head.length, 1, 1, 6).setFontWeight('bold');
  sheet.setFrozenRows(head.length);
  sheet.autoResizeColumns(1, 6);

  htaTell_('과제 아이디 점검\n\n' + ok +
           (parts.length ? '\n' + parts.join('\n') : '\n고칠 것이 없습니다.') +
           "\n\n자세한 내용은 '" + CHK_REPORT_TAB + "' 탭에 적었습니다.");
}
