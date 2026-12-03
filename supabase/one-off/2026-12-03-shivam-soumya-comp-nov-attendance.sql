-- One-off (Supabase SQL editor).
-- Align November attendance with approved COMP leave adjustments:
--   Shivam  2026-11-09  (UL day restored via COMP from work 2026-11-01)
--   Soumya  2026-11-28  (SL day restored via COMP from work 2026-11-15)
--
-- Portal refresh rule (import service): adjusted leave days overlay as
--   leave_type_name = 'Compensatory Leave', paid = true, final_lop = 0.
-- Nov import is IN_REVIEW (AttendRecord_Nov.xls).
--
-- Run STEP 1, then STEP 2.

-- =============================================================================
-- STEP 1 — investigate
-- =============================================================================

-- Approved COMP adjustments
select
  e.employee_code,
  e.full_name,
  a.leave_date,
  a.quantity,
  a.status,
  a.comp_consumed,
  a.original_restored,
  lt.code as original_leave_code,
  a.reason
from public.comp_off_adjustments a
join public.employees e on e.id = a.employee_id
join public.leave_applications la on la.id = a.leave_application_id
join public.leave_types lt on lt.id = la.leave_type_id
where a.status = 'APPROVED'
  and (
    e.employee_code = '20250014'  -- Shivam
    or e.employee_code = '20260032' -- Soumya
  )
order by e.full_name, a.leave_date;

-- Current Nov attendance on those leave dates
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
  d.skipped_from_lop,
  d.reason,
  i.status as import_status
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where i.period = '2026-11'
  and (
    (e.employee_code = '20250014' and d.attendance_date = date '2026-11-09')
    or (e.employee_code = '20260032' and d.attendance_date = date '2026-11-28')
  )
order by e.full_name, d.attendance_date;

-- =============================================================================
-- STEP 2 — update Nov attendance for both adjusted days
-- =============================================================================

begin;

-- Shivam 2026-11-09 (COMP → UL)
update public.attendance_day_reviews d
set
  status = 'LEAVE',
  leave_type_name = 'Compensatory Leave',
  leave_paid = true,
  leave_duration = 'full',
  proposed_lop = 0,
  final_lop = 0,
  hr_action = 'NO_LOP',
  needs_hr_decision = false,
  skipped_from_lop = true,
  reason = 'COMP adjustment: 1 UL day on 2026-11-09 offset by earned COMP (work 2026-11-01).',
  updated_at = now()
from public.attendance_imports i,
     public.employees e
where d.import_id = i.id
  and d.employee_id = e.id
  and e.employee_code = '20250014'
  and i.period = '2026-11'
  and i.status in ('PARSED', 'IN_REVIEW')
  and d.attendance_date = date '2026-11-09';

-- Soumya 2026-11-28 (COMP → SL)
update public.attendance_day_reviews d
set
  status = 'LEAVE',
  leave_type_name = 'Compensatory Leave',
  leave_paid = true,
  leave_duration = 'full',
  proposed_lop = 0,
  final_lop = 0,
  hr_action = 'NO_LOP',
  needs_hr_decision = false,
  skipped_from_lop = true,
  reason = 'COMP adjustment: 1 SL day on 2026-11-28 offset by earned COMP (work 2026-11-15).',
  updated_at = now()
from public.attendance_imports i,
     public.employees e
where d.import_id = i.id
  and d.employee_id = e.id
  and e.employee_code = '20260032'
  and i.period = '2026-11'
  and i.status in ('PARSED', 'IN_REVIEW')
  and d.attendance_date = date '2026-11-28';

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
  d.final_lop,
  d.hr_action,
  d.skipped_from_lop,
  d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where i.period = '2026-11'
  and (
    (e.employee_code = '20250014' and d.attendance_date = date '2026-11-09')
    or (e.employee_code = '20260032' and d.attendance_date = date '2026-11-28')
  )
order by e.full_name, d.attendance_date;
