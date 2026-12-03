-- One-off (Supabase SQL editor).
-- Dheetan Parth Sarthi (20260018): fix shift-change request for 2026-11-28.
-- She meant Morning Shift 06:30, but applied for Shift 06:00 by mistake.
--
-- Request: a2843e37-e658-4740-8561-424110663d6c (PENDING)
-- From: Shift 06:00:00 (00000000-0000-4000-8000-000000000403)
-- To:   Morning Shift 06:30:00 (730eaa59-82fe-4229-a3fd-0e4b02ea761c)
--
-- Does not approve the request; only corrects requested_shift_id.
-- Run STEP 1, then STEP 2.

-- =============================================================================
-- STEP 1 — inspect
-- =============================================================================

select e.id, e.employee_code, e.full_name
from public.employees e
where e.employee_code = '20260018'
   or e.full_name ilike '%dheetan%';

select id, name, start_time, end_time, active
from public.shifts
where start_time in (time '06:00:00', time '06:30:00')
order by start_time;

select
  r.id,
  r.status,
  r.start_date,
  r.end_date,
  cur.name as current_shift,
  cur.start_time as current_start,
  req.name as requested_shift,
  req.start_time as requested_start,
  r.reason
from public.shift_change_requests r
join public.employees e on e.id = r.employee_id
left join public.shifts cur on cur.id = r.current_shift_id
left join public.shifts req on req.id = r.requested_shift_id
where e.employee_code = '20260018'
  and r.start_date <= date '2026-11-28'
  and r.end_date >= date '2026-11-28'
order by r.created_at desc;

-- =============================================================================
-- STEP 2 — fix requested shift to Morning 06:30
-- =============================================================================

begin;

update public.shift_change_requests r
set
  requested_shift_id = '730eaa59-82fe-4229-a3fd-0e4b02ea761c', -- Morning Shift 06:30
  updated_at = now(),
  reason = case
    when position('corrected to Morning 06:30' in lower(coalesce(r.reason, ''))) > 0 then r.reason
    when coalesce(trim(r.reason), '') = '' then 'Corrected to Morning Shift 06:30 (was 06:00 by mistake).'
    else r.reason || ' [corrected to Morning 06:30; was 06:00 by mistake]'
  end
from public.employees e
where r.employee_id = e.id
  and e.employee_code = '20260018'
  and r.id = 'a2843e37-e658-4740-8561-424110663d6c'
  and r.start_date = date '2026-11-28'
  and r.end_date = date '2026-11-28'
  and r.requested_shift_id = '00000000-0000-4000-8000-000000000403'; -- safety: only if still 06:00

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

select
  r.id,
  r.status,
  r.start_date,
  req.name as requested_shift,
  req.start_time as requested_start,
  r.reason,
  r.updated_at
from public.shift_change_requests r
join public.employees e on e.id = r.employee_id
join public.shifts req on req.id = r.requested_shift_id
where e.employee_code = '20260018'
  and r.id = 'a2843e37-e658-4740-8561-424110663d6c';
