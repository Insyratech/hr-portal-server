-- 2027 CL, SL, and UL use three four-month periods.
-- Jan-Apr, May-Aug, Sep-Dec. CL/SL credit 2, 2, 3. UL credit 4, 4, 4.
-- Unused days lapse at the end of each period. UL stays limited to 1 day in a calendar month.
-- 2026 rows are left unchanged.

do $$
declare
  rec record;
  next_version integer;
  new_version_id uuid;
  new_rules jsonb;
  current_amounts jsonb;
begin
  for rec in
    select p.id as policy_id, t.code
    from public.leave_policies p
    join public.leave_types t on t.id = p.leave_type_id
    where t.code in ('CL', 'SL', 'UL')
  loop
    select r.rules -> 'quarterly_amounts'
      into current_amounts
    from public.leave_policy_versions v
    join public.leave_policy_rules r on r.version_id = v.id
    where v.policy_id = rec.policy_id
      and v.status = 'published'
      and coalesce(v.effective_from, date '2026-01-01') <= date '2027-01-01'
    order by v.effective_from desc nulls last, v.version_number desc
    limit 1;

    if rec.code in ('CL', 'SL') and current_amounts = '[2, 2, 3]'::jsonb then
      continue;
    end if;
    if rec.code = 'UL' and current_amounts = '[4, 4, 4]'::jsonb then
      continue;
    end if;

    select coalesce(max(version_number), 0) + 1 into next_version
    from public.leave_policy_versions
    where policy_id = rec.policy_id;

    new_rules := case rec.code
      when 'CL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":48},"allow_half_day":true,"annual_allocation":7,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":2,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[2,2,3],"lapse_unused":true}'::jsonb
      when 'SL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":1},"allow_half_day":true,"annual_allocation":7,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":5,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[2,2,3],"lapse_unused":true,"attachment_after_days":2}'::jsonb
      when 'UL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":12},"allow_half_day":true,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":true,"maximum_consecutive_days":null,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[4,4,4],"max_days_per_month":1,"lapse_unused":true}'::jsonb
    end;

    insert into public.leave_policy_versions (policy_id, version_number, status, published_at, effective_from)
    values (rec.policy_id, next_version, 'published', now(), date '2027-01-01')
    returning id into new_version_id;

    insert into public.leave_policy_rules (version_id, rules)
    values (new_version_id, new_rules);
  end loop;
end $$;

-- Close any remaining 2027 annual UL balance so the dashboard reads the four-month period.
do $$
declare
  alloc record;
begin
  for alloc in
    select a.id, a.employee_id, a.leave_type_id, a.available
    from public.leave_allocations a
    join public.leave_types t on t.id = a.leave_type_id
    where t.code = 'UL'
      and a.period = '2027'
      and a.available > 0
  loop
    insert into public.leave_ledger (
      employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type
    ) values (
      alloc.employee_id, alloc.leave_type_id, alloc.id, 'PERIOD_EXPIRED', -alloc.available, 'period_lapse'
    );
    perform public.recompute_leave_allocation(alloc.id);
  end loop;
end $$;

-- Credit Jan-Apr 2027 UL at 4 days. Raise an earlier 3-day credit when that row already exists.
do $$
declare
  ul_id uuid;
  emp record;
  alloc record;
  missing numeric;
  new_id uuid;
begin
  select id into ul_id from public.leave_types where code = 'UL';
  if ul_id is null then
    return;
  end if;

  for emp in
    select id from public.employees where status = 'active'
  loop
    select a.id, a.allocated
      into alloc
    from public.leave_allocations a
    where a.employee_id = emp.id
      and a.leave_type_id = ul_id
      and a.period = '2027-Q1';

    if alloc.id is null then
      insert into public.leave_allocations (
        employee_id, leave_type_id, period, allocated, carried_forward, available
      ) values (
        emp.id, ul_id, '2027-Q1', 4, 0, 4
      )
      returning id into new_id;

      insert into public.leave_ledger (
        employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type
      ) values (
        emp.id, ul_id, new_id, 'ALLOCATION', 4, 'period'
      );
      perform public.recompute_leave_allocation(new_id);
    elsif alloc.allocated < 4 then
      missing := 4 - alloc.allocated;
      insert into public.leave_ledger (
        employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type
      ) values (
        emp.id, ul_id, alloc.id, 'ALLOCATION', missing, 'period'
      );
      perform public.recompute_leave_allocation(alloc.id);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
