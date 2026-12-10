-- Arcadia: schema, RLS, RPCs, triggers, Realtime, Storage and pg_cron.

-- ---------------------------------------------------------------- tables

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nickname text not null default 'Jugador' check (char_length(nickname) between 1 and 24),
  character text not null default 'brasa',
  wins int not null default 0,
  losses int not null default 0,
  kills int not null default 0,
  damage int not null default 0,
  items int not null default 0,
  threats int not null default 0,
  identified int not null default 0,
  matches int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{5}$'),
  host_id uuid references auth.users (id) on delete set null,
  host_name text,
  map text not null default 'cueva',
  status text not null default 'lobby' check (status in ('lobby', 'playing')),
  player_count int not null default 0,
  created_at timestamptz not null default now(),
  last_active_at timestamptz not null default now()
);
create index if not exists rooms_open_idx on public.rooms (status, last_active_at desc);

create table if not exists public.room_players (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 24),
  character text not null default 'brasa',
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index if not exists room_players_user_idx on public.room_players (user_id);

create table if not exists public.mods (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null default auth.uid(),
  author_name text not null default 'Anónimo',
  prompt text not null check (char_length(prompt) between 1 and 200),
  spec jsonb not null,
  source text not null default 'fallback' check (source in ('ai', 'fallback')),
  created_at timestamptz not null default now()
);
create index if not exists mods_room_idx on public.mods (room_id, created_at);

create table if not exists public.match_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.rooms (id) on delete set null,
  map text not null,
  winner_id uuid references auth.users (id) on delete set null,
  winner_name text not null,
  scores jsonb not null default '[]'::jsonb,
  mods_count int not null default 0,
  rounds int not null default 0,
  screenshot_path text,
  created_at timestamptz not null default now()
);
create index if not exists match_results_recent_idx on public.match_results (created_at desc);

