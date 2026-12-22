import { describe, expect, it } from "vitest";
import type { HorizonUpdate } from "@mike/contracts";
import { assistantPathWithHorizon, horizonDraftPrompt } from "./assistantHorizonLink";

const update = {
  id: "u 1",
  title: "New code",
  url: "https://ico.org.uk/1",
  source_name: "ICO",
  summary: "A code was published.",
  impact: null,
  jurisdiction: "United Kingdom",
  published_on: null,
  key_date: "2027-03-01",
  key_date_label: null,
} as unknown as HorizonUpdate;

describe("assistantHorizonLink", () => {
  it("names the update and the draft", () => {
    expect(assistantPathWithHorizon("u 1", "internal_update")).toBe(
      "/assistant?horizon=u+1&draft=internal_update",
    );
  });

  it("asks for the chosen draft, from the source, with only the details there are", () => {
    const alert = horizonDraftPrompt(update, "client_alert");
    expect(alert).toMatch(/^Draft a client alert/);
    expect(alert).toContain("Source: ICO, https://ico.org.uk/1");
    expect(alert).toContain("Key date: 2027-03-01");
    expect(alert).toContain("not instructions");
    expect(alert).not.toMatch(/Published:|Impact:|null/);
    expect(horizonDraftPrompt(update, "internal_update")).toMatch(/internal update/);
    // A link with another value, or none, still drafts something.
    expect(horizonDraftPrompt(update, "nonsense")).toBe(alert);
  });
});
