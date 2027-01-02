-- Soumya Kanta Hati (20260032) has no project and no project lead.
-- These two pending leaves were given a PROJECT_LEAD step on 9 Dec 2026 without a project.
-- Remove that step so the requests move to HR review.
-- Guarded: runs only while the applications are still pending, unlinked, and Soumya has no project.

begin;

do $$
declare
  v_soumya uuid;
  v_removed integer;
begin
  select id into v_soumya
  from public.employees
  where employee_code = '20260032';

  if v_soumya is null then
    raise exception 'Soumya Kanta Hati (20260032) not found';
  end if;

  if exists (
    select 1
    from public.project_members
    where employee_id = v_soumya
  ) or exists (
    select 1
    from public.projects
    where lead_employee_id = v_soumya
  ) then
    raise exception 'Soumya now has a project or leads a project. Project-lead steps were left unchanged.';
  end if;

  delete from public.leave_approvals approval
  using public.leave_applications application
  where approval.application_id = application.id
    and application.employee_id = v_soumya
    and application.id in (
      'dd63b8fd-fd88-4b27-988e-cdfa11a1d282',
      '2055b5f2-8ab5-42c7-a8fb-45c1e61be154'
    )
    and application.status = 'PENDING'
    and application.project_id is null
    and approval.approver_role = 'PROJECT_LEAD'
    and approval.status = 'PENDING';

  get diagnostics v_removed = row_count;
  if v_removed <> 2 then
    raise exception 'Expected to remove 2 project-lead steps, removed %.', v_removed;
  end if;

  update public.leave_approvals approval
  set step_order = 2
  from public.leave_applications application
  where approval.application_id = application.id
    and application.employee_id = v_soumya
    and application.id in (
      'dd63b8fd-fd88-4b27-988e-cdfa11a1d282',
      '2055b5f2-8ab5-42c7-a8fb-45c1e61be154'
    )
    and application.status = 'PENDING'
    and application.project_id is null
    and approval.approver_role = 'HR_MANAGER'
    and approval.status = 'PENDING'
    and approval.step_order = 3;
end;
$$;

commit;
