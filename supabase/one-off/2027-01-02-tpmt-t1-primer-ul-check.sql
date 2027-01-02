-- Read-only check after 2027-01-02-tpmt-t1-primer-ul.sql.
-- Expected:
-- lot HRTP1AC: 44.65 ul remaining of 45 ul received
-- catalog item TPMT-T1-W-Primer: unit ul
-- receive movement: 45 ul
-- issue movement: 0.35 ul, remaining 44.65 ul
-- latest adjust: unit corrected from ml to ul
-- sibling TPMT primers T2, T3, T5 stay in ul

select lot.lab_id, lot.remaining_qty, lot.received_qty, lot.unit, lot.status, catalog.name, catalog.unit as catalog_unit
from public.inventory_lots as lot
join public.inventory_catalog_items as catalog on catalog.id = lot.catalog_item_id
where lot.id = '367ee7f8-0722-4f33-b3ce-cb000c9349fa';

select movement.created_at, movement.movement_type, movement.qty, movement.qty_before, movement.qty_after, movement.unit, movement.notes
from public.inventory_movements as movement
where movement.lot_id = '367ee7f8-0722-4f33-b3ce-cb000c9349fa'
order by movement.created_at, movement.id;

select catalog.name, lot.lab_id, lot.remaining_qty, lot.received_qty, lot.unit, lot.status
from public.inventory_lots as lot
join public.inventory_catalog_items as catalog on catalog.id = lot.catalog_item_id
where catalog.name in (
  'TPMT-T1-W-Primer',
  'TPMT-T2-W-Primer',
  'TPMT-T3-W-Primer',
  'TPMT-T5-W-Primer'
)
order by catalog.name;
