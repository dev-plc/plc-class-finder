// Google Apps Script — doGet + doPost 확장 버전
// 기존 doGet · doPost 함수 전체를 이 코드로 교체.
//
// ⚠️ 이 파일을 고치면 웹 앱을 재배포해야 반영된다.
//    배포 → 배포 관리 → 연필 → 버전: 새 버전.
//    "새 배포" 는 URL 이 바뀌어 앱과 동기화가 한꺼번에 끊긴다.
//
// ⚠️ 처음 설치하거나 외부 요청 기능을 더한 뒤에는 편집기에서 plcAuthorize 를
//    한 번 ▶ 실행해 권한을 승인해야 한다. doGet/doPost 는 URL 로 불려서
//    승인 창을 띄울 자리가 없고, 권한이 없으면 조용히 실패한다.
//    승인 → 재배포 순서를 지킬 것.
//
// 핵심 변경 (v47): 저장할 때 다른 분의 값이 밀리거나 빠지지 않게
//   - 김밥: 시트에서 뺀 분이 앱 화면에 아직 남아 있어도(다음 동기화 전) 그 조는 '낸 조' 로 적힌다.
//     전에는 그 한 분 때문에 제출 기록이 안 남아 ⟳ 뒤에 다시 저장해야 했다. 그분의 신청을 바꾸려던
//     것이면 말없이 넘기지 않고 저장하지 못했다고 돌려준다 (failed 의 gone).
//   - 출석: 주차 열을 통째로 다시 쓰지 않고 바뀐 칸에만 쓴다. 쓰기 직전에 ID 열을 다시 읽어
//     그 사이 줄이 밀렸으면(행 삽입 · 정렬) 새 자리를 찾는다. 계속 움직이면 쓰지 않고 멈춘다.
//   - 온라인 → 현장: 출석부에 쓰기 직전에 그 줄이 아직 그분 줄인지 본다.
//
// 핵심 변경 (v46): 시트 메뉴에서 새 기수를 시작한다 (GitHub 을 열지 않는다)
//   - 시트 메뉴 'PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기' (switchCohort.js v53) 가 action "sync" 에 번호(ticket)를
//     붙여 부르면, 그 번호로 시트에 남겨 둔 요청서를 읽어 기수 · 활성 지정 · 기수 검사 건너뛰기를 켜고 돌린다.
//     이 주소는 공개라 요청에 적힌 말은 믿지 않는다 — 시트를 고칠 수 있는 사람만 요청서를 남길 수 있다 (plcTakeTicket_).
//   - action "syncStatus": 그 실행이 도는 중인지, 끝났는지, 멈췄으면 까닭이 무엇인지 돌려준다 (plcSyncStatus_).
//   - 번호가 없는 ⟳ · 정오 동기화는 전과 똑같다. 새 권한 · 새 토큰은 없다 — 붙여넣고 재배포만 하면 된다.
//   - 해를 넘기는 기수(12월 → 1월)의 '가장 최근 지난 강의' 를 바로 찾는다 (findRecentPastSessionCol_).
//
// 핵심 변경 (v45): 김밥 신청 줄을 띄어쓰기가 달라도 찾는다
//   - '김밥' 탭 주차 칸 수식이 ID 를 한글 · 영문 · 숫자만 남겨 견주게 바뀌었다 (2026-12-29).
//     앱도 같은 규칙(plcKbKey_)으로 그 사람 줄을 찾는다. 규칙이 갈리면 앱에서 뺀 달이
//     철자가 다른 줄에 남아 시트에서는 계속 신청으로 보인다.
//
// 핵심 변경 (v44): 김밥 신청을 한 사람 한 줄로
//   - 신청할 때마다 아래에 새 줄을 쌓지 않는다. 그 사람 줄의 시작주차에 '교리1, 2월, 3월' 처럼
//     달 순서로 이어 붙이고, 뺄 때는 그 달 말만 지운다. '김밥' 탭 수식은 쉼표를 나눠 읽으므로 그대로다.
//   - 언제 누가 고쳤는지는 시작주차 칸 메모에 쌓는다. 특이사항은 사람이 쓰는 칸이라 건드리지 않는다.
//   - 쓰기 직전에 탭을 다시 읽는다. 그 사이 폼 응답이나 정렬로 줄이 밀렸으면 새로 정한다.
//
// 핵심 변경 (v43): 앱에서 김밥 월 신청을 받는다
//   - doPost 에 action "kimbap" 을 더했다. '교육및김밥' 탭에 사람이 치던 말(1월 · 교리7 · 교리7만)
//     그대로 적으므로 '김밥' 탭 수식은 그대로다.
//   - 튜터는 신청을 받는 동안 · 받는 주만 바꿀 수 있다 (DB 의 v_kimbap_window 가 정한다).
//     관리자는 아무 때나 되지만, 앱이 보낸 토큰을 DB 의 is_admin() 에 물어 확인한다 —
//     이 주소는 공개라, 보낸 쪽이 관리자라고 적은 것만으로는 믿지 않는다.
//   - 먼저 DB 에 supabase/kimbap_signup.sql 이 있어야 한다. 새 권한은 없다 — 붙여넣고 재배포만 하면 된다.
//
// 핵심 변경 (v42): 온라인 → 현장 참석
//   - doPost 에 action "onsite" 를 더했다. 온라인 조 성도의 현장조 · 사전 배정 · 현장 참석을
//     새 탭 '온라인현장' 에 적고(없으면 만든다), 참석이면 출석부(DB) 의 그 칸을 O 로 바꾼다.
//     무른 참석은 앞 값(칸 메모에 남겨 둔 것)으로 되돌린다. 과제 · - 칸은 덮지 않는다.
//   - doGet 이 그 탭을 onsite 로 내보낸다 (동기화가 DB 사본을 맞춘다).
//   - 먼저 DB 에 supabase/onsite.sql 이 있어야 한다. 새 권한은 없다 — 붙여넣고 재배포만 하면 된다.
//
// 핵심 변경 (v41): 앱에서 ◎ → O 를 받는다
//   - 지난 기수 이수자(◎)가 이번에 오면 O 로 바꾸고, 안 오면 ◎ 그대로 둔다 (2026-12-27 사용자).
//     앱이 ◎ 를 보고(seen) O 를 보내면 쓴다. X 나 빈칸을 보내면 예전처럼 ◎ 를 지킨다.
//   - 그때 칸에 '이월 ◎' 메모를 남긴다. 나중에 앱에서 그 O 를 X 나 빈칸으로 고치면 결석이 아니라
//     ◎ 로 되돌린다 (kept 에 restored: true). 메모가 없으면 O 만 보고는 이수자였는지 알 수 없다.
//   - 과제 · - 는 그대로 시트에서만 고친다.
//
// 핵심 변경 (v40): 토큰 검사를 try 안으로
//   - 토큰 검사(스크립트 속성 읽기)가 try 앞에 있어서, 그 서비스가 잠깐 안 될 때 JSON 대신
//     Google HTML 오류 페이지가 나갔다 (2026-12-18 12:54, 0.85초 만에 '실패'). 이제 메시지가
//     JSON 으로 나가고 동기화 로그에 그대로 찍힌다.
//   - 배포 화면의 '버전 41' 같은 번호는 **배포 번호**다. 이 코드의 번호(v40)와 다르다 —
//     배포됐는지는 동기화 로그 첫 줄의 'GAS v40' 으로 본다.
//
// 핵심 변경 (v39): doGet 이 단계별로 걸린 시간을 응답에 싣는다
//   - 응답에 timings 를 싣는다 (시트 열기 · 김밥 · 과제 · 안내방 · 출석부 · 트리거 확인 · 합계, ms).
//     동기화 로그가 'GAS 단계별: …' 한 줄로 찍는다. 2026-12-13 저녁부터 doGet 이 20초 안쪽에서
//     1~2분 넘게로 느려져 동기화가 90초에 끊기고 실패했는데, 어느 탭이 느린지 알 길이 없었다.
//
// 핵심 변경 (v38): 기수 표식을 없앤다 · 정오 트리거를 스스로 깐다
//   - 출석부 위쪽의 '3기' 표식을 더 읽지 않는다 (cohortHint 응답도 뺐다). 사람이 적는
//     칸이라 집계 숫자에 덮여 2주 동안 조용히 꺼져 있었다 (2026-11). 그 자리는
//     동기화(sync-sheet-to-db.mjs)와 시트 프로젝트(dbPull.js)의 '기수 검사' 가
//     시트 날짜 · 주차 이름 · 명단을 그 기수의 DB 와 맞대 보는 것으로 대신한다.
//   - doGet 이 불릴 때마다 정오 동기화 트리거가 있는지 보고 없으면 깐다
//     (plcEnsureNoonSync_). plcInstallNoonSync 를 사람이 돌려야 하던 그 한 번이 빠져
//     정오 동기화가 한 번도 안 돌았다 (2026-12). 응답에 noonTrigger 를 싣는다.
//
// 핵심 변경 (v36): 정오 동기화를 시간 트리거로
//   - 정오 동기화를 이 프로젝트의 시간 트리거(plcNoonSync)가 부른다. GitHub 예약
//     (cron 03:00 UTC)이 매번 7~10시간 늦게 돌아 저녁에야 됐다 (2026-11 실측).
//     ⟳ 와 같은 길(plcRequestSync_ → GitHub dispatch)이고, 12~13시 사이에 돈다.
//     편집기에서 plcInstallNoonSync 를 ▶ 한 번. GitHub 예약은 백업으로 남겨 둔다.
//   - 기수 표식을 위 10줄까지 찾는다 (예전 6줄).
//   - 버전 번호를 PLC_GAS_VERSION 한 곳에 둔다 (doGet · doPost 두 곳에 따로 적혀 있었다).
//     plcAuthorize 첫 줄에 '코드 버전' 이 나온다.
//
// 핵심 변경 (v35): DGfinder v29~v32 에서 가져온 것
//   - doGet 이 출석부의 **동기화가 쓰는 열만** 내보낸다 (PLC_EXPORT_COLS + 날짜 열).
//     예전에는 모든 열을 그대로 내보내서, 시트에 열을 더 만들면 그 개인정보가
//     인증 없는 URL 로 바로 나갔다. 토큰(API_TOKEN)도 켤 것 — 아래 plcCheckToken_.
//   - doPost 가 시트에서 먼저 바뀐 칸을 덮지 않는다. 앱이 저장할 때 화면에 떠 있던
//     값(seen)을 같이 보내고, 시트의 지금 칸이 그것과 다르면 쓰지 않고 changed 로
//     돌려준다. 시트 칸이 ◎ · 과제 · - 이면 앱 값으로 덮지 않고 kept 로 돌려준다.
//     앱은 최대 10분 늦은 DB 를 보기 때문에 생기던 일이다.
//   - 머리글을 위 10줄까지 찾는다 (예전 5~6줄). DG 는 김밥 탭 위에 줄이 하나 붙자
//     김밥을 열흘 못 읽었다. 못 읽으면 kimbapReason 으로 이유를 준다.
//   - 과제 아이디에 번호가 없으면 같은 줄 연락처 뒤 4자리로 보완 (plcHomeworkId_).
//   - 아이디 정형화에 자모 합치기(NFC).
//
// 핵심 변경 (v33): v32 의 '⟳ 가 출석까지' 를 물린다
//   GAS 프로젝트가 둘이라는 것을 몰랐다. 웹앱(이 파일)은 독립 프로젝트이고
//   dbPull.js 는 스프레드시트에 붙은 프로젝트에 있다. 전역을 공유하지
//   않으므로 pushAttendanceToDb 가 여기서는 존재하지 않는다.
//   typeof 가드가 걸려 '출석은 건너뜀' 만 매번 붙었다 — 설계상 정상인 상황을
//   경고처럼 보이게 하므로 기능째로 뺀다.
//
//   출석은 그대로 10분 트리거(pushAttendanceToDb)가 가져온다. 잘 돌고 있다.
//   ⟳ 가 그걸 즉시 하게 만드는 것은 편의일 뿐이고, 그러자고 600줄짜리 파일을
//   웹앱 프로젝트에 한 벌 더 두는 건 남는 장사가 아니다 —
//   같은 파일이 두 곳에 살면 한쪽만 고치는 사고가 난다.
//
// 핵심 변경 (v32, 되돌림): ⟳ 가 출석까지 가져온다
//   '시트에서 지금 가져오기' 인데 출석만 빠져 있었다. 워크플로(sync-db.yml)는
//   명단·편성·위치·과제 제출기록·김밥만 가져오고, 출결은 pushAttendanceToDb
//   한 길로만 온다 — 10분 트리거이거나 시트 메뉴뿐이었다.
//   그래서 시트에서 출결을 고치고 ⟳ 를 눌러도 화면이 안 바뀌었고, 버튼 이름
//   때문에 아무도 그걸 의심하지 않았다. 이제 plcRequestSync_ 가 워크플로를
//   부르기 전에 pushAttendanceToDb 를 먼저 돌린다.
//   ⚠️ --import-attendance 는 여전히 안 켠다. 그건 DB 를 통째로 덮어써서
//      아직 안 한 강의의 O/X 까지 빈칸으로 밀어 넣는다. push 는 다른 칸만 만진다.
//
// 핵심 변경 (v31): 출결 값 '과제' 를 화이트리스트에 넣는다
//   결석했지만 과제·소감문으로 메운 주차를 ◎ 와 가르기 위해 새로 둔 값이다.
//   ⚠️ 짝이 되는 dbPull.js 의 PLC_PUSH_ALLOWED 도 같이 열어야 한다.
//      시트의 '과제' 를 DB 로 올리는 것은 그쪽(pushAttendanceToDb)이고,
//      여기 PLC_ALLOWED_STATUS 는 앱이 쓸 때만 쓰인다 — 앱은 '과제' 를 보내지
//      않으므로(화면에서 잠겨 있다) 이 파일만 고치면 아무것도 달라지지 않는다.
//   ⚠️ 그리고 Supabase 의 rpc_attendance.sql · views.sql 을 먼저 돌려야 한다.
//      거꾸로 하면 set_attendance_batch 가 그 칸을 조용히 건너뛴다.
//
//   버전을 올리는 이유: v30 에서 '과제' 를 넣으면서 이 번호를 안 올렸다.
//   그래서 편집기의 코드가 옛것인지 새것인지 응답의 version 으로 가릴 수 없었고,
//   실제로 옛 코드가 배포된 채로 한참 갔다. 값이 바뀌면 번호도 바꾼다.
//
// 핵심 변경 (v30): 아이디를 한 규칙으로 다듬는다 (plcNormalizeId_)
//   과제 탭 아이디는 손입력과 폼 응답이 섞여 '김도현 5326' · '김도현-5326' ·
//   '김도현(5326)' · '김도현５３２６' 처럼 제각각 들어온다. 띄어쓰기만 지우고
//   있어서 기호가 붙은 건은 명단과 짝이 안 맞아 조용히 버려졌다.
//   한글·영문·숫자만 남기고 전각 숫자는 반각으로 바꾼다.
//   ⚠️ 한쪽만 다듬으면 오히려 어긋난다. 아이디를 만들고 맞추는 6곳에 모두 넣었다.
//
// 핵심 변경 (v29): plcAuthorize 가 GitHub 토큰·저장소·워크플로까지 실제로 확인한다
//
// 핵심 변경 (v28):
//   - plcAuthorize 추가. 실행하는 김에 권한 승인 창을 띄우고,
//     시트·Supabase·GitHub 토큰·저장소·워크플로를 한 번에 점검한다.
//     외부 요청 확인을 GitHub 미인증 주소로 하면 안 된다 — Google 서버 IP 는
//     공용이라 미인증 한도에 걸려 403 이 나고, 권한 문제로 오해하게 된다.
//
// 핵심 변경 (v27):
//   - doPost 가 { action: "sync" } 를 받으면 GitHub Actions 의 동기화
//     워크플로를 대신 실행한다. 관리자 페이지의 '시트에서 지금 가져오기' 버튼.
//     토큰은 코드가 아니라 스크립트 속성(GH_TOKEN)에 둔다 — 저장소가 공개다.
//     연타는 1분에 한 번으로 묶는다. 시트를 안 건드리므로 잠금 전에 처리한다.
//   - doGet 에 토큰 검사(plcCheckToken_). 명단 전체를 돌려주는데 이 URL 은
//     인증이 없고 주소가 저장소에 적혀 있다. 스크립트 속성 API_TOKEN 을
//     설정하기 전에는 검사를 건너뛰므로 기존 동작에 영향이 없다.
//
// 핵심 변경 (v26):
//   - 헤더의 'id' 열을 찾을 때 폭을 26(A~Z)으로 고정하던 것을 시트 전체로 넓혔다.
//     출석부는 정보 16칸 + 주차 18칸이라 금방 Z 를 넘는다.
//
// 핵심 변경 (v25) — doPost 를 크게 손봤다:
//   - LockService 로 잠근다. 컬럼을 통째로 읽고 다시 쓰는 구조라,
//     두 사람이 같은 시각에 저장하면 나중 사람이 먼저 사람의 변경을 덮어썼다.
//     오류도 안 나서 사라진 줄도 몰랐다.
//   - session(YYYY-MM-DD) 인자를 받는다. 전에는 늘 '가장 최근 지난 강의' 에만 써서
//     지난 주차를 고쳐도 이번 주에 기록됐다.
//   - 값을 검증한다 (O X ◎ 과제 - 빈칸). 배포 URL 은 공개라 아무 문자열이나 들어갔다.
//   - 시트에 쓴 뒤 같은 값을 set_attendance_batch 로 DB 에도 민다.
//     DB 반영이 실패해도 저장은 성공으로 친다 — 원본(시트)에 들어갔고
//     pushAttendanceToDb 트리거가 다음 차례에 맞춘다.
//
// 핵심 변경 (v24):
//   - 출석부 상단의 '기수 표식'(예: 3기)을 cohortHint 로 반환
//     동기화가 엉뚱한 기수에 시트 내용을 밀어넣지 못하게 막는 안전장치
//
// 핵심 변경 (v23):
//   - 출석부(DB) 의 날짜 헤더 바로 윗줄을 '강의명 행'으로 읽어 sessionLabels 로 반환
//     (김밥 탭이 빈 새 기수에서도 교제·나눔 주차를 정확히 알 수 있다)
//   - 날짜 헤더를 항상 MM/DD 로 정규화 ('9/6' 도 '09/06' 으로)
//
// 핵심 변경 (v22): 시트 ID·탭 이름을 상단 상수로 분리 (기수 전환 시 한 줄만 수정)
//
// 핵심 변경 (v21):
//   - doPost가 배치 저장 지원: { batch: [{name, phone, status}, ...] }
//     ID→행 인덱스를 한 번만 만들고 컬럼 전체를 1회 read/write → 조 단위 저장이 빠름
//     기존 단건 { name, phone, status } 형식도 그대로 동작
//
//   - 출석체크·조회는 '가장 최근 지난 강의' 컬럼 기준으로 동작
//     예) 3/15와 3/22 세션이 있고 오늘이 3/18이면 → 3/15에 기록·조회
//     예) 오늘이 3/22면 → 3/22에 기록·조회
//     예) 오늘이 7/22이고 시트의 마지막 컬럼이 7/12면 → 7/12에 기록·조회
//   - 세션 목록의 유일 기준은 '출석부(DB)' 시트의 헤더 행
//     (팬텀 컬럼을 남기지 않으려면 관리자가 시트에서 삭제)
//   - 강의 없는 날 새 컬럼을 자동 생성하지 않음
//
// 신규 반환 필드 (v18~):
//   - kimbap:   { id: { "교리1": {applied, date}, "교리2": {...}, ... } }
//   - homework: { id: [ {session, type, url, completion, submittedAt}, ... ] }
//
// 김밥 시트 구조:
//   Row N (index kbHeaderRow):  A-F=meta(1차,2차,수량,Team,ID,role), G+=세션명(교리1..)
//   Row N+1:                    G+=날짜 (03/15, 03/21, ...)
//   Row N+2 이후:                실제 인원 데이터
//
// 과제 시트 구조:
//   Row 1: 헤더 (타임스탬프, 아이디, 연락처, 성별, 몇 강, 어떤 과제, 제출 URL, 수료여부)
//   Row 2+: 폼 응답 (한 사람이 여러 행 가능)

