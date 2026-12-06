# ChamberSync user guide

## 1. What ChamberSync does

ChamberSync is a local companion for keeping selected personal OpenChamber/OpenCode configuration in named, versioned profiles. It reads only known files under the configured personal config roots, filters recognized secret and machine-specific data, and stores profiles locally. You can export one profile as a `.csync` archive, manually transfer that file, and import it on another machine.

Import and restore are separate actions: importing adds a profile to ChamberSync; it does not modify OpenChamber. Applying a profile requires a review, conflict decisions, and explicit confirmation. ChamberSync is not a native OpenChamber extension, does not sign into accounts for you, and has no cloud connection.

## 2. Install and start

Use Node.js 22 or newer and pnpm 10.15.0. From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open <http://127.0.0.1:3000>. For production, first run `pnpm build`, then `pnpm start`. The server binds to loopback and has no login. Do not expose it to a LAN or public network. See [Installation](INSTALLATION.md) for paths, environment variables, production details, and quality commands.

## 3. Dashboard and navigation

- **Overview** shows profile count, pending changes detected against local profiles, local backup count, this device's local label/OS/architecture, detected OpenChamber version, supported data categories, unsupported Sessions/Plugins information, and recent activity. It does not continuously watch files.
- **Profiles** is where you create, search, open, export, import, manually capture, edit metadata, restore, and delete profiles.
- **Backups** lists local backup records with a **Verified** or **Invalid** status, lets you create a manual backup, and provides **Review restore** for valid records.
- **This device** shows the local generated ID and lets you change the display name with **Save name**. There is no remote device list.
- **Activity** shows local profile/backup events (up to the latest 500 records).
- **Sessions** and **Plugins** are capability notes, not management screens.

On narrow screens the navigation collapses to icons; the accessible button labels remain the same.

## 4. Create and manage profiles

1. Open **Profiles** and click **New profile** (or **New profile** on Overview).
2. Enter **Profile name** (required) and optionally **Description**.
3. Click **Create profile**.

Creation immediately reads the current allowlisted files and stores a local profile. It does not apply or rewrite configuration. The profile details view shows its version, source device, section counts, and the included resource paths/sizes. It does **not** display full file contents; inspect source configuration on disk and review the archive through a trusted workflow if you need content-level assurance. Profile names, descriptions, and source-device display names are included in the archive as entered and are not credential-scrubbed—keep them non-sensitive.

If the Overview says the integration was not detected, a profile can still be created but may contain no resources. Confirm the configured roots before creating/capturing a profile; inaccessible roots and files that fail the allowlist/validation checks are omitted.

From profile details:

- **Edit** changes only the name/description. It creates a new profile version and a pre-update backup.
- **Export** downloads a `.csync` file through the browser.
- **Sync** manually captures the current allowlisted files into that profile if they changed.
- **Restore to device** opens a preview. It does not write immediately.
- **Delete** asks for confirmation, creates a safety backup, then removes the profile and its version-snapshot directory. Separate backup records remain.

Profile cards also have **Sync now**. There is no user-facing **Duplicate** action, even though the storage module has a duplicate helper.

## 5. Capture changes made outside ChamberSync

OpenChamber/OpenCode changes are not watched automatically. When you add a Skill, edit a supported setting, or change a supported config file outside ChamberSync:

1. Open **Profiles** and use **Refresh** to refresh the local profile list and Overview's pending count.
2. Open the profile you want to update.
3. Click **Sync** in profile details (or **Sync now** on its card).
4. ChamberSync compares the profile's resources with the current local allowlist, backs up the previous profile, increments its version if there are differences, and captures the current full set. Sync aborts if a resource is unreadable, unsupported, excluded, or otherwise failed collection; review the per-resource report and correct the issue before retrying.

Before **Sync**, check the configured roots. If a supported resource cannot be inspected, read, decoded, or included within limits, Sync shows the per-resource path/status/reason report and aborts without replacing the profile. Correct the issue and retry; create-profile's partial capture flow instead asks for explicit confirmation before proceeding.

The completion notice reports the change count; activity keeps a summary. The UI does not show a detailed added/modified/deleted diff list. The profile details resource list shows the current captured set afterward. Resources removed from the local source are removed from the profile after capture, but applying that profile elsewhere does not delete target files.

Overview's **Pending changes** is a calculated count for profiles whose source device ID matches this machine. It is refreshed on page load/reload, after operations that refresh the dashboard, or when **Profiles → Refresh** runs. Imported profiles retain their original source device and are not counted as local-source profiles on the importing device.

## 6. Export a profile

1. Open **Profiles** and select the profile.
2. If local files changed since its last capture, first click **Sync** (or **Sync now**) and wait for completion.
3. In profile details, click **Export**.
4. Save the downloaded `<profile-name>.csync` archive in the browser's chosen location. The browser may use a default Downloads folder or ask you where to save; ChamberSync does not select a filesystem destination itself.
5. Check the browser's download completion/notification. ChamberSync shows an **Exported … as a .csync archive** notice.

Export contains the profile metadata as entered plus eligible resource payloads (resource contents are re-sanitized; profile metadata is not). The importer verifies SHA-256 against exact raw payload bytes before sanitizing. Archives are not signed, so hashes do not prove who created an archive; keep profile/device names and descriptions non-sensitive, review the profile, and use a trusted transfer/storage location.

## 7. Import an archive

1. Open **Profiles**, then click **Import .csync**.
2. Choose a `.csync` file and click **Import profile**.
3. Wait for validation. Unsupported schemas/formats, unsafe/duplicate paths, undeclared/missing entries, payload-size/hash mismatches, invalid encodings, malformed manifests, and size-limit violations are rejected. Raw payload hashes are checked before sanitization. This detects tampering relative to the manifest but does not authenticate the sender; import only from a trusted source.
4. On success, ChamberSync stores a **new** local profile with a new ID and version 1, then opens its profile details.

