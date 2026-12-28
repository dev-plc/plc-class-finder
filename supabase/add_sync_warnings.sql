-- 동기화 경고를 관리자 화면에 띄우기 위한 열 (2026-11-29 · 앱 v131)
--
-- 동기화(sync-sheet-to-db.mjs)가 매번 이 열을 덮어쓴다. 관리자 화면의 '마지막 동기화'
-- 줄이 읽어서 붉게 띄운다. 고치면 다음 동기화에 사라진다.
--   cohort-check:dates|labels|roster   기수 검사로 동기화를 멈췄다 (시트가 그 기수의 DB 와 크게 어긋남)
--   noon-trigger        GAS 가 정오 동기화 트리거를 만들지 못했다
--   (no-cohort-hint     옛 '시트 기수 표식 없음'. 2026-12 에 표식을 없애 더 나오지 않는다)
--   kimbap:empty        '김밥' 탭의 신청이 없거나 DB 의 절반도 안 된다 (넣지 않고 둔다 · 끝난 기수면 알리지 않는다)
--   kimbap:no-sheet     '김밥' 탭이 없다
--   kimbap:no-header    '김밥' 탭 위 10줄 안에 ID 머리글이 없다
--
-- 왜: 시트의 '3기' 표식이 사라졌는데 동기화 로그 한 줄 경고뿐이라 며칠을 몰랐다.
--     표식은 엉뚱한 기수로 명단이 밀려 들어가는 것을 막는 안전장치다.
--
-- 차례는 상관없다. 이걸 돌리기 전에는 동기화가 경고 기록만 건너뛰고(synced_at 은 그대로),
-- 관리자 화면은 synced_at 만으로 예전처럼 보인다.
-- cohorts 는 표 단위로 공개 읽기다 — 이 열에 개인정보는 들어가지 않는다.

alter table cohorts add column if not exists sync_warnings text[] not null default '{}';

-- 확인: 열이 생겼는지
select id, synced_at, sync_warnings from cohorts order by started_at desc nulls last limit 3;
