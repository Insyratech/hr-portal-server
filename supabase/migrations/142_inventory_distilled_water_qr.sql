-- Distilled water QR: record autoclaved water with lab code, amount, pH, and TDS.
-- Additive. Does not change existing lots, catalog quantities, or issue history.

begin;

alter table public.inventory_central_qrs
  drop constraint if exists inventory_central_qrs_kind_check;

alter table public.inventory_central_qrs
  add constraint inventory_central_qrs_kind_check
  check (kind in ('stock_room', 'stationery', 'inside_lab', 'storage_guide', 'distilled_water'));

comment on column public.inventory_central_qrs.kind is
  'stock_room / stationery / inside_lab = usage destinations; storage_guide = put-away lookup; distilled_water = autoclaved water entry.';

insert into public.inventory_central_qrs (kind, name, qr_token, notes)
values (
  'distilled_water',
  'Distilled water',
  encode(gen_random_bytes(24), 'hex'),
  'Scan after autoclave to record the lab code, amount, pH, TDS, and preparation time.'
)
on conflict (kind) do nothing;

insert into public.inventory_catalog_items (
  category_id,
  name,
  brand_name,
  unit,
  notes,
  status
)
select
  category.id,
  'Distilled water',
  '',
  'mL',
  'Lab-prepared distilled water recorded from the distilled water QR.',
  'active'
from public.inventory_categories category
where category.code = 'REAGENTS'
  and not exists (
    select 1
    from public.inventory_catalog_items item
    where lower(btrim(item.name)) = 'distilled water'
  );

create table if not exists public.inventory_distilled_water_batches (
  id uuid primary key default gen_random_uuid(),
  central_qr_id uuid not null references public.inventory_central_qrs (id) on delete restrict,
  employee_id uuid not null references public.employees (id) on delete restrict,
  lot_id uuid not null references public.inventory_lots (id) on delete restrict,
  lab_code text not null,
  amount_entered numeric(18, 4) not null check (amount_entered > 0),
  amount_unit text not null check (amount_unit in ('mL', 'L')),
  amount_ml numeric(18, 4) not null check (amount_ml > 0),
  ph numeric(6, 3) not null check (ph >= 0 and ph <= 14),
  tds numeric(12, 3) not null check (tds >= 0),
  prepared_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint inventory_distilled_water_batches_lab_code_unique unique (lab_code),
  constraint inventory_distilled_water_batches_lot_unique unique (lot_id)
);

create unique index if not exists inventory_distilled_water_batches_lab_code_ci_unique
  on public.inventory_distilled_water_batches (lower(btrim(lab_code)));

create index if not exists inventory_distilled_water_batches_prepared_idx
  on public.inventory_distilled_water_batches (prepared_at desc);

alter table public.inventory_distilled_water_batches enable row level security;
drop policy if exists inventory_distilled_water_batches_all on public.inventory_distilled_water_batches;
create policy inventory_distilled_water_batches_all on public.inventory_distilled_water_batches
  for all to authenticated
  using (public.authorize('inventory.lots.manage'))
  with check (public.authorize('inventory.lots.manage'));

grant select, insert, update, delete on public.inventory_distilled_water_batches to hr_app;
alter table public.inventory_distilled_water_batches owner to hr_app;

notify pgrst, 'reload schema';

commit;
