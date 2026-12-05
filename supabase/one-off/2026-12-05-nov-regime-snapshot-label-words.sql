-- One-off: rename legacy "Bonus / Variable" → "Incentive/Variable Pay" on Nov 2026
-- new_regime snapshots. Net-in-words is corrected at API/UI read time via reconcile;
-- this only persists the canonical earnings label in JSON.
--
-- Safe to re-run. Does not change amounts.

begin;

update public.salary_slips s
set regime_snapshot = jsonb_set(
  s.regime_snapshot,
  '{earnings}',
  (
    select coalesce(
      jsonb_agg(
        case
          when lower(elem->>'label') in (
            'bonus / variable',
            'bonus/variable',
            'bonus / variable pay'
          )
          or (
            (elem->>'label') ilike '%variable%'
            and (
              (elem->>'label') ilike '%bonus%'
              or (elem->>'label') ilike '%incentive%'
            )
          )
          then jsonb_set(elem, '{label}', '"Incentive/Variable Pay"', true)
          else elem
        end
        order by ord
      ),
      '[]'::jsonb
    )
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'earnings', '[]'::jsonb))
      with ordinality as t(elem, ord)
  ),
  true
)
from public.payroll_runs r
where s.run_id = r.id
  and r.period = '2026-11'
  and s.slip_format = 'new_regime'
  and s.regime_snapshot is not null
  and exists (
    select 1
    from jsonb_array_elements(coalesce(s.regime_snapshot -> 'earnings', '[]'::jsonb)) elem
    where lower(elem->>'label') in ('bonus / variable', 'bonus/variable', 'bonus / variable pay')
       or (
         (elem->>'label') ilike '%variable%'
         and (
           (elem->>'label') ilike '%bonus%'
           or (elem->>'label') ilike '%incentive%'
         )
         and elem->>'label' is distinct from 'Incentive/Variable Pay'
       )
  );

commit;

-- Verify:
-- select employee_code, employee_name,
--   (select jsonb_agg(elem->>'label')
--    from jsonb_array_elements(regime_snapshot->'earnings') elem) as earning_labels
-- from salary_slips s
-- join payroll_runs r on r.id = s.run_id
-- where r.period = '2026-11' and s.slip_format = 'new_regime';
