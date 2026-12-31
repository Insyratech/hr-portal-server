-- Lab-made codes stay on the lot, separate from the manufacturer lot or batch.
-- Missing manufacturer lots are stored as NA by the stock correction query.

alter table public.inventory_lots
  add column if not exists internal_code text not null default '';

comment on column public.inventory_lots.internal_code is
  'Lab-made code for this preparation or container. Separate from the manufacturer lot or batch.';

create index if not exists inventory_lots_internal_code_idx
  on public.inventory_lots (lower(btrim(internal_code)))
  where btrim(internal_code) <> '';

notify pgrst, 'reload schema';
