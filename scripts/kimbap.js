// 김밥 월 신청 화면 두 곳.
//   튜터    조원 명단 오른쪽의 'N월 김밥' 칸 · 위의 안내 띠와 카드        (createKimbapTutor)
//   관리자  김밥 탭 — 신청 기간 · 안내 메모 · 현황 · 대신 입력 · 한 사람만   (createKimbapAdmin)
//
// 열렸는지 · 어느 주를 받는지는 DB(v_kimbap_window)가 정해 준 대로 그린다. 여기서 달력을 계산하지 않는다.
// 출석과 김밥은 칸도 저장 단추도 따로다 — 오늘 출석을 체크하다가 다음 달 김밥이 같이 바뀌면 안 된다.
import {
    getKimbapMonths, getKimbapNotices, getKimbapSubmission, hasKimbap, saveKimbap, refreshKimbap,
    getMembers, getTeamMembers, getHostTeams, getSessions, getOnsite, isOnlineLocation, isTutorRole, subscribe,
} from './members-data.js?v=156';
import { adminDb, getAdminToken } from './admin-auth.js?v=156';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const mdDay = (iso) => `${md(iso)}(${'일월화수목금토'[new Date(iso + 'T00:00:00').getDay()]})`;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const list = (dates) => dates.map(md).join(', ');
const squash = (v) => String(v || '').normalize('NFC').replace(/\s+/g, '');
const lunchTeams = () => getHostTeams().map(t => t.team);     // 현장 조만. 온라인 조 · 미배정은 받지 않는다

/** 받을 주를 말로 — '한 달 전체' · '첫 2주만' · '3번만' */
function spanName(w) {
    if (!w.partial) return '한 달 전체';
    const first = w.days.slice(0, w.weeks.length).every((d, i) => d.date === w.weeks[i]);
    return first ? `첫 ${w.weeks.length}주만` : `${w.weeks.length}번만`;
}

/** 켜 둔 날을 짧게 — '신청함' · '1/17만' · '1/17부터' · '3번' */
function pickName(on, weeks) {
    if (on.length === weeks.length) return '신청함';
    if (on.length === 1) return `${md(on[0])}만`;
    return weeks.slice(-on.length).every((d, i) => d === on[i]) ? `${md(on[0])}부터` : `${on.length}번`;
}

const dayButtons = (days, isOn, off = () => false) => `<div class="kb-days">${days.map(d => {
    const on = isOn(d.date);
    return `<button type="button" data-day="${d.date}" class="${on ? 'on' : ''}" aria-pressed="${on}"${off(d.date) ? ' disabled' : ''}>${md(d.date)}<small>${on ? '✓ ' : ''}${esc(d.label)}</small></button>`;
}).join('')}</div>`;

async function copyText(text, btn) {
    const was = btn.dataset.was || (btn.dataset.was = btn.textContent);
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
        // 메신저 안에서 연 화면은 clipboard 를 막아 둔 곳이 있다
        const t = document.createElement('textarea');
        t.value = text; t.style.cssText = 'position:fixed;opacity:0';
        document.body.append(t); t.select();
        try { ok = document.execCommand('copy'); } catch { /* 아래에서 알린다 */ }
        t.remove();
    }
    btn.textContent = ok ? '복사했습니다' : '복사하지 못했습니다';
    setTimeout(() => { btn.textContent = was; }, 1800);
}

