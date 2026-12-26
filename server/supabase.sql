-- AUTOLAXY with AUTOLAXY_STORE=supabase: where server/cloud.py keeps what is otherwise in data/.
-- Run once in Supabase: SQL Editor > New query > paste this file > Run. Running it again changes no data.
-- Only the secret (service_role) key can use any of this: the public key has no right on it.

create sequence if not exists public.ax_versions;
create table if not exists public.ax_docs (        -- one row per file of data/ (users.json, learners/<hash>.json, sims/<id>.en.html...)
  name text primary key,
  v bigint not null,                               -- a new number at every change
  body text not null);
create table if not exists public.ax_lock (        -- one row: who may write now
  id int primary key check (id = 1),
  owner text not null, until timestamptz not null,
  done text not null default '');                  -- the last one who wrote (a repeated call gets the same answer)
create table if not exists public.ax_events (      -- data/events.jsonl
  id bigint generated always as identity primary key,
  t bigint not null, e jsonb not null);
create index if not exists ax_events_t on public.ax_events (t);
create table if not exists public.ax_hits (        -- rate limits; key = a keyed hash, never an IP address
  key text primary key, start double precision not null, n int not null);

alter table public.ax_docs enable row level security;
alter table public.ax_lock enable row level security;
alter table public.ax_events enable row level security;
alter table public.ax_hits enable row level security;

-- Every version (learners apart: there is one file per member), and the text of the files whose version p_have does not have.
create or replace function public.ax_sync(p_have jsonb) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'v', (select coalesce(jsonb_object_agg(d.name, d.v), '{}'::jsonb) from public.ax_docs d where d.name not like 'learners/%'),
    'docs', (select coalesce(jsonb_object_agg(d.name, d.body), '{}'::jsonb) from public.ax_docs d
             where d.name not like '%/%' and (p_have ->> d.name)::bigint is distinct from d.v));
$$;

-- Takes the right to write for p_ttl seconds: the same answer as ax_sync, or null while someone else has it.
create or replace function public.ax_take(p_owner text, p_have jsonb, p_ttl int) returns jsonb language plpgsql set search_path = '' as $$
begin
  insert into public.ax_lock as l (id, owner, until) values (1, p_owner, clock_timestamp() + make_interval(secs => p_ttl))
    on conflict (id) do update set owner = excluded.owner, until = excluded.until
    where l.owner = excluded.owner or l.until < clock_timestamp();
  if not found then return null; end if;
  return public.ax_sync(p_have);
end $$;

-- Writes the files (null: deletes) all together and gives the right to write back: {name: version}, or null when that
-- right was lost (it took too long): then nothing is written.
create or replace function public.ax_commit(p_owner text, p_writes jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare l public.ax_lock; w record;
begin
  select * into l from public.ax_lock where id = 1 for update;
  if l.owner is distinct from p_owner then
    if l.done is distinct from p_owner then return null; end if;
  else
    for w in select key, value from jsonb_each_text(p_writes) loop
      if w.value is null then
        delete from public.ax_docs where name = w.key;
      else
        insert into public.ax_docs (name, v, body) values (w.key, nextval('public.ax_versions'), w.value)
          on conflict (name) do update set v = excluded.v, body = excluded.body;
      end if;
    end loop;
    update public.ax_lock set owner = '', until = '-infinity', done = p_owner where id = 1;
  end if;
  return (select coalesce(jsonb_object_agg(d.name, d.v), '{}'::jsonb) from public.ax_docs d where p_writes ? d.name);
end $$;

create or replace function public.ax_get(p_name text) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_array(d.v, d.body) from public.ax_docs d where d.name = p_name;
$$;

-- The files whose name starts with p_prefix, in the order of their names, after p_after: [[name, body], ...]
create or replace function public.ax_list(p_prefix text, p_after text, p_lim int) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array(x.name, x.body) order by x.name), '[]'::jsonb) from (
    select d.name, d.body from public.ax_docs d where starts_with(d.name, p_prefix) and d.name > p_after order by d.name limit p_lim) x;
$$;

create or replace function public.ax_events_add(p_events jsonb) returns void language sql set search_path = '' as $$
  insert into public.ax_events (t, e) select (x.value ->> 't')::bigint, x.value from jsonb_array_elements(p_events) x;
$$;

create or replace function public.ax_events_after(p_id bigint, p_since bigint, p_lim int) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_array(x.id, x.e) order by x.id), '[]'::jsonb) from (
    select id, e from public.ax_events where id > p_id and t >= p_since order by id limit p_lim) x;
$$;

-- A deleted account: its events stay in the statistics without the address. 'events.gen' tells the servers to read them again.
create or replace function public.ax_events_forget(p_email text) returns void language plpgsql set search_path = '' as $$
begin
  update public.ax_events set e = e || '{"u": null}'::jsonb where e ->> 'u' = p_email;
  insert into public.ax_docs (name, v, body) values ('events.gen', nextval('public.ax_versions'), '0')
    on conflict (name) do update set v = excluded.v;
end $$;

-- Counts one request: [how many since start, start (seconds)]
create or replace function public.ax_hit(p_key text, p_window int) returns jsonb language plpgsql set search_path = '' as $$
declare now_s double precision := extract(epoch from clock_timestamp()); r public.ax_hits;
begin
  if random() < 0.01 then delete from public.ax_hits where start < now_s - 86400; end if;
  insert into public.ax_hits as h (key, start, n) values (p_key, now_s, 1)
    on conflict (key) do update set start = case when now_s - h.start > p_window then now_s else h.start end,
                                    n = case when now_s - h.start > p_window then 1 else h.n + 1 end
    returning * into r;
  return jsonb_build_array(r.n, r.start);
end $$;

do $$
declare f text;
begin
  revoke all on public.ax_docs, public.ax_lock, public.ax_events, public.ax_hits from public, anon, authenticated;
  revoke all on sequence public.ax_versions from public, anon, authenticated;
  grant select, insert, update, delete on public.ax_docs, public.ax_lock, public.ax_events, public.ax_hits to service_role;
  grant usage on sequence public.ax_versions to service_role;
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('ax_sync', 'ax_take', 'ax_commit', 'ax_get', 'ax_list',
             'ax_events_add', 'ax_events_after', 'ax_events_forget', 'ax_hit') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
