# Security model

This document describes the implemented controls and limits in the current ChamberSync source. ChamberSync is a local single-user configuration tool, not an authenticated multi-user service. Keep it bound to loopback and run it as the user who owns the personal configuration directories.

## Threat model and trust boundaries

### Protected assets

- Local OpenCode/OpenChamber configuration, personal resource files, and machine-specific settings.
- Provider credentials and other secrets, which should not be transferred through profiles.
- Local ChamberSync profiles, profile snapshots, transaction pre-images, and activity data.
- Integrity of destination files during restore.

### Boundaries and abuse cases

| Boundary | Example abuse | Controls / residual risk |
| --- | --- | --- |
| Browser request → local API | Cross-origin or remote request attempts to modify profiles/files | Route handlers check loopback host/origin/fetch-site. This is not authentication; do not expose the port remotely. |
| Uploaded ZIP → parser | Traversal names, duplicate paths, malformed/oversized archive, decompression bomb, altered payload | ZIP is parsed in memory; central directory and actual decompression are bounded; paths/duplicates/manifest declarations are checked; raw SHA-256 is checked before decode/sanitization. No archive entry is extracted directly to disk. |
| Imported profile → destination config | Malicious MCP command/plugin reference or a crafted resource path | Profile/schema/path validation, supported destination allowlist, explicit conflict choices, extra consent for detected executable configuration, destination `lstat` checks, temp-file + rename. Target apps may act on configuration after it is loaded. |
| Local filesystem → collector/apply | Symlink, special file, permission failure, concurrent directory change | Collection excludes symlinks/special files and reports incomplete outcomes. Apply rejects symlinks and out-of-root paths; path checks are not race-free against another local process. |
| Profile content → credential boundary | Secret-like value missed by heuristics | Field/path/token filters remove recognized values, and tests use fake credentials. Filtering is heuristic, does not inspect arbitrary secret formats, and does not scrub profile metadata. Review before export. |

ChamberSync never executes imported files or commands. It writes resource data only to mapped configuration destinations; OpenCode/OpenChamber may later interpret command or plugin configuration. Treat archives and their source as untrusted until reviewed.

## Archive integrity and validation

- Archive format is ZIP, format version 1. Current bounds: 64 MiB archive upload, 128 MiB actual expanded total, 32 MiB per entry/resource, 10,000 entries, and a 4 MiB manifest.
- ZIP64, encrypted entries, unsupported compression methods, malformed directory records, invalid UTF-8 entry names, unsafe paths, normalized duplicate paths, missing declared payloads, undeclared entries, and malformed descriptors/manifests are rejected.
- Resource descriptor hashes must be lowercase 64-character SHA-256 hexadecimal strings. The importer hashes the **exact raw payload bytes** for both UTF-8 and binary resources and compares that value with the manifest before decoding, sanitizing, or normalizing.
- UTF-8 is decoded with fatal error handling. JSON resources must parse. Sanitization follows raw-byte verification; the hash/size of sanitized profile content is computed separately and validated against the resulting profile.
- Archive import does not extract ZIP entries to filesystem paths. Apply separately maps validated resources to allowlisted destinations.
- SHA-256 provides corruption/tamper detection relative to a manifest. The archive is neither signed nor authenticated: an attacker who can replace both manifest and payload can recompute the hashes. It is also not encrypted; use a trusted transfer channel.

## Safe paths and filesystem writes

- Profile paths must be relative and reject absolute paths, `..`, backslashes, drive prefixes, colons/alternate streams, Windows device names, unsafe trailing dot/space, hidden/excluded resource parts, and unsupported section/path combinations.
- ZIP paths are validated before decompression and normalized for duplicate detection. The decoder compares the final set of archive entries with the manifest declaration.
- Apply maps only OpenCode `opencode.json`, `config.json`, `AGENTS.md`, `agents/`, `skills/`, `commands/` and OpenChamber settings/preferences/routing plus `themes/` under their configured roots. Unsupported sections have no destination.
- Apply checks roots and path components with `lstat`, rejects symbolic links/non-files, stages each file beside its destination and renames it into place. Existing target permissions are preserved; new files use mode `0600`, created directories use `0700` where supported. Windows ACL equivalence is not independently verified.
- These are path-based checks, not directory-handle/openat transactions. A concurrent local process can race checks and writes. ChamberSync does not delete unrelated or profile-absent destination files.

