-- Migration date: 2026-12-23
-- Horizon Scanning: search the feed by the words of an update, order it by when
-- each was found, and share single updates with people.

-- Who else can read one update, without the scan that found it. Keyed by the
-- person, so a share follows them through a change of email.
create table if not exists public.horizon_update_shares (
  update_id uuid not null references public.horizon_updates(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The scan's organization; null for one in Personal.
  org_id uuid references public.organizations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (update_id, user_id),
  -- Leaving the organization ends the share.
  foreign key (org_id, user_id)
    references public.org_members(org_id, user_id) on delete cascade
);
create index if not exists idx_horizon_update_shares_user
  on public.horizon_update_shares(user_id, org_id);
create index if not exists idx_horizon_update_shares_org
  on public.horizon_update_shares(org_id);
alter table public.horizon_update_shares enable row level security;

revoke all on public.horizon_update_shares from public, anon, authenticated;
grant all on public.horizon_update_shares to service_role;

-- New arguments would otherwise make a second function that a call without them
-- could not choose between, and the columns returned can't be changed in place.
drop function if exists public.horizon_feed(uuid, uuid[], text, text, text, text, date, text, integer, integer);
drop function if exists public.horizon_feed(uuid, uuid[], text, text, text, text, date, text, integer, integer, text, boolean, uuid);

-- A page of the feed: the updates of the scans the caller was found to have
-- access to, and with p_shared the ones shared with them in one workspace.
-- p_scan_ids is the access decision: modules/horizon resolves it first. An
-- update that is only shared says nothing about its scan but whose it is.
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
  p_offset integer default 0,
  p_search text default null,
  p_shared boolean default false,
  p_shared_org uuid default null
)
returns table (
  id uuid, scan_id uuid, url text, source_name text, title text, summary text,
  kind text, jurisdiction text, topic text, relevance text,
  relevance_reason text, impact text, quote text, published_on date,
  key_date date, key_date_label text, basis text, created_at timestamptz,
  read_at timestamptz, saved_at timestamptz, dismissed_at timestamptz,
  shared_by uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with visible as (
    select u.id, false as only_shared
    from public.horizon_updates u
    where u.scan_id = any(p_scan_ids)
    union all
    select h.update_id, true
    from public.horizon_update_shares h
    join public.horizon_updates u on u.id = h.update_id
    where p_shared and h.user_id = p_user_id
      and h.org_id is not distinct from p_shared_org
      and not (u.scan_id = any(p_scan_ids))
  )
  select u.id, case when not v.only_shared then u.scan_id end,
    u.url, u.source_name, u.title, u.summary,
    u.kind, u.jurisdiction, u.topic, u.relevance,
    case when v.only_shared then '' else u.relevance_reason end, u.impact, u.quote, u.published_on,
    u.key_date, u.key_date_label, u.basis, u.created_at,
    s.read_at, s.saved_at, s.dismissed_at,
    case when v.only_shared then scan.user_id end
  from visible v
  join public.horizon_updates u on u.id = v.id
  join public.horizon_scans scan on scan.id = u.scan_id
  left join public.horizon_update_states s
    on s.update_id = u.id and s.user_id = p_user_id
  where case p_view
      when 'saved' then s.saved_at is not null and s.dismissed_at is null
      when 'dismissed' then s.dismissed_at is not null
      else s.dismissed_at is null
    end
    and (p_relevance is null or u.relevance = p_relevance)
    and (p_jurisdiction is null or u.jurisdiction = p_jurisdiction)
    and (p_topic is null or u.topic = p_topic)
    and (p_since is null or coalesce(u.published_on, u.created_at::date) >= p_since)
    -- Every word of the search is somewhere in the update, in any order.
    -- strpos, so that % and _ are only themselves.
    and not exists (
      select 1
      from regexp_split_to_table(lower(btrim(coalesce(p_search, ''))), '\s+') as word
      where strpos(
        lower(concat_ws(' ', u.title, u.summary, u.impact,
          case when not v.only_shared then u.relevance_reason end, u.source_name, u.jurisdiction, u.topic, u.kind)),
        word) = 0
    )
  order by
    case when p_sort = 'relevance' then u.relevance_rank end desc nulls last,
    case when p_sort = 'found' then u.created_at end desc nulls last,
    coalesce(u.published_on, u.created_at::date) desc,
    u.created_at desc,
    u.id
  limit least(greatest(p_limit, 1), 100)
  offset greatest(p_offset, 0)
$$;
revoke all on function public.horizon_feed(uuid, uuid[], text, text, text, text, date, text, integer, integer, text, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.horizon_feed(uuid, uuid[], text, text, text, text, date, text, integer, integer, text, boolean, uuid)
  to service_role;
