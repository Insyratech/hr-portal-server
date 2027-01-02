-- One-off correction for LEO PRIME 2X MASTERMIX lot R8220B2610, vial 28 (LAB-000264).
-- Opening volume was 1.00 mL. Today's PCR already deducted 60 µL, leaving 0.94 mL.
-- Yesterday's 540 µL use was not recorded. Deducting 0.54 mL leaves 0.40 mL.
-- Guarded so it runs only while the vial is still at 0.94 mL and allotted to Badur Chakritha.

begin;

update public.inventory_lots
set
  remaining_qty = 0.4000,
  updated_at = now()
where id = 'c8a69cc2-24a8-662a-4fc5-fe327c8bcc65'
  and lab_id = 'LAB-000264'
  and lot_seq = 28
  and remaining_qty = 0.9400
  and received_qty = 1.0000
  and assigned_employee_id = '4a788d23-0b1f-4244-a7d8-cdd10467010d'
  and status = 'active';

insert into public.inventory_movements (
  lot_id,
  movement_type,
  qty,
  qty_before,
  qty_after,
  unit,
  employee_id,
  notes
)
select
  lot.id,
  'issue',
  0.5400,
  0.9400,
  0.4000,
  lot.unit,
  lot.assigned_employee_id,
  'Stock correction: Badur Chakritha used 540 µL on 31 Dec 2026. Today''s 60 µL PCR use was already deducted.'
from public.inventory_lots lot
where lot.id = 'c8a69cc2-24a8-662a-4fc5-fe327c8bcc65'
  and lot.lab_id = 'LAB-000264'
  and lot.remaining_qty = 0.4000
  and not exists (
    select 1
    from public.inventory_movements movement
    where movement.lot_id = lot.id
      and movement.notes like 'Stock correction: Badur Chakritha used 540%'
  );

commit;
