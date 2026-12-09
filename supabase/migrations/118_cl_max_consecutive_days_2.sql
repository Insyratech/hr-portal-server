-- Casual Leave: max 2 working days per application (was 3 in seed).
-- Employees needing a longer absence apply 2 days as CL and the rest as UL/other.
-- Updates all CL policy rule rows so published + drafts stay aligned.

update public.leave_policy_rules as r
set rules = jsonb_set(
  coalesce(r.rules, '{}'::jsonb),
  '{maximum_consecutive_days}',
  '2'::jsonb
)
from public.leave_policy_versions as v
join public.leave_policies as p on p.id = v.policy_id
join public.leave_types as t on t.id = p.leave_type_id
where r.version_id = v.id
  and t.code = 'CL';

update public.leave_types
set description =
  'Short planned absence. At most 2 working days in one request — for longer absences use CL for up to 2 days and another leave type (e.g. unpaid) for the rest. Apply with the required notice. Handover and HR approval are required.'
where code = 'CL';

notify pgrst, 'reload schema';