At this point OpenChamber files are unchanged. The import operation doesn't overwrite a same-named profile; repeated imports can create profiles with the same displayed name.

## 8. Preview and restore to this device

1. Open an imported or local profile and click **Restore to device**.
2. Wait for **Review before restoring**. Resources map only to the safe destinations listed in [Data mapping](DATA_MAPPING.md).
3. Review **New**, **Conflict**, **Unchanged**, and **Unsupported** statuses. The supported sections are selected by default; uncheck any section you do not want to apply. MCP/provider settings are part of **Configuration**, not independently selectable sections.
4. For each selected conflict choose **Replace existing** or **Keep on device**. The unresolved-conflict count must be zero before apply.
5. If the selected OpenCode configuration contains command-backed MCP definitions or plugin references, review the warning and tick the separate executable-configuration consent. Only continue if you trust the archive/source.
6. Tick the final checkbox. Its exact label says **I understand this will write selected resources to this device. A pre-restore backup will be created.** When a write is planned, ChamberSync verifies an exact-byte pre-image of affected targets and creates a profile snapshot before applying. If backup creation or verification fails, apply aborts. All-unchanged/all-kept apply does not modify files and creates no apply backup.
7. Click **Apply selected**.

Applying writes supported selected profile files, records and verifies exact pre-images plus a profile snapshot, and uses atomic per-file writes. If a later write fails, completed files are rolled back; rollback failures and affected paths are reported. The exact transaction record remains under `backups/transactions/` for operator recovery but is not yet a restore action in the Backups UI. The stale-target check compares both target presence and bytes. Apply does not delete files absent from the profile. Existing file permissions are preserved on replacement; new files/directories use restrictive modes where supported. Existing private/machine-only JSON values are preserved when absent from imported config; credentials are not restored by ChamberSync.

## 9. Backup and restore

Under **Backups**:

- To make a manual profile backup, choose a profile in **Choose profile for backup** and click **Create backup**.
- Automatic backups are created before profile updates, profile deletion, and actual restore writes. A profile backup contains a copy of the profile document; a pre-apply snapshot captures the current allowlisted integration files, and a separate verified transaction backup stores exact pre-write bytes and target existence states.
- **Verified** means the profile shape and stored SHA-256 value pass the local integrity check. A failed check disables restore.
- Click **Review restore** and confirm the prompt. ChamberSync loads the saved snapshot into its profile library (updating the current profile as a new profile version or recreating the profile if it was deleted), then opens the ordinary restore preview. It does **not** immediately change OpenChamber files. Complete the normal conflict/consent/confirmation steps to apply it.

Backups have no automatic retention limit. Deleting a profile removes its version-snapshot files but not standalone backup records. Backups are not encrypted; protect the local data directory. Exact transaction pre-images are stored separately and cannot yet be directly restored through the UI.

## 10. Does OpenChamber need to restart?

ChamberSync writes files and does not call an OpenChamber reload API, restart OpenChamber, restart OpenCode, or verify that a running session consumed the files. OpenChamber's [release notes](https://openchamber.dev/changelog/) state that settings-file changes made outside the app apply without an app restart (themes included). That release-note statement does not prove that every OpenCode/MCP/provider change is reflected by an already-running process or session. Check the actual app. If a supported change is not visible, follow OpenChamber's behavior for that setting—often a new session or a manual app/server restart may be needed.

## 11. Troubleshooting

| Symptom | What to check |
| --- | --- |
| Overview says configuration was not detected | Check the roots in [Installation](INSTALLATION.md); confirm they exist as real directories, or set the `CHAMBERSYNC_*_DIR` overrides and restart ChamberSync. Detection means a directory exists, not that the app is running. |
| A file is missing from a profile | It may be outside the allowlist, hidden, a symlink, an unsupported extension, too large, invalid UTF-8/JSON, or matched by credential/machine path filters. Create displays per-resource collection outcomes and requires confirmation before making a partial profile; Sync aborts on incomplete collection. See [Data mapping](DATA_MAPPING.md). |
| A profile contains an unexpected value or omits a needed field | Filtering is heuristic and configuration is copied as a file resource. Inspect the local file/profile. Some settings are machine-specific or unsupported. |
| Import fails | Ensure it is a valid `.csync` produced for schema/archive v1, below the upload/expanded/file limits, and not altered/corrupted. `.octheme`, JSONC, encrypted ZIP, ZIP64, or arbitrary ZIP files are not profile archives. |
| Apply is blocked by conflicts | Choose **Replace existing** or **Keep on device** for every conflict in a selected section, or deselect that section. |
| Apply is blocked for MCP/plugin configuration | Review the source and use the extra unchecked consent only if trusted. The target application may execute command-backed definitions later; ChamberSync will not execute them itself. |
| A resource is marked unsupported | Its section/path is not mapped to one of the safe restore destinations; it will not be written. |
| A backup restore changed a profile but not OpenChamber | That is the intended first step. Open the preview it launches and separately click **Apply selected** after resolving decisions. |
| A change does not appear in OpenChamber | Confirm the expected files were targeted and inspect the UI. ChamberSync doesn't trigger reload or verify runtime adoption; try a new session/restart if the relevant OpenChamber/OpenCode behavior requires it. |
| API request is rejected | Use the local `http://127.0.0.1` URL. API endpoints reject non-loopback Host values and cross-origin browser requests. |

## 12. Known limitations

There is no cloud or automatic sync, remote device inventory, profile merge, profile import-over-existing operation, credential/keychain transfer, Chat/session migration, plugin installation, app updater, or profile-content editor. See [Feature support](FEATURE_SUPPORT.md) for precise status by category.
