-- Run this once in Supabase: SQL Editor -> New query -> Run
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  room text not null check (char_length(room) between 1 and 40),
  author text not null check (char_length(author) between 1 and 24),
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists messages_room_created_idx
  on public.messages (room, created_at desc);

alter table public.messages enable row level security;

-- Anyone holding the anon key can read and post. No update/delete policies = no editing or deleting.
create policy "read messages" on public.messages for select to anon using (true);
create policy "post messages" on public.messages for insert to anon with check (true);

-- Enable realtime push for this table
alter publication supabase_realtime add table public.messages;
