# Multi-device profile transfer

This guide uses **Device A** as the configured source and **Device B** as the new destination. ChamberSync moves a complete captured profile in a file; it does not connect the devices or synchronize them automatically.

## Device A — capture and export

### 1. Start ChamberSync

On Device A, install/run ChamberSync as described in [Installation](INSTALLATION.md). Open <http://127.0.0.1:3000>. Run it under the same OS account as OpenChamber so it can read that account's personal configuration.

### 2. Create or select a profile

- If no suitable profile exists, open **Profiles** and click **New profile**. Enter **Profile name**, optionally **Description**, then click **Create profile**. This captures the current eligible local configuration immediately; it does not change OpenChamber.
- If a profile already exists, open it and check its included resource paths and **Updated** timestamp.

The profile details list path, section, and size—not full file contents. Compare that list with the settings you intend to transfer. Collection reports resource outcomes; if anything is excluded, unsupported, unreadable, or failed, the create flow displays the report and requires confirmation before it creates a partial profile. Sync aborts on such a report. Credential filtering is heuristic and cannot guarantee that every private value is recognized.

### 3. Capture later changes before exporting

If Device A's files changed after the profile was created/last captured, go to **Profiles** and click **Refresh**, then:

1. Use **Sync now** on the profile card (or open the profile and click **Sync**).
2. Wait for the captured-change count/notice.
3. Reopen profile details and confirm the expected resources are present.

This operation compares the profile against Device A's current allowlisted files, creates a pre-update backup and new profile version when changed, then replaces the profile resource set with the current captured set. The UI gives a count rather than a per-file diff review. If an entry was deleted on A, it disappears from the captured profile; applying it on B will not delete B's old file.

### 4. Export the archive

1. Open the profile details.
2. Click **Export**.
3. Save the browser download named from the profile name with the `.csync` extension.
4. Confirm the browser indicates the download completed and ChamberSync shows **Exported … as a .csync archive**.

The downloaded `.csync` ZIP contains `manifest.json` plus declared resource payload entries and per-resource SHA-256 descriptors. Import verifies exact raw payload bytes against those hashes before sanitization, and rejects missing, extra, duplicate, malformed, or unsafe archive entries. The archive is not encrypted or signed: hashes detect inconsistency with the manifest but do not authenticate the sender. Inspect the source profile and use a trusted transfer method.

## Move the file to Device B

ChamberSync itself supports **download on A and file upload on B**—nothing more. It has no local-network transfer protocol, pairing, shared-folder integration, USB workflow, cloud drive connection, or remote service. You may use a USB drive, a shared folder, a trusted cloud service, or another mechanism provided by your operating system/provider, but those are external manual transfers. Protect the archive as you would configuration data.

## Device B — import, preview, and apply

### 1. Prepare the destination

Install and run ChamberSync on Device B. Make sure it uses the intended OpenCode and OpenChamber roots. If these are non-default, set `CHAMBERSYNC_OPENCODE_DIR` and/or `CHAMBERSYNC_OPENCHAMBER_DIR` for the ChamberSync server and restart it. ChamberSync will not write to Device A; the process only sees Device B's configured local paths.

OpenChamber/OpenCode configuration on B may be empty or different. If it is missing, ChamberSync can still import the archive; applying will create the configured roots/directories for the selected supported files.

### 2. Import the archive

1. In ChamberSync, open **Profiles**.
2. Click **Import .csync**.
3. Choose the transferred `.csync` file.
4. Click **Import profile** and wait for validation.

ChamberSync checks the archive structure, accepted archive/schema versions, paths, exact declared entries, encodings, per-file/total expansion limits, raw payload sizes and SHA-256 values, and profile shape; JSON/text resources are sanitized again after raw-byte verification. On success, ChamberSync assigns a new profile ID, resets the local profile version to 1, saves it to Device B's ChamberSync data directory, and opens the profile details.

**Important:** import creates a second profile record, even if B already has a profile with the same displayed name. It does not overwrite a profile and does not touch OpenChamber files.

### 3. Preview what would be written

1. Review the imported profile's source device, resource paths, sections, and counts.
2. Click **Restore to device**.
3. In **Review before restoring**, check the statuses:
   - **New**: destination file is absent.
   - **Unchanged**: its current bytes match the planned content.
   - **Conflict**: the destination already has different content.
   - **Unsupported**: this section/path has no safe restore destination.
