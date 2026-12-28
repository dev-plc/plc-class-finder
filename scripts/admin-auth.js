// 관리자 로그인 — 구글 계정으로 (Supabase Auth 를 fetch 로 직접 부른다)
//
// ⚠️ **이 파일이 막는 것은 없다.** 브라우저 코드는 누구나 고쳐 쓸 수 있다. 여기는 토큰을 받아 올 뿐이고,
// 관리자인지는 DB 의 is_admin() 이 정한다 (supabase/admin_auth.sql). 무엇을 막으려면 서버 쪽이 그것을 봐야 한다.
//
// 어떤 계정이 관리자인지는 코드 · 문서에 적지 않는다 (대시보드 Authentication → Users).
//
// 흐름 (PKCE): 단추 → 구글 → index.html?code=… 로 돌아옴 → code 를 토큰으로 바꿈 → is_admin() 확인
//   code 는 이 탭에 남겨 둔 verifier 가 있어야 쓸 수 있다. 주소가 어디 남아도 다른 사람은 못 쓴다.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase-config.js?v=143';

const AUTH = `${SUPABASE_URL}/auth/v1`;
const SESSION_KEY = 'plc_admin_session_v1';     // sessionStorage — 탭을 닫으면 로그아웃
const VERIFIER_KEY = 'plc_admin_verifier';

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** 대시보드에서 구글 로그인을 켰는가. 켜기 전에는 단추를 보이지 않는다. */
export async function googleLoginReady() {
    try {
        const res = await fetch(`${AUTH}/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
        return res.ok && (await res.json())?.external?.google === true;
    } catch { return false; }
}

/** 구글로 떠난다. 돌아오면 finishGoogleLogin 이 잇는다. */
export async function startGoogleLogin() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    const q = new URLSearchParams({
        provider: 'google',
        redirect_to: new URL('index.html', document.baseURI).href.split(/[?#]/)[0],
        code_challenge: b64url(new Uint8Array(digest)),
        code_challenge_method: 's256',
        prompt: 'select_account',               // 구글 계정이 여럿이면 고르게 한다
    });
    window.location.href = `${AUTH}/authorize?${q}`;
}

/** 구글에서 돌아온 주소인가 (화면을 먼저 바꾸려고 본다) */
export const isGoogleReturn = () => /[?&#](code|error)=/.test(location.search + location.hash);

/** @returns {Promise<{ success: boolean, message?: string }>} message 는 화면에 그대로 보여도 되는 문구다 */
export async function finishGoogleLogin() {
    const query = new URLSearchParams(location.search), hash = new URLSearchParams(location.hash.slice(1));
    const get = (k) => query.get(k) || hash.get(k);
    const code = get('code'), error = get('error_code') || get('error');
    const verifier = sessionStorage.getItem(VERIFIER_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    history.replaceState(null, '', location.pathname);   // 새로고침 · 뒤로 가기로 같은 code 를 또 쓰지 않게

    const fail = (message) => ({ success: false, message });
    // 주소에 적혀 온 설명은 화면에 옮기지 않는다 (누구나 지어낼 수 있다)
    if (/signup|not_allowed/.test(error || '')) return fail('관리자로 등록되지 않은 구글 계정입니다.');
    if (error === 'access_denied') return fail('구글 로그인을 취소했습니다.');
    if (error || !code) return fail('구글 로그인을 마치지 못했습니다. 다시 시도해 주세요.');
    if (!verifier) return fail('로그인을 시작한 창에서 이어지지 않았습니다. 여기서 다시 눌러 주세요.');

    try {
        const res = await fetch(`${AUTH}/token?grant_type=pkce`, {
            method: 'POST',
            headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
        });
        if (!res.ok) return fail('구글 로그인을 마치지 못했습니다. 다시 시도해 주세요.');
        const t = await res.json();

        const asked = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, {
            method: 'POST',
            headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/json' },
            body: '{}',
        });
        const admin = asked.ok ? await asked.json() : null;
        if (admin !== true) {
            revoke(t.access_token);
            return fail(admin === false ? '관리자로 등록되지 않은 구글 계정입니다.' : '관리자인지 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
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
