-- 2027 leave policy. Keep 2026 rows as history. Do not rewrite 2026 quantities.

alter table public.employees
  add column if not exists gender text;

alter table public.employees
  drop constraint if exists employees_gender_check;
alter table public.employees
  add constraint employees_gender_check
  check (gender is null or gender in ('female', 'male', 'other'));

alter table public.leave_applications
  add column if not exists half_day_slot text;

alter table public.leave_applications
  drop constraint if exists leave_applications_half_day_slot_check;
alter table public.leave_applications
  add constraint leave_applications_half_day_slot_check
  check (half_day_slot is null or half_day_slot in ('first', 'second'));

alter table public.leave_policy_versions
  add column if not exists effective_from date;

update public.leave_policy_versions
set effective_from = coalesce(effective_from, date '2026-01-01')
where effective_from is null;

alter table public.leave_ledger
  drop constraint if exists leave_ledger_transaction_type_check;
alter table public.leave_ledger
  add constraint leave_ledger_transaction_type_check
  check (
    transaction_type in (
      'ALLOCATION',
      'LEAVE_PENDING',
      'LEAVE_APPROVED',
      'LEAVE_CANCELLED',
      'ADMIN_ADJUSTMENT',
      'COMP_EARNED',
      'COMP_ADJUSTMENT',
      'COMP_EXPIRED',
      'PERIOD_EXPIRED'
    )
  );

create or replace function public.recompute_leave_allocation(p_allocation_id uuid)
returns void
language plpgsql
as $$
declare
  v_allocated numeric;
  v_carried numeric;
  v_adjusted numeric;
  v_used numeric;
  v_earned numeric;
  v_expired numeric;
  v_available numeric;
begin
  select
    coalesce(sum(case when transaction_type = 'ALLOCATION' then quantity else 0 end), 0),
    coalesce(sum(case when transaction_type = 'ADMIN_ADJUSTMENT' then quantity else 0 end), 0)
      + coalesce(sum(case when transaction_type = 'COMP_ADJUSTMENT' then quantity else 0 end), 0),
    coalesce(sum(case when transaction_type = 'LEAVE_APPROVED' then -quantity else 0 end), 0),
    coalesce(sum(case when transaction_type = 'COMP_EARNED' then quantity else 0 end), 0),
    coalesce(sum(case when transaction_type = 'COMP_EXPIRED' then -quantity else 0 end), 0)
      + coalesce(sum(case when transaction_type = 'PERIOD_EXPIRED' then -quantity else 0 end), 0),
    coalesce(sum(quantity), 0)
  into v_allocated, v_adjusted, v_used, v_earned, v_expired, v_available
  from public.leave_ledger
  where allocation_id = p_allocation_id;

  select carried_forward into v_carried from public.leave_allocations where id = p_allocation_id;

  update public.leave_allocations
  set
    allocated = v_allocated,
    adjusted = v_adjusted,
    used = v_used,
    earned = v_earned,
    expired = v_expired,
    available = v_available
  where id = p_allocation_id;
end;
$$;

create or replace function public.apply_leave_application(
  p_employee_id uuid,
  p_leave_type_id uuid,
  p_policy_version_id uuid,
  p_start_date date,
  p_end_date date,
  p_duration text,
  p_quantity numeric,
  p_reason text,
  p_handover text,
  p_attachment_url text,
  p_status text,
  p_period text,
  p_annual_allocation numeric,
  p_allow_negative boolean
)
returns jsonb
language plpgsql
as $$
declare
  v_allocation public.leave_allocations%rowtype;
  v_overlap integer;
  v_application_id uuid;
  v_ledger_type text;
