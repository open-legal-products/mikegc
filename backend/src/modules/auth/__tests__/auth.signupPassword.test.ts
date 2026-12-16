import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

// The random source is replaced so each case can hand sign-up exactly the
// bytes whose base64url text lacks a character class.
const randomBytes = vi.hoisted(() => vi.fn());
vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()),
  randomBytes,
}));

import { signUpWithEmail } from "../auth.service";

// The strictest policy Supabase Auth offers: GOTRUE_PASSWORD_REQUIRED_CHARACTERS
// set to these four colon-separated sets, at least one character from each.
const STRICTEST_POLICY = [
  "abcdefghijklmnopqrstuvwxyz",
  "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  "0123456789",
  "!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~",
];
// bcrypt, and so GoTrue, refuses a password longer than 72 bytes.
const BCRYPT_MAX_BYTES = 72;

function satisfiesStrictestPolicy(password: string): boolean {
  return STRICTEST_POLICY.every((set) =>
    [...password].some((character) => set.includes(character)),
  );
}

/** The password sign-up sends to Auth when the random source yields `bytes`. */
async function passwordFor(bytes: Buffer): Promise<string> {
  randomBytes.mockReturnValue(bytes);
  const signUp = vi.fn().mockResolvedValue({ data: {}, error: null });
  await signUpWithEmail(
    { auth: { signUp } } as unknown as SupabaseClient,
    "person@example.test",
    "https://app.example.test/auth/callback",
  );
  return signUp.mock.calls[0][0].password as string;
}

describe("the placeholder password of an email sign-up", () => {
  beforeEach(() => randomBytes.mockReset());

  // Each row is 32 bytes whose base64url text is the 43 characters named.
  it.each([
    ["only uppercase letters", "A".repeat(43), /^[A-Z]+$/],
    ["only lowercase letters", "c".repeat(43), /^[a-z]+$/],
    ["only digits", "0".repeat(43), /^[0-9]+$/],
    ["letters and digits but no symbol", "aB3".repeat(14) + "A", /^[A-Za-z0-9]+$/],
    ["no digit", "aB-_".repeat(10) + "aBA", /^[A-Za-z_-]+$/],
    ["no uppercase letter", "a3-_".repeat(10) + "a3c", /^[a-z0-9_-]+$/],
  ])("meets the strictest policy when the random bytes give %s", async (_label, text, shape) => {
    const bytes = Buffer.from(text, "base64url");
    // The precondition: these bytes really do encode to that text.
    expect(bytes).toHaveLength(32);
    expect(bytes.toString("base64url")).toBe(text);
    expect(text).toMatch(shape);

    const password = await passwordFor(bytes);

    expect(satisfiesStrictestPolicy(password)).toBe(true);
    expect(Buffer.byteLength(password, "utf8")).toBeLessThanOrEqual(BCRYPT_MAX_BYTES);
    // All 256 random bits are still in it.
    expect(password).toContain(text);
    expect(randomBytes).toHaveBeenCalledWith(32);
  });
});