// ---------------------------------------------------------------------------
// 이 기수의 스프레드시트 ID.
// 기수가 바뀌어 새 시트를 쓰게 되면 이 한 줄만 바꾸고 재배포하면 된다.
// (지난 기수 시트는 건드리지 않고 그대로 얼려 둔다)
// ---------------------------------------------------------------------------
// 웹앱 코드 버전 — doGet · doPost 응답의 version, plcAuthorize 첫 줄.
// 예전에는 두 함수 안에 따로 적혀 있어 한쪽만 올리는 일이 있었다. 여기 한 곳만 고친다.
var PLC_GAS_VERSION = 47;   // 시트 메뉴에서 새 기수를 시작한다

var SHEET_ID = "12fuduQjWE00i3-t9vYe7eh0TEoQ9tsX2hb1TQzxmDQM";

// 탭 이름
var TAB_ROSTER   = "출석부(DB)";
var TAB_KIMBAP   = "김밥";
var TAB_HOMEWORK = "과제";

// ============================================================================
// 아이디 정형화
//
// 아이디는 '이름 + 전화 뒷 4자리' 다. 사람이 손으로도 적고 구글 폼으로도
// 들어와서 실제로는 제각각이다 —
//   '김도현 5326'  '김도현-5326'  '김도현(5326)'  '김도현.5326'  '김도현５３２６'
//
// 한글·영문·숫자만 남기고 나머지는 버린다. 전각 숫자는 반각으로 바꾼다.
//
// ⚠️ 양쪽을 같은 규칙으로 다듬어야 한다.
//    한쪽(과제 탭)만 다듬으면 명단 쪽 아이디에 기호가 있을 때 오히려 어긋난다.
//    그래서 이 함수를 아이디를 만들고 맞추는 모든 자리에서 쓴다.
// ============================================================================
function plcNormalizeId_(v) {
  var s = String(v == null ? "" : v);
  if (s.normalize) s = s.normalize("NFC");               // 풀린 자모 → 한 글자 (맥에서 낸 폼)
  return s
    .replace(/[\uFF10-\uFF19]/g, function (d) {          // 전각 0-9 → 반각
      return String.fromCharCode(d.charCodeAt(0) - 0xFEE0);
    })
    .replace(/[^0-9A-Za-z\uAC00-\uD7A3]/g, "");          // 한글·영문·숫자만
}

// 과제 탭 아이디. 번호 없이 이름만 적은 건은 같은 줄 '연락처' 의 뒤 4자리를 붙인다.
// 그대로 두면 명단과 짝이 안 맞아 그 사람의 과제가 조용히 버려진다 (DGfinder v20).
// ⚠️ 시트 프로젝트의 htaHomeworkId_ (homeworkToAttendance.js) 와 같은 규칙이다.
function plcHomeworkId_(rawId, rawPhone) {
  var id = plcNormalizeId_(rawId);
  if (!id || /\d{4}$/.test(id)) return id;
  var tail = String(rawPhone == null ? "" : rawPhone).replace(/[^0-9]/g, "").slice(-4);
  return tail.length === 4 ? id + tail : id;
}

var TAB_LINKS    = "새가족링크";

// 머리글('id' 가 적힌 줄)을 위에서 몇 줄까지 찾는가.
// DGfinder 는 5줄이었는데 김밥 탭 위에 안내 줄이 하나 붙자 김밥 탭을 통째로 못 읽고
// 열흘을 돌았다 (새 신청도 취소도 안 들어왔다). 칸 값이 정확히 'id' 여야 걸리므로
// 넓혀도 데이터 줄과 헷갈리지 않는다.
var PLC_HEADER_SCAN_ROWS = 10;

// doGet 이 출석부에서 내보내는 열. **동기화(sync-sheet-to-db.mjs)가 쓰는 것만.**
// 예전에는 모든 열을 그대로 내보냈다 — 시트에 열을 하나 더 만들면 그 개인정보가
// 인증 없는 URL 로 바로 나갔다. 날짜 열(MM/DD)은 아래에서 따로 받는다.
var PLC_EXPORT_COLS = ["team", "location", "role", "gen", "age", "연락처", "결혼",
                       "담당교역자", "no.", ".note", "수료", "김밥1차", "김밥2차",
                       "telegram", "안내문자"];

// 가장 최근 지난 (오늘 포함) 세션 컬럼 index. 없으면 -1.
// 유일 기준: '출석부(DB)' 시트의 헤더 행 (외부 필터 없음).
//
// 머리글에 연도가 없다 (MM/DD). 일정 전체를 올해 · 작년 · 내년에 놓아 보고 오늘과 가장 가까운 쪽을 쓴다
// (archiveAttendance.js 의 arcLatestSession_ 과 같은 방법). 날짜 하나씩 올해로 읽으면 12월에 시작해 1월로
// 넘어가는 기수에서 이듬해 1월 수업이 '지난 강의' 가 되고, 1월이 되면 12월 수업들이 앞날이 된다.
function findRecentPastSessionCol_(headers, todayNorm) {
  var cols = [];
  for (var k = 0; k < headers.length; k++) {
    var h = headers[k];
    if (h instanceof Date) { cols.push({ idx: k, m: h.getMonth() + 1, d: h.getDate() }); continue; }
    var s = String(h || '').trim();
    var m1 = s.match(/\d{4}\.\s*(\d{1,2})\.\s*(\d{1,2})/);
    var m2 = m1 || s.match(/(\d{1,2})[\/\.\-](\d{1,2})/);
    if (m2) cols.push({ idx: k, m: parseInt(m2[1], 10), d: parseInt(m2[2], 10) });
  }
  if (!cols.length) return -1;

  var t0 = todayNorm.getTime(), y = todayNorm.getFullYear();
  var place = function (year) {
    var prev = null;
    return cols.map(function (c) {
      if (prev !== null && prev - c.m > 6) year++;   // 일정 안에서 해가 넘어갔다
      prev = c.m;
      return new Date(year, c.m - 1, c.d).getTime();
    });
  };
  var away = function (times) {
    return Math.max(0, Math.min.apply(null, times) - t0, t0 - Math.max.apply(null, times));
  };
  var times = [place(y), place(y - 1), place(y + 1)]
    .reduce(function (p, q) { return away(q) < away(p) ? q : p; });

  var best = -1;
  times.forEach(function (t, i) { if (t <= t0 && (best === -1 || t > times[best])) best = i; });
  return best === -1 ? -1 : cols[best].idx;
}

// ═══════════════════════════════════════════════════════════════════════════
// 출석 쓰기 (앱 → 시트 → DB)
//
// 출결의 원본은 시트다. 앱은 DB 를 직접 쓰지 않고 이 함수를 부른다.
// 그래야 앱과 시트 양쪽에서 입력해도 저장소가 하나로 유지된다 —
// 두 곳에서 같은 값을 쓰면 어느 쪽이 최신인지 판단할 근거가 없어 반드시 어긋난다.
//
// 순서가 중요하다.
//   1) 시트에 쓴다        ← 원본. 여기까지 됐으면 데이터는 안전하다.
//   2) DB 에 밀어넣는다   ← 사본. 실패해도 잃는 것이 없다.
// 2 가 실패하면 pushAttendanceToDb 트리거가 다음 차례에 맞춰 준다.
// 그래서 2 의 실패는 저장 실패로 치지 않는다.
// ═══════════════════════════════════════════════════════════════════════════

// dbPull.js 와 같은 값이어야 한다.
// 두 파일이 한 프로젝트에 있으면 var 가 겹치는데, 값이 같으면 어느 쪽이 이기든 같다.
var PLC_SUPABASE_URL = "https://wvpqdicsqjozhxtxsnin.supabase.co";
var PLC_SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind2cHFkaWNzcWpvemh4dHhzbmluIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ2OTA3OTMsImV4cCI6MjEwMDI2Njc5M30.-_vV9lQYoWMZMqEahveSz4fT5psTbF3feKfBZ28qG0w";

// DB(set_attendance_batch)가 받는 값과 같아야 한다.
var PLC_ALLOWED_STATUS = { "O": 1, "X": 1, "\u25ce": 1, "\uacfc\uc81c": 1, "-": 1, "": 1 };

// 앱이 덮을 수 없는 시트 값 — ◎ · 과제 · -. U+2212 '−' 도 같은 뜻으로 본다.
// 하나만 예외다: ◎ 인 사람이 이번에 왔으면 O 로 바꾼다 (doPost, v41).
var PLC_LOCKED_STATUS = { "\u25ce": 1, "\uacfc\uc81c": 1, "-": 1, "\u2212": 1 };

var PLC_CARRY = "\u25ce";
// 앱이 ◎ 를 O 로 바꾼 칸에 남기는 메모. 앞의 '이월 ◎' 로 알아본다 — 지우면 되돌릴 근거가 사라진다.
var PLC_CARRY_MARK = "이월 ◎";
var PLC_CARRY_NOTE = PLC_CARRY_MARK + " — 이번에 출석해 앱에서 O 로 바꿨습니다. 앱에서 결석으로 고치면 ◎ 로 돌아갑니다.";

// 칸에 이미 있던 다른 메모는 그대로 두고 우리 줄만 넣고 뺀다
function plcCarryNote_(note, on) {
  var lines = String(note || "").split("\n").filter(function (l) { return l && l.indexOf(PLC_CARRY_MARK) !== 0; });
  if (on) lines.push(PLC_CARRY_NOTE);
  return lines.join("\n");
}

function plcSbHeaders_(token) {
  return {
    apikey: PLC_SUPABASE_ANON_KEY,
    Authorization: "Bearer " + (token || PLC_SUPABASE_ANON_KEY)
  };
}

// 앱이 보낸 토큰이 지금 관리자의 것인가. 토큰을 풀어 읽지 않고 DB 에 묻는다 (supabase/admin_auth.sql) —
// 끝난 토큰 · 지어낸 토큰은 401 로 돌아온다. 물어보지 못했으면 아니라고 하지 않고 그대로 알린다.
function plcIsAdmin_(token) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(String(token || ""))) return false;
  var res = UrlFetchApp.fetch(PLC_SUPABASE_URL + "/rest/v1/rpc/is_admin", {
    method: "post", contentType: "application/json", headers: plcSbHeaders_(token), payload: "{}", muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code === 401 || code === 403) return false;
  if (code !== 200) throw new Error("관리자인지 확인하지 못했습니다 (" + code + "). 잠시 뒤 다시 시도해 주세요.");
  return res.getContentText().trim() === "true";
}