begin
  select * into v_allocation
  from public.leave_allocations
  where employee_id = p_employee_id
    and leave_type_id = p_leave_type_id
    and period = p_period
  for update;

  if not found then
    -- 2026 yearly rows may still be created on apply. 2027 quarter/month rows must already exist.
    if p_period ~ '^[0-9]{4}$' then
      insert into public.leave_allocations (
        employee_id, leave_type_id, period, allocated, carried_forward, adjusted, used, available
      )
      values (
        p_employee_id, p_leave_type_id, p_period, p_annual_allocation, 0, 0, 0, p_annual_allocation
      )
      returning * into v_allocation;

      insert into public.leave_ledger (
        employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type, reference_id
      )
      values (
        p_employee_id, p_leave_type_id, v_allocation.id, 'ALLOCATION', p_annual_allocation, 'period', null
      );

      perform public.recompute_leave_allocation(v_allocation.id);
      select * into v_allocation from public.leave_allocations where id = v_allocation.id for update;
    else
      raise exception 'ALLOCATION_MISSING';
    end if;
  end if;

  select count(*) into v_overlap
  from public.leave_applications
  where employee_id = p_employee_id
    and status in ('PENDING', 'APPROVED')
    and start_date <= p_end_date
    and end_date >= p_start_date;

  if v_overlap > 0 then
    raise exception 'LEAVE_OVERLAP';
  end if;

  if p_allow_negative is false and v_allocation.available < p_quantity then
    raise exception 'INSUFFICIENT_LEAVE_BALANCE';
  end if;

  insert into public.leave_applications (
    employee_id, leave_type_id, policy_version_id, start_date, end_date, duration,
    quantity, reason, handover, attachment_url, status
  )
  values (
    p_employee_id, p_leave_type_id, p_policy_version_id, p_start_date, p_end_date, p_duration,
    p_quantity, p_reason, p_handover, p_attachment_url, p_status
  )
  returning id into v_application_id;

  v_ledger_type := case when p_status = 'APPROVED' then 'LEAVE_APPROVED' else 'LEAVE_PENDING' end;

  insert into public.leave_ledger (
    employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type, reference_id
  )
  values (
    p_employee_id, p_leave_type_id, v_allocation.id, v_ledger_type, -p_quantity, 'leave_application', v_application_id
  );

  if p_status = 'PENDING' then
    insert into public.leave_approvals (application_id, step_order, approver_role, status)
    values (v_application_id, 1, 'HR_MANAGER', 'PENDING');
  end if;

  perform public.recompute_leave_allocation(v_allocation.id);

  return jsonb_build_object('id', v_application_id, 'status', p_status);
end;
$$;

create or replace function public.finalise_leave_application(
  p_application_id uuid,
  p_action text,
  p_actor_id uuid,
  p_comment text
)
returns jsonb
language plpgsql
as $$
declare
  v_app public.leave_applications%rowtype;
  v_allocation_id uuid;
  v_pending public.leave_ledger%rowtype;
begin
  select * into v_app from public.leave_applications where id = p_application_id for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;

  select allocation_id into v_allocation_id
  from public.leave_ledger
  where reference_id = p_application_id
    and transaction_type in ('LEAVE_PENDING', 'LEAVE_APPROVED')
  order by created_at desc
  limit 1;

  if v_allocation_id is null then
    select id into v_allocation_id
    from public.leave_allocations
    where employee_id = v_app.employee_id
      and leave_type_id = v_app.leave_type_id
    order by period desc
    limit 1;
  end if;

  if v_allocation_id is not null then
    perform 1 from public.leave_allocations where id = v_allocation_id for update;
  end if;

  if p_action = 'approve' then
    if v_app.status <> 'PENDING' then
      raise exception 'VALIDATION_ERROR';
    end if;
    update public.leave_applications set status = 'APPROVED' where id = p_application_id;
    update public.leave_approvals
      set status = 'APPROVED', actor_id = p_actor_id, comment = p_comment, decided_at = now()
      where application_id = p_application_id and step_order = 1;
    update public.leave_ledger
      set transaction_type = 'LEAVE_APPROVED'
      where reference_id = p_application_id and transaction_type = 'LEAVE_PENDING';
  elsif p_action = 'reject' then
    if v_app.status <> 'PENDING' then
      raise exception 'VALIDATION_ERROR';
    end if;
    update public.leave_applications set status = 'REJECTED' where id = p_application_id;
    update public.leave_approvals
      set status = 'REJECTED', actor_id = p_actor_id, comment = p_comment, decided_at = now()
      where application_id = p_application_id and step_order = 1;
    select * into v_pending from public.leave_ledger
      where reference_id = p_application_id and transaction_type = 'LEAVE_PENDING';
    if found then
      insert into public.leave_ledger (
        employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type, reference_id
      )
      values (
        v_app.employee_id, v_app.leave_type_id, v_pending.allocation_id, 'LEAVE_CANCELLED', -v_pending.quantity,
        'leave_application', p_application_id
      );
    end if;
  elsif p_action = 'cancel' then
    if v_app.status not in ('PENDING', 'APPROVED') then
      raise exception 'VALIDATION_ERROR';
    end if;
    update public.leave_applications set status = 'CANCELLED' where id = p_application_id;
    insert into public.leave_ledger (
      employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type, reference_id
    )
    select v_app.employee_id, v_app.leave_type_id, allocation_id, 'LEAVE_CANCELLED', -quantity,
      'leave_application', p_application_id
    from public.leave_ledger
    where reference_id = p_application_id
      and transaction_type in ('LEAVE_PENDING', 'LEAVE_APPROVED')
    order by created_at desc
    limit 1;
  else
    raise exception 'VALIDATION_ERROR';
  end if;

  if v_allocation_id is not null then
    perform public.recompute_leave_allocation(v_allocation_id);
  end if;

  return jsonb_build_object('id', p_application_id, 'action', p_action);
