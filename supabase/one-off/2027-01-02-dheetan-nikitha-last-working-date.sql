-- Keep Dheetan and Nikitha inactive for login.
-- Mark 11 Dec 2026 as their last working date so December attendance and payroll
-- can include them through that day only.
-- Apply migration 157 before this script.

begin;

do $$
declare
  v_dheetan integer;
  v_nikitha integer;
begin
  select count(*) into v_dheetan
  from public.employees
  where id = '8eb2b9cd-4a53-4803-851e-552e4b42adc0'
    and employee_code = '20260018'
    and full_name = 'Dheetan Parth Sarthi'
    and status = 'inactive'
    and deleted_at is null;

  select count(*) into v_nikitha
  from public.employees
  where id = '3ae76d2b-c234-4f04-a232-5b2800b051cd'
    and employee_code = '20260024'
    and full_name = 'Venkata Sai Nikitha Teku'
    and status = 'inactive'
    and deleted_at is null;

  if v_dheetan <> 1 then
    raise exception 'Expected inactive Dheetan Parth Sarthi 20260018, found %.', v_dheetan;
  end if;
  if v_nikitha <> 1 then
    raise exception 'Expected inactive Venkata Sai Nikitha Teku 20260024, found %.', v_nikitha;
  end if;
end $$;

update public.employees
set last_working_date = date '2026-12-11',
    updated_at = now()
where id in (
    '8eb2b9cd-4a53-4803-851e-552e4b42adc0',
    '3ae76d2b-c234-4f04-a232-5b2800b051cd'
  )
  and employee_code in ('20260018', '20260024')
  and status = 'inactive'
  and deleted_at is null
  and (last_working_date is null or last_working_date = date '2026-12-11');

commit;
