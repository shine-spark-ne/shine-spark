-- Members' own delivery methodologies (Methods tab).
alter table public.spark_docs drop constraint if exists spark_docs_collection_check;
alter table public.spark_docs add constraint spark_docs_collection_check
  check (collection in ('ideas','frameworks','partners','settings','sprints','methods'));
