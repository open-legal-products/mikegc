const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { ensureGuestAccount, GuestProvisioningError } = require("./guest");

const SERVICE_KEY = "install-service-role";
const EMAIL = "guest@mike.local";
const PASSWORD = "per-install-password";

// A stand-in for the local GoTrue's admin API and password sign-in, holding
// its users in memory. Shapes and status codes follow GoTrue v2.
async function fakeGoTrue(t, { users = [], failNext = [] } = {}) {
  const requests = [];
  let nextId = 1;
  for (const user of users) user.id ??= `user-${nextId++}`;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://gotrue.test");
      const body = raw ? JSON.parse(raw) : null;
      requests.push({ method: req.method, path: url.pathname, body, headers: req.headers });
      const send = (status, json) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(json));
      };
      if (url.pathname === "/token") {
        const user = users.find((u) => u.email === body.email);
        return user && user.password === body.password
          ? send(200, { access_token: "session", user: { id: user.id } })
          : send(400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
      }
      if (req.headers.authorization !== `Bearer ${SERVICE_KEY}`)
        return send(401, { code: 401, msg: "invalid JWT" });
      const fail = failNext.shift();
      if (fail === "drop") return void req.socket.destroy();
      if (fail) return send(fail, { code: fail, msg: "unavailable" });
      if (req.method === "POST" && url.pathname === "/admin/users") {
        if (users.some((u) => u.email === body.email))
          return send(422, {
            code: 422,
            error_code: "email_exists",
            msg: "A user with this email address has already been registered",
          });
        const user = { id: `user-${nextId++}`, email: body.email, password: body.password, user_metadata: {} };
        users.push(user);
        return send(200, { id: user.id, email: user.email });
      }
      if (req.method === "GET" && url.pathname === "/admin/users") {
        const filter = url.searchParams.get("filter") ?? "";
        const page = Number(url.searchParams.get("page") ?? 1);
        const perPage = Number(url.searchParams.get("per_page") ?? 50);
        const matching = users.filter((u) => u.email.includes(filter));
        return send(200, {
          users: matching
            .slice((page - 1) * perPage, page * perPage)
            .map(({ id, email }) => ({ id, email })),
          aud: "authenticated",
        });
      }
      const id = /^\/admin\/users\/([^/]+)$/.exec(url.pathname)?.[1];
      const user = users.find((u) => u.id === id);
      if (req.method === "PUT" && user) {
        if (body.password) user.password = body.password;
        Object.assign(user.user_metadata, body.user_metadata ?? {});
        return send(200, { id: user.id, email: user.email });
      }
      send(404, { code: 404, msg: "not found" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const authUrl = `http://127.0.0.1:${server.address().port}`;
  const signIn = async (password = PASSWORD) =>
    (
      await fetch(`${authUrl}/token?grant_type=password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: EMAIL, password }),
      })
    ).status;
  const ensure = () =>
    ensureGuestAccount({ authUrl, serviceRoleKey: SERVICE_KEY, email: EMAIL, password: PASSWORD });
  return { users, requests, authUrl, signIn, ensure };
}

test("creates the guest account with its password in a single request", async (t) => {
  const gotrue = await fakeGoTrue(t);
  assert.equal(await gotrue.signIn(), 400);
  assert.equal(await gotrue.ensure(), "created");
  assert.equal(await gotrue.signIn(), 200);
  const admin = gotrue.requests.filter((r) => r.path.startsWith("/admin"));
  assert.equal(admin.length, 1);
  assert.deepEqual(admin[0].body, { email: EMAIL, password: PASSWORD, email_confirm: true });
  assert.equal(admin[0].headers.apikey, SERVICE_KEY);
});

// The stranded state: the old sign-up committed the account with a random
// password and the app quit before the shell's password was set.
test("gives an account left by an interrupted setup the shell's password", async (t) => {
  const gotrue = await fakeGoTrue(t, {
    users: [
      { email: "guest@mike.local.example", password: "somebody-else", user_metadata: {} },
      { email: EMAIL, password: "random-nobody-knows", user_metadata: { password_pending: true } },
    ],
  });
  assert.equal(await gotrue.signIn(), 400);
  assert.equal(await gotrue.ensure(), "repaired");
  assert.equal(await gotrue.signIn(), 200);
  const guest = gotrue.users.find((u) => u.email === EMAIL);
  // Otherwise the app would send the guest to /signup/password.
  assert.equal(guest.user_metadata.password_pending, false);
  // The neighbour whose address merely contains the guest's is untouched.
  assert.equal(gotrue.users[0].password, "somebody-else");
});

test("can be repeated, and finishes after a failure part-way", async (t) => {
  // Created, then the lookup of the existing account fails once.
  const gotrue = await fakeGoTrue(t, {
    users: [{ email: EMAIL, password: "random-nobody-knows", user_metadata: {} }],
    failNext: [null, 503],
  });
  await assert.rejects(gotrue.ensure(), (error) => {
    assert.ok(error instanceof GuestProvisioningError);
    assert.equal(error.step, "lookup");
    assert.equal(error.status, 503);
    return true;
  });
  assert.equal(await gotrue.signIn(), 400);
  assert.equal(await gotrue.ensure(), "repaired");
  assert.equal(await gotrue.ensure(), "repaired");
  assert.equal(await gotrue.signIn(), 200);
  assert.equal(gotrue.users.length, 1);
});

test("finds the guest past the first page of accounts", async (t) => {
  const users = Array.from({ length: 205 }, (_, i) => ({
    email: `${i}.${EMAIL}`,
    password: "other",
    user_metadata: {},
  }));
  users.push({ email: EMAIL, password: "random-nobody-knows", user_metadata: {} });
  const gotrue = await fakeGoTrue(t, { users });
  assert.equal(await gotrue.ensure(), "repaired");
  assert.equal(await gotrue.signIn(), 200);
  assert.equal(gotrue.users.filter((u) => u.password === PASSWORD).length, 1);
});

test("reports a failure without the password or key in the message", async (t) => {
  const gotrue = await fakeGoTrue(t, { failNext: [500] });
  await assert.rejects(gotrue.ensure(), (error) => {
    assert.equal(error.message, "Local guest account creation failed (HTTP 500)");
    return true;
  });
  const unreachable = await fakeGoTrue(t, { failNext: ["drop"] });
  await assert.rejects(unreachable.ensure(), (error) => {
    assert.equal(error.message, "Local guest account creation failed");
    assert.ok(!error.message.includes(PASSWORD) && !error.message.includes(SERVICE_KEY));
    return true;
  });
  await assert.rejects(
    ensureGuestAccount({ authUrl: gotrue.authUrl, serviceRoleKey: "", email: EMAIL, password: PASSWORD }),
    /setup failed/,
  );
});
