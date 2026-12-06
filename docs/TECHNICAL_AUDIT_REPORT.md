# ChamberSync technical audit report

**Scope:** implementation and data-flow audit, archive-import hardening, pre-apply transaction safety, collection reliability, isolated transfer verification, and documentation updates. **Date:** 2026-12-06.

## Executive summary

The source audit confirmed the reported raw UTF-8 archive-integrity bypass. The importer previously checked the declared size, sanitized text, and recalculated the profile hash without first comparing the raw archive payload against its manifest SHA-256. Same-length text edits could therefore be accepted. The importer now verifies raw SHA-256 bytes before any decoding or sanitization and rejects mismatches for both text and binary files.

The audit also found that apply used a sanitized/filtered profile collection as its only pre-apply backup, and swallowed rollback failures. Apply now persists and verifies exact pre-images for every planned target, creates the existing profile snapshot before writes, checks target presence as well as bytes, preserves prior file modes, and reports paths whose rollback failed. Collection now returns per-resource outcomes; create asks before creating a partial profile, and Sync refuses incomplete capture.

The two-device integration tests demonstrate real file writes to isolated target roots, not mocked UI behavior. They do not launch OpenChamber/OpenCode or prove that a live application process consumes the files.

## Audit checklist and findings

| Audit area | Result | Evidence / disposition |
| --- | --- | --- |
| Source discovery and configuration roots | Audited | `src/lib/openchamber.ts:getOpenChamberPaths`, `sourceDirectories`; paths are dynamically rooted with environment overrides. |
| Collected resource categories and data | Audited | `openchamber.ts:sectionFor`, collector; exact allowlist is recorded in `docs/DATA_MAPPING.md`. |
| Profile validation and sanitization | Audited | `src/lib/profile.ts:validateProfile`, `sanitizeConfiguration`, `sanitizeText`, `sanitizeProfileResources`; sanitization remains heuristic. |
| Profile storage/versioning/backups | Audited and hardened | `src/lib/storage.ts:ProfileStore`; profile backups are read-back verified, exact apply pre-images are stored separately and integrity-checked. |
| Archive encoding/import and raw integrity | Vulnerability confirmed and fixed | `src/lib/archive.ts:encodeProfileArchive`, `decodeProfileArchive`; exact byte hashing now precedes UTF-8 decoding/sanitization. |
| ZIP extraction and path safety | Audited and hardened | `archive.ts:preflightZip`, `unzipBounded`; entries are parsed in memory, not extracted to arbitrary paths; unsafe/duplicate/extra/missing entries reject. |
| Apply mapping, conflict resolution, rollback | Audited and hardened | `src/lib/apply.ts:destinationFor`, `previewProfileApply`, `applyProfile`; replace/keep supported, not “import as new resource”; rollback errors reported. |
| Collection limits and read errors | Audited and hardened | `openchamber.ts:collectOpenChamberResourcesWithReport`; outcomes and enforced limits; create UI allows partial only after confirmation, sync aborts on incomplete collection. |
| Device A → Device B data flow | Verified with isolated filesystem integration tests | `src/lib/multi-device.test.ts`; temporary roots only, no developer configuration touched. |
| Cross-platform paths/runtime | Limited evidence | Root resolution and overrides are source-audited. Automated tests ran on Linux only; Windows/macOS application paths, ACLs, and runtime adoption are not independently verified. |

### Initial verified findings

