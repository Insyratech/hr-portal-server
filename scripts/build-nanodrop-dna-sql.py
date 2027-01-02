#!/usr/bin/env python3
"""Build the review SQL that records NanoDrop DNA tubes in -20° Freezer-1."""

from __future__ import annotations

import hashlib
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook

WORKBOOK = Path(
    "/Users/sandip/Downloads/Development/HR Portal/inventory-data-as-per-31st-dec-2026/Nano Drop Readings.xlsx"
)
OUTPUT = Path(
    "/Users/sandip/Downloads/Development/HR Portal/Backend/supabase/one-off/2027-01-02-nanodrop-dna-freezer-1.sql"
)
CHECK = Path(
    "/Users/sandip/Downloads/Development/HR Portal/Backend/supabase/one-off/2027-01-02-nanodrop-dna-freezer-1-check.sql"
)

LOCATION_NAME = "-20° Freezer-1"
LOCATION_CODE = "30MG/CD/DF-1"
CATALOG_NAME = "DNA samples"
IMPORT_DATE = "2026-12-31"
IMPORT_KEY = "inventory-nanodrop-dna-2026-12-31"


@dataclass
class Reading:
    sheet: str
    row: int
    column: str
    batch: str
    sample_id: str
    person: str = ""
    recorded_on: str = ""
    concentration: str = ""
    ratio_name: str = "A260/A280"
    ratio: str = ""
    a230: str = ""
    weight: str = ""


def text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, float):
        return format(value, ".10g")
    return str(value).strip()


def sql_literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def lot_id(reading: Reading) -> str:
    key = f"{IMPORT_KEY}:{reading.sheet}:{reading.row}:{reading.column}"
    return str(__import__("uuid").UUID(hashlib.md5(key.encode()).hexdigest()))


def notes_for(reading: Reading) -> str:
    parts = [
        "NanoDrop DNA sample.",
        f"Sheet: {reading.sheet.strip()}.",
        f"Workbook row {reading.row}, column {reading.column}.",
        f"Sample: {reading.sample_id}.",
        "Volume not recorded.",
    ]
    if reading.person:
        parts.append(f"Person: {reading.person}.")
    if reading.recorded_on:
        parts.append(f"Date: {reading.recorded_on}.")
    parts.append(
        f"Concentration: {reading.concentration}."
        if reading.concentration
        else "Concentration not recorded."
    )
    if reading.ratio:
        parts.append(f"{reading.ratio_name}: {reading.ratio}.")
    if reading.a230:
        parts.append(f"A260/A230: {reading.a230}.")
    if reading.weight:
        parts.append(f"Weight (g): {reading.weight}.")
    return " ".join(parts)


def add(
    readings: list[Reading],
    *,
    sheet: str,
    row: int,
    column: str,
    batch: str,
    sample: object,
    concentration: object = None,
    ratio: object = None,
    ratio_name: str = "A260/A280",
    a230: object = None,
    weight: object = None,
    person: str = "",
    recorded_on: object = None,
) -> None:
    sample_id = text(sample)
    if not sample_id:
        return
    readings.append(
        Reading(
            sheet=sheet,
            row=row,
            column=column,
            batch=batch,
            sample_id=sample_id,
            person=person,
            recorded_on=text(recorded_on),
            concentration=text(concentration),
            ratio_name=ratio_name,
            ratio=text(ratio),
            a230=text(a230),
            weight=text(weight),
        )
    )


