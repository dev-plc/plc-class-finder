// scripts/members-data.js
//
// 데이터 접근 계층. UI는 이 파일의 함수만 쓰고 백엔드를 알지 못한다.
// Phase C: 백엔드를 GAS → Supabase 로 교체했다. 외부 인터페이스는 그대로.
//
// 원본 분담 — 전부 시트가 원본이다. DB 는 조회를 빠르게 하려고 두는 사본이다.
//   출석    앱에서 찍으면 GAS 가 시트에 쓰고 DB 에 밀어넣는다.
//           시트에 직접 쳐도 되고, 10분마다 트리거가 DB 를 맞춘다.
//   그 외   일 1회 동기화로 DB 에 들어온다.
//
// 읽기만 Supabase 에서 바로 한다 (빠르다). 쓰기는 반드시 GAS 를 거친다 —
// 앱이 DB 를 직접 쓰면 시트와 두 곳에서 쓰는 꼴이 되어 반드시 어긋난다.

import { sbSelect, sbSelectAll, sbPostGas, getActiveCohortId, getCachedCohortId } from './supabase-config.js?v=156';

export const MODULE_VERSION = 'members-data v66';

// 보충 인정 한도. supabase/views.sql 의 makeup_limit() 과 같은 값이어야 한다.
export const MAKEUP_LIMIT = 3;

// 조를 이끄는 사람인가 — 수강생이 아니라 섬기는 쪽.
//
// 역할 어휘가 여기 한 곳에만 있어야 한다. 한때 script.js 는 네 갈래를 보고
// admin.js 는 '조장' 을 찾았는데, 시트에는 '조장' 이라고 적히는 일이 없어서
// 관리자 화면의 대표 교역자 칸이 늘 비어 있었다. 증상은 '아무것도 안 뜸'
// 하나뿐이라 어디가 틀렸는지 화면만 봐서는 알 수 없었다.
export function isTutorRole(role) {
  const s = String(role || '');
  return s.includes('튜터')       // 서브튜터도 여기 걸린다
      || s.includes('바나바')
      || s.includes('조장')       // 시트에 이렇게 적히면 그것도 받는다
      || s.includes('관리자');
}

// ============================================================================
// 캐시 설정
// ============================================================================
// localStorage 키 버전. 저장하는 데이터의 모양이 바뀌면 올린다.
// (올리지 않으면 옛 모양이 캐시에서 그대로 나와 화면이 안 바뀐다)
const CACHE_VERSION = 39;
const CK = {
  members:     `plc_members_v${CACHE_VERSION}`,
  locationMap: `plc_location_map_v${CACHE_VERSION}`,
  teamLinks:   `plc_team_links_v${CACHE_VERSION}`,
  homework:    `plc_homework_v${CACHE_VERSION}`,
  kimbap:      `plc_kimbap_v${CACHE_VERSION}`,
  sessions:    `plc_sessions_v${CACHE_VERSION}`,
  progress:    `plc_progress_v${CACHE_VERSION}`,
  needHomework:`plc_need_hw_v${CACHE_VERSION}`,
  makeup:      `plc_makeup_v${CACHE_VERSION}`,
  onsite:      `plc_onsite_v${CACHE_VERSION}`,
  cohort:      `plc_cohort_v${CACHE_VERSION}`,
};

// ============================================================================
// 메모리 상태
// ============================================================================
const state = {
  cohortId: null,    // 이 데이터가 어느 기수 것인지 (기수 전환 감지에 쓴다)
  members: [],       // UI 호환 형태 (MM/DD 키 포함)
  sessions: [],      // [{session_date, label, label_norm, is_class, session_no}]
  locationMap: {},
  teamLinks: {},
  homework: {},      // { id: [{session, type, url, submittedAt, cohort}, ...] }
  kimbap: {},        // { id: { '교리1': {applied, date}, ... } }
  progress: {},      // { uuid: {credited, required, remaining_needed, ...} }
  needHomework: {},  // { uuid: [{session_label, session_date}, ...] }
  // 결석인데 과제·소감문으로 인정된 주차. counted=false 는 3회 한도를 넘은 건.
  // 화면이 '이 결석은 메워졌다' 를 말하려면 이 값이 있어야 한다 — 격자의 글자만
  // 보고는 알 수 없다. 시트에 'X' 로 적혀 있어도 인정되는 경우가 있기 때문이다.
  makeup: {},        // { uuid: { '교리8': {counted, attStatus, date}, ... } }
  // 온라인 → 현장. hosts: { uuid: '새A' } 기억해 둔 현장조 · visits: { uuid: { 'YYYY-MM-DD': {team, planned, attended} } }
  onsite: { hosts: {}, visits: {} },
  // 김밥 신청 기간 · 조별 제출 · 안내 메모. 캐시에 두지 않는다 — 어제 열려 있던 것이 오늘도 열린 것처럼 보인다.
  // null 이면 아직 못 받았다
  signup: null,      // { months: [v_kimbap_window 줄], teams: [kimbap_submissions 줄], notices: [{id, body}] }
  loaded: false,
};
const subscribers = new Set();

function notify(event) {
  for (const cb of subscribers) {
    try { cb(event); } catch (e) { console.error('subscriber error', e); }
  }
}

// ============================================================================
// 캐시 I/O
// ============================================================================
function readCacheSync() {
  try {
    const m = localStorage.getItem(CK.members);
    if (!m) return false;
    const get = (k, fallback) => {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : fallback;
    };
    state.members     = JSON.parse(m);
    state.sessions    = get(CK.sessions, []);
    state.locationMap = get(CK.locationMap, {});
    state.teamLinks   = get(CK.teamLinks, {});
    state.homework    = get(CK.homework, {});
    state.kimbap      = get(CK.kimbap, {});
    state.progress     = get(CK.progress, {});
    state.needHomework = get(CK.needHomework, {});
    state.makeup       = get(CK.makeup, {});
    state.onsite       = get(CK.onsite, { hosts: {}, visits: {} });
    state.cohortId     = localStorage.getItem(CK.cohort) || getCachedCohortId();
    state.loaded = true;
    return true;
  } catch (e) {
    console.warn('캐시 읽기 실패, 무시:', e);
    return false;
  }
}

function writeCacheSync() {
  try {
    localStorage.setItem(CK.members,     JSON.stringify(state.members));
    localStorage.setItem(CK.sessions,    JSON.stringify(state.sessions));
    localStorage.setItem(CK.locationMap, JSON.stringify(state.locationMap));
    localStorage.setItem(CK.teamLinks,   JSON.stringify(state.teamLinks));
    localStorage.setItem(CK.homework,    JSON.stringify(state.homework));
    localStorage.setItem(CK.kimbap,      JSON.stringify(state.kimbap));
    localStorage.setItem(CK.progress,     JSON.stringify(state.progress));
    localStorage.setItem(CK.needHomework, JSON.stringify(state.needHomework));
    localStorage.setItem(CK.makeup,       JSON.stringify(state.makeup));
    localStorage.setItem(CK.onsite,       JSON.stringify(state.onsite));
    if (state.cohortId) localStorage.setItem(CK.cohort, state.cohortId);
  } catch (e) {
    console.warn('캐시 쓰기 실패, 무시:', e);
  }
}

// ============================================================================
// DB → UI 형태 변환
// ============================================================================

