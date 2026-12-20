-- Natalie Portmantown database. Run once in a new Supabase project (SQL editor, or the management API).
-- Visitors sign in anonymously (no account, a random id kept in their browser).
-- Admins (louis, and Claude acting for louis) are listed in public.admins.

create table if not exists public.admins (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.admins enable row level security;
-- nobody reads or writes admins through the API; add rows from the SQL editor

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create table if not exists public.names (
  id        text primary key default replace(gen_random_uuid()::text, '-', ''),
  place_id  text not null check (length(place_id) between 1 and 80),
  place     text not null check (length(place) between 1 and 120),
  lat       double precision not null check (lat between -90 and 90),
  lng       double precision not null check (lng between -180 and 180),
  tier      smallint not null default 3 check (tier between 1 and 4),
  text      text not null check (length(text) between 2 and 120),
  celeb     text not null check (length(celeb) between 1 and 120),
  hl        jsonb not null default '[]',
  img       text not null default '',
  wiki      text not null default '',
  credit    text not null default '' check (length(credit) <= 60),
  note      text not null default '' check (length(note) <= 300),
  "by"      uuid default auth.uid(),
  at        timestamptz not null default now(),
  approved  boolean not null default false
);
create index if not exists names_place on public.names (place_id);
create index if not exists names_by_at on public.names ("by", at);
alter table public.names enable row level security;

-- links and obvious slurs; the page has the same list so people see why before they submit
create or replace function public.npt_bad(t text) returns boolean language sql immutable as $$
  select t ~* '(https?:|www\.|\.(com|net|org|io|ru)\y)'
      or t ~* '\y(n[i1!]gg(er|a|uh)s?|f[a@]gg?(ot)?s?|k[i1]kes?|sp[i1]c?ks?|ch[i1]nks?|tr[a@]nn(y|ies)|retards?|c[u*]nts?|wetbacks?|g[o0]{2}ks?|dykes?)\y';
$$;

-- visitors: 10 names an hour, no links or slurs, must name a Wikipedia article, never self-approved
create or replace function public.names_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- the SQL editor and server-side jobs (no signed-in user) and admins skip the visitor checks
  if auth.uid() is null or public.is_admin() then return new; end if;
  if tg_op = 'INSERT' then
    new."by" := auth.uid();
    new.at := now();
    new.approved := false;
    if (select count(*) from public.names where "by" = auth.uid() and at > now() - interval '1 hour') >= 10 then
      raise exception 'rate_limited' using errcode = 'P0001';
    end if;
    if public.npt_bad(new.text) or public.npt_bad(new.celeb) or public.npt_bad(new.credit) or public.npt_bad(new.place) then
      raise exception 'blocked_words' using errcode = 'P0001';
    end if;
    if new.wiki !~ '^https://en\.wikipedia\.org/wiki/[^/]+$' then
      raise exception 'needs_wikipedia' using errcode = 'P0001';
    end if;
    if new.img <> '' and new.img !~ '^https://(upload|thumb)\.wikimedia\.org/' and new.img !~ '^img/[a-z0-9-]+\.jpg$' then
      raise exception 'bad_image' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists names_guard on public.names;
create trigger names_guard before insert or update on public.names
  for each row execute function public.names_guard();

drop policy if exists "names: anyone reads" on public.names;
create policy "names: anyone reads" on public.names for select using (true);
drop policy if exists "names: signed-in visitors add" on public.names;
create policy "names: signed-in visitors add" on public.names for insert to authenticated with check (true);
drop policy if exists "names: admins edit" on public.names;
create policy "names: admins edit" on public.names for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "names: admins delete" on public.names;
create policy "names: admins delete" on public.names for delete to authenticated using (public.is_admin());

-- one vote per person per place; ballots are anonymous (a random id per browser)
create table if not exists public.votes (
  voter    uuid not null default auth.uid() references auth.users on delete cascade,
  place_id text not null,
  name_id  text not null references public.names on delete cascade,
  at       timestamptz not null default now(),
  primary key (voter, place_id)
);
alter table public.votes enable row level security;
drop policy if exists "votes: anyone reads" on public.votes;
create policy "votes: anyone reads" on public.votes for select using (true);
drop policy if exists "votes: own insert" on public.votes;
create policy "votes: own insert" on public.votes for insert to authenticated with check (voter = auth.uid());
drop policy if exists "votes: own update" on public.votes;
create policy "votes: own update" on public.votes for update to authenticated using (voter = auth.uid()) with check (voter = auth.uid());
drop policy if exists "votes: own delete" on public.votes;
create policy "votes: own delete" on public.votes for delete to authenticated using (voter = auth.uid() or public.is_admin());

-- reports: each person sees their own; admins see and clear all
create table if not exists public.reports (
  reporter uuid not null default auth.uid() references auth.users on delete cascade,
  name_id  text not null references public.names on delete cascade,
  at       timestamptz not null default now(),
  primary key (reporter, name_id)
);
alter table public.reports enable row level security;
drop policy if exists "reports: own or admin reads" on public.reports;
create policy "reports: own or admin reads" on public.reports for select to authenticated using (reporter = auth.uid() or public.is_admin());
drop policy if exists "reports: own insert" on public.reports;
create policy "reports: own insert" on public.reports for insert to authenticated with check (reporter = auth.uid());
drop policy if exists "reports: own or admin delete" on public.reports;
create policy "reports: own or admin delete" on public.reports for delete to authenticated using (reporter = auth.uid() or public.is_admin());

-- live updates
do $$ begin
  alter publication supabase_realtime add table public.names, public.votes, public.reports;
exception when others then null; end $$;

-- table access for the API roles (row-level security above still decides which rows)
grant usage on schema public to anon, authenticated;
grant select on public.names, public.votes to anon, authenticated;
grant insert, update, delete on public.names to authenticated;
grant insert, update, delete on public.votes to authenticated;
grant select, insert, delete on public.reports to authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- visits: one row per (anonymous) visitor per day, for the admin's stats. No IP address, device or page details.
create table if not exists public.visits (
  day     date not null default (now() at time zone 'utc')::date,
  visitor uuid not null default auth.uid() references auth.users on delete cascade,
  primary key (day, visitor)
);
alter table public.visits enable row level security;
drop policy if exists "visits: own insert" on public.visits;
create policy "visits: own insert" on public.visits for insert to authenticated with check (visitor = auth.uid() and day = (now() at time zone 'utc')::date);
drop policy if exists "visits: admin reads" on public.visits;
create policy "visits: admin reads" on public.visits for select to authenticated using (public.is_admin());
grant select, insert on public.visits to authenticated;

-- No exact repeats: the same name text (ignoring capitals and extra spaces) can only be on the map once.
create unique index if not exists names_text_unique on public.names (lower(regexp_replace(btrim(text), '\s+', ' ', 'g')));
