// 데이터 계층. 백엔드(Supabase)는 이 모듈 안에만 있다.
import { adminDb, adminSignOut, hasAdminSession, verifyAdmin } from './scripts/admin-auth.js?v=156';
import {
    ensureLoaded,
    getMembers,
    getSessions,
    getTeams,
    getSessionKey,
    getCurrentSessionDate,
    getTeamMembers,
    updateAttendanceBatch,
    getCohortId,
    refresh,
    getKimbapDetail,
    getHomeworkList,
    splitLinks,
    getProgress,
    getCompletionOutlook,
    getRemainingClassSessions,
    ONTRACK_WITHIN,
    subscribe,
    isTutorRole,
    getOnsite,
    getOnsiteGuests,
} from './scripts/members-data.js?v=156';
import { matches as hangulMatches } from './scripts/hangul.js?v=156';
import { registerServiceWorker } from './scripts/sw-update.js?v=156';
import { createOnsiteAdmin } from './scripts/onsite.js?v=156';
import { createKimbapAdmin } from './scripts/kimbap.js?v=156';
import { sbPostGas, sbSelect, sbSelectAll } from './scripts/supabase-config.js?v=156';
// 조별 전체 출석표. 튜터 화면(script.js)과 같은 코드를 쓴다 —
// 세션명 정규화를 여기서 prNormalizeSession 이라는 이름으로 한 벌 더 갖고 있었다.
import {
    normalizeSessionKey as prNormalizeSession,
    homeworkSessionKey,
    homeworkCountText,
    isMakeupType,
    pastCohortOf,
    renderTeamMatrix,
    renderMatrixFold,
} from './scripts/attendance-matrix.js?v=156';

// 로그인 확인. 세션이 없으면 바로 내보내고, 있으면 아직 관리자인지 서버에 묻는다.
// 연결이 안 돼 모를 때(unknown)는 내보내지 않는다 — 잠깐 끊긴 것으로 작업을 잃게 하지 않는다.
if (!hasAdminSession()) {
    window.location.href = 'index.html';
} else {
    verifyAdmin().then(state => {
        if (state !== 'denied') return;
        alert('로그인이 끝났습니다. 다시 로그인해 주세요.');
        window.location.href = 'index.html';
    });
}

// 지금 돌고 있는 버전.
//
// import.meta.url 은 '실제로 불러온' 주소다. HTML 에 적힌 값이 아니라
// 브라우저가 정말 받아온 파일의 주소라, 캐시에 걸려 옛 파일이 돌고 있으면
// 옛 번호가 그대로 나온다. 그래서 이 값은 거짓말을 하지 않는다.
//
// 화면에 띄우는 이유: 고친 게 안 보인다고 할 때 원인이 코드인지 캐시인지
// 구분할 방법이 없어 같은 자리를 몇 번씩 판 적이 있다. 번호 하나면 끝난다.
const APP_VERSION = new URL(import.meta.url).searchParams.get('v') || '?';

// ============================================================================
// DOM 요소
// ============================================================================
const themeToggle = document.getElementById('themeToggle');
const logoutBtn = document.getElementById('logoutBtn');
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');

// 검색 모드

// 조별/개인별 보기
const teamsGrid = document.getElementById('teamsGrid');
const membersGrid = document.getElementById('membersGrid');
const teamModal = document.getElementById('teamModal');
const teamModalClose = document.getElementById('teamModalClose');
const teamModalTitle = document.getElementById('teamModalTitle');
const teamMembersList = document.getElementById('teamMembersList');
const teamFilter = document.getElementById('teamFilter');
const memberFilter = document.getElementById('memberFilter');

const kimbap = createKimbapAdmin(document.getElementById('kimbapPanel'));

// ============================================================================
// 데이터 로드
// ============================================================================
async function loadData() {
    try {
        // 캐시 있으면 즉시 렌더 (백그라운드 갱신은 자동)
        await ensureLoaded({
            onBackgroundRefreshError: (err) => console.warn('배경 갱신 실패:', err),
        });
        console.log('✅ 데이터 로드:', getCohortId(), getMembers().length, '명');
    } catch (error) {
        console.error('❌ 데이터 로드 예외 (네트워크/캐시):', error);
    } finally {
        // 버전은 데이터를 못 받아왔을 때도 보여야 한다 — 그때가 제일 알고 싶은 순간이다
        const badge = document.querySelector('.admin-badge');
        if (badge) {
            badge.textContent =
                `${getCohortId() ? getCohortId() + ' · ' : ''}관리자 · v${APP_VERSION}`;
        }
        try { renderTeamsView(); } catch (e) { console.error(e); }
        try { renderMembersView(); } catch (e) { console.error(e); }
        try { initAttendanceTab(); } catch (e) { console.error(e); }
        try { initPrintTab(); } catch (e) { console.error(e); }
        try { initAbsenceTab(); } catch (e) { console.error(e); }
        try { initCompletionTab(); } catch (e) { console.error(e); }
        // 마지막으로 동기화가 끝난 시각. 8/21 정오 크론이 조용히 죽어 하루를
        // 잃었을 때 가장 아쉬웠던 정보다 — 화면만 보고 '언제 것인지' 를 안다.
        showLastSynced();
    }
}

// 기수 전환 감지 — 배경 갱신 중에 새 기수가 들어오면 화면 전체를 다시 그린다
subscribe((event) => {
    if (event.type === 'cohort-changed') {
        console.log(`기수 전환: ${event.from} → ${event.to}`);
        renderTeamsView();
        renderMembersView();
        initAttendanceTab();
        onsite?.reset();
        kimbap.reset();
        initPrintTab();
        initAbsenceTab();
        alert(`${event.to} 명단으로 갱신되었습니다.`);
        return;
    }
    if (event.type !== 'refresh') return;

    // 배경 갱신이 끝났다. 화면은 캐시로 먼저 그려졌으니 여기서 새 값으로 바꾼다.

    // 검색어를 넣어 둔 채로 갱신이 오면 필터를 그대로 유지한다.
    // 인자 없이 부르면 목록이 전체로 돌아가 엉뚱한 화면으로 보인다.
    renderTeamsView(teamFilter?.value.trim() || '');
    renderMembersView(memberFilter?.value.trim() || '');

    // 조 모달이 열려 있으면 그 안도 새 값으로 바꾼다 (열 때 뜬 스냅숏이라 안 따라온다)
    if (teamModal?.classList.contains('active') && openTeamName) {
        showTeamMembers({ name: openTeamName, members: getTeamMembers(openTeamName),
                          location: getTeamMembers(openTeamName)[0]?.location || '' });
    }

    // 출석 화면은 반드시 같이 갱신해야 한다. 이 화면만 값을 attBaseline/attDraft 에
    // 스냅숏으로 떠 놓기 때문에, 갱신하지 않으면 옛 값이 화면에 남는다.
    // 실제로 ◎ 인 사람이 빈칸으로 보였고, 그 상태에서 '빈칸 → 결석' 을 누르는 바람에
    // 지난 기수 이수자가 결석으로 저장된 일이 있었다.
    try { initPrintTab(); } catch (e) { console.error(e); }
    try { initAbsenceTab(); } catch (e) { console.error(e); }

    if (attChanges().length === 0) {
        initAttendanceTab();
    } else {
        // 편집 중이면 덮지 않는다 (입력하던 것이 날아간다). 대신 옛 값임을 알린다.
        attStale = true;
        updateAttSummary();
    }
    onsite?.refresh();
    kimbap.refresh();
});

// ============================================================================
// 검색칸 지우기 (✕)
//
// 필터는 자주 지우고 다시 친다. 한 글자씩 지우게 두면 성가시고,
// 화면이 큰 기기에서는 백스페이스를 오래 눌러야 한다.
// 입력칸을 감싸고 오른쪽에 ✕ 를 얹는다 — 값이 있을 때만 보인다.
//
// 지운 뒤 input 이벤트를 직접 쏜다. 그래야 이미 붙어 있는 필터·오류 숨김
// 리스너가 그대로 돈다. 여기서 화면을 다시 그리지 않는 이유다.
// ============================================================================
function attachClearButton(input) {
    if (!input || input.dataset.clearable) return;
    input.dataset.clearable = '1';

    const wrap = document.createElement('div');
    wrap.className = 'input-clearable';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'input-clear';
    btn.setAttribute('aria-label', '입력 지우기');
    btn.textContent = '✕';
    wrap.appendChild(btn);

    const sync = () => { btn.style.display = input.value ? 'flex' : 'none'; };
    sync();
    input.addEventListener('input', sync);

    btn.addEventListener('click', () => {
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        sync();
        input.focus();
    });
}

[teamFilter, memberFilter].forEach(attachClearButton);

// ============================================================================
// 테마 / 로그아웃 / 탭
// ============================================================================
document.body.classList.remove('dark-mode');
themeToggle?.addEventListener('click', () => {
    document.body.classList.toggle('dark-mode');
});

logoutBtn?.addEventListener('click', () => {
    if (confirm("로그아웃 하시겠습니까?")) {
        adminSignOut();
        window.location.href = 'index.html';
    }
});

tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        const tabName = btn.dataset.tab;
        tabBtns.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`${tabName}Tab`).classList.add('active');
        // 기수 결과는 이 탭을 열 때 처음 가져온다 — 다른 탭만 쓰는 날에는 부를 이유가 없다
        if (tabName === 'results') openResultsTab();
        if (tabName === 'kimbap') kimbap.open();
        // 닫혀 있는 동안 그린 출석부는 메모가 칸에 맞는지 잴 수 없었다
        if (tabName === 'print') { prFitMemos(); renderPrintMemos(); loadPrintMemos(); }
    });
});

// ============================================================================
// 조별 보기
// ============================================================================
let allTeams = [];

// 어느 수업의 김밥인지 — 다가오는 수업 것이다 (scripts/members-data.js 의 markLunch)
const lunchWhen = (members) => { const d = members.find(m => m.lunchDate)?.lunchDate; return d ? `${d} ` : ''; };

// 담당교역자를 읽는 단 하나의 자리. 결석 현황도 이걸 쓴다 (abPastorOf 로 재수출).
//
// 데이터 계층은 DB 의 pastor 를 '담당교역자' 라는 키로 넣는다
// (scripts/members-data.js 의 buildMemberRow). 한때 이 화면이 m.pastor 를 읽어
// 늘 undefined 였고, 조 카드의 교역자 칸이 아무 소리 없이 빈 채로 나왔다.
const pastorOf = (m) => String(m['담당교역자'] || '').trim();

// 조를 대표하는 교역자. 조장(튜터)의 담당자를 쓰고, 없으면 조에서 가장 많은 이름.
//
// 조원마다 담당 교역자가 다를 수 있어서 '한 명' 을 골라야 한다.
// 조장 기준이 원칙이고, 조장이 비어 있는 조를 위해 최빈값 폴백을 둔다.
function teamPastor(team) {
    const leader = team.members.find(m => isTutorRole(m.role));
    if (leader && pastorOf(leader)) return pastorOf(leader);

    const counts = new Map();
    for (const m of team.members) {
        const p = pastorOf(m);
        if (p) counts.set(p, (counts.get(p) || 0) + 1);
    }
    let best = '';
    for (const [name, n] of counts) if (!best || n > counts.get(best)) best = name;
    return best;
}

function renderTeamsView(filterText = '') {
    const teamGroups = {};
    getMembers().forEach(member => {
        if (!teamGroups[member.team]) {
            teamGroups[member.team] = {
                name: member.team,
                location: member.location,
                members: []
            };
        }
        teamGroups[member.team].members.push(member);
    });

    // 정렬하지 않는다. getMembers() 가 시트 행 순서(sheet_row)로 와 있으므로
    // 조가 처음 나온 순서가 곧 시트의 조 순서다 — 다른 화면과 같은 순서가 된다.
    //
    // 한때 접두 표(['새','남','여','DG','M','W'])로 세웠는데, 표에 없는 이름이 오면
    // indexOf 가 -1 이라 맨 앞으로 튀었다. 'V3' 조를 만들자 그렇게 됐다.
    // 이름을 보고 짐작하는 방식은 새 조가 생길 때마다 고쳐야 한다.
    const sortedTeams = Object.values(teamGroups);

    allTeams = sortedTeams;

    // 교역자 이름으로도 찾는다 — '김목사가 맡은 조' 를 훑을 일이 자주 있다.
    const filteredTeams = filterText
        ? sortedTeams.filter(team =>
            hangulMatches(team.name, filterText) ||
            hangulMatches(team.location, filterText) ||
            hangulMatches(teamPastor(team), filterText)
          )
        : sortedTeams;

    teamsGrid.innerHTML = '';
    if (filteredTeams.length === 0) {
        teamsGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-light); font-size: 16px;">검색 결과가 없습니다.</div>';
        return;
    }

    filteredTeams.forEach(team => {
        const kimbapCount = team.members.filter(m => (m.lunch || '').toUpperCase() === 'O').length;
        const representativePastor = teamPastor(team);

        const card = document.createElement('div');
        card.className = 'team-card';
        card.innerHTML = `
            <div class="team-card-header">
                <div class="team-card-name">${team.name}</div>
                <div class="team-card-count">${team.members.length}명</div>
            </div>
            <div class="team-card-location" style="display: flex; justify-content: space-between; align-items: center;">
                <span>${team.location}</span>
                <span style="opacity: 0.85;">${representativePastor}</span>
            </div>
            <div class="team-card-kimbap" style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                <span class="info-text">🍱 ${lunchWhen(team.members)}김밥 ${kimbapCount}개 (${team.members.length}명 중)</span>
                <span style="display:flex; gap:6px;">
                    <button class="mx-extra-btn action-btn btn-roster">명단 보기</button>
                    <button class="mx-extra-btn action-btn btn-matrix">📊 출석부</button>
                </span>
            </div>
        `;

        // 카드 클릭이 명단을 열기 때문에 버튼은 전파를 끊어야 한다
        const rosterBtn = card.querySelector('.btn-roster');
        if (rosterBtn) {
            rosterBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                showTeamMembers(team);
            });
        }
        const matrixBtn = card.querySelector('.btn-matrix');
        if (matrixBtn) {
            matrixBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                openMatrixModal(team.name, team.members);
            });
        }

        card.addEventListener('click', () => openMatrixModal(team.name, team.members));
        teamsGrid.appendChild(card);
    });
}

teamFilter?.addEventListener('input', (e) => {
    renderTeamsView(e.target.value.trim());
});

// 지금 열려 있는 조. 배경 갱신이 오면 이 이름으로 다시 그린다.
let openTeamName = null;

// ── 조 전체 출석표 모달 ──────────────────────────────────────────────────
// 그리는 것은 scripts/attendance-matrix.js 가 한다. 튜터가 보는 표와 같은 코드다.
let mxTeam = null;               // { name, members }
let mxExpanded = false;          // 열 때마다 접힌 상태로 되돌린다

function drawAdminMatrix() {
    if (!mxTeam) return;
    const info = renderTeamMatrix(
        document.getElementById('matrixScroll'),
        mxTeam.name, mxTeam.members, { expanded: mxExpanded });

    const titleEl = document.getElementById('matrixTitle');
    if (titleEl) titleEl.textContent = `👥 ${mxTeam.name} 전체 현황 (${mxTeam.members.length}명)`;

    renderMatrixFold(document.getElementById('matrixFoldBtn'), info, mxExpanded, () => {
        mxExpanded = !mxExpanded;
        drawAdminMatrix();
    });
}

function openMatrixModal(teamName, members) {
    mxTeam = { name: teamName, members };
    mxExpanded = false;
    drawAdminMatrix();
    const modal = document.getElementById('matrixModal');
    if (!modal) return;
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
}

function closeMatrixModal() {
    const modal = document.getElementById('matrixModal');
    if (!modal) return;
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = 'auto';
}

// 닫는 길 셋 — 튜터 화면(script.js:1319~1326)과 같게 맞춘다
document.getElementById('matrixCloseBtn')?.addEventListener('click', closeMatrixModal);
document.getElementById('matrixModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'matrixModal') closeMatrixModal();
});
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (document.getElementById('matrixModal')?.classList.contains('active')) closeMatrixModal();
});

function showTeamMembers(team) {
    openTeamName = team.name;
    const kimbapCount = team.members.filter(m => (m.lunch || '').toUpperCase() === 'O').length;
    teamModalTitle.textContent = `${team.name} (${team.members.length}명 / 🍱 ${lunchWhen(team.members)}김밥 ${kimbapCount}개) · ${team.location}`;

    teamMembersList.innerHTML = '';
    team.members.forEach(member => {
        const isKimbap = (member.lunch || '').toUpperCase() === 'O';
        const kimbapBadge = isKimbap
            ? `<span class="kimbap-badge kimbap-yes">🍱 김밥 O</span>`
            : `<span class="kimbap-badge kimbap-no">김밥 X</span>`;

        const card = document.createElement('div');
        card.className = 'team-member-card';
        card.innerHTML = `
            <div class="team-member-id">${member.name} (${member.phone})</div>
            <div class="team-member-kimbap">${kimbapBadge}</div>
            <div class="team-member-age">${member.age}세</div>
        `;
        teamMembersList.appendChild(card);
    });

    teamModal.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function closeTeamModal() {
    openTeamName = null;
    teamModal.classList.remove('active');
    document.body.style.overflow = 'auto';
}

teamModalClose?.addEventListener('click', closeTeamModal);
teamModal?.addEventListener('click', (e) => {
    if (e.target === teamModal) closeTeamModal();
});

// ============================================================================
// 개인별 보기
// ============================================================================
function renderMembersView(filterText = '') {
    const sortedMembers = [...getMembers()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));

    const filteredMembers = filterText
        ? sortedMembers.filter(member =>
            hangulMatches(member.name, filterText) ||
            hangulMatches(member.name + member.phone, filterText) ||
            hangulMatches(member.team, filterText) ||
            hangulMatches(member.location, filterText)
          )
        : sortedMembers;

    membersGrid.innerHTML = '';
    if (filteredMembers.length === 0) {
        membersGrid.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 40px; color: var(--text-light); font-size: 16px;">검색 결과가 없습니다.</div>';
        return;
    }

    filteredMembers.forEach(member => {
        const card = document.createElement('div');
        card.className = 'member-card';
        card.innerHTML = `
            <div class="member-card-id">${member.name}${member.phone}</div>
            <div class="member-card-info">
                <div class="member-card-row">
                    <span class="member-card-label">조</span>
                    <span class="member-card-value team">${member.team}</span>
                </div>
                <div class="member-card-row">
                    <span class="member-card-label">나이</span>
                    <span class="member-card-value">${member.age}세</span>
                </div>
                <div class="member-card-row">
                    <span class="member-card-label">위치</span>
                    <span class="member-card-value">${member.location}</span>
                </div>
            </div>
        `;
        card.addEventListener('click', () => openMemberDetail(member));
        membersGrid.appendChild(card);
    });
}

memberFilter?.addEventListener('input', (e) => {
    renderMembersView(e.target.value.trim());
});

// ============================================================================
// 출석 관리
//
// 출석은 DB가 원본이다. 시트에서 고치지 않고 여기서만 기록한다.
// 저장은 set_attendance_batch RPC 한 번으로 끝나고,
// 바꾼 칸만 보낸다 (건드리지 않은 사람은 기존 값 그대로).
// ============================================================================

// 관리자가 찍는 값은 둘뿐이다.
//
// ◎(지난 기수 이수)는 이월 스크립트가 지난 기수 기록에서 뽑고, −(집계 제외)는 커리큘럼상
// 수업이 없는 주차다. 둘 다 손으로 새로 찍지 않는다 — 근거 없는 이수 인정이 생긴다.
// 이미 붙은 ◎ 는 이번에 왔을 때 O 로만 바꿀 수 있고, 결석으로는 바뀌지 않는다 (ATT_CARRY_STATES).
// 한때 그 구분이 없어 이수자 8명이 결석으로 저장된 적이 있다.
const ATT_STATES = [
    { value: 'O', label: 'O', title: '출석' },
    { value: 'X', label: 'X', title: '결석' },
];

// 지난 기수 이수자(◎)의 줄. 오면 O, 안 오면 ◎ 그대로 — 결석 버튼이 없다 (2026-12-27 사용자)
const ATT_CARRY_STATES = [
    { value: 'O', label: 'O', title: '이번에 출석' },
    { value: '◎', label: '◎', title: '안 왔으면 그대로 — 지난 기수에 이수해 결석이 아닙니다' },
];

// 보기 전용. 이 값이 들어 있는 줄은 아예 손댈 수 없게 한다.
// 고쳐야 하면 시트에서 고친다 (출결의 원본은 시트다).
const ATT_LOCKED = {
    '과제': { label: '과제', title: '결석 — 과제·소감문 제출. 시트에서만 고칩니다' },
    '-':   { label: '−',   title: '집계 제외 — 시트에서만 고칩니다' },
};

function isLocked(v) {
    return Object.prototype.hasOwnProperty.call(ATT_LOCKED, normStatus(v));
}
const isCarry = (v) => normStatus(v) === '◎';
const ATT_PREF_KEY = 'plc_admin_att_prefs';
const TEAM_ALL = '__all__';

