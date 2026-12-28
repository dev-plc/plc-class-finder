-- 김밥 월 신청 — 신청 기간 · 안내 메모 · 조별 제출 기록 · 앱 저장을 DB 사본에 바로 넣는 함수
--
-- Supabase Dashboard → SQL Editor 에서 실행. 여러 번 실행해도 된다. 먼저 admin_auth.sql(is_admin) 이 있어야 한다.
--
-- 신청의 원본은 시트('교육및김밥' 탭)다. 앱은 GAS(doPost, v43~)로만 보내고, GAS 가 시트에
-- 쓴 뒤 여기 set_kimbap_batch 로 사본을 맞춘다. 정오 동기화가 '김밥' 탭을 읽어 같은 값으로 다시 맞춘다.
-- 신청 기간과 안내 메모는 시트에 원본이 없다 — 관리자 화면이 여기에 바로 쓴다 (is_admin 이 막는다).
--
-- 신청 기간은 여기(kimbap_window_at) 한 곳에서만 정한다. 앱 화면과 GAS 가 둘 다
-- v_kimbap_window 를 읽는다 — 각자 달력을 계산하면 화면은 열렸는데 저장은 거절되는 날이 생긴다.
--
--   받을 주   그 달 수업 전부 (휴강 빼고). 관리자가 '첫 2주만' 처럼 줄일 수 있다
--   여는 날   받을 첫 주의 앞 수업 날 — 한 달 전체면 그 전 달 마지막 수업 날이다
--   닫는 날   받을 첫 주 3일 전 밤 — 일요일 수업이면 목요일 밤
--   대상 달   받을 첫 주가 아직 오지 않은 가장 가까운 달. 한 번에 한 달만 받는다
--
-- 나머지 주를 나중에 받으려면 관리자가 그 달의 '받을 주' 를 남은 주로 바꾸면 된다. 그러면 그 달이 다시 대상이 된다.

-- ===================================================================
-- 1. 표
-- ===================================================================
create table if not exists public.kimbap_windows (
  cohort_id   text references public.cohorts(id) on delete cascade not null,
  month       date not null,                       -- 그 달 1일
  state       text not null default 'auto' check (state in ('auto', 'open', 'closed')),
  weeks       date[],                              -- 받을 주. 비어 있으면 그 달 전부
  closes_on   date,                                -- 비어 있으면 기본 (받을 첫 주 3일 전)
  updated_at  timestamptz not null default now(),
  primary key (cohort_id, month)
);

-- 조가 '냈는지'. 신청자가 한 명도 없는 조도 낸 것이다 — 신청 기록만 보면
-- '아무도 안 먹는 조' 와 '아직 안 낸 조' 를 가릴 수 없다.
create table if not exists public.kimbap_submissions (
  cohort_id     text references public.cohorts(id) on delete cascade not null,
  month         date not null,
  team          text not null,
  weeks         date[] not null default '{}',      -- 어느 주까지 냈나. 나머지 주를 다시 받으면 또 내야 한다
  applied_count int  not null default 0,
  by_admin      boolean not null default false,
  submitted_at  timestamptz not null default now(),
  primary key (cohort_id, month, team)
);

-- 튜터 화면에 띄우는 안내 (계좌 등). 달이 바뀌어도 지울 때까지 남는다.
create table if not exists public.kimbap_notices (
  id          uuid primary key default gen_random_uuid(),
  body        text not null check (length(body) <= 300 and btrim(body) <> ''),
  created_at  timestamptz not null default clock_timestamp(),
  updated_at  timestamptz not null default clock_timestamp()
);

-- 고친 때는 DB 가 찍는다. 화면은 읽어 온 updated_at 을 조건으로 붙여 고친다 — 다른 관리자가 먼저 고쳤으면 안 걸린다.
create or replace function public.kimbap_notices_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists kimbap_notices_touch on public.kimbap_notices;
create trigger kimbap_notices_touch before insert or update on public.kimbap_notices
  for each row execute function public.kimbap_notices_touch();
revoke all on function public.kimbap_notices_touch() from public, anon, authenticated;

alter table public.kimbap_windows     enable row level security;
alter table public.kimbap_submissions enable row level security;
alter table public.kimbap_notices     enable row level security;

-- Supabase 는 새 표에 anon 권한을 기본으로 준다. 거두고 필요한 것만 준다.
revoke all on public.kimbap_windows     from anon, authenticated;   -- 아래 뷰로만 읽고 함수로만 쓴다
revoke all on public.kimbap_submissions from anon, authenticated;
revoke all on public.kimbap_notices     from anon, authenticated;
grant select on public.kimbap_submissions to anon, authenticated;   -- 조 이름과 몇 명인지만 있다
grant select, insert, update, delete on public.kimbap_notices to authenticated;
grant all on public.kimbap_windows, public.kimbap_submissions, public.kimbap_notices to service_role;

