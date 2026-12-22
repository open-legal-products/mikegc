import { execFileSync } from "node:child_process";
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
          insert into public.horizon_scans(id,user_id,name,intent) values
            ('${SCAN}','${USER}','Shown','x'),('${HIDDEN}','${OTHER}','Hidden','x');
          insert into public.horizon_updates(scan_id,url,url_key,source_name,title,summary,relevance,jurisdiction,topic,published_on,created_at) values
            ('${SCAN}','https://a.test','a','A','low-new','s','low','UK','Data','2026-12-20','2026-12-21'),
            ('${SCAN}','https://b.test','b','B','high-old','s','high','EU','Data','2026-12-01','2026-12-21'),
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

    it("lists only the scans it is given, most relevant first or newest first", () => {
        // An undated update is placed by the day it was found.
        expect(feed()).toBe("high-undated,high-old,low-new");
        expect(feed("p_sort => 'newest'")).toBe("low-new,high-undated,high-old");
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

    it("is open to the backend's role alone", () => {
        const allowed = (role: string) =>
            sql(`select has_function_privilege('${role}', p.oid, 'execute') from pg_proc p where p.proname = 'horizon_feed'`);
        expect([allowed("anon"), allowed("authenticated"), allowed("service_role")]).toEqual(["f", "f", "t"]);
        expect(sql("select bool_or(has_table_privilege('authenticated', c.oid, 'select')) from pg_class c where c.relname like 'horizon_%' and c.relkind = 'r'")).toBe("f");
    });
});