const attSessionSelect = document.getElementById('attSession');
const attTeamSelect = document.getElementById('attTeam');
const attMeta = document.getElementById('attMeta');
const attCounts = document.getElementById('attCounts');
const attList = document.getElementById('attList');
const attSaveInfo = document.getElementById('attSaveInfo');
const attSaveBtn = document.getElementById('attSaveBtn');

let attSessionDate = null;
let attTeamName = TEAM_ALL;
let attBaseline = new Map();   // uuid → 저장돼 있는 상태
let attDraft = new Map();      // uuid → 화면에서 고른 상태
let attSaving = false;
// 배경 갱신이 왔는데 편집 중이라 반영하지 못한 상태.
// 이때 저장하면 옛 값 기준으로 차이를 계산하므로 사용자에게 알려야 한다.
let attStale = false;

function normStatus(v) {
    const s = String(v ?? '').trim();
    return s === '' ? '' : s.toUpperCase();
}

function attTargets() {
    const rows = attTeamName === TEAM_ALL ? getMembers() : getTeamMembers(attTeamName);
    return rows.filter(m => m._uuid);
}

function loadAttPrefs() {
    try { return JSON.parse(localStorage.getItem(ATT_PREF_KEY) || '{}'); }
    catch { return {}; }
}

function saveAttPrefs() {
    try {
        localStorage.setItem(ATT_PREF_KEY,
            JSON.stringify({ session: attSessionDate, team: attTeamName }));
    } catch { /* 저장 실패는 무시 */ }
}

function initAttendanceTab() {
    if (!attSessionSelect || !attTeamSelect) return;

    const sessions = getSessions();
    const prefs = loadAttPrefs();

    // 주차 — 오름차순 (1강부터 순서대로)
    attSessionSelect.innerHTML = '';
    sessions.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.session_date;
        const name = s.label_norm || '';
        opt.textContent = s.is_class
            ? `${s.label}${name ? ' · ' + name : ''}`
            : `${s.label}${name ? ' · ' + name : ''} (수료 미반영)`;
        attSessionSelect.appendChild(opt);
    });

    const known = new Set(sessions.map(s => s.session_date));
    attSessionDate = (prefs.session && known.has(prefs.session))
        ? prefs.session
        : (getCurrentSessionDate() || sessions[0]?.session_date || null);
    if (attSessionDate && attSessionSelect) attSessionSelect.value = attSessionDate;

    // 조
    const teams = getTeams();
    attTeamSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = TEAM_ALL;
    allOpt.textContent = `전체 (${getMembers().length}명)`;
    attTeamSelect.appendChild(allOpt);
    teams.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t;
        opt.textContent = `${t} (${getTeamMembers(t).length}명)`;
        attTeamSelect.appendChild(opt);
    });
    attTeamName = (prefs.team && (prefs.team === TEAM_ALL || teams.includes(prefs.team)))
        ? prefs.team
        : TEAM_ALL;
    attTeamSelect.value = attTeamName;

    resetAttDraft();
    renderAttList();
    if (!onsite?.dirty()) onsite?.reset();
}

// 화면의 선택 상태를 저장돼 있는 값으로 되돌린다.
function resetAttDraft() {
    attStale = false;
    attBaseline = new Map();
    attDraft = new Map();
    if (!attSessionDate) return;
    const key = getSessionKey(attSessionDate);
    for (const m of attTargets()) {
        const cur = normStatus(m[key]);
        attBaseline.set(m._uuid, cur);
        attDraft.set(m._uuid, cur);
    }
}

function attChanges() {
    const out = [];
    for (const [uuid, status] of attDraft) {
        if (attBaseline.get(uuid) !== status) out.push({ memberUuid: uuid, status });
    }
    return out;
}

function renderAttList() {
    if (!attList) return;

    const targets = attTargets();
    const sessions = getSessions();
    let session = sessions.find(s => s.session_date === attSessionDate);
    if (!session && sessions.length > 0) {
        session = sessions[0];
        attSessionDate = session.session_date;
        if (attSessionSelect) attSessionSelect.value = attSessionDate;
        resetAttDraft();
    }

    if (!attSessionDate || !session) {
        attList.innerHTML = '<div class="att-empty">주차 정보를 불러오지 못했습니다.</div>';
        if (attMeta) attMeta.textContent = '';
        updateAttSummary();
        return;
    }
    if (targets.length === 0) {
        attList.innerHTML = '<div class="att-empty">해당 조에 인원이 없습니다.</div>';
        updateAttSummary();
        return;
    }

    if (attMeta) attMeta.innerHTML = session.is_class
        ? `<b>${session.label}</b> ${session.label_norm || ''} · 수료 카운트에 포함`
        : `<b>${session.label}</b> ${session.label_norm || ''} · <span class="att-meta-off">수료 카운트 제외</span>`;

    let html = '';
    let lastTeam = null;

    for (const m of targets) {
        if (m.team !== lastTeam) {
            lastTeam = m.team;
            html += `<div class="att-group">${escapeHtml(m.team || '미편성')}</div>`;
        }
        const cur = attDraft.get(m._uuid) ?? '';
        const changed = attBaseline.get(m._uuid) !== cur;
        const role = m.role ? `<span class="att-role">${escapeHtml(m.role)}</span>` : '';
        // 온라인 조인데 그 주에 현장으로 오신 분
        const went = getOnsite(m).visits.find(v => v.date === attSessionDate && v.attended);
        const away = went ? `<span class="att-role onsite">현장 ${escapeHtml(went.team)}</span>` : '';

        const locked = ATT_LOCKED[cur];
        const buttons = locked
            ? `<span class="att-locked s-${stateClass(cur)}" title="${locked.title}">${locked.label}</span>`
            : (isCarry(attBaseline.get(m._uuid)) ? ATT_CARRY_STATES : ATT_STATES).map(st => `
            <button type="button"
                    class="att-state${cur === st.value ? ' on s-' + stateClass(st.value) : ''}"
                    data-uuid="${m._uuid}" data-status="${st.value}"
                    title="${st.title}" aria-pressed="${cur === st.value}">${st.label}</button>`).join('');

        html += `
            <div class="att-row${changed ? ' changed' : ''}${cur === '' && !locked ? ' blank' : ''}${locked ? ' locked' : ''}" data-uuid="${m._uuid}">
                <div class="att-who">
                    <span class="att-name">${escapeHtml(m.name)}<span class="att-phone">${escapeHtml(m.phone)}</span></span>
                    ${role}${away}
                </div>
                <div class="att-states">${buttons}</div>
            </div>`;
    }

    attList.innerHTML = html;
    updateAttSummary();
}

function stateClass(v) {
    return { 'O': 'o', '◎': 'd', '과제': 'h', 'X': 'x', '-': 'n' }[v] || 'n';
}

function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g,
        c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function updateAttSummary() {
    const counts = { 'O': 0, '◎': 0, '과제': 0, 'X': 0, '-': 0, '': 0 };
    for (const v of attDraft.values()) counts[v] = (counts[v] ?? 0) + 1;

    if (attCounts) {
        attCounts.innerHTML =
            `<span class="c-o">출석 ${counts['O']}</span>` +
            `<span class="c-d">이월 ${counts['◎']}</span>` +
            `<span class="c-h">과제 ${counts['과제']}</span>` +
            `<span class="c-x">결석 ${counts['X']}</span>` +
            `<span class="c-n">제외 ${counts['-']}</span>` +
            `<span class="c-b">미기록 ${counts['']}</span>`;
    }

    const changes = attChanges();
    if (!attSaveInfo || !attSaveBtn) return;
    if (attStale) {
        attSaveInfo.textContent = changes.length
            ? `${changes.length}명 변경됨 · ⚠️ 새 데이터가 도착했습니다. 저장 후 새로고침하세요`
            : '⚠️ 새 데이터가 도착했습니다. 새로고침하세요';
        attSaveBtn.disabled = changes.length === 0;
        attSaveBtn.textContent = changes.length ? `${changes.length}명 저장` : '저장';
        return;
    }
    if (attSaving) {
        attSaveInfo.textContent = '저장 중…';
        attSaveBtn.disabled = true;
        attSaveBtn.textContent = '저장 중…';
    } else if (changes.length === 0) {
        attSaveInfo.textContent = '변경 사항 없음';
        attSaveBtn.disabled = true;
        attSaveBtn.textContent = '저장';
    } else {
        attSaveInfo.textContent = `${changes.length}명 변경됨`;
        attSaveBtn.disabled = false;
        attSaveBtn.textContent = `${changes.length}명 저장`;
    }
}

// 조별 출석 ↔ 온라인 → 현장. 주차 고르기는 둘이 같이 쓴다.
const onsitePanel = document.getElementById('onsitePanel');
const onsite = onsitePanel ? createOnsiteAdmin(onsitePanel, () => attSessionDate) : null;
document.getElementById('attMode')?.addEventListener('click', (e) => {
    const mode = e.target.closest('[data-mode]')?.dataset.mode;
    if (!mode) return;
    for (const b of e.currentTarget.children) {
        b.classList.toggle('on', b.dataset.mode === mode);
        b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    }
    onsitePanel.hidden = mode !== 'onsite';
    document.getElementById('attTeamPanel').hidden = mode === 'onsite';
    document.getElementById('attTeamField').hidden = mode === 'onsite';
    if (mode === 'onsite') onsite.refresh();
    else if (!attChanges().length) { resetAttDraft(); renderAttList(); }   // 현장 참석으로 바뀐 O 를 새로 읽는다
});

attSessionSelect?.addEventListener('change', () => {
    if ((attChanges().length || onsite?.dirty()) && !confirm('저장하지 않은 변경이 있습니다. 버리고 이동할까요?')) {
        attSessionSelect.value = attSessionDate;
        return;
    }
    attSessionDate = attSessionSelect.value;
    saveAttPrefs();
    resetAttDraft();
    renderAttList();
    onsite?.reset();
});

attTeamSelect?.addEventListener('change', () => {
    if (attChanges().length && !confirm('저장하지 않은 변경이 있습니다. 버리고 이동할까요?')) {
        attTeamSelect.value = attTeamName;
        return;
    }
    attTeamName = attTeamSelect.value;
    saveAttPrefs();
    resetAttDraft();
    renderAttList();
});

// 상태 버튼 (같은 값을 다시 누르면 미기록으로 되돌아간다)
attList?.addEventListener('click', (e) => {
    const btn = e.target.closest('.att-state');
    if (!btn || attSaving) return;
    const uuid = btn.dataset.uuid;
    const base = attBaseline.get(uuid);
    if (isLocked(base)) return;                    // 과제·− 은 시트에서만 고친다
    // 같은 값을 다시 누르면 미기록으로 돌아간다. ◎ 인 사람은 빈칸이 아니라 ◎ 로 돌아간다.
    const next = attDraft.get(uuid) === btn.dataset.status ? (isCarry(base) ? base : '') : btn.dataset.status;
    attDraft.set(uuid, next);
    renderAttList();
});

// 이름을 몇 개만 뽑아 보여준다 (확인 창이 길어지지 않게)
// 일괄 처리가 건드릴 수 있는 사람. 과제·−·◎ 인 줄은 제외한다.
// ◎ 를 O 로 바꾸는 것은 한 사람씩만 한다 — '전원 출석' 뒤에 안 온 이수자를 되돌리는 것을 잊기 쉽다.
function editableUuids() {
    return [...attDraft.keys()].filter(u => !isLocked(attBaseline.get(u)) && !isCarry(attBaseline.get(u)));
}

function attNamesOf(uuids, limit = 8) {
    const byUuid = new Map(attTargets().map(m => [m._uuid, m]));
    const names = uuids.map(u => {
        const m = byUuid.get(u);
        return m ? `${m.name}${m.phone}` : '';
    }).filter(Boolean);
    const head = names.slice(0, limit).join(', ');
    return names.length > limit ? `${head} 외 ${names.length - limit}명` : head;
}

// 일괄 처리
//
// '빈칸 → 결석' 은 모르는 것을 결석으로 바꾸는 동작이라 위험하다.
// 지난 기수에 이수해 안 나와도 되는 사람도 화면에는 빈칸으로 보이는데,
// 그 사람까지 결석으로 찍히면 수료 판정이 틀어지고 과제 안내까지 잘못 나간다.
// 실제로 그렇게 ◎ 대상자가 X 로 저장된 일이 있었다. 몇 명인지 보여주고 묻는다.
document.querySelectorAll('.att-bulk-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        if (attSaving) return;
        const mode = btn.dataset.bulk;
        // ◎·− 인 줄은 어떤 일괄 처리로도 바뀌지 않는다.
        const editable = editableUuids();

        if (mode === 'reset') {
            for (const [uuid, v] of attBaseline) attDraft.set(uuid, v);
        } else if (mode === 'clear') {
            const marked = editable.filter(u => attDraft.get(u) !== '');
            if (!marked.length) return;
            if (!confirm(
                `${marked.length}명의 출결 기록을 지웁니다.\n\n${attNamesOf(marked)}\n\n진행할까요?`)) return;
            for (const uuid of marked) attDraft.set(uuid, '');
        } else if (mode === 'fillX') {
            const blanks = editable.filter(u => attDraft.get(u) === '');
            if (!blanks.length) return;
            if (!confirm(
                `미기록 ${blanks.length}명을 결석으로 처리합니다.\n\n${attNamesOf(blanks)}\n\n` +
                `안 온 것이 확실한 분들이 맞는지 확인하세요.`)) return;
            for (const uuid of blanks) attDraft.set(uuid, 'X');
        } else {
            const others = editable.filter(u => {
                const v = attDraft.get(u);
                return v !== '' && v !== mode;
            });
            if (others.length && !confirm(
                `전원을 '${mode}' 로 바꿉니다.\n\n` +
                `이미 다른 값이 있는 ${others.length}명도 덮어씁니다:\n${attNamesOf(others)}\n\n진행할까요?`)) return;
            for (const uuid of editable) attDraft.set(uuid, mode);
        }
        renderAttList();
    });
});

attSaveBtn?.addEventListener('click', async () => {
    const changes = attChanges();
    if (changes.length === 0 || attSaving) return;

    attSaving = true;
    updateAttSummary();

    const result = await updateAttendanceBatch(changes, attSessionDate);

    attSaving = false;
    if (result.success) {
        // 데이터 계층이 인원 행을 이미 갱신했다. 그 값을 새 기준으로 삼는다.
        // 시트에서 먼저 바뀌어 두고 온 사람(heldBack)은 시트의 지금 값이 기준이다 —
        // 데이터 계층이 그 칸을 시트 값으로 바꿔 두었다.
        const held = new Set(result.heldBack || []);
        const members = getMembers();
        const key = getSessionKey(attSessionDate);
        for (const c of changes) {
            if (held.has(c.memberUuid)) {
                const m = members.find(x => x._uuid === c.memberUuid);
                const cur = normStatus(m?.[key]);
                attBaseline.set(c.memberUuid, cur);
                attDraft.set(c.memberUuid, cur);
            } else {
                attBaseline.set(c.memberUuid, c.status);
            }
        }
        renderAttList();
        const skipped = result.skipped?.length ?? 0;
        attSaveInfo.textContent = [
            `${result.updated}명 저장했습니다`,
            skipped ? `${skipped}명 실패` : '',
            result.heldNote || '',
        ].filter(Boolean).join(' · ');
        attSaveInfo.classList.add('ok');
        setTimeout(() => attSaveInfo.classList.remove('ok'), 2500);
    } else {
        renderAttList();
        attSaveInfo.textContent = `저장 실패: ${result.error?.message || '알 수 없는 오류'}`;
        attSaveInfo.classList.add('fail');
        setTimeout(() => attSaveInfo.classList.remove('fail'), 5000);
    }
});

// 저장하지 않고 창을 닫으려 하면 경고
window.addEventListener('beforeunload', (e) => {
    if (attChanges().length > 0 || onsite?.dirty()) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// ESC 키로 모달 닫기
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && teamModal?.classList.contains('active')) {
        closeTeamModal();
    }
});


// ============================================================================
// 개인 상세 (개인별 보기에서 카드를 누르면)
//
// 출석·김밥·과제를 한 화면에서 본다. 셋 다 최근 것부터 보여 주고,
// 처음에는 앞의 몇 개만 편다 — 20주차·24건씩 늘어놓으면 훑을 수가 없다.
//
// 여기서는 아무것도 고치지 않는다. 고치는 곳은 출석 관리 탭이다.
// ============================================================================
const MD_KEEP = 4;           // 출석 그리드에서 먼저 보여 줄 칸 수
const MD_HW_KEEP = 5;        // 과제 목록에서 먼저 보여 줄 줄 수

const memberModal = document.getElementById('memberModal');
const mdTitle     = document.getElementById('mdTitle');
const mdBody      = document.getElementById('mdBody');

const MD_MARK = {
    'O': { cls: 'o', txt: 'O' },
    '◎': { cls: 'd', txt: '◎' },
    '과제': { cls: 'h', txt: '과제' },
    'X': { cls: 'x', txt: 'X' },
    '-': { cls: 'n', txt: '−' },
    '':  { cls: 'b', txt: '·' },
};

// 접었다 폈다 하는 묶음. 처음 keep 개만 보이고 나머지는 버튼을 눌러야 나온다.
function mdFoldable(items, keep, renderFn, unit) {
    if (items.length <= keep) return items.map(renderFn).join('');
    const rest = items.length - keep;
    return items.slice(0, keep).map(renderFn).join('')
        + `<div class="md-rest" hidden>${items.slice(keep).map(renderFn).join('')}</div>`
        + `<button type="button" class="md-more" data-rest="${rest}" data-unit="${unit}">더보기 (${rest}${unit})</button>`;
}

// 제출 URL 칸에 링크가 둘 들어오면(파일 2개 제출) 버튼도 둘로 나눈다.
// 한 칸에 이어 붙은 채로 href 에 넣으면 주소가 깨져 하나도 못 연다.
function mdLinks(url) {
    const urls = splitLinks(url);
    return urls.map((u, i) =>
        `<a class="md-row-link" href="${encodeURI(u)}" target="_blank" rel="noopener"
            title="제출 파일 ${i + 1}">🔗${urls.length > 1 ? i + 1 : ''}</a>`).join('');
}

function mdSection(icon, title, right, inner, extraClass = '') {
    return `
        <section class="md-sec ${extraClass}">
            <div class="md-sec-head"><span class="md-ico">${icon}</span>
                <span class="md-sec-title">${title}</span>
                <span class="md-sec-right">${right}</span></div>
            ${inner}
        </section>`;
}

