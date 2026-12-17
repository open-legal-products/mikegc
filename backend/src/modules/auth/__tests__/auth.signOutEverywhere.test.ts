// Ending every session, against the real auth-js client.
//
// auth.test.ts mocks `auth.signOut`, so it cannot see what auth-js does with
// Auth's answer. Here the client is the real one and only the network is
// replaced, which is where the false success came from: auth-js turns a 401,
// 403 or 404 logout response, and a missing access token, into `error: null`.

import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GoTrueClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppError } from "../../../lib/appError";

const { createRequestSupabase, clearRequestAuthCookies } = vi.hoisted(() => ({
  createRequestSupabase: vi.fn(),
  clearRequestAuthCookies: vi.fn(),
}));
const reportError = vi.hoisted(() => vi.fn((..._args: unknown[]) => "event-1"));
vi.mock("../../../lib/observability/sentry", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  reportError,
}));
vi.mock("../../../lib/authSession", () => ({
  createRequestSupabase,
  clearRequestAuthCookies,
  publicAuthUser: (user: { id: string; email?: string }) => ({
    id: user.id,
    email: user.email ?? "",
  }),
}));
vi.mock("../../../lib/supabase", () => ({
  createServerSupabase: () => ({ auth: { admin: {} } }),
}));
const requestClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../../../middleware/auth", () => ({
  requireAuth: (
    _req: unknown,
    res: { locals: Record<string, unknown> },
    next: () => void,
  ) => {
    res.locals.authClient = requestClient.current;
    res.locals.authSource = "cookie";
    next();
  },
}));

import { authRouter } from "../auth.routes";

const app = express();
app.use(express.json());
app.use("/auth", authRouter);

const origin = "https://app.example.test";
const AUTH_URL = "https://auth.example.test/auth/v1";
const STORAGE_KEY = "mike-session";
const ACCESS_TOKEN = "access-token-of-this-device";
const account = { id: "user-1", email: "person@example.test" };
const NOT_REVOKED = {
  code: "upstream_unavailable",
  detail:
    "You are signed out on this device, but your other sessions could not be ended. Try again in a few minutes.",
};

type LogoutAnswer = Response | Error;

/** Every request the client sent to Auth, as "METHOD path?query". */
let sent: string[];
/** The bearer token each /logout request carried. */
let logoutTokens: (string | null)[];

/**
 * A real auth-js client whose session lives in memory, as the cookie-backed
 * one lives in the request's cookies. `answer` is what Auth says to a global
 * logout; a local logout is always accepted.
 */
function realClient(options: { signedIn: boolean; globalLogout: LogoutAnswer }) {
  const store = new Map<string, string>();
  if (options.signedIn) {
    store.set(
      STORAGE_KEY,
      JSON.stringify({
        access_token: ACCESS_TOKEN,
        refresh_token: "refresh-token",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: account,
      }),
    );
  }
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/auth/v1", "") + url.search;
    sent.push(`${init?.method} ${path}`);
    if (url.pathname.endsWith("/logout")) {
      logoutTokens.push(new Headers(init?.headers).get("authorization"));
      if (url.searchParams.get("scope") !== "global") {
        return new Response(null, { status: 204 });
      }
      if (options.globalLogout instanceof Error) throw options.globalLogout;
      return options.globalLogout.clone();
    }
    if (url.pathname.endsWith("/user")) return Response.json(account);
    throw new Error(`unexpected Auth request: ${init?.method} ${path}`);
  });
  const auth = new GoTrueClient({
    url: AUTH_URL,
    headers: { apikey: "publishable-key" },
    storageKey: STORAGE_KEY,
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
      removeItem: (key) => void store.delete(key),
    },
    persistSession: true,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    fetch: fetchImpl as unknown as typeof fetch,
  });
  const client = { auth } as unknown as SupabaseClient;
  createRequestSupabase.mockReturnValue(client);
  requestClient.current = client;
  return { store };
}

function authAnswer(status: number, code: string): Response {
  return Response.json({ code: status, error_code: code, msg: code }, { status });
}

// What Auth can say to a logout that ends nothing. auth-js hides the first
// three from `signOut` (see _signOut in GoTrueClient).
const REFUSALS: [string, () => LogoutAnswer][] = [
  ["401 (token not accepted)", () => authAnswer(401, "bad_jwt")],
  ["403 (session not found)", () => authAnswer(403, "session_not_found")],
  ["404 (user not found)", () => authAnswer(404, "user_not_found")],
  ["500", () => authAnswer(500, "unexpected_failure")],
  ["no answer (network error)", () => new TypeError("fetch failed")],
];