1. **Raw text hash bypass (integrity weakness).** `decodeProfileArchive()` checked size, decoded UTF-8, sanitized/normalized it, then replaced the manifest hash with a hash of transformed content. This made the manifest digest ineffective against same-length text edits. Binary resources retained their descriptor digest. Fixed and guarded by same-length text and same-size binary regression tests.
2. **Backup was conditional and non-exact.** A backup was attempted only after planning writes, but it came from `collectOpenChamberResources()`, which filters and sanitizes. It could omit an affected target or fail to represent its exact prior bytes. Replaced with exact per-target transaction pre-images and retained the profile snapshot as a separate user-facing backup.
3. **Rollback failure suppression.** The previous `applyProfile()` caught rollback errors without reporting which targets remained modified. It now reports the affected resource paths and transaction backup ID.
4. **Concurrent deletion gap.** The stale-target guard only compared bytes if the target still existed. Apply now compares both expected and current presence and content before writing.
5. **Collection omissions/errors were ambiguous.** Unsupported, credential-filtered, malformed, oversized, unreadable, and hidden resources could disappear from a capture without per-item results. Collection outcomes are explicit; creation requires confirmation for partial capture and manual Sync aborts on incomplete collection.
6. **Collection output bounds were not exact.** The aggregate check mixed raw and transformed bytes and did not enforce the post-sanitization limit. Limits now enforce 10,000 outcomes/resources, 32 MiB per raw/transformed resource, and 48 MiB aggregate transformed output.
7. **Capability labels overstated standalone support.** MCP, providers, and models are fields in whole OpenCode configuration resources, not independently discovered/restored resources. Plugins are references only; environment values and sessions/chats are not moved. The matrix is corrected in `docs/FEATURE_SUPPORT.md`.
8. **Destination/application adoption distinction.** `apply.ts` writes to configured OpenCode/OpenChamber root paths. An archive stored as a ChamberSync profile is not a target restore. Tests now assert the target files change; no test claims that a running desktop application adopts the configuration.
9. **Overbroad sensitive-path filtering.** The old substring filter treated any path containing `log` as log data, so a common theme asset named `logo.png` was silently excluded. The filter now uses sensitive-token boundaries (including explicit `logs` forms); a collector regression test verifies `logo.png` is retained.
10. **Concurrent apply race.** Two requests could pass their pre-write checks concurrently and have the last rename silently win. Apply operations targeting the same configured roots now serialize in-process; a barrier-based test verifies that the second writer cannot pass the first transaction.

## Security issue and code changes

### Raw archive integrity root cause

In `src/lib/archive.ts`, the old decode order compared `content.byteLength` with the manifest, decoded UTF-8, sanitized it, then recomputed `size` and `sha256`. Because `validateProfile()` checked only that recomputed profile resource, a same-length mutation could pass. The fix validates descriptor shape/hash algorithm, verifies `hashContent(content) === descriptor.sha256` on the exact raw `Uint8Array`, and only then converts base64 or fatally decodes UTF-8 and sanitizes JSON/text. Sanitized profile content gets a separate newly calculated integrity hash.

### Archive and manifest hardening

- Descriptor encoding, size range, and SHA-256 format are checked before resource construction; manifest metadata/resources structure and resource count are checked before use.
- Exact archive entries must correspond to `manifest.json` plus manifest-declared resources; missing and undeclared entries are rejected. ZIP central-directory names and manifest paths are independently checked for safety/duplicates.
- Existing bounded behavior remains: 64 MiB archive input, 128 MiB expanded data, 32 MiB per file, 10,000 ZIP entries, 4 MiB manifest; ZIP64, encrypted entries, and unsupported compression methods reject.
- ZIP entries are decompressed in memory; no ZIP path is joined to a filesystem destination. Restoring uses the separate allowlisted mapping in `apply.ts`.
- SHA-256 is integrity consistency, not authorship: an unsigned manifest and payload can be rewritten together. The archive has no encryption or signature.

Regression tests in `src/lib/archive.test.ts` specifically cover same-length UTF-8 tampering, same-size binary modification, an incorrect manifest hash, duplicate manifest paths, missing and undeclared entries, duplicate ZIP names, traversal, malformed archive/manifest bytes, invalid UTF-8 with an updated digest, and corrupted compressed data.

## Backup and transaction improvements

`ProfileStore.backup()` writes and reads back profile backup JSON and verifies its profile hash/shape before returning success. `createApplyTransactionBackup()` persists each planned target's canonical local path, existence state, previous bytes (base64 if present), and SHA-256 in `backups/transactions/<id>.json`; it checks per-file hashes and an enclosing record hash after write. The backup is created before any apply target write. A separate profile snapshot remains for the existing Backups UI workflow.

