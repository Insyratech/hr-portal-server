-- TPMT-T1-W-Primer lot HRTP1AC was added from QR on 2 Jan 2027 as 45 ml.
-- The bottle should have been 45 ul.
-- PCR later used 0.35 ul. Because the lot unit was ml, that issue was stored as
-- 0.0004 ml and remaining became 44.9996 ml.
-- After this correction the lot is 45 ul received, 0.35 ul issued, 44.65 ul remaining.
-- Guarded so it runs only while those current ml figures are still on the lot.
-- Review the check file before relying on the result. Do not run this twice.

begin;

select pg_advisory_xact_lock(hashtextextended('inventory-tpmt-t1-primer-ul-2027-01-02', 0));

do $$
declare
  v_lot public.inventory_lots%rowtype;
  v_receive_count integer;
  v_issue_count integer;
begin
  select * into v_lot
  from public.inventory_lots
  where id = '367ee7f8-0722-4f33-b3ce-cb000c9349fa'
  for update;

  if v_lot.id is null then
    raise exception 'TPMT-T1-W-Primer lot HRTP1AC was not found.';
  end if;

  if v_lot.lab_id <> 'HRTP1AC'
     or v_lot.catalog_item_id <> '91ee4f0c-7b0e-4148-9cbe-0f92d5812cdc'::uuid
     or v_lot.status <> 'active'
     or v_lot.unit <> 'ml'
     or v_lot.remaining_qty <> 44.9996
     or v_lot.received_qty <> 45.0000 then
    raise exception 'TPMT-T1-W-Primer lot HRTP1AC is no longer active at 44.9996 ml remaining of 45 ml received.';
  end if;

  if not exists (
    select 1
    from public.inventory_catalog_items
    where id = v_lot.catalog_item_id
      and name = 'TPMT-T1-W-Primer'
      and unit = 'ml'
  ) then
    raise exception 'TPMT-T1-W-Primer catalog item is not still stored as ml.';
  end if;

  select count(*) into v_receive_count
  from public.inventory_movements
  where lot_id = v_lot.id
    and movement_type = 'receive'
    and unit = 'ml'
    and qty = 45.0000
    and qty_before = 0.0000
    and qty_after = 45.0000;

  if v_receive_count <> 1 then
    raise exception 'TPMT-T1-W-Primer lot HRTP1AC does not have the expected 45 ml receive movement.';
  end if;

  select count(*) into v_issue_count
  from public.inventory_movements
  where lot_id = v_lot.id
    and movement_type = 'issue'
    and unit = 'ml'
    and qty = 0.0004
    and qty_before = 45.0000
    and qty_after = 44.9996;

  if v_issue_count <> 1 then
    raise exception 'TPMT-T1-W-Primer lot HRTP1AC does not have the expected 0.0004 ml PCR issue.';
  end if;

  if (
    select count(*)
    from public.inventory_movements
    where lot_id = v_lot.id
  ) <> 2 then
    raise exception 'TPMT-T1-W-Primer lot HRTP1AC has unexpected extra movements.';
  end if;

  update public.inventory_lots
  set remaining_qty = 44.6500,
      received_qty = 45.0000,
      unit = 'ul',
      updated_at = now()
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
    raise exception 'TPMT-T1-W-Primer catalog item unit was not updated to ul.';
  end if;

  update public.inventory_movements
  set qty = 45.0000,
      qty_before = 0.0000,
      qty_after = 45.0000,
      unit = 'ul'
  where lot_id = v_lot.id
    and movement_type = 'receive'
    and unit = 'ml';

  update public.inventory_movements
  set qty = 0.3500,
      qty_before = 45.0000,
      qty_after = 44.6500,
      unit = 'ul'
  where lot_id = v_lot.id
    and movement_type = 'issue'
    and unit = 'ml';

  insert into public.inventory_movements (
    lot_id, movement_type, qty, qty_before, qty_after, unit, notes
  ) values (
    v_lot.id,
    'adjust',
    44.6500,
    44.6500,
    44.6500,
    'ul',
    'Unit corrected from ml to ul. Received 45 ul. PCR issue restated as 0.35 ul. Remaining 44.65 ul.'
  );
end $$;

commit;