describe("ending every session, through the real auth-js client", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    process.env.FRONTEND_URL = origin;
    process.env.NODE_ENV = "production";
    delete process.env.WORD_ADDIN_URL;
    sent = [];
    logoutTokens = [];
    createRequestSupabase.mockReset();
    clearRequestAuthCookies.mockReset();
    reportError.mockClear();
    consoleError?.mockRestore();
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  function expectOneWarning() {
    expect(reportError).toHaveBeenCalledOnce();
    const [failure, context] = reportError.mock.calls[0] as unknown as [
      AppError,
      { level?: string },
    ];
    expect(failure).toBeInstanceOf(AppError);
    expect(failure.kind).toBe("auth.supabase_unavailable");
    expect(failure.cause).toBeTruthy();
    expect(context.level).toBe("warning");
  }

  describe("POST /auth/logout with scope global", () => {
    const signOutEverywhere = () =>
      request(app).post("/auth/logout").set("Origin", origin).send({ scope: "global" });

    it("answers 204 when Auth accepted the revoke, sent with this device's access token", async () => {
      realClient({ signedIn: true, globalLogout: new Response(null, { status: 204 }) });

      const response = await signOutEverywhere();

      expect(response.status).toBe(204);
      expect(sent).toEqual(["POST /logout?scope=global"]);
      expect(logoutTokens).toEqual([`Bearer ${ACCESS_TOKEN}`]);
      expect(clearRequestAuthCookies).toHaveBeenCalledTimes(1);
      expect(reportError).not.toHaveBeenCalled();
    });

    it.each(REFUSALS)("does not report success when Auth answered %s", async (_label, answer) => {
      realClient({ signedIn: true, globalLogout: answer() });

      const response = await signOutEverywhere();

      expect(response.status).toBe(503);
      expect(response.body).toEqual(NOT_REVOKED);
      // This browser is signed out either way.
      expect(clearRequestAuthCookies).toHaveBeenCalledTimes(1);
      expectOneWarning();
    });

    // "You are signed out on this device" has to hold when the rest failed.
    it("still ends this device's own session when Auth would not end them all", async () => {
      const { store } = realClient({
        signedIn: true,
        globalLogout: authAnswer(500, "unexpected_failure"),
      });

      await signOutEverywhere();

      expect(sent).toEqual(["POST /logout?scope=global", "POST /logout?scope=local"]);
      expect(store.has(STORAGE_KEY)).toBe(false);
    });

    it("does not report success when the request carried no session to revoke with", async () => {
      realClient({ signedIn: false, globalLogout: new Response(null, { status: 204 }) });

      const response = await signOutEverywhere();

      expect(response.status).toBe(503);
      expect(response.body).toEqual(NOT_REVOKED);
      // Auth was never asked, so there is no upstream failure to report.
      expect(sent).toEqual([]);
      expect(reportError).not.toHaveBeenCalled();
      expect(clearRequestAuthCookies).toHaveBeenCalledTimes(1);
    });
  });

  describe("POST /auth/logout with scope local", () => {
    const signOutHere = () =>
      request(app).post("/auth/logout").set("Origin", origin).send({ scope: "local" });

    // For one device a refused or absent session is the truth: it is signed out.
    it("answers 204 when there is no session left to end", async () => {
      realClient({ signedIn: false, globalLogout: new Response(null, { status: 204 }) });

      const response = await signOutHere();

      expect(response.status).toBe(204);
      expect(reportError).not.toHaveBeenCalled();
      expect(clearRequestAuthCookies).toHaveBeenCalledTimes(1);
    });

    it("ends only this device's session", async () => {
      const { store } = realClient({
        signedIn: true,
        globalLogout: new Response(null, { status: 204 }),
      });

      const response = await signOutHere();

      expect(response.status).toBe(204);
      expect(sent).toEqual(["POST /logout?scope=local"]);
      expect(store.has(STORAGE_KEY)).toBe(false);
    });
  });

  describe("PATCH /auth/password with signOut", () => {
    const changePassword = () =>
      request(app)
        .patch("/auth/password")
        .set("Origin", origin)
        .send({ password: "correct-horse-battery", signOut: true });

    it("says the other sessions were ended when Auth accepted the revoke", async () => {
      realClient({ signedIn: true, globalLogout: new Response(null, { status: 204 }) });

      const response = await changePassword();

      expect(response.status).toBe(200);
      expect(response.body.sessionsRevoked).toBe(true);
      expect(sent).toEqual(["PUT /user", "POST /logout?scope=global"]);
      expect(logoutTokens).toEqual([`Bearer ${ACCESS_TOKEN}`]);
      expect(clearRequestAuthCookies).toHaveBeenCalledTimes(1);
      expect(reportError).not.toHaveBeenCalled();
    });

    it.each(REFUSALS)("says they were not when Auth answered %s, and still changes the password", async (_label, answer) => {
      realClient({ signedIn: true, globalLogout: answer() });

      const response = await changePassword();

      expect(response.status).toBe(200);
      expect(response.body.user).toEqual({ id: account.id, email: account.email });
      expect(response.body.sessionsRevoked).toBe(false);
      expect(sent.slice(0, 2)).toEqual(["PUT /user", "POST /logout?scope=global"]);
      expect(clearRequestAuthCookies).toHaveBeenCalledTimes(1);
      expectOneWarning();
    });
  });
});
