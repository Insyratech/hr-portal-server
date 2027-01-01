-- Track stock that lab staff add from a QR form when the item was not listed.
-- Additive only. Does not change existing lots, catalog items, or issue history.

begin;

create table if not exists public.inventory_user_added_items (
  id uuid primary key default gen_random_uuid(),
  catalog_item_id uuid not null references public.inventory_catalog_items (id) on delete restrict,
  lot_id uuid references public.inventory_lots (id) on delete restrict,
  plastic_stock_id uuid references public.inventory_plastic_stock (id) on delete restrict,
  catalog_created boolean not null default false,
  added_for_role text not null
    check (added_for_role in (
      'master_mix',
      'nfw',
      'depc',
      'primer',
      'dna',
      'kit',
      'catalog',
      'stock_lot',
      'plastic',
      'storage_guide'
    )),
  employee_id uuid not null references public.employees (id) on delete restrict,
  central_qr_id uuid references public.inventory_central_qrs (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_user_added_items_one_stock
    check (
      (lot_id is not null and plastic_stock_id is null)
      or (lot_id is null and plastic_stock_id is not null)
    )
);

create index if not exists inventory_user_added_items_created_idx
  on public.inventory_user_added_items (created_at desc);
create index if not exists inventory_user_added_items_lot_idx
  on public.inventory_user_added_items (lot_id)
  where lot_id is not null;
create index if not exists inventory_user_added_items_plastic_idx
  on public.inventory_user_added_items (plastic_stock_id)
  where plastic_stock_id is not null;
create index if not exists inventory_user_added_items_catalog_idx
  on public.inventory_user_added_items (catalog_item_id);

alter table public.inventory_user_added_items enable row level security;
drop policy if exists inventory_user_added_items_all on public.inventory_user_added_items;
create policy inventory_user_added_items_all on public.inventory_user_added_items
  for all to authenticated
  using (public.authorize('inventory.lots.manage'))
  with check (public.authorize('inventory.lots.manage'));

grant select, insert, update, delete on public.inventory_user_added_items to hr_app;
alter table public.inventory_user_added_items owner to hr_app;

notify pgrst, 'reload schema';

commit;
