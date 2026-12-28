// 관리자 로그인 — Supabase 계정으로 (Supabase Auth 를 fetch 로 직접 부른다. DG 와 같은 방식)
//
// ⚠️ **이 파일이 막는 것은 없다.** 브라우저 코드는 누구나 고쳐 쓸 수 있다. 여기는 토큰을 받아 올 뿐이고,
// 관리자인지는 DB 의 is_admin() 이 정한다 (supabase/admin_auth.sql). 무엇을 막으려면 서버 쪽이 그것을 봐야 한다.
//
// 계정 · 비밀번호는 Supabase 대시보드(Authentication → Users)에만 있다. 코드 · 문서 · 채팅에 적지 않는다.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js?v=144';

const AUTH = `${SUPABASE_URL}/auth/v1`;
const SESSION_KEY = 'plc_admin_session_v1';     // sessionStorage — 탭을 닫으면 로그아웃
// 아이디만 쳐도 되게, '@' 가 없으면 이 도메인을 붙인다 (DG 와 같다). 다른 메일이면 통째로 친다.
const EMAIL_DOMAIN = 'plch.or.kr';

const post = (url, body, token) => fetch(url, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
});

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
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({
            access_token: t.access_token,
            refresh_token: t.refresh_token || '',
            expires_at_ms: Date.now() + (t.expires_in || 3600) * 1000,
        }));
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
    let token = '';
    try { token = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null')?.access_token || ''; } catch { /* 깨진 값은 지우면 된다 */ }
    sessionStorage.removeItem(SESSION_KEY);
    if (token) revoke(token);
}
