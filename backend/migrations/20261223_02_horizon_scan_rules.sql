-- Migration date: 2026-12-23
-- Horizon Scanning: rules that requests arriving together could otherwise get
-- around are kept by the database.

-- Which version of what a scan watches for its pages were judged against. A
-- run that began before a change records them against the version it read.
alter table public.horizon_scans
  add column if not exists criteria_revision integer not null default 1;
alter table public.horizon_seen_pages
  add column if not exists criteria_revision integer not null default 1;
alter table public.horizon_seen_pages drop constraint if exists horizon_seen_pages_pkey;
alter table public.horizon_seen_pages
  add constraint horizon_seen_pages_pkey primary key (scan_id, criteria_revision, url_key);

-- Two changes, each fine alone, can't leave a scan with nothing to read.
alter table public.horizon_scans drop constraint if exists horizon_scans_watches_something;
alter table public.horizon_scans add constraint horizon_scans_watches_something
  check (jsonb_array_length(sources) > 0 or (search_web and cardinality(topics) > 0));

-- Changing what a scan watches for re-opens the pages it has judged, in the
-- same transaction as the change.
create or replace function public.horizon_scan_criteria_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.intent, new.jurisdictions, new.topics, new.industries)
    is distinct from (old.intent, old.jurisdictions, old.topics, old.industries) then
    new.criteria_revision := old.criteria_revision + 1;
    delete from public.horizon_seen_pages where scan_id = old.id;
  end if;
  return new;
end;
$$;
drop trigger if exists horizon_scans_criteria_changed on public.horizon_scans;
create trigger horizon_scans_criteria_changed before update on public.horizon_scans
  for each row execute function public.horizon_scan_criteria_changed();

-- At most 25 scans for each person, counted one request at a time.
create or replace function public.horizon_scan_limit()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('horizon_scans:' || new.user_id::text, 0));
  if (select count(*) from public.horizon_scans where user_id = new.user_id) >= 25 then
    raise exception using errcode = 'P0001', message = 'horizon_scan_limit';
  end if;
  return new;
end;
$$;
drop trigger if exists horizon_scans_limit on public.horizon_scans;
create trigger horizon_scans_limit before insert on public.horizon_scans
  for each row execute function public.horizon_scan_limit();

-- A departing person's public scans go to another owner of each organization.
-- Holds the organization as remove_org_member does, so that an owner who is
-- leaving too is either not chosen or hands these on in turn.
create or replace function public.horizon_hand_over_scans(p_user_id uuid)
returns void language plpgsql set search_path = '' as $$
declare v_org uuid; v_successor uuid;
begin
  for v_org in
    select distinct org_id from public.horizon_scans
    where user_id = p_user_id and visibility = 'organization' order by org_id
  loop
    perform 1 from public.organizations where id = v_org for update;
    v_successor := public.org_default_departure_successor(v_org, array[p_user_id]);
    -- No other owner: nobody is left to run them as, so they go with the account.
    if v_successor is not null then
      update public.horizon_scans set user_id = v_successor
      where user_id = p_user_id and org_id = v_org and visibility = 'organization';
    end if;
  end loop;
end;
$$;

revoke all on function public.horizon_scan_criteria_changed(), public.horizon_scan_limit(),
  public.horizon_hand_over_scans(uuid) from public, anon, authenticated;
grant execute on function public.horizon_scan_criteria_changed(), public.horizon_scan_limit(),
  public.horizon_hand_over_scans(uuid) to service_role;