function plcSbGet_(path) {
  var res = UrlFetchApp.fetch(PLC_SUPABASE_URL + "/rest/v1/" + path, {
    headers: plcSbHeaders_(), muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    throw new Error("Supabase " + res.getResponseCode() + ": " + res.getContentText().slice(0, 200));
  }
  return JSON.parse(res.getContentText());
}

function plcSbRpc_(fn, args, token) {   // token — 관리자 토큰. 있으면 그 사람으로 부른다
  var res = UrlFetchApp.fetch(PLC_SUPABASE_URL + "/rest/v1/rpc/" + fn, {
    method: "post",
    contentType: "application/json",
    headers: plcSbHeaders_(token),
    payload: JSON.stringify(args),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 200 && code !== 204) {
    // DB 함수가 일부러 낸 말(raise exception)은 그대로 보여 준다 — 사람에게 하는 안내다
    var said = null;
    try { said = JSON.parse(res.getContentText()); } catch (ignore) { /* JSON 이 아니면 아래로 */ }
    if (said && said.code === "P0001" && said.message) throw new Error(said.message);
    throw new Error("Supabase RPC " + code + ": " + res.getContentText().slice(0, 200));
  }
  var body = res.getContentText();
  return body ? JSON.parse(body) : null;
}

// 기수·인원·세션. 저장할 때마다 받으면 왕복이 늘어 느려지므로 10분 캐시한다.
// 명단이 바뀌어도 10분이면 따라잡는다.
function plcRefs_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get("plc_refs");
  if (hit) return JSON.parse(hit);

  var cohorts = plcSbGet_("cohorts?select=id&is_active=is.true&order=started_at.desc.nullslast&limit=1");
  if (!cohorts.length) throw new Error("활성 기수가 지정돼 있지 않습니다 (cohorts.is_active).");
  var cohortId = cohorts[0].id;
  var enc = encodeURIComponent(cohortId);

  var members  = plcSbGet_("members?select=id,name,phone&cohort_id=eq." + enc + "&limit=2000");
  var sessions = plcSbGet_("sessions?select=session_date&cohort_id=eq." + enc + "&limit=2000");

  var byId = {};
  for (var i = 0; i < members.length; i++) {
    var k = plcNormalizeId_(String(members[i].name || "") + String(members[i].phone || ""));
    if (k) byId[k] = members[i].id;
  }
  var dates = {};   // MM/DD → YYYY-MM-DD
  for (var j = 0; j < sessions.length; j++) {
    var d = String(sessions[j].session_date || "");
    var m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) dates[m[2] + "/" + m[3]] = d;
  }

  var refs = { cohortId: cohortId, byId: byId, dates: dates };
  cache.put("plc_refs", JSON.stringify(refs), 600);
  return refs;
}

// 헤더 칸을 MM/DD 로 통일한다.
function plcHeaderKey_(raw, tz) {
  var v = (raw instanceof Date ? Utilities.formatDate(raw, tz, "MM/dd") : String(raw || "")).trim();
  var pad = function (n) { return ("0" + n).slice(-2); };
  var m = v.match(/^(\d{1,2})[\/\.\-](\d{1,2})$/);
  if (m) return pad(m[1]) + "/" + pad(m[2]);
  var m3 = v.match(/^(\d{4})[.\/\-]\s*(\d{1,2})[.\/\-]\s*(\d{1,2})\.?$/);
  if (m3) return pad(m3[2]) + "/" + pad(m3[3]);
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// 시트 → DB 동기화를 앱에서 요청받는다
//
// 명단·편성·위치·과제·김밥은 하루 한 번(정오)만 들어온다. 시트에서 고친 것을
// 바로 보려면 GitHub Actions 의 워크플로를 돌려야 하는데, 그러려면 토큰이 있어야 한다.
// 그 토큰을 앱에 넣을 수는 없다 — 공개 저장소의 JS 는 누구나 읽는다.
//
// 그래서 GAS 가 대신 부른다. 토큰은 코드가 아니라 스크립트 속성에 둔다.
//   Apps Script 편집기 → 프로젝트 설정 → 스크립트 속성
//     GH_TOKEN  = GitHub 파인그레인드 토큰 (이 저장소의 Actions: read and write)
//     GH_REPO   = dev-plc/plc-class-finder      (없으면 아래 기본값)
//     GH_WORKFLOW = sync-db.yml                 (없으면 아래 기본값)
//
// 이 URL 은 인증이 없으므로 누구나 부를 수 있다. 다만 이 동작이 하는 일은
// 시트를 DB 로 옮기는 것뿐이고 워크플로에 동시성 제한이 걸려 있어 겹치지 않는다.
// 그래도 실수로 연타하는 것은 막는다 — 1분에 한 번으로 묶는다.
// ═══════════════════════════════════════════════════════════════════════════
var PLC_GH_REPO_DEFAULT = "dev-plc/plc-class-finder";
var PLC_GH_WORKFLOW_DEFAULT = "sync-db.yml";
var PLC_SYNC_MIN_INTERVAL_MS = 60 * 1000;

// 출석은 여기서 다루지 않는다. 시트에 붙은 프로젝트의 10분 트리거
// (pushAttendanceToDb)가 가져온다 — 이 파일과는 다른 프로젝트라 부를 수도 없다.
// 여기가 요청하는 것은 명단·편성·위치·과제 제출기록·김밥이다.
//
// ticketId 는 시트 메뉴가 붙인다 (plcTakeTicket_). ⟳ · 정오 트리거는 붙이지 않는다.
function plcRequestSync_(ticketId) {
  var gh = plcGh_();
  if (!gh.token) {
    return { success: false, message: "GH_TOKEN 이 없습니다. Apps Script → 프로젝트 설정 → 스크립트 속성에 넣어 주세요." };
  }

  // 입력은 비운다 — 기본값(기수 자동, 출석 가져오기 꺼짐)이 평소 설정이다
  var inputs = {};
  var cache = CacheService.getScriptCache();
  if (ticketId) {
    var ask = plcTakeTicket_(ticketId);
    if (!ask) return { success: false, message: "시트에서 요청을 찾지 못했습니다. 원본 시트의 메뉴에서 다시 눌러 주세요." };
    inputs = { cohort: ask.cohort, activate: String(ask.activate === true),
               skip_cohort_check: String(ask.skip === true), ticket: ticketId };
  } else if (cache.get("plc_sync_recent")) {
    // 연타 방지. 마지막 요청 시각을 캐시에 둔다 (스크립트 속성은 쓰기가 느리다).
    return { success: false, message: "방금 요청했습니다. 1분 뒤에 다시 눌러 주세요." };
  }

  var res = UrlFetchApp.fetch(gh.api + "/actions/workflows/" + gh.wf + "/dispatches", {
    method: "post",
    contentType: "application/json",
    headers: gh.headers,
    payload: JSON.stringify({ ref: "main", inputs: inputs }),
    muteHttpExceptions: true
  });

  if (res.getResponseCode() === 204) {
    cache.put("plc_sync_recent", "1", Math.ceil(PLC_SYNC_MIN_INTERVAL_MS / 1000));
    return { success: true, message: "동기화를 요청했습니다. 보통 1~2분 걸립니다." };
  }
  return { success: false, message: plcGhError_(res, gh) };
}

// GitHub 을 부를 때 쓰는 값. 토큰은 이 프로젝트의 스크립트 속성에만 있다.
function plcGh_() {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty("GH_TOKEN");
  var repo = props.getProperty("GH_REPO") || PLC_GH_REPO_DEFAULT;
  return {
    token: token, repo: repo,
    wf: props.getProperty("GH_WORKFLOW") || PLC_GH_WORKFLOW_DEFAULT,
    api: "https://api.github.com/repos/" + repo,
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28" }
  };
}

function plcGhError_(res, gh) {
  var code = res.getResponseCode();
  if (code === 401 || code === 403) {
    return "GitHub 토큰이 거부됐습니다 (" + code + "). 권한(Actions: read and write)과 만료일을 확인하세요.";
  }
  if (code === 404) {
    return "워크플로를 찾지 못했습니다. GH_REPO / GH_WORKFLOW 를 확인하세요 (" + gh.repo + " · " + gh.wf + ").";
  }
  return "GitHub " + code + ": " + res.getContentText().slice(0, 200);
}

// ═══════════════════════════════════════════════════════════════════════════
// 시트 메뉴가 부르는 동기화 (v46)
//
// 새 기수를 시작하려면 '활성 기수로 지정' 을 켜고 워크플로를 돌려야 한다. 전에는 사람이 GitHub 화면에서 했는데,
// 앱을 맡는 분이 모두 GitHub 을 다룰 줄 아는 것은 아니다. 그래서 시트 메뉴가 이 웹앱에 부탁한다.
//
// 이 주소는 공개라 "기수를 바꿔 달라" 는 말만 믿으면 누구나 앱의 기수를 바꿀 수 있다. 그래서 시트 메뉴는
// 요청서(어느 기수 · 무엇을 켤지)를 **시트 파일의 숨은 메타데이터**에 남기고 번호만 보낸다. 여기서는 같은 시트에서
// 그 번호의 요청서를 찾아 거기 적힌 대로만 한다. 시트를 고칠 수 있는 사람만 요청서를 남길 수 있으므로
// 열쇠를 따로 만들어 나눠 줄 필요가 없다. 요청서는 한 번 쓰면 지우고, 10분이 지나면 받지 않는다.
// ═══════════════════════════════════════════════════════════════════════════
var PLC_TICKET_KEY = "PLC_SYNC_REQUEST";   // switchCohort.js 의 SWC_TICKET 과 같다
var PLC_TICKET_MAX_MS = 10 * 60 * 1000;

function plcTicketId_(v) {
  var id = String(v == null ? "" : v);
  return /^[0-9a-f]{12,40}$/.test(id) ? id : "";
}

function plcTakeTicket_(ticketId) {
  var id = plcTicketId_(ticketId), found = null, now = Date.now();
  if (!id) return null;
  SpreadsheetApp.openById(SHEET_ID).createDeveloperMetadataFinder().withKey(PLC_TICKET_KEY).find()
    .forEach(function (meta) {
      var ask = null;
      try { ask = JSON.parse(meta.getValue()); } catch (e) {}
      var fresh = ask && Math.abs(now - Number(ask.at)) < PLC_TICKET_MAX_MS;
      if (fresh && ask.id === id && /^\d+기$/.test(ask.cohort)) found = ask;
      if (!fresh || ask.id === id) meta.remove();
    });
  return found;
}

// 그 번호의 실행이 어떻게 됐나.
//   state  waiting 아직 시작 전 · running 도는 중 · ok 끝남 · failed 멈춤(lines 에 까닭) · cancelled 다른 실행에 밀림
function plcSyncStatus_(ticketId) {
  var id = plcTicketId_(ticketId), gh = plcGh_();
  if (!id) return { success: false, message: "번호가 없습니다." };
  if (!gh.token) return { success: false, message: "GH_TOKEN 이 없습니다. 웹앱 프로젝트의 스크립트 속성에 넣어 주세요." };

  var get = function (path) { return UrlFetchApp.fetch(gh.api + path, { headers: gh.headers, muteHttpExceptions: true, followRedirects: false }); };
  var res = get("/actions/workflows/" + gh.wf + "/runs?event=workflow_dispatch&per_page=15");
  if (res.getResponseCode() !== 200) return { success: false, message: plcGhError_(res, gh) };

  var run = (JSON.parse(res.getContentText()).workflow_runs || []).filter(function (r) {
    return String(r.display_title || r.name || "").indexOf(id) !== -1;
  })[0];
  if (!run) return { success: true, state: "waiting" };
  if (run.status !== "completed") return { success: true, state: run.status === "in_progress" ? "running" : "waiting" };
  if (run.conclusion === "success") {
    CacheService.getScriptCache().remove("plc_refs");   // 지난 기수 명단을 10분 동안 기억하고 있다 — 바로 새 기수로 저장되게
    return { success: true, state: "ok" };
  }
  if (run.conclusion === "cancelled") return { success: true, state: "cancelled" };

  var lines = [];
  try {
    var job = (JSON.parse(get("/actions/runs/" + run.id + "/jobs").getContentText()).jobs || [])[0];
    // 로그는 다른 주소로 넘겨준다. 거기에 토큰을 같이 보내면 거절당하므로 따로 부른다
    var h = get("/actions/jobs/" + job.id + "/logs").getAllHeaders();
    lines = plcLogReason_(UrlFetchApp.fetch(h.Location || h.location, { muteHttpExceptions: true }).getContentText());
  } catch (e) {
    lines = ["로그를 읽지 못했습니다: " + e.message];
  }
  return { success: true, state: "failed", lines: lines };
}

// 동기화 로그에서 멈춘 까닭만 — '❌' 줄부터 실패 표시 앞까지. 로그에는 이름이 없다 (건수 · 날짜 · 강의명만).
function plcLogReason_(log) {
  var lines = String(log || "").split("\n").map(function (l) {
    return l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(/\s+$/, "");
  });
  var end = lines.findIndex(function (l) { return l.indexOf("##[error]") === 0; });
  if (end === -1) end = lines.length;
  var start = lines.findIndex(function (l) { return l.indexOf("❌") === 0; });
  if (start === -1 || start > end) start = Math.max(0, end - 6);
  return lines.slice(start, end).filter(function (l) { return l.trim() && l.indexOf("##[") !== 0; }).slice(0, 20);
}

// ═══════════════════════════════════════════════════════════════════════════
// 권한 승인용 — 편집기에서 한 번 실행하세요
//
// GAS 는 코드가 쓰는 기능에 맞춰 권한을 요구하는데, 그 승인은 사람이
// 편집기에서 함수를 실행할 때만 받을 수 있다. doGet/doPost 는 URL 로 불리므로
// 승인 창을 띄울 자리가 없다 — 그래서 권한 없이 배포되면 조용히 실패한다.
//
// 증상: "UrlFetchApp.fetch 을 호출할 수 있는 권한이 없습니다"
//       또는 앱에서 출석은 저장되는데 DB 반영만 계속 늦는다
//       (doPost 는 DB 실패를 삼키므로 눈에 안 띈다)
//
// 이 함수를 편집기에서 ▶ 실행 → 승인 창에서 허용 → 그다음 웹 앱을 재배포.
// 순서가 중요하다. 승인 없이 재배포하면 그대로다.
function plcAuthorize() {
  var props = PropertiesService.getScriptProperties();
  var repo = props.getProperty("GH_REPO") || PLC_GH_REPO_DEFAULT;
  var wf = props.getProperty("GH_WORKFLOW") || PLC_GH_WORKFLOW_DEFAULT;
  var token = props.getProperty("GH_TOKEN");
  var lines = [];
  lines.push("코드 버전    : v" + PLC_GAS_VERSION + "  (웹앱 · 독립 프로젝트. 배포까지 됐는지는 동기화 로그의 'GAS v' 번호)");

  // ── 시트
  try {
    lines.push("시트 접근    : ✅ " + SpreadsheetApp.openById(SHEET_ID).getName());
  } catch (e) {
    lines.push("시트 접근    : ❌ " + e.message);
  }

  // ── 외부 요청 (Supabase 로 확인한다)
  //    GitHub 의 미인증 주소로 확인하면 안 된다 — Google 서버 IP 는 공용이라
  //    미인증 한도에 걸려 403 이 나고, 권한 문제로 오해하게 된다.
  try {
    var sb = UrlFetchApp.fetch(PLC_SUPABASE_URL + "/rest/v1/cohorts?select=id&limit=1", {
      headers: plcSbHeaders_(), muteHttpExceptions: true
    });
    lines.push("외부 요청    : " + (sb.getResponseCode() === 200
      ? "✅ Supabase 응답 정상"
      : "❌ Supabase " + sb.getResponseCode() + " — " + sb.getContentText().slice(0, 120)));
  } catch (e) {
    lines.push("외부 요청    : ❌ " + e.message);
  }

  // ── GitHub 토큰·저장소·워크플로 (동기화 버튼이 실제로 쓰는 길)
  if (!token) {
    lines.push("GitHub       : ❌ GH_TOKEN 이 없습니다 (스크립트 속성에 넣으세요)");
  } else {
    var gh = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28" };
    try {
      var r1 = UrlFetchApp.fetch("https://api.github.com/repos/" + repo,
                                 { headers: gh, muteHttpExceptions: true });
      if (r1.getResponseCode() === 200) {
        lines.push("GitHub 저장소: ✅ " + repo);
        var r2 = UrlFetchApp.fetch(
          "https://api.github.com/repos/" + repo + "/actions/workflows/" + wf,
          { headers: gh, muteHttpExceptions: true });
        lines.push("GitHub 워크플로: " + (r2.getResponseCode() === 200
          ? "✅ " + wf
          : "❌ " + r2.getResponseCode() + " — " + wf + " 를 찾지 못했습니다"));
      } else if (r1.getResponseCode() === 401) {
        lines.push("GitHub 저장소: ❌ 401 — 토큰이 잘못됐거나 만료됐습니다");
      } else if (r1.getResponseCode() === 404) {
        lines.push("GitHub 저장소: ❌ 404 — " + repo + " 가 없거나 토큰에 포함되지 않았습니다");
      } else {
        lines.push("GitHub 저장소: ❌ " + r1.getResponseCode() + " — " + r1.getContentText().slice(0, 120));
      }
    } catch (e) {
      lines.push("GitHub       : ❌ " + e.message);
    }
  }

  var noon = ScriptApp.getProjectTriggers().filter(function (t) {
    return t.getHandlerFunction() === PLC_NOON_SYNC_FN;
  }).length;
  lines.push("정오 동기화  : " + (noon === 1 ? "✅ 트리거 있음"
    : noon > 1 ? "⚠️ 트리거가 " + noon + "개 — plcInstallNoonSync 를 다시 실행하면 하나로 정리됩니다"
    : "❌ 트리거 없음 — plcInstallNoonSync 를 ▶ 실행하세요"));

  lines.push("");
  lines.push("설정값  GH_REPO=" + repo + "  GH_WORKFLOW=" + wf);
  lines.push("전부 ✅ 면 웹 앱을 재배포하세요 (배포 관리 → 연필 → 버전: 새 버전).");

  var msg = lines.join("\n");
  Logger.log(msg);
  return msg;
}

// ═══════════════════════════════════════════════════════════════════════════
// 정오 동기화 — 시간 트리거 (v36)
//
// 하루 한 번 시트 → DB 동기화를 부른다. ⟳ 버튼과 **같은 길**(plcRequestSync_)이다.
//
// 왜 GitHub 예약(cron)으로 두지 않는가: 무료 저장소의 예약 실행은 붐비면 밀린다.
// 03:00 UTC(정오)로 잡아 두었는데 2026-11 에 매일 7~10시간 늦게 돌아, 과제·김밥·
// 명단이 저녁에야 들어왔다. Apps Script 의 시간 트리거는 정한 한 시간 안에 돈다.
// GitHub 예약은 지우지 않고 백업으로 둔다 — 둘이 겹쳐도 워크플로의
// concurrency 가 차례로 돌린다.
//
// 설치: 편집기에서 plcInstallNoonSync 를 골라 ▶ 한 번. 승인 창이 뜨면 허용.
// 끄기: plcRemoveNoonSync. 잘 도는지는 편집기 왼쪽 '실행' 기록과 GitHub Actions 에서.
// 트리거는 저장된 코드로 돈다 — 웹앱 재배포와 상관없다.
// ═══════════════════════════════════════════════════════════════════════════
var PLC_NOON_SYNC_FN = "plcNoonSync";

function plcNoonSync() {
  var r = plcRequestSync_();
  Logger.log("정오 동기화: " + (r.success ? "요청함 — " : "실패 — ") + r.message);
  // 실패를 던져야 '실행' 기록에 실패로 남는다 (삼키면 성공으로 보인다)
  if (!r.success) throw new Error(r.message);
}

function plcInstallNoonSync() {
  plcRemoveNoonSync();
  ScriptApp.newTrigger(PLC_NOON_SYNC_FN)
    .timeBased()
    .atHour(12)
    .everyDays(1)
    .inTimezone("Asia/Seoul")
    .create();
  var msg = "정오 동기화 트리거를 만들었습니다 — 매일 12~13시 사이에 시트 → DB 동기화를 요청합니다.";
  Logger.log(msg);
  return msg;
}

// 정오 트리거가 하나 있게 한다 — 없으면 만들고, 여럿이면 하나로 (v38).
// doGet 끝에서 부른다. doGet 은 동기화가 돌 때마다(⟳ · GitHub 백업 예약) 불리므로
// 사람이 plcInstallNoonSync 를 잊어도 동기화 한 번이면 깔린다.
// 웹앱은 배포한 사람 권한으로 돈다 (appsscript.json executeAs: USER_DEPLOYING) —
// 트리거도 그 사람 것으로 생긴다. 실패해도 doGet 응답은 그대로 나간다.
function plcEnsureNoonSync_() {
  try {
    var n = ScriptApp.getProjectTriggers().filter(function (t) {
      return t.getHandlerFunction() === PLC_NOON_SYNC_FN;
    }).length;
    if (n === 1) return "ok";
    plcInstallNoonSync();
    return "installed";
  } catch (e) {
    return "error: " + (e && e.message ? e.message : e);
  }
}

function plcRemoveNoonSync() {
  var n = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === PLC_NOON_SYNC_FN) { ScriptApp.deleteTrigger(t); n++; }
  });
  if (n) Logger.log("옛 정오 동기화 트리거 " + n + "개를 지웠습니다.");
  return n;
}