// 'YYYY-MM-DD' → 'MM/DD' (UI가 이 키로 출결을 읽는다)
function toMMDD(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[2]}/${m[3]}` : null;
}

// DB 레코드를 기존 GAS 응답과 같은 모양으로 조립한다.
// UI가 member['03/15'] · member['수료'] 같은 키를 직접 쓰고 있어
// 그 형태를 유지해 UI 변경을 피한다.
function buildMemberRow(m, sessions, attByMember) {
  const row = {
    id: `${m.name}${m.phone || ''}`,
    _uuid: m.id,                       // DB 조회·대조에 쓴다
    name: m.name,
    phone: m.phone || '',
    team: m.team || '',
    location: m.location || '',
    role: m.role || '',
    gen: m.gender || '',
    age: m.age ?? '',
    status: m.status || 'active',
    // 연락처·결혼·성별·메모·안내 수신 여부는 이제 받지 않는다 (MEMBER_COLS) — 늘 빈값이다.
    // 어느 화면도 안 쓰던 값이고, 공개 키로 누구나 읽히고 있었다. 칸은 모양 때문에 남긴다.
    '연락처': m.full_phone || '',
    '결혼': m.marital || '',
    '담당교역자': m.pastor || '',
    'no.': m.team_no ?? '',
    '.note': m.note || '',
    '수료': m.completion || '',
    '김밥1차': m.lunch1 || '',
    '김밥2차': m.lunch2 || '',
    telegram: m.telegram_ok === true ? 'true' : m.telegram_ok === false ? 'false' : '',
    '안내문자': m.sms_ok === true ? 'true' : m.sms_ok === false ? 'false' : '',
  };

  // 세션별 출결을 MM/DD 키로 펼친다
  const att = attByMember.get(m.id) || new Map();
  let absentCount = 0;
  for (const s of sessions) {
    const key = toMMDD(s.session_date);
    if (!key) continue;
    const v = att.get(s.session_date) ?? '';
    row[key] = v;
    // 결석은 X 와 과제 둘 다다 (supabase/views.sql 의 is_absent 와 같은 규칙).
    // '과제' 는 결석했지만 과제·소감문으로 메운 주차 — 안 나온 것은 같다.
    if (s.is_class && ['X', '과제'].includes(String(v).trim().toUpperCase())) absentCount++;
  }
  row['결석횟수'] = String(absentCount);

  return row;
}

// ============================================================================
// 서버 통신
// ============================================================================

// 판정 결과 두 뷰. 출석이 바뀌면 값이 달라지므로 저장 직후에도 다시 읽는다.
const PROGRESS_QUERY =
  `v_completion_status?select=member_id,credited,required,remaining_needed,` +
  `present_count,absent_count,makeup_used,makeup_available,makeup_overflow,` +
  `unrecorded_count,verdict&cohort_id=eq.`;
const NEED_HW_QUERY =
  `v_homework_required?select=member_id,session_label,session_date&cohort_id=eq.`;
// 인정된 보충의 주차별 내역. counted 는 3회 한도 안쪽인지를 DB 가 정해 준다 —
// 앱이 다시 세지 않는다 (세면 화면과 판정이 갈린다. 실제로 갈려 있었다).
const MAKEUP_QUERY =
  `v_makeup_detail?select=member_id,session_label,session_date,att_status,counted&cohort_id=eq.`;

function indexProgress(progress, needHomework, makeup = []) {
  const progressMap = {};
  for (const p of progress) progressMap[p.member_id] = p;

  const needHomeworkMap = {};
  for (const h of needHomework) {
    (needHomeworkMap[h.member_id] ||= []).push({
      sessionLabel: h.session_label,
      sessionDate: h.session_date,
    });
  }
  // 최근 강의부터 (과제 안내는 최근 것이 먼저 눈에 들어와야 한다)
  for (const list of Object.values(needHomeworkMap)) {
    list.sort((a, b) => String(b.sessionDate).localeCompare(String(a.sessionDate)));
  }
  const makeupMap = {};
  for (const d of makeup) {
    (makeupMap[d.member_id] ||= {})[d.session_label] = {
      counted:    d.counted === true,
      attStatus:  d.att_status || '',
      sessionDate: d.session_date || '',
    };
  }

  return { progress: progressMap, needHomework: needHomeworkMap, makeup: makeupMap };
}

// 화면이 쓰는 members 열. supabase/lock_member_columns.sql 의 grant 목록과 같아야 한다.
const MEMBER_COLS = 'id,cohort_id,name,phone,team,team_no,sheet_row,location,role,' +
                    'age,pastor,lunch1,lunch2,completion,status';

async function fetchFromServer(cohortId) {
  const enc = encodeURIComponent(cohortId);

  const [members, sessions, attendance, kimbap, homework, teamLinks, locationMaps,
         progress, needHomework, makeup, hosts, visits, signup, retakers] =
    await Promise.all([
      // 행 수가 늘어나는 것은 전부 나눠 받는다 (아래 order 는 페이징에 필수)
      //
      // sheet_row 가 앞에 오는 것이 조 순서를 정한다. 시트에 적힌 그대로 따라간다 —
      // 이름으로 짐작하면 새 조가 생길 때마다 어긋난다 ('V3' 가 한글보다 앞서 맨 앞에 왔다).
      // nullslast: 동기화가 아직 안 돌아 sheet_row 가 비어 있으면 뒤의 team,team_no 로
      // 떨어져 예전과 똑같이 동작한다. 배포와 데이터 갱신 사이에 깨지는 구간이 없다.
      //
      // 열은 적어서 받는다 — `select=*` 로 돌리지 말 것.
      // 연락처 전체·결혼·메모 같은 열은 어느 화면도 쓰지 않는데, 예전에는 `*` 로 받아
      // 공개 키(anon)로 누구나 읽을 수 있었다. 그 열들은 supabase/lock_member_columns.sql
      // 이 anon 에서 거둔다. 거둔 뒤 `*` 를 쓰면 요청이 **통째로** 거절돼 화면이 죽는다.
      // 새 열이 필요하면 여기와 그 SQL 의 grant 목록에 같이 넣는다.
      sbSelectAll(`members?select=${MEMBER_COLS}&cohort_id=eq.${enc}&status=eq.active` +
                  `&order=sheet_row.asc.nullslast,team.asc,team_no.asc,id.asc`),
      sbSelectAll(`sessions?select=*&cohort_id=eq.${enc}&order=session_date`),
      sbSelectAll(`attendance?select=member_id,session_date,status,members!inner(cohort_id)` +
                  `&members.cohort_id=eq.${enc}&order=member_id,session_date`),
      sbSelectAll(`kimbap_signups?select=member_id,session_label,session_date,applied` +
                  `&cohort_id=eq.${enc}&order=member_id,session_label`),
      // 기수로 거르지 않는다 — 2기에 낸 과제가 3기 조회에서 보여야 한다.
      // 사람마다 기수별로 다른 uuid 를 받으므로 짝은 이름+전화로 맺는다.
      //
      // 정렬은 반드시 고유해야 한다. sbSelectAll 이 limit/offset 으로 넘기므로
      // (session_label, type) 처럼 수백 행이 같은 값이면 페이지 경계에서 행이
      // 조용히 빠지거나 겹친다. 지금은 한 페이지(1000)에 들어와 안 보일 뿐이다.
      sbSelectAll(`homework_submissions?select=cohort_id,session_label,session_raw,type,url,submitted_at,members!inner(name,phone)` +
                  `&order=member_id,session_label,type`),
      sbSelect(`team_links?select=team,chat_url&cohort_id=eq.${enc}`),
      sbSelect(`location_maps?select=location,image_url,detail_url`),
      // 판정 결과는 DB 뷰에서 그대로 읽는다 (규칙이 views.sql 한 곳에만 있도록)
      sbSelectAll(PROGRESS_QUERY + enc + '&order=member_id'),
      sbSelectAll(NEED_HW_QUERY + enc + '&order=member_id,session_date'),
      sbSelectAll(MAKEUP_QUERY + enc + '&order=member_id,session_date'),
      // 온라인 → 현장은 곁가지다. 못 받아도 명단 · 출석은 떠야 한다 (null 이면 앞의 값을 그대로 둔다)
      sbSelectAll(`onsite_hosts?select=member_id,host_team&cohort_id=eq.${enc}&order=member_id`).catch(() => null),
      sbSelectAll(`onsite_visits?select=member_id,session_date,host_team,planned,attended&cohort_id=eq.${enc}` +
                  `&order=member_id,session_date`).catch(() => null),
      fetchSignup(cohortId).catch(() => null),
      // 앞 기수에 수료한 적이 있는 분과 그 기수. 못 받으면 아무도 없는 것으로 본다 — 표시만 달라지고 판정은 DB 가 한다
      sbSelectAll(`v_retakers?select=member_id,done_cohort&cohort_id=eq.${enc}&order=member_id`).catch(() => []),
    ]);

  // 출결을 member_id → (session_date → status) 로 정리
  const attByMember = new Map();
  for (const a of attendance) {
    if (!attByMember.has(a.member_id)) attByMember.set(a.member_id, new Map());
    attByMember.get(a.member_id).set(a.session_date, a.status ?? '');
  }

  const rows = members.map(m => buildMemberRow(m, sessions, attByMember));

  // uuid → 표시용 id 매핑 (김밥·과제를 붙일 때 사용)
  const uuidToId = new Map(members.map(m => [m.id, `${m.name}${m.phone || ''}`]));

  const kimbapMap = {};
  for (const k of kimbap) {
    const id = uuidToId.get(k.member_id);
    if (!id) continue;
    (kimbapMap[id] ||= {})[k.session_label] = {
      applied: k.applied ? 1 : 0,
      date: toMMDD(k.session_date) || '',
    };
  }

  markLunch(rows, kimbapMap, sessions);

  const homeworkMap = indexHomework(homework, cohortId,
    new Map(retakers.map(r => [uuidToId.get(r.member_id), r.done_cohort])));

  const { progress: progressMap, needHomework: needHomeworkMap, makeup: makeupMap } =
    indexProgress(progress, needHomework, makeup);

  const teamLinkMap = {};
  for (const t of teamLinks) if (t.team) teamLinkMap[t.team] = t.chat_url || '';

  const locationMap = {};
  for (const l of locationMaps) {
    if (!l.location) continue;
    locationMap[l.location] = l.image_url || '';
    if (l.detail_url) locationMap[`${l.location}링크`] = l.detail_url;
  }

  return {
    members: rows,
    sessions,
    locationMap,
    teamLinks: teamLinkMap,
    homework: homeworkMap,
    kimbap: kimbapMap,
    progress: progressMap,
    needHomework: needHomeworkMap,
    makeup: makeupMap,
    onsite: hosts && visits ? indexOnsite(hosts, visits) : null,
    signup,
  };
}

// 과제 제출을 사람(이름+뒤 4자리)별로 묶는다.
//
// 이어 듣는 분의 지난 기수 과제는 DB 에 두 벌이다 — 지난 기수 uuid 와 이번 기수 uuid 에 하나씩.
// 그대로 두면 목록에 같은 과제가 두 번 뜬다. (강의 · 유형 · 낸 기수)가 같으면 하나로 본다.
//
//   cohort   지난 기수에 낸 것이면 그 기수 이름, 이번 기수 것이면 ''
//
// 이미 수료한 분은 **수료한 기수까지 낸 것을 뺀다** — 끝난 과정의 과제라 이번에 인정되지 않는다.
// 수료한 뒤에 다시 듣기 시작해 다음 기수로 넘어온 분은 그 사이에 낸 것이 남는다.
// (판정과 같은 규칙 — supabase/views.sql 의 v_creditable_homework)
function indexHomework(rows, cohortId, doneCohort) {
  const cohortNo = (c) => parseInt(c, 10) || 0;
  const byPerson = new Map();
  for (const h of rows) {
    if (!h.members) continue;
    const id = `${h.members.name}${h.members.phone || ''}`;
    const cohort = h.cohort_id && h.cohort_id !== cohortId ? h.cohort_id : '';
    if (cohort && doneCohort.has(id) && cohortNo(cohort) <= cohortNo(doneCohort.get(id))) continue;
    const list = byPerson.get(id) || byPerson.set(id, new Map()).get(id);
    const key = `${h.session_label}|${h.type}|${cohort}`;
    const prev = list.get(key);
    if (prev && prev.submittedAt >= (h.submitted_at || '')) continue;
    list.set(key, {
      // session       화면에 보여 줄 시트 원문 ('13강 성경적비폭력대화1')
      // sessionLabel  맞추는 데 쓸 값. 동기화가 정한 정규 라벨 ('성경적대화1')
      //
      // 원문만 담았더니 앱이 커리큘럼 규칙(13~16강 = 성경적대화1~4)을 다시
      // 풀어야 했고, 그 규칙이 동기화에만 있어서 13~16강 과제가 화면에서
      // 통째로 안 뜨는 버그가 났다. 라벨은 이미 받아 오고 있었다.
      session: h.session_raw || h.session_label,
      sessionLabel: h.session_label || '',
      type: h.type || '',
      url: h.url || '',
      submittedAt: h.submitted_at || '',
      cohort,
    });
  }
  return Object.fromEntries([...byPerson].map(([id, list]) => [id, [...list.values()]]));
}

// 김밥 신청 기간 · 조별 제출 · 안내 메모 (supabase/kimbap_signup.sql).
// 기간은 DB 가 정해 준 것을 그대로 쓴다. 여기서 달력을 다시 계산하면 화면은 열렸는데 저장은 거절되는 날이 생긴다.
async function fetchSignup(cohortId) {
  const [months, teams, notices] = await Promise.all([
    sbSelect('v_kimbap_window?select=*&order=month'),
    sbSelectAll(`kimbap_submissions?select=month,team,weeks,applied_count,by_admin,submitted_at` +
                `&cohort_id=eq.${encodeURIComponent(cohortId)}&order=month,team`),
    sbSelect('v_kimbap_notices?select=id,body&order=created_at,id'),
  ]);
  return { months: months.filter(m => m.cohort_id === cohortId), teams, notices };
}

/** 그 주차에 김밥을 신청했나 */
function lunchOn(detail, session) {
  return !!session && detail?.[session.label_norm]?.applied === 1;
}

const isoToday = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

// 김밥 대상자 여부 (row.lunch) — **다가오는 수업**(오늘 포함) 것이다. 남은 수업이 없으면 마지막 수업.
//
// 한때 '한 번이라도 신청했으면 O' 였다. 9월만 드신 분이 12월까지 O 로 떠서
// 조별 '김밥 N개' 가 준비할 수량과 맞지 않았다. 어느 수업 것인지는 row.lunchDate 가 말한다.
//
// 신청 내역(kimbap_signups)이 원본이다. 아직 내역이 없는 기수라면
// 시트 명단의 1·2차 칸으로 대신한다 — 상세 요약(script.js)이 쓰는
// 순서와 같아야 위아래가 어긋나지 않는다.
//
// GAS → Supabase 로 옮길 때 이 필드가 통째로 빠져서,
// 모달 상단 김밥 칸·조원 목록 🍙·통계 인원이 모두 조용히 죽어 있었다.
function markLunch(rows, kimbapMap, sessions) {
  const real = sessions.filter(s => !isBreak(s)), today = isoToday();
  const at = real.find(s => s.session_date >= today) || real[real.length - 1];
  for (const row of rows) {
    const detail = kimbapMap[row.id];
    row.lunch = (detail ? lunchOn(detail, at)
      : ['김밥1차', '김밥2차'].some(k => String(row[k]).trim().toUpperCase() === 'O')) ? 'O' : 'X';
    row.lunchDate = detail && at ? toMMDD(at.session_date) : '';
  }
}

const isBreak = (s) => String(s.label_norm || '').startsWith('휴강');

function indexOnsite(hosts, visits) {
  const out = { hosts: {}, visits: {} };
  for (const h of hosts) out.hosts[h.member_id] = h.host_team;
  for (const v of visits) {
    (out.visits[v.member_id] ||= {})[v.session_date] =
      { team: v.host_team, planned: v.planned === true, attended: v.attended === true };
  }
  return out;
}

// ============================================================================
// 공개 API
// ============================================================================

export function loadCache() {
  return readCacheSync();
}

export async function refresh() {
  const cohortId = await getActiveCohortId();
  const previous = state.cohortId, saves = kimbapSaves;
  const fresh = await fetchFromServer(cohortId);
  if (!fresh.onsite) fresh.onsite = previous === cohortId ? state.onsite : { hosts: {}, visits: {} };
  if (!fresh.signup && previous === cohortId) fresh.signup = state.signup;
  // 받아 오는 사이에 김밥을 저장했으면 방금 저장한 것이 더 새것이다
  if (saves !== kimbapSaves && previous === cohortId) {
    fresh.kimbap = state.kimbap; fresh.signup = state.signup;
    markLunch(fresh.members, fresh.kimbap, fresh.sessions);
  }
  // fresh 가 모든 데이터 키를 덮으므로 이전 기수 값은 남지 않는다
  Object.assign(state, fresh, { cohortId, loaded: true });
  writeCacheSync();

  if (previous && previous !== cohortId) {
    console.log(`기수 전환 감지: ${previous} → ${cohortId}`);
    notify({ type: 'cohort-changed', from: previous, to: cohortId });
  }
  notify({ type: 'refresh' });
  return true;
}

export async function ensureLoaded({ forceRefresh = false, onBackgroundRefreshError } = {}) {
  const cacheHit = !forceRefresh && loadCache();
  if (cacheHit) {
    notify({ type: 'cache-hit' });
    refresh().catch(err => {
      console.warn('백그라운드 refresh 실패:', err);
      onBackgroundRefreshError?.(err);
    });
    return { cacheHit: true, backgroundRefreshing: true };
  }
  await refresh();
  return { cacheHit: false, backgroundRefreshing: false };
}

/**
 * 판정 뷰만 다시 읽는다. 출석을 저장하면 수료 진행률·과제 대상이 바뀌므로
 * 전량 refresh 없이 이 두 가지만 갱신한다.
 */
export async function refreshProgress() {
  const enc = encodeURIComponent(state.cohortId || await getActiveCohortId());
  const [progress, needHomework, makeup] = await Promise.all([
    sbSelectAll(PROGRESS_QUERY + enc + '&order=member_id'),
    sbSelectAll(NEED_HW_QUERY + enc + '&order=member_id,session_date'),
    sbSelectAll(MAKEUP_QUERY + enc + '&order=member_id,session_date'),
  ]);
  Object.assign(state, indexProgress(progress, needHomework, makeup));
  writeCacheSync();
  notify({ type: 'progress-refresh' });
}

export function getMembers() {
  return state.members;
}

/**
 * 지금 화면에 올라와 있는 데이터의 기수 ID.
 */
export function getCohortId() {
  return state.cohortId;
}

/**
 * 세션 목록. 관리자 출석 화면에서 주차를 고를 때 쓴다.
 */
export function getSessions() {
  return state.sessions;
}

/**
 * (name, phone) 로 단일 인원 조회 — 이름과 뒤 4자리가 **정확히** 같은 사람만.
 *
 * 한때 정확히 안 맞으면 hangul.js 의 초성·부분 매칭으로 한 번 더 찾았다. 그러면 뒤 4자리만
 * 알면 이름 자리에 'ㄱ' 한 글자만 넣어도 그 번호의 사람 기록이 열렸다 (출결·조·과제).
 * 넓게 찾는 것은 관리자 검색칸의 몫이고, 조회는 본인 확인이므로 좁아야 한다.
 * 공백과 자모 조합 방식(NFC/NFD — 맥·아이폰에서 붙여넣으면 자모가 풀려 올 수 있다)만 맞춰 준다.
 */
const lookupName = (s) => String(s || '').normalize('NFC').replace(/\s/g, '');

export function findMember(name, phone) {
  const cleanName = lookupName(name);
  const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
  if (!cleanName || !cleanPhone) return null;

  return state.members.find(m =>
    String(m.phone || '') === cleanPhone && lookupName(m.name) === cleanName
  ) || null;
}

export function getTeamMembers(teamName) {
  if (!teamName) return [];
  return state.members.filter(m => m.team === teamName);
}

/**
 * 조 이름 목록. 시트 편성 순서(team, team_no)를 그대로 따른다.
 */
export function getTeams() {
  const seen = new Set();
  const out = [];
  for (const m of state.members) {
    if (m.team && !seen.has(m.team)) { seen.add(m.team); out.push(m.team); }
  }
  return out;
}

/**
 * 'YYYY-MM-DD' → 'MM/DD'. 인원 행에서 출결을 읽을 때 쓰는 키.
 */
export function getSessionKey(sessionDate) {
  return toMMDD(sessionDate);
}

export function getLocationImage(location) {
  if (!location) return null;
  return state.locationMap[String(location).trim()] || null;
}

export function getTeamLink(teamName) {
  if (!teamName) return null;
  return state.teamLinks[teamName] || null;
}

// 전체 안내방 (조별방과는 별개다).
//
// 현장은 '새가족교육안내방', 온라인은 '온라인 새가족교육' 이 전체방이다.
// 온라인 조에게 현장 방을 알려 주면 엉뚱한 방으로 들어가고 자기 안내는 못 받는다.
//
// 이름은 띄어쓰기를 지우고 맞춘다. 시트에는 '온라인 새가족교육' 처럼
// 공백이 들어가 있는데, 사람이 적는 칸이라 언제든 '온라인새가족교육' 이
// 되거나 '안내방' 이 붙을 수 있다. 정확히 한 글자만 인정하면 그때 조용히 끊긴다.
//
// 전체방과 조별방은 서로를 막지 않는다 — 조별방이 아직 없는 조(새O1~O4)라도
// 전체방은 떠야 한다. 그래서 두 줄을 따로 그린다.
const ROOM_GENERAL_KEYS = ['새가족교육안내방'];
const ROOM_ONLINE_KEYS  = ['온라인새가족교육', '온라인새가족교육안내방'];

const squashName = (s) => String(s ?? '').replace(/\s+/g, '');

// 링크가 비어 있는 줄은 없는 것으로 본다.
// 새O1~O4 처럼 방이 아직 없는 조는 시트에 줄만 있고 링크 칸이 비어 있다.
function findRoomUrl(keys) {
  const want = new Set(keys);
  for (const [team, url] of Object.entries(state.teamLinks)) {
    if (url && want.has(squashName(team))) return url;
  }
  return null;
}

/** 위치 문자열이 온라인인가. '온라인', '온라인2' 등 모두 걸린다. */
export function isOnlineLocation(location) {
  return /온라인/.test(String(location ?? ''));
}

/**
 * 안내할 전체 안내방.
 *
 * 온라인 전체방이 아직 없으면 현장 방으로 물러서되, name 도 같이 되돌린다 —
 * '온라인' 이라고 적어 놓고 현장 방을 열어 주면 안 뜨는 것보다 나쁘다.
 *
 * @returns {{url: string|null, name: string, online: boolean}}
 */
export function getAnnouncementRoom(location) {
  if (isOnlineLocation(location)) {
    const url = findRoomUrl(ROOM_ONLINE_KEYS);
    if (url) return { url, name: '온라인새가족교육안내방', online: true };
  }
  return { url: findRoomUrl(ROOM_GENERAL_KEYS), name: '새가족교육안내방', online: false };
}

/** 전체 안내방으로 쓰이는 줄인가 (조별방 목록에서 걸러낼 때 쓴다) */
export function isAnnouncementRoomName(name) {
  const k = squashName(name);
  return ROOM_GENERAL_KEYS.includes(k) || ROOM_ONLINE_KEYS.includes(k);
}

/**
 * 본인의 수료 진행 상황.
 * 판정 규칙은 DB 뷰(v_completion_status)에 있고 여기서는 읽기만 한다.
 *
 * @param {object} member  findMember 등이 돌려준 인원 객체
 * @returns {{credited, required, remainingNeeded, presentCount, absentCount,
 *            makeupUsed, makeupAvailable, makeupOverflow, unrecordedCount,
 *            verdict, makeupLeft}|null}
 */
export function getProgress(member) {
  const uuid = member?._uuid;
  if (!uuid) return null;
  const p = state.progress[uuid];
  if (!p) return null;
  return {
    credited:        p.credited ?? 0,
    required:        p.required ?? 16,
    remainingNeeded: p.remaining_needed ?? 0,
    presentCount:    p.present_count ?? 0,
    absentCount:     p.absent_count ?? 0,
    makeupUsed:      p.makeup_used ?? 0,
    makeupAvailable: p.makeup_available ?? 0,
    makeupOverflow:  p.makeup_overflow ?? 0,
    unrecordedCount: p.unrecorded_count ?? 0,
    verdict:         p.verdict ?? '',
    // 남은 보충 기회 (한도 3회 기준)
    makeupLeft: Math.max(0, MAKEUP_LIMIT - (p.makeup_used ?? 0)),
  };
}

/**
 * 제출이 필요한 과제 목록 (결석한 주차 중 미제출).
 * @returns {Array<{sessionLabel: string, sessionDate: string}>} 최근 강의부터
 */
export function getRequiredHomework(member) {
  const uuid = member?._uuid;
  if (!uuid) return [];
  return state.needHomework[uuid] || [];
}

// ============================================================================
// 수료 전망 — 이대로 가면 채울 사람인가
//
// 판정 숫자(credited·absent·makeup)는 v_completion_status 가 준다. 여기서
// 다시 세지 않는다. 이 함수가 더하는 것은 '앞으로 남은 강의가 몇 회인가'
// 하나뿐이고, 그건 판정이 아니라 달력이다.
//
// 관리자 화면(수료 현황 탭)과 튜터 화면(조 요약)이 같은 답을 내야 하므로
// 계산은 여기 한 곳에만 둔다. 문구는 보는 사람이 달라 각 화면이 정한다.
// ============================================================================

// 아직 하지 않은 강의. 오늘 것은 수업이 끝나고 찍으므로 남은 쪽에 넣는다.
export function getRemainingClassSessions() {
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return state.sessions.filter(s => s.is_class !== false && s.session_date >= today).length;
}

// '수료 예정' 이라고 부를 수 있는 거리. 이 횟수 안에 채울 수 있어야 예정이다.
//
// 기수 초반에는 결석만 없으면 누구나 '남은 걸 다 나오면 채워진다'. 틀린 말은
// 아니지만 그때 예정이라고 부르면 변별력이 없다 — 2주차에 조원 전원이 예정으로
// 뜬다. 곧 끝나는 사람만 예정이라고 부르고, 나머지는 '진행 중' 으로 둔다.
export const ONTRACK_WITHIN = 3;

/**
 * @returns {null | {
 *   p, remain, open, pastUnmarked, gap, maxReach, makeupRoom,
 *   needHomework, needsReview, unmarked,
 *   bucket: 'done'|'ontrack'|'going'|'atrisk'|'gone'
 * }}
 *   done    다 채웠다
 *   ontrack 앞으로 ONTRACK_WITHIN 회 안에 채워진다 (보충 없이)
 *   going   보충 없이 채울 수 있지만 아직 더 남았다
 *   atrisk  그것만으로 모자라 과제·소감문까지 내야 한다
 *   gone    다 채워도 못 미친다
 */
export function getCompletionOutlook(member) {
  const p = getProgress(member);
  if (!p) return null;

  const remain = getRemainingClassSessions();

  // 아직 결과가 안 정해진 주차 = 빈칸 전부.
  //
  // 앞으로 남은 강의만 세면 안 된다. 지난 주차인데 아직 안 찍은 칸도
  // 여전히 O 가 될 수 있다 — 튜터가 나중에 찍으면 된다.
  // 남은 강의만 세던 때는 1·2주차를 안 찍어 둔 조에서 조원이 0/16 으로
  // 잡히고 '다 나와도 못 미친다' 로 떴다. 결석한 적이 없는데도 그랬다.
  //
  // unrecordedCount 는 16개 강의 중 빈칸 전부다 (지난 것 + 앞으로 것).
  const open = p.unrecordedCount;

  // 그중 이미 지나간 것. 이건 전망이 아니라 '찍어야 할 출석' 이다.
  // 앞 주차에 미리 찍힌 값이 있으면 remain 보다 작아질 수 있어 0 으로 막는다.
  const pastUnmarked = Math.max(0, open - remain);

  // 이미 과제를 낸 결석분은 credited 에 들어가 있으므로
  // '결석했지만 아직 안 낸' 주차만 앞으로 더 받을 몫이다.
  const notYet     = Math.max(0, p.absentCount - p.makeupAvailable);
  const makeupRoom = Math.min(p.makeupLeft, notYet);
  const maxReach   = p.credited + open + makeupRoom;
  const gap        = Math.max(0, p.required - p.credited);

  let bucket;
  if (p.credited >= p.required)             bucket = 'done';
  else if (maxReach < p.required)           bucket = 'gone';
  else if (p.credited + open < p.required)  bucket = 'atrisk';
  else if (gap <= ONTRACK_WITHIN)           bucket = 'ontrack';
  else                                      bucket = 'going';

  return { p, remain, open, pastUnmarked, gap, maxReach, makeupRoom, bucket,
           unmarked: pastUnmarked > 0,
           needsReview: p.makeupOverflow > 0,
           needHomework: Math.max(0, gap - open) };
}

export function getKimbapDetail(memberId) {
  return state.kimbap[memberId] || {};
}

/** 낸 과제. 지난 기수에 낸 것은 cohort 에 그 기수 이름이 있다. 이미 수료한 과정의 것은 없다 (indexHomework) */
export function getHomeworkList(memberId) {
  return state.homework[memberId] || [];
}

/**
 * 결석인데 과제·소감문으로 인정된 주차.
 *
 * 화면이 '이 결석은 메워졌다' 를 말하려면 이 값이 있어야 한다.
 * 격자의 글자만으로는 알 수 없다 — 시트에 `X` 로 적혀 있어도 제출 기록이 있으면
 * DB 가 인정한다 (한 참가자: `X` 인 교리8·교리11 이 인정돼 credited 14 였는데
 * 화면은 '과제로 대체 2' 라고만 말해 인정이 안 된 것처럼 보였다).
 *
 * counted=false 는 3회 한도를 넘어 인정받지 못한 건이다. 한도는 DB 가 정한다.
 *
 * @returns {{[sessionLabel: string]: {counted: boolean, attStatus: string, sessionDate: string}}}
 */
export function getMakeupDetail(member) {
  const uuid = member?._uuid;
  if (!uuid) return {};
  return state.makeup[uuid] || {};
}

/**
 * 과제 제출 URL 칸을 링크 여러 개로 쪼갠다.
 *
 * 한 과제에 파일을 두 개 올리면 폼이 한 칸에 이어 붙여 넣는다.
 *   "https://drive.google.com/open?id=A, https://drive.google.com/open?id=B"
 * 이걸 그대로 href 에 넣으면 주소가 깨져서 둘 다 열리지 않는다.
 * 쉼표·공백·줄바꿈 어느 것으로 이어져 있든 끊는다.
 *
 * 드라이브 링크는 알파벳·숫자·`-`·`_` 뿐이라 쉼표가 주소 안에 들어갈 일은 없다.
 * http 로 시작하는 조각이 하나도 없으면 (주소가 아닌 다른 값이 들어온 경우)
 * 원문을 그대로 한 개로 돌려준다 — 값을 잃지 않는다.
 *
 * @param {string} url 시트의 '제출 URL' 칸 원문
 * @returns {string[]} 링크 배열 (빈 칸이면 빈 배열)
 */
export function splitLinks(url) {
  const raw = String(url || '').trim();
  if (!raw) return [];
  const links = raw.split(/[\s,]+/).filter(s => /^https?:\/\//i.test(s));
  return links.length ? links : [raw];
}

// ============================================================================
// 출석 기록 (DB 가 원본)
// ============================================================================

// 오늘 기준 가장 최근 지난 세션. 출석 체크의 기본 대상.
function currentSessionDate() {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const past = state.sessions.filter(s => s.session_date <= todayIso);
  if (past.length) return past[past.length - 1].session_date;
  return state.sessions[0]?.session_date ?? null;
}

export function getCurrentSessionDate() {
  return currentSessionDate();
}

/**
 * 조 단위 출석 일괄 저장.
 * 실패 시 메모리·캐시를 이전 값으로 되돌린다.
 *
 * @param {Array<{name, phone, present}|{memberUuid, status}>} entries
 * @param {string} [sessionDate] 생략하면 가장 최근 지난 세션
 */
export async function updateAttendanceBatch(entries, sessionDate) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return { success: false, error: new Error('저장할 항목이 없습니다.') };
  }
  const target = sessionDate || currentSessionDate();
  if (!target) {
    return { success: false, error: new Error('출석 대상 세션을 찾지 못했습니다.') };
  }
  const mmdd = toMMDD(target);

  // 입력을 { uuid, status } 로 정규화
  const payload = [];
  const previous = [];
  for (const e of entries) {
    let row, status;
    if (e.memberUuid) {
      row = state.members.find(m => m._uuid === e.memberUuid);
      status = e.status;
    } else {
      row = state.members.find(m => m.name === e.name && m.phone === e.phone);
      status = e.status ?? (e.present ? 'O' : 'X');
    }
    if (!row?._uuid) continue;
    // GAS 는 시트의 ID(이름+전화 뒷자리)로 행을 찾는다. uuid 는 DB 쪽에서만 쓴다.
    payload.push({ member_id: row._uuid, name: row.name, phone: row.phone, status });
    previous.push({ row, mmdd, value: row[mmdd] ?? '' });
    row[mmdd] = status;                       // optimistic
  }

  if (payload.length === 0) {
    return { success: false, error: new Error('대상 인원을 찾지 못했습니다.') };
  }

  writeCacheSync();
  notify({ type: 'attendance-batch-optimistic', count: payload.length });

  try {
    // 출결의 원본은 시트다. DB 를 직접 쓰지 않고 GAS 를 거친다 —
    // GAS 가 시트에 먼저 쓰고, 같은 값을 DB 에 밀어넣는다.
    // 앱이 DB 를 직접 쓰면 시트와 두 곳에서 쓰는 꼴이 되어 반드시 어긋난다.
    // seen — 이 화면에 떠 있던 값. GAS(v35~)는 시트의 지금 칸이 이것과 다르면
    // 쓰지 않고 changed 로 돌려준다. 앱은 최대 10분 늦은 DB 를 보므로, 그 사이
    // 시트에 손으로 넣은 값을 모른 채 덮을 수 있었다 (DGfinder v32 에서 가져왔다).
    const result = await sbPostGas({
      session: target,
      batch: payload.map((p, i) => ({
        name: p.name, phone: p.phone, status: p.status, seen: previous[i].value,
      })),
    });

    // 시트가 먼저 바뀌어 두고 온 사람(changed) · ◎ 과제 - 라 두고 온 사람(kept) 은
    // 낙관적으로 바꿔 둔 값을 시트의 지금 값으로 되돌린다. GAS 가 그 값을 DB 에도
    // 바로 밀어 두므로 다시 읽어도 같다.
    const heldBack = [...(result?.changed || []), ...(result?.kept || [])];
    const heldIds = new Set();
    const why = { carry: 0, oldGas: 0, sheet: 0 };
    for (const h of heldBack) {
      const i = previous.findIndex(x => normalizeSheetId(x.row.name + x.row.phone) === h.id);
      if (i < 0) continue;
      const p = previous[i];
      p.row[p.mmdd] = h.current ?? '';
      heldIds.add(p.row._uuid);
      if (h.current === '◎' && payload[i].status !== 'O') why.carry++;       // 안 온 이수자
      else if (h.current === '◎' && p.value === '◎') why.oldGas++;           // ◎ → O 를 모르는 GAS (v40 까지)
      else why.sheet++;
    }
    // 시트 출석부에 없는 분 (빠졌거나 시트에서 이름이 바뀐 분). 저장되지 않았으니 화면도 되돌리고 말한다 —
    // 전에는 말없이 '저장됨' 으로 보였다가 나중에 사라졌다.
    const missing = previous.filter(p => (result?.notFound || []).includes(normalizeSheetId(p.row.name + p.row.phone)));
    for (const p of missing) { p.row[p.mmdd] = p.value; heldIds.add(p.row._uuid); }
    if (heldIds.size) {
      writeCacheSync();
      notify({ type: 'attendance-held-back', count: heldIds.size });
    }
    // GAS 는 시트에 썼지만 DB 반영에 실패할 수 있다. 그래도 저장은 성공이다 —
    // 원본에 들어갔고, 10분 트리거(pushAttendanceToDb)가 곧 맞춰 준다.
    if (result.dbError) console.warn('DB 반영은 잠시 뒤에 됩니다:', result.dbError);
    notify({ type: 'attendance-batch-confirmed', count: result?.updated ?? payload.length });
    // 수료 진행률·과제 대상은 출석에서 파생된다. 저장을 막지 않도록 배경에서 갱신.
    refreshProgress().catch(err => console.warn('진행상황 갱신 실패:', err));
    return {
      success: true,
      updated: result?.updated ?? payload.length,
      session: mmdd,
      skipped: result?.skipped ?? [],
      // 시트에서 먼저 바뀌어 저장하지 않은 사람 (uuid). 그 칸은 이미 시트 값으로 바꿔 두었다.
      heldBack: [...heldIds],
      heldNote: [
        missing.length ? `⚠️ ${missing.map(p => p.row.name).join(', ')} 님은 시트 출석부에 없어 저장하지 못했습니다` : '',
        why.carry  ? `${why.carry}명은 지난 기수 이수자라 ◎ 로 두었습니다` : '',
        why.oldGas ? `${why.oldGas}명은 ◎ 그대로입니다 — 웹앱(doGet)을 재배포해야 앱에서 O 로 바꿀 수 있습니다` : '',
        why.sheet  ? `${why.sheet}명은 시트에서 먼저 바뀌어 시트 값으로 맞췄습니다` : '',
      ].filter(Boolean).join(' · '),
    };
  } catch (err) {
    for (const p of previous) p.row[p.mmdd] = p.value;
    writeCacheSync();
    notify({ type: 'attendance-batch-rollback' });
    return { success: false, error: err };
  }
}

// ============================================================================
// 온라인 → 현장 참석
//
// 온라인 조 성도가 현장에 오실 때 어느 조로 가는지. 원본은 시트 '온라인현장' 탭이고 DB 는 사본이다.
//   planned   사전 연락을 받아 배정했다 — 출석부 출력에는 이분들만 나온다
//   attended  오셨다 — 출석부(DB) 의 그 칸도 O 가 된다
// **체크하지 않은 것은 아무 뜻도 없다.** 결석으로 적지 않고 결석 수에도 넣지 않는다.
// ============================================================================

export function getOnlineMembers() {
  return state.members.filter(m => m._uuid && isOnlineLocation(m.location));
}

/** 온라인 성도가 갈 수 있는 현장 조 [{ team, location }] — 시트 순서 그대로 */
export function getHostTeams() {
  const out = new Map();
  for (const m of state.members) {
    if (m.team && m.team !== '미배정' && !isOnlineLocation(m.location) && !out.has(m.team)) out.set(m.team, m.location || '');
  }
  return [...out].map(([team, location]) => ({ team, location }));
}

/** { host: 기억해 둔 현장조, visits: [{ date, team, planned, attended }] } */
export function getOnsite(member) {
  const uuid = member?._uuid;
  const days = state.onsite.visits[uuid] || {};
  return {
    host: state.onsite.hosts[uuid] || '',
    visits: Object.keys(days).sort().map(date => ({ date, ...days[date] })),
  };
}

/**
 * 현장 조의 그 주차 손님. 그날 이 조로 적힌 분 + (그날 적힌 것이 없으면) 이 조로 기억된 분.
 * 사전 배정한 분이 먼저 온다.
 */
export function getOnsiteGuests(team, date) {
  return getOnlineMembers().map(member => {
    const v = state.onsite.visits[member._uuid]?.[date];
    if (v ? v.team !== team : state.onsite.hosts[member._uuid] !== team) return null;
    return { member, planned: !!v?.planned, attended: !!v?.attended };
  }).filter(Boolean).sort((a, b) => b.planned - a.planned);
}

/**
 * @param {Array<{memberUuid, host?, planned?, attended?}>} entries 안 보낸 값은 그대로 둔다
 * @param {'tutor'|'admin'} from
 */
export async function saveOnsite(entries, date, from) {
  const rows = entries.map(e => ({ e, row: state.members.find(m => m._uuid === e.memberUuid) })).filter(x => x.row);
  if (!rows.length) return { success: false, error: new Error('대상 인원을 찾지 못했습니다.') };
  try {
    const res = await sbPostGas({
      action: 'onsite', session: date, from,
      entries: rows.map(({ e: { memberUuid, ...rest }, row }) => ({ name: row.name, phone: row.phone, ...rest })),
    }).catch(err => {
      // v41 까지의 GAS 는 이 요청을 출석 저장으로 읽고 '일치하는 ID 가 없다' 고 답한다
      if (/일치하는 ID|허용되지 않는 출석/.test(err.message)) throw new Error('웹앱(doGet)을 v42 로 재배포해야 저장됩니다.');
      throw err;
    });
    const key = toMMDD(date);
    for (const r of res.results || []) {
      const row = rows.find(x => normalizeSheetId(x.row.name + x.row.phone) === r.id)?.row;
      if (!row) continue;
      if (r.host) state.onsite.hosts[row._uuid] = r.host; else delete state.onsite.hosts[row._uuid];
      const days = (state.onsite.visits[row._uuid] ||= {});
      if (r.visit) days[date] = { team: r.visit.host, planned: r.visit.planned, attended: r.visit.attended };
      else delete days[date];
      row[key] = r.attendance ?? row[key];
    }
    writeCacheSync();
    if (res.dbError) console.warn('DB 반영은 잠시 뒤에 됩니다:', res.dbError);
    refreshProgress().catch(err => console.warn('진행상황 갱신 실패:', err));
    const kept = (res.kept || []).length;
    return {
      success: true, updated: res.updated ?? rows.length,
      note: [
        kept ? `${kept}명은 출석부 칸이 과제 · − 라 O 로 바꾸지 않았습니다 (시트에서 고쳐 주세요)` : '',
        (res.notFound || []).length ? `${res.notFound.length}명은 시트에서 찾지 못했습니다` : '',
      ].filter(Boolean).join(' · '),
    };
  } catch (error) {
    return { success: false, error };
  }
}

// ============================================================================
// 김밥 월 신청 (화면은 scripts/kimbap.js)
//
// 원본은 시트 '교육및김밥' 탭이다. 앱 → GAS → 시트에 적고, 같은 값을 DB 사본에 넣는다.
// 신청 기간 · 안내 메모만 시트에 원본이 없다 — 관리자 화면이 DB 에 바로 쓴다.
// ============================================================================
let kimbapSaves = 0;

/**
 * 신청을 받는 달들. 아직 못 받았으면 null.
 * days = 그 달 수업 전부(휴강 뺌) · weeks = 그중 받을 주. 나머지 열은 v_kimbap_window 그대로다.
 */
export function getKimbapMonths() {
  if (!state.signup) return null;
  return state.signup.months.map(w => ({
    ...w, key: w.month.slice(0, 7), no: Number(w.month.slice(5, 7)),
    days: state.sessions.filter(s => s.session_date.slice(0, 7) === w.month.slice(0, 7) && !isBreak(s))
      .map(s => ({ date: s.session_date, label: s.label_norm || '' })),
  }));
}

/** 튜터에게 보일 안내 메모. 신청을 받는 동안에만 있다 */
export const getKimbapNotices = () => state.signup?.notices || [];

/** 그 조가 낸 기록. 받을 주를 다 덮어야 낸 것이다 (나머지 주를 다시 받으면 또 내야 한다) */
export function getKimbapSubmission(team, w) {
  const row = state.signup?.teams.find(t => t.team === team && t.month === w.month);
  return row && w.weeks.every(d => row.weeks.includes(d)) ? row : null;
}

/** 그 날짜 수업의 김밥을 신청했나 */
export function hasKimbap(member, date) {
  return lunchOn(state.kimbap[member?.id], state.sessions.find(s => s.session_date === date));
}

/** 신청 기간 · 제출 · 메모와 그 달의 신청 내역만 다시 읽는다 (관리자 화면이 탭을 열 때) */
export async function refreshKimbap(monthKey) {
  const cohortId = state.cohortId, saves = kimbapSaves;
  const [signup, rows] = await Promise.all([
    fetchSignup(cohortId),
    monthKey ? sbSelectAll(`kimbap_signups?select=member_id,session_label,session_date,applied&cohort_id=eq.${encodeURIComponent(cohortId)}` +
      `&session_date=gte.${monthKey}-01&session_date=lte.${monthKey}-${lastDay(monthKey)}&order=member_id,session_label`) : [],
  ]);
  if (saves !== kimbapSaves || cohortId !== state.cohortId) return;
  state.signup = signup;
  const byUuid = new Map(state.members.map(m => [m._uuid, m.id]));
  for (const k of rows) {
    const id = byUuid.get(k.member_id);
    if (id) (state.kimbap[id] ||= {})[k.session_label] = { applied: k.applied ? 1 : 0, date: toMMDD(k.session_date) || '' };
  }
  markLunch(state.members, state.kimbap, state.sessions);
  writeCacheSync();
}
const lastDay = (key) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0).getDate();

/**
 * @param {object} o
 * @param {string} o.month 'YYYY-MM'
 * @param {Array<{memberUuid, weeks?}>} o.people weeks = { 'YYYY-MM-DD': true|false } 바꾼 주만. 없으면 시트 값을 받아 오기만 한다
 * @param {string} [o.team] 있으면 '이 조가 냈다' 고 적는다
 * @param {string} [o.token] 관리자 토큰. 없으면 튜터 — 받는 동안 · 받는 주만 된다
 * @param {string} [o.reason] 관리자가 고칠 때 시작주차 칸 메모에 적을 말
 */
export async function saveKimbap({ month, people, team, token, reason }) {
  const rows = people.map(p => ({ p, row: state.members.find(m => m._uuid === p.memberUuid) })).filter(x => x.row);
  if (!rows.length) return { success: false, error: new Error('대상 인원을 찾지 못했습니다.') };
  try {
    const res = await sbPostGas({
      action: 'kimbap', month, by: token ? 'admin' : 'tutor',
      ...(team ? { team } : {}), ...(token ? { token } : {}), ...(reason ? { reason } : {}),
      entries: rows.map(({ p, row }) => ({ name: row.name, phone: row.phone, ...(p.weeks ? { weeks: p.weeks } : {}) })),
    }).catch(err => {
      // v42 까지의 GAS 는 김밥을 받지 않는다
      if (/아직 앱에서 받지|일치하는 ID|허용되지 않는 출석/.test(err.message)) throw new Error('웹앱(doGet)을 v43 으로 재배포해야 저장됩니다.');
      throw err;
    });
    kimbapSaves++;
    const label = new Map(state.sessions.map(s => [s.session_date, s.label_norm]));
    const find = (id) => rows.find(x => normalizeSheetId(x.row.name + x.row.phone) === id)?.row;
    for (const done of res.people || []) {
      const row = find(done.id);
      if (!row) continue;
      for (const [date, on] of Object.entries(done.weeks || {})) {
        if (label.get(date)) (state.kimbap[row.id] ||= {})[label.get(date)] = { applied: on ? 1 : 0, date: toMMDD(date) };
      }
    }
    markLunch(state.members, state.kimbap, state.sessions);
    writeCacheSync();
    const failed = (res.failed || []).map(f => ({ uuid: find(f.id)?._uuid, name: find(f.id)?.name || f.id, message: f.message, gone: !!f.gone }));
    const w = getKimbapMonths()?.find(x => x.key === month);
    // 출석부에서 빠진 분(gone)은 다시 내도 똑같으므로 조는 낸 것으로 적힌다 (GAS v47 과 같은 규칙)
    if (team && failed.every(f => f.gone) && !res.dbError && w) {
      const had = state.signup.teams.find(t => t.team === team && t.month === w.month);
      state.signup.teams = state.signup.teams.filter(t => t !== had).concat({
        month: w.month, team, weeks: [...new Set([...(had?.weeks || []), ...w.weeks])], by_admin: !!token,
        applied_count: rows.filter(({ row }) => w.weeks.some(d => hasKimbap(row, d))).length, submitted_at: new Date().toISOString(),
      });
    }
    // 시트에는 들어갔고 DB 사본만 못 고쳤다. 신청 내역은 정오 동기화가 맞추지만 '낸 조' 표시는 다시 저장해야 남는다
    if (res.dbError) console.warn('김밥 DB 반영 실패:', res.dbError);
    return { success: true, changed: res.changed ?? 0, failed, dbLate: !!res.dbError };
  } catch (error) {
    return { success: false, error };
  }
}

// GAS 의 plcNormalizeId_ 와 같은 규칙 — 응답의 id 와 맞출 때 쓴다
function normalizeSheetId(v) {
  return String(v ?? '')
    .normalize('NFC')
    .replace(/[\uFF10-\uFF19]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))
    .replace(/[^0-9A-Za-z\uAC00-\uD7A3]/g, '');
}

/**
 * 단건 출석 기록.
 */
export async function updateAttendance(name, phone, presentOrStatus, sessionDate) {
  const status = typeof presentOrStatus === 'boolean'
    ? (presentOrStatus ? 'O' : 'X')
    : presentOrStatus;
  return updateAttendanceBatch([{ name, phone, status }], sessionDate);
}

// ============================================================================
// 기타
// ============================================================================

export function subscribe(callback) {
  subscribers.add(callback);
  return () => subscribers.delete(callback);
}

export function getCacheInfo() {
  return {
    loaded: state.loaded,
    cohortId: state.cohortId,
    memberCount: state.members.length,
    sessionCount: state.sessions.length,
    teamCount: new Set(state.members.map(m => m.team).filter(Boolean)).size,
    locationCount: Object.keys(state.locationMap).length,
    teamLinkCount: Object.keys(state.teamLinks).length,
    cacheKeys: CK,
  };
}

export function clearCache() {
  Object.values(CK).forEach(k => localStorage.removeItem(k));
  state.cohortId = null;
  state.members = [];
  state.sessions = [];
  state.locationMap = {};
  state.teamLinks = {};
  state.homework = {};
  state.kimbap = {};
  state.progress = {};
  state.needHomework = {};
  state.loaded = false;
  notify({ type: 'cache-cleared' });
}