4. Supported sections are selected by default. Deselect any entire section you do not want to restore. MCP and provider/model settings are included inside **Configuration** and cannot be selected separately.

ChamberSync compares against Device B's files only. It does not compare A and B histories or calculate a three-way merge.

### 4. Resolve conflicts and consent prompts

For each conflict in a selected section, choose one:

- **Replace existing** — write the profile's planned resource to B (JSON merging preserves recognized local private/machine keys when absent from the imported file).
- **Keep on device** — leave B's current file unchanged.

If selected configuration contains command-backed MCP entries or plugin references, review the warning **Configuration may run local code**. Tick the separate consent only if you trust the source. Imported configuration is not executed by ChamberSync, but OpenCode/OpenChamber may act on it later.

Tick **I understand this will write selected resources to this device. A pre-restore backup will be created.** Then click **Apply selected**. The implementation creates and verifies exact-byte pre-images for affected target files and a profile snapshot before any planned write; backup failure aborts the apply. An all-unchanged or all-kept plan performs no write and therefore creates no apply backup.

### 5. Verify on Device B

After an apply with planned writes, ChamberSync reports applied/skipped counts, keeps a profile snapshot in **Backups**, and stores a separate exact transaction record under `backups/transactions/`. If a later write fails, it rolls back completed writes and reports any rollback failures with resource paths. The transaction record is not yet a one-click restore action in the UI. Verify the expected settings in the target OpenChamber/OpenCode UI and test relevant behavior before relying on it. ChamberSync does not verify application runtime adoption and does not delete target files missing from the imported profile.

OpenChamber's official [release notes](https://openchamber.dev/changelog/) state that external settings-file changes apply without restarting the app (themes included). ChamberSync itself does not signal a reload or restart, and that statement does not guarantee every OpenCode/MCP/provider change takes effect inside an existing process/session. If an item is not visible, follow the target application's behavior—try a new session or restart the relevant app/service manually.

Credentials are not in the archive. Configure provider sign-in and required environment variables on Device B using OpenChamber/OpenCode and the appropriate secure local mechanism.

## Updating Device B later

There is no incremental network synchronization and no import-over-existing operation. For a later update:

1. On A, add the new Skill/change the MCP configuration/change a supported setting.
2. In A's **Profiles** view, click **Sync now** (or open the profile and click **Sync**) to capture the current full allowlisted set.
3. Export the updated profile again with **Export**.
4. Transfer the new `.csync` file to B using your own trusted file-transfer method.
5. On B, use **Profiles → Import .csync → Import profile**. The new archive becomes a new local profile with a new ID; the old profile remains.
6. Open the new imported profile, click **Restore to device**, review sections/conflicts, resolve conflicts, and explicitly apply.

The archive is a full profile snapshot, not a delta. Export/import therefore repeats the complete supported resource set even though local capture reports added/modified/deleted changes. A file changed on both devices shows as a target conflict when the imported version differs from B's current file. ChamberSync does not know which edit is newer or merge them: choose **Keep on device** or **Replace existing** after reviewing both sides yourself. “Import as a new resource” is not implemented; Keep is the safe equivalent of skipping that file. Resources removed from A will be absent from the newer profile, but apply does not delete the old corresponding file on B. Delete it manually on B if that is your intention, after backing it up.

## Platform path notes

The adapter's default roots use `${XDG_CONFIG_HOME:-$HOME/.config}` plus `opencode`/`openchamber` on every OS. OpenCode/OpenChamber installations may use other operating-system-specific locations; the code does not discover Windows/macOS application paths independently. Verify the actual personal configuration directories on each device and set `CHAMBERSYNC_OPENCODE_DIR` / `CHAMBERSYNC_OPENCHAMBER_DIR` before starting ChamberSync. POSIX mode bits are applied where supported; Windows ACL behavior is not independently hardened or verified. Automated integration tests use temporary roots, not a real desktop installation.

## What does not travel

- Provider authentication, API keys, credential files, MCP `env`/header values, and process environment variables.
- Chat/session databases, messages, tool results, and attachments.
- Plugin source code or dependencies. A plugin reference inside OpenCode JSON may be present, but ChamberSync does not install it.
- Project-local configuration, unsupported formats, symlinks, hidden paths, and excluded machine/cache/runtime data.

See [Data mapping](DATA_MAPPING.md) and [Feature support](FEATURE_SUPPORT.md) for the exact allowlist and limits.