function openMemberDetail(member) {
    if (!memberModal || !mdBody) return;

    // ── 출석
    //
    // 지난 주차를 최근 것부터, 그 다음에 앞으로의 주차를 가까운 것부터 놓는다.
    // 예전에는 그냥 뒤집어서 12월 강의가 맨 앞에 왔다 — 아직 하지도 않은 주차라
    // 정작 봐야 할 '방금 끝난 수업' 이 한참 아래에 있었다.
    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
                   + `-${String(today.getDate()).padStart(2, '0')}`;
    const all = getSessions();
    const done   = all.filter(s => s.session_date <= todayIso).reverse();   // 최근부터
    const coming = all.filter(s => s.session_date >  todayIso);             // 가까운 것부터

    // 그 주차에 과제를 냈나 · 김밥을 신청했나
    const kbMap = getKimbapDetail(member.id) || {};
    const weekHw = getHomeworkList(member.id);
    const marksOf = (sx) => {
        const norm = prNormalizeSession(sx.label_norm || '');
        return {
            hw: weekHw.filter(h => homeworkSessionKey(h) === norm),
            kb: kbMap[sx.label_norm]?.applied === 1,
        };
    };

    const statusOf = (sx) => {
        const key = getSessionKey(sx.session_date);
        return normStatus(key ? member[key] : '');
    };

    // 앞으로의 주차라도 값이 찍혀 있으면 센다. 빈칸만 '예정' 이다.
    //
    // 지난 기수 이수자는 시트에 남은 주차까지 미리 값이 찍혀 있다. ◎ 는 이미
    // 들었다는 뜻이고, X 는 지난 기수에서 못 들어 아직 남았다는 뜻이다.
    // 둘 다 예측이 아니라 이미 정해진 사실이므로 '아직 안 한 수업' 으로 묶으면
    // 안 된다 — 묶어 버리면 신규 등록자와 구분이 안 되고, 더 나쁘게는 X 가
    // 예정으로 덮여 과제·소감문 안내 대상에서 빠진다 (실제로 그렇게 빠졌다).
    // 빈칸만 아직 아무 일도 일어나지 않은 칸이다.
    const counts = { O: 0, '◎': 0, '과제': 0, X: 0, '-': 0, '': 0 };
    let soon = 0;

    const cells = done.map(sx => {
        const v = statusOf(sx);
        counts[v in counts ? v : ''] += 1;
        return { sx, v, ...marksOf(sx) };
    }).concat(coming.map(sx => {
        const v = statusOf(sx);
        if (v && v !== '') {
            counts[v in counts ? v : ''] += 1;
            return { sx, v, ...marksOf(sx) };
        }
        soon += 1;
        return { sx, v: null, ...marksOf(sx) };        // v=null → 예정
    }));

    const attGrid = mdFoldable(cells, MD_KEEP, ({ sx, v, hw, kb }) => {
        const m = v === null ? null : (MD_MARK[v] || MD_MARK['']);
        const past = pastCohortOf(hw);
        const marks = (hw.length ? `<span title="${past ? past + '에 낸 과제' : '과제 제출'}">📝${past ? `<small>${past}</small>` : ''}</span>` : '')
                    + (kb ? '<span title="김밥 신청">🍙</span>' : '');
        return `<div class="md-cell ${m ? 's-' + m.cls : 'is-soon'}">
            <span class="md-cell-date">${escapeHtml(sx.label)}</span>
            <span class="md-cell-name">${escapeHtml(sx.label_norm || '')}</span>
            <span class="md-cell-mark">${m ? m.txt : '예정'}</span>
            ${marks ? `<span class="md-cell-marks">${marks}</span>` : ''}
        </div>`;
    }, '개');

    // 요약. 0 인 항목은 빼서 눈에 걸리는 것만 남긴다 —
    // '그 외 17' 처럼 뭉뚱그리면 그게 미기록인지 이수인지 알 수가 없다.
    const bits = [`진행 ${done.length}회차`];
    if (counts.O)     bits.push(`출석 ${counts.O}`);
    if (counts.X)     bits.push(`결석 ${counts.X}`);
    if (counts['과제']) bits.push(`과제 대체 ${counts['과제']}`);
    if (counts['◎'])  bits.push(`이월 ${counts['◎']}`);
    if (counts[''])   bits.push(`미기록 ${counts['']}`);
    if (counts['-'])  bits.push(`수업없음 ${counts['-']}`);
    if (soon)         bits.push(`예정 ${soon}`);
    const attSummary = bits.join(' · ');

    // ◎ 가 많은 사람은 그리드만 봐서는 티가 안 난다. 제목 옆에 한 번 짚어 준다.
    //
    // ◎ 는 이제 지난 기수 이수 이월만 뜻한다 — 과제·소감문 대체는 '과제' 로 따로 적는다.
    // 다만 값을 나누기 전에 찍힌 ◎ 중에는 대체분이 섞여 있을 수 있어,
    // 옮기기가 끝날 때까지는 '인정 출석' 이라고만 적는다.
    const credited = counts['◎'];

    // ── 김밥 : 신청한 주차만, 최근부터
    const kb = getKimbapDetail(member.id) || {};
    const kbRows = Object.entries(kb)
        .filter(([, info]) => info?.applied === 1)
        .map(([name, info]) => ({ name, date: info.date || '' }))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    // ── 과제 : 최근 낸 것부터. 날짜는 강의 일정에서 읽는다
    const hw = getHomeworkList(member.id) || [];
    const dateOf = (sess) => {
        const target = prNormalizeSession(sess);
        const hit = getSessions().find(x => prNormalizeSession(x.label_norm || '') === target);
        return hit ? hit.session_date : '';
    };
    // 낸 날을 모르면 그 강의 날짜로 대신하는데, 지난 기수 것에 이번 기수 날짜를 붙이면 안 된다
    const hwRows = hw.map(h => ({ ...h, when: h.submittedAt || (h.cohort ? '' : dateOf(homeworkSessionKey(h))) }))
        .sort((a, b) => String(b.when).localeCompare(String(a.when)));

    mdTitle.textContent =
        `${member.name} (${member.phone}) · ${member.team || '미편성'} · ${member.location || ''}`;

    mdBody.innerHTML =
        mdSection('📋', credited
                    ? `<span class="md-carry" title="지난 기수 이수 또는 과제·소감문 대체">◎ 인정 출석 ${credited}</span>`
                    : '',
                  attSummary, `<div class="md-grid">${attGrid}</div>`)
      + mdSection('🍙', '', kbRows.length ? `총 ${kbRows.length}회 신청` : '신청 내역 없음',
                  kbRows.length
                    ? `<div class="md-rows">${mdFoldable(kbRows, MD_HW_KEEP, r =>
                        `<div class="md-row"><span class="md-row-key">${escapeHtml(r.name)}</span>
                         <span class="md-row-when">${escapeHtml(r.date)}</span></div>`, '개')}</div>`
                    : '')
      + mdSection('📝', '', hwRows.length ? homeworkCountText(hwRows) : '제출 내역 없음',
                  hwRows.length
                    ? `<div class="md-rows">${mdFoldable(hwRows, MD_HW_KEEP, r =>
                        `<div class="md-row"><span class="md-row-key">${escapeHtml(r.session || '(미기재)')}</span>
                         <span class="md-row-type">${escapeHtml(r.type || '')}${r.cohort ? ` <span class="hw-cohort">${escapeHtml(r.cohort)}</span>` : ''}</span>
                         <span class="md-row-when">${escapeHtml(String(r.when).slice(0, 10))}</span>
                         ${mdLinks(r.url)}
                         </div>`, '개')}</div>`
                    : '');

    memberModal.classList.add('active');
    memberModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
}

function closeMemberDetail() {
    if (!memberModal) return;
    memberModal.classList.remove('active');
    memberModal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
}

document.getElementById('mdClose')?.addEventListener('click', closeMemberDetail);
memberModal?.addEventListener('click', (e) => { if (e.target === memberModal) closeMemberDetail(); });
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && memberModal?.classList.contains('active')) closeMemberDetail();
});

// 더보기 — 눌린 묶음만 편다
mdBody?.addEventListener('click', (e) => {
    const btn = e.target.closest('.md-more');
    if (!btn) return;
    const rest = btn.previousElementSibling;
    if (!rest?.classList.contains('md-rest')) return;
    const open = rest.hasAttribute('hidden');
    rest.toggleAttribute('hidden', !open);
    btn.textContent = open ? '접기' : `더보기 (${btn.dataset.rest}${btn.dataset.unit})`;
});

// ============================================================================
// 페이지 로드
// ============================================================================
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadData);
} else {
    loadData();
}

// ============================================================================
// 출석부 출력 (인쇄용)
//
// 지금까지 관리자가 스프레드시트로 만들어 인쇄하던 조별 출석부를 앱에서 낸다.
// 종이에 손으로 체크하는 양식이므로, 아는 값은 미리 찍고 받을 값은 비워 둔다.
//
//   이름·김밥·과제  → 데이터에서 채운다 (이미 아는 것)
//   출석·김밥신청·메모 → 빈칸 (현장에서 손으로 쓴다)
// ============================================================================
const prSessionSelect = document.getElementById('prSession');
const prTeamSelect    = document.getElementById('prTeam');
const prPreview       = document.getElementById('prPreview');
const prPagePicks     = document.getElementById('prPagePicks');
// updatePrintInfo 가 이 값을 읽는다. 선언이 뒤에 있으면 첫 렌더에서 TDZ 로 터진다.
const prPickToggle    = document.getElementById('prPickToggle');
const prPickSomeBtn   = document.getElementById('prPickSomeBtn');
const prInfo          = document.getElementById('prInfo');
const prHint          = document.getElementById('prHint');
const prOpt = {
    // 두 칸은 따로 켜고 끈다.
    //   status — 이번 주차에 신청한 사람 (데이터). 평소에도 보고 싶은 값이다.
    //   kimbap — 다음 달 신청을 받는 빈 칸. 월 마지막 수업에만 필요하다.
    // 하나로 묶었더니 신청 칸을 끄면 현황까지 사라졌다.
    status:   document.getElementById('prKimbapStatus'),
    kimbap:   document.getElementById('prKimbap'),
    homework: document.getElementById('prHomework'),
    memo:     document.getElementById('prMemo'),
    summary:  document.getElementById('prSummary'),
};

let prSessionDate = null;
let prTeamName = TEAM_ALL;

// ---------------------------------------------------------------------------
// 표시할 칸을 기억한다
//
// 과제 칸을 쓰는 사람은 매번 쓴다. 들어올 때마다 다시 체크하게 두면 안 된다.
//
// 다만 김밥신청은 성격이 다르다. 그건 취향이 아니라 '월 마지막 수업이냐' 로
// 정해지는 값이다. 다른 칸처럼 그냥 저장해 버리면, 한 번 끈 순간 자동 판단이
// 영영 죽는다 — 다음 달 마지막 주에도 칸이 안 나온다.
//
// 그래서 김밥신청만 주차별로 기억한다.
//   · 사람이 말한 적 없는 주차  → 자동 판단 (월 마지막 수업이면 켬)
//   · 사람이 정한 적 있는 주차  → 그 뜻대로
// 이러면 둘이 안 부딪힌다. 자동은 빈자리에서만 말하고, 사람 말은 안 덮인다.
// ---------------------------------------------------------------------------
const PR_PREF_KEY = 'plc_admin_print_prefs';
const PR_SAVED_COLS = ['status', 'homework', 'memo', 'summary'];
const PR_KIMBAP_KEEP = 40;      // 주차별 기록은 이만큼만 남긴다

let prKimbapBy = {};            // { '2026-08-16': true|false }

// 출력에서 뺀 장(場). 조 이름 또는 '__summary__'.
//
// 저장한다. 한때 메모리에만 두고 주차를 바꾸면 비웠는데('범위가 바뀌면 뜻을
// 잃는다'), 실제로 빼는 조는 매주 같다 — 따로 뽑는 조, 종이가 필요 없는 조.
// 들어올 때마다 다시 끄게 했더니 안 끈 채로 그냥 인쇄됐다.
// 키가 조 이름이라 지금 없는 조가 남아 있어도 아무 데도 안 걸린다.
const prSkip = new Set();

function loadPrintPrefs() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PR_PREF_KEY) || '{}'); }
    catch { /* 깨진 값은 버린다 */ }

    prKimbapBy = (saved.kimbapBy && typeof saved.kimbapBy === 'object') ? saved.kimbapBy : {};
    prSkip.clear();
    if (Array.isArray(saved.skip)) saved.skip.forEach(k => typeof k === 'string' && prSkip.add(k));

    const cols = saved.cols || {};
    for (const key of PR_SAVED_COLS) {
        if (typeof cols[key] === 'boolean' && prOpt[key]) prOpt[key].checked = cols[key];
    }
}

function savePrintPrefs() {
    // 주차 기록은 기수가 바뀌어도 쌓이기만 한다. 최근 것만 남긴다.
    const dates = Object.keys(prKimbapBy).sort();
    for (const d of dates.slice(0, Math.max(0, dates.length - PR_KIMBAP_KEEP))) {
        delete prKimbapBy[d];
    }

    const cols = {};
    for (const key of PR_SAVED_COLS) if (prOpt[key]) cols[key] = prOpt[key].checked;

    try { localStorage.setItem(PR_PREF_KEY, JSON.stringify({ cols, kimbapBy: prKimbapBy, skip: [...prSkip] })); }
    catch { /* 저장 실패는 무시 */ }
}

loadPrintPrefs();

const PR_LOC_PREFIX = 'loc:';

// 조가 어느 장소에 있나. 조원의 location 을 쓴다 (조원끼리는 같다).
function prTeamLocation(team) {
    return getTeamMembers(team)[0]?.location || '';
}

// 지금 고른 범위에 드는 조 목록
// 조·장소 고르기는 '거르기' 가 아니라 '찾아가기' 다.
//
// 예전에는 고른 조만 남기고 나머지를 지웠다. 그러면 집계표가 그 조 하나짜리가
// 되어 아무 뜻이 없고, 다른 조를 보려면 다시 전체로 돌아와야 했다.
// 무엇을 인쇄할지는 '출력할 장 → 부분 선택' 이 정한다. 여기서는 자리만 옮긴다.
function prScrollToTeam(value) {
    let key = value;
    if (value === TEAM_ALL) {
        key = PR_SUMMARY_KEY;                       // 전체는 맨 위 집계표로
    } else if (String(value).startsWith(PR_LOC_PREFIX)) {
        const loc = value.slice(PR_LOC_PREFIX.length);
        key = getTeams().find(t => prTeamLocation(t) === loc);   // 그 장소의 첫 조
    }
    // 조가 하나뿐이면 집계표가 없다. 그때는 첫 장으로 간다.
    const el = (key && prPreview?.querySelector(`.pr-sheet[data-page="${CSS.escape(key)}"]`))
             || (value === TEAM_ALL ? prPreview?.querySelector('.pr-sheet') : null);
    if (!el) return;

    // 조작부가 화면에 붙어 있어(sticky) 그 높이만큼 위를 가린다. 그만큼 덜 내린다.
    // 좁은 화면에서는 붙지 않으니 뺄 것이 없다 — 메모 패널까지 펼치면 한 화면이 넘게 어긋난다.
    const panel = document.querySelector('.pr-panel');
    const covers = panel && getComputedStyle(panel).position === 'sticky';
    const gap = (covers ? panel.getBoundingClientRect().height : 0) + 12;
    const y = window.scrollY + el.getBoundingClientRect().top - gap;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
}

