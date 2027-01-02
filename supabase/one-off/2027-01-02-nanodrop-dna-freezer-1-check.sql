-- Read-only check for the NanoDrop DNA sample record in -20° Freezer-1.
set default_transaction_read_only = on;

select name, code, location_type, status
  from public.inventory_locations
 where name = '-20° Freezer-1';

select i.lab_id, c.name, c.unit, c.status
  from public.inventory_catalog_items c
  left join public.inventory_item_lab_ids i on i.catalog_item_id = c.id
 where c.name = 'DNA samples';

select count(*) as tubes,
       count(*) filter (where l.volume_recorded) as volume_recorded,
       count(*) filter (where not l.volume_recorded) as volume_not_recorded,
       count(*) filter (where l.status = 'active') as active_tubes,
       count(distinct l.manufacturer_lot) as batches
  from public.inventory_lots l
  join public.inventory_catalog_items c on c.id = l.catalog_item_id
  join public.inventory_locations loc on loc.id = l.location_id
 where c.name = 'DNA samples'
   and loc.name = '-20° Freezer-1';

select l.manufacturer_lot as batch, count(*) as tubes
  from public.inventory_lots l
  join public.inventory_catalog_items c on c.id = l.catalog_item_id
 where c.name = 'DNA samples'
 group by l.manufacturer_lot
 order by l.manufacturer_lot;

select l.internal_code, l.manufacturer_lot, l.notes
  from public.inventory_lots l
  join public.inventory_catalog_items c on c.id = l.catalog_item_id
 where c.name = 'DNA samples'
   and l.internal_code in ('1820', '1821', 'CV15', 'CV15 (2)', 'Amogh', 'Naveen', 'Chakritha')
 order by l.manufacturer_lot, l.lot_seq;

select lab_id, manufacturer_lot, remaining_qty, unit, status
  from public.inventory_lots
 where lab_id = '30ML002';
