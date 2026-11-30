-- VyaparOS Nepal — Supabase PostgREST / Data API Security Lockdown Migration
-- 1. Enable Row Level Security (RLS) with ZERO permissive policies on every table in schema "public".
--    Table owner ("postgres" used by Prisma backend) bypasses RLS, while PostgREST roles
--    ("anon", "authenticated") are strictly denied access even if Data API is enabled.
-- 2. Revoke all table, sequence, routine, and schema privileges from "anon" and "authenticated"
--    (guarded by pg_roles check so migrations also succeed cleanly on vanilla CI Postgres).

DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl.tablename);
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE USAGE ON SCHEMA public FROM anon;';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;';
    EXECUTE 'REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM anon;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM anon;';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE USAGE ON SCHEMA public FROM authenticated;';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;';
    EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;';
    EXECUTE 'REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM authenticated;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON ROUTINES FROM authenticated;';
  END IF;
END
$$;
