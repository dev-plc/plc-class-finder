// 데이터 계층 (Phase A: GAS, Phase C: Supabase 예정)
import { googleLoginReady, startGoogleLogin, isGoogleReturn, finishGoogleLogin } from './scripts/admin-auth.js?v=143';
import {
    ensureLoaded,
    refresh,
    getMembers,
    findMember,
    getTeamMembers,
    getLocationImage,
    getTeamLink,
    getAnnouncementRoom,
    isAnnouncementRoomName,
    getKimbapDetail,
    getHomeworkList,
    getMakeupDetail,
    splitLinks,
    getCompletionOutlook,
    ONTRACK_WITHIN,
    getSessions,
    getSessionKey,
    getCurrentSessionDate,
    getProgress,
    getRequiredHomework,
    MAKEUP_LIMIT,
    updateAttendanceBatch,
    getCacheInfo,
    getCohortId,
    subscribe,
    isTutorRole,
    isOnlineLocation,
    getOnsite,
    getHostTeams,
    MODULE_VERSION,
} from './scripts/members-data.js?v=143';
import { registerServiceWorker } from './scripts/sw-update.js?v=143';
import { createOnsiteGuests } from './scripts/onsite.js?v=143';
// 조별 전체 출석표. 관리자 화면과 같은 코드를 쓴다 —
// 한때 admin.js 가 세션명 정규화를 자기 이름으로 한 벌 더 갖고 있었다.
import {
    normalizeSessionKey,
    homeworkForSession,
    classifyStatus,
    renderTeamMatrix,
    renderMatrixFold,
} from './scripts/attendance-matrix.js?v=143';

// 어느 버전이 돌고 있는지 한눈에. 캐시가 옛 파일을 내주면 여기서 바로 드러난다.
// 손으로 적지 않는다 — v62 에 멈춰 있는 걸 v72 에서야 발견했다.
// import.meta.url 은 실제로 불러온 주소라 저절로 맞는다.
const APP_VERSION = new URL(import.meta.url).searchParams.get('v') || '?';
const SCRIPT_VERSION = 'script.js v' + APP_VERSION;
console.log('%c🔖 ' + SCRIPT_VERSION + ' / ' + MODULE_VERSION,
            'background:#1B3B6F;color:#fff;padding:2px 8px;border-radius:4px');

// 푸터에도 같은 번호를 띄운다. 참여자가 새로고침 한 번으로 최신인지 볼 수 있다.
// (모듈 스크립트는 defer 라 이 시점에 이미 DOM 이 있다)
{
    const el = document.getElementById('footerVersion');
    if (el) el.textContent = 'v' + APP_VERSION;
}

// ============================================================================
// 1. 내 정보 기억 (localStorage) — UX #2
// ============================================================================
const LAST_SEARCH_KEY = 'plc_last_search_v1';
const LAST_SEARCH_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000; // 90일

function saveLastSearch(name, phone) {
    try {
        localStorage.setItem(LAST_SEARCH_KEY, JSON.stringify({
            name, phone, ts: Date.now(),
        }));
    } catch (e) { /* 무시 */ }
}

function loadLastSearch() {
    try {
        const raw = localStorage.getItem(LAST_SEARCH_KEY);
        if (!raw) return null;
        const obj = JSON.parse(raw);
        if (!obj?.name || !obj?.phone) return null;
        if (obj.ts && Date.now() - obj.ts > LAST_SEARCH_MAX_AGE_MS) {
            localStorage.removeItem(LAST_SEARCH_KEY);
            return null;
        }
        return obj;
    } catch (e) { return null; }
}

function clearLastSearch() {
    try { localStorage.removeItem(LAST_SEARCH_KEY); } catch (e) {}
}

// ============================================================================
// 2. DOM 요소 선택
// ============================================================================
const elements = {
    nameInput: document.getElementById('name'),
    phoneInput: document.getElementById('phone'),
    searchBtn: document.getElementById('searchBtn'),
    searchBtnText: document.querySelector('#searchBtn .btn-text'),
    resultContainer: document.getElementById('resultContainer'),
    errorMessage: document.getElementById('errorMessage'),
    errorText: document.getElementById('errorText'),
    closeBtn: document.getElementById('closeBtn'),
    resultName: document.getElementById('resultName'),
    resultTeam: document.getElementById('resultTeam'),
    resultLocation: document.getElementById('resultLocation'),
    resultLunch: document.getElementById('resultLunch'),
    mapContainer: document.getElementById('mapContainer'),
    mapImage: document.getElementById('mapImage'),
    themeToggle: document.getElementById('themeToggle'),
    adminBtn: document.getElementById('adminBtn'),
    adminModal: document.getElementById('adminLoginModal'),
    adminClose: document.getElementById('adminLoginClose'),
    adminForm: document.getElementById('adminLoginForm'),
    clearRememberedBtn: document.getElementById('clearRememberedBtn'),
    fontScaleToggle: document.getElementById('fontScaleToggle'),
};

// ============================================================================
// 폰트 크기 (UX #3 접근성) — default ↔ large 토글
// ============================================================================
const FONT_SCALE_KEY = 'plc_font_scale_v1';
const FONT_SCALES = ['default', 'large'];
const FONT_SCALE_CLASS = { large: 'font-scale-large' };

function applyFontScale(scale) {
    document.body.classList.remove('font-scale-large', 'font-scale-xlarge');
    if (FONT_SCALE_CLASS[scale]) document.body.classList.add(FONT_SCALE_CLASS[scale]);
}

function loadFontScale() {
    try {
        const saved = localStorage.getItem(FONT_SCALE_KEY);
        if (FONT_SCALES.includes(saved)) return saved;
    } catch (e) {}
    return 'default';
}

function cycleFontScale() {
    const current = loadFontScale();
    const next = FONT_SCALES[(FONT_SCALES.indexOf(current) + 1) % FONT_SCALES.length];
    try { localStorage.setItem(FONT_SCALE_KEY, next); } catch (e) {}
    applyFontScale(next);
}

// 초기 적용 (렌더 전, 페이지 깜빡임 방지)
applyFontScale(loadFontScale());

// ============================================================================
// 3. 초기 데이터 로드
// ============================================================================
async function loadData() {
    try {
        if (elements.searchBtn) elements.searchBtn.disabled = true;
        if (elements.searchBtnText) elements.searchBtnText.textContent = "로딩중...";

        // 캐시 있으면 즉시 활성화 (백그라운드 refresh 자동 시작)
        const { cacheHit } = await ensureLoaded();

        if (elements.searchBtn) elements.searchBtn.disabled = false;
        if (elements.searchBtnText) elements.searchBtnText.textContent = "조회하기";

        console.log(cacheHit ? "⚡ 캐시 즉시 활성화 (백그라운드 갱신 중)" : "✅ 서버 첫 로드 완료");
    } catch (error) {
        console.error("❌ Fetch Error:", error);
        if (getMembers().length === 0) {
            alert("데이터를 불러오는 중 오류가 발생했습니다. 인터넷 연결을 확인해주세요.");
            if (elements.searchBtnText) elements.searchBtnText.textContent = "오류 발생";
        }
    }
}

// 기수 전환 감지
//
// 새 기수가 시작되면 캐시에 남은 이전 기수 결과가 화면에 떠 있을 수 있다.
// 조용히 바꾸면 본인 것인 줄 알고 오해하므로, 걷어내고 알린다.
subscribe((event) => {
    if (event.type !== 'cohort-changed') return;
    if (elements.resultContainer) elements.resultContainer.style.display = 'none';
    if (elements.mapContainer) elements.mapContainer.style.display = 'none';
    showError(`${event.to} 명단으로 갱신되었습니다. 다시 조회해 주세요.`);
});

// ============================================================================
// 4. 검색 로직
// ============================================================================
async function searchMember() {
    try {
        const name = elements.nameInput.value.trim().replace(/\s/g, '');
        const phone = elements.phoneInput.value.trim().replace(/[^0-9]/g, '');

        if (!name || !phone) {
            showError("이름과 번호 4자리를 입력해주세요.");
            return;
        }

        // 캐시에서 즉시 검색 (백그라운드로 데이터 갱신은 loadData가 담당)
        const member = findMember(name, phone);

        if (member) {
            saveLastSearch(name, phone);
            if (elements.clearRememberedBtn) elements.clearRememberedBtn.style.display = 'block';
            displayResult(member);

            // 대상 인원의 최신 정보 확보를 위해 백그라운드로 refresh
            // 완료 후 결과가 바뀌었다면 재렌더
            refresh().then(() => {
                const updated = findMember(name, phone);
                if (updated && JSON.stringify(updated) !== JSON.stringify(member)) {
                    displayResult(updated);
                }
            }).catch(err => console.warn('백그라운드 refresh 실패:', err));
        } else {
            // 캐시에 없으면 서버 재조회 후 재검색
            try {
                await refresh();
            } catch (fetchErr) {
                console.warn("⚠️ refresh 실패:", fetchErr);
            }
            const retried = findMember(name, phone);
            if (retried) {
                saveLastSearch(name, phone);
                if (elements.clearRememberedBtn) elements.clearRememberedBtn.style.display = 'block';
                displayResult(retried);
            } else {
                showError("일치하는 정보를 찾을 수 없습니다.<br>입력 내용을 확인해주세요.");
            }
        }
    } catch (err) {
        console.error("❌ [searchMember] 에러:", err);
        alert("검색 중 에러 발생: " + err.message);
    }
}

