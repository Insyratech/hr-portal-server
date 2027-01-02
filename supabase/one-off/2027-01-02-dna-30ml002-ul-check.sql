-- Read-only check after 2027-01-02-dna-30ml002-ul.sql.
-- Expected:
-- lot 30ML002: 5 ul remaining of 5 ul received
-- catalog item DNA: unit ul
-- receive movement: 5 ul
-- latest adjust: unit corrected from ml to ul

select lot.lab_id, lot.remaining_qty, lot.received_qty, lot.unit, lot.status, catalog.name, catalog.unit as catalog_unit
from public.inventory_lots as lot
join public.inventory_catalog_items as catalog on catalog.id = lot.catalog_item_id
where lot.id = 'ef25d530-2a0d-4b11-9432-ee501ccc3219';

select movement.created_at, movement.movement_type, movement.qty, movement.qty_before, movement.qty_after, movement.unit, movement.notes
from public.inventory_movements as movement
where movement.lot_id = 'ef25d530-2a0d-4b11-9432-ee501ccc3219'
order by movement.created_at, movement.id;
