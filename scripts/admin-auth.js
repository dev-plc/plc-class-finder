// 관리자 로그인 — Supabase 계정으로 (Supabase Auth 를 fetch 로 직접 부른다. DG 와 같은 방식)
//
// ⚠️ **이 파일이 막는 것은 없다.** 브라우저 코드는 누구나 고쳐 쓸 수 있다. 여기는 토큰을 받아 올 뿐이고,
// 관리자인지는 DB 의 is_admin() 이 정한다 (supabase/admin_auth.sql). 무엇을 막으려면 서버 쪽이 그것을 봐야 한다.
//
// 계정 · 비밀번호는 Supabase 대시보드(Authentication → Users)에만 있다. 코드 · 문서 · 채팅에 적지 않는다.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js?v=155';

const AUTH = `${SUPABASE_URL}/auth/v1`;
const SESSION_KEY = 'plc_admin_session_v1';     // sessionStorage — 탭을 닫으면 로그아웃
// 아이디만 쳐도 되게, '@' 가 없으면 이 도메인을 붙인다 (DG 와 같다). 다른 메일이면 통째로 친다.
const EMAIL_DOMAIN = 'plch.or.kr';

const post = (url, body, token) => fetch(url, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
});

function read() {
    try { const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); return s?.access_token ? s : null; } catch { return null; }
}

function keep(t) {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        access_token: t.access_token,
        refresh_token: t.refresh_token || '',
        expires_at_ms: Date.now() + (t.expires_in || 3600) * 1000,
    }));
}

/** @returns {Promise<{ success: boolean, message?: string }>} message 는 화면에 그대로 보여도 되는 문구다 */
export async function adminSignIn(id, password) {
    const fail = (message) => ({ success: false, message });
    const who = String(id || '').trim();
    try {
        const res = await post(`${AUTH}/token?grant_type=password`, { email: who.includes('@') ? who : `${who}@${EMAIL_DOMAIN}`, password });
        if (res.status === 429) return fail('시도가 너무 많습니다. 잠시 뒤 다시 시도해 주세요.');
        if (res.status >= 500) return fail('로그인 서버에 문제가 있습니다. 잠시 뒤 다시 시도해 주세요.');
        if (!res.ok) return fail('아이디 또는 비밀번호가 틀렸습니다.');
        const t = await res.json();

        const asked = await post(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, {}, t.access_token);
        const admin = asked.ok ? await asked.json() : null;
        if (admin !== true) {
            revoke(t.access_token);
            return fail(admin === false ? '관리자 권한이 없는 계정입니다.' : '관리자인지 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
        }
        keep(t);
        return { success: true };
    } catch {
        return fail('로그인 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    }
}

// 이 기기의 로그인만 끊는다 (scope=local). keepalive: 화면이 넘어가도 요청은 간다
function revoke(token) {
    fetch(`${AUTH}/logout?scope=local`, {
        method: 'POST', keepalive: true, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
    }).catch(() => {});
}

export function adminSignOut() {
    const token = read()?.access_token;
    sessionStorage.removeItem(SESSION_KEY);
    if (token) revoke(token);
}

/** 로그인해 둔 것이 있어 보이는가. 맞는 토큰인지는 모른다 — 그것은 verifyAdmin 이 서버에 묻는다. */
export const hasAdminSession = () => !!read();

let refreshing = null;   // 새로 받는 표(refresh_token)는 한 번만 쓸 수 있다 — 동시에 두 번 부르지 않는다

/** 지금 쓸 수 있는 관리자 토큰. 토큰은 한 시간짜리라 끝나 가면 새로 받는다. 없거나 못 받으면 null. */
export async function getAdminToken() {
    const s = read();
    if (!s) return null;
    if (s.expires_at_ms - Date.now() > 60 * 1000) return s.access_token;
    refreshing ||= (async () => {
        try {
            const res = await post(`${AUTH}/token?grant_type=refresh_token`, { refresh_token: s.refresh_token });
            if (res.ok) { const t = await res.json(); keep(t); return t.access_token; }
            if (res.status < 500 && res.status !== 429) sessionStorage.removeItem(SESSION_KEY);   // 끝난 로그인
        } catch { /* 연결 실패 — 로그인은 지우지 않는다 */ } finally { refreshing = null; }
        return null;
    })();
    return refreshing;
}

/**
 * 관리자 토큰으로 DB 를 부른다. 막는 것은 표의 정책(is_admin)이지 이 함수가 아니다.
 * 실패하면 화면에 그대로 보여도 되는 문구로 던진다. 이미 있는 값과 겹치면 err.duplicate.
 * @returns {Promise<object[]>} 읽은 줄 · 넣거나 고치거나 지운 줄 (조건에 안 걸렸으면 빈 배열)
 */
export async function adminDb(path, { method = 'GET', body } = {}) {
    const again = '로그인이 끝났습니다. 다시 로그인해 주세요';
    const token = await getAdminToken();
    if (!token) throw new Error(hasAdminSession() ? '서버에 연결하지 못했습니다' : again);
    let res;
    try {
        res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
            method,
            headers: {
                apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(method === 'GET' ? {} : { Prefer: 'return=representation' }),
            },
            body: body && JSON.stringify(body),
        });
    } catch { throw new Error('서버에 연결하지 못했습니다'); }
    if (res.ok) return res.json();
    const said = await res.json().catch(() => null);
    // P0001 = DB 함수가 사람에게 하려고 쓴 말이다 (raise exception). 그대로 보여 준다
    const err = new Error(said?.code === 'P0001' ? said.message : [401, 403].includes(res.status) ? again : `서버 오류 ${res.status}`);
    err.duplicate = said?.code === '23505';
    throw err;
}

/** @returns {Promise<'ok' | 'denied' | 'unknown'>} denied = 서버가 아니라고 했다 · unknown = 물어보지 못했다 */
export async function verifyAdmin() {
    const token = await getAdminToken();
    if (!token) return hasAdminSession() ? 'unknown' : 'denied';
    try {
        const res = await post(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, {}, token);
        const said = res.ok ? await res.json() : [401, 403].includes(res.status) ? false : null;
        if (said !== false) return said === true ? 'ok' : 'unknown';
    } catch { return 'unknown'; }
    sessionStorage.removeItem(SESSION_KEY);
    return 'denied';
}