end;
$$;

-- Publish 2027 policy versions without touching 2026 published rows.
do $$
declare
  rec record;
  next_version integer;
  new_version_id uuid;
  new_rules jsonb;
  already integer;
begin
  for rec in
    select p.id as policy_id, t.code, t.id as leave_type_id
    from public.leave_policies p
    join public.leave_types t on t.id = p.leave_type_id
  loop
    select count(*) into already
    from public.leave_policy_versions
    where policy_id = rec.policy_id
      and status = 'published'
      and effective_from = date '2027-01-01';
    if already > 0 then
      continue;
    end if;

    select coalesce(max(version_number), 0) + 1 into next_version
    from public.leave_policy_versions
    where policy_id = rec.policy_id;

    new_rules := case rec.code
      when 'CL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":48},"allow_half_day":true,"annual_allocation":7,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":2,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[2,2,2,1],"lapse_unused":true}'::jsonb
      when 'SL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":1},"allow_half_day":true,"annual_allocation":7,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":5,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[2,2,2,1],"lapse_unused":true,"attachment_after_days":2}'::jsonb
      when 'EL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":365},"carry_forward":12,"notice_period":{"unit":"hours","value":24},"allow_half_day":false,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":365,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":6,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual"}'::jsonb
      when 'VC' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":365},"carry_forward":0,"notice_period":{"unit":"hours","value":24},"allow_half_day":false,"annual_allocation":6,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":365,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":6,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual","one_block_per_year":true}'::jsonb
      when 'ML' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":1},"allow_half_day":false,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":1,"sandwich":false,"max_people_per_day":2,"allocation_cadence":"monthly","monthly_allocation":1,"max_days_per_month":1,"lapse_unused":true,"eligible_gender":"female"}'::jsonb
      when 'UL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":12},"allow_half_day":true,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":true,"maximum_consecutive_days":null,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual","max_days_per_month":1}'::jsonb
      when 'COMP' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":24},"allow_half_day":false,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":null,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual","lapse_unused":true}'::jsonb
      when 'EML' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":0},"allow_half_day":false,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":null,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual"}'::jsonb
      when 'LOP' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":48},"allow_half_day":false,"annual_allocation":0,"requires_approval":true,"requires_handover":false,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":true,"maximum_consecutive_days":null,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual"}'::jsonb
      when 'MAT' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":12,"notice_period":{"unit":"hours","value":24},"allow_half_day":false,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":true,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":12,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual"}'::jsonb
      when 'PAT' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":6,"notice_period":{"unit":"hours","value":24},"allow_half_day":false,"annual_allocation":6,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":6,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"annual"}'::jsonb
      else null
    end;

    if new_rules is null then
      continue;
    end if;

    insert into public.leave_policy_versions (policy_id, version_number, status, published_at, effective_from)
    values (rec.policy_id, next_version, 'published', now(), date '2027-01-01')
    returning id into new_version_id;

    insert into public.leave_policy_rules (version_id, rules)
    values (new_version_id, new_rules);
  end loop;
end $$;

notify pgrst, 'reload schema';
