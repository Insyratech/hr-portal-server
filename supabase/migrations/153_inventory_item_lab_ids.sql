-- One Lab ID per catalog item. Bottles keep their own Lab IDs so existing labels still open.
-- Item identity is the catalog item, including items that share a name in different categories.

begin;

create table if not exists public.inventory_item_lab_ids (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references public.inventory_catalog_items (id) on delete restrict,
  lab_id text not null,
  created_at timestamptz not null default now(),
  constraint inventory_item_lab_ids_item_unique unique (catalog_item_id),
  constraint inventory_item_lab_ids_lab_id_unique unique (lab_id)
);

do $$
declare
  rec record;
  new_lab text;
  attempt integer;
begin
  for rec in
    select distinct lot.catalog_item_id
    from public.inventory_lots lot
    where lot.status <> 'void'
      and not exists (
        select 1
        from public.inventory_item_lab_ids existing
        where existing.catalog_item_id = lot.catalog_item_id
      )
    order by lot.catalog_item_id
  loop
    new_lab := null;
    for attempt in 1..20 loop
      new_lab := (public.inventory_allocate_lab_ids(1))[1];
      exit when not exists (
        select 1 from public.inventory_lots where lab_id = new_lab or lot_code = new_lab
      ) and not exists (
        select 1 from public.inventory_master_mix_lots where lab_id = new_lab
      ) and not exists (
        select 1 from public.inventory_item_lab_ids where lab_id = new_lab
      );
      new_lab := null;
    end loop;
    if new_lab is null then
      raise exception 'Could not assign a Lab ID for catalog item %', rec.catalog_item_id;
    end if;
    insert into public.inventory_item_lab_ids (catalog_item_id, lab_id)
    values (rec.catalog_item_id, new_lab);
  end loop;
end $$;

alter table public.inventory_item_lab_ids enable row level security;
drop policy if exists inventory_item_lab_ids_all on public.inventory_item_lab_ids;
create policy inventory_item_lab_ids_all on public.inventory_item_lab_ids
  for all to authenticated
  using (public.authorize('inventory.lots.manage'))
  with check (public.authorize('inventory.lots.manage'));

grant select, insert, update, delete on public.inventory_item_lab_ids to hr_app;
alter table public.inventory_item_lab_ids owner to hr_app;

notify pgrst, 'reload schema';

commit;
