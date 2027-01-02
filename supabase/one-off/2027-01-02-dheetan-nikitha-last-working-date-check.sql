-- Read-only check after migration 157 and the last-working-date update.

select
  employee_code,
  full_name,
  status,
  deleted_at,
  joining_date,
  last_working_date
from public.employees
where id in (
  '8eb2b9cd-4a53-4803-851e-552e4b42adc0',
  '3ae76d2b-c234-4f04-a232-5b2800b051cd'
)
order by employee_code;

select
  i.period,
  i.status as import_status,
  r.employee_code,
  r.name,
  r.match_status,
  count(*) as punch_days,
  min(r.attendance_date) as first_punch,
  max(r.attendance_date) as last_punch
from public.attendance_import_rows r
join public.attendance_imports i on i.id = r.import_id
where i.period = '2026-12'
  and r.employee_code in ('20260018', '20260024')
group by i.period, i.status, r.employee_code, r.name, r.match_status
order by r.employee_code;

select
  e.employee_code,
  e.full_name,
  count(*) as review_days,
  min(d.attendance_date) as first_review,
  max(d.attendance_date) as last_review
from public.attendance_day_reviews d
join public.attendance_imports i on i.id = d.import_id
join public.employees e on e.id = d.employee_id
where i.period = '2026-12'
  and e.employee_code in ('20260018', '20260024')
group by e.employee_code, e.full_name
order by e.employee_code;
