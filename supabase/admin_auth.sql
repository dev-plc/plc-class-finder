-- 관리자 확인 — DB 가 '이 요청이 관리자의 것인가' 를 안다
--
-- Supabase Dashboard → SQL Editor 에서 실행. 여러 번 실행해도 된다.
--
-- 이 파일만으로는 **아무것도 안 막힌다.** 확인하는 함수를 만들 뿐이고, 실제로 막는 것은
-- 이 함수를 보는 쪽(기수 결과 메모 · 김밥 기간과 메모 · ⟳)이 하나씩 붙을 때다.
--
-- 관리자 표시는 계정의 app_metadata 에 둔다: { "plc_admin": true }
--   · 사용자가 스스로 바꿀 수 없는 칸이다 (user_metadata 는 바꿀 수 있다 — 쓰지 않는다)
--   · DG 와 같은 방식이다 (dg_admin). 로그인 방법이 바뀌어도(구글 등) 그대로 쓴다
--   · 토큰에 실린 값이 아니라 **지금 표의 값**을 본다. 표시를 떼면 곧바로 관리자가 아니다
--     (토큰은 한 시간 살아 있다)

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select u.raw_app_meta_data -> 'plc_admin' = 'true'::jsonb
      from auth.users u
     where u.id = auth.uid()
       and u.deleted_at is null
       and (u.banned_until is null or u.banned_until < now())
  ), false);
$$;

-- Supabase 는 새 함수의 실행 권한을 anon 에도 준다. 로그인한 사람만 물을 수 있게 한다.
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- 확인 — false · true 여야 한다
select has_function_privilege('anon', 'public.is_admin()', 'execute')          as anon_실행,
       has_function_privilege('authenticated', 'public.is_admin()', 'execute') as 로그인_실행;


-- ---------------------------------------------------------------------------
-- 관리자 한 명 더하기 (계정마다 한 번)
--
--   1. Authentication → Users → Add user → Create new user
--        Email = 관리자 메일 · Password = 직접 정한다 · Auto Confirm User 켬
--      로그인 화면에서는 '@plch.or.kr' 앞의 아이디만 쳐도 된다 (scripts/admin-auth.js EMAIL_DOMAIN). 다른 메일이면 통째로 친다.
--      ⚠️ 비밀번호는 코드 · 문서 · 채팅에 적지 않는다. 잊으면 계정을 지우고 같은 메일로 다시 만든 뒤
--         2번을 다시 한다 — 앱에 재설정 화면이 없고, 새 계정에는 관리자 표시가 없다.
--   2. 아래 덩어리의 주석을 풀고 v_email 한 곳만 고쳐 실행한다.
--      ⚠️ 고친 것을 커밋하지 않는다 — 공개 저장소라 누가 관리자인지도 적지 않는다.
--
-- 떼기:  update auth.users set raw_app_meta_data = raw_app_meta_data - 'plc_admin' where lower(email) = lower('…');
-- ---------------------------------------------------------------------------
/*
do $$
declare
  v_email text := '여기에_관리자_메일';   -- ← 이 한 곳만 고친다
  v_count int;
begin
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"plc_admin": true}'::jsonb
   where lower(email) = lower(trim(v_email));
  get diagnostics v_count = row_count;
  if v_count = 0 then   -- 조용히 0줄을 고치고 끝나면 표시가 안 붙은 줄 모른다 (DG 에서 그랬다)
    raise exception '계정을 찾지 못했습니다. Authentication → Users 의 메일과 글자가 같은지 보세요';
  end if;
end $$;
*/
