import { describe, expect, it, vi } from "vitest";
import request from "supertest";

// ---------------------------------------------------------------------------
// POST /intake/:orgId/requests has its own budget of 30 a minute for each
// client address, counted in app.ts before the router's requireAuth. An
// office of lawyers shares one address, so a caller that is refused (no
// session, no access to the organization, an invalid form) must not spend
// the submissions of everyone else behind it. Submissions that are accepted
// still count.
//
// The tests share the limiter's one-minute window and run in order.
// ---------------------------------------------------------------------------
const mocks = vi.hoisted(() => ({ submit: vi.fn() }));

vi.mock("../../lib/supabase", () => ({
  createServerSupabase: vi.fn(() => ({})),
}));
vi.mock("../../middleware/auth", () => ({
  requireAuth: (
    req: { headers: Record<string, string | undefined> },
    res: {
      locals: Record<string, unknown>;
      status: (code: number) => { json: (body: unknown) => void };
    },
    next: () => void,
  ) => {
    if (req.headers.authorization !== "Bearer member")
      return void res.status(401).json({ detail: "Sign in again." });
    res.locals.userId = "member-1";
    next();
  },
  requireMfaIfEnrolled: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("../../modules/intake/intake.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/intake/intake.service")>()),
  resolveIntakeOrg: vi.fn(async (_db: unknown, _user: unknown, org: string) => ({
    ok: true,
    data: org,
  })),
  submitIntakeRequest: mocks.submit,
}));

import { app } from "../../app";

const ORG = "00000000-0000-4000-8000-000000000001";
const SUBMIT = `/intake/${ORG}/requests`;
const LIMIT = 30;
const form = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  command_id: `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`,
  subject: "Review the Acme NDA",
  description: "Please review before Friday.",
  requester_name: "Jane Business",
});
const submit = (n: number, authorization = "Bearer member") =>
  request(app).post(SUBMIT).set("Authorization", authorization).send(form(n));

describe("intake submit rate limit", () => {
  it("does not charge refused requests to the address's budget", async () => {
    mocks.submit.mockResolvedValue({ ok: true, data: { replayed: false } });
    // More than the whole budget, from someone with no session...
    for (let i = 0; i < LIMIT + 5; i++)
      expect((await submit(i, "Bearer forged")).status).toBe(401);
    // ...and a signed-in member's form that fails validation.
    expect(
      (await request(app).post(SUBMIT).set("Authorization", "Bearer member").send({})).status,
    ).toBe(400);
    // A colleague behind the same address can still submit.
    expect((await submit(1)).status).toBe(201);
  });

  it("still counts accepted submissions, and refuses the one past the budget", async () => {
    // One was accepted above.
    for (let i = 2; i <= LIMIT; i++) expect((await submit(i)).status).toBe(201);
    mocks.submit.mockClear();
    expect((await submit(LIMIT + 1)).status).toBe(429);
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});
