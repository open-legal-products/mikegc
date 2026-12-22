# Horizon scanning

Horizon watches official sources and the web for legal and regulatory change.
A person describes what matters to them or a client, and a scan reports what is
new: what changed, who it affects, any key date, why it is relevant, and a link
to the page that says so.

## Set up a scan

1. Open **Horizon** and choose **New scan**.
2. Describe what to watch for. **Draft scan** proposes a name, jurisdictions,
   topics, industries and sources; **Set up myself** skips the draft. Nothing is
   saved or run until the scan is created.
3. Adjust the draft. Sources can be news pages or RSS/Atom feeds, chosen from a
   list of official ones or added by address.
4. Choose how often it runs: every hour, every day or every week.

The first run starts at once. **Updates** lists what every scan in the workspace
found, most relevant first, with filters for scan, relevance, jurisdiction and
topic. An update can be saved, dismissed, or taken to a new Assistant chat to
draft a client alert or an internal update; the message waits there to be sent.

## How a run works

1. The scan's sources are read for links to pages. With **Also search the web**
   on, searches for its topics in its jurisdictions add more.
2. Pages the scan has judged before, or dated more than 30 days ago, are left
   out. The model picks those worth reading from their titles.
3. Each chosen page is read and judged in its own model call. A page that isn't
   relevant is recorded as seen and not shown.

An update's link is always the address that was read, never one the model wrote.
A quotation is kept only if it is on the page, and a key date only with words
from the page that give it. If the page couldn't be read, the update says that it
rests on the headline or listing alone. Page text is passed to the model as data,
not as instructions.

A run lasts at most eight minutes, considers up to 100 new pages and reads up to
15. What doesn't fit waits for the next run.

## Models, search and cost

A run uses the tabular review model of the person who created the scan, or the
last model they used in Assistant, with their keys or their organization's.
Its tokens appear in usage as **Horizon scanning**. An hourly scan runs up to 24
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

If the creator leaves the organization, a public scan pauses at its next run. An
owner or admin who resumes or edits it takes it over. Deleting an account
deletes the person's private scans and hands their public ones to an owner of
the organization.

## Operation

Runs go through the job queue (`horizon.scan`). The worker's maintenance sweep
queues scans that are due every ten minutes, and frees runs whose worker
stopped. The database needs `20261222_01_horizon_scanning.sql`. There are no new
environment variables. The worker needs outbound HTTPS access to the sources.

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

`horizon.postgres.test.ts` checks the feed query in real PostgreSQL. It is
skipped unless `MIKE_TEST_POSTGRES_CONTAINER` names a running container, and runs
in the schema drift workflow.
