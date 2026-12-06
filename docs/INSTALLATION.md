# Installation and development

This guide documents the commands and defaults declared in `package.json`, the Next.js scripts, and the filesystem adapter. ChamberSync is designed to run beside OpenChamber on the same user account and machine; it is not a hosted multi-user service.

## Requirements

- Node.js **22 or newer** (`package.json` declares `node >=22.0.0`).
- pnpm **10.15.0** (`packageManager` is pinned to `pnpm@10.15.0`).
- OpenChamber/OpenCode configuration is optional. Without it, the app can still import, inspect, and export profiles. An explicit apply to absent configured roots can create the required destination directories and files for the selected supported resources.

Install pnpm 10.15.0 using the package manager method approved for your environment, then verify `node --version` and `pnpm --version`. The repository sets `.npmrc` to `ignore-scripts=true`; dependency install lifecycle scripts are disabled.

## Install and run development mode

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

The package script runs `next dev --hostname 127.0.0.1`. By default, open <http://127.0.0.1:3000>. The application is intended to be used from that local browser URL.

## Production build and run

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

`pnpm start` runs `next start --hostname 127.0.0.1`; build output is in `.next/` and is not a portable standalone bundle. The production server needs Node.js, the installed dependencies/build output, and persistent local writable storage. Keep it on the same user account that owns the OpenCode/OpenChamber files.

Next.js defaults to port 3000; its standard `PORT` environment variable can choose another port while the package script continues to bind `127.0.0.1`, for example `PORT=4100 pnpm dev` or `PORT=4100 pnpm start`. Do not override the bind host to expose it remotely. See the [Next.js CLI reference](https://nextjs.org/docs/app/api-reference/cli/next) for Next CLI behavior.

## Quality and dependency checks

All package scripts below are from `package.json`:

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
```

Dependency audit is a pnpm command rather than a declared package script:

```bash
pnpm audit
```

An audit checks known advisories; it is not proof that a package is trustworthy or free of unknown vulnerabilities.

## Host, port, and environment variables

The package scripts explicitly bind `127.0.0.1`. Port 3000 is Next's default and can be changed with the standard `PORT` variable as described above. ChamberSync-specific environment variables are read by server-side code; restart the server after changing them.

| Variable | Effect | Default / precedence |
| --- | --- | --- |
| `CHAMBERSYNC_OPENCODE_DIR` | OpenCode personal configuration root used for collection and restore. | Overrides `${XDG_CONFIG_HOME:-$HOME/.config}/opencode`. |
| `CHAMBERSYNC_OPENCHAMBER_DIR` | OpenChamber configuration root used for collection and restore. | Overrides `OPENCHAMBER_DATA_DIR`, which otherwise overrides `${XDG_CONFIG_HOME:-$HOME/.config}/openchamber`. |
| `OPENCHAMBER_DATA_DIR` | Fallback OpenChamber root. | Used only when `CHAMBERSYNC_OPENCHAMBER_DIR` is unset. This does not enable chat/session collection. |
| `CHAMBERSYNC_DATA_DIR` | ChamberSync data root for profiles, snapshots, backups, device, and history. | If set, used directly; no extra `/chambersync` suffix. |
| `XDG_CONFIG_HOME` | Base directory for default `opencode` and `openchamber` roots. | Defaults to `$HOME/.config` (or the OS home fallback). |
| `XDG_DATA_HOME` | Base directory for ChamberSync data. | Defaults to `$HOME/.local/share`; `/chambersync` is appended. |
| `OPENCHAMBER_VERSION` | Display override for the OpenChamber version in the dashboard. | If unset, Linux tries the Debian package database; other cases display `Not detected`. |
| `HOME`, `USERPROFILE` | Home-directory fallback when deriving default roots. | The OS `homedir()` is used if neither is available. |

The implementation uses the same XDG/home-style defaults on Linux, macOS, and Windows; it does not independently discover each desktop application's platform-specific configuration location. Before using restore on another OS, verify the actual personal configuration directories and set the corresponding `CHAMBERSYNC_*_DIR` overrides. Windows ACL equivalence for POSIX restrictive mode bits is not separately verified.

`NODE_ENV` is used by the Next.js configuration to add `unsafe-eval` to the CSP only in development. It is not a ChamberSync path/configuration override.

## Actual local directories

Default OpenCode/OpenChamber integration roots:

```text
${XDG_CONFIG_HOME:-$HOME/.config}/opencode/
${XDG_CONFIG_HOME:-$HOME/.config}/openchamber/
```

The local profile store is:

```text
${CHAMBERSYNC_DATA_DIR}                         # if set, used as the complete root
${XDG_DATA_HOME:-$HOME/.local/share}/chambersync # otherwise
```

Inside the store, the implementation creates `device.json`, `history.json`, `profiles/<id>/profile.json`, `profiles/<id>/versions/NNNNNN.json`, profile backups under `backups/<id>.json`, and exact apply transaction pre-images under `backups/transactions/<id>.json`. The `.gitignore` ignores `.chambersync-data/`, but the code's default location is the user data directory above; the ignored path is not a special default.

The collector checks explicit files and directories under those roots; it does not walk `~/.config/OpenChamber`, Electron/Chromium user data, arbitrary home folders, project-local configuration, or chat folders. See [Data mapping](DATA_MAPPING.md).

## Deployment and safety requirements

- Run locally as the account that owns the target configuration files.
- Keep the data directory persistent and private. POSIX directories/files are created with restrictive modes where supported; equivalent Windows ACL hardening is not separately implemented.
- Do not bind to `0.0.0.0`, forward the port, add a public reverse proxy, or put this single-user app on a shared server. It has no authentication and assumes local filesystem access.
- Profile archives verify raw payload SHA-256 before sanitization but are not encrypted or signed; the checksum does not authenticate the archive's author. Use a trusted transfer channel and inspect profile resources before sharing.
- A production app does not automatically watch config files; use **Sync now** to capture later changes.
