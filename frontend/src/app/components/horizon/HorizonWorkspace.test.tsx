import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HorizonScan, HorizonUpdate } from "@mike/contracts";
import { MikeApiError } from "@/app/lib/mikeApi";
import { HorizonScanPage } from "./HorizonScanPage";
import { HorizonUpdatePage } from "./HorizonUpdatePage";
import { HorizonWorkspace } from "./HorizonWorkspace";
import { HorizonSourcePill, siteIcon } from "./HorizonSourcePill";
import { sourceAddress } from "./HorizonSourcesField";
import { RUNNING_POLL_MS, runProblem } from "./horizonLabels";

const api = vi.hoisted(() => ({
  listHorizonScans: vi.fn(),
  getHorizonScan: vi.fn(),
  getHorizonUpdate: vi.fn(),
  listHorizonUpdates: vi.fn(),
  listHorizonSources: vi.fn(),
  proposeHorizonScan: vi.fn(),
  createHorizonScan: vi.fn(),
  updateHorizonScan: vi.fn(),
  deleteHorizonScan: vi.fn(),
  runHorizonScan: vi.fn(),
  markHorizonUpdate: vi.fn(),
  markHorizonUpdates: vi.fn(),
  getHorizonUpdatePeople: vi.fn(),
  shareHorizonUpdate: vi.fn(),
  unshareHorizonUpdate: vi.fn(),
  getOrg: vi.fn(),
  listOrgMembers: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());
const notifyError = vi.hoisted(() => vi.fn());
const notifyInfo = vi.hoisted(() => vi.fn());
const notifyPartialFailure = vi.hoisted(() => vi.fn());
const useItemWorkspace = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/mikeApi", async (original) => ({
  ...(await original<typeof import("@/app/lib/mikeApi")>()),
  ...api,
}));
vi.mock("@/app/lib/userFacingError", async (original) => ({
  ...(await original<typeof import("@/app/lib/userFacingError")>()),
  notifyError,
  notifyInfo,
  notifyPartialFailure,
}));
// The address is the window's own: a push or replace moves it, and what reads
// it follows.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  const replaceState = window.history.replaceState.bind(window.history);
  // As Next does, so a page that replaces its own address re-reads it.
  window.history.replaceState = (...args) => {
    replaceState(...args);
    listeners.forEach((listener) => listener());
  };
  const go = (href: string) => window.history.replaceState(null, "", href);
  const router = {
    push: (href: string) => {
      push(href);
      go(href);
    },
    replace: go,
  };
  const useAddress = (part: "search" | "pathname") =>
    useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => window.location[part],
    );
  return {
    useRouter: () => router,
    usePathname: () => useAddress("pathname"),
    useSearchParams: () => new URLSearchParams(useAddress("search")),
  };
});
vi.mock("@/app/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1", email: "me@acme.example" } }),
}));
vi.mock("@/app/hooks/useItemWorkspace", () => ({ useItemWorkspace }));
vi.mock("@/app/contexts/WorkspaceContext", async (original) => ({
  ...(await original<typeof import("@/app/contexts/WorkspaceContext")>()),
  useWorkspace: () => ({
    accountId: "user-1",
    workspaceId: "org-1",
    activeOrganization: { id: "org-1", name: "Acme Legal" },
  }),
}));

const scan: HorizonScan = {
  id: "scan-1",
  org_id: "org-1",
  name: "Children's data",
  intent: "Rules on children's data",
  jurisdictions: ["United Kingdom"],
  topics: ["Children's data"],
  industries: [],
  sources: [{ name: "ICO", url: "https://ico.org.uk/news" }],
  search_web: true,
  frequency: "daily",
  visibility: "private",
  status: "active",
  run_state: "idle",
  next_run_at: "2026-12-23T09:00:00Z",
  last_run_at: "2026-12-22T09:00:00Z",
  last_error: null,
  last_run: { checked: 4, added: 1, failed_sources: [], web_search: "completed" },
  created_at: "2026-12-20T09:00:00Z",
  updated_at: "2026-12-20T09:00:00Z",
  is_creator: true,
  can_manage: true,
};
const update: HorizonUpdate = {
  id: "update-1",
  scan_id: "scan-1",
  org_id: "org-1",
  shared_by: null,
  url: "https://ico.org.uk/news/1",
  source_name: "ICO",
  title: "New children's code",
  summary: "The ICO published a code.",
  kind: "guidance",
  jurisdiction: "United Kingdom",
  topic: "Children's data",
  relevance: "high",
  relevance_reason: "It covers teenage users.",
  impact: "App operators must assess.",
  quote: "Apps must assess risk.",
  published_on: "2026-12-21",
  key_date: "2027-03-01",
  key_date_label: "Code takes effect",
  basis: "page",
  created_at: "2026-12-22T09:00:00Z",
  read_at: null,
  saved_at: null,
  dismissed_at: null,
};

