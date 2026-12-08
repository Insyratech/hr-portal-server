-- Temporary durable store for QMS uploads until GCS (Phase E) takes over.
-- API uses the service role; authenticated clients do not talk to this bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'qms-temp-documents',
  'qms-temp-documents',
  false,
  26214400,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png',
    'image/jpeg',
    'application/octet-stream'
  ]::text[]
)
on conflict (id) do update
set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Deny direct authenticated access; only service-role API paths may read/write.
drop policy if exists qms_temp_documents_deny_all on storage.objects;
create policy qms_temp_documents_deny_all on storage.objects
  for all to authenticated
  using (bucket_id = 'qms-temp-documents' and false)
  with check (bucket_id = 'qms-temp-documents' and false);

notify pgrst, 'reload schema';
