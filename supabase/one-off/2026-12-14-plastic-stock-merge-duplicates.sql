-- One-off (Supabase SQL editor).
-- Find duplicate plastic-ware stock lines (same catalog item + location + usage area)
-- and merge packs onto the oldest keeper row.
--
-- Run STEP 1 first and review the groups.
-- Then run STEP 2 to add quantities and remove the extra rows.
-- Void rows are ignored. Movements and alert-log rows are re-pointed before delete.

-- =============================================================================
-- STEP 1 — check duplicate plastic ware
-- =============================================================================

select
  c.name as item_name,
  c.catalog_number,
  c.brand_name,
  loc.name as location_name,
  cq.name as usage_area,
  count(*) as duplicate_rows,
  sum(ps.boxes_on_hand) as combined_on_hand,
  sum(ps.boxes_received) as combined_received,
  array_agg(ps.stock_code order by ps.created_at, ps.id) as stock_codes,
  array_agg(ps.size_label order by ps.created_at, ps.id) as sizes,
  array_agg(ps.manufacturer order by ps.created_at, ps.id) as manufacturers,
  array_agg(ps.boxes_on_hand order by ps.created_at, ps.id) as on_hand_each,
  array_agg(ps.status order by ps.created_at, ps.id) as statuses
from public.inventory_plastic_stock ps
join public.inventory_catalog_items c on c.id = ps.catalog_item_id
join public.inventory_locations loc on loc.id = ps.location_id
left join public.inventory_central_qrs cq on cq.id = ps.central_qr_id
where ps.status <> 'void'
group by
  ps.catalog_item_id,
  ps.location_id,
  ps.central_qr_id,
  c.name,
  c.catalog_number,
  c.brand_name,
  loc.name,
  cq.name
having count(*) > 1
order by c.name, loc.name;

-- Detail rows that belong to a duplicate group
select
  ps.id,
  ps.stock_code,
  c.name as item_name,
  c.catalog_number,
  ps.size_label,
  ps.manufacturer,
  loc.name as location_name,
  cq.name as usage_area,
  ps.boxes_on_hand,
  ps.boxes_received,
  ps.status,
  ps.created_at
from public.inventory_plastic_stock ps
join public.inventory_catalog_items c on c.id = ps.catalog_item_id
join public.inventory_locations loc on loc.id = ps.location_id
left join public.inventory_central_qrs cq on cq.id = ps.central_qr_id
where ps.status <> 'void'
  and exists (
    select 1
    from public.inventory_plastic_stock other
    where other.status <> 'void'
      and other.catalog_item_id = ps.catalog_item_id
      and other.location_id = ps.location_id
      and other.central_qr_id is not distinct from ps.central_qr_id
      and other.id <> ps.id
  )
order by c.name, ps.created_at, ps.id;

-- =============================================================================
-- STEP 2 — merge duplicates: sum qty onto keeper, move history, delete extras
-- =============================================================================

begin;

do $$
declare
  g record;
  v_keeper uuid;
  v_dup uuid;
  v_on_hand integer;
  v_received integer;
  v_cost numeric(18, 4);
  v_manufacturer text;
  v_size text;
  v_merged integer := 0;
  has_alert_log boolean := to_regclass('public.inventory_alert_log') is not null;