def parse_workbook() -> list[Reading]:
    workbook = load_workbook(WORKBOOK, data_only=True)
    readings: list[Reading] = []

    sheet = "Malla Reddy NanoDrop Readings"
    ws = workbook[sheet]
    batch_no = ""
    for row in range(2, ws.max_row + 1):
        add(
            readings,
            sheet=sheet,
            row=row,
            column="A",
            batch="Malla Reddy · Samples 1-27",
            sample=ws.cell(row, 1).value,
            concentration=ws.cell(row, 2).value,
            ratio=ws.cell(row, 3).value,
        )
        batch_cell = text(ws.cell(row, 5).value)
        if batch_cell:
            batch_no = batch_cell
        if text(ws.cell(row, 6).value):
            if not batch_no:
                raise SystemExit(f"Malla Reddy row {row} has a sample before a batch number.")
            add(
                readings,
                sheet=sheet,
                row=row,
                column="F",
                batch=f"Malla Reddy · Batch {batch_no}",
                sample=ws.cell(row, 6).value,
                concentration=ws.cell(row, 7).value,
                ratio=ws.cell(row, 8).value,
            )

    sheet = "OneDNA Patient Samples"
    ws = workbook[sheet]
    for row in range(2, ws.max_row + 1):
        add(
            readings,
            sheet=sheet,
            row=row,
            column="A",
            batch="OneDNA · Patient samples",
            sample=ws.cell(row, 1).value,
            concentration=ws.cell(row, 2).value,
            ratio=ws.cell(row, 3).value,
            a230=ws.cell(row, 4).value,
        )
        add(
            readings,
            sheet=sheet,
            row=row,
            column="E",
            batch="OneDNA · Aliquots and controls",
            sample=ws.cell(row, 5).value,
            concentration=ws.cell(row, 6).value,
            ratio=ws.cell(row, 7).value,
        )

    sheet = "Lab Samples"
    ws = workbook[sheet]
    person = ""
    for row in range(2, ws.max_row + 1):
        name = text(ws.cell(row, 2).value)
        if name:
            person = name
        sample = ws.cell(row, 3).value
        concentration = ws.cell(row, 5).value
        if not text(sample) and not text(concentration):
            continue
        if not person:
            raise SystemExit(f"Lab Samples row {row} has a reading before a person name.")
        add(
            readings,
            sheet=sheet,
            row=row,
            column="C",
            batch=f"Lab Samples · {person}",
            sample=sample if text(sample) else person,
            concentration=concentration,
            ratio=ws.cell(row, 6).value,
            a230=ws.cell(row, 7).value,
            person=person,
            recorded_on=ws.cell(row, 4).value,
        )

    sheet = "Unprocessed Samples Readings"
    ws = workbook["Unprocessed Samples Readings "]
    for row in range(2, ws.max_row + 1):
        add(
            readings,
            sheet=sheet,
            row=row,
            column="A",
            batch="Unprocessed samples",
            sample=ws.cell(row, 1).value,
            concentration=ws.cell(row, 2).value,
            ratio=ws.cell(row, 3).value,
            ratio_name="A260/280",
        )

    sheet = "Validation"
    ws = workbook[sheet]
    for row in range(2, ws.max_row + 1):
        add(
            readings,
            sheet=sheet,
            row=row,
            column="A",
            batch="Validation",
            sample=ws.cell(row, 1).value,
            concentration=ws.cell(row, 2).value,
            ratio=ws.cell(row, 3).value,
            ratio_name="280/260",
        )

    sheet = "MicroBiome"
    ws = workbook[sheet]
    for row in range(2, ws.max_row + 1):
        sample = text(ws.cell(row, 2).value)
        if not sample:
            continue
        if sample.startswith("CV"):
            batch = "MicroBiome · CV"
        elif sample in {"1", "2", "3", "4", "5"}:
            batch = "MicroBiome · Numbered"
        else:
            batch = "MicroBiome · Other"
        add(
            readings,
            sheet=sheet,
            row=row,
            column="B",
            batch=batch,
            sample=sample,
            concentration=ws.cell(row, 3).value,
            ratio=ws.cell(row, 4).value,
            a230=ws.cell(row, 5).value,
            weight=ws.cell(row, 6).value,
        )

    sheet = "R&D"
    ws = workbook[sheet]
    recorded_on = ""
    person = ""
    for row in range(1, ws.max_row + 1):
        left = text(ws.cell(row, 1).value)
        right_person = text(ws.cell(row, 5).value)
        if left and not text(ws.cell(row, 2).value) and left not in {"Version"}:
            if left.startswith("Mix "):
                continue
            recorded_on = left
            person = right_person
            continue
        if right_person and not left:
            person = right_person
            continue
        if not left or left == "Version" or not text(ws.cell(row, 2).value):
            continue
        if not recorded_on:
            raise SystemExit(f"R&D row {row} has a reading before a date.")
        batch = f"R&D · {recorded_on}"
        if person:
            batch = f"{batch} · {person}"
        add(
            readings,
            sheet=sheet,
            row=row,
            column="A",
            batch=batch,
            sample=left,
            concentration=ws.cell(row, 2).value,
            ratio=ws.cell(row, 3).value,
            a230=ws.cell(row, 4).value,
            person=person,
            recorded_on=recorded_on,
        )
        retaken = text(ws.cell(row, 6).value)
        if retaken:
            add(
                readings,
                sheet=sheet,
                row=row,
                column="F",
                batch=f"R&D · {recorded_on} · {person} re-taken",
                sample=retaken,
                concentration=ws.cell(row, 7).value,
                ratio=ws.cell(row, 8).value,
                a230=ws.cell(row, 9).value,
                person=person,
                recorded_on=recorded_on,
            )

    sheet = "Positive controls"
    ws = workbook[sheet]
    dated_on = ""
    purification = False
    t_controls = False
    for row in range(2, ws.max_row + 1):
        left = text(ws.cell(row, 1).value)
        if left == "Purification QC":
            purification = True
            continue
        if left == "T1":
            t_controls = True
        mid = text(ws.cell(row, 5).value)
        dated_sample = text(ws.cell(row, 6).value)
        if mid and dated_sample.startswith("L02") and not mid.startswith("L0"):
            dated_on = mid
        if left:
            if t_controls or left in {"T1", "T2", "T3", "T4", "T6", "T7"} or (
                t_controls and left == "IC"
            ):
                batch = "Positive controls · T controls"
            elif purification:
                batch = "Positive controls · Purification QC"
            elif left.startswith("L02"):
                batch = "Positive controls · L02"
            elif left.startswith("L03"):
                batch = "Positive controls · L03"
            elif left.startswith("L01"):
                batch = "Positive controls · L01"
            else:
                batch = "Positive controls · Patient aliquots"
            add(
                readings,
                sheet=sheet,
                row=row,
                column="A",
                batch=batch,
                sample=left,
                concentration=ws.cell(row, 2).value,
                ratio=ws.cell(row, 3).value,
                a230=ws.cell(row, 4).value,
            )
        if mid.startswith("L03") and text(ws.cell(row, 6).value):
            add(
                readings,
                sheet=sheet,
                row=row,
                column="E",
                batch="Positive controls · L03",
                sample=mid,
                concentration=ws.cell(row, 6).value,
                ratio=ws.cell(row, 7).value,
                a230=ws.cell(row, 8).value,
            )
        if dated_on and dated_sample.startswith("L02"):
            add(
                readings,
                sheet=sheet,
                row=row,
                column="F",
                batch=f"Positive controls · {dated_on} · L02",
                sample=dated_sample,
                concentration=ws.cell(row, 7).value,
                ratio=ws.cell(row, 8).value,
                a230=ws.cell(row, 9).value,
                recorded_on=dated_on,
            )
        right = text(ws.cell(row, 10).value)
        if right:
            add(
                readings,
                sheet=sheet,
                row=row,
                column="J",
                batch="Positive controls · L01",
                sample=right,
                concentration=ws.cell(row, 11).value,
                ratio=ws.cell(row, 12).value,
                a230=ws.cell(row, 13).value,
            )

    sheet = "Kamineni Samples"
    ws = workbook[sheet]
    for row in range(2, ws.max_row + 1):
        add(
            readings,
            sheet=sheet,
            row=row,
            column="A",
            batch="Kamineni samples",
            sample=ws.cell(row, 1).value,
            concentration=ws.cell(row, 2).value,
            ratio=ws.cell(row, 3).value,
            a230=ws.cell(row, 4).value,
        )

    return readings


