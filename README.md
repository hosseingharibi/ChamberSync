# ChamberSync

ChamberSync is a local-first companion for keeping portable OpenChamber/OpenCode configuration in versioned profiles. It runs as a loopback-only Next.js app, reads the user's known configuration files, creates integrity-checked `.csync` archives, detects changes, and previews file-by-file restores. It does not require an account or cloud service.

> **Current scope:** profile CRUD, safe discovery, archive import/export, local change capture, restore preview/apply with explicit conflict choices, profile snapshots, and local backups are implemented. Chat/session migration, executable plugin installation, OS keychain credential entry, automatic application updates, and cloud/device-to-device background sync are deliberately not claimed as supported; see [Compatibility and limitations](docs/COMPATIBILITY.md).

## Requirements

- Node.js 22.12 or newer
- pnpm 10.15.0 (the project pins its package manager)
- OpenChamber/OpenCode configuration is optional; ChamberSync can still import/export archives without it

## Install and run

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://127.0.0.1:3000>. The server binds only to loopback. Do not expose it through a public reverse proxy; the application is designed for one local user and has no login system.

Production build and local run:

```bash
pnpm build
pnpm start
```

Quality checks:

```bash
pnpm test
pnpm typecheck
pnpm lint
```

Dependency lifecycle scripts are disabled through `.npmrc`; no dependency install script is required for the current set of packages.

## First profile

1. Start ChamberSync on the machine where OpenChamber is configured.
2. Create a profile. Discovery reads the explicit portable file allowlist only; it does not scan chat history, browser storage, caches, authentication databases, or arbitrary home-directory files.
3. Export a `.csync` archive and transfer it using a trusted channel.
4. On another device, import the archive, review its restore preview, select sections, and decide whether each conflicting file should be kept or replaced.
5. Review OpenChamber after restore. ChamberSync writes configuration files only; it never runs imported commands, plugin code, or scripts.

Profile creation and import do not modify OpenChamber configuration. Applying a profile requires explicit confirmation. Existing files are previewed first, and an unresolved conflict blocks the apply operation.

## Local paths

By default, ChamberSync checks:

- `${XDG_CONFIG_HOME:-~/.config}/opencode`
- `${XDG_CONFIG_HOME:-~/.config}/openchamber`

The data store defaults to `${XDG_DATA_HOME:-~/.local/share}/chambersync`. Override paths for a test or non-standard installation with:

- `CHAMBERSYNC_OPENCODE_DIR`
- `CHAMBERSYNC_OPENCHAMBER_DIR`
- `OPENCHAMBER_DATA_DIR` (fallback for the OpenChamber directory)
- `CHAMBERSYNC_DATA_DIR` (ChamberSync profiles, snapshots, and backups)

These are server-process environment variables; restart ChamberSync after changing them.

## Profile archive

`.csync` is a ZIP container with `manifest.json` and `payload/<section>/<relative path>` entries. The manifest includes the schema version, profile metadata, per-resource byte size, encoding, and SHA-256 checksum. Archives are bounded by size and entry-count limits; paths, checksums, encoding, schema version, and JSON resources are validated before storing. Imported configuration is sanitized again before it becomes a local profile.

## Security notes

- Provider auth files are not in the discovery allowlist. JSON properties named like credentials, tokens, secrets, passwords, auth, headers, environment maps, or machine/session state are removed. Common key patterns are redacted from text resources.
- Provider secrets are not collected, exported, entered, or stored by ChamberSync. It never silently uses plaintext as a credential-store fallback. Secure provider credential entry is not yet implemented.
- Archive files are never extracted by calling a system ZIP utility. The importer validates the central directory first and only reads supported entries into memory.
- Restores skip unsupported resource locations, reject symlink traversal, preserve existing credential and machine-only keys in JSON, require conflict decisions, make a local pre-restore snapshot, write files atomically, and attempt rollback if a write fails.
- Applying configuration containing local command-backed MCP servers or plugin references requires a separate, unchecked-by-default consent. Those resources are still configuration only: ChamberSync does not launch them.
- Local APIs reject non-loopback request hosts and cross-origin/fetch-site requests. Bind address is fixed to `127.0.0.1`.
- The app sets a same-origin Content Security Policy, prevents browser embedding and MIME sniffing, and restricts browser permissions. Inline scripts remain enabled for Next.js hydration; external script and connection origins are not permitted.
- Profile data and backups are stored with restrictive file permissions on supported POSIX systems. The archive is not encrypted; use a trusted transfer channel and storage location.

## Documentation

- [Architecture and investigation](docs/ARCHITECTURE.md)
- [Compatibility and limitations](docs/COMPATIBILITY.md)