// ============================================================================
// 5. 검색 결과 표시
// ============================================================================
function toggleRow(row, value, target) {
    const safeValue = (value === null || value === undefined) ? "" : String(value);
    if (safeValue.trim() !== "") {
        if (target) target.textContent = safeValue;
        if (row) row.style.display = 'flex';
    } else {
        if (row) row.style.display = 'none';
    }
}

function displayResult(member) {
    try {
        elements.errorMessage.style.display = 'none';

        const memberListContainer = document.getElementById('teamMemberListContainer');
        if (memberListContainer) memberListContainer.style.display = 'none';

        const nameRow = elements.resultName ? elements.resultName.closest('.info-row') : null;
        const teamRow = elements.resultTeam ? elements.resultTeam.closest('.info-row') : null;
        const locationRow = elements.resultLocation ? elements.resultLocation.closest('.info-row') : null;
        const lunchRow = elements.resultLunch ? elements.resultLunch.closest('.info-row') : null;

        toggleRow(nameRow, member.name, elements.resultName);
        toggleRow(teamRow, member.team, elements.resultTeam);
        toggleRow(locationRow, member.location, elements.resultLocation);

        const hostTeam = isOnlineLocation(member.location) ? getOnsite(member).host : '';
        const hostAt = hostTeam && getHostTeams().find(h => h.team === hostTeam)?.location;
        const onsiteEl = document.getElementById('resultOnsite');
        toggleRow(onsiteEl?.closest('.info-row'), [hostTeam, hostAt].filter(Boolean).join(' · '), onsiteEl);

        const lunchStatus = (member.lunch && String(member.lunch).trim().toUpperCase() === 'O') ? 'O' : 'X';
        toggleRow(lunchRow, lunchStatus, elements.resultLunch);

        // 텔레그램 안내방 행 helper
        function ensureTelegramRow(rowId, labelText, link, btnText) {
            let row = document.getElementById(rowId);

            if (!row && teamRow) {
                row = document.createElement('div');
                row.id = rowId;
                row.className = teamRow.className;
                row.style.display = 'flex';

                const labelTag = teamRow.children[0] ? teamRow.children[0].tagName.toLowerCase() : 'span';
                const valueTag = teamRow.children[1] ? teamRow.children[1].tagName.toLowerCase() : 'span';
                const labelClass = teamRow.children[0] ? teamRow.children[0].className : '';
                const valueClass = teamRow.children[1] ? teamRow.children[1].className : '';

                row.innerHTML = `
                    <${labelTag} class="${labelClass}">${labelText}</${labelTag}>
                    <${valueTag} class="${valueClass}">
                        <a href="" target="_blank" class="telegram-btn"
                           style="display: inline-flex; align-items: center; gap: 6px;
                                  padding: 8px 14px; background: #0088cc; color: white;
                                  border-radius: 6px; text-decoration: none; font-weight: bold;">
                            <span>✈️</span>
                            <span class="tg-text"></span>
                        </a>
                    </${valueTag}>
                `;

                const insertAfter = (rowId === 'telegramRow')
                    ? (document.getElementById('newFamilyRow') || teamRow)
                    : teamRow;
                insertAfter.parentNode.insertBefore(row, insertAfter.nextSibling);
            }

            if (!row) return;

            // 라벨은 만들 때만 넣으면 안 된다.
            // 이 행은 한 번 만들어 두고 계속 재사용하는데(조회할 때마다 지웠다
            // 다시 만들지 않는다), 그러면 맨 처음 조회한 사람의 라벨이 그대로 굳는다.
            // 실제로 온라인 조원을 먼저 조회하면 그 뒤로 현장 조원한테도
            // '온라인 새가족교육 안내방' 이라고 붙어 있었다.
            if (row.children[0]) row.children[0].textContent = labelText;

            const linkEl = row.querySelector('a.telegram-btn');
            const textEl = row.querySelector('.tg-text');

            if (link && linkEl && textEl) {
                linkEl.href = link;
                textEl.textContent = btnText;
                row.style.display = 'flex';
            } else {
                row.style.display = 'none';
            }
        }

        // 전체 안내방. 왼쪽 칸은 '안내방' 으로 고정하고, 어느 방인지는 버튼에 적는다 —
        // 방 이름을 라벨에 넣으면 칸이 좁아 두 줄로 접힌다.
        const room = getAnnouncementRoom(member.location);
        ensureTelegramRow(
            'newFamilyRow',
            '안내방',
            room.url,
            `${room.name} 입장하기`
        );

        // 본인 소속 조 안내방.
        //
        // 위 전체방과 서로를 막지 않는다. 조별방이 아직 없는 조(새O1~O4 등)는
        // 이 줄만 숨고 전체방은 그대로 뜬다.
        const myTeamLink = (member.team && !isAnnouncementRoomName(member.team))
            ? getTeamLink(member.team)
            : null;
        ensureTelegramRow(
            'telegramRow',
            '조별 안내방',
            myTeamLink,
            member.team ? `${member.team} 입장하기` : ''
        );

        // 본인 안내 (수료 진행률·제출 필요 과제)
        renderMyStatus(member);

        // 상세 현황 (출석·김밥·과제·수료)
        renderStatusDetail(member);

        const pureLocation = member.location ? String(member.location).trim() : "";
        const mapUrl = getLocationImage(pureLocation);
        if (mapUrl) {
            elements.mapImage.src = mapUrl;
            elements.mapContainer.style.display = 'block';
        } else {
            elements.mapContainer.style.display = 'none';
        }

        const isTutor = isTutorRole(member.role);

        if (isTutor && member.team && memberListContainer) {
            const teamMembers = getTeamMembers(member.team);
            renderTeamMembers(teamMembers, member.team, member.role);
        }

        elements.resultContainer.style.display = 'block';
        elements.resultContainer.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
        console.error("❌ [displayResult] 에러:", err);
        alert("결과 표시 중 에러 발생: " + err.message);
    }
}

// ============================================================================
// 본인 안내 — 수료까지 얼마나 남았는지, 제출할 과제가 있는지
//
// 판정은 DB 뷰(v_completion_status)가 하고 여기서는 표시만 한다.
// 당사자가 스스로 알면 관리자가 찾아 알릴 일이 줄어든다.
// ============================================================================
// '제출하기 →' 가 가리키는 곳. 과제·소감문 제출 폼이다.
// 한동안 index.html 푸터의 문의 폼 주소가 그대로 들어가 있었다 —
// 과제를 내려던 사람이 문의 폼으로 갔다.
const HOMEWORK_FORM_URL = 'https://forms.gle/2FpEX6gYhF9Xcd5w8';

// 과제 유형이 보충 인정 대상인가. views.sql 의 is_makeup_type() · 시트 htaIsMakeup_ 과 같은 규칙.
// 여기서는 판정하지 않는다 — 낼 주차는 DB(v_homework_required)가 정한다. 이 함수는
// 그 주에 **무엇을 냈길래 아직 남았는지** 를 말해 주는 데만 쓴다.
const isMakeupType = (t) => String(t || '').includes('과제+소감문');

const HW_TERM = '<span class="hw-nobr">과제+소감문</span>';

// 시트(구글 폼)에서 온 글자를 화면에 그대로 넣을 때.
function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// '제출할 과제·소감문' 상자의 한 줄 — 회차 · 그 주 출결 · 무엇이 모자란지.
//
// 한때 '교리3 · 교리5 … 외 N건' 한 줄이었다. 과제 탭 유형은 거의 '과제' 인데 결석한 주는
// '과제+소감문' 만 인정되므로, '과제' 를 낸 사람은 "냈는데 왜 남아 있지?" 가 됐다.
// 문구는 DG 검색기에서 정한 것 그대로다 (인수인계 A3).
// 따로 낸 소감문은 인정하지 않는다 — 시트 GAS 와 같은 규칙이다.
function homeworkTodoRow(h, member, homeworkList, sessions) {
    const mmdd = String(sessions.find(s => s.session_date === h.sessionDate)?.label || '').trim();
    // 이 목록은 결석 주만 담으므로 배지는 늘 결석 쪽이다. 아래 격자와 같은 글자를 쓴다.
    const st = classifyStatus(mmdd ? member[mmdd] : '');
    const badge = st.cls === 'makeup'
        ? `<span class="hw-todo-badge makeup" title="${escHtml(st.title)}">과제</span>`
        : `<span class="hw-todo-badge absent" title="결석">결석</span>`;

    const sent = homeworkForSession(homeworkList, h.sessionLabel).filter(x => !isMakeupType(x.type));
    const types = [...new Set(sent.map(x => String(x.type || '').trim()))];
    // '과제+소감문' 은 한 덩어리로 (+ 앞에서 끊겨 '과제 / +소감문' 이 됐다).
    // '→' 는 앞말에 붙인다 (혼자 다음 줄로 떨어졌다).
    const redo = `<span class="hw-todo-redo">'${HW_TERM}'으로 다시 제출</span>`;
    let need, sub = '';
    if (!sent.length) {
        need = `${HW_TERM} 필요`;
    } else if (types.length === 1 && types[0] === '과제') {
        need = '소감문 필요';
        sub = `<span class="hw-todo-sent">과제는 냈어요&nbsp;→</span> ${redo}`;
    } else {
        need = `'${HW_TERM}' 필요`;
        const what = types.map(t => t || '유형 없음').map(escHtml).join(', ');
        sub = `<span class="hw-todo-sent">낸 것: ${what}&nbsp;→</span> ${redo}`;
    }

    return `
        <div class="hw-todo-row">
            <span class="hw-todo-when"><b>${escHtml(h.sessionLabel)}</b>${mmdd ? ` <small>${escHtml(mmdd)}</small>` : ''}</span>
            ${badge}
            <span class="hw-todo-need">${need}</span>
            ${sub ? `<span class="hw-todo-sub">${sub}</span>` : ''}
        </div>`;
}

