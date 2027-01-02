-- Read-only check after 2027-01-02-agarose-500g-received.sql.
-- Expected:
-- LAB-000001: 0.4 g remaining of 1 g received, lot 727252
-- LAB-000003: 346.12 g remaining of 499 g received, lot 727252
-- Both bottles together: 346.52 g remaining of 500 g received
-- LAB-000003 ledger ends at 346.12 g, and every movement on that bottle is in g

select
  lot.lab_id,
  lot.lot_seq,
  lot.manufacturer_lot,
  lot.remaining_qty,
  lot.received_qty,
  lot.unit,
  lot.status,
  lot.packed_on,
  lot.expiry_date,
  lot.notes
from public.inventory_lots as lot
where lot.lab_id in ('LAB-000001', 'LAB-000003')
order by lot.lab_id;

select
  sum(lot.remaining_qty) as remaining_g,
  sum(lot.received_qty) as received_g
from public.inventory_lots as lot
where lot.lab_id in ('LAB-000001', 'LAB-000003')
  and lot.unit = 'g';

select
  lot.lab_id,
  movement.created_at,
  movement.movement_type,
  movement.qty,
  movement.qty_before,
  movement.qty_after,
  movement.unit
from public.inventory_movements as movement
join public.inventory_lots as lot on lot.id = movement.lot_id
where lot.lab_id in ('LAB-000001', 'LAB-000003')
order by movement.created_at, movement.id;

select count(*) as bulk_mg_movements
from public.inventory_movements as movement
join public.inventory_lots as lot on lot.id = movement.lot_id
where lot.lab_id = 'LAB-000003'
  and lower(movement.unit) = 'mg';
