begin;
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('learner-drawings','learner-drawings',false,5242880,array['image/png','image/jpeg']);

create policy learner_drawing_insert on storage.objects for insert to authenticated
with check (bucket_id='learner-drawings'
  and split_part(name,'/',1)=(select auth.uid())::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png)$');
create policy learner_drawing_read on storage.objects for select to authenticated
using (bucket_id='learner-drawings' and
  (owner_id=(select auth.uid())::text or public.has_role((select auth.uid()),'admin')));

update billing.account_deletion_control
set learner_storage_buckets=array_append(learner_storage_buckets,'learner-drawings')
where singleton and not ('learner-drawings'=any(learner_storage_buckets));
commit;
