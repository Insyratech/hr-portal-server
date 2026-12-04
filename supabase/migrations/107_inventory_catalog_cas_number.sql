-- Catalogue CAS number for chemicals/reagents (optional; shown on lots & receive).

alter table public.inventory_catalog_items
  add column if not exists cas_number text not null default '';

comment on column public.inventory_catalog_items.cas_number is
  'Chemical Abstracts Service registry number (optional). Free text; not unique.';

create index if not exists inventory_catalog_items_cas_number_idx
  on public.inventory_catalog_items (lower(btrim(cas_number)))
  where btrim(cas_number) <> '';