function renderMyStatus(member) {
    const el = document.getElementById('myStatusCard');
    if (!el) return;

    // 튜터·바나바는 수강생이 아니다. 16회 수료 판정이 본인에게는 뜻이 없는데
    // '수료까지 12회' 같은 문구가 뜨면 자기가 대상인 줄 안다.
    // (조원에 대한 수료 표시 — 조 수료 전망·전체 출석표 진행률 — 은 그대로 둔다)
    if (isTutorRole(member.role)) { el.style.display = 'none'; return; }

    const p = getProgress(member);
    if (!p) { el.style.display = 'none'; return; }

    const pending = getRequiredHomework(member);
    const pct = p.required > 0 ? Math.round((p.credited / p.required) * 100) : 0;
    const done = p.verdict === '수료';

    // 진행률 막대
    const bar = `
        <div class="ms-bar" role="img" aria-label="수료 진행률 ${pct}%">
            <div class="ms-bar-fill" style="width:${Math.min(pct, 100)}%"></div>
        </div>`;

    // 헤드라인: 수료했으면 축하, 아니면 남은 횟수
    const headline = done
        ? `<div class="ms-headline done">🎓 수료 요건을 채웠어요</div>`
        : `<div class="ms-headline">
             <strong>${p.credited}</strong> / ${p.required}강 이수
             <span class="ms-remain">· 수료까지 ${p.remainingNeeded}회</span>
           </div>`;

    // 보충 안내 (결석을 과제로 메울 수 있는 기회가 얼마나 남았는지)
    let makeupNote = '';
    if (p.makeupOverflow > 0) {
        makeupNote = `<div class="ms-note warn">
            과제와 소감문으로 인정받을 수 있는 횟수(${MAKEUP_LIMIT}회)를 넘었어요. 담당자 확인이 필요합니다.
        </div>`;
    } else if (p.makeupUsed > 0) {
        makeupNote = `<div class="ms-note">
            과제와 소감문으로 ${p.makeupUsed}회 인정받았어요 (남은 기회 ${p.makeupLeft}회)
        </div>`;
    }

    // 제출이 필요한 과제 — 결석한 주차 중 아직 안 낸 것만. 회차마다 한 줄.
    let homeworkBlock = '';
    if (pending.length > 0) {
        // 한도를 넘었거나 수료했으면 '인정돼요' 가 거짓이 된다 — 그때는 위 경고 줄이 말한다.
        const canStillCount = p.makeupLeft > 0 && !done;
        homeworkBlock = `
            <div class="ms-homework">
                <div class="ms-hw-head">
                    <span class="ms-hw-title">📝 제출할 과제·소감문 ${pending.length}건</span>
                    <a class="ms-hw-btn" href="${HOMEWORK_FORM_URL}" target="_blank" rel="noopener">제출하기 →</a>
                </div>
                <div class="hw-todo-list"></div>
                ${canStillCount
                    ? `<div class="ms-hw-hint">결석은 '${HW_TERM}'으로 내야 출석으로 인정돼요. 최대 ${MAKEUP_LIMIT}회까지 (인정 ${p.makeupUsed}회 / 남은 횟수 ${p.makeupLeft}회)</div>`
                    : ''}
            </div>`;
    }

    el.className = 'my-status' + (done ? ' done' : '');
    el.innerHTML = `
        ${headline}
        ${bar}
        <div class="ms-stats">
            <span>출석 ${p.presentCount}</span>
            <span>결석 ${p.absentCount}</span>
            ${p.makeupUsed ? `<span>과제와 소감문 인정 ${p.makeupUsed}</span>` : ''}
        </div>
        ${makeupNote}
        ${homeworkBlock}
    `;
    if (pending.length > 0) {
        const memberId = member.id || (String(member.name || '') + String(member.phone || ''));
        const homeworkList = getHomeworkList(memberId);
        const sessions = getSessions();
        // 최근 4회만 펴 두고 나머지는 접는다 (최근 것이 먼저 눈에 들어와야 한다).
        makeExpandable(el.querySelector('.hw-todo-list'), pending,
            h => homeworkTodoRow(h, member, homeworkList, sessions), 4, '건');
    }
    el.style.display = 'block';
}

// ============================================================================
// 상세 현황 렌더링 (출석 · 김밥 · 과제 통합 그리드)
// ============================================================================
const SESSION_KEY_RE = /^\d{2}\/\d{2}$/;

function extractSessions(member) {
    return Object.keys(member)
        .filter(k => SESSION_KEY_RE.test(k))
        .sort((a, b) => {
            const [am, ad] = a.split('/').map(Number);
            const [bm, bd] = b.split('/').map(Number);
            return am === bm ? ad - bd : am - bm;
        });
}

// classifyStatus 는 scripts/attendance-matrix.js 로 옮겼다 (관리자 화면과 공용).

// MM/DD → Date (연도는 대략 판단, 매치용)
function mmddToDate(mmdd, refYear = new Date().getFullYear()) {
    const m = String(mmdd || '').match(/(\d{1,2})[\/\.\-](\d{1,2})/);
    if (!m) return null;
    return new Date(refYear, parseInt(m[1], 10) - 1, parseInt(m[2], 10));
}

// Date-string (예: "Sun Mar 15 2026...") → M/d 축약. 정상 세션명이면 그대로 반환.
function prettySessionName(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    // 이미 정상 세션명이면 그대로
    if (/^(교리|대화|성경적대화|나눔|교제|교재)/.test(s)) return s;
    // 긴 Date 문자열 → M/d
    if (s.length > 15) {
        const d = new Date(s);
        if (!isNaN(d.getTime())) return `${d.getMonth() + 1}/${d.getDate()}`;
    }
    return s;
}

// 김밥 detail 배열에서 attendanceDate에 가장 가까운 세션 (±5일 이내)
function matchKimbapForDate(kimbapDetail, attendanceMMDD) {
    const target = mmddToDate(attendanceMMDD);
    if (!target || !kimbapDetail) return null;
    let best = null, minDiff = Infinity;
    for (const [rawName, info] of Object.entries(kimbapDetail)) {
        // info.date에서 파싱 우선, 없으면 name 자체를 Date로 파싱 (fallback)
        let kd = mmddToDate(info.date);
        if (!kd) {
            const asDate = new Date(rawName);
            if (!isNaN(asDate.getTime()) && rawName.length > 15) kd = asDate;
        }
        if (!kd) continue;
        const diff = Math.abs(kd.getTime() - target.getTime());
        if (diff <= 5 * 86400000 && diff < minDiff) {
            minDiff = diff;
            best = {
                name: prettySessionName(rawName),
                applied: info.applied,
                date: info.date || `${kd.getMonth() + 1}/${kd.getDate()}`,
            };
        }
    }
    return best;
}

// "N강 ...", "교리N", "대화N", "성경적대화N" → 세션 순번 (정렬용)
function sessionOrdinal(raw) {
    const s = String(raw || '').trim();
    let m = s.match(/^(성경적대화|대화)\s*(\d+)/);
    if (m) return 100 + parseInt(m[2], 10);
    m = s.match(/^교리\s*(\d+)/) || s.match(/^(\d+)\s*강/);
    if (m) return parseInt(m[1] || m[2], 10);
    if (/^교재/.test(s) || /^교제/.test(s)) return 90;
    if (/^나눔/.test(s)) return 95;
    return 999;
}

// 세션명이 정규 강의(교리·성경적대화)인지 판별
// 교제, 나눔은 표시하되 총 강수·수료 카운트에서 제외
function isClassSession(sessionName) {
    if (!sessionName) return false;
    return /^교리\s*\d+/.test(sessionName) || /^성경적대화\s*\d+/.test(sessionName);
}

// ============================================================================
// "더보기" 리스트 헬퍼 — 최근 항목 우선, 나머지는 접어둠
// ============================================================================
const EXPAND_KEEP_N = 5;

function makeExpandable(container, items, renderItemFn, keepN = EXPAND_KEEP_N, unit = '건') {
    if (!container) return;
    if (items.length <= keepN) {
        container.innerHTML = items.map(renderItemFn).join('');
        return;
    }
    const shown = items.slice(0, keepN).map(renderItemFn).join('');
    const rest = items.slice(keepN).map(renderItemFn).join('');
    const restCount = items.length - keepN;

    container.innerHTML = `
        ${shown}
        <div class="expandable-rest" hidden>${rest}</div>
        <button class="expand-toggle" type="button">+ 이전 ${restCount}${unit} 더 보기 ▼</button>
    `;

    const btn = container.querySelector('.expand-toggle');
    const restEl = container.querySelector('.expandable-rest');
    btn.addEventListener('click', () => {
        const willExpand = restEl.hasAttribute('hidden');
        if (willExpand) {
            restEl.removeAttribute('hidden');
            btn.textContent = '접기 ▲';
        } else {
            restEl.setAttribute('hidden', '');
            btn.textContent = `+ 이전 ${restCount}${unit} 더 보기 ▼`;
        }
    });
}