// 오늘에서 날짜상 가장 가까운 주차.
//
// 출석부는 수업 '전에' 뽑는다. 그래서 기본값이 지난 주차면 안 된다 —
// 수업 전날 인쇄하러 들어오면 지난주 것이 떠서 매번 주차를 바꿔야 했다.
//
// 출석 관리 화면은 반대다. 거기는 이미 끝난 수업에 체크하므로 지난 주차가 맞고,
// 그래서 getCurrentSessionDate(가장 최근 지난 주차)를 그대로 쓴다.
// 그걸 고치면 출석이 아직 하지도 않은 수업에 찍힌다.
function prNearestSessionDate() {
    const sessions = getSessions();
    if (!sessions.length) return null;

    const t = new Date();
    const todayIso =
        `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const gap = (iso) => Math.abs(Date.parse(iso) - Date.parse(todayIso));

    let best = sessions[0];
    for (const s of sessions) {
        // 거리가 같으면 다가오는 쪽 — 인쇄는 앞으로 있을 수업을 위해 한다
        if (gap(s.session_date) < gap(best.session_date)
            || (gap(s.session_date) === gap(best.session_date) && s.session_date > best.session_date)) {
            best = s;
        }
    }
    return best.session_date;
}

// 그 주차가 해당 월의 마지막 수업인가.
// 김밥은 다음 달 것을 이때 받으므로 이 주차에만 신청 칸이 필요하다.
function isLastClassOfMonth(sessionDate) {
    if (!sessionDate) return false;
    const ym = String(sessionDate).slice(0, 7);
    const same = getSessions()
        .filter(x => String(x.session_date).slice(0, 7) === ym)
        .map(x => x.session_date)
        .sort();
    return same.length > 0 && same[same.length - 1] === sessionDate;
}

// 과제 세션명 대조는 scripts/attendance-matrix.js 의 normalizeSessionKey 로 옮겼다.
// (위 import 에서 prNormalizeSession 이라는 이름으로 받는다 — 호출부는 그대로다)

// A4 한 장을 채우도록 줄 높이를 정한다.
//
// 조마다 인원이 달라서(12명 ~ 1명) 고정 높이로는 아래가 휑하거나 넘친다.
// 남는 높이를 인원수로 나누되, 위아래로 묶어 둔다 —
// 최소 9mm(손글씨가 들어갈 만큼), 최대 22mm(적은 조에서 우스꽝스러워지지 않게).
//
//   A4 세로 297mm - 위아래 여백 24mm        = 273mm
//   제목·주차·인원 줄 18mm + 표 머리글 8mm  =  26mm
//   맨 아래 특이사항 칸                      =  30mm
//   여유 4mm
//
// 특이사항 칸을 여기서 미리 빼 두지 않으면 표가 밀려 두 장이 된다.
//
// 특이사항에 찍을 메모가 있으면 그 칸을 키우고 줄을 그만큼 낮춘다 (prNoteHeightMm).
// 둘을 합친 높이는 그대로라 메모 때문에 종이가 늘지 않는다.
const PR_NOTE_BOX_MM = 30;
const PR_ROW_MIN_MM = 9;
const PR_PAGE_AVAIL_MM = 273 - 26 - 4;      // 표 + 특이사항 칸

// 집계표는 특이사항 칸이 없으니 그만큼 더 쓴다.
// 줄이 열댓 개뿐이라 상한을 좀 더 열어 둔다 — 안 그러면 한 장이 휑하다.
function prSummaryRowMm(count) {
    if (!count) return 10;
    const fit = (273 - 26 - 4) / count;
    return Math.round(Math.min(24, Math.max(10, fit)) * 10) / 10;
}

function prRowHeightMm(count, noteMm = PR_NOTE_BOX_MM) {
    if (!count) return PR_ROW_MIN_MM;
    const fit = (PR_PAGE_AVAIL_MM - noteMm) / count;
    return Math.round(Math.min(22, Math.max(PR_ROW_MIN_MM, fit)) * 10) / 10;
}

// 특이사항 칸 높이. 찍을 메모가 없으면 30mm 그대로.
//
// 메모는 12px 글자로 한 줄 4.8mm, 한 줄에 50자쯤 들어간다고 넉넉히 어림한다.
// 이름표 6mm 와 손으로 쓸 한 줄 8mm 도 남긴다 — 찍은 글이 칸을 다 먹으면 특이사항을 못 적는다.
// 다만 그 때문에 장이 늘어날 만큼은 키우지 않는다. 남은 자리로 모자라면 prFitMemos 가 글자를
// 줄인다. 원래 두 장으로 넘어가는 큰 조(28명)는 둘째 장의 남는 자리를 쓴다.
function prNoteHeightMm(count, memos) {
    if (!memos.length) return PR_NOTE_BOX_MM;
    const lines = memos.reduce((sum, m) => sum + m.text.split('\n')
        .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 50)), 0), 0);
    const need = 6 + memos.length + lines * 4.8 + 8;
    const used = 26 + PR_ROW_MIN_MM * count;                    // 머리 + 줄을 가장 낮췄을 때의 표
    const pages = Math.ceil((used + PR_NOTE_BOX_MM) / 273);
    const room = 273 * pages - 12 * (pages - 1) - 4 - used;     // 12: 둘째 장부터 되풀이되는 표 머리글
    return Math.round(Math.max(PR_NOTE_BOX_MM, Math.min(need, room, 90)) * 10) / 10;
}

function initPrintTab() {
    if (!prSessionSelect || !prTeamSelect) return;

    const sessions = getSessions();
    prSessionSelect.innerHTML = sessions.map(x => {
        const name = x.label_norm || '';
        return `<option value="${x.session_date}">${x.label}${name ? ' · ' + name : ''}</option>`;
    }).join('');

    // 고른 적이 없거나 고른 주차가 사라졌을 때만 기본값을 잡는다.
    // 매번 다시 잡으면 배경 갱신이 올 때마다 보던 주차가 튕긴다.
    const known = new Set(sessions.map(x => x.session_date));
    if (!prSessionDate || !known.has(prSessionDate)) {
        prSessionDate = prNearestSessionDate() || sessions[0]?.session_date || null;
    }
    if (prSessionDate) prSessionSelect.value = prSessionDate;

    const teams = getTeams();

    // 장소별 묶음 — 웨슬리홀만, 칼빈채플만 뽑는 일이 잦다
    const byLoc = new Map();
    for (const t of teams) {
        const loc = prTeamLocation(t) || '(장소 미정)';
        if (!byLoc.has(loc)) byLoc.set(loc, []);
        byLoc.get(loc).push(t);
    }

    prTeamSelect.innerHTML =
        `<option value="${TEAM_ALL}">전체 (${teams.length}개 조)</option>` +
        (byLoc.size > 1
            ? '<optgroup label="장소별">' + [...byLoc].map(([loc, ts]) =>
                `<option value="${PR_LOC_PREFIX}${escapeHtml(loc)}">${escapeHtml(loc)} (${ts.length}개 조)</option>`).join('') + '</optgroup>'
            : '') +
        '<optgroup label="조별">' + teams.map(t =>
            `<option value="${escapeHtml(t)}">${escapeHtml(t)} (${getTeamMembers(t).length}명)</option>`).join('') + '</optgroup>';

    const valid = prTeamName === TEAM_ALL
        || teams.includes(prTeamName)
        || (prTeamName.startsWith(PR_LOC_PREFIX) && byLoc.has(prTeamName.slice(PR_LOC_PREFIX.length)));
    if (!valid) prTeamName = TEAM_ALL;
    prTeamSelect.value = prTeamName;

    syncKimbapDefault();
    renderPrintPreview();
    loadPrintMemos();
}

// 주차를 바꾸면 김밥 칸을 다시 잡는다.
// 그 주차에 대해 사람이 정한 적이 있으면 그 값, 없으면 자동 판단.
function syncKimbapDefault() {
    if (!prOpt.kimbap) return;
    const chosen = prKimbapBy[prSessionDate];
    prOpt.kimbap.checked = typeof chosen === 'boolean'
        ? chosen
        : isLastClassOfMonth(prSessionDate);
    updateKimbapHint();
}

// 지금 칸이 켜지고 꺼진 이유를 한 줄로 알려준다.
// 자동으로 켰는지, 내가 정해둔 값인지 구분이 안 되면 사람이 앱을 못 믿는다.
function updateKimbapHint() {
    if (!prHint) return;
    const last = isLastClassOfMonth(prSessionDate);
    const chosen = prKimbapBy[prSessionDate];

    if (typeof chosen !== 'boolean') {
        prHint.textContent = last
            ? '이 주차는 해당 월의 마지막 수업입니다 — 김밥신청 칸을 자동으로 켰습니다.'
            : '';
        return;
    }
    if (chosen === last) {   // 정해둔 값이 자동 판단과 같으면 굳이 설명할 게 없다
        prHint.textContent = last
            ? '이 주차는 해당 월의 마지막 수업입니다 — 김밥신청 칸을 켰습니다.'
            : '';
        return;
    }
    prHint.textContent = last
        ? '이 주차는 월 마지막 수업이지만, 김밥신청 칸을 끈 것으로 기억하고 있습니다.'
        : '이 주차의 김밥신청 칸을 켠 것으로 기억하고 있습니다.';
}

// ---------------------------------------------------------------------------
// 출력할 장 고르기
//
// 체크가 두 군데 있다 — 장마다 붙은 것과 위 조작부의 목록.
// 어느 쪽을 눌러도 같은 곳(prSkip)을 고치고 나머지 한쪽을 따라오게 한다.
// 한쪽만 고치면 위에서 끈 장이 아래에서는 켜진 채로 보인다.
//
// 다시 그리지 않는 것이 중요하다. renderPrintPreview 를 부르면
// 미리보기가 통째로 새로 그려져 보고 있던 자리를 잃는다.
// ---------------------------------------------------------------------------
let prPageKeys = [];            // 지금 미리보기에 있는 장들 (그린 순서대로)

const PR_SUMMARY_KEY = '__summary__';
const prPageLabel = (key) => (key === PR_SUMMARY_KEY ? '집계표' : key);

function prSetPageOn(key, on) {
    if (on) prSkip.delete(key); else prSkip.add(key);

    const sel = `[data-page="${CSS.escape(key)}"]`;
    const sheet = prPreview?.querySelector(`.pr-sheet${sel}`);
    sheet?.classList.toggle('pr-skip', !on);

    for (const box of [sheet?.querySelector('.pr-pick-input'),
                       prPagePicks?.querySelector(`.pr-pagepick-input${sel}`)]) {
        if (box && box.checked !== on) box.checked = on;
    }
    savePrintPrefs();
}

function prRenderPagePicks() {
    if (!prPagePicks) return;
    prPagePicks.innerHTML = prPageKeys.map(k => `
        <label class="pr-chip pr-page-chip">
            <input type="checkbox" class="pr-pagepick-input" autocomplete="off" data-page="${escapeHtml(k)}"${prSkip.has(k) ? '' : ' checked'}>
            <span>${escapeHtml(prPageLabel(k))}</span>
        </label>`).join('');
}

// 장마다 붙는 '출력' 체크. 기본은 켬 — 전체를 뽑되 몇 조만 빼는 쓰임이다.
function prPickBox(key) {
    const on = !prSkip.has(key);
    return `<label class="pr-pick">
        <input type="checkbox" class="pr-pick-input" autocomplete="off" data-page="${escapeHtml(key)}"${on ? ' checked' : ''}>
        <span>출력</span>
    </label>`;
}

// ---------------------------------------------------------------------------
// 종이에 찍어 둘 메모
//
// '항목' 의 메모는 손으로 적을 빈 칸이고, 이것은 미리 찍어 나가는 글이다.
// 주차마다 메모 목록을 둔다. 메모 하나 = 글 · 넣을 곳 · 넣을 조.
//   place 'note'  — 장 맨 아래 특이사항 칸 (조 전체에 하는 말)
//   place 'tutor' — 튜터 줄의 메모칸 (튜터에게 하는 말). prTutorIndex 참고
// 목록에서 고치면 그 메모가 든 조가 한꺼번에 바뀌고, 지우면 한꺼번에 빠진다.
// 같은 글을 같은 곳에 또 넣으면 새로 만들지 않고 그 메모에 조를 더한다.
//
// 원본은 DB 의 print_memos 다 (supabase/print_memos.sql, v149). 관리자만 읽고 쓴다 — 튜터에게 하는
// 말에는 사람 이야기가 섞일 수 있다. 전에는 쓴 사람의 브라우저(localStorage)에만 남았다.
//
// DGfinder v139 · v140 에서 먼저 만들어 쓰고 있는 것을 옮겼다.
// ---------------------------------------------------------------------------
const PR_MEMO_OLD_KEY = 'plc_admin_print_memo_v1';     // v148 까지 메모가 있던 자리. DB 로 옮기고 지운다
const PR_MEMO_MAX = 300;        // admin.html 의 maxlength 와 같다

let prMemoStore = {};           // { 'YYYY-MM-DD': [ { id, text, place, teams: [조 이름], at: 고친 때 } ] }
let prMemoError = '';           // 마지막으로 읽었을 때 실패한 까닭. null = 잘 읽었다 · '' = 아직 읽는 중
let prMemoSaving = false;
let prMemoSel = null;           // 쓰는 칸에서 고른 조 (Set). null = 손대지 않았다 → 전체
let prMemoEditing = null;       // 고치는 중인 메모 id. null = 새 메모

const prMemoPanel  = document.getElementById('prMemoPanel');
const prMemoToggle = document.getElementById('prMemoToggle');
const prMemoList   = document.getElementById('prMemoList');
const prMemoText   = document.getElementById('prMemoText');
const prMemoTeamsBox = document.getElementById('prMemoTeams');
const prMemoAll    = document.getElementById('prMemoAll');
const prMemoPick   = document.getElementById('prMemoPick');
const prMemoTeamRow = document.getElementById('prMemoTeamRow');
const prMemoApply  = document.getElementById('prMemoApply');
const prMemoCancel = document.getElementById('prMemoCancel');
const prMemoImport = document.getElementById('prMemoImport');
const prMemoStatus = document.getElementById('prMemoStatus');

const prMemoSay = (msg) => { if (prMemoStatus) prMemoStatus.textContent = msg; };
const prMemoDay = (iso) => String(iso).slice(5).replace('-', '/');

// 이 기수의 메모를 전부 읽는다. 탭을 열 때 · 화면으로 돌아올 때 · 저장한 뒤 — 다른 관리자가 고친 것도 들어온다.
// 한 번에 하나씩 돈다. 겹치면 저장하기 전에 읽은 것이 나중에 와 새 메모를 지운 것처럼 보인다.
let prMemoLoad = Promise.resolve();
const loadPrintMemos = () => (prMemoLoad = prMemoLoad.catch(() => {}).then(readPrintMemos));

async function readPrintMemos() {
    const cohort = getCohortId();
    if (!cohort) return;
    const read = () => adminDb(`print_memos?select=id,session_date,body,place,teams,updated_at&cohort_id=eq.${encodeURIComponent(cohort)}&order=created_at,id`);
    let store = null, error = null;
    try {
        let rows = await read();
        try { if (await prMemoMoveOld(cohort, rows)) rows = await read(); }
        catch (e) { error = `이 브라우저에 있던 메모를 아직 옮기지 못했습니다 — ${e.message}`; }
        store = {};
        for (const r of rows) (store[r.session_date] ||= []).push({ id: r.id, text: r.body, place: r.place, teams: r.teams, at: r.updated_at });
    } catch (e) { error = `메모를 불러오지 못했습니다 — ${e.message}`; }

    // 고치던 메모를 다른 곳에서 지웠다. 쓰던 글은 남겨 새 메모로 넣을 수 있게 한다
    const gone = store && prMemoEditing && !Object.values(store).flat().some(m => m.id === prMemoEditing);
    if (gone) { prMemoEditing = null; prMemoSay('고치던 메모가 다른 곳에서 지워졌습니다. 추가하면 새 메모로 들어갑니다.'); }

    const changed = store && JSON.stringify(store) !== JSON.stringify(prMemoStore);
    prMemoError = error;        // 못 읽었으면 전에 읽은 것을 그대로 둔다
    if (changed) { prMemoStore = store; renderPrintPreview(); } else renderPrintMemos();
}

// v148 까지 이 브라우저에만 있던 메모를 DB 로 옮긴다 (한 번). 다 들어간 뒤에만 지운다 —
// 중간에 끊기면 다음에 다시 하고, 이미 들어간 것은 같은 메모라 조만 합쳐진다.
async function prMemoMoveOld(cohort, rows) {
    let old = null;
    try { old = JSON.parse(localStorage.getItem(PR_MEMO_OLD_KEY) || 'null'); } catch { /* 깨진 값은 버린다 */ }
    if (!old || typeof old !== 'object') return false;
    const put = new Map();
    for (const [date, list] of Object.entries(old)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(list)) continue;
        for (const m of list) {
            if (typeof m?.text !== 'string' || !m.text.trim() || !Array.isArray(m.teams) || !m.teams.length) continue;
            const body = m.text.trim().slice(0, PR_MEMO_MAX), place = m.place === 'tutor' ? 'tutor' : 'note', key = [date, place, body].join('|');
            const had = put.get(key) || rows.find(r => r.session_date === date && r.place === place && r.body === body);
            put.set(key, { id: had?.id, session_date: date, place, body, teams: [...new Set([...(had?.teams || []), ...m.teams.map(String)])] });
        }
    }
    const all = [...put.values()], fresh = all.filter(m => !m.id);
    if (fresh.length) await adminDb('print_memos', { method: 'POST', body: fresh.map(m => ({ cohort_id: cohort, ...m })) });
    for (const m of all.filter(m => m.id)) await adminDb(`print_memos?id=eq.${m.id}`, { method: 'PATCH', body: { teams: m.teams } });
    localStorage.removeItem(PR_MEMO_OLD_KEY);
    return all.length > 0;
}

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !prMemoSaving && document.getElementById('printTab')?.classList.contains('active')) loadPrintMemos();
});

const prMemosNow = () => prMemoStore[prSessionDate] || [];

function prMemoSelected() {
    const all = getTeams();
    return prMemoSel ? all.filter(t => prMemoSel.has(t)) : all;
}

// 튜터 줄 — 튜터, 없으면 서브튜터, 그도 없으면 조장 · 바나바. 아무도 없으면 -1 (특이사항으로 보낸다).
//
// 줄은 시트 순서라 서브튜터가 튜터보다 위에 올 수 있다. '튜터' 가 든 첫 줄을 고르면
// 서브튜터 줄에 들어간다. 그래서 차례대로 따로 찾는다.
function prTutorIndex(members) {
    const role = (m) => String(m.role || '').trim();
    for (const test of [
        r => r.includes('튜터') && !r.includes('서브'),
        r => r.includes('튜터'),
        r => isTutorRole(r),
    ]) {
        const i = members.findIndex(m => test(role(m)));
        if (i >= 0) return i;
    }
    return -1;
}

// 이 조의 메모를 놓일 자리대로 가른다. 갈 자리가 없는 메모는 버리지 않고 특이사항으로 보낸다 —
// 튜터가 없는 조, 그리고 '메모' 칸을 꺼서 튜터 줄에 적을 자리가 없을 때.
function prPlaceMemos(team, members, hasMemoCol) {
    const mine = prMemosNow().filter(m => m.teams.includes(team));
    const at = hasMemoCol && mine.some(m => m.place === 'tutor') ? prTutorIndex(members) : -1;
    const onTutor = at >= 0 ? mine.filter(m => m.place === 'tutor') : [];
    return { at, onTutor, onNote: mine.filter(m => !onTutor.includes(m)) };
}

/** 출력물 '과제' 칸. 이어 듣는 분이 지난 기수에 낸 것도 ✓ 이고, 옆에 어느 기수인지 작게 붙인다 */
function prHomeworkMark(hw) {
    if (!hw.length) return '';
    const past = pastCohortOf(hw);
    return `✓${past ? `<small class="pr-past">${escapeHtml(past)}</small>` : ''}`;
}

// 메모 글 → HTML. 줄 앞 '- ' 는 글머리표, **글자** 는 굵게. 나머지는 적은 그대로 나온다.
//
// 줄은 <br> 로 나눈다. CSS(white-space) 하나에 맡기면 옛 스타일이 걸린 화면이나
// 인쇄에서 한 줄로 이어 붙는다 — DGfinder 에서 실제로 있었던 제보다.
const PR_MEMO_BULLET = /^(\s*)[-•·*]\s+/;
function prMemoHtml(text) {
    return String(text).replace(/\r\n?/g, '\n').split('\n').map(line => {
        const body = escapeHtml(line.replace(PR_MEMO_BULLET, '')).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
        return PR_MEMO_BULLET.test(line) ? `<span class="pr-memo-li">• ${body}</span>` : body;
    }).join('<br>');
}

// 메모를 칸에 맞춘다.
//
// 특이사항 칸과 튜터 줄은 높이가 정해져 있다 (A4 한 장에 맞춰 계산한 값). 글이 넘치면
// 글자를 한 단계씩 줄이고, 가장 작게 해도 넘치면 .pr-memo-over 를 달아 패널에서 알린다.
//
// 잘리는지는 **종이 폭으로** 잰다. 휴대폰 미리보기는 종이보다 훨씬 좁아서, 화면 폭으로 재면
// 멀쩡히 인쇄될 메모를 잘린다고 하고 글자도 필요 없이 작아진다.
//   forPaper — 인쇄 직전. 글자 크기를 종이에 맞춘 채로 둔다.
const PR_NOTE_FONTS  = [12, 11, 10, 9, 8];
const PR_TUTOR_FONTS = [11, 10, 9, 8, 7];

function prFitMemos({ forPaper = false } = {}) {
    if (!prPreview?.offsetParent) return;       // 탭이 닫혀 있으면 잴 수 없다. 열 때 다시 부른다
    const fitAll = (mark) => {
        for (const [boxSel, fonts] of [['.pr-note.has-memo', PR_NOTE_FONTS], ['.pr-memo-box', PR_TUTOR_FONTS]]) {
            for (const box of prPreview.querySelectorAll(boxSel)) {
                const fits = fonts.some(px => {
                    box.style.setProperty('--pr-memo-font', `${px}px`);
                    return box.scrollHeight <= box.clientHeight + 1;
                });
                if (mark) box.classList.toggle('pr-memo-over', !fits);
            }
        }
    };
    prPreview.classList.add('pr-paper');
    fitAll(true);
    prPreview.classList.remove('pr-paper');
    if (!forPaper) fitAll(false);
}

function prMemoTeamsLabel(teams) {
    const all = getTeams();
    const live = all.filter(t => teams.includes(t));    // 넣은 차례가 아니라 장 차례로
    if (live.length && live.length === all.length) return `전체 ${live.length}개 조`;
    return live.length > 4 ? `${live.length}개 조` : (live.join(', ') || '지금 없는 조');
}

// 가져올 주차 — 이번 주차보다 앞선 가장 가까운 주차
function prMemoImportFrom() {
    return Object.keys(prMemoStore).filter(d => d < prSessionDate && prMemoStore[d].length).sort().pop() || null;
}

function prMemoEndEdit() {
    prMemoEditing = null;
    if (prMemoText) prMemoText.value = '';
}

function renderPrintMemos() {
    if (!prMemoPanel || !prMemoToggle) return;
    const now = prMemosNow();
    const teams = getTeams();
    const open = !prMemoPanel.hidden;

    prMemoToggle.textContent = open ? '✕ 메모 닫기' : '📝 메모 넣기 ▾';
    prMemoToggle.setAttribute('aria-expanded', String(open));
    const withMemo = teams.filter(t => now.some(m => m.teams.includes(t))).length;
    // 못 읽었으면 패널이 닫혀 있어도 보여야 한다 — 메모 없는 종이가 말없이 나가면 안 된다
    const count = document.getElementById('prMemoCount');
    count.textContent = prMemoError ? `⚠️ ${prMemoError}`
        : prMemoError === '' ? '메모 불러오는 중…' : now.length ? `${now.length}개 · ${withMemo}개 조` : '';
    count.classList.toggle('fail', !!prMemoError);

    // 고치던 메모가 사라졌으면(주차를 바꿨다) 새 메모로 돌아간다
    if (prMemoEditing && !now.some(m => m.id === prMemoEditing)) prMemoEndEdit();
    if (!open) return;

    prMemoList.innerHTML = now.length ? now.map(m => `
        <li class="pr-memo-item${m.id === prMemoEditing ? ' editing' : ''}" data-memo="${escapeHtml(m.id)}">
            <div class="pr-memo-item-text" title="${escapeHtml(m.text)}">${prMemoHtml(m.text)}</div>
            <span class="pr-memo-help">${m.place === 'tutor' ? '튜터 줄' : '특이사항'} · ${escapeHtml(prMemoTeamsLabel(m.teams))}</span>
            <button type="button" class="pr-sub-btn pr-memo-small" data-memo-act="edit">수정</button>
            <button type="button" class="pr-sub-btn pr-memo-small" data-memo-act="delete">삭제</button>
        </li>`).join('') : '';

    const from = prMemoImportFrom();
    prMemoImport.hidden = !from;
    if (from) prMemoImport.textContent = `${prMemoDay(from)} 메모 ${prMemoStore[from].length}개 가져오기`;

    const over = [...new Set([...(prPreview?.querySelectorAll('.pr-memo-over') || [])]
        .map(el => el.closest('.pr-sheet')?.dataset.page).filter(Boolean))];
    const warn = document.getElementById('prMemoWarn');
    warn.hidden = over.length === 0;
    warn.textContent = over.length
        ? `⚠️ ${over.join(', ')}: 메모가 칸보다 길어 인쇄할 때 잘립니다. 글을 줄이거나 넣을 곳을 바꾸세요.` : '';

    const editing = !!prMemoEditing;
    document.getElementById('prMemoEditor').classList.toggle('editing', editing);
    document.getElementById('prMemoEditorTitle').textContent = editing ? '메모 고치기' : '새 메모';
    prMemoApply.textContent = editing ? '저장' : '메모 추가';
    prMemoCancel.hidden = !editing;

    const sel = new Set(prMemoSelected());
    prMemoTeamsBox.innerHTML = teams.map(t => {
        const n = now.filter(m => m.teams.includes(t)).length;
        return `<label class="pr-chip pr-memo-team"><input type="checkbox" autocomplete="off" data-memo-team="${escapeHtml(t)}"${sel.has(t) ? ' checked' : ''}>
            <span>${escapeHtml(t)}${n ? ` <small title="메모 ${n}개">📝${n > 1 ? n : ''}</small>` : ''}</span></label>`;
    }).join('');
    prMemoShowSel();
}

// 고른 조를 접힌 버튼에 말로 보여 준다. 펼치지 않아도 어디에 들어가는지 알 수 있어야 한다.
function prMemoShowSel() {
    const teams = prMemoSelected(), open = !prMemoTeamRow.hidden;
    prMemoAll.textContent = teams.length === getTeams().length ? '전체 해제' : '전체 선택';
    prMemoPick.textContent = (teams.length ? prMemoTeamsLabel(teams) : '고르세요') + (open ? ' ▴' : ' ▾');
    prMemoPick.setAttribute('aria-expanded', String(open));
}

prMemoPick?.addEventListener('click', () => { prMemoTeamRow.hidden = !prMemoTeamRow.hidden; prMemoShowSel(); });

// DB 에 쓰고, 다시 읽어 종이를 그리고, 무엇을 했는지 알린다.
//   work — 아래 prMemoAdd · prMemoPatch · prMemoDrop 을 부르는 일. 실패하면 쓰던 글은 그대로 둔다
//   sent — 쓰는 칸에서 보낸 글. 저장하는 사이에 새로 쓰기 시작했으면 비우지 않는다
async function prMemoWrite(msg, work, sent = null) {
    if (prMemoSaving) return;
    prMemoSaving = true;
    prMemoSay('저장하는 중…');
    try {
        await work();
        if (sent !== null) { if (prMemoText.value.trim() === sent) prMemoEndEdit(); else prMemoEditing = null; }
    } catch (e) {
        msg = e.changed || e.duplicate ? '그 사이 다른 곳에서 바뀐 메모입니다. 새로 불러왔으니 확인하고 다시 눌러 주세요.'
            : `⚠️ 저장하지 못했습니다 — ${e.message}.`;
    }
    await loadPrintMemos();
    prMemoSaving = false;
    prMemoSay(msg);
}
const prMemoAdd = (list) => adminDb('print_memos', { method: 'POST', body: list.map(m => ({ cohort_id: getCohortId(), session_date: m.date, body: m.text, place: m.place, teams: m.teams })) });
// 읽어 온 뒤로 바뀌지 않았을 때만 고치고 지운다. 한 줄도 안 걸리면 다른 곳에서 먼저 손댄 것이다
const prMemoAt = async (m, opt) => {
    const hit = await adminDb(`print_memos?id=eq.${m.id}&updated_at=eq.${encodeURIComponent(m.at)}`, opt);
    if (!hit.length) throw Object.assign(new Error('changed'), { changed: true });
};
const prMemoPatch = (m, body) => prMemoAt(m, { method: 'PATCH', body });
const prMemoDrop  = (m) => prMemoAt(m, { method: 'DELETE' });

prMemoToggle?.addEventListener('click', () => {
    prMemoPanel.hidden = !prMemoPanel.hidden;
    prMemoSay('');
    renderPrintMemos();
    if (!prMemoPanel.hidden) prMemoText?.focus();
});

// 새로 쓰기 시작하면 앞 메모를 넣었다는 말은 지운다
prMemoText?.addEventListener('input', () => prMemoSay(''));

prMemoTeamsBox?.addEventListener('change', (e) => {
    const box = e.target.closest('[data-memo-team]');
    if (!box) return;
    // 누를 때마다 다시 그리면 키보드로 고르던 자리를 잃는다. 숫자와 버튼만 맞춘다.
    prMemoSel = new Set(prMemoSelected());
    if (box.checked) prMemoSel.add(box.dataset.memoTeam); else prMemoSel.delete(box.dataset.memoTeam);
    prMemoShowSel();
});

prMemoAll?.addEventListener('click', () => {
    prMemoSel = new Set(prMemoSelected().length === getTeams().length ? [] : getTeams());
    renderPrintMemos();
});

prMemoList?.addEventListener('click', (e) => {
    const act = e.target.closest('[data-memo-act]')?.dataset.memoAct;
    const memo = act && prMemosNow().find(m => m.id === e.target.closest('[data-memo]').dataset.memo);
    if (!memo) return;

    if (act === 'edit') {
        prMemoEditing = memo.id;
        prMemoSel = new Set(memo.teams);
        prMemoText.value = memo.text;
        document.querySelector(`input[name="prMemoPlace"][value="${memo.place}"]`).checked = true;
        prMemoSay('');
        renderPrintMemos();
        prMemoText.focus();
        return;
    }
    const where = prMemoTeamsLabel(memo.teams);
    if (!confirm(`이 메모를 지웁니다 (${where}).\n\n${memo.text}`)) return;
    prMemoWrite(`지웠습니다 (${where}).`, async () => {
        await prMemoDrop(memo);
        if (prMemoEditing === memo.id) prMemoEndEdit();
    });
});

prMemoCancel?.addEventListener('click', () => {
    prMemoEndEdit();
    prMemoSay('');
    renderPrintMemos();
});

prMemoApply?.addEventListener('click', () => {
    const text = prMemoText.value.trim().slice(0, PR_MEMO_MAX);
    const teams = prMemoSelected();
    if (!text) { prMemoSay('메모를 먼저 적어 주세요.'); prMemoText.focus(); return; }
    if (!teams.length) { prMemoTeamRow.hidden = false; prMemoShowSel(); prMemoSay('넣을 조를 하나 이상 골라 주세요.'); return; }
    if (!prSessionDate) return;

    const place = document.querySelector('input[name="prMemoPlace"]:checked')?.value === 'tutor' ? 'tutor' : 'note';
    const date = prSessionDate, list = prMemosNow();
    const editing = list.find(m => m.id === prMemoEditing);
    const same = list.find(m => m !== editing && m.text === text && m.place === place);

    // 튜터가 없는 조는 특이사항으로 간다. 말하지 않으면 왜 다른 자리에 있는지 알 수 없다.
    const noTutor = place === 'tutor' ? teams.filter(t => prTutorIndex(getTeamMembers(t)) < 0) : [];
    const moved = noTutor.length ? ` 튜터가 없는 ${prMemoTeamsLabel(noTutor)}는 특이사항에 넣었습니다.` : '';

    let done, work;
    if (same) {
        // 같은 줄이 둘 생기지 않게 있던 메모에 조를 합친다 (고치다가 같아진 때도)
        const all = [...new Set([...same.teams, ...teams])];
        done = `같은 메모가 있어 합쳤습니다 (${prMemoTeamsLabel(all)}).`;
        work = async () => { await prMemoPatch(same, { teams: all }); if (editing) await prMemoDrop(editing); };
    } else if (editing) {
        // 지금 명단에 없는 조는 건드리지 않는다 — 화면에 안 보이는 것을 말없이 빼지 않는다
        const gone = editing.teams.filter(t => !getTeams().includes(t));
        done = `고쳤습니다 (${prMemoTeamsLabel(teams)}).`;
        work = () => prMemoPatch(editing, { body: text, place, teams: [...teams, ...gone] });
    } else {
        done = `넣었습니다 (${prMemoTeamsLabel(teams)}).`;
        work = () => prMemoAdd([{ date, text, place, teams }]);
    }
    prMemoWrite(done + moved, work, text);
});

prMemoImport?.addEventListener('click', () => {
    const from = prMemoImportFrom(), date = prSessionDate;
    if (!from) return;
    const now = prMemosNow(), fresh = [], more = [];
    for (const m of prMemoStore[from]) {
        const same = now.find(x => x.text === m.text && x.place === m.place);
        if (!same) fresh.push({ ...m, date });
        else if (m.teams.some(t => !same.teams.includes(t))) more.push([same, [...new Set([...same.teams, ...m.teams])]]);
    }
    prMemoWrite(`${prMemoDay(from)} 메모를 가져왔습니다.`, async () => {
        if (fresh.length) await prMemoAdd(fresh);
        for (const [m, teams] of more) await prMemoPatch(m, { teams });
    });
});

// 고른 글자를 굵게 / 고른 줄을 글머리표로 (다시 누르면 뗀다)
document.querySelectorAll('[data-memo-fmt]').forEach(btn => btn.addEventListener('click', () => {
    const v = prMemoText.value;
    let a = prMemoText.selectionStart, b = prMemoText.selectionEnd, put;
    let selA, selB;
    if (btn.dataset.memoFmt === 'bold') {
        const word = v.slice(a, b) || '굵게';
        put = `**${word}**`;
        selA = a + 2; selB = selA + word.length;
    } else {
        a = v.lastIndexOf('\n', a - 1) + 1;
        b = v.indexOf('\n', b) === -1 ? v.length : v.indexOf('\n', b);
        const lines = v.slice(a, b).split('\n');
        const off = lines.every(l => PR_MEMO_BULLET.test(l));
        put = lines.map(l => off ? l.replace(PR_MEMO_BULLET, '$1') : (PR_MEMO_BULLET.test(l) ? l : '- ' + l)).join('\n');
        selA = selB = a + put.length;
    }
    if (v.length - (b - a) + put.length > PR_MEMO_MAX) { prMemoSay(`메모는 ${PR_MEMO_MAX}자까지입니다.`); return; }
    prMemoText.value = v.slice(0, a) + put + v.slice(b);
    prMemoText.focus();
    prMemoText.setSelectionRange(selA, selB);
}));

function renderPrintPreview() {
    if (!prPreview) return;

    const session = getSessions().find(x => x.session_date === prSessionDate);
    if (!session) {
        prPreview.innerHTML = '<div class="pr-empty">주차를 고르세요.</div>';
        if (prInfo) prInfo.textContent = '';
        renderPrintMemos();
        return;
    }

    const teams = getTeams();   // 항상 전부 그린다 (고르기는 찾아가기다)
    const cols = {
        status:   !!prOpt.status?.checked,     // 김밥 현황 (데이터)
        kimbap:   !!prOpt.kimbap?.checked,     // 김밥신청 (빈칸)
        homework: !!prOpt.homework?.checked,
        memo:     !!prOpt.memo?.checked,
    };
    const sessionLabel = `${session.label}${session.label_norm ? ' ' + session.label_norm : ''}`;
    const sessionKey = prNormalizeSession(session.label_norm || '');

    // 조별 신청 수 — 집계표와 각 장 머리글에 같이 쓴다
    const stats = teams.map(t => {
        const members = getTeamMembers(t);
        const applied = members.filter(m => {
            const d = getKimbapDetail(m.id || (m.name + m.phone));
            return session.label_norm && d[session.label_norm]?.applied === 1;
        }).length;
        return { team: t, location: prTeamLocation(t), count: members.length, applied };
    });

    let html = '';

    if (teams.length > 1 && prOpt.summary?.checked) {
        const totalN = stats.reduce((n, x) => n + x.count, 0);
        const totalK = stats.reduce((n, x) => n + x.applied, 0);
        html += `
            <div class="pr-sheet${prSkip.has('__summary__') ? ' pr-skip' : ''}" data-page="__summary__">
                ${prPickBox('__summary__')}
                <section class="pr-page" style="--pr-row: ${prSummaryRowMm(stats.length + 1)}mm">
                <div class="pr-head">
                    <h2>${escapeHtml(getCohortId() || '')} 조별 집계</h2>
                    <div class="pr-session">${escapeHtml(sessionLabel)}</div>
                </div>
                <table class="pr-table pr-summary">
                    <thead><tr><th class="pr-c-idx">No.</th>
                               <th class="pr-c-team">조</th><th class="pr-c-loc">장소</th>
                               <th class="pr-c-num">인원</th><th class="pr-c-num">김밥</th></tr></thead>
                    <tbody>
                        ${stats.map((x, i) => `<tr><td class="pr-c-idx">${i + 1}</td>
                            <td>${escapeHtml(x.team)}</td>
                            <td>${escapeHtml(x.location)}</td>
                            <td>${x.count}</td><td>${x.applied || ''}</td></tr>`).join('')}
                        <tr class="pr-total"><td class="pr-c-idx"></td><td>합계</td><td></td><td>${totalN}</td><td>${totalK}</td></tr>
                    </tbody>
                </table>
                </section>
            </div>`;
    }

    for (const st of stats) {
        // 시트에 적힌 순서 그대로 둔다.
        //
        // 역할순·이름순으로 다시 세우면 종이와 시트를 나란히 놓고 짚어 갈 때
        // 줄이 어긋난다. 종이에 손으로 적은 걸 시트에 옮기는 일이라
        // 순서가 다르면 옮겨 적다가 사람을 잘못 찾는다.
        // (데이터 계층이 team, team_no 로 정렬해 둔다 — 그게 시트 순서다.
        //  역할은 이름 아래 줄에 나오므로 튜터가 누구인지는 여전히 보인다.)
        const members = getTeamMembers(st.team);
        // 온라인에서 오시는 분 — 사전 연락으로 배정한 분만 찍는다. 연락 없이 오신 분은 웹에서 체크한다
        const guests = getOnsiteGuests(st.team, prSessionDate).filter(g => g.planned).map(g => g.member);
        const lineCount = members.length + guests.length;

        // 번호도 시트를 따른다. 전원에게 시트 번호가 있을 때만 그걸 쓰고,
        // 하나라도 비면 통째로 순번(1,2,3…)으로 간다 —
        // 섞이면 어느 쪽이 시트 번호인지 알 수 없어 더 헷갈린다.
        const sheetNos = members.map(m => String(m['no.'] ?? '').trim());
        const useSheetNo = sheetNos.length > 0 && sheetNos.every(n => n !== '');

        // 폭은 CSS 가 칸 종류로 정한다 (table-layout: fixed).
        // 이름 칸만 남는 폭을 먹고, 체크 칸은 항상 좁게 유지된다.
        // 메모 머리글에는 쓰던 시트의 표기를 그대로 옅게 남긴다.
        // 적는 사람이 무슨 기호를 쓰는지 기억하지 않아도 되게.
        const memoHead =
            '<span class="pr-memo-mark">1 □ ◎</span> 메모 <span class="pr-memo-mark">▷ ♡ 5</span>';

        const head =
            '<th class="pr-c-no">No.</th>' +
            '<th class="pr-c-name">이름</th>' +
            '<th class="pr-c-mark">출석</th>' +
            (cols.homework ? '<th class="pr-c-mark">과제</th>' : '') +
            (cols.status ? '<th class="pr-c-mark">김밥</th>' : '') +
            (cols.kimbap ? '<th class="pr-c-mark pr-c-wide pr-c-kbapply">김밥신청</th>' : '') +
            (cols.memo ? `<th class="pr-c-memo">${memoHead}</th>` : '');

        // 미리 찍을 메모. 특이사항에 들어갈 글이 있으면 그 칸을 키우고 줄을 그만큼 낮춘다.
        const { at: tutorAt, onTutor, onNote } = prPlaceMemos(st.team, members, cols.memo);
        const noteMm = prNoteHeightMm(lineCount, onNote);
        const printed = (list) => list.map(m => `<div class="pr-memo-print">${prMemoHtml(m.text)}</div>`).join('');

        const rows = members.map((m, i) => {
            const id = m.id || (String(m.name || '') + String(m.phone || ''));
            const kb = session.label_norm ? getKimbapDetail(id)[session.label_norm] : null;
            const hw = getHomeworkList(id).filter(h => homeworkSessionKey(h) === sessionKey);
            // 역할은 이름 아래 줄에. 옆에 붙이면 이름 칸이 길어지고,
            // 튜터가 누구인지 세로로 훑을 때 눈에 안 들어온다.
            const role = m.role && m.role !== '조원'
                ? `<span class="pr-role">${escapeHtml(m.role)}</span>` : '';
            return `
                <tr>
                    <td class="pr-c-no">${useSheetNo ? escapeHtml(sheetNos[i]) : i + 1}</td>
                    <td class="pr-c-name">
                        <span class="pr-name-line">${escapeHtml(m.name)}<span class="pr-phone">${escapeHtml(m.phone)}</span></span>${role}
                    </td>
                    <td class="pr-c-mark pr-blank"></td>
                    ${cols.homework ? `<td class="pr-c-mark">${prHomeworkMark(hw)}</td>` : ''}
                    ${cols.status ? `<td class="pr-c-mark">${kb?.applied === 1 ? 'O' : ''}</td>` : ''}
                    ${cols.kimbap ? '<td class="pr-c-mark pr-c-wide pr-c-kbapply pr-blank"></td>' : ''}
                    ${cols.memo ? `<td class="pr-c-memo pr-blank">${i === tutorAt ? `<div class="pr-memo-box">${printed(onTutor)}</div>` : ''}</td>` : ''}
                </tr>`;
        }).join('') + guests.map(m => {
            const id = m.id || (String(m.name || '') + String(m.phone || ''));
            const kb = session.label_norm ? getKimbapDetail(id)[session.label_norm] : null;
            const hw = getHomeworkList(id).filter(h => homeworkSessionKey(h) === sessionKey);
            return `
                <tr class="pr-guest">
                    <td class="pr-c-no"></td>
                    <td class="pr-c-name">
                        <span class="pr-name-line">${escapeHtml(m.name)}<span class="pr-phone">${escapeHtml(m.phone)}</span></span><span class="pr-role">온라인 · ${escapeHtml(m.team)}</span>
                    </td>
                    <td class="pr-c-mark pr-blank"></td>
                    ${cols.homework ? `<td class="pr-c-mark">${prHomeworkMark(hw)}</td>` : ''}
                    ${cols.status ? `<td class="pr-c-mark">${kb?.applied === 1 ? 'O' : ''}</td>` : ''}
                    ${cols.kimbap ? '<td class="pr-c-mark pr-c-wide pr-c-kbapply pr-blank"></td>' : ''}
                    ${cols.memo ? '<td class="pr-c-memo pr-blank"><div class="pr-memo-box"><div class="pr-memo-print">온라인에서 오신 분</div></div></td>' : ''}
                </tr>`;
        }).join('');

        html += `
            <div class="pr-sheet${prSkip.has(st.team) ? ' pr-skip' : ''}" data-page="${escapeHtml(st.team)}">
                ${prPickBox(st.team)}
                <section class="pr-page" style="--pr-row: ${prRowHeightMm(lineCount, noteMm)}mm; --pr-note: ${noteMm}mm">
                <div class="pr-head">
                    <h2>${escapeHtml(st.team)}</h2>
                    <div class="pr-session">${escapeHtml(sessionLabel)}</div>
                </div>
                <div class="pr-sub">${st.location ? escapeHtml(st.location) + ' · ' : ''}인원 ${st.count}명${guests.length ? ` · 온라인에서 ${guests.length}명` : ''}${cols.status ? ` · 김밥 ${st.applied}명` : ''}</div>
                <table class="pr-table${cols.memo ? '' : ' pr-nomemo'}">
                    <thead><tr>${head}</tr></thead>
                    <tbody>${rows}</tbody>
                </table>
                <div class="pr-note${onNote.length ? ' has-memo' : ''}">
                    <span class="pr-note-label">특이사항</span>${printed(onNote)}
                </div>
                </section>
            </div>`;
    }

    prPreview.innerHTML = html;

    // 조작부 목록은 미리보기와 같은 순서·같은 내용이어야 한다
    prPageKeys = [...prPreview.querySelectorAll('.pr-sheet')].map(s => s.dataset.page);
    prRenderPagePicks();

    updatePrintInfo();
    prFitMemos();
    renderPrintMemos();         // 잘리는 조를 알리려면 맞춘 뒤여야 한다
}

function updatePrintInfo() {
    updatePrPickToggle();          // 켜고 끌 때마다 버튼이 지금 상태의 반대를 보여야 한다
    if (!prInfo) return;
    // 세는 기준은 prSkip 하나다. 화면의 .pr-skip 클래스는 그걸 그린 결과일 뿐 —
    // 둘을 따로 세면 어긋났을 때 숫자와 인쇄가 서로 다른 말을 한다.
    const total = prPageKeys.length;
    const on = prPageKeys.filter(k => !prSkip.has(k)).length;
    prInfo.textContent = total === 0 ? ''
        : (on === total ? `${total}장 출력`
                        : `${total}장 중 ${on}장 출력 (${total - on}장 제외)`);
}

// 장 위의 체크, 조작부의 체크 — 어느 쪽을 눌러도 같은 곳으로 간다
prPreview?.addEventListener('change', (e) => {
    const box = e.target.closest('.pr-pick-input');
    if (!box) return;
    prSetPageOn(box.dataset.page, box.checked);
    updatePrintInfo();
});
prPagePicks?.addEventListener('change', (e) => {
    const box = e.target.closest('.pr-pagepick-input');
    if (!box) return;
    prSetPageOn(box.dataset.page, box.checked);
    updatePrintInfo();
    // 여러 장을 연달아 끄는 일이 많다. 하나 고를 때마다 닫으면 다시 열어야 한다.
});

// '부분 선택' — 목록은 눌렀을 때만 뜬다
function prSetPickMenu(open) {
    if (!prPagePicks || !prPickSomeBtn) return;
    prPagePicks.hidden = !open;
    prPickSomeBtn.setAttribute('aria-expanded', String(open));
    prPickSomeBtn.textContent = open ? '부분 선택 ▴' : '부분 선택 ▾';
}
prPickSomeBtn?.addEventListener('click', () => prSetPickMenu(prPagePicks?.hidden));

// 바깥을 누르거나 ESC 면 닫는다. 안쪽(체크)을 눌렀을 때는 열어 둔다.
document.addEventListener('click', (e) => {
    if (prPagePicks?.hidden) return;
    if (e.target.closest('.pr-pick-menu')) return;
    prSetPickMenu(false);
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !prPagePicks?.hidden) {
        prSetPickMenu(false);
        prPickSomeBtn?.focus();
    }
});

// 전체 선택·해제는 버튼 하나로.
//
// 두 버튼을 나란히 두면 늘 하나는 눌러도 아무 일이 없다.
// 지금 상태의 반대만 보여 준다 — 다 켜져 있으면 '전체 해제', 하나라도 꺼져
// 있으면 '전체 선택'. 다시 그리지 않으므로 보고 있던 자리를 잃지 않는다.
function updatePrPickToggle() {
    if (!prPickToggle) return;
    const allOn = prPageKeys.length > 0 && prPageKeys.every(k => !prSkip.has(k));
    prPickToggle.textContent = allOn ? '전체 해제' : '전체 선택';
    prPickToggle.disabled = prPageKeys.length === 0;
}

prPickToggle?.addEventListener('click', () => {
    const allOn = prPageKeys.every(k => !prSkip.has(k));
    prPageKeys.forEach(k => prSetPageOn(k, !allOn));
    updatePrintInfo();
});

// 뺀 장은 그대로 둔다 — 주차가 바뀌어도 빼는 조는 같다 (prSkip 주석 참고)
prSessionSelect?.addEventListener('change', (e) => {
    prSessionDate = e.target.value;
    syncKimbapDefault();
    renderPrintPreview();
});
// 다시 그리지 않는다 — 그리는 내용이 같고, 다시 그리면 빼 둔 장 선택이 날아간다
prTeamSelect?.addEventListener('change', (e) => {
    prTeamName = e.target.value;
    prScrollToTeam(prTeamName);
});
// 김밥신청은 '이 주차에 대해' 정한 것으로 남긴다 (자동 판단을 죽이지 않는다)
prOpt.kimbap?.addEventListener('change', () => {
    if (prSessionDate) prKimbapBy[prSessionDate] = prOpt.kimbap.checked;
    savePrintPrefs();
    updateKimbapHint();
    renderPrintPreview();
});
[prOpt.status, prOpt.homework, prOpt.memo, prOpt.summary].forEach(el =>
    el?.addEventListener('change', () => { savePrintPrefs(); renderPrintPreview(); }));

// 인쇄 준비. 🖨️ 버튼과 Ctrl+P(브라우저 메뉴) 가 같이 쓴다.
//
// 한때 버튼에만 있었다. 끈 장을 숨기는 인쇄 CSS 는 body.printing 아래에서만
// 걸리므로, Ctrl+P 로 뽑으면 끈 장에 조작부까지 전부 찍혔다.
// 출력할 장 수를 돌려준다.
function prPreparePrint() {
    const live = [...(prPreview?.querySelectorAll('.pr-sheet') || [])]
        .filter(el => !prSkip.has(el.dataset.page));
    if (live.length === 0) return 0;

    // 화면 클래스를 prSkip 에 다시 맞춘다 — 인쇄 CSS 는 클래스를 본다
    prPreview.querySelectorAll('.pr-sheet').forEach(el =>
        el.classList.toggle('pr-skip', prSkip.has(el.dataset.page)));

    // 마지막 장 뒤에는 빈 장이 붙지 않게 표시해 둔다.
    // :last-child 로는 안 된다 — 뺀 장은 숨겨질 뿐 여전히 마지막일 수 있다.
    prPreview.querySelectorAll('.pr-last').forEach(el => el.classList.remove('pr-last'));
    live[live.length - 1].classList.add('pr-last');

    prFitMemos({ forPaper: true });

    // 인쇄 대상은 미리보기다. 나머지 화면은 인쇄 CSS 가 숨긴다.
    document.body.classList.add('printing');
    return live.length;
}

document.getElementById('prPrintBtn')?.addEventListener('click', () => {
    if (prMemoError !== null && !confirm(`${prMemoError || '메모를 아직 불러오는 중입니다.'}\n\n지금 화면에 보이는 대로 인쇄할까요?`)) return;
    if (prPreparePrint() === 0) { alert('출력할 장이 없습니다. 체크를 하나 이상 켜세요.'); return; }
    window.print();
});

// Ctrl+P · 브라우저 메뉴. 출석부 출력 탭을 보고 있을 때만 끼어든다 —
// 다른 탭에서 화면을 그대로 찍는 것까지 막으면 안 된다.
window.addEventListener('beforeprint', () => {
    if (document.body.classList.contains('printing')) return;   // 버튼이 이미 준비했다
    if (!document.getElementById('printTab')?.classList.contains('active')) return;
    prPreparePrint();
});
// 떼는 것은 인쇄가 끝난 뒤에. print() 직후 떼면(setTimeout 0) print() 가 바로
// 돌아오는 브라우저에서는 인쇄 전에 떨어져 끈 장까지 찍힌다.
window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing');
    prFitMemos();               // 종이에 맞췄던 글자 크기를 화면에 맞게 되돌린다
});


// ============================================================================
// 결석 현황
//
// 규칙 (새가족교육 안내문 4항):
//   3회 결석까지 — 과제 및 소감문 제출로 대체 가능
//   4회 결석    — 다음 기수에 재수강
//
// ⚠️ 기준 주차까지만 센다.
//
// 지난 기수 참석자는 시트에 앞으로의 주차까지 X 가 미리 들어 있는 경우가 있다.
// 기수 전체를 세면 아직 하지도 않은 수업이 결석으로 잡혀, 실제로는 한 번도
// 안 빠진 사람이 '4회 이상' 으로 떴다 (실제로 있었던 일이다).
// 아직 하지 않은 수업은 결석이 아니다.
//
// 이 화면은 아무것도 고치지 않는다. 볼 사람을 추려 줄 뿐이다 —
// 사정을 미리 알린 사람, 담당 교역자와 의논 중인 사람이 섞여 있다.
// ============================================================================
const AB_RETAKE_AT = 4;                  // 이 횟수부터 재수강 (안내문 4항)
const AB_THRESHOLDS = [2, 3, 4];
const AB_STREAK_MIN = 2;                 // 이 횟수부터 '연속' 이라고 표시한다

const abSessionSelect = document.getElementById('abSession');
const abTeamSelect    = document.getElementById('abTeam');
const abPastorSelect  = document.getElementById('abPastor');
const abWeekBadge     = document.getElementById('abWeekBadge');
const abWeekNote      = document.getElementById('abWeekNote');
const abWeekList      = document.getElementById('abWeekList');
const abTotalBadge    = document.getElementById('abTotalBadge');
const abTotalNote     = document.getElementById('abTotalNote');
const abTotalList     = document.getElementById('abTotalList');
const abThresholds    = document.getElementById('abThresholds');
const abSortSelect    = document.getElementById('abSort');
const abDirBtn        = document.getElementById('abDir');

const AB_PASTOR_ALL = '__all__';

// 정렬. '결석' 은 누적 명단에서는 누적 횟수, 이 주차 명단에서는 연속 주차를 뜻한다 —
// 두 장이 보는 숫자가 다르므로 각자 자기 숫자로 세운다.
const AB_SORTS = [
    { key: 'absent', label: '결석 순' },
    { key: 'team',   label: '조' },
    { key: 'pastor', label: '담당교역자' },
];

let abSessionDate = null;
let abTeamName = TEAM_ALL;
let abPastor = AB_PASTOR_ALL;
let abSort = 'absent';
let abDesc = true;              // 결석은 많은 쪽이 먼저 보여야 한다
let abMin = 2;
let abLastRows = { week: [], total: [] };   // 명단 복사가 쓴다

// 기준 주차까지의 강의 주차. 여기가 이 화면의 핵심이다.
// is_class 가 아닌 주차(교제·나눔)는 수료 집계에서 빠지므로 여기서도 뺀다.
function abSessionsUpTo(dateIso) {
    return getSessions().filter(s => s.is_class !== false && s.session_date <= dateIso);
}

const abPastorOf = pastorOf;   // 조별 보기와 같은 자리를 본다 (위 pastorOf)

function abRows() {
    if (!abSessionDate) return [];
    const sessions = abSessionsUpTo(abSessionDate);
    const thisKey = getSessionKey(abSessionDate);

    let people = (abTeamName === TEAM_ALL ? getMembers() : getTeamMembers(abTeamName));
    if (abPastor !== AB_PASTOR_ALL) people = people.filter(m => abPastorOf(m) === abPastor);

    return people.map(m => {
        // 그 주차에 과제·소감문을 냈는가. 이것이 '대체' 를 가리는 유일한 근거다.
        //
        // ◎ 만 보고는 못 가린다 — 지난 기수 이수분도 ◎ 라서, ◎ 를 전부 대체로
        // 세면 이월자가 결석자 명단에 통째로 올라온다. 과제 제출 기록이 있어야
        // 이번 기수에 빠지고 메운 사람이다.
        //
        // '과제+소감문' 만 센다. 과제만 낸 주차는 인정되지 않는다 (views.sql 의 is_makeup_type).
        // 한때 유형을 안 가려서 과제만 낸 주차가 '과제+소감문 대체' 로 떴다 (2026-12-30, 3기 14명 25칸).
        const weekHw = getHomeworkList(m.id || (String(m.name || '') + String(m.phone || '')))
            .filter(h => isMakeupType(h.type));
        const hwKeys = new Set(weekHw.map(h => homeworkSessionKey(h)).filter(Boolean));
        const hwNow = new Set(weekHw.filter(h => !h.cohort).map(h => homeworkSessionKey(h)));

        // 한 주차의 상태: 'absent' 순수 결석 · 'makeup' 대체됨 · '' 그 외
        //
        // '과제' 도 X 와 같이 결석이다. 인정 여부를 정하는 것은 적힌 글자가 아니라
        // 과제 제출 기록이다 (views.sql 의 is_absent 와 같은 규칙).
        //
        // ◎ 는 지난 기수 이수 이월이라 결석이 아니다. 다만 값을 나누기 전에
        // 대체분을 ◎ 로 적어 둔 것이 남아 있어, 옮기기가 끝날 때까지는
        // 제출 기록이 있는 ◎ 도 대체로 세어 준다. 단 **이번 기수에 낸 것만** —
        // 지난 기수에 과제로 이수한 주차도 ◎ 로 넘어오므로, 지난 기수 과제까지 세면
        // 이어 듣는 분이 이수한 주차마다 결석자 명단에 오른다.
        const missedKind = (s) => {
            const key = getSessionKey(s.session_date);
            const v = normStatus(key ? m[key] : '');
            const paid = hwKeys.has(prNormalizeSession(s.label_norm || ''));
            if (v === 'X' || v === '과제') return paid ? 'makeup' : 'absent';
            if (v === '◎') return hwNow.has(prNormalizeSession(s.label_norm || '')) ? 'makeup' : '';   // 옛 데이터 대비
            return '';
        };

        const weeks = [];          // 안 나온 주차 전부 (순수 결석 + 대체)
        let absent = 0, makeup = 0, blank = 0;
        for (const s of sessions) {
            const kind = missedKind(s);
            if (kind) { weeks.push({ s, kind }); kind === 'absent' ? absent++ : makeup++; }
            else if (normStatus(getSessionKey(s.session_date) ? m[getSessionKey(s.session_date)] : '') === '') blank++;
        }

        // 연속으로 안 나온 주차. 대체했어도 그 자리에 없었던 것은 같으므로 함께 센다.
        // 빈칸에서 멈춘다 — 아직 안 찍은 주차를 결석으로 이어 붙이면 안 된다.
        let streak = 0;
        for (let i = sessions.length - 1; i >= 0; i--) {
            if (!missedKind(sessions[i])) break;
            streak++;
        }

        const thisSession = sessions.find(s => s.session_date === abSessionDate);
        const thisKind = thisSession ? missedKind(thisSession) : '';

        return {
            m, blank, streak, weeks,
            absent,                     // 대체되지 않은 결석 — 재수강 판단은 이 숫자로
            makeup,                     // 과제·소감문으로 메운 주차
            missed: absent + makeup,    // 안 나온 주차 전부
            thisWeek: !!thisKind,
            thisWeekMakeup: thisKind === 'makeup',
            _thisKey: thisKey,
        };
    });
}

// 재수강 표시는 '대체되지 않은 결석' 으로만 판단한다.
// 과제·소감문으로 메운 주차까지 세면, 규정대로 다 메운 사람이
// 재수강 대상으로 붉게 뜬다.
function abPersonHtml(r, extra) {
    return `
        <div class="ab-item${r.absent >= AB_RETAKE_AT ? ' risk' : ''}">
            <span class="ab-team">${escapeHtml(r.m.team || '미편성')}</span>
            <span class="ab-name">${escapeHtml(r.m.name)}<span class="ab-phone">${escapeHtml(r.m.phone)}</span></span>
            ${abPastorOf(r.m) ? `<span class="ab-pastor">${escapeHtml(abPastorOf(r.m))}</span>` : ''}
            <span class="ab-extra">${extra}</span>
        </div>`;
}

const AB_MAKEUP_TAG = '<span class="ab-makeup">과제+소감문 대체</span>';

const abText = (x, y) => String(x || '').localeCompare(String(y || ''), 'ko');

// useStreak: 이 주차 명단은 '연속 주차' 가 그 사람의 숫자다.
function abSorter(useStreak) {
    return (a, b) => {
        let d;
        if (abSort === 'team')        d = abText(a.m.team, b.m.team);
        else if (abSort === 'pastor') d = abText(abPastorOf(a.m), abPastorOf(b.m));
        else d = (useStreak ? a.streak - b.streak : a.missed - b.missed);
        if (abDesc) d = -d;
        // 같은 값이면 조 → 이름 순으로 굳힌다. 안 그러면 다시 그릴 때마다 순서가 흔들린다.
        return d || abText(a.m.team, b.m.team) || abText(a.m.name, b.m.name);
    };
}

function initAbsenceTab() {
    if (!abSessionSelect || !abTeamSelect) return;

    const sessions = getSessions();
    abSessionSelect.innerHTML = sessions.map(s =>
        `<option value="${s.session_date}">${s.label}${s.label_norm ? ' · ' + s.label_norm : ''}</option>`).join('');

    const known = new Set(sessions.map(s => s.session_date));
    if (!abSessionDate || !known.has(abSessionDate)) {
        // 이미 끝난 수업이 기본값 — 아직 안 한 주차를 기준으로 삼으면 안 된다
        abSessionDate = getCurrentSessionDate() || sessions[sessions.length - 1]?.session_date || null;
    }
    if (abSessionDate) abSessionSelect.value = abSessionDate;

    const teams = getTeams();
    abTeamSelect.innerHTML = `<option value="${TEAM_ALL}">전체 (${teams.length}개 조)</option>`
        + teams.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    if (abTeamName !== TEAM_ALL && !teams.includes(abTeamName)) abTeamName = TEAM_ALL;
    abTeamSelect.value = abTeamName;

    if (abPastorSelect) {
        const pastors = [...new Set(getMembers().map(abPastorOf).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'ko'));
        abPastorSelect.innerHTML = `<option value="${AB_PASTOR_ALL}">전체</option>`
            + pastors.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        if (abPastor !== AB_PASTOR_ALL && !pastors.includes(abPastor)) abPastor = AB_PASTOR_ALL;
        abPastorSelect.value = abPastor;
        abPastorSelect.disabled = pastors.length === 0;
    }

    if (abSortSelect && !abSortSelect.options.length) {
        abSortSelect.innerHTML = AB_SORTS.map(o =>
            `<option value="${o.key}">${o.label}</option>`).join('');
    }
    if (abSortSelect) abSortSelect.value = abSort;
    updateAbDirBtn();

    renderAbsence();
}

function renderAbsence() {
    if (!abWeekList || !abTotalList) return;

    const sessions = abSessionsUpTo(abSessionDate || '');
    const session = getSessions().find(s => s.session_date === abSessionDate);
    const rows = abRows();

    // ── 이 주차 결석자
    const week = rows.filter(r => r.thisWeek).sort(abSorter(true));
    abLastRows.week = week;

    if (abWeekBadge) {
        abWeekBadge.textContent = session ? `${session.label} · ${week.length}명` : '';
    }
    if (abWeekNote) {
        // 이 주차에 아직 아무 표시도 없는 사람 (결석이 아니라 미기록이다)
        const thisKey = abSessionDate ? getSessionKey(abSessionDate) : '';
        const unset = rows.filter(r => normStatus(thisKey ? r.m[thisKey] : '') === '').length;
        abWeekNote.textContent = unset
            ? `※ ${unset}명은 아직 기록이 없습니다 — 결석으로 세지 않았습니다.`
            : '';
        abWeekNote.style.display = unset ? '' : 'none';
    }
    abWeekList.innerHTML = week.length
        ? week.map(r => abPersonHtml(r,
            (r.thisWeekMakeup ? AB_MAKEUP_TAG : '')
            + (r.streak >= AB_STREAK_MIN ? `<span class="ab-streak">${r.streak}주 연속</span>` : ''))).join('')
        : '<div class="ab-empty">이 주차 결석자가 없습니다.</div>';

    // ── 누적 결석자
    //
    // 대체된 주차도 '안 나온 주차' 다. 세지 않으면 규정대로 과제를 낸 사람이
    // 명단에서 통째로 사라져, 관리자가 그 사람을 아예 못 보게 된다.
    // 대신 줄마다 무엇으로 메웠는지 적고, 재수강 표시는 순수 결석으로만 한다.
    const total = rows.filter(r => r.missed >= abMin).sort(abSorter(false));
    abLastRows.total = total;

    if (abThresholds) {
        abThresholds.innerHTML = AB_THRESHOLDS.map(n => `
            <button type="button" class="ab-th${abMin === n ? ' on' : ''}" data-min="${n}">
                ${n}회 이상${n === AB_RETAKE_AT ? ' <span class="ab-th-tag">재수강</span>' : ''}
            </button>`).join('');
    }
    if (abTotalBadge) abTotalBadge.textContent = `${total.length}명`;
    if (abTotalNote) {
        abTotalNote.textContent =
            `강의 ${sessions.length}회차 기준 · 안 나온 주차를 셉니다 — 과제·소감문으로 `
            + '메운 주차도 포함합니다 (빈칸 · − 과 지난 기수 이수분은 제외)';
    }
    abTotalList.innerHTML = total.length
        ? total.map(r => abPersonHtml(r,
            `<span class="ab-count">${r.missed}회</span>`
            + (r.makeup ? `<span class="ab-makeup">과제+소감문 대체 ${r.makeup}</span>` : '')
            + `<span class="ab-weeks">${r.weeks.map(w =>
                `<span class="ab-week${w.kind === 'makeup' ? ' mk' : ''}"`
                + ` title="${w.kind === 'makeup' ? '과제+소감문으로 대체' : '결석'}">${w.s.label}</span>`
              ).join('')}</span>`)).join('')
        : `<div class="ab-empty">${abMin}회 이상 빠진 사람이 없습니다.</div>`;
}

abSessionSelect?.addEventListener('change', (e) => { abSessionDate = e.target.value; renderAbsence(); });
abTeamSelect?.addEventListener('change', (e) => { abTeamName = e.target.value; renderAbsence(); });
abPastorSelect?.addEventListener('change', (e) => { abPastor = e.target.value; renderAbsence(); });
abSortSelect?.addEventListener('change', (e) => {
    abSort = e.target.value;
    // 기준을 바꾸면 그 기준에 맞는 방향으로 시작한다 —
    // 결석은 많은 쪽부터, 조·이름은 가나다순이 자연스럽다.
    abDesc = (abSort === 'absent');
    updateAbDirBtn();
    renderAbsence();
});
abDirBtn?.addEventListener('click', () => { abDesc = !abDesc; updateAbDirBtn(); renderAbsence(); });

function updateAbDirBtn() {
    if (!abDirBtn) return;
    abDirBtn.textContent = abDesc ? '↓ 내림차순' : '↑ 오름차순';
    abDirBtn.title = abDesc ? '큰 값·나중 글자부터' : '작은 값·앞 글자부터';
}
abThresholds?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ab-th');
    if (!btn) return;
    abMin = Number(btn.dataset.min);
    renderAbsence();
});

// 명단 복사 — 조별방에 그대로 붙여 넣을 수 있게 한 줄에 한 사람씩.
document.getElementById('absenceTab')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.ab-copy');
    if (!btn) return;
    const which = btn.dataset.copy;
    const rows = abLastRows[which] || [];
    if (!rows.length) { btn.textContent = '복사할 명단 없음'; }
    else {
        const text = rows.map(r => [
            r.m.team || '',
            `${r.m.name}(${r.m.phone})`,
            abPastorOf(r.m),
            which === 'total'
                ? `결석 ${r.missed}회` + (r.makeup ? ` (과제+소감문 대체 ${r.makeup})` : '')
                : (r.thisWeekMakeup ? '과제+소감문 대체' : '')
                  + (r.streak >= AB_STREAK_MIN ? ` ${r.streak}주 연속` : ''),
        ].filter(Boolean).join(' ')).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            btn.textContent = `✅ ${rows.length}명 복사됨`;
        } catch {
            // 클립보드를 막아 둔 환경(비 HTTPS 등)에서도 손으로 긁어갈 수 있게
            window.prompt('복사할 명단입니다 (Ctrl+C)', text);
            btn.textContent = '📋 명단 복사';
            return;
        }
    }
    setTimeout(() => { btn.textContent = '📋 명단 복사'; }, 2000);
});

// ============================================================================
// 수료 현황 — 다 채운 사람, 이대로 가면 채울 사람, 지금 챙기면 살릴 사람
//
// 결석 현황이 '지금 문제인 사람' 이라면 여기는 '끝까지 갈 사람' 이다.
//
// 판정 숫자(credited·absent·makeup)는 전부 v_completion_status 에서 온다.
// 여기서 다시 세지 않는다 — 규칙이 두 곳에 있으면 반드시 어긋난다.
// 이 화면이 더하는 것은 '앞으로 남은 강의가 몇 회인가' 하나뿐이고,
// 그건 판정이 아니라 달력이다.
//
// 산수가 안내문과 저절로 맞는다:
//   결석 3회 → 13 + 보충 3 = 16  ✅
//   결석 4회 → 12 + 보충 3 = 15  ❌  ← 안내문 4항 '4회 결석 시 재수강'
// 그래서 결석 현황 탭의 AB_RETAKE_AT 과 여기가 같은 답을 낸다.
// ============================================================================
const CP_BUCKETS = [
    { key: 'done',    label: '수료',      tone: 'done', desc: '요건을 다 채웠습니다. 더 나오지 않아도 됩니다.' },
    { key: 'ontrack', label: '수료 예정',  tone: 'ok',
      desc: `앞으로 ${ONTRACK_WITHIN}회 안에 채워집니다. 보충이 없어도 됩니다.` },
    { key: 'going',   label: '진행 중',    tone: 'go',
      desc: '보충 없이 채울 수 있지만 아직 여러 회 남았습니다. 지금은 손댈 것이 없습니다.' },
    { key: 'atrisk',  label: '아슬아슬',   tone: 'warn', desc: '남은 강의를 다 나오고 과제·소감문까지 내야 채워집니다. 지금 연락하면 결과가 바뀝니다.' },
    { key: 'gone',    label: '수료 불가',  tone: 'bad',  desc: '남은 강의를 다 나와도 요건에 못 미칩니다. 다음 기수 재수강 안내 대상입니다.' },
    { key: 'review',  label: '관리자 확인', tone: 'ask', desc: '보충이 한도를 넘었습니다. 참작 사유가 있는지 사람이 판단해야 합니다.' },
];

// 갈래 안을 무엇으로 다시 가를지. 갈래마다 사람이 알고 싶은 축이 다르다.
// 수료·수료 불가·관리자 확인은 이미 결판이 나서 더 가를 것이 없다.
const CP_SUB_AXIS = {
    ontrack: {
        field: 'gap', unit: '회', suffix: '더',
        note: n => `앞으로 ${n}회만 더 나오면 수료합니다. 보충은 필요 없습니다.`,
    },
    going: {
        field: 'gap', unit: '회', suffix: '더',
        note: n => `앞으로 ${n}회 더 나오면 수료합니다. 보충은 필요 없습니다.`,
    },
    atrisk: {
        field: 'needHomework', unit: '건', suffix: '필요',
        note: n => `남은 강의를 전부 채우고 과제·소감문 ${n}건을 내면 수료합니다.`,
    },
};

const CP_SORTS = [
    { key: 'short',  label: '남은 횟수' },
    { key: 'team',   label: '조' },
    { key: 'pastor', label: '담당교역자' },
    { key: 'name',   label: '이름' },
];

const cpTeamSelect   = document.getElementById('cpTeam');
const cpPastorSelect = document.getElementById('cpPastor');
const cpSortSelect   = document.getElementById('cpSort');
const cpDirBtn       = document.getElementById('cpDir');
const cpBadge        = document.getElementById('cpBadge');
const cpWarn         = document.getElementById('cpWarn');
const cpBucketsEl    = document.getElementById('cpBuckets');
const cpListTitle    = document.getElementById('cpListTitle');
const cpListBadge    = document.getElementById('cpListBadge');
const cpNeedsEl      = document.getElementById('cpNeeds');
const cpNote         = document.getElementById('cpNote');
const cpListEl       = document.getElementById('cpList');

let cpTeamName = TEAM_ALL;
let cpPastor   = AB_PASTOR_ALL;
let cpSort     = 'short';
let cpDesc     = false;          // 남은 횟수는 적은 쪽(곧 끝나는 쪽)이 먼저
let cpBucket   = 'atrisk';       // 이 탭을 여는 이유가 여기 있다
let cpNeed     = null;           // '수료 예정' 안에서 몇 회 더 나오면 되는지 (null = 전체)
let cpLastRows = [];             // 명단 복사가 쓴다

function cpTodayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function cpRows() {
    let people = (cpTeamName === TEAM_ALL ? getMembers() : getTeamMembers(cpTeamName));
    if (cpPastor !== AB_PASTOR_ALL) people = people.filter(m => abPastorOf(m) === cpPastor);

    const out = [];
    for (const m of people) {
        // 계산은 데이터 계층 한 곳에만 있다 (튜터 화면도 같은 함수를 쓴다)
        const o = getCompletionOutlook(m);
        if (!o) continue;                       // 판정 자료가 아직 안 온 사람
        out.push({ m, ...o });
    }
    return out;
}

// 무엇을 하면 되는지. 숫자만 보여 주면 결국 사람이 다시 계산한다.
function cpTodo(r) {
    if (r.bucket === 'done')    return '요건 충족';
    if (r.bucket === 'gone')    return `최대 ${r.maxReach}회까지만 가능`;
    if (r.bucket === 'ontrack' || r.bucket === 'going')
        return `남은 ${r.open}회 중 ${r.gap}회 출석`;
    return `남은 ${r.open}회 전부 + 과제·소감문 ${r.needHomework}건`;
}

function cpPersonHtml(r) {
    const b = CP_BUCKETS.find(x => x.key === r.bucket);
    return `
        <div class="ab-item cp-item cp-${b.tone}">
            <span class="ab-team">${escapeHtml(r.m.team || '미편성')}</span>
            <span class="ab-name">${escapeHtml(r.m.name)}<span class="ab-phone">${escapeHtml(r.m.phone)}</span></span>
            ${abPastorOf(r.m) ? `<span class="ab-pastor">${escapeHtml(abPastorOf(r.m))}</span>` : ''}
            <span class="ab-extra">
                ${r.needsReview ? '<span class="cp-flag">확인</span>' : ''}
                <span class="cp-score">${r.p.credited}<span class="cp-of">/${r.p.required}</span></span>
                <span class="cp-todo">${escapeHtml(cpTodo(r))}</span>
            </span>
        </div>`;
}

function cpSorter() {
    return (a, b) => {
        let d;
        if (cpSort === 'team')        d = abText(a.m.team, b.m.team);
        else if (cpSort === 'pastor') d = abText(abPastorOf(a.m), abPastorOf(b.m));
        else if (cpSort === 'name')   d = abText(a.m.name, b.m.name);
        else d = a.gap - b.gap;
        if (cpDesc) d = -d;
        // 같은 값이면 조 → 이름으로 굳힌다. 안 그러면 다시 그릴 때마다 순서가 흔들린다.
        return d || abText(a.m.team, b.m.team) || abText(a.m.name, b.m.name);
    };
}

function initCompletionTab() {
    if (!cpTeamSelect || !cpListEl) return;

    const teams = getTeams();
    cpTeamSelect.innerHTML = `<option value="${TEAM_ALL}">전체 (${teams.length}개 조)</option>`
        + teams.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    if (cpTeamName !== TEAM_ALL && !teams.includes(cpTeamName)) cpTeamName = TEAM_ALL;
    cpTeamSelect.value = cpTeamName;

    if (cpPastorSelect) {
        const pastors = [...new Set(getMembers().map(abPastorOf).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'ko'));
        cpPastorSelect.innerHTML = `<option value="${AB_PASTOR_ALL}">전체</option>`
            + pastors.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        if (cpPastor !== AB_PASTOR_ALL && !pastors.includes(cpPastor)) cpPastor = AB_PASTOR_ALL;
        cpPastorSelect.value = cpPastor;
        cpPastorSelect.disabled = pastors.length === 0;
    }

    if (cpSortSelect && !cpSortSelect.options.length) {
        cpSortSelect.innerHTML = CP_SORTS.map(o =>
            `<option value="${o.key}">${o.label}</option>`).join('');
    }
    if (cpSortSelect) cpSortSelect.value = cpSort;
    updateCpDirBtn();

    renderCompletion();
}

function renderCompletion() {
    if (!cpListEl) return;

    const rows = cpRows();
    const remain = getRemainingClassSessions();

    const count = k => k === 'review'
        ? rows.filter(r => r.needsReview).length
        : rows.filter(r => r.bucket === k).length;

    if (cpBadge) {
        cpBadge.textContent = rows.length ? `${rows.length}명 · 남은 강의 ${remain}회` : '';
    }
    if (cpBucketsEl) {
        cpBucketsEl.innerHTML = CP_BUCKETS.map(b => `
            <button type="button" class="cp-bucket cp-${b.tone}${cpBucket === b.key ? ' on' : ''}"
                    data-bucket="${b.key}" title="${escapeHtml(b.desc)}">
                <span class="cp-bucket-n">${count(b.key)}</span>
                <span class="cp-bucket-l">${b.label}</span>
            </button>`).join('');
    }

    // 아직 하지 않은 주차에 X 가 미리 들어 있으면 판정이 낮게 잡힌다.
    // 지난 기수 참석자에게 실제로 있었던 일이라 조용히 두지 않는다.
    if (cpWarn) {
        const today = cpTodayIso();
        const future = getSessions().filter(s => s.is_class !== false && s.session_date > today);
        const futureX = rows.filter(r => future.some(s => {
            const k = getSessionKey(s.session_date);
            return normStatus(k ? r.m[k] : '') === 'X';
        })).length;

        // 지난 주차인데 아직 안 찍은 사람. 결석이 아니라 '아직 모르는' 것이라
        // 아래 분류에서는 채워질 수 있는 것으로 세지만, 지금 화면의 숫자는
        // 그만큼 낮게 보인다. 찍히면 통째로 달라지므로 몇 명인지 알린다.
        const unmarked = rows.filter(r => r.unmarked).length;

        const msgs = [];
        if (futureX) msgs.push(
            `※ ${futureX}명은 아직 하지 않은 주차에 X 가 들어 있습니다. `
            + '그만큼 수료 판정이 실제보다 낮게 잡힙니다 — 시트에서 그 칸을 비워 주세요.');
        if (unmarked) msgs.push(
            `※ ${unmarked}명은 지난 주차 출석이 아직 안 찍혀 있습니다. `
            + '찍히면 인정 횟수가 그만큼 올라갑니다 — 지금 숫자는 낮게 보입니다.');

        cpWarn.innerHTML = msgs.map(escapeHtml).join('<br>');
        cpWarn.style.display = msgs.length ? '' : 'none';
    }

    const b = CP_BUCKETS.find(x => x.key === cpBucket) || CP_BUCKETS[0];
    const inBucket = cpBucket === 'review'
        ? rows.filter(r => r.needsReview)
        : rows.filter(r => r.bucket === cpBucket);

    // 갈래 안에서 한 번 더 가른다. 무엇으로 가르는지는 갈래마다 다르다 —
    // 수료 예정은 '몇 회 더 나오면 되는가', 아슬아슬은 '과제를 몇 건 내야 하는가'.
    // 1회 남은 사람과 6회 남은 사람은 챙기는 방법이 다르고,
    // 과제 1건과 3건도 마찬가지다. 한 덩어리로 보면 그 차이가 안 보인다.
    const axis = CP_SUB_AXIS[cpBucket] || null;
    const needs = axis
        ? [...new Set(inBucket.map(r => r[axis.field]))].sort((x, y) => x - y)
        : [];
    if (cpNeed != null && !needs.includes(cpNeed)) cpNeed = null;   // 사라진 값은 푼다

    if (cpNeedsEl) {
        cpNeedsEl.innerHTML = needs.length
            ? `<button type="button" class="ab-th${cpNeed == null ? ' on' : ''}" data-need="">전체 ${inBucket.length}</button>`
              + needs.map(n => {
                  const c = inBucket.filter(r => r[axis.field] === n).length;
                  return `<button type="button" class="ab-th${cpNeed === n ? ' on' : ''}" `
                       + `data-need="${n}">${n}${axis.unit} ${c}</button>`;
                }).join('')
            : '';
        cpNeedsEl.style.display = needs.length ? '' : 'none';
    }

    const list = (cpNeed == null ? inBucket : inBucket.filter(r => r[axis.field] === cpNeed))
        .sort(cpSorter());
    cpLastRows = list;

    if (cpListTitle) {
        cpListTitle.textContent = b.label
            + (cpNeed != null ? ` · ${cpNeed}${axis.unit} ${axis.suffix}` : '');
    }
    if (cpListBadge) cpListBadge.textContent = `${list.length}명`;
    if (cpNote) {
        cpNote.textContent = cpNeed != null ? axis.note(cpNeed) : b.desc;
        cpNote.style.display = '';
    }

    cpListEl.innerHTML = list.length
        ? list.map(cpPersonHtml).join('')
        : '<div class="ab-empty">해당하는 사람이 없습니다.</div>';
}

function updateCpDirBtn() {
    if (!cpDirBtn) return;
    cpDirBtn.textContent = cpDesc ? '↓ 내림차순' : '↑ 오름차순';
    cpDirBtn.title = cpDesc ? '큰 값·나중 글자부터' : '작은 값·앞 글자부터';
}

cpTeamSelect?.addEventListener('change', (e) => { cpTeamName = e.target.value; renderCompletion(); });
cpPastorSelect?.addEventListener('change', (e) => { cpPastor = e.target.value; renderCompletion(); });
cpSortSelect?.addEventListener('change', (e) => {
    cpSort = e.target.value;
    cpDesc = false;                 // 남은 횟수도 조·이름도 작은 쪽부터가 자연스럽다
    updateCpDirBtn();
    renderCompletion();
});
cpDirBtn?.addEventListener('click', () => { cpDesc = !cpDesc; updateCpDirBtn(); renderCompletion(); });
cpBucketsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('.cp-bucket');
    if (!btn) return;
    cpBucket = btn.dataset.bucket;
    cpNeed = null;              // 갈래를 바꾸면 하위 고르기는 푼다
    renderCompletion();
});
cpNeedsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('.ab-th');
    if (!btn) return;
    cpNeed = btn.dataset.need === '' ? null : Number(btn.dataset.need);
    renderCompletion();
});

// 명단 복사 — 결석 현황과 같은 모양. 교역자에게 그대로 넘기게 할 일까지 적는다.
document.getElementById('completionTab')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.ab-copy');
    if (!btn) return;
    if (!cpLastRows.length) { btn.textContent = '복사할 명단 없음'; }
    else {
        const text = cpLastRows.map(r => [
            r.m.team || '',
            `${r.m.name}(${r.m.phone})`,
            abPastorOf(r.m),
            `${r.p.credited}/${r.p.required}`,
            cpTodo(r),
        ].filter(Boolean).join(' ')).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            btn.textContent = `✅ ${cpLastRows.length}명 복사됨`;
        } catch {
            window.prompt('복사할 명단입니다 (Ctrl+C)', text);
            btn.textContent = '📋 명단 복사';
            return;
        }
    }
    setTimeout(() => { btn.textContent = '📋 명단 복사'; }, 2000);
});

// ============================================================================
// 기수 결과 — 끝난 기수까지, 누가 수료했고 누가 하차했는가
//
// 수료 현황은 지금 기수를 출석으로 그때그때 계산한다. 여기는 기수가 끝날 때
// 시트 탭(수료자 · 출석부 · 하차)에 적힌 결과를 옮겨 둔 cohort_results 를 그대로 보여 준다.
// 다시 계산하지 않는다 — 명단에서 빠진 뒤 탭에서 고친 칸은 DB 출석에 없어서,
// 계산하면 탭과 다른 답이 나온다 (3기에서 탭 수료 57명 중 DB 계산 수료는 41명이었다).
//
// 읽는 것은 메모를 뺀 뷰 v_cohort_results 다. 관리자 로그인은 아직 접근 제어가 아니라
// 이 화면이 읽는 것은 곧 공개다 — 하차 사유 · 건강 같은 메모는 표에만 두고 잠가 둔다.
// 메모를 띄우는 것은 관리자 로그인(인수인계 C) 뒤.
// ============================================================================
const CR_BUCKETS = [
    { key: 'all',    label: '전체',   tone: 'go',   desc: '이 기수 · 조 · 검색어에 맞는 사람 전부입니다.' },
    { key: '수료',   label: '수료',   tone: 'done', desc: "시트 탭의 '수료' 칸이 O 인 사람입니다." },
    { key: '미수료', label: '미수료', tone: 'warn', desc: "'수료' 칸이 △(부분) 이거나 X 인 사람입니다." },
    { key: '하차',   label: '하차',   tone: 'bad',  desc: '하차 탭에 있던 사람입니다.' },
    { key: '미확인', label: '미확인', tone: 'ask',  desc: '명단에서 빠졌는데 수료자 · 출석부 · 하차 어느 탭에도 없던 사람입니다.' },
];
const CR_TONE = Object.fromEntries(CR_BUCKETS.map(b => [b.key, b.tone]));

const CR_SOURCE_LABEL = {
    '수료자탭': '수료자 탭', '출석부': '출석부 탭', '하차탭': '하차 탭', '없음': '탭에 없음',
};

// 기수마다 화면에서 알아야 할 빠진 사람. 기록 때 넣지 못한 이유가 DB 에 없어서 여기 적는다
// (NEXT_TASKS.md '3기 결과' · '2기 결과'). 새 기수를 기록하면서 빠진 사람이 있으면 더한다.
const CR_COHORT_NOTES = {
    '2기': "수료자(2기) 탭에서 1기부터 이어 듣고 2기 중에 마친 60명은 DB 에 1기 명단이 없어 빠져 있습니다.",
    '3기': "조가 '미배정'(4기 후보)인 28명은 3기 결과가 아니라서 넣지 않았습니다.",
};

const CR_SORTS = [
    { key: 'cohort', label: '기수' },
    { key: 'team',   label: '조' },
    { key: 'name',   label: '이름' },
];
const CR_COHORT_ALL = '__all__';

const crCohortSelect = document.getElementById('crCohort');
const crTeamSelect   = document.getElementById('crTeam');
const crSearchInput  = document.getElementById('crSearch');
const crSortSelect   = document.getElementById('crSort');
const crDirBtn       = document.getElementById('crDir');
const crBadge        = document.getElementById('crBadge');
const crBucketsEl    = document.getElementById('crBuckets');
const crListTitle    = document.getElementById('crListTitle');
const crListBadge    = document.getElementById('crListBadge');
const crNote         = document.getElementById('crNote');
const crListEl       = document.getElementById('crList');

let crRows     = null;           // null = 아직 안 가져옴
let crLoading  = null;           // 가져오는 중인 Promise (탭을 연달아 눌러도 한 번만)
let crError    = '';
let crCohort   = CR_COHORT_ALL;
let crTeamName = TEAM_ALL;
let crQuery    = '';
let crSort     = 'cohort';
let crDesc     = true;           // 기수는 최근 것부터
let crBucket   = '수료';          // 이 탭을 여는 이유 — '전에 수료했나'
let crLastRows = [];             // 명단 복사가 쓴다

// '10기' 가 '2기' 앞에 오지 않게 숫자로 비교한다
const crText = (x, y) => String(x || '').localeCompare(String(y || ''), 'ko', { numeric: true });
const crPersonKey = (r) => `${r.name}|${r.phone || ''}`;

async function loadCohortResults(force = false) {
    if (crRows && !force) return;
    if (crLoading) return crLoading;
    crLoading = (async () => {
        try {
            // 정렬은 고유 키(기본 키)로 — sbSelectAll 이 나눠 읽을 때 빠지거나 겹치지 않게
            crRows = await sbSelectAll(
                'v_cohort_results?select=cohort_id,member_id,name,phone,team,role,outcome,mark,source'
                + '&order=cohort_id.asc,member_id.asc');
            crError = '';
        } catch (e) {
            console.warn('기수 결과 조회 실패:', e);
            crError = e?.message || '알 수 없는 오류';
        } finally {
            crLoading = null;
        }
    })();
    return crLoading;
}

async function openResultsTab() {
    if (!crListEl) return;
    if (!crRows) {
        crListEl.innerHTML = '<div class="ab-empty">불러오는 중…</div>';
        await loadCohortResults();
    }
    initResultsTab();
}

function initResultsTab() {
    if (!crListEl) return;
    if (!crRows) {
        crListEl.innerHTML = `<div class="ab-empty">기수 결과를 불러오지 못했습니다${
            crError ? ` (${escapeHtml(crError)})` : ''}. 탭을 다시 눌러 주세요.</div>`;
        return;
    }

    const cohorts = [...new Set(crRows.map(r => r.cohort_id))].sort((a, b) => crText(b, a));
    const nOf = (c) => crRows.filter(r => r.cohort_id === c).length;
    crCohortSelect.innerHTML = `<option value="${CR_COHORT_ALL}">전체 (${crRows.length}명)</option>`
        + cohorts.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${nOf(c)}명)</option>`).join('');
    if (crCohort !== CR_COHORT_ALL && !cohorts.includes(crCohort)) crCohort = CR_COHORT_ALL;
    crCohortSelect.value = crCohort;

    if (crSortSelect && !crSortSelect.options.length) {
        crSortSelect.innerHTML = CR_SORTS.map(o => `<option value="${o.key}">${o.label}</option>`).join('');
    }
    if (crSortSelect) crSortSelect.value = crSort;
    updateCrDirBtn();

    crFillTeams();
    renderResults();
}