`applyProfile()` validates the profile and selected destination map, serializes applies per configured root pair within this server process, creates both backups before writes, detects a changed or disappeared target, stages writes in a temporary file, preserves existing permissions, and rolls back completed file writes on failure. Newly created target files are removed on rollback. Failures identify resources whose rollback did not complete. New directories may remain empty; no cross-process lock or filesystem-wide atomicity is claimed. Transaction pre-images are not a one-click restore function in the Backups UI, but the successful apply notice and failure message expose their local IDs for operator recovery.

`src/lib/apply.test.ts` covers backup failure abort, explicit Keep and Replace conflict paths, target deletion after planning, concurrent apply serialization, first-write failure, failure after multiple prior writes, successful rollback, reported rollback failure, exact backup availability, and preservation of an unrelated file. `src/lib/storage.test.ts` checks exact stored bytes and rejects a tampered transaction record.

## Collection behavior

`collectOpenChamberResourcesWithReport()` returns `{resources, outcomes}` with statuses `collected`, `skipped`, `unsupported`, `unreadable`, `excluded`, and `failed`, and a non-sensitive path/reason. It catches per-file read errors and invalid UTF-8/JSON, reports path/listing problems and security exclusions, applies the 10,000/32 MiB/48 MiB limits, and checks transformed output sizes. The profile creation route returns a report and requires confirmation before creating a partial profile; the UI shows per-resource status/reason in the confirmation. The profile Sync route refuses incomplete captures and the UI displays returned path/status/reason. Optional absent allowlisted top-level files are reported as intentionally skipped.

The collector and UI do not prove that every possible secret has been found: sanitization and credential patterns remain heuristic. Profile metadata such as profile name/description/device display name is not scrubbed.

## Actual restoration capabilities

OpenCode root defaults to `${XDG_CONFIG_HOME || $HOME/.config}/opencode`; OpenChamber root defaults to `${XDG_CONFIG_HOME || $HOME/.config}/openchamber`, with `CHAMBERSYNC_OPENCODE_DIR`, `CHAMBERSYNC_OPENCHAMBER_DIR`, and `OPENCHAMBER_DATA_DIR` overrides. These are resolved dynamically on the destination. Source device absolute paths are not used as restore destinations.

| Category | Source → archive → destination verified | Capability assessment |
| --- | --- | --- |
| MCP Servers | Definitions embedded in `opencode.json` → `configuration` resource → OpenCode `opencode.json` | **Partial.** Filesystem transfer verified; not standalone/selectable; command-backed entries need consent; environment/header values are filtered. |
| Skills | OpenCode personal `skills/` tree → per-file `skills` resources → OpenCode `skills/` | **Restorable within allowlist.** Integration tests assert skill and supporting files are written. |
| Settings | `settings.json`, `preferences.json`, `routing.json` → `settings` resources → OpenChamber root | **Restorable within allowlist.** Integration tests verify target files. |
| Providers | Non-secret fields in `opencode.json` → `configuration` resource → OpenCode root | **Partial.** Test verifies portable JSON fields; sign-in/auth state and secret keys are excluded. |
| Models | Model metadata embedded in OpenCode configuration → `configuration` → OpenCode root | **Partial.** No independent model selection; runtime compatibility not verified. |
| Agents | OpenCode `agents/` → `agents` resources → OpenCode `agents/`; root `AGENTS.md` is `configuration` | **Restorable within allowlist.** Target writes tested. |
| Themes | OpenChamber `themes/` files/assets → `themes` resources → OpenChamber `themes/` | **Partial.** Supported files are copied; CSS/`.octheme` bundles and application runtime adoption are not verified. |
| Commands | OpenCode `commands/` → `commands` resources → OpenCode `commands/` | **Restorable as files.** ChamberSync does not execute commands; application consumption is not runtime-tested. |
| Plugins | Plugin references may remain in OpenCode configuration | **Reference-only.** Plugin source/dependencies are not collected, installed, or updated. |
| Environment configuration | Not enumerated; JSON `env` properties are filtered | **Unsupported.** Configure target environment values separately. |
| Chats/sessions | No collector/destination | **Unsupported.** No chat migration is implemented. |