// MM/DD 문자열 → 정렬용 숫자 (월*100+일). 없으면 -1.
function mmddSortValue(dateStr) {
    const m = String(dateStr || '').match(/(\d{1,2})[\/\.\-](\d{1,2})/);
    if (!m) return -1;
    return parseInt(m[1], 10) * 100 + parseInt(m[2], 10);
}

// normalizeSessionKey · homeworkForSession 도 attendance-matrix.js 로 옮겼다.

function renderStatusDetail(member) {
    const container = document.getElementById('statusDetailContainer');
    if (!container) return;
    container.style.display = 'block';

    // 기수 이름은 DB가 정한다. 화면에 박아 두면 기수가 바뀌어도 옛 이름이 남는다.
    const cohortTab = document.getElementById('cohortTabCurrent');
    if (cohortTab) cohortTab.textContent = getCohortId() || '현재 기수';

    const memberId = member.id || (String(member.name || '') + String(member.phone || ''));
    const kimbapDetail = getKimbapDetail(memberId);
    const homeworkList = getHomeworkList(memberId);

    // 세션 목록은 DB(sessions 테이블)에서 온다.
    // label_norm·is_class 가 이미 정해져 있어 추론이 필요 없다.
    const dbSessions = getSessions();
    const enriched = dbSessions.map(s => {
        const mmdd = String(s.label || '').trim();
        const name = s.label_norm || '';
        const kb = name ? kimbapDetail[name] : null;
        return {
            mmdd,
            sessionName: name,
            kimbapApplied: kb?.applied === 1,
            isClass: s.is_class === true,
        };
    }).filter(e => e.mmdd);

    // 결석인데 인정된 주차. DB(v_makeup_detail)가 정한다 — 여기서 다시 세지 않는다.
    const makeupDetail = getMakeupDetail(member);

    const grid = document.getElementById('attendanceGrid');
    const summary = document.getElementById('attendanceSummary');
    let classAttended = 0, classAbsent = 0, classOnline = 0;
    let kimbapAppliedCount = 0, homeworkSubmittedCount = 0;

    // 통합 그리드 렌더
    if (grid) {
        grid.innerHTML = enriched.map(({ mmdd, sessionName, kimbapApplied, isClass }) => {
            const s = classifyStatus(member[mmdd]);

            // 교리/성경적대화만 카운트
            if (isClass) {
                if (s.cls === 'present') classAttended++;
                else if (s.cls === 'online') { classAttended++; classOnline++; }
                // '과제' 는 결석이다. 인정 여부는 제출 기록이 정하므로 여기서 단정하지 않고
                // '결석 · 과제로 대체 N' 으로 나눠 적는다 (views.sql 의 is_absent 와 같은 취급).
                // '과제' 도 결석이다. 인정 여부는 DB 가 정하므로 여기서 세지 않는다.
                else if (s.cls === 'makeup') classAbsent++;
                else if (s.cls === 'absent' || s.cls === 'empty') classAbsent++;
            }

            const hw = sessionName ? homeworkForSession(homeworkList, sessionName) : [];
            if (kimbapApplied) kimbapAppliedCount++;
            if (hw.length) homeworkSubmittedCount++;

            // 결석이지만 과제·소감문으로 인정된 주차임을 칸에서 알 수 있게 한다.
            // 시트에 'X' 로 적혀 있어도 인정되는 경우가 있어, 글자만 보면
            // '그냥 결석' 으로 읽힌다 — 실제로 그렇게 오해가 났다.
            const mk = sessionName ? makeupDetail[sessionName] : null;
            const mkCls = mk ? (mk.counted ? ' makeup-ok' : ' makeup-over') : '';
            const mkTitle = mk
                ? (mk.counted
                    ? ' · 과제·소감문으로 출석 인정됨'
                    : ` · 과제·소감문을 냈으나 ${MAKEUP_LIMIT}회 한도를 넘어 인정되지 않음 (담당자 확인)`)
                : '';

            const badges = [];
            if (kimbapApplied) badges.push('<span class="badge-kimbap" title="김밥 신청">🍙</span>');
            if (hw.length) {
                // 아래 '과제 제출 목록' 과 같은 함수로 쪼갠다 (splitLinks).
                //
                // 한 과제에 파일을 둘 올리면 구글 폼이 한 칸에 ", " 로 이어 붙인다.
                //   "https://drive.google.com/open?id=A, https://drive.google.com/open?id=B"
                // 그 원문을 그대로 window.open 에 넘기면 주소가 깨져 404 가 난다.
                // 목록 쪽만 고치고 여기를 빠뜨려서 오래 그 상태였다 —
                // 같은 값은 같은 함수로 다뤄야 한쪽만 고쳐지는 일이 없다.
                //
                // 여럿이면 첫 번째만 연다. 한 번의 클릭으로 창을 여러 개 띄우면
                // 두 번째부터 팝업 차단에 걸린다. 전부는 아래 목록에 있고 그쪽이 정본이다.
                const links = hw.flatMap(h => splitLinks(h.url));
                const linkAttr = links.length ? `data-hw-url="${encodeURI(links[0])}"` : '';
                const more = links.length > 1 ? ` · ${links.length}건 중 첫 번째 (전부는 아래 목록에)` : '';
                badges.push(`<span class="badge-homework" title="과제 제출: ${hw.map(h => h.type).join(', ')}${more}" ${linkAttr}>📝</span>`);
            }

            // '나눔2' 처럼 번호가 붙을 수 있다 (한 기수에 나눔이 두 번)
            const isTeacher = /^(교제|나눔)/.test(sessionName);

            return `
                <div class="attendance-cell ${s.cls}${mkCls} ${isTeacher ? 'kyoje' : ''}" title="${mmdd}${sessionName ? ' · ' + sessionName : ''} · ${s.title}${mkTitle}${!isClass ? ' (강의 외)' : ''}">
                    <span class="cell-date">${mmdd}</span>
                    ${sessionName ? `<span class="cell-session">${sessionName}</span>` : ''}
                    <span class="cell-status">${s.label}</span>
                    ${badges.length ? `<span class="cell-badges">${badges.join('')}</span>` : ''}
                </div>
            `;
        }).join('');

        grid.querySelectorAll('[data-hw-url]').forEach(el => {
            el.style.cursor = 'pointer';
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                const url = el.getAttribute('data-hw-url');
                if (url) window.open(url, '_blank', 'noopener');
            });
        });
    }

    // 요약 - 교리/성경적대화만 카운트
    //
    // 보충 인정 숫자는 DB(v_completion_status)가 준다. 여기서 다시 세지 않는다.
    // 한때 격자에서 세었는데, 그건 '칸에 글자가 과제 인 수' 라서 판정과 뜻이 달랐다.
    // 시트에 'X' 로 적혀 있어도 과제+소감문 제출이 있으면 DB 는 인정한다 —
    // 한 참가자가 credited 14(보충 3회 인정)인데 화면은 '과제로 대체 2' 라고만
    // 말해, 인정이 안 되는 것처럼 보였다.
    if (summary) {
        const classTotal = enriched.filter(e => e.isClass).length;
        const absenceFromData = member['결석횟수'] != null && String(member['결석횟수']).trim() !== ''
            ? Number(member['결석횟수'])
            : classAbsent;
        const p = getProgress(member);
        summary.innerHTML = `
            총 <strong>${classTotal}</strong>강 ·
            <strong style="color:#059669">출석 ${classAttended}</strong> ·
            <strong style="color:#dc2626">결석 ${absenceFromData}</strong>
            ${(p?.makeupUsed || p?.makeupOverflow)
                ? ` · <strong style="color:#b45309" title="결석한 주차에 과제·소감문을 내 출석으로 인정된 횟수입니다 (최대 ${MAKEUP_LIMIT}회).${p.makeupOverflow ? ` 초과한 ${p.makeupOverflow}회는 담당자가 참작 여부를 판단합니다.` : ''}">과제소감문(인정 ${p.makeupUsed}/${MAKEUP_LIMIT}회${p.makeupOverflow ? `, 초과 ${p.makeupOverflow}회` : ''})</strong>`
                : ''}
            ${classOnline ? ` · <strong style="color:#6d28d9">이월 ${classOnline}</strong>` : ''}
            ${kimbapAppliedCount ? ` · <strong style="color:#d97706">🍙 ${kimbapAppliedCount}회 신청</strong>` : ''}
            ${homeworkSubmittedCount ? ` · <strong style="color:#2563eb">📝 ${homeworkSubmittedCount}건 제출</strong>` : ''}
            ${p ? `<br><strong style="color:#2563eb">인정 출석 ${p.credited}/${p.required}</strong>
                   <span style="color:#6B7280">(출석 + 인정된 보충)</span>` : ''}
        `;
    }

    // ────── 김밥 요약 (칩 형태, 최근순 + 더보기) ──────
    const lunchEl = document.getElementById('lunchStatus');
    if (lunchEl) {
        const detailKeys = Object.keys(kimbapDetail);
        if (detailKeys.length > 0) {
            // 최근(오늘에 가까운) 순으로 내림차순
            const applied = detailKeys
                .filter(k => kimbapDetail[k].applied === 1)
                .sort((a, b) => {
                    const da = mmddSortValue(kimbapDetail[a].date);
                    const db = mmddSortValue(kimbapDetail[b].date);
                    if (da !== db) return db - da;
                    return sessionOrdinal(prettySessionName(b)) - sessionOrdinal(prettySessionName(a));
                });

            if (applied.length === 0) {
                lunchEl.innerHTML = '<span class="lunch-badge no">신청 내역 없음</span>';
            } else {
                lunchEl.innerHTML = `
                    <div class="lunch-summary-header">
                        <span class="lunch-badge yes">🍙 총 ${applied.length}회 신청</span>
                    </div>
                    <div class="kimbap-chip-list" id="kimbapChipList"></div>
                `;
                makeExpandable(
                    document.getElementById('kimbapChipList'),
                    applied,
                    (k) => {
                        const name = prettySessionName(k);
                        const date = kimbapDetail[k].date;
                        const showDate = date && date !== name;
                        return `<span class="kimbap-chip">${name}${showDate ? `<em>${date}</em>` : ''}</span>`;
                    },
                    EXPAND_KEEP_N,
                    '회'
                );
            }
        } else {
            const upper = (v) => String(v ?? '').trim().toUpperCase();
            const l1 = upper(member['김밥1차']);
            const l2 = upper(member['김밥2차']);
            const badge = (label, val) =>
                val === 'O' ? `<span class="lunch-badge yes">${label} 🍙 신청</span>`
                            : `<span class="lunch-badge no">${label} —</span>`;
            lunchEl.innerHTML = badge('1차', l1) + badge('2차', l2);
        }
    }

    // ────── 과제 제출 목록 (최근순 + 더보기, 특이사항 노출 X) ──────
    const noteEl = document.getElementById('noteStatus');
    if (noteEl) {
        if (homeworkList.length > 0) {
            const bySession = {};
            for (const hw of homeworkList) {
                const key = hw.session || '(미기재)';
                if (!bySession[key]) bySession[key] = [];
                bySession[key].push(hw);
            }

            // 세션명 → 실제 강의 날짜 (정렬용).
            //
            // 강의 일정(sessions)이 원본이다. 예전에는 김밥 신청 내역에서 날짜를
            // 찾았는데, 김밥을 한 번도 신청하지 않은 사람은 날짜를 못 찾아
            // 강 번호로만 세워졌다. 과제를 낸 것과 김밥을 신청한 것은 별개다.
            const sessionDateOf = (sessName) => {
                const target = normalizeSessionKey(sessName);
                const hit = getSessions().find(
                    x => normalizeSessionKey(x.label_norm || '') === target);
                return hit ? hit.session_date : '';
            };

            // 최근(오늘에 가까운) 순으로 내림차순
            const sortedEntries = Object.entries(bySession).sort(([a], [b]) => {
                const da = sessionDateOf(a);
                const db = sessionDateOf(b);
                if (da && db) { if (da !== db) return db.localeCompare(da); }
                else if (da !== db) return db ? 1 : -1;   // 날짜를 아는 쪽을 위로
                return sessionOrdinal(b) - sessionOrdinal(a);
            });

            noteEl.className = 'note-status homework-list';
            noteEl.innerHTML = `
                <div style="font-weight:700; margin-bottom:6px;">총 ${homeworkList.length}건 제출</div>
                <div id="homeworkRows"></div>
            `;
            makeExpandable(
                document.getElementById('homeworkRows'),
                sortedEntries,
                ([sess, subs]) => {
                    const types = [...new Set(subs.map(s => s.type).filter(Boolean))];
                    // 한 강에 제출이 여럿일 수 있고, 제출 하나에 파일이 둘일 수도 있다.
                    // 둘 다 펼쳐서 링크 하나에 버튼 하나. 두 개 이상이면 번호를 붙인다.
                    const urls = subs.flatMap(s => splitLinks(s.url));
                    const links = urls.map((u, i) =>
                        `<a href="${encodeURI(u)}" target="_blank" rel="noopener" class="hw-link"
                            title="제출 파일 ${i + 1}">🔗${urls.length > 1 ? i + 1 : ''}</a>`).join(' ');
                    return `
                        <div class="hw-row">
                            <span class="hw-session">${sess}</span>
                            <span class="hw-types">${types.join(', ') || '(유형 미기재)'}</span>
                            <span class="hw-links">${links}</span>
                        </div>
                    `;
                },
                EXPAND_KEEP_N,
                '개 강'
            );
            // 특이사항(.note)은 관리자용이므로 일반 뷰에서 노출하지 않음
        } else {
            noteEl.className = 'note-status empty';
            noteEl.textContent = '(제출 내역 없음)';
        }
    }

    // ────── 수료 상태 ──────
    const compEl = document.getElementById('completionStatus');
    // 튜터에게는 제목('🎓 수료 상태')까지 통째로 숨긴다 — 위 진행률 카드와 같은 이유다.
    // 섹션에 id 가 없어 closest 로 잡는다. HTML 은 건드리지 않는다.
    const compSection = compEl?.closest('.status-section');
    const compHidden = isTutorRole(member.role);
    if (compSection) compSection.style.display = compHidden ? 'none' : '';
    if (compEl && !compHidden) {
        const raw = String(member['수료'] ?? '').trim();
        if (raw === 'O') {
            compEl.className = 'completion-status done';
            compEl.textContent = '🎓 수료 완료';
        } else if (raw === '△') {
            compEl.className = 'completion-status partial';
            compEl.textContent = '△ 부분 수료';
        } else {
            compEl.className = 'completion-status none';
            compEl.textContent = '미수료';
        }
    }
}