def assign_codes(readings: list[Reading]) -> list[tuple[Reading, str, int]]:
    seen: dict[tuple[str, str], int] = defaultdict(int)
    dated: dict[tuple[str, str, str], int] = defaultdict(int)
    seq: dict[str, int] = defaultdict(int)
    assigned: list[tuple[Reading, str, int]] = []
    for reading in readings:
        if len(reading.batch) > 64:
            raise SystemExit(f"Batch name is longer than 64 characters: {reading.batch}")
        key = (reading.batch, reading.sample_id)
        seen[key] += 1
        code = reading.sample_id
        if seen[key] > 1 or (
            reading.recorded_on
            and sum(1 for other in readings if other.batch == reading.batch and other.sample_id == reading.sample_id)
            > 1
        ):
            if reading.recorded_on:
                date_key = (reading.batch, reading.sample_id, reading.recorded_on)
                dated[date_key] += 1
                code = f"{reading.sample_id} · {reading.recorded_on}"
                if dated[date_key] > 1:
                    code = f"{code} · {dated[date_key]}"
            elif seen[key] > 1:
                code = f"{reading.sample_id} ({seen[key]})"
        if len(code) > 64:
            raise SystemExit(f"Internal code is longer than 64 characters: {code}")
        seq[reading.batch] += 1
        assigned.append((reading, code, seq[reading.batch]))
    # Codes only need to be unique inside a batch for people reading the tree.
    by_batch: dict[str, list[str]] = defaultdict(list)
    for reading, code, _ in assigned:
        by_batch[reading.batch].append(code)
    for batch, batch_codes in by_batch.items():
        dupes = [code for code, count in Counter(batch_codes).items() if count > 1]
        if dupes:
            raise SystemExit(f"Duplicate internal codes in {batch}: {dupes}")
    return assigned


