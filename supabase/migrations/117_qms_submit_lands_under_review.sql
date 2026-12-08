-- Submit now lands in UNDER_REVIEW (no separate start-review step).
-- Migrate any leftover SUBMITTED rows so Approve/Reject work immediately.

update public.qms_submissions
set status = 'UNDER_REVIEW',
    updated_at = now()
where status = 'SUBMITTED';

notify pgrst, 'reload schema';