// ============================================================================
// 6. 조원 목록 (튜터/관리자 뷰)
// ============================================================================
// 조원은 시트에 적힌 순서 그대로 보여 준다 (데이터 계층이 team, team_no 로 준다).
//
// 앱에서 다시 세우지 않는다. 시트도 역할값·출석 많은 순으로 정렬돼 있어서
// 굳이 다시 세울 이유가 없고, 다시 세우면 종이·화면·시트가 제각각이 된다.
// 여기서 규칙을 흉내 내면 시트를 다시 정렬하거나 사람이 중간에 들어올 때마다
// 어긋난다 — 순서를 정하는 곳은 시트 한 군데여야 한다.

// 조원 명단이 보고 있는 주차 (YYYY-MM-DD). 튜터가 드롭다운으로 고른다.
// null 이면 '가장 최근 지난 강의' 로 떨어진다.
let teamSessionDate = null;

// 지난(오늘 포함) 주차만. 아직 하지 않은 강의는 찍을 것이 없고,
// 미리 찍히면 결석 수가 부풀려져 수료 판정과 과제 안내가 틀어진다.
function pastSessions() {
    const t = new Date();
    const todayIso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    return getSessions().filter(s => s.session_date <= todayIso);
}

// 조원 명단·요약 카드가 보는 주차의 출결 키 (MM/DD).
//
// buildMemberRow 는 주차별 값을 MM/DD 키로 펼쳐 둔다. 예전 GAS 응답에는
// m.attendance 라는 단일 필드가 있었는데 Supabase 로 옮기며 사라졌고,
// 그걸 모르고 계속 읽는 바람에 조원 전원이 미체크·결석으로 보였다.
function currentSessionKey() {
    const d = teamSessionDate || getCurrentSessionDate();
    return d ? (getSessionKey(d) || '') : '';
}

// 주차 드롭다운. 열 때마다 다시 만든다 (배경 갱신으로 세션이 늘 수 있다).
function renderTeamSessionBar() {
    const sel = document.getElementById('teamSessionSelect');
    const note = document.getElementById('teamSessionNote');
    if (!sel) return;

    const sessions = pastSessions();
    if (sessions.length === 0) {
        sel.innerHTML = '<option>아직 진행된 강의가 없습니다</option>';
        sel.disabled = true;
        if (note) note.textContent = '';
        return;
    }
    sel.disabled = false;

    const known = new Set(sessions.map(s => s.session_date));
    if (!teamSessionDate || !known.has(teamSessionDate)) {
        const current = getCurrentSessionDate();
        teamSessionDate = known.has(current) ? current : sessions[sessions.length - 1].session_date;
    }

    // 최근이 위로 (방금 끝난 수업을 바로 찾도록)
    sel.innerHTML = [...sessions].reverse().map(s => {
        const name = s.label_norm || '';
        const label = `${s.label}${name ? ' · ' + name : ''}${s.is_class ? '' : ' (수료 미반영)'}`;
        return `<option value="${s.session_date}"${s.session_date === teamSessionDate ? ' selected' : ''}>${label}</option>`;
    }).join('');

    if (note) {
        const latest = sessions[sessions.length - 1].session_date;
        note.textContent = teamSessionDate === latest ? '' : '지난 주차를 보고 있습니다';
    }
}

document.getElementById('teamSessionSelect')?.addEventListener('change', (e) => {
    if (countAttendanceChanges() + guests.changes() > 0 &&
        !confirm('저장하지 않은 변경이 있습니다. 버리고 다른 주차로 이동할까요?')) {
        e.target.value = teamSessionDate;
        return;
    }
    teamSessionDate = e.target.value;
    if (currentRenderedTeam) {
        renderTeamMembers(getTeamMembers(currentRenderedTeam.name),
                          currentRenderedTeam.name, currentRenderedTeam.role);
    }
});

