// 온라인 → 현장 참석 화면 두 곳.
//   관리자  출석 관리 → [온라인 → 현장]   사전 배정 · 현장 참석 · 현장조 기억   (createOnsiteAdmin)
//   튜터    조원 명단 아래 '온라인에서 오신 분'                               (createOnsiteGuests)
//
// 규칙 하나만 기억한다: **체크하지 않은 것을 결석으로 만들지 않는다.** 두 화면 다 바뀐 것만 보내고,
// GAS 에도 '안 왔다' 를 출석부에 적는 길이 없다 (무르면 앞 값으로 되돌릴 뿐이다).
import {
    getOnlineMembers, getHostTeams, getOnsite, getOnsiteGuests, saveOnsite, getSessionKey, isOnlineLocation, getTeamMembers,
} from './members-data.js?v=151';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const todayIso = () => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

// ============================================================================
// 관리자
// ============================================================================
export function createOnsiteAdmin(root, getDate) {
    let draft = new Map();      // uuid → { host, planned, attended } 바꾼 사람만
    let saving = false, stale = false, said = '', saidKind = '';

    const now = (m) => {
        const date = getDate(), { host, visits } = getOnsite(m), v = visits.find(x => x.date === date);
        return { host: v?.team || host, planned: !!v?.planned, attended: !!v?.attended };
    };
    const view = (m) => draft.get(m._uuid) || now(m);
    const same = (a, b) => a.host === b.host && a.planned === b.planned && a.attended === b.attended;
    const changes = () => getOnlineMembers().filter(m => draft.has(m._uuid));

    function history(m) {
        const came = getOnsite(m).visits.filter(v => v.attended);
        if (!came.length) return getOnsite(m).host ? '아직 현장에 오신 기록이 없습니다' : '';
        return `현장에 ${came.length}번 — ` + came.map(v => `${getSessionKey(v.date)} ${esc(v.team)}`).join(' · ');
    }

    function row(m, hosts, date) {
        const v = view(m), past = date < todayIso(), future = date > todayIso();
        const toggle = (key, label, off, why) => `<button type="button" class="on-tg${v[key] ? ' on' : ''} on-${key}" data-tg="${key}"
            aria-pressed="${v[key]}"${off ? ` disabled title="${why}"` : ''}>${v[key] ? '✓' : '+'} ${label}</button>`;
        const known = hosts.some(h => h.team === v.host);
        return `<div class="on-row${draft.has(m._uuid) ? ' changed' : ''}" data-uuid="${m._uuid}">
            <div class="on-who"><b>${esc(m.name)}</b><span>${esc(m.phone)} · ${esc(m.team)}</span></div>
            <select class="on-host" aria-label="${esc(m.name)} 현장조"><option value="">현장조 고르기</option>
                ${v.host && !known ? `<option value="${esc(v.host)}" selected>${esc(v.host)}</option>` : ''}
                ${hosts.map(h => `<option value="${esc(h.team)}"${h.team === v.host ? ' selected' : ''}>${esc(h.team)}${h.location ? ' · ' + esc(h.location) : ''}</option>`).join('')}</select>
            <div class="on-tgs">
                ${toggle('planned', '사전 배정', !v.host || (past && !v.planned), v.host ? '지난 수업입니다' : '현장조를 먼저 고르세요')}
                ${toggle('attended', '현장 참석', !v.host || (future && !v.attended), v.host ? '아직 하지 않은 수업입니다' : '현장조를 먼저 고르세요')}
            </div>
            <div class="on-hist">${history(m)}</div></div>`;
    }

    function render() {
        const date = getDate(), all = getOnlineMembers(), hosts = getHostTeams();
        if (!all.length) { root.innerHTML = '<div class="att-empty">위치가 온라인인 분이 없습니다.</div>'; return; }
        const views = all.map(view), byTeam = {};
        views.filter(v => v.attended).forEach(v => { byTeam[v.host] = (byTeam[v.host] || 0) + 1; });
        const known = all.filter(m => now(m).host), rest = all.filter(m => !now(m).host);
        const n = changes().length, came = views.filter(v => v.attended).length;
        root.innerHTML = `
            <p class="on-help"><b>사전 배정</b> 미리 연락하신 분. 출석부 출력에는 이분들만 나옵니다.<br>
                <b>현장 참석</b> 오신 분. 그 주 출석이 O 가 됩니다. 연락 없이 오셔도 튜터가 화면에서 체크할 수 있습니다.</p>
            <div class="on-sum"><span>사전 배정 <b>${views.filter(v => v.planned).length}명</b></span>
                <span>현장 참석 <b>${came}명</b>${came ? ' · ' + Object.entries(byTeam).map(([t, c]) => `${esc(t)} ${c}`).join(' · ') : ''}</span></div>
            <div class="on-card">
                ${known.length ? `<h4>현장조가 정해진 분 ${known.length}</h4>${known.map(m => row(m, hosts, date)).join('')}` : ''}
                ${rest.length ? `<h4>아직 정하지 않은 분 ${rest.length}</h4>${rest.map(m => row(m, hosts, date)).join('')}` : ''}
            </div>
            <div class="att-savebar"><span class="att-save-info${saidKind ? ' ' + saidKind : ''}" aria-live="polite">${esc(
                saving ? '저장 중…' : said || (n ? `${n}명 변경됨${stale ? ' · ⚠️ 새 데이터가 도착했습니다. 저장 후 새로고침하세요' : ''}` : '변경 사항 없음'))}</span>
                <button type="button" class="att-save-btn on-save"${n && !saving ? '' : ' disabled'}>${saving ? '저장 중…' : n ? `${n}명 저장` : '저장'}</button></div>`;
    }

    function put(uuid, patch) {
        const m = getOnlineMembers().find(x => x._uuid === uuid);
        if (!m || saving) return;
        const next = { ...view(m), ...patch };
        if (!next.host) { next.planned = false; next.attended = false; }
        if (same(next, now(m))) draft.delete(uuid); else draft.set(uuid, next);
        said = saidKind = '';
        const focus = document.activeElement?.dataset?.tg || (document.activeElement?.classList.contains('on-host') ? 'host' : '');
        render();
        // 다시 그리면 키보드 초점이 날아간다. 누르던 자리로 돌려준다
        root.querySelector(`[data-uuid="${uuid}"] ${focus === 'host' ? '.on-host' : `[data-tg="${focus}"]`}`)?.focus({ preventScroll: true });
    }

    async function save() {
        const list = changes();
        if (!list.length || saving) return;
        saving = true; said = saidKind = ''; render();
        const date = getDate();
        const res = await saveOnsite(list.map(m => {
            const v = draft.get(m._uuid), was = now(m);
            return { memberUuid: m._uuid, planned: v.planned, attended: v.attended, ...(v.host !== was.host ? { host: v.host } : {}) };
        }), date, 'admin');
        saving = false;
        if (res.success) { draft = new Map(); stale = false; said = [`${res.updated}명 저장했습니다`, res.note].filter(Boolean).join(' · '); saidKind = 'ok'; }
        else { said = `저장 실패: ${res.error?.message || '알 수 없는 오류'}`; saidKind = 'fail'; }
        render();
    }

    root.addEventListener('change', e => { if (e.target.matches('.on-host')) put(e.target.closest('.on-row').dataset.uuid, { host: e.target.value }); });
    root.addEventListener('click', e => {
        const tg = e.target.closest('.on-tg');
        if (tg) { const uuid = tg.closest('.on-row').dataset.uuid; return put(uuid, { [tg.dataset.tg]: tg.getAttribute('aria-pressed') !== 'true' }); }
        if (e.target.closest('.on-save')) save();
    });

    return {
        dirty: () => draft.size > 0 || saving,
        reset: () => { if (!saving) { draft = new Map(); stale = false; said = saidKind = ''; } render(); },
        // 배경 갱신 — 고치던 중이면 덮지 않고 알리기만 한다
        refresh: () => { if (draft.size || saving) stale = true; render(); },
    };
}

