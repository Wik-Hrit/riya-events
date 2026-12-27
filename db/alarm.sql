-- The alarm clock. Every 5 seconds, wake the worker if an app has events waiting
-- or a Discord message still has to be sent.
-- setup-db.mjs replaces SITE_URL. This runs only on Supabase.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('wake-worker', '5 seconds', $$
  select net.http_post(
    url := 'SITE_URL/api/worker',
    headers := jsonb_build_object('authorization', 'Bearer ' || (select password from alarm))
  )
  where exists (
    select 1 from deliveries d join apps a on a.id = d.app_id
    where d.status <> 'delivered' and (d.next_try_at <= now() or a.down_since is not null)
  ) or exists (
    select 1 from alerts
    where resolved_at is null and sent_at is null and not held_back and claimed_at < now() - interval '1 minute'
  )
$$);

-- The scheduler logs every run. Keep one day so the free database doesn't fill up.
select cron.schedule('clean-alarm-log', '0 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$);
