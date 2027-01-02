-- Create Vet Gut Microbiome, led by Sasikanta Nagapavani Pavuluri (2019002).
-- Add Pavani and Soumya Kanta Hati (20260032) as members.
-- Link Soumya's two pending leaves to this project so Pavani can approve the project-lead step.
-- Do not apply 2027-01-01-soumya-remove-project-lead-step.sql after this.

begin;

do $$
declare
  v_soumya uuid;
  v_pavani uuid;
  v_project uuid;
  v_linked integer;
begin
  select id into v_soumya
  from public.employees
  where employee_code = '20260032'
    and status = 'active';

  select id into v_pavani
  from public.employees
  where employee_code = '2019002'
    and status = 'active'
    and user_id is not null;

  if v_soumya is null then
    raise exception 'Soumya Kanta Hati (20260032) not found';
  end if;
  if v_pavani is null then
    raise exception 'Sasikanta Nagapavani Pavuluri (2019002) is missing, inactive, or has no portal login';
  end if;

  select id into v_project
  from public.projects
  where code = '30MG2026VGM';

  if v_project is null then
    insert into public.projects (name, code, status, lead_employee_id)
    values ('Vet Gut Microbiome', '30MG2026VGM', 'active', v_pavani)
    returning id into v_project;
  else
    update public.projects
    set
      name = 'Vet Gut Microbiome',
      status = 'active',
      lead_employee_id = v_pavani,
      updated_at = now()
    where id = v_project;
  end if;

  insert into public.project_members (project_id, employee_id)
  values
    (v_project, v_pavani),
    (v_project, v_soumya)
  on conflict (project_id, employee_id) do nothing;

  insert into public.project_member_history (project_id, employee_id, joined_at)
  select v_project, member.employee_id, now()
  from (values (v_pavani), (v_soumya)) as member(employee_id)
  where not exists (
    select 1
    from public.project_member_history history
    where history.project_id = v_project
      and history.employee_id = member.employee_id
      and history.left_at is null
  );

  update public.leave_applications
  set
    project_id = v_project,
    updated_at = now()
  where employee_id = v_soumya
    and id in (
      'dd63b8fd-fd88-4b27-988e-cdfa11a1d282',
      '2055b5f2-8ab5-42c7-a8fb-45c1e61be154'
    )
    and status = 'PENDING'
    and project_id is null;

  get diagnostics v_linked = row_count;
  if v_linked <> 2 then
    raise exception 'Expected to link 2 pending Soumya leaves, linked %.', v_linked;
  end if;

  if exists (
    select 1
    from public.leave_approvals
    where application_id in (
      'dd63b8fd-fd88-4b27-988e-cdfa11a1d282',
      '2055b5f2-8ab5-42c7-a8fb-45c1e61be154'
    )
      and approver_role = 'PROJECT_LEAD'
      and status <> 'PENDING'
  ) or (
    select count(*)
    from public.leave_approvals
    where application_id in (
      'dd63b8fd-fd88-4b27-988e-cdfa11a1d282',
      '2055b5f2-8ab5-42c7-a8fb-45c1e61be154'
    )
      and approver_role = 'PROJECT_LEAD'
      and status = 'PENDING'
  ) <> 2 then
    raise exception 'Both pending leaves must still have a pending project-lead step.';
  end if;
end;
$$;

commit;
