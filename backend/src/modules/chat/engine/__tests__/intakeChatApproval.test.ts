// A chat that works on an intake request reads the requester's words and
// files every turn. They come from outside the workspace, so a connector
// write the model asks for there waits for the user whatever their
// "ask before writing" setting says, as it does while someone else's skill
// is in use.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runToolCalls } from "../tools/toolDispatcher";
import type { SkillStore } from "../types";
import { workspaceDb } from "../../../../lib/integrations/__tests__/googleWorkspaceDb";
import { driveDb } from "../../../../lib/integrations/__tests__/googleDriveDb";
import { encryptFields } from "../../../../lib/integrations/googleWorkspaceAuth";
import { guardIntakeChatWrites } from "../../chat.intake";

vi.mock("../../../intake/intake.service", () => ({ intakeRequestWorkspace: vi.fn() }));

beforeEach(() => {
  vi.stubEnv("MCP_CONNECTORS_ENCRYPTION_SECRET", "test-secret");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const send = {
  id: "send",
  function: {
    name: "gmail_send",
    arguments: JSON.stringify({ to: ["test@example.com"], subject: "hello", body: "fixture" }),
  },
};
const createFolder = {
  id: "create-folder",
  function: { name: "google_drive_create_folder", arguments: JSON.stringify({ name: "Matter" }) },
};

/** A Gmail connection whose owner turned "ask before writing" off. */
function gmail() {
  const store = workspaceDb();
  store.tables.user_google_workspace_tokens.push({
    user_id: "u1",
    provider: "gmail",
    grant_id: "g1",
    account_email: "other@example.com",
    write_enabled: true,
    require_write_approval: false,
    expires_at: "2099-01-01",
    ...encryptFields("access_token", "test-token"),
  });
  return store;
}
/** The same for Google Drive. */
const drive = () =>
  driveDb({
    tokenRow: {
      user_id: "u1",
      grant_id: "drive-grant",
      scope: "https://www.googleapis.com/auth/drive",
      require_write_approval: false,
      expires_at: "2099-01-01",
      ...encryptFields("access_token", "test-token"),
    },
  });

/** The turn's shared state, as chat.prepare leaves it for a chat on this request. */
function turn(intakeRequestId: string | null): SkillStore {
  const store: SkillStore = new Map();
  guardIntakeChatWrites(store, intakeRequestId);
  return store;
}

async function dispatch(
  db: unknown,
  call: Parameters<typeof runToolCalls>[0][number],
  store: SkillStore,
  connectorApprovals = true,
) {
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ id: "made" }));
  vi.stubGlobal("fetch", fetchMock);
  const result = await runToolCalls(
    [call],
    new Map(),
    "u1",
    db as Parameters<typeof runToolCalls>[3],
    vi.fn(),
    store,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { connectorApprovals },
  );
  return { result, fetchMock };
}

describe("connector writes in a chat that works on an intake request", () => {
  it("asks before sending mail, though the user turned asking off", async () => {
    const { result, fetchMock } = await dispatch(gmail().db, send, turn("request-1"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.askInputsEvents[0]!.items[0]).toMatchObject({
      kind: "approval",
      tool_name: "gmail_send",
    });
  });

  it("asks before writing to Google Drive", async () => {
    const { result, fetchMock } = await dispatch(drive().db, createFolder, turn("request-1"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.askInputsEvents[0]!.items[0]).toMatchObject({
      kind: "approval",
      tool_name: "google_drive_create_folder",
    });
  });

  it("refuses the write where the surface cannot ask", async () => {
    const { result, fetchMock } = await dispatch(gmail().db, send, turn("request-1"), false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.mcpEvents[0]!.status).toBe("error");
  });

  it("leaves any other chat on the user's own setting", async () => {
    const { result, fetchMock } = await dispatch(gmail().db, send, turn(null));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.askInputsEvents).toHaveLength(0);
  });
});