/** As someone sees it who has it only because it was shared with them. */
const received: HorizonUpdate = {
  ...update,
  id: "update-9",
  title: "Sent to me",
  scan_id: null,
  shared_by: "Ann Lee",
};

const NOW = "2026-12-22T10:00:00Z";
const marks = (state: { read?: boolean; saved?: boolean; dismissed?: boolean }) =>
  Object.fromEntries(
    Object.entries(state).map(([name, on]) => [`${name}_at`, on ? NOW : null]),
  );
/** Serves these updates, by view, and remembers the marks made on them. */
function serve(updates: HorizonUpdate[]) {
  let rows = updates;
  api.listHorizonUpdates.mockImplementation(async (_workspace, { view }) => ({
    updates: rows.filter((row) =>
      view === "dismissed"
        ? row.dismissed_at
        : !row.dismissed_at && (view === "inbox" || row.saved_at),
    ),
    next_offset: null,
  }));
  api.markHorizonUpdates.mockImplementation(async (ids: string[], state) => {
    const reached = ids.filter((id) => rows.some((row) => row.id === id));
    rows = rows.map((row) => (ids.includes(row.id) ? { ...row, ...marks(state) } : row));
    return { ids: reached, state: marks(state) };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/horizon");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  api.listHorizonScans.mockResolvedValue([scan]);
  serve([update]);
  api.getHorizonScan.mockResolvedValue(scan);
  api.getHorizonUpdate.mockResolvedValue(update);
  api.listHorizonSources.mockResolvedValue([]);
  api.markHorizonUpdate.mockImplementation(async (_id, state) => ({ ...update, ...marks(state) }));
});

describe("Horizon feed", () => {
  it("lists updates with a link to each one's page", async () => {
    render(<HorizonWorkspace />);
    expect(await screen.findByRole("link", { name: /^Unread:\s*New children's code/ })).toHaveAttribute(
      "href",
      "/horizon/updates/update-1",
    );
    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.queryByText("Key date")).toBeNull();
    expect(screen.queryByText(/Mar 2027/)).toBeNull();
  });

  it("offers saved and dismissed updates as tabs", async () => {
    serve([update, { ...update, id: "update-2", title: "Old news", dismissed_at: NOW }]);
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await screen.findByText("New children's code");
    expect(screen.queryByText("Old news")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Saved" }));
    expect(await screen.findByText("Nothing saved")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismissed" }));
    expect(await screen.findByText("Old news")).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=dismissed");
  });

  it("shows unread updates in bold until they are read", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    const title = () => screen.findByRole("link", { name: /New children's code/ });
    expect(await title()).toHaveClass("font-medium");
    await user.click(screen.getByRole("button", { name: /^Actions for New/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark as read" }));
    await waitFor(async () => expect(await title()).not.toHaveClass("font-medium"));
  });

  it("acts on every selected update at once", async () => {
    serve(["One", "Two", "Three"].map((title, n) => ({ ...update, id: `u${n}`, title })));
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    expect(await screen.findByText("One")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: "Select all updates" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Three" }));
    expect(screen.getByRole("checkbox", { name: "Select all updates" })).toBePartiallyChecked();
    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(await screen.findByRole("menuitem", { name: "Save 2 updates" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Open" })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Dismiss 2 updates" }));
    await waitFor(() => expect(screen.queryByText("One")).toBeNull());
    expect(api.markHorizonUpdates).toHaveBeenCalledExactlyOnceWith(["u0", "u1"], { dismissed: true });
    expect(screen.getByText("Three")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  });

  it("keeps the updates that couldn't be changed selected", async () => {
    serve(["One", "Two"].map((title, n) => ({ ...update, id: `u${n}`, title })));
    api.markHorizonUpdates.mockResolvedValue({ ids: ["u0"], state: marks({ read: true }) });
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("checkbox", { name: "Select all updates" }));
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark 2 updates as read" }));
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Select One" })).not.toBeChecked(),
    );
    expect(screen.getByRole("checkbox", { name: "Select Two" })).toBeChecked();
    expect(notifyPartialFailure).toHaveBeenCalledWith(
      expect.stringContaining("1 of 2 updates"),
      expect.anything(),
    );
    // A retry that works leaves nothing selected.
    api.markHorizonUpdates.mockResolvedValue({ ids: ["u1"], state: marks({ read: true }) });
    act(() => notifyPartialFailure.mock.calls[0][1].onRetry());
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Select Two" })).not.toBeChecked(),
    );
    expect(api.markHorizonUpdates).toHaveBeenLastCalledWith(["u1"], { read: true });
  });

  it("reads on when every update loaded is dismissed and there are more", async () => {
    const user = userEvent.setup();
    api.listHorizonUpdates.mockImplementation(async () =>
      api.markHorizonUpdates.mock.calls.length === 0
        ? { updates: [update], next_offset: 50 }
        : { updates: [{ ...update, id: "u2", title: "Next one" }], next_offset: null },
    );
    render(<HorizonWorkspace />);
    await screen.findByText("New children's code");
    await user.click(await screen.findByRole("button", { name: /^Actions for/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Dismiss" }));
    expect(await screen.findByText("Next one")).toBeInTheDocument();
  });

  /** An answer to give later. */
  const later = <T,>() => {
    let give!: (value: T) => void;
    let refuse!: (cause: Error) => void;
    const answer = new Promise<T>((resolve, reject) => {
      give = resolve;
      refuse = reject;
    });
    return { answer, give, refuse };
  };
  const numbered = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, n) => ({
      ...update,
      id: `u${from + n}`,
      title: `Item ${from + n}.`,
    }));
  const dismiss = async (user: ReturnType<typeof userEvent.setup>, title: string) => {
    await user.click(screen.getByRole("button", { name: `Actions for ${title}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Dismiss" }));
  };

  it("skips no update when one is dismissed while more are loading", async () => {
    let all = numbered(1, 101);
    api.listHorizonUpdates.mockImplementation(async (_workspace, { offset = 0 }) => ({
      updates: all.slice(offset, offset + 50),
      next_offset: all.length > offset + 50 ? offset + 50 : null,
    }));
    const answered = later<void>();
    api.markHorizonUpdates.mockImplementation(async (ids: string[], state) => {
      // Dismissed on the server at once, though the answer is slow.
      all = all.filter((row) => !ids.includes(row.id));
      await answered.answer;
      return { ids, state: marks(state) };
    });
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await screen.findByText("Item 50.");
    await dismiss(user, "Item 1.");
    await user.click(screen.getByRole("button", { name: /load more/i }));
    answered.give();
    expect(await screen.findByText("Item 51.")).toBeInTheDocument();
    expect(screen.queryByText("Item 1.")).toBeNull();
    await user.click(screen.getByRole("button", { name: /load more/i }));
    expect(await screen.findByText("Item 101.")).toBeInTheDocument();
  }, 20_000);

  it("keeps a page loaded while the first was being refreshed", async () => {
    const all = numbered(1, 60);
    const page = (offset: number) => ({
      updates: all.slice(offset, offset + 50),
      next_offset: offset ? null : 50,
    });
    const refresh = later<ReturnType<typeof page>>();
    api.listHorizonScans.mockResolvedValue([scan]);
    let firstPages = 0;
    api.listHorizonUpdates.mockImplementation(async (_workspace, { offset = 0 }) =>
      // The scans arriving refreshes the first page.
      offset === 0 && ++firstPages > 1 ? refresh.answer : page(offset),
    );
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await screen.findByText("Item 50.");
    await waitFor(() => expect(firstPages).toBe(2));
    await user.click(screen.getByRole("button", { name: /load more/i }));
    await screen.findByText("Item 60.");
    refresh.give(page(0));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.getByText("Item 60.")).toBeInTheDocument();
  }, 20_000);

  it("doesn't blame one list for another's failure to load more", async () => {
    const more = later<never>();
    api.listHorizonUpdates.mockImplementation(async (_workspace, { offset }) =>
      offset ? more.answer : { updates: [update], next_offset: 50 },
    );
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await screen.findByText("New children's code");
    await user.click(await screen.findByRole("button", { name: /load more/i }));
    await user.click(screen.getByRole("button", { name: "Dismissed" }));
    await screen.findByText("New children's code");
    more.refuse(new Error("offline"));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.getByRole("button", { name: /load more/i })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("selects nothing again on coming back to a list", async () => {
    serve([{ ...update, saved_at: NOW }]);
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    const box = () => screen.findByRole("checkbox", { name: "Select New children's code" });
    await user.click(await box());
    expect(await box()).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Saved" }));
    expect(await box()).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Updates" }));
    expect(await box()).not.toBeChecked();
  });

  it("follows Back to an earlier search", async () => {
    window.history.replaceState(null, "", "/horizon?tab=updates&q=tax");
    render(<HorizonWorkspace />);
    const field = await screen.findByPlaceholderText("Search updates…");
    expect(field).toHaveValue("tax");
    window.history.replaceState(null, "", "/horizon?tab=updates&q=privacy");
    fireEvent.popState(window);
    expect(field).toHaveValue("privacy");
    await waitFor(() =>
      expect(api.listHorizonUpdates).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({ search: "privacy" }),
        expect.anything(),
      ),
    );
    expect(window.location.search).toContain("q=privacy");
  });

  it("goes on watching a run after several failed looks", async () => {
    vi.useFakeTimers();
    try {
      api.listHorizonScans.mockResolvedValueOnce([{ ...scan, run_state: "running" }]);
      api.listHorizonScans.mockRejectedValue(new Error("offline"));
      render(<HorizonWorkspace />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      for (let look = 2; look <= 4; look++) {
        await act(() => vi.advanceTimersByTimeAsync(RUNNING_POLL_MS));
        expect(api.listHorizonScans).toHaveBeenCalledTimes(look);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an update as it was when saving it fails", async () => {
    const user = userEvent.setup();
    api.markHorizonUpdates.mockRejectedValue(new Error("offline"));
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: /^Actions for New/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Save" }));
    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(expect.anything(), { action: "save the update" }),
    );
    await user.click(screen.getByRole("button", { name: /^Actions for New/ }));
    expect(await screen.findByRole("menuitem", { name: "Save" })).toBeInTheDocument();
  });

  it("searches the updates, and keeps the search in the address", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Search updates…" }));
    api.listHorizonUpdates.mockResolvedValue({ updates: [], next_offset: null });
    await user.type(screen.getByPlaceholderText("Search updates…"), "cookie fines");
    expect(await screen.findByText("No updates found")).toBeInTheDocument();
    expect(api.listHorizonUpdates).toHaveBeenLastCalledWith(
      "org-1",
      expect.objectContaining({ search: "cookie fines" }),
      expect.anything(),
    );
    expect(new URLSearchParams(window.location.search).get("q")).toBe("cookie fines");
  });

  it("comes back to the search and filters in the address", async () => {
    window.history.replaceState(null, "", "/horizon?tab=updates&q=code&relevance=high&sort=bogus");
    render(<HorizonWorkspace />);
    await screen.findByText("New children's code");
    expect(api.listHorizonUpdates).toHaveBeenLastCalledWith(
      "org-1",
      expect.objectContaining({ search: "code", relevance: "high", sort: "found" }),
      expect.anything(),
    );
    expect(screen.getByPlaceholderText("Search updates…")).toHaveValue("code");
  });

  it("drops a filter in the address that this workspace doesn't offer", async () => {
    window.history.replaceState(null, "", "/horizon?tab=updates&scan=elsewhere&topic=Children's%20data");
    render(<HorizonWorkspace />);
    await waitFor(() =>
      expect(api.listHorizonUpdates).toHaveBeenLastCalledWith(
        "org-1",
        // The query leaves out what isn't set.
        expect.not.objectContaining({ scan: expect.anything() }),
        expect.anything(),
      ),
    );
  });

  it("asks the server for a filtered list", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await screen.findByText("New children's code");
    await user.click(screen.getByRole("button", { name: "Filter by relevance" }));
    await user.click(await screen.findByRole("menuitem", { name: /High/ }));
    await waitFor(() =>
      expect(api.listHorizonUpdates).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({ view: "inbox", relevance: "high" }),
        expect.anything(),
      ),
    );
  });

  it("offers a retry when the scans can't be read", async () => {
    const user = userEvent.setup();
    api.listHorizonScans.mockRejectedValueOnce(new Error("secret database detail"));
    render(<HorizonWorkspace />);
    expect(await screen.findByText("Unable to load Horizon Scanning")).toBeInTheDocument();
    expect(screen.queryByText(/secret database/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("New children's code")).toBeInTheDocument();
  });
});

describe("sharing an update", () => {
  const person = (id: string, name: string) => ({
    user_id: id,
    email: `${id}@acme.example`,
    display_name: name,
    profile_photo: null,
  });
  const people = (...members: ReturnType<typeof person>[]) => ({
    owner: { ...person("user-1", "Me"), role: "owner" },
    members: members.map((member) => ({ ...member, role: "viewer" })),
  });
  const ben = person("ben", "Ben Okoro");
  beforeEach(() => {
    let shown = people();
    api.getHorizonUpdatePeople.mockImplementation(async () => shown);
    api.shareHorizonUpdate.mockImplementation(async () => (shown = people(ben)));
    api.unshareHorizonUpdate.mockImplementation(async () => (shown = people()));
    api.getOrg.mockResolvedValue({ id: "org-1", name: "Acme Legal" });
    api.listOrgMembers.mockResolvedValue([
      { ...person("user-1", "Me"), role: "member" },
      { ...ben, role: "member" },
    ]);
  });

  it("shares it with a member to read, and takes it back", async () => {
    const user = userEvent.setup();
    render(<HorizonUpdatePage updateId="update-1" />);
    await user.click(await screen.findByRole("button", { name: "Share" }));
    expect(await screen.findByText("Me")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Search members…"), "ben");
    await user.click(await screen.findByRole("option", { name: /Ben Okoro/ }));
    expect(api.shareHorizonUpdate).toHaveBeenCalledExactlyOnceWith("update-1", "ben@acme.example");
    expect(await screen.findByText("Viewer")).toBeInTheDocument();
    // There is no other role to give.
    expect(screen.queryByRole("button", { name: /Role for|Viewer/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Actions for ben@acme.example" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove" }));
    expect(api.unshareHorizonUpdate).toHaveBeenCalledExactlyOnceWith("update-1", "ben");
    await waitFor(() => expect(screen.queryByText("Viewer")).toBeNull());
  });

  it("gives a link to copy when everyone can already open it", async () => {
    api.listHorizonScans.mockResolvedValue([{ ...scan, visibility: "organization" }]);
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: /^Actions for New/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Share" }));
    expect(await screen.findByText(/everyone in the organization can already/)).toBeInTheDocument();
    expect(api.getHorizonUpdatePeople).not.toHaveBeenCalled();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      `${window.location.origin}/horizon/updates/update-1`,
    );
  });

  it("lists what was shared with someone who has no scan", async () => {
    api.listHorizonScans.mockResolvedValue([]);
    serve([received]);
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    expect(await screen.findByText("Sent to me")).toBeInTheDocument();
    expect(screen.getByTitle("Shared by Ann Lee")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Actions for Sent/ }));
    expect(await screen.findByRole("menuitem", { name: "Share" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Filter by scan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Shared with me" }));
    await waitFor(() =>
      expect(api.listHorizonUpdates).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({ scan: "shared" }),
        expect.anything(),
      ),
    );
  });

  it("is shared on by someone it was shared with", async () => {
    api.getHorizonUpdate.mockResolvedValue(received);
    const user = userEvent.setup();
    render(<HorizonUpdatePage updateId="update-9" />);
    await user.click(await screen.findByRole("button", { name: "Share" }));
    await user.type(await screen.findByPlaceholderText("Search members…"), "ben");
    await user.click(await screen.findByRole("option", { name: /Ben Okoro/ }));
    expect(api.shareHorizonUpdate).toHaveBeenCalledExactlyOnceWith("update-9", "ben@acme.example");
  });

  it("filters by what shared updates are about", async () => {
    window.history.replaceState(null, "", "/horizon?tab=updates&topic=Privacy&jurisdiction=Atlantis");
    api.listHorizonScans.mockResolvedValue([]);
    api.listHorizonUpdates.mockResolvedValue({
      updates: [{ ...received, topic: "Privacy" }],
      next_offset: null,
      shared_terms: { jurisdictions: ["France"], topics: ["Tax", "Privacy"] },
    });
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await screen.findByText("Sent to me");
    await waitFor(() => {
      const query = api.listHorizonUpdates.mock.lastCall![1];
      expect(query.topic).toBe("Privacy");
      expect(query.jurisdiction).toBeUndefined();
    });
    await user.click(screen.getByRole("button", { name: /Filter by topic/ }));
    expect(await screen.findByRole("menuitem", { name: "Tax" })).toBeInTheDocument();
  });

  it("offers a first scan when there is nothing at all", async () => {
    api.listHorizonScans.mockResolvedValue([]);
    serve([]);
    render(<HorizonWorkspace />);
    expect(await screen.findByText("Follow legal change")).toBeInTheDocument();
  });

  it("opens a shared update without its scan", async () => {
    api.getHorizonUpdate.mockResolvedValue(received);
    render(<HorizonUpdatePage updateId="update-9" />);
    expect(await screen.findByRole("heading", { name: "Sent to me" })).toBeInTheDocument();
    expect(screen.getByText("Ann Lee")).toBeInTheDocument();
    expect(screen.queryByText("Found by")).toBeNull();
    expect(api.getHorizonScan).not.toHaveBeenCalled();
    expect(useItemWorkspace).toHaveBeenLastCalledWith("update-9", "org-1");
  });
});

describe("Horizon scans", () => {
  it("drafts a scan from a description and creates only what the person kept", async () => {
    const user = userEvent.setup();
    api.listHorizonScans.mockResolvedValue([]);
    api.proposeHorizonScan.mockResolvedValue({
      name: "Draft name",
      intent: "Rules on children's data",
      jurisdictions: ["United Kingdom"],
      topics: ["Children's data"],
      industries: [],
      sources: [
        { name: "ICO", url: "https://ico.org.uk/news" },
        { name: "Ofcom", url: "https://www.ofcom.org.uk/news" },
      ],
      search_web: true,
      frequency: "daily",
    });
    serve([]);
    api.createHorizonScan.mockResolvedValue({ ...scan, run_state: "queued" });
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Set up a scan" }));
    await user.type(
      screen.getByLabelText("Describe the regulatory changes to be reviewed"),
      "Children's data in the UK",
    );
    await user.click(screen.getByRole("button", { name: "Generate scan" }));
    expect(await screen.findByLabelText("Scan name")).toHaveValue("Draft name");
    expect(api.proposeHorizonScan).toHaveBeenCalledWith("Children's data in the UK", "org-1");
    expect(api.createHorizonScan).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Remove Ofcom" }));
    await user.type(
      screen.getByPlaceholderText("Add a news page or feed address"),
      "www.example.gov/feed{Enter}",
    );
    expect(api.createHorizonScan).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Create scan" }));
    await waitFor(() =>
      expect(api.createHorizonScan).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Draft name",
          org_id: "org-1",
          visibility: "private",
          sources: [
            { name: "ICO", url: "https://ico.org.uk/news" },
            { name: "example.gov", url: "https://www.example.gov/feed" },
          ],
        }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("won't create a scan that has nothing to read", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "New scan" }));
    await user.type(screen.getByLabelText("Describe the regulatory changes to be reviewed"), "Privacy");
    await user.click(screen.getByRole("button", { name: "Enter Manually" }));
    expect(screen.getByLabelText("What it watches for")).toHaveValue("Privacy");
    await user.type(screen.getByLabelText("Scan name"), "Privacy");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create scan" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add a source or a topic first.");
    expect(api.createHorizonScan).not.toHaveBeenCalled();
    // Adding one answers the warning.
    await user.type(screen.getByLabelText("Sources"), "ico.org.uk/news");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("link", { name: "ico.org.uk" })).toHaveAttribute(
      "href",
      "https://ico.org.uk/news",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("links each scan to its page, and searches them", async () => {
    const user = userEvent.setup();
    api.listHorizonScans.mockResolvedValue([
      scan,
      { ...scan, id: "scan-2", name: "Employment", intent: "Pay", topics: ["Pay"], sources: [] },
    ]);
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Scans" }));
    expect(await screen.findByRole("link", { name: "Children's data" })).toHaveAttribute(
      "href",
      "/horizon/scans/scan-1",
    );
    await user.click(screen.getByRole("button", { name: "Search scans…" }));
    await user.type(screen.getByPlaceholderText("Search scans…"), "pay employ");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Children's data" })).toBeNull());
    expect(screen.getByRole("link", { name: "Employment" })).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Search scans…"), " zebra");
    expect(await screen.findByText("No scans found")).toBeInTheDocument();
  });

  it("acts on the selected scans its viewer manages", async () => {
    const user = userEvent.setup();
    api.listHorizonScans.mockResolvedValue([
      scan,
      { ...scan, id: "scan-2", name: "Employment", status: "paused" },
      { ...scan, id: "scan-3", name: "Theirs", can_manage: false, is_creator: false },
    ]);
    api.updateHorizonScan.mockImplementation(async (id, change) => ({ ...scan, id, ...change }));
    api.deleteHorizonScan.mockResolvedValue(undefined);
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Scans" }));
    await user.click(await screen.findByRole("checkbox", { name: "Select all scans" }));
    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(await screen.findByRole("menuitem", { name: "Run 1 scan" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Resume 1 scan" })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Pause 1 scan" }));
    await waitFor(() =>
      expect(api.updateHorizonScan).toHaveBeenCalledExactlyOnceWith("scan-1", { status: "paused" }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Actions" })).toBeNull());

    await user.click(screen.getByRole("checkbox", { name: "Select all scans" }));
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete 2 scans" }));
    expect(api.deleteHorizonScan).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Delete scans" }));
    await waitFor(() => expect(screen.queryByText("Employment")).toBeNull());
    expect(api.deleteHorizonScan.mock.calls.map(([id]) => id)).toEqual(["scan-1", "scan-2"]);
    expect(screen.getByText("Theirs")).toBeInTheDocument();
  });

  it("asks before deleting a scan", async () => {
    const user = userEvent.setup();
    api.deleteHorizonScan.mockResolvedValue(undefined);
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Scans" }));
    await user.click(
      await screen.findByRole("button", { name: "Actions for Children's data" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(api.deleteHorizonScan).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Delete scan" }));
    await waitFor(() => expect(api.deleteHorizonScan).toHaveBeenCalledWith("scan-1"));
    expect(await screen.findByText("Follow legal change")).toBeInTheDocument();
  });

  it("explains a run that found nothing to read because web search is off", () => {
    const off = {
      ...scan,
      last_error: "nothing_readable" as const,
      last_run: { checked: 0, added: 0, failed_sources: [], web_search: "off" as const },
    };
    expect(runProblem({ ...off, sources: [] })).toMatch(/^Web search is off in Settings/);
    expect(runProblem({ ...off, search_web: false })).toMatch(/^None of its sources/);
    expect(runProblem(scan)).toBeNull();
  });
});

describe("an update's page", () => {
  it("shows the update with its source, marks it read, and drafts from it", async () => {
    const user = userEvent.setup();
    render(<HorizonUpdatePage updateId="update-1" />);
    expect(await screen.findByRole("heading", { level: 1, name: update.title })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ICO" })).toHaveAttribute("href", update.url);
    expect(screen.getByText("App operators must assess.")).toBeInTheDocument();
    for (const left of [/Apps must assess risk/, "It covers teenage users.", "Key date"])
      expect(screen.queryByText(left)).toBeNull();
    expect(screen.queryByText(/couldn't be read/)).toBeNull();
    for (const [label, value] of [
      ["Type", "Guidance"],
      ["Jurisdiction", "United Kingdom"],
      ["Topic", "Children's data"],
    ])
      expect(screen.getByText(label!).nextElementSibling).toHaveTextContent(value!);
    expect(screen.getByRole("link", { name: "Children's data" })).toHaveAttribute(
      "href",
      "/horizon/scans/scan-1",
    );
    expect(useItemWorkspace).toHaveBeenLastCalledWith("update-1", "org-1");
    await waitFor(() =>
      expect(api.markHorizonUpdate).toHaveBeenCalledWith("update-1", { read: true }),
    );

    await user.click(screen.getByRole("button", { name: "Draft" }));
    await user.click(await screen.findByRole("menuitem", { name: "Client alert" }));
    expect(push).toHaveBeenCalledWith("/assistant?horizon=update-1&horizon_org=org-1&draft=client_alert");
  });

  it("saves and dismisses it, and stays unread once marked so", async () => {
    const user = userEvent.setup();
    render(<HorizonUpdatePage updateId="update-1" />);
    await user.click(await screen.findByRole("button", { name: "Mark as unread" }));
    expect(await screen.findByRole("button", { name: "Mark as read" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("button", { name: "Remove from saved" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(await screen.findByRole("button", { name: "Move back to updates" })).toBeInTheDocument();
    expect(api.markHorizonUpdate.mock.calls.map(([, state]) => state)).toEqual([
      { read: true },
      { read: false },
      { saved: true },
      { dismissed: true },
    ]);
  });

  it("ends on the mark asked for last, however slow the first was", async () => {
    let answerFirst = () => {};
    api.markHorizonUpdate.mockImplementationOnce(
      (_id, state) =>
        new Promise((resolve) => {
          answerFirst = () => resolve({ ...update, ...marks(state) });
        }),
    );
    const user = userEvent.setup();
    render(<HorizonUpdatePage updateId="update-1" />);
    await user.click(await screen.findByRole("button", { name: "Mark as read" }));
    // Reading it on opening is still on its way, and goes first.
    expect(api.markHorizonUpdate).toHaveBeenCalledTimes(1);
    answerFirst();
    await user.click(await screen.findByRole("button", { name: "Mark as unread" }));
    expect(await screen.findByRole("button", { name: "Mark as read" })).toBeInTheDocument();
    await waitFor(() => expect(api.markHorizonUpdate).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("button", { name: "Mark as read" })).toBeInTheDocument();
  });

  it("says when it rests on a listing alone", async () => {
    api.getHorizonUpdate.mockResolvedValue({ ...update, basis: "excerpt" });
    render(<HorizonUpdatePage updateId="update-1" />);
    expect(await screen.findByText(/The page couldn't be read/)).toBeInTheDocument();
  });

  it("tells a missing update from one that couldn't be loaded", async () => {
    const user = userEvent.setup();
    api.getHorizonUpdate.mockRejectedValueOnce(new Error("secret database detail"));
    const { unmount } = render(<HorizonUpdatePage updateId="update-1" />);
    expect(await screen.findByText("Unable to load update")).toBeInTheDocument();
    expect(screen.queryByText(/secret database/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: update.title })).toBeInTheDocument();
    unmount();
    api.getHorizonUpdate.mockRejectedValue(
      new MikeApiError({ message: "Update not found.", status: 404 }),
    );
    render(<HorizonUpdatePage updateId="gone" />);
    expect(await screen.findByText("Update not found")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("a scan's page", () => {
  it("shows what it watches, its last run and what it found", async () => {
    render(<HorizonScanPage scanId="scan-1" />);
    expect(await screen.findByText("Rules on children's data")).toBeInTheDocument();
    expect(screen.getByText(/4 new pages checked, 1 update added/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Children's data");
    expect(screen.getByRole("link", { name: "ICO" })).toHaveAttribute("href", "https://ico.org.uk/news");
    expect(await screen.findByRole("link", { name: /New children's code/ })).toHaveAttribute(
      "href",
      "/horizon/updates/update-1",
    );
    expect(api.listHorizonUpdates).toHaveBeenCalledWith(
      "org-1",
      expect.objectContaining({ scan: "scan-1", view: "inbox" }),
      expect.anything(),
    );
  });

  it("stops showing a scan deleted elsewhere, but not one it can't reach", async () => {
    vi.useFakeTimers();
    try {
      api.getHorizonScan.mockResolvedValueOnce({ ...scan, run_state: "running" });
      api.getHorizonScan.mockRejectedValueOnce(new Error("offline"));
      api.getHorizonScan.mockRejectedValue(new MikeApiError({ message: "Scan not found.", status: 404 }));
      render(<HorizonScanPage scanId="scan-1" />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RUNNING_POLL_MS));
      expect(screen.getByText("Rules on children's data")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(RUNNING_POLL_MS));
      expect(screen.queryByText("Rules on children's data")).toBeNull();
      expect(screen.getByText("Scan not found")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(RUNNING_POLL_MS * 3));
      expect(api.getHorizonScan).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("changes its settings in place, sending only what changed", async () => {
    const user = userEvent.setup();
    render(<HorizonScanPage scanId="scan-1" />);
    const name = await screen.findByLabelText("Scan name");
    expect(name).toHaveValue("Children's data");
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    await user.type(name, " in the UK ");
    await user.type(screen.getByLabelText("Topics"), ", Online safety");
    // The old settings can't be run while new ones are on screen.
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull();
    api.updateHorizonScan.mockRejectedValueOnce(new Error("offline"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalled());
    expect(name).toHaveValue("Children's data in the UK ");

    const changes = { name: "Children's data in the UK", topics: ["Children's data", "Online safety"] };
    api.updateHorizonScan.mockResolvedValue({ ...scan, ...changes });
    api.getHorizonScan.mockResolvedValue({ ...scan, ...changes });
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("button", { name: "Run now" })).toBeInTheDocument();
    expect(api.updateHorizonScan).toHaveBeenLastCalledWith("scan-1", changes);
    expect(name).toHaveValue("Children's data in the UK");
  });

  it("holds the page until changes are saved or discarded", async () => {
    const user = userEvent.setup();
    render(<HorizonScanPage scanId="scan-1" />);
    const intent = await screen.findByLabelText("What it watches for");
    await user.type(intent, ", and teenagers");
    push.mockClear();
    await user.click(screen.getByRole("button", { name: "Horizon Scanning" }));
    expect(push).not.toHaveBeenCalled();
    expect(notifyInfo).toHaveBeenLastCalledWith("Save or discard your changes to the scan first.");
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(intent).toHaveValue("Rules on children's data");
    await user.click(screen.getByRole("button", { name: "Horizon Scanning" }));
    expect(push).toHaveBeenCalledWith("/horizon?tab=scans");
  });

  it("won't save a scan with no name or nothing to watch", async () => {
    const user = userEvent.setup();
    render(<HorizonScanPage scanId="scan-1" />);
    const name = await screen.findByLabelText("Scan name");
    api.updateHorizonScan.mockClear();
    await user.clear(name);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(notifyInfo).toHaveBeenLastCalledWith("Give the scan a name first.");
    await user.type(name, "Privacy");
    await user.clear(screen.getByLabelText("Topics"));
    await user.click(screen.getByRole("button", { name: "Remove ICO" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(notifyInfo).toHaveBeenLastCalledWith("Add a source or a topic first.");
    expect(api.updateHorizonScan).not.toHaveBeenCalled();
  });

  it("leaves who can see it to its creator", async () => {
    api.getHorizonScan.mockResolvedValue({ ...scan, visibility: "organization", is_creator: false });
    render(<HorizonScanPage scanId="scan-1" />);
    expect(await screen.findByLabelText("Scan name")).toBeEnabled();
    const access = screen.getByRole("group", { name: "Organisational Access" });
    for (const choice of within(access).getAllByRole("button")) expect(choice).toBeDisabled();
  });

  it("runs and deletes it", async () => {
    const user = userEvent.setup();
    api.runHorizonScan.mockResolvedValue({ ...scan, run_state: "queued" });
    api.deleteHorizonScan.mockResolvedValue(undefined);
    render(<HorizonScanPage scanId="scan-1" />);
    await user.click(await screen.findByRole("button", { name: "Run now" }));
    expect(await screen.findByText("Starting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Scan actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(api.deleteHorizonScan).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Delete scan" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/horizon?tab=scans"));
  });

  it("offers no changes to someone who can't manage it", async () => {
    api.getHorizonScan.mockResolvedValue({
      ...scan, visibility: "organization", is_creator: false, can_manage: false,
    });
    render(<HorizonScanPage scanId="scan-1" />);
    expect(await screen.findByText("Rules on children's data")).toBeInTheDocument();
    for (const name of ["Run now", "Scan actions"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("a source's icon", () => {
  it("comes from the source's own site, or is a globe", () => {
    const { container } = render(
      <HorizonSourcePill source={{ name: "ICO", url: "https://ico.org.uk/news/1" }} />,
    );
    const icon = container.querySelector("img")!;
    expect(icon).toHaveAttribute("src", "https://ico.org.uk/favicon.ico");
    expect(icon).toHaveAttribute("referrerpolicy", "no-referrer");
    fireEvent.error(icon);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "ICO" })).toBeInTheDocument();
  });

  it("knows the official sites that keep it elsewhere", () => {
    expect(siteIcon("https://www.bis.org/list.rss")).toMatch(/^https:\/\/www\.bis\.org\/themes\//);
    expect(siteIcon("not an address")).toBeNull();
  });
});

describe("sourceAddress", () => {
  it.each([
    ["ico.org.uk/news", "https://ico.org.uk/news"],
    ["http://example.gov/feed", "http://example.gov/feed"],
    ["example.gov:8443/feed", null],
    ["javascript:alert(1)", null],
    ["two words.com", null],
    ["localhost", null],
    ["", null],
  ])("reads %j as %j", (typed, expected) => {
    expect(sourceAddress(typed)?.href ?? null).toBe(expected);
  });
});
