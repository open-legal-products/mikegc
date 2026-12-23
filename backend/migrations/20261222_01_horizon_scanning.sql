-- Migration date: 2026-12-22
-- Horizon scanning: saved scans that watch official sources and the web for
-- legal and regulatory developments, and the feed of what they find.
-- Backend-only tables; every read and write goes through modules/horizon.

create table if not exists public.horizon_scans (
  id uuid primary key default gen_random_uuid(),
  -- Whose access and model keys the scan runs with.
  user_id uuid not null references auth.users(id) on delete cascade,
  org_id uuid references public.organizations(id) on delete cascade,
  visibility text not null default 'private',
  name text not null,
  -- What the person wants to hear about, in their words; relevance is judged
  -- against it. Never sent to a search service.
  intent text not null,
  jurisdictions text[] not null default '{}',
  topics text[] not null default '{}',
  industries text[] not null default '{}',
  -- [{ "name": text, "url": text }]
  sources jsonb not null default '[]'::jsonb,
  -- Also search the web, beyond the listed sources.
  search_web boolean not null default true,
  frequency text not null default 'daily',
  status text not null default 'active',
  run_state text not null default 'idle',
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_error text,
  -- { "checked": n, "added": n, "failed_sources": [text], "web_search": text }
  last_run jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint horizon_scans_visibility_check check (visibility in ('private', 'organization')
    and (org_id is not null or visibility = 'private')),
  constraint horizon_scans_frequency_check check (frequency in ('hourly', 'daily', 'weekly')),
  constraint horizon_scans_status_check check (status in ('active', 'paused')),
  constraint horizon_scans_run_state_check check (run_state in ('idle', 'queued', 'running'))
);
create index if not exists idx_horizon_scans_user on public.horizon_scans(user_id);
create index if not exists idx_horizon_scans_org on public.horizon_scans(org_id);
create index if not exists idx_horizon_scans_due
  on public.horizon_scans(next_run_at) where status = 'active';
alter table public.horizon_scans enable row level security;

-- One development a scan found.
create table if not exists public.horizon_updates (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.horizon_scans(id) on delete cascade,
  url text not null,
  url_key text not null,
  source_name text not null,
  title text not null,
  summary text not null,
  kind text not null default 'other',
  jurisdiction text,
  topic text,
  relevance text not null,
  relevance_rank smallint generated always as
    (case relevance when 'high' then 3 when 'medium' then 2 else 1 end) stored,
  relevance_reason text not null default '',
  impact text not null default '',
  -- The page's own words, checked against its text before being stored.
  quote text,
  published_on date,
  key_date date,
  key_date_label text,
  -- 'page': the page was read; 'excerpt': only its headline or listing was.
  basis text not null default 'page',
  created_at timestamptz not null default now(),
  constraint horizon_updates_relevance_check check (relevance in ('high', 'medium', 'low')),
  constraint horizon_updates_basis_check check (basis in ('page', 'excerpt')),
  constraint horizon_updates_scan_url_unique unique (scan_id, url_key)
);
create index if not exists idx_horizon_updates_scan_created
  on public.horizon_updates(scan_id, created_at desc);
alter table public.horizon_updates enable row level security;

-- Every page a scan has already judged, so that no run pays to judge it again.
create table if not exists public.horizon_seen_pages (
  scan_id uuid not null references public.horizon_scans(id) on delete cascade,
  url_key text not null,
  seen_at timestamptz not null default now(),
  primary key (scan_id, url_key)
);
alter table public.horizon_seen_pages enable row level security;

-- What each person has done with an update; a shared scan's updates are read,
-- saved and dismissed by each member for themselves.
create table if not exists public.horizon_update_states (
  update_id uuid not null references public.horizon_updates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz,
  saved_at timestamptz,
  dismissed_at timestamptz,
  primary key (update_id, user_id)
);
create index if not exists idx_horizon_update_states_user
  on public.horizon_update_states(user_id);
alter table public.horizon_update_states enable row level security;

revoke all on public.horizon_scans, public.horizon_updates,
  public.horizon_seen_pages, public.horizon_update_states
  from public, anon, authenticated;
grant all on public.horizon_scans, public.horizon_updates,
  public.horizon_seen_pages, public.horizon_update_states
  to service_role;

-- A page of the feed for the scans the caller was found to have access to.
-- p_scan_ids is the access decision: modules/horizon resolves it first.
create or replace function public.horizon_feed(
  p_user_id uuid,
  p_scan_ids uuid[],
  p_view text default 'inbox',
  p_relevance text default null,
  p_jurisdiction text default null,
  p_topic text default null,
  p_since date default null,
  p_sort text default 'relevance',
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid, scan_id uuid, url text, source_name text, title text, summary text,
  kind text, jurisdiction text, topic text, relevance text,
  relevance_reason text, impact text, quote text, published_on date,
  key_date date, key_date_label text, basis text, created_at timestamptz,
  read_at timestamptz, saved_at timestamptz, dismissed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.scan_id, u.url, u.source_name, u.title, u.summary,
    u.kind, u.jurisdiction, u.topic, u.relevance,
    u.relevance_reason, u.impact, u.quote, u.published_on,
    u.key_date, u.key_date_label, u.basis, u.created_at,
    s.read_at, s.saved_at, s.dismissed_at
  from public.horizon_updates u
  left join public.horizon_update_states s
    on s.update_id = u.id and s.user_id = p_user_id
  where u.scan_id = any(p_scan_ids)
    and case p_view
      when 'saved' then s.saved_at is not null and s.dismissed_at is null
      when 'dismissed' then s.dismissed_at is not null
      else s.dismissed_at is null
    end
    and (p_relevance is null or u.relevance = p_relevance)
    and (p_jurisdiction is null or u.jurisdiction = p_jurisdiction)
    and (p_topic is null or u.topic = p_topic)
    and (p_since is null or coalesce(u.published_on, u.created_at::date) >= p_since)
  order by
    case when p_sort = 'relevance' then u.relevance_rank end desc nulls last,
    coalesce(u.published_on, u.created_at::date) desc,
    u.created_at desc,
    u.id
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0)
$$;
revoke all on function public.horizon_feed(uuid, uuid[], text, text, text, text, date, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.horizon_feed(uuid, uuid[], text, text, text, text, date, text, integer, integer)
  to service_role;
