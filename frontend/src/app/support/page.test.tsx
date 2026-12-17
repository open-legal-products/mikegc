import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SupportPage from "./page";

const { authenticatedFetch, router, auth } = vi.hoisted(() => ({
    authenticatedFetch: vi.fn(),
    router: { push: vi.fn() },
    auth: {
        user: { id: "user-1", email: "alex@example.com" },
        isAuthenticated: true,
        authLoading: false,
    },
}));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

vi.mock("@/app/contexts/AuthContext", () => ({ useAuth: () => auth }));

// The backend has no support route; the page must not call one.
vi.mock("@/app/lib/authEvents", () => ({ authenticatedFetch }));

function decoded(href: string | null | undefined) {
    return decodeURIComponent(href ?? "");
}

async function fillAndSubmit() {
    const user = userEvent.setup();
    const { container } = render(<SupportPage />);
    await user.click(screen.getByRole("button", { name: /Bug Report/ }));
    await user.type(screen.getByLabelText(/Link to issue/), "https://app.test/chat/1");
    await user.type(screen.getByLabelText(/Subject/), "Cannot upload");
    await user.type(screen.getByLabelText(/Message/), "It fails every time.");
    // Found by type, not name, so the old form's "Submit" is exercised too.
    const submit = container.querySelector<HTMLButtonElement>(
        'button[type="submit"]',
    );
    await user.click(submit!);
    return user;
}

describe("SupportPage", () => {
    let open: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        authenticatedFetch.mockReset();
        router.push.mockReset();
        open = vi.spyOn(window, "open").mockImplementation(() => null);
    });

    afterEach(() => {
        open.mockRestore();
    });

    it("says up front that the message goes out as an email to the support address", () => {
        render(<SupportPage />);
        expect(screen.getByText(/support@mikeoss\.com/)).toBeInTheDocument();
        expect(
            screen.getByText(/opens a draft .* in your email app/i),
        ).toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: "Open email draft" }),
        ).toHaveAttribute("type", "submit");
    });

    it("opens a draft to support@mikeoss.com instead of posting to a route that does not exist", async () => {
        await fillAndSubmit();

        expect(authenticatedFetch).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(1);
        const [href, target] = open.mock.calls[0] as [string, string];
        expect(target).toBe("_self");
        expect(href.startsWith("mailto:support@mikeoss.com?")).toBe(true);
        expect(decoded(href)).toContain("Mike support (Bug report): Cannot upload");
        expect(decoded(href)).toContain("Mike account: alex@example.com");
        expect(decoded(href)).toContain("Link: https://app.test/chat/1");
        expect(decoded(href)).toContain("It fails every time.");
    });

    it("never claims the message was sent, and keeps a way to reopen or copy it", async () => {
        const user = await fillAndSubmit();
        // After userEvent.setup(), which installs its own clipboard.
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText },
        });

        const notice = await screen.findByRole("status");
        expect(notice).toHaveTextContent("Finish in your email app");
        expect(notice).toHaveTextContent(/Nothing has been sent/);
        expect(screen.queryByText(/Thank you/)).toBeNull();
        expect(screen.queryByRole("alert")).toBeNull();

        expect(
            screen.getByRole("link", { name: "Open the draft again" }),
        ).toHaveAttribute("href", expect.stringMatching(/^mailto:support@mikeoss\.com\?/));

        await user.click(screen.getByRole("button", { name: "Copy message" }));
        expect(writeText).toHaveBeenCalledWith(
            expect.stringContaining("It fails every time."),
        );

        // What was typed stays, so the user can change it and open a new draft.
        expect(screen.getByLabelText(/Subject/)).toHaveValue("Cannot upload");
    });
});
