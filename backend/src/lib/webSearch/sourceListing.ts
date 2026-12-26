import {
    WebPageUnreadableError,
    decodeText,
    fetchPage,
    metaCharset,
} from "./pageReader";

/** A page a source links to: an entry of its feed, or a link on its page. */
export type ListedPage = {
    url: string;
    title: string;
    /** The feed's own description, when it has one. */
    excerpt: string | null;
    /** YYYY-MM-DD; only feeds date their entries. */
    publishedOn: string | null;
};

const MAX_LISTED_PAGES = 100;
const MAX_TITLE_CHARS = 300;
const MAX_EXCERPT_CHARS = 1_500;
// Shorter link text is navigation ("Home", "Read more"), not a headline.
const MIN_LINK_TITLE_CHARS = 15;

const oneLine = (text: string | null | undefined, max: number) =>
    (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function httpUrl(raw: string | null | undefined, base: string): string | null {
    if (!raw?.trim()) return null;
    try {
        const url = new URL(raw.trim(), base);
        return url.protocol === "http:" || url.protocol === "https:"
            ? url.toString()
            : null;
    } catch {
        return null;
    }
}

function isoDate(raw: string | null | undefined): string | null {
    const time = Date.parse(raw?.trim() ?? "");
    return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/** A feed's entries; null when it has some and none can be read, or is cut short. */
async function feedEntries(xml: string, base: string): Promise<ListedPage[] | null> {
    const { DOMParser, parseHTML } = await import("linkedom");
    const document = new DOMParser().parseFromString(xml, "text/xml");
    const pages: ListedPage[] = [];
    const entries = document.querySelectorAll("item, entry");
    for (const entry of entries) {
        const child = (...names: string[]) => {
            for (const name of names) {
                for (const node of entry.children) {
                    if (node.tagName.toLowerCase() === name) return node;
                }
            }
            return null;
        };
        // Atom links are attributes, and may include rel="self" or an API copy.
        const links = [...entry.children].filter(
            (node) => node.tagName.toLowerCase() === "link",
        );
        const link =
            links.find(
                (node) => (node.getAttribute("rel") ?? "alternate") === "alternate",
            ) ?? links[0];
        const url = httpUrl(link?.getAttribute("href") || link?.textContent, base);
        // Feed text is HTML, escaped or in CDATA.
        const plain = (html: string | null | undefined) =>
            parseHTML(`<!doctype html><html><body>${html ?? ""}</body></html>`).document.body?.textContent;
        const title = oneLine(plain(child("title")?.textContent), MAX_TITLE_CHARS);
        if (!url || !title) continue;
        pages.push({
            url,
            title,
            excerpt:
                oneLine(
                    plain(child("description", "summary", "content")?.textContent),
                    MAX_EXCERPT_CHARS,
                ) || null,
            publishedOn: isoDate(
                child("pubdate", "published", "dc:date", "updated")?.textContent,
            ),
        });
    }
    if (pages.length) return pages;
    // A regulator with nothing to say today still has a working feed.
    return entries.length === 0 && WHOLE_FEED.test(xml) ? [] : null;
}

async function linkedPages(html: string, base: string): Promise<ListedPage[]> {
    const { parseHTML } = await import("linkedom");
    const { document } = parseHTML(html);
    for (const chrome of document.querySelectorAll("nav, script, style")) chrome.remove();
    // The site's own; one inside an article or a listing holds its headline.
    for (const chrome of document.querySelectorAll("header, footer")) {
        if (!chrome.closest("main, article, section, li")) chrome.remove();
    }
    const host = new URL(base).hostname;
    const pages: ListedPage[] = [];
    for (const anchor of document.querySelectorAll("a[href]")) {
        const url = httpUrl(anchor.getAttribute("href"), base);
        const title = oneLine(anchor.textContent, MAX_TITLE_CHARS);
        // Only the source's own pages: it is the authority that was chosen.
        if (!url || new URL(url).hostname !== host) continue;
        if (title.length < MIN_LINK_TITLE_CHARS) continue;
        pages.push({ url, title, excerpt: null, publishedOn: null });
    }
    return pages;
}

/** A feed from its root element to that element's end. */
const WHOLE_FEED = /<(rss|feed|rdf:RDF)\b[^>]*(?:\/>|>[\s\S]*<\/\1\s*>)\s*(?:<!--[\s\S]*-->\s*)?$/;

const looksLikeFeed = (contentType: string, text: string) =>
    (/(?:rss|atom|xml)/.test(contentType) &&
        contentType !== "application/xhtml+xml") ||
    /^\s*(?:<\?xml[^>]*>\s*)?<(?:rss|feed|rdf:RDF)\b/.test(text.slice(0, 4_000));

/**
 * The pages a source currently lists: an RSS or Atom feed's entries, or the
 * links on an ordinary web page. It is fetched from this server with the page
 * reader's guard, so private and internal addresses are refused.
 */
export async function readSourceListing(
    url: string,
    options: { signal?: AbortSignal } = {},
): Promise<ListedPage[]> {
    const { finalUrl, contentType, charset, body } = await fetchPage(
        url,
        options.signal,
    );
    const xmlCharset = () =>
        /^\s*<\?xml[^>]*encoding=["']([\w.:-]+)/i.exec(
            new TextDecoder("latin1").decode(body.slice(0, 200)),
        )?.[1] ?? null;
    const text = decodeText(body, charset ?? xmlCharset() ?? metaCharset(body));
    let pages: ListedPage[];
    if (looksLikeFeed(contentType, text)) {
        const entries = await feedEntries(text, finalUrl);
        if (entries?.length === 0) return [];
        pages = entries ?? [];
    } else if (contentType === "text/html" || contentType === "application/xhtml+xml")
        pages = await linkedPages(text, finalUrl);
    else
        throw new WebPageUnreadableError(
            "This address is neither a web page nor a feed.",
        );
    const byUrl = new Map<string, ListedPage>();
    for (const page of pages) if (!byUrl.has(page.url)) byUrl.set(page.url, page);
    if (byUrl.size === 0)
        throw new WebPageUnreadableError("The page lists nothing to read.");
    return [...byUrl.values()].slice(0, MAX_LISTED_PAGES);
}
