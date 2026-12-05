-- =====================================================================
-- The 17:00 "no workers recorded" notification: its title (2026-12-03)
-- =====================================================================
--   "اليوم ما تسجلش عدد العمال" → "اليوم لم يتم تسجيل عدد العمال".
--   Text only. Notifications already sent keep their old title.
-- Run on STAGING first; on production when it looks right.
-- =====================================================================

update notify.event_types
   set title_template = 'اليوم لم يتم تسجيل عدد العمال',
       name_ar        = 'لم يتم تسجيل عدد العمال اليوم',
       updated_at     = now()
 where key = 'work.workers_missed';

-- check: one row with the new title
select key, title_template, is_active
  from notify.event_types
 where key = 'work.workers_missed';
