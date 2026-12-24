-- 기수 결과 조회용 뷰 — 관리자 화면 '기수 결과' 탭이 읽는다 (2026-12-24, v138)
--
-- 왜 뷰인가
--   cohort_results 의 note 에는 하차 사유 · 건강 · 가족 같은 메모가 있어 표는 계속 잠가 둔다
--   (supabase/cohort_results.sql). 관리자 로그인은 아직 접근 제어가 아니므로(README '알아 둘 것')
--   관리자 화면이 읽는 것은 곧 공개 키로 누구나 읽는 것이다. 그래서 메모를 뺀 열만 이 뷰로 연다.
--   사용자 결정 (2026-12-24): '메모 없이 지금' — 하차 구분은 공개, 메모는 관리자 로그인(인수인계 C) 뒤.
--
-- 무엇이 새로 공개되는가
--   수료 여부는 이미 공개였다 (members.completion · status 가 anon 에 열려 있다).
--   새로 보이는 것은 outcome 의 '하차' · '미확인' 구분과 source 뿐이다.
--   이름 · 뒤 4자리 · 조 · 역할은 members 에서 이미 공개인 열만 가져온다.
--
-- ⚠️ 이 뷰에 note · credited · db_verdict 를 넣지 않는다.
--    뷰는 만든 사람 권한으로 돌아 표의 잠금을 건너뛴다 — 여기에 넣는 열은 전부 공개가 된다.
--    members 에서 새 열을 가져올 때도 lock_member_columns.sql 의 공개 열인지 먼저 본다.

create or replace view public.v_cohort_results as
select r.cohort_id,
       r.member_id,
       m.name,
       m.phone,          -- 뒤 4자리 (전체 번호는 full_phone, 잠겨 있다)
       m.team,
       m.role,
       r.outcome,        -- 수료 / 미수료 / 하차 / 미확인
       r.mark,           -- 시트 '수료' 칸 원문 (O / △ / X)
       r.source,         -- 수료자탭 / 출석부 / 하차탭 / 없음
       r.recorded_at
from public.cohort_results r
join public.members m on m.id = r.member_id;

comment on view public.v_cohort_results is
  '기수 결과 (메모 없음). 공개 키로 읽힌다 — note 는 cohort_results 에만 있고 잠겨 있다.';

-- Supabase 는 새 뷰에도 anon 권한을 통째로 준다. 읽기만 남긴다.
revoke all on public.v_cohort_results from anon, authenticated;
grant select on public.v_cohort_results to anon, authenticated;

-- 확인 — 첫째는 true, 둘째 · 셋째는 false 여야 한다
select has_table_privilege('anon', 'public.v_cohort_results', 'select') as 뷰_읽기,
       has_table_privilege('anon', 'public.v_cohort_results', 'insert') as 뷰_쓰기,
       has_table_privilege('anon', 'public.cohort_results', 'select')   as 표_읽기;
