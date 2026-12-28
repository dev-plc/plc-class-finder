-- ⚠️ 만드는 중 (2026-12-28) — 아직 실행하지 않는다. DB 에는 없다.
--    받을 주 고르기 · 안내 메모 · 관리자 확인이 더 들어간다. 다 되면 이 세 줄을 지운다.
--
-- 김밥 월 신청 — 신청 기간 · 조별 제출 기록 · 앱 저장을 DB 사본에 바로 넣는 함수
--
-- 신청의 원본은 시트('교육및김밥' 탭)다. 앱은 GAS(doPost, v42~)로만 보내고, GAS 가 시트에
-- 쓴 뒤 여기 함수로 사본을 맞춘다. 정오 동기화가 '김밥' 탭을 읽어 같은 값으로 다시 맞춘다.
--
-- 신청 기간은 여기(kimbap_window_at) 한 곳에서만 정한다. 앱 화면과 GAS 가 둘 다
-- v_kimbap_window 를 읽는다 — 각자 달력을 계산하면 화면은 열렸는데 저장은 거절되는 날이 생긴다.
--
--   대상 달   첫 수업이 아직 오지 않은 가장 가까운 달 (휴강은 수업으로 세지 않는다)
--   여는 날   그 전 마지막 수업 날
--   닫는 날   대상 달 첫 수업 3일 전 밤 — 일요일 수업이면 목요일 밤
--
-- 관리자가 '지금 열기 · 지금 닫기 · 마감 바꾸기' 를 누르면 kimbap_windows 에 그 달 것만 남는다.
-- 다음 달이 되면 새 달에는 기록이 없으므로 저절로 '자동' 으로 돌아간다.

-- ===================================================================
-- 1. 표
-- ===================================================================
create table if not exists public.kimbap_windows (
  cohort_id   text references public.cohorts(id) on delete cascade not null,
  month       date not null,                       -- 그 달 1일
  state       text not null default 'auto' check (state in ('auto', 'open', 'closed')),
  closes_on   date,                                -- 비어 있으면 기본 (첫 수업 3일 전)
  updated_at  timestamptz not null default now(),
  primary key (cohort_id, month)
);

-- 조가 '냈는지'. 신청자가 한 명도 없는 조도 낸 것이다 — 신청 기록만 보면
-- '아무도 안 먹는 조' 와 '아직 안 낸 조' 를 가릴 수 없다.
create table if not exists public.kimbap_submissions (
  cohort_id     text references public.cohorts(id) on delete cascade not null,
  month         date not null,
  team          text not null,
  applied_count int  not null default 0,
  by_admin      boolean not null default false,
  submitted_at  timestamptz not null default now(),
  primary key (cohort_id, month, team)
);

alter table public.kimbap_windows     enable row level security;
alter table public.kimbap_submissions enable row level security;

drop policy if exists "public read kimbap windows" on public.kimbap_windows;
create policy "public read kimbap windows" on public.kimbap_windows for select using (true);
drop policy if exists "public read kimbap submissions" on public.kimbap_submissions;
create policy "public read kimbap submissions" on public.kimbap_submissions for select using (true);

-- Supabase 는 새 표에 anon 권한을 기본으로 준다. 거두고 읽기만 준다.
revoke all on public.kimbap_windows     from anon, authenticated;
revoke all on public.kimbap_submissions from anon, authenticated;
grant select on public.kimbap_windows     to anon, authenticated;
grant select on public.kimbap_submissions to anon, authenticated;
grant all    on public.kimbap_windows     to service_role;
grant all    on public.kimbap_submissions to service_role;

-- ===================================================================
-- 2. 신청 기간
--    날짜를 인자로 받는 것은 시험하려고다. 화면과 GAS 는 아래 뷰만 읽는다.
-- ===================================================================
create or replace function public.kimbap_window_at(p_today date)
returns table (cohort_id text, month date, first_session date, opens_on date,
               closes_on date, state text, is_open boolean, today date)
language sql
stable
set search_path = public
as $$
  with c as (
    select id from cohorts where is_active
    order by started_at desc nulls last limit 1
  ),
  s as (
    select s.session_date d, date_trunc('month', s.session_date)::date m
    from sessions s join c on c.id = s.cohort_id
    where coalesce(s.label_norm, '') not like '휴강%'
  ),
  t as (                                   -- 대상 달
    select m, min(d) first_d from s group by m having min(d) > p_today order by m limit 1
  ),
  x as (
    select c.id, t.m, t.first_d,
           (select max(d) from s where d < t.first_d) opens,
           coalesce(w.closes_on, t.first_d - 3) closes,
           coalesce(w.state, 'auto') st
    from c cross join t
    left join kimbap_windows w on w.cohort_id = c.id and w.month = t.m
  )
  select id, m, first_d, opens, closes, st,
         case st
           when 'closed' then false
           when 'open'   then p_today <= closes
           -- 기수 첫 달은 앞 수업이 없어 저절로 열리지 않는다 (교육신청 폼으로 받는다)
           else opens is not null and p_today between opens and closes
         end,
         p_today
  from x
$$;

create or replace view public.v_kimbap_window as
  select * from public.kimbap_window_at((now() at time zone 'Asia/Seoul')::date);

revoke all on function public.kimbap_window_at(date) from public;
grant execute on function public.kimbap_window_at(date) to anon, authenticated, service_role;
revoke all on public.v_kimbap_window from anon, authenticated;
grant select on public.v_kimbap_window to anon, authenticated, service_role;

