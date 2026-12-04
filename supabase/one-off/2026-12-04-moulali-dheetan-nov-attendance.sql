-- One-off (Supabase SQL editor).
-- Overlay Nov attendance for recently APPROVED leaves:
--   Moulali  20260031  2026-11-28  Sick Leave (SL)   leave_id ffeeff58-7dcb-45a5-89f1-c823ed5eb507
--   Dheetan  20260018  2026-11-30  Menstrual Leave   leave_id 295076d7-26e1-41fb-b698-05e851de8966
--
-- Leave applications are already APPROVED; this only updates attendance_day_reviews.
-- Nov import is typically IN_REVIEW (AttendRecord_Nov.xls).
--
-- Run STEP 1, then STEP 2.

-- =============================================================================
-- STEP 1 — investigate current Nov rows
-- =============================================================================

select
  e.employee_code,
  e.full_name,
  d.attendance_date,
  d.status,
  d.leave_type_name,
  d.leave_paid,
  d.leave_duration,
  d.proposed_lop,
  d.final_lop,
  d.hr_action,
  d.needs_hr_decision,
  d.skipped_from_lop,
  d.reason,
  i.status as import_status
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where i.period = '2026-11'
  and (
    (e.employee_code = '20260031' and d.attendance_date = date '2026-11-28')
    or (e.employee_code = '20260018' and d.attendance_date = date '2026-11-30')
  )
order by e.full_name, d.attendance_date;

-- =============================================================================
-- STEP 2 — update Nov attendance overlays
-- =============================================================================

begin;

-- Moulali 2026-11-28 → Sick Leave (paid, no LOP)
update public.attendance_day_reviews d
set
  status = 'LEAVE',
  leave_type_name = 'Sick Leave',
  leave_paid = true,
  leave_duration = 'full',
  proposed_lop = 0,
  final_lop = 0,
  hr_action = 'NO_LOP',
  needs_hr_decision = false,
  skipped_from_lop = true,
  reason = 'Approved Sick Leave 2026-11-28 (portal leave ffeeff58-7dcb-45a5-89f1-c823ed5eb507).',
  updated_at = now()
from public.attendance_imports i,
     public.employees e
where d.import_id = i.id
  and d.employee_id = e.id
  and e.employee_code = '20260031'
  and i.period = '2026-11'
  and i.status in ('PARSED', 'IN_REVIEW')
  and d.attendance_date = date '2026-11-28';

-- Dheetan 2026-11-30 → Menstrual Leave (paid, no LOP)
update public.attendance_day_reviews d
set
  status = 'LEAVE',
  leave_type_name = 'Menstrual Leave',
  leave_paid = true,
  leave_duration = 'full',
  proposed_lop = 0,
  final_lop = 0,
  hr_action = 'NO_LOP',
  needs_hr_decision = false,
  skipped_from_lop = true,
  reason = 'Approved Menstrual Leave 2026-11-30 (portal leave 295076d7-26e1-41fb-b698-05e851de8966).',
  updated_at = now()
from public.attendance_imports i,
     public.employees e
where d.import_id = i.id
  and d.employee_id = e.id
  and e.employee_code = '20260018'
  and i.period = '2026-11'
  and i.status in ('PARSED', 'IN_REVIEW')
  and d.attendance_date = date '2026-11-30';

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select
  e.employee_code,
  e.full_name,
  d.attendance_date,
  d.status,
  d.leave_type_name,
  d.leave_paid,
  d.leave_duration,
  d.final_lop,
  d.hr_action,
  d.skipped_from_lop,
  d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where i.period = '2026-11'
  and (
    (e.employee_code = '20260031' and d.attendance_date = date '2026-11-28')
    or (e.employee_code = '20260018' and d.attendance_date = date '2026-11-30')
  )
order by e.full_name, d.attendance_date;
