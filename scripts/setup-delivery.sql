-- Run before schedule-supabase.sql on the production database only.
create extension if not exists pg_cron;
create schema if not exists socialagent_http;
revoke all on schema socialagent_http from public, anon, authenticated;
create extension if not exists http with schema socialagent_http;
do $verify$
begin
  if to_regprocedure('socialagent_http.http_set_curlopt(varchar,varchar)') is null
     or has_schema_privilege('anon','socialagent_http','usage')
     or has_schema_privilege('authenticated','socialagent_http','usage') then
    raise exception 'Check private HTTP extension installation';
  end if;
end $verify$;
