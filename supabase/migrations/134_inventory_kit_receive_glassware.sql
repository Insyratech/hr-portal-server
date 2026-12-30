-- Measured receive details, kit reactions and component identity,
-- lot PDFs, and a Glassware category.

alter table public.inventory_lots
  add column if not exists batch_number text not null default '',
  add column if not exists manufactured_on date,
  add column if not exists packed_on date,
  add column if not exists molecular_formula text not null default '',
  add column if not exists molecular_weight text not null default '',
  add column if not exists purity text not null default '',
  add column if not exists physical_state text not null default '',
  add column if not exists packing_box text not null default '',
  add column if not exists storage_condition text not null default '',
  add column if not exists storage_location text not null default '',
  add column if not exists storage_guideline text not null default '';

comment on column public.inventory_lots.batch_number is
  'Manufacturer batch id. Separate from the lot number when the box prints both.';
comment on column public.inventory_lots.manufactured_on is
  'Manufacturing date printed on the container.';
comment on column public.inventory_lots.packed_on is
  'Packing date printed on the container.';

create table if not exists public.inventory_kit_components (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.inventory_lots (id) on delete cascade,
  sort_order integer not null default 1 check (sort_order > 0),
  name text not null,
  mku_id text not null default '',
  ref_id text not null default '',
  catalogue_id text not null default '',
  lot_number text not null default '',
  batch_number text not null default '',
  created_at timestamptz not null default now(),
  constraint inventory_kit_components_name_present check (btrim(name) <> '')
);

create index if not exists inventory_kit_components_lot_idx
  on public.inventory_kit_components (lot_id, sort_order);

create table if not exists public.inventory_lot_documents (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.inventory_lots (id) on delete cascade,
  kind text not null check (kind in ('sds', 'coa', 'tds')),
  file_name text not null,
  storage_path text not null,
  content_type text not null default 'application/pdf',
  size_bytes integer not null check (size_bytes > 0),
  uploaded_by uuid references public.employees (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint inventory_lot_documents_lot_kind_unique unique (lot_id, kind)
);

create index if not exists inventory_lot_documents_lot_idx
  on public.inventory_lot_documents (lot_id);

insert into public.inventory_categories (
  code, name, sort_order, deduction_mode, default_alert_mode,
  default_velocity_days, default_expiry_lead_days, is_system
)
select
  'GLASSWARE',
  'Glassware',
  coalesce(max(sort_order), 0) + 10,
  'measured',
  'both',
  15,
  15,
  false
from public.inventory_categories
where not exists (
  select 1 from public.inventory_categories where code = 'GLASSWARE'
);

update public.inventory_catalog_items as item
set category_id = glass.id,
    updated_at = now()
from public.inventory_categories as glass
where glass.code = 'GLASSWARE'
  and item.name in (
    'Conical Flask Narrow Mouth 250mL Borosil',
    'Erlenmeyer Conical Flask 500mL Borosil',
    'Round Bottom Flasks (Glass ware)',
    'Bottles Reagent Screw Cap 1L',
    'Bottles Reagent Screw Cap 500mL'
  )
  and item.category_id <> glass.id;

notify pgrst, 'reload schema';
