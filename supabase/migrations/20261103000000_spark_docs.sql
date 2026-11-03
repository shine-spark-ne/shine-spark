-- One document table for Spark: ideas, frameworks, partners, settings.
create table if not exists public.spark_docs (
  collection text not null check (collection in ('ideas', 'frameworks', 'partners', 'settings')),
  id text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

-- Only the spark-api Edge Function (service role) may read or write.
alter table public.spark_docs enable row level security;
revoke all on public.spark_docs from anon, authenticated;
