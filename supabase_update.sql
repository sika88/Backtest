-- Run after supabase_schema.sql (Supabase > SQL Editor)
alter table public.sessions add column if not exists state jsonb not null default '{}';

-- private storage for your candle files: each user can only touch their own folder
insert into storage.buckets (id, name, public) values ('candles','candles',false) on conflict (id) do nothing;
create policy "own candle files" on storage.objects for all to authenticated
  using (bucket_id = 'candles' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'candles' and (storage.foldername(name))[1] = (select auth.uid())::text);
