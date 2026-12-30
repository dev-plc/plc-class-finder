#!/usr/bin/env node
// 붙여넣기 페이지를 만든다: 파일마다 '전체 복사' 단추가 있는 HTML 한 장.
//
//   node scripts/make-paste-page.mjs <만들 파일.html> <이름> [이름 …] [--next "마지막에 할 일"]
//   예) node scripts/make-paste-page.mjs /tmp/붙여넣기.html switchCohort dbPull doGet --next "PLC → 기수 전환 → 4번"
//
// Apps Script 에 붙여넣을 파일이 생기면 이걸로 만들어 보낸다 (2026-12-30 사용자).
// 만든 HTML 은 저장소에 넣지 않는다 — 코드의 사본이라 금방 옛것이 된다.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WEBAPP = 'doGet';   // 이것만 웹앱 프로젝트. 나머지는 출석부 시트에 붙은 프로젝트
const args = process.argv.slice(2), next = [], pos = [];
while (args.length) { const a = args.shift(); if (a === '--next') next.push(args.shift()); else pos.push(a); }
const [out, ...names] = pos;
if (!out || !out.endsWith('.html') || !names.length) {
  console.error('쓰는 법: node scripts/make-paste-page.mjs <만들 파일.html> <이름> [이름 …] [--next "할 일"]');
  process.exit(1);
}

const files = names.map((n) => {
  const name = n.replace(/\.js$/, '');
  const code = readFileSync(fileURLToPath(new URL(`./gas/${name}.js`, import.meta.url)), 'utf8');
  const v = code.match(/^var ([A-Z_]*VERSION) *= *(\d+)/m);
  if (!v) throw new Error(`${name}.js 에서 버전을 찾지 못했습니다`);
  return { name, code, version: +v[2], mark: `${v[1]} = ${v[2]}`, lines: code.split('\n').length - (code.endsWith('\n') ? 1 : 0), web: name === WEBAPP };
}).sort((a, b) => a.web - b.web);   // 시트 프로젝트 먼저, 재배포가 필요한 웹앱은 뒤

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sheet = files.filter((f) => !f.web), web = files.filter((f) => f.web);

const card = (f) => `
<article class="file" data-i="${files.indexOf(f)}">
  <div class="top">
    <div><h3>${esc(f.name)}</h3><p class="meta">v${f.version} · ${f.lines.toLocaleString('ko-KR')}줄</p></div>
    <button type="button" class="copy" aria-describedby="m${files.indexOf(f)}">전체 복사</button>
  </div>
  <p class="msg" id="m${files.indexOf(f)}" role="status"></p>
  <details><summary>코드 보기</summary><textarea readonly spellcheck="false" wrap="off" aria-label="${esc(f.name)} 코드"></textarea></details>
  <p class="check">붙여넣은 뒤 Ctrl+F 로 <code>${esc(f.mark)}</code> 이 보이면 맞습니다.</p>
</article>`;

const group = (n, title, where, list, after) => `
<section><h2><span class="n">${n}</span>${title}</h2><p class="where">${where}</p>${list.map(card).join('')}${after}</section>`;

let n = 0;
const body = [
  sheet.length && group(++n, '출석부 시트 프로젝트', '출석부 시트 → 확장 프로그램 → Apps Script', sheet, '<p class="after">붙여넣고 저장(Ctrl+S)하면 끝입니다. 재배포는 없습니다.</p>'),
  web.length && group(++n, '웹앱 프로젝트', '<a href="https://script.google.com/home" target="_blank" rel="noopener">Apps Script 프로젝트 목록</a>에서 엽니다. 코드에 <code>PLC_GAS_VERSION</code> 이 들어 있는 프로젝트입니다', web,
    '<div class="after"><b>저장한 뒤 재배포까지 해야 바뀝니다.</b><ol><li>오른쪽 위 배포 → 배포 관리</li><li>연필(수정) → 버전: <b>새 버전</b> → 배포</li></ol>\'새 배포\' 는 누르지 않습니다. 웹앱 주소가 바뀝니다.</div>'),
  `<section><h2><span class="n">${++n}</span>확인</h2><ul class="todo"><li>출석부 시트를 새로고침하고 <b>PLC → 연결 점검</b> 을 누릅니다.</li><li>${
    files.map((f) => `<code>${f.web ? '웹앱 : ✅ v' + f.version : esc(f.name) + ' v' + f.version}</code>`).join(' ')} 이 보이면 됩니다.</li>${next.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>`,
].filter(Boolean).join('');

