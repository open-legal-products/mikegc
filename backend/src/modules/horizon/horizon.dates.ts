// Whether a passage gives a particular day. A deadline is acted on, so the
// date a model reads out of a page is checked against the page's own words.

/** The languages of the official sources, whose months are read by name. */
const LANGUAGES = [
  "en-GB", "en-US", "fr", "de", "es", "it", "pt", "nl", "da", "sv", "nb", "fi", "pl", "cs", "ro", "hu", "el",
];

const plain = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const MONTHS = new Map<string, number>();
for (const language of LANGUAGES)
  for (const month of ["long", "short"] as const) {
    // With the day too: some languages inflect a month's name beside one.
    for (const options of [{ month }, { day: "numeric", month }] as const) {
      const format = new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" });
      for (let index = 0; index < 12; index++) {
        const name = format
          .formatToParts(new Date(Date.UTC(2026, index, 1)))
          .find((part) => part.type === "month")?.value;
        const word = plain(name ?? "");
        if (/^\p{L}+$/u.test(word)) MONTHS.set(word, index + 1);
      }
    }
  }

const DAY = "(\\d{1,2})(?:st|nd|rd|th|er|º|ª)?";
const NAME = "(\\p{L}+)";
const YEAR = "(\\d{4})";
/** Between a day, a month and a year: "the 1st day of March, 2027", "1 de marzo de 2027". */
const OF = " (?:day )?(?:of |de |del |d )?";
const START = "(?<![\\p{L}\\p{N}])";
const END = "(?![\\p{L}\\p{N}])";
const pattern = (source: string) => new RegExp(`${START}${source}${END}`, "gu");

const DAY_MONTH = pattern(`${DAY}${OF}${NAME}(?:${OF}${YEAR})?`);
const MONTH_DAY = pattern(`${NAME} ${DAY}(?: ${YEAR})?`);
/** Or the start of a timestamp. */
const YEAR_FIRST = pattern(`${YEAR} (\\d{1,2}) (\\d{1,2})(?:t\\d+)?`);
const YEAR_LAST = pattern(`(\\d{1,2}) (\\d{1,2}) ${YEAR}`);
const EAST_ASIAN = /(\d{4}) ?[年년] ?(\d{1,2}) ?[月월] ?(\d{1,2}) ?[日일]/gu;

/**
 * Whether a passage gives this day (YYYY-MM-DD) in full. A day and month
 * without a year take the passage's year, if it names only one. An all-number
 * date such as 03/04/2027 is taken in either order, since the page alone
 * doesn't say which it means.
 */
export function namesDay(passage: string, isoDay: string): boolean {
  const text = plain(passage);
  const years = new Set(text.match(/(?<!\p{N})\d{4}(?!\p{N})/gu));
  const onlyYear = years.size === 1 ? [...years][0] : undefined;
  const is = (year: string | undefined, month: number | undefined, day: string) =>
    !!year &&
    !!month &&
    `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}` === isoDay;
  const some = (dates: RegExp, matches: (parts: string[]) => boolean) =>
    [...text.matchAll(dates)].some((match) => matches(match.slice(1)));
  return (
    some(DAY_MONTH, ([day, name, year]) => is(year ?? onlyYear, MONTHS.get(name), day)) ||
    some(MONTH_DAY, ([name, day, year]) => is(year ?? onlyYear, MONTHS.get(name), day)) ||
    some(YEAR_FIRST, ([year, month, day]) => is(year, Number(month), day)) ||
    some(YEAR_LAST, ([a, b, year]) => is(year, Number(b), a) || is(year, Number(a), b)) ||
    some(EAST_ASIAN, ([year, month, day]) => is(year, Number(month), day))
  );
}