// ============================================================================
// 조원마다 신청 단추 하나 — 튜터 명단과 관리자 '대신 입력' 이 같이 쓴다
//
// 첫 번째 누르면 받는 주 전부 신청. 신청한 것을 다시 누르면 날을 고르는 칸이 열린다.
// root 안의 [data-kb="uuid"] 에 단추를, [data-kb-pick="uuid"] 에 날 고르는 칸을 그린다.
// ============================================================================
function createPills(root, onChange) {
    let w = null, members = [], draft = new Map(), open = null, locked = false;

    const now = (m) => w.weeks.filter(d => hasKimbap(m, d));
    const on = (m) => draft.get(m._uuid) || now(m);
    const changed = () => members.filter(m => draft.has(m._uuid));

    function set(m, dates) {
        const next = w.weeks.filter(d => dates.includes(d));
        if (String(next) === String(now(m))) draft.delete(m._uuid); else draft.set(m._uuid, next);
    }

    function draw() {
        for (const m of members) {
            const cell = root.querySelector(`[data-kb="${m._uuid}"]`), pick = root.querySelector(`[data-kb-pick="${m._uuid}"]`);
            if (!cell || !pick) continue;
            const days = on(m), isOpen = open === m._uuid, more = w.weeks.length > 1;
            const text = days.length ? `✓ ${pickName(days, w.weeks)}` : '+ 신청';
            cell.innerHTML = `<button type="button" class="kb-pill ${days.length ? 'on' : 'off'}${draft.has(m._uuid) ? ' changed' : ''}"${locked ? ' disabled' : ''}
                ${days.length && more ? `aria-expanded="${isOpen}"` : ''} aria-label="${esc(m.name)} 김밥 ${days.length ? pickName(days, w.weeks) : '신청 안 함'}">${text}${days.length && more ? '<i></i>' : ''}</button>`;
            pick.hidden = !isOpen;
            pick.innerHTML = isOpen ? `<div class="kb-pick-t">${esc(m.name)} · 드실 날만 켜 두세요</div>
                ${dayButtons(w.days.filter(d => w.weeks.includes(d.date)), d => days.includes(d), () => locked)}
                <div class="kb-pick-end"><button type="button" class="kb-line" data-act="none"${locked ? ' disabled' : ''}>신청 취소</button>
                <button type="button" class="kb-line" data-act="all"${locked ? ' disabled' : ''}>${w.partial ? '받는 날 전부' : '한 달 전체'}</button></div>` : '';
        }
    }

    root.addEventListener('click', e => {
        const host = e.target.closest('[data-kb], [data-kb-pick]'), btn = e.target.closest('button');
        if (!w || !host || !btn || locked) return;
        const uuid = host.dataset.kb || host.dataset.kbPick, m = members.find(x => x._uuid === uuid);
        if (!m) return;
        const days = on(m);
        let focus = `[data-kb="${uuid}"] button`;
        if (host.dataset.kb) {
            if (open === uuid) open = null;
            else if (!days.length) set(m, w.weeks);
            else if (w.weeks.length === 1) set(m, []);
            else open = uuid;
        } else if (btn.dataset.day) {
            const d = btn.dataset.day;
            set(m, days.includes(d) ? days.filter(x => x !== d) : [...days, d]);
            focus = `[data-kb-pick="${uuid}"] [data-day="${d}"]`;
        } else { set(m, btn.dataset.act === 'all' ? w.weeks : []); open = null; }
        draw();
        root.querySelector(focus)?.focus({ preventScroll: true });     // 다시 그리면 키보드 초점이 날아간다
        onChange();
    });

    return {
        /** 받을 주나 사람이 바뀌었으면 고치던 것을 버린다. 같으면 그대로 이어 간다 */
        show(month, people) {
            if (!month || w?.key !== month.key || String(w.weeks) !== String(month.weeks)) { draft = new Map(); open = null; }
            w = month; members = people;
            const ids = new Set(members.map(m => m._uuid));
            for (const [id, dates] of draft) {
                const m = members.find(x => x._uuid === id);
                if (!ids.has(id) || String(dates) === String(now(m))) draft.delete(id);
            }
            if (w) draw();
        },
        setAll(want) { for (const m of members) set(m, want(m) ? w.weeks : []); open = null; draw(); onChange(); },
        count: () => members.filter(m => on(m).length).length,
        changed: () => changed().length,
        lock(v) { locked = v; if (w) draw(); },
        /** 조 전체를 보낸다. 안 바꾼 사람은 이름만 — 시트의 지금 값을 받아 온다 */
        async save(extra) {
            const res = await saveKimbap({
                month: w.key, ...extra,
                people: members.map(m => {
                    const next = draft.get(m._uuid), was = now(m);
                    return { memberUuid: m._uuid, ...(next ? { weeks: Object.fromEntries(w.weeks.filter(d => next.includes(d) !== was.includes(d)).map(d => [d, next.includes(d)])) } : {}) };
                }),
            });
            if (res.success) {
                const bad = new Set(res.failed.filter(f => !f.gone).map(f => f.uuid));     // 빠진 분은 다시 눌러도 같다
                for (const id of [...draft.keys()]) if (!bad.has(id)) draft.delete(id);
                open = null;
            }
            return res;
        },
    };
}

const failedText = (failed) => `다른 분들은 저장했고, 저장하지 못한 분이 있습니다.\n${failed.map(f => `${f.name}: ${f.message}`).join('\n')}`;

