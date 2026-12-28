-- cohorts.sync_seconds — 마지막 동기화에 걸린 시간(초) (2026-12-28 · 앱 v148)
--
-- ⟳ 를 누른 때(= GitHub 실행 요청)부터 다 끝난 때까지다. 스크립트가 돈 시간만 재면 18초인데
-- 화면에서는 55초를 기다린다 (실행 준비 · 설치). 사람이 기다린 쪽을 적는다.
--
-- scripts/sync-sheet-to-db.mjs 가 synced_at 바로 앞에 쓴다 — 화면은 synced_at 이 바뀌는 것을 보고
-- 끝난 줄 알므로, 그때 이 값도 이미 새것이어야 한다.
-- 다음 동기화가 돌기 전에는 null 이고, 화면은 시간 없이 시각만 보인다.
-- cohorts 는 표 단위로 공개 읽기다 — 개인정보가 아니다.

alter table public.cohorts add column if not exists sync_seconds integer;

-- 확인
--   select id, synced_at, sync_seconds from cohorts where is_active;
