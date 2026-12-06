# Compatibility and limitations

This page summarizes current behavior. For exact supported paths, extensions, and restore mappings, see [Data mapping](DATA_MAPPING.md). The user-facing capability table is [Feature support](FEATURE_SUPPORT.md); operational steps are in the [User guide](USER_GUIDE.md) and [Multi-device guide](MULTI_DEVICE_GUIDE.md).

## Implemented in this version

- Create, edit metadata, and delete profiles; import creates a separate profile with a new ID. Multiple profiles are supported; there is no user-facing duplicate or import-overwrite action.
- Discover allowlisted personal OpenCode/OpenChamber files from configured roots, with path, symlink, file-type, size, credential, and machine-state filters.
- Package supported text and selected binary resources in a `.csync` ZIP archive with schema checks and SHA-256 descriptors. Import checks the exact raw bytes of every payload against the manifest before decoding or sanitizing. Archives remain unsigned and do not authenticate their source.
- Capture local changes on demand and calculate added, modified, and deleted resource differences.
- Preview restore outcomes; select supported sections; decide **Keep** or **Replace** for each selected target-file conflict; explicitly confirm apply.
- Apply only supported file mappings. Existing JSON credential/machine-only values are preserved when missing from imported data. Files are never silently deleted.
- Write profile-version snapshots and integrity-checked local backups; create pre-update/deletion backups and, before apply writes, verify a local exact-byte transaction pre-image plus a portable profile snapshot. Failed writes trigger rollback, with failures explicitly reported.
- Record a random local device ID and editable display name. There is no remote device registry.
- Provide a responsive local UI with loading, error, and empty states, and a browser-based archive download/upload.

## OpenChamber/OpenCode support

| Area | Current behavior |
| --- | --- |
| OpenCode configuration | `opencode.json`, `config.json`, and root `AGENTS.md` are whole file resources. JSONC and project-local config are not read. |
| MCP | MCP configuration inside OpenCode JSON can travel with the configuration resource. No standalone MCP selection exists. `env`/header-like fields are filtered; local command-backed definitions require separate restore consent. ChamberSync does not install or start the service. |
| Providers/models | Non-secret configuration in OpenCode JSON can travel. Provider auth/sign-in and secret values do not. There is no independent provider-level merge. |
| Skills | Personal `skills/` trees with supported text/image/font extensions. Collection reports per-resource collected/skipped/unsupported/unreadable/excluded/failed results; create requires confirmation before making a partial profile, and sync aborts on incomplete collection. |
| Agents/instructions | Personal `agents/` files and root `AGENTS.md`, as eligible data files. Project-level instructions are outside scope. |
| Commands | Personal `commands/` files as data; ChamberSync does not execute them. |
| Settings | `settings.json`, `preferences.json`, and `routing.json`, filtered for credential/machine-specific values. |
| Themes | Individual custom theme files and selected assets under `themes/`. CSS and `.octheme` bundle archives are unsupported. |
| Plugins/extensions | No plugin source discovery or installation. A plugin reference inside captured OpenCode JSON may remain and is risk-checked on apply; it is not the plugin itself. |
| Chats/sessions | Not migrated. No chat database, message/tool-result/attachment tree or Electron IndexedDB is collected. |
| Credentials | No API-key field or keychain integration. Credential files/recognized fields are excluded; configure providers on each device through OpenChamber/OpenCode. Filtering is heuristic, not a guarantee. |
| Project-local configuration | Not collected. Repository `.opencode`/`.openchamber` content is intentionally outside the personal profile allowlist. |

## Synchronization, versions, and backups

- `Sync now`/`Sync` means **capture this device's current allowlisted resources into one local profile**. It does not contact another device and does not run automatically.
- Overview's pending count is calculated for profiles with this device's source ID; it does not expose file-by-file changes. Importing an archive retains its original source metadata.
- Profile schema version 1 and archive version 1 are currently accepted. The `compatibleOpenChamber` value is metadata only; the code does not compare it with the detected target version.
- Profile snapshots are stored locally but have no user-facing history picker or route. The store has an internal method to restore a version as a new version.
- Backup restore loads a profile snapshot into ChamberSync and opens a normal preview. It is not direct application to OpenChamber. Backups have no retention pruning; activity is capped at 500 records.
- Applying a snapshot writes files present in the selected profile; it does not delete target files missing from the profile. There is no 3-way merge or remote conflict store.

## Transfer and application lifecycle

- ChamberSync only downloads/uploads `.csync` files through the browser. There is no cloud, WebDAV, Git provider, LAN transfer, account, remote registry, or automatic synchronization. An OS/vendor file-transfer tool can be used manually but is not a ChamberSync integration.
- The app writes files but does not signal/restart OpenChamber or verify runtime adoption. OpenChamber release notes state settings-file changes made outside the app apply without restarting (themes included); exact behavior for running OpenCode sessions/services still depends on the target application.
- No ChamberSync updater or signed update channel exists.

## Limits and security notes

- `.csync` upload/download: maximum 64 MiB.
- Expanded archive: maximum 128 MiB total, 10,000 entries, 32 MiB per file, and 4 MiB manifest.
- Live discovery caps resources at 32 MiB each, 48 MiB total sanitized output, and 10,000 resources. It enforces the limits after transformation and reports per-resource outcomes. A profile can be partial only after an explicit confirmation in the creation UI; profile sync aborts when collection is incomplete.
- ZIP64, encrypted entries, unsupported methods, unsafe/duplicate paths, and undeclared entries are rejected. The importer bounds the actual decompressed stream as well as validating directory sizes.
- Profile archives include SHA-256 descriptors and verify exact raw resource bytes before sanitization. The manifest itself is not signed; an attacker able to rewrite both payload and manifest can recompute hashes. Use a trusted transfer method and inspect the profile before applying.
- The app binds to `127.0.0.1`, has no account/auth gate, and rejects non-loopback request hosts and cross-origin browser requests. Do not expose it to a LAN/public network.
- On POSIX, files/directories are created with restrictive modes where supported. Equivalent Windows ACL enforcement is not separately implemented.
- Route-level error responses include validation/filesystem error messages; the app assumes a single local user and does not expose a server-side logging/authentication layer.

OpenChamber version display uses `OPENCHAMBER_VERSION` or the Debian package database on Linux; elsewhere it may be `Not detected`. This is informational and is not a compatibility gate. Default roots use XDG/home conventions; OS-specific ACL behavior and actual application runtime adoption have not been verified on Windows/macOS. Set the `CHAMBERSYNC_*_DIR` overrides to verified per-device personal roots where defaults differ.
