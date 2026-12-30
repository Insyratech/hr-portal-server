-- Manufacturer lot/batch on each container, plus a Lab ID that identifies the vial.
-- Existing LOT- codes stay in lot_code so old labels can still be found.
-- Lab ID becomes the primary internal identity shown in the portal.

alter table public.inventory_lots
  add column if not exists lab_id text,
  add column if not exists manufacturer_lot text not null default '',
  add column if not exists lot_seq integer;

comment on column public.inventory_lots.lab_id is
  'Internal primary id for one chemical container, for example LAB-000123.';
comment on column public.inventory_lots.manufacturer_lot is
  'Lot or batch number printed on the manufacturer box. Shared by vials from the same manufacturer lot.';
comment on column public.inventory_lots.lot_seq is
  'Vial number within the same catalog item and manufacturer lot, for example 1 to 50.';

create sequence if not exists public.inventory_lab_id_seq;

with numbered as (
  select
    id,
    row_number() over (order by created_at, id) as lab_n,
    row_number() over (partition by catalog_item_id order by created_at, id) as vial_n
  from public.inventory_lots
)
update public.inventory_lots as lot
set
  lab_id = coalesce(nullif(btrim(lot.lab_id), ''), 'LAB-' || lpad(numbered.lab_n::text, 6, '0')),
  lot_seq = coalesce(lot.lot_seq, numbered.vial_n)
from numbered
where lot.id = numbered.id;

select setval(
  'public.inventory_lab_id_seq',
  greatest(
    coalesce((select max(substring(lab_id from 5)::bigint) from public.inventory_lots where lab_id ~ '^LAB-[0-9]+$'), 0),
    1
  ),
  true
);

alter table public.inventory_lots
  alter column lab_id set not null,
  alter column lot_seq set not null;

alter table public.inventory_lots
  drop constraint if exists inventory_lots_lab_id_unique;
alter table public.inventory_lots
  add constraint inventory_lots_lab_id_unique unique (lab_id);

alter table public.inventory_lots
  drop constraint if exists inventory_lots_lot_seq_positive;
alter table public.inventory_lots
  add constraint inventory_lots_lot_seq_positive check (lot_seq > 0);

create unique index if not exists inventory_lots_manufacturer_vial_unique
  on public.inventory_lots (catalog_item_id, lower(btrim(manufacturer_lot)), lot_seq)
  where btrim(manufacturer_lot) <> '';

create index if not exists inventory_lots_lab_id_idx
  on public.inventory_lots (lab_id);
create index if not exists inventory_lots_manufacturer_lot_idx
  on public.inventory_lots (lower(btrim(manufacturer_lot)));

create or replace function public.inventory_allocate_lab_ids(p_count integer)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  ids text[] := '{}';
  i integer;
  n bigint;
begin
  if p_count is null or p_count < 1 or p_count > 100 then
    raise exception 'LAB_ID_COUNT_INVALID';
  end if;
  for i in 1..p_count loop
    n := nextval('public.inventory_lab_id_seq');
    ids := ids || ('LAB-' || lpad(n::text, 6, '0'));
  end loop;
  return ids;
end;
$$;

create or replace function public.inventory_next_lot_seq(
  p_catalog_item_id uuid,
  p_manufacturer_lot text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seq integer;
  v_lot text := btrim(coalesce(p_manufacturer_lot, ''));
begin
  if p_catalog_item_id is null or v_lot = '' then
    raise exception 'LOT_SEQ_INPUT_INVALID';
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(p_catalog_item_id::text || ':' || lower(v_lot), 0)
  );
  select coalesce(max(lot_seq), 0) + 1
    into v_seq
  from public.inventory_lots
  where catalog_item_id = p_catalog_item_id
    and lower(btrim(manufacturer_lot)) = lower(v_lot);
  return v_seq;
end;
$$;

revoke all on function public.inventory_allocate_lab_ids(integer) from public;
grant execute on function public.inventory_allocate_lab_ids(integer) to service_role;
grant execute on function public.inventory_allocate_lab_ids(integer) to authenticated;

revoke all on function public.inventory_next_lot_seq(uuid, text) from public;
grant execute on function public.inventory_next_lot_seq(uuid, text) to service_role;
grant execute on function public.inventory_next_lot_seq(uuid, text) to authenticated;

-- Qiagen HRM is the only PCR master mix whose catalog name is unambiguous.
update public.inventory_lab_recipe_components as rc
set catalog_item_id = catalog.id,
    updated_at = now()
from public.inventory_lab_recipes as recipe
join public.inventory_lab_activities as activity
  on activity.id = recipe.activity_id
join public.inventory_catalog_items as catalog
  on catalog.name = 'HRM Master Mix'
where rc.recipe_id = recipe.id
  and activity.usage_mode = 'pcr'
  and recipe.name = 'Qiagen HRM Mastermix'
  and rc.catalog_item_id is null;

insert into public.inventory_catalog_items (
  category_id, name, unit, default_qty_chips, alert_mode, notes, status
)
select
  category.id,
  'DEPC-treated water',
  'mL',
  '[]'::jsonb,
  'both',
  'PCR water. Receive vials before staff can select DEPC on the Inside lab QR.',
  'active'
from public.inventory_categories as category
where category.code = 'REAGENTS'
  and not exists (
    select 1
    from public.inventory_catalog_items as item
    where item.name ilike '%depc%'
  );

update public.inventory_lab_activities
set description = 'Choose master mix, Lab ID, and manufacturer lot. Record NFW or DEPC, primers, and DNA template with the volume used per reaction. Stock deducts from the selected vials (volume × Nx).',
    updated_at = now()
where usage_mode = 'pcr';

notify pgrst, 'reload schema';
