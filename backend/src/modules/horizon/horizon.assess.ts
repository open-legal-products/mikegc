// The two judgments a run asks a model for: which pages are worth reading, and
// what a page says. A page is assessed alone, so nothing written on one page
// can change what is said about another. The model never supplies an address,
// and what it quotes is stored only if the page really says it.

import type { HorizonKind, HorizonRelevance } from "@mike/contracts";
import { AppError } from "../../lib/appError";
import { completeText } from "../../lib/llm";
import { parseModelJson } from "../../lib/modelJson";
import type { Candidate } from "./horizon.candidates";
import { namesDay } from "./horizon.dates";
import {
  DATA_RULE,
  clip,
  fenced,
  type HorizonModel,
  type ScanRow,
} from "./horizon.shared";

const KINDS: readonly HorizonKind[] = [
  "legislation", "regulation", "guidance", "consultation", "enforcement", "case", "other",
];
const RELEVANCE: readonly HorizonRelevance[] = ["high", "medium", "low"];
const MAX_PAGE_CHARS = 16_000;

export type Assessment = {
  title: string;
  summary: string;
  kind: HorizonKind;
  jurisdiction: string | null;
  topic: string | null;
  relevance: HorizonRelevance;
  relevance_reason: string;
  impact: string;
  quote: string | null;
  published_on: string | null;
  key_date: string | null;
  key_date_label: string | null;
};

function scanBrief(scan: ScanRow): string {
  return [
    `Watching for: ${scan.intent}`,
    `Jurisdictions: ${scan.jurisdictions.join(", ") || "any"}`,
    `Topics: ${scan.topics.join(", ") || "any"}`,
    `Industries: ${scan.industries.join(", ") || "any"}`,
  ].join("\n");
}

function ask(
  scan: ScanRow,
  model: HorizonModel,
  args: { systemPrompt: string; user: string; maxTokens: number; signal: AbortSignal },
) {
  return completeText({
    model: model.model,
    systemPrompt: args.systemPrompt,
    user: args.user,
    maxTokens: args.maxTokens,
    abortSignal: args.signal,
    apiKeys: model.apiKeys,
    usage: { userId: scan.user_id, orgId: scan.org_id, surface: "horizon_scan" },
  });
}

const isPageNumber = (value: unknown, count: number) =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= count;

/** The candidates worth reading, best first. */
export async function chooseCandidates(
  scan: ScanRow,
  model: HorizonModel,
  args: { candidates: Candidate[]; reported: string[]; signal: AbortSignal },
): Promise<Candidate[]> {
  const raw = await ask(scan, model, {
    signal: args.signal,
    maxTokens: 2_000,
    systemPrompt: `You triage pages for a lawyer's legal and regulatory monitoring scan. ${DATA_RULE}
Pick the pages that may report a specific new development the scan is watching for: a law, rule, guidance, consultation, decision or enforcement action, or an official step towards one.
Skip general explainers, navigation and marketing pages, events, job posts, and anything reporting the same development as an ALREADY REPORTED item. When several pages cover one development, pick only the most official.
Answer with one JSON object and nothing else: {"keep": [page numbers, most important first]}. Use [] if none fit.`,
    user: [
      "SCAN:",
      scanBrief(scan),
      "",
      "ALREADY REPORTED:",
      fenced(args.reported.map((title) => `- ${title}`)),
      "",
      "PAGES:",
      fenced(
        args.candidates.map((page, index) =>
          [
            `${index + 1}. ${page.title}`,
            `[${page.sourceName}${page.publishedOn ? `, ${page.publishedOn}` : ""}]`,
            clip(page.excerpt, 240),
          ].join(" "),
        ),
      ),
    ].join("\n"),
  });
  const keep = parseModelJson(raw)?.keep;
  // Every page left out is never looked at again, so an answer that names one
  // that isn't there is not taken for a judgment of the rest.
  if (!Array.isArray(keep) || !keep.every((number) => isPageNumber(number, args.candidates.length)))
    throw new AppError("horizon.triage_unreadable", "The model's triage could not be read");
  return [...new Set(keep.map((number: number) => args.candidates[number - 1]))];
}

/** Letters and digits only, so typography and markup don't decide a match. */
const comparable = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const saysSo = (text: string, passage: string) =>
  passage.length > 0 && comparable(passage).length > 0 && comparable(text).includes(comparable(passage));