function attendanceOf(m, key) {
    return key ? String(m[key] || '').trim().toUpperCase() : '';
}

function renderTeamMembers(members, teamName, role) {
    const listElement = document.getElementById('teamMemberList');
    const titleElement = document.getElementById('teamListTitle');
    const container = document.getElementById('teamMemberListContainer');
    const summaryEl = document.getElementById('teamSummaryCard');

    if (!listElement || !titleElement || !container) return;

    if (!role || role.trim() === '') {
        container.style.display = 'none';
        return;
    }

    container.style.display = 'block';

    currentRenderedTeam = { name: teamName, role };
    titleElement.textContent = `👥 ${teamName} 조원 명단`;
    renderTeamSessionBar();
    if (summaryEl) renderTeamSummary(summaryEl, members);
    renderTeamOutlook(document.getElementById('teamOutlook'), members);

    const sortedMembers = members;   // 시트 순서 그대로 (위 주석 참고)

    const sessionKey = currentSessionKey();
    listElement.innerHTML = sortedMembers.map((m, index) => {
        const borderStyle = index === 0
            ? "border-top: 1px dashed #ddd;"
            : "border-top: 1px solid #eee;";
        const lunchIcon = (m.lunch && m.lunch.toUpperCase() === 'O') ? '<span style="margin-left:4px;" title="김밥 대상자">🍙</span>' : '';
        const attendanceRaw = attendanceOf(m, sessionKey);
        const isChecked = attendanceRaw === 'O' ? 'checked' : '';

        // 과제(대체)·−(집계 제외)는 튜터가 정하는 값이 아니다. 과제 는 제출 기록이 근거이고
        // − 는 수업이 없는 주차다. 보여만 주고 잠근다. 고쳐야 하면 시트에서 고친다.
        //
        // ◎(지난 기수 이수)는 열려 있되 결석이 되지 않는다. 체크하면 O, 안 하면 ◎ 그대로다
        // (attTargetStatus). 체크 안 된 채로 보여 준다 — 체크해 두면 안 온 사람까지 온 것이 된다.
        // 한때 체크를 풀면 X 로 저장돼 이수자가 결석이 된 사고가 있었다.
        const locked = (attendanceRaw === '과제' || attendanceRaw === '-');
        const mark = attendanceRaw === '과제' ? ' <span title="결석 — 과제·소감문 제출. 시트에서만 고칩니다" style="color:#b45309;">과제</span>'
            : attendanceRaw === '◎' ? ' <span title="지난 기수에 이수했습니다. 오셨으면 체크하세요 — 안 오셨으면 ◎ 그대로 둡니다" style="color:#7c3aed;">◎ <small>지난 기수 이수</small></span>'
                   : attendanceRaw === '-' ? ' <span title="집계 제외 — 시트에서만 고칩니다" style="color:#888;">−</span>' : '';

        return `
            <label class="team-member-item" style="display: flex; justify-content: space-between; align-items: center; padding: 12px 8px; ${borderStyle} cursor: pointer;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <input type="checkbox" ${isChecked} class="attendance-check"${locked ? ' disabled' : ''}
                        data-name="${m.name}" data-phone="${m.phone}"
                        data-initial-status="${attendanceRaw}"${locked ? ' data-locked="1"' : ''}
                        style="width: 18px; height: 18px; cursor: ${locked ? 'not-allowed' : 'pointer'};">
                    <span style="font-weight: bold; font-size: 15px; color: var(--text-color);">
                        ${m.name}(${m.phone}) ${lunchIcon}${mark}
                    </span>
                </div>
                <span style="font-size: 11px; color: #666; background: #f0f0f0; padding: 2px 6px; border-radius: 4px;">
                    ${m.role || '조원'}
                </span>
            </label>
        `;
    }).join('');

    guests.show(teamName, teamSessionDate || getCurrentSessionDate());
    setupAttendanceSaveBar();
}

// 조원 명단 아래 '온라인에서 오신 분' (scripts/onsite.js)
const guests = createOnsiteGuests(document.getElementById('onsiteGuests'), refreshSaveBar);

// ============================================================================
// 출석 일괄 저장 (체크 후 버튼으로 반영)
// ============================================================================
function getAttendanceChecks() {
    return Array.from(document.querySelectorAll('#teamMemberList .attendance-check'));
}

// 체크가 뜻하는 출결 값. 체크=출석, 해제=결석. 지난 기수 이수자(◎)는 해제해도 결석이 아니라 ◎ 그대로다.
// 저장된 O 를 다시 푸는 경우는 GAS 가 가린다 — 원래 ◎ 였으면 X 를 보내도 ◎ 로 되돌려 준다.
const attTargetStatus = (cb) => (cb.checked ? 'O' : cb.dataset.initialStatus === '◎' ? '◎' : 'X');

// 저장해야 할 사람들.
//
// 체크박스의 켜짐/꺼짐만 비교하면 안 된다. 아직 아무 표시도 없는 사람(빈칸)은
// 화면에서 '해제' 와 똑같이 보이기 때문이다. 그래서 튜터가 출석자만 체크하고
// 저장하면 O 만 들어가고 나머지는 빈칸으로 남았다 — 결석이 하나도 기록되지 않았다.
//
// 값끼리 비교한다. 빈칸('')과 결석('X')은 다른 값이므로 빈칸인 사람도 대상이 된다.
// 이미 X 인 사람은 그대로라 빠진다 — 보내는 건수는 늘지 않는다.
// 빈칸이 결석으로 넘어가도 되는 이유: 주차 드롭다운에는 지난(오늘 포함) 주차만
// 올라온다 (pastSessions). 아직 하지 않은 수업은 고를 수가 없으므로,
// 여기 보이는 빈칸은 '아직 안 한 수업' 이 아니라 '기록되지 않은 결석' 이다.
function attendanceEdits() {
    return getAttendanceChecks()
        .filter(cb => !cb.dataset.locked)
        .filter(cb => attTargetStatus(cb) !== cb.dataset.initialStatus);
}

function countAttendanceChanges() {
    return attendanceEdits().length;
}

function refreshSaveBar() {
    const bar = document.getElementById('attendanceSaveBar');
    const btn = document.getElementById('saveAttendanceBtn');
    const info = document.getElementById('attendanceSaveInfo');
    if (!bar || !btn || !info) return;

    const checks = getAttendanceChecks();
    const checkedCount = checks.filter(cb => cb.checked).length;
    // 수업없음(−)은 결석이 아니다. 잠긴 사람과 안 온 이수자(◎)는 결석으로 세지 않는다.
    const open = checks.filter(cb => !cb.checked && !cb.dataset.locked);
    const absentCount = open.filter(cb => attTargetStatus(cb) === 'X').length;
    const carryCount = open.length - absentCount;
    const changes = countAttendanceChanges() + guests.changes();
    const guestCount = guests.checked();

    // 저장하면 어떻게 되는지 눌러 보기 전에 보여 준다 —
    // 체크 안 한 사람이 결석으로 들어간다는 걸 알 수 있어야 한다.
    info.textContent = `출석 ${checkedCount} · 결석 ${absentCount}` + (carryCount ? ` · ◎ ${carryCount}` : '')
        + (guestCount ? ` · 온라인에서 ${guestCount}` : '')
        + (changes ? ` · 저장할 것 ${changes}건` : '');
    btn.disabled = changes === 0;
    btn.textContent = changes === 0 ? '변경 사항 없음' : `출석 반영 (${changes}건)`;
    bar.classList.toggle('has-changes', changes > 0);
}

function setupAttendanceSaveBar() {
    const bar = document.getElementById('attendanceSaveBar');
    if (!bar) return;
    bar.style.display = 'flex';

    getAttendanceChecks().forEach(cb => {
        cb.addEventListener('change', refreshSaveBar);
    });
    refreshSaveBar();
}