-- Per-player stats of every finished match
create table if not exists public.match_players (
  match_id uuid not null references public.match_results (id) on delete cascade,
  room_id uuid references public.rooms (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  nickname text not null,
  character text not null,
  score int not null default 0,
  won boolean not null default false,
  damage int not null default 0,
  kills int not null default 0,
  deaths int not null default 0,
  items int not null default 0,
  coins int not null default 0,
  threats int not null default 0,
  identified int not null default 0,
  patched int not null default 0,
  chests int not null default 0,
  created_at timestamptz not null default now(),
  primary key (match_id, user_id)
);
create index if not exists match_players_user_idx on public.match_players (user_id, created_at desc);

-- ---------------------------------------------------------------- helpers

create or replace function public.is_room_member(p_room uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_players rp
    where rp.room_id = p_room and rp.user_id = auth.uid()
  );
$$;

create or replace function public.is_room_member_by_code(p_code text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.room_players rp
    join public.rooms r on r.id = rp.room_id
    where r.code = p_code and rp.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------- RPCs

create or replace function public.create_room(p_nickname text, p_character text, p_map text default 'cueva')
returns table (room_id uuid, code text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_code text;
  v_id uuid;
  v_alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  loop
    v_code := '';
    for i in 1..5 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    begin
      insert into public.rooms (code, host_id, host_name, map)
      values (v_code, v_uid, left(p_nickname, 24), coalesce(p_map, 'cueva'))
      returning id into v_id;
      exit;
    exception when unique_violation then
      -- code collision: try another one
    end;
  end loop;
  insert into public.room_players (room_id, user_id, nickname, character)
  values (v_id, v_uid, left(p_nickname, 24), coalesce(p_character, 'brasa'));
  return query select v_id, v_code;
end;
$$;

create or replace function public.join_room(p_code text, p_nickname text, p_character text)
returns table (room_id uuid, code text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_room public.rooms;
  v_count int;
begin
  if v_uid is null then raise exception 'NOT_AUTHENTICATED'; end if;
  -- row lock serializes concurrent joins: never more than 4 players
  select * into v_room from public.rooms r where r.code = upper(p_code) for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;

  if exists (select 1 from public.room_players rp where rp.room_id = v_room.id and rp.user_id = v_uid) then
    update public.room_players rp
      set nickname = left(p_nickname, 24), character = coalesce(p_character, rp.character)
      where rp.room_id = v_room.id and rp.user_id = v_uid;
  else
    select count(*) into v_count from public.room_players rp where rp.room_id = v_room.id;
    if v_count >= 4 then raise exception 'ROOM_FULL'; end if;
    insert into public.room_players (room_id, user_id, nickname, character)
    values (v_room.id, v_uid, left(p_nickname, 24), coalesce(p_character, 'brasa'));
  end if;

  update public.rooms r set last_active_at = now() where r.id = v_room.id;
  return query select v_room.id, v_room.code;
end;
$$;

create or replace function public.leave_room(p_room_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.room_players rp where rp.room_id = p_room_id and rp.user_id = auth.uid();
  delete from public.rooms r
    where r.id = p_room_id
      and not exists (select 1 from public.room_players rp where rp.room_id = p_room_id);
end;
$$;

create or replace function public.update_room(p_room_id uuid, p_map text default null, p_status text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_room_member(p_room_id) then raise exception 'NOT_A_MEMBER'; end if;
  update public.rooms r
    set map = coalesce(p_map, r.map),
        status = coalesce(p_status, r.status),
        last_active_at = now()
    where r.id = p_room_id;
end;
$$;

-- The host mirrors Realtime Presence into Postgres so closed tabs free their seat.
create or replace function public.sync_room_players(p_room_id uuid, p_user_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_room_member(p_room_id) then raise exception 'NOT_A_MEMBER'; end if;
  delete from public.room_players rp
    where rp.room_id = p_room_id
      and rp.user_id <> all (p_user_ids)
      and rp.joined_at < now() - interval '20 seconds';
  update public.rooms r set last_active_at = now() where r.id = p_room_id;
end;
$$;

create or replace function public.list_open_rooms()
returns table (code text, map text, players int, host_name text)
language sql stable security definer set search_path = ''
as $$
  select r.code, r.map, r.player_count, r.host_name
  from public.rooms r
  where r.status = 'lobby'
    and r.player_count between 1 and 3
    and r.last_active_at > now() - interval '15 minutes'
  order by r.last_active_at desc
  limit 8;
$$;

-- ---------------------------------------------------------------- triggers

create or replace function public.tg_room_player_count()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_room uuid := coalesce(new.room_id, old.room_id);
begin
  update public.rooms r
    set player_count = (select count(*) from public.room_players rp where rp.room_id = v_room),
        last_active_at = now()
    where r.id = v_room;
  return null;
end;
$$;

drop trigger if exists room_player_count on public.room_players;
create trigger room_player_count
after insert or delete on public.room_players
for each row execute function public.tg_room_player_count();

-- Mods: DB-level rate limit + room activity
create or replace function public.tg_mods_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select count(*) from public.mods m where m.room_id = new.room_id and m.created_at > now() - interval '3 seconds') >= 3 then
    raise exception 'SLOW_DOWN';
  end if;
  update public.rooms r set last_active_at = now() where r.id = new.room_id;
  return new;
end;
$$;

drop trigger if exists mods_guard on public.mods;
create trigger mods_guard
before insert on public.mods
for each row execute function public.tg_mods_guard();

-- Profile totals come from per-player match rows (wins, losses, kills, damage, items, threats)
create or replace function public.tg_match_player_totals()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles p set
    wins = p.wins + (case when new.won then 1 else 0 end),
    losses = p.losses + (case when new.won then 0 else 1 end),
    kills = p.kills + new.kills,
    damage = p.damage + new.damage,
    items = p.items + new.items,
    threats = p.threats + new.threats,
    identified = p.identified + new.identified,
    matches = p.matches + 1,
    updated_at = now()
  where p.id = new.user_id;
  return new;
end;
$$;

drop trigger if exists match_player_totals on public.match_players;
create trigger match_player_totals
after insert on public.match_players
for each row execute function public.tg_match_player_totals();

-- ---------------------------------------------------------------- leaderboard

create or replace view public.leaderboard
with (security_invoker = true) as
  select p.id, p.nickname, p.character, p.wins, p.losses, p.kills, p.damage, p.items, p.threats, p.identified, p.matches
  from public.profiles p
  where p.matches > 0
  order by p.wins desc, p.threats desc, p.kills desc, p.updated_at desc;

-- ---------------------------------------------------------------- RLS

alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_players enable row level security;
alter table public.mods enable row level security;
alter table public.match_results enable row level security;
alter table public.match_players enable row level security;

drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable" on public.profiles for select to anon, authenticated using (true);
drop policy if exists "profiles self insert" on public.profiles;
create policy "profiles self insert" on public.profiles for insert to authenticated with check (id = (select auth.uid()));
drop policy if exists "profiles self update" on public.profiles;
create policy "profiles self update" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "rooms readable" on public.rooms;
create policy "rooms readable" on public.rooms for select to anon, authenticated using (true);

drop policy if exists "room players visible to members" on public.room_players;
create policy "room players visible to members" on public.room_players for select to authenticated using (public.is_room_member(room_id));
drop policy if exists "room players update self" on public.room_players;
create policy "room players update self" on public.room_players for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "mods visible to members" on public.mods;
create policy "mods visible to members" on public.mods for select to authenticated using (public.is_room_member(room_id));
drop policy if exists "members propose mods" on public.mods;
create policy "members propose mods" on public.mods for insert to authenticated
  with check (public.is_room_member(room_id) and author_id = (select auth.uid()));

drop policy if exists "results readable" on public.match_results;
create policy "results readable" on public.match_results for select to anon, authenticated using (true);
drop policy if exists "match players readable" on public.match_players;
create policy "match players readable" on public.match_players for select to anon, authenticated using (true);
drop policy if exists "members save match players" on public.match_players;
create policy "members save match players" on public.match_players for insert to authenticated
  with check (
    public.is_room_member(room_id)
    and exists (select 1 from public.room_players rp where rp.room_id = match_players.room_id and rp.user_id = match_players.user_id)
  );
drop policy if exists "members save results" on public.match_results;
create policy "members save results" on public.match_results for insert to authenticated with check (public.is_room_member(room_id));

grant select on public.leaderboard to anon, authenticated;
grant execute on function public.create_room(text, text, text) to authenticated;
grant execute on function public.join_room(text, text, text) to authenticated;
grant execute on function public.leave_room(uuid) to authenticated;
grant execute on function public.update_room(uuid, text, text) to authenticated;
grant execute on function public.sync_room_players(uuid, uuid[]) to authenticated;
grant execute on function public.list_open_rooms() to anon, authenticated;

-- ---------------------------------------------------------------- Realtime

-- Postgres Changes: new mods reach every player straight from the database,
-- and the lobby list updates live when rooms change.
do $$
begin
  begin
    alter publication supabase_realtime add table public.mods;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.rooms;
  exception when duplicate_object then null;
  end;
end $$;

-- Realtime Authorization: only members of a room may use its private channel
-- (topic "room:<CODE>") for Broadcast and Presence.
drop policy if exists "room members read channel" on realtime.messages;
create policy "room members read channel" on realtime.messages for select to authenticated
  using (
    realtime.topic() like 'room:%'
    and public.is_room_member_by_code(split_part(realtime.topic(), ':', 2))
  );
drop policy if exists "room members write channel" on realtime.messages;
create policy "room members write channel" on realtime.messages for insert to authenticated
  with check (
    realtime.topic() like 'room:%'
    and public.is_room_member_by_code(split_part(realtime.topic(), ':', 2))
  );

-- ---------------------------------------------------------------- Storage

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('highlights', 'highlights', true, 5242880, array['image/png'])
on conflict (id) do nothing;

drop policy if exists "members upload highlights" on storage.objects;
create policy "members upload highlights" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'highlights'
    and public.is_room_member(((storage.foldername(name))[1])::uuid)
  );

-- ---------------------------------------------------------------- pg_cron

create extension if not exists pg_cron;

select cron.schedule(
  'arcadia-cleanup',
  '*/15 * * * *',
  $$ delete from public.rooms where last_active_at < now() - interval '6 hours' $$
);
