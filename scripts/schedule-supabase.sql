-- Production only. Requires pg_cron and http in the private socialagent_http schema.
-- Create both named secrets in Vault first. Never run on a restored clone.
select cron.schedule('socialagent-delivery','* * * * *',$job$
do $tick$
declare code integer;
begin
  perform socialagent_http.http_set_curlopt('CURLOPT_TIMEOUT_MS','295000');
  select h.status into strict code
  from vault.decrypted_secrets a
  cross join vault.decrypted_secrets b
  cross join lateral socialagent_http.http((
    'GET','https://socialagent-irsyad1.vercel.app/api/cron/tick',
    array[socialagent_http.http_header('Authorization','Bearer '||a.decrypted_secret),
          socialagent_http.http_header('x-vercel-protection-bypass',b.decrypted_secret)],
    null,null)::socialagent_http.http_request) h
  where a.name='socialagent_cron_secret' and b.name='socialagent_vercel_bypass';
  if code is distinct from 200 then raise exception 'Delivery HTTP %',code; end if;
end $tick$;
$job$);
-- Disable with select cron.unschedule('socialagent-delivery');