async function saveAttendanceBatch() {
    const btn = document.getElementById('saveAttendanceBtn');
    const info = document.getElementById('attendanceSaveInfo');
    if (!btn) return;

    // 값이 달라지는 사람만 보낸다.
    //
    // 전원을 보내면 과제와 −(집계 제외)가 통째로 사라진다. 그 둘은 잠겨 있고,
    // 체크 안 한 ◎ 는 바뀐 것이 아니라 여기까지 오지 않는다 (attendanceEdits 가 걸러 낸다).
    const changed = attendanceEdits();
    const guestEdits = guests.changes();
    if (changed.length === 0 && guestEdits === 0) return;

    const entries = changed.map(cb => ({
        name: cb.dataset.name,
        phone: cb.dataset.phone,
        status: attTargetStatus(cb),
    }));

    const prevText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '저장 중…';

    guests.lock(true);

    const { success, updated, session, error, heldBack = [], heldNote = '' } = changed.length
        ? await updateAttendanceBatch(entries, teamSessionDate || undefined)
        : { success: true, updated: 0 };

    // 온라인에서 오신 분은 따로 보낸다. 앞이 실패했으면 보내지 않는다 — 체크는 그대로 남는다.
    const guest = success ? await guests.save() : { success: true, updated: 0 };
    guests.lock(false);
    const guestSay = !guest.success ? '⚠️ 온라인에서 오신 분은 저장하지 못했습니다' : [guest.updated ? `온라인에서 오신 분 ${guest.updated}명 저장` : '', guest.note].filter(Boolean).join(' · ');
    if (!guest.success) {
        guests.hold();
        alert(`${changed.length ? '조원 출석은 저장했습니다. ' : ''}온라인에서 오신 분 저장 실패: ${guest.error?.message || '알 수 없는 오류'}`);
    }

    const fromCarry = changed.some(cb => cb.dataset.initialStatus === '◎');
    if (success && (heldBack.length || fromCarry) && currentRenderedTeam) {
        // 시트에서 먼저 바뀌었거나 ◎ 로 남은 사람이 있다 — 그 칸은 데이터 계층이 시트 값으로 바꿔 두었다.
        // 체크 상태를 그 값으로 다시 그려야 화면과 시트가 맞는다. ◎ → O 도 이름 옆 ◎ 를 떼려면 다시 그린다.
        renderTeamMembers(getTeamMembers(currentRenderedTeam.name),
                          currentRenderedTeam.name, currentRenderedTeam.role);
        const msg = document.getElementById('attendanceSaveInfo');
        if (msg) {
            msg.textContent = `✅ ${[`${updated ?? 0}건 저장`, heldNote, guestSay].filter(Boolean).join(' · ')}`;
        }
        return;
    }

    if (success) {
        // 저장 성공 → 지금 화면 상태를 새 기준선으로.
        // 잠긴 사람(과제 · −)은 손대지 않는다 — 그 값은 시트에서만 바뀐다.
        getAttendanceChecks().forEach(cb => {
            if (cb.dataset.locked) return;
            cb.dataset.initialStatus = attTargetStatus(cb);
        });
        if (info) {
            info.textContent = '✅ ' + [changed.length ? `${session ? session + ' ' : ''}${updated ?? entries.length}건 저장 완료` : '', guestSay].filter(Boolean).join(' · ');
        }
        if (!guest.success) { refreshSaveBar(); return; }
        // 요약 카드 갱신
        if (currentRenderedTeam) {
            const summaryEl = document.getElementById('teamSummaryCard');
            if (summaryEl) renderTeamSummary(summaryEl, getTeamMembers(currentRenderedTeam.name));
        }
        setTimeout(refreshSaveBar, 2500);
    } else {
        alert('출석 저장 실패: ' + (error?.message || '알 수 없는 오류'));
        btn.textContent = prevText;
        btn.disabled = false;
    }
}

// ============================================================================
// 조 전체 출석표 (매트릭스 모달)
// ============================================================================

// 표 그리기(buildSessionColumns · mxProgressHtml · renderTeamMatrix)는
// scripts/attendance-matrix.js 로 옮겼다. 관리자 조별보기가 같은 표를 쓴다.

// 접혀 있는가. 모달을 열 때마다 접힌 상태로 되돌린다 —
// 지난번에 펼쳐 뒀다고 다음 조까지 펼쳐 놓으면 늘 가로로 넓은 표가 된다.
let matrixExpanded = false;

function drawMatrix() {
    if (!currentRenderedTeam) return;
    const members = getTeamMembers(currentRenderedTeam.name);
    const info = renderTeamMatrix(
        document.getElementById('matrixScroll'),
        currentRenderedTeam.name, members, { expanded: matrixExpanded });

    const titleEl = document.getElementById('matrixTitle');
    if (titleEl) titleEl.textContent = `👥 ${currentRenderedTeam.name} 전체 현황 (${members.length}명)`;

    renderMatrixFold(document.getElementById('matrixFoldBtn'), info, matrixExpanded, () => {
        matrixExpanded = !matrixExpanded;
        drawMatrix();
    });
}

function openMatrixModal() {
    if (!currentRenderedTeam) return;
    matrixExpanded = false;          // 열 때마다 접힌 상태로
    drawMatrix();
    const modal = document.getElementById('matrixModal');
    if (modal) {
        modal.classList.add('active');
        modal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
    }
}

function closeMatrixModal() {
    const modal = document.getElementById('matrixModal');
    if (modal) {
        modal.classList.remove('active');
        modal.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = 'auto';
    }
}

// ============================================================================
// 7. 조 요약 카드
// ============================================================================
let currentRenderedTeam = null; // 현재 표시 중인 조 (요약 카드 갱신용)

// 요약 카드만 재렌더 (체크박스 리스트는 그대로 유지)
function renderTeamSummary(summaryEl, members) {
    const upper = (v) => String(v || '').trim().toUpperCase();
    const key = currentSessionKey();
    // ◎(지난 기수 이수)는 이번에 온 것이 아니라 따로 센다 — 왔으면 O 로 바뀐다. 아래 저장줄과 같은 셈이다.
    const presentCount = members.filter(m => attendanceOf(m, key) === 'O').length;
    const carryCount   = members.filter(m => attendanceOf(m, key) === '◎').length;
    // 아직 안 찍은 사람을 결석으로 세지 않는다. 결석은 X 로 기록된 것만.
    const absentCount  = members.filter(m => attendanceOf(m, key) === 'X').length;
    const kimbapCount  = members.filter(m => upper(m.lunch) === 'O').length;
    summaryEl.innerHTML = `
        <div class="stat">
            <div class="stat-value">${members.length}</div>
            <div class="stat-label">총원</div>
        </div>
        <div class="stat present">
            <div class="stat-value">${presentCount}</div>
            <div class="stat-label">✅ 출석${carryCount ? ` · ◎ ${carryCount}` : ''}</div>
        </div>
        <div class="stat absent">
            <div class="stat-value">${absentCount}</div>
            <div class="stat-label">❌ 결석</div>
        </div>
        <div class="stat lunch">
            <div class="stat-value">${kimbapCount}</div>
            <div class="stat-label">🍙 김밥</div>
        </div>
    `;
}

// ============================================================================
// 조 수료 전망 — 한 줄 요약 + '챙길 사람' 펼치기
//
// 튜터가 매주 볼 숫자는 사실 한 줄이다. 조원마다 배지를 달면 명단이 시끄럽고,
// 무엇보다 '너 수료 못 해' 를 튜터가 전하는 구조가 된다.
// 그래서 평소엔 숫자만 두고, 누르면 챙길 사람과 '할 일' 만 펼친다.
// 계산은 members-data 의 getCompletionOutlook 한 곳에서 온다.
// ============================================================================
let teamOutlookOpen = false;

// 튜터가 그대로 읽어 전할 수 있는 말로. 판정이 아니라 할 일을 적는다.
function outlookTodo(o) {
    // 안 찍은 주차가 있으면 그것부터다. 전망을 말할 상황이 아니다 —
    // 튜터가 찍기만 하면 숫자가 통째로 달라진다.
    if (o.unmarked) return `지난 ${o.pastUnmarked}주차 출석을 아직 안 찍었습니다`;
    if (o.bucket === 'ontrack' || o.bucket === 'going') return `앞으로 ${o.gap}회 더`;
    if (o.bucket === 'atrisk')  return `남은 강의 전부 + 과제·소감문 ${o.needHomework}건`;
    // 산술적으로 이미 어려운 경우. 튜터 화면에서는 단정하지 않는다 —
    // 사정을 아는 것은 담당 교역자이고, 예외 판단도 그쪽 몫이다.
    return '담당 교역자와 의논이 필요합니다';
}

function renderTeamOutlook(el, members) {
    if (!el) return;

    const rows = members
        .map(m => ({ m, o: getCompletionOutlook(m) }))
        .filter(x => x.o);

    // 판정 자료가 아직 안 왔으면 빈 줄을 남기지 않는다
    if (!rows.length) { el.style.display = 'none'; return; }
    el.style.display = 'block';

    // 안 찍은 주차가 있는 사람은 전망에서 뺀다. 아직 결과가 정해지지 않았고,
    // 튜터가 할 일도 '연락' 이 아니라 '출석 찍기' 다.
    const unmarked = rows.filter(x => x.o.unmarked);
    const known    = rows.filter(x => !x.o.unmarked);
    const n = k => known.filter(x => x.o.bucket === k).length;

    // 챙길 사람 = 손을 써야 결과가 바뀌는 사람. 미기록도 여기 넣는다 —
    // 그것도 튜터가 지금 해야 할 일이다.
    const care = [...unmarked,
                  ...known.filter(x => x.o.bucket === 'atrisk' || x.o.bucket === 'gone')]
        .sort((a, b) => Number(b.o.unmarked) - Number(a.o.unmarked)
                     || a.o.gap - b.o.gap
                     || String(a.m.name).localeCompare(String(b.m.name), 'ko'));

    const open = teamOutlookOpen && care.length > 0;
    const remain = rows[0].o.remain;

    el.innerHTML = `
        <div class="to-line">
            <span class="to-total">우리 조 ${rows.length}명</span>
            <span class="to-stat done">수료 ${n('done')}</span>
            <span class="to-stat ok" title="앞으로 ${ONTRACK_WITHIN}회 안에 16회를 채우는 사람입니다">예정 ${n('ontrack')}</span>
            ${n('going') ? `<span class="to-stat go" title="보충 없이 채울 수 있지만 아직 여러 회 남았습니다">진행 중 ${n('going')}</span>` : ''}
            ${unmarked.length ? `<span class="to-stat warn">기록 없음 ${unmarked.length}</span>` : ''}
            ${care.length
                ? `<button type="button" class="to-care${open ? ' open' : ''}"
                           id="teamOutlookToggle" aria-expanded="${open}">
                       챙길 사람 ${care.length} <span class="to-caret">${open ? '▴' : '▾'}</span>
                   </button>`
                : '<span class="to-stat ok">챙길 사람 없음</span>'}
        </div>
        <!-- '예정' 이 무슨 뜻인지 적어 둔다. 기수 초반에는 결석만 없으면
             거의 다 예정으로 잡히는데, 근거를 안 적어 두면 오해한다. -->
        <div class="to-basis">‘예정’은 <b>앞으로 ${ONTRACK_WITHIN}회 안에</b> 채워지는 사람입니다. 남은 강의는 ${remain}회.</div>
        ${open ? `<div class="to-list">${care.map(x => `
            <div class="to-item${x.o.unmarked ? ' unmarked' : ''}">
                <span class="to-name">${x.m.name}<span class="to-phone">${x.m.phone || ''}</span></span>
                <span class="to-score">${x.o.p.credited}<span class="to-of">/${x.o.p.required}</span></span>
                <span class="to-todo">${outlookTodo(x.o)}</span>
            </div>`).join('')}</div>` : ''}
    `;

    const btn = document.getElementById('teamOutlookToggle');
    if (btn) btn.addEventListener('click', () => {
        teamOutlookOpen = !teamOutlookOpen;
        renderTeamOutlook(el, members);
    });
}

