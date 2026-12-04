# TaskHub MCP Server

MCP (Model Context Protocol) server for **TaskHub** — manage tasks, projects,
organizations, comments, notifications, and activity from an MCP host.

## Quick start

**Authentication is by project-bound API key only.** Create a key in the TaskHub
Admin dashboard (`/api-keys`: pick scopes and expiry; the secret is shown once),
then give it to the MCP process through a profile or an environment variable.
See [Credential resolution](#credential-resolution) for the exact order.

### 1. Install or run the package

The npm package is `taskhub-mcp` and its executable is also `taskhub-mcp`.

```bash
npx -y taskhub-mcp              # run without installing (used by the host configs below)
npm install -g taskhub-mcp      # or install globally, then run `taskhub-mcp`
```

### 2. Configure the MCP host

Keep the key out of committed files. Export `TASKHUB_API_TOKEN` in the
environment that launches the host, and reference it with the host's own syntax.
The two syntaxes are not interchangeable.

#### Claude Code

Add this to the project's `.mcp.json` (or the same `mcpServers` entry to
`~/.claude.json` for a user-wide registration). Claude Code expands `${VAR}`:

```json
{
  "mcpServers": {
    "taskhub": {
      "command": "npx",
      "args": ["-y", "taskhub-mcp"],
      "env": {
        "TASKHUB_API_URL": "https://api.taskhub.example/api",
        "TASKHUB_API_TOKEN": "${TASKHUB_API_TOKEN}"
      }
    }
  }
}
```

#### OpenCode

OpenCode uses a command array, an `environment` object, and `{env:VAR}`
interpolation (not `${VAR}`):

```json
{
  "mcp": {
    "taskhub": {
      "type": "local",
      "command": ["npx", "-y", "taskhub-mcp"],
      "environment": {
        "TASKHUB_API_URL": "https://api.taskhub.example/api",
        "TASKHUB_API_TOKEN": "{env:TASKHUB_API_TOKEN}"
      },
      "enabled": true
    }
  }
}
```

If you use per-project profiles (step 3), omit `TASKHUB_API_TOKEN` from the host
config entirely; the process reads the profile store itself. For a local
checkout, use `node` with `["/absolute/path/to/taskhub-mcp/dist/index.js"]`
instead of `npx`. This package never edits host configuration.

### 3. Register project-bound credentials (optional, preferred for several projects)

The non-MCP credential CLI reads the key from hidden stdin; never pass a key as
a model/tool argument, command-line argument, or configuration value:

```bash
taskhub-mcp credentials add --project-id <project-uuid> --label Work
taskhub-mcp credentials list
taskhub-mcp credentials update --project-id <project-uuid>
taskhub-mcp credentials remove --project-id <project-uuid>
```

The `list` command shows only project UUIDs, optional labels, and update times.
`--token` is rejected. CLI output is separate from MCP stdio; when the server
is running, stdout remains reserved for MCP protocol frames.

The default store is outside repositories:

- Linux: `$XDG_CONFIG_HOME/taskhub/credentials.json`, or `~/.config/taskhub/credentials.json`
- macOS: `~/Library/Application Support/TaskHub/credentials.json`
- Windows: `%APPDATA%/TaskHub/credentials.json`

`TASKHUB_CONFIG_DIR` or `TASKHUB_CREDENTIALS_FILE` may select an absolute
portable location. On POSIX, the store is written as `0600` and its directory
as `0700` where supported.

### 4. Link the working directory

With a known UUID, use the profile directly and avoid discovery ambiguity:

```text
Use taskhub_connect with projectId "<project-uuid>"
```

If no context exists and the UUID is not known, temporarily configure the
backward-compatible `TASKHUB_API_TOKEN`, then call `taskhub_context` or
`taskhub_projects_list`. They can list the projects visible to that key. Connect
by `systemCode` or `slug`, or register the UUID profile and connect by
`projectId`.

The server writes only project metadata to `.taskhub.json`:

```json
{
  "projectId": "project-uuid",
  "projectName": "My Project",
  "projectSlug": "my-project",
  "systemCode": "PRJ-260219-A3K7",
  "organizationId": null,
  "organizationName": null
}
```

It never writes a token to that file.

## Multi-project behavior

TaskHub still authorizes each API key for one backend project. This feature does
not weaken that binding or create a multi-project server key. It adds a local
mapping from stable project UUID to project-bound key.

For every request, the MCP server re-reads the effective project from
`.taskhub.json` (including an active sub-project) and selects only that UUID's
profile. A profile takes precedence over `TASKHUB_API_TOKEN`; when no profile
exists, the environment variable remains the compatibility fallback. The
server never tries every profile against an endpoint.

`projectId`-first connection can select a profile before a context exists.
Slug/systemCode discovery cannot identify a profile until the UUID is known, so
it uses the current context profile or `TASKHUB_API_TOKEN`. If neither is
available, the error explains the safe next step without exposing a key.

`taskhub_whoami`, project operations, and advisory scope checks use the same
effective profile. Scope caches are separated by credential context, so
switching projects cannot reuse another project's cached scopes.

## Credential resolution

For every request the server reads the effective project UUID from
`.taskhub.json` and resolves a key in this order:

1. **Profile** for that project UUID in the credential store (`taskhub-mcp credentials add`).
2. **`TASKHUB_API_TOKEN`** environment variable.
3. **Missing**: no request is sent; the error explains how to register a key and never contains a secret.

The store path is `TASKHUB_CREDENTIALS_FILE` (absolute), else
`TASKHUB_CONFIG_DIR/credentials.json` (absolute), else the platform default
listed in step 3. `taskhub-mcp credentials path` prints the resolved path.

