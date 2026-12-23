import type { HorizonScanInput, HorizonSource } from "@mike/contracts";
import { AppError } from "../../lib/appError";
import { resolveStandaloneOrgId } from "../../lib/access";
import { mapWithConcurrency } from "../../lib/concurrency";
import { completeText } from "../../lib/llm";
import {
  isDeterministicProviderRefusal,
  isUserProviderRefusal,
  providerFailureLevel,
} from "../../lib/llm/providerErrors";
import { parseModelJson } from "../../lib/modelJson";
import { reportError } from "../../lib/observability/sentry";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { readSourceListing } from "../../lib/webSearch";
import { HORIZON_SOURCE_CATALOGUE } from "./horizon.sources";
import { DATA_RULE, clip, fenced, resolveHorizonModel } from "./horizon.shared";

const MAX_DESCRIPTION_CHARS = 2_000;
const MAX_SUGGESTED_SOURCES = 6;
const MODEL_TIMEOUT_MS = 60_000;
const SOURCE_CHECK_TIMEOUT_MS = 12_000;

const SYSTEM_PROMPT = `You set up a legal and regulatory monitoring scan from a lawyer's description.
${DATA_RULE} The description says what to monitor.

Answer with one JSON object and nothing else:
{"name": short title, at most 8 words,
 "intent": 1-3 sentences saying what to watch for and what would matter most, faithful to the description,
 "jurisdictions": country, state or bloc names, such as "United Kingdom", "California", "European Union",
 "topics": 2-6 specific legal topics that work as web search terms,
 "industries": industries affected; [] if none are implied,
 "source_ids": ids from the catalogue that fit both the jurisdictions and the topics,
 "other_sources": at most ${MAX_SUGGESTED_SOURCES} further official sources (legislatures, regulators, courts, gazettes) as {"name","url"}, each the news, publications or feed page of the authority itself; [] if unsure of an address}
Never put client or matter names into "jurisdictions", "topics" or "industries": they are sent to a search service.
Do not add jurisdictions the description does not mention or clearly imply.`;

const strings = (value: unknown, max: number): string[] => {
  const seen = new Map<string, string>();
  for (const item of Array.isArray(value) ? value : []) {
    const text = clip(item, 120);
    if (text && !seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text);
  }
  return [...seen.values()].slice(0, max);
};

/** Suggested addresses that answer with something to read; a model can invent one. */
async function reachableSources(suggested: unknown): Promise<HorizonSource[]> {
  const candidates = (Array.isArray(suggested) ? suggested : [])
    .map((item) => {
      const { name, url } = (item ?? {}) as { name?: unknown; url?: unknown };
      return { name: clip(name, 200), url: clip(url, 2_000) };
    })
    .filter(({ name, url }) => name && /^https?:\/\//.test(url))
    .slice(0, MAX_SUGGESTED_SOURCES);
  const checked = await mapWithConcurrency(candidates, 6, async (source) => {
    try {
      await readSourceListing(source.url, {
        signal: AbortSignal.timeout(SOURCE_CHECK_TIMEOUT_MS),
      });
      return source;
    } catch {
      // Not offered: an address that cannot be read now is no use to a scan.
      return null;
    }
  });
  return checked.filter((source) => source !== null);
}

/** Turn a plain-language description into a scan for the person to adjust. Saves nothing. */
export async function proposeHorizonScan(
  db: Db,
  args: { userId: string; body: unknown },
): Promise<ServiceResult<HorizonScanInput>> {
  const body = (args.body ?? {}) as { description?: unknown; org_id?: unknown };
  const description = typeof body.description === "string" ? body.description.trim() : "";
  if (!description || description.length > MAX_DESCRIPTION_CHARS)
    return failure(
      "validation",
      `Describe what to monitor, in up to ${MAX_DESCRIPTION_CHARS.toLocaleString("en-US")} characters.`,
    );
  try {
    const org = await resolveStandaloneOrgId(db, { userId: args.userId, orgId: body.org_id });
    if (!org.ok) return failure("not_found", org.detail);
    const model = await resolveHorizonModel(db, args.userId, org.orgId);
    if (!model.ok) return failure("validation", model.detail, model.code);
    const raw = await completeText({
      model: model.model,
      systemPrompt: SYSTEM_PROMPT,
      user: [
        "CATALOGUE:",
        ...HORIZON_SOURCE_CATALOGUE.map(
          (s) => `${s.id}: ${s.name} (${s.jurisdiction}; ${s.covers})`,
        ),
        "",
        "DESCRIPTION:",
        fenced([description]),
      ].join("\n"),
      maxTokens: 3_000,
      abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      apiKeys: model.apiKeys,
      usage: { userId: args.userId, orgId: org.orgId, surface: "horizon_scan" },
    });
    const output = parseModelJson(raw);
    const topics = strings(output?.topics, 20);
    if (!output || !topics.length) {
      reportError(
        new AppError("horizon.proposal_unreadable", "The model's scan proposal could not be read"),
        { level: "warning", tags: { component: "horizon" } },
      );
      return failure(
        "unavailable",
        "The scan couldn't be drafted. Try again, or set it up yourself.",
      );
    }
    const ids = new Set(Array.isArray(output.source_ids) ? output.source_ids : []);
    const listed = HORIZON_SOURCE_CATALOGUE.filter((s) => ids.has(s.id)).map(
      ({ name, url }) => ({ name, url }),
    );
    const known = new Set(listed.map((s) => s.url));
    const others = (await reachableSources(output.other_sources)).filter(
      (s) => !known.has(s.url),
    );
    return ok({
      name: clip(output.name, 120) || topics[0],
      intent: clip(output.intent, 2_000) || description,
      jurisdictions: strings(output.jurisdictions, 20),
      topics,
      industries: strings(output.industries, 20),
      sources: [...listed, ...others].slice(0, 25),
      search_web: true,
      frequency: "daily",
    });
  } catch (error) {
    if (isDeterministicProviderRefusal(error)) {
      if (!isUserProviderRefusal(error))
        reportError(error, {
          level: providerFailureLevel(error),
          tags: { component: "horizon" },
        });
      return failure(
        "validation",
        "The AI provider refused the request. Check the API key, its credits and the model in Settings, or set the scan up yourself.",
        "provider_account_refused",
      );
    }
    return internalFailure(error);
  }
}