begin
  for g in
    select
      ps.catalog_item_id,
      ps.location_id,
      ps.central_qr_id
    from public.inventory_plastic_stock ps
    where ps.status <> 'void'
    group by ps.catalog_item_id, ps.location_id, ps.central_qr_id
    having count(*) > 1
  loop
    select ps.id
      into v_keeper
    from public.inventory_plastic_stock ps
    where ps.status <> 'void'
      and ps.catalog_item_id = g.catalog_item_id
      and ps.location_id = g.location_id
      and ps.central_qr_id is not distinct from g.central_qr_id
    order by ps.created_at asc, ps.id asc
    limit 1;

    select
      coalesce(sum(ps.boxes_on_hand), 0),
      coalesce(sum(ps.boxes_received), 0),
      coalesce(sum(ps.total_cost), 0)
      into v_on_hand, v_received, v_cost
    from public.inventory_plastic_stock ps
    where ps.status <> 'void'
      and ps.catalog_item_id = g.catalog_item_id
      and ps.location_id = g.location_id
      and ps.central_qr_id is not distinct from g.central_qr_id;

    select coalesce(
      nullif(btrim(k.manufacturer), ''),
      (
        select nullif(btrim(d.manufacturer), '')
        from public.inventory_plastic_stock d
        where d.status <> 'void'
          and d.catalog_item_id = g.catalog_item_id
          and d.location_id = g.location_id
          and d.central_qr_id is not distinct from g.central_qr_id
          and d.id <> v_keeper
          and btrim(d.manufacturer) <> ''
        order by d.created_at asc
        limit 1
      ),
      ''
    )
      into v_manufacturer
    from public.inventory_plastic_stock k
    where k.id = v_keeper;

    select case
      when k.size_label ~* '^r-[0-9]+$' then coalesce(
        (
          select d.size_label
          from public.inventory_plastic_stock d
          where d.status <> 'void'
            and d.catalog_item_id = g.catalog_item_id
            and d.location_id = g.location_id
            and d.central_qr_id is not distinct from g.central_qr_id
            and d.id <> v_keeper
            and d.size_label !~* '^r-[0-9]+$'
            and btrim(d.size_label) <> ''
          order by d.created_at desc
          limit 1
        ),
        k.size_label
      )
      else k.size_label
    end
      into v_size
    from public.inventory_plastic_stock k
    where k.id = v_keeper;

    if v_received < 1 then
      v_received := 1;
    end if;
    if v_on_hand > v_received then
      v_received := v_on_hand;
    end if;

    update public.inventory_plastic_stock
    set
      boxes_on_hand = v_on_hand,
      boxes_received = v_received,
      total_cost = v_cost,
      manufacturer = coalesce(v_manufacturer, manufacturer),
      size_label = coalesce(nullif(btrim(v_size), ''), size_label),
      status = case when v_on_hand > 0 then 'active' else 'depleted' end,
      notes = trim(both ' ·' from concat_ws(' · ', nullif(btrim(notes), ''), 'Merged duplicate plastic stock')),
      updated_at = now()
    where id = v_keeper;

    for v_dup in
      select ps.id
      from public.inventory_plastic_stock ps
      where ps.status <> 'void'
        and ps.catalog_item_id = g.catalog_item_id
        and ps.location_id = g.location_id
        and ps.central_qr_id is not distinct from g.central_qr_id
        and ps.id <> v_keeper
    loop
      update public.inventory_plastic_movements
      set plastic_stock_id = v_keeper
      where plastic_stock_id = v_dup;

      if has_alert_log then
        delete from public.inventory_alert_log a
        where a.subject_type = 'plastic_stock'
          and a.subject_id = v_dup
          and exists (
            select 1
            from public.inventory_alert_log k
            where k.subject_type = 'plastic_stock'
              and k.subject_id = v_keeper
              and k.alert_date = a.alert_date
              and k.alert_kind = a.alert_kind
          );

        update public.inventory_alert_log
        set subject_id = v_keeper
        where subject_type = 'plastic_stock'
          and subject_id = v_dup;
      end if;

      delete from public.inventory_plastic_stock
      where id = v_dup;

      v_merged := v_merged + 1;
    end loop;
  end loop;

  raise notice 'Merged % duplicate plastic stock row(s).', v_merged;
end $$;

commit;

-- =============================================================================
-- STEP 3 — confirm no duplicate groups remain
-- =============================================================================

select
  c.name as item_name,
  count(*) as duplicate_rows
from public.inventory_plastic_stock ps
join public.inventory_catalog_items c on c.id = ps.catalog_item_id
where ps.status <> 'void'
group by ps.catalog_item_id, ps.location_id, ps.central_qr_id, c.name
having count(*) > 1;