// 조 목록은 고른 기수의 것만. 기수마다 조 이름이 달라서 섞으면 엉뚱한 조가 보인다.
function crFillTeams() {
    if (!crTeamSelect || !crRows) return;
    const inCohort = crRows.filter(r => crCohort === CR_COHORT_ALL || r.cohort_id === crCohort);
    const teams = [...new Set(inCohort.map(r => r.team || '미편성'))].sort(crText);
    crTeamSelect.innerHTML = `<option value="${TEAM_ALL}">전체 (${teams.length}개 조)</option>`
        + teams.map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    if (crTeamName !== TEAM_ALL && !teams.includes(crTeamName)) crTeamName = TEAM_ALL;
    crTeamSelect.value = crTeamName;
}

function crSorter() {
    return (a, b) => {
        let d;
        if (crSort === 'team')      d = crText(a.team, b.team);
        else if (crSort === 'name') d = crText(a.name, b.name);
        else                        d = crText(a.cohort_id, b.cohort_id);
        if (crDesc) d = -d;
        // 같은 값이면 기수(최근) → 조 → 이름으로 굳힌다
        return d || crText(b.cohort_id, a.cohort_id) || crText(a.team, b.team) || crText(a.name, b.name);
    };
}

function crMatchesQuery(r) {
    if (!crQuery) return true;
    const digits = crQuery.replace(/\D/g, '');
    if (digits && digits === crQuery.replace(/\s/g, '')) return String(r.phone || '').includes(digits);
    return hangulMatches(r.name, crQuery);
}

