-- Import -20C spreadsheet stock into -20° Freezer-2.
begin;

select pg_advisory_xact_lock(hashtext('inventory_freezer_2_import_20261228'));
lock table public.inventory_categories, public.inventory_catalog_items,
           public.inventory_lots, public.inventory_movements in share row exclusive mode;

create temporary table freezer_import (
  sheet_row integer primary key,
  name text not null,
  brand text not null,
  catalog_number text not null,
  container_count integer not null,
  unit text not null,
  amount numeric not null,
  category_code text not null,
  expiry_date date,
  notes text not null,
  aliases text[] not null
) on commit drop;

insert into freezer_import values
  (3, 'NFW', 'dx/dt', 'RW100', 4, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 3; Storage: Box 1; Spreadsheet quantity: 4; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY['Nuclease-Free Water']::text[]),
  (7, 'MYB_FP', 'EUROFINS GENOMICS', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (8, 'MYB_RP', 'EUROFINS GENOMICS', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (9, 'IR3V2', '', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (10, 'PRIMERS', 'SAHAGENE', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (14, 'HF PCR MASTERMIX 2X WITH DYE', 'G2P PVT', 'PCR005S', 1, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 14; Storage: BOX 34; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (15, 'RIBONUCLEASE A', 'SRL', '96710', 1, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 15; Storage: BOX 34; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (16, 'PFU (BLUE COLOUR CAP)', '', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (17, 'ATLAS GF MASTERMIX (5X)', 'DX/DT', 'R2420', 1, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 17; Storage: BOX 34; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (18, 'PRIMER', '', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (22, 'LEO PRIME 2X MASTERMIX', 'DX/DT', '28220', 34, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 22; Storage: BOX 17 (TESTING MASTERMIX); Spreadsheet quantity: 34; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (23, 'ATLAS GF MASTERMIX (5X)', 'DX/DT', 'R2420', 10, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 23; Storage: BOX 17 (TESTING MASTERMIX); Spreadsheet quantity: 10; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (24, 'PINE 2X PCR MASTERMIX', 'REGENE BIOLOGICS', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (25, 'POWERPOL 2X PCR MIX', 'AB CLONAL', 'RM20387', 5, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 25; Storage: BOX 17 (TESTING MASTERMIX); Spreadsheet quantity: 5; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (26, 'KAPA TAQ PLUS DYE 2X', 'KAPA BIOSYSTEMS', 'KM1002', 3, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 26; Storage: BOX 17 (TESTING MASTERMIX); Spreadsheet quantity: 3; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (27, 'LEO MASTERMIX 2X HIGH GC', 'DX/DT', 'R8120', 1, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 27; Storage: BOX 17 (TESTING MASTERMIX); Spreadsheet quantity: 1; Spreadsheet name: LEO MASEMIX 2X HIGH GC TARGETS; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (28, '2X C9 TAQ PCR MASTERMIX', 'GCC BIOTECH', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (29, 'RTAQ PRE MIX TAQ VERSION 2.0', 'TAKARA', 'R004', 12, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 29; Storage: BOX 17 (TESTING MASTERMIX); Spreadsheet quantity: 12; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (33, 'TAQ DNA POLYMERASE', 'DX/DT', 'R1101', 34, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 33; Storage: BOX 19; Spreadsheet quantity: 33 +1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY['Taq DNA Polymerase']::text[]),
  (37, '10X TAQ REACTION BUFFER', 'DX/DT', 'R1110', 30, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 37; Storage: BOX 16; Spreadsheet quantity: 30; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (38, '10X EX TAQ BUFFER', 'TAKARA', 'SD0307', 16, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 38; Storage: BOX 16; Spreadsheet quantity: 16; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (42, 'LEO MASTERMIX 2X HIGH GC', 'DX/DT', 'R8120', 1, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 42; Storage: SEMA HRM PRIMERS; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (46, 'LEO PRIME 2X MASTERMIX', 'DX/DT', '28220', 1, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 46; Storage: SUSH STOCK SANGER PRIMERS; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (47, 'LEO MASTERMIX 2X HIGH GC', 'DX/DT', 'R8120', 1, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 47; Storage: SUSH STOCK SANGER PRIMERS; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (51, 'LEO MASTERMIX 2X HIGH GC', 'DX/DT', 'R8120', 13, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 51; Storage: BOX 18; Spreadsheet quantity: 13; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (55, 'DNTP MIXER', 'TAKARA', 'SD0304', 10, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 55; Storage: BOX 21; Spreadsheet quantity: 10; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (56, 'EXTRAPURE DNTP MIX (2.5mM RICH)', 'DX/DT', 'RN101-1', 33, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 56; Storage: BOX 21; Spreadsheet quantity: 33; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (57, 'ULAPURE DNTP MIX', 'DX/DT', 'RN100', 2, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 57; Storage: BOX 21; Spreadsheet quantity: 2; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (61, 'ATLAS GF MASTERMIX (5X)', 'DX/DT', 'R2420', 3, 'mL', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 61; Storage: CARDIOLOGY PRIMERS; Spreadsheet quantity: 3; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (62, 'pEXA258 (2ug)', '', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (66, 'HRM MASTERMIX 2X', 'QIAGEN', '206544-HRM', 13, 'mL', 1.3, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 66; Storage: BOX 3 (HRM MASTERMIX); Spreadsheet quantity: 13; Spreadsheet catalogue number: 206544; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY['HRM Master Mix']::text[]),
  (70, '50bp DNA LADDER', 'BARCODE BIOSCIENCES', 'BBS_MBL001', 4, 'pcs (Pieces)', 1, 'REAGENTS', '2027-07-31', 'Imported from -20C spreadsheet, row 70; Storage: BARDCODE BIOSCIENCE; Spreadsheet quantity: 4; Expiry as recorded: 7/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (71, '1 kb DNA LADDER', 'BARCODE BIOSCIENCES', 'BBS_MBL003', 1, 'pcs (Pieces)', 1, 'REAGENTS', '2027-04-30', 'Imported from -20C spreadsheet, row 71; Storage: BARDCODE BIOSCIENCE; Spreadsheet quantity: 1; Expiry as recorded: 4/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (72, '100bp DNA LADDER', 'BARCODE BIOSCIENCES', 'BBS_MBL002', 6, 'pcs (Pieces)', 1, 'REAGENTS', '2027-11-30', 'Imported from -20C spreadsheet, row 72; Storage: BARDCODE BIOSCIENCE; Spreadsheet quantity: 6; Expiry as recorded: 11/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (76, 'MgSO4 (100mM)', 'NEB', 'B1003S', 1, 'pcs (Pieces)', 1, 'REAGENTS', '2025-05-31', 'Imported from -20C spreadsheet, row 76; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: 5/2025; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (77, '10X ISOTHERMAL AMPLIFICATION BUFFER', 'NEB', 'B0537S', 1, 'pcs (Pieces)', 1, 'REAGENTS', '2023-11-30', 'Imported from -20C spreadsheet, row 77; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: 11/2023; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (78, 'BST 2.0 WARM START DNA POLYMERASE KIT', 'NEB', 'M0538M', 1, 'kit', 1, 'KITS', '2023-03-31', 'Imported from -20C spreadsheet, row 78; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: 3/2023; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (79, '2X C9 TAQ PCR MASTERMIX KIT', 'GCC BIOTECH', '', 0, '', 0, 'REAGENTS', NULL, '', ARRAY[]::text[]),
  (80, 'BST 2.0 WARM START DNA POLYMERASE KIT', 'NEB', 'M0538M', 1, 'kit', 1, 'KITS', '2022-11-30', 'Imported from -20C spreadsheet, row 80; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: 11/2022; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (81, 'KAPA SYBR FAST ROX- LOW (50X)', 'KAPA BIOSYSTEM', 'KD4601', 1, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 81; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (82, 'KAPA SYBR FAST ROX- HIGH (50X)', 'KAPA BIOSYSTEM', 'KD4600', 1, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 82; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (83, 'URACIL DNA GLYCOSYLASE KIT', 'THERMO SCIENTIFIC', 'EN0361', 1, 'kit', 1, 'KITS', NULL, 'Imported from -20C spreadsheet, row 83; Storage: BOX 14; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (87, 'miRCURY LNA miRNA PROBE ASSAY(200)', 'QIAGEN', '339350', 3, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 87; Storage: BOX 11; Spreadsheet quantity: 3; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (88, 'miRCURY LNA PROBE PCR KIT (200)', 'QIAGEN', '339371', 3, 'kit', 1, 'KITS', '2024-08-09', 'Imported from -20C spreadsheet, row 88; Storage: BOX 11; Spreadsheet quantity: 3; Expiry as recorded: 9/8/2024; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (89, 'miRCURY LNA RT KIT (200)', 'QIAGEN', '339340', 3, 'kit', 1, 'KITS', '2023-08-31', 'Imported from -20C spreadsheet, row 89; Storage: BOX 11; Spreadsheet quantity: 3; Expiry as recorded: 8/2023; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (93, 'HEMOKLENTAQ DNA POLYMERASE KIT', 'NEB', 'MO332L', 2, 'kit', 1, 'KITS', '2027-10-31', 'Imported from -20C spreadsheet, row 93; Storage: HEMOKLENTAQ; Spreadsheet quantity: 2; Expiry as recorded: 10/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (97, 'NATIVE BARCODING KIT 24 V14', 'OXFORD NANOPORE KIT', 'SQK-NBD114.24', 1, 'kit', 1, 'KITS', NULL, 'Imported from -20C spreadsheet, row 97; Storage: NANOPORE; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (101, 'T4 DNA LIGASE KIT', 'NEB', 'M0202S', 4, 'kit', 1, 'KITS', '2028-09-30', 'Imported from -20C spreadsheet, row 101; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 4; Expiry as recorded: 9/2028; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (102, 'HRM TYPE-it (460) PCR KIT', 'QIAGEN', '206544', 4, 'kit', 1, 'KITS', '2027-05-12', 'Imported from -20C spreadsheet, row 102; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 4; Expiry as recorded: 12/5/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (103, 'BLUNT/TA LIGASE MASTERMIX', 'NEB', 'M0367S', 1, 'mL', 1, 'REAGENTS', '2028-03-31', 'Imported from -20C spreadsheet, row 103; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: 3/2028; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (104, 'NEB NEXT QUICK LIGASE MODULE', 'NEB', 'E6056S', 2, 'pcs (Pieces)', 1, 'REAGENTS', '2028-02-29', 'Imported from -20C spreadsheet, row 104; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 2; Expiry as recorded: 2/2028; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (105, 'NEB NEXT ULTRA II END REPAIR/dA-TAILING MODULE', 'NEB', 'E7546S', 2, 'pcs (Pieces)', 1, 'REAGENTS', '2027-04-30', 'Imported from -20C spreadsheet, row 105; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 2; Expiry as recorded: 4/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (106, 'CHICKEN IgY ELISA KIT', 'ELK BIOTECHNOLOGY', 'ELK9182', 1, 'kit', 1, 'KITS', '2027-04-20', 'Imported from -20C spreadsheet, row 106; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: 20/4/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (107, 'pUC19', 'SRL', '48402', 1, 'pcs (Pieces)', 1, 'REAGENTS', '2027-04-02', 'Imported from -20C spreadsheet, row 107; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: 2/4/2027; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (108, 'T4 DNA LIGASE RC', 'SRL', '67428', 1, 'pcs (Pieces)', 1, 'REAGENTS', '2028-05-29', 'Imported from -20C spreadsheet, row 108; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: 29/5/2028; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (109, 'IgG FRACTION MONOCLONAL MOUSE ANTIBIOTIN', 'JACKSON IMUNO RESEARCH LAB', '200-002-211', 1, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 109; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (110, 'IgG FRACTION MONOCLONAL MOUSE ANTIDIGOXIN', 'JACKSON IMUNO RESEARCH LAB', '200-002-156', 1, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 110; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]),
  (111, 'IgG FRACTION MONOCLONAL MOUSE ANTIFLURESCEIN (FITC)', 'JACKSON IMUNO RESEARCH LAB', '200-002-037', 1, 'pcs (Pieces)', 1, 'REAGENTS', NULL, 'Imported from -20C spreadsheet, row 111; Storage: OUTSIDE BOX/ SEPARATE KIT; Spreadsheet quantity: 1; Expiry as recorded: N/A; Purchase date: N/A (recorded as import date)', ARRAY[]::text[]);

do $$
declare
  r record;
  v_location uuid;
  v_central uuid;
  v_kits uuid;
  v_category uuid;
  v_item public.inventory_catalog_items%rowtype;
  v_matches integer;
  v_lot uuid;
  v_code text;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_created integer := 0;
begin
  select id into v_location from public.inventory_locations
   where code = '30MG/CD/DF-02' and status = 'active';
  if v_location is null then
    raise exception 'Active location 30MG/CD/DF-02 (-20° Freezer-2) was not found.';
  end if;

  select id into v_central from public.inventory_central_qrs
   where kind = 'inside_lab' and status = 'active';
  if v_central is null then
    raise exception 'Active Inside lab usage area was not found.';
  end if;

  select count(*) into v_matches from public.inventory_categories
   where lower(btrim(name)) in ('kit', 'kits') or code in ('KIT', 'KITS');
  if v_matches > 1 then
    raise exception 'More than one Kits category exists.';
  end if;
  select id into v_kits from public.inventory_categories
   where lower(btrim(name)) in ('kit', 'kits') or code in ('KIT', 'KITS');

  if v_kits is null then
    insert into public.inventory_categories
      (code, name, sort_order, deduction_mode, default_alert_mode,
       default_velocity_days, default_expiry_lead_days, is_system)
    select 'KITS', 'Kits', coalesce(max(sort_order), 0) + 10, 'measured', 'both', 15, 15, false
      from public.inventory_categories
    returning id into v_kits;
  elsif exists (
    select 1 from public.inventory_categories where id = v_kits and deduction_mode <> 'measured'
  ) then
    raise exception 'The existing Kits category must use measured deduction to store inventory lots.';
  end if;

  for r in select * from freezer_import order by sheet_row loop
    if btrim(r.catalog_number) = '' then
      raise notice 'Skipping spreadsheet row % (%): no catalogue number.', r.sheet_row, r.name;
      continue;
    end if;

    if r.category_code = 'KITS' then
      v_category := v_kits;
    else
      select id into v_category from public.inventory_categories where code = r.category_code;
      if v_category is null then
        raise exception 'Inventory category % was not found.', r.category_code;
      end if;
    end if;

    select * into v_item from public.inventory_catalog_items
     where lower(btrim(catalog_number)) = lower(btrim(r.catalog_number));

    if not found then
      select count(*) into v_matches
        from public.inventory_catalog_items c
       where btrim(c.catalog_number) = ''
         and exists (
           select 1 from unnest(array_append(r.aliases, r.name)) a(name)
            where regexp_replace(lower(c.name), '[^[:alnum:]]+', '', 'g')
                = regexp_replace(lower(a.name), '[^[:alnum:]]+', '', 'g')
         );
      if v_matches > 1 then
        raise exception 'Multiple catalog items match spreadsheet row % (%).', r.sheet_row, r.name;
      end if;
      select c.* into v_item
        from public.inventory_catalog_items c
       where btrim(c.catalog_number) = ''
         and exists (
           select 1 from unnest(array_append(r.aliases, r.name)) a(name)
            where regexp_replace(lower(c.name), '[^[:alnum:]]+', '', 'g')
                = regexp_replace(lower(a.name), '[^[:alnum:]]+', '', 'g')
         );
    end if;

    if v_item.id is null then
      if exists (
        select 1 from public.inventory_catalog_items c
         where c.category_id = v_category and lower(btrim(c.name)) = lower(btrim(r.name))
      ) then
        raise exception 'Catalog item % already exists with a different catalogue number.', r.name;
      end if;
      insert into public.inventory_catalog_items
        (category_id, name, brand_name, catalog_number, cas_number, unit, default_qty_chips,
         alert_mode, reorder_qty, velocity_days, expiry_lead_days, notes)
      select c.id, r.name, r.brand, r.catalog_number, '', r.unit,
             case when r.unit = 'mL' then '[0.1, 0.5, 1]'::jsonb else '[1]'::jsonb end,
             c.default_alert_mode, c.default_reorder_qty, c.default_velocity_days,
             c.default_expiry_lead_days, ''
        from public.inventory_categories c where c.id = v_category
      returning * into v_item;
    else
      if v_item.status <> 'active' then
        raise exception 'Catalog item % is inactive.', v_item.name;
      end if;
      if r.category_code = 'KITS' and v_item.category_id <> v_kits and exists (
        select 1 from public.inventory_catalog_items c
         where c.category_id = v_kits and c.id <> v_item.id
           and lower(btrim(c.name)) = lower(btrim(v_item.name))
      ) then
        raise exception 'Cannot move % to Kits because that category already contains the same name.', v_item.name;
      end if;

      update public.inventory_catalog_items c
         set catalog_number = case when btrim(c.catalog_number) = '' then r.catalog_number else c.catalog_number end,
             brand_name = case when btrim(c.brand_name) = '' then r.brand else c.brand_name end,
             category_id = case when r.category_code = 'KITS' then v_kits else c.category_id end,
             unit = case
               when r.unit = 'mL'
                and not exists (select 1 from public.inventory_lots l where l.catalog_item_id = c.id)
               then r.unit else c.unit end
       where c.id = v_item.id
      returning c.* into v_item;
    end if;

    for n in 1..r.container_count loop
      v_lot := md5('inventory-freezer-2-import-20261228:' || r.sheet_row || ':' || n)::uuid;
      if exists (select 1 from public.inventory_lots where id = v_lot) then
        continue;
      end if;
      loop
        v_code := 'LOT-' || to_char(now() at time zone 'UTC', 'YYYYMMDD') || '-' ||
                  upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
        exit when not exists (select 1 from public.inventory_lots where lot_code = v_code);
      end loop;

      insert into public.inventory_lots
        (id, lot_code, qr_token, catalog_item_id, location_id, central_qr_id,
         supplier_name, supplier_type, purchase_date, received_qty, remaining_qty, unit,
         total_cost, component_cost_total, origin, counts_toward_purchase_expense,
         expiry_date, qty_chips, status, notes)
      values
        (v_lot, v_code,
         replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
         v_item.id, v_location, v_central, 'N/A', 'external', v_today,
         r.amount, r.amount, r.unit, 0, 0, 'purchase', false,
         r.expiry_date,
         case when r.unit = 'mL' then '[0.1, 0.5, 1]'::jsonb else '[1]'::jsonb end,
         'active', r.notes);

      insert into public.inventory_movements
        (lot_id, movement_type, qty, qty_before, qty_after, unit, notes)
      values (v_lot, 'receive', r.amount, 0, r.amount, r.unit, 'Opening stock import: -20° Freezer-2');
      v_created := v_created + 1;
    end loop;
  end loop;

  raise notice 'Created % inventory lots in -20° Freezer-2.', v_created;
end;
$$;

commit;

notify pgrst, 'reload schema';
