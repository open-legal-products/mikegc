// Provisioning for the local guest account (secrets.js mints its
// credentials).
//
// The shell owns this, not the login page. The page used to sign the guest
// up and then set the shell's password in a second request; if the app quit,
// crashed or lost the response between the two, the account existed with a
// password nobody knew, sign-up refused the taken address, and
// guest@mike.local has no inbox to recover through. The local workspace was
// locked.
//
// Here the shell talks to its own GoTrue with the per-install service-role
// key, which never leaves this process. Creating the account sets its
// password in the same request, and an account that already exists is given
// the shell's password again, so a second attempt always finishes what an
// interrupted first one started. Nothing here is reachable on a hosted
// deployment: there is no server route, only this call from the desktop's
// main process to a GoTrue bound to 127.0.0.1.

const REQUEST_TIMEOUT_MS = 10_000;
const USERS_PER_PAGE = 200;
// A local install holds a handful of accounts; this only bounds a GoTrue
// that keeps answering with full pages.
const MAX_USER_PAGES = 50;

class GuestProvisioningError extends Error {
  constructor(step, status) {
    // Static text and a status only: GoTrue's body can echo the request.
    super(`Local guest account ${step} failed${status ? ` (HTTP ${status})` : ""}`);
    this.name = "GuestProvisioningError";
    this.step = step;
    this.status = status ?? null;
  }
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function emailTaken(status, body) {
  if (status !== 422 && status !== 400 && status !== 409) return false;
  return (
    body?.error_code === "email_exists" ||
    /already (been )?registered/i.test(String(body?.msg ?? body?.message ?? ""))
  );
}

/**
 * Make sure the guest account exists and signs in with `password`.
 * Safe to call any number of times, and again after any failure.
 *
 * Resolves "created" for a new account and "repaired" for an existing one
 * whose password was set again; rejects with GuestProvisioningError.
 */
async function ensureGuestAccount({
  authUrl,
  serviceRoleKey,
  email,
  password,
  fetchImpl = fetch,
}) {
  if (!authUrl || !serviceRoleKey || !email || !password)
    throw new GuestProvisioningError("setup");
  const base = String(authUrl).replace(/\/+$/, "");
  const request = async (step, path, init = {}) => {
    try {
      return await fetchImpl(`${base}${path}`, {
        ...init,
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new GuestProvisioningError(step);
    }
  };

  // The password is part of the create, so there is no moment at which the
  // account exists without it.
  const created = await request("creation", "/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (created.ok) return "created";
  if (!emailTaken(created.status, await readJson(created)))
    throw new GuestProvisioningError("creation", created.status);

  // It exists already: an earlier attempt was interrupted, or the password
  // was changed. Give it the shell's password again.
  const id = await findUserId(request, email);
  if (!id) throw new GuestProvisioningError("lookup");
  const repaired = await request("repair", `/admin/users/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify({
      password,
      // An account left by the old sign-up still says a password has to be
      // chosen, which would send the guest to /signup/password.
      user_metadata: { password_pending: false },
    }),
  });
  if (!repaired.ok) throw new GuestProvisioningError("repair", repaired.status);
  return "repaired";
}

async function findUserId(request, email) {
  const wanted = email.toLowerCase();
  for (let page = 1; page <= MAX_USER_PAGES; page++) {
    const query = new URLSearchParams({
      filter: email,
      page: String(page),
      per_page: String(USERS_PER_PAGE),
    });
    const response = await request("lookup", `/admin/users?${query}`);
    if (!response.ok) throw new GuestProvisioningError("lookup", response.status);
    const users = (await readJson(response))?.users;
    if (!Array.isArray(users) || users.length === 0) return null;
    // The filter is a substring match; only the exact address is the guest.
    const match = users.find(
      (user) => typeof user?.email === "string" && user.email.toLowerCase() === wanted,
    );
    if (match?.id) return String(match.id);
    if (users.length < USERS_PER_PAGE) return null;
  }
  return null;
}

module.exports = { ensureGuestAccount, GuestProvisioningError };
