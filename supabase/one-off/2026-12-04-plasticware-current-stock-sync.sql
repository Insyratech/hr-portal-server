-- One-off (Supabase SQL editor).
-- Sync plastic box counts to physical count sheet "PLASTICWARE — CURRENT STOCK INVENTORY"
-- (2026-12-04). Sheet racks R-06…R-11 are physical shelves — portal stock stays at
-- location SR + usage area Stock room. Numeric qty (Box/Units) → boxes_on_hand.
--
-- Matched by catalog_number on inventory_catalog_items.
-- When target > boxes_received, boxes_received is raised (constraint: on_hand ≤ received).
-- Adjust movements written for qty changes; receive movements for new stock lines.
--
-- NOT in portal catalog yet (create catalog + receive separately):
--   DBS filter papers (1), 96 well plates Axygen (2), Saliva collection swabs (4),
--   15 ml (Sky Blue cap) Tarson (2)
-- Sheet glove codes LFS11* mapped to catalog LFS111* (extra "1").
-- Leaves untouched: Micro tips 0.2–10ul (521000), orphan 2mL line without mfr,
--   old Gloves Himedia/G lines (sheet lists Halyard PUREZERO instead).
--
-- Run STEP 1, review, then STEP 2.

-- =============================================================================
-- STEP 1 — investigate current vs target
-- =============================================================================

with targets (catalog_number, target_boxes, sheet_name, rack) as (
  values
    ('500050', 3, '5 ml tubes', 'R-06'),
    ('500020', 7, '2 ml tubes', 'R-06'),
    ('524020', 3, 'Cryo box (100 well)', 'R-06'),
    ('500000', 6, '0.5 ml centrifuge tube', 'R-06'),
    ('500010', 0, '1.5 ml', 'R-06'),
    ('500031', 2, '15 ml centrifuge tube', 'R-06'),
    ('500041', 2, '50 ml centrifuge tube', 'R-06'),
    ('000354', 1, 'Alcohol swabs', 'R-07'),
    ('510051', 15, '0.2 ml flat cap', 'R-07'),
    ('521020X', 5, '1 ml tips', 'R-07'),
    ('527106', 3, '1 ml filter tips', 'R-08'),
    ('527104', 7, '200 µl filter tips', 'R-08'),
    ('521010', 6, '200 µl tips', 'R-08'),
    ('582200', 1, 'Reagent Bottle Wide Mouth 30 ml', 'R-09'),
    ('582090', 1, 'Narrow-mouth bottle 15 ml', 'R-09'),
    ('582080', 2, 'Narrow-mouth bottle 8 ml', 'R-09'),
    ('582070', 2, 'Narrow-mouth bottle 4 ml', 'R-09'),
    ('LFS111MD', 1, 'Hand gloves (M)', 'R-09'),
    ('LFS111LG', 1, 'Hand gloves (L)', 'R-09'),
    ('LFS111SM', 1, 'Hand gloves (S)', 'R-09'),
    ('940070', 1, 'Pasteur pipette 1 ml', 'R-09'),
    ('3021016', 2, 'Measuring cylinder 100 ml', 'R-09'),
    ('3021021', 2, 'Measuring Cylinder 250 ml', 'R-09'),
    ('582220', 1, 'Wide-mouth bottle 125 ml', 'R-10'),
    ('202070', 5, 'Cryo box (100-place)', 'R-11'),
    ('582230', 1, 'Wide-mouth bottle 250 ml', 'R-11')
)
select
  t.rack,
  t.sheet_name,
  t.catalog_number,
  t.target_boxes,
  c.name as catalog_name,
  c.brand_name,
  ps.stock_code,
  ps.boxes_on_hand as current_on_hand,
  ps.boxes_received as current_received,
  ps.status as stock_status,
  case
    when c.id is null then 'MISSING_CATALOG'
    when ps.id is null then 'NEED_INSERT'
    when ps.boxes_on_hand = t.target_boxes then 'OK'
    else 'NEED_UPDATE'
  end as action
from targets t
left join public.inventory_catalog_items c
  on lower(btrim(c.catalog_number)) = lower(btrim(t.catalog_number))
 and c.status = 'active'
left join lateral (
  select ps.*
  from public.inventory_plastic_stock ps
  where ps.catalog_item_id = c.id
    and ps.status in ('active', 'depleted')
  order by
    case when lower(btrim(ps.manufacturer)) = lower(btrim(c.brand_name)) then 0 else 1 end,
    ps.boxes_on_hand desc,
    ps.created_at desc
  limit 1
) ps on true
order by t.rack, t.catalog_number;

