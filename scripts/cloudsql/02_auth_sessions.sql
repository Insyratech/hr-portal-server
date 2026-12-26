-- HR Cloud SQL session support for Backend login APIs.
-- Safe to re-run. Does not change live website login.

create table if not exists auth.refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists refresh_tokens_user_id_idx
  on auth.refresh_tokens (user_id);

grant usage on schema auth to hr_app;
grant select, insert, update, delete on auth.users to hr_app;
grant select, insert, update, delete on auth.password_reset_tokens to hr_app;
grant select, insert, update, delete on auth.refresh_tokens to hr_app;