The transfer integration tests use two independent temporary roots; they verify output files, not a running OpenChamber/OpenCode process. OpenChamber release notes indicate external settings-file changes can apply without restarting OpenChamber, but ChamberSync invokes no reload API. OpenCode/MCP/provider behavior may require a new session or manual restart according to the target application's actual behavior.

## Cross-platform findings and remaining limitations

- The implementation uses XDG/home-style paths on all platforms, not automatic platform-specific OpenChamber/OpenCode discovery. Overrides are required when installed application paths differ.
- Tests ran on Linux only. Windows/macOS filesystem behavior, ACLs, rename semantics on real installs, target application consumption, and platform-specific app directories were not tested.
- POSIX mode bits are attempted; equivalent Windows ACL hardening is unverified. Existing file modes are copied when replacing; new files are mode `0600` where supported.
- Path checks reject traversal, unsafe names, links/non-files, and writes outside mapped roots. They are `lstat`-based and can race a concurrent local process.
- No target-file deletion is performed for files missing from the imported profile. Conflict choices are Keep/Replace only; “Import as a new resource” is unsupported. Sync computes local diffs but archive transfer is a full profile snapshot, not an incremental delta.
- Compatibility metadata is not enforced; JSONC, `.octheme`, plugin installation, provider login/keychain migration, process environment migration, and chats/sessions remain unsupported.
- Backups are unencrypted and have no retention pruning. Exact apply transaction pre-images are stored separately and lack a UI restore command.
- No live-app reload/runtime adoption test was performed. No actual developer OpenChamber configuration was read or modified during verification.

## Verification results

Run on 2026-12-06 after implementation and documentation updates:

| Command | Result |
| --- | --- |
| `pnpm test` | **Passed:** 9 test files, 51 tests. Includes archive integrity, apply/rollback, collection reporting, and multi-device integration coverage. |
| `pnpm typecheck` | **Passed:** `tsc -p tsconfig.json --noEmit`. |
| `pnpm lint` | **Passed:** ESLint completed with no findings. |
| `pnpm build` | **Passed:** Next.js 16.5.0 optimized production build completed. |
| `pnpm audit` | **Passed:** no known vulnerabilities found. |
| `git diff --check` | **Passed:** no whitespace errors. |

The commands above were run after the review-driven changes on 2026-12-06. The package scripts are `pnpm test`, `pnpm typecheck`, `pnpm lint`, and `pnpm build`; `pnpm audit` is the native pnpm command, not a package script.

The initial baseline was 7 test files / 26 passing tests; the final suite is 9 files / 51 passing tests. No existing test files were removed or disabled; the original length-changing payload tamper regression remains alongside the new same-length case.

## Relevant implementation and tests

- Archive integrity and bounds: `src/lib/archive.ts`; regression cases: `src/lib/archive.test.ts`.
- Destination mapping and transaction apply: `src/lib/apply.ts`; apply/rollback tests: `src/lib/apply.test.ts`.
- Collection paths/outcomes/limits: `src/lib/openchamber.ts`; collector tests: `src/lib/openchamber.test.ts`.
- User-visible collection error summaries: `src/lib/collection-report.ts`; tests: `src/lib/collection-report.test.ts`.
- Exact backup storage/verification: `src/lib/storage.ts`; tests: `src/lib/storage.test.ts`.
- Two-device scenarios: `src/lib/multi-device.test.ts`.
- User-facing collection confirmation: `app/api/profiles/route.ts`, `app/api/profiles/[id]/sync/route.ts`, and `src/components/chamber-sync-dashboard.tsx`.
- Resource mapping/support matrices: `docs/DATA_MAPPING.md`, `docs/FEATURE_SUPPORT.md`, and `docs/COMPATIBILITY.md`.
