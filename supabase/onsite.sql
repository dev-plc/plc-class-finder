-- 온라인 → 현장 참석 (2026-12-28)
--
-- 온라인 조 성도가 현장에 오실 때 어느 조로 가는지, 언제 왔는지.
-- 원본은 시트의 '온라인현장' 탭이고 이 표들은 사본이다 (출결과 같은 원칙).
--   onsite_hosts   사람마다 기억해 둔 현장조 하나. 다음에 오실 때 그대로 뜬다.
--   onsite_visits  날짜마다 한 줄. planned = 사전 연락으로 배정했다(출석부 출력에 나온다) · attended = 오셨다.
--                  출석(O)은 여기가 아니라 attendance 에 그 사람 자리 그대로 적힌다. 온라인조도 바뀌지 않는다.
--
-- 쓰는 길 둘
--   set_onsite_batch  앱 → GAS(시트에 쓴 뒤) → 여기. anon 이 부른다 (set_attendance_batch 와 같다)
--   sync_onsite       정오 · ⟳ 동기화가 시트 탭을 통째로 맞춘다. service_role 만
--
-- 읽기는 anon 에 연다 — 이름 · 조 · 출결과 같은 수준이고 메모 같은 글은 없다.

create table if not exists public.onsite_hosts (
  member_id  uuid primary key references public.members(id) on delete cascade,
  cohort_id  text not null references public.cohorts(id) on delete cascade,
  host_team  text not null check (length(host_team) between 1 and 20),
  updated_at timestamptz not null default now()
);

create table if not exists public.onsite_visits (
  member_id    uuid not null references public.members(id) on delete cascade,
  session_date date not null,
  cohort_id    text not null references public.cohorts(id) on delete cascade,
  host_team    text not null check (length(host_team) between 1 and 20),
  planned      boolean not null default false,
  attended     boolean not null default false,
  updated_at   timestamptz not null default now(),
  primary key (member_id, session_date),
  check (planned or attended)
);
create index if not exists onsite_hosts_cohort  on public.onsite_hosts(cohort_id);
create index if not exists onsite_visits_cohort on public.onsite_visits(cohort_id, session_date);

alter table public.onsite_hosts  enable row level security;
alter table public.onsite_visits enable row level security;
revoke all on public.onsite_hosts, public.onsite_visits from anon, authenticated;
grant select on public.onsite_hosts, public.onsite_visits to anon, authenticated;
grant all    on public.onsite_hosts, public.onsite_visits to service_role;
drop policy if exists onsite_hosts_read on public.onsite_hosts;
create policy onsite_hosts_read on public.onsite_hosts for select using (true);
drop policy if exists onsite_visits_read on public.onsite_visits;
create policy onsite_visits_read on public.onsite_visits for select using (true);

-- 앱에서 저장한 것 — entries: [{"member_id":"…","host":"새A","planned":true,"attended":false}, …]
--   host       기억할 현장조 (비면 기억을 지운다)
--   visit_team 그날 간 조. planned · attended 가 둘 다 false 면 그날 기록을 지운다
create or replace function public.set_onsite_batch(p_session_date date, p_entries jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rec jsonb; v_member uuid; v_cohort text; v_host text; v_team text;
  v_planned boolean; v_attended boolean; v_updated int := 0; v_skipped int := 0;
begin
  if jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) > 200 then
    raise exception 'entries 는 200개까지의 배열이어야 합니다';
  end if;
  for rec in select * from jsonb_array_elements(p_entries) loop
    v_member   := nullif(rec->>'member_id', '')::uuid;
    v_host     := btrim(coalesce(rec->>'host', ''));
    v_team     := btrim(coalesce(rec->>'visit_team', ''));
    v_planned  := coalesce((rec->>'planned')::boolean, false);
    v_attended := coalesce((rec->>'attended')::boolean, false);
    select cohort_id into v_cohort from members where id = v_member;
    -- 없는 사람 · 그 기수에 없는 날 · 그 기수에 없는 조는 받지 않는다
    if v_cohort is null
       or not exists (select 1 from sessions where cohort_id = v_cohort and session_date = p_session_date)
       or (v_host <> '' and not exists (select 1 from members where cohort_id = v_cohort and team = v_host))
       or ((v_planned or v_attended) and not exists (select 1 from members where cohort_id = v_cohort and team = v_team)) then
      v_skipped := v_skipped + 1; continue;
    end if;

    if v_host = '' then
      delete from onsite_hosts where member_id = v_member;
    else
      insert into onsite_hosts (member_id, cohort_id, host_team) values (v_member, v_cohort, v_host)
      on conflict (member_id) do update set host_team = excluded.host_team, cohort_id = excluded.cohort_id, updated_at = now();
    end if;

    if v_planned or v_attended then
      insert into onsite_visits (member_id, session_date, cohort_id, host_team, planned, attended)
      values (v_member, p_session_date, v_cohort, v_team, v_planned, v_attended)
      on conflict (member_id, session_date) do update
        set host_team = excluded.host_team, planned = excluded.planned, attended = excluded.attended, updated_at = now();
    else
      delete from onsite_visits where member_id = v_member and session_date = p_session_date;
    end if;
    v_updated := v_updated + 1;
  end loop;
  return jsonb_build_object('updated', v_updated, 'skipped', v_skipped);
