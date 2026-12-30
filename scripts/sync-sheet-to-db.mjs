#!/usr/bin/env node
// 시트(GAS) → Supabase 전량 동기화.
// GitHub Actions에서 실행되므로 프록시 allowlist 불필요.
//
// 사용법:
//   node scripts/sync-sheet-to-db.mjs --dry-run
//   node scripts/sync-sheet-to-db.mjs                    (활성 기수 자동)
//   node scripts/sync-sheet-to-db.mjs --cohort=3기
//   node scripts/sync-sheet-to-db.mjs --cohort=3기 --activate   (기수 전환)
//   node scripts/sync-sheet-to-db.mjs --homework-since=2026-07-31  (과제 기준일 직접 지정)
//   node scripts/sync-sheet-to-db.mjs --import-attendance          (빈칸까지 덮어쓰기, 기수 첫 구축용)
//
// 출석은 플래그 없이도 늘 가져온다 (값이 있는 칸만). --import-attendance 는
// '가져올까' 가 아니라 '빈칸까지 덮어쓸까' 를 정한다 — 켜면 시트에서 비운 칸이
// DB 에서도 지워지므로 기수를 처음 만들 때만 쓴다.
//
// 환경변수: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GAS_API_URL(선택)

import { config as loadEnv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

loadEnv({ path: '.env.local' });
loadEnv({ path: '.env' });

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const getArg = (n) => args.find(a => a.startsWith(`--${n}=`))?.split('=')[1];

// 기수를 이 파일에 박아두면 3기·4기로 넘어갈 때마다 코드를 고쳐야 한다.
// 지정이 없으면 DB의 활성 기수(cohorts.is_active)를 따라간다.
const COHORT_ARG = getArg('cohort') || (process.env.COHORT_ID || '').trim();
// --activate: 이 기수를 활성 기수로 지정하고 나머지를 비활성으로 내린다.
// 기수 전환 때만 쓴다. 매일 도는 동기화가 활성 기수를 건드리면 안 된다.
const ACTIVATE = args.includes('--activate');
// 출석을 시트에서 가져올지.
//
// 출석은 DB 가 원본이다. 앱에서 찍고 시트는 비워 둔다.
// 그런데 시트 값을 그대로 upsert 하면 빈칸이 DB 를 덮어써서
// 앱에서 찍은 출석이 다음 동기화 때 통째로 지워진다.
// 그래서 기본은 가져오지 않는다.
//
// 기수를 처음 만들 때(시트에 과거 출석이 들어 있을 때)만 켠다.
const IMPORT_ATTENDANCE = args.includes('--import-attendance');
// --skip-cohort-check: 아래 '기수 검사' 를 건너뛴다. 시트를 크게 손본 날(일정을 통째로
// 바꿨거나 명단을 대거 정리했을 때)처럼, 어긋나는 게 맞다는 걸 사람이 알 때만 쓴다.
const SKIP_COHORT_CHECK = args.includes('--skip-cohort-check');
// 첫 수업의 연도를 직접 정할 때만. 보통은 비운다 — 시트에는 연도가 없어 앞 기수의 끝을 보고
// 정한다 (아래 pickStartYear).
const START_YEAR_ARG = getArg('start-year') || process.env.START_YEAR;
const GAS_API_URL = process.env.GAS_API_URL
  || 'https://script.google.com/macros/s/AKfycbyTTxRbd9dqwxQvSplUwwrheWoQGt3CbYm7JYHNFsqT45B7JjBjaE-563IOqqkOcgVT/exec';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL) { console.error('❌ SUPABASE_URL 없음'); process.exit(1); }
if (!dryRun && !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('❌ SUPABASE_SERVICE_ROLE_KEY 없음 (--dry-run 은 가능)');
  process.exit(1);
}

const sb = SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  : null;


