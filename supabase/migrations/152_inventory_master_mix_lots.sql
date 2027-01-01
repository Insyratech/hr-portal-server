-- Master mix lots: one Lab ID per manufacturer lot, vials stay lot + vial number.
-- Allotted vials move to the 4°C refrigerator and are linked to one employee.
-- Existing vial Lab IDs stay so old labels still open.
-- Does not change remaining quantities.

begin;

create table if not exists public.inventory_master_mix_lots (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references public.inventory_catalog_items (id) on delete restrict,
  manufacturer_lot text not null,
  lab_id text not null,
  created_at timestamptz not null default now(),
  constraint inventory_master_mix_lots_lab_id_unique unique (lab_id)
);

create unique index if not exists inventory_master_mix_lots_item_lot_uidx
  on public.inventory_master_mix_lots (catalog_item_id, lower(btrim(manufacturer_lot)));

alter table public.inventory_lots
  add column if not exists master_mix_lot_id uuid references public.inventory_master_mix_lots (id) on delete restrict,
  add column if not exists assigned_employee_id uuid references public.employees (id) on delete restrict,
  add column if not exists assigned_at timestamptz;

create index if not exists inventory_lots_master_mix_lot_idx
  on public.inventory_lots (master_mix_lot_id)
  where master_mix_lot_id is not null;

create index if not exists inventory_lots_assigned_employee_idx
  on public.inventory_lots (assigned_employee_id)
  where assigned_employee_id is not null;

do $$
declare
  rec record;
  new_lab text;
  attempt integer;
begin
  for rec in
    select distinct lot.catalog_item_id, lot.manufacturer_lot
    from public.inventory_lots lot
    join public.inventory_catalog_items catalog on catalog.id = lot.catalog_item_id
    where catalog.name ~* 'master[[:space:]]*mix'
      and catalog.name !~* 'buffer'
      and not exists (
        select 1
        from public.inventory_master_mix_lots existing
        where existing.catalog_item_id = lot.catalog_item_id
          and lower(btrim(existing.manufacturer_lot)) = lower(btrim(lot.manufacturer_lot))
      )
    order by lot.catalog_item_id, lot.manufacturer_lot
  loop
    new_lab := null;
    for attempt in 1..20 loop
      new_lab := (public.inventory_allocate_lab_ids(1))[1];
      exit when not exists (
        select 1 from public.inventory_lots where lab_id = new_lab or lot_code = new_lab
      ) and not exists (
        select 1 from public.inventory_master_mix_lots where lab_id = new_lab
      );
      new_lab := null;
    end loop;
    if new_lab is null then
      raise exception 'Could not assign a Lab ID for master mix lot %', rec.manufacturer_lot;
    end if;
    insert into public.inventory_master_mix_lots (catalog_item_id, manufacturer_lot, lab_id)
    values (rec.catalog_item_id, rec.manufacturer_lot, new_lab);
  end loop;
end $$;

update public.inventory_lots lot
set master_mix_lot_id = master_lot.id
from public.inventory_master_mix_lots master_lot
where lot.catalog_item_id = master_lot.catalog_item_id
  and lower(btrim(lot.manufacturer_lot)) = lower(btrim(master_lot.manufacturer_lot))
  and lot.master_mix_lot_id is null;

update public.inventory_lots
set
  assigned_employee_id = '4a788d23-0b1f-4244-a7d8-cdd10467010d',
  assigned_at = now(),
  location_id = '4f2f51fa-7efa-4cca-8392-6612988f8cf0',
  updated_at = now()
where id = 'c8a69cc2-24a8-662a-4fc5-fe327c8bcc65'
  and lab_id = 'LAB-000264'
  and lot_seq = 28
  and remaining_qty = 0.9400
  and assigned_employee_id is null;

insert into public.inventory_movements (
  lot_id,
  movement_type,
  qty,
  qty_before,
  qty_after,
  unit,
  employee_id,
  notes
)
select
  lot.id,
  'transfer',
  lot.remaining_qty,
  lot.remaining_qty,
  lot.remaining_qty,
  lot.unit,
  lot.assigned_employee_id,
  'Allotted to Badur Chakritha and moved to 4°C Refrigerator. Remaining quantity left at 0.94 mL.'
from public.inventory_lots lot
where lot.id = 'c8a69cc2-24a8-662a-4fc5-fe327c8bcc65'
  and lot.assigned_employee_id = '4a788d23-0b1f-4244-a7d8-cdd10467010d'
  and not exists (
    select 1
    from public.inventory_movements movement
    where movement.lot_id = lot.id
      and movement.notes like 'Allotted to Badur Chakritha%'
  );

alter table public.inventory_master_mix_lots enable row level security;
drop policy if exists inventory_master_mix_lots_all on public.inventory_master_mix_lots;
create policy inventory_master_mix_lots_all on public.inventory_master_mix_lots
  for all to authenticated
  using (public.authorize('inventory.lots.manage'))
  with check (public.authorize('inventory.lots.manage'));

grant select, insert, update, delete on public.inventory_master_mix_lots to hr_app;
alter table public.inventory_master_mix_lots owner to hr_app;

notify pgrst, 'reload schema';

commit;
