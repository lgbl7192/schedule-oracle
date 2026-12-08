create table if not exists oracle_state (
  scope text primary key,
  store_json jsonb not null,
  meta_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