Changing `.taskhub.json` or a profile needs no MCP restart. Changing the host
command, `TASKHUB_API_URL`, the host environment, or the package does.

## Migrating from the legacy login

Earlier versions used `taskhub_login` and `~/.taskhub/credentials.json` (JWT
access/refresh tokens). Both are gone, and the legacy file is never read.

1. Create a key for the project in Admin `/api-keys`.
2. Register a profile (`taskhub-mcp credentials add --project-id <project-uuid>`) or set `TASKHUB_API_TOKEN` as shown above.
3. Verify with `taskhub_whoami`.
4. Delete the legacy file yourself if it still exists; the tool never touches it.

Organization creation is no longer an MCP tool (`taskhub_org_create` was
removed); create organizations in the Admin dashboard.

## Rotation, replacement, and revocation

Keys are rotated in Admin: use **replace** (shows a new secret once) or
**revoke**. Then run `taskhub-mcp credentials update --project-id <project-uuid>`
(or change the environment value and restart the host). A `401 API_KEY_INVALID`
means the key is invalid, expired, revoked, or inactive; `403 INSUFFICIENT_SCOPE`
or `403 PROJECT_ACCESS_DENIED` means the key lacks a scope or is bound to another
project. All three surface as short guidance messages, never raw backend text.
Admin/web sessions keep using email and password with JWT, unchanged and
configured independently; API keys are only for the MCP server and plugin.

## Security contract

- Credentials are opaque project-bound API keys; there is no password, JWT, or refresh-token migration.
- Tokens are not rendered by tools, diagnostics, metadata listing, errors, README files, tests, or `.taskhub.json`.
- The CLI is explicit and non-MCP; it accepts secrets only through hidden stdin.
- `TASKHUB_API_URL` must use HTTPS, except plain HTTP for exact `localhost`, `127.0.0.1`, or `[::1]`; embedded credentials are rejected.
- Keys never appear in logs, errors, `taskhub_whoami`, or `taskboard_status`. See [SECURITY.md](SECURITY.md) and [GUIA.md](GUIA.md) for details.
- The backend remains authoritative for key validity, scopes, revocation, and project access.
- No normal MCP tool mutates Claude Code, OpenCode, host configuration, or credential files.

## Tools

### Auth and context

| Tool | Description |
|------|-------------|
| `taskhub_whoami` | Current user, auth type, key ID/project, the key's real scopes (from `/auth/whoami`), and linked/effective context; never the token |
| `taskhub_context` | Show the linked project or safe discovery guidance |
| `taskhub_connect` | Link by project UUID, slug, or system code; never accepts a token |

### Requirements

Requirements (RF/RNF) of the linked project. Progress counts linked tasks whose
status is completed; a requirement without tasks shows "no tasks", never 0 %.
A requirement is given by UUID or code (`RF-01`), a task by UUID or system code.

| Tool | Scope | Description |
|------|-------|-------------|
| `taskhub_requirements_list` | `requirements:read` | List with status and progress; filters `type`, `status`, `search`, `hasTasks` |
| `taskhub_requirements_summary` | `requirements:read` | Done count, RF/RNF totals, without tasks, all tasks completed |
| `taskhub_requirement_get` | `requirements:read` | Detail with acceptance criteria and linked tasks |
| `taskhub_task_requirements` | `requirements:read` | Requirements a task is linked to |
| `taskhub_requirement_create` | `requirements:write` | Create; without `code` the next `RF-NN`/`RNF-NN` is assigned |
| `taskhub_requirement_update` | `requirements:write` | Change title, description, criteria, status, priority or type |
| `taskhub_requirement_link_tasks` | `requirements:write` | Link tasks; any status is allowed, only progress changes |
| `taskhub_requirement_unlink_task` | `requirements:write` | Unlink a task |
| `taskhub_requirements_import` | `requirements:write` | Import `RF-NN`/`RNF-NN` lines from Markdown; existing codes are skipped |

The API key needs the `requirements:read` / `requirements:write` scopes (Admin `/api-keys`).

The remaining tools manage organizations (list, members, invite), projects, tasks, comments,
notifications, statuses, and activity. See `GUIA.md` for extension and request
lifecycle details.

### Formatted descriptions and comments

Task and subtask descriptions (`taskhub_task_create`, `taskhub_task_update`,
`taskhub_subtask_create`) and comments (`taskhub_comment_add`) accept Markdown: headings,
paragraphs, `- ` and `1. ` lists, `- [ ]` checklists, `**bold**`, `_italic_`, `` `code` ``,
fenced code blocks, quotes and `http(s)` links. The server stores it as HTML, the same format
the Admin's editor writes, so the Admin and the panels show it formatted. Raw markup is escaped,
and `_` or `*` inside links and URLs never become emphasis. Text that already starts with an HTML
block tag is kept, reduced to formatting tags: scripts, styles, event handlers and other attributes
are removed, and links keep only an `http(s)`/`mailto` href.

After creating, updating or completing a task, the tools re-read it and show the stored task,
with its status, project and assignees.

`taskhub_tasks_list` and the title search of `taskhub_task_get` read the paginated
`{ data, total }` answer of `GET /tasks`, and show the page and the total.
The comment tools accept the task's UUID or its `TSK-…` code.

## Development and verification

```bash
pnpm install
pnpm test
pnpm run test:package
pnpm run build
```

Live tests are opt-in and require explicitly authorized test credentials:
`pnpm run test:live`.

## License

MIT