function crPersonHtml(r, others) {
    const tone = CR_TONE[r.outcome] || 'go';
    // 미수료는 △(부분) 인지 X 인지가 다음 기수에 무엇을 들을지를 가른다. 수료는 늘 O 라 안 적는다.
    const mark = r.outcome === '미수료' && r.mark
        ? `<span class="cr-mark" title="시트 '수료' 칸">${r.mark === '△' ? '△ 부분' : escapeHtml(r.mark)}</span>` : '';
    const elsewhere = others.length
        ? `<span class="cr-other" title="같은 이름 · 뒤 4자리가 다른 기수에도 있습니다">${
            others.map(o => `${escapeHtml(o.cohort_id)} ${escapeHtml(o.outcome)}`).join(' · ')}</span>` : '';
    return `
        <div class="ab-item cp-item cp-${tone}">
            <span class="cr-cohort">${escapeHtml(r.cohort_id)}</span>
            <span class="ab-team">${escapeHtml(r.team || '미편성')}</span>
            <span class="ab-name">${escapeHtml(r.name)}<span class="ab-phone">${escapeHtml(r.phone || '')}</span></span>
            ${r.role ? `<span class="ab-pastor">${escapeHtml(r.role)}</span>` : ''}
            <span class="ab-extra">
                ${elsewhere}
                <span class="cr-outcome cr-${tone}">${escapeHtml(r.outcome)}</span>
                ${mark}
                <span class="cr-src">${escapeHtml(CR_SOURCE_LABEL[r.source] || r.source || '')}</span>
            </span>
        </div>`;
}

