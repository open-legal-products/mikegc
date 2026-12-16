// validateSelectedModel loads the keys a review runs on. Generation hands
// them to model calls, which counts as using every saved key; creating a
// review or changing its model only checks the choice and must not
// (lib/providerCredentials/store.ts, "Deleting stored credentials nobody
// uses" in docs/deployment.md).

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";

const getUserModelSettings = vi.hoisted(() => vi.fn());
vi.mock("../../user/user.service", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../user/user.service")>()),
    getUserModelSettings,
}));
vi.mock("../../../lib/routerModels", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../lib/routerModels")>()),
    resolveRequestedModel: async (requested: string) => requested,
}));

import { validateSelectedModel } from "../tabular.shared";

const DB = {} as Db;

beforeEach(() => {
    getUserModelSettings.mockReset();
    getUserModelSettings.mockResolvedValue({ api_keys: { claude: "sk-saved" } });
});

describe("validateSelectedModel and credential use", () => {
    it("counts loading keys for a run as use", async () => {
        const selected = await validateSelectedModel("claude-sonnet-5-5", "user-1", DB, "org-1");
        expect(selected).toMatchObject({ ok: true, apiKeys: { claude: "sk-saved" } });
        expect(getUserModelSettings).toHaveBeenCalledTimes(1);
        expect(getUserModelSettings.mock.calls[0]?.[2]).toMatchObject({ orgId: "org-1" });
        expect(getUserModelSettings.mock.calls[0]?.[2]?.recordUse).not.toBe(false);
    });

    it("does not count a check of the choice as use", async () => {
        const selected = await validateSelectedModel("claude-sonnet-5-5", "user-1", DB, "org-1", {
            recordUse: false,
        });
        expect(selected).toMatchObject({ ok: true });
        expect(getUserModelSettings).toHaveBeenCalledWith("user-1", DB, {
            orgId: "org-1",
            recordUse: false,
        });
    });
});
