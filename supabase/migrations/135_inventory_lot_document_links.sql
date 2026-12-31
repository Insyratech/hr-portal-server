-- SDS, COA, and TDS can be stored as a web link.
-- A PDF can still be uploaded separately for the same lot.

alter table public.inventory_lots
  add column if not exists sds_url text not null default '',
  add column if not exists coa_url text not null default '',
  add column if not exists tds_url text not null default '';

comment on column public.inventory_lots.sds_url is
  'SDS link. A PDF can still be uploaded separately.';
comment on column public.inventory_lots.coa_url is
  'COA link. A PDF can still be uploaded separately.';
comment on column public.inventory_lots.tds_url is
  'TDS link. A PDF can still be uploaded separately.';

notify pgrst, 'reload schema';
