// Secrets that only one deployment's own code reads, and the roles that read
// them, in the same form as SECRET_GRANTS in roleSecrets.ts.
//
// The open-source tree has none. A fork or a hosted deployment that adds a
// secret lists it here rather than in roleSecrets.ts, so the shared table
// merges cleanly with upstream. The same contract test covers both.
//
// Keep this file free of imports, like the table it extends.
//
// MikeGC: keep these when merging upstream. The intake channels' own
// credentials (Slack, Teams, Microsoft Graph, an organization's own Gmail
// key) are stored in the database, encrypted with
// MCP_CONNECTORS_ENCRYPTION_SECRET, which roleSecrets.ts already grants to
// the API and the worker.

export const DEPLOYMENT_SECRET_GRANTS = {
  // Automated intake's shared Gmail service account
  // (modules/intake/intake.gmail.ts): the API connects and tests a mailbox,
  // the worker reads it and sends replies. The API's boot check
  // (gmailSharedMailboxWarnings) also looks at it.
  INTAKE_GMAIL_SERVICE_ACCOUNT_KEY: ["api", "worker"],
} as const;