// '<' 를 바꿔 두어야 코드 안의 태그가 이 페이지를 끊지 않는다
const data = JSON.stringify(files.map((f) => f.code)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

writeFileSync(out, `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>붙여넣기: ${esc(files.map((f) => `${f.name} v${f.version}`).join(' · '))}</title>
<style>
:root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#1c2430;--sub:#596475;--line:#dbe0e7;--go:#1f5fbf;--goink:#fff;--ok:#1b7a43;--bad:#b3261e;--code:#eef1f5}
@media (prefers-color-scheme:dark){:root{--bg:#14181e;--card:#1d232b;--ink:#e8ecf2;--sub:#a3aebd;--line:#333c48;--go:#7db0ff;--goink:#0d1a2d;--ok:#74d39a;--bad:#ff9a92;--code:#28303a}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;word-break:keep-all;overflow-wrap:anywhere}
main{max-width:720px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:1.4rem;line-height:1.35;margin:0 0 4px}
.lead,.where,.meta,.check{color:var(--sub)}
.lead,.where{margin:0}
section{margin-top:32px}
h2{font-size:1.1rem;margin:0;display:flex;gap:8px;align-items:center}
.n{flex:none;width:26px;height:26px;border-radius:50%;background:var(--ink);color:var(--bg);font-size:.9rem;display:grid;place-items:center}
.where{padding-left:34px}
a{color:var(--go)}
.file{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin-top:12px}
.file.done{border-color:var(--ok)}
.top{display:flex;justify-content:space-between;align-items:center;gap:12px}
h3{font-size:1.1rem;margin:0}
.meta,.check{margin:0;font-size:.9rem}
.copy{flex:none;min-width:128px;min-height:48px;padding:0 16px;border:0;border-radius:8px;background:var(--go);color:var(--goink);font:inherit;font-weight:700;cursor:pointer}
.done .copy{background:var(--ok);color:var(--card)}
.copy:focus-visible,summary:focus-visible,a:focus-visible{outline:3px solid var(--go);outline-offset:2px}
.msg{margin:8px 0 0;font-weight:600;color:var(--ok)}
.msg:empty{display:none}
.msg.bad{color:var(--bad)}
details{margin:10px 0 6px}
summary{cursor:pointer;padding:6px 0;color:var(--sub);font-size:.95rem}
textarea{width:100%;height:240px;border:1px solid var(--line);border-radius:6px;background:var(--code);color:var(--ink);font:12.5px/1.5 ui-monospace,Consolas,Menlo,monospace;padding:10px;resize:vertical}
code{background:var(--code);border-radius:4px;padding:1px 5px;font:.92em ui-monospace,Consolas,Menlo,monospace}
.after{margin:12px 0 0;padding-left:34px}
.after ol,.todo{margin:4px 0;padding-left:22px}
.todo{padding-left:56px;margin-top:8px}
</style></head><body><main>
<h1>Apps Script 붙여넣기</h1>
<p class="lead">'전체 복사' 를 누르고, 같은 이름의 파일을 열어 전체 선택(Ctrl+A) → 붙여넣기(Ctrl+V) 합니다. 옛 코드는 남기지 않습니다.</p>
${body}
</main>
<script type="application/json" id="d">${data}</script>
<script>
var codes = JSON.parse(document.getElementById('d').textContent);
// 앱 안에서 열면 클립보드 권한이 없을 수 있다 → 옛 방식 → 그래도 안 되면 골라 두고 직접 복사하게 한다
function oldCopy(t) { t.focus(); t.select(); t.setSelectionRange(0, t.value.length); try { return document.execCommand('copy'); } catch (e) { return false; } }
document.querySelectorAll('.file').forEach(function (el) {
  var i = +el.dataset.i, box = el.querySelector('textarea'), btn = el.querySelector('.copy'), msg = el.querySelector('.msg'), more = el.querySelector('details');
  box.value = codes[i];
  function done() { more.open = false; el.classList.add('done'); btn.textContent = '✓ 복사함'; msg.className = 'msg'; msg.textContent = '복사했습니다. 이제 ' + el.querySelector('h3').textContent + ' 파일에 붙여넣으세요.'; }
  function fallback() {
    more.open = true;
    if (oldCopy(box)) return done();
    msg.className = 'msg bad'; msg.textContent = '저절로 복사되지 않았습니다. 아래 코드가 모두 골라져 있으니 Ctrl+C (휴대폰은 길게 눌러 복사) 를 누르세요.';
  }
  btn.addEventListener('click', function () {
    document.querySelectorAll('.file.done').forEach(function (o) { if (o !== el) { o.querySelector('.msg').textContent = ''; } });
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(codes[i]).then(done, fallback); else fallback();
  });
});
</script></body></html>
`);
console.log(`${out} — ${files.map((f) => `${f.name} v${f.version}`).join(' · ')}`);
