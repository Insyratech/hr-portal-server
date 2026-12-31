-- Lot detail reads kit components and lot PDFs. Receive also assigns Lab IDs
-- and vial numbers through the inventory functions.

grant select, insert, update, delete on public.inventory_kit_components to hr_app;
grant select, insert, update, delete on public.inventory_lot_documents to hr_app;

grant execute on function public.inventory_allocate_lab_ids(integer) to hr_app;
grant execute on function public.inventory_next_lot_seq(uuid, text) to hr_app;
