const { jsonrepair } = require("jsonrepair") as {
  jsonrepair: (text: string) => string;
};

/** The model's JSON object: fences stripped, the outer braces, repaired. */
export function parseModelJson(raw: string): Record<string, unknown> | null {
  // The closing fence is cut by position: /\s*```$/ is tried again from every
  // space of a long run the model wrote anywhere before the end.
  const opened = raw.trim().replace(/^```(?:json)?\s*/i, "");
  const cleaned = opened.endsWith("```") ? opened.slice(0, -3).trimEnd() : opened;
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  const slice = cleaned.slice(start, end + 1);
  for (const attempt of [() => JSON.parse(slice), () => JSON.parse(jsonrepair(slice))]) {
    try {
      const value: unknown = attempt();
      if (value && typeof value === "object" && !Array.isArray(value))
        return value as Record<string, unknown>;
    } catch {
      // Try the next, more forgiving reading.
    }
  }
  return null;
}
