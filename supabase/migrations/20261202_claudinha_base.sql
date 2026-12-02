-- Claudinha: tabelas próprias, no mesmo projeto do Bolso.
-- Não altera nenhuma tabela do Bolso. Tudo com prefixo claudinha_ e RLS por usuária.

create table if not exists public.claudinha_profile (
  user_id   uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  name      text not null default 'Laura',
  timezone  text not null default 'Europe/Berlin',
  created_at timestamptz not null default now()
);

create table if not exists public.claudinha_events (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title      text not null check (length(trim(title)) between 1 and 200),
  starts_at  timestamptz not null,
  ends_at    timestamptz,
  all_day    boolean not null default false,
  category   text not null default 'Pessoal',
  notes      text not null default '',
  source     text not null default 'app' check (source in ('app','telegram','timetree')),
  external_id text,
  created_at timestamptz not null default now()
);
create index if not exists claudinha_events_user_start on public.claudinha_events (user_id, starts_at);

create table if not exists public.claudinha_tasks (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title      text not null check (length(trim(title)) between 1 and 200),
  area       text not null default 'pessoal' check (area in ('pessoal','eleven')),
  group_name text not null default 'Geral',
  due_date   date,
  done       boolean not null default false,
  done_at    timestamptz,
  position   integer not null default 100,
  created_at timestamptz not null default now()
);
create index if not exists claudinha_tasks_user on public.claudinha_tasks (user_id, done);

create table if not exists public.claudinha_shopping (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  item       text not null check (length(trim(item)) between 1 and 120),
  done       boolean not null default false,
  created_at timestamptz not null default now()
);

-- Ligação Telegram <-> conta
create table if not exists public.claudinha_link_codes (
  code       text primary key,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '15 minutes'
);

create table if not exists public.claudinha_telegram (
  chat_id    bigint primary key,
  user_id    uuid not null unique references auth.users(id) on delete cascade,
  linked_at  timestamptz not null default now()
);

-- Memória curta do robô e proteção contra mensagem repetida
create table if not exists public.claudinha_bot_messages (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null check (role in ('user','assistant')),
  content    text not null,
  created_at timestamptz not null default now()
);
create index if not exists claudinha_bot_messages_user on public.claudinha_bot_messages (user_id, id desc);

create table if not exists public.claudinha_tg_updates (
  update_id  bigint primary key,
  created_at timestamptz not null default now()
);

-- RLS
alter table public.claudinha_profile      enable row level security;
alter table public.claudinha_events       enable row level security;
alter table public.claudinha_tasks        enable row level security;
alter table public.claudinha_shopping     enable row level security;
alter table public.claudinha_link_codes   enable row level security;
alter table public.claudinha_telegram     enable row level security;
alter table public.claudinha_bot_messages enable row level security;
alter table public.claudinha_tg_updates   enable row level security; -- só o servidor usa

do $$
declare t text;
begin
  foreach t in array array['claudinha_profile','claudinha_events','claudinha_tasks','claudinha_shopping'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

drop policy if exists "own codes" on public.claudinha_link_codes;
create policy "own codes" on public.claudinha_link_codes for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "see own link" on public.claudinha_telegram;
create policy "see own link" on public.claudinha_telegram for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "remove own link" on public.claudinha_telegram;
create policy "remove own link" on public.claudinha_telegram for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "see own bot messages" on public.claudinha_bot_messages;
create policy "see own bot messages" on public.claudinha_bot_messages for select to authenticated using ((select auth.uid()) = user_id);
