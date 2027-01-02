-- DNA sample tubes can be stored before their volume is measured.
-- Recorded lots keep the existing rule that received quantity is greater than zero.
-- Unrecorded lots stay at zero received and zero remaining until a volume is entered.

begin;

alter table public.inventory_lots
  add column if not exists volume_recorded boolean not null default true;

comment on column public.inventory_lots.volume_recorded is
  'False when the tube is present but its volume has not been measured yet.';

alter table public.inventory_lots
  drop constraint if exists inventory_lots_received_qty_check;

alter table public.inventory_lots
  add constraint inventory_lots_received_qty_check
  check (
    (volume_recorded and received_qty > 0)
    or (
      not volume_recorded
      and received_qty = 0
      and remaining_qty = 0
    )
  );

insert into public.inventory_locations (code, name, description, location_type, status)
select
  '30MG/CD/DF-1',
  '-20° Freezer-1',
  'DNA samples recorded from NanoDrop readings as of 31 Dec 2026.',
  'freezer',
  'active'
where not exists (
  select 1
    from public.inventory_locations
   where name = '-20° Freezer-1'
      or code = '30MG/CD/DF-1'
);

commit;

notify pgrst, 'reload schema';