drop policy if exists "public read kimbap submissions" on public.kimbap_submissions;
create policy "public read kimbap submissions" on public.kimbap_submissions for select using (true);
drop policy if exists "관리자만" on public.kimbap_notices;
create policy "관리자만" on public.kimbap_notices for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ===================================================================
-- 2. 신청 기간 — 달마다 한 줄. 날짜를 인자로 받는 것은 시험하려고다. 화면과 GAS 는 아래 뷰만 읽는다.
-- ===================================================================
create or replace function public.kimbap_window_at(p_today date)
returns table (cohort_id text, month date, weeks date[], partial boolean, opens_on date,
               closes_on date, state text, is_target boolean, is_open boolean, today date)
language sql
stable
security definer      -- kimbap_windows 는 anon 이 못 읽는다. 뷰 안의 함수는 부르는 사람 권한으로 돈다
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
  x as (
    select c.id, s.m, w.state, w.closes_on,
           array_agg(s.d order by s.d) every_week,
           array_agg(s.d order by s.d) filter (where s.d = any (w.weeks)) picked   -- 일정에서 빠진 날짜는 버린다
    from s cross join c
    left join kimbap_windows w on w.cohort_id = c.id and w.month = s.m
    group by c.id, s.m, w.state, w.closes_on
  ),
  y as (
    select x.id, x.m, coalesce(x.state, 'auto') st, coalesce(x.picked, x.every_week) wk,
           x.picked is not null and x.picked <> x.every_week part, x.closes_on
    from x
  ),
  z as (
    select y.*, (select max(d) from s where d < y.wk[1]) opens,
           coalesce(y.closes_on, y.wk[1] - 3) closes,
           y.m = (select min(t.m) from y t where t.wk[1] > p_today) target
    from y
  )
  select id, m, wk, part, opens, closes, st, coalesce(target, false),
         coalesce(target, false) and case st
           when 'closed' then false
           when 'open'   then p_today <= closes
           -- 기수 첫 달은 앞 수업이 없어 저절로 열리지 않는다 (교육신청 폼으로 받는다)
           else opens is not null and p_today between opens and closes
         end,
         p_today
  from z order by m
$$;

create or replace view public.v_kimbap_window as
  select * from public.kimbap_window_at((now() at time zone 'Asia/Seoul')::date);

-- 안내 메모는 신청을 받는 동안에만 튜터에게 보인다. 튜터 화면은 로그인이 없으므로 그동안은 누구나 읽을 수 있다.
create or replace view public.v_kimbap_notices as
  select id, body, created_at from public.kimbap_notices
  where exists (select 1 from public.v_kimbap_window where is_open);

revoke all on function public.kimbap_window_at(date) from public;
grant execute on function public.kimbap_window_at(date) to anon, authenticated, service_role;   -- 날짜만 돌려준다
revoke all on public.v_kimbap_window, public.v_kimbap_notices from anon, authenticated;
grant select on public.v_kimbap_window, public.v_kimbap_notices to anon, authenticated, service_role;

