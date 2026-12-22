import { beforeEach, describe, expect, it, vi } from "vitest";

const { guardedFetch } = vi.hoisted(() => ({ guardedFetch: vi.fn() }));
vi.mock("../../mcp/client", () => ({ guardedFetch, validateRemoteMcpUrl: vi.fn() }));

import { WebPageUnreadableError } from "../pageReader";
import { readSourceListing } from "../sourceListing";

const answer = (body: string, contentType: string) =>
    guardedFetch.mockResolvedValue(
        new Response(body, { headers: { "content-type": contentType } }),
    );

beforeEach(() => guardedFetch.mockReset());

describe("readSourceListing", () => {
    it("reads an RSS feed's entries, with escaped and CDATA text as plain text", async () => {
        answer(
            `<?xml version="1.0" encoding="UTF-8"?>
            <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
              <title>Regulator news</title><link>https://regulator.example/</link>
              <item><title>Final rule on data brokers &amp; AI</title>
                <link>https://regulator.example/news/1?a=1&amp;b=2</link>
                <description>&lt;p&gt;Takes effect &lt;b&gt;1 March&lt;/b&gt;.&lt;/p&gt;</description>
                <pubDate>Mon, 14 Dec 2026 09:00:00 GMT</pubDate></item>
              <item><title><![CDATA[Fine for <em>Acme</em>]]></title>
                <link>/news/2</link><dc:date>2026-12-15</dc:date></item>
              <item><title>No link</title></item>
            </channel></rss>`,
            "application/rss+xml; charset=utf-8",
        );

        expect(await readSourceListing("https://regulator.example/feed.xml")).toEqual([
            {
                url: "https://regulator.example/news/1?a=1&b=2",
                title: "Final rule on data brokers & AI",
                excerpt: "Takes effect 1 March.",
                publishedOn: "2026-12-14",
            },
            {
                url: "https://regulator.example/news/2",
                title: "Fine for Acme",
                excerpt: null,
                publishedOn: "2026-12-15",
            },
        ]);
    });

    it("takes an Atom entry's page, not its other representations", async () => {
        // Served as text/xml, as many are.
        answer(
            `<feed xmlns="http://www.w3.org/2005/Atom"><title>New legislation</title>
              <link href="https://law.example/new"/>
              <entry><title>The Widgets Order 2026</title>
                <link rel="self" href="https://law.example/id/1"/>
                <link rel="alternate" href="https://law.example/uksi/2026/1"/>
                <updated>2026-12-10T08:00:00Z</updated>
                <summary type="html">About widgets</summary></entry></feed>`,
            "text/xml",
        );

        expect(await readSourceListing("https://law.example/feed")).toEqual([
            {
                url: "https://law.example/uksi/2026/1",
                title: "The Widgets Order 2026",
                excerpt: "About widgets",
                publishedOn: "2026-12-10",
            },
        ]);
    });

    it("reads a web page's own headline links, once each, without its navigation", async () => {
        answer(
            `<!doctype html><html><body>
              <nav><a href="/about">About the regulator and its work</a></nav>
              <main><a href="/news/one">Consultation on open banking fees</a>
              <a href="/news/one">Consultation on open banking fees</a>
              <a href="/news/two">Read more</a>
              <a href="https://elsewhere.example/x">A long headline on another site</a>
              <a href="mailto:press@regulator.example">Contact the regulator's press office</a></main>
              </body></html>`,
            "text/html",
        );

        expect(await readSourceListing("https://regulator.example/news")).toEqual([
            {
                url: "https://regulator.example/news/one",
                title: "Consultation on open banking fees",
                excerpt: null,
                publishedOn: null,
            },
        ]);
    });

    it.each([
        ["an empty listing", "<html><body><p>Nothing here</p></body></html>", "text/html"],
        ["a file that is neither", "%PDF-1.7", "application/pdf"],
    ])("refuses %s", async (_name, body, contentType) => {
        answer(body, contentType);
        await expect(readSourceListing("https://regulator.example/x")).rejects.toBeInstanceOf(
            WebPageUnreadableError,
        );
    });
});