function renderResults() {
    if (!crListEl || !crRows) return;

    const scoped = crRows.filter(r =>
        (crCohort === CR_COHORT_ALL || r.cohort_id === crCohort)
        && (crTeamName === TEAM_ALL || (r.team || '미편성') === crTeamName)
        && crMatchesQuery(r));

    const count = (k) => k === 'all' ? scoped.length : scoped.filter(r => r.outcome === k).length;
    if (crBadge) {
        crBadge.textContent = crCohort === CR_COHORT_ALL
            ? `${[...new Set(crRows.map(r => r.cohort_id))].length}개 기수 · ${scoped.length}명`
            : `${crCohort} · ${scoped.length}명`;
    }
    if (crBucketsEl) {
        crBucketsEl.innerHTML = CR_BUCKETS.map(b => `
            <button type="button" class="cp-bucket cp-${b.tone}${crBucket === b.key ? ' on' : ''}"
                    data-bucket="${escapeHtml(b.key)}" title="${escapeHtml(b.desc)}">
                <span class="cp-bucket-n">${count(b.key)}</span>
                <span class="cp-bucket-l">${b.label}</span>
            </button>`).join('');
    }

    const list = (crBucket === 'all' ? scoped : scoped.filter(r => r.outcome === crBucket)).sort(crSorter());
    crLastRows = list;

    // 같은 사람이 다른 기수에도 있으면 그 결과를 줄에 같이 적는다 — '전에 수료했나' 를 바로 본다
    const byPerson = new Map();
    for (const r of crRows) {
        const k = crPersonKey(r);
        if (!byPerson.has(k)) byPerson.set(k, []);
        byPerson.get(k).push(r);
    }
    const othersOf = (r) => (byPerson.get(crPersonKey(r)) || [])
        .filter(o => o.cohort_id !== r.cohort_id)
        .sort((x, y) => crText(x.cohort_id, y.cohort_id));

    const b = CR_BUCKETS.find(x => x.key === crBucket) || CR_BUCKETS[0];
    if (crListTitle) crListTitle.textContent = b.label;
    if (crListBadge) crListBadge.textContent = `${list.length}명`;
    if (crNote) {
        const notes = Object.entries(CR_COHORT_NOTES)
            .filter(([c]) => (crCohort === CR_COHORT_ALL || crCohort === c) && crRows.some(r => r.cohort_id === c))
            .map(([c, t]) => `※ ${c}: ${t}`);
        crNote.innerHTML = [
            escapeHtml(b.desc),
            '기수가 끝날 때 시트 탭에 적힌 결과를 옮겨 둔 것입니다 (출석으로 다시 계산하지 않습니다). '
            + '하차 사유 같은 메모는 공개로 읽힐 수 있어 여기에 띄우지 않습니다.',
            ...notes.map(escapeHtml),
        ].join('<br>');
    }

    crListEl.innerHTML = list.length
        ? list.map(r => crPersonHtml(r, othersOf(r))).join('')
        : '<div class="ab-empty">해당하는 사람이 없습니다.</div>';
}

