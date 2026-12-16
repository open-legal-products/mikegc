import { describe, expect, it } from "vitest";
import { SUPPORT_EMAIL } from "@mike/client";
import {
    MAX_MAILTO_LENGTH,
    SHORTENED_NOTE,
    buildSupportDraft,
} from "./supportDraft";

function parse(href: string) {
    const [address, query] = href.replace(/^mailto:/, "").split("?");
    const params: Record<string, string> = {};
    for (const pair of query.split("&")) {
        const [key, value] = pair.split("=");
        params[key] = decodeURIComponent(value);
    }
    return { address, ...params } as {
        address: string;
        subject: string;
        body: string;
    };
}

describe("buildSupportDraft", () => {
    it("addresses the shared support mailbox and carries the whole request", () => {
        const draft = buildSupportDraft({
            type: "bug",
            subject: "Cannot upload",
            message: "It fails every time.\nEven small files & PDFs.",
            link: "https://app.test/chat/1",
            accountEmail: "alex@example.com",
        });
        const { address, subject, body } = parse(draft.href);
        expect(address).toBe(SUPPORT_EMAIL);
        expect(address).toBe("support@mikeoss.com");
        expect(subject).toBe("Mike support (Bug report): Cannot upload");
        expect(body).toBe(
            [
                "Type: Bug report",
                "Mike account: alex@example.com",
                "Link: https://app.test/chat/1",
                "",
                "It fails every time.\nEven small files & PDFs.",
            ].join("\n"),
        );
        expect(draft.shortened).toBe(false);
        // Spaces and "&" are percent-encoded, never "+" or a raw separator.
        expect(draft.href).not.toContain("+");
        expect(draft.href.split("&")).toHaveLength(2);
    });

    it("keeps the subject on one line", () => {
        const draft = buildSupportDraft({
            type: "question",
            subject: "Hello\r\nBcc: someone@example.com",
            message: "Hi",
        });
        expect(parse(draft.href).subject).toBe(
            "Mike support (Question): Hello Bcc: someone@example.com",
        );
        expect(draft.href).not.toMatch(/subject=[^&]*%0[AD]/i);
    });

    it("shortens a long message to fit the link and keeps the full text to copy", () => {
        const message = "é".repeat(3000);
        const draft = buildSupportDraft({
            type: "other",
            subject: "Long",
            message,
        });
        expect(draft.href.length).toBeLessThanOrEqual(MAX_MAILTO_LENGTH);
        expect(draft.shortened).toBe(true);
        const { body } = parse(draft.href);
        expect(body.endsWith(SHORTENED_NOTE)).toBe(true);
        expect(body).toContain("éééé");
        expect(draft.text).toContain(message);
    });

    it("still fits when the link alone is too long", () => {
        const draft = buildSupportDraft({
            type: "bug",
            subject: "Huge link",
            message: "See link",
            link: `https://app.test/${"x".repeat(4000)}`,
        });
        expect(draft.href.length).toBeLessThanOrEqual(MAX_MAILTO_LENGTH);
        expect(draft.shortened).toBe(true);
        expect(draft.text).toContain("x".repeat(4000));
    });
});
