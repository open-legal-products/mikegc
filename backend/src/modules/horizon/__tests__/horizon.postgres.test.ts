import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The feed query against real PostgreSQL, in a disposable database it creates
// and drops. Opt in with MIKE_TEST_POSTGRES_CONTAINER, naming a running
// postgres container that has Supabase's anon, authenticated and service_role
// roles.
const container = process.env.MIKE_TEST_POSTGRES_CONTAINER;
const database = `mike_horizon_${process.pid}_${Date.now()}`;
const USER = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const SCAN = "00000000-0000-4000-8000-0000000000a1";
const ORG_SCAN = "00000000-0000-4000-8000-0000000000a3";
const HIDDEN = "00000000-0000-4000-8000-0000000000a2";

const sql = (input: string) =>
    execFileSync(
        "docker",
        ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"],
        { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    ).trim();
/** The titles a person's feed lists, in order. */
const feed = (args = "", user = USER) =>
    sql(`select coalesce(string_agg(title, ',' order by n), '') from (
      select title, row_number() over () n
      from public.horizon_feed('${user}', array['${SCAN}']::uuid[]${args && `, ${args}`})) f`);

describe.skipIf(!container)("the horizon feed", () => {
    let created = false;
    beforeAll(() => {
        execFileSync("docker", ["exec", container!, "createdb", "-U", "postgres", database]);
        created = true;
        sql("create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_user_meta_data jsonb default '{}',created_at timestamptz default now());");
        sql(readFileSync(resolve("schema.sql"), "utf8"));
        sql(`insert into auth.users(id,email,email_confirmed_at) values
            ('${USER}','one@example.test',now()),('${OTHER}','two@example.test',now());
          insert into public.horizon_scans(id,user_id,name,intent,topics) values
            ('${SCAN}','${USER}','Shown','x','{Data}'),('${HIDDEN}','${OTHER}','Hidden','x','{Data}');
          insert into public.horizon_updates(scan_id,url,url_key,source_name,title,summary,relevance,jurisdiction,topic,published_on,created_at) values
            ('${SCAN}','https://a.test','a','A','low-new','s','low','UK','Data','2026-12-20','2026-12-21'),
            ('${SCAN}','https://b.test','b','B','high-old','s','high','EU','Data','2026-12-01','2026-12-22'),
            ('${SCAN}','https://c.test','c','C','high-undated','s','high','UK','Tax',null,'2026-12-10'),
            ('${HIDDEN}','https://a.test','a','A','hidden','s','high','UK','Data','2026-12-21','2026-12-21');
          insert into public.horizon_update_states(update_id,user_id,read_at,saved_at,dismissed_at)
            select id,'${OTHER}'::uuid,now(),now(),null::timestamptz from public.horizon_updates where title = 'high-old'
            union all
            select id,'${OTHER}'::uuid,now(),now(),now() from public.horizon_updates where title = 'low-new';`);
    }, 180_000);
    afterAll(() => {
        if (created) execFileSync("docker", ["exec", container!, "dropdb", "-U", "postgres", "--force", database]);
    });

    it("lists only the scans it is given, in each order", () => {
        // An undated update is placed by the day it was found.
        expect(feed()).toBe("high-undated,high-old,low-new");
        expect(feed("p_sort => 'newest'")).toBe("low-new,high-undated,high-old");
        expect(feed("p_sort => 'found'")).toBe("high-old,low-new,high-undated");
        expect(sql(`select count(*) from public.horizon_feed('${USER}', '{}'::uuid[])`)).toBe("0");
    });

    it("keeps each person's saved and dismissed updates their own", () => {
        expect(feed("p_view => 'saved'")).toBe("");
        expect(feed("p_view => 'saved'", OTHER)).toBe("high-old");
        expect(feed("p_view => 'dismissed'", OTHER)).toBe("low-new");
        expect(feed("", OTHER)).toBe("high-undated,high-old");
    });

    it("filters and pages", () => {
        expect(feed("p_relevance => 'high', p_jurisdiction => 'UK'")).toBe("high-undated");
        expect(feed("p_topic => 'Data'")).toBe("high-old,low-new");
        expect(feed("p_since => '2026-12-10'")).toBe("high-undated,low-new");
        expect(feed("p_limit => 1, p_offset => 1")).toBe("high-old");
    });

    it("finds updates by all of the words searched for, wherever they are", () => {
        expect(feed("p_search => 'HIGH'")).toBe("high-undated,high-old");
        expect(feed("p_search => ' data   high '")).toBe("high-old");
        expect(feed("p_search => 'uk', p_topic => 'Tax'")).toBe("high-undated");
        // Not wildcards.
        expect(feed("p_search => '%'")).toBe("");
        expect(feed("p_search => 'low_new'")).toBe("");
        expect(feed("p_search => '  '")).toBe(feed());
    });

    it("adds what was shared, in its workspace, without its scan", () => {
        const org = "00000000-0000-4000-8000-0000000000b1";
        sql(`insert into public.organizations(id,name,created_by) values ('${org}','Org','${OTHER}');
          insert into public.org_members(org_id,user_id,role) values ('${org}','${OTHER}','owner'),('${org}','${USER}','member');
          insert into public.horizon_scans(id,user_id,org_id,name,intent,topics) values ('${ORG_SCAN}','${OTHER}','${org}','Org scan','x','{Data}');
          insert into public.horizon_updates(scan_id,url,url_key,source_name,title,summary,relevance,relevance_reason) values
            ('${ORG_SCAN}','https://o.test','o','O','org-shared','s','high','secret'),
            ('${ORG_SCAN}','https://p.test','p','P','org-unshared','s','high','secret');
          insert into public.horizon_update_shares(update_id,user_id,org_id)
            select id,'${USER}'::uuid,null::uuid from public.horizon_updates where title in ('hidden','low-new')
            union all select id,'${USER}'::uuid,'${org}'::uuid from public.horizon_updates where title = 'org-shared'`);
        const shared = (orgId: string | null) =>
            sql(`select title, coalesce(scan_id::text,'-'), coalesce(shared_by::text,'-'), relevance_reason
              from public.horizon_feed('${USER}', array['${SCAN}']::uuid[], p_topic => ${orgId ? "null" : "'Data'"}, p_sort => 'newest',
                p_shared => true, p_shared_org => ${orgId ? `'${orgId}'` : "null"}) where title not like 'high%'`);
        // Shared and seen through its scan as well, "low-new" is there once, as its scan's.
        expect(shared(null).split("\n")).toEqual([`hidden|-|${OTHER}|`, `low-new|${SCAN}|-|`]);
        expect(shared(org)).toContain(`org-shared|-|${OTHER}|`);
        expect(shared(org)).not.toMatch(/hidden|org-unshared|secret/);
        expect(feed("p_shared => true, p_shared_org => '" + org + "', p_search => 'secret'")).toBe("");
        expect(feed()).not.toContain("hidden");
        // Shared on by someone else, it says so.
        sql(`update public.horizon_update_shares set shared_by = '${USER}' where org_id = '${org}'`);
        expect(shared(org)).toContain(`org-shared|-|${USER}|`);
        // Leaving the organization ends the share.
        sql(`delete from public.org_members where org_id = '${org}' and user_id = '${USER}'`);
        expect(shared(org)).not.toContain("org-shared");
    });

    /** Holds what the first statement did for a moment, while the second runs. */
    const together = async (first: string, second: string) => {
        const run = (input: string) =>
            new Promise<string>((done) => {
                const child = execFile(
                    "docker",
                    ["exec", "-i", container!, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-XqAt"],
                    (error, stdout, stderr) => done(error ? stderr : stdout.trim()),
                );
                child.stdin!.end(input);
            });
        const held = run(`begin; ${first}; select pg_sleep(2); commit;`);
        await new Promise((done) => setTimeout(done, 700));
        return [await run(second), await held];
    };
    const person = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;

    it("judges pages again when what the scan watches for changes, and only then", () => {
        const scan = "00000000-0000-4000-8000-0000000000c1";
        sql(`insert into auth.users(id,email) values ('${person(1)}','p1@example.test');
          insert into public.horizon_scans(id,user_id,name,intent,topics) values ('${scan}','${person(1)}','S','x','{A}');
          insert into public.horizon_seen_pages(scan_id,url_key) values ('${scan}','k')`);
        const after = (change: string) =>
            sql(`update public.horizon_scans set ${change} where id = '${scan}';
              select s.criteria_revision, (select count(*) from public.horizon_seen_pages p where p.scan_id = s.id)
              from public.horizon_scans s where s.id = '${scan}'`);
        expect(after("name = 'T', topics = '{A}', run_state = 'running'")).toBe("1|1");
        expect(after("topics = '{B}'")).toBe("2|0");
        // The page can be judged under each version.
        sql(`insert into public.horizon_seen_pages(scan_id,criteria_revision,url_key) values ('${scan}',1,'k'),('${scan}',2,'k')`);
    });

    it("never leaves a scan with nothing to watch, however two changes meet", async () => {
        const scan = "00000000-0000-4000-8000-0000000000c2";
        sql(`insert into public.horizon_scans(id,user_id,name,intent,topics,sources) values
          ('${scan}','${USER}','S','x','{A}','[{"name":"a","url":"https://a.test"}]')`);
        const change = (set: string) => `update public.horizon_scans set ${set} where id = '${scan}'`;
        const [second] = await together(change("sources = '[]'"), change("search_web = false"));
        expect(second).toContain("horizon_scans_watches_something");
        expect(sql(`select search_web from public.horizon_scans where id = '${scan}'`)).toBe("t");
    });

    it("keeps a person to 25 scans, however two requests meet", async () => {
        const add = (from: number, to = from) =>
            `insert into public.horizon_scans(user_id,name,intent,topics)
             select '${person(2)}','S' || n,'x','{A}' from generate_series(${from},${to}) n`;
        sql(`insert into auth.users(id,email) values ('${person(2)}','p2@example.test'); ${add(1, 24)}`);
        const [second, first] = await together(add(25), add(26));
        expect(first).not.toContain("horizon_scan_limit");
        expect(second).toContain("horizon_scan_limit");
        expect(sql(`select count(*) from public.horizon_scans where user_id = '${person(2)}'`)).toBe("25");
    });

    it("hands a leaver's public scans to an owner who isn't leaving too", async () => {
        const org = "00000000-0000-4000-8000-0000000000b2";
        const scan = "00000000-0000-4000-8000-0000000000c3";
        const [leaver, next, last] = [person(3), person(4), person(5)];
        sql(`insert into auth.users(id,email) values ('${leaver}','p3@example.test'),('${next}','p4@example.test'),('${last}','p5@example.test');
          insert into public.organizations(id,name,created_by,kind) values ('${org}','Team','${next}','team');
          insert into public.org_members(org_id,user_id,role) values ('${org}','${next}','owner'),('${org}','${last}','owner'),('${org}','${leaver}','member');
          insert into public.horizon_scans(id,user_id,org_id,visibility,name,intent,topics) values
            ('${scan}','${leaver}','${org}','organization','Public','x','{A}'),
            (gen_random_uuid(),'${leaver}','${org}','private','Private','x','{A}')`);
        const owner = () => sql(`select user_id from public.horizon_scans where id = '${scan}'`);
        const handOver = (user: string) => `select public.horizon_hand_over_scans('${user}')`;
        // The first choice is leaving at that moment.
        await together(
            `select public.remove_org_member('${org}','${next}','${next}',null)`,
            handOver(leaver),
        );
        expect(owner()).toBe(last);
        expect(sql(`select count(*) from public.horizon_scans where user_id = '${leaver}'`)).toBe("1");
        // Nobody else is left to have it.
        sql(handOver(last));
        expect(owner()).toBe(last);
    });

    it("is open to the backend's role alone", () => {
        const allowed = (role: string) =>
            sql(`select has_function_privilege('${role}', p.oid, 'execute') from pg_proc p where p.proname = 'horizon_feed'`);
        expect([allowed("anon"), allowed("authenticated"), allowed("service_role")]).toEqual(["f", "f", "t"]);
        expect(sql("select bool_or(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p where p.proname like 'horizon\\_%'")).toBe("f");
        expect(sql("select bool_or(has_table_privilege('authenticated', c.oid, 'select')) from pg_class c where c.relname like 'horizon_%' and c.relkind = 'r'")).toBe("f");
    });
});
