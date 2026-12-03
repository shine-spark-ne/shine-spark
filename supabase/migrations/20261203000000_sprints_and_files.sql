-- Past innovation sprints (shared lessons) and a public bucket for files people share.
alter table public.spark_docs drop constraint if exists spark_docs_collection_check;
alter table public.spark_docs add constraint spark_docs_collection_check check (collection in ('ideas','frameworks','partners','settings','sprints'));
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('spark-files','spark-files', true, 26214400, array[
 'application/pdf','image/png','image/jpeg','image/gif','image/webp','text/plain','text/csv',
 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
 'application/vnd.ms-powerpoint','application/msword','application/vnd.ms-excel'])
on conflict (id) do update set public=excluded.public, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;
