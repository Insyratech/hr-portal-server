-- Rename the Facilities weekly audit file from plan to report.
-- File ID stays 30M/<year>/M/LAB/016.
-- The mapping key stays NAME:qc weekly audit plan so the form keeps the same file.
-- Leave this migration unapplied until the rename is reviewed.

begin;

do $$
begin
  if not exists (
    select 1
      from public.qms_files
     where file_key = 'NAME:qc weekly audit plan'
  ) then
    raise exception 'The QC weekly audit file is not configured.';
  end if;
end;
$$;

update public.qms_files
   set file_name = 'QC – Weekly audit report',
       file_type = 'REPORT'
 where file_key = 'NAME:qc weekly audit plan'
   and (
     file_name is distinct from 'QC – Weekly audit report'
     or file_type is distinct from 'REPORT'
   );

update public.qms_form_issues
   set document_title = replace(document_title, 'QC – Weekly audit plan', 'QC – Weekly audit report'),
       document_type = 'REPORT'
 where template_code = 'FACILITY_WEEKLY_AUDIT_ROSTER';

update public.qms_completed_audits
   set title = replace(title, 'QC – Weekly audit plan', 'QC – Weekly audit report')
 where title like 'QC – Weekly audit plan%';

update public.qms_documents
   set document_name = replace(document_name, 'QC – Weekly audit plan', 'QC – Weekly audit report')
 where document_name like 'QC – Weekly audit plan%';

update public.qms_submissions
   set proposed_document_name = replace(
     proposed_document_name,
     'QC – Weekly audit plan',
     'QC – Weekly audit report'
   )
 where proposed_document_name like 'QC – Weekly audit plan%';

commit;

notify pgrst, 'reload schema';
