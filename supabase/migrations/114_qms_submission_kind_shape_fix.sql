-- Allow NEW_DOCUMENT submissions to link document_id after high-authority approve.
-- Safe no-op if 113 was applied with the corrected constraint already.

alter table public.qms_submissions
  drop constraint if exists qms_submissions_kind_shape;

alter table public.qms_submissions
  add constraint qms_submissions_kind_shape check (
    (
      submission_kind = 'NEW_DOCUMENT'
      and document_type_id is not null
      and proposed_document_code is not null
      and proposed_document_name is not null
    )
    or (
      submission_kind = 'REVISION'
      and document_id is not null
      and length(trim(change_reason)) > 0
    )
  );
