import { describe, expect, it } from "vitest";
import { assistantPathWithHorizon, horizonDraftPrompt } from "./assistantHorizonLink";

describe("assistantHorizonLink", () => {
  it("names the update, its workspace and the draft", () => {
    expect(assistantPathWithHorizon({ id: "u 1", org_id: "org-1" }, "internal_update")).toBe(
      "/assistant?horizon=u+1&horizon_org=org-1&draft=internal_update",
    );
    expect(assistantPathWithHorizon({ id: "u1", org_id: null }, "client_alert")).toContain(
      "horizon_org=personal",
    );
  });

  it("asks for the chosen draft", () => {
    expect(horizonDraftPrompt("internal_update")).toMatch(/legal team/);
    expect(horizonDraftPrompt("client_alert")).toMatch(/client alert/);
    expect(horizonDraftPrompt("anything else")).toBe(horizonDraftPrompt("client_alert"));
  });
});
