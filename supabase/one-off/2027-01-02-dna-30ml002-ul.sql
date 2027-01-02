-- DNA lot 30ML002 was added from QR on 2 Jan 2027 as 5 ml.
-- The amount should be 5 ul. Quantity numbers stay 5. Only the unit changes.
-- This bottle is the only lot on catalog item DNA.
-- Guarded so it runs only while the lot is still 5 ml remaining of 5 ml received.
-- Review the check file before relying on the result. Do not run this twice.

begin;

select pg_advisory_xact_lock(hashtextextended('inventory-dna-30ml002-ul-2027-01-02', 0));

do $$
declare
  v_lot public.inventory_lots%rowtype;
  v_receive_count integer;
begin
  select * into v_lot
  from public.inventory_lots
  where id = 'ef25d530-2a0d-4b11-9432-ee501ccc3219'
  for update;

  if v_lot.id is null then
    raise exception 'DNA lot 30ML002 was not found.';
  end if;

  if v_lot.lab_id <> '30ML002'
     or v_lot.catalog_item_id <> '0f828ee2-f6e8-48e0-acc6-d01d15d39749'::uuid
     or v_lot.status <> 'active'
     or v_lot.unit <> 'ml'
     or v_lot.remaining_qty <> 5.0000
     or v_lot.received_qty <> 5.0000 then
    raise exception 'DNA lot 30ML002 is no longer active at 5 ml remaining of 5 ml received.';
  end if;

  select count(*) into v_receive_count
  from public.inventory_movements
  where lot_id = v_lot.id
    and movement_type = 'receive'
    and unit = 'ml'
    and qty = 5.0000
    and qty_before = 0.0000
    and qty_after = 5.0000;

  if v_receive_count <> 1 then
    raise exception 'DNA lot 30ML002 does not have the expected 5 ml receive movement.';
  end if;

  if exists (
    select 1
    from public.inventory_movements
    where lot_id = v_lot.id
      and movement_type <> 'receive'
  ) then
    raise exception 'DNA lot 30ML002 has movements after the original receipt.';
  end if;

  update public.inventory_lots
  set unit = 'ul', updated_at = now()
  where id = v_lot.id;

  update public.inventory_catalog_items
  set unit = 'ul', updated_at = now()
  where id = v_lot.catalog_item_id
    and unit = 'ml';

  if not exists (
    select 1
    from public.inventory_catalog_items
    where id = v_lot.catalog_item_id
      and unit = 'ul'
  ) then
    raise exception 'DNA catalog item unit was not updated to ul.';
  end if;

  update public.inventory_movements
  set unit = 'ul'
  where lot_id = v_lot.id
    and unit = 'ml';

  insert into public.inventory_movements (
    lot_id, movement_type, qty, qty_before, qty_after, unit, notes
  ) values (
    v_lot.id,
    'adjust',
    5.0000,
    5.0000,
    5.0000,
    'ul',
    'Unit corrected from ml to ul. Quantity remains 5.'
  );
end $$;

commit;
