-- Agarose Special, Low EEO, for Molecular Biology was received as one 500 g pack,
-- manufacturer lot 727252. Live stock still shows the 31 Dec 2026 correction:
-- LAB-000001 at 0.4 g remaining of 1 g received, and LAB-000003 at 346120 mg
-- remaining of 349600 mg received. 349600 mg is the 31 Dec remaining, not the pack.
--
-- Keep both bottles and every movement. Keep current remaining after later gel use.
-- Convert the bulk bottle and its ledger from mg to g.
-- Pack received stays 500 g: 1 g on LAB-000001 and 499 g on LAB-000003.
-- Also store lot 727252, pack date 2025-10-01, and expiry 2029-10-01.
--
-- Guarded so it runs only while those live quantities are unchanged.
-- Review the check file before relying on the result. Do not run this twice.

begin;

select pg_advisory_xact_lock(hashtextextended('inventory-agarose-500g-2027-01-02', 0));

do $$
declare
  v_small public.inventory_lots%rowtype;
  v_bulk public.inventory_lots%rowtype;
  v_bulk_movements integer;
  v_converted integer;
  v_last_after numeric;
begin
  select * into v_small
  from public.inventory_lots
  where lab_id = 'LAB-000001'
  for update;

  select * into v_bulk
  from public.inventory_lots
  where lab_id = 'LAB-000003'
  for update;

  if v_small.id is null or v_bulk.id is null then
    raise exception 'Agarose bottles LAB-000001 and LAB-000003 were not both found.';
  end if;

  if v_small.catalog_item_id <> '8e11c425-456c-4166-b421-165546851eb2'::uuid
     or v_bulk.catalog_item_id <> v_small.catalog_item_id then
    raise exception 'Agarose bottles are not on catalog item 8e11c425-456c-4166-b421-165546851eb2.';
  end if;

  if v_small.status <> 'active'
     or v_small.unit <> 'g'
     or v_small.remaining_qty <> 0.4000
     or v_small.received_qty <> 1.0000 then
    raise exception 'LAB-000001 is no longer active at 0.4 g remaining of 1 g received.';
  end if;

  if v_bulk.status <> 'active'
     or lower(v_bulk.unit) <> 'mg'
     or v_bulk.remaining_qty <> 346120.0000
     or v_bulk.received_qty <> 349600.0000 then
    raise exception 'LAB-000003 is no longer active at 346120 mg remaining of 349600 mg received.';
  end if;

  select count(*) into v_bulk_movements
  from public.inventory_movements
  where lot_id = v_bulk.id
    and lower(unit) = 'mg';

  if v_bulk_movements <> 9 then
    raise exception 'Expected 9 mg movements on LAB-000003, found %.', v_bulk_movements;
  end if;

  -- Quantity columns keep 4 decimal places. Convert each known mg row to grams
  -- and rebuild qty_before / qty_after so the gram ledger still adds up.
  update public.inventory_movements
  set qty = 19.0000, qty_before = 0.0000, qty_after = 19.0000, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'receive'
    and unit = 'mg'
    and qty = 19000.0000
    and qty_before = 0.0000
    and qty_after = 19000.0000;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 receive movement is not the expected 19000 mg receipt.';
  end if;

  update public.inventory_movements
  set qty = 0.0013, qty_before = 19.0000, qty_after = 18.9987, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'issue'
    and unit = 'mg'
    and qty = 1.2500
    and qty_before = 19000.0000
    and qty_after = 18998.7500;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 1.25 mg issue movement was not found.';
  end if;

  update public.inventory_movements
  set qty = 0.0050, qty_before = 18.9987, qty_after = 18.9937, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'issue'
    and unit = 'mg'
    and qty = 5.0000
    and qty_before = 18998.7500
    and qty_after = 18993.7500;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 5 mg issue movement was not found.';
  end if;

  update public.inventory_movements
  set qty = 18.9937, qty_before = 18.9937, qty_after = 18.9937, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'transfer'
    and unit = 'mg'
    and qty = 18993.7500
    and qty_before = 18993.7500
    and qty_after = 18993.7500;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 transfer movement was not found.';
  end if;

  update public.inventory_movements
  set qty = 330.6063, qty_before = 18.9937, qty_after = 349.6000, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'adjust'
    and unit = 'mg'
    and qty = 330606.2500
    and qty_before = 18993.7500
    and qty_after = 349600.0000;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 31 Dec remaining adjustment was not found.';
  end if;

  update public.inventory_movements
  set qty = 0.2400, qty_before = 349.6000, qty_after = 349.3600, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'issue'
    and unit = 'mg'
    and qty = 240.0000
    and qty_before = 349600.0000
    and qty_after = 349360.0000;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 first 240 mg gel issue was not found.';
  end if;

  update public.inventory_movements
  set qty = 1.0000, qty_before = 349.3600, qty_after = 348.3600, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'issue'
    and unit = 'mg'
    and qty = 1000.0000
    and qty_before = 349360.0000
    and qty_after = 348360.0000;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 1000 mg gel issue was not found.';
  end if;

  update public.inventory_movements
  set qty = 0.2400, qty_before = 348.3600, qty_after = 348.1200, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'issue'
    and unit = 'mg'
    and qty = 240.0000
    and qty_before = 348360.0000
    and qty_after = 348120.0000;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 second 240 mg gel issue was not found.';
  end if;

  update public.inventory_movements
  set qty = 2.0000, qty_before = 348.1200, qty_after = 346.1200, unit = 'g'
  where lot_id = v_bulk.id
    and movement_type = 'issue'
    and unit = 'mg'
    and qty = 2000.0000
    and qty_before = 348120.0000
    and qty_after = 346120.0000;
  get diagnostics v_converted = row_count;
  if v_converted <> 1 then
    raise exception 'LAB-000003 2000 mg gel issue was not found.';
  end if;

  if exists (
    select 1
    from public.inventory_movements
    where lot_id = v_bulk.id
      and lower(unit) = 'mg'
  ) then
    raise exception 'LAB-000003 still has a movement stored in mg.';
  end if;

  select qty_after into v_last_after
  from public.inventory_movements
  where lot_id = v_bulk.id
  order by created_at desc, id desc
  limit 1;

  if v_last_after <> 346.1200 then
    raise exception 'LAB-000003 ledger does not end at 346.12 g.';
  end if;

  update public.inventory_lots
  set
    manufacturer_lot = '727252',
    packed_on = date '2025-10-01',
    expiry_date = date '2029-10-01',
    updated_at = now()
  where id = v_small.id;

  update public.inventory_lots
  set
    remaining_qty = 346.1200,
    received_qty = 499.0000,
    unit = 'g',
    manufacturer_lot = '727252',
    packed_on = date '2025-10-01',
    expiry_date = date '2029-10-01',
    notes = concat_ws(
      ' ',
      nullif(notes, ''),
      'Pack received 500 g. This bottle holds 499 g received after 1 g on LAB-000001. Remaining kept after gel use.'
    ),
    updated_at = now()
  where id = v_bulk.id;

  if not exists (
    select 1
    from public.inventory_lots
    where id = v_small.id
      and remaining_qty = 0.4000
      and received_qty = 1.0000
      and unit = 'g'
      and manufacturer_lot = '727252'
      and packed_on = date '2025-10-01'
      and expiry_date = date '2029-10-01'
  ) then
    raise exception 'LAB-000001 was not updated to lot 727252.';
  end if;

  if not exists (
    select 1
    from public.inventory_lots
    where id = v_bulk.id
      and remaining_qty = 346.1200
      and received_qty = 499.0000
      and unit = 'g'
      and manufacturer_lot = '727252'
      and packed_on = date '2025-10-01'
      and expiry_date = date '2029-10-01'
  ) then
    raise exception 'LAB-000003 was not updated to 346.12 g remaining of 499 g received.';
  end if;
end $$;

commit;
