import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// A real process started under tsx, as `npm run dev` starts index.ts, spawns a
// real worker thread with the flags index.ts gives it. The thread loads the
// provider layer from TypeScript source and makes a model call, which reaches
// the layer's dynamic `import("./sdkProviders.js")`.
const BACKEND = path.resolve(__dirname, "..");
const EXEC_ARGV = path.resolve(__dirname, "workerThreadExecArgv.ts");
const PROVIDERS = path.resolve(__dirname, "lib/llm/providers.ts");

const MAIN = `
const { Worker } = require("node:worker_threads");
const { TS_WORKER_THREAD_EXEC_ARGV } = require(${JSON.stringify(EXEC_ARGV)});
const thread = new Worker(require.resolve("./thread.cjs"), {
  execArgv: [...TS_WORKER_THREAD_EXEC_ARGV],
});
thread.once("message", (result) => process.stdout.write(JSON.stringify(result)));
thread.once("error", (err) => process.stdout.write(JSON.stringify({ crashed: String(err) })));
`;

const THREAD = `
const { parentPort } = require("node:worker_threads");
const { completeWithProvider } = require(${JSON.stringify(PROVIDERS)});
completeWithProvider({ model: "claude-sonnet-4-5", apiKeys: {}, messages: [] }).then(
  () => parentPort.postMessage({ ok: true }),
  (err) => parentPort.postMessage({ code: err.code, name: err.name, message: String(err.message) }),
);
`;

describe("worker thread started from TypeScript source", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "worker-thread-tsx-"));
    writeFileSync(path.join(dir, "main.cjs"), MAIN);
    writeFileSync(path.join(dir, "thread.cjs"), THREAD);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("resolves the provider layer's dynamic .js imports to their .ts source", () => {
    const result = spawnSync(process.execPath, ["--import", "tsx", path.join(dir, "main.cjs")], {
      cwd: BACKEND,
      env: { PATH: process.env.PATH },
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(result.status, result.stderr).toBe(0);
    const outcome = JSON.parse(result.stdout) as Record<string, unknown>;
    // The import resolved and the call went on to ask for the missing key; with
    // only the CommonJS hook it stopped at ERR_MODULE_NOT_FOUND instead.
    expect(outcome.code).not.toBe("ERR_MODULE_NOT_FOUND");
    expect(outcome).toMatchObject({
      name: "UserFacingError",
      message: expect.stringContaining("API key is not configured"),
    });
  }, 60_000);
});
