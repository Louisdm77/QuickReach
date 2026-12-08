-- Advance expired automatic rider offers even when no app page is open.
-- pg_cron runs every 30 seconds; pg_net calls the authenticated Vercel route.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'quickreach-advance-rider-dispatch',
  '30 seconds',
  $job$
    select net.http_post(
      url := 'https://quickreach-three.vercel.app/api/internal/dispatch',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'quickreach_dispatch_cron_secret'
        )
      ),
      body := jsonb_build_object('triggeredAt', now()),
      timeout_milliseconds := 10000
    );
  $job$
);
