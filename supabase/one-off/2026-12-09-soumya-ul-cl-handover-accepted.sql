-- One-off: Soumya (20260032) leave split after CL max-2 reject
--   • 2026-12-07 .. 2026-12-10  Unpaid (UL) × 4 days — handover Amogh (20260023) ACCEPTED
--   • 2026-12-11 .. 2026-12-12  Casual (CL) × 2 days — handover Shivam (20250014) ACCEPTED
-- Application status stays PENDING; next steps (PL / HR) remain open.
--
-- Run STEP 1, then STEP 2, then STEP 3 (status output).

-- =============================================================================
-- STEP 1 — inspect people, types, balances, overlap
-- =============================================================================

select e.employee_code, e.full_name, e.id
from public.employees e
where e.employee_code in ('20260032', '20260023', '20250014')
order by e.employee_code;

select lt.code, lt.name, lt.id
from public.leave_types lt
where lt.code in ('UL', 'LOP', 'CL')
order by lt.code;

select lt.code, a.allocated, a.used, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20260032'
  and a.period = '2026'
  and lt.code in ('CL', 'UL', 'LOP')
order by lt.code;

select la.id, lt.code, la.start_date, la.end_date, la.quantity, la.status
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
where e.employee_code = '20260032'
  and la.start_date <= date '2026-12-12'
  and la.end_date >= date '2026-12-07'
  and la.status in ('PENDING', 'APPROVED')
order by la.start_date;

-- =============================================================================
-- STEP 2 — create both apps (PENDING) + mark HANDOVER accepted
-- =============================================================================

begin;

do $$
declare
  v_soumya uuid;
  v_amogh uuid;
  v_shivam uuid;
  v_ul_type uuid;
  v_cl_type uuid;
  v_ul_policy uuid;
  v_cl_policy uuid;
  v_ul_app uuid;
  v_cl_app uuid;
  v_ul_name text;
  v_cl_name text;
  v_amogh_name text;
  v_shivam_name text;
  v_created jsonb;
begin
  select id into v_soumya from public.employees where employee_code = '20260032';
  select id, full_name into v_amogh, v_amogh_name from public.employees where employee_code = '20260023';
  select id, full_name into v_shivam, v_shivam_name from public.employees where employee_code = '20250014';

  if v_soumya is null or v_amogh is null or v_shivam is null then
    raise exception 'Soumya / Amogh / Shivam not found';
  end if;

  -- Prefer UL; fall back to LOP if UL type missing
  select id, name into v_ul_type, v_ul_name from public.leave_types where code = 'UL';
  if v_ul_type is null then
    select id, name into v_ul_type, v_ul_name from public.leave_types where code = 'LOP';
  end if;
  select id, name into v_cl_type, v_cl_name from public.leave_types where code = 'CL';

  if v_ul_type is null or v_cl_type is null then
    raise exception 'UL/LOP or CL leave type missing';
  end if;

  select v.id into v_ul_policy
  from public.leave_policies p
  join public.leave_policy_versions v on v.policy_id = p.id
  where p.leave_type_id = v_ul_type and v.status = 'published'
  order by v.version_number desc
  limit 1;

  select v.id into v_cl_policy
  from public.leave_policies p
  join public.leave_policy_versions v on v.policy_id = p.id
  where p.leave_type_id = v_cl_type and v.status = 'published'
  order by v.version_number desc
  limit 1;

  if v_ul_policy is null or v_cl_policy is null then
    raise exception 'Published policy missing for UL/CL';
  end if;

  if exists (
    select 1 from public.leave_applications
    where employee_id = v_soumya
      and status in ('PENDING', 'APPROVED')
      and start_date <= date '2026-12-12'
      and end_date >= date '2026-12-07'
  ) then
    raise exception 'Soumya already has PENDING/APPROVED leave overlapping 7–12 Dec';
  end if;

  -- 1) UL 7–10 Dec (4 days), handover Amogh
  v_created := public.apply_leave_application(
    v_soumya,
    v_ul_type,
    v_ul_policy,
    date '2026-12-07',
    date '2026-12-10',
    'full',
    4,
    'Going home',
    v_amogh_name,
    null,
    'PENDING',
    '2026',
    0,
    true   -- allow negative for unpaid
  );
  v_ul_app := (v_created->>'id')::uuid;

  update public.leave_applications
  set handover_employee_id = v_amogh
  where id = v_ul_app;

  delete from public.leave_approvals where application_id = v_ul_app;
  insert into public.leave_approvals (application_id, step_order, approver_role, status, actor_id, comment, decided_at)
  values
    (v_ul_app, 1, 'HANDOVER', 'APPROVED', v_amogh, 'Handover accepted (manual SQL).', now()),
    (v_ul_app, 2, 'PROJECT_LEAD', 'PENDING', null, null, null),
    (v_ul_app, 3, 'HR_MANAGER', 'PENDING', null, null, null);

  -- 2) CL 11–12 Dec (Fri–Sat, 2 days), handover Shivam
  v_created := public.apply_leave_application(
    v_soumya,
    v_cl_type,
    v_cl_policy,
    date '2026-12-11',
    date '2026-12-12',
    'full',
    2,
    'Going home',
    v_shivam_name,
    null,
    'PENDING',
    '2026',
    12,
    false
  );
  v_cl_app := (v_created->>'id')::uuid;

  update public.leave_applications
  set handover_employee_id = v_shivam
  where id = v_cl_app;

  delete from public.leave_approvals where application_id = v_cl_app;
  insert into public.leave_approvals (application_id, step_order, approver_role, status, actor_id, comment, decided_at)
  values
    (v_cl_app, 1, 'HANDOVER', 'APPROVED', v_shivam, 'Handover accepted (manual SQL).', now()),
    (v_cl_app, 2, 'PROJECT_LEAD', 'PENDING', null, null, null),
    (v_cl_app, 3, 'HR_MANAGER', 'PENDING', null, null, null);

  raise notice 'Created UL % (Amogh handover) and CL % (Shivam handover)', v_ul_app, v_cl_app;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — status output
-- =============================================================================

select
  lt.code as leave_code,
  la.start_date,
  la.end_date,
  la.quantity,
  la.status as leave_status,
  la.reason,
  h.employee_code as handover_code,
  h.full_name as handover_name,
  lap.approver_role,
  lap.status as step_status,
  actor.full_name as step_actor
from public.employees e
join public.leave_applications la on la.employee_id = e.id
join public.leave_types lt on lt.id = la.leave_type_id
left join public.employees h on h.id = la.handover_employee_id
left join public.leave_approvals lap on lap.application_id = la.id
left join public.employees actor on actor.id = lap.actor_id
where e.employee_code = '20260032'
  and la.start_date >= date '2026-12-07'
  and la.start_date <= date '2026-12-12'
  and la.status = 'PENDING'
order by la.start_date, lap.step_order;

select lt.code, a.allocated, a.used, a.available
from public.employees e
join public.leave_allocations a on a.employee_id = e.id
join public.leave_types lt on lt.id = a.leave_type_id
where e.employee_code = '20260032'
  and a.period = '2026'
  and lt.code in ('CL', 'UL', 'LOP')
order by lt.code;