end $$;

-- 시트 탭을 통째로 맞춘다 — 탭에서 손으로 고치거나 지운 것이 여기로 온다.
-- p_read_at 뒤에 앱이 저장한 줄은 건드리지 않는다 (동기화는 몇 분 전에 읽은 시트를 들고 있다).
create or replace function public.sync_onsite(p_cohort_id text, p_read_at timestamptz, p_hosts jsonb, p_visits jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_h int; v_v int; v_dh int; v_dv int;
begin
  delete from onsite_hosts h where h.cohort_id = p_cohort_id and h.updated_at < p_read_at
    and not exists (select 1 from jsonb_array_elements(p_hosts) x where (x->>'member_id')::uuid = h.member_id);
  get diagnostics v_dh = row_count;
  delete from onsite_visits v where v.cohort_id = p_cohort_id and v.updated_at < p_read_at
    and not exists (select 1 from jsonb_array_elements(p_visits) x
                    where (x->>'member_id')::uuid = v.member_id and (x->>'session_date')::date = v.session_date);
  get diagnostics v_dv = row_count;

  insert into onsite_hosts as h (member_id, cohort_id, host_team, updated_at)
  select m.id, p_cohort_id, x->>'host_team', p_read_at
  from jsonb_array_elements(p_hosts) x join members m on m.id = (x->>'member_id')::uuid and m.cohort_id = p_cohort_id
  on conflict (member_id) do update set host_team = excluded.host_team, cohort_id = excluded.cohort_id, updated_at = excluded.updated_at
    where h.updated_at < p_read_at and h.host_team is distinct from excluded.host_team;
  get diagnostics v_h = row_count;

  insert into onsite_visits as v (member_id, session_date, cohort_id, host_team, planned, attended, updated_at)
  select m.id, (x->>'session_date')::date, p_cohort_id, x->>'host_team', (x->>'planned')::boolean, (x->>'attended')::boolean, p_read_at
  from jsonb_array_elements(p_visits) x join members m on m.id = (x->>'member_id')::uuid and m.cohort_id = p_cohort_id
  on conflict (member_id, session_date) do update
    set host_team = excluded.host_team, planned = excluded.planned, attended = excluded.attended, updated_at = excluded.updated_at
    where v.updated_at < p_read_at
      and (v.host_team, v.planned, v.attended) is distinct from (excluded.host_team, excluded.planned, excluded.attended);
  get diagnostics v_v = row_count;
  return jsonb_build_object('hosts', v_h, 'visits', v_v, 'removed', v_dh + v_dv);
end $$;

revoke all on function public.set_onsite_batch(date, jsonb) from public;
grant execute on function public.set_onsite_batch(date, jsonb) to anon, authenticated, service_role;
revoke all on function public.sync_onsite(text, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sync_onsite(text, timestamptz, jsonb, jsonb) to service_role;

-- 확인 — true, false, true, false 여야 한다
select has_table_privilege('anon', 'public.onsite_visits', 'select')  as anon_읽기,
       has_table_privilege('anon', 'public.onsite_visits', 'insert')  as anon_직접쓰기,
       has_function_privilege('anon', 'public.set_onsite_batch(date, jsonb)', 'execute') as anon_저장함수,
       has_function_privilege('anon', 'public.sync_onsite(text, timestamptz, jsonb, jsonb)', 'execute') as anon_동기화함수;
