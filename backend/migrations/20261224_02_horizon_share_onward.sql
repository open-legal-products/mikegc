-- Migration date: 2026-12-24
-- Someone a private update was shared with can share it on. Keeps who shared
-- it with whom, so that the feed names the right person and each can take
-- back only what they shared.

-- Null for a share from before this was kept, or whose sharer's account is
-- gone; either reads as the scan creator's.
alter table public.horizon_update_shares
  add column if not exists shared_by uuid references auth.users(id) on delete set null;
create index if not exists idx_horizon_update_shares_shared_by
  on public.horizon_update_shares(shared_by);

-- A page of the feed: the updates of the scans the caller was found to have
-- access to, and with p_shared the ones shared with them in one workspace.
-- p_scan_ids is the access decision: modules/horizon resolves it first. An
-- update that is only shared says nothing about its scan.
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
    select u.id, false as only_shared, null::uuid as shared_by
    from public.horizon_updates u
    where u.scan_id = any(p_scan_ids)
    union all
    select h.update_id, true, h.shared_by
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
    case when v.only_shared then coalesce(v.shared_by, scan.user_id) end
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
