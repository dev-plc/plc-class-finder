// 한글 초성 추출 및 매칭 유틸리티 — **관리자 검색 전용**.
// 관리자 검색·필터에서 "ㄱㅁㅊ"로 "김민철", 치는 도중인 "김ㄷ" · "기" 로 "김도현" 을 찾는다.
//
// ⚠️ 참여자 조회(findMember)에는 쓰지 않는다. 한때 조회가 이 함수로 '뒤 4자리 + 이름 일부·
//    초성' 까지 받아 줘서, 번호만 알면 'ㄱ' 한 글자로 남의 기록이 열렸다. 조회는 정확한
//    이름 + 뒤 4자리만 받는다 (members-data.js). 이 함수는 넓을수록 편한 관리자 화면 몫이다.

const CHO_LIST = [
    'ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ',
    'ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ',
];
// 중성 · 종성을 자판에서 누르는 순서대로 푼 것. 'ㅘ' 는 ㅗ 다음 ㅏ 를 누른다.
const JUNG_KEYS = [
    'ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅗㅏ','ㅗㅐ','ㅗㅣ','ㅛ',
    'ㅜ','ㅜㅓ','ㅜㅔ','ㅜㅣ','ㅠ','ㅡ','ㅡㅣ','ㅣ',
];
const JONG_KEYS = [
    '','ㄱ','ㄲ','ㄱㅅ','ㄴ','ㄴㅈ','ㄴㅎ','ㄷ','ㄹ','ㄹㄱ','ㄹㅁ','ㄹㅂ','ㄹㅅ','ㄹㅌ',
    'ㄹㅍ','ㄹㅎ','ㅁ','ㅂ','ㅂㅅ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ',
];
// 초성으로 찾으려고 자음을 잇달아 치면 자판이 겹받침 한 글자로 합쳐 버린다 ('ㄱ'+'ㅅ' → 'ㄳ').
// 검색어에서 다시 두 자음으로 푼다.
const COMPOUND = {
    'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ', 'ㄼ': 'ㄹㅂ',
    'ㄽ': 'ㄹㅅ', 'ㄾ': 'ㄹㅌ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ',
};
const HANGUL_START = 0xAC00; // '가'
const HANGUL_END   = 0xD7A3; // '힣'
// 자모가 풀린(NFD) 글을 NFC 로 모아도, 짝 없이 남은 첫소리는 'ᄃ'(U+1103) 로 남는다.
// 자판의 'ㄷ'(U+3137) 과 다른 글자라 CHO_LIST 로 옮겨 준다. 순서가 같다 (ᄀ … ᄒ).
const CONJOINING_CHO_START = 0x1100;

function isSyllable(ch) {
    const code = ch.charCodeAt(0);
    return code >= HANGUL_START && code <= HANGUL_END;
}

/**
 * 문자열에서 각 한글 음절의 초성을 추출.
 * 한글이 아닌 문자는 원본 유지.
 * 예: "김민철7" → "ㄱㅁㅊ7"
 */
export function getInitials(str) {
    if (str == null) return '';
    let out = '';
    for (const ch of String(str)) {
        if (isSyllable(ch)) {
            const offset = ch.charCodeAt(0) - HANGUL_START;
            const choIdx = Math.floor(offset / 588); // 21 * 28 = 588
            out += CHO_LIST[choIdx];
        } else {
            out += ch;
        }
    }
    return out;
}

/**
 * 쿼리가 초성(자모)로만 구성되어 있는지 판별.
 * 예: "ㄱㅁㅊ" true, "김민" false
 */
export function isChoseongOnly(str) {
    if (!str) return false;
    for (const ch of str) {
        if (!CHO_LIST.includes(ch)) return false;
    }
    return true;
}

// 한 글자를 만들려고 누른 자판 키들. '과' → 'ㄱㅗㅏ', '현' → 'ㅎㅕㄴ'. 한글이 아니면 소문자 그대로.
function keystrokes(ch) {
    if (!ch) return '';
    if (!isSyllable(ch)) return ch.toLowerCase();
    const offset = ch.charCodeAt(0) - HANGUL_START;
    return CHO_LIST[Math.floor(offset / 588)]
         + JUNG_KEYS[Math.floor((offset % 588) / 28)]
         + JONG_KEYS[offset % 28];
}

// 대상 글자 tc 가 검색어 글자 qc 와 맞는가.
//   초성 자모      — 대상 글자의 초성과 같으면 ('ㄷ' ↔ '도')
//   완성된 글자    — 같아야 한다. 단 검색어의 **마지막 글자**는 아직 치는 중일 수 있다:
//                   대상 글자와 그 다음 글자의 타자 순서가 그 글자의 타자 순서로 시작하면 맞다.
//                   '기' ↔ '김'+'도' (ㄱㅣㅁㄷㅗ 가 ㄱㅣ 로 시작), '김도혀' 의 '혀' ↔ '현'.
//                   다음 글자까지 보는 이유: '김' 을 치는 중은 '기미' 의 앞부분이기도 하다.
//   그 밖          — 대소문자 무시하고 같으면
function charMatches(tc, qc, isLast, nextTc) {
    if (CHO_LIST.includes(qc)) {
        return tc === qc || (isSyllable(tc) && getInitials(tc) === qc);
    }
    if (isSyllable(qc)) {
        if (tc === qc) return true;
        if (!isLast || !isSyllable(tc)) return false;
        return (keystrokes(tc) + keystrokes(nextTc)).startsWith(keystrokes(qc));
    }
    return tc.toLowerCase() === qc.toLowerCase();
}

/**
 * text 안 어디에서든 query 가 글자 단위로 맞는 자리가 있는가.
 * 초성 · 완성된 글자 · 치는 도중의 마지막 글자를 섞어 쳐도 된다 — "ㄱ도ㅎ" · "김ㄷ" · "기".
 *
 * @param {string} text  대상 문자열 (예: 회원 이름)
 * @param {string} query 검색어
 * @returns {boolean}
 */
export function matches(text, query) {
    if (!query) return true;
    if (!text) return false;
    const q = Array.from(String(query).normalize('NFC').trim())
        .map(ch => {
            const i = ch.charCodeAt(0) - CONJOINING_CHO_START;
            return i >= 0 && i < CHO_LIST.length ? CHO_LIST[i] : ch;
        })
        .flatMap(ch => Array.from(COMPOUND[ch] || ch));
    if (!q.length) return true;
    const t = Array.from(String(text).normalize('NFC'));

    for (let start = 0; start + q.length <= t.length; start++) {
        let ok = true;
        for (let j = 0; j < q.length && ok; j++) {
            const last = j === q.length - 1;
            ok = charMatches(t[start + j], q[j], last, t[start + j + 1]);
        }
        if (ok) return true;
    }
    return false;
}