// ═══════════════════════════════════════════════════════════════════════════
// 김밥 월 신청 (v43) — 앱에서 받아 '교육및김밥' 탭에 적는다
//
// 원본은 여전히 시트다. 사람이 손으로 치던 줄을 앱이 대신 칠 뿐이고, '김밥' 탭의 수식은
// 그대로다. 그래서 적는 말도 수식이 읽는 말이어야 한다 ('시작주차' 칸):
//
//   1월      그 달 전체
//   교리7    그 주부터 그 달 끝까지
//   교리7만  그 주만
//
// 수식은 '신청' 줄만 모아 합친다. '미신청' 줄을 새로 넣어도 앞의 신청이 안 지워진다.
// 그래서 뺄 때는 새 줄을 넣지 않고, 그 달을 켜고 있는 줄을 '미신청' 으로 바꾼다.
//
// 한 사람 한 줄이다 (v44). 그 사람의 '신청' 줄(없으면 첫 줄)에 '교리1, 2월, 3월' 처럼 이어 붙인다.
// 폼 응답으로 줄이 둘 이상이어도 수식이 합쳐 읽으므로 그대로 두고, 뺄 때만 다른 줄도 손댄다.
//
// 신청 기간은 DB(v_kimbap_window)가 정한다. 여기서 달력을 따로 계산하지 않는다.
// ═══════════════════════════════════════════════════════════════════════════
var TAB_KIMBAP_LOG = "교육및김밥";
var PLC_KB_ON = "신청";
var PLC_KB_OFF = "미신청";

// '교육및김밥' 의 ID 를 '김밥' 탭 수식과 **똑같은 규칙**으로 다듬는다:
//   REGEXREPLACE(TO_TEXT(ID), "[^a-zA-Z0-9가-힣]", "")  — 그리고 시트의 = 은 대소문자를 가리지 않는다.
// plcNormalizeId_ 를 쓰지 않는다. 그쪽은 전각 숫자 · 풀린 자모까지 맞춰 줘서, 시트에는 안 뜨는 줄을
// 앱이 '이미 있는 줄' 로 보고 거기에 적는다 — 저장했다는데 김밥 수에는 빠진다.
function plcKbKey_(v) {
  return String(v == null ? "" : v).replace(/[^a-zA-Z0-9\uAC00-\uD7A3]/g, "").toLowerCase();
}

// 같은 이름을 두 번 쓴 주차('나눔' 두 번)가 있어도 아래 계산이 시트 수식과 같은 답을 내야 한다.
// 수식:  N월 → 월이 같으면 / X만 → 이름이 같으면 / X → 이름이 X 인 **첫** 칸의 날짜부터 그 달 끝까지
function plcKbHits_(tokens, weeks) {
  var hit = {};
  tokens.forEach(function (raw) {
    var t = String(raw).trim();
    if (!t) return;
    var last = t.slice(-1);
    if (last === "월") {
      var mon = Number(t.slice(0, -1));
      weeks.forEach(function (w) { if (w.mon === mon) hit[w.iso] = true; });
    } else if (last === "만") {
      weeks.forEach(function (w) { if (w.label === t.slice(0, -1)) hit[w.iso] = true; });
    } else {
      var from = weeks.filter(function (w) { return w.label === t; })[0];
      if (from) weeks.forEach(function (w) { if (w.mon === from.mon && w.iso >= from.iso) hit[w.iso] = true; });
    }
  });
  return hit;
}

function plcKbSame_(hit, isos, weeks) {   // 휴강을 뺀 주차에서 hit 이 정확히 isos 인가
  var want = {};
  isos.forEach(function (d) { want[d] = true; });
  return weeks.every(function (w) { return w.off || !!hit[w.iso] === !!want[w.iso]; });
}

// 켤 주차들을 가장 짧은 말로. 이름이 겹쳐 어떤 말로도 정확히 못 적으면 null.
function plcKbTokens_(isos, weeks) {
  if (!isos.length) return [];
  var set = {};
  isos.forEach(function (d) { set[d] = true; });
  var on = weeks.filter(function (w) { return set[w.iso]; });
  var tries = [[on[0].mon + "월"], [on[0].label], on.map(function (w) { return w.label + "만"; })];
  for (var i = 0; i < tries.length; i++) {
    if (plcKbSame_(plcKbHits_(tries[i], weeks), isos, weeks)) return tries[i];
  }
  return null;
}

function plcKbSplit_(v) {
  return String(v == null ? "" : v).split(",").map(function (t) { return t.trim(); }).filter(String);
}

// 한 사람의 한 달을 어떻게 고칠지 정한다. 시트는 건드리지 않는다.
//   rows  그 사람 줄 [{ row, on, start }]   weeks  '김밥' 탭의 주차 [{ label, iso, mon, off }]
//   want  { iso: true|false } — 적지 않은 주차는 시트에 있는 그대로 둔다
// 돌려주는 값: { final: {iso: bool}, writes: [{ row|null, status, start, said }], error }
function plcKbPlan_(rows, want, weeks, mon) {
  var base = weeks.filter(function (w) { return w.mon === mon && !w.off; }).map(function (w) { return w.iso; });
  var was = rows.map(function (r) { return { row: r.row, on: r.on, start: String(r.start == null ? "" : r.start) }; });
  var hitsOf = function (list) {
    var t = [];
    list.forEach(function (r) { if (r.on) t = t.concat(plcKbSplit_(r.start)); });
    return plcKbHits_(t, weeks);
  };

  var before = hitsOf(was), final = {};
  base.forEach(function (d) { final[d] = want.hasOwnProperty(d) ? want[d] === true : !!before[d]; });
  var added = base.filter(function (d) { return final[d] && !before[d]; });
  var dropped = base.filter(function (d) { return !final[d] && before[d]; });
  if (!added.length && !dropped.length) return { final: final, writes: [] };

  var inMonth = function (tok) {
    var h = plcKbHits_([tok], weeks);
    return weeks.some(function (w) { return w.mon === mon && h[w.iso]; });
  };
  var firstDay = function (tok) {
    var h = plcKbHits_([tok], weeks);
    var w = weeks.filter(function (x) { return h[x.iso]; })[0];
    return w ? w.iso : "";
  };

  // 먼저 이 달 말을 다시 써서 짧게 적어 본다. 다른 달까지 걸친 말('나눔만')이 섞여 안 되면 덧붙이기만 한다.
  var twice = false;
  for (var pass = 0; pass < 2; pass++) {
    var live = was.map(function (r) { return { row: r.row, on: r.on, start: r.start }; });
    var mine = live.filter(function (r) { return r.on; })[0] || live[0];
    if (!mine) { mine = { row: null, on: false, start: "" }; live.push(mine); }

    // 1) 빼야 할 주차를 켜고 있는 줄에서 이 달 말을 덜어 낸다. 남는 말이 없으면 '미신청'
    live.forEach(function (r) {
      if (!r.on) return;
      var toks = plcKbSplit_(r.start), h = plcKbHits_(toks, weeks);
      var over = base.some(function (d) { return h[d] && !final[d]; });
      if (!over && !(pass === 0 && r === mine)) return;
      var keep = toks.filter(function (t) { return !inMonth(t); });
      if (keep.length === toks.length) return;
      r.start = keep.join(", ");
      r.on = keep.length > 0;
    });

    // 2) 모자라는 주차를 그 사람 줄에 달 순서로 끼운다.
    //    '미신청' 줄에 있던 말은 잇지 않고 바꾼다 — 그대로 켜면 신청하지 않은 달까지 켜진다
    var now = hitsOf(live);
    var need = base.filter(function (d) { return final[d] && !now[d]; });
    if (need.length) {
      var add = plcKbTokens_(need, weeks);
      if (!add) { twice = true; continue; }
      var list = mine.on ? plcKbSplit_(mine.start) : [];
      var at = 0;
      while (at < list.length && firstDay(list[at]) <= need[0]) at++;
      mine.start = list.slice(0, at).concat(add, list.slice(at)).join(", ");
      mine.on = true;
    }

    // 3) 적기 전에 수식과 같은 계산으로 다시 본다. 다른 달이 하나라도 달라지면 쓰지 않는다.
    var after = hitsOf(live);
    var ok = weeks.every(function (w) {
      return w.off || !!after[w.iso] === (w.mon === mon ? final[w.iso] : !!before[w.iso]);
    });
    if (!ok) continue;

    var say = function (isos, verb) {
      if (!isos.length) return "";
      return (plcKbTokens_(isos, weeks) || [mon + "월 " + isos.length + "주"]).join(", ") + " " + verb;
    };
    var said = [say(added, "넣음"), say(dropped, "뺌")].filter(String).join(", ");
    var writes = [];
    live.forEach(function (r, i) {
      var old = was[i];
      if (old && old.on === r.on && old.start === r.start) return;
      // 신청 ↔ 미신청이 바뀌면 앞에 적혀 있던 말이 칸에서 사라진다. 메모에 남긴다
      var lost = old && old.on !== r.on && old.start.trim() ? " (앞: " + (old.on ? "" : PLC_KB_OFF + " ") + old.start.trim() + ")" : "";
      writes.push({ row: r.row, status: r.on ? PLC_KB_ON : PLC_KB_OFF, start: r.start, said: said + lost });
    });
    return { final: final, writes: writes };
  }
  return { error: twice
    ? "'김밥' 탭에 같은 주차 이름이 두 번 있어 이 주만 적을 수 없습니다. 탭의 이름을 다르게 고쳐 주세요"
    : "시트의 다른 줄과 겹쳐 앱에서 고칠 수 없습니다. '" + TAB_KIMBAP_LOG + "' 탭에서 고쳐 주세요" };
}

