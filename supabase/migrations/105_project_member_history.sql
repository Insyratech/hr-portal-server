-- Membership history for projects: active roster stays on project_members;
-- join/leave cycles are recorded here so past members stay queryable.

create table if not exists public.project_member_history (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  left_reason text,
  removed_by_employee_id uuid references public.employees (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint project_member_history_left_pair_check check (
    (left_at is null and left_reason is null)
    or (left_at is not null and left_reason is not null)
  ),
  constraint project_member_history_left_reason_check check (
    left_reason is null
    or left_reason in (
      'manual_remove',
      'inactive_or_deleted',
      'employee_deactivate',
      'employee_delete',
      'employee_projects_set'
    )
  )
);

create unique index if not exists project_member_history_open_uq
  on public.project_member_history (project_id, employee_id)
  where left_at is null;

create index if not exists project_member_history_project_left_idx
  on public.project_member_history (project_id, left_at desc nulls first);

create index if not exists project_member_history_employee_idx
  on public.project_member_history (employee_id);

alter table public.project_member_history enable row level security;

drop policy if exists project_member_history_select on public.project_member_history;
create policy project_member_history_select on public.project_member_history for select to authenticated
  using (
    public.authorize('projects.manage')
    or public.authorize('work.view')
    or exists (
      select 1 from public.employees e
      where e.id = employee_id and e.user_id = auth.uid()
    )
  );

grant select, insert, update, delete on public.project_member_history to authenticated, service_role;

-- Open history for current active members (idempotent).
insert into public.project_member_history (project_id, employee_id, joined_at)
select pm.project_id, pm.employee_id, pm.created_at
from public.project_members pm
join public.employees e on e.id = pm.employee_id
where e.status = 'active'
  and e.deleted_at is null
  and not exists (
    select 1
    from public.project_member_history h
    where h.project_id = pm.project_id
      and h.employee_id = pm.employee_id
      and h.left_at is null
  );

-- Close any open history rows for inactive / soft-deleted employees.
update public.project_member_history h
set
  left_at = now(),
  left_reason = 'inactive_or_deleted'
from public.employees e
where h.employee_id = e.id
  and h.left_at is null
  and (e.status is distinct from 'active' or e.deleted_at is not null);

-- Record a closed stint when inactive people are still on the live roster with no history row.
insert into public.project_member_history (project_id, employee_id, joined_at, left_at, left_reason)
select pm.project_id, pm.employee_id, pm.created_at, now(), 'inactive_or_deleted'
from public.project_members pm
join public.employees e on e.id = pm.employee_id
where (e.status is distinct from 'active' or e.deleted_at is not null)
  and not exists (
    select 1
    from public.project_member_history h
    where h.project_id = pm.project_id
      and h.employee_id = pm.employee_id
  );

update public.projects p
set lead_employee_id = null
where p.lead_employee_id is not null
  and exists (
    select 1
    from public.employees e
    where e.id = p.lead_employee_id
      and (e.status is distinct from 'active' or e.deleted_at is not null)
  );

delete from public.project_members pm
using public.employees e
where pm.employee_id = e.id
  and (e.status is distinct from 'active' or e.deleted_at is not null);

notify pgrst, 'reload schema';
