-- 기수 결과 — 누가 수료했고 누가 하차했는가 (2026-12-24, 3기부터)
--
-- 왜
--   members.status 는 active / inactive 둘뿐이라, 명단에서 빠진 사람이 수료해서 빠졌는지
--   하차해서 빠졌는지 DB 가 모른다. v_completion_status 는 출석으로 그때그때 계산하는데,
--   동기화는 '출석부(DB)' 탭만 읽으므로 명단에서 빠진 뒤 수료자 · 하차 탭에서 고친 칸은
--   DB 에 없다. 3기를 맞대어 보니 수료자(3기) 탭에서 수료(O)인 57명 중 DB 계산으로는
--   41명만 수료였다 (과제로 고친 칸 · 나중에 채운 칸이 DB 에 없어서).
--   기수가 끝날 때 시트 탭에 적힌 결과를 그대로 한 번 옮겨 둔다. 그 기수의 원본은 탭이다.
--
-- 무엇을 어디서
--   수료자(N기) 탭  → source '수료자탭',  mark = 그 탭의 '수료' 칸 (O / △ / X)
--   출석부(DB) 탭   → source '출석부',    mark = '수료' 칸 (수료자 탭에도 있으면 수료자 탭이 이긴다)
--   하차 탭         → source '하차탭',    outcome '하차'
--   어느 탭에도 없이 명단에서 빠진 사람 → source '없음', outcome '미확인'
--   outcome: O → 수료,  △ · X → 미수료 (△ 는 mark 에 그대로 남는다)
--   '미배정'(다음 기수 후보)은 넣지 않는다 — 그 기수의 결과가 아니다.
--
-- ⚠️ 공개 키(anon)로 읽히지 않는다. note 에는 하차 사유 · 건강 · 가족 같은 메모가 들어간다.
--    표 권한을 주지 않고(RLS 켜고 정책 없음) service_role 만 읽는다 — 여기에 grant 를 더하지 않는다.
--    관리자 화면 '기수 결과' 탭은 메모를 뺀 뷰 v_cohort_results 를 읽는다
--    (supabase/cohort_results_public.sql). 메모까지 띄우는 것은 관리자 로그인(인수인계 C) 뒤에 서버 함수로.
--    Supabase 는 새 표에 anon 권한을 기본으로 주므로 아래 revoke 를 빼면 안 된다.
--
-- 데이터는 이 파일에 없다 (실명). 기수 마감 때 시트 탭을 읽어 넣는다 — NEXT_TASKS.md '기수 결과'.

create table if not exists public.cohort_results (
  cohort_id   text not null references public.cohorts(id) on delete restrict,
  member_id   uuid not null references public.members(id) on delete cascade,
  outcome     text not null check (outcome in ('수료', '미수료', '하차', '미확인')),
  mark        text,          -- 시트 '수료' 칸 원문 (O / △ / X). 하차 · 미확인은 비움
  source      text not null check (source in ('수료자탭', '출석부', '하차탭', '없음')),
  note        text,          -- 그 탭의 A열(.note) 원문
  credited    int,           -- 기록할 때의 DB 계산(v_completion_status) — 탭 판정과 견주는 용도
  db_verdict  text,
  recorded_at timestamptz not null default now(),
  primary key (cohort_id, member_id)
);

alter table public.cohort_results enable row level security;
revoke all on public.cohort_results from anon, authenticated;
grant all on public.cohort_results to service_role;

-- 확인 — 둘 다 false 여야 한다
select has_table_privilege('anon', 'public.cohort_results', 'select')          as anon_읽기,
       has_table_privilege('authenticated', 'public.cohort_results', 'select') as authenticated_읽기;