-- Name-only match (no catalog #): Automated Extraction → ABDOS 1
select
  ps.stock_code,
  c.name,
  c.brand_name,
  ps.boxes_on_hand,
  ps.boxes_received,
  ps.status
from public.inventory_plastic_stock ps
join public.inventory_catalog_items c on c.id = ps.catalog_item_id
where c.name ilike '%automated extraction%';

-- =============================================================================
-- STEP 2 — apply sync
-- =============================================================================

begin;

do $$
declare
  v_loc_id uuid;
  v_central_id uuid;
  v_actor uuid;
  r record;
  v_stock_id uuid;
  v_stock_code text;
  v_before int;
  v_received int;
  v_mfr text;
  v_size text;
  v_delta int;
  v_new_received int;
  v_status text;
  v_updated int := 0;
  v_inserted int := 0;
begin
  select id into v_loc_id from public.inventory_locations where code = 'SR' and status = 'active';
  if v_loc_id is null then
    raise exception 'Active location SR not found';
  end if;

  select id into v_central_id
  from public.inventory_central_qrs
  where kind = 'stock_room' and status = 'active'
  order by created_at
  limit 1;
  if v_central_id is null then
    raise exception 'Active stock_room usage area not found';
  end if;

  -- Prefer Inventory Manager employee for ledger actor (fallback: any active)
  select e.id into v_actor
  from public.employees e
  where e.status = 'active'
    and e.deleted_at is null
    and e.full_name ilike '%Sandip%'
  order by e.created_at
  limit 1;
  if v_actor is null then
    select e.id into v_actor
    from public.employees e
    where e.status = 'active' and e.deleted_at is null
    order by e.created_at
    limit 1;
  end if;

  for r in
    select *
    from (
      values
        ('500050', 3, 'R-06', '5 ml tubes', 'TARSONS'),
        ('500020', 7, 'R-06', '2 ml tubes', 'TARSONS'),
        ('524020', 3, 'R-06', 'Cryo box (100 well)', 'TARSONS'),
        ('500000', 6, 'R-06', '0.5 ml centrifuge tube', 'TARSONS'),
        ('500010', 0, 'R-06', '1.5 ml', 'TARSONS'),
        ('500031', 2, 'R-06', '15 ml centrifuge tube', 'TARSONS'),
        ('500041', 2, 'R-06', '50 ml centrifuge tube', 'TARSONS'),
        ('000354', 1, 'R-07', 'Alcohol swabs', 'Medi grip'),
        ('510051', 15, 'R-07', '0.2 ml flat cap', 'TARSONS'),
        ('521020X', 5, 'R-07', '1 ml tips', 'TARSONS'),
        ('527106', 3, 'R-08', '1 ml filter tips', 'TARSONS'),
        ('527104', 7, 'R-08', '200 µl filter tips', 'TARSONS'),
        ('521010', 6, 'R-08', '200 µl tips', 'TARSONS'),
        ('582200', 1, 'R-09', 'Reagent Bottle Wide Mouth 30 ml', 'TARSONS'),
        ('582090', 1, 'R-09', 'Narrow-mouth bottle 15 ml', 'TARSONS'),
        ('582080', 2, 'R-09', 'Narrow-mouth bottle 8 ml', 'TARSONS'),
        ('582070', 2, 'R-09', 'Narrow-mouth bottle 4 ml', 'TARSONS'),
        ('LFS111MD', 1, 'R-09', 'Hand gloves (M)', 'Halyard'),
        ('LFS111LG', 1, 'R-09', 'Hand gloves (L)', 'Halyard'),
        ('LFS111SM', 1, 'R-09', 'Hand gloves (S)', 'Halyard'),
        ('940070', 1, 'R-09', 'Pasteur pipette 1 ml', 'TARSONS'),
        ('3021016', 2, 'R-09', 'Measuring cylinder 100 ml', 'BOROSIL'),
        ('3021021', 2, 'R-09', 'Measuring Cylinder 250 ml', 'BOROSIL'),
        ('582220', 1, 'R-10', 'Wide-mouth bottle 125 ml', 'TARSONS'),
        ('202070', 5, 'R-11', 'Cryo box (100-place)', 'TARSONS'),
        ('582230', 1, 'R-11', 'Wide-mouth bottle 250 ml', 'TARSONS')
    ) as t(catalog_number, target_boxes, rack, sheet_name, manufacturer)
  loop
    declare
      v_catalog_id uuid;
      v_catalog_name text;
      v_brand text;
    begin
      select c.id, c.name, c.brand_name
        into v_catalog_id, v_catalog_name, v_brand
      from public.inventory_catalog_items c
      where lower(btrim(c.catalog_number)) = lower(btrim(r.catalog_number))
        and c.status = 'active'
      order by c.updated_at desc
      limit 1;

      if v_catalog_id is null then
        raise exception 'Missing active catalog for catalogue # % (%)', r.catalog_number, r.sheet_name;
      end if;

      -- Backfill empty brand on catalog from sheet manufacturer when blank
      if coalesce(btrim(v_brand), '') = '' and coalesce(btrim(r.manufacturer), '') <> '' then
        update public.inventory_catalog_items
        set brand_name = r.manufacturer, updated_at = now()
        where id = v_catalog_id;
        v_brand := r.manufacturer;
      end if;

      select ps.id, ps.stock_code, ps.boxes_on_hand, ps.boxes_received
        into v_stock_id, v_stock_code, v_before, v_received
      from public.inventory_plastic_stock ps
      where ps.catalog_item_id = v_catalog_id
        and ps.status in ('active', 'depleted')
      order by
        case when lower(btrim(ps.manufacturer)) = lower(btrim(coalesce(v_brand, r.manufacturer))) then 0 else 1 end,
        ps.boxes_on_hand desc,
        ps.created_at desc
      limit 1;

      v_mfr := coalesce(nullif(btrim(v_brand), ''), r.manufacturer);
      v_size := coalesce(nullif(btrim(r.rack), ''), '1');
      v_status := case when r.target_boxes = 0 then 'depleted' else 'active' end;

      if v_stock_id is null then
        if r.target_boxes <= 0 then
          continue; -- nothing to insert for zero stock
        end if;

        v_stock_code :=
          'PLS-20261204-'
          || upper(substr(md5(r.catalog_number || r.sheet_name), 1, 6));

        insert into public.inventory_plastic_stock (
          stock_code,
          catalog_item_id,
          location_id,
          central_qr_id,
          manufacturer,
          size_label,
          boxes_on_hand,
          boxes_received,
          unit,
          total_cost,
          supplier_name,
          supplier_type,
          purchase_date,
          qty_chips,
          notes,
          received_by,
          status
        ) values (
          v_stock_code,
          v_catalog_id,
          v_loc_id,
          v_central_id,
          v_mfr,
          v_size,
          r.target_boxes,
          r.target_boxes,
          'pack',
          0,
          '',
          'external',
          current_date,
          '[1, 2, 5]'::jsonb,
          format('Physical count sync %s · %s · cat %s', r.rack, r.sheet_name, r.catalog_number),
          v_actor,
          'active'
        )
        returning id into v_stock_id;

        insert into public.inventory_plastic_movements (
          plastic_stock_id, movement_type, boxes, boxes_before, boxes_after,
          unit, employee_id, notes, created_by
        ) values (
          v_stock_id, 'receive', r.target_boxes, 0, r.target_boxes,
          'pack', v_actor,
          format('Physical count open balance %s (%s)', r.rack, r.sheet_name),
          v_actor
        );

        v_inserted := v_inserted + 1;
      elsif v_before is distinct from r.target_boxes then
        v_new_received := greatest(v_received, r.target_boxes);
        v_delta := abs(r.target_boxes - v_before);

        update public.inventory_plastic_stock
        set
          boxes_on_hand = r.target_boxes,
          boxes_received = v_new_received,
          status = v_status,
          manufacturer = case when btrim(manufacturer) = '' then v_mfr else manufacturer end,
          notes = format('Physical count sync %s · %s · cat %s', r.rack, r.sheet_name, r.catalog_number),
          updated_at = now()
        where id = v_stock_id;

        insert into public.inventory_plastic_movements (
          plastic_stock_id, movement_type, boxes, boxes_before, boxes_after,
          unit, employee_id, notes, created_by
        ) values (
          v_stock_id, 'adjust', v_delta, v_before, r.target_boxes,
          'pack', v_actor,
          format('Physical count sync %s → %s packs (%s %s)', v_before, r.target_boxes, r.rack, r.sheet_name),
          v_actor
        );

        v_updated := v_updated + 1;
      end if;
    end;
  end loop;

  -- Automated Extraction (no catalogue #): ensure 1 on hand
  select ps.id, ps.boxes_on_hand, ps.boxes_received
    into v_stock_id, v_before, v_received
  from public.inventory_plastic_stock ps
  join public.inventory_catalog_items c on c.id = ps.catalog_item_id
  where c.name ilike 'Automated Extraction%'
    and ps.status in ('active', 'depleted')
  order by ps.created_at desc
  limit 1;

  if v_stock_id is not null and v_before is distinct from 1 then
    update public.inventory_plastic_stock
    set
      boxes_on_hand = 1,
      boxes_received = greatest(v_received, 1),
      status = 'active',
      notes = 'Physical count sync R-06 · Automated extraction',
      updated_at = now()
    where id = v_stock_id;

    insert into public.inventory_plastic_movements (
      plastic_stock_id, movement_type, boxes, boxes_before, boxes_after,
      unit, employee_id, notes, created_by
    ) values (
      v_stock_id, 'adjust', abs(1 - v_before), v_before, 1,
      'pack', v_actor,
      'Physical count sync R-06 · Automated extraction',
      v_actor
    );
    v_updated := v_updated + 1;
  end if;

  raise notice 'Plastic count sync done: updated=% inserted=%', v_updated, v_inserted;
end;
$$;

commit;

-- =============================================================================
-- STEP 3 — verify
-- =============================================================================

with targets (catalog_number, target_boxes, sheet_name, rack) as (
  values
    ('500050', 3, '5 ml tubes', 'R-06'),
    ('500020', 7, '2 ml tubes', 'R-06'),
    ('524020', 3, 'Cryo box (100 well)', 'R-06'),
    ('500000', 6, '0.5 ml centrifuge tube', 'R-06'),
    ('500010', 0, '1.5 ml', 'R-06'),
    ('500031', 2, '15 ml centrifuge tube', 'R-06'),
    ('500041', 2, '50 ml centrifuge tube', 'R-06'),
    ('000354', 1, 'Alcohol swabs', 'R-07'),
    ('510051', 15, '0.2 ml flat cap', 'R-07'),
    ('521020X', 5, '1 ml tips', 'R-07'),
    ('527106', 3, '1 ml filter tips', 'R-08'),
    ('527104', 7, '200 µl filter tips', 'R-08'),
    ('521010', 6, '200 µl tips', 'R-08'),
    ('582200', 1, 'Reagent Bottle Wide Mouth 30 ml', 'R-09'),
    ('582090', 1, 'Narrow-mouth bottle 15 ml', 'R-09'),
    ('582080', 2, 'Narrow-mouth bottle 8 ml', 'R-09'),
    ('582070', 2, 'Narrow-mouth bottle 4 ml', 'R-09'),
    ('LFS111MD', 1, 'Hand gloves (M)', 'R-09'),
    ('LFS111LG', 1, 'Hand gloves (L)', 'R-09'),
    ('LFS111SM', 1, 'Hand gloves (S)', 'R-09'),
    ('940070', 1, 'Pasteur pipette 1 ml', 'R-09'),
    ('3021016', 2, 'Measuring cylinder 100 ml', 'R-09'),
    ('3021021', 2, 'Measuring Cylinder 250 ml', 'R-09'),
    ('582220', 1, 'Wide-mouth bottle 125 ml', 'R-10'),
    ('202070', 5, 'Cryo box (100-place)', 'R-11'),
    ('582230', 1, 'Wide-mouth bottle 250 ml', 'R-11')
)
select
  t.rack,
  t.sheet_name,
  t.catalog_number,
  t.target_boxes,
  c.name,
  ps.boxes_on_hand,
  ps.boxes_received,
  ps.status,
  ps.stock_code,
  case when ps.boxes_on_hand = t.target_boxes then 'MATCH' else 'MISMATCH' end as check
from targets t
left join public.inventory_catalog_items c
  on lower(btrim(c.catalog_number)) = lower(btrim(t.catalog_number))
 and c.status = 'active'
left join lateral (
  select ps.*
  from public.inventory_plastic_stock ps
  where ps.catalog_item_id = c.id
    and ps.status in ('active', 'depleted')
  order by ps.updated_at desc
  limit 1
) ps on true
order by t.rack, t.catalog_number;
