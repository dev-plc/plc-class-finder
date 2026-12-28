-- 끝난 기수의 김밥 신청 보관
--
-- 왜 따로 두나: kimbap_signups 는 시트('김밥' 탭)의 사본이라 정오 동기화가 활성 기수의 줄을
-- 매일 전부 다시 쓴다. 다음 기수를 받으려고 '교육및김밥' 탭을 비우면 그날 정오에 지난 신청이
-- 모두 '안 함' 으로 덮인다. 그래서 **시트를 비우기 전에** 여기로 옮겨 적어 둔다.
--
-- 이름 · 조까지 그때 값으로 적는다 — 나중에 조가 바뀌어도 그때 기록으로 남는다.
-- 이름이 들어 있으므로 anon 에는 주지 않는다 (Supabase 는 새 표에 기본으로 권한을 준다).

create table if not exists public.kimbap_archive (
  cohort_id     text not null references public.cohorts(id),
  member_id     uuid not null,
  name          text,
  phone         text,
  team          text,
  member_status text,
  session_label text not null,
  session_date  date,
  applied       boolean not null,
  archived_at   timestamptz not null default now(),
  primary key (cohort_id, member_id, session_label)
);

alter table public.kimbap_archive enable row level security;   -- 정책 없음 = 아무도 못 읽는다
revoke all on public.kimbap_archive from anon, authenticated;
grant all  on public.kimbap_archive to service_role;

-- 활성 기수의 지금 기록을 옮겨 적는다. 두 번 돌려도 먼저 적힌 것을 지키므로,
-- 시트를 비운 뒤 실수로 다시 돌려도 보관한 것이 '안 함' 으로 덮이지 않는다.
insert into public.kimbap_archive
  (cohort_id, member_id, name, phone, team, member_status, session_label, session_date, applied)
select k.cohort_id, k.member_id, m.name, m.phone, m.team, m.status, k.session_label, k.session_date, k.applied
from public.kimbap_signups k
join public.members m on m.id = k.member_id
join public.cohorts c on c.id = k.cohort_id and c.is_active
-- '미배정' 은 다음 기수 참여 예정자다 (2026-12-28 사용자). 폼 기본값 '교리1' 때문에 이번 기수
-- 첫 달 신청으로 세어져 있어 (24명 × 4주) 끝난 기수의 기록에 섞이면 안 된다.
where m.team is distinct from '미배정'
on conflict (cohort_id, member_id, session_label) do nothing;

-- 확인: 두 줄이 같아야 한다
--   select count(*), count(*) filter (where applied) from kimbap_signups k join members m on m.id = k.member_id
--    where k.cohort_id = '3기' and m.team is distinct from '미배정';
--   select count(*), count(*) filter (where applied) from kimbap_archive where cohort_id = '3기';