// ---------------------------------------------------------------- helpers
const trim   = (v) => (v == null ? null : String(v).trim() || null);
const toInt  = (v) => { const n = parseInt(String(v ?? '').trim(), 10); return Number.isFinite(n) ? n : null; };
const toBool = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  if (['true','o','1','y'].includes(s)) return true;
  if (['false','x','0','n'].includes(s)) return false;
  return null;
};
// 시트에 '9/6' 로 적혀 있을 수도, 진짜 날짜값이라 '9/6' 으로 넘어올 수도 있다.
// 두 자리로만 받으면 그 세션을 통째로 놓친다.
// 'YYYY-MM-DD' → 'MM/DD' (로그 표시용)
function toMMDD(iso) {
  const m = String(iso || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${m[1]}/${m[2]}` : null;
}

const SESSION_KEY_RE = /^(\d{1,2})\/(\d{1,2})$/;

// 커리큘럼 구성. 수료 분모(16강)의 정의이기도 하다.
const DOCTRINE_COUNT = 12;   // 교리1~12
const DIALOG_COUNT   = 4;    // 성경적대화1~4

// 과제 폼은 '13강' 처럼 1~16 통합 번호를 쓰는데,
// 시트·DB 는 교리N / 성경적대화N 으로 쓴다.
// 13강은 교리13(없는 강의)이 아니라 성경적대화1 이다.
function labelFromSerial(n) {
  if (!Number.isFinite(n) || n < 1) return null;
  if (n <= DOCTRINE_COUNT) return `교리${n}`;
  if (n <= DOCTRINE_COUNT + DIALOG_COUNT) return `성경적대화${n - DOCTRINE_COUNT}`;
  return null;
}

// 세션명 정규화: '3강 예수...' → '교리3', '13강 ...' → '성경적대화1'
function normalizeSession(raw) {
  const s = String(raw || '').trim();
  // '성경적비폭력대화1' 도 받는다 — 과제 폼이 쓰는 이름이다.
  // 접두('13강 ')를 떼고 이름만 적으면 이 갈래로 와야 하고,
  // 안 받으면 그대로 통과해 '성경적대화1' 과 다른 라벨로 갈린다.
  let m = s.match(/^성경적(?:비폭력)?대화\s*(\d+)/) || s.match(/^대화\s*(\d+)/);
  if (m) return '성경적대화' + m[1];
  m = s.match(/^(\d+)\s*강/) || s.match(/^교리\s*(\d+)/);
  if (m) {
    const n = parseInt(m[1], 10);
    return labelFromSerial(n) || ('교리' + n);   // 범위 밖은 그대로 두고 상위에서 경고
  }
  // 교제·나눔 은 한 기수에 두 번 올 수 있어 시트에 '나눔1' · '나눔2' 로 적는다.
  // 번호는 남긴다 — 한때 '나눔' 으로 접어서 두 주차의 김밥이 한 칸으로 겹쳤다.
  // 번호 없는 '나눔' 은 과제 쪽에서 첫 번째 나눔 주차로 붙인다 (아래 firstNonClass).
  m = s.match(/^(?:교제|교재)\s*(\d+)/);
  if (m) return '교제' + m[1];
  if (/^교제/.test(s) || /^교재/.test(s)) return '교제';
  // '나눔' 은 앞에 붙지 않아도 받는다. 과제 폼의 선택지가
  // '교리교육 나눔 소감문' 이라 ^나눔 으로는 안 걸려 어느 주차에도 안 붙었다.
  // 위의 번호 갈래(^N강 · ^교리N)가 먼저 걸리므로 '5강 나눔의 기쁨' 같은
  // 강의 제목이 여기로 새지는 않는다.
  m = s.match(/나눔\s*(\d+)/);
  if (m) return '나눔' + m[1];
  if (/나눔/.test(s)) return '나눔';
  return s;
}

// 명단에서 빠진 분의 늦은 과제를 받는 가장 이른 기수. 2기까지는 닫힘 (2026-12-26 사용자 결정)
const LATE_HOMEWORK_FROM = 3;

// 실제 강의 여부 (수료 분모에 들어가는가)
const isClassSession = (norm) =>
  /^교리\d+$/.test(norm) || /^성경적대화\d+$/.test(norm);

// 'MM/DD' 들을 수업 순서로. 시트에는 연도가 없으므로 달력을 한 바퀴로 보고 **가장 길게 비는 구간
// 다음**을 첫 주로 삼는다. 달 순으로 세우면 해를 넘기는 기수(12월 → 1월)의 1월이 맨 앞으로 온다.
function orderWeeks(keys) {
  const day = (k) => { const [m, d] = k.split('/').map(Number); return Date.UTC(2000, m - 1, d) / 864e5; };
  const ks = [...keys].sort((a, b) => day(a) - day(b));
  let at = 0, widest = -1;
  ks.forEach((k, i) => {
    const gap = (day(k) - day(ks[(i + ks.length - 1) % ks.length]) + 366) % 366;
    if (gap > widest) { widest = gap; at = i; }
  });
  return [...ks.slice(at), ...ks.slice(0, at)];
}

// 첫 수업('MM/DD')의 연도. 한때 '돌리는 날의 연도' 였다 — 1월에 시작하는 기수를 12월에 만들면
// 모든 날짜가 1년 앞으로 들어가고, 그 연도가 cohorts.started_at 에 굳었다.
//   이미 있는 기수  DB 에 적힌 시작일에 가장 가까운 해 (첫 수업이 12/27 → 1/3 으로 바뀌어도 맞다)
//   새 기수         앞 기수의 마지막 수업 다음에 처음 오는 해. 60일까지는 겹쳐도 그 해로 본다
//                   (겹치는 것은 아래 newCohortIssues 가 따로 알린다)
//   앞 기수가 없으면 올해
function pickStartYear(first, { ownStart, prevLast, today }) {
  const on = (y) => `${y}-${first.replace('/', '-')}`;
  if (ownStart) {
    const y = Number(ownStart.slice(0, 4));
    const far = (n) => Math.abs(Date.parse(on(n)) - Date.parse(ownStart));
    return [y, y - 1, y + 1].reduce((best, n) => (far(n) < far(best) ? n : best));
  }
  if (prevLast) {
    const from = new Date(Date.parse(prevLast) - 60 * 864e5).toISOString().slice(0, 10);
    let y = Number(from.slice(0, 4));
    while (on(y) < from) y++;
    return y;
  }
  return Number(today.slice(0, 4));
}

// 수업 순서로 놓인 'MM/DD' → 'YYYY-MM-DD'. 달이 되돌아가면 다음 해다
function buildSessionDates(keys, startYear) {
  const map = new Map();
  let year = startYear, prev = null;
  for (const k of keys) {
    const [mm, dd] = k.split('/').map(Number);
    if (prev && (mm < prev.mm || (mm === prev.mm && dd < prev.dd))) year += 1;
    map.set(k, `${year}-${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')}`);
    prev = { mm, dd };
  }
  return map;
}

// ---------------------------------------------------------------- fetch
console.log('▶ GAS 응답 가져오는 중…');

// 배포 ID 는 URL 에 그대로 드러나므로 로그에는 앞뒤만 남긴다
function maskGas(url) {
  return String(url).replace(/\/s\/([\w-]{12})[\w-]+([\w-]{6})\//, '/s/$1…$2/');
}
function gasFailHint(status) {
  console.error(`   요청 URL: ${maskGas(GAS_API_URL)}`);
  console.error(`   출처:     ${process.env.GAS_API_URL ? 'GAS_API_URL 시크릿' : '스크립트 안의 기본 URL'}`);
  if (status === 404) {
    console.error('');
    console.error('   404 는 그 배포가 더 이상 존재하지 않는다는 뜻입니다. 대개 둘 중 하나입니다.');
    console.error('     1) "새 배포"를 만들어 URL 이 바뀌었는데 시크릿이 옛 URL 그대로');
    console.error('     2) 기존 배포를 보관처리(archive)했다');
    console.error('');
    console.error('   Apps Script → 배포 → 배포 관리 에서 활성 배포의 웹 앱 URL 을 복사해');
    console.error('   GitHub → Settings → Secrets → GAS_API_URL 을 갱신하세요.');
    console.error('   ※ 다음부터는 "새 배포" 대신 기존 배포의 ✏️ → 버전: 새 버전 → 배포 를 쓰면');
    console.error('     URL 이 그대로 유지돼 시크릿을 다시 만질 일이 없습니다.');
  } else if (status === 401 || status === 403) {
    console.error('   배포의 "액세스 권한이 있는 사용자"가 모든 사용자인지 확인하세요.');
  }
}

// 한 번 실패했다고 하루치를 버리지 않는다.
//
// 2026-08-21 정오 실행이 GAS 404 로 죽었다. 재시도도 알림도 없어서
// 그날 낸 과제가 다음 날 사람이 손으로 동기화할 때까지 안 들어왔다.
//
// Apps Script 는 재배포하는 동안, 그리고 앞단이 붐빌 때 잠깐씩 404·5xx 를
// 낸다. 그 순간에 크론이 걸리면 하루를 통째로 잃는다. 그래서 한 번 더 본다.
// 배포가 정말 사라진 경우라면 몇 번을 봐도 404 라 결론은 같다 — 늦어질 뿐이다.
//
// 응답이 아예 안 오고 매달리는 경우도 있어 시도마다 시간을 끊는다
// (실패한 그 요청은 404 를 받기까지 55초를 썼다). 얼마나 길게 기다리는지는 아래 GAS_TRIES 옆.
// 토큰이 있으면 붙인다 (GitHub Secrets GAS_API_TOKEN = GAS 스크립트 속성 API_TOKEN).
// doGet 은 명단 전체를 돌려주는데 웹앱 URL 은 이 공개 저장소에 적혀 있다 — 토큰이
// 없으면 누구나 받아 간다. 예전에는 '?t=' 를 문자열로 붙여서 URL 에 이미 쿼리가
// 있으면 깨졌다. URL 객체로 조립한다.
function gasRequestUrl() {
  const u = new URL(GAS_API_URL);
  u.searchParams.set('t', String(Date.now()));
  if (process.env.GAS_API_TOKEN) u.searchParams.set('token', process.env.GAS_API_TOKEN);
  return u.toString();
}

// 한 번을 길게 기다리고, 다시 부르는 것은 한 번만 한다.
//
// 2026-12-13 저녁부터 doGet 이 20초 안쪽에서 1~2분 넘게로 느려졌다. 시도마다 90초에
// 끊고 다시 불렀더니 16번 중 13번 실패했다. 그런데 끊어도 GAS 실행은 서버에서 끝까지
// 돈다 — 짧게 끊고 또 부르면 느린 실행이 겹쳐 쌓일 뿐이다. 웹앱 한 번의 한도는 6분이다.
// (시험할 때만 env 로 줄인다: GAS_TRY_TIMEOUT_MS · GAS_RETRY_WAIT_MS)
const GAS_TRIES = 2;
const GAS_TRY_TIMEOUT_MS = Number(process.env.GAS_TRY_TIMEOUT_MS) || 300_000;
const GAS_RETRY_WAIT_MS  = Number(process.env.GAS_RETRY_WAIT_MS)  || 30_000;
// 평소 응답은 5~35초다 (2026-12-19~22, 12번 실측. 그 전 주는 7~21초). 이보다 길거나 다시 불러야
// 받았으면 관리자 화면에 알린다. 처음에 40초로 뒀는데 저녁에 30~33초가 흔해 여유가 7초뿐이었다 —
// 붉은 경고가 걸핏하면 뜨면 아무도 안 본다. 실패선은 5분이라 60초도 충분히 이르다.
const GAS_SLOW_MS = 60_000;
const RETRIABLE = new Set([404, 408, 429, 500, 502, 503, 504]);

// JSON 이 아닌 응답(Google 오류 페이지 · 로그인 페이지)에서 사람이 읽을 글만 뽑는다.
// 앞 120자만 찍던 때는 '<script nonce=…' 뿐이라 무슨 오류인지 알 수 없었다.
// 긴 ID 모양 토큰(배포·문서 ID 등)은 가린다 — 공개 로그다.
function htmlReason(raw) {
  const s = String(raw || '');
  const title = (s.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();
  let body = s
    .replace(/<(script|style|noscript|title)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
  const text = [title, body].filter(Boolean).join(' — ') || s.slice(0, 120).replace(/\s+/g, ' ');
  return text.replace(/[A-Za-z0-9_-]{25,}/g, '…').slice(0, 200);
}

let gas = null;
let gasMs = 0, gasTry = 0, gasAt = 0;   // gasAt: 이 응답을 요청한 때
let lastFail = { why: '', status: 0, page: '' };
for (let attempt = 1; attempt <= GAS_TRIES; attempt++) {
  const t0 = Date.now();
  let retriable = true;
  try {
    const res = await fetch(gasRequestUrl(),
                            { signal: AbortSignal.timeout(GAS_TRY_TIMEOUT_MS) });
    const raw = await res.text();
    if (!res.ok) {
      lastFail = { why: `HTTP ${res.status}`, status: res.status, page: htmlReason(raw) };
      retriable = RETRIABLE.has(res.status);   // 401·403 은 다시 물어도 같다
    } else {
      try {
        gas = JSON.parse(raw);
        gasMs = Date.now() - t0;
        gasTry = attempt;
        gasAt = t0;
        break;
      } catch {
        // 200 인데 HTML — 배포가 로그인 페이지로 넘기거나(권한), Google 앞단의 오류 페이지.
        // 앞단 오류는 잠깐씩이라 한 번 더 본다 (예전에는 바로 포기했다).
        lastFail = { why: 'JSON 이 아닌 응답', status: res.status, page: htmlReason(raw) };
      }
    }
  } catch (e) {
    lastFail = {
      why: e?.name === 'TimeoutError' ? `${GAS_TRY_TIMEOUT_MS / 1000}초 안에 응답 없음` : String(e?.message || e),
      status: 0, page: '',
    };
  }
  if (attempt === GAS_TRIES || !retriable) break;
  const took = Math.round((Date.now() - t0) / 1000);
  console.log(`   ↻ ${attempt}/${GAS_TRIES} 실패 (${lastFail.why} · ${took}초) — ${GAS_RETRY_WAIT_MS / 1000}초 후 다시 시도`);
  if (lastFail.page) console.log(`     페이지 내용: ${lastFail.page}`);
  await new Promise(r => setTimeout(r, GAS_RETRY_WAIT_MS));
}

if (!gas) {
  if (lastFail.status === 0) {
    console.error(`❌ GAS 에 ${GAS_TRIES}번 요청했지만 응답을 받지 못했습니다 (${lastFail.why}).`);
    console.error('   doGet 이 느려진 것입니다. Apps Script 웹앱 프로젝트 → 왼쪽 "실행" 에서');
    console.error('   doGet 의 기간 · 상태를 보세요. 성공한 날 로그의 "GAS 단계별" 줄이 어느 탭이 느린지 알려 줍니다.');
  } else if (lastFail.why.startsWith('HTTP')) {
    console.error(`❌ GAS 응답 실패: ${lastFail.why}`);
  } else {
    console.error('❌ GAS 응답이 JSON 이 아닙니다 — 로그인 페이지(배포 권한)이거나 Google 쪽 오류 페이지입니다.');
  }
  if (lastFail.page) console.error(`   페이지 내용: ${lastFail.page}`);
  gasFailHint(lastFail.status);
  process.exit(1);
}

// 단계별 시간 (GAS v39~). 어느 탭을 읽다가 느려졌는지 — 로그 한 줄로 남긴다.
const GAS_STAGES = { open: '열기', kimbap: '김밥', homework: '과제', links: '안내방', roster: '출석부', onsite: '온라인현장', trigger: '트리거' };
function timingsLine(t) {
  if (!t || typeof t !== 'object') return '';
  const sec = ms => `${(ms / 1000).toFixed(1)}초`;
  const parts = Object.entries(GAS_STAGES)
    .filter(([k]) => typeof t[k] === 'number')
    .map(([k, label]) => `${label} ${sec(t[k])}`);
  if (typeof t.total === 'number') parts.push(`합계 ${sec(t.total)}`);
  return parts.join(' · ');
}

if (!gas.success) {
  console.error('❌ GAS success=false:', gas.message);
  const line = timingsLine(gas.timings);
  if (line) console.error(`   GAS 단계별 (멈추기 전까지): ${line}`);
  process.exit(1);
}

const rows       = Array.isArray(gas.data) ? gas.data : [];
const kimbapIn   = gas.kimbap   || {};
const homeworkIn = gas.homework || {};
// 헤더 이름이 바뀌었는지 본다.
//
// 컬럼 순서가 바뀌는 건 괜찮다 — GAS 가 이름으로 찾는다.
// 그런데 이름을 바꾸면 그 필드가 통째로 사라지고, 오류는 나지 않는다.
// 'team' 을 '조' 로 바꾸면 전원의 조가 빈칸으로 들어가는데 로그는 조용하다.
// 그래서 여기서 잡는다.
{
  const seen = new Set();
  for (const row of (gas.data || [])) for (const k of Object.keys(row)) seen.add(k);

  // 없으면 명단이 망가진다 — 쓰지 않고 멈춘다
  const CRITICAL = ['team', 'location'];
  // 없으면 화면 일부가 비지만 명단 자체는 산다 — 알리고 진행
  const EXPECTED = ['role', 'gen', 'age', '연락처', '결혼', '담당교역자',
                    'no.', '.note', '수료', '김밥1차', '김밥2차', 'telegram', '안내문자'];

  const missCritical = CRITICAL.filter(k => !seen.has(k));
  const missExpected = EXPECTED.filter(k => !seen.has(k));

  if (missExpected.length) {
    console.log(`⚠️  출석부(DB) 헤더에 없는 이름: ${missExpected.join(', ')}`);
    console.log('    이름을 바꾸셨다면 원래대로 되돌리세요. 이 필드는 빈값으로 들어갑니다.');
  }
  if (missCritical.length) {
    console.log(`❌ 출석부(DB) 헤더에 ${missCritical.join(', ')} 가 없습니다.`);
    console.log('   이대로 쓰면 전원의 조·위치가 빈칸이 됩니다. 아무것도 쓰지 않고 멈춥니다.');
    console.log(`   지금 읽힌 헤더: ${[...seen].filter(k => !/^\d{2}\/\d{2}$/.test(k)).join(', ')}`);
    process.exit(1);
  }
}

console.log(`   GAS v${gas.version} · ${rows.length}명 · kimbap ${Object.keys(kimbapIn).length} · homework ${Object.keys(homeworkIn).length}`
          + ` · 응답 ${Math.round(gasMs / 1000)}초${gasTry > 1 ? ` (${gasTry}번째 시도)` : ''}`);
{
  const line = timingsLine(gas.timings);
  // 스크립트가 돈 시간과 응답 시간의 차이 = 스크립트 밖에서 기다린 시간 (Google 쪽 대기·시작).
  // 이것이 크면 시트가 아니라 Apps Script 쪽이 붐비는 것이다.
  const outside = typeof gas.timings?.total === 'number' ? Math.max(0, gasMs - gas.timings.total) : null;
  if (line) console.log(`   GAS 단계별: ${line}${outside != null ? ` · 스크립트 밖 ${(outside / 1000).toFixed(1)}초` : ''}`);
}
console.log('');

// 관리자 화면에도 띄울 경고 (cohorts.sync_warnings). 로그 한 줄로는 아무도 못 본다.
// 매 동기화마다 덮어쓰므로, 고치면 다음 동기화에 사라진다.
const syncWarnings = [];
if (gas.kimbapReason) syncWarnings.push(`kimbap:${gas.kimbapReason}`);
if (gas.onsiteReason) { syncWarnings.push('onsite'); console.log(`⚠️  '온라인현장' 탭을 읽지 못했습니다: ${gas.onsiteReason}`); }

// GAS 가 느리다 — 이번에는 받았지만 더 느려지면 동기화가 실패한다. 실패하기 전에 보이게.
if (gasMs > GAS_SLOW_MS || gasTry > 1) {
  console.warn(`⚠️  GAS 응답이 느립니다 (${Math.round(gasMs / 1000)}초${gasTry > 1 ? `, ${gasTry}번째 시도에 받음` : ''} · 평소 5~35초).`);
  console.warn('    위 "GAS 단계별" 줄에서 가장 긴 단계의 탭을 보세요 (그 탭이나 시트 전체의 무거운 수식).');
  syncWarnings.push('gas-slow');
}

// 정오 동기화 트리거 (GAS v38~ 가 doGet 때마다 없으면 깐다).
// 사람이 plcInstallNoonSync 를 한 번 돌려야 하던 시절, 그 한 번이 빠져 정오 동기화가
// 통째로 안 돌았다 (2026-12). 이제 이 동기화가 도는 것만으로 깔린다.
if (gas.noonTrigger) {
  const t = String(gas.noonTrigger);
  if (t === 'installed') console.log('ℹ️  정오 동기화 트리거를 만들었습니다 (GAS) — 내일부터 12~13시에 돕니다.');
  else if (t !== 'ok') {
    console.warn(`⚠️  정오 동기화 트리거를 만들지 못했습니다: ${t}`);
    syncWarnings.push('noon-trigger');
  }
}
// 김밥 탭을 못 읽었으면 GAS(v35~)가 이유를 준다. 예전에는 조용히 0건이라
// DG 에서는 열흘 동안 새 신청도 취소도 안 들어온 것을 아무도 몰랐다.
if (gas.kimbapReason) {
  const why = { 'no-sheet': "'김밥' 탭이 없습니다 (이름이 바뀌었나요?)",
                'no-header': "'김밥' 탭 위 10줄 안에 'ID' 머리글이 없습니다" }[gas.kimbapReason] || gas.kimbapReason;
  console.warn(`⚠️  김밥을 읽지 못했습니다: ${why} — 김밥은 이번에 갱신되지 않습니다.\n`);
}

// 기수 검사 — 시트가 이 기수의 DB 와 맞는가. 순수 함수 (테스트하려고 떼어 둔다).
//   sheetSessions [{ session_date, label_norm }]   이번에 시트에서 만든 일정
//   dbSessions    [{ session_date, label_norm }]   그 기수의 DB 일정
//   sheetKeys     Set('이름|뒤4')                    시트 명단
//   dbActive      [{ name, phone }]                그 기수의 DB 활성 인원
// 처음 만드는 기수는 DB 가 비어 있어 여기서는 아무 문제도 나오지 않는다 (newCohortIssues 가 본다).
// 문구에는 날짜 · 주차 이름 · 숫자만 — 공개 로그에 이름을 남기지 않는다.
function cohortCheckIssues({ sheetSessions, dbSessions, sheetKeys, dbActive }) {
  const issues = [];
  const dbByDate = new Map(dbSessions.map(s => [String(s.session_date).slice(0, 10), s.label_norm || '']));

  if (dbByDate.size && sheetSessions.length) {
    // (가) 날짜 — 시트 날짜의 절반 이상이 이 기수의 DB 일정에 있어야 한다
    const known = sheetSessions.filter(s => dbByDate.has(s.session_date));
    if (known.length < sheetSessions.length / 2) {
      const fresh = sheetSessions.filter(s => !dbByDate.has(s.session_date)).map(s => s.session_date);
      issues.push({ code: 'dates',
        msg: `날짜: 시트 ${sheetSessions.length}개 중 ${known.length}개만 이 기수 일정에 있습니다` +
             ` (처음 보는 날짜 예: ${fresh.slice(0, 4).join(', ')})` });
    }
    // (나) 주차 이름 — 이미 있는 날짜의 이름이 여럿 바뀌면 되감긴 것이다
    const relabeled = known.filter(s => (dbByDate.get(s.session_date) || '') && s.label_norm &&
                                        dbByDate.get(s.session_date) !== s.label_norm);
    if (relabeled.length >= 3) {
      issues.push({ code: 'labels',
        msg: `주차 이름: 이미 있는 날짜 ${relabeled.length}개의 이름이 바뀝니다 (예: ` +
             relabeled.slice(0, 3).map(s => `${s.session_date.slice(5)} ${dbByDate.get(s.session_date)}→${s.label_norm}`).join(', ') + ')' });
    }
  }

  // (다) 명단 — 활성 인원의 30% 넘게 시트에서 빠지면 명단이 통째로 바뀐 것이다
  if (dbActive.length >= 10) {
    const gone = dbActive.filter(m => !sheetKeys.has(`${m.name}|${m.phone || ''}`)).length;
    if (gone / dbActive.length > 0.3) {
      issues.push({ code: 'roster',
        msg: `명단: 활성 ${dbActive.length}명 중 ${gone}명이 시트에 없습니다 (평소에는 하차 몇 명 정도)` });
    }
  }
  return issues;
}

// '4기' → 4. 그 모양이 아니면 null
const cohortNo = (id) => { const m = String(id).match(/^(\d+)기$/); return m ? Number(m[1]) : null; };

// 새 기수 검사 — 처음 만드는 기수는 맞대 볼 DB 가 없으므로 일정 자체가 말이 되는지 본다. 순수 함수.
// 한 번 들어간 일정은 출결 · 과제가 그 날짜에 매달려 고치기 어렵다. 쓰기 전에 잡는다.
//   id, sessions   만들려는 기수와 그 일정
//   curriculum     ['교리1', …, '성경적대화4']  이 순서로 한 번씩 있어야 한다
//   lastNo         이 기수를 뺀 가장 큰 기수 번호 (없으면 0)
//   prev           앞 기수 { id, last } — last 는 마지막 수업일. 없으면 null
function newCohortIssues({ id, sessions, curriculum, lastNo, prev, activate, today }) {
  const issues = [];
  const md = (iso) => iso.slice(5).replace('-', '/');

  if (cohortNo(id) === null) {
    issues.push({ code: 'id', msg: `기수 ID: '${id}' — '4기' 처럼 숫자와 '기' 만 붙여 적습니다` });
  } else if (lastNo && cohortNo(id) !== lastNo + 1) {
    issues.push({ code: 'id', msg: `기수 ID: 마지막 기수가 ${lastNo}기인데 ${id} 를 만들려고 합니다` });
  }

  // 수업은 주일이다. 연도가 1년 틀리면 요일이 반드시 어긋나므로 연도 검사이기도 하다
  const off = sessions.filter(s => new Date(`${s.session_date}T00:00:00Z`).getUTCDay() !== 0);
  if (off.length) {
    issues.push({ code: 'weekday',
      msg: `요일: 일요일이 아닌 날짜 ${off.length}개 (${off.slice(0, 4).map(s => s.session_date).join(', ')})` +
           (off.length > sessions.length / 2 ? ' — 연도가 틀렸거나 날짜를 아직 안 고친 것 같습니다' : '') });
  }

  const got = sessions.map(s => s.label_norm).filter(l => curriculum.includes(l));
  const missing = curriculum.filter(l => !got.includes(l));
  const twice = curriculum.filter(l => got.indexOf(l) !== got.lastIndexOf(l));
  if (missing.length) issues.push({ code: 'lectures', msg: `강의: ${curriculum.length}개 중 ${missing.length}개가 없습니다 (${missing.join(', ')})` });
  if (twice.length) issues.push({ code: 'lectures', msg: `강의: 두 번 적힌 것이 있습니다 (${twice.join(', ')})` });
  if (!missing.length && !twice.length) {
    const at = got.findIndex((l, i) => l !== curriculum[i]);
    if (at !== -1) issues.push({ code: 'lectures', msg: `강의 순서: ${at + 1}번째 강의가 ${curriculum[at]} 이 아니라 ${got[at]} 입니다 — 날짜나 강의명을 잘못 적은 칸이 있습니다` });
  }

  if (prev && sessions.length && sessions[0].session_date <= prev.last) {
    issues.push({ code: 'overlap',
      msg: `겹침: 첫 수업 ${md(sessions[0].session_date)} 이 ${prev.id} 마지막 수업 ${md(prev.last)} 보다 빠르거나 같습니다 (앱은 한 기수만 보여 줍니다)` });
  }
  if (prev && activate && today < prev.last) {
    issues.push({ code: 'early',
      msg: `활성 지정: ${prev.id} 수업이 아직 남았습니다 (마지막 ${prev.last}) — 지금 바꾸면 앱에서 ${prev.id} 가 사라집니다` });
  }
  return issues;
}

// ---------------------------------------------------------------- 기수 결정
// 우선순위
//   1) 명시한 값 (워크플로우 입력 · --cohort · COHORT_ID) — 기수 전환 때
//   2) DB의 활성 기수 (cohorts.is_active) — 평소
//
// 한때 시트 위쪽 칸의 '3기' 표식을 2순위로 두고 대조했는데, 사람이 적는 칸이라
// 집계 숫자에 덮여 2주 동안 조용히 꺼져 있었다 (2026-11). 시트 사본을 만들면 옛
// 표식이 따라가는 문제도 있었다. 그 자리는 아래 '기수 검사' 가 시트 내용(날짜 ·
// 주차 이름 · 명단)을 그 기수의 DB 와 맞대 보는 것으로 대신한다.
let COHORT_ID = COHORT_ARG;

if (!COHORT_ID && sb) {
  const { data } = await sb.from('cohorts')
    .select('id').eq('is_active', true)
    .order('started_at', { ascending: false }).limit(1).maybeSingle();
  if (data?.id) {
    COHORT_ID = data.id;
    console.log(`ℹ️  기수 자동 결정: ${COHORT_ID} (cohorts.is_active)`);
  }
}
if (!COHORT_ID) {
  // 예전에는 '2기' 로 떨어졌다. 짐작으로 쓰는 것보다 멈추는 게 낫다.
  console.error('❌ 어느 기수인지 정하지 못했습니다 — 활성 기수가 없거나 DB 를 읽을 수 없습니다.');
  console.error('   --cohort=3기 처럼 지정하세요 (dry-run 을 키 없이 돌릴 때도).');
  process.exit(1);
}

// 아직 활성 기수가 아니면 앱에 안 보인다. 조용히 넘어가면 "왜 안 바뀌지" 가 된다.
if (!ACTIVATE && sb) {
  const { data } = await sb.from('cohorts')
    .select('id').eq('is_active', true).limit(1).maybeSingle();
  if (data?.id && data.id !== COHORT_ID) {
    console.log(`ℹ️  활성 기수는 아직 ${data.id} 입니다 — 앱에는 ${COHORT_ID} 가 보이지 않습니다.`);
    console.log('    전환하려면 "이 기수를 활성 기수로 지정" 을 체크하고 다시 실행하세요.');
  }
}

// 이 기수의 시작일과 앞 기수. 연도를 정하고, 새 기수를 검사하고, 늦은 과제의 주인을 찾는 데 쓴다.
let ownStart = null;     // cohorts.started_at — 이미 만든 기수만 있다
let prevCohort = null;   // { id, last }
let lastCohortNo = 0;
if (sb) {
  const { data, error } = await sb.from('cohorts').select('id, started_at');
  if (error) throw new Error(`cohorts 조회 실패: ${error.message}`);
  ownStart = data.find(c => c.id === COHORT_ID)?.started_at?.slice(0, 10) ?? null;
  lastCohortNo = Math.max(0, ...data.filter(c => c.id !== COHORT_ID).map(c => cohortNo(c.id) ?? 0));
  const before = data.filter(c => cohortNo(c.id) !== null && cohortNo(c.id) < (cohortNo(COHORT_ID) ?? 0))
    .sort((x, y) => cohortNo(y.id) - cohortNo(x.id))[0];
  if (before) {
    const { data: end, error: e } = await sb.from('sessions').select('session_date')
      .eq('cohort_id', before.id).order('session_date', { ascending: false }).limit(1).maybeSingle();
    if (e) throw new Error(`${before.id} 일정 조회 실패: ${e.message}`);
    if (end) prevCohort = { id: before.id, last: end.session_date.slice(0, 10) };
  }
}

console.log(`\n\uD83C\uDFF7\uFE0F  cohort: ${COHORT_ID}`);
console.log(`\uD83D\uDD27 mode:   ${dryRun ? 'DRY RUN' : 'LIVE'}${ACTIVATE ? ' \u00B7 활성 기수로 지정' : ''}\n`);

if (gas.version < 21) {
  console.warn(`⚠️  GAS 버전이 ${gas.version}입니다. v21 이상 권장 (김밥·과제 필드 포함).\n`);
}

// ---------------------------------------------------------------- transform
// 세션 목록 (출석부 날짜 컬럼).
// GAS 가 넘긴 원본 키('9/6' 또는 '09/06')를 MM/DD 로 모으고,
// 값을 읽을 때 쓸 원본 키는 따로 기억해 둔다.
const mmddToRawKeys = new Map();
for (const r of rows) {
  for (const k of Object.keys(r)) {
    const m = k.match(SESSION_KEY_RE);
    if (!m) continue;
    const norm = `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}`;
    const list = mmddToRawKeys.get(norm) || [];
    if (!list.includes(k)) list.push(k);
    mmddToRawKeys.set(norm, list);
  }
}
const mmddKeys = orderWeeks([...mmddToRawKeys.keys()]);
const dateOf = buildSessionDates(mmddKeys, START_YEAR_ARG ? parseInt(START_YEAR_ARG, 10)
  : mmddKeys.length ? pickStartYear(mmddKeys[0], { ownStart, prevLast: prevCohort?.last, today: new Date().toISOString().slice(0, 10) })
  : null);
if (mmddKeys.length) {
  console.log(`🗓️  수업 ${dateOf.get(mmddKeys[0])} ~ ${dateOf.get(mmddKeys.at(-1))} · ${mmddKeys.length}주\n`);
}

// 한 세션의 출결 값. 표기가 섞여 원본 키가 둘일 수 있어 채워진 쪽을 택한다.
function attendanceValue(row, mmdd) {
  for (const raw of mmddToRawKeys.get(mmdd) || []) {
    const v = row[raw];
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

// 'M/d' · 'MM/dd' · '3/22' 등 표기 차이를 흡수하는 정규 키
function mmddKey(v) {
  const m = String(v ?? '').match(/(\d{1,2})[\/\.\-](\d{1,2})/);
  if (!m) return null;
  return `${String(m[1]).padStart(2,'0')}/${String(m[2]).padStart(2,'0')}`;
}

// 커리큘럼 세션인지 (김밥 탭에는 '신규', '수료자 김밥' 같은 운영용 컬럼도 섞여 있다)
// 교제·나눔 은 한 기수에 두 번 올 수 있어 '나눔2' 처럼 번호가 붙는다 (아래 '같은 이름의 주차')
const isCurriculumLabel = (norm) =>
  /^교리\d+$/.test(norm) || /^성경적대화\d+$/.test(norm) || /^(교제|나눔)\d*$/.test(norm);

// 세션명의 1순위는 출석부(DB) 의 '강의명 행' (GAS v23+).
// 김밥 탭은 인원 데이터에서 유추하는 방식이라 새 기수처럼 탭이 비면 아무것도 못 준다.
const explicitLabels = new Map();
for (const [rawKey, rawName] of Object.entries(gas.sessionLabels || {})) {
  const key = mmddKey(rawKey);
  const norm = normalizeSession(rawName);
  if (key && norm) explicitLabels.set(key, norm);
}

// 2순위: 김밥 데이터에서 MM/DD → 세션명 매핑.
// 인원마다 비어 있는 칸이 있을 수 있으므로 전원을 훑어 채운다.
const mmddToLabel = new Map();
for (const detail of Object.values(kimbapIn)) {
  for (const [rawName, info] of Object.entries(detail || {})) {
    const key = mmddKey(info?.date);
    if (!key || mmddToLabel.has(key)) continue;
    const norm = normalizeSession(rawName);
    if (norm && isCurriculumLabel(norm)) mmddToLabel.set(key, norm);
  }
}

// 커리큘럼 표준 순서 (교리1~12 → 교제·나눔 → 성경적대화1~4)
function sessionOrder(norm) {
  let m = String(norm).match(/^성경적대화(\d+)$/);
  if (m) return 200 + parseInt(m[1], 10);
  m = String(norm).match(/^교리(\d+)$/);
  if (m) return parseInt(m[1], 10);
  if (/^교제\d*$/.test(norm)) return 100;
  if (/^나눔\d*$/.test(norm)) return 101;
  return 999;
}

// 세션명 배정
//
// 김밥 탭 매핑만으로는 취약하다 (날짜 누락·운영용 컬럼 혼재).
// 커리큘럼은 고정 순서이므로 출석부 컬럼 순서를 기준으로 직접 배정하고,
// 김밥 탭에서 얻은 매핑은 '교제'·'나눔'의 위치 파악에만 쓴다.
//
// 커리큘럼: 교리1~12 → (중간에 교제·나눔이 낀 주가 있음) → 성경적대화1~4
const CURRICULUM = [
  ...Array.from({ length: DOCTRINE_COUNT }, (_, i) => `교리${i + 1}`),
  ...Array.from({ length: DIALOG_COUNT },  (_, i) => `성경적대화${i + 1}`),
];

// 김밥 탭에서 확인된 비강의 주차 (교제·나눔)
const nonClassKeys = new Set(
  [...mmddToLabel].filter(([, v]) => /^(교제|나눔)\d*$/.test(v)).map(([k]) => k)
);

if (explicitLabels.size) {
  console.log(`ℹ️  세션명 출처: 출석부(DB) 강의명 행 ${explicitLabels.size}개`);
} else if (mmddToLabel.size) {
  console.log(`ℹ️  세션명 출처: 김밥 탭 ${mmddToLabel.size}개 (출석부에 강의명 행이 없음)`);
} else {
  console.warn('⚠️  세션명 정보가 없습니다 — 출석부 강의명 행도, 김밥 탭 데이터도 없습니다.');
  console.warn('    커리큘럼 순서대로만 배정하므로, 교제·나눔 주가 끼어 있으면 라벨이 밀립니다.');
  console.warn('    출석부(DB) 의 날짜 헤더 바로 윗줄에 교리1, 교리2, 교제 … 를 적어 주세요.');
  if ((gas.version || 0) < 23) {
    console.warn(`    (강의명 행을 읽으려면 GAS v23 이상이 필요합니다. 지금 v${gas.version})`);
  }
  console.warn('');
}

const sessions = [];
let curriculumIdx = 0;
mmddKeys.forEach((k, i) => {
  let norm;
  if (explicitLabels.has(k)) {
    norm = explicitLabels.get(k);                    // 시트에 적힌 값이 최우선
    const at = CURRICULUM.indexOf(norm);
    if (at !== -1) curriculumIdx = at + 1;           // 순서 포인터를 그 다음으로 맞춘다
  } else if (nonClassKeys.has(k)) {
    norm = mmddToLabel.get(k);                       // 교제 / 나눔
  } else if (curriculumIdx < CURRICULUM.length) {
    norm = CURRICULUM[curriculumIdx++];              // 강의 순서대로 배정
  } else {
    norm = mmddToLabel.get(k) || null;               // 커리큘럼 초과분 (팬텀 컬럼 등)
  }
  sessions.push({
    cohort_id: COHORT_ID,
    session_date: dateOf.get(k),
    label: k,
    label_norm: norm,
    session_no: i + 1,
    is_class: norm ? isClassSession(norm) : false,
  });
});

// 김밥 탭 매핑과 어긋나는 곳이 있으면 알린다 (시트 구조 변경 감지)
const conflicts = sessions.filter(s => {
  if (explicitLabels.has(s.label)) return false;     // 시트에 적힌 값이 우선이므로 비교 불필요
  const fromKimbap = mmddToLabel.get(s.label);
  return fromKimbap && s.label_norm && fromKimbap !== s.label_norm;
});
if (conflicts.length) {
  console.warn(`⚠️  김밥 탭 세션명과 불일치 ${conflicts.length}건:`);
  for (const c of conflicts) {
    console.warn(`    ${c.label}: 순서기준 ${c.label_norm} / 김밥탭 ${mmddToLabel.get(c.label)}`);
  }
  console.warn('    커리큘럼 순서가 바뀌었는지 확인하세요.\n');
}

const unmapped = sessions.filter(s => !s.label_norm);
if (unmapped.length) {
  console.warn(`⚠️  커리큘럼 범위 밖 세션 ${unmapped.length}건: ${unmapped.map(s => s.label).join(', ')}`);
  console.warn('    강의 카운트에서 제외됩니다 (팬텀 컬럼일 수 있음).\n');
}

// 같은 이름의 주차 — 두 번째부터 번호를 붙인다 (나눔, 나눔2, 나눔3 …)
//
// 3기는 나눔이 11/08 · 12/13 두 번이다. 김밥은 (사람, 라벨) 로 저장되고 앱도
// 라벨로 찾으므로, 이름이 같으면 두 주차의 신청이 한 칸으로 겹친다.
// 실제로 11/08 김밥이 39개가 아니라 12/13 칸의 4개로 나왔다.
// 강의(교리N · 성경적대화N) 가 겹치는 것은 시트를 잘못 적은 것이라 경고만 한다.
//
// 번호를 붙이기 전 이름은 baseLabel 에 따로 둔다 — 세션 행에 필드를 달면
// 그대로 upsert 되어 '없는 컬럼' 으로 동기화가 죽는다.
const baseLabel = new Map();   // session → 번호 붙이기 전 라벨
{
  const seenLabel = new Map();
  const renamed = [];
  for (const s of sessions) {
    if (!s.label_norm) continue;
    baseLabel.set(s, s.label_norm);
    const n = (seenLabel.get(s.label_norm) || 0) + 1;
    seenLabel.set(s.label_norm, n);
    if (n === 1) continue;
    if (s.is_class) {
      console.warn(`⚠️  같은 강의가 두 번 적혀 있습니다: ${s.label_norm} (${s.label}) — 출석부(DB) 강의명 행을 확인하세요.`);
      continue;
    }
    s.label_norm = `${s.label_norm}${n}`;
    renamed.push(s);
  }
  if (renamed.length) {
    const firsts = sessions.filter(s => renamed.some(r => baseLabel.get(r) === s.label_norm));
    console.log(`ℹ️  같은 이름의 주차: ${[...firsts, ...renamed].map(s => `${s.label_norm}(${s.label})`).join(' · ')}`);
  }
}
// 번호 없는 '교제' · '나눔' 이 갈 곳 — 이 기수의 첫 번째 그 주차.
// 과제 폼은 '교리교육 나눔 소감문' 처럼 번호 없이 적는데 시트는 나눔1 · 나눔2 다.
// 시트도 번호 없이 '나눔' 이면 그대로 '나눔' 이 된다.
const firstNonClass = {};
for (const base of ['교제', '나눔']) {
  const hit = sessions.find(s => new RegExp(`^${base}\\d*$`).test(s.label_norm || ''));
  if (hit) firstNonClass[base] = hit.label_norm;
}

// 김밥 칸을 주차에 붙일 때 쓴다 — 이름이 같아도 날짜는 다르다
const sessionByDate = new Map(sessions.filter(s => s.session_date).map(s => [s.session_date, s]));

const classList = sessions.filter(s => s.is_class);
console.log(`ℹ️  강의 ${classList.length}개: ${classList.map(s => `${s.label}=${s.label_norm}`).join(', ')}`);
const nonClass = sessions.filter(s => s.label_norm && !s.is_class);
if (nonClass.length) {
  console.log(`ℹ️  비강의 ${nonClass.length}개: ${nonClass.map(s => `${s.label}=${s.label_norm}`).join(', ')}`);
}
console.log('');

const members = [];
const attendance = [];   // member key 기준, uuid는 이관 후 매핑
const seen = new Set();

for (const [sheetRow, r] of rows.entries()) {
  const name  = trim(r.name);
  const phone = trim(r.phone);
  if (!name) continue;
  const key = `${name}|${phone || ''}`;
  if (seen.has(key)) continue;
  seen.add(key);

  members.push({
    _key: key,
    _id: r.id,
    cohort_id: COHORT_ID,
    name,
    // unique (cohort_id, name, phone) 은 phone 이 null 이면 걸리지 않는다.
    // null 로 두면 동기화할 때마다 같은 사람의 새 행이 생긴다.
    phone: phone ?? '',
    full_phone: trim(r['연락처']),
    team: trim(r.team),
    team_no: toInt(r['no.']),
    // GAS 는 시트를 위에서 아래로 읽어 주므로 이 인덱스가 곧 시트 행 순서다.
    // 조 목록과 명단이 이 값으로 정렬된다 — 이름으로 짐작하지 않는다.
    sheet_row: sheetRow,
    location: trim(r.location),
    role: trim(r.role),
    gender: trim(r.gen),
    age: toInt(r.age),
    marital: trim(r['결혼']),
    pastor: trim(r['담당교역자']),
    telegram_ok: toBool(r.telegram),
    sms_ok: toBool(r['안내문자']),
    lunch1: trim(r['김밥1차']),
    lunch2: trim(r['김밥2차']),
    note: trim(r['.note']),
    completion: trim(r['수료']),
  });

  for (const k of mmddKeys) {
    attendance.push({
      _key: key,
      session_date: dateOf.get(k),
      status: attendanceValue(r, k),
    });
  }
}

// 김밥 신청
// 세션명 → 날짜 역매핑 (김밥 칸에 날짜가 비어 있어도 세션명으로 보완)
const labelToDate = new Map();
for (const s of sessions) {
  if (s.label_norm && s.session_date) labelToDate.set(s.label_norm, s.session_date);
}

const kimbapRows = [];
const kimbapOpsLabels = new Set();   // '신규', '수료자 김밥' 등 운영용
const kimbapExtraLabels = new Set(); // 커리큘럼이지만 출석부에 없는 것
for (const [gasId, detail] of Object.entries(kimbapIn)) {
  for (const [rawName, info] of Object.entries(detail || {})) {
    let norm = normalizeSession(rawName);
    if (!norm) continue;
    // 칸의 날짜가 같은 이름의 주차를 가리키면 그 주차의 라벨을 쓴다 ('나눔' → 12/13 이면 '나눔2').
    // 이름이 다르면(신규 · 수료자 김밥 같은 운영용 칸) 날짜가 겹쳐도 건드리지 않는다.
    const key = mmddKey(info?.date);
    const at = key && sessionByDate.get(dateOf.get(key));
    // 번호는 빼고 비교한다 — 김밥 탭이 '나눔', 출석부가 '나눔1' 처럼 달리 적혀도 같은 주차다
    const bare = (l) => String(l || '').replace(/^(교제|나눔)\d*$/, '$1');
    if (at && bare(baseLabel.get(at)) === bare(norm)) norm = at.label_norm;
    if (!isCurriculumLabel(norm)) { kimbapOpsLabels.add(norm); }
    else if (!labelToDate.has(norm)) { kimbapExtraLabels.add(norm); }
    const date = (key && dateOf.get(key)) || labelToDate.get(norm) || null;
    kimbapRows.push({
      _gasId: gasId,
      cohort_id: COHORT_ID,
      session_label: norm,
      session_date: date,
      applied: info?.applied === 1,
    });
  }
}

if (kimbapOpsLabels.size) {
  console.log(`ℹ️  김밥 운영용 항목 ${kimbapOpsLabels.size}종 (강의 아님, 신청 기록은 보존): ${[...kimbapOpsLabels].join(', ')}`);
}
if (kimbapExtraLabels.size) {
  console.warn(`⚠️  출석부에 없는 커리큘럼 세션 ${kimbapExtraLabels.size}종: ${[...kimbapExtraLabels].join(', ')}`);
  console.warn('    김밥 탭에만 있는 세션입니다. 확인이 필요합니다.\n');
}

// 과제 제출
// 같은 사람이 같은 강의·유형으로 여러 번 제출할 수 있다 (재제출·수정 제출).
// upsert 키가 (member_id, session_label, type) 이므로 최신 1건만 남긴다.
//
// 과제 탭은 폼 응답이 계속 쌓이는 곳이라 지난 기수 응답이 남아 있기 쉽다.
// 이어 듣는 사람은 ID(이름+전화)가 같아 지난 기수 응답도 그대로 붙는다. 버리지 않고
// **어느 기수에 낸 것인지** 를 cohort_id 에 적는다. 이미 수료하고 다시 듣는 분은 이번 기수에
// 낸 것만 세므로(views.sql 의 v_creditable_homework) 이 값이 판정을 정한다.
const cohortStart = sessions[0]?.session_date || null;

// 어느 기수에 낸 것인지 가르는 기준은 '첫 수업 7일 전' 이다.
//
// 과제는 강의 전에 미리 내는 것이 기본이고 사후 제출도 된다.
// 그래서 '이 기수 첫 강의' 나 '아직 안 한 강의' 로는 가를 수 없다.
//   4기 첫 강의 01/03 → 12/27 부터 낸 것은 4기
//
// 한때 '시작하는 달의 1일' 이었다. 1월 3일에 시작하는 4기는 12월 30일에 낸 교리1 이 3기 것이 된다
// (2026-12-30 에 실제로 두 건). 3기까지는 어느 쪽으로 해도 같다.
// ⚠️ gas/homeworkToAttendance.js 의 HTA_EARLY_DAYS 와 같은 값이다 — 같이 고친다.
const HOMEWORK_EARLY_DAYS = 7;

// 이 날짜 **뒤** 에 낸 것부터 그 기수다. 다르게 잡아야 하면 --homework-since 로 지정한다.
function homeworkBoundary(firstClass) {
  const d = new Date(String(firstClass).slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - HOMEWORK_EARLY_DAYS - 1);
  return d.toISOString().slice(0, 10);
}
const homeworkCutoff = getArg('homework-since')
  || (cohortStart ? homeworkBoundary(cohortStart) : null);

// 기수 경계표. 제출 시각으로 '어느 기수 것인지' 를 정하는 데 쓴다.
//
// 기준일이 오래 두 가지 일을 겸했다 — ① 어느 기수 것으로 적을까,
// ② 저장할까 말까. ②가 문제였다. 지난 기수 제출을 통째로 버리는 바람에
// 4~6월에 낸 10건이 어느 기수 DB 에도 없어 화면에서 사라졌다 (한 참가자의 일).
// 낸 것은 사실이므로 버리지 않는다. 기수만 가려 적는다.
const cohortBounds = [];
if (sb) {
  const { data } = await sb.from('cohorts').select('id, started_at');
  for (const c of (data || [])) {
    if (c.started_at && c.id !== COHORT_ID) cohortBounds.push({ id: c.id, boundary: homeworkBoundary(c.started_at) });
  }
}
// 이 기수는 시트의 일정으로 넣는다. 새 기수를 처음 만들 때는 cohorts 에 아직 줄이 없어,
// DB 만 보면 첫 동기화에서 이번 기수 과제가 전부 앞 기수 것으로 적힌다.
if (homeworkCutoff) cohortBounds.push({ id: COHORT_ID, boundary: homeworkCutoff });
cohortBounds.sort((a, b) => (a.boundary < b.boundary ? -1 : 1));
const knownCohorts = new Set([...cohortBounds.map(c => c.id), COHORT_ID]);

// 제출일이 속한 기수.
// 모든 기수보다 이르면 가장 오래된 기수로 적는다.
// cohort_id 가 not null + references cohorts(id) 라 빈 값을 못 쓰고,
// 없는 기수 이름을 적으면 외래키에 걸려 배치 전체가 실패한다.
function cohortOf(iso) {
  if (!cohortBounds.length) return COHORT_ID;
  const d = String(iso).slice(0, 10);
  let hit = null;
  for (const c of cohortBounds) if (c.boundary < d) hit = c;   // 오름차순 — 마지막이 가장 늦다
  return hit ? hit.id : cohortBounds[0].id;
}

if (homeworkCutoff) {
  const src = getArg('homework-since') ? '직접 지정' : `첫 수업 ${HOMEWORK_EARLY_DAYS}일 전부터`;
  console.log(`ℹ️  과제 기준일: ${homeworkCutoff} (${src}). 그 뒤 제출은 이 기수 것으로 적는다`);
} else {
  console.warn('⚠️  세션이 없어 과제를 제출 시각으로 거르지 않습니다.\n');
}

// 제출 시각 칸 해석
//   '2026-08-05 18:39'  → 날짜. 기준일과 비교한다
//   '3기'                → 기수 표기. 오프라인·사후 제출을 손으로 적을 때 쓴다
//   빈 값 · 알 수 없는 값 → 판별 불가
//
// new Date('3기').toISOString() 은 예외를 던지므로 반드시 여기서 걸러야 한다.
// 숫자만으로 적은 날짜 — '261011'(YYMMDD) · '20261011'(YYYYMMDD).
//
// 과제 탭에 손으로 넣는 사람이 이렇게 적는다. 한때 못 읽는 값으로만 다뤄서
// 2026-11 에 203건의 날짜가 비어 있었다 (기수 판정·정렬이 흐려진다).
// 정확히 6자리·8자리이고 실제로 있는 날일 때만 읽는다 — 2/30 이나 달 13 같은
// 것은 지금처럼 '못 읽음'. YY 는 20~39 만 (2020~2039년).
// 날짜만 있으므로 KST 정오로 둔다. UTC 로 옮겨도 달력 날짜가 넘어가지 않는다.
// ⚠️ gas/checkHomeworkIds.js 의 chkReadWhen_ 과 같은 규칙이다 — 같이 고친다.
function readDigitsDate(v) {
  let m = v.match(/^(\d{2})(\d{2})(\d{2})$/);
  let y;
  if (m) {
    y = 2000 + Number(m[1]);
    if (y < 2020 || y > 2039) return null;
  } else {
    m = v.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return null;
    y = Number(m[1]);
    if (y < 2000 || y > 2100) return null;
  }
  const mo = Number(m[2]), d = Number(m[3]);
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return new Date(`${y}-${pad(mo)}-${pad(d)}T12:00:00+09:00`).toISOString();
}

function readSubmittedAt(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return { kind: 'none' };
  const tag = v.match(/^(\d+)\s*기$/);
  if (tag) return { kind: 'cohort', cohort: `${tag[1]}기` };
  // 숫자만이면 여기서 끝낸다 — 아래 Date.parse 는 '260920' 을 연도 260920 으로 읽는다
  if (/^\d+$/.test(v)) {
    const iso = readDigitsDate(v);
    return iso ? { kind: 'date', iso } : { kind: 'unparsed', raw: v };
  }
  const t = Date.parse(v);
  if (Number.isNaN(t)) return { kind: 'unparsed', raw: v };

  // Date.parse 는 너무 관대하다. '260920' (YYMMDD 로 적은 것)을 NaN 이 아니라
  // **연도 260920** 으로 읽는다 → '+260920-01-01T00:00:00.000Z'.
  // Postgres 는 그 값을 거부하고(time zone displacement out of range),
  // 그 한 칸이 동기화 **전체**를 죽인다. 2026-09-21~28 에 8일간 그랬다.
  //
  // 읽을 수 없는 날짜는 '날짜가 없는 것' 과 같이 다룬다 — 행은 그대로 넣고
  // submitted_at 만 비운다. 낸 사실은 잃지 않으면서 동기화가 죽지 않는다.
  // 원문은 아래 로그에 찍히므로 시트에서 찾아 고칠 수 있다.
  const d = new Date(t);
  const year = d.getUTCFullYear();
  if (year < 2000 || year > 2100) return { kind: 'unparsed', raw: v };

  return { kind: 'date', iso: d.toISOString() };
}

const homeworkByKey = new Map();
let homeworkDupes = 0;
let homeworkPrior = 0;      // 지난 기수 것으로 적은 수 (버리지 않는다)
let homeworkUnknownTag = 0; // 제출 시각에 모르는 기수가 적힌 수
const homeworkPriorBy = new Map();
let homeworkNoDate = 0;
let homeworkTagged = 0;
const homeworkNoDateSample = new Set();
for (const [gasId, list] of Object.entries(homeworkIn)) {
  for (const h of (list || [])) {
    let norm = normalizeSession(h.session);
    if (!norm) continue;
    if (firstNonClass[norm]) norm = firstNonClass[norm];   // '나눔' → '나눔1'
    const ts = readSubmittedAt(h.submittedAt);
    const row = {
      _gasId: gasId,
      cohort_id: COHORT_ID,
      session_label: norm,
      session_raw: trim(h.session),
      type: trim(h.type),
      url: trim(h.url),
      submitted_at: ts.kind === 'date' ? ts.iso : null,
    };
    if (ts.kind === 'cohort') {
      // 기수를 직접 적어 둔 건 — 날짜보다 확실하다.
      // 다만 cohorts 에 없는 이름이면 외래키에 걸리므로 이 기수로 둔다.
      if (knownCohorts.has(ts.cohort)) {
        row.cohort_id = ts.cohort;
        if (ts.cohort === COHORT_ID) homeworkTagged++;
      } else {
        // cohorts 에 없는 이름 — 외래키에 걸리므로 이 기수로 두고 숫자만 남긴다
        homeworkUnknownTag++;
      }
    } else if (ts.kind === 'date') {
      row.cohort_id = cohortOf(ts.iso);
    } else {
      // 제출 시각이 없는 행 = 수기(오프라인) 제출을 담당자가 손으로 옮겨 적은 것.
      // 폼 응답에는 타임스탬프가 자동으로 붙으므로, 날짜가 없다는 것은 곧
      // 사람이 입력했다는 뜻이다.
      //
      // 한때 이걸 '어느 기수 것인지 가릴 수 없는 행' 으로 보고 버렸다. 그런데
      // 출처는 오히려 분명하다 — 담당자가 실물을 받고 적은 것이다. 버리는 바람에
      // 정작 챙겨야 할 오프라인 제출이 조용히 사라지고 있었다. 이제 그대로 넣는다.
      //
      // 어느 기수 것인지는 알 수 없어 이 기수로 적는다. 지난 기수 것이면 시트의 그 칸에
      // '3기' 라고 적는다 — 기수를 바꾸기 전에 해 두지 않으면 새 기수 것이 된다.
      // 이번 기수 명단에 없는 사람은 아래에서 uuid 를 못 찾아 어차피 떨어진다.
      //
      // 건수는 계속 센다 — 손입력이 갑자기 수백 건 늘면 잘못 붙여넣은 것이라
      // 숫자가 보여야 알아챈다.
      homeworkNoDate++;
      // 예시에는 적힌 값만 남긴다 — 이 로그는 공개 저장소의 Actions 로그다.
      // 누구의 것인지는 시트 메뉴 PLC → 과제 아이디 점검 이 '과제ID점검' 탭에 적는다.
      if (ts.raw && homeworkNoDateSample.size < 5) {
        homeworkNoDateSample.add(`${norm} ("${ts.raw}")`);
      }
    }

    if (row.cohort_id !== COHORT_ID) {
      homeworkPrior++;
      homeworkPriorBy.set(row.cohort_id, (homeworkPriorBy.get(row.cohort_id) || 0) + 1);
    }

    const key = `${gasId}|${norm}|${row.type ?? ''}`;
    const prev = homeworkByKey.get(key);
    if (!prev) { homeworkByKey.set(key, row); continue; }
    homeworkDupes++;
    // 늦은 기수의 것 → 제출 시각이 늦은 것 (시각 없으면 나중에 나온 것). 기수를 먼저 보는 이유:
    // 이번 기수에 받아 손으로 적은 것(시각 없음)이 지난 기수의 폼 응답에 밀리면, 다시 듣는 분은 안 낸 것이 된다
    const prevNo = cohortNo(prev.cohort_id) ?? 0, curNo = cohortNo(row.cohort_id) ?? 0;
    if (curNo !== prevNo) { if (curNo > prevNo) homeworkByKey.set(key, row); continue; }
    const prevAt = prev.submitted_at ? Date.parse(prev.submitted_at) : -Infinity;
    const curAt  = row.submitted_at  ? Date.parse(row.submitted_at)  : -Infinity;
    if (curAt >= prevAt) homeworkByKey.set(key, row);
  }
}
const homeworkRows = [...homeworkByKey.values()];
if (homeworkDupes) {
  console.log(`ℹ️  과제 중복 제출 ${homeworkDupes}건 → 최신 제출만 반영`);
}
if (homeworkPrior) {
  const by = [...homeworkPriorBy.entries()].map(([c, n]) => `${c} ${n}건`).join(' · ');
  console.log(`ℹ️  지난 기수로 적은 과제 ${homeworkPrior}건 (${by})`);
  console.log('    버리지 않는다 — 낸 것은 사실이고, 화면에도 보여야 한다.');
  console.log('    보충 인정은 결석 주차에만 붙고 3회를 넘으면 관리자확인으로 간다.');
}
if (homeworkUnknownTag) {
  console.log(`⚠️  제출 시각 칸에 cohorts 에 없는 기수가 적힌 과제 ${homeworkUnknownTag}건 —`);
  console.log(`    ${COHORT_ID} 것으로 적었습니다. 오타이거나 그 기수를 아직 안 만든 것입니다.`);
}
if (homeworkTagged) {
  console.log(`ℹ️  제출 시각 칸에 '${COHORT_ID}' 라고 적힌 과제 ${homeworkTagged}건 반영 (오프라인·사후 제출)`);
}
if (homeworkNoDate) {
  // 손입력(오프라인 제출)이다. 반영하되 건수는 남긴다 —
  // 갑자기 수백 건으로 뛰면 시트에 잘못 붙여넣은 것이므로 숫자가 보여야 안다.
  console.log(`ℹ️  제출 시각이 없거나 읽을 수 없는 과제 ${homeworkNoDate}건 반영`);
  console.log('    (수기 입력이거나, 날짜 칸에 이상한 값이 들어간 것입니다.');
  console.log("     예시에 원문이 따옴표로 붙습니다. '261011' 같은 6자리는 이제 날짜로 읽습니다)");
  if (homeworkNoDateSample.size) console.log(`    예: ${[...homeworkNoDateSample].join(' / ')}`);
  console.log('    누구의 것인지는 시트 메뉴 PLC → 과제 아이디 점검 (과제ID점검 탭)');
}

// 아직 하지 않은 강의에 찍힌 값. 시트만 보면 알 수 있으므로 uuid 가 필요 없다 —
// 그래서 dry-run(아직 members 를 안 썼다)에서도 그대로 부를 수 있다.
//
// 지우던 시절에는 이 숫자가 '지운 개수' 였다. 이제는 '그대로 들어갈 개수' 라
// 성격이 정반대다. 시트를 안 비우고 돌리면 지난 기수 찌꺼기가 통째로 들어오고
// 곧바로 과제 안내까지 나가므로, 이 로그가 유일하게 남은 안전망이다.
const todayIso = new Date().toISOString().slice(0, 10);

function futureMarkSummary(rows) {
  const n = { O: 0, X: 0, '과제': 0 };
  // 예시는 주차별 칸 수로 — 이름을 적으면 공개 로그에 남는다
  const byWeek = new Map();
  for (const a of rows) {
    if (!(a.session_date > todayIso)) continue;
    const st = String(a.status ?? '').trim();
    const k = st.toUpperCase() === 'O' ? 'O' : (st === 'X' || st === '과제' ? st : null);
    if (!k) continue;                       // ◎ · - · 빈칸은 볼 것 없다
    n[k]++;
    const wk = toMMDD(a.session_date) || a.session_date;
    byWeek.set(wk, (byWeek.get(wk) || 0) + 1);
  }
  const sample = [...byWeek].map(([wk, c]) => `${wk} ${c}칸`);
  return { ...n, total: n.O + n.X + n['과제'], sample };
}

function printFutureMarks(sum) {
  if (!sum.total) return;
  console.log(`   미래 주차 표시: ◎ 로 옮길 O ${sum.O}개 · 그대로 넣을 X ${sum.X}개 · 과제 ${sum['과제']}개`);
  console.log(`      주차별: ${sum.sample.join(' / ')}`);
  console.log('      ⚠️ 이어 듣는 분의 지난 기수 기록이 맞는지 보세요.');
  console.log('         새로 오는 분 칸이 여기 있으면 시트를 안 비운 것입니다.');
}

console.log('📊 변환 결과');
console.log(`   sessions   ${sessions.length} (실제 강의 ${sessions.filter(s => s.is_class).length})`);
console.log(`   members    ${members.length}`);
console.log(`   attendance ${attendance.length}`);
console.log(`   kimbap     ${kimbapRows.length} (신청 ${kimbapRows.filter(k => k.applied).length})`);
console.log(`   homework   ${homeworkRows.length}\n`);

// ---------------------------------------------------------------- 기수 검사
// 시트가 정말 이 기수의 시트인지, 쓰기 전에 DB 와 맞대 본다.
//
// 2기 시트를 3기로 고쳐 가던 중 동기화가 돌아 3기 일정 · 주차 이름 · 18명이 2기 DB 에
// 들어간 일이 있다 (supabase/fix_cohort2_leak.sql). 그때 세 가지가 동시에 어긋났다 —
// 없던 날짜가 붙었고, 있던 날짜의 이름이 '교리1~6' 으로 되감겼고, 명단이 바뀌었다.
// 그 셋을 본다. 처음 만드는 기수(DB 에 일정 · 명단이 없음)는 맞대 볼 것이 없으므로
// 일정 자체를 본다 (newCohortIssues — 요일 · 강의 16개 · 기수 번호 · 앞 기수와 겹침).
const runCohortCheck = async () => {
  if (!sb) {
    console.log('ℹ️  기수 검사 건너뜀 — DB 키가 없습니다 (dry-run).');
    return;
  }
  const [{ data: dbSessions, error: e1 }, { data: dbActive, error: e2 }] = await Promise.all([
    sb.from('sessions').select('session_date, label_norm').eq('cohort_id', COHORT_ID),
    sb.from('members').select('name, phone').eq('cohort_id', COHORT_ID).eq('status', 'active'),
  ]);
  if (e1 || e2) throw new Error(`기수 검사용 조회 실패: ${(e1 || e2).message}`);

  const isNew = !(dbSessions || []).length && !(dbActive || []).length;
  const issues = isNew
    ? newCohortIssues({ id: COHORT_ID, sessions, curriculum: CURRICULUM, lastNo: lastCohortNo,
                        prev: prevCohort, activate: ACTIVATE, today: todayIso })
    : cohortCheckIssues({
        sheetSessions: sessions,
        dbSessions: dbSessions || [],
        sheetKeys: new Set(members.map(m => `${m.name}|${m.phone || ''}`)),
        dbActive: dbActive || [],
      });
  if (!issues.length) {
    console.log(isNew
      ? `ℹ️  새 기수 검사 통과 — ${COHORT_ID} · 모두 일요일 · 강의 ${CURRICULUM.length}개` +
        (prevCohort ? ` · ${prevCohort.id} 마지막 수업 ${prevCohort.last} 다음\n` : '\n')
      : `ℹ️  기수 검사 통과 — 시트가 ${COHORT_ID} DB 와 맞습니다.\n`);
    return;
  }

  console.error(isNew
    ? `\n❌ ${COHORT_ID} 를 새로 만들기 전에 고칠 것이 있습니다.`
    : `\n❌ 시트가 ${COHORT_ID} DB 와 크게 어긋납니다 — 다른 기수의 시트이거나, 시트를 고치는 중일 수 있습니다.`);
  for (const i of issues) console.error(`   · ${i.msg}`);
  if (SKIP_COHORT_CHECK) {
    console.warn('   ⚠️ --skip-cohort-check 로 검사를 건너뛰고 그대로 진행합니다.\n');
    return;
  }
  console.error('');
  console.error(isNew
    ? '   아무것도 쓰지 않고 멈춥니다. 위에 적힌 것이 모두 맞다면 (주일이 아닌 수업이 있는 등)'
    : '   아무것도 쓰지 않고 멈춥니다. 시트가 맞다면(일정을 통째로 바꿨거나 명단을 크게 정리한 날)');
  // 시트 메뉴(switchCohort.js swcAppWatch_)는 '기수 검사 건너뛰기' 라는 말로 이 검사에 걸린 것을 알아본다. 이 말을 바꾸면 같이 고친다
  console.error("   시트 메뉴 PLC → 기수 전환 → 4번 을 누르면 그대로 넣을지 묻습니다 (Actions 에서는 '기수 검사 건너뛰기' 를 체크).");
  if (dryRun) {
    console.error('   (dry-run 이라 원래도 쓰지 않습니다 — 실제 실행이었다면 여기서 멈췄습니다)\n');
    return;
  }
  // 관리자 화면에도 띄운다. 이 기수 행의 경고 칸만 고친다 — 명단 · 출결은 건드리지 않는다.
  await sb.from('cohorts')
    .update({ sync_warnings: issues.map(i => `cohort-check:${i.code}`) })
    .eq('id', COHORT_ID);
  process.exit(1);
};
await runCohortCheck();

if (dryRun) {
  console.log('🔍 DRY RUN — write 없음\n');
  // 샘플에서 사람을 가리키는 값은 가린다 — dry-run 도 Actions 에서 돌면 공개 로그다
  const mask = (o) => {
    const out = { ...o };
    for (const k of ['_key', '_id', '_gasId', 'name', 'phone', 'full_phone', 'marital', 'age', 'note']) {
      if (k in out) out[k] = out[k] == null || out[k] === '' ? out[k] : '…';
    }
    return out;
  };
  console.log('관리자 화면 경고 (dry-run 이라 기록 안 함):', syncWarnings.length ? syncWarnings.join(', ') : '없음');
  console.log('sessions 샘플:', sessions.slice(0, 3));
  console.log('member 샘플:', mask(members[0] || {}));
  console.log('kimbap 샘플:', kimbapRows.slice(0, 2).map(mask));
  console.log('homework 샘플:', homeworkRows.slice(0, 2).map(mask));
  // 출석은 --import-attendance 를 켤 때만 들어가지만, 그때 무엇이 들어갈지는
  // 여기서 미리 봐야 한다. 실제 실행은 되돌릴 수 없다.
  printFutureMarks(futureMarkSummary(attendance));
  process.exit(0);
}

// ---------------------------------------------------------------- upsert

async function upsert(table, data, onConflict) {
  if (!data.length) return [];

  // 같은 배치에 conflict 키가 중복되면 Postgres가 거부한다
  // ("ON CONFLICT DO UPDATE command cannot affect row a second time").
  // 뒤에 오는 행을 최신으로 보고 앞의 것을 덮어쓴다.
  if (onConflict) {
    const cols = onConflict.split(',').map(c => c.trim());
    const byKey = new Map();
    for (const row of data) byKey.set(cols.map(c => row[c] ?? '').join('||'), row);
    if (byKey.size !== data.length) {
      console.log(`   ℹ️ ${table}: 배치 내 중복 ${data.length - byKey.size}건 제거`);
      data = [...byKey.values()];
    }
  }

  const out = [];
  for (let i = 0; i < data.length; i += 500) {
    const batch = data.slice(i, i + 500);
    const { data: ret, error } = await sb.from(table).upsert(batch, { onConflict }).select();
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...(ret || []));
  }
  return out;
}

// 표 전체를 1000행씩 (Supabase 는 한 번에 1000행까지만 준다)
async function selectAll(table, cols) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(cols).order('id').range(from, from + 999);
    if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

console.log('▶ cohorts');
// is_active 는 --activate 일 때만 건드린다.
// 매일 도는 동기화가 활성 기수를 되돌려 놓으면 기수 전환이 무너진다.
const cohortRow = {
  id: COHORT_ID, name: COHORT_ID,
  started_at: sessions[0]?.session_date ?? null,
};
if (ACTIVATE) cohortRow.is_active = true;
await upsert('cohorts', [cohortRow], 'id');

if (ACTIVATE) {
  const { error } = await sb.from('cohorts')
    .update({ is_active: false, archived_at: new Date().toISOString() })
    .neq('id', COHORT_ID).eq('is_active', true);
  if (error) throw new Error(`활성 기수 전환 실패: ${error.message}`);
  console.log(`   ${COHORT_ID} → 활성 기수 (나머지 기수는 비활성)`);
}

console.log('▶ sessions');
await upsert('sessions', sessions, 'cohort_id,session_date');

console.log('▶ members');
const savedMembers = await upsert(
  'members',
  members.map(({ _key, _id, ...m }) => m).map(m => ({ ...m, status: 'active' })),
  'cohort_id,name,phone'
);

// 시트에 없는데 DB 에만 남아 있는 세션
//
// 기수 일정이 바뀌거나 다른 기수 시트가 잘못 들어오면 세션이 쌓인다.
// 지우면 그 날짜의 출결도 함께 사라지므로 자동으로 처리하지 않고 알리기만 한다.
{
  const sheetDates = new Set(sessions.map(s => s.session_date));
  const { data: dbSessions } = await sb
    .from('sessions').select('session_date,label_norm')
    .eq('cohort_id', COHORT_ID);
  const orphan = (dbSessions || []).filter(s => !sheetDates.has(s.session_date));
  if (orphan.length) {
    console.warn(`⚠️  시트에 없는 세션이 DB 에 ${orphan.length}개 남아 있습니다:`);
    console.warn('    ' + orphan.map(s => `${s.session_date}(${s.label_norm || '?'})`).join(', '));
    console.warn('    일정이 바뀐 것이면 그대로 두시고,');
    console.warn('    다른 기수가 잘못 들어온 것이면 SQL 로 정리해야 합니다.\n');
  }
}

// 시트에서 사라진 인원 처리
// 매주 수료·하차가 발생하므로 DB에만 남은 사람을 표시해야 한다.
// 삭제하지 않고 status만 바꿔 이력(출석·과제)을 보존한다.
{
  const sheetKeys = new Set(members.map(m => `${m.name}|${m.phone || ''}`));
  const { data: dbMembers, error } = await sb
    .from('members')
    .select('id, name, phone, status, team')
    .eq('cohort_id', COHORT_ID);
  if (error) throw new Error(`members 조회 실패: ${error.message}`);

  const gone = (dbMembers || []).filter(
    m => m.status === 'active' && !sheetKeys.has(`${m.name}|${m.phone || ''}`)
  );
  if (gone.length) {
    const { error: upErr } = await sb
      .from('members')
      .update({ status: 'inactive' })
      .in('id', gone.map(m => m.id));
    if (upErr) throw new Error(`inactive 처리 실패: ${upErr.message}`);
    // 이름은 적지 않는다 — 공개 로그다. 누가 빠졌는지는 시트에서 보인다.
    console.log(`   시트에서 빠진 ${gone.length}명 → status=inactive (조: ${[...new Set(gone.map(m => m.team || '-'))].join(', ')})`);
  }

  // 다시 시트에 나타난 사람은 위 upsert에서 status='active'로 복귀됨
}
const keyToUuid = new Map();
// 아이디 정형화 — GAS 의 plcNormalizeId_ 와 같은 규칙이어야 한다.
//
// 아이디는 '이름 + 전화 뒷 4자리' 이고, 손입력·폼 응답이 섞여 들어와
// 띄어쓰기·괄호·하이픈·전각 숫자가 제각각 붙는다.
// 맞추는 양쪽을 같은 규칙으로 다듬지 않으면 짝이 안 맞아 조용히 버려진다.
function normalizeId(v) {
  return String(v ?? '')
    .normalize('NFC')   // 자모가 풀린 채로 오면 한 글자로 (맥에서 낸 폼)
    .replace(/[\uFF10-\uFF19]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0))
    .replace(/[^0-9A-Za-z\uAC00-\uD7A3]/g, '');
}

const gasIdToUuid = new Map();
for (const m of savedMembers) {
  keyToUuid.set(`${m.name}|${m.phone || ''}`, m.id);
  gasIdToUuid.set(normalizeId(`${m.name}${m.phone || ''}`), m.id);
}
console.log(`   ${savedMembers.length}명`);

// 짝을 못 찾은 인원은 **건수만** 적는다.
//
// 이 로그는 공개 저장소의 Actions 로그라 누구나 본다. 한때 이름+전화뒷4 를
// 12명씩 그대로 적었다. 누구를 고쳐야 하는지는 이름을 봐도 되는 곳 —
// 시트 메뉴 PLC → 과제 아이디 점검('과제ID점검' 탭) — 이 알려 준다.
const SKIP_HINT = '      누구인지는 시트 메뉴 PLC → 과제 아이디 점검 (과제ID점검 탭) 에서 봅니다.';

console.log('▶ attendance');

const attRows = attendance
  .map(a => {
    const uuid = keyToUuid.get(a._key);
    if (!uuid) return null;
    const st = String(a.status ?? '').trim();

    // 아직 하지 않은 강의에 값이 있으면 그것은 지난 기수의 기록이다. 지우지 않는다.
    //
    // 지난 기수 중간부터 들은 사람은 새 기수 기준으로 앞 주차를 이미 들었고,
    // 못 들은 주차도 있다. 그 기록이 있어야 지금 무엇을 메워야 하는지 알 수 있다.
    //
    //   X    지난 기수에 못 들은 주차 — 지금 과제·소감문으로 메울 수 있어야 한다
    //   과제  지난 기수에 결석했지만 메운 주차 — 보충 횟수로 세야 한다
    //   ◎ -  원래부터 미래 주차에도 정당하다
    //
    // O 만 옮긴다. 아직 하지 않은 수업에 '출석' 이 있을 수는 없으니,
    // 지난 기수에 들었다는 뜻이다 — ◎ 로 적어야 언제부터 들었는지가 드러난다.
    //
    // 한때는 이 셋을 전부 빈칸으로 지웠다. 3기 초기 동기화 때 지난 기수 결석
    // 49개가 넘어와 결석 수가 부풀려진 일 때문인데(fix_future_x.sql),
    // 그러면 이어 듣는 사람의 근거까지 같이 지워진다. 지우는 대신 아래에서
    // 크게 보고한다 — 시트를 안 비우고 돌렸다면 그 로그에서 보인다.
    //
    // ⚠️ 이 변환은 기수 첫 구축(IMPORT_ATTENDANCE)에서만 한다.
    //    평소 경로에도 걸면 10분 트리거와 10분마다 서로 되돌린다 —
    //    트리거는 PLC_PUSH_ALLOWED 대로 O 를 O 로 올리기 때문이다
    //    (gas/dbPull.js). 어차피 이 변환이 필요한 자리는
    //    지난 기수 시트를 옮겨 담는 첫 구축뿐이다 (COHORT_SWITCH.md 2·3단계).
    if (IMPORT_ATTENDANCE && a.session_date > todayIso && st.toUpperCase() === 'O') {
      return { member_id: uuid, session_date: a.session_date, status: '◎' };
    }
    return { member_id: uuid, session_date: a.session_date, status: st };
  })
  .filter(Boolean);

// 출석은 늘 가져온다. --import-attendance 는 '가져올까' 가 아니라
// **'빈칸까지 덮어쓸까'** 를 정하는 스위치다.
//
// 평소에 빈칸을 보내면 안 되는 이유: 시트에서 아직 안 찍은 칸이 앱이 기록한
// 출석을 덮어 지운다. 그래서 오래 출석을 통째로 잠가 뒀는데, 그러느라 ⟳ 가
// 출석을 못 가져왔다. 빈칸만 빼면 지울 일이 없으므로 상시로 켤 수 있다.
//
// 빼도 잃는 것이 없다 — v_attendance_summary 가 coalesce(a.status,'') 로 읽어
// **행이 없는 것과 '' 인 행은 판정에서 완전히 같다** (views.sql).
// 시트가 DB 보다 낡을 수도 없다. doPost 가 ① 시트(원본) → ② DB 순서로 쓴다.
//
// 지우기는 10분 트리거(pushAttendanceToDb)만 할 수 있다. 그쪽은 DB 값과 비교해
// 차이만 올리므로 '비웠다' 는 뜻을 담아 보낼 수 있다. 둘은 대체 관계가 아니다 —
// 동기화는 즉시성, 트리거는 지우기와 자가 치유다.
const attWrite = IMPORT_ATTENDANCE
  ? attRows
  : attRows.filter(a => String(a.status ?? '').trim() !== '');

await upsert('attendance', attWrite, 'member_id,session_date');

if (IMPORT_ATTENDANCE) {
  console.log(`   ${attWrite.length}건 (빈칸 포함, 시트 값으로 통째로 덮어씀)`);
  printFutureMarks(futureMarkSummary(attendance));
} else {
  const blanks = attRows.length - attWrite.length;
  console.log(`   ${attWrite.length}건 반영` +
              (blanks ? ` (빈칸 ${blanks}칸은 보내지 않았습니다 — 지우기는 10분 트리거가 합니다)` : ''));
}

// '김밥' 탭의 신청이 DB 보다 크게 줄었으면 넣지 않는다 — 다음 기수 준비로 '교육및김밥' 을 비웠거나
// 수식이 깨진 것이다. 그대로 넣으면 지금 기수의 신청 기록이 통째로 '안 먹음' 이 된다.
// 비울 때 다음 기수 응답은 남기므로 '하나도 없을 때' 만 보면 놓친다. 탭에 있는 사람끼리만 견준다 —
// 수료자는 출석부에서 옮겨져 탭에서 빠지는데, 그것까지 줄어든 것으로 세면 안 된다.
if (kimbapRows.length) {
  console.log('▶ kimbap_signups');
  const kbSkipped = new Set();
  const kb = kimbapRows
    .map(({ _gasId, ...k }) => {
      const uuid = gasIdToUuid.get(normalizeId(_gasId));
      if (!uuid) { kbSkipped.add(_gasId); return null; }
      return { ...k, member_id: uuid };
    })
    .filter(Boolean);

  const here = new Set(kb.map(k => k.member_id));
  const now = kb.filter(k => k.applied).length;
  let before = 0;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('kimbap_signups').select('member_id')
      .eq('cohort_id', COHORT_ID).eq('applied', true)
      .order('member_id').order('session_label').range(from, from + 999);
    if (error) throw new Error(`kimbap_signups: ${error.message}`);
    before += data.filter(r => here.has(r.member_id)).length;
    if (data.length < 1000) break;
  }
  if (before > 0 && (now === 0 || (before >= 30 && now * 2 < before))) {
    // 수업이 다 끝난 기수면 다음 기수를 준비하는 때다. 날마다 붉게 띄울 일이 아니다
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const over = !sessions.some(x => x.session_date >= today);
    if (!over) syncWarnings.push('kimbap:empty');
    console.log(`${over ? 'ℹ️ ' : '⚠️ '} '김밥' 탭의 신청이 ${now}건뿐입니다 (같은 사람들이 DB 에는 ${before}건) — 김밥은 이번에 넣지 않습니다.`);
  } else {
    await upsert('kimbap_signups', kb, 'member_id,session_label');
    console.log(`   ${kb.length}건`);
  }
  if (kbSkipped.size) {
    console.log(`   ⚠️ 명단에 없는 ${kbSkipped.size}명 무시 (김밥 탭 아이디가 출석부와 다름)`);
  }
}

// 온라인 → 현장 (GAS v42~). 시트 '온라인현장' 탭이 원본이라 통째로 맞춘다 — 지운 칸은 DB 에서도 지운다.
// 탭이 없거나 못 읽었으면(null) 아무것도 하지 않는다. 읽는 사이에 앱이 저장한 줄은 DB 함수가 지킨다.
if (Array.isArray(gas.onsite)) {
  console.log('▶ onsite_hosts · onsite_visits');
  const squash = (v) => String(v || '').replace(/\s/g, '');
  const teamOf = new Map(members.map(m => [squash(m.team), m.team]));
  const hosts = [], visits = [];
  let unknown = 0, badTeam = 0;
  for (const row of gas.onsite) {
    const member_id = gasIdToUuid.get(normalizeId(row.id));
    if (!member_id) { unknown++; continue; }
    if (row.host) {
      const host_team = teamOf.get(squash(row.host));
      if (host_team) hosts.push({ member_id, host_team }); else badTeam++;
    }
    for (const [key, v] of Object.entries(row.days || {})) {
      const session_date = dateOf.get(key), host_team = teamOf.get(squash(v.host));
      if (!host_team) { badTeam++; continue; }
      if (session_date) visits.push({ member_id, session_date, host_team, planned: v.planned === true, attended: v.attended === true });
    }
  }
  const { data, error } = await sb.rpc('sync_onsite', {
    p_cohort_id: COHORT_ID, p_read_at: new Date(gasAt - 10_000).toISOString(), p_hosts: hosts, p_visits: visits,
  });
  // 여기서 실패해도 명단 · 출석은 이미 들어갔다. 멈추지 않고 알린다
  if (error) { syncWarnings.push('onsite'); console.log(`   ⚠️ 반영하지 못했습니다: ${error.message}`); }
  else console.log(`   현장조 ${hosts.length}명 · 기록 ${visits.length}건 (바뀜 ${data.hosts + data.visits} · 지움 ${data.removed})`);
  if (unknown || badTeam) console.log(`   ⚠️ 명단에 없는 ${unknown}명 · 없는 조 이름 ${badTeam}칸은 넘어갔습니다`);
}

if (homeworkRows.length) {
  console.log('▶ homework_submissions');
  const hwSkipped = new Set();
  const hw = homeworkRows
    .map(({ _gasId, ...h }) => {
      const uuid = gasIdToUuid.get(normalizeId(_gasId));
      if (!uuid) { hwSkipped.add(_gasId); return null; }
      return { ...h, member_id: uuid };
    })
    .filter(Boolean);
  await upsert('homework_submissions', hw, 'member_id,session_label,type');
  console.log(`   ${hw.length}건`);

  // 명단에 없는 사람의 과제 — 이 기수에서 수료자 · 하차 탭으로 옮겨졌거나 앞 기수에만 있던 분이 늦게 낸 것.
  // 한때 통째로 버렸다. 3기에서만 23건(11명)이 어느 기수 DB 에도 없었다 (2026-12).
  //   - 어느 기수에도 없는 것만 넣는다. 판정 뷰가 이름 + 뒤 4자리로 기수를 넘어 맺으므로
  //     다른 기수에 있으면 이미 센 것이다. 있는 행은 고치지 않는다
  //   - 앞 기수까지만, 2기는 닫혀 있다 (gas/homeworkToAttendance.js HTA_LATE_FROM_COHORT 와 같이 고친다)
  if (hwSkipped.size) {
    const everyone = await selectAll('members', 'id, cohort_id, name, phone');
    const idOf = new Map(everyone.map(m => [m.id, normalizeId(`${m.name}${m.phone || ''}`)]));
    const owner = new Map();
    for (const c of [prevCohort && cohortNo(prevCohort.id) >= LATE_HOMEWORK_FROM ? prevCohort.id : null, COHORT_ID]) {
      for (const m of everyone) if (m.cohort_id === c) owner.set(idOf.get(m.id), m);   // 두 기수에 다 있으면 이 기수
    }
    const have = new Set((await selectAll('homework_submissions', 'member_id, session_label, type'))
      .map(h => `${idOf.get(h.member_id)}|${h.session_label}|${h.type ?? ''}`));

    const late = [];
    for (const { _gasId, ...h } of homeworkRows) {
      const id = normalizeId(_gasId), m = owner.get(id);
      if (!m || gasIdToUuid.has(id)) continue;
      hwSkipped.delete(_gasId);
      if (!isClassSession(h.session_label) || have.has(`${id}|${h.session_label}|${h.type ?? ''}`)) continue;
      // 제출일로 가른 기수가 그 사람의 기수보다 뒤면(늦게 낸 것) 그 사람의 기수로 적는다
      late.push({ ...h, member_id: m.id, cohort_id: h.cohort_id === COHORT_ID ? m.cohort_id : h.cohort_id });
    }
    if (late.length) {
      await upsert('homework_submissions', late, 'member_id,session_label,type');
      console.log(`   명단에서 빠진 뒤 낸 과제 ${late.length}건 (${new Set(late.map(h => h.member_id)).size}명)도 넣었습니다`);
    }
  }
  if (hwSkipped.size) {
    console.log(`   ⚠️ 명단에 없는 ${hwSkipped.size}명 무시`);
    console.log('      과제 탭의 아이디가 출석부(DB) 의 아이디와 글자 하나까지 같아야 합니다.');
    console.log('      (이름+전화 뒷4자리. 폼에 다른 번호를 적으면 짝이 안 맞습니다)');
    console.log(SKIP_HINT);
  }
}

if (gas.locationMap && Object.keys(gas.locationMap).length) {
  console.log('▶ location_maps');
  const base = {}, links = {};
  for (const [k, v] of Object.entries(gas.locationMap)) {
    if (!k || !v) continue;
    if (k.endsWith('링크')) links[k.slice(0, -2)] = v; else base[k] = v;
  }
  const lm = Object.entries(base).map(([loc, url]) => ({
    location: loc, image_url: url, detail_url: links[loc] || null,
  }));
  await upsert('location_maps', lm, 'location');
  console.log(`   ${lm.length}개`);
}

if (gas.teamLinks && Object.keys(gas.teamLinks).length) {
  console.log('▶ team_links');
  const tl = Object.entries(gas.teamLinks).map(([team, url]) => ({
    cohort_id: COHORT_ID, team, chat_url: url || null,
  }));
  await upsert('team_links', tl, 'cohort_id,team');
  console.log(`   ${tl.length}개`);
}

// 다 끝났다는 표시를 마지막에 남긴다.
//
// 관리자 화면의 ⟳ 는 이 값이 앞서는 것을 보고 스스로 새로 그린다.
// 앞쪽 cohorts upsert 자리에 쓰면 명단·출석·과제가 들어오기 전에 '끝났다' 고
// 알리게 되므로 반드시 여기여야 한다 — 모든 upsert 뒤.
//
// dry-run 은 아무것도 안 썼으므로 이 표시도 남기지 않는다.
//
// 걸린 시간은 ⟳ 를 누른 때(실행 요청)부터다. 이 스크립트가 돈 시간만 재면 화면에서 기다린
// 시간의 절반도 안 된다. 워크플로 밖에서 돌리면 스크립트 시작부터 잰다.
const askedAt = Date.parse(process.env.SYNC_REQUESTED_AT || '');
const tookSec = Math.max(1, Math.round((Date.now() - (Number.isNaN(askedAt) ? performance.timeOrigin : askedAt)) / 1000));
if (!dryRun) {
  // synced_at 보다 먼저 쓴다 — 화면은 synced_at 이 바뀌면 끝난 줄 알고 바로 읽는다.
  const { error: sErr } = await sb.from('cohorts').update({ sync_seconds: tookSec }).eq('id', COHORT_ID);
  if (sErr) console.log(`ℹ️  걸린 시간을 기록하지 못했습니다 (${sErr.message}). supabase/add_sync_seconds.sql 을 한 번 돌리세요.`);

  const { error } = await sb.from('cohorts')
    .update({ synced_at: new Date().toISOString() })
    .eq('id', COHORT_ID);
  // 여기서 실패해도 동기화 자체는 성공이다. 화면이 저절로 안 바뀔 뿐이라
  // 사람이 [화면 새로 고침] 을 누르면 된다. 멈추지 않고 알리기만 한다.
  if (error) console.log(`⚠️  synced_at 기록 실패 (동기화는 성공): ${error.message}`);

  // 경고는 따로 쓴다. 열(sync_warnings)이 아직 없으면 실패하는데, 그 실패가
  // synced_at 까지 막으면 안 된다 (화면의 '마지막 동기화' 가 멈춘다).
  const { error: wErr } = await sb.from('cohorts')
    .update({ sync_warnings: syncWarnings })
    .eq('id', COHORT_ID);
  if (wErr) {
    console.log(`ℹ️  관리자 화면 경고를 기록하지 못했습니다 (${wErr.message}).`);
    console.log('    supabase/add_sync_warnings.sql 을 한 번 돌리면 관리자 화면에도 뜹니다.');
  } else if (syncWarnings.length) {
    console.log(`⚠️  관리자 화면에 띄울 경고: ${syncWarnings.join(', ')}`);
  }
}

console.log(`\n🎉 동기화 완료 — ${tookSec}초 걸림`);
