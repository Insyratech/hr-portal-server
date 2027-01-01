-- 2027 CL, SL, and UL return to four 3-month quarters.
-- CL/SL credit 2, 2, 2, 1. UL credit 3, 3, 3, 3.
-- Unused CL and SL carry into the next quarter of the same year and lapse at year end.
-- Unused UL lapses at quarter end. UL stays limited to 1 day in a calendar month.
-- One CL or SL request is limited to 2 working days.
-- 2026 rows are left unchanged.

do $$
declare
  rec record;
  next_version integer;
  new_version_id uuid;
  new_rules jsonb;
  current_amounts jsonb;
  current_max integer;
begin
  for rec in
    select p.id as policy_id, t.code
    from public.leave_policies p
    join public.leave_types t on t.id = p.leave_type_id
    where t.code in ('CL', 'SL', 'UL')
  loop
    select r.rules -> 'quarterly_amounts',
           nullif(r.rules ->> 'maximum_consecutive_days', '')::integer
      into current_amounts, current_max
    from public.leave_policy_versions v
    join public.leave_policy_rules r on r.version_id = v.id
    where v.policy_id = rec.policy_id
      and v.status = 'published'
      and coalesce(v.effective_from, date '2026-01-01') <= date '2027-01-01'
    order by v.effective_from desc nulls last, v.version_number desc
    limit 1;

    if rec.code = 'CL' and current_amounts = '[2, 2, 2, 1]'::jsonb and current_max = 2 then
      continue;
    end if;
    if rec.code = 'SL' and current_amounts = '[2, 2, 2, 1]'::jsonb and current_max = 2 then
      continue;
    end if;
    if rec.code = 'UL' and current_amounts = '[3, 3, 3, 3]'::jsonb then
      continue;
    end if;

    select coalesce(max(version_number), 0) + 1 into next_version
    from public.leave_policy_versions
    where policy_id = rec.policy_id;

    new_rules := case rec.code
      when 'CL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":48},"allow_half_day":true,"annual_allocation":7,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":2,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[2,2,2,1],"lapse_unused":false}'::jsonb
      when 'SL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":1},"allow_half_day":true,"annual_allocation":7,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":false,"maximum_consecutive_days":2,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[2,2,2,1],"lapse_unused":false,"attachment_after_days":2}'::jsonb
      when 'UL' then '{"eligibility":{"department_ids":null,"designation_ids":null,"employment_types":null,"minimum_service_days":0},"carry_forward":0,"notice_period":{"unit":"hours","value":12},"allow_half_day":true,"annual_allocation":12,"requires_approval":true,"requires_handover":true,"requires_attachment":false,"minimum_service_days":0,"requires_hr_approval":true,"requires_pl_approval":true,"allow_negative_balance":true,"maximum_consecutive_days":null,"sandwich":true,"max_people_per_day":2,"allocation_cadence":"quarterly","quarterly_amounts":[3,3,3,3],"max_days_per_month":1,"lapse_unused":true}'::jsonb
    end;

    insert into public.leave_policy_versions (policy_id, version_number, status, published_at, effective_from)
    values (rec.policy_id, next_version, 'published', now(), date '2027-01-01')
    returning id into new_version_id;

    insert into public.leave_policy_rules (version_id, rules)
    values (new_version_id, new_rules);
  end loop;
end $$;

-- January to March is Q1. Keep one unused UL credit of 3 on 2027-Q1.
-- Earlier credits may be a single 4-day row, or two allocation rows that add up past 3.
do $$
declare
  alloc record;
  allocation_qty numeric;
  keep_id uuid;
begin
  for alloc in
    select a.id, a.employee_id, a.leave_type_id, a.used
    from public.leave_allocations a
    join public.leave_types t on t.id = a.leave_type_id
    where t.code = 'UL'
      and a.period = '2027-Q1'
  loop
    if alloc.used <> 0 then
      continue;
    end if;

    select coalesce(sum(quantity), 0) into allocation_qty
    from public.leave_ledger
    where allocation_id = alloc.id
      and transaction_type = 'ALLOCATION';

    if allocation_qty = 3 then
      continue;
    end if;

    select id into keep_id
    from public.leave_ledger
    where allocation_id = alloc.id
      and transaction_type = 'ALLOCATION'
    order by created_at, id
    limit 1;

    if keep_id is null then
      insert into public.leave_ledger (
        employee_id, leave_type_id, allocation_id, transaction_type, quantity, reference_type
      ) values (
        alloc.employee_id, alloc.leave_type_id, alloc.id, 'ALLOCATION', 3, 'period'
      );
    else
      update public.leave_ledger
      set quantity = 3
      where id = keep_id;

      delete from public.leave_ledger
      where allocation_id = alloc.id
        and transaction_type = 'ALLOCATION'
        and id <> keep_id;
    end if;

    perform public.recompute_leave_allocation(alloc.id);
  end loop;
end $$;

notify pgrst, 'reload schema';
