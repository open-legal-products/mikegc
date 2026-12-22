import { describe, expect, it } from "vitest";
import { readAssessment } from "../horizon.assess";
import { isStale, searchQueries, urlKey } from "../horizon.candidates";

const scan = { jurisdictions: ["United Kingdom"], topics: ["Data protection"] };
const page = {
  title: "ICO fines Acme",
  publishedOn: null,
  basis: "page" as const,
  text: "The ICO has fined **Acme Ltd** £2m.\nFirms must comply by 1 March 2027, the regulator’s notice says.",
};
const answer = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    relevant: true,
    title: "ICO fines Acme £2m",
    summary: "The ICO fined Acme.",
    kind: "enforcement",
    jurisdiction: "united kingdom",
    topic: "data protection",
    relevance: "high",
    relevance_reason: "Direct enforcement.",
    impact: "Firms must comply.",
    published_on: "2026-12-14",
    ...fields,
  });

describe("reading a page's assessment", () => {
  it("uses the scan's own spelling of a jurisdiction and topic", () => {
    expect(readAssessment(answer(), scan, page)).toMatchObject({
      jurisdiction: "United Kingdom",
      topic: "Data protection",
      kind: "enforcement",
      relevance: "high",
      published_on: "2026-12-14",
    });
  });

  it("keeps a quote the page contains, whatever its typography, and drops an invented one", () => {
    const quoted = (quote: string) =>
      (readAssessment(answer({ quote }), scan, page) as { quote: string | null }).quote;
    expect(quoted("The ICO has fined Acme Ltd £2m.")).toBe("The ICO has fined Acme Ltd £2m.");
    expect(quoted("Acme admitted every breach.")).toBeNull();
  });

  it("gives a key date only with the page's own words for it", () => {
    const dated = (key_date: string, key_date_quote: string | null) =>
      readAssessment(
        answer({ key_date, key_date_label: "Compliance deadline", key_date_quote }),
        scan,
        page,
      );
    expect(dated("2027-03-01", "comply by 1 March 2027")).toMatchObject({
      key_date: "2027-03-01",
      key_date_label: "Compliance deadline",
    });
    for (const unsupported of [
      dated("2027-04-01", "comply by 1 April 2027"),
      dated("2027-03-01", null),
      dated("2027-02-30", "comply by 1 March 2027"),
    ])
      expect(unsupported).toMatchObject({ key_date: null, key_date_label: null });
  });

  it("prefers the feed's date, and claims no quote for a page it could not read", () => {
    expect(
      readAssessment(answer({ quote: "The ICO has fined Acme Ltd £2m." }), scan, {
        ...page,
        basis: "excerpt",
        publishedOn: "2026-12-13",
      }),
    ).toMatchObject({ published_on: "2026-12-13", quote: null });
  });

  it("tells an irrelevant page from an unreadable answer", () => {
    expect(readAssessment('{"relevant": false}', scan, page)).toBe("irrelevant");
    expect(readAssessment("I cannot help with that", scan, page)).toBeNull();
    expect(readAssessment(answer({ relevance: "urgent" }), scan, page)).toBeNull();
  });
});

describe("choosing where to look", () => {
  it("gives one page one key, however it is linked", () => {
    const key = urlKey("https://www.ico.org.uk/news/1/?id=7&utm_source=rss#top");
    expect(urlKey("http://ico.org.uk/news/1?id=7")).toBe(key);
    expect(urlKey("https://ico.org.uk/news/1?id=8")).not.toBe(key);
  });

  it("searches topics by jurisdiction, taking turns when there are too many", () => {
    const topics = ["AI", "Privacy", "Cookies", "Children"];
    const jurisdictions = ["United Kingdom", "European Union", "France"];
    const seen = new Set<string>();
    for (let day = 14; day < 16; day++)
      for (const query of searchQueries(
        { topics, jurisdictions, frequency: "daily" },
        new Date(Date.UTC(2026, 11, day, 12)),
      ))
        seen.add(query);
    expect(seen.size).toBe(topics.length * jurisdictions.length);
    expect(searchQueries({ topics: ["AI"], jurisdictions: [], frequency: "weekly" }, new Date("2026-12-14")))
      .toEqual(["AI new law regulation guidance December 2026"]);
  });

  it("knows an old page only when it is dated", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    expect(isStale("2026-11-01", now)).toBe(true);
    expect(isStale("2026-12-01", now)).toBe(false);
    expect(isStale(null, now)).toBe(false);
  });
});