// 시작주차 칸 메모에 한 줄을 더한다. 끝없이 길어지지 않게 마지막 40줄만 남긴다
function plcKbMemo_(old, line) {
  return String(old || "").split("\n").filter(String).concat(line).slice(-40).join("\n");
}

// '김밥' 탭 머리글에서 주차를 읽는다. 날짜(MM/DD)는 DB 의 일정과 맞춰 연도를 붙인다.
function plcKbWeeks_(ss, dates, tz) {
  var sheet = ss.getSheetByName(TAB_KIMBAP);
  if (!sheet) throw new Error("'" + TAB_KIMBAP + "' 탭을 찾을 수 없습니다.");
  var top = sheet.getRange(1, 1, Math.min(PLC_HEADER_SCAN_ROWS, sheet.getLastRow()), sheet.getLastColumn()).getValues();
  var idRow = -1, idCol = -1;
  for (var i = 0; i < top.length && idRow === -1; i++) {
    for (var j = 0; j < top[i].length; j++) {
      if (String(top[i][j]).trim().toLowerCase() === "id") { idRow = i; idCol = j; break; }
    }
  }
  if (idRow === -1) throw new Error("'" + TAB_KIMBAP + "' 탭에서 ID 머리글을 찾지 못했습니다.");
  // ID 줄과 그 위아래 줄 가운데 날짜가 가장 많은 줄이 날짜 줄, 이름이 가장 많은 줄이 주차 이름 줄
  var isName = /^(교리|성경적대화|대화|교제|나눔|휴강)/;
  var best = { d: -1, dn: 0, n: -1, nn: 0 };
  [idRow - 1, idRow, idRow + 1].forEach(function (r) {
    if (r < 0 || r >= top.length) return;
    var dn = 0, nn = 0;
    for (var c = idCol + 1; c < top[r].length; c++) {
      if (plcHeaderKey_(top[r][c], tz)) dn++;
      else if (isName.test(String(top[r][c]).trim())) nn++;
    }
    if (dn > best.dn) { best.dn = dn; best.d = r; }
    if (nn > best.nn) { best.nn = nn; best.n = r; }
  });
  if (best.d === -1 || best.n === -1) throw new Error("'" + TAB_KIMBAP + "' 탭에서 주차 이름 · 날짜 줄을 찾지 못했습니다.");
  var weeks = [];
  for (var c = idCol + 1; c < top[best.d].length; c++) {
    var key = plcHeaderKey_(top[best.d][c], tz);
    var label = String(top[best.n][c]);
    if (!key || !label.trim() || !dates[key]) continue;
    weeks.push({ label: label, iso: dates[key], mon: Number(key.slice(0, 2)), off: /^휴강/.test(label.trim()) });
  }
  return weeks;
}