-- ===================================================================
-- 3. 관리자가 열고 닫는다 (관리자 화면이 자기 토큰으로 바로 부른다)
--    p_state     'auto' · 'open' · 'closed'  — null 이면 그대로
--    p_weeks     받을 주. null 이면 그대로. 바꾸면 마감은 p_closes_on 이 없는 한 기본으로 돌아간다
--    p_closes_on 마감 날. null 이면 그대로 — 다만 이미 지난 마감으로 '지금 열기' 를 누르면
--                받을 첫 주 전날까지로 잡는다 (안 그러면 눌러도 안 열린다)
-- ===================================================================
create or replace function public.set_kimbap_window(
  p_month date, p_state text default null, p_weeks date[] default null, p_closes_on date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  w       record;
  v_mon   text;
  v_all   date[];
  v_weeks date[];
  v_state text;
  v_close date;
  v_first date;
begin
  if not is_admin() then
    raise exception '관리자만 바꿀 수 있습니다' using errcode = '42501';
  end if;
  if p_state is not null and p_state not in ('auto', 'open', 'closed') then
    raise exception '허용되지 않는 상태: %', p_state;
  end if;
  select * into w from v_kimbap_window v where v.month = p_month;
  if not found then
    raise exception '그 달에는 수업이 없습니다';
  end if;
  v_mon := extract(month from w.month)::int || '월';
  select array_agg(s.session_date order by s.session_date) into v_all from sessions s
   where s.cohort_id = w.cohort_id and coalesce(s.label_norm, '') not like '휴강%'
     and date_trunc('month', s.session_date)::date = w.month;

  v_weeks := w.weeks;
  v_close := (select k.closes_on from kimbap_windows k where k.cohort_id = w.cohort_id and k.month = w.month);
  if p_weeks is not null then
    select array_agg(d order by d) into v_weeks from unnest(v_all) d where d = any (p_weeks);
    if v_weeks is null then raise exception '받을 주를 하나 이상 골라 주세요'; end if;
    if v_weeks <> w.weeks then v_close := null; end if;
  end if;
  v_first := v_weeks[1];
  if v_first <= w.today then
    raise exception '%은 이미 지난 수업입니다. 앞으로 있을 주만 골라 주세요', to_char(v_first, 'FMMM/FMDD');
  end if;
  v_state := coalesce(p_state, w.state);
  if p_state = 'open' and exists (select 1 from v_kimbap_window v where v.is_target and v.month < w.month) then
    raise exception '앞 달 신청이 먼저입니다. % 신청은 그 뒤에 열립니다', v_mon;
  end if;

  if p_closes_on is not null then
    if p_closes_on < w.today or p_closes_on >= v_first then
      raise exception '마감은 오늘부터 % 사이여야 합니다', to_char(v_first - 1, 'FMMM/FMDD');
    end if;
    v_close := p_closes_on;
  end if;
  if v_state = 'open' and coalesce(v_close, v_first - 3) < w.today then v_close := v_first - 1; end if;
  if v_close = v_first - 3 then v_close := null; end if;       -- 기본과 같으면 적지 않는다

  insert into kimbap_windows (cohort_id, month, state, weeks, closes_on)
  values (w.cohort_id, w.month, v_state, nullif(v_weeks, v_all), v_close)
  on conflict (cohort_id, month)
  do update set state = excluded.state, weeks = excluded.weeks, closes_on = excluded.closes_on, updated_at = now();

  return (select to_jsonb(v) from v_kimbap_window v where v.month = p_month);
end;
$$;

-- ===================================================================
-- 4. 신청 사본을 맞춘다 (GAS 가 시트에 쓴 뒤 부른다)
--    p_entries [{"member_id":"…","session_date":"2027-01-03","applied":true}, …]
--    p_team    조 이름. 있으면 '이 조가 냈다' 고 적는다. 한 사람만 고칠 때는 null
--
--    관리자 토큰으로 부르면 아무 때나 · 아무 주나 된다. 아니면(튜터) 지금 열린 달의 받을 주만 받는다.
-- ===================================================================
create or replace function public.set_kimbap_batch(p_month date, p_entries jsonb, p_team text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin   boolean := is_admin();
  v_cohort  text;
  v_month   date := date_trunc('month', p_month)::date;
  v_weeks   date[];
  v_updated int := 0;
  v_count   int := null;
begin
  if jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'entries 는 배열이어야 합니다';
  end if;
  if jsonb_array_length(p_entries) > 1000 then
    raise exception '한 번에 보낼 수 있는 수를 넘었습니다';
  end if;
  select v.cohort_id, v.weeks into v_cohort, v_weeks from v_kimbap_window v
   where v.month = v_month and (v.is_open or v_admin);
  if v_cohort is null then
    raise exception '지금은 그 달 김밥 신청 기간이 아닙니다';
  end if;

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
    and (v_admin or s.session_date = any (v_weeks))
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
      and k.applied and k.session_date = any (v_weeks) and k.session_label not like '휴강%';
    insert into kimbap_submissions as p (cohort_id, month, team, weeks, applied_count, by_admin)
    values (v_cohort, v_month, p_team, v_weeks, v_count, v_admin)
    on conflict (cohort_id, month, team)
    do update set weeks = (select array_agg(distinct d order by d) from unnest(p.weeks || excluded.weeks) d),
                  applied_count = excluded.applied_count, by_admin = excluded.by_admin, submitted_at = now();
  end if;

  return jsonb_build_object('ok', true, 'updated', v_updated, 'team_count', v_count);
end;
$$;

revoke all on function public.set_kimbap_window(date, text, date[], date) from public, anon;
grant execute on function public.set_kimbap_window(date, text, date[], date) to authenticated, service_role;
-- anon 에게 여는 까닭은 set_attendance_batch 와 같다 — 튜터 저장은 GAS 가 anon 키로 부른다.
-- 신청을 받는 동안 · 받는 주만 바꿀 수 있고, 사본이라 정오 동기화가 시트 값으로 되돌린다.
revoke all on function public.set_kimbap_batch(date, jsonb, text) from public;
grant execute on function public.set_kimbap_batch(date, jsonb, text) to anon, authenticated, service_role;

-- 확인: 달마다 받을 주 · 여는 날 · 닫는 날. 아래 넷은 전부 false 여야 한다
select has_table_privilege('anon', 'public.kimbap_windows', 'select, insert, update, delete')  as anon_기간,
       has_table_privilege('anon', 'public.kimbap_notices', 'select, insert, update, delete')  as anon_메모,
       has_table_privilege('anon', 'public.kimbap_submissions', 'insert, update, delete')      as anon_제출_쓰기,
       has_function_privilege('anon', 'public.set_kimbap_window(date, text, date[], date)', 'execute') as anon_열기;
