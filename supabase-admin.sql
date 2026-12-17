-- 브루잉 가이드 관리자 전용화 — Supabase SQL Editor에서 실행하세요
-- https://supabase.com/dashboard/project/txnpbzukavajwbmggpfk/sql
--
-- 이 스크립트를 실행하고 (3)에서 본인 아이디를 관리자로 지정해야
-- 홈 네비의 '브루잉 가이드' 링크가 보이고 brewing.html 접근이 허용됩니다.
-- (실행 전에는 관리자 본인도 접근이 차단됩니다 — fail-closed)

-- 1. profiles 에 관리자 플래그 추가 (기존 데이터 영향 없음, 기본 FALSE)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. 현재 로그인 사용자의 관리자 여부만 반환하는 함수
--    SECURITY DEFINER 로 RLS를 우회하되, 호출자(auth.uid()) 자신의 값만 반환한다.
--    (기존 username_exists / get_auth_email 과 동일한 패턴)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
  SELECT COALESCE(
    (SELECT is_admin FROM public.profiles WHERE id = auth.uid()),
    FALSE
  );
$$ LANGUAGE sql SECURITY DEFINER;

-- 3. 본인 계정을 관리자로 지정  ← '여기에_내_아이디'를 실제 로그인 아이디(username)로 바꾸세요
UPDATE public.profiles SET is_admin = TRUE
  WHERE username = '여기에_내_아이디';

-- 확인용 (본인 행에 is_admin = true 로 나오면 완료)
-- SELECT username, is_admin FROM public.profiles WHERE is_admin;