// { action:"kimbap", month:"2027-01", team:"새A", by:"tutor"|"admin", reason:"…",
//   token:"관리자 토큰 (by 가 admin 일 때)",
//   entries:[{ name, phone, weeks:{ "2027-01-17":true } } | { name, phone }] }
//
// weeks 에는 바꾼 주만 담는다. 적지 않은 주는 시트에 있는 그대로 둔다.
// team 이 있으면 '이 조가 냈다' 고 적는다. 아무것도 안 바뀐 사람도 같이 보낸다 —
// 시트의 지금 값을 돌려주므로 앱이 늦은 화면을 고쳐 그릴 수 있다.
function plcKimbapSave_(postData) {
  var month = String(postData.month || "");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("month 는 YYYY-MM 형식이어야 합니다.");
  var mon = Number(month.slice(5));
  var entries = Array.isArray(postData.entries) ? postData.entries : [];
  if (!entries.length) throw new Error("보낸 사람이 없습니다.");
  if (entries.length > 80) throw new Error("한 번에 80명까지 보낼 수 있습니다.");
  var admin = postData.by === "admin";

  // 튜터는 지금 받는 주만 바꿀 수 있다. null 이면 (관리자) 그 달 아무 주나 된다
  var open = null;
  if (admin) {
    if (!plcIsAdmin_(postData.token)) throw new Error("로그인이 끝났거나 관리자 계정이 아닙니다. 다시 로그인해 주세요.");
  } else {
    var win = plcSbGet_("v_kimbap_window?select=month,weeks&is_open=is.true")[0];
    if (!win || String(win.month).slice(0, 7) !== month) {
      throw new Error("지금은 " + mon + "월 김밥 신청 기간이 아닙니다. 관리자에게 말씀해 주세요.");
    }
    open = win.weeks;
  }
  // 칸 메모에 들어갈 말. 주소가 공개돼 있으므로 아무 글이나 시트에 적히게 두지 않는다.
  var reasons = { "중간 합류": 1, "대신 입력": 1, "기타": 1 };   // 온라인 → 현장은 출석 쪽 메뉴에서 다룬다
  var who = admin ? "관리자" + (reasons[postData.reason] ? " · " + postData.reason : "") : "튜터";

  var tz = Session.getScriptTimeZone();
  var now = new Date();
  var stamp = Utilities.formatDate(now, tz, "MM/dd");
  var refs = plcRefs_();
  var ss = SpreadsheetApp.openById(SHEET_ID);

  var weeks = plcKbWeeks_(ss, refs.dates, tz);
  var base = weeks.filter(function (w) { return w.iso.slice(0, 7) === month && !w.off; });
  if (!base.length) throw new Error("'" + TAB_KIMBAP + "' 탭에 " + mon + "월 수업이 없습니다. 탭의 날짜를 확인해 주세요.");

  // 새 줄에는 출석부의 ID 를 글자 그대로 적는다. 있는 줄은 plcKbKey_ 로 찾고 ID 칸은 고치지 않는다.
  var roster = ss.getSheetByName(TAB_ROSTER);
  if (!roster) throw new Error("'" + TAB_ROSTER + "' 시트를 찾을 수 없습니다.");
  var idCell = roster.getRange(1, 1, Math.min(PLC_HEADER_SCAN_ROWS, roster.getLastRow()), roster.getLastColumn())
    .createTextFinder("id").matchCase(false).matchEntireCell(true).findNext();
  if (!idCell) throw new Error("'id' 열을 찾을 수 없습니다.");
  var rawId = {};
  roster.getRange(idCell.getRow() + 1, idCell.getColumn(), Math.max(roster.getLastRow() - idCell.getRow(), 1), 1)
    .getValues().forEach(function (r) { var k = plcNormalizeId_(r[0]); if (k && !rawId[k]) rawId[k] = String(r[0]); });

  var log = ss.getSheetByName(TAB_KIMBAP_LOG);
  if (!log) throw new Error("'" + TAB_KIMBAP_LOG + "' 탭을 찾을 수 없습니다.");
  var head = log.getRange(1, 1, 1, log.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var col = {};
  ["타임스탬프", "ID", "김밥", "시작주차"].forEach(function (h) {
    col[h] = head.indexOf(h) + 1;
    if (!col[h]) throw new Error("'" + TAB_KIMBAP_LOG + "' 탭에 '" + h + "' 열이 없습니다.");
  });
  var teamCol = head.indexOf("조배정") + 1;
  var read = function () {
    return log.getRange(2, 1, Math.max(log.getLastRow() - 1, 1), head.length).getValues().map(function (r) {
      return ["ID", "김밥", "시작주차"].map(function (h) { var v = r[col[h] - 1]; return String(v == null ? "" : v); });
    });
  };

  var decide = function (lines) {
    // 이름 없이 '신청 · 교리1' 만 미리 채워 둔 줄이 아래에 수백 개 있다.
    // 마지막으로 이름이 적힌 줄 다음이 새 줄 자리다.
    var out = { people: [], failed: [], writes: [], lastUsed: 1 }, byId = {}, seenId = {};
    lines.forEach(function (l, i) {
      if (!l[0].trim()) return;
      out.lastUsed = i + 2;
      var k = plcKbKey_(l[0]);
      if (k) (byId[k] = byId[k] || []).push({ row: i + 2, on: l[1] === PLC_KB_ON, start: l[2] });
    });
    entries.forEach(function (en) {
      var key = plcNormalizeId_(String((en || {}).name || "") + String((en || {}).phone || ""));
      if (!key || seenId[key]) return;
      seenId[key] = true;
      var want = {};
      base.forEach(function (w) {
        if (open && open.indexOf(w.iso) === -1) return;
        if (en.weeks && typeof en.weeks[w.iso] === "boolean") want[w.iso] = en.weeks[w.iso];
      });
      // 시트에서 뺐는데 앱 화면에는 아직 있는 분. 바꿀 것이 없으면 지나가고, 있었으면 못 했다고 말한다 —
      // 뺀 것이 아니라 시트에서 이름 · 번호를 고친 분일 수 있다.
      if (!rawId[key]) {
        if (Object.keys(want).length || entries.length === 1) {
          out.failed.push({ id: key, gone: true, message: "시트 출석부에 없는 분이라 저장하지 않았습니다 (빠졌거나 이름이 바뀐 분)" });
        }
        return;
      }
      var plan = plcKbPlan_(byId[plcKbKey_(rawId[key])] || [], want, weeks, mon);
      if (plan.error) { out.failed.push({ id: key, message: plan.error }); return; }
      plan.writes.forEach(function (w) { w.id = rawId[key]; out.writes.push(w); });
      out.people.push({ id: key, weeks: plan.final, changed: plan.writes.length > 0 });
    });
    return out;
  };

  // 쓰기 직전에 다시 읽어 그대로인지 본다. 폼 응답은 이 잠금을 모르고 들어오고, 사람이 정렬할 수도
  // 있다 — 줄이 밀린 채로 쓰면 남의 신청을 고친다. 달라졌으면 한 번만 새로 정한다.
  var lines = read(), todo = decide(lines);
  for (var tries = 0; todo.writes.length; tries++) {
    SpreadsheetApp.flush();
    var again = read();
    if (JSON.stringify(again) === JSON.stringify(lines)) break;
    if (tries === 1) throw new Error("'" + TAB_KIMBAP_LOG + "' 탭이 지금 바뀌는 중입니다. 잠시 뒤 다시 저장해 주세요.");
    lines = again;
    todo = decide(lines);
  }
  var people = todo.people, failed = todo.failed, writes = todo.writes, lastUsed = todo.lastUsed;

  // ── 시트에 쓴다 (원본)
  var fresh = writes.filter(function (w) { return !w.row; });
  var needRows = lastUsed + fresh.length - log.getMaxRows();
  if (needRows > 0) log.insertRowsAfter(log.getMaxRows(), needRows);
  fresh.forEach(function (w, k) { w.row = lastUsed + 1 + k; w.isNew = true; });
  writes.forEach(function (w) {
    if (w.isNew) {
      log.getRange(w.row, col["타임스탬프"]).setValue(now);
      log.getRange(w.row, col["ID"]).setValue(w.id);
      // 조배정은 수식이다. 미리 깔아 둔 줄이 다 차서 새로 생긴 줄이면 윗줄 것을 복사한다
      if (teamCol && w.row > 2) {
        var tc = log.getRange(w.row, teamCol);
        if (!tc.getFormula()) log.getRange(w.row - 1, teamCol).copyTo(tc);
      }
    }
    log.getRange(w.row, col["김밥"]).setValue(w.status);
    var cell = log.getRange(w.row, col["시작주차"]);
    cell.setValue(w.start);
    cell.setNote(plcKbMemo_(cell.getNote(), stamp + " " + who + ": " + w.said));
  });

  // ── DB 사본. 실패해도 저장은 성공이다 — 정오 동기화가 맞춘다.
  var dbError = "";
  try {
    var payload = [];
    people.forEach(function (p) {
      var uuid = refs.byId[p.id];
      if (uuid) base.forEach(function (w) {
        payload.push({ member_id: uuid, session_date: w.iso, applied: !!p.weeks[w.iso] });
      });
    });
    plcSbRpc_("set_kimbap_batch", {
      p_month: month + "-01", p_entries: payload,
      // 출석부에서 빠진 분(gone)은 다시 내도 똑같다. 그분 때문에 조 전체가 '안 낸 조' 로 남지 않게 한다
      p_team: postData.team && people.length && failed.every(function (f) { return f.gone; }) ? String(postData.team) : null
    }, admin ? postData.token : null);
  } catch (dbErr) {
    dbError = dbErr.message;
  }

  var changed = people.filter(function (p) { return p.changed; }).length;
  return {
    success: people.length > 0, month: month, changed: changed, people: people, failed: failed, dbError: dbError,
    message: people.length ? mon + "월 김밥 " + changed + "명 고침" : (failed[0] || {}).message || "저장할 사람이 없습니다."
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 온라인 → 현장 참석 (v42)
//
// 온라인 조 성도가 현장에 오실 때 어느 조로 가는지 · 언제 왔는지. 원본은 '온라인현장' 탭이다.
//   ID · 온라인조 · 현장조 · 09/06 · 09/13 …   사람마다 한 줄, 날짜 칸에 간 조
//   '새A 예정' 사전 연락으로 배정 · '새A 참석' 오셨다 · '새A 예정 · 참석' 연락하고 오셨다
//   사람이 '새A' 만 적으면 참석으로 읽는다.
// 현장조 칸이 기억이다 — 한 번 정하면 다음에도 그 조가 뜬다. 온라인조(출석부의 Team)는 바꾸지 않는다.
//
// 참석이면 출석부(DB) 의 그 칸도 O 가 된다. **체크하지 않은 것을 결석으로 적는 길은 없다.**
// ═══════════════════════════════════════════════════════════════════════════
var TAB_ONSITE = "온라인현장";
var PLC_ONSITE_WAS = "앞 출석: ";       // 참석으로 바꾸기 전 출석부 값. 무를 때 이것으로 되돌린다
var PLC_ONSITE_HOST_WAS = "앞 현장조: "; // 튜터가 처음 고른 조를 무를 때 되돌릴 기억

function plcSquash_(v) { return String(v == null ? "" : v).replace(/\s/g, ""); }

function plcOnsiteParse_(raw) {
  var t = String(raw == null ? "" : raw);
  var planned = t.indexOf("예정") !== -1, attended = t.indexOf("참석") !== -1;
  var host = plcSquash_(t.replace(/예정|참석/g, "").replace(/[·,()]/g, ""));
  if (!host) return null;
  return { host: host, planned: planned, attended: attended || !planned };
}

function plcOnsiteText_(v) {
  if (!v || !(v.planned || v.attended)) return "";
  return v.host + " " + [v.planned ? "예정" : "", v.attended ? "참석" : ""].filter(Boolean).join(" · ");
}

function plcOnsiteNote_(note, tag) {
  var hit = String(note || "").split("\n").filter(function (l) { return l.indexOf(tag) === 0; })[0];
  return hit === undefined ? null : hit.slice(tag.length).trim();
}

// 탭을 읽는다. 머리글('id')을 못 찾으면 null
function plcOnsiteRead_(sheet, tz) {
  var values = sheet.getDataRange().getValues();
  for (var r = 0; r < Math.min(PLC_HEADER_SCAN_ROWS, values.length); r++) {
    var low = values[r].map(function (h) { return plcSquash_(h).toLowerCase(); });
    var idCol = low.indexOf("id");
    if (idCol === -1) continue;
    var days = {}, rows = {}, last = r;
    values[r].forEach(function (h, c) { var k = plcHeaderKey_(h, tz); if (k && days[k] === undefined) days[k] = c; });
    for (var i = r + 1; i < values.length; i++) {
      var id = plcNormalizeId_(values[i][idCol]);
      if (!id) continue;
      last = i;
      if (rows[id] === undefined) rows[id] = i;
    }
    return { values: values, headerRow: r, idCol: idCol, homeCol: low.indexOf("온라인조"),
             hostCol: low.indexOf("현장조"), days: days, rows: rows, lastRow: last, width: values[r].length };
  }
  return null;
}

function plcOnsiteMake_(ss, dayKeys) {
  var sheet = ss.insertSheet(TAB_ONSITE, ss.getNumSheets());
  var head = ["ID", "온라인조", "현장조"].concat(dayKeys);
  sheet.getRange(1, 1, 1, head.length).setNumberFormat("@").setValues([head]).setFontWeight("bold");
  sheet.getRange(1, 1).setNote("온라인 조 성도가 현장에 오신 기록입니다. 앱(관리자 → 출석 관리 → 온라인 → 현장 · 튜터 화면)이 적습니다.\n"
    + "날짜 칸: 새A 예정 = 사전 배정 · 새A 참석 = 오심. 손으로 고쳐도 됩니다 (정오 · ⟳ 에 앱으로 갑니다).\n"
    + "여기서 고친 것은 출석부(DB) 의 O · X 를 바꾸지 않습니다.");
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(3);
  return sheet;
}

// { session: 'YYYY-MM-DD', from: 'tutor'|'admin', entries: [{ name, phone, host?, planned?, attended? }] }
// 안 보낸 값은 그대로 둔다. 잘못된 값이 하나라도 있으면 아무것도 쓰지 않는다.
function plcOnsiteSave_(postData) {
  var iso = String(postData.session || "").trim();
  var im = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!im) throw new Error("session 은 YYYY-MM-DD 형식이어야 합니다: " + iso);
  var day = im[2] + "/" + im[3];
  var entries = postData.entries;
  if (!Array.isArray(entries) || !entries.length) throw new Error("변경할 항목이 없습니다.");
  if (entries.length > 100) throw new Error("한 번에 100명까지 저장할 수 있습니다.");
  var isFuture = iso > Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd");

  // ── 출석부(DB)
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var tz = Session.getScriptTimeZone();
  var roster = ss.getSheetByName(TAB_ROSTER);
  if (!roster) throw new Error("'" + TAB_ROSTER + "' 시트를 찾을 수 없습니다.");
  var data = roster.getDataRange().getValues(), hr = -1, low = [];
  for (var r = 0; r < Math.min(PLC_HEADER_SCAN_ROWS, data.length) && hr === -1; r++) {
    low = data[r].map(function (h) { return plcSquash_(h).toLowerCase(); });
    if (low.indexOf("id") !== -1) hr = r;
  }
  if (hr === -1) throw new Error("'id' 열을 찾을 수 없습니다.");
  var idCol = low.indexOf("id"), teamCol = low.indexOf("team"), locCol = low.indexOf("location");
  if (teamCol === -1 || locCol === -1) throw new Error("출석부에서 Team · Location 열을 찾지 못했습니다.");
  var order = {}, dayKeys = [];                     // 날짜 → 열. 기수가 해를 넘겨도 앞뒤는 열 순서로 안다
  data[hr].forEach(function (h, c) { var k = plcHeaderKey_(h, tz); if (k && order[k] === undefined) { order[k] = c; dayKeys.push(k); } });
  if (order[day] === undefined) throw new Error("시트에서 " + day + " 컬럼을 찾지 못했습니다.");
  var people = {}, hosts = {};                      // hosts: 현장 조만 { 새A: '새A' }
  for (var i = hr + 1; i < data.length; i++) {
    var pid = plcNormalizeId_(data[i][idCol]), team = String(data[i][teamCol] || "").trim();
    var online = /온라인/.test(String(data[i][locCol]));
    if (pid) people[pid] = { row: i, team: team, online: online };
    if (pid && team && !online && team !== "미배정") hosts[plcSquash_(team)] = team;
  }

  // ── 온라인현장
  var tab = ss.getSheetByName(TAB_ONSITE);
  var on = tab ? plcOnsiteRead_(tab, tz) : null;
  if (tab && (!on || on.hostCol === -1)) throw new Error("'" + TAB_ONSITE + "' 탭 첫 줄에 ID · 온라인조 · 현장조 머리글이 있어야 합니다.");
  var cellOf = function (id, k) { return on && on.rows[id] !== undefined && on.days[k] !== undefined ? on.values[on.rows[id]][on.days[k]] : ""; };

  // 1) 무엇을 쓸지 전부 정한다. 여기까지는 아무것도 바꾸지 않는다
  var plans = [], notFound = [], seenIds = {};
  entries.forEach(function (en) {
    en = en || {};
    var id = plcNormalizeId_(String(en.name || "") + String(en.phone || ""));
    var who = people[id];
    if (!who || seenIds[id]) { if (!who) notFound.push(id); return; }
    seenIds[id] = 1;
    if (!who.online) throw new Error("온라인 조 성도가 아닙니다. 위치가 '온라인' 인 분만 적을 수 있습니다.");
    var was = plcOnsiteParse_(cellOf(id, day));
    var memory = on && on.rows[id] !== undefined ? String(on.values[on.rows[id]][on.hostCol] || "").trim() : "";
    var host = was ? was.host : memory;
    if (en.host !== undefined && en.host !== null) {
      host = String(en.host).trim();
      if (host && !hosts[plcSquash_(host)]) throw new Error("현장 조가 아닙니다: " + host.slice(0, 20));
    }
    host = hosts[plcSquash_(host)] || host;
    var now = {
      host: host,
      planned: en.planned === undefined ? !!(was && was.planned) : en.planned === true,
      attended: en.attended === undefined ? !!(was && was.attended) : en.attended === true
    };
    var going = now.planned || now.attended;
    if (going && !host) throw new Error("현장조를 먼저 골라 주세요.");
    if (now.attended && !(was && was.attended) && isFuture) throw new Error("아직 하지 않은 수업에는 참석을 적을 수 없습니다.");
    // 더 뒤에 간 기록이 있으면 지난 주차를 고쳐도 기억은 그대로다
    var later = dayKeys.some(function (k) { return order[k] > order[day] && plcOnsiteParse_(cellOf(id, k)); });
    var picked = en.host !== undefined && en.host !== null;
    plans.push({ id: id, who: who, was: was, now: going ? now : null, memory: memory,
                 newMemory: (going && !later) || (picked && !going) ? host : memory });
  });

  // 2) 출석부 — 오셨으면 O, 무르면 앞 값으로. 탭보다 먼저 쓴다: 여기서 멈추면 다시 저장해도 된다
  var kept = [], attToDb = [];
  plans.forEach(function (p) {
    var cell = data[p.who.row][order[day]];
    var cur = cell instanceof Date ? "" : String(cell == null ? "" : cell).trim().toUpperCase();
    p.attendance = cur;
    var tabRow = on ? on.rows[p.id] : undefined, tabCol = on ? on.days[day] : undefined;
    p.note = tabRow !== undefined && tabCol !== undefined && p.was ? tab.getRange(tabRow + 1, tabCol + 1).getNote() : "";
    p.attWas = plcOnsiteNote_(p.note, PLC_ONSITE_WAS);
    p.hostWas = plcOnsiteNote_(p.note, PLC_ONSITE_HOST_WAS);
    var put = null, cameNow = p.now && p.now.attended, cameWas = p.was && p.was.attended;
    if (cameNow && !cameWas) {
      if (cur === "O") p.attWas = "O";
      else if (PLC_LOCKED_STATUS.hasOwnProperty(cur) && cur !== PLC_CARRY) kept.push({ id: p.id, current: cur });
      else { p.attWas = cur; put = "O"; }
    } else if (cameWas && !cameNow) {
      if (cur === "O" && p.attWas !== null && p.attWas !== "O") put = p.attWas;
      p.attWas = null;
    }
    if (put === null) return;
    if (plcNormalizeId_(roster.getRange(p.who.row + 1, idCol + 1).getValue()) !== p.id) {
      throw new Error("출석부의 줄이 지금 바뀌는 중입니다. 잠시 뒤 다시 저장해 주세요.");
    }
    var target = roster.getRange(p.who.row + 1, order[day] + 1);
    target.setValue(put);
    if (cur === PLC_CARRY || put === PLC_CARRY) target.setNote(plcCarryNote_(target.getNote(), put === "O"));
    p.attendance = put;
    attToDb.push({ id: p.id, status: put });
  });

  // 3) 온라인현장 탭
  if (!tab && plans.length) { tab = plcOnsiteMake_(ss, dayKeys); on = plcOnsiteRead_(tab, tz); }
  if (plans.length && on.days[day] === undefined) {
    on.days[day] = on.width++;
    tab.getRange(on.headerRow + 1, on.days[day] + 1).setNumberFormat("@").setValue(day);
  }
  plans.forEach(function (p) {
    // 튜터가 잘못 고른 분을 무르면 기억도 앞으로 돌린다. 관리자가 정한 조는 배정을 취소해도 남는다
    if (!p.now && p.was && p.hostWas !== null && plcSquash_(p.newMemory) === p.was.host) p.newMemory = p.hostWas;
    var row = on.rows[p.id];
    if (row === undefined) {
      if (!p.now && !p.newMemory) return;
      row = on.rows[p.id] = ++on.lastRow;
      tab.getRange(row + 1, on.idCol + 1).setNumberFormat("@").setValue(p.id);
    }
    if (on.homeCol !== -1) tab.getRange(row + 1, on.homeCol + 1).setValue(p.who.team);
    if (p.newMemory !== p.memory) tab.getRange(row + 1, on.hostCol + 1).setValue(p.newMemory);
    if (!p.was && !p.now) return;
    var lines = [];
    if (p.now && p.now.attended && p.attWas !== null) lines.push(PLC_ONSITE_WAS + p.attWas);
    if (p.now && p.was && p.hostWas !== null) lines.push(PLC_ONSITE_HOST_WAS + p.hostWas);
    if (p.now && !p.was && postData.from === "tutor" && p.memory !== p.newMemory) lines.push(PLC_ONSITE_HOST_WAS + p.memory);
    tab.getRange(row + 1, on.days[day] + 1).setValue(plcOnsiteText_(p.now)).setNote(lines.join("\n"));
  });

  // 4) DB 사본. 실패해도 저장은 성공이다 — 출석은 10분 트리거, 이 탭은 정오 · ⟳ 동기화가 맞춘다
  var dbError = "";
  try {
    var refs = plcRefs_();
    var withUuid = function (list, make) {
      return list.map(function (x) { return refs.byId[x.id] ? make(x, refs.byId[x.id]) : null; }).filter(Boolean);
    };
    var att = withUuid(attToDb, function (x, u) { return { member_id: u, status: x.status }; });
    if (att.length) plcSbRpc_("set_attendance_batch", { p_session_date: iso, p_entries: att });
    var vis = withUuid(plans, function (x, u) {
      return { member_id: u, host: x.newMemory, visit_team: x.now ? x.now.host : "", planned: !!(x.now && x.now.planned), attended: !!(x.now && x.now.attended) };
    });
    if (vis.length) plcSbRpc_("set_onsite_batch", { p_session_date: iso, p_entries: vis });
  } catch (dbErr) {
    dbError = dbErr.message;
  }

  return {
    success: plans.length > 0,
    updated: plans.length,
    results: plans.map(function (p) { return { id: p.id, host: p.newMemory, visit: p.now, attendance: p.attendance }; }),
    notFound: notFound,
    kept: kept,
    session: day,
    dbError: dbError,
    message: plans.length ? day + " 온라인 → 현장 " + plans.length + "명 저장" : "시트에서 그 분을 찾지 못했습니다."
  };
}

// doGet 이 내보내는 모양. 탭이 없으면 null (동기화는 아무것도 지우지 않는다)
function plcOnsiteExport_(ss, tz) {
  var tab = ss.getSheetByName(TAB_ONSITE);
  if (!tab) return null;
  var on = plcOnsiteRead_(tab, tz);
  if (!on || on.hostCol === -1) throw new Error("'" + TAB_ONSITE + "' 탭에서 ID · 현장조 머리글을 찾지 못했습니다");
  return Object.keys(on.rows).map(function (id) {
    var row = on.values[on.rows[id]], days = {};
    Object.keys(on.days).forEach(function (k) { var v = plcOnsiteParse_(row[on.days[k]]); if (v) days[k] = v; });
    return { id: id, host: String(row[on.hostCol] || "").trim(), days: days };
  });
}

function doPost(e) {
  var output = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  var currentVersion = PLC_GAS_VERSION;
  var fail = function (msg) {
    return output.setContent(JSON.stringify({ success: false, version: currentVersion, message: msg }));
  };

  // 동기화 요청은 시트를 건드리지 않는다. 잠금을 잡기 전에 처리한다 —
  // 출석 저장이 진행 중이어도 막힐 이유가 없다.
  try {
    var probe = JSON.parse(e.postData.contents);
    if (probe && probe.action === "sync") {
      var r = plcRequestSync_(probe.ticket);
      return output.setContent(JSON.stringify({
        success: r.success, version: currentVersion, message: r.message
      }));
    }
    if (probe && probe.action === "syncStatus") {
      var st = plcSyncStatus_(probe.ticket);
      st.version = currentVersion;
      return output.setContent(JSON.stringify(st));
    }
  } catch (probeErr) {
    return fail(probe && probe.action ? probeErr.message : "요청을 읽지 못했습니다: " + probeErr.message);
  }

  // 시트를 읽고 정한 뒤에 쓴다. 두 튜터가 같은 시각에 저장하면 나중 사람이 먼저 사람의
  // 변경을 모른 채 쓰고, 오류도 나지 않아 사라진 줄도 모른다. 그래서 잠근다.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return fail("다른 저장이 진행 중입니다. 잠시 뒤 다시 시도해 주세요.");
  }

  try {
    var postData = JSON.parse(e.postData.contents);

    if (postData.action === "kimbap") {
      var kb = plcKimbapSave_(postData);
      kb.version = currentVersion;
      return output.setContent(JSON.stringify(kb));
    }

    if (postData.action === "onsite") {
      var on = plcOnsiteSave_(postData);
      on.version = currentVersion;
      return output.setContent(JSON.stringify(on));
    }

    var entries = Array.isArray(postData.batch)
      ? postData.batch
      : [{ name: postData.name, phone: postData.phone, status: postData.status }];
    if (!entries.length) return fail("변경할 항목이 없습니다.");

    // 값 검증. 배포 URL 은 공개돼 있으므로 아무 문자열이나 시트에 들어가면 안 된다.
    for (var v = 0; v < entries.length; v++) {
      var st = String((entries[v] || {}).status == null ? "" : entries[v].status).trim().toUpperCase();
      if (!PLC_ALLOWED_STATUS.hasOwnProperty(st)) {
        return fail("허용되지 않는 출석 값입니다: " + st);
      }
      entries[v].status = st;
    }

    var ss = SpreadsheetApp.openById(SHEET_ID);
    var sheet = ss.getSheetByName(TAB_ROSTER);
    if (!sheet) throw new Error("'" + TAB_ROSTER + "' 시트를 찾을 수 없습니다.");
    var tz = Session.getScriptTimeZone();

    // 헤더 행의 'id' 칸을 찾는다. 컬럼 순서가 바뀌어도 따라간다.
    // 폭을 26(A~Z)으로 고정하면 ID 열이 그 뒤로 밀렸을 때 못 찾는다 —
    // 출석부는 정보 16칸 + 주차 18칸이라 금방 Z 를 넘는다.
    var idCell = sheet.getRange(1, 1, Math.min(PLC_HEADER_SCAN_ROWS, Math.max(sheet.getLastRow(), 1)),
                                Math.max(sheet.getLastColumn(), 1))
      .createTextFinder("id").matchCase(false).matchEntireCell(true).findNext();
    if (!idCell) throw new Error("'id' 열을 찾을 수 없습니다.");

    var headerRow = idCell.getRow();
    var idCol = idCell.getColumn();
    var lastCol = Math.max(sheet.getLastColumn(), 1);
    var originalHeaders = sheet.getRange(headerRow, 1, 1, lastCol).getValues()[0];

    // 어느 주차에 쓸지. 앱이 session(YYYY-MM-DD) 을 보내면 그 주차,
    // 없으면 예전처럼 '가장 최근 지난 강의' 로 떨어진다.
    var wantIso = String(postData.session || "").trim();
    var attendanceCol = -1;
    if (wantIso) {
      var wm = wantIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (!wm) return fail("session 은 YYYY-MM-DD 형식이어야 합니다: " + wantIso);
      var wantKey = wm[2] + "/" + wm[3];
      for (var c = 0; c < originalHeaders.length; c++) {
        if (plcHeaderKey_(originalHeaders[c], tz) === wantKey) { attendanceCol = c; break; }
      }
      if (attendanceCol === -1) return fail("시트에서 " + wantKey + " 컬럼을 찾지 못했습니다.");
    } else {
      var today = new Date();
      attendanceCol = findRecentPastSessionCol_(
        originalHeaders, new Date(today.getFullYear(), today.getMonth(), today.getDate()));
      if (attendanceCol === -1) return fail("출석 대상 강의를 찾지 못했습니다.");
    }
    var sessionKey = plcHeaderKey_(originalHeaders[attendanceCol], tz);
    attendanceCol = attendanceCol + 1; // 1-based

    var lastRow = sheet.getLastRow();
    if (lastRow <= headerRow) return fail("데이터 행이 없습니다.");

    // ── 1) 시트에 쓴다 (원본)
    var first = headerRow + 1;
    var read = function () {
      var n = Math.max(sheet.getLastRow() - headerRow, 1);
      return { head: plcHeaderKey_(sheet.getRange(headerRow, attendanceCol).getValue(), tz),
               ids: sheet.getRange(first, idCol, n, 1).getValues().map(function (r) { return plcNormalizeId_(r[0]); }),
               values: sheet.getRange(first, attendanceCol, n, 1).getValues() };
    };

    var decide = function (now) {
      var out = {
        updated: 0, notFound: [],
        wrote: [],       // DB 로 넘길 목록
        kept: [],        // 시트의 ◎ · 과제 · - 라 두었다 [{ id, current, restored? }]
        carryNotes: [],  // ◎ ↔ O 로 바뀌어 메모를 고칠 칸 [{ row, on }]
        changed: [],     // 앱이 본 값과 시트가 달라 두었다 [{ id, current }]
        cells: [],       // 쓸 칸 [{ row, value }]
        found: []        // 이 저장에 든 사람의 줄 (0 부터)
      };
      var idToRow = {};
      now.ids.forEach(function (k, i) { if (k) idToRow[k] = first + i; });
      var colNotes = null;  // 그 주차 열의 메모 — O 를 거두는 저장이 있을 때만 읽는다
      var put = function (rowNum, was, value) { if (was !== value) out.cells.push({ row: rowNum, value: value }); };

      for (var j = 0; j < entries.length; j++) {
        var en = entries[j] || {};
        var targetId = plcNormalizeId_(String(en.name || "") + String(en.phone || ""));
        var rowNum = idToRow[targetId];
        if (!rowNum) { out.notFound.push(targetId); continue; }
        out.found.push(rowNum - first);

        var cell = now.values[rowNum - first][0];
        var current = cell instanceof Date ? Utilities.formatDate(cell, tz, "yyyy-MM-dd")
                                           : String(cell == null ? "" : cell).trim().toUpperCase();

        // ◎ 인 사람이 왔다 — O 로 바꾼다 (v41). 앱이 ◎ 를 보고 누른 것일 때만이다.
        // 화면에 다른 값이 떠 있었다면 이수자인 줄 모르고 누른 것이라, 아래에서 지키고 돌려준다.
        var came = current === PLC_CARRY && en.status === "O" && String(en.seen == null ? "" : en.seen).trim() === PLC_CARRY;

        // ◎ · 과제 · - 는 앱이 덮지 않는다. 앱 화면에서도 막지만, 앱은 최대
        // 10분 늦은 DB 를 보므로 방금 시트에 적힌 ◎ 를 모를 수 있다. 실제로 그렇게
        // 이수자가 결석으로 저장된 일이 있었다. 여기서 한 번 더 막는다.
        if (!came && PLC_LOCKED_STATUS.hasOwnProperty(current) && current !== en.status) {
          out.kept.push({ id: targetId, current: current });
          continue;
        }
        // seen — 저장할 때 앱 화면에 떠 있던 값 (v35, DGfinder v32).
        // 시트가 그 사이 바뀌었으면(손으로 넣은 O 등) 덮지 않는다. 앱은 DB 를 읽고
        // DB 는 시트보다 최대 10분 늦다 — 그 틈에 시트의 O 가 앱의 X 로 말없이 덮였다.
        // seen 을 안 보내는 옛 화면은 예전처럼 쓴다. 보내려는 값이 이미 시트에 있으면 쓴다.
        if (en.seen !== undefined && en.seen !== null) {
          var seen = String(en.seen).trim().toUpperCase();
          if (current !== seen && current !== en.status) {
            out.changed.push({ id: targetId, current: current });
            continue;
          }
        }

        // 앱이 ◎ 에서 바꾼 O 를 거둔다 (잘못 눌렀다 · 결석이었다) — 결석이 아니라 ◎ 로 되돌린다 (v41)
        if (current === "O" && en.status !== "O") {
          if (!colNotes) colNotes = sheet.getRange(first, attendanceCol, now.ids.length, 1).getNotes();
          if (String(colNotes[rowNum - first][0]).indexOf(PLC_CARRY_MARK) !== -1) {
            put(rowNum, cell, PLC_CARRY);
            out.carryNotes.push({ row: rowNum, on: false });
            out.kept.push({ id: targetId, current: PLC_CARRY, restored: true });
            continue;
          }
        }

        if (came) out.carryNotes.push({ row: rowNum, on: true });
        put(rowNum, cell, en.status);
        out.wrote.push({ id: targetId, status: en.status });
        out.updated++;
      }
      return out;
    };

    // 쓰기 직전에 다시 읽는다. 이 잠금은 앱끼리만 막는다 — 시트에서 사람이 줄을 넣거나 정렬하면
    // 밀린 줄에 써서 남의 출석을 고친다. 줄이 그대로이고 쓸 사람의 칸도 그대로일 때만 쓴다.
    // 다른 분의 칸은 아예 건드리지 않는다 (전에는 열을 통째로 다시 써서 그 사이 손으로 넣은 값이 지워질 수 있었다).
    var now = read(), plan = decide(now);
    for (var tries = 0; plan.cells.length; tries++) {
      SpreadsheetApp.flush();
      var again = read();
      var same = again.head === sessionKey && again.ids.join("\n") === now.ids.join("\n") && plan.found.every(function (i) {
        return String(again.values[i][0]) === String(now.values[i][0]);
      });
      if (same) break;
      if (tries === 2 || again.head !== sessionKey) return fail("출석부가 지금 바뀌는 중입니다. 잠시 뒤 다시 저장해 주세요.");
      now = again;
      plan = decide(now);
    }
    var updated = plan.updated, notFound = plan.notFound, wrote = plan.wrote, kept = plan.kept, changed = plan.changed;
    plan.cells.forEach(function (x) { sheet.getRange(x.row, attendanceCol).setValue(x.value); });
    plan.carryNotes.forEach(function (x) {
      var noteCell = sheet.getRange(x.row, attendanceCol);
      noteCell.setNote(plcCarryNote_(noteCell.getNote(), x.on));
    });

    // ── 2) DB 에 밀어넣는다 (사본). 실패해도 저장 자체는 성공이다.
    // 두고 온 칸(kept · changed)의 시트 값도 같이 민다 — DB 가 늦어서 생긴 일이니
    // 10분 트리거를 기다리지 않고 지금 맞춘다. 그래야 앱이 다시 읽어도 같은 값이다.
    var toDb = wrote.slice();
    kept.concat(changed).forEach(function (x) {
      if (PLC_ALLOWED_STATUS.hasOwnProperty(x.current)) toDb.push({ id: x.id, status: x.current });
    });
    var dbSynced = 0;
    var dbError = "";
    if (toDb.length > 0) {
      try {
        var refs = plcRefs_();
        var iso = wantIso || refs.dates[sessionKey];
        if (!iso) throw new Error(sessionKey + " 에 해당하는 세션이 DB 에 없습니다.");
        var payload = [];
        for (var w = 0; w < toDb.length; w++) {
          var uuid = refs.byId[toDb[w].id];
          if (uuid) payload.push({ member_id: uuid, status: toDb[w].status });
        }
        if (payload.length) {
          var r = plcSbRpc_("set_attendance_batch", { p_session_date: iso, p_entries: payload });
          dbSynced = (r && r.updated) || payload.length;
        }
      } catch (dbErr) {
        dbError = dbErr.message;   // 트리거가 다음 차례에 맞춰 준다
      }
    }

    return output.setContent(JSON.stringify({
      // 두고 온 칸은 실패가 아니다 — 지킨 것이다. 앱이 시트 값으로 다시 그린다.
      success: updated > 0 || kept.length > 0 || changed.length > 0,
      version: currentVersion,
      updated: updated,
      total: entries.length,
      notFound: notFound,
      kept: kept,
      changed: changed,
      session: sessionKey,
      sessionDate: wantIso || sessionKey,
      dbSynced: dbSynced,
      dbError: dbError,
      message: updated > 0
        ? (sessionKey + " 출석 " + updated + "건 저장" + (dbError ? " (DB 반영은 잠시 뒤)" : ""))
        : (kept.length || changed.length)
          ? "시트의 값(◎ 등)을 그대로 두었습니다."
          : "시트 출석부에 없는 분이라 저장하지 못했습니다 (빠졌거나 이름이 바뀐 분)."
    }));
  } catch (err) {
    return fail(err.message);
  } finally {
    lock.releaseLock();
  }
}

// 이 응답을 아무나 받으면 안 된다.
//
// doGet 은 명단 전체를 돌려준다 — 이름·연락처·나이·조·위치까지.
// 웹앱 URL 은 인증이 없고, 그 URL 은 공개 저장소에 적혀 있다.
// 토큰을 모르면 아무것도 주지 않는다.
//
// 토큰은 코드에 적지 않는다 (이 파일도 공개 저장소에 있다).
// Apps Script 편집기 → 프로젝트 설정 → 스크립트 속성에
//   API_TOKEN = <아무 긴 문자열>
// 을 넣고, 같은 값을 GitHub Secrets 의 GAS_API_TOKEN 에 넣는다.
//
// 속성을 설정하지 않으면 검사를 건너뛴다 — 설정 전에 동기화가 죽지 않게.
// 설정한 뒤에는 반드시 맞아야 한다.
function plcCheckToken_(e) {
  var want = PropertiesService.getScriptProperties().getProperty("API_TOKEN");
  if (!want) return true;                       // 아직 설정 전
  var got = (e && e.parameter && e.parameter.token) || "";
  return got === want;
}

function doGet(e) {
  var output = ContentService.createTextOutput().setMimeType(ContentService.MimeType.JSON);
  var currentVersion = PLC_GAS_VERSION;

  try {
    // 토큰 검사도 try 안에 둔다 (v40). 스크립트 속성(PropertiesService)이 잠깐 안 될 때
    // try 밖에서 터지면 Google 이 HTML 오류 페이지를 돌려줘 무슨 일인지 알 수 없었다
    // (2026-12-18 12:54, 0.85초 만에 '실패'). 안에서 잡으면 메시지가 JSON 으로 나간다.
    if (!plcCheckToken_(e)) {
      return output.setContent(JSON.stringify({
        success: false, version: currentVersion,
        message: "토큰이 필요합니다. GAS 스크립트 속성 API_TOKEN 과 GitHub Secrets GAS_API_TOKEN 을 맞추세요."
      }));
    }

    // 단계별 시간 (v39). 시트는 처음 값을 읽을 때 재계산을 기다리므로, 수식이 무거우면
    // '시트 열기' 가 아니라 처음 읽는 '김밥' 단계가 길게 나올 수 있다.
    var timings = {};
    var tStart = Date.now(), tMark = tStart;
    var lap_ = function(k) { var n = Date.now(); timings[k] = n - tMark; tMark = n; };

    var ss = SpreadsheetApp.openById(SHEET_ID);
    lap_("open");
    var tz = Session.getScriptTimeZone();
    var today = new Date();
    var todayNorm = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // =========================================================
    // 김밥 탭 — 세션별 신청 현황 + 오늘의 요약
    // =========================================================
    var kimbapMap = {};    // 기존 호환: { id: "O"|"X" } (가장 가까운 예정 세션)
    var kimbapDetail = {}; // 신규: { id: { "교리1": {applied, date}, ... } }
    // 못 읽었으면 왜인지 — 'no-sheet' · 'no-header'. 동기화가 로그에 알린다.
    // 예전에는 빈 값만 줘서 김밥이 조용히 0건이 됐다.
    var kimbapReason = "";
    var kimbapSheet = ss.getSheetByName(TAB_KIMBAP);
    if (!kimbapSheet) kimbapReason = "no-sheet";
    if (kimbapSheet) {
      var kbData = kimbapSheet.getDataRange().getValues();

      // "ID" 라벨이 있는 행 = 세션명 행
      var kbHeaderRow = -1;
      for (var i = 0; i < Math.min(PLC_HEADER_SCAN_ROWS, kbData.length); i++) {
        var idPos = kbData[i]
          .map(function(h){ return String(h).trim().toLowerCase(); })
          .indexOf("id");
        if (idPos !== -1) { kbHeaderRow = i; break; }
      }

      if (kbHeaderRow === -1) kimbapReason = "no-header";
      if (kbHeaderRow !== -1) {
        var idCol = kbData[kbHeaderRow]
          .map(function(h){ return String(h).trim().toLowerCase(); })
          .indexOf("id");

        // "ID" 라벨이 있는 행이 세션명 행인지 날짜 행인지 판별 필요.
        // 3개 후보 행 (idRow-1, idRow, idRow+1) 중 세션명·날짜 패턴 스코어 최대인 행 선택.
        var isSessionValue = function(v) {
          var s = String(v || '').trim();
          return /^교리\s*\d+/.test(s) || /^대화\s*\d+/.test(s)
              || /^성경적대화\s*\d+/.test(s) || /^교제/.test(s)
              || /^교재/.test(s) || /^나눔/.test(s);
        };
        var isDateValue = function(v) {
          if (v instanceof Date) return true;
          var s = String(v || '').trim();
          return /^\d{1,2}[\/\.\-]\d{1,2}/.test(s);
        };

        var candidates = [kbHeaderRow - 1, kbHeaderRow, kbHeaderRow + 1];
        var bestSessionIdx = kbHeaderRow, bestSessionScore = -1;
        var bestDateIdx    = kbHeaderRow + 1, bestDateScore = -1;
        candidates.forEach(function(ri) {
          if (ri < 0 || ri >= kbData.length) return;
          var row = kbData[ri];
          var sScore = 0, dScore = 0;
          for (var c = idCol + 1; c < row.length; c++) {
            if (isSessionValue(row[c])) sScore++;
            if (isDateValue(row[c])) dScore++;
          }
          if (sScore > bestSessionScore) { bestSessionScore = sScore; bestSessionIdx = ri; }
          if (dScore > bestDateScore) { bestDateScore = dScore; bestDateIdx = ri; }
        });
        // 세션 행과 날짜 행이 겹치면 안 됨 — 겹치면 다른 후보 선택
        if (bestSessionIdx === bestDateIdx) {
          if (bestSessionIdx > 0) bestSessionIdx--; else bestSessionIdx++;
        }

        var sessionRow = kbData[bestSessionIdx];
        var dateRow    = kbData[bestDateIdx] || [];

        // 세션 컬럼 목록 (세션명이 있는 컬럼만)
        var sessionCols = [];
        var usedNames = {};
        for (var c = idCol + 1; c < sessionRow.length; c++) {
          var sRaw = sessionRow[c];
          var sName = "";
          if (sRaw instanceof Date) {
            // Date를 라벨로 쓰지 않음 — 정규화 실패 신호
            sName = Utilities.formatDate(sRaw, tz, "M/d");
          } else {
            sName = String(sRaw || "").trim();
          }
          if (!sName) continue;
          if (sName.toLowerCase() === "role") continue;

          var dv = dateRow[c];
          var dateStr = "";
          if (dv instanceof Date) {
            dateStr = Utilities.formatDate(dv, tz, "M/d");
          } else if (dv) {
            var s = String(dv).trim();
            // Date를 toString한 문자열이라면 파싱해서 M/d로
            var asDate = new Date(s);
            if (!isNaN(asDate.getTime()) && s.length > 15) {
              dateStr = Utilities.formatDate(asDate, tz, "M/d");
            } else {
              dateStr = s;
            }
          }
          // 같은 머리글이 또 나오면 날짜를 붙여 따로 담는다 ('나눔 (12/13)').
          // 사람마다 detail[이름] 에 담으므로, 그대로 두면 뒤 칸이 앞 칸을 덮는다.
          // 3기는 나눔이 11/08 · 12/13 두 번이라 11/08 신청(39명)이 12/13 칸(4명)으로
          // 바뀌어 들어갔다. 어느 주차인지는 동기화가 날짜로 다시 맞춘다.
          var key = sName;
          for (var n = 2; usedNames[key]; n++) {
            key = sName + " (" + (dateStr || n) + ")" + (n > 2 && dateStr ? n : "");
          }
          usedNames[key] = true;
          sessionCols.push({ col: c, name: key, date: dateStr });
        }

        // 오늘 이후 가장 가까운 세션 인덱스 (기존 호환)
        var targetIdx = -1;
        var minDiff = Infinity;
        for (var i = 0; i < sessionCols.length; i++) {
          var dstr = sessionCols[i].date;
          if (!dstr) continue;
          var m1 = dstr.match(/(\d{4})[.\/\-]\s*(\d{1,2})[.\/\-]\s*(\d{1,2})/);
          var m2 = dstr.match(/(\d{1,2})[\/\-\.](\d{1,2})/);
          var d = null;
          if (m1) {
            d = new Date(parseInt(m1[1],10), parseInt(m1[2],10)-1, parseInt(m1[3],10));
          } else if (m2) {
            d = new Date(todayNorm.getFullYear(), parseInt(m2[1],10)-1, parseInt(m2[2],10));
          }
          if (!d) continue;
          var diff = d.getTime() - todayNorm.getTime();
          if (diff >= 0 && diff < minDiff) {
            minDiff = diff;
            targetIdx = i;
          }
        }

        // 데이터 행은 세 행(session, date, id) 중 가장 큰 index 다음부터
        var dataStartRow = Math.max(kbHeaderRow, bestSessionIdx, bestDateIdx) + 1;
        for (var r = dataStartRow; r < kbData.length; r++) {
          var row = kbData[r];
          var id = plcNormalizeId_(row[idCol]);
          if (!id) continue;

          var detail = {};
          for (var i = 0; i < sessionCols.length; i++) {
            var sc = sessionCols[i];
            var v = row[sc.col];
            var applied = (v === 1 || String(v).trim() === "1") ? 1 : 0;
            detail[sc.name] = { applied: applied, date: sc.date };
          }
          kimbapDetail[id] = detail;

          if (targetIdx !== -1) {
            var tv = row[sessionCols[targetIdx].col];
            kimbapMap[id] = (tv === 1 || String(tv).trim() === "1") ? "O" : "X";
          } else {
            kimbapMap[id] = "X";
          }
        }
      }
    }

    lap_("kimbap");

    // =========================================================
    // 과제 탭 — 폼 응답 로그 (사람당 여러 행 가능)
    // =========================================================
    var homeworkMap = {}; // { id: [ {session, type, url, submittedAt}, ... ] }
    var hwSheet = ss.getSheetByName(TAB_HOMEWORK);
    if (hwSheet) {
      var hwData = hwSheet.getDataRange().getValues();
      if (hwData.length > 1) {
        var hwHeaders = hwData[0].map(function(h){ return String(h).trim(); });
        var hwLower = hwHeaders.map(function(h){ return h.toLowerCase(); });

        var idIdx = -1, sessionIdx = -1, typeIdx = -1, urlIdx = -1, tsIdx = -1, completionIdx = -1;
        var phoneIdx = -1;
        for (var k = 0; k < hwHeaders.length; k++) {
          var lh = hwLower[k];
          if (lh === "아이디" || lh === "id") idIdx = k;
          else if (lh.indexOf("연락처") !== -1 && phoneIdx === -1) phoneIdx = k;
          else if (lh.indexOf("몇 강") !== -1 || lh === "강") sessionIdx = k;
          else if (lh.indexOf("어떤 과제") !== -1 || lh === "과제유형") typeIdx = k;
          else if (lh.indexOf("제출") !== -1 && urlIdx === -1) urlIdx = k;
          else if (lh === "타임스탬프" || lh.indexOf("timestamp") !== -1) tsIdx = k;
          else if (lh.indexOf("수료") !== -1) completionIdx = k;
        }

        if (idIdx !== -1) {
          for (var i = 1; i < hwData.length; i++) {
            var row = hwData[i];
            var id = plcHomeworkId_(row[idIdx], phoneIdx !== -1 ? row[phoneIdx] : "");
            if (!id) continue;

            var sub = {
              session: sessionIdx !== -1 ? String(row[sessionIdx] || "").trim() : "",
              type:    typeIdx    !== -1 ? String(row[typeIdx]    || "").trim() : "",
              url:     urlIdx     !== -1 ? String(row[urlIdx]     || "").trim() : "",
              completion: completionIdx !== -1 ? String(row[completionIdx] || "").trim() : "",
              submittedAt: tsIdx !== -1
                ? (row[tsIdx] instanceof Date
                    ? Utilities.formatDate(row[tsIdx], tz, "yyyy-MM-dd HH:mm")
                    : String(row[tsIdx] || ""))
                : ""
            };
            if (!homeworkMap[id]) homeworkMap[id] = [];
            homeworkMap[id].push(sub);
          }
        }
      }
    }

    lap_("homework");

    // =========================================================
    // 새가족링크 탭 (기존 그대로)
    // =========================================================
    var telegramSheet = ss.getSheetByName(TAB_LINKS);
    var telegramMap = {};
    var locationMap = {};
    if (telegramSheet) {
      var telValues = telegramSheet.getDataRange().getValues();
      if (telValues.length > 0) {
        var telHeaderIdx = -1, tTeamIdx = -1, tLinkIdx = -1, tLocIdx = -1, tMapIdx = -1;
        for (var i = 0; i < Math.min(PLC_HEADER_SCAN_ROWS, telValues.length); i++) {
          var tempHeaders = telValues[i].map(function(h){ return String(h).trim().toLowerCase(); });
          tTeamIdx = tempHeaders.indexOf("team");
          tLinkIdx = tempHeaders.indexOf("link");
          tLocIdx  = tempHeaders.indexOf("location");
          tMapIdx  = tempHeaders.indexOf("map");
          if (tTeamIdx !== -1 || tLinkIdx !== -1 || tLocIdx !== -1 || tMapIdx !== -1) {
            telHeaderIdx = i; break;
          }
        }
        if (telHeaderIdx !== -1) {
          for (var r = telHeaderIdx + 1; r < telValues.length; r++) {
            if (tTeamIdx !== -1 && tLinkIdx !== -1) {
              var tName = String(telValues[r][tTeamIdx]).trim();
              if (tName) telegramMap[tName] = String(telValues[r][tLinkIdx]).trim();
            }
            if (tLocIdx !== -1 && tMapIdx !== -1) {
              var locName = String(telValues[r][tLocIdx]).trim();
              if (locName) locationMap[locName] = String(telValues[r][tMapIdx]).trim();
            }
          }
        }
      }
    }

    lap_("links");

    // =========================================================
    // 출석부(DB) 탭 (기존 그대로)
    // =========================================================
    var sheet = ss.getSheetByName(TAB_ROSTER);
    if (!sheet) throw new Error("'출석부(DB)' 시트를 찾을 수 없습니다.");
    var data = sheet.getDataRange().getValues();

    var headerRowIdx = -1;
    for (var i = 0; i < Math.min(PLC_HEADER_SCAN_ROWS, data.length); i++) {
      var tempStrs = data[i].map(function(h){ return String(h).trim().toLowerCase(); });
      if (tempStrs.indexOf("id") !== -1) { headerRowIdx = i; break; }
    }
    if (headerRowIdx === -1) throw new Error("'ID' 열을 찾을 수 없습니다.");

    var originalHeadersRaw = data[headerRowIdx];
    // 날짜 헤더는 항상 MM/DD 로 통일한다.
    // 시트에 '9/6' 로 적혀 있든 진짜 날짜값이든 같은 키가 나오게 해야
    // 동기화 쪽에서 세션을 놓치지 않는다.
    var pad2_ = function(n){ return ("0" + n).slice(-2); };
    var headers = originalHeadersRaw.map(function(h){
      var v = (h instanceof Date ? Utilities.formatDate(h, tz, "MM/dd") : String(h)).trim();
      // '9/6', '09/06', '9-6'
      var m = v.match(/^(\d{1,2})[\/\.\-](\d{1,2})$/);
      if (m) return pad2_(m[1]) + "/" + pad2_(m[2]);
      // '2026. 9. 6' 처럼 연도까지 적힌 텍스트
      var m3 = v.match(/^(\d{4})[.\/\-]\s*(\d{1,2})[.\/\-]\s*(\d{1,2})\.?$/);
      if (m3) return pad2_(m3[2]) + "/" + pad2_(m3[3]);
      return v.toLowerCase();
    });
    var idIdx = headers.indexOf("id");

    // ---------------------------------------------------------
    // 강의명 행 — 날짜 헤더 바로 위에 '교리1, 교리2, 교제, …' 를 적어 두면
    // 그 값을 그대로 쓴다.
    //
    // 예전에는 김밥 탭에서 세션명을 유추했는데, 김밥 탭이 비어 있는
    // 새 기수에서는 교제·나눔 주차를 알 수 없어 라벨이 밀린다.
    // 출석부에 직접 적는 쪽이 명확하고 기수마다 안전하다.
    // ---------------------------------------------------------
    var sessionLabels = {};
    var looksLikeSessionName = function(v) {
      var t = String(v || '').trim();
      return /^교리\s*\d+/.test(t) || /^성경적대화\s*\d+/.test(t) || /^대화\s*\d+/.test(t)
          || /^교제/.test(t) || /^교재/.test(t) || /^나눔/.test(t);
    };
    for (var nr = headerRowIdx - 1; nr >= 0; nr--) {
      var nameRow = data[nr];
      var hits = 0;
      for (var nc = 0; nc < headers.length; nc++) {
        if (/^\d{2}\/\d{2}$/.test(headers[nc]) && looksLikeSessionName(nameRow[nc])) hits++;
      }
      if (hits >= 2) {
        for (var nc2 = 0; nc2 < headers.length; nc2++) {
          if (/^\d{2}\/\d{2}$/.test(headers[nc2])) {
            var nm = String(nameRow[nc2] || '').trim();
            if (nm) sessionLabels[headers[nc2]] = nm;
          }
        }
        break;
      }
    }

    // '가장 최근 지난 강의' 컬럼 (출석부(DB) 헤더 기준)
    var todayIdx = findRecentPastSessionCol_(originalHeadersRaw, todayNorm);

    var jsonData = [];
    for (var i = headerRowIdx + 1; i < data.length; i++) {
      var rawId = plcNormalizeId_(data[i][idIdx]);
      if (!rawId) continue;

      var obj = {};
      if (rawId.length > 4) {
        obj["name"] = rawId.slice(0, -4);
        obj["phone"] = rawId.slice(-4);
      } else {
        obj["name"] = rawId; obj["phone"] = "";
      }
      obj["id"] = rawId;

      var attVal = (todayIdx !== -1) ? data[i][todayIdx] : "";
      obj["attendance"] = attVal instanceof Date ? Utilities.formatDate(attVal, tz, "yyyy-MM-dd") : String(attVal).trim();

      // 동기화가 쓰는 열(PLC_EXPORT_COLS)과 날짜 열만 내보낸다
      headers.forEach(function(h, idx){
        if (h && h !== "id" && (PLC_EXPORT_COLS.indexOf(h) !== -1 || /^\d{2}\/\d{2}$/.test(h))) {
          var cellVal = data[i][idx];
          obj[h] = cellVal instanceof Date ? Utilities.formatDate(cellVal, tz, "yyyy-MM-dd") : String(cellVal).trim();
        }
      });
      obj["telegramLink"] = telegramMap[obj["team"]] || "";
      obj["lunch"] = kimbapMap[obj["id"]] || "X";

      jsonData.push(obj);
    }
    lap_("roster");

    // 온라인현장 탭 (v42). 여기서 터져도 명단은 나가야 한다
    var onsite = null, onsiteReason = "";
    try { onsite = plcOnsiteExport_(ss, tz); } catch (onErr) { onsiteReason = onErr.message; }
    lap_("onsite");

    var noonTrigger = plcEnsureNoonSync_();   // 'ok' | 'installed' | 'error: …' (v38)
    lap_("trigger");
    timings.total = Date.now() - tStart;

    return output.setContent(JSON.stringify({
      success: true,
      version: currentVersion,
      data: jsonData,
      locationMap: locationMap,
      teamLinks: telegramMap,
      kimbap: kimbapDetail,     // 신규
      homework: homeworkMap,    // 신규
      sessionLabels: sessionLabels, // { "03/15": "교리1", ... } 출석부의 강의명 행
      kimbapReason: kimbapReason,   // 김밥을 못 읽었으면 왜인지 (v35)
      onsite: onsite,               // 온라인 → 현장 [{ id, host, days }] · 탭이 없으면 null (v42)
      onsiteReason: onsiteReason,
      noonTrigger: noonTrigger,     // (v38)
      timings: timings              // 단계별 ms — open·kimbap·homework·links·roster·trigger·total (v39)
    }));
  } catch (e) {
    // 어디까지 갔다가 멈췄는지 (v39). 처음 단계에서 터졌으면 비어 있다.
    return output.setContent(JSON.stringify({
      success: false, version: currentVersion, message: e.message, timings: timings || null
    }));
  }
}
