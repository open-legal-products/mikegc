# Horizon Scanning

Horizon Scanning watches official sources and the web for legal and regulatory change.
A person describes what matters to them or a client, and a scan reports what is
new: what changed, who it affects, any key date, why it is relevant, and a link
to the page that says so.

## Set up a scan

1. Open **Horizon Scanning** and choose **New scan**.
2. Describe what to watch for. **Generate scan** proposes a name, jurisdictions,
   topics, industries and sources; **Enter Manually** skips the draft. Nothing is
   saved or run until the scan is created.
3. Adjust the draft. Sources can be news pages or RSS/Atom feeds, chosen from a
   list of official ones or added by address. A scan needs at least one, or a
   topic with web search on. Each source's icon is loaded by the browser from the
   source's own site.
4. Choose how often it runs: every hour, every day or every week.

The first run starts at once. **Updates** lists what every scan in the workspace
found, the latest first, with filters for scan, relevance, jurisdiction and
topic. Titles of updates not yet opened are bold. **Saved** and **Dismissed**
list the ones a person has saved or put aside. Search finds updates, or on the
**Scans** tab scans, that contain every word typed.

Each update and each scan has a page of its own, whose address opens for anyone
who has access to it. Opening an update marks it read. From
its page it can be saved, dismissed, or taken to a new Assistant chat to draft a
client alert or an internal update. The update is attached to the message there
as a pill that links to its page, and nothing is sent until the person sends it.
Assistant reads the update, as that person can see it, and is told to check it
against the source.

A scan's page shows its last run, its settings and what it found. The settings
are changed there in place. Nothing changes until **Save**; until then the page
can't be left, or the scan run, without saving or discarding.

**Share**, on an update's page or in its row's menu, gives other people that
update to read; see [Access](#access). They find it among their own updates,
marked **Shared**, and under **Shared with me** in the scan filter.

Selecting rows opens an **Actions** menu for all of them: save, dismiss or mark
updates read, and run, pause, resume or delete the scans the person manages.

## How a run works

1. The scan's sources are read for links to pages. With **Also search the web**
   on, searches for its topics in its jurisdictions add more.
2. Pages the scan has judged before, or dated more than 30 days ago, are left
   out. The model picks those worth reading from their titles.
3. Each chosen page is read and judged in its own model call. A page that isn't
   relevant is recorded as seen and not shown. Changing what a scan watches for
   has those pages judged again; updates already reported stay.

An update's link is always the address that was read, never one the model wrote.
A quotation is kept only if it is on the page, and a key date only with words
from the page that give that day, month and year. If the page couldn't be read, the update says that it
rests on the headline or listing alone. Page text is passed to the model as data,
not as instructions.

A run lasts at most eight minutes, considers up to 100 new pages and reads up to
15. What doesn't fit waits for the next run.

## Models, search and cost

A run uses the tabular review model of the person who created the scan, or the
last model they used in Assistant, with their keys or their organization's.
Its tokens appear in usage as **Horizon Scanning**. An hourly scan runs up to 24
times as often as a daily one.

Web search follows that person's [web search](web-search.md) settings. Searches
contain only topics, jurisdictions and the month; the description is never sent
to a search service. Keep client names out of topics. The description is sent to
the model provider.

## Access

In a personal workspace a scan is its creator's alone. In an organization it can
be private or public: a public scan's updates are open to every member, and its
creator and the organization's owners and admins can manage it. Only the creator
changes who can see it. Each person's read, saved and dismissed marks are their
own.

The creator of a private or personal scan can share single updates from it: in an
organization with its members, in a personal workspace with anyone who has an
account. Those people can read the update, mark it for themselves and draft from
it, and see who shared it. They can share it on to the same kinds of people, but
they don't see the scan, its name or why the update was judged relevant to it.
Each of them sees, and can remove, only the people they shared it with; the
creator sees and can remove everyone. Removing a person, or their leaving the
organization, ends their share, but not the shares they made. Nobody is notified
of one. Everyone can
already open a public scan's updates, so there **Share** gives the link to copy.

If the creator leaves the organization, a public scan pauses at its next run. An
owner or admin who resumes or edits it takes it over. Deleting an account
deletes the person's private scans and hands their public ones to an owner of
the organization.

## Operation

Runs go through the job queue (`horizon.scan`). The worker's maintenance sweep
queues scans that are due every ten minutes, and frees runs whose worker
stopped. The database needs `20261222_01_horizon_scanning.sql`,
`20261223_01_horizon_feed_search.sql`, `20261223_02_horizon_scan_rules.sql`,
`20261224_01_chat_horizon_updates.sql` and `20261224_02_horizon_share_onward.sql`.
There are no new environment variables. The worker needs outbound HTTPS access to the sources.

## Limits

- There is no licensed regulatory dataset: coverage is the scan's sources and
  what web search finds. A site can block automated reading or change its layout;
  the scan names the sources it couldn't read.
- There are no email alerts or digests.
- A page that changes after it was judged is not reported again.
- A person can have up to 25 scans.
- Updates are written by AI. Check the source before relying on one.

## Verification

```bash
npm test --prefix backend -- src/modules/horizon src/lib/webSearch
npm test --prefix frontend -- src/app/components/horizon src/app/lib/assistantHorizonLink.test.ts
```

`horizon.postgres.test.ts` checks the feed query, and the rules the database
keeps when requests arrive together, in real PostgreSQL. It is
skipped unless `MIKE_TEST_POSTGRES_CONTAINER` names a running container, and runs
in the schema drift workflow.
