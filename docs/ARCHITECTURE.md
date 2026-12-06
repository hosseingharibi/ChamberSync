# Architecture and OpenChamber investigation

## Integration decision

ChamberSync is a **standalone local companion**, not a native OpenChamber extension. OpenChamber has a third-party extension surface for right-rail panels, but the official extension documentation describes installation, permissions, and panel capabilities; it does not expose a supported profile-management or arbitrary local configuration-file API. A standalone companion can use verified configuration formats without inventing an extension contract. File access is isolated behind the OpenChamber adapter (`src/lib/openchamber.ts`).

Official sources checked:

- OpenChamber source repository (TypeScript, Electron desktop runtime, web and UI packages): <https://github.com/openchamber/openchamber>
- Extension contract: <https://openchamber.dev/docs/extensions>
- MCP settings: <https://openchamber.dev/docs/mcp>
- Skills: <https://openchamber.dev/docs/skills>
- Themes: <https://openchamber.dev/docs/themes>
- Providers, models, and sign-in storage: <https://openchamber.dev/docs/providers>
- Chats and storage locations: <https://openchamber.dev/docs/chats>
- OpenChamber custom-theme file format and local theme directory: <https://github.com/openchamber/openchamber/blob/main/docs/CUSTOM_THEMES.md>

The runtime environment contained OpenChamber 2.9.0 on Linux and a portable configuration export. The export corroborated `~/.config/opencode/{opencode.json,config.json,agents/,commands/}` and `~/.config/openchamber/{settings.json,preferences.json,routing.json}`. The running installation also had the Electron user-data directory `~/.config/OpenChamber`; it contains Chromium/Electron runtime data and is intentionally not copied. A capitalized Electron user-data directory is not treated as a configuration source.

The local portable export's README explicitly excluded credentials, session/database state, caches, machine-specific paths and stale skill symlinks. ChamberSync follows the same local-first boundary, but does not ingest that export as sample data.

## Verified data boundaries

| OpenChamber capability | Verified storage/format | ChamberSync treatment |
| --- | --- | --- |
| OpenCode providers, models, and MCP | OpenCode JSON configuration; MCP supports local and remote connection types | Preserve the supported JSON config file as a unit under `configuration`; sanitize credential-like keys, environment maps, and headers. No server is started by import. |
| Agents and commands | User config directories with Markdown definitions | Copy personal directories and file hierarchy as data. |
| Skills | User skill directories; `SKILL.md` plus supporting files | Copy complete personal skill trees, skip symlinks/dotfiles/credential-looking names, and support the limited file types documented in compatibility notes. |
| OpenChamber preferences | `settings.json`, `preferences.json`, `routing.json` in observed data/config location | Store as portable settings after removing machine/session/credential fields. |
| Custom themes | JSON theme files under the documented `~/.config/openchamber/themes` directory; theme assets are data | Copy JSON plus selected local image/font assets; never copy CSS or executable theme logic. |
| Chats and sessions | Official docs describe dated chat folders under `~/.config/openchamber/chats` (or `OPENCHAMBER_DATA_DIR`), but not a stable, versioned full message/attachment migration contract | Not migrated. No database or chat folder copy is attempted. |
| Extensions/plugins | Extensions have explicit permissions and can run local services; OpenCode plugins are a separate mechanism | Not synchronized or installed. Executable extension/plugin source is not treated as inert portable configuration. |
| Credentials | Provider documentation says provider sign-ins are stored by OpenCode and shared with its CLI; some provider configuration may use `{env:VAR}` references | Credential/auth files are excluded; sensitive JSON keys, MCP `env`, and headers are excluded. OS-keychain credential entry is not implemented. |

Config path discovery is environment-driven: `XDG_CONFIG_HOME`, `CHAMBERSYNC_OPENCODE_DIR`, and `CHAMBERSYNC_OPENCHAMBER_DIR` are supported. OpenChamber's `OPENCHAMBER_DATA_DIR` is used as a fallback for its data directory. Project-local OpenCode config is intentionally not scanned: its scope is repository-specific and it can include executable or project-trust-sensitive content.

## Modules

- `src/lib/profile.ts`: typed profile format, schema validation, resource checksums, path checks, secret and machine-state filtering, resource diffs.
- `src/lib/archive.ts`: bounded `.csync` ZIP encoding/decoding, central-directory preflight, manifest validation, integrity verification, import-time sanitization.
- `src/lib/openchamber.ts`: allowlisted filesystem discovery and adapter paths.
- `src/lib/storage.ts`: local profiles, immutable per-profile snapshots, activity log, device metadata, and integrity-checked backups.
- `src/lib/apply.ts`: resource-to-destination allowlist, restore preview, explicit conflict choices, preserving local credential/machine keys, atomic writes, and in-process rollback.
- `app/api/**`: loopback-only Next.js route handlers connecting UI to services.
- `app/page.tsx` and `src/components/**`: local dashboard and profile workflows.

## Profile schema and evolution

The current document schema is `schemaVersion: 1`. A profile includes unique ID, title/description, timestamps, profile version, source-device metadata, compatibility range, and a set of path-addressed resources with encoding, size, and SHA-256. Binary payloads are represented as base64 in the local profile JSON and decoded into ZIP file entries on export. Resource paths are relative and slash-normalized; absolute paths are only derived by the adapter during apply.

Profile snapshots are kept locally in `profiles/<id>/versions/NNNNNN.json`. Restoring a snapshot creates a new monotonically increasing profile version; it does not move the version counter backward. Schema migrations are not yet needed because only version 1 is accepted; unsupported versions fail closed rather than being silently reinterpreted.

## Synchronization model

Initial synchronization is manual and local-first:

1. A user explicitly creates a profile from the current local config or imports an archive.
2. **Capture changes** compares the live allowlisted resources with the current profile, records added/modified/deleted resources, and stores a new profile snapshot.
3. The user exports an archive and moves it using a device or storage provider they choose.
4. The receiving device imports the archive as a separate profile, previews it, selects resource sections, and resolves each current-file conflict with **Keep** or **Replace**.
5. ChamberSync makes a local backup before writes and verifies the restore results by re-scanning after a subsequent capture.

There is no remote/cloud backend and no autonomous sync result. A user moves archives between devices. There is not yet a three-way shared store/base snapshot or conflict merge across two simultaneously edited profile copies. Apply conflicts are detected against the current device's target files, not a hidden cloud replica.

## Threat boundaries

Untrusted inputs are archive bytes, profile metadata, resource names/content, route bodies, and files on the configured OpenCode/OpenChamber paths. The importer never shells out, evaluates code, or extracts directly to filesystem paths. API write operations require same-origin loopback requests. Archive paths cannot be absolute, contain traversal, backslashes, cross-platform case/Unicode collisions, duplicate names, or exceed configured file/archive limits. Configuration containing local command-backed MCP servers or plugin references is flagged in preview and requires a separate explicit consent before apply, because the target application may start those integrations later. ChamberSync itself never launches them. The application is local single-user software and does not provide authentication or a cloud trust boundary.