def write_sql(assigned: list[tuple[Reading, str, int]]) -> None:
    values = []
    for reading, code, seq in assigned:
        values.append(
            "  ("
            + ", ".join(
                [
                    sql_literal(lot_id(reading)),
                    sql_literal(reading.batch),
                    sql_literal(code),
                    str(seq),
                    sql_literal(notes_for(reading)),
                    sql_literal(reading.sheet.strip()),
                    str(reading.row),
                    sql_literal(reading.column),
                    sql_literal(reading.sample_id),
                ]
            )
            + ")"
        )

    values_sql = ",\n".join(values)
    sql = f"""-- Record NanoDrop DNA samples from inventory-data-as-per-31st-dec-2026/Nano Drop Readings.xlsx.
-- Location: {LOCATION_NAME}. Catalog item: {CATALOG_NAME}.
-- Each workbook reading is one tube. Volume was not measured, so volume_recorded stays false
-- and received/remaining stay 0 until someone enters the measured volume.
-- Existing catalog item DNA and lot 30ML002 are left unchanged.
-- Apply migration 159_inventory_lot_volume_recorded.sql first.
-- Review the check file before relying on the result. Do not run this twice.

begin;

select pg_advisory_xact_lock(hashtextextended('{IMPORT_KEY}', 0));

do $$
declare
  v_location uuid;
  v_catalog uuid;
  v_central uuid;
  v_lab text;
  v_existing integer;
  v_created integer := 0;
  v_ids text[];
  v_id_index integer := 1;
  r record;
begin
  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'inventory_lots'
       and column_name = 'volume_recorded'
  ) then
    raise exception 'Apply migration 159_inventory_lot_volume_recorded.sql before recording DNA samples.';
  end if;

  select id into v_central
    from public.inventory_central_qrs
   where kind = 'stock_room' and status = 'active'
   order by name
   limit 1;
  if v_central is null then
    raise exception 'Stock room usage area was not found.';
  end if;

  select id into v_location
    from public.inventory_locations
   where name = {sql_literal(LOCATION_NAME)};
  if v_location is null then
    insert into public.inventory_locations (code, name, description, location_type, status)
    values (
      {sql_literal(LOCATION_CODE)},
      {sql_literal(LOCATION_NAME)},
      'DNA samples recorded from NanoDrop readings as of 31 Dec 2026.',
      'freezer',
      'active'
    )
    returning id into v_location;
  end if;

  select id into v_catalog
    from public.inventory_catalog_items
   where category_id = '00000000-0000-4000-8000-000000000074'
     and name = {sql_literal(CATALOG_NAME)};
  if v_catalog is null then
    insert into public.inventory_catalog_items (
      category_id, name, unit, notes, status, alert_mode
    ) values (
      '00000000-0000-4000-8000-000000000074',
      {sql_literal(CATALOG_NAME)},
      'ul',
      'Extracted DNA samples stored in {LOCATION_NAME}. Volume is recorded per tube when measured.',
      'active',
      'reorder'
    )
    returning id into v_catalog;
  end if;

  if not exists (
    select 1 from public.inventory_item_lab_ids where catalog_item_id = v_catalog
  ) then
    v_lab := (public.inventory_allocate_lab_ids(1))[1];
    insert into public.inventory_item_lab_ids (catalog_item_id, lab_id)
    values (v_catalog, v_lab);
  end if;

  select count(*) into v_existing
    from public.inventory_lots
   where catalog_item_id = v_catalog
     and location_id = v_location;
  if v_existing > 0 then
    raise exception '{CATALOG_NAME} already has % tubes in {LOCATION_NAME}.', v_existing;
  end if;

  create temporary table nanodrop_dna_import (
    lot_id uuid primary key,
    manufacturer_lot text not null,
    internal_code text not null,
    lot_seq integer not null,
    notes text not null,
    sheet_name text not null,
    sheet_row integer not null,
    sheet_column text not null,
    sample_id text not null
  ) on commit drop;

  insert into nanodrop_dna_import (
    lot_id, manufacturer_lot, internal_code, lot_seq, notes, sheet_name, sheet_row, sheet_column, sample_id
  ) values
{values_sql};

  if (select count(*) from nanodrop_dna_import) <> {len(assigned)} then
    raise exception 'NanoDrop import row count does not match the workbook extract.';
  end if;

  for r in
    select * from nanodrop_dna_import order by manufacturer_lot, lot_seq
  loop
    if v_id_index > coalesce(array_length(v_ids, 1), 0) then
      v_ids := public.inventory_allocate_lab_ids(least(100, {len(assigned)} - v_created));
      v_id_index := 1;
    end if;
    v_lab := v_ids[v_id_index];
    v_id_index := v_id_index + 1;

    insert into public.inventory_lots (
      id, lot_code, lab_id, qr_token, catalog_item_id, location_id, central_qr_id,
      supplier_name, supplier_type, purchase_date, received_qty, remaining_qty, unit,
      total_cost, component_cost_total, origin, counts_toward_purchase_expense,
      qty_chips, status, notes, manufacturer_lot, internal_code, lot_seq,
      volume_recorded, storage_condition, storage_location
    ) values (
      r.lot_id,
      v_lab,
      v_lab,
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      v_catalog,
      v_location,
      v_central,
      'Internal',
      'internal',
      date '{IMPORT_DATE}',
      0,
      0,
      'ul',
      0,
      0,
      'purchase',
      false,
      '[]'::jsonb,
      'active',
      r.notes,
      r.manufacturer_lot,
      r.internal_code,
      r.lot_seq,
      false,
      '-20°C',
      {sql_literal(LOCATION_NAME)}
    );
    v_created := v_created + 1;
  end loop;

  if v_created <> {len(assigned)} then
    raise exception 'Created % DNA tubes, expected {len(assigned)}.', v_created;
  end if;
end;
$$;

commit;

notify pgrst, 'reload schema';
"""
    OUTPUT.write_text(sql)

    check = f"""-- Read-only check for the NanoDrop DNA sample record in {LOCATION_NAME}.
set default_transaction_read_only = on;

select name, code, location_type, status
  from public.inventory_locations
 where name = {sql_literal(LOCATION_NAME)};

select i.lab_id, c.name, c.unit, c.status
  from public.inventory_catalog_items c
  left join public.inventory_item_lab_ids i on i.catalog_item_id = c.id
 where c.name = {sql_literal(CATALOG_NAME)};

select count(*) as tubes,
       count(*) filter (where l.volume_recorded) as volume_recorded,
       count(*) filter (where not l.volume_recorded) as volume_not_recorded,
       count(*) filter (where l.status = 'active') as active_tubes,
       count(distinct l.manufacturer_lot) as batches
  from public.inventory_lots l
  join public.inventory_catalog_items c on c.id = l.catalog_item_id
  join public.inventory_locations loc on loc.id = l.location_id
 where c.name = {sql_literal(CATALOG_NAME)}
   and loc.name = {sql_literal(LOCATION_NAME)};

select l.manufacturer_lot as batch, count(*) as tubes
  from public.inventory_lots l
  join public.inventory_catalog_items c on c.id = l.catalog_item_id
 where c.name = {sql_literal(CATALOG_NAME)}
 group by l.manufacturer_lot
 order by l.manufacturer_lot;

select l.internal_code, l.manufacturer_lot, l.notes
  from public.inventory_lots l
  join public.inventory_catalog_items c on c.id = l.catalog_item_id
 where c.name = {sql_literal(CATALOG_NAME)}
   and l.internal_code in ('1820', '1821', 'CV15', 'CV15 (2)', 'Amogh', 'Naveen', 'Chakritha')
 order by l.manufacturer_lot, l.lot_seq;

select lab_id, manufacturer_lot, remaining_qty, unit, status
  from public.inventory_lots
 where lab_id = '30ML002';
"""
    CHECK.write_text(check)


def main() -> None:
    readings = parse_workbook()
    assigned = assign_codes(readings)
    by_sheet = Counter(reading.sheet.strip() for reading, _, _ in assigned)
    by_batch = Counter(reading.batch for reading, _, _ in assigned)
    print(f"tubes {len(assigned)}")
    print("sheets:")
    for sheet, count in by_sheet.items():
        print(f"  {sheet}: {count}")
    print("batches:")
    for batch, count in sorted(by_batch.items()):
        print(f"  {batch}: {count}")
    missing = [reading for reading, _, _ in assigned if not reading.concentration]
    print("missing concentration:", [(r.sheet, r.row, r.sample_id) for r in missing])
    write_sql(assigned)
    print(f"wrote {OUTPUT}")
    print(f"wrote {CHECK}")


if __name__ == "__main__":
    main()
