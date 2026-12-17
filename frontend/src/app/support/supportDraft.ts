/**
 * The support form's hand-off: an email draft to the support mailbox.
 *
 * Mike has no general outgoing mail transport (intake reads mailboxes
 * through each organisation's own connection, and Supabase Auth sends only
 * its own emails), so the form cannot send a message itself. It composes the
 * message and opens it in the user's email app instead; nothing is sent until
 * the user sends that draft.
 */
import { SUPPORT_EMAIL } from "@mike/client";

export { SUPPORT_EMAIL };

export type SupportRequestType = "bug" | "feature" | "question" | "other";

export const SUPPORT_REQUEST_LABELS: Record<SupportRequestType, string> = {
    bug: "Bug report",
    feature: "Feature request",
    question: "Question",
    other: "Other",
};

export interface SupportDraftInput {
    type: SupportRequestType;
    subject: string;
    message: string;
    /** Optional link to where the problem is. */
    link?: string;
    /** The signed-in account, so support can find it. */
    accountEmail?: string | null;
}

export interface SupportDraft {
    /** `mailto:` link that opens the draft. */
    href: string;
    /** The whole message as plain text, for the user to copy. */
    text: string;
    /** The link carries only the start of the message. */
    shortened: boolean;
}

/**
 * The longest `mailto:` link handed to the browser. Mail apps and operating
 * systems cut off or refuse longer links (Outlook on Windows stops near
 * 2,000 characters), so a long message is shortened rather than lost.
 */
export const MAX_MAILTO_LENGTH = 1900;

export const SHORTENED_NOTE =
    "[Message shortened to fit in an email link. Paste the full text with Copy message.]";

/** Subject, type and link are single header-like lines. */
function oneLine(value: string): string {
    return value.replace(/\s+/g, " ").trim();
}

function subjectFor(input: SupportDraftInput): string {
    return `Mike support (${SUPPORT_REQUEST_LABELS[input.type]}): ${oneLine(input.subject)}`;
}

function bodyFor(input: SupportDraftInput, message: string): string {
    const lines = [`Type: ${SUPPORT_REQUEST_LABELS[input.type]}`];
    if (input.accountEmail) lines.push(`Mike account: ${oneLine(input.accountEmail)}`);
    const link = oneLine(input.link ?? "");
    if (link) lines.push(`Link: ${link}`);
    lines.push("", message);
    return lines.join("\n");
}

function mailto(subject: string, body: string): string {
    return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function buildSupportDraft(input: SupportDraftInput): SupportDraft {
    const subject = subjectFor(input);
    const message = input.message.trim();
    const body = bodyFor(input, message);
    const text = `Subject: ${subject}\n\n${body}`;

    const full = mailto(subject, body);
    if (full.length <= MAX_MAILTO_LENGTH) {
        return { href: full, text, shortened: false };
    }

    // Keep as much of the message as fits, cut on a whole character.
    const chars = Array.from(message);
    const withPrefix = (count: number) =>
        mailto(
            subject,
            bodyFor(input, `${chars.slice(0, count).join("")}\n\n${SHORTENED_NOTE}`),
        );
    let low = 0;
    let high = chars.length;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (withPrefix(mid).length <= MAX_MAILTO_LENGTH) low = mid;
        else high = mid - 1;
    }
    const href = withPrefix(low);
    if (href.length <= MAX_MAILTO_LENGTH) {
        return { href, text, shortened: true };
    }
    // The subject or link alone is too long: the draft carries a short
    // subject and points to the copied text.
    return {
        href: mailto(Array.from(subject).slice(0, 150).join(""), SHORTENED_NOTE),
        text,
        shortened: true,
    };
}

/** Hands the draft to the user's email app without leaving the page. */
export function openSupportDraft(href: string): void {
    window.open(href, "_self");
}
