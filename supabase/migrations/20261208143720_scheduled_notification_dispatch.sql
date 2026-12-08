-- Give the scheduled dispatch endpoint enough time to process a bounded
-- notification batch. The previous 10-second pg_net timeout matched the
-- provider timeout exactly, leaving no room for request and database overhead.
do $$
declare
  existing_job record;
begin
  for existing_job in
    select jobid from cron.job where jobname = 'quickreach-advance-rider-dispatch'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;

  perform cron.schedule(
    'quickreach-advance-rider-dispatch',
    '30 seconds',
    $job$
      select net.http_post(
        url := 'https://quickreach-three.vercel.app/api/internal/dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization' := 'Bearer ' || (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'quickreach_dispatch_cron_secret'
          )
        ),
        body := jsonb_build_object('triggeredAt', now()),
        timeout_milliseconds := 25000
      );
    $job$
  );
end $$;