## Credential exclusion

The collector sanitizes JSON property names associated with credentials/private machine state, applies common token/private-key patterns to text and selected binary content, excludes sensitive-looking paths, and never enumerates process environment values or provider auth/keychain stores. The filters are heuristic: arbitrary secrets can remain, and user-entered profile name, description, and device display name are copied into archive metadata. Provider login and destination environment setup must be done separately through the target application or secure local mechanism.

## Backups and rollback

- Profile updates/deletions create profile backups; backup writes are read back and checked against profile validation and SHA-256 before the destructive profile operation proceeds.
- Before any planned restore write, ChamberSync persists a separate exact-byte transaction pre-image for every affected path, recording whether the file existed, its prior bytes (when present), and SHA-256. It reads and verifies the stored transaction record before apply starts. It also creates the existing portable profile snapshot. Failure to create or verify either backup aborts before destination writes.
- Apply writes files individually using temporary files and rename. If a later write fails, it restores completed existing files with their prior permissions or removes completed newly-created files. Rollback failures are explicitly reported with affected resource paths; the exact local transaction backup remains available under `backups/transactions/`.
- This is not full filesystem atomicity. A process crash may interrupt multiple file operations, empty directories created for new files can remain, concurrent filesystem writers can race, and transaction pre-images are not currently a one-click restore action in the Backups UI. Backups are local, unencrypted, and have no automatic retention policy.

## Collection and import behavior

Collection is limited to explicit personal configuration roots and known files/directories. It enforces 10,000 resources, 32 MiB per raw/transformed resource, and 48 MiB aggregate transformed output. Outcomes are `collected`, `skipped`, `unsupported`, `unreadable`, `excluded`, or `failed`. Profile creation presents incomplete outcomes and requires explicit confirmation before creating a partial profile; Sync aborts when collection is incomplete.

Import only stores a new ChamberSync profile. It does not alter the target configuration. A separate preview/apply requires selected sections, explicit Replace/Keep choices for conflicts, and explicit confirmation. “Import as new resource,” file deletion, three-way merge, cloud/device synchronization, chat migration, and provider credential migration are not implemented.

## Known security limitations

- No login or multi-user authorization; loopback deployment is mandatory.
- Archives are not signed/encrypted, and SHA-256 does not authenticate the author.
- Credential detection is heuristic; metadata is not redacted.
- Filesystem path checks have local-process TOCTOU exposure and there is no cross-process transaction lock.
- Transaction backups are integrity-protected but not encrypted and not directly restorable from the UI.
- OpenChamber/OpenCode runtime reload/adoption is not verified by ChamberSync; some changes may require a new session or manual restart.
- Default XDG/home paths are not independently verified for every operating-system installation. Check actual paths and use environment overrides where needed; Windows ACL behavior is not separately validated.
- Dependency audit reports known advisories only and cannot prove package trustworthiness.

## Regression coverage

Archive tests in `src/lib/archive.test.ts` cover same-length UTF-8 tampering, same-size binary tampering, incorrect manifest hashes, missing and extra entries, duplicate ZIP names, traversal, malformed archives/manifests, and invalid UTF-8. Restore/backup tests in `src/lib/apply.test.ts` and `src/lib/storage.test.ts` cover backup failure/integrity, first and later write failures, rollback success/failure, exact pre-images, and preservation of unrelated files. Isolated Device A/Device B filesystem transfer tests are in `src/lib/multi-device.test.ts`.
