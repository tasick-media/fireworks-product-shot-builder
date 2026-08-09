-- ---------------------------------------------------------------------------
-- 3D Product Builder — initial schema
--
-- Run this in the Supabase SQL editor (or `supabase db push`).
--
-- The browser talks straight to Postgres, so RLS is the entire security model.
-- Every policy below is written so a user can only ever reach rows and files
-- under their own id. There is no API server that could be bypassed, and no
-- service-role key ever reaches the client.
-- ---------------------------------------------------------------------------

create extension if not exists "pgcrypto";

-- --------------------------------------------------------------- profiles ---

create table if not exists public.profiles (
  id          uuid primary key references auth.users on delete cascade,
  email       text,
  plan        text not null default 'free',
  created_at  timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select using (auth.uid() = id);

-- Deliberately no INSERT/UPDATE policy for users: `plan` must only ever be
-- written by the billing webhook using the service role. If a user could
-- update their own profile they could grant themselves any plan.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- --------------------------------------------------------------- projects ---

create table if not exists public.projects (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users on delete cascade,
  title         text not null default 'Untitled',
  shape_id      text not null default 'box',
  params        jsonb not null default '{}'::jsonb,
  template      jsonb not null default '{}'::jsonb,
  studio        jsonb not null default '{}'::jsonb,
  output        jsonb not null default '{}'::jsonb,
  artwork_key   text,
  artwork_name  text,
  thumbnail     text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists projects_user_updated_idx
  on public.projects (user_id, updated_at desc);

alter table public.projects enable row level security;

drop policy if exists "own projects" on public.projects;
create policy "own projects" on public.projects
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists projects_touch_updated on public.projects;
create trigger projects_touch_updated
  before update on public.projects
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------- plan enforcement ---
--
-- The app also checks this limit, but that check is only a courtesy: the
-- renderer runs in the browser and anything client-side can be bypassed. This
-- trigger is the one that actually counts.

create or replace function public.plan_project_limit(p_plan text)
returns integer language sql immutable as $$
  select case p_plan
    when 'studio' then 100
    when 'team'   then 2147483647
    else 3
  end;
$$;

create or replace function public.enforce_project_limit()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  current_count integer;
  allowed       integer;
begin
  select count(*) into current_count from public.projects where user_id = new.user_id;
  select public.plan_project_limit(coalesce(p.plan, 'free')) into allowed
    from public.profiles p where p.id = new.user_id;

  if allowed is null then
    allowed := 3;
  end if;

  if current_count >= allowed then
    raise exception 'Your plan allows % saved products.', allowed
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists projects_enforce_limit on public.projects;
create trigger projects_enforce_limit
  before insert on public.projects
  for each row execute function public.enforce_project_limit();

-- ---------------------------------------------------------- subscriptions ---
-- Written only by the billing webhook. Present now so adding a processor later
-- does not require a migration against live data.

create table if not exists public.subscriptions (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users on delete cascade,
  processor             text not null,              -- 'stripe' | 'paddle' | ...
  processor_customer_id text,
  processor_sub_id      text unique,
  plan                  text not null,
  status                text not null,              -- active | past_due | canceled
  current_period_end    timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

alter table public.subscriptions enable row level security;

drop policy if exists "read own subscription" on public.subscriptions;
create policy "read own subscription" on public.subscriptions
  for select using (auth.uid() = user_id);

-- ---------------------------------------------------------------- storage ---

insert into storage.buckets (id, name, public)
values ('assets', 'assets', false)
on conflict (id) do nothing;

-- Asset keys are `u/<user-id>/p/<project-id>/...`, so element 2 of the path is
-- the owner. These four policies confine every operation to the caller's own
-- folder; the app never constructs a path outside it.

drop policy if exists "own assets read"   on storage.objects;
drop policy if exists "own assets insert" on storage.objects;
drop policy if exists "own assets update" on storage.objects;
drop policy if exists "own assets delete" on storage.objects;

create policy "own assets read" on storage.objects
  for select using (
    bucket_id = 'assets'
    and (storage.foldername(name))[1] = 'u'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy "own assets insert" on storage.objects
  for insert with check (
    bucket_id = 'assets'
    and (storage.foldername(name))[1] = 'u'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy "own assets update" on storage.objects
  for update using (
    bucket_id = 'assets'
    and (storage.foldername(name))[1] = 'u'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy "own assets delete" on storage.objects
  for delete using (
    bucket_id = 'assets'
    and (storage.foldername(name))[1] = 'u'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
