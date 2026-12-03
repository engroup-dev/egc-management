-- =====================================================================
-- "شغلك اليوم" at 11:00 Tripoli instead of 07:00 (2026-11-28)
-- =====================================================================
--   egc-work-morning: '0 5 * * *' (07:00) -> '0 9 * * *' (11:00)
--   Tripoli is UTC+2 all year, so 09:00 UTC = 11:00 Tripoli.
-- Same job name: cron.schedule replaces the old schedule.
-- Needs 20261122140000_work_notifications.sql.
-- Run on STAGING (EGC Clone) only.
-- =====================================================================

select cron.schedule('egc-work-morning', '0 9 * * *', 'select notify.send_work_morning()');

-- check
select jobname, schedule, active from cron.job where jobname = 'egc-work-morning';