// ============================================================================
// 튜터
// ============================================================================
export function createKimbapTutor({ banner, card, box, head, foot }) {
    let team = '', w = null, saving = false, saidNone = false, said = '';
    const pills = createPills(box, draw);

    const find = () => {
        const m = getKimbapMonths()?.find(x => x.is_open);
        return m && team && lunchTeams().includes(team) ? m : null;
    };
    const submitted = () => getKimbapSubmission(team, w);
    // 바로 앞 수업에 드신 분들 — '지난달과 같게' 의 기준
    const lastDate = () => getSessions().filter(s => s.session_date < w.weeks[0] && !String(s.label_norm || '').startsWith('휴강')).pop()?.session_date;

    function draw() {
        banner.hidden = card.hidden = !w;
        box.classList.toggle('kb-on', !!w);
        if (!w) { banner.innerHTML = card.innerHTML = foot.innerHTML = ''; head.textContent = ''; return; }
        const done = submitted(), n = pills.count(), changed = pills.changed(), until = `${mdDay(w.closes_on)} 밤까지`;
        const last = lastDate(), notices = getKimbapNotices();
        banner.innerHTML = `<div><b>🍙 ${w.no}월 김밥 신청 받는 중</b><span>${until} · ${done ? `${done.applied_count}명 냈습니다` : '아직 안 냄'}</span></div>
            <button type="button" data-go>${done ? '고치기' : '입력하기'} ↓</button>`;
        card.innerHTML = `<h4>🍙 ${w.no}월 김밥 신청</h4><div class="kb-d">${spanName(w)} · ${list(w.weeks)}</div>
            <div class="kb-e">${until} 고칠 수 있습니다</div>
            <div class="kb-two"><button type="button" class="kb-line" data-same${last && !saving ? '' : ' disabled'}>${last?.slice(0, 7) === w.key ? '앞 주와' : '지난달과'} 같게</button>
                <button type="button" class="kb-line" data-none${saving ? ' disabled' : ''}>신청 없음</button></div>
            <p class="kb-said" aria-live="polite"${said ? '' : ' hidden'}>${esc(said)}</p>
            ${notices.map((x, i) => `<div class="kb-memo"><p>${esc(x.body)}</p><button type="button" class="kb-line" data-copy="${i}">복사</button></div>`).join('')}`;
        head.textContent = `${w.no}월 김밥${w.partial ? ` · ${w.weeks.length}주` : ''}`;
        const need = changed > 0 || !done;
        foot.innerHTML = `<span aria-live="polite">${n}명 · ${saving ? '저장 중' : need ? '저장 전' : '저장됨'}</span>
            <button type="button" data-save${need && !saving ? '' : ' disabled'}>${saving ? '저장 중…' : '김밥 저장'}</button>`;
    }

    async function save() {
        if (saving) return;
        if (!pills.count() && !saidNone && !confirm(`${team} 에 김밥을 신청한 분이 없습니다. 이대로 낼까요?`)) return;
        saving = true; said = ''; pills.lock(true); draw();
        const res = await pills.save({ team });
        saving = false; pills.lock(false);
        if (!res.success) alert('김밥 저장 실패: ' + (res.error?.message || '알 수 없는 오류'));
        else if (res.failed.length) alert(failedText(res.failed));
        else if (res.dbLate) said = '시트에는 저장했습니다. 확인이 늦어지고 있으니 잠시 뒤 한 번 더 저장해 주세요.';
        else { saidNone = false; said = `${pills.count()}명 냈습니다. ${mdDay(w.closes_on)} 밤까지 고칠 수 있습니다.`; }
        refresh();
    }

    card.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b || !w || saving) return;
        if (b.dataset.copy) return copyText(getKimbapNotices()[b.dataset.copy].body, b);
        const replace = () => !pills.count() || confirm('지금 골라 둔 것을 지우고 바꿀까요?');
        if ('same' in b.dataset) {
            const last = lastDate(), had = getTeamMembers(team).filter(m => hasKimbap(m, last)).length;
            if (!had) said = `${md(last)} 수업에 김밥을 드신 분이 없습니다.`;
            else if (replace()) { saidNone = false; said = `${md(last)} 수업에 드신 ${had}명을 넣었습니다. 아래에서 확인하고 저장해 주세요.`; pills.setAll(m => hasKimbap(m, last)); }
            draw();
        } else if ('none' in b.dataset && replace()) {
            saidNone = true; said = "모두 비웠습니다. 아래 '김밥 저장' 을 누르면 '신청 없음' 으로 냅니다."; pills.setAll(() => false);
        }
    });
    banner.addEventListener('click', e => { if (e.target.closest('[data-go]')) card.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    foot.addEventListener('click', e => { if (e.target.closest('[data-save]')) save(); });

    function refresh() {
        if (saving) return;
        w = find();
        pills.show(w, w ? getTeamMembers(team) : []);
        draw();
    }
    subscribe(e => { if (e.type === 'refresh' && team) refresh(); });

    return {
        /** 명단을 다시 그린 뒤 부른다. 튜터가 아니면 빈 이름으로 */
        show(name) { if (name !== team) { said = ''; saidNone = false; pills.show(null, []); } team = name || ''; refresh(); },
        /** 고르고 저장하지 않은 것이 있나 */
        pending: () => !!w && pills.changed() > 0,
    };
}

// ============================================================================
// 관리자
// ============================================================================
export function createKimbapAdmin(root) {
    let key = '', months = null, loadError = '', busy = '';
    let setting = false, plan = null;                 // plan = { weeks, closes } 고치는 중인 기간. null 이면 저장된 그대로
    let notices = null, noticeError = '', editing = null;   // editing = { id | 'new', text }
    let team = '', person = null;                     // person = { uuid, days }
    let query = '', note = {}, asked = 0;
    root.innerHTML = '<div data-part="top"></div><div data-part="now"></div><div data-part="one"></div>';
    const part = (n) => root.querySelector(`[data-part="${n}"]`);
    const pills = createPills(part('now'), () => drawTeamFoot());

    const month = () => months?.find(m => m.key === key) || null;
    const say = (where, text, bad) => { note[where] = text ? { text, bad } : null; };
    const said = (where) => note[where] ? `<p class="kb-note${note[where].bad ? ' bad' : ''}" role="status">${esc(note[where].text)}</p>` : '';

    // ── 신청 기간 · 안내 메모 ────────────────────────────────────────────
    function status(w) {
        const first = w.weeks[0], until = `${mdDay(w.closes_on)} 밤`;
        if (w.is_open) return ['받는 중', 'on', w.state === 'open' ? `${until}까지 받습니다` : `${until}에 저절로 닫힙니다`];
        if (first <= w.today) {
            const left = w.days.filter(d => d.date > w.today);
            return ['끝남', '', left.length ? `남은 주(${list(left.map(d => d.date))})를 더 받으려면 '기간 · 메모 바꾸기' 에서 그 주만 고르세요`
                : "지난 달입니다. 고칠 것은 아래 '한 사람만 넣기 · 빼기' 에서 고칩니다"];
        }
        if (w.state === 'closed') return ['받지 않음', '', "닫아 두었습니다. 받으려면 '자동' 이나 '지금 열기' 를 누르세요"];
        if (!w.is_target) return ['차례 전', '', '앞 달 신청이 끝난 뒤에 열립니다'];
        if (!w.opens_on) return ['열기 전', '', "기수 첫 달은 저절로 열리지 않습니다. 앱으로 받으려면 '지금 열기' 를 누르세요"];
        if (w.today < w.opens_on) return ['열기 전', '', `${mdDay(w.opens_on)}에 저절로 열리고 ${until}에 닫힙니다`];
        return ['마감', '', `${until}에 마감했습니다. 더 받으려면 '지금 열기' 를 누르세요`];
    }

    const defaultClose = (w, weeks) => { const d = addDays(weeks[0], -3); return d < w.today ? addDays(weeks[0], -1) : d; };
    const currentPlan = (w) => plan || { weeks: w.weeks, closes: w.closes_on < w.today ? defaultClose(w, w.weeks) : w.closes_on };

    function drawTop() {
        const el = part('top'), w = month();
        if (!months) {
            el.innerHTML = `<div class="kb-card"><h3>김밥 신청</h3><p class="kb-sub">${loadError ? `불러오지 못했습니다. ${esc(loadError)}` : '불러오는 중…'}</p>
                ${loadError ? '<button type="button" data-retry>다시 시도</button>' : ''}</div>`;
            return;
        }
        if (!w) { el.innerHTML = '<div class="kb-card"><h3>김밥 신청</h3><p class="kb-sub">아직 수업 일정이 없습니다. 새 기수 일정이 시트에 들어오면 여기서 열 수 있습니다.</p></div>'; return; }
        const [badge, tone, help] = status(w), past = w.weeks[0] <= w.today, any = months.some(m => m.is_target);
        const seg = (v, label, off) => `<button type="button" data-state="${v}" class="${w.state === v && !past ? 'on' : ''}" aria-pressed="${w.state === v && !past}"${busy || past || off ? ' disabled' : ''}>${label}</button>`;
        el.innerHTML = `<div class="kb-card"><div class="kb-top">
            <select data-month aria-label="달 고르기">${months.map(m => `<option value="${m.key}"${m.key === key ? ' selected' : ''}>${m.no}월</option>`).join('')}</select>
            <h3>김밥 신청</h3><span class="kb-badge ${tone}">${badge}</span>
            <div class="kb-seg kb-rt" role="group" aria-label="신청 받기">${seg('auto', '자동')}${seg('open', '지금 열기', !w.is_target)}${seg('closed', '받지 않음')}</div></div>
            <p class="kb-sub">${esc(help)}</p>${any ? '' : '<p class="kb-sub">앞으로 있을 수업이 없습니다. 새 기수 일정이 시트에 들어오면 다음 달 신청을 받을 수 있습니다.</p>'}${said('state')}
            ${setting ? drawSetting(w) : `<div class="kb-sum"><span><b>기간</b>${w.partial ? `${w.no}월 ${spanName(w)} (${list(w.weeks)})` : `${w.no}월 전체 (${w.weeks.length}주)`}</span>
                <span><b>안내 메모</b>${notices ? `${notices.length}개` : noticeError ? '불러오지 못함' : '…'}</span><button type="button" data-setting>기간 · 메모 바꾸기</button></div>`}</div>`;
    }

    function drawSetting(w) {
        const left = w.days.filter(d => d.date > w.today).map(d => d.date);
        const p = currentPlan(w), same = (a) => String(a) === String(p.weeks);
        const quick = [['한 달 전체', w.days.map(d => d.date)], ['첫 1주', w.days.slice(0, 1).map(d => d.date)], ['첫 2주', w.days.slice(0, 2).map(d => d.date)]]
            .filter(([, d], i) => (i === 0 || d.length < w.days.length) && d[0] > w.today);
        if (left.length && left.length < w.days.length) quick.push(['남은 주 전부', left]);
        const ready = p.weeks.length && p.weeks[0] > w.today;
        const rest = w.days.length - p.weeks.length;
        return `<hr><div class="kb-top"><h4>신청 기간 · 안내 메모</h4><button type="button" class="kb-rt" data-setting>접기</button></div>
            ${left.length ? `<div class="kb-row"><span class="kb-lab">한 번에</span><div class="kb-chips">${quick.map(([t, d]) => `<button type="button" class="kb-q${same(d) ? ' on' : ''}" data-quick="${d}">${t}</button>`).join('')}</div></div>
            <div class="kb-row" data-plan><span class="kb-lab">받을 주</span>${dayButtons(w.days, d => p.weeks.includes(d), d => d <= w.today)}</div>
            <div class="kb-row"><label class="kb-lab" for="kbCloses">마감</label><div class="kb-chips"><input type="date" id="kbCloses" value="${ready ? p.closes : ''}" min="${w.today}" max="${ready ? addDays(p.weeks[0], -1) : ''}"${ready ? '' : ' disabled'}><span class="kb-sub">이날 밤까지</span></div></div>
            <div class="kb-end"><span class="kb-sub">${!p.weeks.length ? '받을 주를 하나 이상 켜 주세요' : !ready ? '지난 수업은 빼고 골라 주세요' : rest ? `${list(p.weeks)} ${p.weeks.length}번만 받습니다. 나머지 주는 나중에 다시 열어 받을 수 있습니다` : `${w.no}월 수업 ${p.weeks.length}번을 모두 받습니다`}</span>
                <button type="button" class="kb-go" data-plan-save${ready && !busy ? '' : ' disabled'}>${busy === 'plan' ? '저장 중…' : '기간 저장'}</button></div>` : '<p class="kb-sub">이 달에는 남은 수업이 없습니다.</p>'}${said('plan')}
            <hr><h4>안내 메모</h4><p class="kb-sub">튜터 화면에, 신청을 받는 동안만 보입니다. 그동안은 앱에서 누구나 볼 수 있습니다. 달이 바뀌어도 지울 때까지 남습니다</p>
            ${noticeError ? `<p class="kb-note bad">메모를 불러오지 못했습니다. ${esc(noticeError)}</p><button type="button" data-notice-retry>다시 시도</button>` : ''}
            ${(notices || []).map(n => editing?.id === n.id ? noticeEditor() : `<div class="kb-memo-a"><p>${esc(n.body)}</p><div class="kb-bt"><button type="button" data-edit="${n.id}"${busy ? ' disabled' : ''}>수정</button><button type="button" class="kb-del" data-drop="${n.id}"${busy ? ' disabled' : ''}>삭제</button></div></div>`).join('')}
            ${editing?.id === 'new' ? noticeEditor() : ''}${said('notice')}
            ${notices && !editing ? '<button type="button" data-edit="new" class="kb-add">+ 메모 추가</button>' : ''}`;
    }

    const noticeEditor = () => `<div class="kb-memo-a ed"><textarea id="kbNotice" maxlength="300" aria-label="안내 메모" placeholder="예: 김밥값은 아래 계좌로 보내 주세요.">${esc(editing.text)}</textarea>
        <div class="kb-bt"><button type="button" data-edit-cancel${busy ? ' disabled' : ''}>취소</button><button type="button" class="kb-go" data-edit-save${busy ? ' disabled' : ''}>${busy === 'notice' ? '저장 중…' : '메모 저장'}</button></div></div>`;

    // ── 신청 현황 ────────────────────────────────────────────────────────
    const tutorOf = (t) => getTeamMembers(t).find(m => isTutorRole(m.role) && !String(m.role).includes('서브')) || getTeamMembers(t).find(m => isTutorRole(m.role));

    function drawNow() {
        const el = part('now'), w = month();
        if (!w) { el.innerHTML = ''; return; }
        if (team) return drawTeam(w);
        const teams = getHostTeams(), where = new Map(teams.map(t => [t.team, t.location]));
        // 온라인 성도가 현장에서 드시면 그 현장조가 있는 곳에서 준비한다
        const place = (m) => (isOnlineLocation(m.location) ? where.get(getOnsite(m).host) || '온라인' : m.location) || '장소 없음';
        const rows = new Map(teams.map(t => [t.location || '장소 없음', null]));
        for (const k of rows.keys()) rows.set(k, w.days.map(() => 0));
        let people = 0;
        for (const m of getMembers()) {
            const on = w.days.map(d => hasKimbap(m, d.date));
            if (!on.includes(true)) continue;
            people++;
            if (!rows.has(place(m))) rows.set(place(m), w.days.map(() => 0));
            on.forEach((v, i) => { if (v) rows.get(place(m))[i]++; });
        }
        const sum = w.days.map((_, i) => [...rows.values()].reduce((a, r) => a + r[i], 0));
        const done = teams.filter(t => getKimbapSubmission(t.team, w)), miss = teams.filter(t => !done.includes(t));
        const chase = w.weeks[0] > w.today;
        el.innerHTML = `<div class="kb-card"><h3>신청 현황</h3>${said('now')}
            <div class="kb-nums"><div>낸 조<b>${done.length} / ${teams.length}</b></div><div class="k">신청한 사람<b>${people}명</b></div></div>
            <h4>주마다 준비할 수량</h4><table><thead><tr><th>장소</th>${w.days.map(d => `<th>${md(d.date)}<small>${esc(d.label)}</small></th>`).join('')}</tr></thead><tbody>
            ${[...rows].map(([p, n]) => `<tr><td>${esc(p)}</td>${n.map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}
            <tr><td>합계</td>${sum.map(x => `<td>${x}</td>`).join('')}</tr></tbody></table>
            ${chase && miss.length ? `<div class="kb-top"><h4>아직 안 낸 조 ${miss.length}</h4><button type="button" class="kb-rt" data-ask>튜터에게 보낼 문구 복사</button></div>
                <div class="kb-chips">${miss.map(t => `<button type="button" class="kb-miss" data-team="${esc(t.team)}">${esc(t.team)}${tutorOf(t.team) ? ` · ${esc(tutorOf(t.team).name)}` : ''}</button>`).join('')}</div>
                <p class="kb-sub">조를 누르면 대신 입력합니다</p>` : chase ? '<p class="kb-sub">모든 조가 냈습니다</p>' : ''}
            <details${note.byTeam ? ' open' : ''}><summary>조별로 보기</summary><div class="kb-teams">${teams.map(t => {
                const s = getKimbapSubmission(t.team, w), n = getTeamMembers(t.team).filter(m => w.days.some(d => hasKimbap(m, d.date))).length;
                return `<button type="button" data-team="${esc(t.team)}"><b>${esc(t.team)}</b><span>${n}명</span><small>${s ? `${mdDay(isoOf(s.submitted_at))} 냄${s.by_admin ? ' · 관리자' : ''}` : '안 냄'}</small></button>`;
            }).join('')}</div></details></div>`;
    }
    const isoOf = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

    // 대신 입력 — 튜터 화면과 같은 단추를 쓴다
    function drawTeam(w) {
        const el = part('now'), people = getTeamMembers(team);
        el.innerHTML = `<div class="kb-card"><div class="kb-top"><h3>${esc(team)} 대신 입력</h3><button type="button" class="kb-rt" data-back>← 현황으로</button></div>
            <p class="kb-sub">${w.no}월 ${spanName(w)} · ${list(w.weeks)}. 저장하면 이 조가 낸 것으로 표시됩니다</p>
            <div class="kb-people">${people.map(m => `<div class="tm-row"><div class="kb-who"><b>${esc(m.name)}</b><span>${esc(m.phone)}${m.role ? ` · ${esc(m.role)}` : ''}</span></div><div class="tm-kb" data-kb="${m._uuid}"></div></div><div class="kb-pick" data-kb-pick="${m._uuid}" hidden></div>`).join('')}</div>
            <div class="kb-end kb-foot" data-team-foot></div></div>`;
        pills.show(w, people);
        drawTeamFoot();
    }
    function drawTeamFoot() {
        const el = root.querySelector('[data-team-foot]'), w = month();
        if (!el || !w) return;
        const done = getKimbapSubmission(team, w), need = pills.changed() > 0 || !done;
        el.innerHTML = `<span class="kb-sub">${pills.count()}명 · ${busy === 'team' ? '저장 중' : need ? '저장 전' : '저장됨'}</span>
            <button type="button" class="kb-go" data-team-save${need && !busy ? '' : ' disabled'}>${busy === 'team' ? '저장 중…' : '저장'}</button>${said('team')}`;
    }

    // ── 한 사람만 넣기 · 빼기 ────────────────────────────────────────────
    const who = () => person && getMembers().find(m => m._uuid === person.uuid);
    const wasOn = (m, w) => w.days.map(d => d.date).filter(d => hasKimbap(m, d));

    function drawOne() {
        const el = part('one'), w = month();
        if (!w) { el.innerHTML = ''; return; }
        el.innerHTML = `<div class="kb-card"><h3>한 사람만 넣기 · 빼기</h3><p class="kb-sub">중간에 합류하신 분, 한 주만 드실 분. 신청 기간이 아니어도 됩니다</p>
            <div class="kb-f"><label>이름<input type="text" id="kbName" value="${esc(query)}" placeholder="이름 입력" autocomplete="off" enterkeyhint="search"></label>
                <label>사유<select id="kbReason">${['중간 합류', '대신 입력', '기타'].map(r => `<option>${r}</option>`).join('')}</select></label></div>
            <div data-found></div></div>`;
        drawFound();
    }
    // 결과 칸만 바꾼다. 입력 칸까지 다시 그리면 한글 조합이 끊긴다
    function drawFound() {
        const el = root.querySelector('[data-found]'), w = month(), m = who();
        if (!el || !w) return;
        if (m) {
            const was = wasOn(m, w), on = person.days, all = w.days.map(d => d.date), changed = String(on) !== String(was);
            el.innerHTML = `<p class="kb-lab">${esc(m.name)} (${esc(m.phone)}) · ${esc(m.team)} — ${w.no}월에 드실 날만 켜세요</p>${dayButtons(w.days, d => on.includes(d), () => !!busy)}
                <div class="kb-end"><span class="kb-sub">${on.length ? on.length === all.length ? `${w.no}월 전체 신청` : `${list(on)} · ${on.length}번 신청` : '신청 없음'}${changed ? '' : ' (지금 그대로)'}</span>
                <button type="button" class="kb-go" data-one-save${changed && !busy ? '' : ' disabled'}>${busy === 'one' ? '저장 중…' : '저장'}</button></div>${said('one')}`;
            return;
        }
        const q = squash(query);
        const hits = q ? getMembers().filter(x => squash(x.name + x.phone).includes(q)) : [];
        el.innerHTML = said('one') + (!q ? '' : !hits.length ? '<p class="kb-sub">명단에 없는 이름입니다</p>'
            : `<div class="kb-chips">${hits.slice(0, 8).map(x => `<button type="button" data-one="${x._uuid}">${esc(x.name)} (${esc(x.phone)}) · ${esc(x.team || '조 없음')}</button>`).join('')}</div>${hits.length > 8 ? `<p class="kb-sub">${hits.length - 8}명이 더 있습니다. 이름을 더 적어 주세요</p>` : ''}`);
    }

    const draw = () => { drawTop(); drawNow(); drawOne(); };

    // ── 불러오기 · 저장 ──────────────────────────────────────────────────
    function pickMonth() {
        months = getKimbapMonths();
        if (!months) return;
        if (!months.some(m => m.key === key)) key = (months.find(m => m.is_target) || months[months.length - 1])?.key || '';
    }
    async function loadNotices() {
        try { notices = await adminDb('kimbap_notices?select=id,body,updated_at&order=created_at,id'); noticeError = ''; } catch (e) { noticeError = e.message; }
    }
    async function load() {
        const turn = ++asked;
        loadError = '';
        pickMonth();
        if (!root.querySelector('.kb-card')) draw();
        const [, err] = await Promise.all([loadNotices(), refreshKimbap(key).then(() => '', e => e.message || '연결을 확인해 주세요')]);
        if (turn !== asked) return;
        if (err) loadError = err;
        pickMonth();
        if (months && err) say('now', '새 내역을 받지 못했습니다. 보이는 것은 앞서 받은 내역입니다.', true); else if (!err) say('now', '');
        safeDraw();
    }
    // 고치던 칸은 덮지 않는다
    function safeDraw() {
        const typing = root.contains(document.activeElement) && document.activeElement.matches('textarea, input');
        if (!busy && !typing && !editing && !plan) drawTop();
        if (team) { const w = month(); if (!busy && w) { pills.show(w, getTeamMembers(team)); drawTeamFoot(); } } else drawNow();
        if (!person && !typing) drawOne();
    }

    const run = async (name, where, job) => {
        if (busy) return;
        busy = name; say(where, ''); redraw(where);
        try { await job(); } catch (e) { say(where, e.message || '알 수 없는 오류', true); }
        busy = ''; redraw(where);
    };
    const redraw = (where) => { if (where === 'team') { pills.lock(!!busy); drawTeamFoot(); } else if (where === 'one') drawFound(); else drawTop(); };

    async function setWindow(where, body, done) {
        await run(where === 'plan' ? 'plan' : 'state', where, async () => {
            await adminDb('rpc/set_kimbap_window', { method: 'POST', body: { p_month: `${key}-01`, ...body } });
            plan = null;
            await refreshKimbap(key).catch(() => { throw new Error('저장했습니다. 화면을 새로 고치면 보입니다'); });
            pickMonth(); drawNow();
            say(where, done(month()));
        });
    }

    async function saveNotice() {
        const text = document.getElementById('kbNotice').value.trim(), id = editing.id;
        editing.text = text;
        if (!text) { say('notice', '메모를 적어 주세요', true); return drawTop(); }
        await run('notice', 'notice', async () => {
            if (id === 'new') await adminDb('kimbap_notices', { method: 'POST', body: { body: text } });
            else {
                const n = notices.find(x => x.id === id);
                const hit = await adminDb(`kimbap_notices?id=eq.${id}&updated_at=eq.${encodeURIComponent(n.updated_at)}`, { method: 'PATCH', body: { body: text } });
                if (!hit.length) return staleNotice(id);
            }
            editing = null;
            await loadNotices();
        });
    }
    // 다른 관리자가 먼저 고쳤거나 지웠다. 적던 글은 그대로 두고 지금 것을 다시 읽는다
    async function staleNotice(id) {
        await loadNotices();
        if (editing && !notices.some(n => n.id === id)) editing.id = 'new';
        throw new Error(editing ? '다른 관리자가 먼저 고치거나 지웠습니다. 한 번 더 누르면 지금 적은 것으로 저장합니다' : '다른 관리자가 먼저 고쳤습니다. 지금 내용을 보고 다시 해 주세요');
    }
    async function dropNotice(id) {
        const n = notices.find(x => x.id === id);
        if (!n || !confirm('이 안내 메모를 지울까요?')) return;
        await run('notice', 'notice', async () => {
            const hit = await adminDb(`kimbap_notices?id=eq.${id}&updated_at=eq.${encodeURIComponent(n.updated_at)}`, { method: 'DELETE' });
            if (!hit.length) return staleNotice(id);
            await loadNotices();
        });
    }

    const needToken = async () => { const t = await getAdminToken(); if (!t) throw new Error('로그인이 끝났습니다. 다시 로그인해 주세요'); return t; };
    async function saveTeam() {
        if (!pills.count() && !confirm(`${team} 에 김밥을 신청한 분이 없습니다. 이대로 낼까요?`)) return;
        await run('team', 'team', async () => {
            const res = await pills.save({ team, token: await needToken(), reason: '대신 입력' });
            if (!res.success) throw res.error;
            if (res.failed.length) throw new Error(failedText(res.failed));
            if (res.dbLate) throw new Error('시트에는 저장했습니다. 확인이 늦어지고 있으니 잠시 뒤 한 번 더 저장해 주세요');
            say('now', `${team} ${pills.count()}명 저장했습니다`);
            team = ''; pills.show(null, []); note.byTeam = false;
        });
        if (!team) { pills.lock(false); drawNow(); }
    }
    async function saveOne() {
        const w = month(), m = who(), was = wasOn(m, w), on = person.days;
        await run('one', 'one', async () => {
            const res = await saveKimbap({
                month: w.key, token: await needToken(), reason: document.getElementById('kbReason').value,
                people: [{ memberUuid: m._uuid, weeks: Object.fromEntries(w.days.map(d => d.date).filter(d => on.includes(d) !== was.includes(d)).map(d => [d, on.includes(d)])) }],
            });
            if (!res.success) throw res.error;
            say('one', `${m.name} ${w.no}월 김밥을 저장했습니다${on.length ? ` (${list(on)})` : ' (신청 없음)'}`);
            person = null; query = ''; document.getElementById('kbName').value = '';
        });
        if (!team) drawNow();
    }

    function askText(w) {
        const miss = lunchTeams().filter(t => !getKimbapSubmission(t, w));
        return `[${w.no}월 김밥 신청]\n받는 날: ${list(w.weeks)}\n마감: ${mdDay(w.closes_on)} 밤\n아직 안 낸 조: ${miss.join(', ')}\n\n${location.origin}/ 에서 이름으로 조회하시면 맨 위에 '입력하기' 단추가 있습니다. 드시는 분이 없어도 '신청 없음' 을 눌러 저장해 주세요.`;
    }

    // 고르던 것을 버려도 되는지 — 달 · 조를 옮길 때
    const leave = () => !(plan || editing || (team && pills.changed())) || confirm('저장하지 않은 것이 있습니다. 버리고 옮길까요?');

    root.addEventListener('click', e => {
        const b = e.target.closest('button'), w = month();
        if (!b || b.disabled) return;
        const d = b.dataset;
        if ('retry' in d) return load();
        if (d.state) {
            if (d.state === w.state && !(d.state === 'open' && !w.is_open)) return;
            return setWindow('state', { p_state: d.state }, () => '');
        }
        if ('setting' in d) { if (setting && (plan || editing) && !leave()) return; setting = !setting; plan = editing = null; say('plan', ''); say('notice', ''); return drawTop(); }
        if (d.quick) { plan = { weeks: d.quick.split(',') }; plan.closes = defaultClose(w, plan.weeks); say('plan', ''); return drawTop(); }
        if (d.day && b.closest('[data-plan]')) {
            const p = currentPlan(w), weeks = w.days.map(x => x.date).filter(x => (x === d.day) !== p.weeks.includes(x) && (x > w.today));
            plan = { weeks, closes: weeks.length ? defaultClose(w, weeks) : '' }; say('plan', ''); drawTop();
            return root.querySelector(`[data-plan] [data-day="${d.day}"]`)?.focus({ preventScroll: true });
        }
        if ('planSave' in d) {
            const p = currentPlan(w);
            return setWindow('plan', { p_weeks: p.weeks, p_closes_on: document.getElementById('kbCloses').value || p.closes }, m => `저장했습니다. ${m.is_open ? '지금 받는 중입니다' : status(m)[2]}`);
        }
        if ('noticeRetry' in d) return loadNotices().then(drawTop);
        if (d.edit) { editing = { id: d.edit, text: d.edit === 'new' ? '' : notices.find(n => n.id === d.edit).body }; say('notice', ''); drawTop(); return document.getElementById('kbNotice').focus(); }
        if ('editCancel' in d) { editing = null; say('notice', ''); return drawTop(); }
        if ('editSave' in d) return saveNotice();
        if (d.drop) return dropNotice(d.drop);
        if ('ask' in d) return copyText(askText(w), b);
        if (d.team) { note.byTeam = !!b.closest('details'); team = d.team; say('team', ''); say('now', ''); drawNow(); return part('now').scrollIntoView({ block: 'nearest' }); }
        if ('back' in d) { if (!leave()) return; team = ''; pills.show(null, []); return drawNow(); }
        if ('teamSave' in d) return saveTeam();
        if (d.one) { const m = getMembers().find(x => x._uuid === d.one); person = { uuid: d.one, days: wasOn(m, w) }; query = m.name; document.getElementById('kbName').value = m.name; say('one', ''); return drawFound(); }
        if (d.day && b.closest('[data-found]')) {
            person.days = w.days.map(x => x.date).filter(x => (x === d.day) !== person.days.includes(x)); say('one', ''); drawFound();
            return root.querySelector(`[data-found] [data-day="${d.day}"]`)?.focus({ preventScroll: true });
        }
        if ('oneSave' in d) return saveOne();
    });
    root.addEventListener('input', e => {
        if (e.target.id === 'kbName') { query = e.target.value; person = null; say('one', ''); drawFound(); }
        if (e.target.id === 'kbNotice' && editing) editing.text = e.target.value;
        if (e.target.id === 'kbCloses') plan = { ...currentPlan(month()), closes: e.target.value };
    });
    root.addEventListener('change', e => {
        if (!e.target.matches('[data-month]')) return;
        if (busy || !leave()) { e.target.value = key; return; }
        key = e.target.value; plan = editing = person = null; team = ''; query = ''; note = {}; pills.show(null, []);
        draw(); load();
    });
    root.addEventListener('toggle', e => { if (e.target.matches('details')) note.byTeam = e.target.open; }, true);

    return {
        /** 탭을 열 때마다 새로 읽는다 — 다른 조가 그사이 냈을 수 있다 */
        open: () => load(),
        /** 배경 갱신이 끝났을 때 */
        refresh: () => { if (!root.querySelector('.kb-card')) return; pickMonth(); safeDraw(); },
        reset: () => { key = ''; plan = editing = person = null; team = ''; query = ''; note = {}; pills.show(null, []); if (root.querySelector('.kb-card')) load(); },
    };
}
