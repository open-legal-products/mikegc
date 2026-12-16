// Mail headers, Slack text and model output are whatever their author sent,
// and the intake jobs read them on the worker every organization shares.
// Reading that text must stay linear in its size.
import { describe, expect, it } from "vitest";
import { addressList, parseMailbox } from "../intake.mail";
import { parseModelJson } from "../intake.shared";
import { mentionedUsers, slackTextToPlain } from "../intake.slack";

function elapsed(run: () => unknown): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

// Each shape took two seconds or more at this size before the fix, and takes
// a few milliseconds now.
const LARGE = 64 * 1024;
const BUDGET_MS = 1_000;

describe("the From header", () => {
  it.each([
    ["quotes", '"'],
    ["apostrophes", "'"],
    ["spaces", " "],
  ])("reads a display name with a long inner run of %s in linear time", (_name, c) => {
    const header = `x${c.repeat(LARGE)}x <jane@acme.test>`;
    let parsed: ReturnType<typeof parseMailbox> | undefined;
    expect(elapsed(() => (parsed = parseMailbox(header)))).toBeLessThan(BUDGET_MS);
    expect(parsed?.name).toHaveLength(200);
  });

  it("still trims quotes, apostrophes and spaces from both ends of the name", () => {
    expect(parseMailbox('"Jane Business" <jane@acme.test>')).toEqual({
      name: "Jane Business",
      email: "jane@acme.test",
    });
    expect(parseMailbox(` '" Jane "O'Neil" Business "' <Jane@Acme.test>`)).toEqual({
      name: `Jane "O'Neil" Business`,
      email: "jane@acme.test",
    });
    expect(parseMailbox("\t Jane  <jane@acme.test>").name).toBe("Jane");
    expect(parseMailbox(`"'" <jane@acme.test>`).name).toBeNull();
    expect(parseMailbox("jane@acme.test")).toEqual({ name: null, email: "jane@acme.test" });
  });
});

describe("the To and Cc headers", () => {
  it("reads an address that ends in a long run of dots in linear time", () => {
    const header = `a@${".".repeat(LARGE)}x`;
    expect(elapsed(() => addressList(header))).toBeLessThan(BUDGET_MS);
  });

  it("still drops the dots and brackets after an address", () => {
    expect(addressList("Legal <legal@acme.test>, Jane <JANE@acme.test>; bob@acme.test.")).toEqual([
      "legal@acme.test",
      "jane@acme.test",
      "bob@acme.test",
    ]);
    expect(addressList("see legal@acme.test.).")).toEqual(["legal@acme.test"]);
    expect(addressList("a.b@acme.test)x")).toEqual(["a.b@acme.test)x"]);
  });
});

describe("the model's JSON", () => {
  it("reads output with a long inner run of spaces in linear time", () => {
    const raw = `{"a":1}${" ".repeat(LARGE)}x`;
    expect(elapsed(() => expect(parseModelJson(raw)).toEqual({ a: 1 }))).toBeLessThan(BUDGET_MS);
  });

  it("still strips a code fence", () => {
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('```\n{"a":1}   \n\n```  ')).toEqual({ a: 1 });
    expect(parseModelJson('{"a":"```"}')).toEqual({ a: "```" });
    expect(parseModelJson("```json\n```")).toBeNull();
  });
});

describe("Slack mentions", () => {
  // A thread is up to 1,000 messages, each read for the people it mentions.
  const unclosed = "<@U1|".repeat(30_000);

  it("reads mentions that are never closed in linear time", () => {
    expect(elapsed(() => expect(mentionedUsers(unclosed)).toEqual([]))).toBeLessThan(BUDGET_MS);
  });

  it("turns the same text into plain text in linear time", () => {
    expect(elapsed(() => slackTextToPlain(unclosed, new Map(), null))).toBeLessThan(BUDGET_MS);
  });

  it("still finds people, with or without a label", () => {
    expect(mentionedUsers("<@U012AB3CD> and <@W9|jane> but not <#C1|general> or <@u1>")).toEqual([
      "U012AB3CD",
      "W9",
    ]);
  });

  it("reads an unclosed mention the way the plain text does", () => {
    // Slack escapes "<" in what people type, so a label never holds one.
    expect(mentionedUsers("<@U1|<@U2>")).toEqual(["U2"]);
    expect(slackTextToPlain("<@U1|<@U2>", new Map([["U2", "Jane"]]), null)).toBe("<@U1|@Jane");
  });
});