// ============================================================================
// 튜터 — 조원 명단 아래
//
// 그 조로 정해진 분은 늘 보이고, 연락 없이 처음 오신 분은 이름을 적어 찾는다.
// **온라인 성도 명단을 펼쳐 놓지 않는다.** 이름 + 뒤 4자리는 본인 조회에 쓰는 값이라, 다른 조 튜터에게
// 목록으로 보이면 남의 출결까지 열린다. 뒤 4자리는 같은 이름이 둘 이상일 때만 붙인다.
// ============================================================================
export function createOnsiteGuests(root, onChange) {
    let team = '', date = '', added = [], held = null, query = '';

    const squash = (v) => String(v || '').normalize('NFC').replace(/\s+/g, '');
    const label = (m) => m.name + (getOnlineMembers().filter(x => squash(x.name) === squash(m.name)).length > 1 ? `(${m.phone})` : '');
    const boxes = () => [...root.querySelectorAll('input[data-guest]')];
    const edits = () => boxes().filter(b => b.checked !== (b.dataset.was === '1'));

    function draw(keep = new Map()) {
        const online = getOnlineMembers();
        if (!team || !date || !online.length || isOnlineLocation(getTeamMembers(team)[0]?.location)) { root.innerHTML = ''; root.hidden = true; return; }
        root.hidden = false;
        const guests = getOnsiteGuests(team, date);
        const listed = new Set(guests.map(g => g.member._uuid));
        added = added.filter(u => !listed.has(u));
        const all = [...guests, ...added.map(u => ({ member: online.find(m => m._uuid === u), planned: false, attended: false }))].filter(g => g.member);
        root.innerHTML = `
            <div class="guest-head"><b>온라인에서 오신 분</b>
                <span>오신 분만 체크하세요. 체크하지 않아도 <strong>결석으로 처리되지 않습니다.</strong></span></div>
            ${all.map(({ member: m, planned, attended }) => `
                <label class="guest-item"><input type="checkbox" class="guest-check" data-guest="${m._uuid}" data-was="${attended ? 1 : 0}"
                    ${(keep.has(m._uuid) ? keep.get(m._uuid) : attended || added.includes(m._uuid)) ? 'checked' : ''}>
                    <span class="guest-name">${esc(label(m))}</span>
                    <span class="guest-tag${planned ? ' planned' : ''}">${planned ? '사전 연락' : '온라인 ' + esc(m.team)}</span></label>`).join('')}
            <div class="guest-add"><input type="text" class="guest-find" value="${esc(query)}" placeholder="다른 분이 오셨으면 이름 입력"
                aria-label="온라인에서 오신 분 이름으로 찾기" autocomplete="off" enterkeyhint="search">
                <div class="guest-found" aria-live="polite"></div></div>`;
        found();
    }

    // 결과 칸만 바꾼다. 입력 칸까지 다시 그리면 한글 조합이 끊긴다.
    function found() {
        const out = root.querySelector('.guest-found'), key = squash(query);
        if (!key) { out.innerHTML = ''; return; }
        const say = (t) => { out.innerHTML = `<p class="guest-say">${t}</p>`; };
        if (key.length < 2) return say('이름을 두 글자 이상 적어 주세요.');
        const hits = getOnlineMembers().filter(m => squash(m.name).includes(key));
        if (!hits.length) return say('온라인 조에 없는 이름입니다. 관리자에게 알려 주세요.');
        const listed = new Set(boxes().map(b => b.dataset.guest));
        out.innerHTML = hits.map(m => {
            // 그날 다른 조로 이미 적힌 분은 고를 수 없다 — 그 조 튜터의 체크를 말없이 옮기게 된다
            const why = listed.has(m._uuid) ? '위 목록에 있습니다. 거기서 체크해 주세요.'
                : getOnsite(m).visits.some(v => v.date === date) ? '이미 다른 조에 적혀 있습니다. 관리자에게 알려 주세요.' : '';
            const who = `<b>${esc(label(m))}</b> · ${esc(m.team)}`;
            return why ? `<p class="guest-say">${who}<br>${why}</p>`
                : `<button type="button" class="guest-pick" data-pick="${m._uuid}"><span>${who}</span><span>+ 추가</span></button>`;
        }).join('');
    }

    function pick(uuid) {
        const keep = new Map(boxes().map(b => [b.dataset.guest, b.checked]));
        added.push(uuid);
        query = '';
        draw(keep);
        onChange();
    }

    root.addEventListener('input', e => { if (e.target.matches('.guest-find')) { query = e.target.value; found(); } });
    root.addEventListener('change', e => { if (e.target.matches('.guest-check')) onChange(); });
    root.addEventListener('click', e => { const b = e.target.closest('.guest-pick'); if (b) pick(b.dataset.pick); });
    root.addEventListener('keydown', e => {
        if (e.key !== 'Enter' || e.isComposing || !e.target.matches('.guest-find')) return;
        e.preventDefault();
        const only = root.querySelectorAll('.guest-pick');
        if (only.length === 1) pick(only[0].dataset.pick);
    });

    return {
        show(t, d) {
            const keep = held && t === team && d === date ? held : null;
            if (!keep) added = [];
            if (t !== team || d !== date) query = '';
            held = null; team = t; date = d;
            draw(keep || new Map());
        },
        // 다음 show 한 번은 저장 못 한 체크를 그대로 둔다 (명단만 다시 그릴 때)
        hold() { held = new Map(edits().map(b => [b.dataset.guest, b.checked])); },
        changes: () => edits().length,
        checked: () => boxes().filter(b => b.checked).length,
        lock(on) { root.querySelectorAll('input, button').forEach(x => { x.disabled = on; }); },
        async save() {
            const list = edits();
            if (!list.length) return { success: true, updated: 0 };
            const res = await saveOnsite(list.map(b => ({
                memberUuid: b.dataset.guest, attended: b.checked, ...(b.checked ? { host: team } : {}),
            })), date, 'tutor');
            if (res.success) { added = []; query = ''; draw(); }
            return res;
        },
    };
}