function updateCrDirBtn() {
    if (!crDirBtn) return;
    crDirBtn.textContent = crDesc ? '↓ 내림차순' : '↑ 오름차순';
    crDirBtn.title = crDesc ? '큰 값·나중 글자부터' : '작은 값·앞 글자부터';
}

attachClearButton(crSearchInput);
crCohortSelect?.addEventListener('change', (e) => { crCohort = e.target.value; crFillTeams(); renderResults(); });
crTeamSelect?.addEventListener('change', (e) => { crTeamName = e.target.value; renderResults(); });
crSearchInput?.addEventListener('input', (e) => { crQuery = e.target.value.trim(); renderResults(); });
crSortSelect?.addEventListener('change', (e) => {
    crSort = e.target.value;
    crDesc = (crSort === 'cohort');   // 기수는 최근 것부터, 조 · 이름은 가나다순
    updateCrDirBtn();
    renderResults();
});
crDirBtn?.addEventListener('click', () => { crDesc = !crDesc; updateCrDirBtn(); renderResults(); });
crBucketsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('.cp-bucket');
    if (!btn) return;
    crBucket = btn.dataset.bucket;
    renderResults();
});

// 명단 복사 — 다른 탭과 같은 모양. 한 줄에 한 사람.
document.getElementById('resultsTab')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.ab-copy');
    if (!btn) return;
    if (!crLastRows.length) { btn.textContent = '복사할 명단 없음'; }
    else {
        const text = crLastRows.map(r => [
            r.cohort_id,
            r.team || '',
            `${r.name}(${r.phone || ''})`,
            r.outcome + (r.outcome === '미수료' && r.mark ? ` ${r.mark}` : ''),
        ].filter(Boolean).join(' ')).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            btn.textContent = `✅ ${crLastRows.length}명 복사됨`;
        } catch {
            window.prompt('복사할 명단입니다 (Ctrl+C)', text);
            btn.textContent = '📋 명단 복사';
            return;
        }
    }
    setTimeout(() => { btn.textContent = '📋 명단 복사'; }, 2000);
});

// ============================================================================
// 시트에서 지금 가져오기
//
// 명단·편성·위치·과제·김밥은 하루 한 번(정오)만 들어온다.
// 수업 직전에 장소를 옮기거나 인원을 넣으면 그때까지 앱에 안 나온다.
//
// 동기화는 GitHub Actions 워크플로라 실행하려면 토큰이 필요한데,
// 그 토큰을 여기 둘 수는 없다 — 이 파일은 공개 저장소에 있다.
// 그래서 GAS 에 부탁한다. 토큰은 GAS 스크립트 속성에 있다.
// ============================================================================
const syncBtn = document.getElementById('syncBtn');
const reloadBtn = document.getElementById('reloadBtn');
const syncInfo = document.getElementById('syncInfo');

function setSyncInfo(text, kind) {
    if (!syncInfo) return;
    syncInfo.textContent = text;
    syncInfo.className = 'sync-info' + (kind ? ' ' + kind : '');
}

// 동기화가 끝났는지 지켜본다.
//
// GAS 는 워크플로 실행을 '요청' 만 하고 바로 돌아온다. 끝난 때를 알 방법이 없어
// 사람이 23~46초를 기다렸다가 [화면 새로 고침] 을 한 번 더 눌러야 했다.
// 동기화가 마지막에 cohorts.synced_at 을 남기므로, 그 값이 앞서면 끝난 것이다.
const SYNC_POLL_MS  = 5000;     // 조회 한 줄이라 가볍다
// 보통 1분 안에 끝난다. 그런데 GAS 가 느린 날은 응답만 2~5분이다 (2026-12-13~) —
// 동기화가 GAS 를 5분까지 기다리므로, 3분에 손을 놓으면 끝나는 것을 못 본다.
const SYNC_WAIT_MS  = 360000;   // 6분
const SYNC_BLIND_MS = 60000;    // synced_at 이 아직 없을 때 그냥 기다리는 시간

let syncPollTimer = null;

// 마지막 ⟳ 응답이 알려 준 GAS 버전. 안내 문구 끝에 붙인다.
//
// 웹앱은 편집기에 저장된 코드가 아니라 **배포된** 코드를 돈다. 새 코드를
// 붙여넣고 재배포를 안 하면 옛 동작이 그대로인데, 화면에서는 그걸 알 방법이
// 없었다. 실제로 v32(⟳ 가 출석까지 가져오는 판)를 붙여넣고 재배포를 안 해서
// 시트 메뉴로는 되고 ⟳ 로는 안 되는 상황을 한참 헤맸다.
let gasNote = '';

function stopSyncPoll() {
    if (syncPollTimer) { clearTimeout(syncPollTimer); syncPollTimer = null; }
    if (syncBtn) syncBtn.disabled = false;
}
// 탭을 닫거나 다른 화면으로 가면 타이머를 남기지 않는다
window.addEventListener('pagehide', stopSyncPoll);

// '3분 전' · '2시간 전' · '어제' 처럼. 정확한 시각보다 얼마나 묵었는지가 중요하다.
function agoText(iso) {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return '';
    const min = Math.floor((Date.now() - t) / 60000);
    if (min < 1)  return '방금';
    if (min < 60) return `${min}분 전`;
    const hr = Math.floor(min / 60);
    if (hr < 24)  return `${hr}시간 전`;
    return `${Math.floor(hr / 24)}일 전`;
}

// '12/28 21:33 (3분 전) · 55초 걸림'. 걸린 시간은 ⟳ 를 누른 때부터 잰 것이고, 모르면(null) 뺀다.
function syncedText(at, seconds) {
    const d = new Date(at), two = (n) => String(n).padStart(2, '0');
    const took = !(seconds > 0) ? ''
        : seconds < 60 ? ` · ${seconds}초 걸림`
        : ` · ${Math.floor(seconds / 60)}분${seconds % 60 ? ` ${seconds % 60}초` : ''} 걸림`;
    return `${d.getMonth() + 1}/${d.getDate()} ${two(d.getHours())}:${two(d.getMinutes())} (${agoText(at)})${took}`;
}

// 하루가 넘으면 크론이 죽었을 수 있다. 여유를 두 시간 둔다 —
// 실행 시각이 조금씩 밀리는 것까지 경고로 칠 이유는 없다.
const SYNC_STALE_MS = 26 * 60 * 60 * 1000;

/**
 * 동기화 상태를 한 줄로 말한다.
 *
 * **어느 경우에도 말을 한다.** 값이 없거나 못 읽었을 때 조용히 물러나면
 * 기본 문구가 남는데, 그 문구는 '저절로도 들어옵니다' 라고 안심시킨다.
 * 죽어 있는 것과 멀쩡한 것이 화면에서 똑같아 보이면 볼 이유가 없는 자리가 된다.
 */
// 동기화가 cohorts.sync_warnings 에 남기는 경고 (sync-sheet-to-db.mjs).
// 로그 한 줄로는 아무도 못 본다 — 시트의 '3기' 표식이 사라졌는데 며칠을 몰랐다.
//
// 'no-cohort-hint'(시트 기수 표식 없음)는 표식을 없애면서 더 나오지 않는다. 남아 있던
// 값은 다음 동기화가 지우지만, 그 전에 화면에 뜨지 않게 null 로 걸러 낸다.
const SYNC_WARNING_TEXT = {
    'no-cohort-hint': null,
    'cohort-check:dates': '⚠️ 동기화를 멈췄습니다 — 시트 날짜가 이 기수 일정과 거의 겹치지 않습니다'
        + ' (다른 기수의 시트이거나 고치는 중). 기수를 바꾸는 중이면 출석부 시트에서 PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기 를 누르세요.',
    'cohort-check:labels': '⚠️ 동기화를 멈췄습니다 — 이미 있는 주차의 이름이 여러 개 바뀝니다.'
        + ' 시트가 맞다면 출석부 시트에서 PLC → 일정 맞추기 를 누르세요. 앱에도 넣을지 묻습니다.',
    'cohort-check:roster': '⚠️ 동기화를 멈췄습니다 — 명단의 30% 넘게 시트에서 빠집니다.'
        + ' 시트가 맞다면 출석부 시트에서 PLC → 기수 전환 → 4. 앱을 새 기수로 바꾸기 를 누르세요. 그대로 넣을지 묻습니다.',
    'noon-trigger': '⚠️ 정오 동기화 트리거를 만들지 못했습니다 — Apps Script 웹앱 프로젝트에서 plcAuthorize ▶ 로 확인해 주세요.',
    // 받기는 했지만 느렸다. 더 느려지면 동기화가 실패한다 — 그 전에 보이게 (평소 7~21초).
    'gas-slow': '⚠️ 시트(GAS) 응답이 느립니다 — 더 느려지면 동기화가 실패합니다.'
        + ' Actions 의 동기화 로그 \'GAS 단계별\' 줄에서 가장 긴 단계의 탭을 확인해 주세요.',
    'onsite': "⚠️ '온라인현장' 탭을 읽지 못했습니다 — 첫 줄 머리글(ID · 온라인조 · 현장조)을 확인해 주세요.",
    'kimbap:empty': "⚠️ '김밥' 탭의 신청이 크게 줄어 DB 의 김밥 기록을 그대로 두었습니다 — 탭을 비운 것이 아니면 수식을 확인해 주세요.",
    'kimbap:no-sheet': "⚠️ '김밥' 탭을 찾지 못해 김밥 신청이 갱신되지 않습니다.",
    'kimbap:no-header': "⚠️ '김밥' 탭 위 10줄 안에 'ID' 머리글이 없어 김밥 신청이 갱신되지 않습니다.",
};

const syncWarningText = (warnings) => warnings
    .map(w => (w in SYNC_WARNING_TEXT ? SYNC_WARNING_TEXT[w] : `⚠️ ${w}`))
    .filter(Boolean).join(' ');

async function showLastSynced() {
    const { at, seconds, error, warnings } = await readSyncedAt();

    // 꼬리말은 늘 같다 — 저절로 되는 것을 먼저 적는다.
    const tail = ' · ⟳ 를 누르면 출석까지 함께 가져옵니다.'
               + ' 저절로도 들어옵니다 — 출석은 10분마다, 그 밖은 하루 한 번(정오).';

    if (error) {
        setSyncInfo(`마지막 동기화 시각을 확인하지 못했습니다 (${error}).` + tail, 'fail');
        return;
    }
    if (!at) {
        setSyncInfo('동기화 기록이 없습니다 — 한 번도 돌지 않았거나'
            + ' supabase/add_synced_at.sql 을 아직 안 돌린 것입니다.' + tail, 'fail');
        return;
    }

    const stale = Date.now() - Date.parse(at) > SYNC_STALE_MS;
    const warn = syncWarningText(warnings);
    setSyncInfo(`마지막 동기화: ${syncedText(at, seconds)}`
        + (stale ? ' — 하루가 넘었습니다. 일 1회 동기화를 확인해 주세요.' : '')
        + (warn ? ' ' + warn : '')
        + tail, stale || warn ? 'fail' : '');
}

/**
 * cohorts.synced_at 을 읽는다.
 *
 * '기록이 없다' 와 '못 읽었다' 를 갈라서 돌려준다 — 화면이 둘을 다르게 말해야 한다.
 * 한때 둘 다 null 로 뭉뚱그렸고, 그래서 showLastSynced 가 조용히 물러나
 * '저절로도 들어옵니다' 라는 **안심시키는 붙박이 문구**가 그대로 남았다.
 * 2026-09-21~28 에 동기화가 8일 죽어 있었을 때, 이 자리가 그 사실을 말할 수 있는
 * 유일한 곳이었다.
 *
 * 걸린 시간(sync_seconds)과 경고(sync_warnings)도 같이 읽는다. 그 열은 supabase/add_sync_*.sql 이
 * 만든다 — 아직 안 돌렸으면 열이 없다는 오류가 나므로 synced_at 만 다시 읽는다.
 * SQL 과 앱 배포 중 어느 쪽이 먼저여도 화면이 깨지지 않게.
 *
 * @returns {Promise<{at: string|null, seconds: number|null, error: string|null, warnings: string[]}>}
 */
async function readSyncedAt() {
    const id = getCohortId();
    if (!id) return { at: null, seconds: null, error: '기수를 아직 모릅니다', warnings: [] };
    const q = (cols) => sbSelect(`cohorts?select=${cols}&id=eq.${encodeURIComponent(id)}&limit=1`);
    try {
        let rows;
        try {
            rows = await q('synced_at,sync_seconds,sync_warnings');
        } catch (e) {
            if (!/sync_(seconds|warnings)/.test(e?.message || '')) throw e;
            rows = await q('synced_at');
        }
        const r = rows?.[0], w = r?.sync_warnings;
        return { at: r?.synced_at ?? null, seconds: r?.sync_seconds ?? null, error: null, warnings: Array.isArray(w) ? w : [] };
    } catch (e) {
        // 폴링은 계속 돌아야 하므로 던지지 않는다. 다만 이유는 잃지 않는다.
        return { at: null, seconds: null, error: e?.message || '조회 실패', warnings: [] };
    }
}

// 새로 그리고 안내한다. refresh() 가 'refresh' 이벤트를 쏘면 화면이 알아서 따라온다.
async function syncDone(msg) {
    stopSyncPoll();
    try {
        await refresh();
        setSyncInfo(msg, 'ok');
        return true;
    } catch (err) {
        setSyncInfo('가져오기는 끝났는데 화면 갱신에 실패했습니다: '
            + (err?.message || '알 수 없는 오류') + ' — [화면 새로 고침] 을 눌러 주세요.', 'fail');
    }
}

function watchSync(before) {
    const started = Date.now();

    // synced_at 이 아직 없다 = supabase/add_synced_at.sql 을 아직 안 돌렸다.
    // 끝난 때를 알 수 없으므로 넉넉히 기다렸다 한 번 새로 그린다.
    if (before === null) {
        setSyncInfo('요청했습니다. 1분 뒤 화면을 새로 고칩니다…', 'ok');
        syncPollTimer = setTimeout(
            () => syncDone('새로 그렸습니다. (동기화가 그 사이 끝났는지는 확인하지 못했습니다)' + gasNote),
            SYNC_BLIND_MS);
        return;
    }

    const tick = async () => {
        if (Date.now() - started > SYNC_WAIT_MS) {
            stopSyncPoll();
            setSyncInfo('아직 끝나지 않았습니다. 잠시 뒤 [화면 새로 고침] 을 눌러 주세요.' + gasNote, 'fail');
            return;
        }
        const { at: now, seconds } = await readSyncedAt();
        if (now && now !== before) {
            // 경고는 synced_at 바로 뒤에 쓰인다. 화면을 새로 그리는 동안 들어오므로 그 뒤에 읽는다.
            const drawn = await syncDone(`✅ 동기화 완료: ${syncedText(now, seconds)}${gasNote} — 화면을 새로 그렸습니다.`);
            const warn = drawn && syncWarningText((await readSyncedAt()).warnings);
            if (warn) setSyncInfo(`동기화 완료: ${syncedText(now, seconds)}${gasNote} ${warn}`, 'fail');
            return;
        }
        const sec = Math.round((Date.now() - started) / 1000);
        setSyncInfo(`가져오는 중입니다… (${sec}초) 끝나면 저절로 새로 그립니다.` + gasNote, 'ok');
        syncPollTimer = setTimeout(tick, SYNC_POLL_MS);
    };
    syncPollTimer = setTimeout(tick, SYNC_POLL_MS);
}

syncBtn?.addEventListener('click', async () => {
    if (syncBtn.disabled) return;
    const prev = syncBtn.textContent;
    syncBtn.disabled = true;
    syncBtn.textContent = '요청 중…';
    setSyncInfo('요청하는 중입니다…');

    // 누르기 전 값을 먼저 잡아 둔다. 이 값이 바뀌면 끝난 것이다.
    const { at: before } = await readSyncedAt();

    try {
        const res = await sbPostGas({ action: 'sync' });
        gasNote = res?.version ? ` · GAS v${res.version}` : '';
        setSyncInfo((String(res?.message || '').trim() || '요청했습니다.') + gasNote, 'ok');
        watchSync(before);          // 요청이 성공했을 때만 지켜본다
    } catch (err) {
        setSyncInfo('요청 실패: ' + (err?.message || '알 수 없는 오류'), 'fail');
        // 연타 방지 — GAS 쪽에서도 1분에 한 번으로 묶여 있다
        setTimeout(() => { syncBtn.disabled = false; }, 60000);
    } finally {
        syncBtn.textContent = prev;
    }
});

reloadBtn?.addEventListener('click', async () => {
    if (reloadBtn.disabled) return;
    reloadBtn.disabled = true;
    const prev = reloadBtn.textContent;
    reloadBtn.textContent = '불러오는 중…';
    try {
        await refresh();                       // 화면 갱신은 refresh 이벤트가 알아서 한다
        // 기수 결과는 데이터 계층 밖에서 따로 읽으므로 refresh 이벤트가 닿지 않는다
        if (crRows) { await loadCohortResults(true); renderResults(); }
        setSyncInfo('최신 데이터로 새로 그렸습니다.', 'ok');
    } catch (err) {
        setSyncInfo('불러오기 실패: ' + (err?.message || '알 수 없는 오류'), 'fail');
    } finally {
        reloadBtn.textContent = prev;
        reloadBtn.disabled = false;
    }
});

// 관리자 페이지도 새 버전을 스스로 받는다.
// 이게 없어서 들어갈 때마다 옛 화면이 떴다 (강력 새로고침만 통했다).
registerServiceWorker();
