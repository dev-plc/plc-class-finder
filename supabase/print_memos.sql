-- 출석부 출력에 넣는 메모 (2026-12-28 · 앱 v149)
--
-- 관리자 화면 → 출석부 출력 → '메모 넣기' 의 원본. 전에는 쓴 사람의 브라우저(localStorage)에만 있어
-- 다른 기기 · 다른 관리자에게 보이지 않았다. 튜터에게 하는 말에는 사람 이야기가 섞일 수 있어
-- **관리자만** 읽고 쓴다 — 막는 것은 아래 정책의 is_admin() 이다 (supabase/admin_auth.sql 이 먼저 있어야 한다).
--
-- Supabase Dashboard → SQL Editor 에서 실행. 여러 번 실행해도 된다.

create table if not exists public.print_memos (
  id           uuid primary key default gen_random_uuid(),
  cohort_id    text not null references public.cohorts(id) on delete cascade,
  session_date date not null,
  body         text not null check (length(body) <= 300 and btrim(body) <> ''),
  place        text not null check (place in ('note', 'tutor')),     -- 맨 아래 특이사항 · 튜터 줄 메모칸
  teams        text[] not null check (cardinality(teams) between 1 and 100),
  -- now() 는 한 번에 넣은 줄이 모두 같아 차례를 잃는다
  created_at   timestamptz not null default clock_timestamp(),
  updated_at   timestamptz not null default clock_timestamp(),
  -- 같은 글을 같은 곳에 또 넣으면 새로 만들지 않고 조만 더한다 (admin.js). 둘이 동시에 눌러도 그렇게
  unique (cohort_id, session_date, place, body)
);

-- 화면은 읽어 온 updated_at 을 조건으로 붙여 고치고 지운다. 그 사이 다른 관리자가 고쳤으면 한 줄도 안 걸려
-- 말없이 덮지 않는다. 그래서 이 값은 DB 가 찍는다
create or replace function public.print_memos_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists print_memos_touch on public.print_memos;
create trigger print_memos_touch before insert or update on public.print_memos
  for each row execute function public.print_memos_touch();
revoke all on function public.print_memos_touch() from public, anon, authenticated;

-- Supabase 는 새 표를 anon 에도 열어 준다. 전부 거두고 로그인한 사람에게만, 그중 관리자에게만.
alter table public.print_memos enable row level security;
revoke all on public.print_memos from anon, authenticated;
grant select, insert, update, delete on public.print_memos to authenticated;
drop policy if exists "관리자만" on public.print_memos;
create policy "관리자만" on public.print_memos for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- 확인 — false · true 여야 한다
select has_table_privilege('anon', 'public.print_memos', 'select, insert, update, delete') as anon_권한,
       (select relrowsecurity from pg_class where oid = 'public.print_memos'::regclass)    as 줄단위_잠금;
