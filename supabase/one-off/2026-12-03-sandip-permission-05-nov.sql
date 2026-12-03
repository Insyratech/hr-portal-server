-- One-off (Supabase SQL editor).
-- Sandip Kumar Yadav (ID2025009): approve 1-hour END permission on 2026-11-05
-- and clear HALF_DAY / 0.5 LOP on the open November attendance import.
--
-- work_permissions id: d8d04f31-f1e5-4a5f-946c-e736eebb123f (PENDING → APPROVED)
-- Attendance: General Shift, worked 505m + 60m permission → PRESENT, LOP 0
--
-- Run STEP 1, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select
  e.employee_code,
  e.full_name,
  wp.id as permission_id,
  wp.permission_date,
  wp.minutes,
  wp.slot,
  wp.status,
  wp.reason,
  wp.decided_at
from public.work_permissions wp
join public.employees e on e.id = wp.employee_id
where e.employee_code = 'ID2025009'
  and wp.permission_date = date '2026-11-05';

select
  d.attendance_date,
  d.status,
  d.shift_name,
  d.worked_minutes,
  d.permission_minutes,
  d.permission_covered,
  d.proposed_lop,
  d.final_lop,
  d.hr_action,
  i.status as import_status
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = 'ID2025009'
  and i.period = '2026-11'
  and d.attendance_date = date '2026-11-05';

-- =============================================================================
-- STEP 2 — approve permission + clear LOP on that day
-- =============================================================================

begin;

-- 2a. Approve pending 60-min permission (no-op if already APPROVED)
update public.work_permissions wp
set
  status = 'APPROVED',
  decided_at = coalesce(wp.decided_at, now()),
  updated_at = now()
from public.employees e
where wp.employee_id = e.id
  and e.employee_code = 'ID2025009'
  and wp.permission_date = date '2026-11-05'
  and wp.status = 'PENDING'
  and wp.minutes = 60;

-- 2b. Apply permission credit on open Nov import day review
update public.attendance_day_reviews d
set
  status = 'PRESENT',
  permission_minutes = 60,
  permission_covered = true,
  proposed_lop = 0,
  final_lop = 0,
  hr_action = 'NO_LOP',
  needs_hr_decision = false,
  skipped_from_lop = false,
  reason = case
    when coalesce(trim(d.reason), '') = '' then
      '1h END permission approved (train to Bihar). Cleared 0.5 LOP.'
    else d.reason
  end,
  updated_at = now()
from public.attendance_imports i,
     public.employees e
where d.import_id = i.id
  and d.employee_id = e.id
  and e.employee_code = 'ID2025009'
  and i.period = '2026-11'
  and i.status in ('PARSED', 'IN_REVIEW')
  and d.attendance_date = date '2026-11-05';

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select wp.status, wp.minutes, wp.slot, wp.decided_at, wp.reason
from public.work_permissions wp
join public.employees e on e.id = wp.employee_id
where e.employee_code = 'ID2025009'
  and wp.permission_date = date '2026-11-05';

select
  d.attendance_date,
  d.status,
  d.worked_minutes,
  d.permission_minutes,
  d.permission_covered,
  d.final_lop,
  d.hr_action,
  d.reason
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where e.employee_code = 'ID2025009'
  and i.period = '2026-11'
  and d.attendance_date = date '2026-11-05';
