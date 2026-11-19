# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 1.x     | :white_check_mark: |

## Security Model

Authentication uses project-bound API keys. The compatibility environment
variable remains supported, and the optional local credential store maps project
UUIDs to keys without changing the backend authorization model.

### Authentication
- Resolution order per request: project profile, then `TASKHUB_API_TOKEN`, then
  missing (no request is sent). See the README for setup.
- `TASKHUB_API_TOKEN` is the single-project fallback credential.
- The non-MCP `taskhub-mcp credentials` CLI can store project UUID profiles in
  the user's platform configuration directory. POSIX writes use a `0600` file
  and `0700` parent directory where supported.
- Profile tokens are opaque, are selected dynamically for the effective linked
  project, and are never rendered by the MCP tools or metadata-only CLI output.
  The store is not encrypted; filesystem permissions protect it at rest.
- Interactive password login, JWT conversion, refresh, and retry are
  unavailable. Profile changes do not require an MCP restart; changing host
  configuration or the compatibility environment requires restarting the MCP
  process.
- Expired, revoked, inactive, malformed, unknown, or verifier-mismatched keys
  require creating and configuring a replacement key.

### Authorization
- Every protected tool call performs advisory scope preflight before
  execution, using the authenticated key's own scopes from `GET /auth/whoami`
  (`key.scopes`). A non-API-key identity (`key: null`) is not blocked locally;
  the server remains authoritative.
- Scope cache expires every 5 minutes and never bypasses server authorization.
- Project-sensitive requests that proceed carry exactly one effective project
  ID. Missing, ambiguous, or mismatched local context fails closed; the local
  context cannot override the API key's server binding.
- If scope validation fails, the tool returns an error (never executes)

### Network
- HTTPS is enforced for all non-loopback API URLs
- Only the exact hostnames `localhost`, `127.0.0.1`, and `[::1]` are allowed over plain HTTP (development only); URLs with embedded credentials are rejected
- The API key is transmitted only as a bearer value in the `Authorization`
  header over the configured HTTPS endpoint.
- Confirmed `401 API_KEY_INVALID` covers missing, malformed, unknown,
  verifier-mismatched, revoked, expired, or inactive keys.
- Confirmed `403 INSUFFICIENT_SCOPE` means the key lacks a required scope;
  `403 PROJECT_ACCESS_DENIED` means missing context, project mismatch, or
  unauthorized project access.
- These responses receive safe guidance; unknown status/code combinations use
  generic guidance. Raw details, headers, endpoints, and credential-like values
  are redacted. Startup diagnostics expose a fixed label, not configuration.

### File System
- Writes project metadata to `.taskhub.json` in the current working directory;
  that file never contains credentials.
- The explicit credential CLI writes only the configured user-level credential
  store (defaulting outside repositories). `TASKHUB_CONFIG_DIR` and
  `TASKHUB_CREDENTIALS_FILE` must be absolute paths.
- The credential store uses atomic replacement and restrictive permissions where
  supported. It is local state, not a source-controlled or encrypted vault.

### Destructive Operations
- `taskhub_task_delete` requires explicit `confirm: true` parameter
- Task info is shown before deletion for verification
- Backend uses soft-delete — data is not permanently removed from database

### Migration and recovery
- Create a new project-bound key in Admin `/api-keys` before rollout; do not convert legacy tokens.
- `taskhub_login` and `~/.taskhub/credentials.json` no longer exist as inputs;
  the legacy file is never read, and users may delete it manually.
- Organization creation is Admin-only (`taskhub_org_create` was removed).
- Admin/web JWT sessions are unchanged; API keys apply only to the MCP server and plugin.
- Configure the key outside source control, validate with `taskhub_whoami`, and
  verify the linked/effective project before project-sensitive operations.
- Revoke a compromised or obsolete key at the server, create a replacement,
  update its profile through the non-MCP CLI, and retry. No MCP restart is
  needed for a profile update.
- Rollback restores the prior version from versioned source or package. It does
  not restore or copy credential files; users reconfigure the profile or
  compatibility environment outside source control.
- Live or mutating checks for this migration require explicit opt-in. The
  harness conversion, package/release proof, and final verification remain
  separate from this documentation update.

## Reporting a Vulnerability

If you discover a security vulnerability, please report it privately:

1. **Email**: josemx890823@gmail.com
2. **Subject**: `[SECURITY] taskhub-mcp: <brief description>`

Do NOT open a public issue for security vulnerabilities.

We will acknowledge receipt within 48 hours and provide a fix timeline within 5 business days.
