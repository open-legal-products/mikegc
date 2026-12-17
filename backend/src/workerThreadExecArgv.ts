// Node flags for a background worker thread started from TypeScript source
// (`npm run dev`, which runs under `tsx watch`). A worker thread does not
// inherit the loader hooks registered in its parent, so it must register
// tsx's own. `--import tsx` registers both of them, as the tsx CLI does: the
// CommonJS hook that loads the .ts entry and its require graph, and the ESM
// hook that maps a dynamic `import("./sdkProviders.js")` onto its .ts source.
// With the CommonJS hook alone every such import failed with
// ERR_MODULE_NOT_FOUND, so no model call worked in a dev worker thread.
// Compiled JavaScript in dist needs no hook and passes no execArgv at all.
export const TS_WORKER_THREAD_EXEC_ARGV: readonly string[] = ["--import", "tsx"];