// ============================================================================
// 8. 에러 표시
// ============================================================================
function showError(msg) {
    elements.errorText.innerHTML = msg;
    elements.errorMessage.style.display = 'flex';
    elements.resultContainer.style.display = 'none';
    const sd = document.getElementById('statusDetailContainer');
    if (sd) sd.style.display = 'none';
    const ms = document.getElementById('myStatusCard');
    if (ms) ms.style.display = 'none';
}

// ============================================================================
// 9. 이벤트 리스너
// ============================================================================
function initEventListeners() {
    const safeAdd = (el, event, handler, name) => {
        if (el) el.addEventListener(event, handler);
        else console.warn(`⚠️ ${name} 요소 없음, 리스너 스킵`);
    };

    safeAdd(elements.searchBtn, 'click', searchMember, 'searchBtn');
    safeAdd(elements.closeBtn, 'click', () => { elements.resultContainer.style.display = 'none'; }, 'closeBtn');
    safeAdd(elements.themeToggle, 'click', () => { document.body.classList.toggle('dark-mode'); }, 'themeToggle');
    safeAdd(elements.adminBtn, 'click', () => { elements.adminModal.classList.add('active'); showGoogleLogin(); }, 'adminBtn');
    safeAdd(elements.adminClose, 'click', () => { elements.adminModal.classList.remove('active'); }, 'adminClose');

    safeAdd(document.getElementById('adminGoogleBtn'), 'click', () => {
        sayAdminLogin('');
        startGoogleLogin().catch(() => sayAdminLogin('이 브라우저에서는 구글 로그인을 열 수 없습니다.'));
    }, 'adminGoogleBtn');

    if (elements.adminForm) {
        elements.adminForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const id = document.getElementById('adminId').value;
            const pw = document.getElementById('adminPassword').value;
            const errorElement = document.getElementById('adminLoginError');
            if (errorElement) errorElement.style.display = 'none';   // 다시 시도하면 옛 오류를 지운다

            if (id === 'plc' && pw === 'plc1234') {
                // 성공은 알리지 않는다. 화면이 넘어가는 것이 곧 성공이다 —
                // 확인 버튼을 한 번 더 누르게 할 이유가 없다.
                sessionStorage.setItem('adminLoggedIn', 'true');
                // 버전을 달고 넘어간다.
                //
                // 앞단 CDN 이 /admin.html 을 오래 붙들고 있어서, 배포는 됐는데
                // 몇 주 전 화면이 나오는 일이 있었다. 쿼리가 붙으면 캐시가
                // 본 적 없는 주소가 되어 원본까지 간다.
                //
                // ?x=1 처럼 고정값을 쓰면 안 된다 — 그 주소도 곧 캐시된다.
                // 배포마다 숫자가 바뀌어야 매번 새 주소가 된다.
                // (아래 ?v= 는 버전 올릴 때 나머지와 함께 자동으로 바뀐다)
                window.location.href = 'admin.html?v=143';
            } else if (errorElement) {
                errorElement.style.display = 'block';
                errorElement.textContent = "아이디 또는 비밀번호가 틀렸습니다.";
            }
        });
    }

    safeAdd(elements.phoneInput, 'keypress', (e) => {
        if (e.key === 'Enter' && !elements.searchBtn.disabled) searchMember();
    }, 'phoneInput');

    // "다른 사람으로 조회" — 저장된 검색 지우기
    safeAdd(elements.clearRememberedBtn, 'click', () => {
        clearLastSearch();
        elements.nameInput.value = '';
        elements.phoneInput.value = '';
        elements.clearRememberedBtn.style.display = 'none';
        elements.resultContainer.style.display = 'none';
        elements.nameInput.focus();
    }, 'clearRememberedBtn');

    // 폰트 크기 토글
    safeAdd(elements.fontScaleToggle, 'click', cycleFontScale, 'fontScaleToggle');

    // 출석 일괄 저장
    safeAdd(document.getElementById('saveAttendanceBtn'), 'click', saveAttendanceBatch, 'saveAttendanceBtn');

    // 조 전체 출석표 모달
    safeAdd(document.getElementById('openMatrixBtn'), 'click', openMatrixModal, 'openMatrixBtn');
    safeAdd(document.getElementById('matrixCloseBtn'), 'click', closeMatrixModal, 'matrixCloseBtn');
    const matrixModal = document.getElementById('matrixModal');
    safeAdd(matrixModal, 'click', (e) => {
        if (e.target === matrixModal) closeMatrixModal();
    }, 'matrixModal');
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && matrixModal?.classList.contains('active')) closeMatrixModal();
    });
}

// 저장된 마지막 검색이 있으면 자동 채움 + "다른 사람으로 조회" 버튼 노출
function applyLastSearch() {
    const last = loadLastSearch();
    if (!last) return;
    if (elements.nameInput)  elements.nameInput.value  = last.name;
    if (elements.phoneInput) elements.phoneInput.value = last.phone;
    if (elements.clearRememberedBtn) elements.clearRememberedBtn.style.display = 'block';
}

// ============================================================================
// Service Worker — 새 버전 자동 적용
// 실제 구현은 scripts/sw-update.js 에 있다. admin.js 도 같은 것을 쓴다 —
// 여기에만 두었더니 관리자 페이지가 갱신되지 않았다.
registerServiceWorker();

// 구글 로그인 (scripts/admin-auth.js). Supabase 에서 켜기 전에는 단추가 안 나온다.
async function showGoogleLogin() {
    const box = document.getElementById('adminGoogle');
    if (box?.hidden) box.hidden = !(await googleLoginReady());
}

function sayAdminLogin(text) {
    const el = document.getElementById('adminLoginError');
    if (!el) return;
    el.textContent = text;
    el.style.display = text ? 'block' : 'none';
}

async function finishGoogle() {
    const btn = document.getElementById('adminGoogleBtn'), box = document.getElementById('adminGoogle');
    if (!btn || !box) return;
    elements.adminModal.classList.add('active');
    box.hidden = false;
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = '구글 계정을 확인하고 있습니다…';
    const { success, message } = await finishGoogleLogin();
    if (success) {
        sessionStorage.setItem('adminLoggedIn', 'true');
        window.location.href = 'admin.html?v=143';
        return;
    }
    btn.disabled = false;
    btn.textContent = label;
    sayAdminLogin(message);
}

function initModal() {
    const imageModal = document.getElementById('imageModal');
    const modalImage = document.getElementById('modalImage');
    const mapImage = document.getElementById('mapImage');
    const modalClose = document.getElementById('modalClose');
    if (!mapImage) return;
    mapImage.addEventListener('click', () => {
        modalImage.src = mapImage.src;
        imageModal.classList.add('active');
        document.body.style.overflow = 'hidden';
    });
    function closeModal() {
        if (imageModal) {
            imageModal.classList.remove('active');
            document.body.style.overflow = 'auto';
        }
    }
    if (imageModal) imageModal.addEventListener('click', closeModal);
    if (modalClose) modalClose.addEventListener('click', (e) => { e.stopPropagation(); closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
}

// ============================================================================
// 10. 실행
// ============================================================================
window.addEventListener('load', () => {
    console.log("=== 페이지 로드 ===");
    console.log("캐시 상태:", getCacheInfo());

    loadData().then(() => {
        console.log("데이터 로드 완료:", getCacheInfo());
    }).catch(err => {
        console.error("❌ loadData 실패:", err);
    });

    try { initEventListeners(); } catch (err) { console.error("initEventListeners 에러:", err); }
    try { initModal(); } catch (err) { console.error("initModal 에러:", err); }
    try { applyLastSearch(); } catch (err) { console.error("applyLastSearch 에러:", err); }
    if (isGoogleReturn()) finishGoogle();
});