-- ===================================================================
-- 3. 관리자가 열고 닫는다 (GAS 가 부른다)
--    p_state     'open' · 'closed' · 'auto' · null(그대로)
--    p_closes_on 마감 날. null 이면 그대로 — 다만 이미 지난 마감으로 '열기' 를 누르면
--                첫 수업 전날까지로 잡는다 (안 그러면 눌러도 안 열린다)
-- ===================================================================
create or replace function public.set_kimbap_window(
  p_month date, p_state text default null, p_closes_on date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  w record;
  v_state text;
  v_closes date;
begin
  select * into w from v_kimbap_window;
  if w.month is null then
    raise exception '신청받을 다음 달 수업 일정이 없습니다';
  end if;
  if p_month is distinct from w.month then
    raise exception '지금 신청받을 수 있는 달은 %월입니다', extract(month from w.month)::int;
  end if;
  if p_state is not null and p_state not in ('auto', 'open', 'closed') then
    raise exception '허용되지 않는 상태: %', p_state;
  end if;
  if p_closes_on is not null and (p_closes_on < w.today or p_closes_on >= w.first_session) then
    raise exception '마감은 오늘부터 첫 수업 전날(%) 사이여야 합니다', to_char(w.first_session - 1, 'MM/DD');
  end if;

  v_state  := coalesce(p_state, w.state);
  v_closes := p_closes_on;
  if v_closes is null then
    select closes_on into v_closes from kimbap_windows
     where cohort_id = w.cohort_id and month = w.month;
    if v_state = 'open' and coalesce(v_closes, w.first_session - 3) < w.today then
      v_closes := w.first_session - 1;
    end if;
  end if;

  insert into kimbap_windows (cohort_id, month, state, closes_on)
  values (w.cohort_id, w.month, v_state, v_closes)
  on conflict (cohort_id, month)
  do update set state = excluded.state, closes_on = excluded.closes_on, updated_at = now();

  return (select to_jsonb(v) from v_kimbap_window v);
end;
$$;

-- ===================================================================
-- 4. 신청 사본을 맞춘다 (GAS 가 시트에 쓴 뒤 부른다)
--    p_entries [{"member_id":"…","session_date":"2027-01-03","applied":true}, …]
--    p_team    조 이름. 있으면 '이 조가 냈다' 고 적는다. 한 사람만 고칠 때는 null
-- ===================================================================
create or replace function public.set_kimbap_batch(
  p_month date, p_entries jsonb, p_team text default null, p_by_admin boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cohort  text;
  v_month   date := date_trunc('month', p_month)::date;
  v_updated int := 0;
  v_count   int := null;
begin
  if jsonb_typeof(p_entries) <> 'array' then
    raise exception 'entries 는 배열이어야 합니다';
  end if;
  if jsonb_array_length(p_entries) > 1000 then
    raise exception '한 번에 보낼 수 있는 수를 넘었습니다';
  end if;
  select id into v_cohort from cohorts where is_active order by started_at desc nulls last limit 1;

  -- 지금 기수 사람 · 그 기수에 실제로 있는 그 달 수업만 받는다. 이름표는 sessions 것을 쓴다
  -- (동기화가 쓰는 이름과 같아야 (member_id, session_label) 로 같은 행을 고친다).
  insert into kimbap_signups (cohort_id, member_id, session_label, session_date, applied, updated_at)
  select distinct on (m.id, s.label_norm)
         v_cohort, m.id, s.label_norm, s.session_date, (e ->> 'applied')::boolean, now()
  from jsonb_array_elements(p_entries) e
  join members  m on m.id = (e ->> 'member_id')::uuid and m.cohort_id = v_cohort
  join sessions s on s.cohort_id = v_cohort and s.session_date = (e ->> 'session_date')::date
  where s.label_norm is not null
    and date_trunc('month', s.session_date)::date = v_month
    and (e ->> 'applied') in ('true', 'false')
  on conflict (member_id, session_label)
  do update set applied = excluded.applied, session_date = excluded.session_date, updated_at = now();
  get diagnostics v_updated = row_count;

  if nullif(btrim(coalesce(p_team, '')), '') is not null then
    if not exists (select 1 from members where cohort_id = v_cohort and team = p_team and status = 'active') then
      raise exception '지금 기수에 없는 조입니다';
    end if;
    select count(distinct k.member_id) into v_count
    from kimbap_signups k join members m on m.id = k.member_id
    where m.cohort_id = v_cohort and m.team = p_team and m.status = 'active'
      and k.applied and date_trunc('month', k.session_date)::date = v_month
      and k.session_label not like '휴강%';
    insert into kimbap_submissions (cohort_id, month, team, applied_count, by_admin)
    values (v_cohort, v_month, p_team, v_count, coalesce(p_by_admin, false))
    on conflict (cohort_id, month, team)
    do update set applied_count = excluded.applied_count, by_admin = excluded.by_admin, submitted_at = now();
  end if;

  return jsonb_build_object('ok', true, 'updated', v_updated, 'team_count', v_count);
end;
$$;

-- anon 에게 여는 까닭은 set_attendance_batch 와 같다 — GAS 가 anon 키로 부른다.
-- 사본이라 정오 동기화가 시트 값으로 되돌린다. 묶음 C · D 에서 GAS 를 service 키로 옮길 때 같이 거둔다.
revoke all on function public.set_kimbap_window(date, text, date) from public;
revoke all on function public.set_kimbap_batch(date, jsonb, text, boolean) from public;
grant execute on function public.set_kimbap_window(date, text, date) to anon, authenticated, service_role;
grant execute on function public.set_kimbap_batch(date, jsonb, text, boolean) to anon, authenticated, service_role;

-- 확인: 열린 달 · 여는 날 · 닫는 날
--   select * from v_kimbap_window;