function isoDay(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  // Rejects days that don't exist, which Date would roll over.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? value : null;
}

/** The scan's own spelling of a value, so that filters don't split. */
const matching = (value: string, own: string[]) =>
  own.find((item) => item.toLowerCase() === value.toLowerCase());

export function readAssessment(
  raw: string,
  scan: Pick<ScanRow, "jurisdictions" | "topics">,
  page: { title: string; publishedOn: string | null; text: string; basis: "page" | "excerpt" },
): Assessment | "irrelevant" | null {
  const output = parseModelJson(raw);
  if (!output) return null;
  if (output.relevant === false) return "irrelevant";
  const summary = clip(output.summary, 1_500);
  const relevance = RELEVANCE.find((level) => level === output.relevance);
  if (!summary || !relevance) return null;
  const jurisdiction = clip(output.jurisdiction, 120);
  const quote = clip(output.quote, 600);
  // A deadline is acted on, so it needs the page's own words behind it.
  const words = clip(output.key_date_quote, 300);
  const day = isoDay(output.key_date);
  const keyDate = day && saysSo(page.text, words) && namesDay(words, day) ? day : null;
  return {
    title: clip(output.title, 300) || page.title,
    summary,
    kind: KINDS.find((kind) => kind === output.kind) ?? "other",
    jurisdiction: matching(jurisdiction, scan.jurisdictions) ?? (jurisdiction || null),
    topic: matching(clip(output.topic, 120), scan.topics) ?? null,
    relevance,
    relevance_reason: clip(output.relevance_reason, 600),
    impact: clip(output.impact, 1_500),
    quote: page.basis === "page" && saysSo(page.text, quote) ? quote : null,
    published_on: page.publishedOn ?? isoDay(output.published_on),
    key_date: keyDate,
    key_date_label: keyDate ? clip(output.key_date_label, 160) || null : null,
  };
}

/** What one page says, or "irrelevant"; null when the answer can't be read. */
export async function assessPage(
  scan: ScanRow,
  model: HorizonModel,
  args: {
    candidate: Candidate;
    text: string;
    basis: "page" | "excerpt";
    signal: AbortSignal;
  },
): Promise<Assessment | "irrelevant" | null> {
  const { candidate, basis } = args;
  const text = args.text.slice(0, MAX_PAGE_CHARS);
  const raw = await ask(scan, model, {
    signal: args.signal,
    maxTokens: 2_000,
    systemPrompt: `You assess one page for a lawyer's legal and regulatory monitoring scan. ${DATA_RULE}
State only what the page says; never fill a gap from your own knowledge. Today is ${new Date().toISOString().slice(0, 10)}.
${basis === "excerpt" ? "The page itself could not be read. You have only its headline or listing: say no more than that supports.\n" : ""}Answer with one JSON object and nothing else.
If the page is not about a specific, recent development the scan is watching for: {"relevant": false}
Otherwise:
{"relevant": true,
 "title": what happened, as a neutral headline,
 "summary": 2-4 sentences on what changed and who did it,
 "kind": ${KINDS.map((kind) => `"${kind}"`).join(" | ")},
 "jurisdiction": where it applies, using the scan's wording if it matches,
 "topic": the closest of the scan's topics, copied exactly,
 "relevance": "high" (directly what the scan watches for, and likely to need action) | "medium" (relevant, no clear action) | "low" (background),
 "relevance_reason": one sentence tying it to what the scan is watching for,
 "impact": 1-3 sentences on who is affected, what they may need to do and by when; "" if the page does not say,
 "published_on": "YYYY-MM-DD" or null,
 "key_date": the next date that matters (in force, comment or compliance deadline) as "YYYY-MM-DD", or null,
 "key_date_label": what happens on that date, or null,
 "key_date_quote": the page's exact words giving that date, with its day, month and year, or null,
 "quote": one sentence copied exactly from the page that best supports the summary}`,
    user: [
      "SCAN:",
      scanBrief(scan),
      "",
      "PAGE:",
      fenced([`Title: ${candidate.title}`, `Source: ${candidate.sourceName}`, "", text]),
    ].join("\n"),
  });
  return readAssessment(raw, scan, { ...candidate, text, basis });
}
