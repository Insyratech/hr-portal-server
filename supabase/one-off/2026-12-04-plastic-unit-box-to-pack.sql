-- One-off (Supabase SQL editor).
-- Terminology: Case → Pack → Unit. Plastic ware counts Packs (not single units).
-- Rename stored unit label "box"/"boxes" → "pack" on plastic stock + movements.
-- Does not rename DB columns (boxes_on_hand etc.) or deduction_mode code 'box'.

begin;

update public.inventory_plastic_stock
set unit = 'pack', updated_at = now()
where lower(btrim(unit)) in ('box', 'boxes');

update public.inventory_plastic_movements
set unit = 'pack'
where lower(btrim(unit)) in ('box', 'boxes');

-- Catalog items in pack (box) categories that still say "box"
update public.inventory_catalog_items c
set unit = 'pack', updated_at = now()
from public.inventory_categories cat
where c.category_id = cat.id
  and cat.deduction_mode = 'box'
  and lower(btrim(c.unit)) in ('box', 'boxes');

commit;

-- Verify
select 'plastic_stock' as kind, unit, count(*) from public.inventory_plastic_stock group by unit
union all
select 'plastic_movements', unit, count(*) from public.inventory_plastic_movements group by unit
order by 1, 2;
