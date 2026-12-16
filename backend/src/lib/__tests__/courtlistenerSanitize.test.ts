// Opinion markup is whatever the API returned, and it is cleaned on the
// event loop. The cleaning must not take a pass over the text per level of
// nesting.
import { describe, expect, it } from "vitest";
import { sanitizeOpinionHtml } from "../courtlistener";

describe("opinion HTML", () => {
  it("cleans comment markers nested thousands deep in bounded time", () => {
    // Removing the innermost "<!--" joins the "<!" and "--" around it into
    // the next one. This took four seconds before the passes were capped.
    const levels = 40 * 1024;
    const nested = `${"<!".repeat(levels)}${"--".repeat(levels + 1)}`;
    const started = performance.now();
    const cleaned = sanitizeOpinionHtml(`<p>Held.</p>${nested}<p>Affirmed.</p>`);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(cleaned).not.toMatch(/[<>]/);
    expect(cleaned).toContain("Held.");
  });

  it("still rebuilds nothing from markup split around what it removes", () => {
    expect(sanitizeOpinionHtml("<p>a</p><scr<script></script>ipt>alert(1)</script>")).toBe(
      "<p>a</p>",
    );
    expect(sanitizeOpinionHtml("a<!<!----b")).toBe("ab");
  });

  it("keeps ordinary opinion markup", () => {
    expect(
      sanitizeOpinionHtml('<p id="p1">The <em>court</em> held.</p><!-- note --><script>x()</script>'),
    ).toBe('<p id="p1">The <em>court</em> held.</p>');
  });
});
