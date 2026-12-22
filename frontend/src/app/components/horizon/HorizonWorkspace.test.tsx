import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HorizonScan, HorizonUpdate } from "@mike/contracts";
import { HorizonWorkspace } from "./HorizonWorkspace";
import { sourceAddress } from "./HorizonSourcesField";
import { runProblem } from "./horizonLabels";

const api = vi.hoisted(() => ({
  listHorizonScans: vi.fn(),
  listHorizonUpdates: vi.fn(),
  listHorizonSources: vi.fn(),
  proposeHorizonScan: vi.fn(),
  createHorizonScan: vi.fn(),
  updateHorizonScan: vi.fn(),
  deleteHorizonScan: vi.fn(),
  runHorizonScan: vi.fn(),
  markHorizonUpdate: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());
const notifyError = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/mikeApi", async (original) => ({
  ...(await original<typeof import("@/app/lib/mikeApi")>()),
  ...api,
}));
vi.mock("@/app/lib/userFacingError", async (original) => ({
  ...(await original<typeof import("@/app/lib/userFacingError")>()),
  notifyError,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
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

beforeEach(() => {
  vi.clearAllMocks();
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
  api.listHorizonUpdates.mockResolvedValue({ updates: [update], next_offset: null });
  api.listHorizonSources.mockResolvedValue([]);
  api.markHorizonUpdate.mockImplementation(async (_id, state) => ({
    ...update,
    read_at: state.read === false ? null : "2026-12-22T10:00:00Z",
    saved_at: state.saved ? "2026-12-22T10:00:00Z" : null,
    dismissed_at: state.dismissed ? "2026-12-22T10:00:00Z" : null,
  }));
});

describe("Horizon feed", () => {
  it("opens an update with its source, marks it read, and drafts from it", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: /^Unread:/ }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("link", { name: /Read it at ICO/ })).toHaveAttribute(
      "href",
      update.url,
    );
    expect(within(dialog).getByText("App operators must assess.")).toBeInTheDocument();
    expect(within(dialog).getByText(/Apps must assess risk/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/couldn't be read/)).toBeNull();
    expect(api.markHorizonUpdate).toHaveBeenCalledWith("update-1", { read: true });

    await user.click(within(dialog).getByRole("button", { name: "Draft" }));
    await user.click(await screen.findByRole("menuitem", { name: "Client alert" }));
    expect(push).toHaveBeenCalledWith("/assistant?horizon=update-1&draft=client_alert");
  });

  it("says when an update rests on a listing alone", async () => {
    const user = userEvent.setup();
    const listed = { ...update, basis: "excerpt" as const };
    api.listHorizonUpdates.mockResolvedValue({ updates: [listed], next_offset: null });
    api.markHorizonUpdate.mockResolvedValue(listed);
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: /^Unread:/ }));
    expect(await screen.findByText(/The page couldn't be read/)).toBeInTheDocument();
  });

  it("takes a dismissed update out of the list and closes it", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: /^Unread:/ }));
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("New children's code")).toBeNull();
    expect(screen.getByText("Nothing new")).toBeInTheDocument();
  });

  it("keeps an update open and listed when dismissing it fails", async () => {
    const user = userEvent.setup();
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: /^Unread:/ }));
    api.markHorizonUpdate.mockRejectedValue(new Error("offline"));
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalled());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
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
    expect(await screen.findByText("Unable to load Horizon")).toBeInTheDocument();
    expect(screen.queryByText(/secret database/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("New children's code")).toBeInTheDocument();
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
    api.createHorizonScan.mockResolvedValue({ ...scan, run_state: "queued" });
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Set up a scan" }));
    await user.type(
      screen.getByLabelText("What should it watch for?"),
      "Children's data in the UK",
    );
    await user.click(screen.getByRole("button", { name: "Draft scan" }));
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
    await user.type(screen.getByLabelText("What should it watch for?"), "Privacy");
    await user.click(screen.getByRole("button", { name: "Set up myself" }));
    expect(screen.getByLabelText("What it watches for")).toHaveValue("Privacy");
    await user.type(screen.getByLabelText("Scan name"), "Privacy");
    expect(screen.getByRole("button", { name: "Create scan" })).toBeDisabled();
    expect(screen.getByText(/Add at least one source/)).toBeInTheDocument();
  });

  it("shows a scan its viewer can't manage without offering to change it", async () => {
    const user = userEvent.setup();
    api.listHorizonScans.mockResolvedValue([
      { ...scan, visibility: "organization", is_creator: false, can_manage: false },
    ]);
    render(<HorizonWorkspace />);
    await user.click(await screen.findByRole("button", { name: "Scans" }));
    await user.click(await screen.findByRole("button", { name: "Children's data" }));
    expect(await screen.findByLabelText("Scan name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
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
