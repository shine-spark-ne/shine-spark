-- A separate "test" data space for the staging site, and a feedback collection.
alter table public.spark_docs add column if not exists env text not null default 'live' check (env in ('live','test'));
alter table public.spark_docs drop constraint spark_docs_pkey;
alter table public.spark_docs add primary key (env, collection, id);
alter table public.spark_docs drop constraint if exists spark_docs_collection_check;
alter table public.spark_docs add constraint spark_docs_collection_check
  check (collection in ('ideas','frameworks','partners','settings','sprints','methods','feedback'));
-- Give the test site the same frameworks, methods, partners and settings to start from.
insert into public.spark_docs (env, collection, id, data)
select 'test', collection, id, data from public.spark_docs
where env = 'live' and collection in ('frameworks','methods','partners','settings')
on conflict do nothing;
